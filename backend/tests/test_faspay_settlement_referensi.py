"""test_faspay_settlement_referensi.py — Rincian Rekap Payment Gateway:
nomor transaksi yang dikenal tenant (nomor booking / nomor transaksi kasir
seperti di layar POS), nama customer, waktu WIB; serta pembagian hari WIB
yang benar (created_at snap disimpan UTC naif, server Render berjalan di UTC)."""

from datetime import datetime, timedelta

import database as db
import faspay_settlement_db
import snap_payment_db
from database import get_conn

WIB = faspay_settlement_db.WIB


def _snap(tenant_id, created_at, *, tipe="BOOKING", booking_id=None, pos_id=None, status="PAID", amount=100000):
    kw = {"channel": "va", "channel_code": "702"}
    if tipe == "BOOKING":
        trx = snap_payment_db.buat_transaksi(snap_payment_db.TRANSACTION_TYPE_BOOKING, tenant_id, amount,
                                             booking_id=booking_id or 1, **kw)
    else:
        trx = snap_payment_db.buat_transaksi(snap_payment_db.TRANSACTION_TYPE_POS, tenant_id, amount,
                                             pos_transaksi_id=pos_id, **kw)
    snap_payment_db.catat_hasil_create_transaction(
        trx["id"], provider_transaction_id=f"PROV-{trx['id']}", va_number=f"88808{trx['id']:05d}")
    if status != "CREATED":
        snap_payment_db.update_status(trx["id"], status, sumber="test")
    with get_conn() as conn:
        conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id = ?", (created_at, trx["id"]))
    return trx["id"]


def _buat_pos(tenant_id, tanggal, jam="20:27", dibuat_oleh="kasir1"):
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO pos_transaksi (tenant_id, tanggal, jam, metode_pembayaran, status, total_harga, created_at, dibuat_oleh) "
            "VALUES (?, ?, ?, 'gateway', 'menunggu', 100000, ?, ?)",
            (tenant_id, tanggal, jam, f"{tanggal}T13:27:56", dibuat_oleh),
        )
        return cur.lastrowid


def _buat_booking(tenant_id, tanggal, jam, nama):
    barber_id = db.add_barber("Barber Uji", uang_harian=0, tenant_id=tenant_id)
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO bookings (barber_id, tanggal, jam_mulai, jam_selesai, customer_nama, customer_whatsapp, "
            "total_harga, total_durasi_menit, metode_pembayaran, created_at, tenant_id) "
            "VALUES (?, ?, ?, ?, ?, '081234567890', 100000, 60, 'gateway', ?, ?)",
            (barber_id, tanggal, jam, "12:00", nama, f"{tanggal}T03:00:00", tenant_id),
        )
        return cur.lastrowid


def _rekap(tenant_id, tanggal):
    return faspay_settlement_db.buat_settlement(tenant_id, "Toko Uji", tanggal, {"id": 1, "username": "owner1"})


def _item(s, trx_id):
    return next(i for i in s["items"] if i["snap_transaction_id"] == trx_id)


def test_transaksi_pos_memakai_nomor_seperti_di_layar_kasir(single_tenant):
    tid = single_tenant["tenant_id"]
    pos_id = _buat_pos(tid, "2026-08-23")
    trx = _snap(tid, "2026-08-23T13:27:56", tipe="POS", pos_id=pos_id)
    it = _item(_rekap(tid, "2026-08-23"), trx)
    assert it["no_transaksi"] == f"POS-20260823-{pos_id:04d}"
    assert it["jenis_label"] == "Kasir (POS)"
    assert it["customer"] == "Pelanggan kasir"
    assert it["info_tambahan"] == "Dibuat oleh: kasir1"
    assert it["order_id"].startswith("POS-")          # Order ID teknis tetap ada
    assert it["waktu_wib"] == "20:27"                  # 13:27 UTC = 20:27 WIB


