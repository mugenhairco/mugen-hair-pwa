"""test_durasi_service_interval.py — Regresi PERMINTAAN Owner (dropdown
Interval Slot 30/60 menit + dropdown Durasi Layanan kelipatan interval,
maks 240 menit/4 jam):

1. update_booking_settings(): interval_menit hanya boleh 30 atau 60.
2. update_booking_settings(): ganti interval DITOLAK kalau ada layanan
   tenant ini yang durasinya jadi tidak kelipatan interval baru.
3. pengaturan_service.set_durasi()/tambah_service_lengkap()/
   update_service_lengkap(): durasi WAJIB kelipatan interval tenant ini,
   maks 240 menit.
4. durasi_service_migrasi: layanan LAMA (dari sebelum validasi ini ada,
   disimulasikan lewat UPDATE langsung) dibulatkan ke kelipatan TERDEKAT,
   idempotent, tidak menyentuh yang sudah rapi.
"""

import pytest

import booking_db
import database as db
import pengaturan_service


def test_update_booking_settings_interval_hanya_30_atau_60(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    with pytest.raises(ValueError):
        booking_db.update_booking_settings(interval_menit=45, tenant_id=tenant_id)
    with pytest.raises(ValueError):
        booking_db.update_booking_settings(interval_menit=15, tenant_id=tenant_id)
    with pytest.raises(ValueError):
        booking_db.update_booking_settings(interval_menit=90, tenant_id=tenant_id)
    # 30 dan 60 harus diterima.
    booking_db.update_booking_settings(interval_menit=30, tenant_id=tenant_id)
    assert booking_db.get_booking_settings(tenant_id=tenant_id)["interval_menit"] == 30
    booking_db.update_booking_settings(interval_menit=60, tenant_id=tenant_id)
    assert booking_db.get_booking_settings(tenant_id=tenant_id)["interval_menit"] == 60


def test_ganti_interval_ditolak_kalau_ada_layanan_tidak_sesuai_kelipatan(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    booking_db.update_booking_settings(interval_menit=30, tenant_id=tenant_id)
    # Durasi 90 menit sah untuk interval 30 (90 % 30 == 0), TAPI bukan
    # kelipatan 60 (90 % 60 != 0) -- ganti interval ke 60 harus ditolak.
    service_id = pengaturan_service.tambah_service_lengkap(
        "Coloring 90mnt", 150000, durasi_menit=90, tenant_id=tenant_id,
    )
    with pytest.raises(ValueError, match="Coloring 90mnt"):
        booking_db.update_booking_settings(interval_menit=60, tenant_id=tenant_id)
    # Interval TIDAK berubah setelah ditolak.
    assert booking_db.get_booking_settings(tenant_id=tenant_id)["interval_menit"] == 30

    # Sesuaikan durasi layanan itu dulu (jadi 120, kelipatan 60) -- ganti
    # interval sekarang harus berhasil.
    pengaturan_service.update_service_lengkap(service_id, durasi_menit=120)
    booking_db.update_booking_settings(interval_menit=60, tenant_id=tenant_id)
    assert booking_db.get_booking_settings(tenant_id=tenant_id)["interval_menit"] == 60


def test_ganti_interval_tidak_terganggu_layanan_tenant_lain(two_tenants):
    """Layanan tenant B yang tidak sesuai kelipatan TIDAK BOLEH menghalangi
    tenant A ganti interval -- isolasi multi-tenant."""
    tenant_a = two_tenants["tenant_a"]
    tenant_b = two_tenants["tenant_b"]
    booking_db.update_booking_settings(interval_menit=30, tenant_id=tenant_b)
    pengaturan_service.tambah_service_lengkap("Layanan B", 50000, durasi_menit=90, tenant_id=tenant_b)

    # Tenant A tidak punya layanan tidak sesuai apa pun -- ganti interval
    # harus mulus walau tenant B punya layanan 90 menit.
    booking_db.update_booking_settings(interval_menit=60, tenant_id=tenant_a)
    assert booking_db.get_booking_settings(tenant_id=tenant_a)["interval_menit"] == 60


def test_durasi_layanan_harus_kelipatan_interval_tenant(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    # Interval default (belum pernah diatur) = 60 menit.
    with pytest.raises(ValueError):
        pengaturan_service.tambah_service_lengkap("Layanan 45mnt", 50000, durasi_menit=45, tenant_id=tenant_id)
    with pytest.raises(ValueError):
        pengaturan_service.tambah_service_lengkap("Layanan 90mnt", 50000, durasi_menit=90, tenant_id=tenant_id)
    # Lebih dari 240 menit (4 jam) ditolak walau kelipatan interval.
    with pytest.raises(ValueError):
        pengaturan_service.tambah_service_lengkap("Layanan 300mnt", 50000, durasi_menit=300, tenant_id=tenant_id)
    # Kelipatan 60 menit sah.
    service_id = pengaturan_service.tambah_service_lengkap(
        "Layanan 120mnt", 50000, durasi_menit=120, tenant_id=tenant_id,
    )
    assert db.get_service(service_id)["durasi_menit"] == 120

    # update_service_lengkap() -- aturan sama.
    with pytest.raises(ValueError):
        pengaturan_service.update_service_lengkap(service_id, durasi_menit=100)
    pengaturan_service.update_service_lengkap(service_id, durasi_menit=240)
    assert db.get_service(service_id)["durasi_menit"] == 240


def test_durasi_layanan_kelipatan_interval_30_mengizinkan_90(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    booking_db.update_booking_settings(interval_menit=30, tenant_id=tenant_id)
    service_id = pengaturan_service.tambah_service_lengkap(
        "Coloring", 150000, durasi_menit=90, tenant_id=tenant_id,
    )
    assert db.get_service(service_id)["durasi_menit"] == 90


def test_migrasi_bulatkan_durasi_service_lama_tidak_rapi(single_tenant):
    import durasi_service_migrasi

    tenant_id = single_tenant["tenant_id"]
    # Interval tenant ini = 60 (default, belum pernah diatur).
    # Simulasikan layanan LAMA (sebelum validasi ada) dengan durasi 45
    # menit -- lewat UPDATE langsung (BUKAN set_durasi(), yang sekarang
    # sudah menolak nilai itu), supaya tabrakannya sungguhan.
    service_id = pengaturan_service.tambah_service_lengkap(
        "Layanan Lama", 50000, durasi_menit=60, tenant_id=tenant_id,
    )
    with db.get_conn() as conn:
        conn.execute("UPDATE services SET durasi_menit = 45 WHERE id = ?", (service_id,))

    with db.get_conn() as conn:
        durasi_service_migrasi._bulatkan_durasi_service_tidak_rapi(conn)

    # round(45/60) = round(0.75) = 1 -> dibulatkan ke 60 (kelipatan terdekat).
    assert db.get_service(service_id)["durasi_menit"] == 60


def test_migrasi_tidak_menyentuh_durasi_yang_sudah_rapi(single_tenant):
    import durasi_service_migrasi

    tenant_id = single_tenant["tenant_id"]
    service_id = pengaturan_service.tambah_service_lengkap(
        "Layanan Rapi", 50000, durasi_menit=180, tenant_id=tenant_id,
    )
    with db.get_conn() as conn:
        durasi_service_migrasi._bulatkan_durasi_service_tidak_rapi(conn)
    assert db.get_service(service_id)["durasi_menit"] == 180


def test_migrasi_idempotent_dipanggil_berkali_kali(single_tenant):
    import durasi_service_migrasi

    tenant_id = single_tenant["tenant_id"]
    service_id = pengaturan_service.tambah_service_lengkap(
        "Layanan Lama 2", 50000, durasi_menit=60, tenant_id=tenant_id,
    )
    with db.get_conn() as conn:
        conn.execute("UPDATE services SET durasi_menit = 100 WHERE id = ?", (service_id,))

    with db.get_conn() as conn:
        durasi_service_migrasi._bulatkan_durasi_service_tidak_rapi(conn)
    hasil_pertama = db.get_service(service_id)["durasi_menit"]
    # round(100/60) = round(1.667) = 2 -> 120 menit.
    assert hasil_pertama == 120

    with db.get_conn() as conn:
        durasi_service_migrasi._bulatkan_durasi_service_tidak_rapi(conn)
    assert db.get_service(service_id)["durasi_menit"] == hasil_pertama
