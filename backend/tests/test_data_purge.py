"""test_data_purge.py — FITUR Pembersihan Data Bulanan Otomatis: test suite.
=============================================================================
Cakupan: database.py::arsipkan_dan_hapus_mutasi_lama() (carry-forward saldo
Produk), slip_gaji_db.py::hapus_slip_gaji_sebelum() (hapus TANPA PANDANG
STATUS + lepas rujukan kasbon_pembayaran TANPA membalikkan saldo),
jobdesk_db.py::hapus_riwayat_pekerjaan_sebelum() (Riwayat Pekerjaan Kru,
PERMINTAAN Owner -- tanpa arsip PDF), dan data_purge_db.py::
jalankan_pembersihan() end-to-end (penjaga TANGGAL_JALAN, cutoff "tanggal
< awal bulan berjalan", email arsip all-or-nothing untuk Transaksi/
Absensi/Produk, kategori tanpa PDF selalu terhapus terlepas dari hasil
email, idempotensi "by construction")."""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

import attendance_db
import booking_db
import data_non_barber_db
import data_purge_db
import database
import izin_cuti_db
import jobdesk_db
import kasbon_db
import kuota_libur_db
import slip_gaji_db
import tenant_db

WIB = ZoneInfo("Asia/Jakarta")


def _set_created_at(tenant_id, tanggal):
    with database.get_conn() as conn:
        conn.execute("UPDATE tenants SET created_at = ? WHERE id = ?", (tanggal, tenant_id))


def _set_email(tenant_id, email):
    with database.get_conn() as conn:
        conn.execute("UPDATE tenants SET email = ? WHERE id = ?", (email, tenant_id))


def _insert_riwayat_pekerjaan(tenant_id, jobdesk_id, barber_id, nama, tanggal):
    """Insert baris jobdesk_completion LANGSUNG ke tabel (pola SAMA seperti
    _mutasi_lama() di atas) -- tandai_selesai() SELALU memakai waktu
    SERVER SAAT INI (attendance_db._sekarang_wib()), tidak ada parameter
    tanggal lampau, jadi tidak bisa dipakai utk menyiapkan data riwayat
    bulan-bulan lalu di test ini."""
    selesai_at = f"{tanggal}T10:00:00+07:00"
    with database.get_conn() as conn:
        conn.execute(
            "INSERT INTO jobdesk_completion (tenant_id, jobdesk_id, nama_snapshot, barber_id, tanggal, "
            "periode_mulai, status, selesai_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, 'selesai', ?, ?)",
            (tenant_id, jobdesk_id, nama, barber_id, tanggal, selesai_at, selesai_at),
        )


def _mutasi_lama(produk_id, tanggal, tipe, jumlah):
    """Insert mutasi produk LANGSUNG ke tabel, TIDAK lewat
    restock_produk()/jual_produk()/tester_produk() -- fungsi-fungsi itu
    sekarang menolak tanggal lebih dari 2 hari ke belakang (PERMINTAAN
    Owner, lihat _validasi_tanggal_mutasi_produk() di database.py), tapi
    test di file ini menyimulasikan data LAMA yang SUDAH ADA di tabel
    sebelum purge jalan -- jadi validasi "jangan backdate" (yang cuma
    berlaku saat kasir INPUT data baru) tidak relevan di sini."""
    now = datetime.now().isoformat(timespec="seconds")
    with database.get_conn() as conn:
        conn.execute(
            "INSERT INTO produk_mutasi (produk_id, tanggal, tipe, jumlah, created_at) VALUES (?, ?, ?, ?, ?)",
            (produk_id, tanggal, tipe, jumlah, now),
        )


HARI_INI = datetime.now().strftime("%Y-%m-%d")


# ---------------------------------------------------------------------------
# Carry-forward saldo Produk (database.py::arsipkan_dan_hapus_mutasi_lama)
# ---------------------------------------------------------------------------

