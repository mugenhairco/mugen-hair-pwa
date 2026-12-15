"""test_pos_overdue_verifikasi.py — FITUR BARU Penguncian Upload Rekap
(PERMINTAAN Owner): booking "overdue" (menunggu_verifikasi, dibuat SEBELUM
hari ini) harus diputuskan (bayar tanggal dibuat, atau dibatalkan) lewat
message box SEBELUM tombol Upload bisa dipakai lagi
=============================================================================
Cakupan: booking_db.get_booking_overdue_verifikasi() (deteksi, metode
"gateway" dikecualikan, booking yang DIBUAT hari ini TIDAK overdue walau
layanannya jauh di masa depan) dan resolve_booking_overdue() (Ya = verifikasi
dengan pembayaran_diterima_at = created_at booking itu sendiri + langsung
masuk Rekap tanpa perlu klik Upload lagi; Tidak = dibatalkan + notifikasi
WA "pembatalan" lewat batalkan_booking() yang sudah ada, TIDAK ada logika
baru)."""

import itertools
from datetime import datetime, timedelta, timezone

import booking_db
import database as db
import rekap_gabungan_db
from booking_db import _hari_ini_wib, get_conn, WIB

# BUGFIX (CI flaky -- "time bomb"): dua test di bawah booking layanan untuk
# "hari ini" jam_mulai="10:00" (hardcode lewat _buat_booking_dibuat_kemarin()),
# padahal _validasi_slot_tersedia() menolak jam yang sudah lewat relatif
# WAKTU NYATA SAAT TEST JALAN -- begitu CI kebetulan jalan setelah jam 10:00
# WIB, booking ini SELALU ditolak ("Jam yang dipilih sudah lewat."), apa pun
# kode yang diuji. Dibekukan ke waktu tetap (pola SAMA seperti
# test_attendance.py/test_absensi_reminder.py) supaya tidak lagi tergantung
# jam nyata CI berjalan.
_WAKTU_TETAP_SEBELUM_BUKA = datetime(2026, 1, 15, 9, 0, tzinfo=WIB)

_urutan_unik = itertools.count(1)


def _siapkan_barber_dan_service(tenant_id, nominal=100000):
    n = next(_urutan_unik)
    barber_id = db.add_barber(f"Barber Overdue T{tenant_id}-{n}", tenant_id=tenant_id)
    service_id = db.add_service(f"Potong Rambut Overdue T{tenant_id}-{n}", nominal, tenant_id=tenant_id)
    return barber_id, service_id


def _buat_booking_dibuat_kemarin(tenant_id, metode_pembayaran, tanggal_layanan=None, nominal=100000):
    """Simulasikan booking yang DIBUAT kemarin (created_at dimundurkan
    langsung lewat SQL, buat_booking() sendiri SELALU pakai waktu sekarang)
    -- metode_pembayaran APA PUN kecuali "gateway" boleh "overdue"."""
    booking_db.update_payment_settings(metode_aktif=["qris", "gateway", "cash"], tenant_id=tenant_id)
    barber_id, service_id = _siapkan_barber_dan_service(tenant_id, nominal)
    tanggal_layanan = tanggal_layanan or (_hari_ini_wib() + timedelta(days=4)).isoformat()
    booking = booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal_layanan, jam_mulai="10:00", service_ids=[service_id],
        customer_nama="Budi", customer_whatsapp="081234567890", metode_pembayaran=metode_pembayaran,
        tenant_id=tenant_id,
    )
    # created_at ASLI buat_booking() memakai datetime.now() POLOS (naive,
    # waktu server -- lihat tanggal_wib_dari_timestamp()), BUKAN
    # _sekarang_wib() -- mundurkan dengan basis yang SAMA supaya konversi
    # WIB saat dibaca kembali tidak meleset.
    #
    # BUGFIX test ini sendiri: SEBELUMNYA basisnya `datetime.now()` (jam
    # dinding NYATA proses ini), BUKAN `booking_db._sekarang_wib()` --
    # begitu test LAIN di file ini membekukan _sekarang_wib() (lihat
    # _WAKTU_TETAP_SEBELUM_BUKA di atas, dipakai test resolve_booking_
    # overdue_ya_*), "kemarin" di sini TETAP dihitung dari jam NYATA
    # (Desember 2026), sedangkan resolve_booking_overdue()'s pengecekan
    # overdue BARU (lihat booking_db.py) membandingkan created_at ini
    # terhadap _sekarang_wib() yang DIBEKUKAN (Januari 2026) -- created_at
    # "nyata" itu jadi lebih BARU dari "hari ini" versi beku, salah
    # tersimpul "belum overdue (dibuat hari ini)". SEKARANG basisnya
    # booking_db._sekarang_wib() (otomatis ikut beku kalau dipatch test),
    # dikonversi ke UTC polos (BUKAN WIB polos) supaya basisnya TETAP SAMA
    # dengan yang diasumsikan tanggal_wib_dari_timestamp() (lihat catatan
    # di atas) -- aman untuk test manapun, dibekukan atau tidak.
    sekarang_utc_polos = booking_db._sekarang_wib().astimezone(timezone.utc).replace(tzinfo=None)
    kemarin = (sekarang_utc_polos - timedelta(days=1)).isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute("UPDATE bookings SET created_at = ? WHERE id = ?", (kemarin, booking["id"]))
    return booking_db.get_booking(booking["id"]), barber_id


