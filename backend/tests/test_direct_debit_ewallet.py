"""test_direct_debit_ewallet.py — FITUR BARU E-Wallet via Direct Debit
(ShopeePay/DANA/OVO) pada Booking Payment (PERMINTAAN Owner)
=============================================================================
Konteks: Owner melaporkan toggle "Channel Pembayaran (aktif & urutan
tampil)" (payment_gateway_db.py, Xpress v4 LAMA) sudah tidak berfungsi sama
sekali -- channel yang SUNGGUHAN dipakai checkout publik adalah
snap_advance_db.py::snap_channel_aktif ("Channel Aktif" SNAP Advance).
Owner minta dibuka channel tambahan selain VA/QRIS -- DIBUKA TERBATAS ke 3
channel E-Wallet (ShopeePay App/DANA/OVO, kode 713/819/812) yang dokumen
resmi Faspay TIDAK sebutkan butuh bankCardToken/Account Binding sama sekali
(BEDA dari BRI Direct Debit, channel 714, yang TETAP TIDAK dibuka).

PERINGATAN (keputusan SADAR disetujui Owner, lihat snap_advance_db.py):
payment-nya sendiri terkonfirmasi dokumen resmi, TAPI jalur ini belum
pernah divalidasi transaksi NYATA ke Faspay -- cakupan test di sini MURNI
memverifikasi logika kode (validasi channel, dispatch, wiring end-to-end
dengan provider di-monkeypatch), BUKAN klaim bahwa integrasi Faspay
sungguhan sudah terbukti bekerja.

SEMUA test memonkeypatch payment_provider_client.buat_transaksi()/
snap_advance_client -- TIDAK PERNAH memanggil Faspay sungguhan."""

import itertools
from datetime import timedelta

import pytest

import booking_db
import gateway_client_base
import payment_provider_client
import snap_advance_client
import snap_advance_db
import tenant_db
from booking_db import _hari_ini_wib

_urutan_unik = itertools.count(1)


def _tenant_default():
    return tenant_db.get_tenant_by_slug("mugen-hair-co")


def _aktifkan_snap_direct_debit(ewallet_aktif=("713", "819", "812")):
    """Pola SAMA PERSIS test_booking_gateway.py::_aktifkan_snap() -- kredensial
    minimal yang membuat payment_provider_client.is_enabled() True, channel
    "direct_debit" + channel code E-Wallet spesifik aktif."""
    snap_advance_db.update_config(
        merchant_id="37070", partner_id="37070", channel_id="77001",
        sandbox_private_key="-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----",
        channel_aktif=["direct_debit"], direct_debit_ewallet_aktif=list(ewallet_aktif),
    )


def _siapkan_barber_dan_service(tenant_id, nominal=100000):
    booking_db.update_payment_settings(metode_aktif=["qris", "gateway"], tenant_id=tenant_id)
    n = next(_urutan_unik)
    import database as db
    barber_id = db.add_barber(f"Barber DirectDebit T{tenant_id}-{n}", tenant_id=tenant_id)
    service_id = db.add_service(f"Potong Rambut DD T{tenant_id}-{n}", nominal, tenant_id=tenant_id)
    return barber_id, service_id


# ---------------------------------------------------------------------------
# snap_advance_db.py -- validasi channel E-Wallet terbatas
# ---------------------------------------------------------------------------

def test_channel_label_sekarang_mencakup_direct_debit(single_tenant):
    assert "direct_debit" in snap_advance_db.CHANNEL_LABEL
    assert "direct_debit" in snap_advance_db.CHANNEL_VALID


def test_direct_debit_ewallet_valid_hanya_3_channel_tanpa_binding(single_tenant):
    """Diskop KETAT ke 713 (ShopeePay App)/819 (DANA)/812 (OVO) -- BUKAN
    seluruh 14 channel DIRECT_DEBIT_CHANNEL_CODE_LABEL, dan KHUSUSNYA BUKAN
    714 (BRI Direct Debit, SATU-SATUNYA yang dokumen sebut wajib
    bankCardToken/binding)."""
    assert snap_advance_db.DIRECT_DEBIT_EWALLET_VALID == {"713", "819", "812"}
    assert "714" not in snap_advance_db.DIRECT_DEBIT_EWALLET_VALID


def test_update_config_direct_debit_ewallet_aktif(single_tenant):
    hasil = snap_advance_db.update_config(direct_debit_ewallet_aktif=["713", "819"])
    assert hasil["snap_direct_debit_ewallet_aktif"] == ["713", "819"]


def test_update_config_direct_debit_ewallet_kode_tidak_dikenal_ditolak(single_tenant):
    with pytest.raises(ValueError):
        snap_advance_db.update_config(direct_debit_ewallet_aktif=["714"])  # BRI -- wajib binding, TIDAK dibuka
    with pytest.raises(ValueError):
        snap_advance_db.update_config(direct_debit_ewallet_aktif=["999"])  # kode tidak dikenal sama sekali


