"""routers/transfer_tenant_superadmin.py — Uang yang harus ditransfer ke tenant (Super Admin)
=============================================================================
Lihat transfer_tenant_db.py. KHUSUS Super Admin."""

from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import superadmin_audit_db
import tenant_db
import transfer_tenant_db
from auth import require_superadmin

router = APIRouter(prefix="/api/superadmin/transfer-tenant", tags=["transfer-tenant-superadmin"])


class PotonganBody(BaseModel):
    persen: float


@router.get("")
def daftar_transfer(tanggal_mulai: str = None, tanggal_selesai: str = None,
                    user: dict = Depends(require_superadmin)):
    try:
        return transfer_tenant_db.hitung_per_tenant(tanggal_mulai or None, tanggal_selesai or None)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.put("/{tenant_id}/potongan")
def ubah_potongan(tenant_id: int, body: PotonganBody, user: dict = Depends(require_superadmin)):
    tenant = tenant_db.get_tenant(tenant_id)
    if tenant is None:
        raise HTTPException(status_code=404, detail="Toko tidak ditemukan.")
    lama = transfer_tenant_db.get_potongan_persen(tenant_id)
    try:
        baru = transfer_tenant_db.set_potongan_persen(tenant_id, body.persen, user.get("username") or "-")
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    superadmin_audit_db.catat(user["username"], "ubah_potongan_transfer_tenant", tenant_id=tenant_id,
                               tenant_slug=tenant.get("slug"), detail=f"potongan {lama}% -> {baru}%")
    return {"tenant_id": tenant_id, "potongan_persen": float(baru)}
