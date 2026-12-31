"""desktop_stream.py — SSE (Server-Sent Events) untuk APLIKASI DESKTOP Rivoir
(Electron, folder desktop-app/)
=============================================================================
Latar belakang: Electron TIDAK punya Web Push (FCM), jadi push "booking_baru"
/ "live_chat_masuk" dst. tidak pernah sampai ke aplikasi desktop. Polling
berkala ditolak karena setiap polling yang lewat login menjalankan query ke
Neon dan menahan database gratis tetap "hidup" (jam komputasi habis). SSE:
aplikasi desktop membuka SATU sambungan yang dibiarkan terbuka, backend
mengabari lewat sambungan itu HANYA saat ada kejadian -- tidak ada query
berkala sama sekali (query cek login hanya SEKALI per sambungan).

Alur: push_service.kirim_ke_role() (titik yang SUDAH memicu semua push
booking/live chat/POS) juga memanggil publish() di sini -- dilepas ke setiap
sambungan tenant itu yang role-nya sesuai. Browser/HP TIDAK memakai jalur ini
(mereka tetap lewat Web Push), jadi publish() tanpa pelanggan = tidak
melakukan apa-apa.

Thread-safety: publish() dipanggil dari kode sinkron (thread pool/thread
latar belakang); setiap pelanggan membawa event loop-nya sendiri, antrean
diisi lewat loop.call_soon_threadsafe().
"""

import asyncio
import json
import logging
import threading
from collections import deque
from datetime import datetime, timedelta, timezone

logger = logging.getLogger("mugen.desktop_stream")

# Batas sambungan per tenant: lebih dari ini = sambungan TERLAMA diputus
# (bukan menolak yang baru), supaya sambungan "zombi" yang tidak terdeteksi
# putus tidak pernah mengunci tenant dari sambungan baru.
MAKS_SAMBUNGAN_PER_TENANT = 30
# Batas per AKUN (SSE untuk PWA, lihat routers/desktop_stream.py): satu akun paling banyak 2 sambungan sekaligus (mis. HP + laptop);
# sambungan TERLAMA milik akun itu diputus kalau melebihi -- mencegah satu akun menumpuk sambungan (tab ganda, reconnect berulang).
MAKS_SAMBUNGAN_PER_USER = 2
ANTREAN_MAKS = 200
HEARTBEAT_DETIK = 25
# Sambungan ditutup server supaya klien menyambung ulang dan login-nya
# diperiksa ulang (sesi yang sudah dicabut tidak terus menerima). Satu tenant
# memakai SATU aplikasi desktop, jadi cukup 2 kali sehari: tepat pukul 00:00
# dan 12:00 WIB (lihat detik_sampai_batas_berikut) -> hanya 2 query cek login
# per hari per aplikasi, bukan 24. UMUR_MAKS_DETIK = batas atas pengaman.
UMUR_MAKS_DETIK = 12 * 60 * 60
WIB = timezone(timedelta(hours=7))
JAM_BATAS_WIB = (0, 12)
UMUR_MIN_DETIK = 30  # sambungan yang dibuka tepat sebelum batas tidak langsung putus lagi


def detik_sampai_batas_berikut(sekarang: datetime | None = None) -> float:
    """Detik dari `sekarang` sampai pukul 00:00 / 12:00 WIB berikutnya
    (minimal UMUR_MIN_DETIK, maksimal 12 jam)."""
    s = (sekarang or datetime.now(WIB)).astimezone(WIB)
    kandidat = []
    for jam in JAM_BATAS_WIB:
        t = s.replace(hour=jam, minute=0, second=0, microsecond=0)
        if t <= s:
            t += timedelta(days=1)
        kandidat.append(t)
    return max((min(kandidat) - s).total_seconds(), UMUR_MIN_DETIK)

_lock = threading.Lock()
_pelanggan: dict[int, deque] = {}   # tenant_id -> deque[Pelanggan] (terlama di kiri)


