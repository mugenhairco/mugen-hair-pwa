"""routers/cron_pos_upload.py — Endpoint pemicu EKSTERNAL untuk Upload
Otomatis Transaksi Hari Ini -> Rekap sebelum pergantian hari (23:59 WIB)
=============================================================================
SATU-SATUNYA endpoint di sini SENGAJA TIDAK memakai sesi login/tenant sama
sekali -- pola SAMA PERSIS routers/cron_reminder.py/cron_purge_data.py,
dipanggil layanan penjadwal GRATIS dari LUAR aplikasi (mis. cron-job.org),
BUKAN dari frontend. Lihat rekap_gabungan_db.py::
jalankan_upload_otomatis_harian() untuk logika lengkap.

PERMINTAAN Owner: "Jika kasir tidak melakukan upload manual, sistem harus
otomatis meng-upload seluruh transaksi yang belum di-upload sebelum
pergantian hari" -- dijadwalkan cron-job.org PERSIS jam 23:59 WIB
(pengaturan jadwal itu sendiri di luar kode, lihat README > Deployment).

Dilindungi kunci rahasia TERPISAH dari cron lain (env var
CRON_POS_UPLOAD_SECRET, diisi manual lewat dashboard Render, TIDAK PERNAH
ikut git) dikirim layanan penjadwal lewat header `X-Cron-Secret` -- secret
BERBEDA supaya kompromi salah satu endpoint tidak otomatis membuka yang
lain. Fail-CLOSED kalau env var ini belum diisi SAMA SEKALI."""

import logging
import os

from fastapi import APIRouter, Header, HTTPException

import rekap_gabungan_db

logger = logging.getLogger("mugen.cron_pos_upload")

router = APIRouter(prefix="/api/cron", tags=["cron"])

_SECRET = os.environ.get("CRON_POS_UPLOAD_SECRET", "").strip()


@router.post("/upload-transaksi-harian")
def pemicu_upload_transaksi_harian(x_cron_secret: str | None = Header(default=None)):
    if not _SECRET or x_cron_secret != _SECRET:
        raise HTTPException(status_code=403, detail="Tidak diizinkan.")
    try:
        return rekap_gabungan_db.jalankan_upload_otomatis_harian()
    except Exception as e:
        logger.error("Upload Otomatis Transaksi Harian GAGAL: %s: %s", type(e).__name__, e)
        raise HTTPException(status_code=500, detail="Upload otomatis gagal, lihat log server.")
