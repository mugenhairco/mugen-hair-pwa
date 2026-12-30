"""
database.py
============
Satu-satunya tempat LOGIKA BISNIS untuk aplikasi MUGEN Hair Co.

ATURAN PENTING (jangan dilanggar saat maintenance):
- UI TIDAK BOLEH menghitung komisi / bonus / uang harian sendiri.
  UI hanya memanggil fungsi di file ini dan menampilkan hasilnya.
- TIDAK ADA nilai hardcode untuk aturan bisnis. Semua berasal dari tabel `settings`.
- database.py TIDAK berkomunikasi dengan Google API. Itu tugas sync.py.
"""

import json
import sqlite3
import os
import threading
from collections import defaultdict
from datetime import datetime, date, timedelta
from contextlib import contextmanager

import db_compat
from db_compat import IntegrityError

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mugen_hair.db")

# Nama-nama service yang memakai skema komisi "Harga x Persentase" (tanpa potongan chemical)
SERVICE_TANPA_POTONGAN = {"Dry Cut", "Cut & Wash", "Hair Do", "Beard Trim", "Wet Shave"}

# REVISI: konstanta SERVICE_UANG_HARIAN (dulu di sini) DIHAPUS -- acuan
# service untuk Target Bonus Service dan syarat Uang Harian sekarang
# masing-masing pengaturan independen milik Owner lewat Setting > Bonus
# Service / Setting > Uang Harian (lihat get_bonus_service_acuan_ids() /
# get_uang_harian_acuan_ids() di bagian "ACUAN SERVICE" di bawah).

DEFAULT_SETTINGS = {
    "persentase_komisi": "40",          # dalam persen, misal 40 = 40%
    "potongan_modal_chemical": "15000", # rupiah, dikurangkan dari harga sebelum dikali komisi
    "uang_harian_barber": "50000",      # rupiah/hari untuk barber selain RAFIQ
    "uang_harian_rafiq": "75000",       # rupiah/hari khusus RAFIQ
    "bonus_kehadiran": "100000",        # rupiah/bulan jika syarat terpenuhi
    "maksimal_hari_libur": "2",         # hari/bulan, jika lebih dari ini bonus kehadiran = 0
    "target_bonus_customer": "60",      # jumlah customer/bulan untuk dapat bonus
    "nominal_bonus_customer": "150000", # rupiah/bulan jika target tercapai
    "maksimal_hari_libur_bonus_customer": "5",  # hari/bulan, syarat khusus utk Bonus Customer
    "potongan_bonus_customer_persen": "50",     # % potongan bonus customer jika hari libur > maksimal di atas
}


@contextmanager
def get_conn():
    """
    AUDIT SINKRONISASI (lihat README/CHANGELOG untuk detail lengkap):
    sebelumnya SQLite dibuka dengan mode jurnal default (rollback journal)
    dan tanpa busy_timeout eksplisit -- di bawah mode itu, SETIAP transaksi
    tulis mengunci SELURUH file database sehingga koneksi lain (baik mau
    membaca maupun menulis, dari device lain mana pun yang sedang memanggil
    API di saat bersamaan) harus menunggu, dan kalau menunggu lebih lama
    dari batas waktu default Python (5 detik) akan gagal dengan
    "database is locked" -- request itu gagal, dan kalau requestnya adalah
    GET yang dipanggil dengan useCache=true, frontend akan diam-diam jatuh
    ke data cache lokal yang lama (lihat js/api.js) alih-alih menunjukkan
    error, persis gejala "kadang sinkron kadang tidak" antar device.
    Diperbaiki dengan mode WAL (Write-Ahead Logging): penulis TIDAK
    memblokir pembaca (dan sebaliknya) sama sekali, hanya penulis-vs-penulis
    yang masih perlu bergiliran -- jauh lebih jarang terjadi untuk beban
    kerja aplikasi ini. busy_timeout dinaikkan ke 30 detik sebagai jaring
    pengaman tambahan untuk kasus penulis-vs-penulis yang tetap bisa terjadi
    (mis. dua device menyimpan transaksi persis di detik yang sama).

    TAHAP migrasi Postgres: kalau DATABASE_URL diisi, seluruh fungsi di file
    ini (dan auth_db.py/booking_db.py/dst yang memakai get_conn() yang sama
    ini) otomatis jalan di atas PostgreSQL lewat db_compat.get_conn(), tanpa
    satu baris pun di bawah sini perlu diubah -- lihat db_compat.py.
    """
    if db_compat.IS_POSTGRES:
        with db_compat.get_conn() as conn:
            yield conn
        return
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA busy_timeout = 30000")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    """Buat semua tabel jika belum ada, dan isi setting default jika kosong.
    Aman dipanggil berulang kali (idempotent) — tidak akan menghapus data lama."""
    with get_conn() as conn:
        c = conn.cursor()

        c.execute("""
            CREATE TABLE IF NOT EXISTS settings (
                key   TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
        """)

        c.execute("""
            CREATE TABLE IF NOT EXISTS barbers (
                id       INTEGER PRIMARY KEY AUTOINCREMENT,
                nama     TEXT NOT NULL UNIQUE,
                is_rafiq INTEGER NOT NULL DEFAULT 0,
                aktif    INTEGER NOT NULL DEFAULT 1
            )
        """)

        c.execute("""
            CREATE TABLE IF NOT EXISTS services (
                id                      INTEGER PRIMARY KEY AUTOINCREMENT,
                nama                    TEXT NOT NULL UNIQUE,
                harga                   INTEGER NOT NULL,
                pakai_potongan_chemical INTEGER NOT NULL DEFAULT 0,
                aktif                   INTEGER NOT NULL DEFAULT 1
            )
        """)

        # --- MIGRASI skema lama (1 transaksi = 1 service) ke skema baru
        #     (1 transaksi = header, banyak service di transaksi_detail).
        #     Aman dipanggil berulang: hanya berjalan jika kolom lama masih terdeteksi.
        cols_lama = [r["name"] for r in c.execute("PRAGMA table_info(transaksi)").fetchall()]
        if "service_id" in cols_lama:
            c.execute("ALTER TABLE transaksi RENAME TO transaksi_migrasi_lama")
        else:
            cols_lama = []

        c.execute("""
            CREATE TABLE IF NOT EXISTS transaksi (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                tanggal          TEXT NOT NULL,   -- format YYYY-MM-DD
                barber_id        INTEGER NOT NULL,
                tips             INTEGER NOT NULL DEFAULT 0,
                catatan          TEXT,
                sumber           TEXT,            -- NULL = input manual web, 'wa_bot' = via WA Bot
                idempotency_key  TEXT,            -- PERBAIKAN Owner "tidak boleh input dobel" (lihat kuota_libur_db.py-style migrasi di bawah)
                created_at       TEXT NOT NULL,
                updated_at       TEXT,
                FOREIGN KEY (barber_id) REFERENCES barbers(id)
            )
        """)
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_transaksi_barber_idempotency "
                   "ON transaksi(barber_id, idempotency_key)")

        c.execute("""
            CREATE TABLE IF NOT EXISTS transaksi_detail (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                transaksi_id     INTEGER NOT NULL,
                service_id       INTEGER NOT NULL,
                nama_service     TEXT NOT NULL,   -- disalin saat transaksi dibuat (histori aman walau service diubah/dihapus)
                harga            INTEGER NOT NULL,-- disalin saat transaksi dibuat
                modal            INTEGER,         -- disalin saat transaksi dibuat (lihat migrasi_transaksi_detail_modal_snapshot() -- NULL = baris lama sebelum kolom ini ada, fallback ke modal LIVE)
                jumlah           INTEGER NOT NULL DEFAULT 1,
                FOREIGN KEY (transaksi_id) REFERENCES transaksi(id) ON DELETE CASCADE,
                FOREIGN KEY (service_id) REFERENCES services(id)
            )
        """)

        # BUGFIX performa (lihat index PERSIS SAMA di postgres_schema.py::_TABLES
        # untuk kronologi lengkap -- ditambahkan di sini juga supaya perilaku
        # SQLite lokal tetap konsisten dengan PostgreSQL produksi): kolom yang
        # paling sering dipakai WHERE/JOIN oleh get_transaksi_list()/
        # _lengkapi_transaksi_batch() di bawah.
        c.execute("CREATE INDEX IF NOT EXISTS idx_transaksi_tanggal ON transaksi(tanggal)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_transaksi_barber_id ON transaksi(barber_id)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_transaksi_detail_transaksi_id ON transaksi_detail(transaksi_id)")

        if cols_lama:
            # pindahkan tiap baris lama menjadi 1 header transaksi + 1 baris detail (jumlah=1),
            # id header dipertahankan sama supaya histori/link lama tetap konsisten.
            baris_lama = c.execute("SELECT * FROM transaksi_migrasi_lama").fetchall()
            for r in baris_lama:
                c.execute(
                    """INSERT INTO transaksi (id, tanggal, barber_id, tips, catatan, created_at, updated_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    (r["id"], r["tanggal"], r["barber_id"], r["tips"], r["catatan"],
                     r["created_at"], r["updated_at"]),
                )
                c.execute(
                    """INSERT INTO transaksi_detail (transaksi_id, service_id, nama_service, harga, jumlah)
                       VALUES (?, ?, ?, ?, 1)""",
                    (r["id"], r["service_id"], r["nama_service"], r["harga"]),
                )
            # tabel lama TIDAK dihapus (disimpan sebagai backup): transaksi_migrasi_lama

        c.execute("""
            CREATE TABLE IF NOT EXISTS absensi_libur (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                barber_id INTEGER NOT NULL,
                tanggal   TEXT NOT NULL,  -- format YYYY-MM-DD
                sumber    TEXT,           -- NULL=manual (Owner/Barber Holiday), lihat auto_libur_db.py
                UNIQUE(barber_id, tanggal),
                FOREIGN KEY (barber_id) REFERENCES barbers(id)
            )
        """)

        c.execute("""
            CREATE TABLE IF NOT EXISTS pengeluaran (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                tanggal    TEXT NOT NULL,   -- format YYYY-MM-DD
                keterangan TEXT NOT NULL,   -- untuk apa pengeluaran itu
                jumlah     INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT
            )
        """)

        c.execute("""
            CREATE TABLE IF NOT EXISTS produk (
                id     INTEGER PRIMARY KEY AUTOINCREMENT,
                nama   TEXT NOT NULL UNIQUE,
                aktif  INTEGER NOT NULL DEFAULT 1
            )
        """)

        c.execute("""
            CREATE TABLE IF NOT EXISTS produk_mutasi (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                produk_id        INTEGER NOT NULL,
                tanggal          TEXT NOT NULL,     -- format YYYY-MM-DD
                tipe             TEXT NOT NULL,     -- 'restock' atau 'jual'
                jumlah           INTEGER NOT NULL,  -- selalu positif, arah ditentukan oleh 'tipe'
                catatan          TEXT,
                sumber           TEXT,              -- NULL = input manual web, 'wa_bot' = via WA Bot
                idempotency_key  TEXT,              -- PERBAIKAN Owner "tidak boleh input dobel" (lihat migrasi_produk_mutasi_idempotency_key())
                created_at       TEXT NOT NULL,
                updated_at       TEXT,
                FOREIGN KEY (produk_id) REFERENCES produk(id)
            )
        """)
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_produk_mutasi_idempotency "
                   "ON produk_mutasi(produk_id, idempotency_key)")

        # PERMINTAAN OWNER: "Hapus Riwayat Absensi" (attendance_db.py) HARUS
        # tetap membuat Uang Harian & Keterlambatan/Pulang Cepat yang SUDAH
        # dihitung tampil SAMA PERSIS walau attendance_logs mentahnya hilang
        # -- nilai dihitung & dibekukan (disimpan permanen) di SINI SEBELUM
        # baris attendance_logs dihapus (lihat attendance_db._bekukan_
        # sebelum_hapus_riwayat()), lalu hitung_uang_harian_per_hari()/
        # _bulan()/_rentang() di bawah SELALU cek tabel ini lebih dulu
        # sebelum hitung live. uang_harian_beku HANYA dipakai tenant yang
        # sudah opt-in Uang Harian Dinamis (yang belum opt-in tidak pernah
        # bergantung attendance_logs sama sekali) -- keterlambatan_beku
        # SELALU dipakai (fitur Absensi biasa, tidak terikat opt-in).
        c.execute("""
            CREATE TABLE IF NOT EXISTS uang_harian_beku (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                tenant_id  INTEGER NOT NULL,
                barber_id  INTEGER NOT NULL,
                tanggal    TEXT NOT NULL,
                nominal    INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                UNIQUE(barber_id, tanggal)
            )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_uang_harian_beku_tenant ON uang_harian_beku(tenant_id)")

        c.execute("""
            CREATE TABLE IF NOT EXISTS keterlambatan_beku (
                id                          INTEGER PRIMARY KEY AUTOINCREMENT,
                tenant_id                   INTEGER NOT NULL,
                barber_id                   INTEGER NOT NULL,
                tahun                       INTEGER NOT NULL,
                bulan                       INTEGER NOT NULL,
                batas_menit_terlambat       INTEGER NOT NULL,
                menit_terlambat_terpakai    INTEGER NOT NULL,
                batas_menit_pulang_awal     INTEGER NOT NULL,
                menit_pulang_awal_terpakai  INTEGER NOT NULL,
                created_at                  TEXT NOT NULL,
                UNIQUE(barber_id, tahun, bulan)
            )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_keterlambatan_beku_tenant ON keterlambatan_beku(tenant_id)")

        # isi setting default hanya jika belum ada key tersebut (tidak menimpa yang sudah diubah user)
        # "ON CONFLICT DO NOTHING" (tanpa target) -- dialek-netral, berlaku sama
        # persis dengan "INSERT OR IGNORE" di SQLite 3.24+ maupun PostgreSQL.
        for key, value in DEFAULT_SETTINGS.items():
            c.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO NOTHING", (key, value))

        # seed service default (hanya jika tabel masih kosong)
        c.execute("SELECT COUNT(*) FROM services")
        if c.fetchone()[0] == 0:
            default_services = [
                ("Dry Cut", 35000, 0),
                ("Cut & Wash", 45000, 0),
                ("Hair Do", 60000, 0),
                ("Beard Trim", 25000, 0),
                ("Wet Shave", 30000, 0),
                ("Hair Coloring", 150000, 1),
                ("Smoothing", 250000, 1),
                ("Keratin Treatment", 300000, 1),
            ]
            c.executemany(
                "INSERT INTO services (nama, harga, pakai_potongan_chemical) VALUES (?, ?, ?)",
                default_services,
            )


def migrasi_transaksi_idempotency_key():
    """JALUR SQLITE SAJA (dipanggil dari main.py::on_startup() bersama
    migrasi_*() lain) -- PRAGMA table_info() di bawah ini SQL SQLite murni.
    Menambah kolom `idempotency_key` + unique index ke `transaksi`
    (idempotent) untuk database lokal yang dibuat SEBELUM kolom ini ada
    (CREATE TABLE IF NOT EXISTS di init_db() tidak pernah menambahkan
    kolom baru ke tabel yang sudah ada). Jalur PostgreSQL: kolom + index
    yang sama sudah langsung dibuat lewat `ALTER TABLE ... ADD COLUMN IF
    NOT EXISTS`/`CREATE UNIQUE INDEX IF NOT EXISTS` di postgres_schema.py.
    Lihat docstring kolomnya di sana untuk alasan lengkap ("tidak boleh
    input dobel")."""
    with get_conn() as conn:
        kolom = [r["name"] for r in conn.execute("PRAGMA table_info(transaksi)").fetchall()]
        if "idempotency_key" not in kolom:
            conn.execute("ALTER TABLE transaksi ADD COLUMN idempotency_key TEXT")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_transaksi_barber_idempotency "
                     "ON transaksi(barber_id, idempotency_key)")


def migrasi_produk_mutasi_idempotency_key():
    """JALUR SQLITE SAJA -- sama persis pola migrasi_transaksi_idempotency_key()
    di atas, untuk kolom `idempotency_key` + unique index di `produk_mutasi`
    (Jual/Restock/Tester Produk). Lihat docstring kolomnya di
    postgres_schema.py untuk alasan lengkap ("tidak boleh input dobel")."""
    with get_conn() as conn:
        kolom = [r["name"] for r in conn.execute("PRAGMA table_info(produk_mutasi)").fetchall()]
        if "idempotency_key" not in kolom:
            conn.execute("ALTER TABLE produk_mutasi ADD COLUMN idempotency_key TEXT")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_produk_mutasi_idempotency "
                     "ON produk_mutasi(produk_id, idempotency_key)")


def migrasi_transaksi_detail_modal_snapshot():
    """JALUR SQLITE SAJA -- menambah kolom `modal` ke `transaksi_detail`
    (idempotent), sama pola migrasi_* lain di atas.

    PERBAIKAN Owner (audit "komisi berubah kalau harga diubah kemudian
    hari"): sebelumnya `harga` (harga jual) SUDAH disalin/snapshot saat
    transaksi dibuat (supaya histori aman kalau harga service diedit
    belakangan), TAPI `modal` (harga modal) TIDAK -- setiap kali komisi
    transaksi LAMA dihitung ulang (buka Rekap, cetak PDF, generate Slip
    Gaji baru), kode mengambil modal SERVICE SAAT INI (live), bukan modal
    yang berlaku saat transaksi itu terjadi. Akibatnya: Owner mengubah
    Harga Modal sebuah service di bulan Juni, dan SELURUH komisi historis
    bulan-bulan sebelumnya (yang slip gajinya belum ditandai "sudah
    dibayar") ikut berubah diam-diam tanpa jejak audit -- padahal harga
    yang dibayar customer dan komisi yang sudah dijanjikan ke barber tidak
    pernah berubah. Diperbaiki dengan menyalin `modal` PERSIS SAMA seperti
    `harga` (lihat tambah_transaksi()/koreksi_transaksi()) -- `_lengkapi_
    transaksi()`/`_lengkapi_transaksi_batch()` dibawah sekarang memakai
    nilai snapshot ini, HANYA fallback ke modal live kalau snapshot NULL
    (baris transaksi LAMA, dari sebelum migrasi ini -- tidak ada cara
    mengetahui modal saat itu, jadi perilaku untuk baris lama TIDAK
    berubah dari sebelumnya)."""
    with get_conn() as conn:
        kolom = [r["name"] for r in conn.execute("PRAGMA table_info(transaksi_detail)").fetchall()]
        if "modal" not in kolom:
            conn.execute("ALTER TABLE transaksi_detail ADD COLUMN modal INTEGER")


# ---------------------------------------------------------------------------
# SETTINGS
# ---------------------------------------------------------------------------

def _kunci_tenant(tenant_id, key: str) -> str:
    """FONDASI Multi-Tenant Phase 1: `settings`/`file_asset` TIDAK mendapat
    kolom `tenant_id` baru (keduanya pakai `key TEXT PRIMARY KEY`, mengubah
    PRIMARY KEY di SQLite butuh membangun ulang tabel -- terlalu berisiko
    untuk tabel yang paling sering dibaca-tulis di aplikasi ini). Isolasi
    tenant dilakukan dengan menyisipkan tenant_id KE DALAM string key itu
    sendiri (mis. "1:persentase_komisi"), murni di lapisan Python.
    tenant_id=None mengembalikan key APA ADANYA (perilaku LAMA, sebelum
    Phase 1) -- lihat tenant_migrasi.py::_migrasi_prefix_settings() untuk
    migrasi satu-kali yang menyalin baris polos yang SUDAH ADA ke bentuk
    ber-prefix tenant default (bukan reset ke nilai pabrik)."""
    return f"{tenant_id}:{key}" if tenant_id is not None else key


def get_setting(key: str, default=None, tenant_id=None, conn=None):
    """BUGFIX (insiden deadlock pool koneksi): `conn` opsional -- kalau
    pemanggil SUDAH memegang koneksi dari pool (mis. _lengkapi_transaksi
    lewat hitung_komisi_service/_setting_float), itu yang dipakai LANGSUNG
    di sini, BUKAN membuka koneksi KEDUA dari pool yang sama. Sebelumnya,
    membuka koneksi kedua sementara koneksi pertama masih dipegang bisa
    menghabiskan seluruh pool saat banyak request berjalan bersamaan --
    setiap koneksi saling menunggu koneksi lain yang tidak akan pernah
    tersedia (self-deadlock), bikin situs lemot ekstrem/macet total."""
    if conn is not None:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (_kunci_tenant(tenant_id, key),)).fetchone()
        return row["value"] if row else default
    with get_conn() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (_kunci_tenant(tenant_id, key),)).fetchone()
        return row["value"] if row else default


def get_all_settings(tenant_id=None) -> dict:
    """tenant_id diisi: hanya setting milik tenant itu (prefix dibuang dari
    key hasil). tenant_id=None: SEMUA baris apa adanya termasuk prefiknya --
    HANYA untuk kode lama/migrasi, endpoint API ber-login WAJIB mengisi
    tenant_id (lihat catatan _kunci_tenant()).

    BUGFIX PERFORMA (audit "susuri menyeluruh" -- "get_all_settings() full
    scan semua tenant"): SEBELUMNYA menarik SELURUH tabel `settings` (milik
    SEMUA tenant sekaligus) lewat Python, baru menyaring prefix tenant_id
    di Python -- fungsi ini dipanggil berkali-kali di jalur PUBLIK booking
    (lihat booking_db.py::get_booking_settings()/get_payment_settings(),
    tiap klik slot/submit booking), bebannya naik LINIER seiring jumlah
    tenant bertambah walau tenant yang dibutuhkan cuma SATU. Filter prefix
    sekarang didorong ke SQL (`WHERE key LIKE 'tenant_id:%'`) -- SQLite
    bisa memakai index PRIMARY KEY `settings.key` untuk prefix-match ini
    (wildcard hanya di akhir pola), jadi hanya baris milik tenant ini yang
    ditarik dari DB sama sekali. `tenant_id` SELALU berupa integer murni
    (tidak pernah mengandung karakter wildcard LIKE `%`/`_`), jadi aman
    dipakai langsung tanpa escaping."""
    with get_conn() as conn:
        if tenant_id is None:
            rows = conn.execute("SELECT key, value FROM settings").fetchall()
            return {r["key"]: r["value"] for r in rows}
        prefix = f"{tenant_id}:"
        rows = conn.execute(
            "SELECT key, value FROM settings WHERE key LIKE ?", (f"{prefix}%",)
        ).fetchall()
    return {r["key"][len(prefix):]: r["value"] for r in rows}


