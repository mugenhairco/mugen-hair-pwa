"""routers/desktop_stream.py — GET /api/desktop/stream: sambungan SSE untuk
aplikasi desktop Rivoir (Electron). Lihat desktop_stream.py untuk
latar belakang & alasan desain. Hanya Owner/Admin (admin, staff) -- sama
seperti penerima push booking/live chat."""

import asyncio

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

import desktop_stream
from auth import require_owner_or_staff

router = APIRouter(prefix="/api/desktop", tags=["desktop"])


@router.get("/stream")
async def stream(request: Request, user: dict = Depends(require_owner_or_staff)):
    pelanggan = desktop_stream.daftar(user["tenant_id"], user["role"], asyncio.get_running_loop())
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
