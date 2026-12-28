"""test_booking_perf_fixes.py — perbaikan kode yang membebani server di
POS/Booking Online/Booking Mandiri (audit bug/error/server load, permintaan
Owner)
=============================================================================
Cakupan DUA temuan "nit" (performa, bukan bug fungsional) dari audit yang
Owner minta diperbaiki:

1. database.py::get_services_by_ids() -- booking_db.py (buat_booking(),
   reschedule_booking(), _hitung_total_durasi()) sebelumnya memanggil
   db.get_service(sid) SATU PER SATU di dalam loop (N query utk N service
   yang dipilih customer) -- sekarang SATU query batch, validasi aktif/
   tenant_id per service TIDAK berubah sama sekali.

2. booking_db.py::cari_booking_terbaru_whatsapp() (dipakai endpoint publik
   "Sudah Booking?", POST /api/public/booking/cek-status) sebelumnya SELALU
   fetch 300 baris terbaru tenant + normalisasi nomor WA di Python per baris
   -- sekarang ada lookup CEPAT lebih dulu lewat kolom
   customer_whatsapp_normalized yang diindeks (diisi saat booking dibuat,
   lihat booking_whatsapp_normalized_migrasi.py), fallback ke scan+
   normalisasi lama HANYA untuk booking LAMA (kolom masih NULL, dibuat
   SEBELUM migrasi ini) -- TIDAK ADA regresi fungsional, booking lama tetap
   bisa ditemukan."""

import itertools
from datetime import timedelta

import booking_db
import database as db
import tenant_db
from booking_db import _hari_ini_wib, get_conn

_urutan_unik = itertools.count(1)


def _tenant_default():
    return tenant_db.get_tenant_by_slug("mugen-hair-co")


def _siapkan_barber_dan_services(tenant_id, n_service=1, nominal=50000):
    booking_db.update_payment_settings(metode_aktif=["qris", "gateway", "cash"], tenant_id=tenant_id)
    n = next(_urutan_unik)
    barber_id = db.add_barber(f"Barber Perf T{tenant_id}-{n}", tenant_id=tenant_id)
    service_ids = [
        db.add_service(f"Service Perf T{tenant_id}-{n}-{i}", nominal + i * 1000, tenant_id=tenant_id)
        for i in range(n_service)
    ]
    return barber_id, service_ids


# ============================= (5) get_services_by_ids() batch =============================