def set_setting(key: str, value, tenant_id=None):
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (_kunci_tenant(tenant_id, key), str(value)),
        )


def set_settings_bulk(data: dict, tenant_id=None):
    """Update banyak setting sekaligus (dipakai oleh halaman Setting saat SIMPAN)."""
    with get_conn() as conn:
        for key, value in data.items():
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (_kunci_tenant(tenant_id, key), str(value)),
            )


def _setting_float(key: str, tenant_id=None, conn=None) -> float:
    return float(get_setting(key, "0", tenant_id=tenant_id, conn=conn))


# ---------------------------------------------------------------------------
# BARBERS
# ---------------------------------------------------------------------------

def get_barbers(hanya_aktif=True, tenant_id=None):
    """HANYA baris jabatan='barber' -- Input Data, Dashboard, Rekap Bulanan,
    dan Booking publik semuanya lewat fungsi ini, jadi Karyawan non-barber
    (Kasir/OB/Kru) otomatis TIDAK PERNAH muncul di sini tanpa perlu guard
    tambahan di masing-masing pemanggil. Untuk daftar SEMUA karyawan
    (termasuk non-barber), lihat get_karyawan() di bawah.

    FONDASI Multi-Tenant Phase 1: `tenant_id` opsional (default None = tidak
    difilter, dipakai booking_db.public_barbers() yang sudah menyaring
    tenant di query TERPISAH -- lihat catatan di sana) supaya SATU baris
    WHERE tambahan ini TIDAK mengubah rumus/urutan hasil sama sekali,
    murni menyaring baris. Endpoint API ber-login WAJIB mengisi ini.

    BOOKING UI/UX #1 (bugfix, sama seperti get_services() di bawah): ORDER
    BY sebelumnya `nama` (alfabetis) -- diurutkan `urutan` dulu di sini
    (satu sumber kebenaran) supaya SELURUH pemanggil (termasuk yang belum
    sempat sortir ulang sendiri) otomatis mengikuti urutan Settings >
    Karyawan, bukan cuma yang sudah sortir ulang di sisi frontend."""
    with get_conn() as conn:
        q = "SELECT * FROM barbers WHERE jabatan = 'barber'"
        params = []
        if hanya_aktif:
            q += " AND aktif = 1"
        if tenant_id is not None:
            q += " AND tenant_id = ?"; params.append(tenant_id)
        q += " ORDER BY urutan, nama"
        return [dict(r) for r in conn.execute(q, params).fetchall()]


def get_karyawan(hanya_aktif=True, tenant_id=None):
    """SEMUA karyawan (barber + Kasir/OB/Kru), tanpa filter jabatan --
    dipakai modul yang harus menampilkan seluruh karyawan (Slip Gaji,
    Kasbon, Reimburse, Izin & Cuti, filter Rekap Transaksi).
    `tenant_id`: lihat catatan di get_barbers()."""
    with get_conn() as conn:
        klausa = []
        params = []
        if hanya_aktif:
            klausa.append("aktif = 1")
        if tenant_id is not None:
            klausa.append("tenant_id = ?"); params.append(tenant_id)
        q = "SELECT * FROM barbers"
        if klausa:
            q += " WHERE " + " AND ".join(klausa)
        q += " ORDER BY urutan, nama"
        return [dict(r) for r in conn.execute(q, params).fetchall()]


def get_barber(barber_id: int):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM barbers WHERE id = ?", (barber_id,)).fetchone()
        return dict(row) if row else None


def add_barber(nama: str, is_rafiq: bool = False, uang_harian: int = 0,
                jabatan: str = "barber", gaji_per_hari: int = 0, tenant_id: int = None,
                nomor_whatsapp: str = None):
    """BOOKING UI/UX #1 (bugfix, sama seperti add_service() di services.py):
    SEBELUMNYA `urutan` tidak pernah diisi di sini, jadi selalu memakai
    default kolom (0) -- begitu 2+ karyawan berbagi urutan=0, tombol ↑/↓ di
    Settings > Karyawan (yang menukar NILAI urutan dua baris bersebelahan)
    jadi tidak berefek (menukar 0 dengan 0). Sekarang karyawan baru selalu
    mendapat urutan berikutnya (MAX + 1, di-scope per tenant).

    `nomor_whatsapp`: FITUR Reminder Absensi via WhatsApp -- opsional,
    nomor WhatsApp pribadi karyawan (lihat karyawan_migrasi.py)."""
    with get_conn() as conn:
        if tenant_id is not None:
            urutan_maks = conn.execute(
                "SELECT COALESCE(MAX(urutan), -1) AS m FROM barbers WHERE tenant_id = ?", (tenant_id,)
            ).fetchone()["m"]
        else:
            urutan_maks = conn.execute("SELECT COALESCE(MAX(urutan), -1) AS m FROM barbers").fetchone()["m"]
        cur = conn.execute(
            "INSERT INTO barbers (nama, is_rafiq, uang_harian, jabatan, gaji_per_hari, tenant_id, urutan, nomor_whatsapp) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (nama.strip(), 1 if is_rafiq else 0, int(uang_harian), jabatan, int(gaji_per_hari), tenant_id,
             urutan_maks + 1, (nomor_whatsapp or "").strip() or None),
        )
        return cur.lastrowid


def update_barber(barber_id: int, nama: str = None, is_rafiq: bool = None, aktif: bool = None,
                   uang_harian: int = None, jabatan: str = None, gaji_per_hari: int = None,
                   nomor_whatsapp: str = None, jam_kerja_mulai: str = None, jam_kerja_selesai: str = None,
                   hapus_jadwal_kerja: bool = False):
    fields, values = [], []
    if nama is not None:
        fields.append("nama = ?"); values.append(nama.strip())
    if is_rafiq is not None:
        fields.append("is_rafiq = ?"); values.append(1 if is_rafiq else 0)
    if aktif is not None:
        fields.append("aktif = ?"); values.append(1 if aktif else 0)
    if uang_harian is not None:
        fields.append("uang_harian = ?"); values.append(int(uang_harian))
    if jabatan is not None:
        fields.append("jabatan = ?"); values.append(jabatan)
    if gaji_per_hari is not None:
        fields.append("gaji_per_hari = ?"); values.append(int(gaji_per_hari))
    if nomor_whatsapp is not None:
        fields.append("nomor_whatsapp = ?"); values.append(nomor_whatsapp.strip() or None)
    # FITUR Kru (OB): jam kerja per-individu -- `hapus_jadwal_kerja=True`
    # mengosongkan KEDUA kolom ke NULL (beda dari None di parameter biasa,
    # yang berarti "tidak diubah", pola sama seperti jobdesk_db.py::
    # update_jobdesk(hapus_penugasan=...)).
    if hapus_jadwal_kerja:
        fields.append("jam_kerja_mulai = ?"); values.append(None)
        fields.append("jam_kerja_selesai = ?"); values.append(None)
    else:
        if jam_kerja_mulai is not None:
            fields.append("jam_kerja_mulai = ?"); values.append(jam_kerja_mulai)
        if jam_kerja_selesai is not None:
            fields.append("jam_kerja_selesai = ?"); values.append(jam_kerja_selesai)
    if not fields:
        return
    values.append(barber_id)
    with get_conn() as conn:
        conn.execute(f"UPDATE barbers SET {', '.join(fields)} WHERE id = ?", values)


# ---------------------------------------------------------------------------
# SERVICES
# ---------------------------------------------------------------------------

def get_services(hanya_aktif=True, tenant_id=None):
    """`tenant_id`: lihat catatan di get_barbers().

    MAINTENANCE #1 (bugfix): ORDER BY sebelumnya `nama` (alfabetis) --
    Setting > Layanan dan halaman Booking sudah menyusun ulang di sisi
    frontend/Python memakai kolom `urutan` (lihat pages/pengaturan.js,
    routers/booking.py), TAPI Input Data (routers/input_data.py, endpoint
    /api/input-data/services) memakai hasil fungsi ini APA ADANYA tanpa
    sortir ulang, jadi dropdown-nya selalu alfabetis, mengabaikan urutan
    yang sudah diatur Owner. Diurutkan `urutan` dulu di sini (satu sumber
    kebenaran) supaya SELURUH pemanggil otomatis konsisten."""
    with get_conn() as conn:
        klausa = []
        params = []
        if hanya_aktif:
            klausa.append("aktif = 1")
        if tenant_id is not None:
            klausa.append("tenant_id = ?"); params.append(tenant_id)
        q = "SELECT * FROM services"
        if klausa:
            q += " WHERE " + " AND ".join(klausa)
        q += " ORDER BY urutan, nama"
        return [dict(r) for r in conn.execute(q, params).fetchall()]


def get_service(service_id: int):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM services WHERE id = ?", (service_id,)).fetchone()
        return dict(row) if row else None


def get_services_by_ids(service_ids: list) -> dict:
    """BUGFIX PERFORMA (audit bug/server load POS+Booking Online+Booking
    Mandiri, permintaan Owner): booking_db.py sebelumnya memanggil
    get_service(sid) SATU PER SATU di dalam loop (buat_booking(),
    reschedule_booking(), _hitung_total_durasi()) -- booking dengan 4-5
    service jadi 4-5 query terpisah, padahal bisa 1 query. Pola sama
    seperti get_booking_ringkas_batch() di booking_db.py: return dict
    {service_id: row}, service_id yang tidak ditemukan tidak ikut jadi
    key -- pemanggil tetap melakukan validasi aktif/tenant_id sendiri
    (sama seperti get_service() sebelumnya), fungsi ini murni mengganti
    N query jadi 1 query, TIDAK mengubah validasi apa pun."""
    ids = list({int(sid) for sid in service_ids})
    if not ids:
        return {}
    placeholder = ", ".join("?" for _ in ids)
    with get_conn() as conn:
        rows = conn.execute(f"SELECT * FROM services WHERE id IN ({placeholder})", ids).fetchall()
        return {r["id"]: dict(r) for r in rows}


def add_service(nama: str, harga: int, pakai_potongan_chemical: bool = None, tenant_id: int = None):
    """Jika pakai_potongan_chemical tidak diisi, otomatis ditentukan berdasarkan
    daftar 5 layanan utama (Dry Cut, Cut & Wash, Hair Do, Beard Trim, Wet Shave).

    MAINTENANCE #1 (bugfix): SEBELUMNYA `urutan` tidak pernah diisi di sini,
    jadi selalu memakai default kolom (0) -- begitu ada lebih dari satu
    layanan ber-urutan 0, tombol ↑/↓ (Setting > Layanan, menukar nilai
    urutan dua baris bersebelahan) jadi tidak berpengaruh (menukar 0
    dengan 0). Sekarang layanan baru selalu mendapat urutan berikutnya
    (MAX + 1, di-scope per tenant), sama seperti pola tambah_gallery_foto()
    di website_content.py."""
    if pakai_potongan_chemical is None:
        pakai_potongan_chemical = nama not in SERVICE_TANPA_POTONGAN
    with get_conn() as conn:
        if tenant_id is not None:
            urutan_maks = conn.execute(
                "SELECT COALESCE(MAX(urutan), -1) AS m FROM services WHERE tenant_id = ?", (tenant_id,)
            ).fetchone()["m"]
        else:
            urutan_maks = conn.execute("SELECT COALESCE(MAX(urutan), -1) AS m FROM services").fetchone()["m"]
        cur = conn.execute(
            "INSERT INTO services (nama, harga, pakai_potongan_chemical, tenant_id, urutan) VALUES (?, ?, ?, ?, ?)",
            (nama.strip(), int(harga), 1 if pakai_potongan_chemical else 0, tenant_id, urutan_maks + 1),
        )
        return cur.lastrowid


def update_service(service_id: int, nama: str = None, harga: int = None,
                    pakai_potongan_chemical: bool = None, aktif: bool = None):
    fields, values = [], []
    if nama is not None:
        fields.append("nama = ?"); values.append(nama.strip())
    if harga is not None:
        fields.append("harga = ?"); values.append(int(harga))
    if pakai_potongan_chemical is not None:
        fields.append("pakai_potongan_chemical = ?"); values.append(1 if pakai_potongan_chemical else 0)
    if aktif is not None:
        fields.append("aktif = ?"); values.append(1 if aktif else 0)
    if not fields:
        return
    values.append(service_id)
    with get_conn() as conn:
        conn.execute(f"UPDATE services SET {', '.join(fields)} WHERE id = ?", values)


def service_sudah_dipakai(service_id: int) -> bool:
    """True jika service pernah dipakai pada minimal satu baris transaksi_detail
    (baik transaksi masih ada maupun sudah lama)."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS jumlah FROM transaksi_detail WHERE service_id = ?", (service_id,)
        ).fetchone()
        return row["jumlah"] > 0


def hapus_service(service_id: int):
    """Hapus PERMANEN service dari database (bukan sekadar nonaktifkan).
    HANYA boleh dipanggil jika service tersebut belum pernah dipakai di transaksi
    manapun — supaya histori transaksi lama tidak kehilangan data/rusak.
    Jika sudah pernah dipakai, menolak dengan ValueError berisi pesan yang siap
    ditampilkan ke user (arahkan ke fitur Nonaktifkan Service)."""
    if service_sudah_dipakai(service_id):
        raise ValueError(
            "Service ini sudah digunakan pada transaksi dan tidak dapat dihapus. "
            "Silakan gunakan fitur Nonaktifkan Service."
        )
    with get_conn() as conn:
        conn.execute("DELETE FROM services WHERE id = ?", (service_id,))


# ---------------------------------------------------------------------------
# PERHITUNGAN KOMISI (per transaksi)
# ---------------------------------------------------------------------------

KOMISI_TIPE_PERSEN = "persen"
KOMISI_TIPE_NOMINAL = "nominal"
KOMISI_PERSEN_DEFAULT = 40.0


def hitung_komisi_service(harga: int, modal: int = 0, tenant_id=None, conn=None, persentase=None,
                          komisi_tipe=None, komisi_nilai=None) -> float:
    """
    REVISI Struktur Setting: Komisi = (Harga - Harga Modal) x Persentase Komisi.
    `modal` datang dari Harga Modal per-service (Setting > Layanan, kolom
    `services.modal`) -- default 0 kalau tidak diisi Owner (service dianggap
    tanpa biaya modal, komisi dihitung penuh dari Harga x Persentase).
    Menggantikan skema lama (nama service tertentu dikecualikan dari
    Potongan Modal Chemical global) -- lihat revisi_setting_migrasi.py untuk
    migrasi yang menjaga nominal komisi service yang sudah berjalan TIDAK
    berubah akibat pergantian skema ini.

    FONDASI Multi-Tenant Phase 1.1: `tenant_id` opsional -- persentase_komisi
    adalah setting PER TOKO (lihat _setting_float/_kunci_tenant), jadi tanpa
    ini fungsi selalu membaca persentase_komisi milik tenant DEFAULT
    (tenant_id=None) apa pun tenant transaksi/preview yang sedang dihitung.
    BUG Phase 1 yang diperbaiki di sini: komisi tenant lain sebelumnya
    memakai persentase komisi tenant default, bukan persentase tenant itu
    sendiri, begitu Owner tenant lain mengubah persentase_komisi miliknya.

    OPTIMASI PERFORMA (N+1): `persentase` opsional (pecahan, mis. 0.4 untuk
    40%) -- kalau pemanggil SUDAH membacanya sekali (lihat
    _lengkapi_transaksi_batch(): sebelumnya setting yang SAMA dibaca ulang
    untuk SETIAP item service, 36x dalam satu request Dashboard Barber),
    dipakai langsung tanpa query lagi. Default None = perilaku lama persis.
    """
    # FITUR BARU Komisi Per Layanan (PERMINTAAN Owner): kalau `komisi_tipe` diberikan (komisi milik layanan,
    # atau snapshot-nya di transaksi_detail), dipakai LANGSUNG:
    #   'nominal' -> rupiah tetap per layanan (TIDAK dikurangi modal);
    #   'persen'  -> (Harga - Modal) x nilai/100 (modal tetap dikurangkan, sama seperti sebelumnya).
    # `komisi_tipe` None = baris transaksi LAMA (sebelum fitur ini) -> persentase global lama, persis seperti dulu.
    if komisi_tipe == KOMISI_TIPE_NOMINAL:
        return round(max(0, komisi_nilai or 0))
    if komisi_tipe == KOMISI_TIPE_PERSEN:
        persentase = (komisi_nilai if komisi_nilai is not None else KOMISI_PERSEN_DEFAULT) / 100.0
    elif persentase is None:
        persentase = _setting_float("persentase_komisi", tenant_id=tenant_id, conn=conn) / 100.0
    dasar = max(0, harga - modal)
    return round(dasar * persentase)


# ---------------------------------------------------------------------------
# TRANSAKSI (Input Data: SIMPAN & KOREKSI)
# ---------------------------------------------------------------------------

def _validasi_tanggal(tanggal: str):
    datetime.strptime(tanggal, "%Y-%m-%d")  # akan raise ValueError jika format salah


def _sekarang() -> datetime:
    """Dipisah jadi fungsi sendiri (BUKAN datetime.now() inline) supaya test
    bisa monkeypatch waktu "sekarang" palsu -- pola yang SAMA seperti
    _sekarang_wib() di attendance_db.py/booking_db.py/pos_db.py/dkk."""
    return datetime.now()


def _validasi_tanggal_mutasi_produk(tanggal: str):
    """Restock/Jual/Tester HANYA boleh tanggal hari ini atau maks 2 hari ke
    belakang (PERMINTAAN Owner: menutup celah kasir backdating mutasi "Jual"
    ke bulan lalu supaya lolos dari filter default "Riwayat Mutasi" yang
    defaultnya bulan ini -- lihat produk.js::selBulanFilter). Tidak dipakai
    di _validasi_tanggal() generik karena itu juga dipakai tambah_transaksi/
    kasbon/dll yang memang butuh bebas pilih tanggal."""
    _validasi_tanggal(tanggal)
    batas_mundur = (_sekarang() - timedelta(days=2)).date()
    if datetime.strptime(tanggal, "%Y-%m-%d").date() < batas_mundur:
        raise ValueError(
            f"Tanggal maksimal {batas_mundur.strftime('%d-%m-%Y')} (2 hari ke belakang)."
        )


def _bersihkan_items(items):
    """Ambil hanya item dengan jumlah > 0 dari daftar {'service_id':.., 'jumlah':..}."""
    hasil = []
    for it in items or []:
        try:
            jumlah = int(it.get("jumlah", 0))
        except (TypeError, ValueError):
            jumlah = 0
        if jumlah > 0:
            hasil.append({"service_id": it["service_id"], "jumlah": jumlah})
    return hasil


def tambah_transaksi(tanggal: str, barber_id: int, items: list, tips: int = 0, catatan: str = None,
                      sumber: str = None, idempotency_key: str = None):
    """SIMPAN data baru. Selalu membuat header transaksi baru + baris transaksi_detail
    untuk setiap service yang jumlahnya > 0.
    `items` = list of {'service_id': int, 'jumlah': int}.
    `sumber`: penanda audit asal transaksi -- None (default) untuk input
    manual lewat web, atau label lain sesuai fitur pemanggil (TIDAK
    mempengaruhi perhitungan apa pun). Nilai 'wa_bot' MASIH bisa ditemukan
    di data LAMA (fitur WA Bot/Input Data via WhatsApp sudah dihapus total
    per permintaan Owner -- baris transaksi lama yang sumbernya 'wa_bot'
    TETAP valid & ditampilkan apa adanya, cuma tidak ada lagi yang
    menghasilkan nilai ini).
    `idempotency_key`: PERBAIKAN Owner (audit "tidak boleh input dobel") --
    tempId yang SUDAH dibuat frontend (input_data.js) per entry SEBELUM
    dikirim, dipakai ulang kalau entry yang SAMA terkirim lagi (tombol
    "Kirim Ulang" di jaring pengaman localStorage, lihat catatan lengkap
    di input_data.js). Kalau INSERT gagal karena idempotency_key ini SUDAH
    ada untuk barber yang sama (unique index idx_transaksi_barber_idempotency,
    lihat postgres_schema.py/database.py::migrasi_transaksi_idempotency_key()),
    transaksi yang SUDAH ADA itu dikembalikan apa adanya (BUKAN baris baru)
    -- percobaan kedua jadi no-op aman, bukan duplikat."""
    _validasi_tanggal(tanggal)
    valid_items = _bersihkan_items(items)
    if not valid_items:
        raise ValueError("Minimal satu service harus diisi jumlahnya (lebih dari 0).")

    now = datetime.now().isoformat(timespec="seconds")
    try:
        with get_conn() as conn:
            cur = conn.execute(
                "INSERT INTO transaksi (tanggal, barber_id, tips, catatan, sumber, idempotency_key, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (tanggal, barber_id, int(tips), catatan, sumber, idempotency_key, now),
            )
            transaksi_id = cur.lastrowid
            for it in valid_items:
                service = conn.execute("SELECT * FROM services WHERE id = ?", (it["service_id"],)).fetchone()
                if service is None:
                    raise ValueError("Service tidak ditemukan")
                conn.execute(
                    """INSERT INTO transaksi_detail (transaksi_id, service_id, nama_service, harga, modal, jumlah,
                                                      komisi_tipe, komisi_nilai)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (transaksi_id, service["id"], service["nama"], service["harga"], service["modal"] or 0,
                     it["jumlah"], service["komisi_tipe"] or KOMISI_TIPE_PERSEN,
                     service["komisi_nilai"] if service["komisi_nilai"] is not None else KOMISI_PERSEN_DEFAULT),
                )
            return transaksi_id
    except IntegrityError:
        if idempotency_key:
            existing_id = _cari_transaksi_id_by_idempotency_key(barber_id, idempotency_key)
            if existing_id is not None:
                return existing_id
        raise


