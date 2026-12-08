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
Fonnte, dengan fallback OTOMATIS ke Fonnte kalau Baileys gagal/sesi belum
tersambung. `kirim_whatsapp()` jadi dispatcher tipis (lihat get_provider()/
_kirim_via_baileys()/_kirim_via_fonnte() di bawah) -- SEMUA pemanggil lama
(booking_db.py, absensi_reminder_db.py, routers/auth_router.py, routers/
pengaturan.py::tes_whatsapp()) TIDAK PERLU diubah sama sekali, signature &
return type (bool) tetap sama, dan tenant yang TIDAK pernah mengatur
provider (default "fonnte") berperilaku BYTE-FOR-BYTE identik seperti
sebelum revisi ini -- lihat _kirim_via_fonnte() (badan fungsi lama, cuma
di-rename). Baileys HANYA dicoba kalau tenant eksplisit memilihnya DAN
sesinya sudah tersambung (live_chat_baileys_db.kirim_terpasang()) --
percobaan Baileys di sini SENGAJA fast-fail (percobaan_maks=1, TIDAK
seperti Live Chat yang retry ~24s) karena fallback ke Fonnte harus SEGERA
terjadi, bukan menunggu sidecar yang mungkin sedang tertidur (Render
free-tier). Keterbatasan yang disadari: baik Fonnte maupun Baileys di
jalur ini hanya mengonfirmasi "diterima provider", bukan "benar-benar
terbaca" -- provider mana yang akhirnya mengirim HANYA tercatat di log,
tidak dikembalikan ke pemanggil (supaya signature caller tidak berubah)."""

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

# Baileys dipakai sebagai percobaan PERTAMA & SATU-SATUNYA sebelum fallback
# Fonnte -- BEDA dari Live Chat (baileys_client.PERCOBAAN_MAKS=8, ~24s
# worst-case, karena Live Chat TIDAK punya fallback jadi layak ditunggu).
# Di sini fallback Fonnte harus SEGERA terjadi, bukan menunggu sidecar
# bangun -- satu percobaan, timeout pendek, gagal = langsung lanjut Fonnte.
_BAILEYS_PERCOBAAN_MAKS = 1
_BAILEYS_TIMEOUT_DETIK = 10

# PERMINTAAN Owner (laporan: reminder absensi Romen diterima DOBEL --
# "Sent via fonnte.com" + satu lagi TANPA tag itu beberapa saat kemudian.
# Ketemu di log: Baileys ReadTimeout persis di _BAILEYS_TIMEOUT_DETIK=10
# detik, lalu fallback Fonnte terkirim -- TAPI request Baileys yang
# "ditinggal" itu rupanya tetap diproses sidecar & pesannya tetap
# nyangkut terkirim juga, belakangan, lewat sesi WA asli. 10 detik
# ternyata kurang dari waktu sidecar benar-benar butuh untuk membalas
# saat lagi lambat (BUKAN benar-benar mati) -- menunggu lebih lama
# sebelum fallback mengurangi kejadian "dua-duanya ternyata berhasil".
# HANYA dipakai jalur yang TIDAK menahan respons HTTP ke user (notifikasi
# booking lewat booking_db.py::_jalankan_di_belakang() -- thread
# terpisah --, dan reminder absensi lewat cron eksternal, lihat
# absensi_reminder_db.py) -- SENGAJA TIDAK dipakai OTP (routers/
# auth_router.py) maupun tombol Tes WhatsApp (routers/pengaturan.py),
# keduanya jalan LANGSUNG di jalur request, user tidak boleh menunggu
# sampai 120 detik sebelum dapat respons.
BAILEYS_TIMEOUT_DETIK_LATAR = 120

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
    if get_provider(tenant_id) == PROVIDER_BAILEYS:
        # Baileys tersambung ATAU token Fonnte fallback ada -- supaya
        # pre-flight gate (routers/auth_router.py OTP, pengaturan.py::
        # tes_whatsapp()) tidak salah memblokir tenant yang fallback-nya
        # masih bisa jalan walau sesi Baileys belum/putus tersambung.
        return live_chat_baileys_db.kirim_terpasang(tenant_id) or bool(get_token(tenant_id))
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


def kirim_whatsapp(nomor_tujuan: str, pesan: str, tenant_id: int = None,
                    baileys_timeout_detik: int = None) -> bool:
    """Kirim SATU pesan teks WhatsApp, memakai provider pilihan TENANT ini
    (get_provider() -- default "fonnte"). SELALU aman dipanggil -- TIDAK
    PERNAH melempar exception ke pemanggil (booking_db.py dst), mengembalikan
    False (bukan crash) kalau pengiriman gagal lewat SEMUA jalur yang
    dicoba. Pemanggil TIDAK PERNAH boleh membiarkan hasil False di sini
    menggagalkan operasi utamanya (buat/verifikasi/batalkan booking) --
    notifikasi WhatsApp murni "best effort", TIDAK ada mekanisme "Kirim
    Ulang" manual untuk pesan ini (beda dari email verifikasi yang punya
    tombol Kirim Ulang).

    Provider "baileys": coba _kirim_via_baileys() dulu (maks 1 percobaan,
    fast-fail) -- gagal (sesi belum tersambung ATAU sidecar menolak/timeout)
    -> fallback _kirim_via_fonnte() (maks 1 percobaan). Provider "fonnte"
    (default): LANGSUNG _kirim_via_fonnte(), tanpa menyentuh Baileys sama
    sekali. Dengan ini maks 1 percobaan Baileys + maks 1 percobaan Fonnte
    per panggilan -- begitu satu berhasil, yang lain TIDAK PERNAH dipanggil
    (lihat docstring modul soal garansi tidak kirim dobel).

    baileys_timeout_detik: override _BAILEYS_TIMEOUT_DETIK (10 detik) --
    HANYA diisi pemanggil yang jalan di BACKGROUND (lihat
    BAILEYS_TIMEOUT_DETIK_LATAR), default None aman untuk jalur sinkron
    (OTP, tombol Tes WhatsApp) yang TIDAK BOLEH ikut berubah.

    Wrapper tipis di atas kirim_whatsapp_dengan_id() (lihat fungsi itu) --
    SEMUA pemanggil lama yang cuma butuh bool (absensi_reminder_db.py, OTP,
    dst) TIDAK PERLU berubah sama sekali."""
    terkirim, _ = kirim_whatsapp_dengan_id(nomor_tujuan, pesan, tenant_id=tenant_id,
                                            baileys_timeout_detik=baileys_timeout_detik)
    return terkirim


def kirim_whatsapp_dengan_id(nomor_tujuan: str, pesan: str, tenant_id: int = None,
                              baileys_timeout_detik: int = None) -> tuple:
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
    dari awal SUDAH benar mengambil & menyertakan ID ini."""
    if get_provider(tenant_id) == PROVIDER_BAILEYS:
        baileys_msg_id = _kirim_via_baileys(nomor_tujuan, pesan, tenant_id,
                                             timeout_detik=baileys_timeout_detik)
        if baileys_msg_id:
            return True, baileys_msg_id
        logger.warning("Baileys gagal/tidak tersedia KE %s (tenant_id=%s) -- fallback ke Fonnte.",
                        nomor_tujuan, tenant_id)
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


