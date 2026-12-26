"""
test_optimasi_dashboard_koneksi.py — OPTIMASI PERFORMA Dashboard Barber
======================================================================
Diukur dari log Render + Postgres nyata: /api/dashboard/barber lambat (7-8 dtk)
karena (1) tiap get_conn() = checkout pool + `SELECT 1` validasi + query +
COMMIT (3 round-trip ke Neon) dan ringkasan memanggilnya puluhan kali, dan
(2) persentase_komisi dibaca ulang untuk SETIAP item service (N+1, 36x).

Yang diverifikasi:
A. db_compat.reuse_conn(): semua get_conn() di dalam blok (thread yang sama)
   berbagi SATU koneksi (validasi + checkout sekali), blok bersarang yang cuma
   membaca TIDAK COMMIT, blok yang menulis tetap COMMIT langsung, blok yang
   melempar exception tetap ROLLBACK -- semantik commit/rollback per blok sama
   dengan sebelumnya, hanya round-trip yang berkurang. No-op di SQLite.
B. persentase_komisi dibaca SEKALI per tenant per batch di
   _lengkapi_transaksi_batch() (bukan per item), nilai komisi TIDAK berubah.

Bagian A memakai pool/koneksi PALSU (tanpa psycopg2/Postgres) supaya jalan di
CI SQLite biasa; jalur Postgres nyata diverifikasi manual di Postgres lokal.
"""

from types import SimpleNamespace

import pytest

import database as db
import db_compat


# ---------------------------------------------------------------------------
# Pool/koneksi palsu untuk menguji db_compat.reuse_conn() tanpa Postgres
# ---------------------------------------------------------------------------

class _FakeCursor:
    def __init__(self, raw):
        self._raw = raw

    def execute(self, sql, params=()):
        self._raw.log.append(("execute", sql.strip()))

    def fetchone(self):
        return None

    def fetchall(self):
        return []


class _FakeRaw:
    def __init__(self):
        self.log = []
        self.cursor_factory = None

    def cursor(self):
        return _FakeCursor(self)

    def commit(self):
        self.log.append(("commit",))

    def rollback(self):
        self.log.append(("rollback",))

    def jumlah(self, jenis):
        return sum(1 for e in self.log if e[0] == jenis)


class _FakePool:
    def __init__(self):
        self.raws = []
        self.dikembalikan = []

    def getconn(self):
        raw = _FakeRaw()
        self.raws.append(raw)
        return raw

    def putconn(self, raw, close=False):
        self.dikembalikan.append(raw)


@pytest.fixture()
def pg_palsu(monkeypatch):
    pool = _FakePool()
    validasi = {"n": 0}

    def _validasi(p):
        validasi["n"] += 1
        return p.getconn()

    monkeypatch.setattr(db_compat, "IS_POSTGRES", True)
    monkeypatch.setattr(db_compat, "_get_pool", lambda: pool)
    monkeypatch.setattr(db_compat, "_ambil_koneksi_valid", _validasi)
    monkeypatch.setattr(db_compat, "psycopg2",
                        SimpleNamespace(extras=SimpleNamespace(RealDictCursor=object)), raising=False)
    return SimpleNamespace(pool=pool, validasi=validasi)


def test_get_conn_bersarang_dalam_reuse_conn_berbagi_satu_koneksi(pg_palsu):
    with db_compat.reuse_conn():
        for _ in range(5):
            with db_compat.get_conn() as conn:
                conn.execute("SELECT 1")
    # Satu checkout + satu validasi untuk 5 blok get_conn(), bukan 5.
    assert len(pg_palsu.pool.raws) == 1
    assert pg_palsu.validasi["n"] == 1
    assert pg_palsu.pool.dikembalikan == [pg_palsu.pool.raws[0]]


def test_tanpa_reuse_conn_setiap_get_conn_checkout_sendiri(pg_palsu):
    """Perilaku lama TIDAK berubah di luar reuse_conn()."""
    for _ in range(3):
        with db_compat.get_conn() as conn:
            conn.execute("SELECT 1")
    assert len(pg_palsu.pool.raws) == 3
    assert pg_palsu.validasi["n"] == 3
    assert all(raw.jumlah("commit") == 1 for raw in pg_palsu.pool.raws)


def test_blok_bersarang_baca_saja_tidak_commit_hanya_commit_akhir(pg_palsu):
    with db_compat.reuse_conn():
        for _ in range(4):
            with db_compat.get_conn() as conn:
                conn.execute("SELECT value FROM settings WHERE key = ?", ("x",))
        raw = pg_palsu.pool.raws[0]
        assert raw.jumlah("commit") == 0  # belum ada COMMIT selama baca-saja
    assert raw.jumlah("commit") == 1  # satu COMMIT di akhir blok reuse_conn


def test_blok_bersarang_yang_menulis_commit_langsung(pg_palsu):
    with db_compat.reuse_conn():
        with db_compat.get_conn() as conn:
            conn.execute("INSERT INTO t (a) VALUES (?)", (1,))
        raw = pg_palsu.pool.raws[0]
        # Sama seperti perilaku lama: tulisan di-COMMIT begitu blok-nya selesai,
        # tidak menunggu akhir seluruh reuse_conn().
        assert raw.jumlah("commit") == 1
        with db_compat.get_conn() as conn:
            conn.execute("SELECT 1")
        assert raw.jumlah("commit") == 1  # blok baca setelahnya tidak menambah
    assert raw.jumlah("commit") == 2


