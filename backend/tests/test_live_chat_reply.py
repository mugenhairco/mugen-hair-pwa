"""test_live_chat_reply.py — FITUR BARU Reply WhatsApp (kutipan pesan, dua
arah) pada Live Chat Rivoir (PERMINTAAN Owner)
=============================================================================
Cakupan: `baileys_msg_id` SEKARANG ikut tersimpan utk pesan MASUK juga
(sebelumnya cuma pesan keluar -- tanpa ini Admin tidak bisa membalas pesan
customer LEWAT Live Chat, karena Rivoir tidak tahu ID WhatsApp-nya),
resolve_balas_ke() (3 cabang: ditemukan di DB kita/tidak ditemukan pakai
fallback quoted_body dari GOWA/bukan balasan sama sekali), cari_pesan_
untuk_balas() & get_pesan_untuk_balas_manual() (diskop ketat ke nomor_wa
yang SAMA -- "jangan sampai pesan balasan salah mengutip pesan lain"),
list_pesan_thread() (resolusi kutipan LIVE terhadap jendela pesan yang
sama -- termasuk retroaktif menunjukkan "foto sudah dihapus otomatis"
kalau pesan asli gambar di-soft-delete SETELAH balasan ini dibuat -- &
fallback ke snapshot beku kalau pesan asli di luar jendela), dan endpoint
POST /api/live-chat/kirim/{nomor_wa} dengan balas_ke_pesan_id (termasuk id
yang tidak valid -- harus diabaikan dengan aman, TIDAK menggagalkan
pengiriman pesan itu sendiri)."""

import io

import pytest
from PIL import Image

import baileys_client
import live_chat_baileys_db
import live_chat_db


def _buat_gambar_test() -> bytes:
    img = Image.new("RGB", (20, 20), color=(10, 20, 30))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# baileys_msg_id SEKARANG ikut tersimpan utk pesan MASUK
# ---------------------------------------------------------------------------