# ---------------------------------------------------------------------------
# payment_provider_client.py -- dispatch direct_debit
# ---------------------------------------------------------------------------

def test_direct_debit_ewallet_aktif_terfilter_label_resmi(single_tenant):
    _aktifkan_snap_direct_debit(["713", "819"])
    aktif = payment_provider_client.direct_debit_ewallet_aktif()
    assert aktif == {"713": "ShopeePay App", "819": "DANA"}


def test_buat_transaksi_direct_debit_tanpa_channel_code_ditolak(single_tenant):
    _aktifkan_snap_direct_debit()
    with pytest.raises(ValueError):
        payment_provider_client.buat_transaksi("direct_debit", "REF-1", 50000, {"nama": "Budi"})


def test_buat_transaksi_direct_debit_channel_code_belum_dibuka_ditolak(single_tenant):
    _aktifkan_snap_direct_debit()
    with pytest.raises(ValueError):
        payment_provider_client.buat_transaksi("direct_debit", "REF-1", 50000, {"nama": "Budi"}, channel_code="714")


def test_buat_transaksi_direct_debit_dispatch_ke_client(single_tenant, monkeypatch):
    _aktifkan_snap_direct_debit()
    dipanggil_dengan = {}

    def _fake_buat_transaksi_direct_debit(payment_reference, amount, channel_code, **kw):
        dipanggil_dengan["args"] = (payment_reference, amount, channel_code)
        return {
            "provider_transaction_id": "trx-dd-1", "channel_code": channel_code,
            "ewallet_deeplink_url": "https://faspay.test/pay/dd-1", "provider_response": "{}",
        }
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_direct_debit", _fake_buat_transaksi_direct_debit)

    hasil = payment_provider_client.buat_transaksi("direct_debit", "REF-1", 50000, {"nama": "Budi"}, channel_code="713")
    assert dipanggil_dengan["args"] == ("REF-1", 50000, "713")
    assert hasil["ewallet_deeplink_url"] == "https://faspay.test/pay/dd-1"
    assert hasil["channel_code"] == "713"


# ---------------------------------------------------------------------------
# routers/booking.py -- end-to-end checkout publik
# ---------------------------------------------------------------------------

def test_public_pengaturan_menyertakan_direct_debit_ewallet_aktif(app_client):
    _aktifkan_snap_direct_debit(["713"])
    r = app_client.get("/api/public/booking/pengaturan", params={"tenant": "mugen-hair-co"})
    assert r.status_code == 200, r.text
    assert r.json()["snap_direct_debit_ewallet_aktif"] == {"713": "ShopeePay App"}


def test_checkout_direct_debit_channel_tidak_aktif_ditolak(app_client):
    """channel_aktif belum mencakup "direct_debit" sama sekali -- ditolak
    422 SEBELUM booking dibuat, pola SAMA PERSIS validasi channel="va"."""
    snap_advance_db.update_config(
        merchant_id="37070", partner_id="37070", channel_id="77001",
        sandbox_private_key="-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----",
        channel_aktif=["va"], va_bank_aktif=["702"],
    )
    tenant = _tenant_default()
    barber_id, service_id = _siapkan_barber_dan_service(tenant["id"])
    tanggal = (_hari_ini_wib() + timedelta(days=1)).isoformat()
    body = {
        "barber_id": barber_id, "tanggal": tanggal, "jam_mulai": "10:00",
        "service_ids": [service_id], "customer_nama": "Budi", "customer_whatsapp": "081234567890",
        "metode_pembayaran": "gateway", "channel": "direct_debit", "bank_code": "713",
    }
    r = app_client.post("/api/public/booking", params={"tenant": "mugen-hair-co"}, json=body)
    assert r.status_code == 422


def test_checkout_direct_debit_channel_code_tidak_aktif_ditolak(app_client):
    """channel="direct_debit" aktif, TAPI bank_code (713) belum dicentang
    Super Admin -- ditolak 422, pola SAMA PERSIS bank VA tidak aktif."""
    _aktifkan_snap_direct_debit(["819"])  # HANYA DANA yang aktif
    tenant = _tenant_default()
    barber_id, service_id = _siapkan_barber_dan_service(tenant["id"])
    tanggal = (_hari_ini_wib() + timedelta(days=1)).isoformat()
    body = {
        "barber_id": barber_id, "tanggal": tanggal, "jam_mulai": "10:00",
        "service_ids": [service_id], "customer_nama": "Budi", "customer_whatsapp": "081234567890",
        "metode_pembayaran": "gateway", "channel": "direct_debit", "bank_code": "713",
    }
    r = app_client.post("/api/public/booking", params={"tenant": "mugen-hair-co"}, json=body)
    assert r.status_code == 422


