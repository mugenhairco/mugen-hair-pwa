"""test_booking_libur_mingguan.py — Requirement Owner: Barber Holiday diganti
dari input tanggal manual jadi jadwal libur MINGGUAN rutin per barber.
Cakupan: set_hari_libur_mingguan() validasi, is_barber_libur() additive-OR
(tanggal manual absensi_libur TETAP mutlak, TIDAK berubah), override
Check In (barber yang benar-benar masuk di hari libur mingguannya sendiri
TIDAK dianggap libur), efek ke hitung_slot()."""

from datetime import timedelta

import booking_db
import database as db
from booking_db import _hari_ini_wib


def _barber(tenant_id, username="libur1"):
    return db.add_barber(f"Barber {username}", tenant_id=tenant_id)


def _tanggal_hari(nama_hari_target, offset_awal=0):
    """Cari tanggal terdekat (mulai offset_awal hari dari sekarang) yang
    jatuh pada nama_hari_target ("senin".."minggu")."""
    idx_target = booking_db.HARI_LIST.index(nama_hari_target)
    tanggal = _hari_ini_wib() + timedelta(days=offset_awal)
    while tanggal.weekday() != idx_target:
        tanggal += timedelta(days=1)
    return tanggal.isoformat()


def test_set_hari_libur_mingguan_menolak_hari_tidak_valid(single_tenant):
    import pytest
    tenant_id = single_tenant["tenant_id"]
    barber_id = _barber(tenant_id)
    with pytest.raises(ValueError):
        booking_db.set_hari_libur_mingguan(barber_id, ["senin", "bukan_hari"])


def test_set_hari_libur_mingguan_barber_tidak_ditemukan(single_tenant):
    import pytest
    with pytest.raises(ValueError):
        booking_db.set_hari_libur_mingguan(999999, ["senin"])