def _cari_transaksi_id_by_idempotency_key(barber_id: int, idempotency_key: str) -> int | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id FROM transaksi WHERE barber_id = ? AND idempotency_key = ?",
            (barber_id, idempotency_key),
        ).fetchone()
    return row["id"] if row else None


def koreksi_transaksi(transaksi_id: int, tanggal: str = None, barber_id: int = None,
                       items: list = None, tips: int = None, catatan: str = None):
    """KOREKSI = update data lama. TIDAK PERNAH membuat transaksi baru.
    Jika `items` diisi, seluruh baris transaksi_detail lama diganti dengan yang baru
    (bukan ditambahkan), supaya hasil koreksi selalu mencerminkan input di form."""
    existing = get_transaksi(transaksi_id)
    if existing is None:
        raise ValueError("Transaksi tidak ditemukan")

    valid_items = None
    if items is not None:
        valid_items = _bersihkan_items(items)
        if not valid_items:
            raise ValueError("Minimal satu service harus diisi jumlahnya (lebih dari 0).")

    fields, values = [], []
    if tanggal is not None:
        _validasi_tanggal(tanggal)
        fields.append("tanggal = ?"); values.append(tanggal)
    if barber_id is not None:
        fields.append("barber_id = ?"); values.append(barber_id)
    if tips is not None:
        fields.append("tips = ?"); values.append(int(tips))
    if catatan is not None:
        fields.append("catatan = ?"); values.append(catatan)

    with get_conn() as conn:
        if fields:
            fields.append("updated_at = ?")
            values.append(datetime.now().isoformat(timespec="seconds"))
            values.append(transaksi_id)
            conn.execute(f"UPDATE transaksi SET {', '.join(fields)} WHERE id = ?", values)

        if valid_items is not None:
            conn.execute("DELETE FROM transaksi_detail WHERE transaksi_id = ?", (transaksi_id,))
            for it in valid_items:
                service = conn.execute("SELECT * FROM services WHERE id = ?", (it["service_id"],)).fetchone()
                if service is None:
                    raise ValueError("Service tidak ditemukan")
                conn.execute(
                    """INSERT INTO transaksi_detail (transaksi_id, service_id, nama_service, harga, modal, jumlah,
                                                      komisi_tipe, komisi_nilai)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (transaksi_id, service["id"], service["nama"], service["harga"], service["modal"] or 0,
                     it["jumlah"], service["komisi_tipe"] or KOMISI_TIPE_PERSEN,
                     service["komisi_nilai"] if service["komisi_nilai"] is not None else KOMISI_PERSEN_DEFAULT),
                )


def hapus_transaksi(transaksi_id: int):
    """Menghapus header transaksi. Seluruh baris transaksi_detail terkait ikut terhapus
    otomatis lewat ON DELETE CASCADE."""
    with get_conn() as conn:
        conn.execute("DELETE FROM transaksi WHERE id = ?", (transaksi_id,))


def get_transaksi_gabungan_barber_hari(barber_id: int, tanggal: str) -> dict:
    """FITUR "Tambah Transaksi" (susulan) di Rekap (PERMINTAAN Owner): pre-
    fill form -- gabungan SEMUA baris `transaksi` untuk barber+tanggal ini,
    APA PUN sumbernya (pos/booking/manual_customer/manual_susulan/legacy),
    supaya admin melihat gambaran LENGKAP yang sudah tercatat hari itu
    sebelum menggantinya (lihat ganti_transaksi_barber_hari() di bawah --
    submit form itu MENGGANTI TOTAL, bukan menambah, jadi pre-fill ini
    WAJIB akurat supaya tidak ada data yang kehapus tanpa sengaja)."""
    with get_conn() as conn:
        ids = [r["id"] for r in conn.execute(
            "SELECT id FROM transaksi WHERE barber_id = ? AND tanggal = ?", (barber_id, tanggal),
        ).fetchall()]
    agregat = {}  # service_id -> jumlah
    tips_total = 0
    catatan_list = []
    for tid in ids:
        t = get_transaksi(tid)
        for it in t["items"]:
            agregat[it["service_id"]] = agregat.get(it["service_id"], 0) + it["jumlah"]
        tips_total += t["tips"] or 0
        if (t.get("catatan") or "").strip():
            catatan_list.append(t["catatan"].strip())
    return {
        "items": [{"service_id": sid, "jumlah": jumlah} for sid, jumlah in agregat.items()],
        "tips": tips_total,
        "catatan": "; ".join(catatan_list) if catatan_list else None,
        "ada_data": bool(ids),
    }


def ganti_transaksi_barber_hari(barber_id: int, tanggal: str, items: list, tips: int = 0,
                                 catatan: str = None, sumber: str = None) -> int:
    """FITUR "Tambah Transaksi" (susulan) di Rekap (PERMINTAAN Owner): "kalau
    ada penambahan data di baris yang sudah ada, baris itu benar-benar
    dikosongkan, admin mengisi data yang benar secara KESELURUHAN, bukan
    menambah satu service saja" -- jadi ini REPLACE, bukan merge. Validasi
    `items` dulu SEBELUM menghapus apa pun (lihat _bersihkan_items di
    bawah) supaya kalau submit-nya invalid, data lama yang sudah ada
    TIDAK ikut terhapus sia-sia. Menghapus SELURUH baris transaksi barber+
    tanggal ini (apa pun sumbernya -- pos/booking/manual_customer/lama),
    lalu membuat SATU baris baru pengganti -- hasilnya SELALU maksimal
    satu baris per barber per tanggal untuk kombinasi ini, sama seperti
    invarian rekap_gabungan_db.rebuild_transaksi_pos_booking_barber_hari()
    (dipakai pos_db.py & booking_db.py), bedanya di sini dipicu input
    manual admin, bukan dihitung ulang dari tabel sumber lain."""
    valid_items = _bersihkan_items(items)
    if not valid_items:
        raise ValueError("Minimal satu service harus diisi jumlahnya (lebih dari 0).")
    with get_conn() as conn:
        ids_lama = [r["id"] for r in conn.execute(
            "SELECT id FROM transaksi WHERE barber_id = ? AND tanggal = ?", (barber_id, tanggal),
        ).fetchall()]
    for tid in ids_lama:
        hapus_transaksi(tid)
    return tambah_transaksi(tanggal=tanggal, barber_id=barber_id, items=items, tips=tips,
                             catatan=catatan, sumber=sumber)


def hapus_riwayat_transaksi(tenant_id: int, sebelum_tanggal: str) -> int:
    """FITUR Pembersihan Data Bulanan Otomatis (lihat data_purge_db.py):
    hapus PERMANEN SEMUA transaksi (beserta transaksi_detail-nya, ikut
    terhapus otomatis lewat ON DELETE CASCADE, sama seperti
    hapus_transaksi() di atas) milik SEMUA barber tenant ini, bertanggal
    lebih lama dari `sebelum_tanggal` ("YYYY-MM-DD"). Dipanggil HANYA
    setelah arsip PDF (Rekap Detail per barber + Rekap Ringkasan gabungan)
    sudah terkirim ke email tenant -- lihat data_purge_db.py untuk urutan
    lengkapnya. Mengembalikan jumlah baris transaksi (header) yang
    terhapus."""
    with get_conn() as conn:
        return conn.execute(
            "DELETE FROM transaksi WHERE barber_id IN (SELECT id FROM barbers WHERE tenant_id = ?) "
            "AND tanggal < ?",
            (tenant_id, sebelum_tanggal),
        ).rowcount


def _peta_modal_service(conn) -> dict:
    """Peta {service_id: modal} SEKALI ambil (tabel services kecil, jumlah layanan
    barbershop biasanya belasan) -- dipakai _lengkapi_transaksi/_lengkapi_transaksi_batch/
    hitung_preview_items supaya hitung_komisi_service() tidak perlu query per item."""
    return {r["id"]: (r["modal"] or 0) for r in conn.execute("SELECT id, modal FROM services").fetchall()}


def _komisi_baris(item_detail: dict, modal_map: dict, tenant_id=None, conn=None, persentase=None) -> float:
    """Komisi SATU satuan layanan di baris transaksi_detail: memakai SNAPSHOT komisi layanan yang disalin
    saat transaksi dibuat (komisi_tipe/komisi_nilai). Baris LAMA (snapshot NULL, dari sebelum fitur Komisi
    Per Layanan) memakai persentase global lama -- hasilnya SAMA PERSIS seperti sebelum fitur ini."""
    return hitung_komisi_service(
        item_detail["harga"], _modal_snapshot_atau_live(item_detail, modal_map), tenant_id=tenant_id, conn=conn,
        persentase=persentase, komisi_tipe=item_detail.get("komisi_tipe"), komisi_nilai=item_detail.get("komisi_nilai"))


def _modal_snapshot_atau_live(item_detail: dict, modal_map: dict) -> int:
    """PERBAIKAN Owner (audit "komisi berubah kalau harga diubah kemudian
    hari"): pakai `modal` yang DISNAPSHOT di baris transaksi_detail ini
    sendiri (disalin saat transaksi dibuat/dikoreksi, lihat
    tambah_transaksi()/koreksi_transaksi()) -- SELALU, termasuk kalau
    nilainya 0 (modal memang benar-benar 0 saat itu). HANYA fallback ke
    modal SERVICE SAAT INI (live, dari modal_map) kalau snapshot-nya NULL
    -- berarti baris ini dibuat SEBELUM kolom `modal` ada (migrasi lama),
    jadi modal aslinya memang tidak pernah tercatat, dan modal live adalah
    satu-satunya nilai yang tersedia (perilaku SAMA seperti sebelum
    perbaikan ini, TIDAK berubah untuk baris lama)."""
    modal_snapshot = item_detail.get("modal")
    return modal_snapshot if modal_snapshot is not None else modal_map.get(item_detail["service_id"], 0)


def _tenant_id_barber(conn, barber_id) -> int | None:
    """FONDASI Multi-Tenant Phase 1.1: tenant pemilik satu barber (untuk
    diteruskan ke hitung_komisi_service, lihat _lengkapi_transaksi)."""
    if barber_id is None:
        return None
    row = conn.execute("SELECT tenant_id FROM barbers WHERE id = ?", (barber_id,)).fetchone()
    return row["tenant_id"] if row else None


def _peta_tenant_barber(conn, barber_ids) -> dict:
    """Versi batch dari _tenant_id_barber() -- {barber_id: tenant_id} SEKALI
    ambil, dipakai _lengkapi_transaksi_batch supaya tidak query per header."""
    ids = sorted({bid for bid in barber_ids if bid is not None})
    if not ids:
        return {}
    placeholder = ", ".join("?" for _ in ids)
    rows = conn.execute(f"SELECT id, tenant_id FROM barbers WHERE id IN ({placeholder})", ids).fetchall()
    return {r["id"]: r["tenant_id"] for r in rows}


def _lengkapi_transaksi(conn, header: dict) -> dict:
    """Tambahkan daftar item + total (harga, komisi) yang dihitung dari transaksi_detail
    ke satu dict header transaksi. Dipakai oleh get_transaksi & get_transaksi_list."""
    items = [dict(r) for r in conn.execute(
        "SELECT * FROM transaksi_detail WHERE transaksi_id = ? ORDER BY id", (header["id"],)
    ).fetchall()]
    modal_map = _peta_modal_service(conn)
    tenant_id = _tenant_id_barber(conn, header.get("barber_id"))
    header["items"] = items
    header["jumlah_item"] = sum(it["jumlah"] for it in items)
    header["total_harga"] = sum(it["harga"] * it["jumlah"] for it in items)
    header["total_komisi"] = sum(
        _komisi_baris(it, modal_map, tenant_id=tenant_id, conn=conn) * it["jumlah"]
        for it in items
    )
    header["daftar_service"] = ", ".join(f"{it['nama_service']} x{it['jumlah']}" for it in items)
    return header


def _lengkapi_transaksi_batch(conn, headers: list) -> list:
    """Versi teroptimasi dari _lengkapi_transaksi() untuk BANYAK transaksi sekaligus:
    mengambil SEMUA transaksi_detail terkait dalam beberapa query saja (dikelompokkan
    per 500 id sekali ambil, karena SQLite membatasi jumlah parameter per query),
    bukan satu query per transaksi seperti sebelumnya. Hasil akhir tiap transaksi
    IDENTIK dengan _lengkapi_transaksi (rumus harga/komisi sama persis) — ini murni
    optimasi jumlah round-trip ke database, dipakai saat daftar transaksi bisa
    berjumlah banyak (mis. halaman Rekap Transaksi tanpa filter Bulan/Tahun)."""
    if not headers:
        return []
    ids = [h["id"] for h in headers]
    detail_per_transaksi = {tid: [] for tid in ids}
    CHUNK = 500
    for i in range(0, len(ids), CHUNK):
        potongan = ids[i:i + CHUNK]
        placeholder = ", ".join("?" for _ in potongan)
        rows = conn.execute(
            f"""SELECT * FROM transaksi_detail WHERE transaksi_id IN ({placeholder})
                ORDER BY transaksi_id, id""",
            potongan,
        ).fetchall()
        for r in rows:
            detail_per_transaksi[r["transaksi_id"]].append(dict(r))

    modal_map = _peta_modal_service(conn)  # SATU query untuk seluruh batch (bukan per transaksi)
    tenant_map = _peta_tenant_barber(conn, (h.get("barber_id") for h in headers))
    # OPTIMASI PERFORMA (N+1): persentase_komisi cukup dibaca SEKALI per
    # tenant untuk seluruh batch (bukan sekali per item service -- 36 query
    # identik untuk 20 transaksi). Nilai & rumus komisi TIDAK berubah.
    persentase_per_tenant = {}

    def _persentase_komisi(tid):
        if tid not in persentase_per_tenant:
            persentase_per_tenant[tid] = _setting_float("persentase_komisi", tenant_id=tid, conn=conn) / 100.0
        return persentase_per_tenant[tid]

    for header in headers:
        items = detail_per_transaksi.get(header["id"], [])
        tenant_id = tenant_map.get(header.get("barber_id"))
        header["items"] = items
        header["jumlah_item"] = sum(it["jumlah"] for it in items)
        header["total_harga"] = sum(it["harga"] * it["jumlah"] for it in items)
        header["total_komisi"] = sum(
            _komisi_baris(it, modal_map, tenant_id=tenant_id, conn=conn,
                          persentase=_persentase_komisi(tenant_id)) * it["jumlah"]
            for it in items
        )
        header["daftar_service"] = ", ".join(f"{it['nama_service']} x{it['jumlah']}" for it in items)
    return headers


def get_transaksi(transaksi_id: int):
    """Mengembalikan satu transaksi lengkap dengan daftar service (items) dan totalnya."""
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM transaksi WHERE id = ?", (transaksi_id,)).fetchone()
        if row is None:
            return None
        return _lengkapi_transaksi(conn, dict(row))


def get_transaksi_list(tahun: int = None, bulan: int = None, barber_id: int = None,
                        tanggal: str = None, tanggal_mulai: str = None, tanggal_selesai: str = None,
                        limit: int = None, tenant_id: int = None):
    """Dipakai oleh Rekap, Dashboard, dan Laporan PDF. Urutan default: tanggal
    terbaru dulu. Setiap baris hasil = satu transaksi (kunjungan customer)
    lengkap dengan daftar service & totalnya (lihat _lengkapi_transaksi_batch).
    tanggal_mulai/tanggal_selesai (format 'YYYY-MM-DD', inklusif di kedua
    ujung) dipakai Laporan PDF untuk rentang tanggal bebas -- BEDA dari
    tahun/bulan (satu bulan/tahun penuh) yang dipakai Rekap.

    FONDASI Multi-Tenant Phase 1: `transaksi` TIDAK punya kolom tenant_id
    sendiri (tenant-scoped TRANSITIF lewat JOIN ke barbers, lihat
    tenant_migrasi.py) -- `tenant_id` opsional (default None = tidak
    difilter, PENTING untuk endpoint ber-login yang bisa menampilkan
    SEMUA barber sekaligus, mis. Rekap tanpa filter Barber)."""
    q = "SELECT t.*, b.nama AS nama_barber FROM transaksi t JOIN barbers b ON b.id = t.barber_id WHERE 1=1"
    params = []
    # BUGFIX PERFORMA (dilaporkan Owner -- Rekap lambat untuk tenant dengan
    # banyak transaksi): kombinasi tahun+bulan (kasus PALING UMUM -- tampilan
    # Rekap SELALU satu bulan tertentu) sekarang satu kondisi RANGE (bisa
    # pakai index idx_transaksi_tanggal), bukan dua LIKE terpisah -- LIKE
    # dengan wildcard di AWAL pola ("%-MM-%") TIDAK BISA pakai index sama
    # sekali, memaksa full table scan yang makin lambat seiring total baris
    # transaksi bertambah (persis gejala yang dilaporkan). Upper bound
    # "-31" aman dipakai string comparison walau bulan itu < 31 hari --
    # pola SAMA seperti get_uang_harian_beku_rentang() di atas.
    if tahun is not None and bulan is not None:
        q += " AND t.tanggal >= ? AND t.tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND t.tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND t.tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    if barber_id is not None:
        q += " AND t.barber_id = ?"; params.append(barber_id)
    if tenant_id is not None:
        q += " AND b.tenant_id = ?"; params.append(tenant_id)
    if tanggal is not None:
        q += " AND t.tanggal = ?"; params.append(tanggal)
    if tanggal_mulai is not None:
        q += " AND t.tanggal >= ?"; params.append(tanggal_mulai)
    if tanggal_selesai is not None:
        q += " AND t.tanggal <= ?"; params.append(tanggal_selesai)
    q += " ORDER BY t.tanggal DESC, t.id DESC"
    if limit is not None:
        q += " LIMIT ?"; params.append(limit)
    with get_conn() as conn:
        headers = [dict(r) for r in conn.execute(q, params).fetchall()]
        return _lengkapi_transaksi_batch(conn, headers)


def hitung_preview_items(items: list, tenant_id=None) -> dict:
    """Dipakai oleh Input Data untuk menampilkan pratinjau total harga & komisi
    SEBELUM disimpan, tanpa UI menghitung apa pun sendiri.
    `items` = list of {'service_id': int, 'jumlah': int}.

    FONDASI Multi-Tenant Phase 1.1: `tenant_id` opsional -- endpoint ber-login
    (routers/input_data.py) WAJIB mengisi user["tenant_id"] supaya (1) service
    milik tenant lain tidak ikut dihitung (walau service_id ditebak/dikirim
    manual) dan (2) hitung_komisi_service memakai persentase_komisi milik
    tenant yang benar, bukan tenant default."""
    valid_items = _bersihkan_items(items)
    rincian = []
    total_harga = 0
    total_komisi = 0
    with get_conn() as conn:
        for it in valid_items:
            service = conn.execute("SELECT * FROM services WHERE id = ?", (it["service_id"],)).fetchone()
            if service is None:
                continue
            if tenant_id is not None and service["tenant_id"] != tenant_id:
                continue
            jumlah = it["jumlah"]
            komisi_satuan = hitung_komisi_service(
                service["harga"], service["modal"] or 0, tenant_id=tenant_id, conn=conn,
                komisi_tipe=service["komisi_tipe"], komisi_nilai=service["komisi_nilai"])
            subtotal = service["harga"] * jumlah
            komisi = komisi_satuan * jumlah
            total_harga += subtotal
            total_komisi += komisi
            rincian.append({
                "nama": service["nama"], "harga": service["harga"], "jumlah": jumlah,
                "subtotal": subtotal, "komisi": komisi,
            })
    return {"rincian": rincian, "total_harga": total_harga, "total_komisi": total_komisi}


# ---------------------------------------------------------------------------
# ABSENSI / HARI LIBUR (dipakai untuk Bonus Kehadiran)
# ---------------------------------------------------------------------------

def tandai_libur(barber_id: int, tanggal: str, sumber: str = None):
    """`sumber`: None (default, dipakai UI Barber Holiday manual Owner) atau
    ditandai eksplisit oleh auto_libur_db.py (lihat SUMBER_AUTO_LIBUR/
    SUMBER_AUTO_LIBUR_KELEBIHAN di sana) -- membedakan baris yang dibuat
    manual vs otomatis TANPA mengubah perilaku baca lama (is_barber_libur()/
    get_hari_libur() TIDAK peduli sumber, tetap menghitung SEMUA baris)."""
    _validasi_tanggal(tanggal)
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO absensi_libur (barber_id, tanggal, sumber) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
            (barber_id, tanggal, sumber),
        )


def batalkan_libur(barber_id: int, tanggal: str):
    with get_conn() as conn:
        conn.execute(
            "DELETE FROM absensi_libur WHERE barber_id = ? AND tanggal = ?",
            (barber_id, tanggal),
        )


def _pastikan_libur_mingguan_sebelum_hitung(barber_id: int, tanggal_mulai: str, tanggal_selesai: str) -> None:
    """PERMINTAAN OWNER: dipanggil get_hari_libur()/get_hari_libur_rentang()/
    get_libur_list() di bawah SEBELUM menghitung/menampilkan -- memastikan
    jadwal Libur Mingguan (Barber Holiday) barber ini BENAR-BENAR tercatat
    (lihat kuota_libur_db.py::pastikan_libur_mingguan_tercatat()) supaya
    Rekap/Bonus Customer/Laporan PDF/dll konsisten dengan kuota. Import
    lokal: kuota_libur_db mengimpor database (hindari siklik). Diam-diam
    dilewati (bukan error) kalau barber/tenant_id tidak diketahui."""
    barber = get_barber(barber_id)
    if barber is None or barber.get("tenant_id") is None:
        return
    import kuota_libur_db
    kuota_libur_db.pastikan_libur_mingguan_tercatat(barber_id, barber["tenant_id"], tanggal_mulai, tanggal_selesai)


def get_hari_libur(barber_id: int, tahun: int, bulan: int) -> int:
    awal = f"{tahun:04d}-{bulan:02d}-01"
    akhir = (date(tahun + 1, 1, 1) if bulan == 12 else date(tahun, bulan + 1, 1)) - timedelta(days=1)
    return get_hari_libur_rentang(barber_id, awal, akhir.isoformat())


def get_hari_libur_rentang(barber_id: int, tanggal_mulai: str, tanggal_selesai: str) -> int:
    """Versi rentang tanggal bebas -- dipakai Laporan PDF (Laporan Transaksi
    dgn filter Dari/Sampai custom) MAUPUN get_hari_libur() di atas (satu
    bulan kalender)."""
    _pastikan_libur_mingguan_sebelum_hitung(barber_id, tanggal_mulai, tanggal_selesai)
    with get_conn() as conn:
        row = conn.execute(
            """SELECT COUNT(*) AS jumlah FROM absensi_libur
               WHERE barber_id = ? AND tanggal >= ? AND tanggal <= ?""",
            (barber_id, tanggal_mulai, tanggal_selesai),
        ).fetchone()
        return row["jumlah"]


# ---------------------------------------------------------------------------
# ACUAN SERVICE: BONUS SERVICE & UANG HARIAN (REVISI)
# Sebelumnya Target Bonus Service (tier bulanan) DAN syarat cair Uang Harian
# (>= 3 service/hari) SAMA-SAMA hardcode ke konstanta SERVICE_UANG_HARIAN =
# {"Dry Cut", "Cut & Wash"}. Revisi ini memisahkan jadi DUA pengaturan
# INDEPENDEN yang bisa diatur Owner sendiri lewat menu Setting > Bonus
# Service dan Setting > Uang Harian (masing-masing daftar service_id
# pilihan sendiri) -- mengubah salah satu TIDAK memengaruhi yang lain.
# Disimpan di tabel `settings` (JSON list of service id, dipilih lewat id
# bukan nama supaya tidak ikut berubah kalau nama service diedit
# belakangan). Nilai awal (di-seed lewat bonus_service_migrasi.py) SAMA
# PERSIS dengan konstanta lama supaya tidak ada perubahan perilaku sampai
# Owner sengaja mengubahnya.
# ---------------------------------------------------------------------------

def get_bonus_service_acuan_ids(tenant_id=None) -> list:
    raw = get_setting("bonus_service_acuan_service_ids", "[]", tenant_id=tenant_id)
    try:
        return [int(x) for x in json.loads(raw)] if raw else []
    except (TypeError, ValueError):
        return []


def set_bonus_service_acuan_ids(service_ids: list, tenant_id=None) -> None:
    bersih = sorted({int(x) for x in service_ids})
    set_setting("bonus_service_acuan_service_ids", json.dumps(bersih), tenant_id=tenant_id)


def get_bonus_service_acuan_nama(tenant_id=None) -> list:
    """Nama service acuan Bonus Service SAAT INI (mengikuti pilihan Owner di
    Setting > Bonus Service) -- dipakai frontend supaya label di Dashboard
    ('X service (...) bulan ini') tidak lagi hardcode 'Dry Cut + Cut & Wash'."""
    ids = get_bonus_service_acuan_ids(tenant_id=tenant_id)
    if not ids:
        return []
    placeholder = ", ".join("?" for _ in ids)
    with get_conn() as conn:
        rows = conn.execute(f"SELECT nama FROM services WHERE id IN ({placeholder}) ORDER BY nama", ids).fetchall()
        return [r["nama"] for r in rows]


def get_uang_harian_acuan_ids(tenant_id=None) -> list:
    raw = get_setting("uang_harian_acuan_service_ids", "[]", tenant_id=tenant_id)
    try:
        return [int(x) for x in json.loads(raw)] if raw else []
    except (TypeError, ValueError):
        return []


def set_uang_harian_acuan_ids(service_ids: list, tenant_id=None) -> None:
    bersih = sorted({int(x) for x in service_ids})
    set_setting("uang_harian_acuan_service_ids", json.dumps(bersih), tenant_id=tenant_id)


# ---------------------------------------------------------------------------
# UANG HARIAN
# Dihitung dari service yang dipilih Owner lewat Setting > Uang Harian
# (get_uang_harian_acuan_ids, lihat komentar "ACUAN SERVICE" di atas), dan
# hanya jika di HARI itu jumlah service-service tsb (gabungan) minimal
# target_uang_harian_per_hari() (REVISI Struktur Setting: dulu hardcode 3,
# sekarang bisa diatur bebas Owner lewat Setting > Uang Harian -- default
# tetap 3 lewat revisi_setting_migrasi.py supaya nominal yang sedang
# berjalan TIDAK berubah sampai Owner sengaja menggantinya).
# REVISI: nominal harian sekarang per-barber (kolom barbers.uang_harian,
# diatur bebas oleh admin lewat menu Setting > Barber), BUKAN lagi dari dua
# setting global uang_harian_barber/uang_harian_rafiq berdasarkan is_rafiq
# (lihat revisi_bonus_migrasi.py untuk migrasi kolomnya).
# ---------------------------------------------------------------------------

def target_uang_harian_per_hari(tenant_id=None) -> int:
    return int(_setting_float("uang_harian_target_service_harian", tenant_id=tenant_id) or 3)


def uang_harian_syarat_aktif(tenant_id=None) -> bool:
    """PERMINTAAN OWNER: saklar UTAMA tab Setting > Uang Harian (gaya switch
    sama seperti Dark Mode). Default "1" (ON) supaya tenant yang SUDAH ADA
    TIDAK terpengaruh sama sekali sampai Owner sengaja mematikannya sendiri.

    ON (default) -- perilaku SAMA PERSIS seperti sebelum saklar ini ada:
    Uang Harian cair berdasarkan Acuan Service/Target (lihat
    get_uang_harian_acuan_ids()/target_uang_harian_per_hari() di atas) ATAU
    Uang Harian Dinamis (lihat _uang_harian_dinamis_aktif() di bawah, kalau
    Tenant sudah opt-in terpisah) -- BUKAN keduanya sekaligus.

    OFF -- SELURUH syarat di atas (Acuan Service/Target MAUPUN Uang Harian
    Dinamis) diabaikan total, pengaturannya pun disembunyikan dari UI (lihat
    pages/pengaturan.js::renderUangHarian()). Uang Harian cair PENUH (kolom
    barbers.uang_harian apa adanya) untuk SETIAP hari barber tercatat Check
    In (hadir) -- lihat _tanggal_hadir_barber() di bawah -- tidak peduli
    jumlah service, telat, atau pulang cepat sama sekali."""
    return get_setting("uang_harian_syarat_aktif", "1", tenant_id=tenant_id) == "1"


def set_uang_harian_syarat_aktif(aktif: bool, tenant_id=None) -> None:
    set_setting("uang_harian_syarat_aktif", "1" if aktif else "0", tenant_id=tenant_id)


def _tanggal_hadir_barber(barber_id: int, tanggal_mulai: str, tanggal_selesai: str) -> set:
    """Dipakai KHUSUS saat uang_harian_syarat_aktif() == False (lihat
    komentar di sana) -- kumpulan tanggal barber ini tercatat Check In
    (hadir) dalam rentang, satu-satunya syarat cair Uang Harian saat itu."""
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT tanggal FROM attendance_logs
               WHERE barber_id = ? AND tanggal >= ? AND tanggal <= ? AND check_in_at IS NOT NULL""",
            (barber_id, tanggal_mulai, tanggal_selesai),
        ).fetchall()
    return {r["tanggal"] for r in rows}


def _uang_harian_dinamis_aktif(tenant_id) -> bool:
    """FITUR Uang Harian Dinamis: import LOKAL (bukan di puncak file) supaya
    tidak circular import -- uang_harian_dinamis_db.py sendiri mengimpor
    beberapa fungsi DARI modul ini (get_conn, get_uang_harian_acuan_ids,
    target_uang_harian_per_hari), pola sama seperti alasan kasbon_db.py/
    reimburse_db.py TIDAK diimpor di puncak database.py (lihat komentar di
    kasbon_db.py)."""
    import uang_harian_dinamis_db
    return uang_harian_dinamis_db.get_config(tenant_id)["aktif"]


# ---------------------------------------------------------------------------
# PEMBEKUAN Uang Harian & Keterlambatan (lihat catatan CREATE TABLE di
# init_db() soal uang_harian_beku/keterlambatan_beku) -- dipakai
# attendance_db.py SEBELUM menghapus attendance_logs (Hapus Riwayat
# Absensi), dan dibaca di SINI (hitung_uang_harian_per_hari/_bulan/
# _rentang di bawah) supaya tanggal yang sudah dibekukan TIDAK PERNAH
# dihitung ulang dari attendance_logs lagi (yang mungkin sudah tidak ada).
# ---------------------------------------------------------------------------

def get_uang_harian_beku(barber_id: int, tanggal: str) -> int | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT nominal FROM uang_harian_beku WHERE barber_id = ? AND tanggal = ?",
            (barber_id, tanggal),
        ).fetchone()
    return row["nominal"] if row else None


