"""routers/jobdesk.py — /api/jobdesk/* (FITUR Kru (OB): Pekerjaan/checklist)
=============================================================================
Hak akses:
- admin (Owner): akses PENUH tanpa syarat.
- staff (Admin) dengan izin_pekerjaan_kelola: CRUD master jobdesk +
  penugasan ke Kru + lihat checklist/riwayat SEMUA Kru (oversight).
- Kru (akun role='staff' + barber_id terhubung, lihat auth.require_kru):
  HANYA self-service -- checklist miliknya sendiri, tandai selesai, riwayat
  miliknya sendiri. TIDAK PERNAH bisa CRUD master ataupun lihat data Kru
  lain (endpoint di bawah memaksa barber_id = user['barber_id'] sendiri,
  bukan dari query/body)."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import jobdesk_db
from auth import require_kru, require_permission

router = APIRouter(prefix="/api/jobdesk", tags=["jobdesk"])


# ---------------------------------------------------------------------------
# Owner/Admin: kelola master jobdesk + penugasan
# ---------------------------------------------------------------------------

class JobdeskBody(BaseModel):
    nama: str
    barber_id: int | None = None
    jenis: str = "satu_kali"
    jam_mulai_pengulangan: str | None = None
    interval_menit: int | None = None


class JobdeskUpdateBody(BaseModel):
    nama: str | None = None
    aktif: bool | None = None
    barber_id: int | None = None
    hapus_penugasan: bool = False
    jenis: str | None = None
    jam_mulai_pengulangan: str | None = None
    interval_menit: int | None = None


@router.get("")
def list_jobdesk(barber_id: int = None, user: dict = Depends(require_permission("izin_pekerjaan_kelola"))):
    return jobdesk_db.get_jobdesk_list(user["tenant_id"], barber_id=barber_id)


@router.get("/daftar-kru")
def daftar_kru(user: dict = Depends(require_permission("izin_pekerjaan_kelola"))):
    """Dropdown "Tugaskan ke Kru" (Kelola Pekerjaan) -- endpoint SENDIRI
    (bukan /api/input-data/karyawan) supaya akun staff yang HANYA diberi
    izin_pekerjaan_kelola (tanpa izin_input_data_lihat) tetap bisa memilih
    Kru tanpa perlu izin menu lain."""
    import database as db
    return [k for k in db.get_karyawan(tenant_id=user["tenant_id"]) if (k.get("jabatan") or "barber") == "kru"]


@router.post("")
def tambah_jobdesk(body: JobdeskBody, user: dict = Depends(require_permission("izin_pekerjaan_kelola"))):
    try:
        new_id = jobdesk_db.tambah_jobdesk(
            body.nama, user["tenant_id"], barber_id=body.barber_id, jenis=body.jenis,
            jam_mulai_pengulangan=body.jam_mulai_pengulangan, interval_menit=body.interval_menit,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return jobdesk_db.get_jobdesk(new_id)


@router.put("/{jobdesk_id}")
def update_jobdesk(jobdesk_id: int, body: JobdeskUpdateBody,
                    user: dict = Depends(require_permission("izin_pekerjaan_kelola"))):
    try:
        jobdesk_db.update_jobdesk(
            jobdesk_id, user["tenant_id"], nama=body.nama, aktif=body.aktif,
            barber_id=body.barber_id, hapus_penugasan=body.hapus_penugasan,
            jenis=body.jenis, jam_mulai_pengulangan=body.jam_mulai_pengulangan, interval_menit=body.interval_menit,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return jobdesk_db.get_jobdesk(jobdesk_id)


@router.delete("/{jobdesk_id}")
def hapus_jobdesk(jobdesk_id: int, user: dict = Depends(require_permission("izin_pekerjaan_kelola"))):
    try:
        jobdesk_db.hapus_jobdesk(jobdesk_id, user["tenant_id"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"ok": True}


@router.get("/checklist/{barber_id}")
def checklist_kru_tertentu(barber_id: int, tanggal: str = None,
                            user: dict = Depends(require_permission("izin_pekerjaan_kelola"))):
    """Owner/Admin melihat checklist SATU Kru tertentu (tanpa harus
    menandai selesai, murni pemantauan) -- lihat dashboard_owner.js."""
    return jobdesk_db.get_checklist_hari_ini(barber_id, user["tenant_id"], tanggal=tanggal)


# ---------------------------------------------------------------------------
# Kru: self-service
# ---------------------------------------------------------------------------

@router.get("/checklist-saya")
def checklist_saya(tanggal: str = None, user: dict = Depends(require_kru)):
    return jobdesk_db.get_checklist_hari_ini(user["barber_id"], user["tenant_id"], tanggal=tanggal)


@router.post("/{jobdesk_id}/selesai")
def tandai_selesai(jobdesk_id: int, user: dict = Depends(require_kru)):
    try:
        return jobdesk_db.tandai_selesai(jobdesk_id, user["barber_id"], user["tenant_id"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/riwayat-saya")
def riwayat_saya(tanggal_dari: str = None, tanggal_sampai: str = None, user: dict = Depends(require_kru)):
    return jobdesk_db.get_riwayat_pekerjaan(user["tenant_id"], barber_id=user["barber_id"],
                                             tanggal_dari=tanggal_dari, tanggal_sampai=tanggal_sampai)


@router.get("/riwayat")
def riwayat_semua(barber_id: int = None, tanggal_dari: str = None, tanggal_sampai: str = None,
                   user: dict = Depends(require_permission("izin_riwayat_pekerjaan_lihat"))):
    """Owner/Admin: riwayat SEMUA Kru, bisa difilter per karyawan/tanggal."""
    return jobdesk_db.get_riwayat_pekerjaan(user["tenant_id"], barber_id=barber_id,
                                             tanggal_dari=tanggal_dari, tanggal_sampai=tanggal_sampai)


