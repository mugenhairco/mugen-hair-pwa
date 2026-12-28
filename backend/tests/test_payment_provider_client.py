"""test_payment_provider_client.py — Seam Payment Gateway DINAMIS
=============================================================================
Cakupan: payment_provider_client.py MURNI sebagai dispatcher tipis ke
snap_advance_client.py -- buat_transaksi() memilih fungsi client yang benar
berdasarkan channel, channel "direct_debit" melempar pending_faspay (belum
bisa dipakai checkout sama sekali), channel tidak dikenal ditolak jelas.
TIDAK menguji ulang isi snap_advance_client.py sendiri (formula
signature/request Faspay dkk sudah diuji test_snap_advance.py) -- di sini
HANYA memastikan seam-nya memanggil fungsi yang tepat."""

import pytest

import payment_provider_client
import snap_advance_client


def test_dispatch_va_memanggil_snap_advance_client_buat_transaksi_va(monkeypatch):
    dipanggil = {}

    def _fake(payment_reference, amount, customer_details, *, channel_code):
        dipanggil["args"] = (payment_reference, amount, customer_details, channel_code)
        return {"va_number": "70212345678901"}
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_va", _fake)

    hasil = payment_provider_client.buat_transaksi("va", "BOOKING-1-1-abc", 100000, {"nama": "Budi"},
                                                     channel_code="702")
    assert hasil == {"va_number": "70212345678901"}
    assert dipanggil["args"] == ("BOOKING-1-1-abc", 100000, {"nama": "Budi"}, "702")


def test_dispatch_va_tanpa_channel_code_raise_valueerror():
    """Fitur multi-bank VA: channel_code WAJIB diisi pemanggil (routers/
    booking.py & routers/billing.py sudah wajib memvalidasi dulu ke
    va_bank_aktif()) -- kalau sampai lolos ke sini kosong, tolak jelas
    daripada mengirim channelCode kosong ke Faspay."""
    with pytest.raises(ValueError):
        payment_provider_client.buat_transaksi("va", "BOOKING-1-1-abc", 100000, {"nama": "Budi"})


def test_dispatch_qris_memanggil_snap_advance_client_buat_transaksi_qris(monkeypatch):
    dipanggil = {}

    def _fake(payment_reference, amount, customer_details, *, channel_code=None):
        dipanggil["args"] = (payment_reference, amount, customer_details, channel_code)
        return {"qr_url": "https://example.test/qr.png"}
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_qris", _fake)

    hasil = payment_provider_client.buat_transaksi("qris", "BOOKING-1-1-abc", 100000, {"whatsapp": "081234567890"})
    assert hasil == {"qr_url": "https://example.test/qr.png"}
    assert dipanggil["args"] == ("BOOKING-1-1-abc", 100000, {"whatsapp": "081234567890"}, None)


def test_dispatch_qris_meneruskan_channel_code_apa_adanya(monkeypatch):
    """BUGFIX (audit payment gateway, Temuan #2): channel_code yang
    diberikan pemanggil (sudah snapshot ke DB oleh routers/booking.py atau
    routers/billing.py) WAJIB diteruskan APA ADANYA ke
    snap_advance_client.buat_transaksi_qris() -- BUKAN dijatuhkan jadi
    None di seam ini, supaya nilai yang dikirim ke Faspay sama persis
    dengan snapshot DB."""
    dipanggil = {}

    def _fake(payment_reference, amount, customer_details, *, channel_code=None):
        dipanggil["channel_code"] = channel_code
        return {"qr_url": "https://example.test/qr.png", "channel_code": channel_code}
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_qris", _fake)

    hasil = payment_provider_client.buat_transaksi("qris", "BOOKING-1-1-abc", 100000,
                                                     {"whatsapp": "081234567890"}, channel_code="711")
    assert dipanggil["channel_code"] == "711"
    assert hasil["channel_code"] == "711"


def test_dispatch_direct_debit_tanpa_channel_code_ditolak():
    """Direct Debit dibuka TERBATAS untuk E-Wallet (ShopeePay/DANA/OVO): channel_code
    WAJIB diisi -- tanpa itu seam menolak SEBELUM menyentuh snap_advance_client.py."""
    with pytest.raises(ValueError, match="channel_code"):
        payment_provider_client.buat_transaksi("direct_debit", "BOOKING-1-1-abc", 100000, {})