def get_uang_harian_beku_rentang(barber_id: int, tanggal_mulai: str, tanggal_selesai: str) -> dict:
    """{tanggal: nominal} untuk SEMUA tanggal beku barber ini dalam rentang
    (dipakai hitung_uang_harian_bulan(), dengan tanggal_selesai "-31" --
    aman walau bulan itu < 31 hari, perbandingan string ISO tetap benar)."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT tanggal, nominal FROM uang_harian_beku WHERE barber_id = ? AND tanggal >= ? AND tanggal <= ?",
            (barber_id, tanggal_mulai, tanggal_selesai),
        ).fetchall()
    return {r["tanggal"]: r["nominal"] for r in rows}


def simpan_uang_harian_beku(tenant_id: int, barber_id: int, tanggal: str, nominal: int) -> None:
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO uang_harian_beku (tenant_id, barber_id, tanggal, nominal, created_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(barber_id, tanggal) DO UPDATE SET
                   nominal = excluded.nominal, created_at = excluded.created_at""",
            (tenant_id, barber_id, tanggal, nominal, now),
        )


def get_keterlambatan_beku(barber_id: int, tahun: int, bulan: int) -> dict | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM keterlambatan_beku WHERE barber_id = ? AND tahun = ? AND bulan = ?",
            (barber_id, tahun, bulan),
        ).fetchone()
    return dict(row) if row else None


def simpan_keterlambatan_beku(tenant_id: int, barber_id: int, tahun: int, bulan: int,
                               batas_menit_terlambat: int, menit_terlambat_terpakai: int,
                               batas_menit_pulang_awal: int, menit_pulang_awal_terpakai: int) -> None:
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO keterlambatan_beku (tenant_id, barber_id, tahun, bulan, batas_menit_terlambat,
                   menit_terlambat_terpakai, batas_menit_pulang_awal, menit_pulang_awal_terpakai, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(barber_id, tahun, bulan) DO UPDATE SET
                   batas_menit_terlambat = excluded.batas_menit_terlambat,
                   menit_terlambat_terpakai = excluded.menit_terlambat_terpakai,
                   batas_menit_pulang_awal = excluded.batas_menit_pulang_awal,
                   menit_pulang_awal_terpakai = excluded.menit_pulang_awal_terpakai,
                   created_at = excluded.created_at""",
            (tenant_id, barber_id, tahun, bulan, batas_menit_terlambat, menit_terlambat_terpakai,
             batas_menit_pulang_awal, menit_pulang_awal_terpakai, now),
        )


def hitung_uang_harian_per_hari(barber: dict, tanggal: str) -> int:
    """FONDASI Multi-Tenant Phase 1: tenant_id diambil dari `barber` yang
    sudah diterima fungsi ini (bukan parameter baru) -- lihat get_barbers().

    FITUR Uang Harian Dinamis: kalau Tenant SUDAH opt-in (lihat
    uang_harian_dinamis_db.py), seluruh sisa fungsi ini TIDAK dipakai --
    delegasi penuh ke mesin baru (berbasis Absensi, MENGGANTIKAN aturan
    service lama di bawah ini, bukan bertumpuk). Tenant yang BELUM opt-in
    (mayoritas -- default `aktif=False`) tetap memakai kode di bawah ini
    APA ADANYA, byte-for-byte SAMA seperti sebelum fitur ini ada.

    CATATAN PERFORMA (Tenant yang sudah opt-in SAJA): fungsi ini dipanggil
    PER (barber, tanggal) tanpa cache lintas-panggilan (lihat pemanggilnya,
    get_rekap_transaksi_list() di bawah, yang punya cache sendiri TAPI
    hanya per (barber,tanggal) PERSIS -- tanggal berbeda di barber+bulan
    yang sama tetap query attendance_logs bulan itu ulang). Untuk agregat
    bulan/rentang penuh (Dashboard, Slip Gaji, Laporan PDF) SELALU pakai
    hitung_uang_harian_bulan()/_rentang() di bawah (SATU query per bulan,
    tidak berulang) -- fungsi INI (per_hari) hanya untuk lookup satu hari
    tunggal, jumlah pemanggilan berulangnya dalam praktik dibatasi jumlah
    hari kerja per bulan (puluhan), bukan skala yang perlu cache tambahan.

    PEMBEKUAN: kalau tanggal ini sudah dibekukan (lihat simpan_uang_harian_beku(),
    dipanggil attendance_db.py sebelum Hapus Riwayat Absensi), nilai beku itu
    SELALU dipakai apa adanya -- TIDAK pernah hitung ulang dari attendance_logs
    (yang kemungkinan sudah tidak ada)."""
    beku = get_uang_harian_beku(barber["id"], tanggal)
    if beku is not None:
        return beku
    tenant_id = barber.get("tenant_id")
    if not uang_harian_syarat_aktif(tenant_id=tenant_id):
        hadir = tanggal in _tanggal_hadir_barber(barber["id"], tanggal, tanggal)
        return int(barber["uang_harian"] or 0) if hadir else 0
    if _uang_harian_dinamis_aktif(tenant_id):
        import uang_harian_dinamis_db
        return uang_harian_dinamis_db.breakdown_hari(barber, tanggal)["uang_harian_final"]
    acuan_ids = set(get_uang_harian_acuan_ids(tenant_id=tenant_id))
    target = target_uang_harian_per_hari(tenant_id=tenant_id)
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT td.service_id, td.jumlah FROM transaksi_detail td
               JOIN transaksi t ON t.id = td.transaksi_id
               WHERE t.barber_id = ? AND t.tanggal = ?""",
            (barber["id"], tanggal),
        ).fetchall()
    jumlah_service_utama = sum(r["jumlah"] for r in rows if r["service_id"] in acuan_ids)
    if jumlah_service_utama < target:
        return 0
    return int(barber["uang_harian"] or 0)


def hitung_uang_harian_bulan(barber: dict, tahun: int, bulan: int) -> int:
    """Dioptimalkan (performa): SATU query untuk ambil seluruh transaksi_detail barber
    ini pada bulan tsb (bukan satu query terpisah PER HARI seperti sebelumnya), lalu
    dikelompokkan per tanggal di Python. Aturan tetap SAMA: Uang Harian hari itu cair
    hanya jika total service acuan (Setting > Uang Harian) hari itu >= target
    (lihat target_uang_harian_per_hari()), nominalnya dari kolom uang_harian milik
    barber itu sendiri (REVISI: per-barber, lihat komentar di atas
    hitung_uang_harian_per_hari).

    FITUR Uang Harian Dinamis: percabangan SAMA seperti hitung_uang_harian_per_hari()
    di atas -- Tenant yang belum opt-in tidak terpengaruh sama sekali.

    PEMBEKUAN: tanggal yang sudah dibekukan (lihat hitung_uang_harian_per_hari())
    dijumlahkan dari uang_harian_beku langsung, DIKECUALIKAN dari perhitungan
    live (baik jalur Uang Harian Dinamis maupun sistem lama di bawah) supaya
    tidak dihitung dua kali/salah (attendance_logs-nya mungkin sudah tidak ada)."""
    tenant_id = barber.get("tenant_id")
    beku_map = get_uang_harian_beku_rentang(barber["id"], f"{tahun:04d}-{bulan:02d}-01",
                                             f"{tahun:04d}-{bulan:02d}-31")
    total_beku = sum(beku_map.values())
    abaikan_tanggal = set(beku_map.keys())
    if not uang_harian_syarat_aktif(tenant_id=tenant_id):
        hadir_set = _tanggal_hadir_barber(barber["id"], f"{tahun:04d}-{bulan:02d}-01", f"{tahun:04d}-{bulan:02d}-31")
        nominal = int(barber["uang_harian"] or 0)
        return total_beku + nominal * len(hadir_set - abaikan_tanggal)
    if _uang_harian_dinamis_aktif(tenant_id):
        import uang_harian_dinamis_db
        return total_beku + uang_harian_dinamis_db.hitung_uang_harian_dinamis_bulan(
            barber, tahun, bulan, abaikan_tanggal=abaikan_tanggal)
    acuan_ids = set(get_uang_harian_acuan_ids(tenant_id=tenant_id))
    target = target_uang_harian_per_hari(tenant_id=tenant_id)
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT t.tanggal AS tanggal, td.service_id AS service_id, td.jumlah AS jumlah
               FROM transaksi_detail td JOIN transaksi t ON t.id = td.transaksi_id
               WHERE t.barber_id = ? AND t.tanggal LIKE ?""",
            (barber["id"], f"{tahun:04d}-{bulan:02d}-%"),
        ).fetchall()

    jumlah_per_hari = {}
    for r in rows:
        if r["service_id"] in acuan_ids:
            jumlah_per_hari[r["tanggal"]] = jumlah_per_hari.get(r["tanggal"], 0) + r["jumlah"]

    nominal = int(barber["uang_harian"] or 0)
    return total_beku + sum(nominal for tanggal, jumlah in jumlah_per_hari.items()
                             if tanggal not in abaikan_tanggal and jumlah >= target)


def hitung_uang_harian_rentang(barber: dict, tanggal_mulai: str, tanggal_selesai: str) -> int:
    """Versi rentang tanggal bebas dari hitung_uang_harian_bulan() di atas --
    dipakai Laporan PDF (Laporan Transaksi dgn filter Dari/Sampai custom,
    BUKAN satu bulan kalender penuh). Aturan hitungnya SAMA PERSIS (termasuk
    percabangan Uang Harian Dinamis DAN pembekuan, lihat
    hitung_uang_harian_per_hari()/hitung_uang_harian_bulan())."""
    tenant_id = barber.get("tenant_id")
    beku_map = get_uang_harian_beku_rentang(barber["id"], tanggal_mulai, tanggal_selesai)
    total_beku = sum(beku_map.values())
    abaikan_tanggal = set(beku_map.keys())
    if not uang_harian_syarat_aktif(tenant_id=tenant_id):
        hadir_set = _tanggal_hadir_barber(barber["id"], tanggal_mulai, tanggal_selesai)
        nominal = int(barber["uang_harian"] or 0)
        return total_beku + nominal * len(hadir_set - abaikan_tanggal)
    if _uang_harian_dinamis_aktif(tenant_id):
        import uang_harian_dinamis_db
        return total_beku + uang_harian_dinamis_db.hitung_uang_harian_dinamis_rentang(
            barber, tanggal_mulai, tanggal_selesai, abaikan_tanggal=abaikan_tanggal)
    acuan_ids = set(get_uang_harian_acuan_ids(tenant_id=tenant_id))
    target = target_uang_harian_per_hari(tenant_id=tenant_id)
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT t.tanggal AS tanggal, td.service_id AS service_id, td.jumlah AS jumlah
               FROM transaksi_detail td JOIN transaksi t ON t.id = td.transaksi_id
               WHERE t.barber_id = ? AND t.tanggal >= ? AND t.tanggal <= ?""",
            (barber["id"], tanggal_mulai, tanggal_selesai),
        ).fetchall()

    jumlah_per_hari = {}
    for r in rows:
        if r["service_id"] in acuan_ids:
            jumlah_per_hari[r["tanggal"]] = jumlah_per_hari.get(r["tanggal"], 0) + r["jumlah"]

    nominal = int(barber["uang_harian"] or 0)
    return total_beku + sum(nominal for tanggal, jumlah in jumlah_per_hari.items()
                             if tanggal not in abaikan_tanggal and jumlah >= target)