def test_get_services_by_ids_mengembalikan_semua_yang_diminta(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    _, service_ids = _siapkan_barber_dan_services(tenant_id, n_service=3)

    hasil = db.get_services_by_ids(service_ids)
    assert set(hasil.keys()) == set(service_ids)
    for sid in service_ids:
        assert hasil[sid]["id"] == sid
        assert hasil[sid]["tenant_id"] == tenant_id


def test_get_services_by_ids_id_tidak_dikenal_tidak_ikut_jadi_key(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    _, service_ids = _siapkan_barber_dan_services(tenant_id, n_service=1)

    hasil = db.get_services_by_ids(service_ids + [999999])
    assert set(hasil.keys()) == set(service_ids)


def test_get_services_by_ids_kosong_tidak_query(single_tenant):
    assert db.get_services_by_ids([]) == {}


def test_buat_booking_multi_service_total_tetap_benar_setelah_batch(single_tenant):
    """Regresi: hasil akhir buat_booking() (total_harga/total_durasi/daftar
    service) HARUS identik dengan sebelum batching -- termasuk saat
    service_ids mengandung id yang SAMA dua kali (dua unit service yang
    sama dalam satu booking)."""
    tenant_id = single_tenant["tenant_id"]
    barber_id, service_ids = _siapkan_barber_dan_services(tenant_id, n_service=3, nominal=50000)
    tanggal = (_hari_ini_wib() + timedelta(days=1)).isoformat()

    booking = booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal, jam_mulai="10:00",
        service_ids=[service_ids[0], service_ids[1], service_ids[2], service_ids[0]],
        customer_nama="Budi", customer_whatsapp="081234567890", metode_pembayaran="cash",
        tenant_id=tenant_id,
    )
    assert booking["total_harga"] == 50000 + 51000 + 52000 + 50000
    # daftar_service = teks nama service dipisah koma (satu per unit, id yang sama muncul dua kali)
    assert len(booking["daftar_service"].split(", ")) == 4


def test_buat_booking_service_tidak_aktif_tetap_ditolak(single_tenant):
    """Validasi aktif/tenant_id per service TIDAK berubah oleh batching --
    service nonaktif tetap menolak booking."""
    tenant_id = single_tenant["tenant_id"]
    barber_id, service_ids = _siapkan_barber_dan_services(tenant_id, n_service=1)
    with get_conn() as conn:
        conn.execute("UPDATE services SET aktif = 0 WHERE id = ?", (service_ids[0],))

    tanggal = (_hari_ini_wib() + timedelta(days=1)).isoformat()
    import pytest
    with pytest.raises(ValueError, match="tidak ditemukan atau tidak aktif"):
        booking_db.buat_booking(
            barber_id=barber_id, tanggal=tanggal, jam_mulai="10:00", service_ids=service_ids,
            customer_nama="Budi", customer_whatsapp="081234567890", metode_pembayaran="cash",
            tenant_id=tenant_id,
        )


# ============================= (6) cari_booking_terbaru_whatsapp() =============================

def test_cek_status_format_nomor_wa_berbeda_tetap_ketemu(app_client):
    """Lookup cepat (kolom customer_whatsapp_normalized) HARUS tetap
    menormalisasi format -- 08xx vs 628xx dianggap SAMA, sama seperti
    perilaku scan lama."""
    tenant = _tenant_default()
    barber_id, service_ids = _siapkan_barber_dan_services(tenant["id"])
    tanggal = (_hari_ini_wib() + timedelta(days=1)).isoformat()
    booking = booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal, jam_mulai="10:00", service_ids=service_ids,
        customer_nama="Budi", customer_whatsapp="081234567890", metode_pembayaran="cash",
        tenant_id=tenant["id"],
    )

    r = app_client.post("/api/public/booking/cek-status", params={"tenant": "mugen-hair-co"},
                         json={"whatsapp": "6281234567890"})
    assert r.status_code == 200, r.text
    hasil = r.json()
    assert hasil["ditemukan"] is True
    assert hasil["nomor_transaksi"] == booking["nomor_transaksi"]


def test_cek_status_booking_lama_tanpa_kolom_normalized_tetap_ketemu(app_client):
    """Fallback scan+normalisasi lama HARUS tetap jalan untuk baris yang
    customer_whatsapp_normalized-nya NULL (mensimulasikan booking yang
    dibuat SEBELUM migrasi ini ada) -- TIDAK ADA regresi."""
    tenant = _tenant_default()
    barber_id, service_ids = _siapkan_barber_dan_services(tenant["id"])
    tanggal = (_hari_ini_wib() + timedelta(days=1)).isoformat()
    booking = booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal, jam_mulai="10:00", service_ids=service_ids,
        customer_nama="Rina", customer_whatsapp="081298765432", metode_pembayaran="cash",
        tenant_id=tenant["id"],
    )
    with get_conn() as conn:
        conn.execute("UPDATE bookings SET customer_whatsapp_normalized = NULL WHERE id = ?", (booking["id"],))

    r = app_client.post("/api/public/booking/cek-status", params={"tenant": "mugen-hair-co"},
                         json={"whatsapp": "081298765432"})
    assert r.status_code == 200, r.text
    hasil = r.json()
    assert hasil["ditemukan"] is True
    assert hasil["nomor_transaksi"] == booking["nomor_transaksi"]


def test_cek_status_nomor_tidak_ditemukan(app_client):
    _tenant_default()
    r = app_client.post("/api/public/booking/cek-status", params={"tenant": "mugen-hair-co"},
                         json={"whatsapp": "089900001111"})
    assert r.status_code == 200, r.text
    assert r.json()["ditemukan"] is False
