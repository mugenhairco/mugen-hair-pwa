"""test_live_chat_file_kuota.py -- FITUR BARU Kirim/Terima File (foto, PDF, Excel) di Live Chat
(PERMINTAAN Owner) + kuota pemakaian media per tenant per bulan (default 20 MB).

Cakupan:
* simpan_pesan_dokumen(): validasi jenis (pdf/xls/xlsx), maks. 5 MB, nama asli dibersihkan, isolasi tenant
  di get_dokumen(), ikut jadwal penghapusan (hapus_gambar_sudah_dibaca() & hapus_kedaluwarsa());
* kuota: dihitung dari ukuran yang disimpan, per bulan (WIB), media_boleh() batas pas;
* POST /api/live-chat/kirim-file/{nomor}: tolak (429) kalau melebihi kuota SEBELUM kirim, tolak jenis/isi tak
  sesuai, sukses menyimpan + mengirim lewat Baileys; GET /media/kuota; GET /file/{id};
* lapor_pesan(): dokumen masuk disimpan, ditolak jadi bubble keterangan saat kuota habis, media_ditolak
  menyimpan keterangan sistem, GET /media-boleh.
SEMUA test memonkeypatch r2_storage.delete & pengiriman Baileys -- tidak ada jaringan sungguhan."""

import base64
import io
from datetime import datetime, timedelta

import pytest
from fastapi import HTTPException
from PIL import Image

import live_chat_baileys_db
import live_chat_db
from live_chat_db import WIB
from routers import live_chat as router_live_chat
from routers import live_chat_baileys
from routers.live_chat_baileys import PesanBody

NOMOR = "6281234567890"
PDF = b"%PDF-1.4\n" + b"x" * 2000
XLSX = b"PK\x03\x04" + b"y" * 2000


def _jpeg(ukuran_px=64) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (ukuran_px, ukuran_px), (200, 30, 30)).save(buf, "JPEG")
    return buf.getvalue()


@pytest.fixture(autouse=True)
def _tanpa_jaringan(monkeypatch):
    monkeypatch.setattr(live_chat_db.r2_storage, "delete", lambda key: None)
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tenant_id: True)


@pytest.fixture
def kirim_dicatat(monkeypatch):
    panggilan = []

    def _kirim(tenant_id, nomor_wa, nama_file, mimetype, konten, jenis):
        panggilan.append({"tenant_id": tenant_id, "nomor_wa": nomor_wa, "nama_file": nama_file,
                          "mimetype": mimetype, "ukuran": len(konten), "jenis": jenis})
        return f"WAID-FILE-{len(panggilan)}"

    monkeypatch.setattr(router_live_chat, "kirim_media_lewat_baileys", _kirim)
    return panggilan


def _unggah(single_tenant, nama, isi, tipe="application/octet-stream"):
    return single_tenant["client"].post(
        f"/api/live-chat/kirim-file/{NOMOR}", files={"file": (nama, isi, tipe)}, headers=single_tenant["headers"])


# ---------------------------------------------------------------- dokumen & kuota (lapisan DB)

def test_simpan_dokumen_valid_menyimpan_nama_asli_ukuran_dan_mengisi_kuota(single_tenant):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_dokumen(t, "masuk", NOMOR, "C:\\Users\\budi\\Faktur Maret.pdf", PDF, baileys_msg_id="D1")
    p = next(x for x in live_chat_db.list_pesan_thread(t, NOMOR) if x["id"] == pid)
    assert p["jenis"] == "dokumen" and p["arah"] == "masuk"
    assert p["file_nama_asli"] == "Faktur Maret.pdf"      # path dibuang
    assert p["file_ukuran"] == len(PDF)
    assert live_chat_db.pemakaian_media_bulan_ini(t) == len(PDF)
    data, tipe, nama = live_chat_db.get_dokumen(t, pid)
    assert data == PDF and tipe == "application/pdf" and nama == "Faktur Maret.pdf"
    assert live_chat_db.get_dokumen(t + 999, pid) == (None, None, None)   # isolasi tenant