def hitung_uang_harian_per_hari_batch(barber: dict, tanggal_mulai: str, tanggal_selesai: str) -> dict:
    """BUGFIX PERFORMA (N+1, dilaporkan Owner -- Rekap Transaksi lambat untuk
    tenant dengan banyak transaksi): versi batch dari
    hitung_uang_harian_per_hari() -- mengembalikan {tanggal: nominal} untuk
    SELURUH tanggal dalam rentang lewat SATU query (pola SAMA seperti
    hitung_uang_harian_bulan()/_rentang() di atas, tapi mengembalikan
    breakdown PER HARI, bukan total terjumlah) -- dipakai
    get_rekap_transaksi_list() di bawah yang sebelumnya memanggil
    hitung_uang_harian_per_hari() per (barber,tanggal) UNIK, masing-masing
    melakukan beberapa query terpisah (get_uang_harian_beku, acuan_ids,
    target, JOIN transaksi_detail) -- untuk tenant dengan puluhan hari
    transaksi dalam satu bulan, ini berarti ratusan round-trip database
    tambahan dibanding tenant baru yang datanya masih sedikit (gejala
    persis yang dilaporkan: rekap lambat HANYA untuk tenant yang sudah
    banyak input data).

    Tanggal yang TIDAK memenuhi syarat (atau tidak punya transaksi sama
    sekali) SENGAJA tidak ada di dict hasil -- pemanggil pakai .get(tgl, 0),
    sama seperti nilai balik 0 di hitung_uang_harian_per_hari()."""
    tenant_id = barber.get("tenant_id")
    beku_map = get_uang_harian_beku_rentang(barber["id"], tanggal_mulai, tanggal_selesai)
    hasil = dict(beku_map)

    if not uang_harian_syarat_aktif(tenant_id=tenant_id):
        nominal = int(barber["uang_harian"] or 0)
        for tgl in _tanggal_hadir_barber(barber["id"], tanggal_mulai, tanggal_selesai):
            if tgl not in hasil:
                hasil[tgl] = nominal
        return hasil

    if _uang_harian_dinamis_aktif(tenant_id):
        # FITUR Uang Harian Dinamis belum punya versi batch per-hari (beda
        # dari jalur di bawah) -- fallback ke breakdown_hari() per tanggal
        # transaksi yang BENAR-BENAR ada di rentang ini (bukan per tanggal
        # dari pemanggil yang bisa saja mencakup hari tanpa transaksi sama
        # sekali) -- TETAP lebih baik dari sebelumnya untuk mayoritas
        # tenant yang belum opt-in (lihat percabangan ini TIDAK dieksekusi
        # buat mereka sama sekali), populasi tenant yang sudah opt-in saat
        # ini kecil.
        import uang_harian_dinamis_db
        with get_conn() as conn:
            tanggal_rows = conn.execute(
                "SELECT DISTINCT tanggal FROM transaksi WHERE barber_id = ? AND tanggal >= ? AND tanggal <= ?",
                (barber["id"], tanggal_mulai, tanggal_selesai),
            ).fetchall()
        for r in tanggal_rows:
            tgl = r["tanggal"]
            if tgl in hasil:
                continue
            hasil[tgl] = uang_harian_dinamis_db.breakdown_hari(barber, tgl)["uang_harian_final"]
        return hasil

    acuan_ids = set(get_uang_harian_acuan_ids(tenant_id=tenant_id))
    target = target_uang_harian_per_hari(tenant_id=tenant_id)
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT t.tanggal AS tanggal, td.service_id AS service_id, td.jumlah AS jumlah
               FROM transaksi_detail td JOIN transaksi t ON t.id = td.transaksi_id
               WHERE t.barber_id = ? AND t.tanggal >= ? AND t.tanggal <= ?""",
            (barber["id"], tanggal_mulai, tanggal_selesai),
        ).fetchall()

    jumlah_per_hari = {}
    for r in rows:
        if r["service_id"] in acuan_ids:
            jumlah_per_hari[r["tanggal"]] = jumlah_per_hari.get(r["tanggal"], 0) + r["jumlah"]

    nominal = int(barber["uang_harian"] or 0)
    for tanggal, jumlah in jumlah_per_hari.items():
        if tanggal not in hasil and jumlah >= target:
            hasil[tanggal] = nominal
    return hasil


# ---------------------------------------------------------------------------
# BONUS CUSTOMER / TARGET BONUS SERVICE (bulanan)
# Syarat dapat Bonus Customer:
#   1. Jumlah service acuan (dipilih Owner lewat Setting > Bonus Service,
#      lihat get_bonus_service_acuan_ids/komentar "ACUAN SERVICE" di atas)
#      bulan itu mencapai SATU ATAU LEBIH tier target dari daftar
#      `bonus_customer_tiers` (Setting > Komisi & Bonus > Target Bonus
#      Service) -- bonus yang dipakai adalah dari tier TERTINGGI yang
#      tercapai (bertingkat, mis. 100 service -> Rp100.000, 115 service ->
#      Rp150.000, dst; kalau tercapai 120 service, dapat bonus tier 115
#      karena itu tier tertinggi yang masih terpenuhi).
#   2. Jumlah hari libur barber tsb bulan itu <= maksimal_hari_libur_bonus_customer.
#      - Jika hari libur melebihi batas ini, bonus TIDAK hangus, tapi dipotong
#        sebesar potongan_bonus_customer_persen (default 50%).
#      - Jika syarat #1 (tidak ada satu tier pun tercapai) tidak terpenuhi,
#        bonus tetap 0 berapa pun hari liburnya.
# REVISI: sebelumnya cuma SATU target (target_bonus_customer/
# nominal_bonus_customer) -- diganti daftar tier bertingkat yang bisa
# ditambah/diubah/dihapus admin lewat menu Setting, tanpa nilai hardcode
# apa pun (lihat get_bonus_customer_tiers/set_bonus_customer_tiers).
# ---------------------------------------------------------------------------

def get_jumlah_service_dry_cut_cut_wash_bulan(barber_id: int, tahun: int, bulan: int, tenant_id=None) -> int:
    """Total jumlah service ACUAN (dipilih Owner lewat Setting > Bonus Service,
    BUKAN lagi hardcode Dry Cut + Cut & Wash -- nama fungsi dipertahankan
    supaya pemanggil lain tidak perlu diubah) seorang barber dalam satu
    bulan. Dipakai sebagai acuan Target Service pada Bonus Customer.

    BUGFIX Multi-Tenant (acuan_ids sebelumnya diambil TANPA tenant_id, jadi
    SELURUH tenant memakai satu daftar service acuan global yang sama --
    milik tenant mana pun yang kebetulan menyimpannya, alih-alih daftar
    milik tenant masing-masing yang sudah benar tersimpan lewat Setting >
    Bonus Service, PUT /api/pengaturan/bonus-service-acuan): kini konsisten
    dengan pola get_uang_harian_acuan_ids()/target_uang_harian_per_hari()."""
    acuan_ids = get_bonus_service_acuan_ids(tenant_id=tenant_id)
    if not acuan_ids:
        return 0
    placeholder = ", ".join("?" for _ in acuan_ids)
    with get_conn() as conn:
        row = conn.execute(
            f"""SELECT COALESCE(SUM(td.jumlah), 0) AS jumlah
                FROM transaksi_detail td JOIN transaksi t ON t.id = td.transaksi_id
                WHERE t.barber_id = ? AND t.tanggal LIKE ?
                AND td.service_id IN ({placeholder})""",
            (barber_id, f"{tahun:04d}-{bulan:02d}-%", *acuan_ids),
        ).fetchone()
    return row["jumlah"]


def get_jumlah_service_bulan(barber_id: int, tahun: int, bulan: int) -> int:
    """Total jumlah SELURUH service (semua jenis) seorang barber dalam satu bulan."""
    with get_conn() as conn:
        row = conn.execute(
            """SELECT COALESCE(SUM(td.jumlah), 0) AS jumlah
               FROM transaksi_detail td JOIN transaksi t ON t.id = td.transaksi_id
               WHERE t.barber_id = ? AND t.tanggal LIKE ?""",
            (barber_id, f"{tahun:04d}-{bulan:02d}-%"),
        ).fetchone()
    return row["jumlah"]


def get_rincian_service_bulan(barber_id: int, tahun: int, bulan: int) -> list:
    """Rincian jumlah per JENIS service (Dry Cut, Cut & Wash, dst) seorang barber
    dalam satu bulan. Dipakai kartu 'Service Bulan Ini' di Dashboard. Terurut dari
    yang jumlahnya paling banyak. Hanya service yang jumlahnya > 0 yang dikembalikan."""
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT td.nama_service AS nama_service, SUM(td.jumlah) AS jumlah
               FROM transaksi_detail td JOIN transaksi t ON t.id = td.transaksi_id
               WHERE t.barber_id = ? AND t.tanggal LIKE ?
               GROUP BY td.nama_service
               ORDER BY jumlah DESC, td.nama_service ASC""",
            (barber_id, f"{tahun:04d}-{bulan:02d}-%"),
        ).fetchall()
    return [{"nama_service": r["nama_service"], "jumlah": r["jumlah"]} for r in rows]


def get_rincian_service_periode(tahun: int = None, bulan: int = None, barber_id: int = None,
                                 tanggal_mulai: str = None, tanggal_selesai: str = None,
                                 tenant_id: int = None) -> list:
    """Sama seperti get_rincian_service_bulan() di atas, TAPI lebih generik --
    barber_id OPSIONAL (kalau kosong, rincian digabung dari SEMUA barber) dan
    mendukung tanggal_mulai/tanggal_selesai sebagai alternatif tahun/bulan
    (rentang tanggal bebas). Dipakai ringkasan "Rincian" di PDF Rekap
    Transaksi (Tahap 15). Service yang jumlahnya 0 otomatis tidak pernah
    muncul (SUM cuma menghasilkan baris untuk service yang benar-benar
    pernah dipakai pada periode itu). `tenant_id`: lihat catatan di
    get_transaksi_list() -- JOIN ke barbers hanya ditambahkan kalau diisi."""
    q = """SELECT td.nama_service AS nama_service, SUM(td.jumlah) AS jumlah
           FROM transaksi_detail td JOIN transaksi t ON t.id = td.transaksi_id"""
    if tenant_id is not None:
        q += " JOIN barbers b ON b.id = t.barber_id"
    q += " WHERE 1=1"
    params = []
    if barber_id is not None:
        q += " AND t.barber_id = ?"; params.append(barber_id)
    if tenant_id is not None:
        q += " AND b.tenant_id = ?"; params.append(tenant_id)
    # BUGFIX PERFORMA (dilaporkan Owner -- Rekap lambat untuk tenant dengan
    # banyak transaksi): kombinasi tahun+bulan (kasus PALING UMUM -- tampilan
    # Rekap SELALU satu bulan tertentu) sekarang satu kondisi RANGE (bisa
    # pakai index idx_transaksi_tanggal), bukan dua LIKE terpisah -- LIKE
    # dengan wildcard di AWAL pola ("%-MM-%") TIDAK BISA pakai index sama
    # sekali, memaksa full table scan yang makin lambat seiring total baris
    # transaksi bertambah (persis gejala yang dilaporkan). Upper bound
    # "-31" aman dipakai string comparison walau bulan itu < 31 hari --
    # pola SAMA seperti get_uang_harian_beku_rentang() di atas.
    if tahun is not None and bulan is not None:
        q += " AND t.tanggal >= ? AND t.tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND t.tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND t.tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    if tanggal_mulai is not None:
        q += " AND t.tanggal >= ?"; params.append(tanggal_mulai)
    if tanggal_selesai is not None:
        q += " AND t.tanggal <= ?"; params.append(tanggal_selesai)
    q += " GROUP BY td.nama_service ORDER BY jumlah DESC, td.nama_service ASC"
    with get_conn() as conn:
        rows = conn.execute(q, params).fetchall()
    return [{"nama_service": r["nama_service"], "jumlah": r["jumlah"]} for r in rows]


def get_rincian_service_rentang(tanggal_mulai: str, tanggal_selesai: str, barber_id: int = None,
                                 tenant_id: int = None) -> list:
    """Versi rentang tanggal bebas dari get_rincian_service_bulan() di atas --
    BEDA juga karena bisa LINTAS BARBER (barber_id=None = seluruh barber
    digabung), dipakai Laporan PDF > Laporan Transaksi untuk baris ringkasan
    'Total Jumlah per Service' di bawah tabel rekap. Sama seperti fungsi di
    atas: hanya service yang jumlahnya > 0 yang dikembalikan, terurut dari
    yang jumlahnya paling banyak. `tenant_id`: lihat catatan di
    get_transaksi_list() -- JOIN ke barbers hanya ditambahkan kalau diisi."""
    q = "SELECT td.nama_service AS nama_service, SUM(td.jumlah) AS jumlah FROM transaksi_detail td JOIN transaksi t ON t.id = td.transaksi_id"
    if tenant_id is not None:
        q += " JOIN barbers b ON b.id = t.barber_id"
    q += " WHERE t.tanggal >= ? AND t.tanggal <= ?"
    params = [tanggal_mulai, tanggal_selesai]
    if barber_id is not None:
        q += " AND t.barber_id = ?"
        params.append(barber_id)
    if tenant_id is not None:
        q += " AND b.tenant_id = ?"
        params.append(tenant_id)
    q += " GROUP BY td.nama_service ORDER BY jumlah DESC, td.nama_service ASC"
    with get_conn() as conn:
        rows = conn.execute(q, params).fetchall()
    return [{"nama_service": r["nama_service"], "jumlah": r["jumlah"]} for r in rows]


def get_bonus_customer_tiers(tenant_id=None) -> list:
    """Daftar tier {target, bonus} untuk Bonus Customer/Target Bonus Service,
    terurut naik berdasarkan target. Disimpan sebagai JSON di tabel
    `settings` (key 'bonus_customer_tiers', key-value generik yang sudah ada
    sejak Tahap 2) -- tidak perlu tabel baru."""
    raw = get_setting("bonus_customer_tiers", "[]", tenant_id=tenant_id)
    try:
        mentah = json.loads(raw) if raw else []
    except (TypeError, ValueError):
        mentah = []
    hasil = []
    for t in mentah:
        try:
            hasil.append({"target": int(t["target"]), "bonus": int(t["bonus"])})
        except (KeyError, TypeError, ValueError):
            continue
    return sorted(hasil, key=lambda t: t["target"])


def set_bonus_customer_tiers(tiers: list, tenant_id=None) -> None:
    """Timpa PENUH daftar tier (dipakai lewat pengaturan_bonus.py, yang
    menjaga aturan tambah/ubah/hapus per-target). Validasi dasar di sini
    supaya data yang tersimpan selalu konsisten apa pun jalur pemanggilnya."""
    bersih = []
    target_terpakai = set()
    for t in tiers:
        target = int(t["target"])
        bonus = int(t["bonus"])
        if target <= 0:
            raise ValueError("Target service harus lebih dari 0.")
        if bonus < 0:
            raise ValueError("Nominal bonus tidak boleh negatif.")
        if target in target_terpakai:
            raise ValueError(f"Target {target} service sudah ada, tidak boleh duplikat.")
        target_terpakai.add(target)
        bersih.append({"target": target, "bonus": bonus})
    bersih.sort(key=lambda t: t["target"])
    set_setting("bonus_customer_tiers", json.dumps(bersih), tenant_id=tenant_id)


def _hitung_bonus_customer_inti(jumlah_service: int, tiers: list, hari_libur: int, maksimal_libur: int,
                                 potongan_persen: float, potongan_persen_tampil: int,
                                 nama_service_acuan: list) -> dict:
    """Inti murni (TANPA I/O) dari hitung_bonus_customer() -- diekstrak APA
    ADANYA (rumus tidak diubah satu karakter pun) supaya bisa dipakai ULANG
    oleh get_ringkasan_semua_barber_bulan() (AUDIT KONEKSI: versi batch utk
    Dashboard, lihat komentar di sana) TANPA menduplikasi logika bisnis --
    satu-satunya tempat rumus tier/potongan bonus customer dihitung tetap di
    sini, kedua pemanggil (single-barber & batch) dijamin menghasilkan angka
    yang identik karena keduanya lewat fungsi yang SAMA persis."""
    tier_tercapai = None
    tier_berikutnya = None
    for tier in tiers:  # sudah terurut naik dari get_bonus_customer_tiers()
        if jumlah_service >= tier["target"]:
            tier_tercapai = tier
        elif tier_berikutnya is None:
            tier_berikutnya = tier

    tercapai = tier_tercapai is not None
    nominal = tier_tercapai["bonus"] if tier_tercapai else 0
    libur_melebihi = hari_libur > maksimal_libur

    if not tercapai:
        bonus = 0
    elif libur_melebihi:
        bonus = round(nominal * (1 - potongan_persen))
    else:
        bonus = nominal

    # "target" untuk keperluan progress bar: tier BERIKUTNYA yang belum
    # tercapai (supaya progress % masuk akal, mis. "72/100 menuju tier
    # berikutnya"); kalau semua tier sudah tercapai, pakai tier tertinggi
    # (progress otomatis 100%+ -- maksimal tercapai).
    target_progress = (
        tier_berikutnya["target"] if tier_berikutnya
        else (tier_tercapai["target"] if tier_tercapai else 0)
    )

    return {
        "jumlah_service": jumlah_service,
        "nama_service_acuan": nama_service_acuan,
        "tiers": tiers,
        "tier_tercapai": tier_tercapai,
        "tier_berikutnya": tier_berikutnya,
        "target": target_progress,
        "tercapai": tercapai,
        "hari_libur": hari_libur,
        "maksimal_hari_libur": maksimal_libur,
        "libur_melebihi": libur_melebihi,
        "potongan_persen": potongan_persen_tampil,
        "bonus": bonus,
    }


def hitung_bonus_customer(barber_id: int, tahun: int, bulan: int, hari_libur: int = None) -> dict:
    """FONDASI Multi-Tenant Phase 1: fungsi ini hanya menerima barber_id
    (bukan dict barber lengkap) -- tenant_id diambil lewat satu get_barber()
    tambahan di sini (bukan mengubah signature fungsi, dipanggil dari banyak
    tempat) supaya setting Bonus Customer (tiers/maksimal libur/potongan)
    yang dibaca konsisten milik tenant barber ini, bukan tenant lain."""
    barber = get_barber(barber_id)
    tenant_id = barber.get("tenant_id") if barber else None
    # BUGFIX Multi-Tenant: tenant_id sekarang diteruskan ke kedua fungsi
    # acuan Bonus Service di bawah (SEBELUMNYA tidak, lihat catatan lengkap
    # di get_jumlah_service_dry_cut_cut_wash_bulan()) -- sebelum ini SEMUA
    # tenant membaca satu daftar acuan service global yang sama, bukan
    # daftar milik tenant masing-masing yang sudah benar tersimpan lewat
    # Setting > Bonus Service.
    jumlah_service = get_jumlah_service_dry_cut_cut_wash_bulan(barber_id, tahun, bulan, tenant_id=tenant_id)
    tiers = get_bonus_customer_tiers(tenant_id=tenant_id)

    if hari_libur is None:
        hari_libur = get_hari_libur(barber_id, tahun, bulan)
    maksimal_libur = int(_setting_float("maksimal_hari_libur_bonus_customer", tenant_id=tenant_id))
    potongan_persen = _setting_float("potongan_bonus_customer_persen", tenant_id=tenant_id) / 100.0

    return _hitung_bonus_customer_inti(
        jumlah_service, tiers, hari_libur, maksimal_libur, potongan_persen,
        int(_setting_float("potongan_bonus_customer_persen")),
        get_bonus_service_acuan_nama(tenant_id=tenant_id),
    )


# ---------------------------------------------------------------------------
# RINGKASAN BULANAN (dipakai Dashboard & Rekap)
# ---------------------------------------------------------------------------

def get_ringkasan_barber_bulan(barber_id: int, tahun: int, bulan: int) -> dict:
    """
    Mengembalikan semua komponen pendapatan seorang barber untuk satu bulan.
    Total Pendapatan = Komisi + Tips + Uang Harian + Bonus Customer
    REVISI: Bonus Kehadiran dihapus total dari perhitungan/tampilan (lihat
    catatan revisi di README) -- tidak lagi ikut dijumlahkan di sini.

    OPTIMASI PERFORMA (Dashboard Barber): seluruh perhitungan di bawah
    memanggil get_conn() PULUHAN kali (tiap helper/setting buka koneksi
    sendiri), dan di Postgres/Neon setiap get_conn() = 3 round-trip (SELECT 1
    validasi + query + COMMIT) -- diukur dari log Render, itulah penyebab
    /api/dashboard/barber 7-8 detik. reuse_conn() membuat semuanya berbagi
    SATU koneksi (validasi sekali, blok baca-saja tanpa COMMIT) -- RUMUS di
    _hitung_ringkasan_barber_bulan() TIDAK diubah sama sekali. No-op di
    SQLite. Lihat db_compat.reuse_conn()."""
    with db_compat.reuse_conn():
        return _hitung_ringkasan_barber_bulan(barber_id, tahun, bulan)


def _hitung_ringkasan_barber_bulan(barber_id: int, tahun: int, bulan: int) -> dict:
    barber = get_barber(barber_id)
    if barber is None:
        raise ValueError("Barber tidak ditemukan")

    transaksi_bulan = get_transaksi_list(tahun=tahun, bulan=bulan, barber_id=barber_id)

    nilai_service = sum(t["total_harga"] for t in transaksi_bulan)
    tips = sum(t["tips"] for t in transaksi_bulan)
    komisi = sum(t["total_komisi"] for t in transaksi_bulan)
    uang_harian = hitung_uang_harian_bulan(barber, tahun, bulan)
    jumlah_service_bulan = get_jumlah_service_bulan(barber_id, tahun, bulan)
    rincian_service = get_rincian_service_bulan(barber_id, tahun, bulan)
    hari_libur = get_hari_libur(barber_id, tahun, bulan)
    bonus_customer = hitung_bonus_customer(barber_id, tahun, bulan, hari_libur=hari_libur)

    total_pendapatan = komisi + tips + uang_harian + bonus_customer["bonus"]

    return {
        "barber": barber,
        "tahun": tahun,
        "bulan": bulan,
        "jumlah_customer": len(transaksi_bulan),
        "jumlah_service_bulan": jumlah_service_bulan,
        "rincian_service": rincian_service,
        "nilai_service": nilai_service,
        "komisi": komisi,
        "tips": tips,
        "uang_harian": uang_harian,
        "bonus_customer": bonus_customer["bonus"],
        "bonus_customer_detail": bonus_customer,
        "total_pendapatan": total_pendapatan,
        "target_bonus_customer": bonus_customer["target"],
        "progress_target": (
            round(bonus_customer["jumlah_service"] / bonus_customer["target"] * 100, 1)
            if bonus_customer["target"] else 0
        ),
    }


