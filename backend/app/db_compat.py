"""
db_compat.py — Lapisan kompatibilitas SQLite <-> PostgreSQL
=============================================================================
Dialek database aktif ditentukan SEKALI saat modul ini pertama kali diimpor,
dari environment variable DATABASE_URL:
- KOSONG/tidak diisi -> SQLite. Modul ini praktis tidak melakukan apa-apa
  (IS_POSTGRES=False, IntegrityError=sqlite3.IntegrityError) -- get_conn() di
  database.py/auth_db.py tetap 100% jalur SQLite asli, byte-identik dengan
  sebelum file ini ada. psycopg2 TIDAK PERNAH diimpor sama sekali di jalur ini,
  jadi tidak perlu terpasang untuk menjalankan aplikasi secara lokal/SQLite.
- Diisi (connection string PostgreSQL -- provider APAPUN, generik, tidak
  terikat satu provider tertentu) -> IS_POSTGRES=True. get_conn()
  di sini dipakai (didelegasikan dari database.py/auth_db.py) lewat connection
  pool (psycopg2 ThreadedConnectionPool) + wrapper cursor yang menerjemahkan
  placeholder '?' -> '%s' dan meng-emulasi `cursor.lastrowid` (lewat otomatis
  menambahkan "RETURNING id" pada setiap statement INSERT tanpa RETURNING
  eksplisit -- SELURUH tabel di postgres_schema.py memakai kolom 'id' sebagai
  primary key, jadi ini berlaku universal) -- supaya seluruh call-site yang
  sudah ada di database.py/auth_db.py/dst TIDAK PERLU tahu dialek mana yang
  sedang aktif ataupun diubah satu baris pun.

BUKAN cakupan modul ini: beberapa query yang sintaksnya BERBEDA total antar
dialek (strftime(), PRAGMA table_info, COLLATE NOCASE, LIKE case-sensitivity)
tidak bisa diterjemahkan otomatis lewat regex placeholder saja -- itu ditulis
ulang langsung di file pemanggilnya masing-masing (lihat README bagian
Migrasi PostgreSQL untuk daftar lengkap lokasinya).
"""

import os
import re
import sqlite3
import threading
from contextlib import contextmanager

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
IS_POSTGRES = bool(DATABASE_URL)

if IS_POSTGRES:
    import psycopg2
    import psycopg2.extras
    import psycopg2.pool

    IntegrityError = psycopg2.IntegrityError
else:
    IntegrityError = sqlite3.IntegrityError


_pool = None


