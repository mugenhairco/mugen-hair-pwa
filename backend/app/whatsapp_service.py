"""whatsapp_service.py — FITUR Notifikasi WhatsApp Otomatis Booking: klien
Fonnte (pengiriman pesan WhatsApp)
=============================================================================
BEDA dari email_service.py (kredensial GLOBAL lewat env var RESEND_API_KEY,
satu pengirim untuk SELURUH tenant): token Fonnte di sini PER TENANT
(disimpan di tabel `settings` generik lewat database.py, key
"whatsapp_fonnte_token") -- keputusan produk eksplisit supaya pesan ke
customer benar-benar terkirim dari nomor WhatsApp TOKO itu sendiri (yang
sudah dihubungkan Owner ke akun Fonnte-nya sendiri lewat scan QR di situs
Fonnte), BUKAN dari satu nomor WhatsApp milik platform Rivoir untuk semua
tenant. Owner mengatur token ini lewat Setting > WhatsApp (lihat
routers/pengaturan.py, require_admin -- KHUSUS Owner, sama seperti tab
Komisi/Bonus Service, kredensial pihak ketiga TIDAK didelegasikan ke staff).

Token belum diisi -> kirim_whatsapp() TIDAK PERNAH memanggil jaringan sama
sekali, cukup mencatat log & mengembalikan False -- pemanggil (booking_db.py)
TETAP berhasil menyelesaikan operasi utamanya (buat booking, verifikasi
pembayaran, batalkan booking) walau pesan WhatsApp tidak terkirim, pola
SAMA PERSIS "best effort" seperti email_service.py::kirim_email().

REVISI FITUR Baileys sebagai Provider Alternatif (PERMINTAAN Owner): tenant
sekarang bisa pilih provider="baileys" (WhatsApp Web toko sendiri, lewat
sidecar baileys_client.py -- SAMA sesi yang dipakai Live Chat) alih-alih
Fonnte. `kirim_whatsapp()` jadi dispatcher tipis (lihat get_provider()/
_kirim_via_baileys()/_kirim_via_fonnte() di bawah) -- SEMUA pemanggil lama
(booking_db.py, absensi_reminder_db.py, routers/auth_router.py, routers/
pengaturan.py::tes_whatsapp()) TIDAK PERLU diubah sama sekali, signature &
return type (bool) tetap sama, dan tenant yang TIDAK pernah mengatur
provider (default "fonnte") berperilaku BYTE-FOR-BYTE identik seperti
sebelum revisi ini -- lihat _kirim_via_fonnte() (badan fungsi lama, cuma
di-rename).

REVISI LANJUTAN (PERMINTAAN Owner: "ada perubahan saat yang digunakan
baileys, pastikan baileys berhasil, jangan dilemparkan ke fonte"): fallback
OTOMATIS ke Fonnte kalau Baileys gagal -- yang tadinya ada -- DIHAPUS TOTAL.
Provider="baileys" SEKARANG retry SAMPAI PERCOBAAN_MAKS habis (pola SAMA
PERSIS seperti Live Chat, lihat baileys_client.PERCOBAAN_MAKS/
JEDA_RETRY_DETIK/TIMEOUT_DETIK -- TIDAK ADA LAGI percobaan_maks=1 fast-fail
yang dulu di sini, dan request_baileys_retry() sendiri sudah diperluas
me-retry 429/ReadTimeout juga, bukan cuma 502/503, lihat baileys_client.py)
-- SATU kebijakan retry untuk SEMUA pemanggil (sinkron MAUPUN background),
TIDAK ADA LAGI pembedaan timeout pendek/panjang (baileys_timeout_detik/
BAILEYS_TIMEOUT_DETIK_LATAR DIHAPUS, sudah tidak relevan lagi begitu
fallback Fonnte dihapus). Kalau retry tetap habis juga (sidecar benar-benar
down lama, bukan cuma cold-start sebentar) -- GAGAL TOTAL, TIDAK ADA pesan
terkirim lewat jalur mana pun (bukan fallback Fonnte) -- keputusan EKSPLISIT
Owner, supaya tidak ada lagi kasus provider tercampur tak terduga (lihat
riwayat bug "reminder dobel" & "notifikasi tercatat 2-3x di Live Chat" yang
JUSTRU muncul dari kombinasi retry+fallback ganda provider sebelumnya).
Keterbatasan yang disadari: Baileys di jalur ini hanya mengonfirmasi
"diterima provider", bukan "benar-benar terbaca"."""

import logging

import requests

import baileys_client
import database as db
import live_chat_baileys_db

logger = logging.getLogger("mugen.whatsapp")