def test_dokumen_jenis_tak_didukung_terlalu_besar_atau_kosong_ditolak(single_tenant):
    t = single_tenant["tenant_id"]
    for nama, isi in (("surat.docx", PDF), ("a.exe", PDF), ("tanpaekstensi", PDF), ("kosong.pdf", b"")):
        with pytest.raises(ValueError):
            live_chat_db.simpan_pesan_dokumen(t, "masuk", NOMOR, nama, isi)
    with pytest.raises(ValueError):
        live_chat_db.simpan_pesan_dokumen(t, "masuk", NOMOR, "besar.pdf", b"%PDF" + b"0" * (live_chat_db.MAKS_UKURAN_DOKUMEN_BYTES + 1))
    assert live_chat_db.pemakaian_media_bulan_ini(t) == 0   # yang ditolak tidak memakai kuota


def test_kuota_per_bulan_per_tenant_dan_batas_pas(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    batas = live_chat_db.KUOTA_MEDIA_BULANAN_BYTES
    assert batas == 20 * 1024 * 1024                      # bawaan 20 MB
    live_chat_db.catat_pemakaian_media(t, batas - 100)
    assert live_chat_db.media_boleh(t, 100) is True       # pas di batas masih boleh
    assert live_chat_db.media_boleh(t, 101) is False
    assert live_chat_db.media_boleh(t, 0) is True         # cek awal tanpa ukuran: masih ada sisa
    live_chat_db.catat_pemakaian_media(t, 100)
    assert live_chat_db.media_boleh(t, 0) is False        # habis
    assert live_chat_db.status_kuota_media(t) == {"terpakai": batas, "batas": batas, "sisa": 0}
    assert live_chat_db.media_boleh(t + 1, 1) is True     # tenant lain tidak terpengaruh
    monkeypatch.setattr(live_chat_db, "_bulan_wib", lambda: "2099-01")
    assert live_chat_db.pemakaian_media_bulan_ini(t) == 0  # bulan baru = mulai dari nol
    assert live_chat_db.media_boleh(t, 1) is True
    live_chat_db.catat_pemakaian_media(t, 0)
    live_chat_db.catat_pemakaian_media(t, -5)               # nol/negatif diabaikan
    assert live_chat_db.pemakaian_media_bulan_ini(t) == 0


def test_foto_keluar_diperkecil_dan_kuota_dihitung_dari_ukuran_yang_disimpan(single_tenant):
    t = single_tenant["tenant_id"]
    asli = _jpeg(2400)   # lebih besar dari 1600 px
    pid = live_chat_db.simpan_pesan_gambar_keluar(t, NOMOR, "foto.jpg", asli, "WAID-F1")
    data, _ = live_chat_db.get_gambar(t, pid)
    with Image.open(io.BytesIO(data)) as im:
        assert max(im.size) <= 1600
    assert live_chat_db.pemakaian_media_bulan_ini(t) == len(data)
    p = next(x for x in live_chat_db.list_pesan_thread(t, NOMOR) if x["id"] == pid)
    assert p["arah"] == "keluar" and p["status_kirim"] == "terkirim"


def test_dokumen_ikut_penghapusan_otomatis_setelah_dibaca(single_tenant):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_dokumen(t, "masuk", NOMOR, "laporan.xlsx", XLSX, baileys_msg_id="D2")
    # belum dibaca/dibalas -> dipertahankan
    assert live_chat_db.hapus_gambar_sudah_dibaca()["gambar_dihapus"] == 0
    assert live_chat_db.get_dokumen(t, pid)[0] == XLSX
    # dibalas -> dokumen dihapus isinya (baris tetap ada, ditandai dihapus otomatis)
    with live_chat_db.get_conn() as conn:
        conn.execute("UPDATE live_chat_pesan SET waktu = ? WHERE id = ?",
                     ((datetime.now(WIB) - timedelta(minutes=30)).isoformat(timespec="seconds"), pid))
    live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "sudah saya terima")
    assert live_chat_db.hapus_gambar_sudah_dibaca()["gambar_dihapus"] == 1
    assert live_chat_db.get_dokumen(t, pid) == (None, None, None)
    p = next(x for x in live_chat_db.list_pesan_thread(t, NOMOR) if x["id"] == pid)
    assert p["jenis"] == "dokumen" and p["gambar_dihapus_otomatis"] == 1
    assert p["file_nama_asli"] == "laporan.xlsx"           # nama tetap tampil: "File sudah dihapus otomatis"


