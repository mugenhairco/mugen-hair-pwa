"""booking_notifikasi_pembayaran_migrasi.py — Migrasi skema untuk BUGFIX
audit payment gateway (Temuan #3C): penanda idempoten pengiriman WA/push
konfirmasi pembayaran booking
=============================================================================
Dua kolom baru di `bookings` (ALTER TABLE, idempotent, TANPA menghapus/
menimpa data yang sudah ada -- pola SAMA PERSIS booking_versi_migrasi.py):

- `notifikasi_wa_pembayaran_terkirim_at` TEXT DEFAULT NULL
- `notifikasi_push_pembayaran_terkirim_at` TEXT DEFAULT NULL

TERPISAH TOTAL (bukan satu kolom gabungan seperti revisi pertama) --
PERMINTAAN Owner: "pisahkan status pengiriman WhatsApp dan push" supaya
kegagalan salah satu TIDAK PERNAH menahan retry yang lain. Masing-masing
diklaim (CAS `WHERE kolom IS NULL`) DAN ditulis DI DALAM fungsi pengirimnya
sendiri (booking_db.py::_kirim_notifikasi_wa_pembayaran_booking()/
_kirim_notifikasi_push_pembayaran_booking()) -- SETELAH percobaan
pengiriman benar-benar berjalan, BUKAN sebelum. Kalau percobaan gagal
(WA: whatsapp_service.kirim_whatsapp_dengan_id() return False) ATAU proses
terhenti SEBELUM sempat mencoba sama sekali (restart Render dkk), kolom
TETAP NULL -- retry berikutnya (webhook/cascade duplikat) akan mencoba
lagi, BUKAN dianggap selesai selamanya hanya karena status_pembayaran
booking sudah 'terverifikasi'.

BACKFILL (supaya migrasi ini TIDAK memicu kiriman WA/push retroaktif ke
booking LAMA yang sudah terverifikasi SEBELUM kolom ini ada): KEDUANYA
diisi langsung dari pembayaran_diterima_at untuk SEMUA baris yang SUDAH
'terverifikasi' pada saat migrasi ini jalan -- dianggap "sudah pernah
dikirim" apa adanya (TIDAK ada cara mengetahui retroaktif apakah
pengiriman ASLI-nya sungguh sukses, dan mengirim ulang WA/push ke SELURUH
riwayat booking lama jelas BUKAN perilaku yang diinginkan). HANYA booking
yang terverifikasi SETELAH migrasi ini yang mulai dengan NULL murni.

Instalasi Postgres yang setara ada di postgres_schema.py (ALTER TABLE ADD
COLUMN IF NOT EXISTS + backfill UPDATE idempotent yang sama, blok terpisah
-- modul ini TIDAK diimpor dari sana, duplikasi SENGAJA mengikuti pola
yang sudah dipakai seluruh proyek)."""

from database import get_conn


def migrasi_booking_notifikasi_pembayaran():
    with get_conn() as conn:
        kolom = [r["name"] for r in conn.execute("PRAGMA table_info(bookings)").fetchall()]
        if "notifikasi_wa_pembayaran_terkirim_at" not in kolom:
            conn.execute("ALTER TABLE bookings ADD COLUMN notifikasi_wa_pembayaran_terkirim_at TEXT DEFAULT NULL")
            conn.execute(
                "UPDATE bookings SET notifikasi_wa_pembayaran_terkirim_at = pembayaran_diterima_at "
                "WHERE status_pembayaran = 'terverifikasi' AND pembayaran_diterima_at IS NOT NULL"
            )
        if "notifikasi_push_pembayaran_terkirim_at" not in kolom:
            conn.execute("ALTER TABLE bookings ADD COLUMN notifikasi_push_pembayaran_terkirim_at TEXT DEFAULT NULL")
            conn.execute(
                "UPDATE bookings SET notifikasi_push_pembayaran_terkirim_at = pembayaran_diterima_at "
                "WHERE status_pembayaran = 'terverifikasi' AND pembayaran_diterima_at IS NOT NULL"
            )