_FONNTE_URL = "https://api.fonnte.com/send"
_TIMEOUT_DETIK = 15

TOKEN_SETTING_KEY = "whatsapp_fonnte_token"

PROVIDER_SETTING_KEY = "whatsapp_provider"
PROVIDER_FONNTE = "fonnte"
PROVIDER_BAILEYS = "baileys"
_PROVIDER_VALID = {PROVIDER_FONNTE, PROVIDER_BAILEYS}

# REVISI: teks pesan bisa diatur sendiri per tenant (lihat whatsapp_templates.py
# untuk placeholder & default) -- SATU key settings per jenis pesan, kosong
# berarti "belum diubah, pakai default".
TEMPLATE_SETTING_KEYS = {
    "reminder_qris": "whatsapp_template_reminder_qris",
    # BUGFIX (laporan Owner, "Jenis pesan tidak dikenal: reminder_gateway"
    # saat klik Simpan Isi Pesan): jenis BARU "reminder_gateway" (lihat
    # whatsapp_templates.py::JENIS_PESAN) sempat lupa didaftarkan di sini
    # -- set_templates() di bawah menolak SELURUH simpanan (bukan cuma
    # jenis ini) kalau ada SATU jenis saja yang tidak dikenal di dict ini,
    # karena templates dikirim frontend sebagai satu payload gabungan
    # (lihat whatsapp.js::btnSimpanTemplate).
    "reminder_gateway": "whatsapp_template_reminder_gateway",
    "konfirmasi_pembayaran": "whatsapp_template_konfirmasi_pembayaran",
    "pembatalan": "whatsapp_template_pembatalan",
    "booking_luar_jam_operasional": "whatsapp_template_booking_luar_jam_operasional",
}


def get_token(tenant_id: int = None) -> str:
    return (db.get_setting(TOKEN_SETTING_KEY, "", tenant_id=tenant_id) or "").strip()


def set_token(token: str, tenant_id: int = None):
    db.set_setting(TOKEN_SETTING_KEY, (token or "").strip(), tenant_id=tenant_id)


def get_provider(tenant_id: int = None) -> str:
    """Default "fonnte" kalau belum pernah diatur ATAU nilainya tidak
    dikenal (migrasi aman, tidak ada backfill yang diperlukan -- tabel
    `settings` generik, lihat docstring modul)."""
    nilai = (db.get_setting(PROVIDER_SETTING_KEY, PROVIDER_FONNTE, tenant_id=tenant_id) or "").strip()
    return nilai if nilai in _PROVIDER_VALID else PROVIDER_FONNTE


def set_provider(provider: str, tenant_id: int = None):
    provider = (provider or "").strip()
    if provider not in _PROVIDER_VALID:
        raise ValueError(f"Provider WhatsApp tidak dikenal: {provider}")
    db.set_setting(PROVIDER_SETTING_KEY, provider, tenant_id=tenant_id)


def is_enabled(tenant_id: int = None) -> bool:
    """REVISI (fallback Fonnte untuk provider=baileys sudah dihapus, lihat
    docstring modul): dulu True kalau Baileys tersambung ATAU token Fonnte
    fallback ada -- SEKARANG token Fonnte TIDAK LAGI relevan sama sekali
    untuk tenant provider=baileys, jadi HANYA kirim_terpasang() yang
    menentukan (sama seperti live_chat_baileys_db.kirim_terpasang() dipakai
    routers/live_chat.py -- TIDAK ADA LAGI fallback Fonnte di jalur itu
    juga)."""
    if get_provider(tenant_id) == PROVIDER_BAILEYS:
        return live_chat_baileys_db.kirim_terpasang(tenant_id)
    return bool(get_token(tenant_id))  # tenant provider=fonnte (default) -- TIDAK berubah


def get_templates(tenant_id: int = None) -> dict:
    """{jenis: teks_custom} -- teks KOSONG untuk jenis yang belum pernah
    diubah Owner (frontend/whatsapp_templates.render() yang menentukan
    fallback ke default, BUKAN di sini)."""
    return {jenis: (db.get_setting(key, "", tenant_id=tenant_id) or "")
            for jenis, key in TEMPLATE_SETTING_KEYS.items()}


def set_templates(templates: dict, tenant_id: int = None):
    tidak_dikenal = set(templates.keys()) - set(TEMPLATE_SETTING_KEYS.keys())
    if tidak_dikenal:
        raise ValueError(f"Jenis pesan tidak dikenal: {', '.join(sorted(tidak_dikenal))}")
    for jenis, teks in templates.items():
        db.set_setting(TEMPLATE_SETTING_KEYS[jenis], (teks or "").strip(), tenant_id=tenant_id)