class Pelanggan:
    __slots__ = ("tenant_id", "role", "loop", "antrean", "user_id")

    def __init__(self, tenant_id: int, role: str, loop: asyncio.AbstractEventLoop, user_id: int | None = None):
        self.tenant_id = tenant_id
        self.role = role
        self.user_id = user_id
        self.loop = loop
        self.antrean: asyncio.Queue = asyncio.Queue(maxsize=ANTREAN_MAKS)

    def _taruh(self, event):
        try:
            self.antrean.put_nowait(event)
        except asyncio.QueueFull:
            logger.warning("Antrean SSE desktop penuh (tenant=%s) -- event dibuang.", self.tenant_id)

    def kirim(self, event):
        """Aman dipanggil dari thread mana pun."""
        try:
            self.loop.call_soon_threadsafe(self._taruh, event)
        except RuntimeError:
            pass  # loop sudah ditutup -- pelanggan ini sudah mati


def daftar(tenant_id: int, role: str, loop: asyncio.AbstractEventLoop, user_id: int | None = None) -> Pelanggan:
    p = Pelanggan(tenant_id, role, loop, user_id)
    diputus = []
    with _lock:
        antre = _pelanggan.setdefault(tenant_id, deque())
        antre.append(p)
        if user_id is not None:
            milik = [x for x in antre if x.user_id == user_id]
            while len(milik) > MAKS_SAMBUNGAN_PER_USER:
                lama = milik.pop(0)  # terlama milik akun ini
                antre.remove(lama)
                diputus.append(lama)
        if len(antre) > MAKS_SAMBUNGAN_PER_TENANT:
            diputus.append(antre.popleft())
    for d in diputus:
        d.kirim(None)  # sentinel: hentikan generator-nya
    return p


def lepas(p: Pelanggan) -> None:
    with _lock:
        antre = _pelanggan.get(p.tenant_id)
        if antre is None:
            return
        try:
            antre.remove(p)
        except ValueError:
            pass
        if not antre:
            _pelanggan.pop(p.tenant_id, None)


def jumlah_pelanggan(tenant_id: int | None = None) -> int:
    with _lock:
        if tenant_id is not None:
            return len(_pelanggan.get(tenant_id, ()))
        return sum(len(a) for a in _pelanggan.values())


def publish(tenant_id: int, roles: list, event: dict) -> int:
    """Lepas `event` ke semua sambungan tenant ini yang role-nya ada di
    `roles`. Mengembalikan jumlah sambungan yang dituju. TIDAK PERNAH
    melempar -- notifikasi desktop bersifat tambahan, tidak boleh
    menggagalkan alur utama (simpan pesan/booking)."""
    try:
        with _lock:
            sasaran = [p for p in _pelanggan.get(tenant_id, ()) if p.role in roles]
        for p in sasaran:
            p.kirim(event)
        return len(sasaran)
    except Exception as e:  # pragma: no cover - jaga-jaga
        logger.warning("publish SSE desktop gagal: %s: %s", e.__class__.__name__, e)
        return 0


def _format_sse(event: dict) -> str:
    return "event: push\ndata: " + json.dumps(event, ensure_ascii=False, default=str) + "\n\n"


async def aliran(p: Pelanggan, apakah_terputus, heartbeat: float = HEARTBEAT_DETIK,
                  umur_maks: float = UMUR_MAKS_DETIK):
    """Generator isi respons SSE untuk satu pelanggan. `apakah_terputus`
    adalah coroutine function (request.is_disconnected). Selalu melepas
    pelanggan di `finally` -- baik klien menutup, server menutup setelah
    umur maksimal, maupun task dibatalkan."""
    loop = asyncio.get_running_loop()
    batas = loop.time() + umur_maks
    try:
        yield "retry: 5000\n: terhubung\n\n"
        while True:
            sisa = batas - loop.time()
            if sisa <= 0:
                yield "event: tutup\ndata: {}\n\n"
                return
            try:
                event = await asyncio.wait_for(p.antrean.get(), timeout=min(heartbeat, sisa))
            except asyncio.TimeoutError:
                if await apakah_terputus():
                    return
                yield ": ping\n\n"
                continue
            if event is None:
                return
            yield _format_sse(event)
    finally:
        lepas(p)