def test_checkout_direct_debit_sukses(app_client, monkeypatch):
    _aktifkan_snap_direct_debit(["713"])
    tenant = _tenant_default()
    barber_id, service_id = _siapkan_barber_dan_service(tenant["id"])
    monkeypatch.setattr(payment_provider_client, "buat_transaksi",
                         lambda *a, **kw: {
                             "provider_transaction_id": "trx-dd-2", "channel_code": "713",
                             "ewallet_deeplink_url": "https://faspay.test/pay/dd-2", "provider_response": "{}",
                         })

    tanggal = (_hari_ini_wib() + timedelta(days=1)).isoformat()
    body = {
        "barber_id": barber_id, "tanggal": tanggal, "jam_mulai": "10:00",
        "service_ids": [service_id], "customer_nama": "Budi", "customer_whatsapp": "081234567890",
        "metode_pembayaran": "gateway", "channel": "direct_debit", "bank_code": "713",
    }
    r = app_client.post("/api/public/booking", params={"tenant": "mugen-hair-co"}, json=body)
    assert r.status_code == 200, r.text
    hasil = r.json()
    assert hasil["status_pembayaran"] == "menunggu_verifikasi"
    assert hasil["channel"] == "direct_debit"
    assert hasil["channel_code"] == "713"
    assert hasil["ewallet_label"] == "ShopeePay App"
    assert hasil["ewallet_deeplink_url"] == "https://faspay.test/pay/dd-2"
    assert hasil["payment_reference"]

    import snap_payment_db
    transaksi = snap_payment_db.get_transaksi_by_reference(hasil["payment_reference"])
    assert transaksi is not None
    assert transaksi["channel"] == "direct_debit"
    assert transaksi["channel_code"] == "713"
    assert transaksi["ewallet_deeplink_url"] == "https://faspay.test/pay/dd-2"


def test_checkout_direct_debit_ditolak_eksplisit_membatalkan_booking_otomatis(app_client, monkeypatch):
    """Pola SAMA PERSIS test_booking_gateway.py (channel va) -- provider
    menolak EKSPLISIT (bukan timeout) -> booking dibatalkan otomatis, slot
    bebas lagi."""
    _aktifkan_snap_direct_debit(["713"])
    tenant = _tenant_default()
    barber_id, service_id = _siapkan_barber_dan_service(tenant["id"])

    def _gagal(*a, **kw):
        raise gateway_client_base.GatewayRequestError("Provider menolak transaksi.")
    monkeypatch.setattr(payment_provider_client, "buat_transaksi", _gagal)

    tanggal = (_hari_ini_wib() + timedelta(days=1)).isoformat()
    body = {
        "barber_id": barber_id, "tanggal": tanggal, "jam_mulai": "10:00",
        "service_ids": [service_id], "customer_nama": "Budi", "customer_whatsapp": "081234567890",
        "metode_pembayaran": "gateway", "channel": "direct_debit", "bank_code": "713",
    }
    r = app_client.post("/api/public/booking", params={"tenant": "mugen-hair-co"}, json=body)
    assert r.status_code == 502

    # Slot bebas lagi -- booking baru di jam/tanggal yang sama (metode lain) harus berhasil.
    body2 = dict(body, metode_pembayaran="qris")
    r2 = app_client.post("/api/public/booking", params={"tenant": "mugen-hair-co"}, json=body2)
    assert r2.status_code == 200, r2.text


def test_rekonsiliasi_manual_direct_debit_belum_didukung_pesan_jelas(single_tenant, monkeypatch):
    """"Saya Sudah Bayar" customer untuk channel E-Wallet SENGAJA belum
    didukung (field respons SNAP Direct Debit Status belum terkonfirmasi) --
    pesan error HARUS jelas untuk customer (BUKAN teks internal "channel
    tidak didukung"), status TETAP ter-update otomatis lewat webhook resmi
    (jalur terpisah, tidak diuji di sini)."""
    import snap_payment_db
    import snap_webhook
    tenant_id = single_tenant["tenant_id"]
    barber_id, service_id = _siapkan_barber_dan_service(tenant_id)
    tanggal = (_hari_ini_wib() + timedelta(days=1)).isoformat()
    booking = booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal, jam_mulai="10:00", service_ids=[service_id],
        customer_nama="Budi", customer_whatsapp="081234567890", metode_pembayaran="gateway", tenant_id=tenant_id,
    )
    row = snap_payment_db.buat_transaksi(
        snap_payment_db.TRANSACTION_TYPE_BOOKING, tenant_id, 50000,
        booking_id=booking["id"], channel="direct_debit", channel_code="713",
    )
    with pytest.raises(ValueError, match="E-Wallet"):
        snap_webhook.rekonsiliasi_manual(row["id"], tenant_id=tenant_id)
