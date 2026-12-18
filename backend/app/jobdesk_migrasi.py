"""
jobdesk_migrasi.py — Migrasi skema untuk FITUR Kru (OB): Jobdesk & Jadwal Kerja
=============================================================================
PERMINTAAN Owner: role Kru (OB) -- karyawan dengan akun login sendiri
(role='staff' + Role custom "Kru (OB)", lihat user_roles_db.py/
permissions.py) yang mengerjakan checklist kebersihan harian ("Pekerjaan")
dan absen sendiri (check-in/out, lihat attendance_db.py -- Kru adalah baris
`barbers` berjabatan 'kru', SAMA PERSIS mekanisme Non-Barber yang sudah ada,
lihat karyawan_migrasi.py).

Dua perubahan skema di sini:

1. Kolom baru `barbers.jam_kerja_mulai`/`jam_kerja_selesai` (TEXT "HH:MM",
   nullable) -- PERMINTAAN Owner eksplisit: jam kerja Kru diatur Owner
   PER-INDIVIDU, TERPISAH TOTAL dari jam operasional toko (booking_db.py)
   maupun jadwal shift Barber (attendance_db.py::get_settings(), satu
   jam_masuk/jam_pulang untuk SEMUA Barber). NULL (belum diisi Owner) =
   Kru itu tidak terikat jendela waktu sama sekali saat Check In (perilaku
   lama Non-Barber, lihat attendance_db.py::validasi_checkin()). Kolom ini
   HANYA dibaca untuk jabatan='kru' -- tidak berpengaruh ke Barber/Kasir/OB.

2. Tabel baru `jobdesk` (master pekerjaan per tenant, SEPENUHNYA diatur
   Owner -- TIDAK ADA daftar hardcoded) dan `jobdesk_completion` (riwayat
   checklist selesai, PERMANEN -- lihat catatan `nama_snapshot` di
   jobdesk_db.py: mengedit/menonaktifkan/menghapus jobdesk TIDAK PERNAH
   mengubah/menghapus baris riwayat yang sudah ada, PERMINTAAN Owner
   eksplisit).

Idempotent (aman dipanggil berulang kali), TIDAK PERNAH menghapus/menimpa
data yang sudah ada.
"""

from database import get_conn


def migrasi_jobdesk():
    with get_conn() as conn:
        _migrasi_kolom_jam_kerja_kru(conn)
        _buat_tabel_jobdesk(conn)
        _buat_tabel_jobdesk_completion(conn)


def _migrasi_kolom_jam_kerja_kru(conn):
    kolom = [r["name"] for r in conn.execute("PRAGMA table_info(barbers)").fetchall()]
    if "jam_kerja_mulai" not in kolom:
        conn.execute("ALTER TABLE barbers ADD COLUMN jam_kerja_mulai TEXT")
    if "jam_kerja_selesai" not in kolom:
        conn.execute("ALTER TABLE barbers ADD COLUMN jam_kerja_selesai TEXT")


def _buat_tabel_jobdesk(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS jobdesk (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            tenant_id   INTEGER,
            nama        TEXT NOT NULL,
            aktif       INTEGER NOT NULL DEFAULT 1,
            barber_id   INTEGER,
            urutan      INTEGER NOT NULL DEFAULT 0,
            created_at  TEXT NOT NULL,
            updated_at  TEXT,
            FOREIGN KEY (barber_id) REFERENCES barbers(id)
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobdesk_tenant_id ON jobdesk(tenant_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobdesk_barber_id ON jobdesk(barber_id)")


def _buat_tabel_jobdesk_completion(conn):
    # `jobdesk_id` SENGAJA tanpa FK -- riwayat ini harus tetap utuh walau
    # baris jobdesk induknya nanti DIHAPUS (bukan cuma dinonaktifkan),
    # lihat nama_snapshot di bawah (PERMINTAAN Owner: "perubahan jobdesk
    # tidak boleh menghilangkan riwayat pekerjaan lama").
    conn.execute("""
        CREATE TABLE IF NOT EXISTS jobdesk_completion (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            tenant_id      INTEGER,
            jobdesk_id     INTEGER,
            nama_snapshot  TEXT NOT NULL,
            barber_id      INTEGER NOT NULL,
            tanggal        TEXT NOT NULL,
            selesai_at     TEXT NOT NULL,
            created_at     TEXT NOT NULL,
            UNIQUE(jobdesk_id, tanggal)
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobdesk_completion_tenant_id ON jobdesk_completion(tenant_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobdesk_completion_barber_id ON jobdesk_completion(barber_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobdesk_completion_tanggal ON jobdesk_completion(tanggal)")
