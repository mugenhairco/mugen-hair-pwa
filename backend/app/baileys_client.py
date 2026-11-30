"""baileys_client.py — Klien HTTP tipis ke service Baileys (WhatsApp Web
sendiri, sidecar Node.js terpisah `baileys-service/`)
=============================================================================
Diekstrak dari routers/live_chat_baileys.py (FITUR Baileys sebagai Provider
Alternatif WhatsApp untuk OTP/Reminder, PERMINTAAN Owner) -- whatsapp_service.py
(modul top-level) butuh memanggil fungsi kirim Baileys yang sebelumnya ada
DI DALAM modul router, melanggar arah import yang konsisten di seluruh repo
ini (modul top-level TIDAK PERNAH import dari routers.*, hanya sebaliknya).
Modul ini jadi analog whatsapp_service.py untuk Baileys -- "klien tipis
untuk satu service eksternal" -- dipakai routers/live_chat_baileys.py
(lewat wrapper satu baris, demi kompatibilitas pemanggil routers/
live_chat.py yang sudah ada, TIDAK disentuh) MAUPUN whatsapp_service.py
(fallback OTP/reminder, lihat docstring kirim_whatsapp() di sana).

Parameter percobaan_maks/jeda_retry_detik/timeout_detik SENGAJA bisa
di-override per panggilan: Live Chat (lewat routers/live_chat_baileys.py,
TIDAK override apa pun) tetap retry sampai PERCOBAAN_MAKS=8 kali (~24
detik) seperti sebelum ekstraksi ini -- interaktif, TIDAK punya fallback
provider lain, jadi layak ditunggu. whatsapp_service.py sebaliknya
memanggil dengan percobaan_maks=1 (fast-fail) karena fallback ke Fonnte
harus SEGERA terjadi, bukan menunggu sidecar yang mungkin sedang tertidur
(Render free-tier)."""

import os
import threading
import time
import uuid

import requests

BAILEYS_SERVICE_URL = os.environ.get("BAILEYS_SERVICE_URL", "").strip().rstrip("/")
TIMEOUT_DETIK = 20
# BUGFIX (laporan Owner: kirim pesan Live Chat TETAP gagal 502 walau
# timeout di atas sudah pernah dinaikkan): dipastikan lewat log Render --
# 502 dari Render BUKAN soal lambat/timeout, itu jawaban SEGERA dari proxy
# Render sendiri selama container baileys-service masih di tengah proses
# "dibangunkan" dari tidur (belum sama sekali mulai mendengarkan port).
# Menaikkan timeout TIDAK membantu kasus ini sama sekali -- request tidak
# pernah menunggu, langsung ditolak instan. Satu-satunya cara: COBA LAGI
# beberapa kali dengan jeda singkat sampai container-nya benar-benar
# selesai bangun (lihat request_baileys_retry() di bawah).
PERCOBAAN_MAKS = 8
JEDA_RETRY_DETIK = 3


def request_baileys_retry(method: str, path: str, *, percobaan_maks: int = PERCOBAAN_MAKS,
                           jeda_retry_detik: int = JEDA_RETRY_DETIK,
                           timeout_detik: int = TIMEOUT_DETIK, **kwargs) -> requests.Response:
    """Coba ulang kalau kena 502/503 (container masih bangun) atau
    ConnectionError (belum mendengarkan port sama sekali), BUKAN kalau error
    lain (4xx dari Baileys sendiri, dst -- itu kegagalan asli, langsung
    dilempar). `percobaan_maks=1` (dipakai whatsapp_service.py) berarti
    TIDAK ADA retry sama sekali -- gagal sekali, lempar exception segera,
    tanpa jeda sisa (sleep HANYA dijalankan kalau masih ada percobaan
    berikutnya)."""
    error_terakhir = None
    for percobaan in range(1, percobaan_maks + 1):
        try:
            resp = requests.request(method, f"{BAILEYS_SERVICE_URL}{path}", timeout=timeout_detik, **kwargs)
        except requests.exceptions.ConnectionError as e:
            error_terakhir = e
            if percobaan < percobaan_maks:
                time.sleep(jeda_retry_detik)
            continue
        if resp.status_code in (502, 503):
            error_terakhir = requests.exceptions.HTTPError(
                f"{resp.status_code} dari Render -- service masih bangun (percobaan {percobaan}/{percobaan_maks})")
            if percobaan < percobaan_maks:
                time.sleep(jeda_retry_detik)
            continue
        return resp
    raise error_terakhir or RuntimeError("Gagal menghubungi service Baileys setelah beberapa percobaan.")


