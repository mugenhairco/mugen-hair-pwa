"""routers/desktop_stream.py — GET /api/desktop/stream: sambungan SSE untuk
aplikasi desktop Rivoir (Electron). Lihat desktop_stream.py untuk
latar belakang & alasan desain. Hanya Owner/Admin (admin, staff) -- sama
seperti penerima push booking/live chat."""

import asyncio
import os

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse

import desktop_stream
import user_roles_db
from auth import require_owner_or_staff

router = APIRouter(prefix="/api/desktop", tags=["desktop"])


def sse_pwa_aktif() -> bool:
    """Penanda fitur SSE untuk PWA (PERMINTAAN Owner): env SSE_PWA_AKTIF ("0"/"false"/"off"/"no" = mati; default aktif).
    Mematikannya cukup dengan mengubah env di Render (tanpa deploy kode); klien PWA yang ditolak berhenti mencoba."""
    return os.environ.get("SSE_PWA_AKTIF", "1").strip().lower() not in ("0", "false", "off", "no", "")


def boleh_sse_pwa(user: dict) -> bool:
    """PWA (Android/iOS, layar depan): hanya Owner (role 'admin') dan akun ber-Role custom "Admin" (role 'staff' tanpa
    barber_id) yang boleh membuka sambungan -- Staf/Kasir/Kru dan Barber tetap memakai Web Push saja. Batas SATU akun "Admin"
    per tenant ditegakkan saat akun/role dibuat (lihat routers/pengaturan.py)."""
    if user.get("role") == "admin":
        return True
    if user.get("role") != "staff" or user.get("barber_id") is not None:
        return False
    role = user_roles_db.get_role(user["custom_role_id"]) if user.get("custom_role_id") else None
    return bool(role and role.get("tenant_id") == user.get("tenant_id") and user_roles_db.adalah_nama_role_admin(role.get("nama")))


@router.get("/stream")
async def stream(request: Request, klien: str = Query("desktop", max_length=10),
                 user: dict = Depends(require_owner_or_staff)):
    # `klien=pwa` (PWA layar depan) dibatasi lebih ketat daripada aplikasi desktop (perilaku desktop TIDAK berubah).
    if klien == "pwa":
        if not sse_pwa_aktif():
            raise HTTPException(status_code=403, detail="Sambungan realtime PWA sedang dinonaktifkan.")
        if not boleh_sse_pwa(user):
            raise HTTPException(status_code=403, detail="Sambungan realtime PWA hanya untuk Owner dan akun Admin.")
    pelanggan = desktop_stream.daftar(user["tenant_id"], user["role"], asyncio.get_running_loop(), user.get("id"))
    return StreamingResponse(
        desktop_stream.aliran(pelanggan, request.is_disconnected,
                              umur_maks=desktop_stream.detik_sampai_batas_berikut()),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            # "identity": cegah GZipMiddleware/proxy menahan (buffer) event.
            "Content-Encoding": "identity",
        },
    )