def get_pendapatan_harian(tanggal_mulai: str, tanggal_selesai: str, tenant_id=None) -> list:
    """PERMINTAAN Owner (Grafik Pendapatan Harian di Dashboard, area chart):
    total "Nilai Service" (SAMA PERSIS rumus di get_ringkasan_semua_barber_bulan/
    _periode: sum(t["total_harga"] for t in transaksi)) dikelompokkan per
    tanggal dalam rentang [tanggal_mulai, tanggal_selesai] inklusif. SETIAP
    tanggal dalam rentang selalu muncul di hasil (nilai 0 kalau tidak ada
    transaksi hari itu) supaya garis grafik tetap kontinu, bukan cuma
    tanggal yang kebetulan ada transaksi."""
    transaksi = get_transaksi_list(tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
    per_tanggal = {}
    for t in transaksi:
        per_tanggal[t["tanggal"]] = per_tanggal.get(t["tanggal"], 0) + t["total_harga"]

    hasil = []
    hari = date.fromisoformat(tanggal_mulai)
    akhir = date.fromisoformat(tanggal_selesai)
    while hari <= akhir:
        iso = hari.isoformat()
        hasil.append({"tanggal": iso, "nilai": per_tanggal.get(iso, 0)})
        hari += timedelta(days=1)
    return hasil


def get_ringkasan_semua_barber_bulan(barbers: list, tahun: int, bulan: int, tenant_id=None) -> list:
    """AUDIT KONEKSI (produksi: psycopg2.pool.PoolError "connection pool
    exhausted" di Dashboard Owner): versi BATCH dari get_ringkasan_barber_bulan()
    di atas -- menghitung ringkasan SEMUA barber sekaligus lewat segelintir
    query (bukan ~15 query TERPISAH per barber seperti memanggil
    get_ringkasan_barber_bulan() satu-satu di dalam loop, akar penyebab
    sebenarnya: bukan connection yang bocor/tidak dikembalikan -- SETIAP
    get_conn() di database.py SUDAH benar dipasangkan lewat try/finally
    (lihat db_compat.py) -- melainkan volume checkout yang meledak linear
    terhadap jumlah barber, sampai beberapa Owner membuka Dashboard
    bersamaan menghabiskan seluruh slot pool sekaligus).

    Rumus HARUS identik dengan get_ringkasan_barber_bulan() -- TIDAK ADA
    logika bisnis baru di sini, murni pengambilan data yang sama dengan
    query TERGABUNG (get_transaksi_list/get_libur_list TANPA filter
    barber_id, dikelompokkan ulang per barber di Python) + setting/tier
    Bonus Customer yang diambil SEKALI (bukan per-barber, karena nilainya
    milik TENANT, sama untuk semua barber dalam satu request) + delegasi ke
    _hitung_bonus_customer_inti() -- fungsi INTI YANG SAMA PERSIS dipakai
    hitung_bonus_customer(), supaya hasil akhirnya dijamin sama.

    CATATAN (BUGFIX Multi-Tenant terpisah, lihat get_jumlah_service_dry_cut_cut_wash_bulan()):
    acuan Bonus Service (nama_service_acuan/acuan_bs_ids di bawah) sekarang
    diambil DENGAN tenant_id, konsisten dengan hitung_bonus_customer() yang
    juga sudah diperbaiki -- SEBELUMNYA baik fungsi single-barber maupun
    versi batch ini SAMA-SAMA memakai key setting tanpa prefix (satu daftar
    acuan global dipakai SELURUH tenant); potongan_persen yang ditampilkan
    (bukan dipakai hitung) TETAP diambil tanpa tenant_id, konsisten dengan
    kode asli -- itu quirk terpisah, di luar cakupan bugfix ini."""
    if not barbers:
        return []

    transaksi_semua = get_transaksi_list(tahun=tahun, bulan=bulan, tenant_id=tenant_id)
    libur_semua = get_libur_list(tahun=tahun, bulan=bulan, tenant_id=tenant_id)

    # Setting/tier Bonus Customer & Uang Harian: milik TENANT, bukan per
    # barber -- diambil SEKALI untuk seluruh batch (bukan di dalam loop).
    tiers = get_bonus_customer_tiers(tenant_id=tenant_id)
    maksimal_libur = int(_setting_float("maksimal_hari_libur_bonus_customer", tenant_id=tenant_id))
    potongan_persen = _setting_float("potongan_bonus_customer_persen", tenant_id=tenant_id) / 100.0
    potongan_persen_tampil = int(_setting_float("potongan_bonus_customer_persen"))
    nama_service_acuan = get_bonus_service_acuan_nama(tenant_id=tenant_id)
    acuan_bs_ids = set(get_bonus_service_acuan_ids(tenant_id=tenant_id))

    # target/acuan Uang Harian BOLEH beda per tenant_id barber (dicache per
    # tenant_id yang benar-benar muncul, biasanya cuma satu dalam satu
    # request karena barbers sudah difilter per tenant di router).
    acuan_uh_cache = {}

    def _acuan_uh(tid):
        if tid not in acuan_uh_cache:
            acuan_uh_cache[tid] = (set(get_uang_harian_acuan_ids(tenant_id=tid)), target_uang_harian_per_hari(tenant_id=tid))
        return acuan_uh_cache[tid]

    per_barber_transaksi = {}
    for t in transaksi_semua:
        per_barber_transaksi.setdefault(t["barber_id"], []).append(t)

    per_barber_libur = {}
    for l in libur_semua:
        per_barber_libur[l["barber_id"]] = per_barber_libur.get(l["barber_id"], 0) + 1

    hasil = []
    for barber in barbers:
        barber_id = barber["id"]
        transaksi_bulan = per_barber_transaksi.get(barber_id, [])

        nilai_service = sum(t["total_harga"] for t in transaksi_bulan)
        tips = sum(t["tips"] for t in transaksi_bulan)
        komisi = sum(t["total_komisi"] for t in transaksi_bulan)

        acuan_uh_ids, target_uh = _acuan_uh(barber.get("tenant_id"))
        jumlah_per_hari_uh = {}
        rincian_map = {}
        jumlah_service_bulan = 0
        jumlah_service_acuan_bs = 0
        for t in transaksi_bulan:
            for it in t["items"]:
                jml = it["jumlah"]
                jumlah_service_bulan += jml
                rincian_map[it["nama_service"]] = rincian_map.get(it["nama_service"], 0) + jml
                if it["service_id"] in acuan_bs_ids:
                    jumlah_service_acuan_bs += jml
                if it["service_id"] in acuan_uh_ids:
                    jumlah_per_hari_uh[t["tanggal"]] = jumlah_per_hari_uh.get(t["tanggal"], 0) + jml

        nominal_uh = int(barber["uang_harian"] or 0)
        uang_harian = sum(nominal_uh for jumlah in jumlah_per_hari_uh.values() if jumlah >= target_uh)

        rincian_service = sorted(
            [{"nama_service": k, "jumlah": v} for k, v in rincian_map.items()],
            key=lambda x: (-x["jumlah"], x["nama_service"]),
        )

        hari_libur = per_barber_libur.get(barber_id, 0)
        bonus_customer = _hitung_bonus_customer_inti(
            jumlah_service_acuan_bs, tiers, hari_libur, maksimal_libur, potongan_persen,
            potongan_persen_tampil, nama_service_acuan,
        )

        total_pendapatan = komisi + tips + uang_harian + bonus_customer["bonus"]

        hasil.append({
            "barber": barber,
            "tahun": tahun,
            "bulan": bulan,
            "jumlah_customer": len(transaksi_bulan),
            "jumlah_service_bulan": jumlah_service_bulan,
            "rincian_service": rincian_service,
            "nilai_service": nilai_service,
            "komisi": komisi,
            "tips": tips,
            "uang_harian": uang_harian,
            "bonus_customer": bonus_customer["bonus"],
            "bonus_customer_detail": bonus_customer,
            "total_pendapatan": total_pendapatan,
            "target_bonus_customer": bonus_customer["target"],
            "progress_target": (
                round(bonus_customer["jumlah_service"] / bonus_customer["target"] * 100, 1)
                if bonus_customer["target"] else 0
            ),
        })
    return hasil


def get_ringkasan_semua_barber_periode(barbers: list, tanggal_mulai: str, tanggal_selesai: str, tenant_id=None) -> list:
    """FITUR Dashboard Owner mode "Periode" (rentang tanggal bebas, BEDA dari
    mode "Bulanan" satu bulan kalender penuh di get_ringkasan_semua_barber_bulan()
    di atas -- pola batch/rumus SAMA PERSIS untuk komponen yang memang bisa
    dijumlah per rentang tanggal bebas (nilai_service/komisi/tips/uang_harian/
    rincian_service/jumlah_service), hanya sumber datanya diganti
    tanggal_mulai/tanggal_selesai alih-alih tahun/bulan.

    Bonus Customer SENGAJA TIDAK dihitung sama sekali di sini (bonus_customer/
    bonus_customer_detail/target_bonus_customer/progress_target semuanya None,
    BUKAN 0) -- keputusan eksplisit Owner: nominalnya berasal dari tier target
    JUMLAH SERVICE SATU BULAN KALENDER PENUH (lihat _hitung_bonus_customer_inti()
    & docstring "BONUS CUSTOMER / TARGET BONUS SERVICE (bulanan)" di atas),
    jadi tidak ada cara membaginya secara berarti untuk rentang tanggal bebas
    (mis. 10 hari dari 30 hari sebulan dibandingkan ke target yang dirancang
    untuk sebulan penuh akan menyesatkan). total_pendapatan mengikuti --
    HANYA Komisi + Tips + Uang Harian (TANPA suku Bonus Customer)."""
    if not barbers:
        return []

    transaksi_semua = get_transaksi_list(tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)

    # target/acuan Uang Harian BOLEH beda per tenant_id barber (pola sama
    # persis get_ringkasan_semua_barber_bulan() di atas).
    acuan_uh_cache = {}

    def _acuan_uh(tid):
        if tid not in acuan_uh_cache:
            acuan_uh_cache[tid] = (set(get_uang_harian_acuan_ids(tenant_id=tid)), target_uang_harian_per_hari(tenant_id=tid))
        return acuan_uh_cache[tid]

    per_barber_transaksi = {}
    for t in transaksi_semua:
        per_barber_transaksi.setdefault(t["barber_id"], []).append(t)

    hasil = []
    for barber in barbers:
        barber_id = barber["id"]
        transaksi_periode = per_barber_transaksi.get(barber_id, [])

        nilai_service = sum(t["total_harga"] for t in transaksi_periode)
        tips = sum(t["tips"] for t in transaksi_periode)
        komisi = sum(t["total_komisi"] for t in transaksi_periode)

        acuan_uh_ids, target_uh = _acuan_uh(barber.get("tenant_id"))
        jumlah_per_hari_uh = {}
        rincian_map = {}
        jumlah_service_periode = 0
        for t in transaksi_periode:
            for it in t["items"]:
                jml = it["jumlah"]
                jumlah_service_periode += jml
                rincian_map[it["nama_service"]] = rincian_map.get(it["nama_service"], 0) + jml
                if it["service_id"] in acuan_uh_ids:
                    jumlah_per_hari_uh[t["tanggal"]] = jumlah_per_hari_uh.get(t["tanggal"], 0) + jml

        nominal_uh = int(barber["uang_harian"] or 0)
        uang_harian = sum(nominal_uh for jumlah in jumlah_per_hari_uh.values() if jumlah >= target_uh)

        rincian_service = sorted(
            [{"nama_service": k, "jumlah": v} for k, v in rincian_map.items()],
            key=lambda x: (-x["jumlah"], x["nama_service"]),
        )

        total_pendapatan = komisi + tips + uang_harian

        hasil.append({
            "barber": barber,
            "tanggal_mulai": tanggal_mulai,
            "tanggal_selesai": tanggal_selesai,
            "jumlah_customer": len(transaksi_periode),
            "jumlah_service_bulan": jumlah_service_periode,
            "rincian_service": rincian_service,
            "nilai_service": nilai_service,
            "komisi": komisi,
            "tips": tips,
            "uang_harian": uang_harian,
            "bonus_customer": None,
            "bonus_customer_detail": None,
            "total_pendapatan": total_pendapatan,
            "target_bonus_customer": None,
            "progress_target": None,
        })
    return hasil


def get_pendapatan_transaksi(transaksi: dict) -> int:
    """Pendapatan barber ATAS SATU transaksi = total komisi semua service di transaksi itu
    (transaksi_detail) + tips transaksi itu. (Uang harian & bonus dihitung level
    harian/bulanan, bukan per transaksi — dipakai Rekap untuk kolom 'Pendapatan' per baris
    transaksi.) `transaksi` harus berasal dari get_transaksi()/get_transaksi_list() supaya
    sudah memiliki field 'total_komisi'."""
    return transaksi["total_komisi"] + transaksi["tips"]


# ---------------------------------------------------------------------------
# LIBUR (dipakai utk keterangan "Libur" di Rekap Transaksi)
# ---------------------------------------------------------------------------

def get_libur_list(barber_id: int = None, tahun: int = None, bulan: int = None,
                    tanggal: str = None, tanggal_mulai: str = None, tanggal_selesai: str = None,
                    tenant_id: int = None) -> list:
    """tanggal_mulai/tanggal_selesai (inklusif di kedua ujung) dipakai Rekap
    Transaksi untuk periode PDF rentang tanggal bebas -- BEDA dari
    tahun/bulan (satu bulan/tahun penuh) yang dipakai tampilan layarnya.
    `tenant_id`: lihat catatan di get_transaksi_list() -- `absensi_libur`
    tenant-scoped TRANSITIF lewat JOIN ke barbers, hanya di-JOIN kalau
    tenant_id diisi (query tanpa tenant_id identik persis seperti sebelum
    Phase 1)."""
    # PERMINTAAN OWNER: pastikan jadwal Libur Mingguan (Barber Holiday)
    # SUDAH tercatat dulu sebelum ditampilkan di sini -- lihat
    # _pastikan_libur_mingguan_sebelum_hitung(). `get_libur_list()` bisa
    # dipanggil TANPA barber_id (gabungan semua barber tenant ini), jadi
    # loop per barber -- range tanggal efektif dihitung dulu dari
    # kombinasi parameter yang SUDAH PASTI terbatas (tanggal tunggal,
    # tanggal_mulai/tanggal_selesai, atau tahun+bulan) -- kombinasi lain
    # (mis. bulan TANPA tahun, atau tidak ada filter tanggal sama sekali)
    # SENGAJA dilewati (tidak materialisasi) daripada mengulang rentang
    # tidak terbatas (1970-sekarang) yang bisa sangat lambat.
    _rentang = None
    if tanggal is not None:
        _rentang = (tanggal, tanggal)
    elif tanggal_mulai is not None or tanggal_selesai is not None:
        _rentang = (tanggal_mulai or "1970-01-01", tanggal_selesai or date.today().isoformat())
    elif tahun is not None and bulan is not None:
        _akhir_bulan = (date(tahun + 1, 1, 1) if bulan == 12 else date(tahun, bulan + 1, 1)) - timedelta(days=1)
        _rentang = (f"{tahun:04d}-{bulan:02d}-01", _akhir_bulan.isoformat())
    elif tahun is not None:
        _rentang = (f"{tahun:04d}-01-01", f"{tahun:04d}-12-31")

    if _rentang is not None:
        if barber_id is not None:
            _pastikan_libur_mingguan_sebelum_hitung(barber_id, *_rentang)
        elif tenant_id is not None:
            for _b in get_barbers(tenant_id=tenant_id):
                _pastikan_libur_mingguan_sebelum_hitung(_b["id"], *_rentang)

    q = "SELECT al.barber_id AS barber_id, al.tanggal AS tanggal FROM absensi_libur al"
    if tenant_id is not None:
        q += " JOIN barbers b ON b.id = al.barber_id"
    q += " WHERE 1=1"
    params = []
    if barber_id is not None:
        q += " AND al.barber_id = ?"; params.append(barber_id)
    if tenant_id is not None:
        q += " AND b.tenant_id = ?"; params.append(tenant_id)
    # BUGFIX PERFORMA: lihat catatan lengkap di get_transaksi_list() --
    # pola SAMA (range bisa pakai index, bukan LIKE wildcard-di-awal).
    if tahun is not None and bulan is not None:
        q += " AND al.tanggal >= ? AND al.tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND al.tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND al.tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    if tanggal is not None:
        q += " AND al.tanggal = ?"; params.append(tanggal)
    if tanggal_mulai is not None:
        q += " AND al.tanggal >= ?"; params.append(tanggal_mulai)
    if tanggal_selesai is not None:
        q += " AND al.tanggal <= ?"; params.append(tanggal_selesai)
    q += " ORDER BY al.tanggal DESC"
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(q, params).fetchall()]


# ---------------------------------------------------------------------------
# REKAP TRANSAKSI (gabungan) & REKAP BULANAN (dipakai halaman Rekap)
# Rekap Bulanan adalah AKUMULASI dari transaksi sebulan (termasuk total Uang
# Harian) per barber. Rekap Bulanan inilah yang menentukan dapat/tidaknya
# Bonus Customer (lihat hitung_bonus_customer di atas).
# ---------------------------------------------------------------------------

def _baris_rekap_dari_transaksi(t: dict, ada_libur_hari_sama: bool, uang_harian: int) -> dict:
    """SATU baris tabel Rekap Transaksi dari SATU `transaksi` (hasil
    get_transaksi()/get_transaksi_list()) -- diekstrak dari
    get_rekap_transaksi_list() (dipakai lagi oleh fungsi itu per baris)
    SUPAYA get_rekap_transaksi_baris() di bawah (SATU baris untuk SATU
    transaksi yang baru dibuat, dipakai input_data.js menyuntik baris baru
    ke Rekap Transaksi TANPA refresh penuh, PERMINTAAN Owner) memakai rumus
    komisi/pendapatan/uang-harian yang SAMA PERSIS -- TIDAK PERNAH dihitung
    ulang terpisah di dua tempat (apalagi di JS)."""
    bagian_ket = []
    if (t.get("catatan") or "").strip():
        bagian_ket.append(t["catatan"].strip())
    if ada_libur_hari_sama:
        bagian_ket.append("Libur")
    return {
        "tipe": "transaksi",
        "id": t["id"],
        "tanggal": t["tanggal"],
        "barber_id": t["barber_id"],
        "nama_barber": t["nama_barber"],
        # Dipakai gate tombol "Koreksi" (lihat rekap.js SUMBER_TERKELOLA_OTOMATIS)
        # & upsert suntikBarisTransaksi() -- t["sumber"] selalu ada (kolom
        # `transaksi.sumber`, lihat SELECT t.* di get_transaksi()/get_transaksi_list()).
        "sumber": t.get("sumber"),
        "daftar_service": t["daftar_service"],
        "jumlah_service": sum(it["jumlah"] for it in t["items"]),
        "tips": t["tips"],
        "uang_harian": uang_harian,
        # REVISI Rekap Transaksi (Barber): "komisi" field TERPISAH dari
        # "pendapatan" (yang tetap komisi+tips apa adanya, TIDAK diubah --
        # dipakai layar Owner/Admin & PDF lama tanpa perubahan sama
        # sekali) supaya kolom Komisi baru khusus tampilan Barber bisa
        # ditampilkan tanpa menghitung ulang apa pun di frontend.
        "komisi": t["total_komisi"],
        "pendapatan": get_pendapatan_transaksi(t),
        "keterangan": "; ".join(bagian_ket),
    }


def get_rekap_transaksi_baris(transaksi_id: int, tenant_id: int = None) -> dict | None:
    """FITUR "Rekap tidak refresh, cuma tambah baris diam-diam" (PERMINTAAN
    Owner, pola sama Transaksi Hari Ini POS/Booking Mandiri): SATU baris
    Rekap Transaksi untuk SATU transaksi yang BARU SAJA dibuat (lihat
    routers/input_data.py::tambah_transaksi()) -- rumus komisi/pendapatan/
    uang-harian SAMA PERSIS get_rekap_transaksi_list() (lewat
    _baris_rekap_dari_transaksi() bersama di atas), dipanggil input_data.js
    SETELAH simpan sukses supaya baris yang disuntik ke tabel Rekap Transaksi
    (kalau sedang/sudah terbuka sesi ini) akurat TANPA perlu menghitung
    komisi/bonus/uang-harian apa pun di JS. Return None kalau transaksi_id
    tidak ditemukan atau beda tenant (pemanggil cukup diam, bukan error --
    baris baru memang tidak WAJIB berhasil disuntik, nanti tetap kelihatan
    saat tab Rekap di-refresh biasa)."""
    t = get_transaksi(transaksi_id)
    if t is None:
        return None
    # `transaksi` TIDAK punya kolom tenant_id langsung (lihat CREATE TABLE) --
    # tenant ditentukan lewat barber_id -> barbers.tenant_id, SAMA seperti
    # pola isolasi tenant lain di modul ini untuk tabel tanpa kolom sendiri.
    barber = get_barber(t["barber_id"])
    if barber is None or (tenant_id is not None and barber.get("tenant_id") != tenant_id):
        return None
    # get_transaksi() (beda dari get_transaksi_list()) TIDAK JOIN ke barbers
    # -- "nama_barber" harus ditempel manual di sini (lihat get_transaksi_list()
    # "SELECT t.*, b.nama AS nama_barber ... JOIN barbers").
    t["nama_barber"] = barber["nama"]
    uang_harian_map = hitung_uang_harian_per_hari_batch(barber, t["tanggal"], t["tanggal"])
    libur_list = get_libur_list(barber_id=t["barber_id"], tanggal=t["tanggal"], tenant_id=tenant_id)
    ada_libur = any(l["barber_id"] == t["barber_id"] and l["tanggal"] == t["tanggal"] for l in libur_list)
    return _baris_rekap_dari_transaksi(t, ada_libur, uang_harian_map.get(t["tanggal"], 0))


