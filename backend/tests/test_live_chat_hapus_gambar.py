"""test_live_chat_hapus_gambar.py — FITUR Auto-Hapus Pesan Gambar Live Chat
Berdasarkan Status Dibaca (PERMINTAAN Owner)
=============================================================================
Cakupan: hapus_gambar_sudah_dibaca() (gambar BELUM dibaca TETAP ada, gambar
SUDAH dibaca -- lewat balasan 'keluar' MAUPUN tandai_dibaca_wa_asli() --
terhapus termasuk R2, tidak pernah dobel, pesan TEKS tidak ikut terhapus),
_batas_dibaca_gabungan() (dipakai ulang list_kontak(), hasil list_kontak()
TIDAK berubah setelah refactor), dan cek_dan_jalankan_hapus_gambar_jika_
hari_berganti() (trigger sekali per tanggal, bukan cron eksternal).

SEMUA test memonkeypatch live_chat_db.r2_storage.delete -- TIDAK PERNAH
memanggil R2 sungguhan."""

from datetime import datetime, timedelta

import pytest

import live_chat_db
from live_chat_db import WIB


def _waktu(jam_offset_menit: int = 0) -> str:
    """Waktu WIB "sekarang + offset menit" -- offset dipakai mengatur urutan
    pesan di satu thread (negatif = lebih lama, positif = lebih baru)."""
    return (datetime.now(WIB) + timedelta(minutes=jam_offset_menit)).isoformat(timespec="seconds")


def _insert_pesan(tenant_id, nomor_wa, arah, jenis, waktu, isi_teks=None, gambar_r2_key=None):
    with live_chat_db.get_conn() as conn:
        conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, jenis, isi_teks, gambar_r2_key, waktu) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (tenant_id, arah, nomor_wa, jenis, isi_teks, gambar_r2_key, waktu),
        )


def _hitung_gambar(tenant_id, nomor_wa=None):
    """REVISI (soft-delete, PERMINTAAN Owner "foto dihapus otomatis"):
    HANYA menghitung gambar yang MASIH ADA ISINYA (gambar_dihapus_otomatis
    = 0) -- makna SAMA PERSIS seperti sebelum soft-delete ada (dulu baris
    yang terhapus benar-benar hilang dari tabel sama sekali, jadi "count
    jenis=gambar" dan "count yang masih punya isi" adalah hal yang sama;
    sekarang baris yang sudah di-soft-delete TETAP ADA -- lihat test BARU
    test_baris_gambar_tetap_ada_setelah_dihapus_otomatis di bawah utk
    verifikasi eksplisit baris itu sendiri TIDAK hilang)."""
    with live_chat_db.get_conn() as conn:
        if nomor_wa:
            return conn.execute(
                "SELECT COUNT(*) AS n FROM live_chat_pesan WHERE tenant_id = ? AND nomor_wa = ? "
                "AND jenis = 'gambar' AND gambar_dihapus_otomatis = 0",
                (tenant_id, nomor_wa),
            ).fetchone()["n"]
        return conn.execute(
            "SELECT COUNT(*) AS n FROM live_chat_pesan WHERE tenant_id = ? AND jenis = 'gambar' "
            "AND gambar_dihapus_otomatis = 0", (tenant_id,),
        ).fetchone()["n"]


@pytest.fixture(autouse=True)
def _r2_delete_dicatat(monkeypatch):
    panggilan = []
    monkeypatch.setattr(live_chat_db.r2_storage, "delete", lambda key: panggilan.append(key))
    return panggilan


def test_gambar_belum_pernah_dibalas_atau_ditandai_dibaca_tetap_ada(single_tenant, _r2_delete_dicatat):
    tenant_id = single_tenant["tenant_id"]
    _insert_pesan(tenant_id, "081111111111", "masuk", "gambar", _waktu(-60), gambar_r2_key="r2/gambar-1")

    hasil = live_chat_db.hapus_gambar_sudah_dibaca()

    assert hasil["gambar_dihapus"] == 0
    assert _hitung_gambar(tenant_id) == 1
    assert _r2_delete_dicatat == []