def _kirim_via_baileys(nomor_tujuan: str, pesan: str, tenant_id: int = None,
                        timeout_detik: int = None) -> str | None:
    """Coba kirim lewat sesi Baileys (WhatsApp Web) milik tenant ini --
    SATU percobaan saja (fast-fail, lihat _BAILEYS_PERCOBAAN_MAKS), TIDAK
    pernah raise ke pemanggil (sama pola best-effort seperti _kirim_via_
    fonnte()). Skip LANGSUNG (tanpa mencoba HTTP sama sekali) kalau sesi
    belum tersambung -- menghindari 1 panggilan jaringan yang pasti gagal.

    timeout_detik: None berarti pakai default _BAILEYS_TIMEOUT_DETIK (10
    detik, jalur sinkron) -- pemanggil background mengisi eksplisit lewat
    BAILEYS_TIMEOUT_DETIK_LATAR (lihat docstring kirim_whatsapp()).

    Return baileys_msg_id (truthy) kalau sukses, None kalau gagal/dilewati
    -- BUKAN bool lagi (lihat kirim_whatsapp_dengan_id() untuk alasan ID
    ini perlu diteruskan ke pemanggil, BUGFIX notifikasi booking tercatat
    dobel di Live Chat)."""
    if not live_chat_baileys_db.kirim_terpasang(tenant_id):
        logger.info("Baileys dilewati KE %s (tenant_id=%s) -- sesi belum tersambung, langsung Fonnte.",
                     nomor_tujuan, tenant_id)
        return None
    try:
        baileys_msg_id = baileys_client.kirim_pesan_lewat_baileys(
            tenant_id, normalisasi_nomor_wa(nomor_tujuan), pesan,
            percobaan_maks=_BAILEYS_PERCOBAAN_MAKS, timeout_detik=timeout_detik or _BAILEYS_TIMEOUT_DETIK)
        logger.info("WhatsApp KE %s terkirim lewat Baileys (tenant_id=%s).", nomor_tujuan, tenant_id)
        return baileys_msg_id
    except Exception as e:
        logger.error("Baileys GAGAL kirim KE %s (tenant_id=%s): %s: %s",
                      nomor_tujuan, tenant_id, type(e).__name__, e)
        return None