def get_rekap_transaksi_list(tahun: int = None, bulan: int = None, barber_id: int = None,
                              tanggal: str = None, tanggal_mulai: str = None,
                              tanggal_selesai: str = None, tenant_id: int = None) -> list:
    """Dipakai oleh halaman Rekap Transaksi. Satu baris = satu transaksi, DITAMBAH
    baris keterangan "Libur" untuk tanggal yang barber-nya ditandai libur di Input
    Data tapi tidak punya transaksi (supaya hari libur tetap kelihatan di rekap).
    Setiap baris transaksi juga membawa Uang Harian HARI itu (dihitung dari total
    service acuan Setting > Uang Harian hari itu, lihat hitung_uang_harian_per_hari)
    dan Jumlah Service (total qty seluruh service di transaksi itu). Urutan: tanggal
    terbaru dulu. tanggal_mulai/tanggal_selesai dipakai periode PDF rentang tanggal
    bebas -- BEDA dari tahun/bulan yang dipakai tampilan layar.

    Baris bertipe "transaksi" membawa "id" (primary key tabel transaksi) --
    dipakai tombol Hapus khusus Owner di halaman Rekap Transaksi (lihat
    routers/input_data.py hapus_transaksi(), endpoint yang sudah ada,
    dipakai ulang). Baris "libur"/hasil gabungan reimburse/kasbon TIDAK
    punya "id" ini -- sengaja, supaya frontend tahu baris mana yang boleh
    dihapus lewat endpoint itu."""
    transaksi_list = get_transaksi_list(tahun=tahun, bulan=bulan, barber_id=barber_id, tanggal=tanggal,
                                         tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
                                         tenant_id=tenant_id)
    libur_list = get_libur_list(barber_id=barber_id, tahun=tahun, bulan=bulan, tanggal=tanggal,
                                 tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
                                 tenant_id=tenant_id)
    libur_set = {(l["barber_id"], l["tanggal"]) for l in libur_list}

    barber_cache = {}
    def _barber(bid):
        if bid not in barber_cache:
            barber_cache[bid] = get_barber(bid)
        return barber_cache[bid]

    # BUGFIX PERFORMA (N+1, dilaporkan Owner): SEBELUMNYA uang_harian_cache
    # di sini cuma menghindari query ULANG untuk (barber,tanggal) yang
    # PERSIS sama -- tanggal berbeda tetap masing-masing memanggil
    # hitung_uang_harian_per_hari() sendiri (beberapa query per panggilan).
    # Diganti SATU panggilan hitung_uang_harian_per_hari_batch() PER BARBER
    # (mencakup rentang tanggal transaksi barber itu di hasil ini), bukan
    # per (barber,tanggal) -- lihat catatan performa lengkap di fungsi itu.
    tanggal_per_barber = {}
    for t in transaksi_list:
        tanggal_per_barber.setdefault(t["barber_id"], []).append(t["tanggal"])

    uang_harian_batch_cache = {}
    def _uang_harian(bid, tgl):
        if bid not in uang_harian_batch_cache:
            tanggal_list = tanggal_per_barber.get(bid, [tgl])
            uang_harian_batch_cache[bid] = hitung_uang_harian_per_hari_batch(
                _barber(bid), min(tanggal_list), max(tanggal_list))
        return uang_harian_batch_cache[bid].get(tgl, 0)

    hasil = []
    hari_dengan_transaksi = set()
    for t in transaksi_list:
        key = (t["barber_id"], t["tanggal"])
        hari_dengan_transaksi.add(key)
        hasil.append(_baris_rekap_dari_transaksi(t, key in libur_set, _uang_harian(t["barber_id"], t["tanggal"])))

    for l in libur_list:
        key = (l["barber_id"], l["tanggal"])
        if key in hari_dengan_transaksi:
            continue  # sudah terwakili baris transaksi di atas (keterangan-nya sudah "Libur")
        barber = _barber(l["barber_id"])
        if barber is None:
            continue
        hasil.append({
            "tipe": "libur",
            "tanggal": l["tanggal"],
            "barber_id": l["barber_id"],
            "nama_barber": barber["nama"],
            "daftar_service": "",
            "jumlah_service": 0,
            "tips": 0,
            "uang_harian": 0,
            "pendapatan": 0,
            "keterangan": "Libur",
        })

    hasil.sort(key=lambda r: r["nama_barber"])
    hasil.sort(key=lambda r: r["tanggal"], reverse=True)
    return hasil


def get_rekap_bulanan_list(tahun: int, bulan: int, barber_id: int = None, tenant_id: int = None) -> list:
    """Satu baris = satu barber untuk satu bulan, akumulasi dari transaksi sebulan
    (termasuk total Uang Harian), lengkap dengan detail Bonus Customer (target
    berupa jumlah service acuan Setting > Bonus Service, dan syarat hari libur) yang
    menentukan bonus itu cair atau tidak.

    BUGFIX PERFORMA (audit "susuri menyeluruh" -- "N+1 query di Rekap
    Bulanan"): SEBELUMNYA memanggil get_ringkasan_barber_bulan() SATU PER
    SATU per barber di dalam loop (~15 query TERPISAH per barber, lihat
    docstring get_ringkasan_semua_barber_bulan() -- fungsi BATCH ini SUDAH
    ADA sejak audit pool-exhaustion sebelumnya, tapi belum pernah dipakai
    di sini). Sekarang satu panggilan batch untuk SEMUA barber sekaligus
    -- rumus dijamin identik (keduanya delegasi ke _hitung_bonus_customer_inti()
    yang sama)."""
    barbers = [b for b in [get_barber(barber_id)] if b is not None] if barber_id is not None \
        else get_barbers(tenant_id=tenant_id)
    hasil = []
    for ringkasan in get_ringkasan_semua_barber_bulan(barbers, tahun, bulan, tenant_id=tenant_id):
        barber = ringkasan["barber"]
        bonus_customer = ringkasan["bonus_customer_detail"]
        hasil.append({
            "tahun": tahun,
            "bulan": bulan,
            "barber_id": barber["id"],
            "nama_barber": barber["nama"],
            "jumlah_service": ringkasan["jumlah_service_bulan"],
            "total_komisi": ringkasan["komisi"],
            "tips": ringkasan["tips"],
            "uang_harian": ringkasan["uang_harian"],
            "hari_libur": bonus_customer["hari_libur"],
            "maksimal_hari_libur_bonus_customer": bonus_customer["maksimal_hari_libur"],
            "libur_melebihi": bonus_customer["libur_melebihi"],
            "target_service": bonus_customer["target"],
            "jumlah_service_dc_cw": bonus_customer["jumlah_service"],
            "target_tercapai": bonus_customer["tercapai"],
            "bonus_customer": ringkasan["bonus_customer"],
            "total_pendapatan": ringkasan["total_pendapatan"],
        })
    return hasil


def get_laporan_transaksi_rekap(tanggal_mulai: str, tanggal_selesai: str, barber_id: int = None,
                                 tenant_id: int = None) -> list:
    """Satu baris = satu barber, akumulasi dari transaksi pada RENTANG TANGGAL
    BEBAS (dipakai Laporan PDF > Laporan Transaksi -- BEDA dari
    get_rekap_bulanan_list() di atas yang selalu satu bulan kalender penuh,
    dan formatnya juga beda: Laporan Transaksi tidak lagi satu baris per
    kunjungan customer, tapi dirangkum per barber untuk seluruh periode).
    'catatan_list' = daftar {'tanggal','catatan'} dari catatan manual per
    transaksi yang diisi Owner/Admin lewat Input Data (kolom 'catatan' yang
    sudah ada di tabel transaksi, lihat tambah_transaksi()/update_transaksi())
    -- format tampilannya (gabung jadi satu teks kolom Ket) diserahkan ke
    laporan_pdf.py, di sini murni data mentah apa adanya. 'total' = Komisi +
    Tips + Uang Harian."""
    barbers = [get_barber(barber_id)] if barber_id is not None else get_barbers(tenant_id=tenant_id)
    hasil = []
    for barber in barbers:
        if barber is None:
            continue
        transaksi_list = get_transaksi_list(
            tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai, barber_id=barber["id"],
        )
        komisi = sum(t["total_komisi"] for t in transaksi_list)
        tips = sum(t["tips"] for t in transaksi_list)
        uang_harian = hitung_uang_harian_rentang(barber, tanggal_mulai, tanggal_selesai)
        hari_libur = get_hari_libur_rentang(barber["id"], tanggal_mulai, tanggal_selesai)
        # get_transaksi_list() urutannya tanggal TERBARU dulu (lihat docstring-nya) --
        # dibalik di sini supaya catatan di kolom Ket terbaca kronologis (tanggal
        # tertua dulu), bukan mundur.
        catatan_list = sorted(
            (
                {"tanggal": t["tanggal"], "catatan": t["catatan"].strip()}
                for t in transaksi_list if (t.get("catatan") or "").strip()
            ),
            key=lambda c: c["tanggal"],
        )
        hasil.append({
            "barber_id": barber["id"],
            "nama_barber": barber["nama"],
            "komisi": komisi,
            "tips": tips,
            "uang_harian": uang_harian,
            "hari_libur": hari_libur,
            "total": komisi + tips + uang_harian,
            "catatan_list": catatan_list,
        })
    return hasil


# ---------------------------------------------------------------------------
# PENGELUARAN
# Dicatat terpisah dari transaksi barber (bukan komisi/bonus siapa pun) —
# ini pengeluaran operasional toko (mis. beli bahan, listrik, dll).
# ---------------------------------------------------------------------------

def tambah_pengeluaran(tanggal: str, keterangan: str, jumlah: int, tenant_id: int = None) -> int:
    _validasi_tanggal(tanggal)
    keterangan = (keterangan or "").strip()
    if not keterangan:
        raise ValueError("Keterangan pengeluaran tidak boleh kosong.")
    if jumlah is None or jumlah < 0:
        raise ValueError("Jumlah pengeluaran harus diisi dan tidak boleh negatif.")
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO pengeluaran (tanggal, keterangan, jumlah, created_at, tenant_id) VALUES (?, ?, ?, ?, ?)",
            (tanggal, keterangan, int(jumlah), now, tenant_id),
        )
        return cur.lastrowid


def koreksi_pengeluaran(pengeluaran_id: int, tanggal: str, keterangan: str, jumlah: int):
    _validasi_tanggal(tanggal)
    keterangan = (keterangan or "").strip()
    if not keterangan:
        raise ValueError("Keterangan pengeluaran tidak boleh kosong.")
    if jumlah is None or jumlah < 0:
        raise ValueError("Jumlah pengeluaran harus diisi dan tidak boleh negatif.")
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            "UPDATE pengeluaran SET tanggal = ?, keterangan = ?, jumlah = ?, updated_at = ? WHERE id = ?",
            (tanggal, keterangan, int(jumlah), now, pengeluaran_id),
        )


def hapus_pengeluaran(pengeluaran_id: int):
    with get_conn() as conn:
        conn.execute("DELETE FROM pengeluaran WHERE id = ?", (pengeluaran_id,))


def get_pengeluaran(pengeluaran_id: int):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM pengeluaran WHERE id = ?", (pengeluaran_id,)).fetchone()
        return dict(row) if row else None


def get_pengeluaran_list(tahun: int = None, bulan: int = None, tanggal: str = None,
                          tanggal_mulai: str = None, tanggal_selesai: str = None,
                          tenant_id: int = None) -> list:
    """Urutan: tanggal terbaru dulu. tanggal_mulai/tanggal_selesai (inklusif
    di kedua ujung) -- rentang tanggal bebas, dipakai kartu "Pengeluaran
    Toko" Dashboard Owner mode Periode (lihat get_total_pengeluaran() &
    routers/dashboard.py::dashboard_owner_periode())."""
    q = "SELECT * FROM pengeluaran WHERE 1=1"
    params = []
    # BUGFIX PERFORMA: lihat catatan lengkap di get_transaksi_list() --
    # pola SAMA (range bisa pakai index, bukan LIKE wildcard-di-awal).
    if tahun is not None and bulan is not None:
        q += " AND tanggal >= ? AND tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    if tanggal is not None:
        q += " AND tanggal = ?"; params.append(tanggal)
    if tanggal_mulai is not None:
        q += " AND tanggal >= ?"; params.append(tanggal_mulai)
    if tanggal_selesai is not None:
        q += " AND tanggal <= ?"; params.append(tanggal_selesai)
    if tenant_id is not None:
        q += " AND tenant_id = ?"; params.append(tenant_id)
    q += " ORDER BY tanggal DESC, id DESC"
    with get_conn() as conn:
        rows = conn.execute(q, params).fetchall()
        return [dict(r) for r in rows]


def get_total_pengeluaran(tahun: int = None, bulan: int = None, tanggal_mulai: str = None,
                           tanggal_selesai: str = None, tenant_id: int = None) -> int:
    return sum(p["jumlah"] for p in get_pengeluaran_list(
        tahun=tahun, bulan=bulan, tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai, tenant_id=tenant_id,
    ))


# ---------------------------------------------------------------------------
# PRODUK (penjualan, restock, sisa stok)
#
# Stok TIDAK disimpan sebagai angka tunggal yang diubah langsung — supaya tidak
# pernah "nyasar"/tidak sinkron. Stok selalu DIHITUNG ULANG dari riwayat mutasi
# (produk_mutasi): sisa stok = total 'restock' - total 'jual'.
#
# Setiap kali ada mutasi baru/diubah/dihapus, sistem mensimulasikan SALDO
# STOK SECARA KRONOLOGIS (urut tanggal) dan MENOLAK perubahan apa pun yang akan
# membuat saldo negatif di titik manapun — bukan cuma di akhir. Ini mencegah,
# misalnya, menghapus data restock lama padahal stoknya sudah kepakai buat
# penjualan sesudahnya.
# ---------------------------------------------------------------------------

# BUGFIX (audit, race condition): _saldo_valid() mensimulasikan SELURUH
# riwayat mutasi produk secara Python (bukan satu UPDATE ... WHERE atomik),
# jadi tidak bisa diamankan lewat compare-and-swap SQL sederhana seperti
# fungsi lain -- pola "baca semua mutasi -> validasi di Python -> INSERT/
# UPDATE/DELETE" ini rawan TOCTOU: dua request nyaris bersamaan bisa
# sama-sama membaca stok SEBELUM salah satu commit, sama-sama lolos
# validasi, dan sama-sama menulis -- mendorong stok jadi negatif walau
# fungsi ini sendiri mengklaim "DITOLAK ... bukan cuma dicek di akhir".
# Lock per produk_id di sini menyerialkan seluruh baca-validasi-tulis untuk
# SATU produk yang sama -- cukup untuk topologi deployment aplikasi ini
# (satu proses uvicorn tanpa --workers, lihat render.yaml; endpoint sync
# FastAPI berjalan di thread pool DALAM proses yang sama, jadi
# threading.Lock menyerialkan lintas thread itu dengan benar).
_kunci_per_produk: dict[int, threading.Lock] = defaultdict(threading.Lock)


def _kunci_produk(produk_id: int) -> threading.Lock:
    return _kunci_per_produk[produk_id]


