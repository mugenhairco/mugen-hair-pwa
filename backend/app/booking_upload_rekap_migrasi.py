"""
booking_upload_rekap_migrasi.py — Migrasi skema untuk FITUR Upload Manual
Transaksi Hari Ini -> Rekap (PERMINTAAN Owner)
=============================================================================
Dua kolom baru di `bookings` (ALTER TABLE, idempotent, TANPA menghapus/
menimpa data yang sudah ada -- pola SAMA PERSIS booking_notif_dimatikan_
migrasi.py):

- `diupload_ke_rekap` INTEGER NOT NULL DEFAULT 0 -- booking (online MAUPUN
  Booking Mandiri) yang baru `terverifikasi` TIDAK LAGI otomatis masuk
  Rekap/terlihat akun barber lain. Kasir harus menekan tombol upload di
  tab "Transaksi Hari Ini" (atau menunggu auto-upload jam 23:59 WIB) --
  lihat rekap_gabungan_db.py::upload_transaksi_hari_ini()/
  _ambil_kontribusi_booking().
- `diupload_at` TEXT -- waktu (WIB) terakhir ditandai diupload, murni
  audit/debug.

Backfill SEKALI SAJA (blok `if` di bawah cuma jalan pas kolom baru
PERTAMA KALI ditambahkan, tidak pernah lagi setelahnya): booking LAMA
yang SUDAH `terverifikasi`+`aktif` SEBELUM fitur ini ada sudah terlanjur
masuk Rekap lewat jalur otomatis lama -- WAJIB ditandai 1 di sini, BUKAN
dibiarkan default 0, supaya kalau nanti ada aksi "undo" (batalkan/
reschedule/hapus) menyentuh booking tanggal lama, rebuild TIDAK keliru
menganggapnya "belum diupload" lalu malah menghapus kontribusi yang
sudah benar dari Rekap.

Instalasi Postgres yang setara ada di postgres_schema.py (ALTER TABLE ADD
COLUMN IF NOT EXISTS + _migrasi_upload_rekap() terpisah berbasis flag
settings, karena ALTER TABLE polos Postgres tidak bisa membedakan
"baru ditambahkan" vs "sudah ada dari deploy sebelumnya" -- modul ini
TIDAK diimpor dari sana, duplikasi SENGAJA mengikuti pola yang sudah
dipakai seluruh proyek)."""

from database import get_conn


def migrasi_booking_upload_rekap():
    with get_conn() as conn:
        kolom = [r["name"] for r in conn.execute("PRAGMA table_info(bookings)").fetchall()]
        if "diupload_ke_rekap" not in kolom:
            conn.execute("ALTER TABLE bookings ADD COLUMN diupload_ke_rekap INTEGER NOT NULL DEFAULT 0")
            conn.execute(
                "UPDATE bookings SET diupload_ke_rekap = 1 "
                "WHERE status_pembayaran = 'terverifikasi' AND status_booking = 'aktif'"
            )
        if "diupload_at" not in kolom:
            conn.execute("ALTER TABLE bookings ADD COLUMN diupload_at TEXT")
