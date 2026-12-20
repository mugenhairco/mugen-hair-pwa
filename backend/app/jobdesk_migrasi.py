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

3. REVISI (PERMINTAAN Owner: pekerjaan "Berkala" -- dicentang ULANG tiap
   interval tertentu dalam satu hari, mis. menyapu tiap 2 jam): `jobdesk`
   dapat 3 kolom baru (`jenis`/`jam_mulai_pengulangan`/`interval_menit`,
   ADD COLUMN biasa). `jobdesk_completion` di-REBUILD (SQLite TIDAK BISA
   DROP CONSTRAINT) supaya constraint lama `UNIQUE(jobdesk_id, tanggal)`
   -- yang mengasumsikan SATU baris/hari -- diganti DUA index UNIQUE
   PARSIAL (lihat `_rebuild_tabel_jobdesk_completion()`), dan `selesai_at`
   jadi NULLABLE (baris "terlewat" tidak punya waktu selesai). Pola rebuild
   PERSIS sama seperti slip_gaji_db.py::migrasi_slip_gaji() (tanggal_mulai).

Idempotent (aman dipanggil berulang kali), TIDAK PERNAH menghapus/menimpa
data yang sudah ada.
"""

from database import get_conn


def migrasi_jobdesk():
    with get_conn() as conn:
        _migrasi_kolom_jam_kerja_kru(conn)
        _buat_tabel_jobdesk(conn)
        _migrasi_kolom_berkala_jobdesk(conn)
        _buat_tabel_jobdesk_completion(conn)
        _rebuild_tabel_jobdesk_completion(conn)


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


def _migrasi_kolom_berkala_jobdesk(conn):
    kolom = [r["name"] for r in conn.execute("PRAGMA table_info(jobdesk)").fetchall()]
    if "jenis" not in kolom:
        conn.execute("ALTER TABLE jobdesk ADD COLUMN jenis TEXT NOT NULL DEFAULT 'satu_kali'")
    if "jam_mulai_pengulangan" not in kolom:
        conn.execute("ALTER TABLE jobdesk ADD COLUMN jam_mulai_pengulangan TEXT")
    if "interval_menit" not in kolom:
        conn.execute("ALTER TABLE jobdesk ADD COLUMN interval_menit INTEGER")


def _rebuild_tabel_jobdesk_completion(conn):
    """REVISI (PERMINTAAN Owner: pekerjaan "Berkala"): constraint lama
    UNIQUE(jobdesk_id, tanggal) mengasumsikan SATU baris completion/hari --
    tidak cukup lagi begitu SATU jobdesk berkala bisa punya BANYAK periode
    dalam satu hari. SQLite TIDAK BISA DROP CONSTRAINT, jadi tabel di-
    REBUILD (rename -> create baru -> copy data -> drop lama), pola PERSIS
    slip_gaji_db.py::migrasi_slip_gaji() (kasus tanggal_mulai). Constraint
    lama diganti DUA index UNIQUE PARSIAL:
    - (jobdesk_id, tanggal) WHERE periode_mulai IS NULL -- jaga perilaku
      LAMA PERSIS untuk jobdesk 'satu_kali' (termasuk baris riwayat lama
      yang sudah ada, semuanya punya periode_mulai NULL apa adanya).
    - (jobdesk_id, tanggal, periode_mulai) WHERE periode_mulai IS NOT NULL
      -- satu baris per periode per hari untuk jobdesk 'berkala'.
    `selesai_at` jadi NULLABLE -- baris status='terlewat' tidak punya waktu
    selesai (lihat jobdesk_db.py::_materialisasi_terlewat())."""
    kolom = [r["name"] for r in conn.execute("PRAGMA table_info(jobdesk_completion)").fetchall()]
    if "periode_mulai" in kolom:
        return  # sudah direbuild sebelumnya -- idempotent, tidak diulang.
    conn.execute("ALTER TABLE jobdesk_completion RENAME TO jobdesk_completion_migrasi_lama")
    conn.execute("""
        CREATE TABLE jobdesk_completion (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            tenant_id      INTEGER,
            jobdesk_id     INTEGER,
            nama_snapshot  TEXT NOT NULL,
            barber_id      INTEGER NOT NULL,
            tanggal        TEXT NOT NULL,
            periode_mulai  TEXT,
            status         TEXT NOT NULL DEFAULT 'selesai',
            selesai_at     TEXT,
            created_at     TEXT NOT NULL
        )
    """)
    conn.execute("""
        INSERT INTO jobdesk_completion (id, tenant_id, jobdesk_id, nama_snapshot, barber_id, tanggal,
                                          periode_mulai, status, selesai_at, created_at)
        SELECT id, tenant_id, jobdesk_id, nama_snapshot, barber_id, tanggal,
               NULL, 'selesai', selesai_at, created_at
        FROM jobdesk_completion_migrasi_lama
    """)
    conn.execute("DROP TABLE jobdesk_completion_migrasi_lama")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_jobdesk_completion_satu_kali "
                 "ON jobdesk_completion(jobdesk_id, tanggal) WHERE periode_mulai IS NULL")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_jobdesk_completion_periode "
                 "ON jobdesk_completion(jobdesk_id, tanggal, periode_mulai) WHERE periode_mulai IS NOT NULL")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobdesk_completion_tenant_id ON jobdesk_completion(tenant_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobdesk_completion_barber_id ON jobdesk_completion(barber_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobdesk_completion_tanggal ON jobdesk_completion(tanggal)")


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
