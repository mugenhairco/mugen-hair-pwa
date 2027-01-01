"""routers/live_chat_baileys.py — FITUR Live Chat via Baileys (WhatsApp Web sendiri)
=============================================================================
Lihat docstring live_chat_baileys_db.py untuk latar belakang & arsitektur
lengkap (kenapa ini ada -- Live Chat sekarang HANYA lewat Baileys, jalur
Fonnte-nya sudah dihapus total). Dua router di sini:

1. `authed_router` (/api/live-chat/baileys, require_permission("izin_live_
   chat_lihat") -- SAMA PERSIS gerbang routers/live_chat.py): dipanggil
   FRONTEND (pages/live_chat.js) -- status koneksi, gambar QR, mulai
   connect, putuskan. Endpoint di sini MEMPROKSI ke service Node.js
   terpisah (BAILEYS_SERVICE_URL) lewat HTTP biasa (requests, SAMA pola
   whatsapp_service.py) -- backend Python TIDAK PERNAH bicara protokol
   WhatsApp sendiri, murni penerus perintah + penyimpan status/sesi.

2. `internal_router` (/api/internal/baileys, dilindungi header
   X-Baileys-Secret, pola SAMA PERSIS routers/cron_reminder.py): dipanggil
   SERVICE BAILEYS (bukan frontend, TIDAK ADA sesi login) -- ambil/simpan
   sesi login, lapor perubahan status, lapor pesan masuk/keluar.

Fail-CLOSED kalau BAILEYS_INTERNAL_SECRET belum diisi (pola sama
cron_reminder.py) -- endpoint internal menolak SEMUA permintaan, bukan
menyala tanpa proteksi. BAILEYS_SERVICE_URL kosong -> authed_router
mengembalikan status "belum_terhubung" apa adanya -- Live Chat tidak bisa
kirim/terima apa pun sampai dikonfigurasi (TIDAK ada fallback Fonnte lagi,
lihat docstring live_chat_baileys_db.py).

Klien HTTP ke service Baileys (retry, konstanta URL/timeout,
kirim_pesan_lewat_baileys()) ada di modul top-level `baileys_client.py`
(lihat docstring di sana) -- whatsapp_service.py (fallback OTP/reminder)
juga memakainya, modul top-level TIDAK import dari routers.* jadi
klien-nya harus ada di luar file ini. `kirim_pesan_lewat_baileys()` di
bawah TETAP ada di sini sebagai wrapper tipis supaya routers/live_chat.py
(satu-satunya pemanggil eksternal) tidak perlu diubah."""

import base64
import logging
import os
from typing import Literal
from urllib.parse import quote

import requests
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel

import baileys_client
import desktop_stream
import live_chat_baileys_db
import live_chat_db
import push_service
from auth import require_permission

logger = logging.getLogger("mugen.live_chat_baileys")

def _kirim_notif(tertunda: bool, *args, **kwargs):
    """push_service.kirim_ke_role() kecuali pesan ini `tertunda` (sempat ditahan sidecar di jam malam) -- notifikasinya
    diganti SATU ringkasan, lihat ringkasan_tertunda(). `push_service` dicari saat dipanggil (bukan saat import)."""
    if tertunda:
        return 0
    return push_service.kirim_ke_role(*args, **kwargs)


authed_router = APIRouter(prefix="/api/live-chat/baileys", tags=["live-chat-baileys"])
internal_router = APIRouter(prefix="/api/internal/baileys", tags=["live-chat-baileys-internal"])

_INTERNAL_SECRET = os.environ.get("BAILEYS_INTERNAL_SECRET", "").strip()


def _wajib_secret_internal(x_baileys_secret: str | None):
    if not _INTERNAL_SECRET or x_baileys_secret != _INTERNAL_SECRET:
        raise HTTPException(status_code=403, detail="Tidak diizinkan.")


def kirim_pesan_lewat_baileys(tenant_id: int, nomor_wa: str, pesan: str,
                               reply_message_id: str | None = None) -> str:
    """Dipanggil routers/live_chat.py::kirim_balasan() KHUSUS kalau tenant
    ini sudah berstatus 'tersambung' (live_chat_baileys_db.kirim_terpasang()
    -- dicek PEMANGGIL, bukan di sini). Wrapper tipis ke baileys_client.py
    (lihat docstring modul ini) -- Live Chat TIDAK override parameter retry
    apa pun, jadi perilakunya PERSIS sama seperti sebelum ekstraksi."""
    return baileys_client.kirim_pesan_lewat_baileys(tenant_id, nomor_wa, pesan, reply_message_id=reply_message_id)


