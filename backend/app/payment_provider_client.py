"""payment_provider_client.py — Seam Payment Gateway DINAMIS (bukan Faspay
selamanya)
=============================================================================
SATU-SATUNYA modul yang boleh dipanggil routers/booking.py & routers/billing.py
untuk membuat transaksi checkout gateway (VA/QRIS/Direct Debit) -- dispatcher
TIPIS, BUKAN kerangka plugin. Segala hal yang spesifik Faspay (RSA signing,
nama field SNAP, kode status, isi provider_response) TETAP tinggal 100% di
dalam snap_advance_client.py/snap_webhook.py -- modul ini SENGAJA hanya
mengenal bentuk generik yang sudah dimiliki snap_payment_db.py (channel,
va_number, qr_url, qr_content, status), BUKAN bentuk mentah wire Faspay.

Kalau provider berganti di masa depan: buat `*_client.py` baru + tulis ulang
modul ini supaya dispatch ke situ -- routers/booking.py & routers/billing.py
TIDAK PERLU disentuh sama sekali. Rekonsiliasi manual ("Cek Ulang ke
Provider") SENGAJA TIDAK lewat seam ini (tetap manggil snap_webhook.py
langsung, sama seperti pola booking_gateway_webhook.py) -- rekonsiliasi pada
dasarnya butuh pengetahuan detail kode status provider yang tidak berguna
digeneralisasi selama baru ada SATU provider sungguhan (YAGNI)."""

import logging

import gateway_client_base
import snap_advance_client
import snap_advance_db

_logger = logging.getLogger(__name__)

PROVIDER_ID = "snap_advance"


def is_enabled() -> bool:
    return snap_advance_client.is_enabled()


def is_production() -> bool:
    return snap_advance_client.is_production()


def channel_aktif() -> list:
    """Daftar channel ("va"/"qris"/"direct_debit") yang SUDAH dicentang
    aktif Super Admin -- lihat snap_advance_db.py::_KUNCI_CHANNEL_AKTIF.
    REVISI: "direct_debit" SEKARANG bisa muncul di sini (3 channel E-Wallet
    terbatas, lihat snap_advance_db.DIRECT_DEBIT_EWALLET_LABEL) -- channel
    SPESIFIK mana yang aktif tetap lewat direct_debit_ewallet_aktif() di
    bawah, pola SAMA PERSIS va_bank_aktif()."""
    return snap_advance_db.get_config()["snap_channel_aktif"]


def direct_debit_ewallet_aktif() -> dict:
    """Daftar channel E-Wallet Direct Debit (ShopeePay/DANA/OVO) yang Super
    Admin centang aktif -- {channelCode: label}, pola SAMA PERSIS
    va_bank_aktif() di bawah. Difilter ke DIRECT_DEBIT_EWALLET_LABEL supaya
    kode basi/tidak dikenal (kalau ada) tidak ikut tampil."""
    cfg = snap_advance_db.get_config()
    return {kode: snap_advance_db.DIRECT_DEBIT_EWALLET_LABEL[kode]
            for kode in cfg["snap_direct_debit_ewallet_aktif"] if kode in snap_advance_db.DIRECT_DEBIT_EWALLET_LABEL}


def channel_label(channel: str) -> str | None:
    """Label tampilan untuk customer -- None kalau channel belum dikonfigurasi
    Super Admin sama sekali. VA TIDAK PUNYA satu label tunggal lagi (fitur
    multi-bank -- lihat va_bank_aktif() di bawah untuk daftar bank aktif)."""
    cfg = snap_advance_db.get_config()
    if channel == "qris":
        return snap_advance_db.QRIS_CHANNEL_CODE_LABEL.get(snap_advance_db.qris_channel_code_awal())
    return None


def va_bank_aktif() -> dict:
    """Daftar bank VA yang Super Admin centang aktif -- {channelCode: label}
    (mis. {"702": "BCA VA (Dynamic)"}), dipakai frontend menampilkan pilihan
    bank ke customer DAN backend (routers/booking.py & routers/billing.py)
    memvalidasi bank_code yang dikirim customer benar-benar salah satu yang
    aktif. Difilter ke VA_CHANNEL_CODE_LABEL supaya kode basi/tidak dikenal
    (kalau ada) tidak ikut tampil."""
    cfg = snap_advance_db.get_config()
    return {kode: snap_advance_db.VA_CHANNEL_CODE_LABEL[kode]
            for kode in cfg["snap_va_bank_aktif"] if kode in snap_advance_db.VA_CHANNEL_CODE_LABEL}


def _urutan_channel_qris(channel_code: str | None) -> list:
    """Urutan percobaan QRIS: `channel_code` pemanggil (snapshot) kalau
    valid, kalau tidak penyedia aktif pertama; lalu penyedia lain yang
    DICENTANG aktif Super Admin. Customer tidak memilih penyedia."""
    aktif = snap_advance_db.qris_channel_aktif()
    utama = channel_code if channel_code in snap_advance_db.QRIS_CHANNEL_CODE_VALID \
        else (aktif[0] if aktif else None)
    return [utama] + [k for k in aktif if k != utama]