def test_arsipkan_dan_hapus_mutasi_lama_carry_forward_saldo(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    produk_id = database.tambah_produk("Pomade Test", harga_modal=10000, harga_jual=20000, tenant_id=tenant_id)
    _mutasi_lama(produk_id, "2026-07-01", "restock", 50)
    _mutasi_lama(produk_id, "2026-07-10", "jual", 10)
    _mutasi_lama(produk_id, "2026-08-05", "restock", 20)
    _mutasi_lama(produk_id, "2026-08-15", "jual", 5)
    assert database.get_stok_produk(produk_id) == 55  # 50-10+20-5

    _mutasi_lama(produk_id, "2026-09-02", "jual", 3)  # SETELAH cutoff -- harus tetap ada
    assert database.get_stok_produk(produk_id) == 52

    saldo = database.arsipkan_dan_hapus_mutasi_lama(produk_id, "2026-09-01")
    assert saldo == 55
    assert database.get_stok_produk(produk_id) == 52  # stok akhir TIDAK berubah

    tipe_tersisa = sorted(m["tipe"] for m in database.get_mutasi_produk_list(produk_id=produk_id))
    assert tipe_tersisa == ["jual", "saldo_awal"]

    # Idempotent: tidak ada lagi baris < cutoff -> None, tidak melakukan apa pun.
    assert database.arsipkan_dan_hapus_mutasi_lama(produk_id, "2026-09-01") is None


def test_arsipkan_dan_hapus_mutasi_lama_carry_forward_termasuk_tester(single_tenant):
    """database.tester_produk() PERLAKUANNYA IDENTIK jual_produk() (sama-
    sama mengurangi stok lewat _catat_keluar_produk(), bedanya cuma tidak
    dihitung ke omzet) -- pastikan saldo yang dibawa maju memperhitungkan
    'tester' dengan benar, bukan cuma restock/jual."""
    tenant_id = single_tenant["tenant_id"]
    produk_id = database.tambah_produk("Parfum Tester Test", harga_modal=8000, harga_jual=25000,
                                        tenant_id=tenant_id)
    _mutasi_lama(produk_id, "2026-07-01", "restock", 40)
    _mutasi_lama(produk_id, "2026-07-10", "jual", 10)
    _mutasi_lama(produk_id, "2026-07-12", "tester", 5)
    assert database.get_stok_produk(produk_id) == 25  # 40-10-5

    saldo = database.arsipkan_dan_hapus_mutasi_lama(produk_id, "2026-08-01")
    assert saldo == 25
    assert database.get_stok_produk(produk_id) == 25  # stok akhir TIDAK berubah


def test_arsipkan_dan_hapus_mutasi_lama_saldo_awal_diperlakukan_seperti_restock(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    produk_id = database.tambah_produk("Minyak Test", harga_modal=5000, harga_jual=15000, tenant_id=tenant_id)
    _mutasi_lama(produk_id, "2026-07-01", "restock", 10)
    database.arsipkan_dan_hapus_mutasi_lama(produk_id, "2026-08-01")
    assert database.get_stok_produk(produk_id) == 10

    with pytest.raises(ValueError):
        database.jual_produk(produk_id, HARI_INI, 15)  # melebihi saldo_awal (10) -- ditolak
    database.jual_produk(produk_id, HARI_INI, 10)  # pas, boleh
    assert database.get_stok_produk(produk_id) == 0


# ---------------------------------------------------------------------------
# Slip Gaji -- hapus TANPA PANDANG STATUS (slip_gaji_db.hapus_slip_gaji_sebelum)
# ---------------------------------------------------------------------------

def test_hapus_riwayat_non_barber_saring_tanggal_selesai_bukan_tanggal_mulai(single_tenant):
    """Regresi (ditemukan Owner lewat Rekap production -- data Karyawan
    Non-Barber ternyata sama sekali terlewat dari purge pertama kali):
    data_non_barber (Kasir/OB/Kru) difilter lewat `tanggal_selesai <
    cutoff` (BUKAN tanggal_mulai) -- periode yang MULAI sebelum cutoff
    tapi SELESAI setelahnya (masih menjorok ke bulan berjalan) TIDAK
    boleh ikut terhapus."""
    tenant_id = single_tenant["tenant_id"]
    staff_id = database.add_barber("Kasir Purge", jabatan="kasir", tenant_id=tenant_id)
    lama = data_non_barber_db.tambah_data_non_barber(
        staff_id, "2026-08-01", "2026-08-10", gaji_per_hari=100000, hari_masuk=8, tenant_id=tenant_id)
    menjorok = data_non_barber_db.tambah_data_non_barber(
        staff_id, "2026-09-25", "2026-10-05", gaji_per_hari=100000, hari_masuk=8, tenant_id=tenant_id)
    baru = data_non_barber_db.tambah_data_non_barber(
        staff_id, "2026-10-10", "2026-10-15", gaji_per_hari=100000, hari_masuk=5, tenant_id=tenant_id)

    jumlah = data_non_barber_db.hapus_riwayat_non_barber(tenant_id, "2026-10-01")
    assert jumlah == 1
    assert data_non_barber_db.get_data_non_barber(lama["id"]) is None
    assert data_non_barber_db.get_data_non_barber(menjorok["id"]) is not None  # masih menjorok -- TIDAK terhapus
    assert data_non_barber_db.get_data_non_barber(baru["id"]) is not None


def test_jalankan_pembersihan_hapus_non_barber_walau_tanpa_transaksi_barber(single_tenant, monkeypatch):
    """Regresi KRITIS: tenant dengan data Karyawan Non-Barber lama tapi
    TANPA transaksi barber sama sekali di periode itu HARUS tetap
    diarsipkan (PDF Ringkasan) dan dihapus -- sebelum fix ini, PDF
    Ringkasan hanya dibuat kalau `ada_transaksi` True, jadi data
    Non-Barber yang sendirian (tanpa transaksi barber) tidak pernah
    terarsip MAUPUN terhapus sama sekali."""
    tenant_id = single_tenant["tenant_id"]
    _set_created_at(tenant_id, "2026-01-01")
    _set_email(tenant_id, "owner@non-barber.test")
    staff_id = database.add_barber("Kasir Purge E2E", jabatan="kasir", tenant_id=tenant_id)
    entry_lama = data_non_barber_db.tambah_data_non_barber(
        staff_id, "2026-07-01", "2026-07-10", gaji_per_hari=100000, hari_masuk=8, tenant_id=tenant_id)

    captured = {}

    def _fake_kirim_email(to, subject, html, attachments=None):
        captured["attachments"] = attachments
        return True

    monkeypatch.setattr(data_purge_db, "kirim_email", _fake_kirim_email)
    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))

    hasil = data_purge_db.jalankan_pembersihan()
    per = hasil["per_tenant"][str(tenant_id)]
    assert per["email_terkirim"] is True
    assert per["non_barber_dihapus"] == 1
    assert per["transaksi_dihapus"] == 0  # memang tidak ada transaksi barber sama sekali

    nama_lampiran = [nama for nama, _ in captured["attachments"]]
    assert any("Ringkasan-Semua-Barber" in n for n in nama_lampiran)
    assert data_non_barber_db.get_data_non_barber(entry_lama["id"]) is None


