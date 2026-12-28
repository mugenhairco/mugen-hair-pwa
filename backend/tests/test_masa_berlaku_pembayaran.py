"""Masa berlaku pembayaran QR/VA (expiredDate VA / validityPeriod QRIS) yang bisa
diatur Super Admin per jenis transaksi (booking / pos / billing)."""
import json
from datetime import datetime, timedelta

import booking_db
import gateway_client_base as core
import payment_provider_client
import pos_db
import pytest
import snap_advance_client
import snap_advance_db

from test_snap_advance import _RekamPanggilan, _pasang_kredensial_snap


def _waktu(teks: str) -> datetime:
    """'2026-12-28T14:30:00+07:00' -> datetime (tz-aware)."""
    return datetime.fromisoformat(teks)


# ---------------------------------------------------------------- konfigurasi

def test_default_masa_berlaku_booking_pos_15_billing_akhir_hari(single_tenant):
    assert snap_advance_db.masa_berlaku_menit("booking") == 15
    assert snap_advance_db.masa_berlaku_menit("pos") == 15
    assert snap_advance_db.masa_berlaku_menit("billing") == 0
    cfg = snap_advance_db.get_config()
    assert cfg["snap_masa_berlaku_booking_menit"] == 15
    assert cfg["snap_masa_berlaku_pos_menit"] == 15
    assert cfg["snap_masa_berlaku_billing_menit"] == 0


def test_update_config_menyimpan_masa_berlaku_per_jenis(single_tenant):
    cfg = snap_advance_db.update_config(masa_berlaku_booking_menit=30, masa_berlaku_pos_menit=10,
                                         masa_berlaku_billing_menit=120)
    assert (cfg["snap_masa_berlaku_booking_menit"], cfg["snap_masa_berlaku_pos_menit"],
            cfg["snap_masa_berlaku_billing_menit"]) == (30, 10, 120)
    assert snap_advance_db.masa_berlaku_menit("booking") == 30
    assert snap_advance_db.masa_berlaku_menit("pos") == 10
    assert snap_advance_db.masa_berlaku_menit("billing") == 120


def test_update_config_masa_berlaku_hanya_satu_jenis_tidak_mengubah_lainnya(single_tenant):
    snap_advance_db.update_config(masa_berlaku_booking_menit=25)
    assert snap_advance_db.masa_berlaku_menit("booking") == 25
    assert snap_advance_db.masa_berlaku_menit("pos") == 15
    assert snap_advance_db.masa_berlaku_menit("billing") == 0


@pytest.mark.parametrize("jenis,nilai", [
    ("booking", 4), ("booking", 1441), ("booking", 0), ("booking", -1),
    ("pos", 1), ("pos", 0), ("billing", -5), ("billing", 1441),
])
def test_update_config_masa_berlaku_di_luar_batas_ditolak(single_tenant, jenis, nilai):
    with pytest.raises(ValueError):
        snap_advance_db.update_config(**{f"masa_berlaku_{jenis}_menit": nilai})


def test_billing_boleh_nol_artinya_sampai_akhir_hari(single_tenant):
    snap_advance_db.update_config(masa_berlaku_billing_menit=60)
    snap_advance_db.update_config(masa_berlaku_billing_menit=0)
    assert snap_advance_db.masa_berlaku_menit("billing") == 0


def test_masa_berlaku_jenis_tidak_dikenal_ditolak(single_tenant):
    with pytest.raises(ValueError):
        snap_advance_db.masa_berlaku_menit("lainnya")


def test_nilai_tersimpan_rusak_jatuh_ke_default(single_tenant):
    import database as db
    db.set_settings_bulk({"snap_masa_berlaku_booking_menit": "abc", "snap_masa_berlaku_pos_menit": "2"}, tenant_id=None)
    assert snap_advance_db.masa_berlaku_menit("booking") == 15
    assert snap_advance_db.masa_berlaku_menit("pos") == 15


# ------------------------------------------------- yang dikirim ke Payment Gateway

def test_va_expired_date_sesuai_masa_berlaku_menit(single_tenant, monkeypatch):
    _pasang_kredensial_snap()
    rekam = _RekamPanggilan()
    monkeypatch.setattr(core, "post_json_raw", rekam)
    sebelum = core.now_wib()
    snap_advance_client.buat_transaksi_va(
        "BOOKING-1-42-abc123456789", 100000, {"nama": "Budi", "whatsapp": "081234567890"},
        channel_code="702", masa_berlaku_menit=15)
    body = json.loads(rekam.panggilan[-1]["raw_body"])
    selisih = _waktu(body["expiredDate"]) - sebelum
    assert timedelta(minutes=14) < selisih < timedelta(minutes=16)
    assert body["expiredDate"].endswith("+07:00")


def test_va_tanpa_masa_berlaku_tetap_akhir_hari(single_tenant, monkeypatch):
    _pasang_kredensial_snap()
    rekam = _RekamPanggilan()
    monkeypatch.setattr(core, "post_json_raw", rekam)
    snap_advance_client.buat_transaksi_va(
        "BOOKING-1-42-abc123456789", 100000, {"nama": "Budi", "whatsapp": "081234567890"}, channel_code="702")
    body = json.loads(rekam.panggilan[-1]["raw_body"])
    assert _waktu(body["expiredDate"]).strftime("%H:%M:%S") == "23:59:59"


