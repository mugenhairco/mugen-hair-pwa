"""test_live_chat_notifikasi_push.py — PERBAIKAN NOTIFIKASI LIVE CHAT
(PERMINTAAN Owner: "tampil lebih profesional ... berfungsi normal seperti
aplikasi pesan modern")
=============================================================================
Cakupan: judul notifikasi push untuk pesan MASUK (teks & gambar) di
routers/live_chat_baileys.py::lapor_pesan() -- HARUS identitas pengirim
(nama kontak kalau ada, nomor HP kalau tidak) DIGABUNG cuplikan pesan jadi
SATU baris judul (pemisah ": ", BUKAN koma -- PERMINTAAN Owner), body
dikosongkan (di iOS, WebKit memaksa sisip baris "from Rivoir" sendiri
tepat setelah judul dan tidak bisa dihilangkan -- digabung di sini supaya
hasil akhirnya tetap cuma 2 baris, bukan 3) -- dan `url` payload-nya HARUS
url absolut ("/app/...") membawa query `live_chat_nomor` (BUKAN fragment
hash polos seperti "#/live-chat" -- itu akar masalah notifikasi diklik
malah membuka service-worker.js sebagai teks mentah, lihat BUGFIX di
service-worker.js::notificationclick).

BUGFIX PENTING (laporan Owner: notifikasi tampil nomor HP padahal daftar
kontak Live Chat sudah tampil nama): identitas judul HARUS diambil lewat
live_chat_db.ambil_nama_kontak() (sumber SAMA dengan list_kontak(), yaitu
live_chat_kontak_meta hasil sinkronisasi address book) -- BUKAN dari
body.nama_kontak (field payload webhook PER-PESAN yang SELALU kosong sejak
migrasi GOWA). Test di bawah SENGAJA mengisi body.nama_kontak dengan nilai
yang BEDA dari live_chat_kontak_meta (atau None) untuk membuktikan field
itu benar-benar diabaikan."""

import push_service
import live_chat_db
from routers import live_chat_baileys
from routers.live_chat_baileys import PesanBody


def _catat_push(monkeypatch):
    panggilan = {}

    def _catat(tid, roles, title, body, url=None, jenis=None, data=None, notifikasi_sistem=True):
        panggilan["tenant_id"] = tid
        panggilan["roles"] = roles
        panggilan["title"] = title
        panggilan["body"] = body
        panggilan["url"] = url
        panggilan["jenis"] = jenis
        panggilan["data"] = data
        panggilan["notifikasi_sistem"] = notifikasi_sistem
        return 1

    monkeypatch.setattr(push_service, "kirim_ke_role", _catat)
    return panggilan


