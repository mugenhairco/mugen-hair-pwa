"""test_faspay_settlement_otomatis.py — Settlement Faspay OTOMATIS harian
(jam 00:05 WIB untuk hari kemarin, dipicu cron eksternal) + endpoint
pemicunya POST /api/cron/settlement-faspay-harian.

Cakupan: settlement dibuat untuk hari kemarin atas nama sistem, hari ini
tidak disentuh, idempoten, tidak menimpa settlement manual tenant, susulan
untuk hari yang terlewat (dibatasi 3 hari), hari tanpa transaksi tidak
dibuatkan baris, isolasi tenant, tenant tidak aktif dilewati, H+1 langsung
bisa dijalankan, dan gerbang secret endpoint cron (fail-closed)."""

from datetime import datetime, timedelta

import pytest

import faspay_settlement_db
import snap_payment_db
from database import get_conn
from routers import cron_settlement_faspay

WIB = faspay_settlement_db.WIB


def _tgl(selisih_hari: int) -> str:
    return (datetime.now(WIB).date() - timedelta(days=selisih_hari)).isoformat()


def _buat_transaksi_snap(tenant_id, tanggal, *, status="PAID", amount=100000):
    trx = snap_payment_db.buat_transaksi(
        snap_payment_db.TRANSACTION_TYPE_BOOKING, tenant_id, amount, booking_id=1, channel="va", channel_code="702",
    )
    snap_payment_db.catat_hasil_create_transaction(
        trx["id"], provider_transaction_id=f"PROV-{trx['id']}", va_number=f"88808{trx['id']:05d}",
    )
    if status != "CREATED":
        snap_payment_db.update_status(trx["id"], status, sumber="test")
    with get_conn() as conn:
        conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id = ?",
                     (f"{tanggal}T10:00:00", trx["id"]))
    return trx["id"]


def _daftar(tenant_id):
    return faspay_settlement_db.list_settlements(tenant_id=tenant_id)


def test_membuat_settlement_hari_kemarin_atas_nama_sistem(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(1), amount=100000)
    _buat_transaksi_snap(tid, _tgl(1), amount=50000, status="PENDING")

    hasil = faspay_settlement_db.jalankan_settlement_otomatis()

    assert hasil["dibuat"] == 1 and hasil["gagal"] == 0
    [s] = _daftar(tid)
    assert s["tanggal"] == _tgl(1)
    assert s["dibuat_oleh_nama"] == "Sistem (otomatis)"
    assert s["dibuat_oleh_user_id"] == 0
    assert s["jumlah_transaksi"] == 2
    assert s["total_nominal"] == 150000
    assert s["jumlah_match"] == 1 and s["jumlah_warning"] == 1
    assert s["status_rekonsiliasi"] == faspay_settlement_db.STATUS_WARNING
    # closing dicatat di akhir tanggal settlement itu sendiri
    assert s["submitted_at"] == f"{_tgl(1)}T23:59:59+07:00"


def test_hari_ini_tidak_disettle(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(0))
    hasil = faspay_settlement_db.jalankan_settlement_otomatis()
    assert hasil["diperiksa"] == 0 and hasil["dibuat"] == 0
    assert _daftar(tid) == []


def test_idempoten_dijalankan_dua_kali(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(1))
    faspay_settlement_db.jalankan_settlement_otomatis()
    hasil = faspay_settlement_db.jalankan_settlement_otomatis()
    assert hasil["dibuat"] == 0 and hasil["sudah_ada"] == 1
    assert len(_daftar(tid)) == 1


def test_tidak_menimpa_settlement_manual_tenant(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(1))
    manual = faspay_settlement_db.buat_settlement(
        tid, "Test Toko", _tgl(1), {"id": 7, "username": "kasir"})
    hasil = faspay_settlement_db.jalankan_settlement_otomatis()
    assert hasil["dibuat"] == 0 and hasil["sudah_ada"] == 1
    [s] = _daftar(tid)
    assert s["id"] == manual["id"] and s["dibuat_oleh_nama"] == "kasir"


def test_menyusul_hari_yang_terlewat_dibatasi_tiga_hari(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(1))
    _buat_transaksi_snap(tid, _tgl(3))   # masih dalam jendela susulan
    _buat_transaksi_snap(tid, _tgl(6))   # di luar jendela -- tidak dibuatkan
    hasil = faspay_settlement_db.jalankan_settlement_otomatis()
    assert hasil["dibuat"] == 2
    assert sorted(s["tanggal"] for s in _daftar(tid)) == sorted([_tgl(1), _tgl(3)])