def test_hapus_slip_gaji_sebelum_hapus_semua_status_sisakan_baru(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = database.add_barber("Barber Slip Purge", tenant_id=tenant_id)
    slip_belum = slip_gaji_db.buat_slip_gaji(barber_id, tahun=2026, bulan=7, dibuat_oleh="tester", tenant_id=tenant_id)
    slip_sudah = slip_gaji_db.buat_slip_gaji(barber_id, tahun=2026, bulan=8, dibuat_oleh="tester", tenant_id=tenant_id)
    slip_gaji_db.tandai_status(slip_sudah["id"], "sudah_dibayar")
    slip_baru = slip_gaji_db.buat_slip_gaji(barber_id, tahun=2026, bulan=9, dibuat_oleh="tester", tenant_id=tenant_id)

    jumlah = slip_gaji_db.hapus_slip_gaji_sebelum(tenant_id, "2026-09-01")
    assert jumlah == 2
    assert slip_gaji_db.get_slip_gaji(slip_belum["id"]) is None
    assert slip_gaji_db.get_slip_gaji(slip_sudah["id"]) is None  # sudah_dibayar TETAP ikut terhapus
    assert slip_gaji_db.get_slip_gaji(slip_baru["id"]) is not None


def test_hapus_slip_gaji_sebelum_lepas_rujukan_kasbon_tanpa_membalikkan_saldo(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = database.add_barber("Barber Kasbon Slip", tenant_id=tenant_id)
    slip = slip_gaji_db.buat_slip_gaji(barber_id, tahun=2026, bulan=7, dibuat_oleh="tester", tenant_id=tenant_id)
    slip_gaji_db.tandai_status(slip["id"], "sudah_dibayar")

    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-07-01", 100000, dibuat_oleh="tester", tenant_id=tenant_id)
    kasbon_db.bayar_kasbon(kasbon["id"], "2026-07-15", 40000, sumber="potong_gaji", slip_gaji_id=slip["id"])
    assert kasbon_db.get_kasbon(kasbon["id"])["sisa"] == 60000

    # TIDAK boleh melempar FK error (kasbon_pembayaran.slip_gaji_id -> slip_gaji).
    jumlah = slip_gaji_db.hapus_slip_gaji_sebelum(tenant_id, "2026-08-01")
    assert jumlah == 1
    assert slip_gaji_db.get_slip_gaji(slip["id"]) is None
    # Saldo kasbon TETAP seperti sudah dipotong -- TIDAK dibalik.
    assert kasbon_db.get_kasbon(kasbon["id"])["sisa"] == 60000

    with database.get_conn() as conn:
        row = conn.execute("SELECT slip_gaji_id FROM kasbon_pembayaran WHERE kasbon_id = ?",
                            (kasbon["id"],)).fetchone()
        assert row["slip_gaji_id"] is None  # rujukan dilepas, BUKAN baris kasbon_pembayaran-nya yang dihapus


# ---------------------------------------------------------------------------
# Riwayat Libur (absensi_libur) -- kuota_libur_db.hapus_riwayat_libur_sebelum()
# Celah ditemukan Owner lewat Rekap production: tabel ini SEBELUMNYA tidak
# pernah ikut dibersihkan sama sekali.
# ---------------------------------------------------------------------------

def test_hapus_riwayat_libur_sebelum_hapus_sesuai_cutoff_sisakan_baru(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = database.add_barber("Barber Libur Purge", tenant_id=tenant_id)
    database.tandai_libur(barber_id, "2026-07-15")
    database.tandai_libur(barber_id, "2026-08-20")
    database.tandai_libur(barber_id, "2026-09-05")  # SETELAH cutoff -- harus tetap ada

    jumlah = kuota_libur_db.hapus_riwayat_libur_sebelum(tenant_id, "2026-09-01")
    assert jumlah == 2
    tanggal_tersisa = {b["tanggal"] for b in database.get_libur_list(barber_id=barber_id)}
    assert tanggal_tersisa == {"2026-09-05"}

    # Idempotent: tidak ada lagi baris < cutoff -> 0, tidak ada efek samping.
    assert kuota_libur_db.hapus_riwayat_libur_sebelum(tenant_id, "2026-09-01") == 0


def test_hapus_riwayat_libur_sebelum_tenant_scoped(two_tenants):
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    barber_a = database.add_barber("Barber Libur A", tenant_id=tenant_a)
    barber_b = database.add_barber("Barber Libur B", tenant_id=tenant_b)
    database.tandai_libur(barber_a, "2026-07-10")
    database.tandai_libur(barber_b, "2026-07-10")

    jumlah = kuota_libur_db.hapus_riwayat_libur_sebelum(tenant_a, "2026-09-01")
    assert jumlah == 1
    assert database.get_libur_list(barber_id=barber_a) == []
    # Tenant lain TIDAK ikut tersentuh sama sekali.
    assert len(database.get_libur_list(barber_id=barber_b)) == 1


def test_hapus_riwayat_libur_sebelum_catat_cutoff_tercapai_walau_tidak_ada_baris(single_tenant):
    """WAJIB mencatat cutoff tercapai SETIAP kali dipanggil (dibaca
    kuota_libur_db.pastikan_libur_mingguan_tercatat()) -- bahkan kalau
    tidak ada baris lama untuk dihapus sama sekali di tenant ini."""
    tenant_id = single_tenant["tenant_id"]
    assert kuota_libur_db.hapus_riwayat_libur_sebelum(tenant_id, "2026-09-01") == 0
    assert database.get_setting(kuota_libur_db._SETTING_CUTOFF_LIBUR_TERCAPAI,
                                 tenant_id=tenant_id) == "2026-09-01"


# ---------------------------------------------------------------------------
# Orkestrator data_purge_db.jalankan_pembersihan() -- penjaga tanggal
# ---------------------------------------------------------------------------

def test_jalankan_pembersihan_bukan_tanggal_10_dilewati(monkeypatch):
    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 10, 15, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan()
    assert hasil["dijalankan"] is False


def test_jalankan_pembersihan_paksa_lewati_penjaga_tanggal(monkeypatch):
    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 10, 15, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan(paksa=True)
    assert hasil["dijalankan"] is True
    assert hasil["cutoff"] == "2026-10-01"


def test_jalankan_pembersihan_tenant_id_hanya_proses_satu_tenant(two_tenants, monkeypatch):
    """FITUR test manual Superadmin (routers/superadmin.py::
    jalankan_pembersihan_data_manual()): `tenant_id` diisi -> HANYA tenant
    itu yang diproses, tenant lain di platform TIDAK ikut tersentuh sama
    sekali (bahkan tidak muncul di `per_tenant`/`tenant_diperiksa`)."""
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 10, 15, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan(paksa=True, tenant_id=tenant_a)
    assert hasil["tenant_diperiksa"] == 1
    assert str(tenant_a) in hasil["per_tenant"]
    assert str(tenant_b) not in hasil["per_tenant"]


# ---------------------------------------------------------------------------
# Orkestrator -- jalur penuh (email arsip sukses -> SEMUA kategori terhapus)
# ---------------------------------------------------------------------------

def test_jalankan_pembersihan_hapus_absensi_sebelum_transaksi_jaga_uang_harian(single_tenant, monkeypatch):
    """Regresi KRITIS: attendance_db.hapus_riwayat_absensi() (yang
    membekukan Uang Harian hari itu SEBELUM attendance_logs dihapus, lihat
    _bekukan_sebelum_hapus_riwayat()) HARUS dipanggil SEBELUM
    database.hapus_riwayat_transaksi() -- pembekuan Uang Harian (sistem
    lama MAUPUN Uang Harian Dinamis) membaca transaksi_detail hari itu
    LANGSUNG dari database, jadi baris Transaksi-nya HARUS masih ada saat
    pembekuan terjadi. Urutan terbalik akan membekukan Uang Harian jadi 0
    padahal barber ini sungguhan berhak dapat nominalnya -- riwayat
    historis jadi rusak permanen (TIDAK bisa dihitung ulang lagi setelah
    attendance_logs-nya hilang)."""
    tenant_id = single_tenant["tenant_id"]
    _set_created_at(tenant_id, "2026-01-01")
    _set_email(tenant_id, "owner@uang-harian.test")
    barber_id = database.add_barber("Barber Uang Harian Purge", uang_harian=50000, tenant_id=tenant_id)
    service_id = database.add_service("Service Uang Harian Purge", 20000, tenant_id=tenant_id)
    database.set_uang_harian_acuan_ids([service_id], tenant_id=tenant_id)
    # target_uang_harian_per_hari() default = 3 -- jumlah 3 MEMENUHI target.
    database.tambah_transaksi("2026-07-20", barber_id, [{"service_id": service_id, "jumlah": 3}])

    attendance_db.set_settings(tenant_id, jam_masuk="09:00", toleransi_menit=15, jam_pulang="20:00",
                                radius_meter=500, lokasi_nama="Toko Purge UH",
                                lokasi_latitude=-6.1, lokasi_longitude=106.8)
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 7, 20, 9, 0, tzinfo=WIB))
    attendance_db.check_in(tenant_id, barber_id, -6.1, 106.8, accuracy=15)

    monkeypatch.setattr(data_purge_db, "kirim_email", lambda *a, **kw: True)
    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan()
    per = hasil["per_tenant"][str(tenant_id)]
    assert per["absensi_dihapus"] == 1
    assert per["transaksi_dihapus"] == 1

    # Uang Harian hari itu HARUS tetap 50000 (dibekukan dengan benar dari
    # Transaksi yang MASIH ADA saat Absensi dihapus) -- BUKAN 0.
    barber = database.get_barber(barber_id)
    assert database.hitung_uang_harian_per_hari(barber, "2026-07-20") == 50000


def _siapkan_data_lengkap(tenant_id):
    """Satu barber dengan data di SEMUA 7 kategori, sebagian < cutoff
    (2026-07/08, harus terhapus) dan sebagian >= cutoff (2026-09, harus
    TETAP ADA) -- dipakai bersama oleh test sukses & test gagal-email."""
    barber_id = database.add_barber("Barber Purge E2E", tenant_id=tenant_id)
    service_id = database.add_service("Potong Purge E2E", 50000, tenant_id=tenant_id)

    database.tambah_transaksi("2026-07-15", barber_id, [{"service_id": service_id, "jumlah": 1}])
    database.tambah_transaksi("2026-09-15", barber_id, [{"service_id": service_id, "jumlah": 1}])

    produk_id = database.tambah_produk(f"Produk Purge E2E T{tenant_id}", harga_modal=5000, harga_jual=10000,
                                        tenant_id=tenant_id)
    _mutasi_lama(produk_id, "2026-07-01", "restock", 30)
    _mutasi_lama(produk_id, "2026-09-02", "jual", 2)

    attendance_db.set_settings(tenant_id, jam_masuk="09:00", toleransi_menit=15, jam_pulang="20:00",
                                radius_meter=500, lokasi_nama="Toko Purge",
                                lokasi_latitude=-6.1, lokasi_longitude=106.8)
    return barber_id, service_id, produk_id


def test_jalankan_pembersihan_jalur_sukses_hapus_semua_kategori(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    _set_created_at(tenant_id, "2026-01-01")
    _set_email(tenant_id, "owner@purge-e2e.test")
    barber_id, service_id, produk_id = _siapkan_data_lengkap(tenant_id)

    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 7, 20, 9, 0, tzinfo=WIB))
    # check_in() sendiri SUDAH mencatat 1 baris Log Audit otomatis (lihat
    # attendance_db.py::check_in() -> catat_audit()) -- TIDAK perlu
    # catat_audit() manual tambahan di sini.
    attendance_db.check_in(tenant_id, barber_id, -6.1, 106.8, accuracy=15)
    koreksi = attendance_db.buat_pengajuan_koreksi(barber_id, "2026-07-20", "check_out", "20:05", "Lupa",
                                                     tenant_id=tenant_id)
    attendance_db.set_status_koreksi(koreksi["id"], "disetujui")
    slip = slip_gaji_db.buat_slip_gaji(barber_id, tahun=2026, bulan=7, dibuat_oleh="tester", tenant_id=tenant_id)
    slip_gaji_db.tandai_status(slip["id"], "sudah_dibayar")

    # Pengajuan koreksi/absensi SETELAH cutoff -- harus TETAP ADA.
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 9, 20, 9, 0, tzinfo=WIB))
    attendance_db.check_in(tenant_id, barber_id, -6.1, 106.8, accuracy=15)

    captured = {}

    def _fake_kirim_email(to, subject, html, attachments=None):
        captured["to"] = to
        captured["attachments"] = attachments
        return True

    monkeypatch.setattr(data_purge_db, "kirim_email", _fake_kirim_email)
    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))

    hasil = data_purge_db.jalankan_pembersihan()
    assert hasil["dijalankan"] is True
    assert hasil["cutoff"] == "2026-09-01"
    assert hasil["tenant_gagal"] == 0
    per = hasil["per_tenant"][str(tenant_id)]
    assert per["email_terkirim"] is True
    assert per["transaksi_dihapus"] == 1
    assert per["absensi_dihapus"] == 1
    assert per["produk_diarsipkan"] == 1
    assert per["audit_log_dihapus"] == 1
    assert per["koreksi_dihapus"] == 1
    assert per["slip_gaji_dihapus"] == 1

    assert captured["to"] == "owner@purge-e2e.test"
    nama_lampiran = [nama for nama, _ in captured["attachments"]]
    assert any("Rekap-Transaksi-" in n and "Ringkasan" not in n for n in nama_lampiran)
    assert any("Ringkasan-Semua-Barber" in n for n in nama_lampiran)
    assert any(n == "Riwayat-Absensi.pdf" for n in nama_lampiran)
    assert any(n == "Riwayat-Mutasi-Produk.pdf" for n in nama_lampiran)

    # Data lama benar-benar hilang...
    assert database.get_transaksi_list(tahun=2026, bulan=7, barber_id=barber_id, tenant_id=tenant_id) == []
    assert attendance_db.get_log_list(tenant_id, tanggal="2026-07-20", barber_id=barber_id) == []
    # Log Audit bulan Juli hilang, TAPI baris September (dari check_in()
    # kedua di atas, SETELAH cutoff) tetap ada -- bukan [] kosong total.
    audit_tersisa = attendance_db.get_audit_list(tenant_id)
    assert len(audit_tersisa) == 1
    assert audit_tersisa[0]["waktu_server"].startswith("2026-09-20")
    assert attendance_db.get_koreksi(koreksi["id"]) is None
    assert slip_gaji_db.get_slip_gaji(slip["id"]) is None
    # ...tapi stok produk & data bulan September (setelah cutoff) tetap aman.
    assert database.get_stok_produk(produk_id) == 28  # 30 - 2
    assert len(database.get_transaksi_list(tahun=2026, bulan=9, barber_id=barber_id, tenant_id=tenant_id)) == 1
    assert attendance_db.get_log_list(tenant_id, tanggal="2026-09-20", barber_id=barber_id)[0]["check_in_at"] is not None

    # Idempotensi: jalankan lagi, HARUS tidak ada apa pun lagi untuk
    # diarsipkan/dihapus/dikirim (sudah habis di siklus pertama).
    captured.clear()
    hasil2 = data_purge_db.jalankan_pembersihan()
    per2 = hasil2["per_tenant"][str(tenant_id)]
    assert per2["transaksi_dihapus"] == 0
    assert per2["absensi_dihapus"] == 0
    assert per2["produk_diarsipkan"] == 0
    assert per2["audit_log_dihapus"] == 0
    assert per2["koreksi_dihapus"] == 0
    assert per2["slip_gaji_dihapus"] == 0
    assert "to" not in captured  # email TIDAK dikirim lagi