def test_dokumen_ikut_purge_bulanan(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_dokumen(t, "masuk", NOMOR, "lama.pdf", PDF)
    with live_chat_db.get_conn() as conn:
        conn.execute("UPDATE live_chat_pesan SET waktu = '2000-01-01T00:00:00', gambar_r2_key = 'live-chat/x.pdf' WHERE id = ?", (pid,))
    dihapus_r2 = []
    monkeypatch.setattr(live_chat_db.r2_storage, "delete", lambda key: dihapus_r2.append(key))
    hasil = live_chat_db.hapus_kedaluwarsa()
    assert hasil["gambar_r2_dihapus"] == 1 and dihapus_r2 == ["live-chat/x.pdf"]


def test_preview_kontak_dokumen_dan_pesan_sistem(single_tenant):
    t = single_tenant["tenant_id"]
    live_chat_db.simpan_pesan_dokumen(t, "masuk", NOMOR, "a.pdf", PDF)
    assert next(k for k in live_chat_db.list_kontak(t) if k["nomor_wa"] == NOMOR)["preview"] == "📄 Dokumen"
    live_chat_db.simpan_pesan_sistem(t, "6280000000001", "Batas penggunaan layanan melebihi batas.")
    assert next(k for k in live_chat_db.list_kontak(t) if k["nomor_wa"] == "6280000000001")["preview"].startswith("Batas penggunaan")


# ---------------------------------------------------------------- endpoint kirim-file

def test_kirim_pdf_sukses_menyimpan_mengirim_dan_memakai_kuota(single_tenant, kirim_dicatat):
    r = _unggah(single_tenant, "Penawaran.pdf", PDF, "application/pdf")
    assert r.status_code == 200, r.text
    b = r.json()
    assert b["ok"] and b["jenis"] == "dokumen" and b["nama"] == "Penawaran.pdf" and b["status_kirim"] == "terkirim"
    assert kirim_dicatat[0]["jenis"] == "dokumen" and kirim_dicatat[0]["mimetype"] == "application/pdf"
    t = single_tenant["tenant_id"]
    p = next(x for x in live_chat_db.list_pesan_thread(t, NOMOR) if x["id"] == b["id"])
    assert p["arah"] == "keluar" and p["file_nama_asli"] == "Penawaran.pdf"
    assert live_chat_db.pemakaian_media_bulan_ini(t) == len(PDF)
    k = single_tenant["client"].get("/api/live-chat/media/kuota", headers=single_tenant["headers"]).json()
    assert k["terpakai"] == len(PDF) and k["batas"] == live_chat_db.KUOTA_MEDIA_BULANAN_BYTES
    unduh = single_tenant["client"].get(f"/api/live-chat/file/{b['id']}", headers=single_tenant["headers"])
    assert unduh.status_code == 200 and unduh.content == PDF
    assert "Penawaran.pdf" in unduh.headers["content-disposition"]


def test_kirim_foto_diperkecil_dan_mengirim_bytes_yang_sama_dengan_yang_disimpan(single_tenant, kirim_dicatat):
    r = _unggah(single_tenant, "besar.jpg", _jpeg(2400), "image/jpeg")
    assert r.status_code == 200, r.text
    b = r.json()
    assert b["jenis"] == "gambar"
    data, _ = live_chat_db.get_gambar(single_tenant["tenant_id"], b["id"])
    assert kirim_dicatat[0]["ukuran"] == len(data)            # yang dikirim = yang disimpan (sesudah diperkecil)
    assert kirim_dicatat[0]["jenis"] == "gambar"


def test_kirim_file_melebihi_kuota_ditolak_429_tanpa_mengirim(single_tenant, kirim_dicatat):
    t = single_tenant["tenant_id"]
    live_chat_db.catat_pemakaian_media(t, live_chat_db.KUOTA_MEDIA_BULANAN_BYTES - 10)   # sisa 10 byte
    r = _unggah(single_tenant, "a.pdf", PDF, "application/pdf")
    assert r.status_code == 429
    assert r.json()["detail"] == live_chat_db.PESAN_KUOTA_MEDIA_KIRIM
    assert "melebihi batas" in r.json()["detail"] and "customer service" in r.json()["detail"]
    assert kirim_dicatat == []                                                            # tidak dikirim
    assert live_chat_db.pemakaian_media_bulan_ini(t) == live_chat_db.KUOTA_MEDIA_BULANAN_BYTES - 10   # tidak bertambah


@pytest.mark.parametrize("nama,isi,kode", [
    ("surat.docx", PDF, 422),                        # jenis tak didukung (Word tidak termasuk)
    ("palsu.pdf", b"bukan pdf sama sekali", 422),    # isi tidak sesuai ekstensi
    ("palsu.xlsx", PDF, 422),
    ("kosong.pdf", b"", 422),
    ("tanpaekstensi", PDF, 422),
])
def test_kirim_file_jenis_atau_isi_tak_sesuai_ditolak(single_tenant, kirim_dicatat, nama, isi, kode):
    r = _unggah(single_tenant, nama, isi)
    assert r.status_code == kode
    assert kirim_dicatat == []


def test_kirim_dokumen_lebih_dari_5mb_ditolak_413(single_tenant, kirim_dicatat):
    isi = b"%PDF" + b"0" * (live_chat_db.MAKS_UKURAN_DOKUMEN_BYTES + 1)
    r = _unggah(single_tenant, "besar.pdf", isi, "application/pdf")
    assert r.status_code == 413 and "5 MB" in r.json()["detail"]
    assert kirim_dicatat == []


def test_kirim_file_butuh_whatsapp_terhubung_dan_gagal_kirim_tidak_menyimpan(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tenant_id: False)
    assert _unggah(single_tenant, "a.pdf", PDF).status_code == 409
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tenant_id: True)

    def _gagal(*a, **k):
        raise RuntimeError("baileys mati")
    monkeypatch.setattr(router_live_chat, "kirim_media_lewat_baileys", _gagal)
    assert _unggah(single_tenant, "a.pdf", PDF).status_code == 502
    assert live_chat_db.list_pesan_thread(t, NOMOR) == [] and live_chat_db.pemakaian_media_bulan_ini(t) == 0


