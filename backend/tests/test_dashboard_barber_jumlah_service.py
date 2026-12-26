"""
test_dashboard_barber_jumlah_service.py — OPTIMASI BEBAN SERVER
==============================================================
Endpoint RINGAN baru GET /api/dashboard/barber/jumlah-service (lihat
routers/dashboard.py::dashboard_barber_jumlah_service) -- dipakai Dashboard
Barber untuk badge tren "Jumlah Service dibanding bulan lalu"
(frontend/app/js/pages/dashboard_barber.js::cardJumlahServiceTrend).

SEBELUMNYA badge itu memanggil /api/dashboard/barber PENUH untuk bulan lalu
(ikut menghitung komisi/tips/uang harian/bonus = ~belasan query terpisah)
HANYA demi SATU angka total service. Endpoint ringan ini mengembalikan angka
itu lewat SATU query (db.get_jumlah_service_bulan), tanpa menyentuh rumus
get_ringkasan_barber_bulan() sama sekali.

Yang diverifikasi:
1. Nilai jumlah_service_bulan benar untuk bulan berisi transaksi.
2. Nilainya IDENTIK dengan sum(rincian_service.jumlah) dari /api/dashboard/
   barber penuh bulan yang sama -- jaminan badge tren menghitung angka yang
   sama persis seperti sebelum optimasi (tidak ada perubahan perilaku).
3. Bulan tanpa transaksi mengembalikan 0 (badge tren disembunyikan di sisi
   frontend saat 0, bukan error).
4. barber_id diambil dari akun login (require_barber), BUKAN query string --
   query string barber_id diabaikan (Barber tidak bisa mengintip barber lain).
"""

import auth_db
import database as db


def _siapkan_uang_harian(tenant_id, service_id, target=1):
    db.set_uang_harian_acuan_ids([service_id], tenant_id=tenant_id)
    db.set_setting("uang_harian_target_service_harian", str(target), tenant_id=tenant_id)


def _login_barber(client, tenant_id, barber_id, username):
    auth_db.tambah_user(username, "password123", role="barber",
                        barber_id=barber_id, tenant_id=tenant_id)
    r = client.post("/api/auth/login", json={"username": username, "password": "password123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_jumlah_service_bulan_benar(single_tenant):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("JS Romen", uang_harian=60000, tenant_id=tenant_id)
    service_id = db.add_service("JS Dry Cut", 35000, tenant_id=tenant_id)
    _siapkan_uang_harian(tenant_id, service_id)
    # 2 + 3 = 5 service di Agustus 2026.
    db.tambah_transaksi("2026-08-04", barber_id, [{"service_id": service_id, "jumlah": 2}])
    db.tambah_transaksi("2026-08-10", barber_id, [{"service_id": service_id, "jumlah": 3}])

    headers = _login_barber(client, tenant_id, barber_id, "js_romen")
    r = client.get("/api/dashboard/barber/jumlah-service?tahun=2026&bulan=8", headers=headers)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["tahun"] == 2026 and data["bulan"] == 8
    assert data["jumlah_service_bulan"] == 5


def test_identik_dengan_sum_rincian_service(single_tenant):
    """Jaminan utama optimasi: angka endpoint ringan == sum(rincian_service)
    -- persis yang dulu dihitung cardJumlahServiceTrend dari respons
    /api/dashboard/barber penuh (field rincian_service berasal dari
    db.get_rincian_service_bulan). Dibandingkan langsung ke fungsi sumber itu
    supaya tidak bergantung pada gating endpoint penuh. Kalau keduanya pernah
    berbeda, badge tren akan salah hitung."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("JS Beni", uang_harian=50000, tenant_id=tenant_id)
    s1 = db.add_service("JS2 Dry Cut", 35000, tenant_id=tenant_id)
    s2 = db.add_service("JS2 Cut & Wash", 45000, tenant_id=tenant_id)
    _siapkan_uang_harian(tenant_id, s1)
    db.tambah_transaksi("2026-08-05", barber_id,
                        [{"service_id": s1, "jumlah": 2}, {"service_id": s2, "jumlah": 4}])
    db.tambah_transaksi("2026-08-12", barber_id, [{"service_id": s2, "jumlah": 1}])

    headers = _login_barber(client, tenant_id, barber_id, "js_beni")
    ringan = client.get("/api/dashboard/barber/jumlah-service?tahun=2026&bulan=8", headers=headers)
    assert ringan.status_code == 200, ringan.text
    sum_rincian = sum(item["jumlah"] for item in db.get_rincian_service_bulan(barber_id, 2026, 8))
    assert ringan.json()["jumlah_service_bulan"] == sum_rincian == 7


def test_bulan_kosong_mengembalikan_nol(single_tenant):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("JS Kosong", uang_harian=50000, tenant_id=tenant_id)
    headers = _login_barber(client, tenant_id, barber_id, "js_kosong")
    r = client.get("/api/dashboard/barber/jumlah-service?tahun=2026&bulan=7", headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["jumlah_service_bulan"] == 0


def test_abaikan_barber_id_query_string_pakai_akun_login(single_tenant):
    """barber_id di query string TIDAK dipakai -- endpoint selalu memakai
    barber_id akun login. Barber B tidak bisa melihat jumlah service Barber A
    dengan menyisipkan ?barber_id=<A>."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    barber_a = db.add_barber("JS Punya-A", uang_harian=50000, tenant_id=tenant_id)
    barber_b = db.add_barber("JS Punya-B", uang_harian=50000, tenant_id=tenant_id)
    service_id = db.add_service("JS3 Dry Cut", 35000, tenant_id=tenant_id)
    _siapkan_uang_harian(tenant_id, service_id)
    # Hanya A yang punya transaksi (9 service); B kosong.
    db.tambah_transaksi("2026-08-04", barber_a, [{"service_id": service_id, "jumlah": 9}])

    headers_b = _login_barber(client, tenant_id, barber_b, "js_punya_b")
    # B menyisipkan barber_id milik A di query string -- HARUS tetap 0 (data B),
    # bukan 9 (data A).
    r = client.get(f"/api/dashboard/barber/jumlah-service?tahun=2026&bulan=8&barber_id={barber_a}",
                   headers=headers_b)
    assert r.status_code == 200, r.text
    assert r.json()["jumlah_service_bulan"] == 0
