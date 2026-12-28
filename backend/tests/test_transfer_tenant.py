"""test_transfer_tenant.py — Uang yang harus ditransfer ke tenant (Super Admin):
uang masuk (booking + POS lewat Payment Gateway, PAID), potongan persen
dinamis per tenant, filter tanggal WIB, hak akses, dan audit."""

from decimal import Decimal

import pytest

import snap_payment_db
import transfer_tenant_db
from database import get_conn


def _login_superadmin(client, username="sa-transfer", password="rahasia123"):
    import auth_db
    auth_db.tambah_user(username=username, password=password, role="superadmin", tenant_id=None)
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _trx(tenant_id, jenis, amount, status="PAID", created_at=None, entity=1):
    if jenis == "BOOKING":
        row = snap_payment_db.buat_transaksi(snap_payment_db.TRANSACTION_TYPE_BOOKING, tenant_id, amount,
                                              booking_id=entity, channel="qris")
    elif jenis == "POS":
        row = snap_payment_db.buat_transaksi(snap_payment_db.TRANSACTION_TYPE_POS, tenant_id, amount,
                                              pos_transaksi_id=entity, channel="qris")
    else:
        row = snap_payment_db.buat_transaksi(snap_payment_db.TRANSACTION_TYPE_SAAS_BILLING, tenant_id, amount,
                                              subscription_invoice_id=entity, channel="qris")
    if status != "CREATED":
        snap_payment_db.update_status(row["id"], status, sumber="test")
    if created_at:
        with get_conn() as conn:
            conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id = ?", (created_at, row["id"]))
    return row["id"]


def _item(data, tenant_id):
    return next(i for i in data["items"] if i["tenant_id"] == tenant_id)


def test_uang_masuk_hanya_booking_dan_pos_yang_paid(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 100000, entity=1)
    _trx(tid, "POS", 50000, entity=2)
    _trx(tid, "BOOKING", 70000, status="PENDING", entity=3)       # belum dibayar
    _trx(tid, "BOOKING", 80000, status="FAILED", entity=4)        # gagal
    _trx(tid, "SAAS", 999000, entity=5)                           # langganan ke Rivoir, bukan uang tenant
    it = _item(transfer_tenant_db.hitung_per_tenant(), tid)
    assert it["uang_masuk"] == 150000
    assert (it["uang_masuk_booking"], it["uang_masuk_pos"], it["jumlah_transaksi"]) == (100000, 50000, 2)
    assert it["potongan_persen"] == 0 and it["nominal_potongan"] == 0
    assert it["harus_ditransfer"] == 150000


def test_potongan_persen_per_tenant_berbeda(two_tenants):
    a, b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    _trx(a, "BOOKING", 100000, entity=1)
    _trx(b, "BOOKING", 100000, entity=2)
    transfer_tenant_db.set_potongan_persen(a, 5, "sa")
    transfer_tenant_db.set_potongan_persen(b, 2.5, "sa")
    data = transfer_tenant_db.hitung_per_tenant()
    assert (_item(data, a)["nominal_potongan"], _item(data, a)["harus_ditransfer"]) == (5000, 95000)
    assert (_item(data, b)["nominal_potongan"], _item(data, b)["harus_ditransfer"]) == (2500, 97500)
    assert data["total"]["uang_masuk"] == 200000
    assert data["total"]["nominal_potongan"] == 7500
    assert data["total"]["harus_ditransfer"] == 192500


def test_potongan_dibulatkan_ke_rupiah(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "POS", 10001)
    transfer_tenant_db.set_potongan_persen(tid, "12.5", "sa")     # 1250.125 -> 1250
    it = _item(transfer_tenant_db.hitung_per_tenant(), tid)
    assert it["nominal_potongan"] == 1250 and it["harus_ditransfer"] == 8751
    assert transfer_tenant_db.hitung_potongan(3, Decimal("50")) == 2   # 1.5 dibulatkan ke atas