def test_endpoint_file_dan_kuota_butuh_login(single_tenant):
    c = single_tenant["client"]
    assert c.get("/api/live-chat/media/kuota").status_code in (401, 403)
    assert c.get("/api/live-chat/file/1").status_code in (401, 403)
    assert c.post(f"/api/live-chat/kirim-file/{NOMOR}", files={"file": ("a.pdf", PDF)}).status_code in (401, 403)
    assert c.get("/api/live-chat/file/99999", headers=single_tenant["headers"]).status_code == 404


# ---------------------------------------------------------------- file MASUK dari pelanggan (lapor_pesan)

def _lapor(t, **kw):
    dasar = dict(arah="masuk", nomor_wa=NOMOR, baileys_msg_id=kw.pop("baileys_msg_id", "M1"))
    return live_chat_baileys.lapor_pesan(t, PesanBody(**{**dasar, **kw}), x_baileys_secret="rahasia-test")


@pytest.fixture
def push_dicatat(monkeypatch):
    dicatat = []
    monkeypatch.setattr(live_chat_baileys.push_service, "kirim_ke_role",
                        lambda tid, roles, title, body, **k: dicatat.append((title, body, k.get("data"))) or 1)
    return dicatat


def test_dokumen_masuk_disimpan_dan_memicu_notifikasi(single_tenant, push_dicatat):
    t = single_tenant["tenant_id"]
    hasil = _lapor(t, jenis="dokumen", file_base64=base64.b64encode(PDF).decode(), file_mimetype="application/pdf",
                   file_nama="Invoice.pdf", baileys_msg_id="M-DOK")
    assert hasil["disimpan"] is True
    p = next(x for x in live_chat_db.list_pesan_thread(t, NOMOR) if x["jenis"] == "dokumen")
    assert p["file_nama_asli"] == "Invoice.pdf" and p["arah"] == "masuk"
    assert push_dicatat and "📄 Dokumen" in push_dicatat[0][0]


