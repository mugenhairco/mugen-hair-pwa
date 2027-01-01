"""live_chat_jendela.py — Jendela malam Live Chat (PERMINTAAN Owner)
=============================================================================
Di jam malam (default 22.00-07.00 WIB, env LIVE_CHAT_JENDELA_MALAM, "off" = mati) service Baileys/GOWA (sidecar,
lihat baileys-service/penahan.js) MENAHAN laporan pesan & status centang dari WhatsApp toko di memorinya sendiri
selama tidak ada aplikasi yang dipakai -- supaya tiap kejadian tidak membangunkan database Neon. Sidecar tidak bisa
tahu sendiri kapan aplikasi dibuka, jadi modul ini memberi tahu: setiap ada yang memakai Live Chat (daftar kontak,
buka thread, kirim balasan) DI DALAM jendela malam, backend memanggil POST {sidecar}/tenant/{id}/aktif (paling sering
1x/menit per tenant). Sidecar lalu membilas antrean yang tertahan dan meneruskan laporan langsung selama aplikasi aktif.

Di luar jendela malam modul ini TIDAK melakukan apa pun (tidak ada panggilan jaringan). Gagal menghubungi sidecar
tidak pernah mengganggu request pengguna (jalan di thread latar, error diam-diam dicatat).
"""

import logging
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone

import baileys_client

logger = logging.getLogger("mugen.live_chat_jendela")

WIB = timezone(timedelta(hours=7))
JEDA_PING_DETIK = 60
TIMEOUT_PING_DETIK = 5

_lock = threading.Lock()
_ping_terakhir: dict[int, float] = {}


def baca_konfigurasi(teks: str | None = None) -> tuple[int, int] | None:
    """'22-7' -> (22, 7); 'off'/kosong/tidak valid -> None (fitur mati). Format sama dengan penahan.js."""
    if teks is None:
        teks = os.environ.get("LIVE_CHAT_JENDELA_MALAM", "22-7")
    t = (teks or "").strip().lower()
    if not t or t in ("off", "mati"):
        return None
    m = re.fullmatch(r"(\d{1,2})\s*-\s*(\d{1,2})", t)
    if not m:
        return None
    mulai, selesai = int(m.group(1)), int(m.group(2))
    if mulai > 23 or selesai > 23 or mulai == selesai:
        return None
    return mulai, selesai


def dalam_jendela_malam(sekarang: datetime | None = None, konfigurasi: tuple[int, int] | None | str = "env") -> bool:
    k = baca_konfigurasi() if konfigurasi == "env" else konfigurasi
    if not k:
        return False
    jam = (sekarang or datetime.now(timezone.utc)).astimezone(WIB).hour
    mulai, selesai = k
    return (jam >= mulai or jam < selesai) if mulai > selesai else (mulai <= jam < selesai)


def _kirim_ping(tenant_id: int) -> None:
    """Satu panggilan ringan ke sidecar; SEMUA error ditelan (best-effort)."""
    if not baileys_client.BAILEYS_SERVICE_URL:
        return
    try:
        baileys_client.request_baileys_retry(
            "POST", f"/tenant/{tenant_id}/aktif", percobaan_maks=1, timeout_detik=TIMEOUT_PING_DETIK)
    except Exception as e:  # noqa: BLE001 -- best-effort, jangan pernah mengganggu request pengguna
        logger.warning("Ping aktif ke sidecar gagal (tenant %s): %s", tenant_id, e)


def beri_tahu_aktif(tenant_id: int, sekarang: datetime | None = None) -> bool:
    """Dipanggil endpoint Live Chat yang dipakai manusia. Return True kalau ping DIJADWALKAN (untuk uji)."""
    if not dalam_jendela_malam(sekarang):
        return False
    t = time.monotonic()
    with _lock:
        terakhir = _ping_terakhir.get(tenant_id)
        if terakhir is not None and t - terakhir < JEDA_PING_DETIK:
            return False
        _ping_terakhir[tenant_id] = t
    threading.Thread(target=_kirim_ping, args=(tenant_id,), daemon=True).start()
    return True
