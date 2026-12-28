"""test_pembayaran_terlambat.py — Pembayaran masuk SETELAH transaksi ditutup
(admin membatalkan booking / kedaluwarsa 15 menit), customer tetap memindai QR yang sama.

Cakupan: kabar PAID ditolak (booking tidak dihidupkan lagi) tetapi owner langsung diberi
tahu lewat push (sekali saja, retry tidak mengirim ulang); baris langsung tampil
"Dibayar Terlambat" / Perlu Tindakan di rekap (hari berjalan, rincian, dan daftar rekap)
tanpa menunggu pemeriksaan malam hari; transaksi yang tidak pernah dibayar tidak ikut tertandai."""

from datetime import datetime, timedelta

import faspay_settlement_db
import push_service
import snap_payment_db
import snap_webhook
from database import get_conn

WIB = faspay_settlement_db.WIB


def _buat(tenant_id, *, status, tipe=snap_payment_db.TRANSACTION_TYPE_BOOKING, amount=75000, created_at=None):
    kwargs = {"booking_id": 1} if tipe == snap_payment_db.TRANSACTION_TYPE_BOOKING else {"pos_transaksi_id": 1}
    trx = snap_payment_db.buat_transaksi(tipe, tenant_id, amount, channel="qris", channel_code="QRIS-X", **kwargs)
    snap_payment_db.catat_hasil_create_transaction(trx["id"], provider_transaction_id=f"PROV-{trx['id']}")
    if status != "CREATED":
        snap_payment_db.update_status(trx["id"], status, sumber="test")
    if created_at:
        with get_conn() as conn:
            conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id = ?", (created_at, trx["id"]))
    return trx["id"]


def _push_ditangkap(monkeypatch):
    terkirim = []
    monkeypatch.setattr(push_service, "kirim_ke_role", lambda *a, **k: terkirim.append((a, k)) or 1)
    return terkirim


def test_pembayaran_masuk_setelah_dibatalkan_ditolak_tapi_owner_diberi_tahu_sekali(single_tenant, monkeypatch):
    terkirim = _push_ditangkap(monkeypatch)
    trx_id = _buat(single_tenant["tenant_id"], status="CANCELLED")

    trx = snap_payment_db.get_transaksi(trx_id)
    hasil = snap_webhook.terapkan_status_transaksi(trx, "PAID", sumber="webhook")
    assert hasil["status"] == "CANCELLED"  # transaksi/booking TIDAK dihidupkan kembali
    assert len(terkirim) == 1
    (args, kwargs) = terkirim[0]
    assert args[0] == single_tenant["tenant_id"] and args[1] == ["admin", "staff"]
    assert kwargs["title"] == "Pembayaran Masuk, Booking Sudah Dibatalkan"
    assert "Rp 75.000" in kwargs["body"] and "pengembalian dana" in kwargs["body"]
    assert kwargs["jenis"] == "pembayaran_terlambat"

    # retry webhook yang sama: tidak mengirim notifikasi lagi
    snap_webhook.terapkan_status_transaksi(snap_payment_db.get_transaksi(trx_id), "PAID", sumber="webhook")
    assert len(terkirim) == 1
    assert snap_payment_db.jumlah_pembayaran_diabaikan(trx_id) == 2


def test_pembayaran_masuk_setelah_kedaluwarsa_juga_diberi_tahu(single_tenant, monkeypatch):
    terkirim = _push_ditangkap(monkeypatch)
    trx_id = _buat(single_tenant["tenant_id"], status="EXPIRED")
    hasil = snap_webhook.terapkan_status_transaksi(snap_payment_db.get_transaksi(trx_id), "PAID", sumber="webhook")
    assert hasil["status"] == "EXPIRED"
    assert len(terkirim) == 1


def test_kegagalan_kirim_push_tidak_menggagalkan_webhook(single_tenant, monkeypatch):
    def _rusak(*a, **k):
        raise RuntimeError("push mati")
    monkeypatch.setattr(push_service, "kirim_ke_role", _rusak)
    trx_id = _buat(single_tenant["tenant_id"], status="CANCELLED")
    hasil = snap_webhook.terapkan_status_transaksi(snap_payment_db.get_transaksi(trx_id), "PAID", sumber="webhook")
    assert hasil["status"] == "CANCELLED"  # tidak melempar


def test_status_bukan_paid_pada_transaksi_tertutup_tidak_memicu_notifikasi(single_tenant, monkeypatch):
    terkirim = _push_ditangkap(monkeypatch)
    trx_id = _buat(single_tenant["tenant_id"], status="CANCELLED")
    snap_webhook.terapkan_status_transaksi(snap_payment_db.get_transaksi(trx_id), "EXPIRED", sumber="webhook")
    assert terkirim == []
    assert snap_payment_db.ids_dibayar_setelah_ditutup([trx_id]) == set()