def test_dokumen_masuk_tanpa_ekstensi_memakai_mimetype_dan_jenis_tak_didukung_diabaikan(single_tenant, push_dicatat):
    t = single_tenant["tenant_id"]
    _lapor(t, jenis="dokumen", file_base64=base64.b64encode(PDF).decode(), file_mimetype="application/pdf",
           file_nama="tanpa_ekstensi", baileys_msg_id="M-2")
    assert next(x for x in live_chat_db.list_pesan_thread(t, NOMOR) if x["jenis"] == "dokumen")["file_nama_asli"] == "tanpa_ekstensi.pdf"
    hasil = _lapor(t, jenis="dokumen", file_base64=base64.b64encode(PDF).decode(), file_nama="surat.docx", baileys_msg_id="M-3")
    assert hasil["disimpan"] is False


def test_file_masuk_saat_kuota_habis_jadi_bubble_keterangan_tanpa_menyimpan_file(single_tenant, push_dicatat):
    t = single_tenant["tenant_id"]
    live_chat_db.catat_pemakaian_media(t, live_chat_db.KUOTA_MEDIA_BULANAN_BYTES)
    hasil = _lapor(t, jenis="dokumen", file_base64=base64.b64encode(PDF).decode(), file_nama="a.pdf", baileys_msg_id="M-4")
    assert hasil == {"ok": True, "disimpan": False, "ditolak": "kuota"}
    hasil2 = _lapor(t, jenis="gambar", gambar_base64=base64.b64encode(_jpeg()).decode(), gambar_mimetype="image/jpeg", baileys_msg_id="M-5")
    assert hasil2["ditolak"] == "kuota"
    pesan = live_chat_db.list_pesan_thread(t, NOMOR)
    assert [p["jenis"] for p in pesan] == ["sistem", "sistem"]
    assert all(p["isi_teks"] == live_chat_db.PESAN_KUOTA_MEDIA_MASUK for p in pesan)
    assert "melebihi batas" in pesan[0]["isi_teks"] and "customer service" in pesan[0]["isi_teks"]
    assert live_chat_db.pemakaian_media_bulan_ini(t) == live_chat_db.KUOTA_MEDIA_BULANAN_BYTES   # tidak bertambah


def test_gambar_masuk_diperkecil_dan_mengisi_kuota(single_tenant, push_dicatat):
    t = single_tenant["tenant_id"]
    _lapor(t, jenis="gambar", gambar_base64=base64.b64encode(_jpeg(2400)).decode(), gambar_mimetype="image/jpeg", baileys_msg_id="M-6")
    p = next(x for x in live_chat_db.list_pesan_thread(t, NOMOR) if x["jenis"] == "gambar")
    data, _ = live_chat_db.get_gambar(t, p["id"])
    with Image.open(io.BytesIO(data)) as im:
        assert max(im.size) <= 1600
    assert live_chat_db.pemakaian_media_bulan_ini(t) == len(data)


def test_media_ditolak_menyimpan_keterangan_alasan_lain_dan_endpoint_media_boleh(single_tenant, push_dicatat):
    t = single_tenant["tenant_id"]
    hasil = _lapor(t, jenis="media_ditolak", isi_teks="Pelanggan mengirim video. Buka di WhatsApp.", baileys_msg_id="M-7")
    assert hasil["ditolak"] == "tidak_didukung"
    assert live_chat_db.list_pesan_thread(t, NOMOR)[0]["isi_teks"] == "Pelanggan mengirim video. Buka di WhatsApp."
    assert live_chat_baileys.media_boleh(t, x_baileys_secret="rahasia-test") == {"boleh": True}
    live_chat_db.catat_pemakaian_media(t, live_chat_db.KUOTA_MEDIA_BULANAN_BYTES)
    assert live_chat_baileys.media_boleh(t, x_baileys_secret="rahasia-test") == {"boleh": False}
    with pytest.raises(HTTPException) as e:
        live_chat_baileys.media_boleh(t, x_baileys_secret="salah")
    assert e.value.status_code == 403
    assert _lapor(t, arah="keluar", jenis="media_ditolak", baileys_msg_id="M-8")["disimpan"] is False   # hanya arah masuk


def test_media_ditolak_tanpa_isi_memakai_pesan_kuota(single_tenant, push_dicatat):
    t = single_tenant["tenant_id"]
    hasil = _lapor(t, jenis="media_ditolak", baileys_msg_id="M-9")
    assert hasil["ditolak"] == "kuota"
    assert live_chat_db.list_pesan_thread(t, NOMOR)[0]["isi_teks"] == live_chat_db.PESAN_KUOTA_MEDIA_MASUK