def test_jalankan_pembersihan_tanpa_email_tenant_lewati_kategori_pdf_saja(single_tenant, monkeypatch):
    """Tenant belum punya email terdaftar -- kategori yang PERLU arsip PDF
    (Transaksi/Absensi/Produk) TIDAK dihapus siklus ini (jaring pengaman),
    TAPI kategori tanpa PDF (Log Audit/Koreksi/Slip Gaji) tetap terhapus
    seperti biasa, TIDAK bergantung pada status email sama sekali."""
    tenant_id = single_tenant["tenant_id"]
    _set_created_at(tenant_id, "2026-01-01")
    # SENGAJA tidak memanggil _set_email() -- tenant ini belum punya email.
    barber_id, service_id, produk_id = _siapkan_data_lengkap(tenant_id)

    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 7, 20, 9, 0, tzinfo=WIB))
    attendance_db.catat_audit(barber_id, "check_in", True, tenant_id=tenant_id)
    koreksi = attendance_db.buat_pengajuan_koreksi(barber_id, "2026-07-20", "check_out", "20:05", "Lupa",
                                                     tenant_id=tenant_id)
    attendance_db.set_status_koreksi(koreksi["id"], "disetujui")
    slip = slip_gaji_db.buat_slip_gaji(barber_id, tahun=2026, bulan=7, dibuat_oleh="tester", tenant_id=tenant_id)

    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan()
    per = hasil["per_tenant"][str(tenant_id)]
    assert per["email_terkirim"] is False
    assert per["transaksi_dihapus"] == 0
    assert per["produk_diarsipkan"] == 0
    assert per["audit_log_dihapus"] == 1
    assert per["koreksi_dihapus"] == 1
    assert per["slip_gaji_dihapus"] == 1

    # Transaksi/Produk lama TETAP ADA (belum ada jaring pengaman PDF-nya).
    assert len(database.get_transaksi_list(tahun=2026, bulan=7, barber_id=barber_id, tenant_id=tenant_id)) == 1
    assert database.get_stok_produk(produk_id) == 28
    # Log Audit/Koreksi/Slip Gaji tetap terhapus walau email gagal.
    assert attendance_db.get_audit_list(tenant_id) == []
    assert attendance_db.get_koreksi(koreksi["id"]) is None
    assert slip_gaji_db.get_slip_gaji(slip["id"]) is None


