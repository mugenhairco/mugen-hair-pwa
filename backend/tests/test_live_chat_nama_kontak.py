"""test_live_chat_nama_kontak.py — FITUR Nama Kontak Live Chat (PERMINTAAN
Owner: "nama kontak yang sudah tersimpan di WA toko tampil di Live Chat")
=============================================================================
Cakupan: simpan_nama_kontak_massal() (insert baru, update nama yang sudah
ada, item nomor_wa/nama kosong dilewati dengan aman) dan list_kontak()
(mengutamakan nama dari live_chat_kontak_meta atas nama_kontak per-pesan
lama yang selalu kosong, fallback ke nomor_wa polos kalau keduanya kosong --
fallback itu sendiri terjadi di frontend, lihat pages/live_chat.js)."""

from datetime import datetime, timedelta

import live_chat_db
from live_chat_db import WIB


def _waktu(jam_offset_menit: int = 0) -> str:
    return (datetime.now(WIB) + timedelta(minutes=jam_offset_menit)).isoformat(timespec="seconds")


def _insert_pesan(tenant_id, nomor_wa, arah="masuk", isi_teks="halo", waktu=None, nama_kontak=None):
    with live_chat_db.get_conn() as conn:
        conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, nama_kontak, jenis, isi_teks, waktu) "
            "VALUES (?, ?, ?, ?, 'teks', ?, ?)",
            (tenant_id, arah, nomor_wa, nama_kontak, isi_teks, waktu or _waktu()),
        )


def test_simpan_nama_kontak_massal_insert_baru(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    live_chat_db.simpan_nama_kontak_massal(tenant_id, [{"nomor_wa": "6281111111111", "nama": "Budi Pelanggan"}])
    with live_chat_db.get_conn() as conn:
        row = conn.execute(
            "SELECT nama_kontak FROM live_chat_kontak_meta WHERE tenant_id = ? AND nomor_wa = ?",
            (tenant_id, "6281111111111"),
        ).fetchone()
    assert row["nama_kontak"] == "Budi Pelanggan"


def test_simpan_nama_kontak_massal_timpa_nama_lama(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    live_chat_db.simpan_nama_kontak_massal(tenant_id, [{"nomor_wa": "6282222222222", "nama": "Nama Lama"}])
    live_chat_db.simpan_nama_kontak_massal(tenant_id, [{"nomor_wa": "6282222222222", "nama": "Nama Baru"}])
    with live_chat_db.get_conn() as conn:
        row = conn.execute(
            "SELECT nama_kontak FROM live_chat_kontak_meta WHERE tenant_id = ? AND nomor_wa = ?",
            (tenant_id, "6282222222222"),
        ).fetchone()
    assert row["nama_kontak"] == "Nama Baru"


def test_simpan_nama_kontak_massal_lewati_item_kosong(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    # TIDAK boleh membuat baris meta untuk item yang nomor_wa/nama-nya kosong
    # (defensif -- baileys-service seharusnya sudah menyaring ini sendiri).
    live_chat_db.simpan_nama_kontak_massal(tenant_id, [
        {"nomor_wa": "", "nama": "Tanpa Nomor"},
        {"nomor_wa": "6283333333333", "nama": ""},
        {"nomor_wa": "6284444444444", "nama": "Valid"},
    ])
    with live_chat_db.get_conn() as conn:
        rows = conn.execute(
            "SELECT nomor_wa FROM live_chat_kontak_meta WHERE tenant_id = ?", (tenant_id,),
        ).fetchall()
    nomor_tersimpan = {r["nomor_wa"] for r in rows}
    assert nomor_tersimpan == {"6284444444444"}


def test_list_kontak_utamakan_nama_dari_meta(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    # Pesan lama tanpa nama_kontak (selalu kosong sejak migrasi GOWA, lihat
    # docstring list_kontak()) -- setelah sinkronisasi, nama dari meta HARUS
    # tampil, bukan nomor polos.
    _insert_pesan(tenant_id, "6285555555555", nama_kontak=None)
    live_chat_db.simpan_nama_kontak_massal(tenant_id, [{"nomor_wa": "6285555555555", "nama": "Siti (Pelanggan Tetap)"}])

    hasil = live_chat_db.list_kontak(tenant_id)
    kontak = next(k for k in hasil if k["nomor_wa"] == "6285555555555")
    assert kontak["nama_kontak"] == "Siti (Pelanggan Tetap)"


def test_list_kontak_tanpa_sinkronisasi_tetap_apa_adanya(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    # Kontak yang BELUM pernah disinkron (belum ada baris meta dengan nama)
    # -- nama_kontak tetap None seperti sebelumnya (frontend yang
    # menampilkan nomor_wa sebagai fallback), BUKAN error.
    _insert_pesan(tenant_id, "6286666666666", nama_kontak=None)

    hasil = live_chat_db.list_kontak(tenant_id)
    kontak = next(k for k in hasil if k["nomor_wa"] == "6286666666666")
    assert kontak["nama_kontak"] is None