def test_qris_validity_period_sesuai_masa_berlaku_dan_disimpan_sebagai_expired_at(single_tenant, monkeypatch):
    _pasang_kredensial_snap()
    rekam = _RekamPanggilan()
    monkeypatch.setattr(core, "post_json_raw", rekam)
    sebelum = core.now_wib()
    hasil = snap_advance_client.buat_transaksi_qris(
        "BOOKING-1-42-abc123456789", 25000, {"whatsapp": "081234567890"}, masa_berlaku_menit=30)
    body = json.loads(rekam.panggilan[-1]["raw_body"])
    selisih = _waktu(body["validityPeriod"]) - sebelum
    assert timedelta(minutes=29) < selisih < timedelta(minutes=31)
    assert hasil["expired_at"] == body["validityPeriod"]


def test_qris_tanpa_masa_berlaku_tetap_akhir_hari(single_tenant, monkeypatch):
    _pasang_kredensial_snap()
    rekam = _RekamPanggilan()
    monkeypatch.setattr(core, "post_json_raw", rekam)
    snap_advance_client.buat_transaksi_qris("BOOKING-1-42-abc123456789", 25000, {"whatsapp": "081234567890"})
    body = json.loads(rekam.panggilan[-1]["raw_body"])
    assert _waktu(body["validityPeriod"]).strftime("%H:%M:%S") == "23:59:59"


@pytest.mark.parametrize("jenis", ["booking", "pos"])
def test_dispatch_qris_memakai_masa_berlaku_jenis_dari_config(single_tenant, monkeypatch, jenis):
    _pasang_kredensial_snap()
    snap_advance_db.update_config(masa_berlaku_booking_menit=20)
    snap_advance_db.update_config(masa_berlaku_pos_menit=10)
    diharapkan = 20 if jenis == "booking" else 10
    rekam = _RekamPanggilan()
    monkeypatch.setattr(core, "post_json_raw", rekam)
    sebelum = core.now_wib()
    payment_provider_client.buat_transaksi(
        "qris", "BOOKING-1-42-abc123456789", 25000, {"whatsapp": "081234567890"}, channel_code="711", jenis=jenis)
    body = json.loads(rekam.panggilan[-1]["raw_body"])
    selisih = _waktu(body["validityPeriod"]) - sebelum
    assert timedelta(minutes=diharapkan - 1) < selisih < timedelta(minutes=diharapkan + 1)


def test_dispatch_va_billing_nol_tetap_akhir_hari(single_tenant, monkeypatch):
    _pasang_kredensial_snap()
    rekam = _RekamPanggilan()
    monkeypatch.setattr(core, "post_json_raw", rekam)
    payment_provider_client.buat_transaksi(
        "va", "SAAS-1-42-abc123456789", 150000, {"nama": "Toko", "whatsapp": "081234567890"},
        channel_code="702", jenis="billing")
    body = json.loads(rekam.panggilan[-1]["raw_body"])
    assert _waktu(body["expiredDate"]).strftime("%H:%M:%S") == "23:59:59"


def test_dispatch_tanpa_jenis_tidak_meneruskan_masa_berlaku(single_tenant, monkeypatch):
    """Pemanggil lama (tanpa `jenis`) tetap memakai perilaku lama -- kwarg masa_berlaku_menit tidak dikirim."""
    diterima = {}

    def _fake(ref, amount, cd, **kw):
        diterima.update(kw)
        return {"va_number": "1"}
    monkeypatch.setattr(snap_advance_client, "buat_transaksi_va", _fake)
    payment_provider_client.buat_transaksi("va", "REF-1", 1000, {}, channel_code="702")
    assert "masa_berlaku_menit" not in diterima


# ------------------------------------------------ batas pembatalan otomatis aplikasi

def test_batas_pembatalan_otomatis_booking_dan_pos_mengikuti_config(single_tenant):
    assert booking_db.gateway_expire_menit() == 15
    assert pos_db.gateway_expire_menit() == 15
    snap_advance_db.update_config(masa_berlaku_booking_menit=45, masa_berlaku_pos_menit=20)
    assert booking_db.gateway_expire_menit() == 45
    assert pos_db.gateway_expire_menit() == 20


def test_sisa_detik_gateway_pos_mengikuti_config(single_tenant):
    snap_advance_db.update_config(masa_berlaku_pos_menit=20)
    t = datetime(2026, 12, 28, 10, 0, 0)
    pos = {"status": "menunggu", "metode_pembayaran": "gateway", "created_at": t.isoformat()}
    assert pos_db.sisa_detik_gateway(pos, sekarang=t) == 20 * 60
    assert pos_db.sisa_detik_gateway(pos, sekarang=t + timedelta(minutes=5)) == 15 * 60


# ---------------------------------------------------------------- endpoint Super Admin

def test_endpoint_config_snap_advance_menyimpan_dan_menolak_masa_berlaku(app_client, single_tenant):
    from test_snap_advance import _buat_superadmin_dan_login
    h = _buat_superadmin_dan_login(app_client)
    r = app_client.put("/api/superadmin/snap-advance/config", json={"masa_berlaku_booking_menit": 25}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["snap_masa_berlaku_booking_menit"] == 25
    r = app_client.put("/api/superadmin/snap-advance/config", json={"masa_berlaku_booking_menit": 2}, headers=h)
    assert r.status_code == 422
    assert snap_advance_db.masa_berlaku_menit("booking") == 25