def test_transaksi_booking_menampilkan_nomor_booking_dan_nama_customer(single_tenant):
    tid = single_tenant["tenant_id"]
    booking_id = _buat_booking(tid, "2026-08-25", "11:00", "Budi Santoso")
    trx = _snap(tid, "2026-08-23T03:00:00", booking_id=booking_id)
    it = _item(_rekap(tid, "2026-08-23"), trx)
    assert it["no_transaksi"] == f"Booking #{booking_id}"
    assert it["jenis_label"] == "Booking"
    assert it["customer"] == "Budi Santoso"
    assert it["info_tambahan"] == "Jadwal: 25 Agu 2026 11:00"
    assert it["order_id"].startswith("BOOKING-")
    assert it["waktu_wib"] == "10:00"


def test_booking_yang_sudah_tidak_ada_tidak_membuat_error(single_tenant):
    tid = single_tenant["tenant_id"]
    trx = _snap(tid, "2026-08-23T03:00:00", booking_id=999)
    it = _item(_rekap(tid, "2026-08-23"), trx)
    assert it["no_transaksi"] == "Booking #999"
    assert it["customer"] == "-"


def test_rincian_lewat_endpoint_tenant_membawa_kolom_baru(single_tenant):
    tid = single_tenant["tenant_id"]
    pos_id = _buat_pos(tid, "2026-08-23")
    _snap(tid, "2026-08-23T13:27:56", tipe="POS", pos_id=pos_id)
    s = _rekap(tid, "2026-08-23")
    r = single_tenant["client"].get(f"/api/settlement-faspay/{s['id']}", headers=single_tenant["headers"])
    assert r.status_code == 200
    item = r.json()["items"][0]
    assert {"no_transaksi", "customer", "info_tambahan", "jenis_label", "waktu_wib", "order_id"} <= set(item)


# ----------------------------- pembagian hari WIB -----------------------------

def test_hari_wib_dihitung_dari_created_at_utc(single_tenant):
    tid = single_tenant["tenant_id"]
    malam_wib = _snap(tid, "2026-08-22T18:30:00")        # 01:30 WIB 23 Agu -> masuk 23 Agu
    akhir_hari = _snap(tid, "2026-08-23T16:59:59")       # 23:59:59 WIB 23 Agu -> masuk 23 Agu
    awal_besok = _snap(tid, "2026-08-23T17:00:00")       # 00:00 WIB 24 Agu -> BUKAN 23 Agu
    sebelum = _snap(tid, "2026-08-22T16:59:59")          # 23:59:59 WIB 22 Agu -> BUKAN 23 Agu
    ids = {t["id"] for t in faspay_settlement_db._ambil_transaksi_tenant_tanggal(tid, "2026-08-23")}
    assert ids == {malam_wib, akhir_hari}
    assert awal_besok not in ids and sebelum not in ids


def test_settlement_otomatis_mengelompokkan_per_hari_wib(single_tenant):
    tid = single_tenant["tenant_id"]
    hari_ini = datetime.now(WIB).date()
    kemarin = hari_ini - timedelta(days=1)
    # 00:30 WIB kemarin = (kemarin-1) 17:30 UTC -> masuk "kemarin" (hari WIB), bukan 2 hari lalu
    dini_hari = _snap(tid, f"{(kemarin - timedelta(days=1)).isoformat()}T17:30:00")
    # 00:30 WIB HARI INI = (kemarin) 17:30 UTC -> hari ini WIB, TIDAK ikut settlement kemarin
    _snap(tid, f"{kemarin.isoformat()}T17:30:00")
    hasil = faspay_settlement_db.jalankan_settlement_otomatis()
    assert hasil["dibuat"] == 1
    [s] = faspay_settlement_db.list_settlements(tenant_id=tid)
    assert s["tanggal"] == kemarin.isoformat()
    assert s["jumlah_transaksi"] == 1
    assert faspay_settlement_db.get_settlement(s["id"])["items"][0]["snap_transaction_id"] == dini_hari


def test_batas_berlaku_qris_tanpa_expired_at_memakai_akhir_hari_wib():
    batas = faspay_settlement_db._batas_berlaku_gateway(
        {"expired_at": None, "created_at": "2026-08-22T18:30:00"})  # 01:30 WIB 23 Agu
    assert batas == datetime(2026, 8, 23, 23, 59, 59, tzinfo=WIB)
