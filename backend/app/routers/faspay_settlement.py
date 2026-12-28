"""routers/faspay_settlement.py — Settlement Faspay per Terminal (Tenant)
=============================================================================
Endpoint tenant-login -- SELALU di-scope tenant_id dari akun login (pola
SAMA PERSIS routers/booking.py::list_transaksi_gateway()), TIDAK PERNAH
menerima tenant_id dari parameter request. "Terminal" = tenant (keputusan
eksplisit Owner) -- lihat faspay_settlement_db.py untuk arsitektur lengkap.

`require_menu_read("settlement_faspay")`: LIHAT (preview/list/detail).
TIDAK ADA endpoint tulis untuk tenant: settlement dibuat OTOMATIS oleh sistem
jam 00:05 WIB untuk hari sebelumnya (routers/cron_settlement_faspay.py).
Submit manual SENGAJA dihapus (PERMINTAAN Owner) supaya tidak ada transaksi
yang masuk setelah tenant men-submit di tengah hari dan terlewat dari
settlement."""

from fastapi import APIRouter, Depends, HTTPException

import faspay_settlement_db
from auth import require_menu_read

router = APIRouter(prefix="/api/settlement-faspay", tags=["settlement-faspay"])


@router.get("/preview")
def preview_settlement(tanggal: str, user: dict = Depends(require_menu_read("settlement_faspay"))):
    return faspay_settlement_db.preview_settlement(user["tenant_id"], tanggal)


@router.get("")
def list_settlement(status: str = None, tanggal_mulai: str = None, tanggal_selesai: str = None,
                     tanggal: str = None, user: dict = Depends(require_menu_read("settlement_faspay"))):
    return faspay_settlement_db.list_settlements(
        tenant_id=user["tenant_id"], status=status, tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
        tanggal=tanggal,
    )


@router.get("/hari-berjalan")
def hari_berjalan(user: dict = Depends(require_menu_read("settlement_faspay"))):
    """Transaksi hari ini (WIB) toko ini, belum direkap -- hanya membaca."""
    return faspay_settlement_db.preview_hari_berjalan(user["tenant_id"])


@router.get("/{settlement_id}")
def detail_settlement(settlement_id: int, user: dict = Depends(require_menu_read("settlement_faspay"))):
    settlement = faspay_settlement_db.get_settlement(settlement_id, tenant_id=user["tenant_id"])
    if settlement is None:
        raise HTTPException(status_code=404, detail="Settlement tidak ditemukan.")
    return settlement