def test_gambar_sebelum_balasan_staff_terhapus_sesudahnya_tetap_ada(single_tenant, _r2_delete_dicatat):
    tenant_id = single_tenant["tenant_id"]
    nomor = "082222222222"
    _insert_pesan(tenant_id, nomor, "masuk", "gambar", _waktu(-60), gambar_r2_key="r2/gambar-lama")
    _insert_pesan(tenant_id, nomor, "keluar", "teks", _waktu(-30), isi_teks="Baik, ditunggu ya.")
    _insert_pesan(tenant_id, nomor, "masuk", "gambar", _waktu(-10), gambar_r2_key="r2/gambar-baru")

    hasil = live_chat_db.hapus_gambar_sudah_dibaca()

    assert hasil["gambar_dihapus"] == 1
    assert hasil["gambar_r2_dihapus"] == 1
    assert _r2_delete_dicatat == ["r2/gambar-lama"]
    assert _hitung_gambar(tenant_id, nomor) == 1  # gambar-baru masih ada (belum dibalas)


def test_gambar_sebelum_dibaca_wa_asli_terhapus_sesudahnya_tetap_ada(single_tenant, _r2_delete_dicatat):
    tenant_id = single_tenant["tenant_id"]
    nomor = "083333333333"
    _insert_pesan(tenant_id, nomor, "masuk", "gambar", _waktu(-60), gambar_r2_key="r2/gambar-dibaca-hp")
    live_chat_db.tandai_dibaca_wa_asli(tenant_id, nomor)
    _insert_pesan(tenant_id, nomor, "masuk", "gambar", _waktu(60), gambar_r2_key="r2/gambar-setelah")

    hasil = live_chat_db.hapus_gambar_sudah_dibaca()

    assert hasil["gambar_dihapus"] == 1
    assert _r2_delete_dicatat == ["r2/gambar-dibaca-hp"]
    assert _hitung_gambar(tenant_id, nomor) == 1


def test_dipanggil_dua_kali_tidak_hapus_dobel(single_tenant, _r2_delete_dicatat):
    tenant_id = single_tenant["tenant_id"]
    nomor = "084444444444"
    _insert_pesan(tenant_id, nomor, "masuk", "gambar", _waktu(-60), gambar_r2_key="r2/gambar-x")
    _insert_pesan(tenant_id, nomor, "keluar", "teks", _waktu(-30), isi_teks="OK")

    hasil1 = live_chat_db.hapus_gambar_sudah_dibaca()
    hasil2 = live_chat_db.hapus_gambar_sudah_dibaca()

    assert hasil1["gambar_dihapus"] == 1
    assert hasil2["gambar_dihapus"] == 0
    assert len(_r2_delete_dicatat) == 1  # TIDAK dipanggil ulang untuk key yang sudah terhapus


def test_pesan_teks_tidak_pernah_ikut_terhapus(single_tenant, _r2_delete_dicatat):
    tenant_id = single_tenant["tenant_id"]
    nomor = "085555555555"
    _insert_pesan(tenant_id, nomor, "masuk", "teks", _waktu(-60), isi_teks="Halo, ada promo?")
    _insert_pesan(tenant_id, nomor, "keluar", "teks", _waktu(-30), isi_teks="Ada, cek menu ya.")

    live_chat_db.hapus_gambar_sudah_dibaca()

    with live_chat_db.get_conn() as conn:
        n_teks = conn.execute(
            "SELECT COUNT(*) AS n FROM live_chat_pesan WHERE tenant_id = ? AND nomor_wa = ? AND jenis = 'teks'",
            (tenant_id, nomor),
        ).fetchone()["n"]
    assert n_teks == 2