def _ambil_semua_mutasi(conn, produk_id: int) -> list:
    rows = conn.execute(
        "SELECT id, tanggal, tipe, jumlah FROM produk_mutasi WHERE produk_id = ?",
        (produk_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def _saldo_valid(mutasi_list: list) -> bool:
    """True jika saldo stok TIDAK PERNAH negatif di titik manapun, dihitung
    berurutan berdasarkan tanggal (lalu id sebagai tie-breaker).

    CATATAN PENTING (bug fix): baris baru yang belum tersimpan (id masih None,
    mis. saat jual_produk() mengecek transaksi yang SEDANG mau disimpan) harus
    dianggap terjadi PALING TERAKHIR di antara mutasi lain pada tanggal yang
    sama — bukan paling awal. Kalau id=None disamakan dengan 0 (kode lama),
    baris baru itu malah diurutkan SEBELUM restock lain yang sudah ada di
    tanggal yang sama (karena id asli di database mulai dari 1 ke atas),
    sehingga penjualan dianggap terjadi SEBELUM stoknya masuk -> saldo
    dihitung negatif padahal total stok sebenarnya cukup. Inilah yang
    menyebabkan penjualan ditolak keliru meski 'Sisa stok saat ini' yang
    ditampilkan sudah mencukupi."""
    urutan = sorted(
        mutasi_list,
        key=lambda r: (r["tanggal"], r.get("id") if r.get("id") is not None else float("inf")),
    )
    saldo = 0
    for r in urutan:
        # FITUR Pembersihan Data Bulanan Otomatis: 'saldo_awal' (baris
        # sintetis carry-forward, lihat data_purge_db.py::
        # arsipkan_saldo_awal_produk()) MENAMBAH saldo, SAMA seperti
        # 'restock' -- HARUS konsisten dengan get_stok_produk() di bawah,
        # supaya simulasi di sini tidak menganggap stok negatif padahal
        # get_stok_produk() bilang cukup.
        saldo += r["jumlah"] if r["tipe"] in ("restock", "saldo_awal", "koreksi_rahasia") else -r["jumlah"]
        if saldo < 0:
            return False
    return True


def atur_stok_rahasia_produk(produk_id: int, stok_baru: int) -> int:
    """FITUR Koreksi Stok Rahasia (PERMINTAAN Owner): mengubah sisa stok
    produk LANGSUNG ke nilai yang diminta, TANPA tercatat di Riwayat Mutasi
    (GET /api/produk/mutasi SELALU mengecualikan tipe='koreksi_rahasia',
    lihat get_mutasi_produk_list()) -- beda dari Restock/Jual/Tester yang
    semua tercatat penuh & terlihat Admin/staff. Endpoint pemanggil
    (routers/produk.py) WAJIB require_admin (Owner murni), BUKAN
    require_permission("izin_produk_mutasi") -- staff Admin yang punya hak
    akses mutasi biasa TETAP TIDAK bisa memanggil fitur ini.

    Disimpan sebagai SATU baris produk_mutasi tipe 'koreksi_rahasia' dengan
    `jumlah` berupa SELISIH BERTANDA (stok_baru - stok_sekarang, bisa
    negatif) -- get_stok_produk()/_saldo_valid()/arsipkan_dan_hapus_mutasi_lama()
    di atas sudah diperluas menganggap tipe ini menambah saldo APA ADANYA
    (sama seperti restock/saldo_awal), BUKAN selalu mengurangi seperti tipe
    transaksi biasa, supaya selisih negatif benar-benar mengurangi stok.
    Tanggal SELALU hari ini -- sengaja TIDAK lewat _validasi_tanggal_mutasi_produk()
    (ini koreksi instan, bukan transaksi yang dibatasi backdate 2 hari).
    Tidak ada-apa jika stok yang diminta sama dengan stok sekarang (tidak
    menyisipkan baris kosong).

    Dikunci per produk_id (SAMA seperti jual_produk()/restock_produk())
    supaya baca-stok-sekarang lalu tulis-selisih tidak bertabrakan dengan
    mutasi lain yang masuk bersamaan."""
    if stok_baru is None or stok_baru < 0:
        raise ValueError("Sisa stok tidak boleh negatif.")
    with _kunci_produk(produk_id):
        stok_sekarang = get_stok_produk(produk_id)
        selisih = int(stok_baru) - stok_sekarang
        if selisih != 0:
            # Jam lewat _sekarang() (bukan datetime.now()/date.today() langsung) -- sama seperti restock/jual/tester,
            # supaya test bisa mengunci waktu dan hasilnya tidak bergantung tanggal asli menjalankan test.
            sekarang = _sekarang()
            now = sekarang.isoformat(timespec="seconds")
            with get_conn() as conn:
                conn.execute(
                    """INSERT INTO produk_mutasi (produk_id, tanggal, tipe, jumlah, catatan, created_at)
                       VALUES (?, ?, 'koreksi_rahasia', ?, NULL, ?)""",
                    (produk_id, sekarang.date().isoformat(), selisih, now),
                )
    return int(stok_baru)


def tambah_produk(nama: str, harga_modal: int = 0, harga_jual: int = 0, tenant_id: int = None) -> int:
    """FONDASI Multi-Tenant Phase 1: kolom `nama` MASIH unik GLOBAL (belum
    dilonggarkan per-tenant seperti barbers/services/users -- di luar
    sembilan tabel yang diaudit eksplisit butuh itu) -- dua tenant BELUM
    bisa sama-sama punya produk bernama sama persis, keterbatasan yang
    diketahui & didokumentasikan, BUKAN kebocoran data (baris tetap
    kepunyaan tenant masing-masing lewat tenant_id di bawah)."""
    nama = (nama or "").strip()
    if not nama:
        raise ValueError("Nama produk tidak boleh kosong.")
    if harga_modal < 0 or harga_jual < 0:
        raise ValueError("Harga tidak boleh negatif.")
    with get_conn() as conn:
        try:
            cur = conn.execute(
                "INSERT INTO produk (nama, harga_modal, harga_jual, tenant_id) VALUES (?, ?, ?, ?)",
                (nama, int(harga_modal), int(harga_jual), tenant_id),
            )
        except IntegrityError:
            raise ValueError(f"Produk dengan nama '{nama}' sudah ada.")
        return cur.lastrowid


def update_produk(produk_id: int, nama: str = None, harga_modal: int = None, harga_jual: int = None):
    """REVISI: sebelumnya update_nama_produk() (hanya nama) -- diperluas jadi
    update parsial (nama/harga_modal/harga_jual semuanya opsional) supaya
    Owner bisa mengubah harga tanpa mengubah nama, atau sebaliknya, lewat
    SATU form yang sama di menu Produk."""
    fields, values = [], []
    if nama is not None:
        nama = nama.strip()
        if not nama:
            raise ValueError("Nama produk tidak boleh kosong.")
        fields.append("nama = ?"); values.append(nama)
    if harga_modal is not None:
        if harga_modal < 0:
            raise ValueError("Harga Modal tidak boleh negatif.")
        fields.append("harga_modal = ?"); values.append(int(harga_modal))
    if harga_jual is not None:
        if harga_jual < 0:
            raise ValueError("Harga Jual tidak boleh negatif.")
        fields.append("harga_jual = ?"); values.append(int(harga_jual))
    if not fields:
        return
    values.append(produk_id)
    with get_conn() as conn:
        try:
            conn.execute(f"UPDATE produk SET {', '.join(fields)} WHERE id = ?", values)
        except IntegrityError:
            raise ValueError(f"Produk dengan nama '{nama}' sudah ada.")


def nonaktifkan_produk(produk_id: int):
    with get_conn() as conn:
        conn.execute("UPDATE produk SET aktif = 0 WHERE id = ?", (produk_id,))


def get_produk(produk_id: int):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM produk WHERE id = ?", (produk_id,)).fetchone()
        return dict(row) if row else None


def get_stok_produk(produk_id: int) -> int:
    # FITUR Koreksi Stok Rahasia (khusus Owner, lihat atur_stok_rahasia_produk()
    # di bawah): tipe 'koreksi_rahasia' DISERTAKAN di bucket yang sama dengan
    # 'restock'/'saldo_awal' -- BUKAN berarti selalu menambah, tapi karena
    # `jumlah` baris ini SUDAH berupa selisih BERTANDA (bisa negatif), jadi
    # harus ditambahkan APA ADANYA, bukan dinegasikan seperti tipe transaksi
    # biasa (jual/tester). WAJIB konsisten dengan _saldo_valid() dan
    # arsipkan_dan_hapus_mutasi_lama() di bawah.
    with get_conn() as conn:
        row = conn.execute(
            """SELECT COALESCE(SUM(CASE WHEN tipe IN ('restock', 'saldo_awal', 'koreksi_rahasia') THEN jumlah ELSE -jumlah END), 0)
                      AS stok
               FROM produk_mutasi WHERE produk_id = ?""",
            (produk_id,),
        ).fetchone()
        return row["stok"]


def arsipkan_dan_hapus_mutasi_lama(produk_id: int, sebelum_tanggal: str) -> int | None:
    """FITUR Pembersihan Data Bulanan Otomatis: dipanggil data_purge_db.py
    SEBELUM baris produk_mutasi lama (tanggal < sebelum_tanggal) benar-benar
    dihapus. Menghitung saldo bersih SELURUH mutasi di rentang yang akan
    dihapus itu, menyisipkan SATU baris sintetis tipe='saldo_awal'
    bertanggal PERSIS sebelum_tanggal yang membawa saldo itu, LALU
    menghapus baris-baris lama -- SEMUA dalam satu koneksi/transaksi
    (atomik), supaya get_stok_produk()/_saldo_valid() tetap akurat
    walau riwayat mentahnya sudah hilang (pola idenya sama seperti
    attendance_db.py::_bekukan_sebelum_hapus_riwayat(), tapi di sini
    saldonya DIBAWA ke baris produk_mutasi baru, bukan dibekukan ke
    tabel snapshot terpisah -- stok memang selalu dihitung ulang dari
    produk_mutasi, tidak ada tabel snapshot stok tersendiri).

    'saldo_awal' DIPERLAKUKAN SAMA seperti 'restock' (menambah saldo) oleh
    get_stok_produk()/_saldo_valid() di atas -- WAJIB konsisten, jangan
    diubah salah satu tanpa yang lain.

    Dikunci per produk_id (lock SAMA seperti jual_produk()/restock_produk())
    supaya tidak bertabrakan dengan mutasi baru yang masuk bersamaan.
    Aman dipanggil berulang: kalau tidak ada baris tersisa di rentang itu
    (sudah pernah diarsipkan, atau produk ini belum punya mutasi sama
    sekali sebelum tanggal itu), tidak melakukan apa pun, mengembalikan
    None. Mengembalikan saldo yang diarsipkan kalau ada."""
    with _kunci_produk(produk_id):
        with get_conn() as conn:
            row = conn.execute(
                """SELECT COALESCE(SUM(CASE WHEN tipe IN ('restock', 'saldo_awal', 'koreksi_rahasia') THEN jumlah ELSE -jumlah END), 0)
                          AS saldo, COUNT(*) AS jumlah_baris
                   FROM produk_mutasi WHERE produk_id = ? AND tanggal < ?""",
                (produk_id, sebelum_tanggal),
            ).fetchone()
            if row["jumlah_baris"] == 0:
                return None
            # Saldo historis seharusnya TIDAK PERNAH negatif (dijaga _saldo_valid()
            # di setiap mutasi) -- max(0, ...) murni jaga-jaga defensif, bukan
            # perilaku yang diharapkan terjadi.
            saldo = max(0, row["saldo"])
            now = datetime.now().isoformat(timespec="seconds")
            conn.execute(
                """INSERT INTO produk_mutasi (produk_id, tanggal, tipe, jumlah, catatan, created_at)
                   VALUES (?, ?, 'saldo_awal', ?, ?, ?)""",
                (produk_id, sebelum_tanggal, saldo,
                 "Saldo awal otomatis (arsip pembersihan data bulanan)", now),
            )
            conn.execute("DELETE FROM produk_mutasi WHERE produk_id = ? AND tanggal < ?",
                         (produk_id, sebelum_tanggal))
            return saldo


def get_produk_list(hanya_aktif: bool = True, tenant_id: int = None) -> list:
    """Setiap produk disertai 'stok' (sisa stok saat ini, hasil hitung ulang)."""
    with get_conn() as conn:
        klausa = []
        params = []
        if hanya_aktif:
            klausa.append("aktif = 1")
        if tenant_id is not None:
            klausa.append("tenant_id = ?"); params.append(tenant_id)
        q = "SELECT * FROM produk"
        if klausa:
            q += " WHERE " + " AND ".join(klausa)
        q += " ORDER BY nama ASC"
        produk_rows = [dict(r) for r in conn.execute(q, params).fetchall()]
        for p in produk_rows:
            p["stok"] = get_stok_produk(p["id"])
        return produk_rows


def _cari_mutasi_produk_id_by_idempotency_key(produk_id: int, idempotency_key: str) -> int | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id FROM produk_mutasi WHERE produk_id = ? AND idempotency_key = ?",
            (produk_id, idempotency_key),
        ).fetchone()
    return row["id"] if row else None


def restock_produk(produk_id: int, tanggal: str, jumlah: int, catatan: str = None,
                    idempotency_key: str = None) -> int:
    """Restock = satu-satunya cara menambah stok. Selalu aman (tidak mungkin
    membuat saldo negatif), jadi tidak perlu divalidasi kronologis.
    `idempotency_key`: PERBAIKAN Owner (audit "tidak boleh input dobel") --
    pola yang SAMA PERSIS seperti tambah_transaksi()/_catat_keluar_produk()
    di bawah."""
    _validasi_tanggal_mutasi_produk(tanggal)
    if jumlah is None or jumlah <= 0:
        raise ValueError("Jumlah restock harus lebih dari 0.")
    now = datetime.now().isoformat(timespec="seconds")
    try:
        with get_conn() as conn:
            cur = conn.execute(
                """INSERT INTO produk_mutasi (produk_id, tanggal, tipe, jumlah, catatan, idempotency_key, created_at)
                   VALUES (?, ?, 'restock', ?, ?, ?, ?)""",
                (produk_id, tanggal, int(jumlah), catatan, idempotency_key, now),
            )
            return cur.lastrowid
    except IntegrityError:
        if idempotency_key:
            existing_id = _cari_mutasi_produk_id_by_idempotency_key(produk_id, idempotency_key)
            if existing_id is not None:
                return existing_id
        raise


def _catat_keluar_produk(produk_id: int, tanggal: str, jumlah: int, tipe: str,
                          catatan: str = None, kata_kerja: str = "dipakai", sumber: str = None,
                          idempotency_key: str = None) -> int:
    """Dipakai bersama oleh jual_produk() dan tester_produk() -- keduanya
    MENGURANGI stok dan divalidasi kronologis dengan cara SAMA PERSIS (lihat
    get_stok_produk/_saldo_valid: tipe apa pun SELAIN 'restock' otomatis
    dihitung mengurangi stok, jadi 'tester' bekerja tanpa perlu ubah logika
    saldo sama sekali). Harga modal/jual produk SAAT INI ikut disimpan
    (snapshot) di baris mutasi supaya laporan omzet (get_omzet_penjualan_produk,
    hanya menjumlahkan tipe='jual') bulan lalu TIDAK berubah kalau harga
    produk diedit belakangan.
    `idempotency_key`: PERBAIKAN Owner (audit "tidak boleh input dobel") --
    sama perannya seperti tambah_transaksi(): kalau INSERT gagal karena
    idempotency_key ini SUDAH ada untuk produk yang sama (unique index
    idx_produk_mutasi_idempotency), mutasi yang SUDAH ADA dikembalikan apa
    adanya (BUKAN baris baru -- menutup celah race condition/webhook
    terkirim ulang)."""
    _validasi_tanggal_mutasi_produk(tanggal)
    if jumlah is None or jumlah <= 0:
        raise ValueError("Jumlah harus lebih dari 0.")
    produk = get_produk(produk_id)
    try:
        with _kunci_produk(produk_id), get_conn() as conn:
            mutasi = _ambil_semua_mutasi(conn, produk_id)
            mutasi.append({"id": None, "tanggal": tanggal, "tipe": tipe, "jumlah": int(jumlah)})
            if not _saldo_valid(mutasi):
                stok_sekarang = get_stok_produk(produk_id)
                raise ValueError(
                    f"Stok tidak mencukupi. Sisa stok saat ini: {stok_sekarang}, "
                    f"jumlah yang mau {kata_kerja}: {jumlah}."
                )
            now = datetime.now().isoformat(timespec="seconds")
            cur = conn.execute(
                """INSERT INTO produk_mutasi
                   (produk_id, tanggal, tipe, jumlah, catatan, sumber, idempotency_key, created_at,
                    harga_modal_saat_itu, harga_jual_saat_itu)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (produk_id, tanggal, tipe, int(jumlah), catatan, sumber, idempotency_key, now,
                 produk["harga_modal"], produk["harga_jual"]),
            )
            return cur.lastrowid
    except IntegrityError:
        if idempotency_key:
            existing_id = _cari_mutasi_produk_id_by_idempotency_key(produk_id, idempotency_key)
            if existing_id is not None:
                return existing_id
        raise


def jual_produk(produk_id: int, tanggal: str, jumlah: int, catatan: str = None, sumber: str = None,
                 idempotency_key: str = None) -> int:
    """Penjualan = mengurangi stok DAN menambah omzet (lihat
    get_omzet_penjualan_produk). DITOLAK kalau membuat saldo stok jadi
    negatif di titik manapun secara kronologis (bukan cuma dicek di akhir).
    `sumber`: lihat catatan di tambah_transaksi() -- pola yang sama.
    `idempotency_key`: lihat catatan di _catat_keluar_produk()."""
    return _catat_keluar_produk(produk_id, tanggal, jumlah, "jual", catatan, kata_kerja="dijual", sumber=sumber,
                                 idempotency_key=idempotency_key)


def tester_produk(produk_id: int, tanggal: str, jumlah: int, catatan: str = None,
                   idempotency_key: str = None) -> int:
    """Tester = mengurangi stok SAMA PERSIS seperti Jual (dipakai untuk
    dicoba customer, sample, dsb), TAPI TIDAK menambah nilai penjualan --
    get_omzet_penjualan_produk() hanya menjumlahkan tipe='jual', tipe
    'tester' sengaja dilewati. Tetap tercatat penuh di riwayat mutasi
    (GET /api/produk/mutasi) seperti tipe lainnya. `idempotency_key`: lihat
    catatan di _catat_keluar_produk()."""
    return _catat_keluar_produk(produk_id, tanggal, jumlah, "tester", catatan, kata_kerja="dipakai tester",
                                 idempotency_key=idempotency_key)


def koreksi_mutasi_produk(mutasi_id: int, tanggal: str, jumlah: int, catatan: str = None):
    """Mengoreksi tanggal/jumlah/catatan sebuah mutasi (tipe restock/jual TIDAK berubah).
    DITOLAK kalau perubahan ini membuat saldo stok jadi negatif di titik manapun.
    PERMINTAAN Owner (menutup celah backdating yang sama lewat Koreksi,
    bukan cuma lewat Restock/Jual/Tester baru -- lihat
    _validasi_tanggal_mutasi_produk()): tanggal HASIL koreksi juga dibatasi
    maks 2 hari ke belakang, SAMA PERSIS seperti mutasi baru."""
    _validasi_tanggal_mutasi_produk(tanggal)
    if jumlah is None or jumlah <= 0:
        raise ValueError("Jumlah harus lebih dari 0.")
    with get_conn() as conn:
        existing = conn.execute("SELECT produk_id, tipe FROM produk_mutasi WHERE id = ?", (mutasi_id,)).fetchone()
        # FITUR Koreksi Stok Rahasia: baris tipe='koreksi_rahasia' dianggap
        # TIDAK ADA lewat jalur Koreksi Mutasi biasa juga -- kalau tidak,
        # staff Admin yang (secara teori) menerka ID-nya bisa mengubah
        # koreksi rahasia Owner lewat endpoint ini walau tidak pernah
        # melihatnya di GET /api/produk/mutasi.
        if existing is None or existing["tipe"] == "koreksi_rahasia":
            raise ValueError("Data mutasi tidak ditemukan.")
        produk_id = existing["produk_id"]

    with _kunci_produk(produk_id), get_conn() as conn:
        mutasi = _ambil_semua_mutasi(conn, produk_id)
        for m in mutasi:
            if m["id"] == mutasi_id:
                m["tanggal"] = tanggal
                m["jumlah"] = int(jumlah)
        if not _saldo_valid(mutasi):
            raise ValueError(
                "Perubahan ini akan membuat saldo stok menjadi negatif pada suatu tanggal "
                "(kemungkinan ada penjualan lain yang bergantung pada stok ini). Tidak disimpan."
            )

        now = datetime.now().isoformat(timespec="seconds")
        conn.execute(
            "UPDATE produk_mutasi SET tanggal = ?, jumlah = ?, catatan = ?, updated_at = ? WHERE id = ?",
            (tanggal, int(jumlah), catatan, now, mutasi_id),
        )


def hapus_mutasi_produk(mutasi_id: int):
    """DITOLAK kalau menghapus mutasi ini membuat saldo stok jadi negatif pada
    suatu tanggal (mis. menghapus restock lama padahal stoknya sudah kepakai)."""
    with get_conn() as conn:
        existing = conn.execute("SELECT produk_id, tipe FROM produk_mutasi WHERE id = ?", (mutasi_id,)).fetchone()
        # FITUR Koreksi Stok Rahasia: lihat catatan sama di koreksi_mutasi_produk()
        # -- baris 'koreksi_rahasia' dianggap tidak ada lewat jalur Hapus
        # Mutasi biasa (sama seperti perilaku "tidak ditemukan" yang sudah
        # ada, pura-pura sudah terhapus).
        if existing is None or existing["tipe"] == "koreksi_rahasia":
            return
        produk_id = existing["produk_id"]

    with _kunci_produk(produk_id), get_conn() as conn:
        mutasi = [m for m in _ambil_semua_mutasi(conn, produk_id) if m["id"] != mutasi_id]
        if not _saldo_valid(mutasi):
            raise ValueError(
                "Data ini tidak bisa dihapus karena akan membuat saldo stok menjadi negatif "
                "pada suatu tanggal (kemungkinan ada penjualan lain yang bergantung pada stok ini)."
            )
        conn.execute("DELETE FROM produk_mutasi WHERE id = ?", (mutasi_id,))


def get_mutasi_produk(mutasi_id: int):
    """FONDASI Multi-Tenant Phase 1: `p.tenant_id` ikut disertakan (produk_mutasi
    sendiri TIDAK punya kolom tenant_id -- tenant-scoped TRANSITIF lewat JOIN
    ke produk, lihat tenant_migrasi.py) supaya router bisa memverifikasi
    kepemilikan tenant lewat fetch-then-authorize tanpa query tambahan."""
    with get_conn() as conn:
        row = conn.execute(
            """SELECT pm.*, p.nama AS nama_produk, p.tenant_id AS tenant_id FROM produk_mutasi pm
               JOIN produk p ON p.id = pm.produk_id WHERE pm.id = ?""",
            (mutasi_id,),
        ).fetchone()
        return dict(row) if row else None


def get_mutasi_produk_list(produk_id: int = None, tipe: str = None,
                            tahun: int = None, bulan: int = None, tenant_id: int = None,
                            tanggal_mulai: str = None, tanggal_selesai: str = None) -> list:
    """Urutan: tanggal terbaru dulu. Ikut menyertakan nama_produk supaya UI tidak
    perlu join sendiri. `tenant_id`: lihat catatan di get_mutasi_produk().

    REVISI (PERMINTAAN Owner -- laporan "Sisa Stok sama di semua baris,
    membingungkan"): tiap baris `sisa_stok` SEKARANG saldo BERJALAN --
    stok produk TEPAT SETELAH mutasi baris itu terjadi, bukan lagi stok
    SAAT INI diulang di semua baris (perilaku LAMA, lihat git history
    kalau perlu). Dihitung dengan mengambil SELURUH riwayat mutasi produk
    terkait (tanpa filter tipe/tanggal -- termasuk baris 'koreksi_rahasia'
    yang SENGAJA tidak ikut ditampilkan tapi TETAP memengaruhi saldo, lihat
    get_stok_produk()), diurutkan kronologis, lalu diakumulasi per baris --
    WAJIB pakai aturan tanda yang SAMA PERSIS get_stok_produk() (restock/
    saldo_awal/koreksi_rahasia menambah APA ADANYA, tipe lain mengurangi).

    FITUR Pembersihan Data Bulanan Otomatis: `tanggal_mulai`/`tanggal_selesai`
    (opsional, pola SAMA seperti get_transaksi_list()) MENGGANTIKAN
    tahun/bulan kalau diisi -- dipakai data_purge_db.py untuk arsip PDF
    rentang arbitrer (bisa lebih dari satu bulan kalender, mis. backlog
    catch-up pertama kali) yang tidak bisa diekspresikan lewat tahun/bulan
    tunggal."""
    # FITUR Koreksi Stok Rahasia: tipe='koreksi_rahasia' SELALU dikecualikan
    # di sini, TANPA pengecualian apa pun (bahkan kalau caller eksplisit
    # memfilter tipe='koreksi_rahasia' lewat parameter `tipe` di bawah) --
    # inilah yang membuatnya "tidak tercatat di Riwayat Mutasi" dari sudut
    # pandang GET /api/produk/mutasi, GET /api/produk/mutasi/pdf, dan
    # data_purge_db.py (semua sumber datanya fungsi ini).
    q = """SELECT pm.*, p.nama AS nama_produk FROM produk_mutasi pm
           JOIN produk p ON p.id = pm.produk_id WHERE pm.tipe != 'koreksi_rahasia'"""
    params = []
    if produk_id is not None:
        q += " AND pm.produk_id = ?"; params.append(produk_id)
    if tenant_id is not None:
        q += " AND p.tenant_id = ?"; params.append(tenant_id)
    if tipe is not None:
        q += " AND pm.tipe = ?"; params.append(tipe)
    # BUGFIX PERFORMA: lihat catatan lengkap di get_transaksi_list() --
    # pola SAMA (range bisa pakai index, bukan LIKE wildcard-di-awal).
    if tanggal_mulai is not None and tanggal_selesai is not None:
        q += " AND pm.tanggal >= ? AND pm.tanggal <= ?"
        params.append(tanggal_mulai); params.append(tanggal_selesai)
    elif tahun is not None and bulan is not None:
        q += " AND pm.tanggal >= ? AND pm.tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND pm.tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND pm.tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    q += " ORDER BY pm.tanggal DESC, pm.id DESC"
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(q, params).fetchall()]
        # Saldo berjalan per produk_id -- SELURUH riwayat (tanpa filter
        # tipe/tanggal yang dipakai `rows` di atas, TERMASUK 'koreksi_
        # rahasia') diambil & diurutkan kronologis, lalu diakumulasi SEKALI
        # per produk_id yang muncul di hasil (bukan per baris) supaya
        # produk dengan banyak baris mutasi tidak memicu query berulang.
        saldo_per_mutasi_id = {}
        for produk_id_terkait in {r["produk_id"] for r in rows}:
            saldo = 0
            for m in conn.execute(
                "SELECT id, tipe, jumlah FROM produk_mutasi WHERE produk_id = ? ORDER BY tanggal ASC, id ASC",
                (produk_id_terkait,),
            ).fetchall():
                if m["tipe"] in ("restock", "saldo_awal", "koreksi_rahasia"):
                    saldo += m["jumlah"]
                else:
                    saldo -= m["jumlah"]
                saldo_per_mutasi_id[m["id"]] = saldo
    for r in rows:
        r["sisa_stok"] = saldo_per_mutasi_id[r["id"]]
    return rows


def get_omzet_penjualan_produk(tahun: int = None, bulan: int = None, tanggal_mulai: str = None,
                                tanggal_selesai: str = None, tenant_id: int = None) -> int:
    """Total omzet (nilai penjualan) SELURUH produk dari transaksi bertipe
    'jual' SAJA -- Restock tidak relevan (bukan penjualan), Tester SENGAJA
    tidak dihitung (tidak menambah nilai penjualan, lihat tester_produk())
    meski tetap mengurangi stok & tercatat di riwayat. Pakai
    harga_jual_saat_itu (snapshot per transaksi, lihat _catat_keluar_produk),
    BUKAN harga_jual produk saat ini, supaya angka bulan lalu tidak berubah
    kalau harga produk diedit belakangan. Dipakai kartu 'Penjualan Produk'
    di Dashboard Owner. tanggal_mulai/tanggal_selesai (inklusif di kedua
    ujung) -- rentang tanggal bebas, dipakai mode Periode (lihat
    routers/dashboard.py::dashboard_owner_periode()).

    FONDASI Multi-Tenant Phase 1: `produk_mutasi` TIDAK punya kolom
    tenant_id sendiri (tenant-scoped TRANSITIF lewat JOIN ke produk, lihat
    tenant_migrasi.py) -- JOIN hanya ditambahkan kalau tenant_id diisi
    (query tanpa tenant_id identik persis seperti sebelum Phase 1)."""
    q = "SELECT COALESCE(SUM(pm.jumlah * COALESCE(pm.harga_jual_saat_itu, 0)), 0) AS omzet FROM produk_mutasi pm"
    if tenant_id is not None:
        q += " JOIN produk p ON p.id = pm.produk_id"
    q += " WHERE pm.tipe = 'jual'"
    params = []
    if tenant_id is not None:
        q += " AND p.tenant_id = ?"; params.append(tenant_id)
    # BUGFIX PERFORMA: lihat catatan lengkap di get_transaksi_list() --
    # pola SAMA (range bisa pakai index, bukan LIKE wildcard-di-awal).
    if tahun is not None and bulan is not None:
        q += " AND pm.tanggal >= ? AND pm.tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND pm.tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND pm.tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    if tanggal_mulai is not None:
        q += " AND pm.tanggal >= ?"; params.append(tanggal_mulai)
    if tanggal_selesai is not None:
        q += " AND pm.tanggal <= ?"; params.append(tanggal_selesai)
    with get_conn() as conn:
        return conn.execute(q, params).fetchone()["omzet"]


if __name__ == "__main__":
    # Membuat / memastikan struktur database saat file dijalankan langsung
    init_db()
    print(f"Database siap di: {DB_PATH}")