def normalisasi_nomor_wa(nomor: str) -> str:
    """Fonnte mengharapkan nomor tanpa "+" di depan (mis. "6281234567890")
    -- normalisasi longgar dari format apa pun yang lolos booking_db.py::
    _whatsapp_valid() (boleh diawali 08/+62/62).

    SENGAJA dijadikan publik (sebelumnya `_format_nomor_fonnte`, HANYA
    dipakai internal modul ini) -- FITUR Lupa Kata Sandi Karyawan via OTP
    WhatsApp (wa_otp_db.py/routers/auth_router.py) butuh fungsi normalisasi
    yang SAMA PERSIS untuk mencocokkan nomor yang diketik user di form
    dengan nomor yang tersimpan di barbers.nomor_whatsapp -- format
    berbeda (08xx vs +62xx vs 62xx) untuk nomor yang SAMA tidak boleh
    dianggap tidak cocok."""
    nomor = (nomor or "").strip().replace(" ", "").replace("-", "")
    if nomor.startswith("+"):
        nomor = nomor[1:]
    elif nomor.startswith("0"):
        nomor = "62" + nomor[1:]
    return nomor


def kirim_whatsapp(nomor_tujuan: str, pesan: str, tenant_id: int = None) -> bool:
    """Kirim SATU pesan teks WhatsApp, memakai provider pilihan TENANT ini
    (get_provider() -- default "fonnte"). SELALU aman dipanggil -- TIDAK
    PERNAH melempar exception ke pemanggil (booking_db.py dst), mengembalikan
    False (bukan crash) kalau pengiriman gagal. Pemanggil TIDAK PERNAH boleh
    membiarkan hasil False di sini menggagalkan operasi utamanya (buat/
    verifikasi/batalkan booking) -- notifikasi WhatsApp murni "best effort",
    TIDAK ada mekanisme "Kirim Ulang" manual untuk pesan ini (beda dari
    email verifikasi yang punya tombol Kirim Ulang).

    Provider "baileys": _kirim_via_baileys() retry SAMPAI PERCOBAAN_MAKS
    habis (lihat baileys_client.py) -- gagal juga setelah itu = GAGAL TOTAL,
    TIDAK ADA LAGI fallback ke Fonnte (REVISI PERMINTAAN Owner, lihat
    docstring modul). Provider "fonnte" (default): LANGSUNG
    _kirim_via_fonnte(), tanpa menyentuh Baileys sama sekali.

    Wrapper tipis di atas kirim_whatsapp_dengan_id() (lihat fungsi itu) --
    SEMUA pemanggil lama yang cuma butuh bool (absensi_reminder_db.py, OTP,
    dst) TIDAK PERLU berubah sama sekali."""
    terkirim, _ = kirim_whatsapp_dengan_id(nomor_tujuan, pesan, tenant_id=tenant_id)
    return terkirim


def kirim_whatsapp_dengan_id(nomor_tujuan: str, pesan: str, tenant_id: int = None) -> tuple:
    """Sama PERSIS kirim_whatsapp() di atas (SATU-SATUNYA badan asli, lihat
    fungsi itu) -- BEDANYA mengembalikan tuple (berhasil, baileys_msg_id)
    alih-alih bool saja. baileys_msg_id hanya terisi kalau pengiriman
    SUNGGUHAN lewat Baileys (None untuk Fonnte ATAU kalau gagal total).

    BUGFIX (laporan Owner: notifikasi booking otomatis tercatat 2-3x di
    Live Chat untuk tenant provider Baileys, padahal WhatsApp ASLI cuma
    menerima SATU pesan): booking_db.py::_kirim_notifikasi_wa_booking()
    SEBELUMNYA memanggil kirim_whatsapp() (bool saja) lalu menyimpan ke
    Live Chat TANPA baileys_msg_id apa pun -- baris itu TIDAK PERNAH bisa
    dicocokkan/di-dedup terhadap event "echo" pesan keluar yang nanti
    dilaporkan BALIK oleh baileys-service sendiri (sock melihat SEMUA
    pesan keluar, termasuk yang baru saja dikirim lewat jalur ini),
    sehingga SELALU tercatat dobel (satu dari sini, satu lagi dari echo)
    untuk SETIAP notifikasi booking yang terkirim lewat Baileys -- bukan
    cuma race condition, tapi celah desain yang pasti kena. Dipakai
    booking_db.py::_kirim_notifikasi_wa_booking() lewat fungsi ini supaya
    baileys_msg_id ikut tercatat, menyamakan perilakunya dengan
    routers/live_chat.py::kirim_balasan() (balasan manual Live Chat) yang
    dari awal SUDAH benar mengambil & menyertakan ID ini.

    REVISI (PERMINTAAN Owner, lihat docstring modul): provider="baileys"
    yang gagal (setelah retry habis) TIDAK LAGI fallback ke
    _kirim_via_fonnte() -- dikembalikan (False, None) LANGSUNG."""
    if get_provider(tenant_id) == PROVIDER_BAILEYS:
        baileys_msg_id = _kirim_via_baileys(nomor_tujuan, pesan, tenant_id)
        if baileys_msg_id:
            return True, baileys_msg_id
        logger.error("Baileys GAGAL TOTAL kirim KE %s (tenant_id=%s) setelah retry habis -- "
                     "TIDAK fallback ke Fonnte (PERMINTAAN Owner), pesan TIDAK terkirim.",
                     nomor_tujuan, tenant_id)
        return False, None
    return _kirim_via_fonnte(nomor_tujuan, pesan, tenant_id), None


