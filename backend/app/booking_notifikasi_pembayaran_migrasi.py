"""booking_notifikasi_pembayaran_migrasi.py — Migrasi skema untuk BUGFIX
audit payment gateway (Temuan #3C): penanda idempoten pengiriman WA/push
konfirmasi pembayaran booking
=============================================================================
Satu kolom baru di `bookings` (ALTER TABLE, idempotent, TANPA menghapus/
menimpa data yang sudah ada -- pola SAMA PERSIS booking_versi_migrasi.py):

- `notifikasi_pembayaran_terkirim_at` TEXT DEFAULT NULL -- diklaim (CAS,
  `WHERE notifikasi_pembayaran_terkirim_at IS NULL`) oleh booking_db.py::
  verifikasi_pembayaran() TEPAT SEBELUM memicu WA/push "konfirmasi_
  pembayaran" -- SATU-SATUNYA titik yang boleh mengisinya.

  Alasan: SEBELUMNYA notifikasi hanya dikirim pada transisi PERTAMA
  status_pembayaran -> 'terverifikasi' (CAS `menang_klaim`) -- kalau
  proses server terhenti TEPAT di antara transisi status itu SELESAI
  tersimpan dan background thread pengirim WA/push sempat berjalan (mis.
  restart/OOM), notifikasi itu HILANG SELAMANYA: webhook/cascade duplikat
  berikutnya (lihat snap_webhook.py::terapkan_status_transaksi()) menemukan
  status SUDAH 'terverifikasi' (CAS transisi status gagal, menang_klaim
  status =False) dan TIDAK PERNAH mencoba mengirim notifikasi lagi. Kolom
  ini memisahkan "transisi status SUDAH terjadi" dari "notifikasi SUDAH
  (coba) dikirim" -- dua klaim CAS INDEPENDEN -- supaya retry duplikat
  bisa melanjutkan SISI KEDUA tanpa mengulang/menggandakan sisi pertama.

  BACKFILL (supaya migrasi ini TIDAK memicu kiriman WA retroaktif ke
  booking LAMA yang sudah terverifikasi SEBELUM kolom ini ada): diisi
  langsung dari pembayaran_diterima_at untuk SEMUA baris yang SUDAH
  'terverifikasi' pada saat migrasi ini jalan -- dianggap "sudah pernah
  dikirim" apa adanya (TIDAK ada cara mengetahui retroaktif apakah
  pengiriman ASLI-nya sungguh sukses, dan mengirim ulang WA ke SELURUH
  riwayat booking lama jelas BUKAN perilaku yang diinginkan). HANYA
  booking yang terverifikasi SETELAH migrasi ini yang mulai dengan NULL
  murni.

Instalasi Postgres yang setara ada di postgres_schema.py (ALTER TABLE ADD
COLUMN IF NOT EXISTS + backfill UPDATE idempotent yang sama, blok terpisah
-- modul ini TIDAK diimpor dari sana, duplikasi SENGAJA mengikuti pola
yang sudah dipakai seluruh proyek)."""

from database import get_conn


def migrasi_booking_notifikasi_pembayaran():
    with get_conn() as conn:
        kolom = [r["name"] for r in conn.execute("PRAGMA table_info(bookings)").fetchall()]
        if "notifikasi_pembayaran_terkirim_at" not in kolom:
            conn.execute("ALTER TABLE bookings ADD COLUMN notifikasi_pembayaran_terkirim_at TEXT DEFAULT NULL")
            conn.execute(
                "UPDATE bookings SET notifikasi_pembayaran_terkirim_at = pembayaran_diterima_at "
                "WHERE status_pembayaran = 'terverifikasi' AND pembayaran_diterima_at IS NOT NULL"
            )