def _get_pool():
    """HOTFIX (produksi macet total di "Memuat aplikasi..." -- SEMUA endpoint
    yang menyentuh database, termasuk GET /api/tenant/branding yang PALING
    PERTAMA dipanggil saat aplikasi boot, tidak pernah membalas SAMA SEKALI,
    bukan error, benar-benar menggantung): pool ini SEBELUMNYA dibuat TANPA
    connect_timeout maupun TCP keepalive apa pun. psycopg2.connect() (dipakai
    ThreadedConnectionPool di bawah permukaan setiap kali pool perlu koneksi
    FISIK baru -- pool KOSONG atau koneksi lama di dalamnya sudah mati diam-
    diam di sisi server) TIDAK PUNYA batas waktu bawaan -- kalau server
    Postgres tidak membalas SAMA SEKALI (paket jaringan hilang, server sedang
    bermasalah, dst), panggilan itu bisa menggantung SANGAT LAMA (menit,
    bergantung timeout TCP level OS) TANPA exception apa pun -- request HTTP
    yang memicunya (dan SELURUH proses boot frontend yang menunggu balasan
    itu) ikut menggantung selamanya, BUKAN gagal dengan pesan error yang bisa
    ditangani (lihat tenant_guard.js -- SUDAH ADA penanganan kalau fetch
    gagal/error, tapi tidak ada gunanya kalau fetch-nya tidak pernah selesai
    sama sekali).

    connect_timeout (detik) membuat percobaan KONEKSI BARU gagal cepat
    dengan error yang jelas alih-alih menggantung tanpa batas. keepalives_*
    membuat OS mendeteksi peer yang mati diam-diam pada koneksi yang SUDAH
    ada (mis. tersimpan idle di pool, load balancer/NAT memutusnya tanpa
    FIN yang benar) dalam waktu terbatas (idle 30 detik + 3x interval 10
    detik = maksimal ~60 detik) alih-alih menggantung tanpa batas saat
    dipakai ulang.

    KOREKSI (migrasi ke Neon): statement_timeout per-query SEBELUMNYA
    dikirim lewat parameter koneksi `options="-c statement_timeout=..."`
    (startup parameter) -- pooler Neon (PgBouncer) MENOLAK startup
    parameter ini mentah-mentah (psycopg2.OperationalError: "unsupported
    startup parameter in options: statement_timeout", lihat
    https://neon.com/docs/connect/connection-errors#unsupported-startup-parameter),
    bikin SETIAP koneksi baru gagal total lewat endpoint pooled Neon.
    DIHAPUS dari sini -- gantinya statement_timeout diatur SEKALI secara
    permanen di sisi server lewat `ALTER ROLE ... SET statement_timeout`
    (dijalankan manual sekali di Neon SQL Editor, lihat README bagian
    Migrasi Neon) supaya otomatis berlaku untuk SETIAP koneksi baru role
    itu tanpa perlu parameter apa pun saat connect -- aman dipakai lewat
    pooled ATAU direct endpoint, dan TIDAK bergantung pada perilaku
    transaction-pooling PgBouncer terhadap SET per-sesi."""
    # BUGFIX "connection pool exhausted": default lama (10) terlalu kecil
    # untuk satu kali page load Owner Dashboard -- diaudit langsung dari log
    # produksi, SATU page load menembakkan 12+ request yang menyentuh
    # database hampir bersamaan (foto galeri, hero image, booking, grafik
    # harian/bulanan, dst). Ditambah kemungkinan cold-start Neon (compute
    # auto-suspend saat idle, request pertama setelah idle bisa makan
    # puluhan detik) -- selama jendela lambat itu, koneksi yang sedang
    # menunggu balasan Neon TETAP terhitung "dipakai", jadi request lain
    # yang datang bersamaan gampang kehabisan slot pool. Nilai baru (20)
    # bukan solusi tunggal (batas koneksi Neon di sisi server sendiri tetap
    # berlaku, lihat README), tapi memberi headroom yang jauh lebih realistis
    # untuk pola trafik sekarang -- tetap bisa dioverride lewat env var
    # PG_POOL_MAX kalau perlu disetel lebih presisi per rencana Neon yang
    # dipakai.
    global _pool
    if _pool is None:
        minconn = int(os.environ.get("PG_POOL_MIN", "1"))
        maxconn = int(os.environ.get("PG_POOL_MAX", "20"))
        connect_timeout = int(os.environ.get("PG_CONNECT_TIMEOUT", "10"))
        _pool = psycopg2.pool.ThreadedConnectionPool(
            minconn, maxconn, dsn=DATABASE_URL,
            connect_timeout=connect_timeout,
            keepalives=1, keepalives_idle=30, keepalives_interval=10, keepalives_count=3,
        )
    return _pool


# Ganti '?' -> '%s' di LUAR string literal SQL (diapit kutip satu, termasuk
# kutip satu yang di-escape lewat '' ganda) -- supaya kalau suatu saat ada
# literal '?' di dalam teks SQL, tidak ikut tertukar jadi placeholder.
#
# BUGFIX PRODUKSI (deploy PR #471/#479 gagal total -- "IndexError: tuple
# index out of range" di postgres_schema.create_all()): regex ini SEBELUMNYA
# hanya melindungi string literal berkutip SATU ('...'), BUKAN berkutip DUA
# ("..."). Komentar SQL "-- BUGFIX PERFORMA \"Sudah Booking?\" ..." di
# postgres_schema.py (ditambahkan PR #471) punya '?' di dalam kutip dua --
# ikut tertukar jadi placeholder "%s" palsu oleh _translate(), lalu psycopg2
# gagal (params selalu tuple kosong utk statement DDL polos, tidak ada nilai
# utk mengisi placeholder itu). Kutip dua ikut dilindungi di sini supaya
# SELURUH teks (termasuk komentar) aman dari '?' literal apa pun -- bukan
# cuma menambal satu komentar yang sudah ketahuan, karena komentar SQL baru
# dengan pola sama (kutip dua + '?') bisa muncul lagi kapan saja.
_TOKEN_RE = re.compile(r"'(?:[^']|'')*'|\"(?:[^\"]|\"\")*\"|\?")
_INSERT_RE = re.compile(r"^\s*INSERT\b", re.IGNORECASE)
_RETURNING_RE = re.compile(r"\bRETURNING\b", re.IGNORECASE)


