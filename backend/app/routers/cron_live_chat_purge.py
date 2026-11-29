"""routers/cron_live_chat_purge.py — Endpoint pemicu EKSTERNAL untuk
Pembersihan Bulanan Live Chat
=============================================================================
SATU-SATUNYA endpoint di sini SENGAJA TIDAK memakai sesi login/tenant sama
sekali -- pola SAMA PERSIS routers/cron_reminder.py & routers/
cron_purge_data.py, dipanggil layanan penjadwal GRATIS dari LUAR aplikasi
(mis. cron-job.org), BUKAN dari frontend.

REVISI (PERMINTAAN Owner, diseragamkan dengan jadwal Pembersihan Data
Bulanan Otomatis -- lihat data_purge_db.py/routers/cron_purge_data.py):
jadwal LAMA ("HARUS dipanggil sering, disarankan tiap 1 jam") sudah TIDAK
berlaku -- endpoint ini SEKARANG dipanggil SATU KALI SEBULAN (layanan
penjadwal dikonfigurasi dengan jadwal bulanan, tanggal 10, SAMA PERSIS
hari yang dipakai cron_purge_data.py), menghapus seluruh pesan sebelum
tanggal 1 bulan berjalan (lihat live_chat_db.hapus_kedaluwarsa()). TIDAK
ada arsip PDF (beda dari sebagian kategori cron_purge_data.py, PERMINTAAN
Owner eksplisit untuk Live Chat).

Dilindungi kunci rahasia TERPISAH (env var CRON_LIVE_CHAT_PURGE_SECRET,
diisi manual lewat dashboard Render, TIDAK PERNAH ikut git) dikirim layanan
penjadwal lewat header `X-Cron-Secret` -- secret BERBEDA dari 2 cron lain
supaya kompromi salah satu endpoint tidak otomatis membuka yang lain.
Fail-CLOSED kalau env var ini belum diisi SAMA SEKALI."""

import logging
import os

from fastapi import APIRouter, Header, HTTPException

import live_chat_db

logger = logging.getLogger("mugen.cron_live_chat_purge")

router = APIRouter(prefix="/api/cron", tags=["cron"])

_SECRET = os.environ.get("CRON_LIVE_CHAT_PURGE_SECRET", "").strip()


@router.post("/live-chat-purge")
def pemicu_pembersihan_live_chat(x_cron_secret: str | None = Header(default=None)):
    if not _SECRET or x_cron_secret != _SECRET:
        raise HTTPException(status_code=403, detail="Tidak diizinkan.")
    try:
        return live_chat_db.hapus_kedaluwarsa()
    except Exception as e:
        logger.error("Retensi Otomatis Live Chat GAGAL: %s: %s", type(e).__name__, e)
        raise HTTPException(status_code=500, detail="Pembersihan gagal, lihat log server.")