def _kirim_via_fonnte(nomor_tujuan: str, pesan: str, tenant_id: int = None) -> bool:
    """Badan PERSIS kirim_whatsapp() sebelum revisi provider ganda -- cuma
    di-rename, logika/log TIDAK diubah sedikit pun, supaya tenant provider
    "fonnte" (default) berperilaku byte-for-byte identik seperti dulu."""
    token = get_token(tenant_id)
    if not token:
        logger.warning("WhatsApp KE %s TIDAK dikirim -- token Fonnte belum diisi (tenant_id=%s).",
                        nomor_tujuan, tenant_id)
        return False
    try:
        resp = requests.post(
            _FONNTE_URL,
            data={"target": normalisasi_nomor_wa(nomor_tujuan), "message": pesan},
            headers={"Authorization": token},
            timeout=_TIMEOUT_DETIK,
        )
        if resp.status_code >= 400:
            logger.error("Fonnte menolak permintaan KE %s: HTTP %s %s", nomor_tujuan, resp.status_code, resp.text)
            return False
        hasil = resp.json()
        if hasil.get("status") is False:
            logger.error("Fonnte gagal mengirim KE %s: %s", nomor_tujuan, hasil.get("reason") or hasil)
            return False
        return True
    except Exception as e:
        logger.error("WhatsApp KE %s GAGAL (exception): %s: %s", nomor_tujuan, type(e).__name__, e)
        return False


def _kirim_via_baileys(nomor_tujuan: str, pesan: str, tenant_id: int = None) -> str | None:
    """Coba kirim lewat sesi Baileys (WhatsApp Web) milik tenant ini --
    RETRY SAMPAI PERCOBAAN_MAKS habis (pola SAMA PERSIS Live Chat, lihat
    baileys_client.PERCOBAAN_MAKS/JEDA_RETRY_DETIK/TIMEOUT_DETIK -- TIDAK
    LAGI fast-fail 1x seperti sebelum REVISI PERMINTAAN Owner "pastikan
    Baileys berhasil, jangan lempar ke Fonnte", lihat docstring modul),
    TIDAK pernah raise ke pemanggil (sama pola best-effort seperti
    _kirim_via_fonnte()). Skip LANGSUNG (tanpa mencoba HTTP sama sekali)
    kalau sesi belum tersambung sama sekali -- menghindari percobaan
    jaringan yang pasti gagal (beda dari gagal SEMENTARA/cold-start, yang
    justru harus di-retry, bukan dilewati).

    Return baileys_msg_id (truthy) kalau sukses, None kalau gagal/dilewati
    -- BUKAN bool lagi (lihat kirim_whatsapp_dengan_id() untuk alasan ID
    ini perlu diteruskan ke pemanggil, BUGFIX notifikasi booking tercatat
    dobel di Live Chat)."""
    if not live_chat_baileys_db.kirim_terpasang(tenant_id):
        logger.warning("Baileys dilewati KE %s (tenant_id=%s) -- sesi belum tersambung sama sekali, "
                        "TIDAK fallback ke Fonnte.", nomor_tujuan, tenant_id)
        return None
    try:
        baileys_msg_id = baileys_client.kirim_pesan_lewat_baileys(
            tenant_id, normalisasi_nomor_wa(nomor_tujuan), pesan)
        logger.info("WhatsApp KE %s terkirim lewat Baileys (tenant_id=%s).", nomor_tujuan, tenant_id)
        return baileys_msg_id
    except Exception as e:
        logger.error("Baileys GAGAL kirim KE %s (tenant_id=%s) setelah retry habis: %s: %s",
                      nomor_tujuan, tenant_id, type(e).__name__, e)
        return None