def test_hari_tanpa_transaksi_tidak_dibuatkan_baris(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(2))   # kemarin kosong, 2 hari lalu ada
    faspay_settlement_db.jalankan_settlement_otomatis()
    assert [s["tanggal"] for s in _daftar(tid)] == [_tgl(2)]


def test_terisolasi_per_tenant(two_tenants):
    a, b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    _buat_transaksi_snap(a, _tgl(1), amount=100000)
    _buat_transaksi_snap(b, _tgl(1), amount=250000)
    _buat_transaksi_snap(b, _tgl(1), amount=250000)
    faspay_settlement_db.jalankan_settlement_otomatis()
    [sa] = _daftar(a)
    [sb] = _daftar(b)
    assert (sa["jumlah_transaksi"], sa["total_nominal"]) == (1, 100000)
    assert (sb["jumlah_transaksi"], sb["total_nominal"]) == (2, 500000)


def test_tenant_tidak_aktif_dilewati(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(1))
    with get_conn() as conn:
        conn.execute("UPDATE tenants SET status = ? WHERE id = ?", ("suspended", tid))
    hasil = faspay_settlement_db.jalankan_settlement_otomatis()
    assert hasil["tenant_tidak_aktif"] == 1 and hasil["dibuat"] == 0
    assert _daftar(tid) == []


def test_h1_langsung_bisa_dijalankan_untuk_settlement_otomatis(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(1))
    faspay_settlement_db.jalankan_settlement_otomatis()
    [s] = _daftar(tid)
    assert faspay_settlement_db._bisa_h1(s) is True


def test_satu_tenant_gagal_tidak_menghentikan_yang_lain(two_tenants, monkeypatch):
    a, b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    _buat_transaksi_snap(a, _tgl(1))
    _buat_transaksi_snap(b, _tgl(1))
    asli = faspay_settlement_db.buat_settlement

    def _rusak_untuk_a(tenant_id, *args, **kwargs):
        if tenant_id == a:
            raise RuntimeError("sengaja gagal")
        return asli(tenant_id, *args, **kwargs)

    monkeypatch.setattr(faspay_settlement_db, "buat_settlement", _rusak_untuk_a)
    hasil = faspay_settlement_db.jalankan_settlement_otomatis()
    assert hasil["gagal"] == 1 and hasil["dibuat"] == 1
    assert _daftar(a) == [] and len(_daftar(b)) == 1


def test_tenant_melihat_settlement_otomatis_di_riwayatnya(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(1))
    faspay_settlement_db.jalankan_settlement_otomatis()
    r = single_tenant["client"].get("/api/settlement-faspay", headers=single_tenant["headers"])
    assert r.status_code == 200
    assert [s["tanggal"] for s in r.json()] == [_tgl(1)]


# ----------------------------- endpoint cron -----------------------------

def test_endpoint_cron_menolak_tanpa_atau_salah_secret(single_tenant, monkeypatch):
    monkeypatch.setattr(cron_settlement_faspay, "_SECRET", "rahasia-uji")
    c = single_tenant["client"]
    assert c.post("/api/cron/settlement-faspay-harian").status_code == 403
    assert c.post("/api/cron/settlement-faspay-harian", headers={"X-Cron-Secret": "salah"}).status_code == 403


def test_endpoint_cron_fail_closed_kalau_secret_belum_diisi(single_tenant, monkeypatch):
    monkeypatch.setattr(cron_settlement_faspay, "_SECRET", "")
    r = single_tenant["client"].post("/api/cron/settlement-faspay-harian", headers={"X-Cron-Secret": ""})
    assert r.status_code == 403


def test_endpoint_cron_menjalankan_settlement_otomatis(single_tenant, monkeypatch):
    monkeypatch.setattr(cron_settlement_faspay, "_SECRET", "rahasia-uji")
    # pemeriksaan ke Payment Gateway di latar belakang tidak ikut jalan di test ini
    monkeypatch.setattr(faspay_settlement_db, "mulai_pemeriksaan_otomatis_di_belakang", lambda: None)
    tid = single_tenant["tenant_id"]
    _buat_transaksi_snap(tid, _tgl(1))
    r = single_tenant["client"].post("/api/cron/settlement-faspay-harian", headers={"X-Cron-Secret": "rahasia-uji"})
    assert r.status_code == 200
    assert r.json()["dibuat"] == 1
    assert len(_daftar(tid)) == 1