def test_ids_dibayar_setelah_ditutup_hanya_yang_pernah_dibayar(single_tenant, monkeypatch):
    _push_ditangkap(monkeypatch)
    tid = single_tenant["tenant_id"]
    terlambat = _buat(tid, status="CANCELLED")
    tidak_dibayar = _buat(tid, status="CANCELLED")
    snap_webhook.terapkan_status_transaksi(snap_payment_db.get_transaksi(terlambat), "PAID", sumber="webhook")
    assert snap_payment_db.ids_dibayar_setelah_ditutup([terlambat, tidak_dibayar, None]) == {terlambat}
    assert snap_payment_db.ids_dibayar_setelah_ditutup([]) == set()


def test_rekap_hari_berjalan_langsung_menampilkan_dibayar_terlambat(single_tenant, monkeypatch):
    _push_ditangkap(monkeypatch)
    tid = single_tenant["tenant_id"]
    terlambat = _buat(tid, status="CANCELLED")
    batal_biasa = _buat(tid, status="CANCELLED")
    snap_webhook.terapkan_status_transaksi(snap_payment_db.get_transaksi(terlambat), "PAID", sumber="webhook")

    preview = faspay_settlement_db.preview_hari_berjalan(tid)
    it = next(i for i in preview["items"] if i["snap_transaction_id"] == terlambat)
    assert it["kategori"] == "perlu_tindakan"
    assert (it["status_transaksi_label"], it["status_transaksi_warna"]) == ("Dibayar Terlambat", "merah")
    assert "Dibayar setelah booking dibatalkan atau melewati batas waktu 15 menit" in it["keterangan"]
    assert it["ada_perbedaan"] is True

    biasa = next(i for i in preview["items"] if i["snap_transaction_id"] == batal_biasa)
    assert biasa["kategori"] == "tidak_dibayar"
    assert biasa["status_transaksi_label"] == "Dibatalkan"
    assert biasa["keterangan"].startswith("Dibatalkan sebelum dibayar")
    assert preview["jumlah_perlu_tindakan"] == 1 and preview["jumlah_tidak_dibayar"] == 1


def test_rekap_tersimpan_dan_daftar_rekap_menghitung_dibayar_terlambat(single_tenant, monkeypatch):
    _push_ditangkap(monkeypatch)
    tid = single_tenant["tenant_id"]
    kemarin = (datetime.now(WIB).date() - timedelta(days=1)).isoformat()
    trx_id = _buat(tid, status="CANCELLED", created_at=f"{kemarin}T03:00:00")  # 10:00 WIB kemarin
    snap_webhook.terapkan_status_transaksi(snap_payment_db.get_transaksi(trx_id), "PAID", sumber="webhook")

    s = faspay_settlement_db.buat_settlement(tid, "Toko Uji", kemarin, {"id": 1, "username": "owner1"})
    detail = faspay_settlement_db.get_settlement(s["id"], tenant_id=tid)
    it = next(i for i in detail["items"] if i["snap_transaction_id"] == trx_id)
    assert it["status_transaksi_label"] == "Dibayar Terlambat"
    assert detail["jumlah_perlu_tindakan"] == 1 and detail["status_tampil"] == "perlu_tindakan"

    daftar = faspay_settlement_db.list_settlements(tenant_id=tid, tanggal=kemarin)
    assert daftar[0]["jumlah_perlu_tindakan"] == 1
    assert daftar[0]["nominal_perlu_tindakan"] == 75000
    assert daftar[0]["jumlah_tidak_dibayar"] == 0


def test_keterangan_singkat_dua_tiga_kata_untuk_pemilik_toko(single_tenant, monkeypatch):
    _push_ditangkap(monkeypatch)
    tid = single_tenant["tenant_id"]
    expired = _buat(tid, status="EXPIRED")
    gagal = _buat(tid, status="FAILED")
    batal = _buat(tid, status="CANCELLED")
    lunas = _buat(tid, status="PAID")
    menunggu = _buat(tid, status="PENDING")
    terlambat = _buat(tid, status="CANCELLED")
    snap_webhook.terapkan_status_transaksi(snap_payment_db.get_transaksi(terlambat), "PAID", sumber="webhook")

    items = {i["snap_transaction_id"]: i for i in faspay_settlement_db.preview_hari_berjalan(tid)["items"]}
    assert items[expired]["keterangan_singkat"] == "Tidak ada pembayaran"
    assert items[gagal]["keterangan_singkat"] == "Pembayaran gagal"
    assert items[batal]["keterangan_singkat"] == "Batal sebelum bayar"
    assert items[terlambat]["keterangan_singkat"] == "Uang sudah masuk"
    assert items[lunas]["keterangan_singkat"] == ""
    assert items[menunggu]["keterangan_singkat"] == ""
    for i in items.values():
        assert len(i["keterangan_singkat"].split()) <= 3
    # penjelasan lengkap tetap tersedia (Super Admin / tooltip)
    assert items[expired]["keterangan"].startswith("Tidak ada pembayaran sampai batas waktu 15 menit")