def _buat_qris_dengan_alternatif(payment_reference: str, amount: int, customer_details: dict,
                                  channel_code: str | None, masa_berlaku_menit: int | None = None) -> dict:
    """Generate QRIS dengan cadangan otomatis: kalau penyedia QRIS utama
    gangguan (Faspay MEMBALAS menolak -> GatewayRequestError, QR tidak
    terbit), coba penyedia QRIS lain. Hasilnya memuat `channel_code` yang
    BENAR-BENAR terpakai (pemanggil wajib menyimpannya ke transaksi).

    TIDAK pindah penyedia untuk: GatewayTimeoutError (ambigu -- request
    mungkin sudah diproses, jangan buat QR kedua), GatewayNotConfiguredError
    dan ValueError (masalah konfigurasi/data, bukan gangguan penyedia)."""
    error_terakhir = None
    for kode in _urutan_channel_qris(channel_code):
        try:
            opsi_masa = {"masa_berlaku_menit": masa_berlaku_menit} if masa_berlaku_menit is not None else {}
            return snap_advance_client.buat_transaksi_qris(payment_reference, amount, customer_details,
                                                             channel_code=kode, **opsi_masa)
        except gateway_client_base.GatewayRequestError as e:
            error_terakhir = e
            _logger.warning("QRIS channel %s gagal terbit (%s) -- mencoba penyedia QRIS lain", kode, e)
    raise error_terakhir


def buat_transaksi(channel: str, payment_reference: str, amount: int, customer_details: dict,
                    channel_code: str | None = None, jenis: str | None = None) -> dict:
    """Dispatch MURNI berdasarkan channel -- mengembalikan bentuk generik
    {va_number, qr_content, qr_url, provider_transaction_id, expired_at,
    provider_response} (subset field terisi tergantung channel), SUDAH
    dalam bentuk yang siap dioper langsung ke
    snap_payment_db.catat_hasil_create_transaction(). `channel_code` WAJIB
    diisi kalau channel="va" (bank yang dipilih customer, fitur multi-bank
    VA) -- pemanggil (routers/booking.py & routers/billing.py) WAJIB
    memvalidasi dulu ke va_bank_aktif() SEBELUM sampai ke sini.

    BUGFIX (audit payment gateway, Temuan #2): untuk channel="qris",
    `channel_code` SEKARANG diteruskan apa adanya (bisa None) ke
    snap_advance_client.buat_transaksi_qris() -- SATU-SATUNYA titik yang
    memutuskan fallback ke config kalau kosong (lihat docstring di sana).
    Pemanggil yang SUDAH snapshot channel_code QRIS ke DB (routers/booking.py/
    routers/billing.py) WAJIB mengisi parameter ini supaya nilai yang
    disimpan ke DB SAMA PERSIS dengan yang dikirim ke Faspay.

    `jenis` ('booking' | 'pos' | 'billing'): menentukan masa berlaku VA/QRIS di
    Payment Gateway (expiredDate/validityPeriod), diatur Super Admin -- lihat
    snap_advance_db.masa_berlaku_menit(). Kosong = sampai akhir hari (perilaku lama)."""
    masa_berlaku = snap_advance_db.masa_berlaku_menit(jenis) if jenis else None
    opsi_masa = {"masa_berlaku_menit": masa_berlaku} if masa_berlaku is not None else {}
    if channel == "va":
        if not channel_code:
            raise ValueError("channel_code (bank VA) wajib diisi untuk channel='va'.")
        return snap_advance_client.buat_transaksi_va(payment_reference, amount, customer_details,
                                                       channel_code=channel_code, **opsi_masa)
    if channel == "qris":
        return _buat_qris_dengan_alternatif(payment_reference, amount, customer_details, channel_code, masa_berlaku)
    if channel == "direct_debit":
        # REVISI (PERMINTAAN Owner): dibuka TERBATAS ke 3 channel E-Wallet
        # yang dokumen resmi Faspay TIDAK sebutkan butuh bankCardToken/
        # binding (lihat snap_advance_db.DIRECT_DEBIT_EWALLET_VALID) --
        # BUKAN seluruh channel Direct Debit. channel_code di sini WAJIB
        # diisi (pemanggil WAJIB sudah validasi dulu ke direct_debit_
        # ewallet_aktif() di atas, pola sama persis channel="va").
        if not channel_code:
            raise ValueError("channel_code (channel E-Wallet) wajib diisi untuk channel='direct_debit'.")
        if channel_code not in snap_advance_db.DIRECT_DEBIT_EWALLET_VALID:
            raise ValueError(
                f"channel_code {channel_code!r} belum dibuka untuk Direct Debit -- lihat "
                f"snap_advance_db.DIRECT_DEBIT_EWALLET_VALID."
            )
        return snap_advance_client.buat_transaksi_direct_debit(payment_reference, amount, channel_code,
                                                                 customer_details=customer_details)
    raise ValueError(f"Channel pembayaran tidak dikenal: {channel!r}")
