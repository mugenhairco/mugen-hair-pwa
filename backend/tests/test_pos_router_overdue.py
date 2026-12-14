"""test_pos_router_overdue.py — FITUR BARU Penguncian Upload Rekap
(PERMINTAAN Owner): endpoint HTTP /api/pos/booking-overdue (GET/resolve)
+ /api/pos/transaksi-hari-ini/upload ditolak 422 selagi masih ada booking
overdue -- lihat booking_db.get_booking_overdue_verifikasi()/
resolve_booking_overdue() untuk logika inti (sudah dites di
test_pos_overdue_verifikasi.py), file ini HANYA menguji lapisan
routers/pos.py (otorisasi tenant, status code, guard Upload)."""

import itertools
from datetime import datetime, timedelta

import booking_db
import database as db
from booking_db import _hari_ini_wib, get_conn

_urutan_unik = itertools.count(1)


def _siapkan_barber_dan_service(tenant_id, nominal=100000):
    n = next(_urutan_unik)
    barber_id = db.add_barber(f"Barber Router Overdue T{tenant_id}-{n}", tenant_id=tenant_id)
    service_id = db.add_service(f"Potong Rambut Router Overdue T{tenant_id}-{n}", nominal, tenant_id=tenant_id)
    return barber_id, service_id


def _buat_booking_dibuat_kemarin(tenant_id, metode_pembayaran="qris", nominal=100000):
    booking_db.update_payment_settings(metode_aktif=["qris", "gateway", "cash"], tenant_id=tenant_id)
    barber_id, service_id = _siapkan_barber_dan_service(tenant_id, nominal)
    tanggal_layanan = (_hari_ini_wib() + timedelta(days=4)).isoformat()
    booking = booking_db.buat_booking(
        barber_id=barber_id, tanggal=tanggal_layanan, jam_mulai="10:00", service_ids=[service_id],
        customer_nama="Budi", customer_whatsapp="081234567890", metode_pembayaran=metode_pembayaran,
        tenant_id=tenant_id,
    )
    kemarin = (datetime.now() - timedelta(days=1)).isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute("UPDATE bookings SET created_at = ? WHERE id = ?", (kemarin, booking["id"]))
    return booking_db.get_booking(booking["id"])


def test_upload_ditolak_422_selagi_ada_booking_overdue(single_tenant):
    client = single_tenant["client"]
    headers = single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    _buat_booking_dibuat_kemarin(tenant_id)

    r = client.post("/api/pos/transaksi-hari-ini/upload", headers=headers)
    assert r.status_code == 422, r.text
    assert "overdue" in r.json()["detail"].lower() or "belum diverifikasi" in r.json()["detail"].lower()


def test_booking_overdue_list_dan_resolve_ya_lewat_endpoint(single_tenant, monkeypatch):
    client = single_tenant["client"]
    headers = single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr("booking_db.whatsapp_service.kirim_whatsapp_dengan_id", lambda *a, **kw: (True, None))
    overdue = _buat_booking_dibuat_kemarin(tenant_id)

    r_list = client.get("/api/pos/booking-overdue", headers=headers)
    assert r_list.status_code == 200, r_list.text
    assert [b["id"] for b in r_list.json()] == [overdue["id"]]

    r_resolve = client.post(
        f"/api/pos/booking-overdue/{overdue['id']}/resolve", json={"sudah_bayar": True}, headers=headers)
    assert r_resolve.status_code == 200, r_resolve.text
    assert r_resolve.json()["status_pembayaran"] == "terverifikasi"
    assert r_resolve.json()["pembayaran_diterima_at"] == overdue["created_at"]

    # Overdue sudah tuntas -- Upload sekarang boleh.
    r_upload = client.post("/api/pos/transaksi-hari-ini/upload", headers=headers)
    assert r_upload.status_code == 200, r_upload.text


def test_booking_overdue_resolve_tidak_membatalkan_lewat_endpoint(single_tenant, monkeypatch):
    client = single_tenant["client"]
    headers = single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr("booking_db.whatsapp_service.kirim_whatsapp_dengan_id", lambda *a, **kw: (True, None))
    overdue = _buat_booking_dibuat_kemarin(tenant_id)

    r_resolve = client.post(
        f"/api/pos/booking-overdue/{overdue['id']}/resolve", json={"sudah_bayar": False}, headers=headers)
    assert r_resolve.status_code == 200, r_resolve.text
    assert r_resolve.json()["status_booking"] == "dibatalkan"

    r_list = client.get("/api/pos/booking-overdue", headers=headers)
    assert r_list.json() == []


def test_booking_overdue_resolve_tolak_tenant_lain(single_tenant):
    import auth_db
    import tenant_db

    client = single_tenant["client"]
    headers = single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    overdue = _buat_booking_dibuat_kemarin(tenant_id)

    tenant_lain = tenant_db.buat_tenant("test-toko-lain-overdue", "Test Toko Lain")
    auth_db.tambah_user("owner_lain_overdue", "password123", role="admin", tenant_id=tenant_lain)
    r_login = client.post("/api/auth/login", json={"username": "owner_lain_overdue", "password": "password123"})
    assert r_login.status_code == 200, r_login.text
    headers_lain = {"Authorization": f"Bearer {r_login.json()['token']}"}

    r_resolve = client.post(
        f"/api/pos/booking-overdue/{overdue['id']}/resolve", json={"sudah_bayar": True}, headers=headers_lain)
    assert r_resolve.status_code == 404, r_resolve.text