def test_get_booking_overdue_verifikasi_dasar(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    overdue, _ = _buat_booking_dibuat_kemarin(tenant_id, "qris")

    hasil = booking_db.get_booking_overdue_verifikasi(tenant_id)

    assert [b["id"] for b in hasil] == [overdue["id"]]


def test_get_booking_overdue_verifikasi_kecualikan_gateway(single_tenant):
    """Payment Gateway (VA/QRIS dinamis Faspay) diverifikasi OTOMATIS
    lewat webhook resmi -- TIDAK PERNAH "menggantung" menunggu admin
    seperti metode manual, jadi TIDAK PERNAH dianggap overdue."""
    tenant_id = single_tenant["tenant_id"]
    _buat_booking_dibuat_kemarin(tenant_id, "gateway")

    assert booking_db.get_booking_overdue_verifikasi(tenant_id) == []


def test_get_booking_overdue_verifikasi_kecualikan_dibuat_hari_ini(single_tenant):
    """Booking dibuat HARI INI untuk layanan jauh di masa depan TIDAK
    overdue -- masih wajar menunggu verifikasi, baru overdue besok."""
    tenant_id = single_tenant["tenant_id"]
    booking_db.update_payment_settings(metode_aktif=["qris"], tenant_id=tenant_id)
    barber_id, service_id = _siapkan_barber_dan_service(tenant_id)
    tanggal_jauh = (_hari_ini_wib() + timedelta(days=10)).isoformat()
    booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal_jauh, jam_mulai="10:00", service_ids=[service_id],
        customer_nama="Budi", customer_whatsapp="081234567890", metode_pembayaran="qris",
        tenant_id=tenant_id,
    )

    assert booking_db.get_booking_overdue_verifikasi(tenant_id) == []