def kirim_media_lewat_baileys(tenant_id: int, nomor_wa: str, nama_file: str, mimetype: str, konten: bytes,
                               jenis: str) -> str:
    """Wrapper tipis ke baileys_client.kirim_media_lewat_baileys() (pola sama kirim_pesan_lewat_baileys())."""
    return baileys_client.kirim_media_lewat_baileys(tenant_id, nomor_wa, nama_file, mimetype, konten, jenis)


# ---------------------------------------------------------------------------
# authed_router -- dipanggil frontend (pages/live_chat.js)
# ---------------------------------------------------------------------------

@authed_router.get("/status")
def ambil_status(user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    # PERMINTAAN Owner: baileys-service SEKARANG selalu bangun (plan/
    # konfigurasinya tidak lagi auto-tidur) -- pancingan "pancing_bangun_
    # di_latar()" yang sebelumnya dipanggil di sini pada SETIAP polling ~3
    # detik dari frontend (pages/whatsapp.js) DIHAPUS, tidak ada lagi
    # alasan membangunkannya. Kalau suatu saat baileys-service auto-tidur
    # lagi, request_baileys_retry() (baileys_client.py) tetap jadi jaring
    # pengaman REAKTIF untuk kirim pesan (coba ulang kalau 502/503) --
    # endpoint ini TIDAK perlu memancingnya lagi secara proaktif.
    return live_chat_baileys_db.get_status(user["tenant_id"])


@authed_router.post("/connect")
def mulai_connect(user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    if not baileys_client.BAILEYS_SERVICE_URL:
        raise HTTPException(status_code=503, detail="Service Baileys belum dikonfigurasi.")
    try:
        resp = baileys_client.request_baileys_retry("POST", f"/tenant/{user['tenant_id']}/connect")
        resp.raise_for_status()
    except Exception as e:
        logger.error("Gagal memulai connect Baileys tenant_id=%s: %s: %s", user["tenant_id"], type(e).__name__, e)
        raise HTTPException(status_code=502, detail="Gagal menghubungi service Baileys.")
    return live_chat_baileys_db.get_status(user["tenant_id"])


@authed_router.post("/putuskan")
def putuskan(user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    if baileys_client.BAILEYS_SERVICE_URL:
        try:
            requests.post(
                f"{baileys_client.BAILEYS_SERVICE_URL}/tenant/{user['tenant_id']}/putuskan",
                timeout=baileys_client.TIMEOUT_DETIK)
        except Exception as e:
            # Best-effort -- tetap hapus sesi di sisi kita walau service
            # Baileys sedang tidak bisa dihubungi (mis. sudah mati), supaya
            # Owner tidak "terjebak" tidak bisa memutuskan dari UI.
            logger.warning("Gagal memberi tahu service Baileys soal putuskan tenant_id=%s: %s",
                            user["tenant_id"], e)
    live_chat_baileys_db.hapus_sesi(user["tenant_id"])
    return {"ok": True}


@authed_router.get("/qr.png")
def ambil_qr_png(user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    import io

    import qrcode
    from fastapi.responses import Response

    status = live_chat_baileys_db.get_status(user["tenant_id"])
    if status["status"] != live_chat_baileys_db.STATUS_MENUNGGU_SCAN:
        raise HTTPException(status_code=404, detail="Tidak ada kode QR aktif saat ini.")
    # Engine GOWA (lihat docstring index.js) ngasih PNG yang sudah dirender
    # sendiri -- balas APA ADANYA, jangan di-render ulang. Jalur qrcode.make()
    # di bawah TETAP ada untuk engine lama (whatsmeow-node) yang cuma ngasih
    # string mentah -- dua jalur ini TIDAK PERNAH aktif bersamaan.
    if status["qr_image_base64"]:
        return Response(content=base64.b64decode(status["qr_image_base64"]), media_type="image/png")
    if not status["qr_data"]:
        raise HTTPException(status_code=404, detail="Tidak ada kode QR aktif saat ini.")
    img = qrcode.make(status["qr_data"])
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")


# ---------------------------------------------------------------------------
# internal_router -- dipanggil service Baileys (Node.js), BUKAN frontend
# ---------------------------------------------------------------------------

class SesiBody(BaseModel):
    auth_state: str


class StatusBody(BaseModel):
    status: str
    qr_data: str | None = None
    # BARU (migrasi engine Baileys -> GOWA): PNG QR base64 apa adanya --
    # lihat komentar panjang di postgres_schema.py & live_chat_baileys_db.py.
    qr_image_base64: str | None = None
    nomor_tersambung: str | None = None


class DibacaBody(BaseModel):
    nomor_wa: str


class AckBody(BaseModel):
    """Kabar status pesan KELUAR dari WhatsApp (GOWA `message.ack`), sudah diterjemahkan
    baileys-service/ack.js::parseAck() ke dua nilai: 'diterima' (centang 2) atau 'dibaca'
    (centang 2 biru). `raw` = cuplikan payload mentah untuk diagnosis format ack di log."""
    baileys_msg_ids: list[str]
    status: Literal["diterima", "dibaca"]
    raw: str | None = None


class KontakItemBody(BaseModel):
    nomor_wa: str
    nama: str


class KontakBody(BaseModel):
    kontak: list[KontakItemBody]


class PesanBody(BaseModel):
    arah: str  # 'masuk' / 'keluar'
    nomor_wa: str
    nama_kontak: str | None = None
    isi_teks: str | None = None  # None untuk jenis='gambar' tanpa caption
    baileys_msg_id: str
    # BUGFIX (laporan Owner): detik epoch UTC dari WhatsApp sendiri
    # (msg.messageTimestamp di baileys-service/index.js) -- BUKAN kapan
    # Rivoir memprosesnya. Opsional (None kalau service lama belum
    # mengirim field ini) supaya tidak crash kalau redeploy baileys-service
    # tertunda dibanding backend -- fallback ke waktu proses seperti
    # sebelumnya, lihat lapor_pesan() di bawah.
    waktu_wa_epoch: int | None = None
    # FITUR BARU Jendela Malam (PERMINTAAN Owner): True = pesan ini sempat DITAHAN sidecar (jam malam, tidak ada aplikasi
    # aktif) dan baru dikirim sekarang -- disimpan seperti biasa TANPA notifikasi push/SSE per pesan (sidecar mengirim
    # SATU notifikasi ringkasan lewat /ringkasan). Default False = perilaku lama tidak berubah.
    tertunda: bool = False
    # FITUR BARU Dukungan Gambar Masuk (PERMINTAAN Owner): "teks" (default,
    # perilaku LAMA tidak berubah) atau "gambar" -- lihat cabang baru di
    # lapor_pesan() di bawah.
    jenis: str = "teks"
    gambar_base64: str | None = None
    gambar_mimetype: str | None = None
    # FITUR BARU Terima File (PDF/Excel): jenis='dokumen' membawa isinya di sini; jenis=
    # 'media_ditolak' = baileys-service melewati unduhan karena kuota media bulanan habis.
    file_base64: str | None = None
    file_mimetype: str | None = None
    file_nama: str | None = None
    # FITUR BARU Reply WhatsApp (kutipan pesan, PERMINTAAN Owner): diisi
    # baileys-service dari field webhook GOWA sendiri (`replied_to_id`/
    # `quoted_body`, lihat index.js::_teruskanPesan()) KALAU pesan ini
    # SENDIRI adalah balasan atas pesan lain -- None (default) utk pesan
    # biasa. Diresolve lewat live_chat_db.resolve_balas_ke() di bawah.
    balas_ke_baileys_msg_id: str | None = None
    balas_ke_teks_fallback: str | None = None


# Mimetype WhatsApp (selalu JPEG untuk foto biasa, kadang PNG/WebP untuk
# stiker/gambar lain) -> ekstensi yang dikenal live_chat_db.GAMBAR_EXT_KE_
# CONTENT_TYPE (dipakai r2_storage.validasi_dan_beri_nama() lewat simpan_
# pesan_gambar_masuk()) -- fallback "jpg" (format WhatsApp paling umum)
# kalau mimetype tidak dikenal/tidak dikirim.
_EXT_DARI_MIMETYPE_WA = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


@internal_router.get("/tersambung")
def list_tersambung(x_baileys_secret: str | None = Header(default=None)):
    """Dipanggil index.js SEKALI saat proses baileys-service baru boot --
    lihat docstring live_chat_baileys_db.list_tenant_tersambung() untuk
    kenapa ini perlu (socket aktif cuma hidup di memori proses Node.js,
    hilang tiap restart/redeploy walau auth_state tersimpan aman), dan
    kenapa `nomor_tersambung` ikut dikembalikan (dipakai index.js mencari
    ulang device GOWA yang benar lewat GET /devices kalau device_id
    custom hilang setelah restart)."""
    _wajib_secret_internal(x_baileys_secret)
    return {"tenant": live_chat_baileys_db.list_tenant_tersambung()}


@internal_router.get("/sesi/{tenant_id}")
def ambil_sesi(tenant_id: int, x_baileys_secret: str | None = Header(default=None)):
    _wajib_secret_internal(x_baileys_secret)
    return {"auth_state": live_chat_baileys_db.get_auth_state(tenant_id)}


@internal_router.put("/sesi/{tenant_id}")
def simpan_sesi(tenant_id: int, body: SesiBody, x_baileys_secret: str | None = Header(default=None)):
    _wajib_secret_internal(x_baileys_secret)
    live_chat_baileys_db.set_auth_state(tenant_id, body.auth_state)
    return {"ok": True}


@internal_router.post("/status/{tenant_id}")
def lapor_status(tenant_id: int, body: StatusBody, x_baileys_secret: str | None = Header(default=None)):
    _wajib_secret_internal(x_baileys_secret)
    if body.status == live_chat_baileys_db.STATUS_MENUNGGU_SCAN and (body.qr_data or body.qr_image_base64):
        live_chat_baileys_db.set_qr(tenant_id, qr_data=body.qr_data, qr_image_base64=body.qr_image_base64)
    elif body.status == live_chat_baileys_db.STATUS_TERSAMBUNG:
        live_chat_baileys_db.set_tersambung(tenant_id, body.nomor_tersambung or "")
    elif body.status == live_chat_baileys_db.STATUS_TERPUTUS:
        live_chat_baileys_db.set_terputus(tenant_id)
    return {"ok": True}


@internal_router.post("/pesan/{tenant_id}")
def lapor_pesan(tenant_id: int, body: PesanBody, x_baileys_secret: str | None = Header(default=None)):
    """SATU endpoint generik untuk SEMUA event pesan yang dilihat Baileys --
    baik pesan MASUK dari customer, maupun pesan KELUAR (baik yang dikirim
    lewat Rivoir sendiri atau diketik manual dari HP toko -- Baileys tidak
    bisa membedakan ASAL-nya, cuma kita yang tahu lewat baileys_msg_id,
    lihat docstring simpan_pesan_teks_keluar() di live_chat_db.py).

    tenant_id di sini SUDAH dipastikan sedang berstatus 'tersambung'
    Baileys SEBELUM endpoint ini dipanggil (dijaga service Baileys sendiri
    -- cuma mengirim event untuk socket yang memang sedang aktif).

    REVISI Dukungan Gambar Masuk (PERMINTAAN Owner): jenis='gambar' + arah
    == 'masuk' SEKARANG didukung (lihat cabang baru di bawah). jenis=
    'gambar' + arah == 'keluar' (gambar dikirim MANUAL dari HP toko)
    SENGAJA BELUM didukung -- di luar cakupan permintaan ini (gambar
    MASUK dari customer) -- diabaikan dengan aman alih-alih disimpan
    dengan arah yang salah (simpan_pesan_gambar_masuk() SELALU menulis
    arah='masuk')."""
    _wajib_secret_internal(x_baileys_secret)

    def _url_notif(nomor_wa: str) -> str:
        # PERMINTAAN Owner ("arahkan ke chat yang diklik"): bawa nomor_wa
        # lewat query string (BUKAN bagian dari hash route -- router.js tidak
        # pernah membacanya, jadi aman dari ambiguitas parsing route) supaya
        # app.js bisa langsung membuka thread ini di widget Live Chat begitu
        # app dibuka fresh dari notifikasi (lihat app.js/live_chat_widget.js
        # ::bukaKontak()). Base "/app/" WAJIB absolut -- lihat BUGFIX besar
        # di service-worker.js::notificationclick, url relatif ("#/live-chat"
        # polos) pernah ter-resolve ke "/app/service-worker.js" itu sendiri.
        return f"/app/?live_chat_nomor={quote(nomor_wa)}#/live-chat"

    if body.jenis == "media_ditolak":
        # baileys-service melewati unduhan file pelanggan karena kuota media bulanan habis
        # (lihat /media-boleh): cukup tampilkan keterangan di percakapan.
        if body.arah != "masuk":
            return {"ok": True, "disimpan": False}
        # `isi_teks` terisi = alasan lain (jenis tak didukung / terlalu besar / suara / video);
        # kosong = kuota media bulanan habis.
        keterangan = (body.isi_teks or "").strip()[:300] or live_chat_db.PESAN_KUOTA_MEDIA_MASUK
        live_chat_db.simpan_pesan_sistem(tenant_id, body.nomor_wa, keterangan, body.baileys_msg_id)
        _kirim_notif(body.tertunda,
            tenant_id, ["admin", "staff"], "Live Chat", keterangan,
            url=_url_notif(body.nomor_wa), jenis="live_chat_masuk",
            data={"nomor_wa": body.nomor_wa, "nama_kontak": body.nama_kontak, "jenis": "sistem",
                  "isi_teks": keterangan, "arah": "masuk"},
        )
        return {"ok": True, "disimpan": True, "ditolak": "kuota" if not body.isi_teks else "tidak_didukung"}

    if body.jenis == "dokumen":
        if body.arah != "masuk" or not body.file_base64:
            return {"ok": True, "disimpan": False}
        konten = base64.b64decode(body.file_base64)
        if not live_chat_db.media_boleh(tenant_id, len(konten)):
            live_chat_db.simpan_pesan_sistem(tenant_id, body.nomor_wa, live_chat_db.PESAN_KUOTA_MEDIA_MASUK, body.baileys_msg_id)
            return {"ok": True, "disimpan": False, "ditolak": "kuota"}
        nama = body.file_nama or "dokumen"
        if "." not in nama:  # nama dari WhatsApp bisa tanpa ekstensi -- turunkan dari mimetype
            nama += "." + {v: k for k, v in live_chat_db.DOKUMEN_EXT_KE_CONTENT_TYPE.items()}.get(body.file_mimetype or "", "pdf")
        balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis = live_chat_db.resolve_balas_ke(
            tenant_id, body.nomor_wa, body.balas_ke_baileys_msg_id, body.balas_ke_teks_fallback)
        try:
            live_chat_db.simpan_pesan_dokumen(
                tenant_id, "masuk", body.nomor_wa, nama, konten, baileys_msg_id=body.baileys_msg_id,
                nama_kontak=body.nama_kontak, balas_ke_pesan_id=balas_ke_pesan_id,
                balas_ke_fallback_teks=balas_ke_fallback_teks, balas_ke_fallback_jenis=balas_ke_fallback_jenis)
        except ValueError as e:  # jenis/ukuran tidak didukung (mis. > 5 MB, .xls) -- diabaikan, bukan 500
            logger.info("Dokumen masuk diabaikan tenant=%s: %s", tenant_id, e)
            return {"ok": True, "disimpan": False}
        identitas = live_chat_db.ambil_nama_kontak(tenant_id, body.nomor_wa) or body.nomor_wa
        _kirim_notif(body.tertunda,
            tenant_id, ["admin", "staff"], f"{identitas}: 📄 Dokumen", "", url=_url_notif(body.nomor_wa),
            jenis="live_chat_masuk",
            data={"nomor_wa": body.nomor_wa, "nama_kontak": body.nama_kontak, "jenis": "dokumen", "isi_teks": None,
                  "arah": "masuk"},
        )
        return {"ok": True, "disimpan": True}

    if body.jenis == "stiker":
        # FITUR BARU Terima Stiker: WebP kecil disimpan apa adanya (tanpa diperkecil supaya animasi tetap).
        if body.arah != "masuk" or not body.gambar_base64:
            return {"ok": True, "disimpan": False}
        konten = base64.b64decode(body.gambar_base64)
        try:
            live_chat_db.validasi_stiker(konten)
        except ValueError as e:
            logger.info("Stiker masuk diabaikan tenant=%s: %s", tenant_id, e)
            return {"ok": True, "disimpan": False}
        if not live_chat_db.media_boleh(tenant_id, len(konten)):
            live_chat_db.simpan_pesan_sistem(tenant_id, body.nomor_wa, live_chat_db.PESAN_KUOTA_MEDIA_MASUK, body.baileys_msg_id)
            return {"ok": True, "disimpan": False, "ditolak": "kuota"}
        balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis = live_chat_db.resolve_balas_ke(
            tenant_id, body.nomor_wa, body.balas_ke_baileys_msg_id, body.balas_ke_teks_fallback)
        live_chat_db.simpan_pesan_stiker_masuk(
            tenant_id, body.nomor_wa, body.nama_kontak, konten, baileys_msg_id=body.baileys_msg_id,
            balas_ke_pesan_id=balas_ke_pesan_id, balas_ke_fallback_teks=balas_ke_fallback_teks,
            balas_ke_fallback_jenis=balas_ke_fallback_jenis)
        identitas = live_chat_db.ambil_nama_kontak(tenant_id, body.nomor_wa) or body.nomor_wa
        _kirim_notif(body.tertunda,
            tenant_id, ["admin", "staff"], f"{identitas}: 🙂 Stiker",
            "", url=_url_notif(body.nomor_wa), jenis="live_chat_masuk",
            data={"nomor_wa": body.nomor_wa, "nama_kontak": body.nama_kontak, "jenis": "gambar", "isi_teks": None,
                  "arah": "masuk"},
        )
        return {"ok": True, "disimpan": True}

    if body.jenis == "gambar":
        if body.arah != "masuk" or not body.gambar_base64:
            return {"ok": True, "disimpan": False}
        konten = base64.b64decode(body.gambar_base64)
        ext = _EXT_DARI_MIMETYPE_WA.get(body.gambar_mimetype or "", "jpg")
        balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis = live_chat_db.resolve_balas_ke(
            tenant_id, body.nomor_wa, body.balas_ke_baileys_msg_id, body.balas_ke_teks_fallback)
        # Foto diperkecil dulu (sama seperti foto keluar), lalu kuota dicek dengan ukuran SESUDAH diperkecil.
        try:
            siap = live_chat_db.siapkan_gambar_untuk_simpan(f"whatsapp-image.{ext}", konten)
        except ValueError as e:
            logger.info("Gambar masuk diabaikan tenant=%s: %s", tenant_id, e)
            return {"ok": True, "disimpan": False}
        if not live_chat_db.media_boleh(tenant_id, siap["ukuran"]):
            live_chat_db.simpan_pesan_sistem(tenant_id, body.nomor_wa, live_chat_db.PESAN_KUOTA_MEDIA_MASUK, body.baileys_msg_id)
            return {"ok": True, "disimpan": False, "ditolak": "kuota"}
        live_chat_db.simpan_pesan_gambar_masuk(
            tenant_id, body.nomor_wa, body.nama_kontak, f"whatsapp-image.{ext}", konten,
            baileys_msg_id=body.baileys_msg_id,
            balas_ke_pesan_id=balas_ke_pesan_id,
            balas_ke_fallback_teks=balas_ke_fallback_teks,
            balas_ke_fallback_jenis=balas_ke_fallback_jenis,
            siap=siap,
        )
        # PERMINTAAN Owner: identitas pengirim + cuplikan pesan digabung jadi
        # SATU baris judul notifikasi (bukan judul+body terpisah) -- di iOS,
        # WebKit MEMAKSA sisip baris "from Rivoir" sendiri tepat setelah
        # judul (tidak bisa dihilangkan/diganti, lihat investigasi terkait),
        # jadi body dikosongkan supaya hasil akhirnya persis 2 baris: "Nama:
        # cuplikan pesan" lalu "from Rivoir" -- bukan 3 baris seperti
        # sebelumnya.
        #
        # BUGFIX (laporan Owner: notifikasi tampil nomor HP padahal daftar
        # kontak Live Chat sudah tampil nama): `body.nama_kontak` di sini
        # adalah field payload webhook PER-PESAN, yang SELALU kosong sejak
        # migrasi GOWA -- BUKAN nama hasil sinkronisasi address book yang
        # dipakai daftar kontak (live_chat_kontak_meta, lihat list_kontak()).
        # Lookup eksplisit lewat ambil_nama_kontak() supaya sumbernya SAMA.
        identitas = live_chat_db.ambil_nama_kontak(tenant_id, body.nomor_wa) or body.nomor_wa
        _kirim_notif(body.tertunda,
            tenant_id, ["admin", "staff"], f"{identitas}: 📷 Gambar",
            "", url=_url_notif(body.nomor_wa), jenis="live_chat_masuk",
            data={"nomor_wa": body.nomor_wa, "nama_kontak": body.nama_kontak, "jenis": "gambar", "isi_teks": None,
                  "arah": "masuk"},
        )
        return {"ok": True, "disimpan": True}

    if body.arah == "keluar":
        if live_chat_db.baileys_msg_id_sudah_tersimpan(body.baileys_msg_id):
            # Echo dari pesan yang baru saja dikirim LEWAT Rivoir sendiri
            # (routers/live_chat.py::kirim_balasan() sudah menyimpannya saat
            # kirim) -- abaikan, JANGAN disimpan dobel.
            return {"ok": True, "disimpan": False}
        balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis = live_chat_db.resolve_balas_ke(
            tenant_id, body.nomor_wa, body.balas_ke_baileys_msg_id, body.balas_ke_teks_fallback)
        live_chat_db.simpan_pesan_teks_keluar(
            tenant_id, body.nomor_wa, body.isi_teks, body.baileys_msg_id, body.waktu_wa_epoch,
            balas_ke_pesan_id=balas_ke_pesan_id,
            balas_ke_fallback_teks=balas_ke_fallback_teks,
            balas_ke_fallback_jenis=balas_ke_fallback_jenis,
        )
        # BUGFIX (laporan Owner: balasan manual dari HP toko sudah tersimpan
        # & muncul di Live Chat, TAPI baru muncul setelah pindah menu lalu
        # balik lagi -- tidak "disuntik" langsung ke tab yang sedang
        # terbuka): beda dari pesan MASUK (lihat di bawah), cabang ini
        # SEBELUMNYA tidak pernah memicu push sama sekali, padahal
        # app.js/live_chat.js::suntikPesanMasuk() (lihat pola "suntik diam-
        # diam" yang sudah ada) tidak peduli arah pesannya -- cukup
        # dikirimi push jenis="live_chat_masuk" supaya tab yang terbuka
        # langsung memuat ulang thread/kontak itu tanpa pindah menu.
        # PERMINTAAN Owner (REVISI): staf toko sendiri yang mengirim pesan
        # ini -- tidak perlu diberi tahu lewat notifikasi sistem soal
        # pesannya sendiri. notifikasi_sistem=False melewati showNotification()
        # di service-worker.js TAPI relay "suntik diam-diam" ke tab yang
        # terbuka (di atas) TETAP jalan seperti biasa.
        _kirim_notif(body.tertunda,
            tenant_id, ["admin", "staff"], "Live Chat",
            f"Pesan terkirim ke {body.nomor_wa} dari HP toko",
            url=_url_notif(body.nomor_wa), jenis="live_chat_masuk",
            data={"nomor_wa": body.nomor_wa, "nama_kontak": None, "jenis": "teks", "isi_teks": body.isi_teks,
                  "arah": "keluar"},
            notifikasi_sistem=False,
        )
        return {"ok": True, "disimpan": True}

    # arah == 'masuk' -- selalu simpan & picu notifikasi push identitas
    # pengirim (nama kontak kalau ada, nomor HP kalau tidak) digabung cuplikan
    # pesan jadi SATU baris judul (lihat catatan di cabang "gambar" di atas
    # soal kenapa body dikosongkan dan kenapa lookup lewat ambil_nama_kontak()
    # -- WebKit iOS memaksa sisip "from Rivoir" tepat setelah judul, jadi
    # digabung di sini supaya tetap cuma 2 baris).
    balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis = live_chat_db.resolve_balas_ke(
        tenant_id, body.nomor_wa, body.balas_ke_baileys_msg_id, body.balas_ke_teks_fallback)
    live_chat_db.simpan_pesan_teks_masuk(
        tenant_id, body.nomor_wa, body.nama_kontak, body.isi_teks, body.waktu_wa_epoch,
        baileys_msg_id=body.baileys_msg_id,
        balas_ke_pesan_id=balas_ke_pesan_id,
        balas_ke_fallback_teks=balas_ke_fallback_teks,
        balas_ke_fallback_jenis=balas_ke_fallback_jenis,
    )
    preview = body.isi_teks if len(body.isi_teks) <= 80 else body.isi_teks[:77] + "..."
    identitas = live_chat_db.ambil_nama_kontak(tenant_id, body.nomor_wa) or body.nomor_wa
    _kirim_notif(body.tertunda,
        tenant_id, ["admin", "staff"], f"{identitas}: {preview}",
        "", url=_url_notif(body.nomor_wa), jenis="live_chat_masuk",
        data={"nomor_wa": body.nomor_wa, "nama_kontak": body.nama_kontak, "jenis": "teks", "isi_teks": body.isi_teks,
              "arah": "masuk"},
    )
    return {"ok": True, "disimpan": True}


# FITUR BARU Sinkronisasi Status Belum Dibaca (PERMINTAAN Owner, WhatsApp
# asli <-> Live Chat Rivoir): dipanggil baileys-service begitu linked-device
# WhatsApp LAIN (termasuk HP toko sendiri) membaca chat ini -- lihat
# baileys-service/index.js, listener "chats.update" (unreadCount turun ke
# 0). SENGAJA TIDAK memicu push_service.kirim_ke_role() (tidak perlu
# notifikasi sistem untuk ini, akan berisik -- cukup update status, badge
# "Belum Dibaca" di Live Chat disegarkan lewat polling ringan frontend yang
# SUDAH ada, lihat pages/live_chat.js/live_chat_widget.js).
class RingkasanBody(BaseModel):
    jumlah: int


@internal_router.post("/ringkasan/{tenant_id}")
def ringkasan_tertunda(tenant_id: int, body: RingkasanBody, x_baileys_secret: str | None = Header(default=None)):
    """FITUR BARU Jendela Malam (PERMINTAAN Owner): sidecar selesai membilas pesan yang tertahan semalam (disimpan
    TANPA notifikasi per-pesan) -> SATU notifikasi ringkasan ke HP/PWA (Web Push) dan aplikasi desktop (SSE).
    `data.arah` = "ringkasan" (BUKAN "masuk") supaya frontend TIDAK membunyikan pengingat 1 menit untuk ini, hanya
    menyegarkan daftar kontak/badge."""
    _wajib_secret_internal(x_baileys_secret)
    jumlah = max(0, min(int(body.jumlah), 9999))
    if jumlah <= 0:
        return {"ok": True, "dikirim": False}
    teks = "1 pesan baru semalam" if jumlah == 1 else f"{jumlah} pesan baru semalam"
    push_service.kirim_ke_role(
        tenant_id, ["admin", "staff"], "Live Chat", teks,
        url="/app/#/live-chat", jenis="live_chat_masuk",
        data={"arah": "ringkasan", "jumlah": jumlah},
    )
    return {"ok": True, "dikirim": True}


@internal_router.post("/dibaca/{tenant_id}")
def lapor_dibaca(tenant_id: int, body: DibacaBody, x_baileys_secret: str | None = Header(default=None)):
    _wajib_secret_internal(x_baileys_secret)
    live_chat_db.tandai_dibaca_wa_asli(tenant_id, body.nomor_wa)
    return {"ok": True}


@internal_router.post("/ack/{tenant_id}")
def lapor_ack(tenant_id: int, body: AckBody, x_baileys_secret: str | None = Header(default=None)):
    """FITUR BARU Status Kirim ala WhatsApp (Tahap 2): dipanggil baileys-service tiap kali
    WhatsApp mengabari pesan KELUAR sudah masuk ke penerima ('diterima') atau dibaca
    ('dibaca'). Hanya menaikkan status (lihat live_chat_db.update_status_kirim()); TIDAK
    memicu push/notifikasi apa pun. Cuplikan `raw` dicatat di log supaya format ack GOWA
    yang sebenarnya bisa diperiksa dari log backend."""
    _wajib_secret_internal(x_baileys_secret)
    diperbarui = live_chat_db.update_status_kirim(tenant_id, body.baileys_msg_ids, body.status)
    ditemukan = live_chat_db.ambil_pesan_keluar_by_baileys_ids(tenant_id, body.baileys_msg_ids)
    # Ack yang tiba SEBELUM pesannya tersimpan (kirim_balasan() mengirim dulu baru menyimpan)
    # dititipkan sebentar dan diterapkan saat pesannya disimpan.
    id_ditemukan = {r["baileys_msg_id"] for r in ditemukan}
    for mid in body.baileys_msg_ids:
        if mid not in id_ditemukan:
            live_chat_db.catat_ack_tertunda(tenant_id, mid, body.status)
    if diperbarui:
        # Kabar langsung ke aplikasi desktop (SSE) supaya ikon status berubah tanpa polling.
        desktop_stream.publish(tenant_id, ["admin", "staff"], {
            "type": "live-chat-status",
            "pesan": [{"id": r["id"], "nomor_wa": r["nomor_wa"], "status": r["status_kirim"]} for r in ditemukan],
        })
    logger.info("ACK tenant=%s status=%s ids=%d diperbarui=%d raw=%s", tenant_id, body.status,
                len(body.baileys_msg_ids), diperbarui, (body.raw or "")[:300])
    return {"ok": True, "diperbarui": diperbarui}


@internal_router.get("/media-boleh/{tenant_id}")
def media_boleh(tenant_id: int, x_baileys_secret: str | None = Header(default=None)):
    """Cek ringan SEBELUM baileys-service mengunduh file pelanggan dari GOWA: kuota media bulanan
    tenant ini masih ada? (hemat bandwidth -- file yang pasti ditolak tidak perlu diunduh/dikirim)."""
    _wajib_secret_internal(x_baileys_secret)
    return {"boleh": live_chat_db.media_boleh(tenant_id, 0)}


@internal_router.post("/kontak/{tenant_id}")
def lapor_kontak(tenant_id: int, body: KontakBody, x_baileys_secret: str | None = Header(default=None)):
    """FITUR BARU Nama Kontak Live Chat (PERMINTAAN Owner: "nama kontak
    yang sudah tersimpan di WA toko tampil di Live Chat") -- dipanggil
    baileys-service (index.js::_sinkronKontak()) setelah device tersambung
    dan berkala sesudahnya, membawa daftar {nomor_wa, nama} hasil GET
    /user/my/contacts GOWA (address book HP toko). Lihat docstring
    live_chat_db.py::simpan_nama_kontak_massal()."""
    _wajib_secret_internal(x_baileys_secret)
    live_chat_db.simpan_nama_kontak_massal(tenant_id, [item.model_dump() for item in body.kontak])
    return {"ok": True}
