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


class TandaiBody(BaseModel):
    tanggal_mulai: str | None = None
    tanggal_selesai: str | None = None
    uang_masuk_diharapkan: int | None = None
    potongan_persen_diharapkan: float | None = None
    catatan: str | None = None


@router.get("")
def daftar_transfer(tanggal_mulai: str = None, tanggal_selesai: str = None,
                    user: dict = Depends(require_superadmin)):
    try:
        return transfer_tenant_db.hitung_per_tenant(tanggal_mulai or None, tanggal_selesai or None)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/potongan")
def daftar_potongan(user: dict = Depends(require_superadmin)):
    """{tenant_id: persen} -- dipakai kolom Potongan di Manajemen Tenant."""
    return {str(k): v for k, v in transfer_tenant_db.get_semua_potongan().items()}


@router.get("/riwayat")
def riwayat(tenant_id: int = None, limit: int = 100, user: dict = Depends(require_superadmin)):
    return transfer_tenant_db.riwayat_transfer(tenant_id=tenant_id, limit=limit)


@router.post("/{tenant_id}/tandai-ditransfer")
def tandai_ditransfer(tenant_id: int, body: TandaiBody, user: dict = Depends(require_superadmin)):
    try:
        hasil = transfer_tenant_db.tandai_ditransfer(
            tenant_id, user.get("username") or "-",
            tanggal_mulai=body.tanggal_mulai or None, tanggal_selesai=body.tanggal_selesai or None,
            uang_masuk_diharapkan=body.uang_masuk_diharapkan,
            persen_diharapkan=body.potongan_persen_diharapkan, catatan=body.catatan,
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except transfer_tenant_db.DataBerubahError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    tenant = tenant_db.get_tenant(tenant_id) or {}
    superadmin_audit_db.catat(
        user["username"], "tandai_transfer_tenant", tenant_id=tenant_id, tenant_slug=tenant.get("slug"),
        detail=f"uang masuk {hasil['uang_masuk']}, potongan {hasil['potongan_persen']}% ({hasil['nominal_potongan']}), "
               f"ditransfer {hasil['jumlah_transfer']}")
    return hasil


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