# ---------------------------------------------------------------------------
# Orkestrator -- Riwayat Libur (absensi_libur) & anti-"kebangkitan" baris
# Libur Mingguan setelah dipurge (lihat kuota_libur_db.hapus_riwayat_libur_sebelum()).
# ---------------------------------------------------------------------------

def test_jalankan_pembersihan_hapus_riwayat_libur_tanpa_pandang_status_email(single_tenant, monkeypatch):
    """Riwayat Libur termasuk Kelompok 2 (hapus langsung) -- TETAP terhapus
    walau tenant belum punya email terdaftar (jaring pengaman PDF tidak
    berlaku untuk kategori ini, sama seperti Log Audit/Koreksi/Slip Gaji).
    SENGAJA tambah 1 Transaksi lama supaya Kelompok 1 (PDF) punya sesuatu
    untuk diproses & gagal terkirim (email_terkirim=False, BUKAN None/
    "tidak ada kerjaan") -- membuktikan Riwayat Libur sungguh TIDAK
    bergantung pada hasil itu."""
    tenant_id = single_tenant["tenant_id"]
    _set_created_at(tenant_id, "2026-01-01")
    barber_id = database.add_barber("Barber Libur Orkestrator", tenant_id=tenant_id)
    service_id = database.add_service("Potong Libur Orkestrator", 30000, tenant_id=tenant_id)
    database.tambah_transaksi("2026-07-10", barber_id, [{"service_id": service_id, "jumlah": 1}])
    database.tandai_libur(barber_id, "2026-07-15")
    database.tandai_libur(barber_id, "2026-09-05")  # SETELAH cutoff -- harus tetap ada

    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan()
    per = hasil["per_tenant"][str(tenant_id)]
    assert per["email_terkirim"] is False  # tenant ini belum punya email
    assert per["transaksi_dihapus"] == 0  # jaring pengaman PDF: TIDAK terhapus
    assert per["libur_dihapus"] == 1
    tanggal_tersisa = {b["tanggal"] for b in database.get_libur_list(barber_id=barber_id)}
    assert tanggal_tersisa == {"2026-09-05"}


def test_jalankan_pembersihan_cegah_kebangkitan_libur_mingguan_setelah_dipurge(single_tenant, monkeypatch):
    """Regresi KRITIS (bug ditemukan Owner lewat Rekap production): barber
    dengan jadwal Libur Mingguan yang periode lamanya SUDAH dipurge --
    melihat Rekap periode lama itu LAGI (lewat get_libur_list(), yang
    memicu kuota_libur_db.pastikan_libur_mingguan_tercatat() secara
    oportunistik) TIDAK BOLEH membuat baris absensi_libur baru untuk
    tanggal yang sudah dihapus permanen itu."""
    tenant_id = single_tenant["tenant_id"]
    barber_id = database.add_barber("Barber Libur Mingguan Purge", tenant_id=tenant_id)
    booking_db.set_hari_libur_mingguan(barber_id, ["selasa"])

    # "Hari ini" = pertengahan Agustus -> jadwal mingguan Agustus tercatat
    # dulu (sama seperti yang terjadi sungguhan sebelum siklus purge jalan).
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 8, 11, 12, 0, tzinfo=WIB))
    kuota_libur_db.pastikan_libur_mingguan_tercatat(barber_id, tenant_id, "2026-08-01", "2026-08-11")
    assert database.get_hari_libur_rentang(barber_id, "2026-08-01", "2026-08-11") == 2  # 4 & 11 Agustus

    # Siklus purge bulan September berjalan -- cutoff "2026-09-01".
    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan()
    assert hasil["per_tenant"][str(tenant_id)]["libur_dihapus"] == 2
    assert database.get_hari_libur_rentang(barber_id, "2026-08-01", "2026-08-31") == 0

    # Owner membuka Rekap periode Agustus LAGI (sudah dipurge) -- ini
    # memicu pastikan_libur_mingguan_tercatat() yang SAMA seperti sebelum
    # purge berjalan. TANPA fix, baris 4 & 11 Agustus akan dibuat ULANG.
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 9, 20, 12, 0, tzinfo=WIB))
    baris = database.get_libur_list(barber_id=barber_id, tenant_id=tenant_id, tahun=2026, bulan=8)
    assert baris == []
    assert database.get_hari_libur_rentang(barber_id, "2026-08-01", "2026-08-31") == 0