def test_get_booking_overdue_verifikasi_kecualikan_yang_sudah_terverifikasi_atau_batal(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    sudah_verif, _ = _buat_booking_dibuat_kemarin(tenant_id, "qris")
    booking_db.verifikasi_pembayaran(sudah_verif["id"], oleh="admin1")
    sudah_batal, _ = _buat_booking_dibuat_kemarin(tenant_id, "cash")
    booking_db.batalkan_booking(sudah_batal["id"])

    assert booking_db.get_booking_overdue_verifikasi(tenant_id) == []


def test_resolve_booking_overdue_ya_pakai_tanggal_dibuat_dan_langsung_masuk_rekap(single_tenant, monkeypatch):
    """Jawab "Ya" -- pembayaran_diterima_at = created_at booking (BUKAN
    waktu sekarang), dan kontribusinya LANGSUNG masuk Rekap TANPA perlu
    Kasir klik tombol Upload lagi."""
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr("booking_db.whatsapp_service.kirim_whatsapp_dengan_id", lambda *a, **kw: (True, None))
    monkeypatch.setattr(booking_db, "_sekarang_wib", lambda: _WAKTU_TETAP_SEBELUM_BUKA)
    tanggal_layanan = _hari_ini_wib().isoformat()
    overdue, barber_id = _buat_booking_dibuat_kemarin(tenant_id, "qris", tanggal_layanan=tanggal_layanan)
    created_at_asli = overdue["created_at"]

    hasil = booking_db.resolve_booking_overdue(overdue["id"], sudah_bayar=True, oleh="admin1")

    assert hasil["status_pembayaran"] == "terverifikasi"
    assert hasil["pembayaran_diterima_at"] == created_at_asli  # BUKAN waktu sekarang
    assert hasil["diupload_ke_rekap"] == 1

    # TIDAK perlu panggil upload_transaksi_hari_ini() -- langsung ada di Rekap.
    rekap = db.get_transaksi_list(
        tahun=int(tanggal_layanan[:4]), bulan=int(tanggal_layanan[5:7]), barber_id=barber_id, tenant_id=tenant_id)
    assert len(rekap) == 1


def test_resolve_booking_overdue_ya_menggabung_dengan_rekap_yang_sudah_di_upload(single_tenant, monkeypatch):
    """PERMINTAAN Owner (pilihan A): kalau Rekap hari itu SUDAH pernah
    di-upload (mis. Kasir klik Upload jam 19:00), booking overdue yang
    baru diputuskan belakangan harus MENAMBAHKAN kontribusinya ke baris
    yang sudah ada -- bukan membuat baris baru/menghapus yang lama."""
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr("booking_db.whatsapp_service.kirim_whatsapp_dengan_id", lambda *a, **kw: (True, None))
    monkeypatch.setattr(booking_db, "_sekarang_wib", lambda: _WAKTU_TETAP_SEBELUM_BUKA)
    tanggal_layanan = _hari_ini_wib().isoformat()

    # Booking "biasa" (TIDAK overdue) sudah terverifikasi & ter-upload duluan.
    booking_db.update_payment_settings(metode_aktif=["qris", "cash"], tenant_id=tenant_id)
    barber_id, service_id = _siapkan_barber_dan_service(tenant_id)
    booking_pertama = booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal_layanan, jam_mulai="10:00", service_ids=[service_id],
        customer_nama="Rina", customer_whatsapp="081234567899", metode_pembayaran="cash",
        tenant_id=tenant_id,
    )
    booking_db.verifikasi_pembayaran(booking_pertama["id"], oleh="admin1")
    rekap_gabungan_db.upload_transaksi_hari_ini(tenant_id, tanggal_layanan)
    rekap_sebelum = db.get_transaksi_list(
        tahun=int(tanggal_layanan[:4]), bulan=int(tanggal_layanan[5:7]), barber_id=barber_id, tenant_id=tenant_id)
    assert len(rekap_sebelum) == 1
    assert rekap_sebelum[0]["jumlah_item"] == 1

    # Booking overdue untuk BARBER & TANGGAL LAYANAN yang SAMA, diputuskan belakangan.
    n = next(_urutan_unik)
    service_id_2 = db.add_service(f"Cuci Rambut Overdue T{tenant_id}-{n}", 50000, tenant_id=tenant_id)
    booking_overdue = booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal_layanan, jam_mulai="13:00", service_ids=[service_id_2],
        customer_nama="Budi", customer_whatsapp="081234567890", metode_pembayaran="qris",
        tenant_id=tenant_id,
    )
    kemarin = (booking_db._sekarang_wib() - timedelta(days=1)).isoformat(timespec="seconds")[:-6]
    with get_conn() as conn:
        conn.execute("UPDATE bookings SET created_at = ? WHERE id = ?", (kemarin, booking_overdue["id"]))

    booking_db.resolve_booking_overdue(booking_overdue["id"], sudah_bayar=True, oleh="admin1")

    rekap_sesudah = db.get_transaksi_list(
        tahun=int(tanggal_layanan[:4]), bulan=int(tanggal_layanan[5:7]), barber_id=barber_id, tenant_id=tenant_id)
    assert len(rekap_sesudah) == 1  # TETAP satu baris (digabung, bukan baris baru)
    assert rekap_sesudah[0]["jumlah_item"] == 2  # kontribusi lama + baru


