"""routers/cron_settlement_faspay.py — Endpoint pemicu EKSTERNAL Settlement
Faspay OTOMATIS harian (jam 00:05 WIB, untuk hari kemarin)
=============================================================================
Pola SAMA PERSIS routers/cron_pos_upload.py: TIDAK memakai sesi login,
dipanggil layanan penjadwal GRATIS dari LUAR aplikasi (cron-job.org) lewat
header `X-Cron-Secret`. Secret TERPISAH dari cron lain (env var
CRON_SETTLEMENT_FASPAY_SECRET, diisi manual di dashboard Render, TIDAK
PERNAH ikut git). Fail-CLOSED kalau env var belum diisi.

Logika lengkap: faspay_settlement_db.py::jalankan_settlement_otomatis()."""

import logging
import os

from fastapi import APIRouter, Header, HTTPException

import faspay_settlement_db

logger = logging.getLogger("mugen.cron_settlement_faspay")

router = APIRouter(prefix="/api/cron", tags=["cron"])

_SECRET = os.environ.get("CRON_SETTLEMENT_FASPAY_SECRET", "").strip()


@router.post("/settlement-faspay-harian")
def pemicu_settlement_faspay_harian(x_cron_secret: str | None = Header(default=None)):
    if not _SECRET or x_cron_secret != _SECRET:
        raise HTTPException(status_code=403, detail="Tidak diizinkan.")
    try:
        return faspay_settlement_db.jalankan_settlement_otomatis()
    except Exception as e:
        logger.error("Settlement Faspay otomatis GAGAL: %s: %s", type(e).__name__, e)
        raise HTTPException(status_code=500, detail="Settlement otomatis gagal, lihat log server.")
