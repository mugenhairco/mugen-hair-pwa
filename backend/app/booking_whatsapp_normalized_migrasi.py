"""
booking_whatsapp_normalized_migrasi.py — BUGFIX PERFORMA fitur "Sudah
Booking?" (audit bug/kode yang membebani server POS+Booking Online+Booking
Mandiri, permintaan Owner)
=============================================================================
Satu kolom baru di `bookings` (ALTER TABLE, nullable, TANPA backfill massal --
pola SAMA PERSIS booking_status_token_migrasi.py):

- `customer_whatsapp_normalized` TEXT -- hasil booking_db.py::
  _normalisasi_whatsapp(customer_whatsapp) DISIMPAN saat booking dibuat
  (buat_booking()), supaya lookup "Sudah Booking?" (booking_db.py::
  cari_booking_terbaru_whatsapp(), dipanggil endpoint publik tiap kali
  customer klik "Sudah Booking?") bisa pakai WHERE yang diindeks langsung
  -- sebelumnya fungsi ini SELALU fetch 300 baris terbaru tenant itu lalu
  menormalisasi tiap baris satu per satu di Python untuk dibandingkan.

  NULL untuk booking LAMA (dibuat SEBELUM migrasi ini) -- SENGAJA TIDAK
  di-backfill massal saat startup (konsisten dengan filosofi proyek ini,
  lihat juga booking_status_token_migrasi.py: "hindari migrasi retroaktif
  massal tanpa kebutuhan nyata"). cari_booking_terbaru_whatsapp() TETAP
  fallback ke scan+normalisasi lama HANYA kalau lookup cepat ini tidak
  ketemu (mis. booking lama) -- TIDAK ADA regresi fungsional, murni
  mempercepat kasus umum (booking baru, makin lama makin dominan).

Index (tenant_id, customer_whatsapp_normalized), BUKAN unique -- satu
nomor WA wajar punya banyak booking (riwayat), lookup-nya sendiri sudah
ORDER BY created_at DESC LIMIT 1 di pemanggil.

WAJIB dipanggil SETELAH migrasi_tenant() (lihat main.py) -- kolom
`tenant_id` di `bookings` baru ada setelah migrasi itu, index di sini ikut
kolom tersebut.

Instalasi Postgres yang setara ada di postgres_schema.py (ALTER TABLE ADD
COLUMN IF NOT EXISTS + CREATE INDEX IF NOT EXISTS, blok terpisah -- modul
ini TIDAK diimpor dari sana, duplikasi SENGAJA mengikuti pola yang sudah
dipakai seluruh proyek)."""

from database import get_conn


def migrasi_booking_whatsapp_normalized():
    with get_conn() as conn:
        kolom = [r["name"] for r in conn.execute("PRAGMA table_info(bookings)").fetchall()]
        if "customer_whatsapp_normalized" not in kolom:
            conn.execute("ALTER TABLE bookings ADD COLUMN customer_whatsapp_normalized TEXT")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_bookings_tenant_wa_norm "
            "ON bookings(tenant_id, customer_whatsapp_normalized)"
        )