def test_exception_di_blok_bersarang_rollback_dan_koneksi_tetap_bisa_dipakai(pg_palsu):
    with db_compat.reuse_conn():
        with pytest.raises(ValueError):
            with db_compat.get_conn() as conn:
                conn.execute("SELECT 1")
                raise ValueError("gagal di blok bersarang")
        raw = pg_palsu.pool.raws[0]
        assert raw.jumlah("rollback") == 1
        # Pemanggil menelan error -- blok berikutnya tetap jalan di koneksi yang sama.
        with db_compat.get_conn() as conn:
            conn.execute("SELECT 2")
        assert len(pg_palsu.pool.raws) == 1
    assert raw.jumlah("commit") == 1


def test_exception_di_luar_blok_bersarang_rollback_total_dan_bersih(pg_palsu):
    with pytest.raises(RuntimeError):
        with db_compat.reuse_conn():
            with db_compat.get_conn() as conn:
                conn.execute("SELECT 1")
            raise RuntimeError("gagal setelah blok")
    raw = pg_palsu.pool.raws[0]
    assert raw.jumlah("rollback") == 1
    assert pg_palsu.pool.dikembalikan == [raw]  # koneksi tetap dikembalikan ke pool
    assert getattr(db_compat._reuse, "conn", None) is None  # thread-local dibersihkan

    # Setelah itu get_conn() biasa kembali ke perilaku normal (checkout sendiri).
    with db_compat.get_conn() as conn:
        conn.execute("SELECT 1")
    assert len(pg_palsu.pool.raws) == 2


def test_reuse_conn_bersarang_tidak_checkout_lagi(pg_palsu):
    with db_compat.reuse_conn():
        with db_compat.reuse_conn():
            with db_compat.get_conn() as conn:
                conn.execute("SELECT 1")
    assert len(pg_palsu.pool.raws) == 1
    assert pg_palsu.validasi["n"] == 1


def test_reuse_conn_noop_di_sqlite(monkeypatch):
    monkeypatch.setattr(db_compat, "IS_POSTGRES", False)

    def _tidak_boleh():
        raise AssertionError("reuse_conn() tidak boleh menyentuh pool di SQLite")

    monkeypatch.setattr(db_compat, "_get_pool", _tidak_boleh)
    with db_compat.reuse_conn():
        pass  # tidak melempar apa pun


# ---------------------------------------------------------------------------
# B. persentase_komisi dibaca sekali per tenant per batch
# ---------------------------------------------------------------------------

def test_persentase_komisi_dibaca_sekali_per_batch_dan_nilai_komisi_sama(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    db.set_setting("persentase_komisi", "40", tenant_id=tenant_id)
    barber_id = db.add_barber("Opt Komisi", uang_harian=60000, tenant_id=tenant_id)
    s1 = db.add_service("Opt Dry Cut", 35000, tenant_id=tenant_id)
    s2 = db.add_service("Opt Cut & Wash", 45000, tenant_id=tenant_id)
    for hari in range(1, 9):
        db.tambah_transaksi(f"2026-08-{hari:02d}", barber_id,
                            [{"service_id": s1, "jumlah": 1}, {"service_id": s2, "jumlah": 2}])

    asli = db._setting_float
    panggilan_komisi = {"n": 0}

    def _hitung(key, tenant_id=None, conn=None):
        if key == "persentase_komisi":
            panggilan_komisi["n"] += 1
        return asli(key, tenant_id=tenant_id, conn=conn)

    monkeypatch.setattr(db, "_setting_float", _hitung)
    transaksi = db.get_transaksi_list(tahun=2026, bulan=8, barber_id=barber_id)

    assert len(transaksi) == 8
    # 8 transaksi x 2 item = 16 item, tapi persentase hanya dibaca SEKALI
    # (satu tenant) -- sebelumnya 16x.
    assert panggilan_komisi["n"] == 1
    # Komisi per transaksi tetap benar: 40% x (35000 + 2 x 45000) = 50000.
    assert all(t["total_komisi"] == 50000 for t in transaksi)


def test_hitung_komisi_service_persentase_eksplisit_sama_dengan_baca_setting(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    db.set_setting("persentase_komisi", "35", tenant_id=tenant_id)
    dari_setting = db.hitung_komisi_service(50000, 10000, tenant_id=tenant_id)
    eksplisit = db.hitung_komisi_service(50000, 10000, tenant_id=tenant_id, persentase=0.35)
    assert dari_setting == eksplisit == round((50000 - 10000) * 0.35)


def test_get_ringkasan_barber_bulan_hasil_sama_lewat_pembungkus(single_tenant):
    """Pembungkus reuse_conn() TIDAK mengubah hasil (rumus tetap di
    _hitung_ringkasan_barber_bulan)."""
    tenant_id = single_tenant["tenant_id"]
    db.set_setting("persentase_komisi", "40", tenant_id=tenant_id)
    barber_id = db.add_barber("Opt Ringkasan", uang_harian=60000, tenant_id=tenant_id)
    service_id = db.add_service("Opt R Dry Cut", 35000, tenant_id=tenant_id)
    db.set_uang_harian_acuan_ids([service_id], tenant_id=tenant_id)
    db.set_setting("uang_harian_target_service_harian", "1", tenant_id=tenant_id)
    db.tambah_transaksi("2026-08-04", barber_id, [{"service_id": service_id, "jumlah": 2}], tips=10000)

    lewat_pembungkus = db.get_ringkasan_barber_bulan(barber_id, 2026, 8)
    langsung = db._hitung_ringkasan_barber_bulan(barber_id, 2026, 8)
    assert lewat_pembungkus == langsung
    assert lewat_pembungkus["komisi"] == 28000  # 40% x 2 x 35000
    assert lewat_pembungkus["tips"] == 10000
