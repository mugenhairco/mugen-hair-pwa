"""test_produk_stok_rahasia.py — Koreksi Stok Rahasia (PERMINTAAN Owner)
=============================================================================
Fitur: Owner (role 'admin' MURNI) bisa mengubah sisa stok produk langsung
ke nilai yang diminta lewat PUT /api/produk/{id}/stok-rahasia, TANPA baris
itu pernah muncul di Riwayat Mutasi (GET /api/produk/mutasi) -- lihat
database.py::atur_stok_rahasia_produk() + get_mutasi_produk_list().

Cakupan:
1. Stok berubah (naik & turun) tapi TIDAK tercatat di get_mutasi_produk_list().
2. Staff Admin yang punya izin_produk_mutasi TETAP ditolak (403) -- fitur
   ini require_admin MURNI, bukan lewat tree izin biasa.
3. Owner bisa lewat endpoint API, hasil `stok` di respons sudah terbaru.
4. Nilai negatif ditolak.
5. Diff nol tidak menyisipkan baris apa pun.
6. Baris 'koreksi_rahasia' tidak bisa disentuh lewat Koreksi/Hapus Mutasi biasa.
"""

from datetime import datetime

import auth_db
import database as db

HARI_INI = datetime.now().strftime("%Y-%m-%d")


def _setup(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    produk_id = db.tambah_produk("Produk Stok Rahasia", harga_modal=10000, harga_jual=30000, tenant_id=tenant_id)
    db.restock_produk(produk_id, HARI_INI, 50)
    return tenant_id, produk_id


def test_atur_stok_rahasia_mengubah_stok_tanpa_tercatat_di_riwayat(single_tenant):
    tenant_id, produk_id = _setup(single_tenant)
    jumlah_mutasi_sebelum = len(db.get_mutasi_produk_list(produk_id=produk_id, tenant_id=tenant_id))

    db.atur_stok_rahasia_produk(produk_id, 80)  # naik dari 50 -> 80
    assert db.get_stok_produk(produk_id) == 80

    mutasi_setelah = db.get_mutasi_produk_list(produk_id=produk_id, tenant_id=tenant_id)
    assert len(mutasi_setelah) == jumlah_mutasi_sebelum  # TIDAK ada baris baru yang terlihat
    assert all(m["tipe"] != "koreksi_rahasia" for m in mutasi_setelah)


def test_atur_stok_rahasia_bisa_mengurangi_stok(single_tenant):
    tenant_id, produk_id = _setup(single_tenant)
    db.atur_stok_rahasia_produk(produk_id, 10)  # turun dari 50 -> 10
    assert db.get_stok_produk(produk_id) == 10
    mutasi = db.get_mutasi_produk_list(produk_id=produk_id, tenant_id=tenant_id)
    assert all(m["tipe"] != "koreksi_rahasia" for m in mutasi)


def test_atur_stok_rahasia_diff_nol_tidak_menyisipkan_baris(single_tenant):
    tenant_id, produk_id = _setup(single_tenant)
    stok_sekarang = db.get_stok_produk(produk_id)
    db.atur_stok_rahasia_produk(produk_id, stok_sekarang)  # sama persis, no-op
    assert db.get_stok_produk(produk_id) == stok_sekarang
    # Riwayat Mutasi tetap hanya baris restock awal (tidak ada baris rahasia
    # kosong yang disisipkan).
    mutasi = db.get_mutasi_produk_list(produk_id=produk_id, tenant_id=tenant_id)
    assert len(mutasi) == 1
    assert mutasi[0]["tipe"] == "restock"


def test_atur_stok_rahasia_tidak_boleh_negatif(single_tenant):
    tenant_id, produk_id = _setup(single_tenant)
    try:
        db.atur_stok_rahasia_produk(produk_id, -5)
        assert False, "Harusnya ValueError"
    except ValueError:
        pass
    assert db.get_stok_produk(produk_id) == 50  # tidak berubah


def test_endpoint_stok_rahasia_owner_berhasil(single_tenant):
    client, headers, tenant_id = single_tenant["client"], single_tenant["headers"], single_tenant["tenant_id"]
    produk_id = db.tambah_produk("Produk API Rahasia", harga_modal=5000, harga_jual=15000, tenant_id=tenant_id)
    db.restock_produk(produk_id, HARI_INI, 20)

    r = client.put(f"/api/produk/{produk_id}/stok-rahasia", json={"stok": 7}, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["stok"] == 7

    mutasi = client.get("/api/produk/mutasi", headers=headers).json()
    assert all(m["produk_id"] != produk_id or m["tipe"] != "koreksi_rahasia" for m in mutasi)


def test_endpoint_stok_rahasia_staff_dengan_izin_mutasi_tetap_ditolak(single_tenant):
    """Inti fitur: staff Admin yang SUDAH diberi izin_produk_mutasi (bisa
    Restock/Jual/Tester biasa) TETAP TIDAK bisa memanggil endpoint ini --
    require_admin, bukan require_permission("izin_produk_mutasi")."""
    client, headers, tenant_id = single_tenant["client"], single_tenant["headers"], single_tenant["tenant_id"]
    role = client.post("/api/pengaturan/user-roles", json={"nama": "Kasir Stok"}, headers=headers).json()
    client.put(f"/api/pengaturan/user-roles/{role['id']}/permissions", headers=headers,
               json={"izin": {"izin_produk_mutasi": True, "izin_produk_kelola": True, "izin_produk_hapus": True}})
    auth_db.tambah_user("staffStok1", "password123", role="staff", tenant_id=tenant_id, custom_role_id=role["id"])
    r = client.post("/api/auth/login", json={"username": "staffStok1", "password": "password123"})
    headers_staff = {"Authorization": f"Bearer {r.json()['token']}"}

    produk_id = db.tambah_produk("Produk Staff Rahasia", harga_modal=5000, harga_jual=15000, tenant_id=tenant_id)
    db.restock_produk(produk_id, HARI_INI, 20)

    r2 = client.put(f"/api/produk/{produk_id}/stok-rahasia", json={"stok": 1}, headers=headers_staff)
    assert r2.status_code == 403
    assert db.get_stok_produk(produk_id) == 20  # tidak berubah sama sekali


def test_koreksi_dan_hapus_mutasi_biasa_tidak_bisa_sentuh_baris_rahasia(single_tenant):
    tenant_id, produk_id = _setup(single_tenant)
    db.atur_stok_rahasia_produk(produk_id, 5)  # 50 -> 5, menyisipkan baris 'koreksi_rahasia'

    with db.get_conn() as conn:
        baris = conn.execute(
            "SELECT id FROM produk_mutasi WHERE produk_id = ? AND tipe = 'koreksi_rahasia'",
            (produk_id,),
        ).fetchone()
    assert baris is not None
    mutasi_id_rahasia = baris["id"]

    try:
        db.koreksi_mutasi_produk(mutasi_id_rahasia, HARI_INI, 100)
        assert False, "Harusnya ValueError (dianggap tidak ditemukan)"
    except ValueError as e:
        assert "tidak ditemukan" in str(e)

    db.hapus_mutasi_produk(mutasi_id_rahasia)  # no-op, TIDAK boleh menghapus apa pun
    assert db.get_stok_produk(produk_id) == 5  # stok tetap hasil koreksi rahasia
