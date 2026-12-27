"""test_dashboard_admin_disamakan.py — Dashboard Admin ('staff') disamakan
tampilannya dengan Dashboard Owner (PERMINTAAN Owner): panel Jumlah Service,
Service Terpopuler, dan Grafik Pendapatan kini boleh tampil untuk Admin,
TETAP dibatasi izin yang diatur Owner (izin_dashboard_jumlah_service /
izin_dashboard_nilai_service). Rincian komisi/tips/uang harian per barber
TIDAK PERNAH dikirim ke Admin."""

import auth_db
import database as db


def _staff(single_tenant, nama_role, izin):
    client, headers = single_tenant["client"], single_tenant["headers"]
    role = client.post("/api/pengaturan/user-roles", json={"nama": nama_role}, headers=headers).json()
    client.put(f"/api/pengaturan/user-roles/{role['id']}/permissions", headers=headers, json={"izin": izin})
    username = f"staff_{nama_role.lower()}"
    auth_db.tambah_user(username, "passwordS123", role="staff", tenant_id=single_tenant["tenant_id"],
                         custom_role_id=role["id"])
    r = client.post("/api/auth/login", json={"username": username, "password": "passwordS123"})
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _transaksi(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Barber Dash", uang_harian=20000, tenant_id=tenant_id)
    service_id = db.add_service("Potong Dash", 50000, tenant_id=tenant_id)
    r = single_tenant["client"].post("/api/input-data/transaksi", json={
        "tanggal": "2026-09-05", "barber_id": barber_id,
        "items": [{"service_id": service_id, "jumlah": 2}], "tips": 1000,
    }, headers=single_tenant["headers"])
    assert r.status_code == 200, r.text
    return barber_id


def test_admin_dengan_izin_jumlah_service_dapat_rincian_tanpa_data_uang_per_barber(single_tenant):
    client = single_tenant["client"]
    barber_id = _transaksi(single_tenant)
    h = _staff(single_tenant, "JS", {"izin_dashboard_lihat": True, "izin_dashboard_jumlah_service": True})

    r = client.get("/api/dashboard/owner?tahun=2026&bulan=9", headers=h)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["jumlah_service_diizinkan"] is True
    assert data["grafik_diizinkan"] is False
    assert data["rincian_service_semua_barber"] == [{"nama_service": "Potong Dash", "jumlah": 2}]
    # per_barber hanya id+nama & rincian service -- TANPA komisi/tips/uang harian
    assert len(data["per_barber"]) == 1
    baris = data["per_barber"][0]
    assert set(baris.keys()) == {"barber", "rincian_service"}
    assert baris["barber"] == {"id": barber_id, "nama": "Barber Dash"}
    assert baris["rincian_service"] == [{"nama_service": "Potong Dash", "jumlah": 2}]


def test_admin_tanpa_izin_jumlah_service_tidak_dapat_rincian_sama_sekali(single_tenant):
    client = single_tenant["client"]
    _transaksi(single_tenant)
    h = _staff(single_tenant, "Tanpa", {"izin_dashboard_lihat": True, "izin_dashboard_nilai_service": True})

    data = client.get("/api/dashboard/owner?tahun=2026&bulan=9", headers=h).json()
    assert data["jumlah_service_diizinkan"] is False
    assert data["grafik_diizinkan"] is True
    assert data["rincian_service_semua_barber"] == []
    assert data["per_barber"] == []


def test_periode_admin_juga_membawa_bendera_dan_per_barber_aman(single_tenant):
    client = single_tenant["client"]
    _transaksi(single_tenant)
    h = _staff(single_tenant, "Per", {"izin_dashboard_lihat": True, "izin_dashboard_jumlah_service": True})

    data = client.get("/api/dashboard/owner/periode?tanggal_mulai=2026-09-01&tanggal_selesai=2026-09-30", headers=h).json()
    assert data["jumlah_service_diizinkan"] is True
    assert set(data["per_barber"][0].keys()) == {"barber", "rincian_service"}


def test_grafik_pendapatan_harian_admin_butuh_izin_nilai_service(single_tenant):
    client = single_tenant["client"]
    h_ok = _staff(single_tenant, "Grafik", {"izin_dashboard_lihat": True, "izin_dashboard_nilai_service": True})
    h_no = _staff(single_tenant, "NoGrafik", {"izin_dashboard_lihat": True})

    assert client.get("/api/dashboard/owner/pendapatan-harian?hari=7", headers=h_ok).status_code == 200
    assert client.get("/api/dashboard/owner/pendapatan-harian?hari=7", headers=h_no).status_code == 403
    # Owner tetap selalu boleh
    assert client.get("/api/dashboard/owner/pendapatan-harian?hari=7", headers=single_tenant["headers"]).status_code == 200


def test_owner_tidak_menerima_bendera_dan_per_barber_lengkap(single_tenant):
    client = single_tenant["client"]
    _transaksi(single_tenant)
    data = client.get("/api/dashboard/owner?tahun=2026&bulan=9", headers=single_tenant["headers"]).json()
    assert "jumlah_service_diizinkan" not in data and "grafik_diizinkan" not in data
    assert "komisi" in data["per_barber"][0]  # Owner tetap melihat rincian lengkap
