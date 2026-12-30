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

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from fastapi.responses import Response

import live_chat_baileys_db
import live_chat_db
from auth import require_permission
from routers.live_chat_baileys import kirim_pesan_lewat_baileys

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
    return live_chat_db.list_kontak(user["tenant_id"])


@authed_router.get("/pesan/{nomor_wa}")
def ambil_thread(nomor_wa: str, user: dict = Depends(require_permission("izin_live_chat_lihat"))):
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