def _ping_bangun_latar():
    """Best-effort, TIDAK PERNAH melempar -- paling buruk service masih/
    tetap tidur, bukan error yang terlihat pemanggil mana pun."""
    try:
        requests.get(f"{BAILEYS_SERVICE_URL}/health", timeout=TIMEOUT_DETIK)
    except Exception:
        pass


def pancing_bangun_di_latar():
    """DIEKSTRAK dari routers/live_chat_baileys.py::ambil_status() (dipakai
    SEJAK AWAL di sana -- frontend Live Chat memanggil endpoint itu tiap ~3
    detik selama halamannya terbuka, memancing baileys-service tetap/segera
    bangun). Dipindah ke modul top-level ini (BUKAN tetap di routers/
    live_chat_baileys.py) supaya BISA dipakai juga dari routers/booking.py
    (PERMINTAAN Owner: halaman booking PUBLIK yang dibuka customer --
    dari mana pun sumber trafiknya, mis. link di bio Instagram -- ikut
    memancing baileys-service bangun, BUKAN cuma halaman admin Live Chat
    yang Owner buka) tanpa membuat routers.* saling impor satu sama lain
    (arah impor modul top-level TIDAK PERNAH dari routers.*, konsisten
    seluruh repo ini -- lihat docstring modul).

    Jalan di thread terpisah (daemon), TIDAK PERNAH menunggu/menahan
    respons endpoint pemanggilnya -- kalau BAILEYS_SERVICE_URL belum
    dikonfigurasi, no-op (tidak ada thread yang dibuat sama sekali)."""
    if BAILEYS_SERVICE_URL:
        threading.Thread(target=_ping_bangun_latar, daemon=True).start()


def kirim_pesan_lewat_baileys(tenant_id: int, nomor_wa: str, pesan: str, *,
                               percobaan_maks: int = PERCOBAAN_MAKS,
                               jeda_retry_detik: int = JEDA_RETRY_DETIK,
                               timeout_detik: int = TIMEOUT_DETIK) -> str:
    """Kirim SATU pesan teks lewat sesi Baileys (WhatsApp Web) milik tenant
    ini. Pemanggil WAJIB sudah memastikan tenant berstatus 'tersambung'
    (live_chat_baileys_db.kirim_terpasang()) SEBELUM memanggil ini -- dicek
    PEMANGGIL, bukan di sini. Return baileys_msg_id kalau sukses (dipakai
    mekanisme dedup pesan, lihat docstring lapor_pesan() di routers/
    live_chat_baileys.py) -- melempar Exception kalau gagal, pemanggil yang
    menentukan apa selanjutnya (routers/live_chat.py: pesan error ke user;
    whatsapp_service.py: fallback ke Fonnte)."""
    if not BAILEYS_SERVICE_URL:
        raise RuntimeError("BAILEYS_SERVICE_URL belum dikonfigurasi.")
    # BUGFIX (laporan Owner: Live Chat mengirim pesan ke customer ASLI
    # berkali-kali): request_baileys_retry() di bawah bisa COBA LAGI
    # permintaan ini sampai beberapa kali kalau koneksi ke baileys-service
    # putus -- aman kalau putus SEBELUM service itu memproses permintaan
    # sama sekali, TAPI kalau putus JUSTRU SETELAH pesan asli berhasil
    # terkirim ke WhatsApp (sebelum respons HTTP-nya sempat balik ke sini),
    # percobaan ulang tanpa idempotency_key akan memicu kirim ulang pesan
    # yang SAMA ke WhatsApp sungguhan. Dibuat SEKALI di sini (SAMA di semua
    # percobaan ulang, karena dict `json=` ini tidak dibentuk ulang per
    # percobaan di dalam request_baileys_retry) -- baileys-service men-cache
    # key ini supaya permintaan yang sudah pernah berhasil tidak pernah
    # memicu sock.sendMessage() lagi (lihat index.js::_pesanTerkirimCache).
    idempotency_key = uuid.uuid4().hex
    resp = request_baileys_retry(
        "POST", f"/tenant/{tenant_id}/kirim",
        json={"nomor_wa": nomor_wa, "pesan": pesan, "idempotency_key": idempotency_key},
        percobaan_maks=percobaan_maks, jeda_retry_detik=jeda_retry_detik, timeout_detik=timeout_detik)
    resp.raise_for_status()
    hasil = resp.json()
    if not hasil.get("ok"):
        raise RuntimeError(f"Service Baileys menolak kirim: {hasil}")
    return hasil["baileys_msg_id"]
