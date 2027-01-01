"""routers/live_chat.py — FITUR BARU "Live Chat": Inbox WhatsApp customer
terintegrasi (lihat docstring live_chat_db.py untuk arsitektur lengkap)
=============================================================================
PERMINTAAN Owner: Live Chat HANYA lewat koneksi WhatsApp Web sendiri (lihat
routers/live_chat_baileys.py, library Baileys) -- jalur webhook Fonnte +
fallback kirimnya (whatsapp_service.kirim_whatsapp()) SUDAH DIHAPUS TOTAL
dari modul ini. Fonnte TETAP dipakai whatsapp_service.py untuk reminder/
OTP/notifikasi booking otomatis -- SAMA SEKALI TIDAK terpengaruh perubahan
ini, modul itu tidak diubah sedikit pun.

`authed_router` (/api/live-chat): require_permission("izin_live_chat_lihat")
-- lihat permissions.py. Daftar kontak, thread per nomor, kirim balasan
(lewat routers/live_chat_baileys.py::kirim_pesan_lewat_baileys(), WAJIB
tenant sudah tersambung Baileys -- lihat kirim_balasan() di bawah), serve
gambar."""

import logging
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel
from fastapi.responses import Response

import live_chat_baileys_db
import live_chat_db
import live_chat_jendela
from auth import require_permission
from routers.live_chat_baileys import kirim_media_lewat_baileys, kirim_pesan_lewat_baileys

logger = logging.getLogger("mugen.live_chat")

authed_router = APIRouter(prefix="/api/live-chat", tags=["live-chat"])


class KirimBalasanBody(BaseModel):
    pesan: str
    # FITUR BARU Reply WhatsApp (kutipan pesan, PERMINTAAN Owner): id
    # live_chat_pesan (KITA sendiri, bukan baileys_msg_id) dari pesan yang
    # sedang dibalas -- diisi widget Live Chat saat Admin menekan tombol
    # "reply" pada sebuah bubble. None (default) = pesan biasa, tanpa
    # kutipan, perilaku LAMA tidak berubah sama sekali.
    balas_ke_pesan_id: int | None = None


class PentingBody(BaseModel):
    penting: bool