def _translate(query: str) -> str:
    return _TOKEN_RE.sub(lambda m: "%s" if m.group(0) == "?" else m.group(0), query)


class _PGCursor:
    """Menyediakan `.lastrowid` (tidak ada secara native di psycopg2) supaya
    seluruh call-site `cur = conn.execute(...); x = cur.lastrowid` yang sudah
    ada tetap berfungsi tanpa perubahan."""

    __slots__ = ("_cur", "lastrowid")

    def __init__(self, cur):
        self._cur = cur
        self.lastrowid = None

    def execute(self, query, params=()):
        is_insert = bool(_INSERT_RE.match(query)) and not _RETURNING_RE.search(query)
        # "RETURNING *" (bukan "RETURNING id") -- beberapa tabel (settings,
        # sync_meta) pakai 'key' sebagai primary key, tidak punya kolom 'id'
        # sama sekali, jadi "RETURNING id" akan gagal UndefinedColumn untuk
        # tabel itu. Ambil 'id' dari hasil HANYA kalau kolom itu memang ada.
        sql = _translate(query) + (" RETURNING *" if is_insert else "")
        self._cur.execute(sql, params)
        self.lastrowid = None
        if is_insert:
            # Statement macam "ON CONFLICT DO NOTHING" yang kena konflik (batal
            # menyisipkan baris apa pun) tidak menghasilkan baris RETURNING --
            # lastrowid tetap None, sama seperti tidak ada baris yang dibaca.
            row = self._cur.fetchone()
            if row is not None:
                self.lastrowid = row.get("id")
        return self

    def executemany(self, query, seq_of_params):
        self._cur.executemany(_translate(query), seq_of_params)
        return self

    def __getattr__(self, name):
        return getattr(self._cur, name)


_READ_RE = re.compile(r"^\s*SELECT\b", re.IGNORECASE)


class _PGConn:
    # `dirty`: True kalau SEJAK commit/rollback terakhir ada statement yang
    # BUKAN SELECT murni (atau cursor mentah diminta, yang tidak bisa
    # dipantau) -- dipakai get_conn() mode reuse_conn() di bawah untuk
    # memutuskan apakah blok bersarang perlu COMMIT atau cukup dilewati.
    __slots__ = ("_conn", "dirty")

    def __init__(self, conn):
        self._conn = conn
        self.dirty = False

    def execute(self, query, params=()):
        if not _READ_RE.match(query):
            self.dirty = True
        return _PGCursor(self._conn.cursor()).execute(query, params)

    def executemany(self, query, seq_of_params):
        self.dirty = True
        return _PGCursor(self._conn.cursor()).executemany(query, seq_of_params)

    def cursor(self):
        self.dirty = True
        return _PGCursor(self._conn.cursor())

    def __getattr__(self, name):
        return getattr(self._conn, name)


# BUGFIX (migrasi Neon): koneksi yang DIAM LAMA di dalam pool jadi basi di
# sisi server TANPA client tahu, kalau Neon meng-auto-suspend compute-nya
# karena idle (~5 menit -- batas waktu ini TERPISAH TOTAL dari "tidur"
# Render, bisa saja Render tetap menyala tapi Neon sudah suspend sendiri
# karena tidak ada query sama sekali dalam jendela itu). psycopg2 TIDAK
# mendeteksi socket yang mati di sisi server tanpa round-trip -- query
# PERTAMA lewat koneksi basi itu gagal "SSL connection has been closed
# unexpectedly" (OperationalError) atau "connection already closed"
# (InterfaceError), BUKAN auto-reconnect, dan merusak request pemanggilnya
# (ditemukan lewat 500 Internal Server Error nyata di produksi, bukan
# dugaan -- lihat log Render saat cron absensi mencoba endpoint /api/health
# setelah Neon sempat idle).
_MAKSIMAL_PERCOBAAN_KONEKSI = 5


