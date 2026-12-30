"""test_live_chat_stiker.py -- FITUR BARU Terima Stiker WhatsApp di Live Chat (PERMINTAAN Owner).

Stiker (WebP kecil) dari pelanggan disimpan APA ADANYA sebagai jenis='gambar' dengan penanda
file_nama_asli='stiker' -> otomatis ikut kuota media, retensi/jadwal hapus, dan endpoint gambar yang sama.
Cakupan: validasi (WebP asli, tak kosong, maks. 1 MB), penyimpanan tanpa diperkecil, isolasi tenant,
kuota (habis -> bubble keterangan), label preview kontak "🙂 Stiker", label kutipan balasan, notifikasi push,
ikut penghapusan otomatis. SEMUA test memonkeypatch R2 & push -- tanpa jaringan."""

import base64
import io

import pytest
from PIL import Image

import live_chat_baileys_db
import live_chat_db
from routers import live_chat_baileys
from routers.live_chat_baileys import PesanBody

NOMOR = "6281234567890"


def _webp(ukuran_px=64, animasi=False) -> bytes:
    buf = io.BytesIO()
    if animasi:
        frames = [Image.new("RGBA", (ukuran_px, ukuran_px), w) for w in ((255, 0, 0, 255), (0, 0, 255, 255))]
        frames[0].save(buf, "WEBP", save_all=True, append_images=frames[1:], duration=100, loop=0)
    else:
        Image.new("RGBA", (ukuran_px, ukuran_px), (0, 200, 0, 128)).save(buf, "WEBP")
    return buf.getvalue()


@pytest.fixture(autouse=True)
def _tanpa_jaringan(monkeypatch):
    monkeypatch.setattr(live_chat_db.r2_storage, "delete", lambda key: None)
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tenant_id: True)


@pytest.fixture
def push_dicatat(monkeypatch):
    dicatat = []
    monkeypatch.setattr(live_chat_baileys.push_service, "kirim_ke_role",
                        lambda tid, roles, title, body, **k: dicatat.append((title, body, k.get("data"))) or 1)
    return dicatat


def _lapor(t, **kw):
    dasar = dict(arah="masuk", nomor_wa=NOMOR, baileys_msg_id=kw.pop("baileys_msg_id", "S1"))
    return live_chat_baileys.lapor_pesan(t, PesanBody(**{**dasar, **kw}), x_baileys_secret="rahasia-test")


def _stiker_b64(**kw):
    return base64.b64encode(_webp(**kw)).decode()


# ---------------------------------------------------------------- lapisan DB

def test_validasi_stiker_menolak_kosong_bukan_webp_dan_terlalu_besar():
    live_chat_db.validasi_stiker(_webp())  # valid -> tidak raise
    with pytest.raises(ValueError):
        live_chat_db.validasi_stiker(b"")
    with pytest.raises(ValueError):
        live_chat_db.validasi_stiker(b"\x89PNG\r\n\x1a\n" + b"x" * 100)
    with pytest.raises(ValueError):
        live_chat_db.validasi_stiker(b"RIFF" + b"\x00" * 4 + b"WEBP" + b"x" * live_chat_db.MAKS_UKURAN_STIKER_BYTES)


def test_simpan_stiker_apa_adanya_dengan_penanda_dan_mengisi_kuota(single_tenant):
    t = single_tenant["tenant_id"]
    konten = _webp(512, animasi=True)
    pid = live_chat_db.simpan_pesan_stiker_masuk(t, NOMOR, None, konten, baileys_msg_id="S-DB")
    p = next(x for x in live_chat_db.list_pesan_thread(t, NOMOR) if x["id"] == pid)
    assert p["jenis"] == "gambar" and p["arah"] == "masuk"
    assert p["file_nama_asli"] == live_chat_db.NAMA_ASLI_STIKER == "stiker"
    data, ctype = live_chat_db.get_gambar(t, pid)
    assert data == konten and ctype == "image/webp"            # TIDAK diperkecil/diubah (animasi aman)
    assert live_chat_db.get_gambar_thumbnail(t, pid) == (None, None)   # tanpa thumbnail
    assert live_chat_db.pemakaian_media_bulan_ini(t) == len(konten)


def test_stiker_tidak_bisa_dibaca_tenant_lain(single_tenant):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_stiker_masuk(t, NOMOR, None, _webp())
    assert live_chat_db.get_gambar(t + 999, pid) == (None, None)


def test_simpan_stiker_bukan_webp_raise_value_error(single_tenant):
    with pytest.raises(ValueError):
        live_chat_db.simpan_pesan_stiker_masuk(single_tenant["tenant_id"], NOMOR, None, b"bukan webp")