def test_pesan_masuk_dengan_nama_kontak_tersinkron_judul_pakai_nama(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    panggilan = _catat_push(monkeypatch)
    # Simulasikan nama sudah tersinkron ke live_chat_kontak_meta (sumber
    # yang sama dipakai daftar kontak Live Chat).
    live_chat_db.simpan_nama_kontak_massal(tenant_id, [{"nomor_wa": "6281111111111", "nama": "Andi Saputra"}])

    # body.nama_kontak SENGAJA diisi nilai BEDA (push name webhook, bukan
    # dari address book) -- harus diabaikan total, bukti bug sudah benar.
    body = PesanBody(arah="masuk", nomor_wa="6281111111111", nama_kontak="pushname-salah",
                      isi_teks="Halo, apakah bisa booking besok?", baileys_msg_id="msg-1")
    live_chat_baileys.lapor_pesan(tenant_id, body, x_baileys_secret="rahasia-test")

    # Judul HARUS identitas (dari live_chat_kontak_meta, BUKAN body.nama_
    # kontak) + cuplikan pesan digabung satu baris, pemisah ": " (bukan
    # koma), tidak ada embel-embel apa pun. Body dikosongkan.
    assert panggilan["title"] == "Andi Saputra: Halo, apakah bisa booking besok?"
    assert "pushname-salah" not in panggilan["title"]
    assert panggilan["title"].startswith("Andi Saputra: ")  # pemisah ": ", BUKAN "Andi Saputra, "
    assert panggilan["body"] == ""
    assert panggilan["data"]["arah"] == "masuk"  # FITUR BARU Suara Notifikasi


def test_pesan_masuk_tanpa_nama_kontak_tersinkron_judul_nomor_hp(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    panggilan = _catat_push(monkeypatch)

    # Tidak ada baris live_chat_kontak_meta untuk nomor ini -- ambil_nama_
    # kontak() mengembalikan None, judul harus fallback ke nomor HP, WALAU
    # body.nama_kontak kebetulan terisi (tetap harus diabaikan).
    body = PesanBody(arah="masuk", nomor_wa="6282222222222", nama_kontak="pushname-lain",
                      isi_teks="Halo, apakah masih buka?", baileys_msg_id="msg-2")
    live_chat_baileys.lapor_pesan(tenant_id, body, x_baileys_secret="rahasia-test")

    # TIDAK boleh ada keterangan seperti "Nomor tidak dikenal" -- nomor HP
    # ditampilkan apa adanya sebagai identitas pengirim, digabung pesan.
    assert panggilan["title"] == "6282222222222: Halo, apakah masih buka?"
    assert "pushname-lain" not in panggilan["title"]
    assert "tidak dikenal" not in panggilan["title"].lower()


def test_pesan_masuk_url_notifikasi_absolut_bawa_nomor_wa(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    panggilan = _catat_push(monkeypatch)

    body = PesanBody(arah="masuk", nomor_wa="6283333333333", nama_kontak="Siti",
                      isi_teks="Tes", baileys_msg_id="msg-3")
    live_chat_baileys.lapor_pesan(tenant_id, body, x_baileys_secret="rahasia-test")

    # BUGFIX utama: url WAJIB absolut ("/app/..."), TIDAK PERNAH fragment
    # hash polos ("#/live-chat") -- clients.openWindow()/WindowClient.
    # navigate() meresolusi url relatif terhadap SCRIPT service worker
    # sendiri, bukan root app, dan berakhir membuka service-worker.js.
    assert panggilan["url"].startswith("/app/")
    assert not panggilan["url"].startswith("#")
    # Membawa nomor_wa supaya app.js bisa langsung membuka thread yang
    # bersangkutan (lihat live_chat_widget.js::bukaKontak()).
    assert "live_chat_nomor=6283333333333" in panggilan["url"]
    assert panggilan["url"].endswith("#/live-chat")


def test_pesan_gambar_masuk_judul_identitas_pengirim_saja(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    panggilan = _catat_push(monkeypatch)

    konten_png_1x1 = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
        b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    live_chat_db.simpan_nama_kontak_massal(tenant_id, [{"nomor_wa": "6284444444444", "nama": "Budi"}])
    import base64
    body = PesanBody(arah="masuk", nomor_wa="6284444444444", nama_kontak="pushname-salah",
                      baileys_msg_id="msg-4", jenis="gambar",
                      gambar_base64=base64.b64encode(konten_png_1x1).decode(), gambar_mimetype="image/png")
    live_chat_baileys.lapor_pesan(tenant_id, body, x_baileys_secret="rahasia-test")

    assert panggilan["title"] == "Budi: 📷 Gambar"
    assert panggilan["body"] == ""
    assert panggilan["url"].startswith("/app/")
    assert "live_chat_nomor=6284444444444" in panggilan["url"]
    assert panggilan["notifikasi_sistem"] is True  # default -- notifikasi TETAP tampil untuk pesan masuk
    # FITUR BARU Suara Notifikasi: `data.arah` membedakan pesan MASUK (bunyi)
    # dari KELUAR/HP toko (tidak bunyi) -- lihat app.js, listener push.
    assert panggilan["data"]["arah"] == "masuk"


def test_pesan_keluar_dari_hp_toko_tidak_tampilkan_notifikasi_sistem(single_tenant, monkeypatch):
    """PERMINTAAN Owner: balasan manual dari HP toko tidak perlu notifikasi
    sistem (staf toko sendiri yang mengirim) -- TAPI relay "suntik diam-
    diam" ke tab yang terbuka (jenis="live_chat_masuk" + `data`) tetap
    harus jalan seperti biasa, supaya Live Chat yang sedang terbuka di tab
    lain tetap langsung menampilkan pesan itu tanpa pindah menu."""
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    panggilan = _catat_push(monkeypatch)

    body = PesanBody(arah="keluar", nomor_wa="6285555555555", isi_teks="Baik, ditunggu ya.",
                      baileys_msg_id="msg-keluar-1")
    live_chat_baileys.lapor_pesan(tenant_id, body, x_baileys_secret="rahasia-test")

    assert panggilan["notifikasi_sistem"] is False
    # Relay "suntik diam-diam" TIDAK ikut dimatikan -- cuma banner sistemnya.
    assert panggilan["jenis"] == "live_chat_masuk"
    assert panggilan["data"]["isi_teks"] == "Baik, ditunggu ya."
    # FITUR BARU Suara Notifikasi: arah="keluar" -- app.js TIDAK memutar suara
    # untuk pesan yang dikirim manual dari HP toko sendiri.
    assert panggilan["data"]["arah"] == "keluar"
