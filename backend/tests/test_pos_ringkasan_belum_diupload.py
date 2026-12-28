"""test_pos_ringkasan_belum_diupload.py -- dialog konfirmasi "Upload ke Rekap"
(PERMINTAAN Owner) menampilkan jumlah Transaksi POS, Booking Terverifikasi,
Barber Terkait, dan Total Transaksi yang AKAN diupload -- lihat
pos_db.ringkasan_belum_diupload() (dipakai get_transaksi_hari_ini()["belum_diupload"])."""

from datetime import datetime, time

import booking_db
import database as db
import pos_db
import rekap_gabungan_db
from booking_db import WIB, _hari_ini_wib

# Tanggal transaksi POS selalu hari ini (WIB) sungguhan, jadi jam palsu booking harus pada
# HARI YANG SAMA (jam 09:00, sebelum toko buka) -- tanggal tetap membuat test ini gagal
# begitu lewat batas "maks N hari ke depan" booking.
_WAKTU_TETAP_SEBELUM_BUKA = datetime.combine(datetime.now(WIB).date(), time(9, 0), tzinfo=WIB)


def _bayar_pos_cash(tenant_id, barber_id, service_id, tips=0):
    pos = pos_db.buat_transaksi(
        tenant_id, jasa_items=[{"barber_id": barber_id, "service_ids": [service_id], "tips": tips}],
        produk_items=[], metode_pembayaran="cash", dibuat_oleh="smoke",
    )
    return pos_db.bayar_cash(pos["id"], tenant_id, pos["total_harga"] + 100000)


def test_ringkasan_kosong_kalau_belum_ada_transaksi(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    hasil = pos_db.get_transaksi_hari_ini(tenant_id, _hari_ini_wib().isoformat())
    assert hasil["belum_diupload"] == {
        "transaksi_pos": 0, "booking_terverifikasi": 0, "barber_terkait": 0, "total_nominal": 0,
    }


def test_ringkasan_menghitung_pos_booking_barber_dan_total_lalu_nol_setelah_upload(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(booking_db, "_sekarang_wib", lambda: _WAKTU_TETAP_SEBELUM_BUKA)
    barber_a = db.add_barber("Barber Ringkasan A", tenant_id=tenant_id)
    barber_b = db.add_barber("Barber Ringkasan B", tenant_id=tenant_id)
    svc_a = db.add_service("Dry Cut Ringkasan A", 50000, tenant_id=tenant_id)
    svc_b = db.add_service("Dry Cut Ringkasan B", 70000, tenant_id=tenant_id)

    # Dua transaksi POS lunas: A (50.000 + tips 5.000), B (70.000).
    pos1 = _bayar_pos_cash(tenant_id, barber_a, svc_a, tips=5000)
    _bayar_pos_cash(tenant_id, barber_b, svc_b)
    tanggal = pos1["tanggal"]

    # Satu booking terverifikasi untuk barber A (barber yang sama, tidak menambah jumlah barber).
    booking_db.update_payment_settings(metode_aktif=["qris", "cash"], tenant_id=tenant_id)
    booking = booking_db.buat_booking(
        barber_id=barber_a, tanggal=tanggal, jam_mulai="10:00", service_ids=[svc_a],
        customer_nama="Rina", customer_whatsapp="081234567899", metode_pembayaran="cash",
        tenant_id=tenant_id,
    )
    booking_db.verifikasi_pembayaran(booking["id"], oleh="admin1")

    ringkasan = pos_db.get_transaksi_hari_ini(tenant_id, tanggal)["belum_diupload"]
    assert ringkasan["transaksi_pos"] == 2
    assert ringkasan["booking_terverifikasi"] == 1
    assert ringkasan["barber_terkait"] == 2
    assert ringkasan["total_nominal"] == 55000 + 70000 + 50000

    rekap_gabungan_db.upload_transaksi_hari_ini(tenant_id, tanggal)
    sesudah = pos_db.get_transaksi_hari_ini(tenant_id, tanggal)
    assert sesudah["belum_diupload"] == {
        "transaksi_pos": 0, "booking_terverifikasi": 0, "barber_terkait": 0, "total_nominal": 0,
    }
    assert sesudah["ada_belum_diupload"] is False
