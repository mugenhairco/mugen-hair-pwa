"""test_bonus_service_libur.py — Pemindahan "Maksimal Hari Libur (utk Bonus
Customer)" + "Potongan Bonus jika Libur Melebihi Batas" dari tab Komisi ke
tab Bonus Service (PERMINTAAN Owner)
=============================================================================
Sebelumnya kedua field ini disimpan lewat /api/pengaturan/komisi (digerbang
izin_setting_komisi), SATU paket dengan persentase_komisi. Form-nya di
frontend dipindah ke tab "Bonus Service" (pages/pengaturan.js::
renderBonusService()) -- izinnya ikut dipindah ke izin_setting_bonus_service
lewat endpoint baru /api/pengaturan/bonus-service-libur (lihat
routers/pengaturan.py::BONUS_SERVICE_LIBUR_KEYS), supaya staff yang cuma
diberi izin tab Bonus Service (tanpa izin tab Komisi) tetap bisa mengatur
field ini. Key setting di database TIDAK berubah, hanya jalur API+izinnya.

Test di sini FOKUS pada: (1) /komisi sekarang murni persentase_komisi saja,
(2) endpoint baru /bonus-service-libur bisa baca+simpan kedua field itu,
(3) gerbang izinnya benar-benar terpisah (fail-closed per key, pola SAMA
PERSIS test_perluasan_hak_akses_admin.py)."""

import database as db


def _buat_role_dan_staff(client, headers_owner, tenant_id, nama_role="Kasir",
                          username="staff_bonus_libur", password="passwordS123"):
    import auth_db
    role = client.post("/api/pengaturan/user-roles", json={"nama": nama_role}, headers=headers_owner).json()
    auth_db.tambah_user(username, password, role="staff", tenant_id=tenant_id, custom_role_id=role["id"])
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    headers_staff = {"Authorization": f"Bearer {r.json()['token']}"}
    return role["id"], headers_staff


def _beri_izin(client, headers_owner, role_id: int, key: str):
    r = client.put(f"/api/pengaturan/user-roles/{role_id}/permissions",
                    json={"izin": {key: True}}, headers=headers_owner)
    assert r.status_code == 200, r.text


def test_komisi_sekarang_murni_persentase_komisi(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    r = client.put("/api/pengaturan/komisi", json={"persentase_komisi": 35}, headers=headers)
    assert r.status_code == 200, r.text
    # nilai setting disimpan sebagai teks ("35.0") -- bandingkan sebagai angka
    assert list(r.json().keys()) == ["persentase_komisi"]
    assert float(r.json()["persentase_komisi"]) == 35

    r2 = client.get("/api/pengaturan/komisi", headers=headers)
    assert r2.status_code == 200
    assert list(r2.json().keys()) == ["persentase_komisi"]
    assert float(r2.json()["persentase_komisi"]) == 35
    assert "maksimal_hari_libur_bonus_customer" not in r2.json()
    assert "potongan_bonus_customer_persen" not in r2.json()


def test_bonus_service_libur_simpan_dan_baca(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    r = client.put("/api/pengaturan/bonus-service-libur", json={
        "maksimal_hari_libur_bonus_customer": 4, "potongan_bonus_customer_persen": 25,
    }, headers=headers)
    assert r.status_code == 200, r.text
    # nilai setting disimpan sebagai teks ("4.0") -- bandingkan sebagai angka
    assert {k: float(v) for k, v in r.json().items()} == {
        "maksimal_hari_libur_bonus_customer": 4, "potongan_bonus_customer_persen": 25,
    }

    r2 = client.get("/api/pengaturan/bonus-service-libur", headers=headers)
    assert r2.status_code == 200
    assert {k: float(v) for k, v in r2.json().items()} == {
        "maksimal_hari_libur_bonus_customer": 4, "potongan_bonus_customer_persen": 25,
    }


def test_bonus_service_libur_nilai_negatif_ditolak(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    r = client.put("/api/pengaturan/bonus-service-libur", json={
        "maksimal_hari_libur_bonus_customer": -1, "potongan_bonus_customer_persen": 25,
    }, headers=headers)
    assert r.status_code == 422


def test_izin_setting_bonus_service_terpisah_dari_izin_setting_komisi(single_tenant):
    """Inti perubahan: staff yang HANYA diberi izin_setting_bonus_service
    (tanpa izin_setting_komisi) tetap 403 di /komisi TAPI sudah boleh di
    /bonus-service-libur -- membuktikan pemindahan izinnya benar-benar
    berfungsi, bukan cuma pindah tampilan."""
    client, headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    role_id, headers_staff = _buat_role_dan_staff(client, headers, tenant_id)

    r = client.get("/api/pengaturan/komisi", headers=headers_staff)
    assert r.status_code == 403
    r = client.get("/api/pengaturan/bonus-service-libur", headers=headers_staff)
    assert r.status_code == 403

    _beri_izin(client, headers, role_id, "izin_setting_bonus_service")

    # Masih 403 di /komisi -- izin tab Bonus Service TIDAK ikut membuka tab Komisi.
    r2 = client.get("/api/pengaturan/komisi", headers=headers_staff)
    assert r2.status_code == 403

    # Sekarang boleh di /bonus-service-libur.
    r3 = client.put("/api/pengaturan/bonus-service-libur", json={
        "maksimal_hari_libur_bonus_customer": 2, "potongan_bonus_customer_persen": 50,
    }, headers=headers_staff)
    assert r3.status_code == 200, r3.text
