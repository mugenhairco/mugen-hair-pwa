"""
booking_versi_migrasi.py — Migrasi skema untuk FITUR Anti Stale-Push
Booking List (PERMINTAAN Owner, lanjutan cache _cacheBookingList)
=============================================================================
Satu kolom baru di `bookings` (ALTER TABLE, idempotent, TANPA menghapus/
menimpa data yang sudah ada -- pola SAMA PERSIS booking_notif_dimatikan_
migrasi.py):

- `versi` INTEGER NOT NULL DEFAULT 1 -- penanda urutan mutasi PER BOOKING,
  dinaikkan (`versi = versi + 1`) oleh batalkan_booking()/
  verifikasi_pembayaran()/reschedule_booking() di booking_db.py SETIAP
  kali benar-benar mengubah baris (dalam `_kunci_booking()`, jadi
  NAIKNYA SELALU serial/tidak pernah tabrakan untuk booking_id yang
  sama). Push "booking_baru"/"booking_berubah" (lihat push_service.py)
  membawa `versi` ini apa adanya (bagian dari get_booking(), SELECT
  `bk.*` -- tidak perlu kode tambahan di sana).

  Alasan: push dikirim lewat thread terpisah per aksi (_jalankan_di_
  belakang()) -- URUTAN KEDATANGAN di browser TIDAK terjamin sama
  dengan urutan mutasi SEBENARNYA di database (push utk aksi yang
  SEBENARNYA lebih lama bisa tiba LEBIH BELAKANGAN). Frontend
  (pages/booking.js::_perbaruiSemuaCacheBookingList()) membandingkan
  `versi` baris yang SUDAH ada di cache vs `versi` payload yang baru
  masuk -- payload dengan `versi` LEBIH KECIL/SAMA (stale) DIABAIKAN,
  tidak pernah menimpa data yang sudah lebih baru. created_at/timestamp
  kedatangan SENGAJA TIDAK dipakai sebagai acuan urutan (jam device
  pengirim/jaringan tidak bisa dipercaya sinkron).

Instalasi Postgres yang setara ada di postgres_schema.py (ALTER TABLE ADD
COLUMN IF NOT EXISTS, blok terpisah -- modul ini TIDAK diimpor dari sana,
duplikasi SENGAJA mengikuti pola yang sudah dipakai seluruh proyek)."""

from database import get_conn


def migrasi_booking_versi():
    with get_conn() as conn:
        kolom = [r["name"] for r in conn.execute("PRAGMA table_info(bookings)").fetchall()]
        if "versi" not in kolom:
            conn.execute("ALTER TABLE bookings ADD COLUMN versi INTEGER NOT NULL DEFAULT 1")