def test_isolasi_tenant_gambar_tenant_lain_tidak_terpengaruh(two_tenants, _r2_delete_dicatat):
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    nomor = "086666666666"
    _insert_pesan(tenant_a, nomor, "masuk", "gambar", _waktu(-60), gambar_r2_key="r2/milik-a")
    _insert_pesan(tenant_a, nomor, "keluar", "teks", _waktu(-30), isi_teks="OK")
    _insert_pesan(tenant_b, nomor, "masuk", "gambar", _waktu(-60), gambar_r2_key="r2/milik-b")
    _insert_pesan(tenant_b, nomor, "keluar", "teks", _waktu(-30), isi_teks="OK")

    hasil = live_chat_db.hapus_gambar_sudah_dibaca()

    assert hasil["gambar_dihapus"] == 2
    assert sorted(_r2_delete_dicatat) == ["r2/milik-a", "r2/milik-b"]


def test_list_kontak_tidak_berubah_setelah_refactor(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    nomor = "087777777777"
    _insert_pesan(tenant_id, nomor, "masuk", "teks", _waktu(-60), isi_teks="Halo")
    kontak = live_chat_db.list_kontak(tenant_id)
    assert len(kontak) == 1
    assert kontak[0]["nomor_wa"] == nomor
    assert kontak[0]["belum_dibuka"] == 1

    live_chat_db.tandai_dibaca_wa_asli(tenant_id, nomor)
    kontak2 = live_chat_db.list_kontak(tenant_id)
    assert kontak2[0]["belum_dibuka"] == 0


def test_baris_gambar_tetap_ada_setelah_dihapus_otomatis_bukan_hard_delete(single_tenant, _r2_delete_dicatat):
    """FITUR BARU "foto dihapus otomatis" (PERMINTAAN Owner): baris pesan
    TETAP ADA setelah diproses (beda dari perilaku LAMA, hard-delete utuh)
    -- supaya riwayat percakapan tidak bolong & kutipan Reply ke foto ini
    tetap bisa menampilkan keterangan, lihat live_chat_db.py::list_pesan_
    thread()."""
    tenant_id = single_tenant["tenant_id"]
    nomor = "088888888888"
    _insert_pesan(tenant_id, nomor, "masuk", "gambar", _waktu(-60), gambar_r2_key="r2/gambar-soft")
    _insert_pesan(tenant_id, nomor, "keluar", "teks", _waktu(-30), isi_teks="Noted.")

    hasil = live_chat_db.hapus_gambar_sudah_dibaca()
    assert hasil["gambar_dihapus"] == 1

    with live_chat_db.get_conn() as conn:
        row = conn.execute(
            "SELECT gambar_data, gambar_r2_key, gambar_filename, gambar_content_type, gambar_thumb_data, "
            "gambar_thumb_content_type, gambar_dihapus_otomatis FROM live_chat_pesan "
            "WHERE tenant_id = ? AND nomor_wa = ? AND jenis = 'gambar'",
            (tenant_id, nomor),
        ).fetchone()
    assert row is not None  # BARIS TETAP ADA -- bukan hard-delete lagi
    assert row["gambar_dihapus_otomatis"] == 1
    assert row["gambar_data"] is None
    assert row["gambar_r2_key"] is None
    assert row["gambar_filename"] is None
    assert row["gambar_content_type"] is None
    assert row["gambar_thumb_data"] is None
    assert row["gambar_thumb_content_type"] is None


def test_cek_dan_jalankan_sekali_per_tanggal(single_tenant, monkeypatch):
    panggilan = []
    monkeypatch.setattr(live_chat_db, "hapus_gambar_sudah_dibaca", lambda: panggilan.append(1) or {})
    monkeypatch.setattr(live_chat_db, "_tanggal_terakhir_dicek_gambar", None)

    class _ThreadSinkron:
        def __init__(self, target, daemon=True):
            self._target = target
        def start(self):
            self._target()
    monkeypatch.setattr(live_chat_db.threading, "Thread", _ThreadSinkron)

    live_chat_db.cek_dan_jalankan_hapus_gambar_jika_hari_berganti()
    live_chat_db.cek_dan_jalankan_hapus_gambar_jika_hari_berganti()
    live_chat_db.cek_dan_jalankan_hapus_gambar_jika_hari_berganti()

    assert len(panggilan) == 1  # cuma panggilan PERTAMA yang memicu, dua berikutnya no-op