def _ambil_koneksi_valid(pool):
    """Validasi SEKALI (`SELECT 1`, murah) SEBELUM koneksi diserahkan ke
    pemanggil -- koneksi yang ternyata basi DIBUANG TOTAL dari pool
    (`close=True`, BUKAN dikembalikan supaya tidak terus-menerus dicoba
    ulang oleh request lain) lalu diganti yang baru. Diulang beberapa kali
    (bukan sekali) karena MUNGKIN seluruh koneksi yang sedang nganggur di
    pool sama-sama basi bersamaan (semuanya idle lewat jendela auto-suspend
    Neon yang sama) -- percobaan TERAKHIR sengaja TIDAK menangkap error lagi
    supaya kegagalan Neon yang SUNGGUHAN (bukan cuma koneksi basi) tetap
    terlihat jelas sebagai error asli, bukan diam-diam ditelan."""
    for _ in range(_MAKSIMAL_PERCOBAAN_KONEKSI - 1):
        raw = pool.getconn()
        try:
            with raw.cursor() as cur:
                cur.execute("SELECT 1")
            return raw
        except (psycopg2.OperationalError, psycopg2.InterfaceError):
            pool.putconn(raw, close=True)
    raw = pool.getconn()
    with raw.cursor() as cur:
        cur.execute("SELECT 1")
    return raw


# BUGFIX PERFORMA (Dashboard Barber terasa lambat, 7-8 detik walau server
# hangat -- diukur dari log Render): SETIAP get_conn() = ambil koneksi dari
# pool + `SELECT 1` validasi (lihat _ambil_koneksi_valid) + query asli +
# COMMIT = 3 round-trip ke Neon bahkan untuk satu SELECT sederhana.
# get_ringkasan_barber_bulan() memanggil get_conn() PULUHAN kali (tiap
# helper/setting buka koneksi sendiri) -> ratusan round-trip per request.
# reuse_conn() di bawah membuat SEMUA get_conn() di dalam bloknya (pada
# thread yang sama) memakai SATU koneksi yang sama: validasi `SELECT 1` &
# checkout pool hanya SEKALI, dan blok bersarang yang cuma membaca TIDAK
# lagi mengirim COMMIT. Semantik commit/rollback per blok TETAP sama dengan
# sebelumnya: blok bersarang yang menulis (dirty) langsung COMMIT di
# akhirnya, blok yang melempar exception langsung ROLLBACK -- jadi tidak
# ada perubahan perilaku data, hanya jumlah round-trip yang turun.
_reuse = threading.local()


@contextmanager
def get_conn():
    kept = getattr(_reuse, "conn", None)
    if kept is not None:
        # Di dalam reuse_conn() pada thread ini: pakai koneksi yang sama.
        try:
            yield kept
        except Exception:
            kept._conn.rollback()
            kept.dirty = False
            raise
        if kept.dirty:
            kept._conn.commit()
            kept.dirty = False
        return
    pool = _get_pool()
    raw = _ambil_koneksi_valid(pool)
    raw.cursor_factory = psycopg2.extras.RealDictCursor
    try:
        yield _PGConn(raw)
        raw.commit()
    except Exception:
        raw.rollback()
        raise
    finally:
        pool.putconn(raw)


@contextmanager
def reuse_conn():
    """Semua get_conn() di dalam blok ini (thread yang sama) berbagi SATU
    koneksi. No-op di SQLite (tidak ada biaya round-trip di sana) dan kalau
    sudah berada di dalam reuse_conn() lain (bersarang)."""
    if not IS_POSTGRES or getattr(_reuse, "conn", None) is not None:
        yield
        return
    pool = _get_pool()
    raw = _ambil_koneksi_valid(pool)
    raw.cursor_factory = psycopg2.extras.RealDictCursor
    _reuse.conn = _PGConn(raw)
    try:
        yield
        raw.commit()
    except Exception:
        raw.rollback()
        raise
    finally:
        _reuse.conn = None
        pool.putconn(raw)