def test_preview_kontak_dan_kutipan_balasan_berlabel_stiker(single_tenant):
    t = single_tenant["tenant_id"]
    live_chat_db.simpan_pesan_stiker_masuk(t, NOMOR, None, _webp(), baileys_msg_id="S-PREV")
    kontak = next(k for k in live_chat_db.list_kontak(t) if k["nomor_wa"] == NOMOR)
    assert kontak["preview"] == "🙂 Stiker"
    # foto biasa tetap "📷 Gambar"
    live_chat_db.simpan_pesan_gambar_masuk(t, NOMOR, None, "a.png", _png(), baileys_msg_id="F-1")
    kontak = next(k for k in live_chat_db.list_kontak(t) if k["nomor_wa"] == NOMOR)
    assert kontak["preview"] == "📷 Gambar"


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), (10, 20, 30)).save(buf, "PNG")
    return buf.getvalue()


def test_balasan_atas_stiker_menampilkan_kutipan_stiker(single_tenant):
    t = single_tenant["tenant_id"]
    pid_stiker = live_chat_db.simpan_pesan_stiker_masuk(t, NOMOR, None, _webp(), baileys_msg_id="S-ASLI")
    live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "Siap kak", baileys_msg_id="K-1", balas_ke_pesan_id=pid_stiker)
    balasan = next(p for p in live_chat_db.list_pesan_thread(t, NOMOR) if p["jenis"] == "teks")
    assert balasan["balas_ke_preview_jenis"] == "teks"
    assert balasan["balas_ke_preview_teks"] == "🙂 Stiker"
    assert balasan["balas_ke_gambar_dihapus"] is False


# ---------------------------------------------------------------- lapor_pesan (dari baileys-service)

def test_lapor_stiker_masuk_disimpan_dan_memicu_notifikasi(single_tenant, push_dicatat):
    t = single_tenant["tenant_id"]
    hasil = _lapor(t, jenis="stiker", gambar_base64=_stiker_b64(), gambar_mimetype="image/webp", baileys_msg_id="S-LAPOR")
    assert hasil == {"ok": True, "disimpan": True}
    p = next(x for x in live_chat_db.list_pesan_thread(t, NOMOR))
    assert p["jenis"] == "gambar" and p["file_nama_asli"] == "stiker" and p["arah"] == "masuk"
    assert push_dicatat and "🙂 Stiker" in push_dicatat[0][0]


def test_lapor_stiker_keluar_atau_tanpa_isi_atau_rusak_diabaikan(single_tenant, push_dicatat):
    t = single_tenant["tenant_id"]
    assert _lapor(t, jenis="stiker", arah="keluar", gambar_base64=_stiker_b64(), baileys_msg_id="S-K")["disimpan"] is False
    assert _lapor(t, jenis="stiker", baileys_msg_id="S-N")["disimpan"] is False
    rusak = base64.b64encode(b"bukan webp sama sekali").decode()
    assert _lapor(t, jenis="stiker", gambar_base64=rusak, baileys_msg_id="S-R")["disimpan"] is False
    assert live_chat_db.list_pesan_thread(t, NOMOR) == [] and push_dicatat == []


def test_lapor_stiker_saat_kuota_habis_jadi_bubble_keterangan(single_tenant, push_dicatat):
    t = single_tenant["tenant_id"]
    live_chat_db.catat_pemakaian_media(t, live_chat_db.KUOTA_MEDIA_BULANAN_BYTES)
    hasil = _lapor(t, jenis="stiker", gambar_base64=_stiker_b64(), baileys_msg_id="S-Q")
    assert hasil == {"ok": True, "disimpan": False, "ditolak": "kuota"}
    pesan = live_chat_db.list_pesan_thread(t, NOMOR)
    assert [p["jenis"] for p in pesan] == ["sistem"]
    assert pesan[0]["isi_teks"] == live_chat_db.PESAN_KUOTA_MEDIA_MASUK
    assert live_chat_db.pemakaian_media_bulan_ini(t) == live_chat_db.KUOTA_MEDIA_BULANAN_BYTES  # tidak bertambah


def test_stiker_ikut_penghapusan_otomatis_setelah_dibalas(single_tenant):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_stiker_masuk(t, NOMOR, None, _webp(), baileys_msg_id="S-HAPUS")
    live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "ok", baileys_msg_id="K-H")   # percakapan dibalas -> boleh dihapus
    live_chat_db.hapus_gambar_sudah_dibaca()
    p = next(x for x in live_chat_db.list_pesan_thread(t, NOMOR) if x["id"] == pid)
    assert p["gambar_dihapus_otomatis"] == 1
    assert live_chat_db.get_gambar(t, pid) == (None, None)