# ---------------------------------------------------------------------------
# Riwayat Izin & Cuti -- izin_cuti_db.hapus_riwayat_izin_cuti_sebelum() &
# cutoff_aman_purge(). Celah ditemukan Owner lewat Rekap production: baris
# Cuti OTOMATIS "Libur ⚠️" (dicatat sistem di izin_cuti saat kuota Libur
# bulanan habis, lihat kuota_libur_db.tandai_rekap_transaksi_kuota()) tetap
# tampil di Rekap Transaksi walau Transaksi/Absensi periode yang sama sudah
# dihapus -- tabel izin_cuti tidak pernah masuk desain Pembersihan Data.
# ---------------------------------------------------------------------------

def test_hapus_riwayat_izin_cuti_sebelum_hapus_sesuai_cutoff_sisakan_pending_dan_baru(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = database.add_barber("Barber Izin Cuti Purge", tenant_id=tenant_id)
    lama = izin_cuti_db.buat_pengajuan(barber_id, "cuti", "2026-07-10", "2026-07-11", "Acara keluarga",
                                        tenant_id=tenant_id, override=True)
    izin_cuti_db.set_status_pengajuan(lama["id"], "disetujui", disetujui_oleh="Owner")
    pending_lama = izin_cuti_db.buat_pengajuan(barber_id, "izin", "2026-07-15", "2026-07-15", "Sakit",
                                                tenant_id=tenant_id, override=True)  # TETAP pending
    baru = izin_cuti_db.buat_pengajuan(barber_id, "cuti", "2026-09-05", "2026-09-06", "Acara lain",
                                        tenant_id=tenant_id, override=True)
    izin_cuti_db.set_status_pengajuan(baru["id"], "disetujui", disetujui_oleh="Owner")

    jumlah = izin_cuti_db.hapus_riwayat_izin_cuti_sebelum(tenant_id, "2026-09-01")
    assert jumlah == 1
    assert izin_cuti_db.get_pengajuan(lama["id"]) is None
    assert izin_cuti_db.get_pengajuan(pending_lama["id"]) is not None  # pending TIDAK PERNAH terhapus
    assert izin_cuti_db.get_pengajuan(baru["id"]) is not None  # setelah cutoff tetap ada

    # Idempotent: tidak ada lagi baris < cutoff -> 0.
    assert izin_cuti_db.hapus_riwayat_izin_cuti_sebelum(tenant_id, "2026-09-01") == 0


def test_hapus_riwayat_izin_cuti_sebelum_tenant_scoped(two_tenants):
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    barber_a = database.add_barber("Barber Cuti A", tenant_id=tenant_a)
    barber_b = database.add_barber("Barber Cuti B", tenant_id=tenant_b)
    p_a = izin_cuti_db.buat_pengajuan(barber_a, "cuti", "2026-07-10", "2026-07-11", "A",
                                       tenant_id=tenant_a, override=True)
    izin_cuti_db.set_status_pengajuan(p_a["id"], "disetujui", disetujui_oleh="Owner")
    p_b = izin_cuti_db.buat_pengajuan(barber_b, "cuti", "2026-07-10", "2026-07-11", "B",
                                       tenant_id=tenant_b, override=True)
    izin_cuti_db.set_status_pengajuan(p_b["id"], "disetujui", disetujui_oleh="Owner")

    jumlah = izin_cuti_db.hapus_riwayat_izin_cuti_sebelum(tenant_a, "2026-09-01")
    assert jumlah == 1
    assert izin_cuti_db.get_pengajuan(p_a["id"]) is None
    assert izin_cuti_db.get_pengajuan(p_b["id"]) is not None  # tenant lain TIDAK ikut tersentuh


def test_cutoff_aman_purge_tanpa_kuota_diatur_pakai_cutoff_apa_adanya(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    assert izin_cuti_db.cutoff_aman_purge(tenant_id, "2026-09-01") == "2026-09-01"


def test_cutoff_aman_purge_lindungi_periode_kuota_aktif_lebih_dari_sebulan(single_tenant, monkeypatch):
    """Regresi KRITIS: kuota Gabungan Izin&Cuti Owner-editable BISA periode
    LEBIH LAMA dari 1 bulan (di sini: 3 bulan, anchor 1 Juli) -- cutoff
    seragam "awal bulan ini" (2026-09-01) TIDAK BOLEH dipakai apa adanya,
    karena periode aktif yang mencakup hari ini (2026-09-15) sebenarnya
    dimulai 2026-07-01 -- menghapus baris Juli/Agustus akan membuat
    get_sisa_kuota() menghitung sisa LEBIH BESAR dari seharusnya."""
    tenant_id = single_tenant["tenant_id"]
    izin_cuti_db.set_cuti_settings(tenant_id, kuota_periode_bulan=3, periode_mulai_dasar="2026-07-01",
                                    kuota_gabungan_hari=10)
    monkeypatch.setattr(izin_cuti_db, "_hari_ini_wib", lambda: "2026-09-15")
    assert izin_cuti_db.cutoff_aman_purge(tenant_id, "2026-09-01") == "2026-07-01"


def test_cutoff_aman_purge_belum_capai_anchor_pakai_cutoff_apa_adanya(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    izin_cuti_db.set_cuti_settings(tenant_id, kuota_periode_bulan=3, periode_mulai_dasar="2026-12-01",
                                    kuota_gabungan_hari=10)
    monkeypatch.setattr(izin_cuti_db, "_hari_ini_wib", lambda: "2026-09-15")
    assert izin_cuti_db.cutoff_aman_purge(tenant_id, "2026-09-01") == "2026-09-01"


def test_jalankan_pembersihan_hapus_riwayat_izin_cuti_lindungi_periode_kuota_aktif(single_tenant, monkeypatch):
    """E2E: baris Cuti lama (status disetujui) di LUAR periode kuota aktif
    ikut terhapus (via PDF arsip), TAPI baris di DALAM periode kuota aktif
    (walau tanggalnya < cutoff seragam "awal bulan ini") TETAP ADA."""
    tenant_id = single_tenant["tenant_id"]
    _set_created_at(tenant_id, "2026-01-01")
    _set_email(tenant_id, "owner@izin-cuti-purge.test")
    barber_id = database.add_barber("Barber Izin Cuti E2E", tenant_id=tenant_id)
    izin_cuti_db.set_cuti_settings(tenant_id, kuota_periode_bulan=3, periode_mulai_dasar="2026-07-01",
                                    kuota_gabungan_hari=10)

    di_luar_periode = izin_cuti_db.buat_pengajuan(barber_id, "cuti", "2026-06-10", "2026-06-11", "Sebelum periode",
                                                   tenant_id=tenant_id, override=True)
    izin_cuti_db.set_status_pengajuan(di_luar_periode["id"], "disetujui", disetujui_oleh="Owner")
    di_dalam_periode = izin_cuti_db.buat_pengajuan(barber_id, "cuti", "2026-07-20", "2026-07-21", "Dalam periode",
                                                    tenant_id=tenant_id, override=True)
    izin_cuti_db.set_status_pengajuan(di_dalam_periode["id"], "disetujui", disetujui_oleh="Owner")

    monkeypatch.setattr(izin_cuti_db, "_hari_ini_wib", lambda: "2026-09-10")
    monkeypatch.setattr(data_purge_db, "kirim_email", lambda *a, **kw: True)
    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))

    hasil = data_purge_db.jalankan_pembersihan()
    per = hasil["per_tenant"][str(tenant_id)]
    assert per["izin_cuti_dihapus"] == 1
    assert izin_cuti_db.get_pengajuan(di_luar_periode["id"]) is None
    assert izin_cuti_db.get_pengajuan(di_dalam_periode["id"]) is not None  # masih periode kuota aktif


def test_jalankan_pembersihan_hapus_cuti_otomatis_kuota_libur_habis_hilang_dari_rekap(single_tenant, monkeypatch):
    """Regresi KRITIS -- reproduksi PERSIS bug yang ditemukan Owner lewat
    Rekap production: barber yang kuota Libur bulanannya habis membuat
    Tandai Libur berikutnya OTOMATIS tercatat sebagai Cuti (izin_cuti,
    diajukan_oleh=DIAJUKAN_OLEH_KUOTA_LIBUR) -- baris ini ditandai
    "Libur ⚠️" di Rekap Transaksi (kuota_libur_db.tandai_rekap_transaksi_kuota())
    TANPA PERNAH ikut terhapus walau Transaksi/Absensi periode yang sama
    sudah dibersihkan, karena sumbernya izin_cuti, BUKAN absensi_libur."""
    tenant_id = single_tenant["tenant_id"]
    _set_created_at(tenant_id, "2026-01-01")
    _set_email(tenant_id, "owner@cuti-otomatis-purge.test")
    barber_id = database.add_barber("Barber Cuti Otomatis E2E", tenant_id=tenant_id)
    izin_cuti_db.set_cuti_settings(tenant_id, kuota_libur_bulanan=1, kuota_periode_bulan=1,
                                    periode_mulai_dasar="2026-07-01", kuota_gabungan_hari=5)

    database.tandai_libur(barber_id, "2026-07-03")  # habiskan kuota Libur (1) lewat baris manual lain
    hasil_kedua = kuota_libur_db.tandai_libur_dengan_kuota(barber_id, tenant_id, "2026-07-10")
    assert hasil_kedua == "cuti"  # kuota Libur sudah habis -> otomatis jadi Cuti (izin_cuti)

    # Sebelum purge: baris "Libur ⚠️" MEMANG tampil di Rekap Transaksi.
    data_sebelum = database.get_rekap_transaksi_list(tahun=2026, bulan=7, barber_id=barber_id, tenant_id=tenant_id)
    data_sebelum = kuota_libur_db.tandai_rekap_transaksi_kuota(data_sebelum, tahun=2026, bulan=7,
                                                                 barber_id=barber_id, tenant_id=tenant_id)
    assert any("Libur ⚠️" in (r.get("keterangan") or "") for r in data_sebelum)

    monkeypatch.setattr(data_purge_db, "kirim_email", lambda *a, **kw: True)
    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan()
    assert hasil["per_tenant"][str(tenant_id)]["izin_cuti_dihapus"] == 1

    # Setelah purge: baris "Libur ⚠️" itu HARUS SUDAH HILANG dari Rekap.
    data_sesudah = database.get_rekap_transaksi_list(tahun=2026, bulan=7, barber_id=barber_id, tenant_id=tenant_id)
    data_sesudah = kuota_libur_db.tandai_rekap_transaksi_kuota(data_sesudah, tahun=2026, bulan=7,
                                                                 barber_id=barber_id, tenant_id=tenant_id)
    assert not any("Libur ⚠️" in (r.get("keterangan") or "") for r in data_sesudah)


# ---------------------------------------------------------------------------
# Riwayat Pembayaran Kasbon -- kasbon_db.hapus_riwayat_pembayaran_sebelum().
# Celah ditemukan Owner lewat Rekap production: baris "Kasbon Dibayar" tetap
# tampil walau Transaksi periode yang sama sudah dihapus, karena kategori
# ini tidak pernah masuk desain awal fitur ini.
# ---------------------------------------------------------------------------

def test_hapus_riwayat_pembayaran_kasbon_sebelum_hapus_sesuai_cutoff_sisakan_baru(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = database.add_barber("Barber Kasbon Purge", tenant_id=tenant_id)
    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-07-01", 1000000, dibuat_oleh="tester", tenant_id=tenant_id)
    kasbon_db.bayar_kasbon(kasbon["id"], "2026-07-15", 400000, dibuat_oleh="tester")  # SEBELUM cutoff
    kasbon_db.bayar_kasbon(kasbon["id"], "2026-09-05", 200000, dibuat_oleh="tester")  # SETELAH cutoff

    jumlah = kasbon_db.hapus_riwayat_pembayaran_sebelum(tenant_id, "2026-09-01")
    assert jumlah == 1
    riwayat_tersisa = kasbon_db.get_riwayat_pembayaran(kasbon["id"])
    assert len(riwayat_tersisa) == 1
    assert riwayat_tersisa[0]["tanggal"] == "2026-09-05"

    # Saldo "sisa" TIDAK berubah sama sekali -- kolom tersimpan, bukan
    # dihitung ulang dari riwayat pembayaran (utang yang sudah dibayar
    # TIDAK tampak aktif lagi hanya karena riwayatnya dihapus).
    assert kasbon_db.get_kasbon(kasbon["id"])["sisa"] == 400000  # 1jt - 400rb - 200rb

    # Baris kasbon (pinjaman) itu SENDIRI TIDAK ikut terhapus.
    assert kasbon_db.get_kasbon(kasbon["id"]) is not None

    # Idempotent: tidak ada lagi baris < cutoff -> 0.
    assert kasbon_db.hapus_riwayat_pembayaran_sebelum(tenant_id, "2026-09-01") == 0


def test_hapus_riwayat_pembayaran_kasbon_sebelum_tenant_scoped(two_tenants):
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    barber_a = database.add_barber("Barber Kasbon A", tenant_id=tenant_a)
    barber_b = database.add_barber("Barber Kasbon B", tenant_id=tenant_b)
    kasbon_a = kasbon_db.buat_kasbon(barber_a, "2026-07-01", 500000, dibuat_oleh="tester", tenant_id=tenant_a)
    kasbon_db.bayar_kasbon(kasbon_a["id"], "2026-07-10", 500000, dibuat_oleh="tester")
    kasbon_b = kasbon_db.buat_kasbon(barber_b, "2026-07-01", 500000, dibuat_oleh="tester", tenant_id=tenant_b)
    kasbon_db.bayar_kasbon(kasbon_b["id"], "2026-07-10", 500000, dibuat_oleh="tester")

    jumlah = kasbon_db.hapus_riwayat_pembayaran_sebelum(tenant_a, "2026-09-01")
    assert jumlah == 1
    assert kasbon_db.get_riwayat_pembayaran(kasbon_a["id"]) == []
    assert len(kasbon_db.get_riwayat_pembayaran(kasbon_b["id"])) == 1  # tenant lain TIDAK ikut tersentuh


def test_jalankan_pembersihan_hapus_riwayat_pembayaran_kasbon_tanpa_pandang_status_email(single_tenant, monkeypatch):
    """Kelompok 2 (hapus langsung) -- TETAP terhapus walau tenant belum
    punya email terdaftar, sama seperti Log Audit/Koreksi/Slip Gaji/Libur."""
    tenant_id = single_tenant["tenant_id"]
    barber_id = database.add_barber("Barber Kasbon Orkestrator", tenant_id=tenant_id)
    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-07-01", 500000, dibuat_oleh="tester", tenant_id=tenant_id)
    kasbon_db.bayar_kasbon(kasbon["id"], "2026-07-15", 500000, dibuat_oleh="tester")

    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan()
    per = hasil["per_tenant"][str(tenant_id)]
    assert per["email_terkirim"] is None  # tidak ada kerjaan Kelompok 1 sama sekali
    assert per["kasbon_pembayaran_dihapus"] == 1
    assert kasbon_db.get_riwayat_pembayaran(kasbon["id"]) == []
    assert kasbon_db.get_kasbon(kasbon["id"])["sisa"] == 0  # saldo tidak berubah


def test_hapus_riwayat_pekerjaan_sebelum_hapus_sesuai_cutoff_sisakan_baru(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = database.add_barber("Barber Pekerjaan Purge", tenant_id=tenant_id)
    jobdesk_id = jobdesk_db.tambah_jobdesk("Menyapu area barbershop", tenant_id=tenant_id, barber_id=barber_id)
    _insert_riwayat_pekerjaan(tenant_id, jobdesk_id, barber_id, "Menyapu area barbershop", "2026-07-15")  # SEBELUM cutoff
    _insert_riwayat_pekerjaan(tenant_id, jobdesk_id, barber_id, "Menyapu area barbershop", "2026-09-05")  # SETELAH cutoff

    jumlah = jobdesk_db.hapus_riwayat_pekerjaan_sebelum(tenant_id, "2026-09-01")
    assert jumlah == 1
    riwayat_tersisa = jobdesk_db.get_riwayat_pekerjaan(tenant_id, barber_id=barber_id)
    assert len(riwayat_tersisa) == 1
    assert riwayat_tersisa[0]["tanggal"] == "2026-09-05"

    # Jobdesk master (`jobdesk`) itu SENDIRI TIDAK ikut terhapus.
    assert jobdesk_db.get_jobdesk(jobdesk_id) is not None

    # Idempotent: tidak ada lagi baris < cutoff -> 0.
    assert jobdesk_db.hapus_riwayat_pekerjaan_sebelum(tenant_id, "2026-09-01") == 0


def test_hapus_riwayat_pekerjaan_sebelum_tenant_scoped(two_tenants):
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    barber_a = database.add_barber("Barber Pekerjaan A", tenant_id=tenant_a)
    barber_b = database.add_barber("Barber Pekerjaan B", tenant_id=tenant_b)
    jobdesk_a = jobdesk_db.tambah_jobdesk("Tugas A", tenant_id=tenant_a, barber_id=barber_a)
    jobdesk_b = jobdesk_db.tambah_jobdesk("Tugas B", tenant_id=tenant_b, barber_id=barber_b)
    _insert_riwayat_pekerjaan(tenant_a, jobdesk_a, barber_a, "Tugas A", "2026-07-10")
    _insert_riwayat_pekerjaan(tenant_b, jobdesk_b, barber_b, "Tugas B", "2026-07-10")

    jumlah = jobdesk_db.hapus_riwayat_pekerjaan_sebelum(tenant_a, "2026-09-01")
    assert jumlah == 1
    assert jobdesk_db.get_riwayat_pekerjaan(tenant_a, barber_id=barber_a) == []
    assert len(jobdesk_db.get_riwayat_pekerjaan(tenant_b, barber_id=barber_b)) == 1  # tenant lain TIDAK ikut tersentuh


def test_jalankan_pembersihan_hapus_riwayat_pekerjaan_tanpa_pandang_status_email(single_tenant, monkeypatch):
    """Kelompok 2 (hapus langsung) -- TETAP terhapus walau tenant belum
    punya email terdaftar, sama seperti Log Audit/Koreksi/Slip Gaji/Libur/
    Kasbon."""
    tenant_id = single_tenant["tenant_id"]
    barber_id = database.add_barber("Barber Pekerjaan Orkestrator", tenant_id=tenant_id)
    jobdesk_id = jobdesk_db.tambah_jobdesk("Rapikan rak produk", tenant_id=tenant_id, barber_id=barber_id)
    _insert_riwayat_pekerjaan(tenant_id, jobdesk_id, barber_id, "Rapikan rak produk", "2026-07-15")

    monkeypatch.setattr(data_purge_db, "_sekarang_wib", lambda: datetime(2026, 9, 10, 8, 0, tzinfo=WIB))
    hasil = data_purge_db.jalankan_pembersihan()
    per = hasil["per_tenant"][str(tenant_id)]
    assert per["email_terkirim"] is None  # tidak ada kerjaan Kelompok 1 sama sekali
    assert per["riwayat_pekerjaan_dihapus"] == 1
    assert jobdesk_db.get_riwayat_pekerjaan(tenant_id, barber_id=barber_id) == []