def test_dispatch_direct_debit_channel_code_belum_dibuka_ditolak():
    with pytest.raises(ValueError, match="belum dibuka"):
        payment_provider_client.buat_transaksi("direct_debit", "BOOKING-1-1-abc", 100000, {}, channel_code="999")


def test_dispatch_channel_tidak_dikenal_raise_valueerror():
    with pytest.raises(ValueError):
        payment_provider_client.buat_transaksi("ewallet", "BOOKING-1-1-abc", 100000, {})


def test_channel_label_qris(app_client):
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_code="715")
    assert payment_provider_client.channel_label("qris") == "LinkAja QRIS"
    assert payment_provider_client.channel_label("direct_debit") is None
    # VA TIDAK PUNYA satu label tunggal lagi (fitur multi-bank) --
    # channel_label("va") sengaja selalu None, lihat va_bank_aktif() di bawah.
    assert payment_provider_client.channel_label("va") is None


def test_va_bank_aktif_mengembalikan_dict_kode_ke_label(app_client):
    import snap_advance_db
    snap_advance_db.update_config(va_bank_aktif=["702", "801"])
    assert payment_provider_client.va_bank_aktif() == {
        "702": "BCA VA (Dynamic)", "801": "BNI VA (Static & Dynamic)",
    }


# ----------------------- cadangan otomatis penyedia QRIS -----------------------

def test_qris_penyedia_utama_gangguan_pindah_ke_penyedia_lain(monkeypatch, app_client):
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_aktif=["715", "711", "842"])
    """Kalau QR tidak terbit di penyedia utama (Faspay membalas menolak),
    otomatis coba penyedia QRIS lain; hasilnya memuat channel_code yang
    benar-benar terpakai."""
    import gateway_client_base
    dicoba = []

    def _fake(payment_reference, amount, customer_details, *, channel_code=None):
        dicoba.append(channel_code)
        if channel_code in ("715", "711"):
            raise gateway_client_base.GatewayRequestError("QRIS gangguan")
        return {"qr_url": "https://example.test/qr.png", "channel_code": channel_code}
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_qris", _fake)

    hasil = payment_provider_client.buat_transaksi("qris", "BOOKING-1-1-abc", 100000,
                                                     {"whatsapp": "081234567890"}, channel_code="715")
    assert dicoba == ["715", "711", "842"]      # utama dulu, lalu dua penyedia lain
    assert hasil["channel_code"] == "842"


def test_qris_semua_penyedia_gangguan_melempar_error_terakhir(monkeypatch, app_client):
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_aktif=["715", "711", "842"])
    import gateway_client_base

    def _fake(payment_reference, amount, customer_details, *, channel_code=None):
        raise gateway_client_base.GatewayRequestError(f"gangguan {channel_code}")
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_qris", _fake)

    with pytest.raises(gateway_client_base.GatewayRequestError):
        payment_provider_client.buat_transaksi("qris", "BOOKING-1-1-abc", 100000,
                                                 {"whatsapp": "081234567890"}, channel_code="711")


def test_qris_timeout_tidak_pindah_penyedia(monkeypatch, app_client):
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_aktif=["715", "711", "842"])
    """Timeout ambigu (request mungkin sudah diproses) -- JANGAN buat QR kedua di penyedia lain."""
    import gateway_client_base
    dicoba = []

    def _fake(payment_reference, amount, customer_details, *, channel_code=None):
        dicoba.append(channel_code)
        raise gateway_client_base.GatewayTimeoutError("timeout")
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_qris", _fake)

    with pytest.raises(gateway_client_base.GatewayTimeoutError):
        payment_provider_client.buat_transaksi("qris", "BOOKING-1-1-abc", 100000,
                                                 {"whatsapp": "081234567890"}, channel_code="715")
    assert dicoba == ["715"]