def test_resolve_booking_overdue_tidak_membatalkan_dan_kirim_notifikasi(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    overdue, _ = _buat_booking_dibuat_kemarin(tenant_id, "qris")

    # Mock dipasang SETELAH booking dibuat -- notifikasi saat pembuatan
    # (reminder_qris, dan mungkin "di luar jam operasional" tergantung jam
    # sungguhan saat test dijalankan) BUKAN yang diuji di sini.
    panggilan = []
    def _tangkap(nomor, pesan, tenant_id=None, baileys_timeout_detik=None):
        panggilan.append({"pesan": pesan})
        return True, None
    monkeypatch.setattr("booking_db.whatsapp_service.kirim_whatsapp_dengan_id", _tangkap)

    hasil = booking_db.resolve_booking_overdue(overdue["id"], sudah_bayar=False)

    assert hasil["status_booking"] == "dibatalkan"
    assert hasil["status_pembayaran"] == "menunggu_verifikasi"  # TIDAK ikut diverifikasi
    assert len(panggilan) == 1  # notifikasi "pembatalan" terkirim (lewat batalkan_booking() yang sudah ada)
    assert "batal" in panggilan[0]["pesan"].lower()


def test_resolve_booking_overdue_sudah_tidak_menunggu_verifikasi_ditolak(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    overdue, _ = _buat_booking_dibuat_kemarin(tenant_id, "qris")
    booking_db.batalkan_booking(overdue["id"])

    import pytest
    with pytest.raises(ValueError, match="sudah tidak menunggu"):
        booking_db.resolve_booking_overdue(overdue["id"], sudah_bayar=True)


def test_resolve_booking_overdue_tolak_metode_gateway(single_tenant):
    """BUGFIX (audit lanjutan -- hanya mengandalkan filter GET): endpoint
    POST resolve TIDAK BOLEH memproses booking metode "gateway" (VA/QRIS
    dinamis Faspay, diverifikasi OTOMATIS lewat webhook) walau dipanggil
    LANGSUNG dengan booking_id-nya (bypass GET /booking-overdue yang
    SUDAH menyaringnya) -- lihat get_booking_overdue_verifikasi()."""
    tenant_id = single_tenant["tenant_id"]
    overdue_gateway, _ = _buat_booking_dibuat_kemarin(tenant_id, "gateway")

    import pytest
    with pytest.raises(ValueError, match="Payment Gateway"):
        booking_db.resolve_booking_overdue(overdue_gateway["id"], sudah_bayar=True)


def test_resolve_booking_overdue_tolak_belum_overdue(single_tenant, monkeypatch):
    """BUGFIX (audit lanjutan -- hanya mengandalkan filter GET): endpoint
    POST resolve TIDAK BOLEH memproses booking yang BARU dibuat HARI INI
    (belum overdue sama sekali) walau dipanggil LANGSUNG dengan
    booking_id-nya -- booking seperti ini normalnya TIDAK PERNAH muncul
    di GET /booking-overdue (lihat get_booking_overdue_verifikasi()),
    jadi harus ditolak di sini juga, bukan cuma diasumsikan tidak akan
    pernah dipanggil."""
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(booking_db, "_sekarang_wib", lambda: _WAKTU_TETAP_SEBELUM_BUKA)
    booking_db.update_payment_settings(metode_aktif=["qris"], tenant_id=tenant_id)
    barber_id, service_id = _siapkan_barber_dan_service(tenant_id)
    tanggal_layanan = (_hari_ini_wib() + timedelta(days=4)).isoformat()
    booking_hari_ini = booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal_layanan, jam_mulai="10:00", service_ids=[service_id],
        customer_nama="Budi", customer_whatsapp="081234567890", metode_pembayaran="qris",
        tenant_id=tenant_id,
    )

    import pytest
    with pytest.raises(ValueError, match="belum overdue"):
        booking_db.resolve_booking_overdue(booking_hari_ini["id"], sudah_bayar=True)
