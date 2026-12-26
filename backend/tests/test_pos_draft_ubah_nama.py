"""
test_pos_draft_ubah_nama.py -- PUT /api/pos/draft/{id} (tab Draft POS)
=======================================================================
Tombol pensil di rincian draft (frontend/app/js/pages/pos.js) mengganti NAMA
CUSTOMER draft yang sudah ada. Endpoint baru, tanpa perubahan skema database.

Yang diverifikasi:
1. Nama customer berubah, barber_id/id tetap, dan list draft mengembalikan nama baru.
2. Nama kosong/spasi ditolak 422 dan nama lama tidak berubah.
3. Draft tidak ada -> 404.
4. Isolasi tenant: tenant lain tidak bisa mengubah draft milik tenant ini (404).
"""

import database as db
import pos_draft_db


def _buat_draft(tenant_id, nama="Andi"):
    barber_id = db.add_barber("Jaka", tenant_id=tenant_id)
    return pos_draft_db.buat_draft(tenant_id, barber_id, nama, "tester")


def test_ubah_nama_customer_berhasil(single_tenant):
    c, h, t = single_tenant["client"], single_tenant["headers"], single_tenant["tenant_id"]
    d = _buat_draft(t)
    r = c.put(f"/api/pos/draft/{d['id']}", json={"customer_nama": "  Budi  "}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["customer_nama"] == "Budi"
    assert r.json()["id"] == d["id"] and r.json()["barber_id"] == d["barber_id"]
    daftar = c.get("/api/pos/draft", headers=h).json()
    assert [x["customer_nama"] for x in daftar] == ["Budi"]


def test_ubah_nama_kosong_ditolak(single_tenant):
    c, h, t = single_tenant["client"], single_tenant["headers"], single_tenant["tenant_id"]
    d = _buat_draft(t)
    r = c.put(f"/api/pos/draft/{d['id']}", json={"customer_nama": "   "}, headers=h)
    assert r.status_code == 422
    assert c.get("/api/pos/draft", headers=h).json()[0]["customer_nama"] == "Andi"


def test_ubah_draft_tidak_ada_404(single_tenant):
    c, h = single_tenant["client"], single_tenant["headers"]
    r = c.put("/api/pos/draft/99999", json={"customer_nama": "X"}, headers=h)
    assert r.status_code == 404


def test_ubah_draft_tenant_lain_404(two_tenants):
    c = two_tenants["client"]
    d = _buat_draft(two_tenants["tenant_a"])
    r = c.put(f"/api/pos/draft/{d['id']}", json={"customer_nama": "Hack"}, headers=two_tenants["headers_b"])
    assert r.status_code == 404
    assert pos_draft_db.list_draft(two_tenants["tenant_a"])[0]["customer_nama"] == "Andi"