def test_qris_error_konfigurasi_tidak_pindah_penyedia(monkeypatch, app_client):
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_aktif=["715", "711", "842"])
    import gateway_client_base
    dicoba = []

    def _fake(payment_reference, amount, customer_details, *, channel_code=None):
        dicoba.append(channel_code)
        raise gateway_client_base.GatewayNotConfiguredError("merchant belum diisi")
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_qris", _fake)

    with pytest.raises(gateway_client_base.GatewayNotConfiguredError):
        payment_provider_client.buat_transaksi("qris", "BOOKING-1-1-abc", 100000,
                                                 {"whatsapp": "081234567890"}, channel_code="715")
    assert dicoba == ["715"]


def test_catat_hasil_create_menyimpan_channel_code_yang_terpakai(single_tenant):
    import snap_payment_db
    tid = single_tenant["tenant_id"]
    trx = snap_payment_db.buat_transaksi(snap_payment_db.TRANSACTION_TYPE_BOOKING, tid, 100000,
                                          booking_id=1, channel="qris", channel_code="715")
    hasil = snap_payment_db.catat_hasil_create_transaction(trx["id"], qr_url="https://x/qr.png",
                                                            status="PENDING", channel_code="842")
    assert hasil["channel_code"] == "842"


def test_qris_hanya_penyedia_yang_dicentang_yang_dicoba(monkeypatch, app_client):
    """Super Admin mencentang penyedia QRIS: hanya yang dicentang dipakai
    (berurutan, tanpa customer memilih)."""
    import gateway_client_base
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_aktif=["842", "715"])   # 711 tidak dicentang
    dicoba = []

    def _fake(payment_reference, amount, customer_details, *, channel_code=None):
        dicoba.append(channel_code)
        raise gateway_client_base.GatewayRequestError("gangguan")
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_qris", _fake)

    with pytest.raises(gateway_client_base.GatewayRequestError):
        payment_provider_client.buat_transaksi("qris", "BOOKING-1-1-abc", 100000, {"whatsapp": "081234567890"})
    assert dicoba == ["715", "842"]     # urutan resmi, 711 dilewati


def test_qris_satu_penyedia_dicentang_tanpa_cadangan(monkeypatch, app_client):
    import gateway_client_base
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_aktif=["711"])
    dicoba = []

    def _fake(payment_reference, amount, customer_details, *, channel_code=None):
        dicoba.append(channel_code)
        raise gateway_client_base.GatewayRequestError("gangguan")
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_qris", _fake)

    with pytest.raises(gateway_client_base.GatewayRequestError):
        payment_provider_client.buat_transaksi("qris", "BOOKING-1-1-abc", 100000, {"whatsapp": "081234567890"})
    assert dicoba == ["711"]


def test_qris_config_lama_satu_penyedia_tetap_terbaca_sebagai_aktif(app_client):
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_code="711")
    assert snap_advance_db.qris_channel_aktif() == ["711"]
    assert snap_advance_db.get_config()["snap_qris_channel_aktif"] == ["711"]
    assert payment_provider_client._urutan_channel_qris(None) == ["711"]


def test_qris_daftar_centang_menggantikan_config_lama_dan_divalidasi(app_client):
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_code="711")
    snap_advance_db.update_config(qris_channel_aktif=["715", "842"])
    assert snap_advance_db.qris_channel_aktif() == ["715", "842"]
    assert snap_advance_db.qris_channel_code_awal() == "715"
    assert payment_provider_client._urutan_channel_qris("842") == ["842", "715"]
    with pytest.raises(ValueError):
        snap_advance_db.update_config(qris_channel_aktif=["999"])
    snap_advance_db.update_config(qris_channel_aktif=[])
    assert snap_advance_db.qris_channel_aktif() == []
    assert snap_advance_db.qris_channel_code_awal() is None


def test_qris_belum_ada_yang_dicentang_melempar_not_configured(monkeypatch, app_client):
    import gateway_client_base
    import snap_advance_db
    snap_advance_db.update_config(qris_channel_aktif=[], merchant_id="12345")
    with pytest.raises(gateway_client_base.GatewayNotConfiguredError):
        snap_advance_client.buat_transaksi_qris("BOOKING-1-1-abc", 100000, {"whatsapp": "081234567890"})