def test_is_barber_libur_true_pada_hari_libur_mingguan_setiap_minggu(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = _barber(tenant_id)
    booking_db.set_hari_libur_mingguan(barber_id, ["selasa"])

    selasa_ini = _tanggal_hari("selasa", offset_awal=1)
    selasa_depan = _tanggal_hari("selasa", offset_awal=8)
    assert booking_db.is_barber_libur(barber_id, selasa_ini) is True
    assert booking_db.is_barber_libur(barber_id, selasa_depan) is True

    senin = _tanggal_hari("senin", offset_awal=1)
    assert booking_db.is_barber_libur(barber_id, senin) is False


def test_is_barber_libur_tetap_true_untuk_tanggal_manual_absensi_libur(single_tenant):
    """Regresi additive-OR: tanggal manual (Cuti & Izin, absensi_libur)
    TIDAK boleh berubah perilakunya sama sekali oleh fitur jadwal mingguan
    ini -- barber TANPA jadwal mingguan apa pun tetap libur di tanggal yang
    ditandai manual."""
    tenant_id = single_tenant["tenant_id"]
    barber_id = _barber(tenant_id)
    tanggal = (_hari_ini_wib() + timedelta(days=3)).isoformat()
    db.tandai_libur(barber_id, tanggal)

    assert booking_db.is_barber_libur(barber_id, tanggal) is True


def test_is_barber_libur_false_jika_sudah_checkin_pada_hari_libur_mingguan(single_tenant):
    """Klarifikasi eksplisit Owner: barber yang Check In pada hari libur
    mingguannya sendiri (shift tukar dadakan) otomatis TIDAK dianggap libur
    hari itu -- baik untuk Booking maupun Auto-Libur payroll."""
    tenant_id = single_tenant["tenant_id"]
    barber_id = _barber(tenant_id)
    booking_db.set_hari_libur_mingguan(barber_id, ["selasa"])
    selasa = _tanggal_hari("selasa", offset_awal=1)
    assert booking_db.is_barber_libur(barber_id, selasa) is True

    with booking_db.get_conn() as conn:
        conn.execute(
            "INSERT INTO attendance_logs (barber_id, tanggal, check_in_at, created_at, tenant_id) "
            "VALUES (?, ?, ?, ?, ?)",
            (barber_id, selasa, "2026-01-01T09:00:00", "2026-01-01T09:00:00", tenant_id),
        )

    assert booking_db.is_barber_libur(barber_id, selasa) is False


def test_hitung_slot_semua_closed_pada_hari_libur_mingguan_barber(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = _barber(tenant_id)
    service_id = db.add_service("Cukur Libur Mingguan", 50000, tenant_id=tenant_id)
    booking_db.set_hari_libur_mingguan(barber_id, ["rabu"])
    rabu = _tanggal_hari("rabu", offset_awal=1)

    hasil = booking_db.hitung_slot(barber_id, rabu, [service_id], tenant_id=tenant_id)
    assert hasil["barber_libur"] is True
    assert all(s["status"] == "closed" for s in hasil["slots"])


# ============================= Regresi API: hari_libur_mingguan harus LIST, bukan string JSON mentah =============================
# BUGFIX laporan Owner: centang hari libur di tab Barber Holiday, klik
# Simpan, refresh halaman -- centangnya hilang lagi, padahal tersimpan
# benar di database. Akar masalah: SELECT * di database.py::get_barbers()/
# get_barber() membawa kolom hari_libur_mingguan APA ADANYA (TEKS JSON,
# mis. '["senin"]'), lalu routers/input_data.py::_tanpa_kolom_biner() &
# routers/booking.py::_barber_publik() (dua titik serialisasi API untuk
# field ini) meneruskannya mentah ke frontend. pages/booking.js::
# renderBarberHoliday() memakai `new Set(b.hari_libur_mingguan)` -- kalau
# diberi STRING (bukan array), Set memecahnya PER-KARAKTER, jadi
# `.has("senin")` SELALU false walau data sungguhan tersimpan benar. Test
# di bawah mengunci KEDUA endpoint supaya field ini SELALU berupa list
# Python asli (ikut ter-serialize jadi JSON array, bukan JSON string) di
# respons API, bukan hanya diuji lewat pemanggilan fungsi booking_db.py
# langsung (yang tidak pernah melewati lapisan serialisasi API ini sama
# sekali, makanya bug ini lolos sebelumnya).

def test_put_hari_libur_respons_list_bukan_string(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    barber_id = _barber(single_tenant["tenant_id"])

    r = client.put(f"/api/booking/barber/{barber_id}/hari-libur", json={"hari_list": ["senin", "selasa"]},
                    headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["hari_libur_mingguan"] == ["senin", "selasa"]


def test_get_input_data_barbers_hari_libur_mingguan_list_bukan_string(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    barber_id = _barber(single_tenant["tenant_id"])
    booking_db.set_hari_libur_mingguan(barber_id, ["minggu"])

    r = client.get("/api/input-data/barbers", headers=headers)
    assert r.status_code == 200, r.text
    barber = next(b for b in r.json() if b["id"] == barber_id)
    assert barber["hari_libur_mingguan"] == ["minggu"]


def test_get_input_data_barbers_hari_libur_mingguan_kosong_tetap_list(single_tenant):
    """Barber yang belum pernah diatur jadwal libur mingguannya sama sekali
    (default kolom '[]') HARUS tetap balas list kosong, bukan string '[]'."""
    client, headers = single_tenant["client"], single_tenant["headers"]
    barber_id = _barber(single_tenant["tenant_id"])

    r = client.get("/api/input-data/barbers", headers=headers)
    assert r.status_code == 200, r.text
    barber = next(b for b in r.json() if b["id"] == barber_id)
    assert barber["hari_libur_mingguan"] == []


# ============================= Regresi: hapus hari dari pola mingguan harus membersihkan baris yang SUDAH TERLANJUR dimaterialisasi =============================
# BUGFIX laporan Owner (tenant Mugen): barber punya hari ini di pola libur
# mingguan -> Owner sempat buka Rekap/Dashboard hari ini (memicu
# kuota_libur_db.pastikan_libur_mingguan_tercatat(), membuat baris NYATA
# absensi_libur(sumber='libur_mingguan') untuk HARI INI) -> Owner lalu
# mengosongkan pola mingguannya lewat tab Barber Holiday, mengira hari ini
# otomatis ikut terbuka lagi -- TERNYATA TIDAK: booking hari ini tetap
# ditolak "Barber sedang libur" walau tab Barber Holiday sudah tampil
# kosong, karena is_barber_libur() membaca absensi_libur (baris basi itu)
# LEBIH DULU, dan set_hari_libur_mingguan() SEBELUMNYA hanya menulis ulang
# barbers.hari_libur_mingguan tanpa pernah membersihkan baris yang sudah
# terlanjur dimaterialisasi dari pola LAMA.

def test_hapus_hari_dari_pola_mingguan_membersihkan_baris_basi_hari_ini(single_tenant):
    import kuota_libur_db
    tenant_id = single_tenant["tenant_id"]
    barber_id = _barber(single_tenant["tenant_id"])
    hari_ini_iso = _hari_ini_wib().isoformat()
    hari_ini_nama = booking_db.HARI_LIST[_hari_ini_wib().weekday()]

    booking_db.set_hari_libur_mingguan(barber_id, [hari_ini_nama])
    # Simulasikan Owner sempat membuka Rekap/Dashboard SEBELUM mengosongkan
    # pola -- memaksa baris absensi_libur(sumber='libur_mingguan') hari ini
    # BENAR-BENAR tercatat (bukan cuma status terhitung di tempat).
    kuota_libur_db.pastikan_libur_mingguan_tercatat(barber_id, tenant_id, hari_ini_iso, hari_ini_iso)
    with booking_db.get_conn() as conn:
        baris = conn.execute(
            "SELECT sumber FROM absensi_libur WHERE barber_id = ? AND tanggal = ?",
            (barber_id, hari_ini_iso),
        ).fetchone()
    assert baris is not None and baris["sumber"] == "libur_mingguan"
    assert booking_db.is_barber_libur(barber_id, hari_ini_iso) is True

    # Owner mengosongkan pola mingguan -- hari_ini_nama DIHAPUS dari daftar.
    booking_db.set_hari_libur_mingguan(barber_id, [])

    assert booking_db.is_barber_libur(barber_id, hari_ini_iso) is False
    with booking_db.get_conn() as conn:
        baris = conn.execute(
            "SELECT 1 FROM absensi_libur WHERE barber_id = ? AND tanggal = ?",
            (barber_id, hari_ini_iso),
        ).fetchone()
    assert baris is None


def test_hapus_hari_lain_dari_pola_mingguan_tidak_menyentuh_baris_hari_yang_masih_ada(single_tenant):
    """Regresi scoping: menghapus SATU hari dari pola (mis. Owner cuma
    mengosongkan hari lain, hari ini tetap dipertahankan) TIDAK BOLEH ikut
    menghapus baris basi hari ini yang masih relevan -- hanya hari yang
    BENAR-BENAR dihapus dari daftar yang baris materialized-nya dibersihkan."""
    import kuota_libur_db
    tenant_id = single_tenant["tenant_id"]
    barber_id = _barber(single_tenant["tenant_id"])
    hari_ini_iso = _hari_ini_wib().isoformat()
    hari_ini_nama = booking_db.HARI_LIST[_hari_ini_wib().weekday()]
    hari_lain_nama = next(h for h in booking_db.HARI_LIST if h != hari_ini_nama)

    booking_db.set_hari_libur_mingguan(barber_id, [hari_ini_nama, hari_lain_nama])
    kuota_libur_db.pastikan_libur_mingguan_tercatat(barber_id, tenant_id, hari_ini_iso, hari_ini_iso)
    assert booking_db.is_barber_libur(barber_id, hari_ini_iso) is True

    # Hapus hari_lain_nama saja -- hari_ini_nama TETAP ada di daftar baru.
    booking_db.set_hari_libur_mingguan(barber_id, [hari_ini_nama])

    assert booking_db.is_barber_libur(barber_id, hari_ini_iso) is True
    with booking_db.get_conn() as conn:
        baris = conn.execute(
            "SELECT sumber FROM absensi_libur WHERE barber_id = ? AND tanggal = ?",
            (barber_id, hari_ini_iso),
        ).fetchone()
    assert baris is not None and baris["sumber"] == "libur_mingguan"