def test_simpan_pesan_teks_masuk_sekarang_simpan_baileys_msg_id(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    pesan_id = live_chat_db.simpan_pesan_teks_masuk(
        tenant_id, "081111111111", "Budi", "Halo", baileys_msg_id="WA-MSG-TEKS-1")
    with live_chat_db.get_conn() as conn:
        row = conn.execute("SELECT baileys_msg_id FROM live_chat_pesan WHERE id = ?", (pesan_id,)).fetchone()
    assert row["baileys_msg_id"] == "WA-MSG-TEKS-1"


def test_simpan_pesan_gambar_masuk_sekarang_simpan_baileys_msg_id(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    pesan_id = live_chat_db.simpan_pesan_gambar_masuk(
        tenant_id, "082222222222", "Budi", "foto.jpg", _buat_gambar_test(), baileys_msg_id="WA-MSG-GAMBAR-1")
    with live_chat_db.get_conn() as conn:
        row = conn.execute("SELECT baileys_msg_id FROM live_chat_pesan WHERE id = ?", (pesan_id,)).fetchone()
    assert row["baileys_msg_id"] == "WA-MSG-GAMBAR-1"


# ---------------------------------------------------------------------------
# resolve_balas_ke() -- titik resolusi tunggal dipakai semua jalur ingest webhook
# ---------------------------------------------------------------------------

def test_resolve_balas_ke_ditemukan_pakai_snapshot_pesan_asli(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    nomor = "083333333333"
    asli_id = live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Budi", "Jam berapa buka?", baileys_msg_id="WA-A")

    balas_ke_pesan_id, fallback_teks, fallback_jenis = live_chat_db.resolve_balas_ke(
        tenant_id, nomor, "WA-A", "cuplikan dari GOWA (TIDAK dipakai -- pesan asli ketemu di DB kita)")

    assert balas_ke_pesan_id == asli_id
    assert fallback_teks == "Jam berapa buka?"
    assert fallback_jenis == "teks"


def test_resolve_balas_ke_tidak_ditemukan_pakai_fallback_quoted_body_gowa(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    balas_ke_pesan_id, fallback_teks, fallback_jenis = live_chat_db.resolve_balas_ke(
        tenant_id, "084444444444", "WA-TIDAK-PERNAH-ADA", "cuplikan dari webhook GOWA")

    assert balas_ke_pesan_id is None
    assert fallback_teks == "cuplikan dari webhook GOWA"
    assert fallback_jenis is None


def test_resolve_balas_ke_bukan_balasan_sama_sekali(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    assert live_chat_db.resolve_balas_ke(tenant_id, "085555555555", None, None) == (None, None, None)


def test_resolve_balas_ke_diskop_ketat_tidak_boleh_lintas_percakapan(single_tenant):
    """PERMINTAAN Owner: "Jangan sampai pesan balasan salah mengutip pesan
    lain" -- baileys_msg_id SAMA tapi nomor_wa BEDA tidak boleh ketemu."""
    tenant_id = single_tenant["tenant_id"]
    live_chat_db.simpan_pesan_teks_masuk(tenant_id, "086666666666", "Budi", "Pesan di percakapan A", baileys_msg_id="WA-B")

    balas_ke_pesan_id, fallback_teks, _ = live_chat_db.resolve_balas_ke(
        tenant_id, "087777777777", "WA-B", "fallback dari GOWA")

    assert balas_ke_pesan_id is None
    assert fallback_teks == "fallback dari GOWA"


# ---------------------------------------------------------------------------
# list_pesan_thread() -- resolusi kutipan LIVE (jendela yang sama) vs fallback beku
# ---------------------------------------------------------------------------

def test_list_pesan_thread_kutipan_live_resolve_teks(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    nomor = "081200000001"
    asli_id = live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Budi", "Jam berapa buka?", baileys_msg_id="WA-C")
    balas_ke_pesan_id, fallback_teks, fallback_jenis = live_chat_db.resolve_balas_ke(tenant_id, nomor, "WA-C", None)
    live_chat_db.simpan_pesan_teks_keluar(
        tenant_id, nomor, "Buka jam 9 pagi ya.", "WA-D",
        balas_ke_pesan_id=balas_ke_pesan_id, balas_ke_fallback_teks=fallback_teks, balas_ke_fallback_jenis=fallback_jenis)

    thread = live_chat_db.list_pesan_thread(tenant_id, nomor)
    balasan = next(p for p in thread if p["isi_teks"] == "Buka jam 9 pagi ya.")
    assert balasan["balas_ke_pesan_id"] == asli_id
    assert balasan["balas_ke_preview_jenis"] == "teks"
    assert balasan["balas_ke_preview_teks"] == "Jam berapa buka?"
    assert balasan["balas_ke_gambar_dihapus"] is False


def test_list_pesan_thread_kutipan_fallback_kalau_asli_diluar_jendela(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    nomor = "081200000002"
    asli_id = live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Budi", "Pesan sangat lama", baileys_msg_id="WA-E")
    live_chat_db.simpan_pesan_teks_keluar(
        tenant_id, nomor, "Balasan atas pesan lama", "WA-F",
        balas_ke_pesan_id=asli_id, balas_ke_fallback_teks="Pesan sangat lama", balas_ke_fallback_jenis="teks")

    # limit=1 -- jendela HANYA memuat pesan TERBARU (balasannya sendiri),
    # pesan asli di luar jendela -- TIDAK ADA query tambahan (DIKONFIRMASI
    # Owner: "tidak perlu penanganan khusus"), harus fallback ke snapshot
    # beku yang tersimpan saat balasan ini dibuat.
    thread = live_chat_db.list_pesan_thread(tenant_id, nomor, limit=1)
    assert len(thread) == 1
    balasan = thread[0]
    assert balasan["balas_ke_preview_jenis"] == "teks"
    assert balasan["balas_ke_preview_teks"] == "Pesan sangat lama"


def test_list_pesan_thread_kutipan_gambar_dihapus_otomatis_retroaktif(single_tenant):
    """Retensi otomatis MEMPROSES foto ASLI *setelah* balasan ini dibuat --
    kutipan HARUS ikut berubah menampilkan "sudah dihapus otomatis" tanpa
    perlu apa pun dilakukan ulang (resolusi dilakukan LIVE saat thread
    dibaca, bukan snapshot beku)."""
    tenant_id = single_tenant["tenant_id"]
    nomor = "081200000003"
    gambar_id = live_chat_db.simpan_pesan_gambar_masuk(
        tenant_id, nomor, "Budi", "foto.jpg", _buat_gambar_test(), baileys_msg_id="WA-G")
    balas_ke_pesan_id, fallback_teks, fallback_jenis = live_chat_db.resolve_balas_ke(tenant_id, nomor, "WA-G", None)
    live_chat_db.simpan_pesan_teks_keluar(
        tenant_id, nomor, "Terima kasih fotonya.", "WA-H",
        balas_ke_pesan_id=balas_ke_pesan_id, balas_ke_fallback_teks=fallback_teks, balas_ke_fallback_jenis=fallback_jenis)

    thread_sebelum = live_chat_db.list_pesan_thread(tenant_id, nomor)
    balasan_sebelum = next(p for p in thread_sebelum if p["isi_teks"] == "Terima kasih fotonya.")
    assert balasan_sebelum["balas_ke_preview_jenis"] == "gambar"
    assert balasan_sebelum["balas_ke_gambar_dihapus"] is False

    hasil = live_chat_db.hapus_gambar_sudah_dibaca()
    assert hasil["gambar_dihapus"] == 1

    thread_sesudah = live_chat_db.list_pesan_thread(tenant_id, nomor)
    balasan_sesudah = next(p for p in thread_sesudah if p["isi_teks"] == "Terima kasih fotonya.")
    assert balasan_sesudah["balas_ke_preview_jenis"] == "gambar"
    assert balasan_sesudah["balas_ke_gambar_dihapus"] is True
    gambar_row = next(p for p in thread_sesudah if p["id"] == gambar_id)
    assert gambar_row["gambar_dihapus_otomatis"] == 1


# ---------------------------------------------------------------------------
# get_pesan_untuk_balas_manual() -- dipakai kirim_balasan() (Admin balas
# LEWAT Live Chat, bukan dari webhook) -- diskop ketat tenant+nomor_wa
# ---------------------------------------------------------------------------

def test_get_pesan_untuk_balas_manual_tidak_lintas_nomor_wa(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    pesan_id = live_chat_db.simpan_pesan_teks_masuk(tenant_id, "081111111101", "Budi", "Halo")
    assert live_chat_db.get_pesan_untuk_balas_manual(tenant_id, "089999999999", pesan_id) is None
    assert live_chat_db.get_pesan_untuk_balas_manual(tenant_id, "081111111101", pesan_id) is not None


def test_get_pesan_untuk_balas_manual_tidak_lintas_tenant(two_tenants):
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    nomor = "081111111102"
    pesan_id = live_chat_db.simpan_pesan_teks_masuk(tenant_a, nomor, "Budi", "Halo")
    assert live_chat_db.get_pesan_untuk_balas_manual(tenant_b, nomor, pesan_id) is None


# ---------------------------------------------------------------------------
# Endpoint POST /api/live-chat/kirim/{nomor_wa} dengan balas_ke_pesan_id
# ---------------------------------------------------------------------------

def test_kirim_balasan_dengan_reply_teruskan_reply_message_id_ke_baileys(single_tenant, monkeypatch):
    client, headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    nomor = "081111111103"
    asli_id = live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Budi", "Pesan customer", baileys_msg_id="WA-CUST-1")

    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: True)
    dipanggil_dengan = {}

    def _kirim_baileys(tid, nomor_wa, pesan, reply_message_id=None, **kw):
        dipanggil_dengan["reply_message_id"] = reply_message_id
        return "WA-REPLY-OUT-1"

    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", _kirim_baileys)

    r = client.post(
        f"/api/live-chat/kirim/{nomor}",
        json={"pesan": "Baik, segera kami proses.", "balas_ke_pesan_id": asli_id},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    assert dipanggil_dengan["reply_message_id"] == "WA-CUST-1"

    thread = live_chat_db.list_pesan_thread(tenant_id, nomor)
    balasan = next(p for p in thread if p["isi_teks"] == "Baik, segera kami proses.")
    assert balasan["balas_ke_pesan_id"] == asli_id
    assert balasan["balas_ke_preview_teks"] == "Pesan customer"


def test_kirim_balasan_balas_ke_pesan_id_tidak_valid_diabaikan_aman(single_tenant, monkeypatch):
    """PERMINTAAN Owner: "Jangan merusak pengiriman pesan biasa" --
    balas_ke_pesan_id yang TIDAK valid (id tidak ada/milik percakapan
    lain) TIDAK BOLEH menggagalkan pengiriman pesannya sendiri -- cukup
    terkirim sebagai pesan BIASA tanpa kutipan."""
    client, headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    nomor = "081111111104"

    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: True)
    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", lambda *a, **kw: "WA-REPLY-OUT-2")

    r = client.post(
        f"/api/live-chat/kirim/{nomor}",
        json={"pesan": "Halo juga!", "balas_ke_pesan_id": 999999},
        headers=headers,
    )
    assert r.status_code == 200, r.text

    thread = live_chat_db.list_pesan_thread(tenant_id, nomor)
    balasan = next(p for p in thread if p["isi_teks"] == "Halo juga!")
    assert balasan["balas_ke_pesan_id"] is None


def test_kirim_balasan_tanpa_reply_perilaku_lama_tidak_berubah(single_tenant, monkeypatch):
    """Pesan BIASA (tanpa balas_ke_pesan_id sama sekali, field opsional
    default None) -- perilaku LAMA, tidak boleh berubah sedikit pun."""
    client, headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    nomor = "081111111105"

    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: True)
    dipanggil_dengan = {}

    def _kirim_baileys(tid, nomor_wa, pesan, reply_message_id=None, **kw):
        dipanggil_dengan["reply_message_id"] = reply_message_id
        return "WA-REPLY-OUT-3"

    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", _kirim_baileys)

    r = client.post(f"/api/live-chat/kirim/{nomor}", json={"pesan": "Halo!"}, headers=headers)
    assert r.status_code == 200, r.text
    assert dipanggil_dengan["reply_message_id"] is None

    thread = live_chat_db.list_pesan_thread(tenant_id, nomor)
    balasan = next(p for p in thread if p["isi_teks"] == "Halo!")
    assert balasan["balas_ke_pesan_id"] is None
    assert balasan["balas_ke_preview_jenis"] is None