@pytest.mark.parametrize("nilai", [-1, 100.01, "abc", float("nan"), float("inf")])
def test_potongan_tidak_valid_ditolak(single_tenant, nilai):
    with pytest.raises(ValueError):
        transfer_tenant_db.set_potongan_persen(single_tenant["tenant_id"], nilai, "sa")


def test_filter_tanggal_hari_wib(single_tenant):
    tid = single_tenant["tenant_id"]
    # created_at UTC naif: 2026-08-22T20:00 UTC = 23 Agu 03:00 WIB (hari WIB 23 Agu)
    _trx(tid, "BOOKING", 10000, created_at="2026-08-22T20:00:00", entity=1)
    # 2026-08-23T18:00 UTC = 24 Agu 01:00 WIB (hari WIB 24 Agu)
    _trx(tid, "BOOKING", 20000, created_at="2026-08-23T18:00:00", entity=2)
    d23 = _item(transfer_tenant_db.hitung_per_tenant("2026-08-23", "2026-08-23"), tid)
    d24 = _item(transfer_tenant_db.hitung_per_tenant("2026-08-24", "2026-08-24"), tid)
    semua = _item(transfer_tenant_db.hitung_per_tenant("2026-08-23", "2026-08-24"), tid)
    assert (d23["uang_masuk"], d24["uang_masuk"], semua["uang_masuk"]) == (10000, 20000, 30000)
    with pytest.raises(ValueError):
        transfer_tenant_db.hitung_per_tenant("2026-08-24", "2026-08-23")
    with pytest.raises(ValueError):
        transfer_tenant_db.hitung_per_tenant("23-08-2026")


def test_tenant_tanpa_transaksi_tetap_muncul_dengan_nol(single_tenant):
    it = _item(transfer_tenant_db.hitung_per_tenant(), single_tenant["tenant_id"])
    assert (it["uang_masuk"], it["harus_ditransfer"], it["jumlah_transaksi"]) == (0, 0, 0)


def test_endpoint_superadmin_daftar_dan_ubah_potongan_tercatat_audit(single_tenant):
    client, tid = single_tenant["client"], single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 200000)
    headers = _login_superadmin(client)
    r = client.put(f"/api/superadmin/transfer-tenant/{tid}/potongan", json={"persen": 10}, headers=headers)
    assert r.status_code == 200 and r.json()["potongan_persen"] == 10
    r = client.get("/api/superadmin/transfer-tenant", headers=headers)
    assert r.status_code == 200
    it = _item(r.json(), tid)
    assert (it["uang_masuk"], it["nominal_potongan"], it["harus_ditransfer"]) == (200000, 20000, 180000)
    import superadmin_audit_db
    assert any(l["aksi"] == "ubah_potongan_transfer_tenant" and l["tenant_id"] == tid
               for l in superadmin_audit_db.list_log())


def test_endpoint_validasi_dan_404(single_tenant):
    client, tid = single_tenant["client"], single_tenant["tenant_id"]
    headers = _login_superadmin(client)
    assert client.put(f"/api/superadmin/transfer-tenant/{tid}/potongan", json={"persen": 101}, headers=headers).status_code == 422
    assert client.put("/api/superadmin/transfer-tenant/99999/potongan", json={"persen": 5}, headers=headers).status_code == 404
    assert client.get("/api/superadmin/transfer-tenant?tanggal_mulai=salah", headers=headers).status_code == 422


def test_owner_tenant_tidak_boleh_mengakses(single_tenant):
    client, tid, headers = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    assert client.get("/api/superadmin/transfer-tenant", headers=headers).status_code in (401, 403)
    assert client.put(f"/api/superadmin/transfer-tenant/{tid}/potongan", json={"persen": 0}, headers=headers).status_code in (401, 403)
    assert client.get("/api/superadmin/transfer-tenant").status_code in (401, 403)