@authed_router.get("/kontak")
def ambil_kontak(user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    live_chat_jendela.beri_tahu_aktif(user["tenant_id"])  # jam malam: sidecar tahu aplikasi sedang dipakai
    return live_chat_db.list_kontak(user["tenant_id"])


@authed_router.get("/pesan/{nomor_wa}")
def ambil_thread(nomor_wa: str,
                 limit: int | None = Query(None, ge=1, le=live_chat_db.BATAS_HALAMAN_THREAD),
                 sebelum_id: int | None = Query(None, ge=0),
                 setelah_id: int | None = Query(None, ge=0),
                 ids_cek: str | None = Query(None, max_length=1200),
                 tandai_dibaca: bool = True,
                 user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    # OPTIMASI Live Chat ala WhatsApp (PERMINTAAN Owner): parameter OPSIONAL -- TANPA satupun di antara
    # `limit`/`sebelum_id`/`setelah_id` perilakunya PERSIS seperti sebelumnya (list 200 pesan terbaru; dipakai halaman
    # penuh Inbox). Dengan salah satunya, respons berbentuk objek `{pesan, ada_lebih_lama, ada_lebih_baru, status, hilang}`:
    #   limit            -> `limit` pesan terbaru (muat awal, mis. 10)
    #   sebelum_id=X     -> halaman pesan lebih lama dari id X (scroll ke atas, mis. limit=20)
    #   setelah_id=X     -> HANYA pesan baru setelah id X (sinkron inkremental / reconnect)
    #   ids_cek=1,2,3    -> status terkini id yang sudah di-cache klien + daftar `hilang` (sudah dihapus server)
    #   tandai_dibaca=0  -> jangan tandai thread "sudah dibaca" (sinkron latar belakang cache thread yang TIDAK sedang
    #                       dibuka, atau halaman pesan lama saat scroll)
    live_chat_jendela.beri_tahu_aktif(user["tenant_id"])  # jam malam: sidecar tahu aplikasi sedang dipakai
    if limit is None and sebelum_id is None and setelah_id is None:
        return _ambil_thread_lengkap(nomor_wa, user)
    tenant_id = user["tenant_id"]
    halaman = live_chat_db.list_pesan_thread_halaman(tenant_id, nomor_wa, limit or 10, sebelum_id, setelah_id)
    cek = live_chat_db.cek_pesan_thread(tenant_id, nomor_wa, (ids_cek or "").split(",") if ids_cek else [])
    halaman["status"] = cek["status"]
    halaman["hilang"] = cek["hilang"]
    if tandai_dibaca:
        live_chat_db.tandai_dibuka(tenant_id, nomor_wa)
        live_chat_db.tandai_dibaca_wa_asli(tenant_id, nomor_wa)
    return halaman


def _ambil_thread_lengkap(nomor_wa: str, user: dict):
    pesan = live_chat_db.list_pesan_thread(user["tenant_id"], nomor_wa)
    # PERMINTAAN Owner: retensi otomatis dihitung SEJAK thread ini dibuka di
    # Rivoir (bukan sejak pesan dibuat) -- ditandai SETELAH baca, supaya
    # thread yang baru pertama kali dibuka tetap menampilkan isinya dulu.
    live_chat_db.tandai_dibuka(user["tenant_id"], nomor_wa)
    # BUGFIX (audit lanjutan -- membuka thread di Rivoir TIDAK menghilangkan
    # badge unread kalau belum dibalas): tandai_dibuka() di atas HANYA
    # menulis dibuka_di_rivoir_at (dipakai hapus_gambar_sudah_dibaca() untuk
    # retensi, lihat docstring-nya) -- TIDAK PERNAH menyentuh
    # dibaca_hingga_waktu, yaitu field yang SUNGGUHAN dipakai live_chat_db.
    # list_kontak() menghitung `belum_dibuka` (lihat _batas_dibaca_gabungan()).
    # Sebelum perbaikan ini, staff membuka thread di Rivoir tanpa membalas
    # TIDAK PERNAH menghilangkan badge unread-nya -- status "sudah dibaca"
    # SEBELUMNYA hanya bisa terjadi lewat balasan 'keluar' atau event
    # "sudah dibaca" dari WhatsApp asli (linked-device, tandai_dibaca_wa_
    # asli() lewat routers/live_chat_baileys.py). SEKARANG: membuka thread
    # ini DI RIVOIR SENDIRI juga dianggap "sudah dibaca" -- reuse fungsi
    # YANG SAMA (tersimpan di live_chat_kontak_meta.dibaca_hingga_waktu,
    # BUKAN cuma di frontend, jadi bertahan lintas reload/re-buka Live Chat).
    # pages/live_chat.js::_bukaThread() dan live_chat_widget.js::_bukaThread()
    # SUDAH memanggil _muatKontak() tepat setelah ini (komentar di kedua
    # tempat itu sudah mengantisipasi perbaikan ini) -- TIDAK ADA perubahan
    # frontend yang diperlukan sama sekali.
    live_chat_db.tandai_dibaca_wa_asli(user["tenant_id"], nomor_wa)
    return pesan


@authed_router.post("/kirim/{nomor_wa}")
def kirim_balasan(nomor_wa: str, body: KirimBalasanBody,
                   user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    if not body.pesan.strip():
        raise HTTPException(status_code=422, detail="Pesan tidak boleh kosong.")
    live_chat_jendela.beri_tahu_aktif(user["tenant_id"])  # jam malam: sidecar tahu aplikasi sedang dipakai
    # PERMINTAAN Owner: Live Chat HANYA lewat Baileys -- Fonnte sudah tidak
    # ada jalur fallback-nya lagi di sini sama sekali (lihat docstring
    # modul). Tenant WAJIB sudah tersambung (status 'tersambung', scan QR
    # dulu lewat kartu "Hubungkan WhatsApp" di halaman Live Chat) sebelum
    # bisa kirim balasan sama sekali.
    if not live_chat_baileys_db.kirim_terpasang(user["tenant_id"]):
        # REVISI (kartu "Hubungkan WhatsApp" dipindah dari halaman ini ke
        # menu WhatsApp, lihat pages/whatsapp.js): pesan error diperbarui
        # supaya tidak lagi merujuk "kartu di atas" yang sudah tidak ada.
        raise HTTPException(status_code=409, detail="WhatsApp toko belum terhubung -- hubungkan dulu lewat menu WhatsApp sebelum mengirim pesan.")
    # FITUR BARU Reply WhatsApp (PERMINTAAN Owner): resolve pesan asli DULU
    # (sebelum kirim) -- kalau id yang dikirim frontend TERNYATA tidak valid
    # (sudah dihapus percakapannya, atau percakapan lain -- get_pesan_
    # untuk_balas_manual() diskop ketat ke nomor_wa yang sama), gagal diam-
    # diam jadi pesan BIASA tanpa kutipan (TIDAK menggagalkan pengiriman
    # pesan itu sendiri sama sekali -- "Jangan merusak pengiriman pesan
    # biasa").
    asal = None
    if body.balas_ke_pesan_id is not None:
        asal = live_chat_db.get_pesan_untuk_balas_manual(user["tenant_id"], nomor_wa, body.balas_ke_pesan_id)
    try:
        baileys_msg_id = kirim_pesan_lewat_baileys(
            user["tenant_id"], nomor_wa, body.pesan,
            reply_message_id=asal["baileys_msg_id"] if asal else None,
        )
    except Exception as e:
        logger.error("Gagal kirim lewat Baileys tenant_id=%s: %s: %s", user["tenant_id"], type(e).__name__, e)
        raise HTTPException(status_code=502, detail="Gagal mengirim WhatsApp lewat koneksi Baileys.")
    balas_ke_fallback_teks, balas_ke_fallback_jenis = live_chat_db._snapshot_balas_ke(asal)
    pesan_id = live_chat_db.simpan_pesan_teks_keluar(
        user["tenant_id"], nomor_wa, body.pesan, baileys_msg_id,
        balas_ke_pesan_id=asal["id"] if asal else None,
        balas_ke_fallback_teks=balas_ke_fallback_teks,
        balas_ke_fallback_jenis=balas_ke_fallback_jenis,
    )
    # `id` + `status_kirim` dipakai frontend (Tahap 2) untuk mencocokkan pembaruan status kirim
    # (status bisa sudah 'diterima'/'dibaca' kalau ack WhatsApp tiba lebih dulu dari penyimpanan).
    return {"ok": True, "id": pesan_id, "status_kirim": live_chat_db.get_status_kirim(user["tenant_id"], pesan_id)}


@authed_router.get("/media/kuota")
def kuota_media(user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    """Pemakaian media (foto + dokumen, terkirim + diterima) bulan ini vs batas per tenant."""
    return live_chat_db.status_kuota_media(user["tenant_id"])


# Tanda awal isi file (magic bytes) -- mencegah file lain yang hanya DIBERI ekstensi .pdf/.xlsx.
_TANDA_FILE = {
    "pdf": (b"%PDF",),
    "xlsx": (b"PK\x03\x04",),
    "xls": (b"\xd0\xcf\x11\xe0", b"PK\x03\x04"),  # .xls lama (OLE) -- sebagian "xls" sebenarnya xlsx
    "jpg": (b"\xff\xd8\xff",), "jpeg": (b"\xff\xd8\xff",),
    "png": (b"\x89PNG",),
    "webp": (b"RIFF",),
}


@authed_router.post("/kirim-file/{nomor_wa}")
def kirim_file(nomor_wa: str, file: UploadFile = File(...),
                user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    """FITUR BARU Kirim File (PERMINTAAN Owner): foto (JPG/PNG/WebP, SELALU diperkecil lagi di server),
    PDF, atau Excel (XLS/XLSX, maks. 5 MB). Dibatasi kuota media per tenant per bulan -- melebihi kuota
    ditolak SEBELUM dikirim (429). Foto yang disimpan & dikirim adalah bytes yang SAMA (sesudah diperkecil)."""
    tenant_id = user["tenant_id"]
    if not live_chat_baileys_db.kirim_terpasang(tenant_id):
        raise HTTPException(status_code=409, detail="WhatsApp toko belum terhubung -- hubungkan dulu lewat menu WhatsApp sebelum mengirim file.")
    nama = (file.filename or "").strip()
    ext = nama.rsplit(".", 1)[-1].lower() if "." in nama else ""
    if ext in live_chat_db.GAMBAR_EXT_KE_CONTENT_TYPE:
        jenis = "gambar"
    elif ext in live_chat_db.DOKUMEN_EXT_KE_CONTENT_TYPE:
        jenis = "dokumen"
    else:
        raise HTTPException(status_code=422, detail="Format file tidak didukung. Gunakan foto (JPG/PNG/WebP), PDF, atau Excel (XLS/XLSX).")
    konten = file.file.read(live_chat_db.MAKS_UKURAN_GAMBAR_BYTES + 1)
    if len(konten) > live_chat_db.MAKS_UKURAN_GAMBAR_BYTES or (jenis == "dokumen" and len(konten) > live_chat_db.MAKS_UKURAN_DOKUMEN_BYTES):
        batas = live_chat_db.MAKS_UKURAN_DOKUMEN_BYTES if jenis == "dokumen" else live_chat_db.MAKS_UKURAN_GAMBAR_BYTES
        raise HTTPException(status_code=413, detail=f"Ukuran file maksimal {batas // (1024 * 1024)} MB.")
    if not konten:
        raise HTTPException(status_code=422, detail="File kosong.")
    if not any(konten.startswith(t) for t in _TANDA_FILE.get(ext, ())):
        raise HTTPException(status_code=422, detail="Isi file tidak sesuai dengan jenisnya.")
    try:
        if jenis == "gambar":
            siap = live_chat_db.siapkan_gambar_untuk_simpan(nama, konten)
            kirim_bytes, ukuran, mimetype, nama_kirim = siap["konten"], siap["ukuran"], siap["content_type"], siap["nama_file"]
        else:
            siap = None
            nama_unik, mimetype = live_chat_db.validasi_dokumen(nama, konten)
            kirim_bytes, ukuran, nama_kirim = konten, len(konten), live_chat_db._bersihkan_nama_asli(nama, nama_unik)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    if not live_chat_db.media_boleh(tenant_id, ukuran):
        raise HTTPException(status_code=429, detail=live_chat_db.PESAN_KUOTA_MEDIA_KIRIM)
    try:
        baileys_msg_id = kirim_media_lewat_baileys(tenant_id, nomor_wa, nama_kirim, mimetype, kirim_bytes, jenis)
    except Exception as e:
        logger.error("Gagal kirim file lewat Baileys tenant_id=%s: %s: %s", tenant_id, type(e).__name__, e)
        raise HTTPException(status_code=502, detail="Gagal mengirim file lewat koneksi WhatsApp.")
    if jenis == "gambar":
        pesan_id = live_chat_db.simpan_pesan_gambar_keluar(tenant_id, nomor_wa, nama, konten, baileys_msg_id, siap=siap)
    else:
        pesan_id = live_chat_db.simpan_pesan_dokumen(tenant_id, "keluar", nomor_wa, nama, konten, baileys_msg_id=baileys_msg_id)
    return {"ok": True, "id": pesan_id, "jenis": jenis, "status_kirim": live_chat_db.get_status_kirim(tenant_id, pesan_id),
            "nama": nama_kirim if jenis == "dokumen" else None, "ukuran": ukuran}


@authed_router.get("/file/{pesan_id}")
def ambil_dokumen(pesan_id: int, user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    data, content_type, nama_asli = live_chat_db.get_dokumen(user["tenant_id"], pesan_id)
    if data is None:
        raise HTTPException(status_code=404, detail="File tidak ditemukan.")
    nama_aman = (nama_asli or "file").replace('"', "").replace("\r", "").replace("\n", "")
    return Response(content=data, media_type=content_type,
                    headers={"Content-Disposition": f'inline; filename="{nama_aman}"; filename*=UTF-8\'\'{quote(nama_aman)}',
                             "Cache-Control": "private, max-age=300"})


@authed_router.get("/gambar/{pesan_id}")
def ambil_gambar(pesan_id: int, user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    data, content_type = live_chat_db.get_gambar(user["tenant_id"], pesan_id)
    if data is None:
        raise HTTPException(status_code=404, detail="Gambar tidak ditemukan.")
    return Response(content=data, media_type=content_type)


@authed_router.get("/gambar/{pesan_id}/thumbnail")
def ambil_gambar_thumbnail(pesan_id: int, user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    """FITUR BARU Dukungan Gambar Masuk -- Thumbnail Otomatis (PERMINTAAN
    Owner): placeholder kecil yang ditampilkan SEGERA (lihat pages/
    live_chat.js::_bungkusGambar()) -- gambar resolusi PENUH (ambil_gambar()
    di atas, TIDAK diubah) hanya diunduh saat ikon download diklik."""
    data, content_type = live_chat_db.get_gambar_thumbnail(user["tenant_id"], pesan_id)
    if data is None:
        raise HTTPException(status_code=404, detail="Thumbnail tidak ditemukan.")
    return Response(content=data, media_type=content_type)


# FITUR BARU Menu Aksi per percakapan (PERMINTAAN Owner): "Tandai Penting"
# (toggle, tersimpan permanen lintas reload) + "Hapus" (permanen, bukan
# sekadar sembunyikan). Izin SAMA PERSIS endpoint lain di router ini
# (izin_live_chat_lihat) -- TIDAK dibuat izin granular baru supaya tidak
# menambah cakupan di luar permintaan.
@authed_router.put("/kontak/{nomor_wa}/penting")
def ubah_penting(nomor_wa: str, body: PentingBody,
                  user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    live_chat_db.set_penting(user["tenant_id"], nomor_wa, body.penting)
    return {"ok": True}


@authed_router.delete("/kontak/{nomor_wa}")
def hapus_kontak(nomor_wa: str, user: dict = Depends(require_permission("izin_live_chat_lihat"))):
    jumlah = live_chat_db.hapus_percakapan(user["tenant_id"], nomor_wa)
    return {"ok": True, "pesan_dihapus": jumlah}
