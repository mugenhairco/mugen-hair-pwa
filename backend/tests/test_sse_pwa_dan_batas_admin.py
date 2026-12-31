"""test_sse_pwa_dan_batas_admin.py -- (1) BATAS akun "Admin": satu tenant hanya boleh punya SATU akun ber-Role custom bernama
"Admin" (Staf/Kasir/kru TIDAK dibatasi); (2) SSE untuk PWA (GET /api/desktop/stream?klien=pwa): hanya Owner dan akun "Admin",
bisa dimatikan lewat env SSE_PWA_AKTIF, batas sambungan per akun, dan event_id yang sama dibawa Web Push & SSE.
"""

import asyncio

import desktop_stream
import user_roles_db
from routers import desktop_stream as router_sse


def _role(client, headers, nama):
    r = client.post("/api/pengaturan/user-roles", headers=headers, json={"nama": nama})
    assert r.status_code == 200, r.text
    return r.json()


def _user(client, headers, username, role_id):
    return client.post("/api/pengaturan/user", headers=headers,
                       json={"username": username, "password": "password123", "role": "staff", "custom_role_id": role_id})


# ===================== Batas satu akun "Admin" =====================

def test_akun_admin_kedua_ditolak_tetapi_staf_tidak_dibatasi(single_tenant):
    c, h = single_tenant["client"], single_tenant["headers"]
    admin = _role(c, h, "Admin")
    staf = _role(c, h, "Staf")
    assert _user(c, h, "admin1", admin["id"]).status_code == 200
    r = _user(c, h, "admin2", admin["id"])
    assert r.status_code == 422
    assert r.json()["detail"] == user_roles_db.PESAN_BATAS_ADMIN
    # Role lain bebas -- Staf/Kasir/kru tidak dibatasi.
    assert _user(c, h, "staf1", staf["id"]).status_code == 200
    assert _user(c, h, "staf2", staf["id"]).status_code == 200


def test_batas_admin_tidak_membedakan_huruf_besar_kecil_dan_spasi(single_tenant):
    c, h = single_tenant["client"], single_tenant["headers"]
    a = _role(c, h, "Admin")
    b = _role(c, h, " ADMIN ")
    assert _user(c, h, "adm1", a["id"]).status_code == 200
    assert _user(c, h, "adm2", b["id"]).status_code == 422


def test_ganti_role_ke_admin_ditolak_kalau_sudah_ada_admin_lain(single_tenant):
    c, h = single_tenant["client"], single_tenant["headers"]
    admin = _role(c, h, "Admin")
    staf = _role(c, h, "Staf")
    assert _user(c, h, "adm1", admin["id"]).status_code == 200
    u2 = _user(c, h, "staf1", staf["id"]).json()
    r = c.put(f"/api/pengaturan/user/{u2['id']}/role", headers=h, json={"custom_role_id": admin["id"]})
    assert r.status_code == 422
    assert r.json()["detail"] == user_roles_db.PESAN_BATAS_ADMIN


def test_ganti_role_admin_ke_role_admin_yang_sama_tetap_boleh(single_tenant):
    c, h = single_tenant["client"], single_tenant["headers"]
    admin = _role(c, h, "Admin")
    u = _user(c, h, "adm1", admin["id"]).json()
    r = c.put(f"/api/pengaturan/user/{u['id']}/role", headers=h, json={"custom_role_id": admin["id"]})
    assert r.status_code == 200  # akun itu sendiri tidak dihitung sebagai "admin lain"


def test_rename_role_menjadi_admin_yang_menghasilkan_dua_akun_ditolak(single_tenant):
    c, h = single_tenant["client"], single_tenant["headers"]
    admin = _role(c, h, "Admin")
    staf = _role(c, h, "Staf")
    assert _user(c, h, "adm1", admin["id"]).status_code == 200
    assert _user(c, h, "staf1", staf["id"]).status_code == 200
    r = c.put(f"/api/pengaturan/user-roles/{staf['id']}", headers=h, json={"nama": "admin"})
    assert r.status_code == 422
    # Role kosong (tanpa akun) boleh diberi nama Admin, dan nama lain bebas.
    kosong = _role(c, h, "Cadangan")
    assert c.put(f"/api/pengaturan/user-roles/{kosong['id']}", headers=h, json={"nama": "Admin"}).status_code == 200
    assert c.put(f"/api/pengaturan/user-roles/{staf['id']}", headers=h, json={"nama": "Kasir"}).status_code == 200


def test_batas_admin_per_tenant_bukan_global(two_tenants):
    c = two_tenants["client"]
    ha, hb = two_tenants["headers_a"], two_tenants["headers_b"]
    ra, rb = _role(c, ha, "Admin"), _role(c, hb, "Admin")
    assert _user(c, ha, "adm_a", ra["id"]).status_code == 200
    assert _user(c, hb, "adm_b", rb["id"]).status_code == 200  # tenant B punya jatah sendiri


# ===================== SSE untuk PWA =====================

def test_boleh_sse_pwa_hanya_owner_dan_admin(single_tenant):
    c, h, t = single_tenant["client"], single_tenant["headers"], single_tenant["tenant_id"]
    admin = _role(c, h, "Admin")
    staf = _role(c, h, "Staf")
    kru = _role(c, h, "kru")
    ids = {
        "admin": _user(c, h, "adm1", admin["id"]).json()["id"],
        "staf": _user(c, h, "staf1", staf["id"]).json()["id"],
        "kru": _user(c, h, "kru1", kru["id"]).json()["id"],
    }
    import auth_db
    u_admin, u_staf, u_kru = (auth_db.get_user(ids[k]) for k in ("admin", "staf", "kru"))
    assert router_sse.boleh_sse_pwa({"role": "admin", "tenant_id": t}) is True          # Owner
    assert router_sse.boleh_sse_pwa(u_admin) is True                                     # Role "Admin"
    assert router_sse.boleh_sse_pwa(u_staf) is False                                     # Role Staf
    assert router_sse.boleh_sse_pwa(u_kru) is False
    assert router_sse.boleh_sse_pwa({**u_kru, "custom_role_id": admin["id"], "barber_id": 5}) is False  # akun Kru (barber_id)
    assert router_sse.boleh_sse_pwa({"role": "barber", "tenant_id": t}) is False
    assert router_sse.boleh_sse_pwa({**u_admin, "custom_role_id": None}) is False
    assert router_sse.boleh_sse_pwa({**u_admin, "tenant_id": t + 99}) is False          # role milik tenant lain tidak berlaku


def test_endpoint_stream_pwa_menolak_staf_dan_saat_dimatikan(single_tenant, monkeypatch):
    c, h = single_tenant["client"], single_tenant["headers"]
    staf = _role(c, h, "Staf")
    _user(c, h, "stafsse1", staf["id"])
    tok = c.post("/api/auth/login", json={"username": "stafsse1", "password": "password123"})
    assert tok.status_code == 200, tok.text
    h_staf = {"Authorization": f"Bearer {tok.json()['token']}"}
    r = c.get("/api/desktop/stream", params={"klien": "pwa"}, headers=h_staf)
    assert r.status_code == 403

    # Penanda fitur dimatikan -> PWA ditolak walau Owner (klien berhenti mencoba); desktop tidak terpengaruh gerbangnya.
    monkeypatch.setenv("SSE_PWA_AKTIF", "0")
    assert router_sse.sse_pwa_aktif() is False
    r = c.get("/api/desktop/stream", params={"klien": "pwa"}, headers=h)
    assert r.status_code == 403
    monkeypatch.setenv("SSE_PWA_AKTIF", "1")
    assert router_sse.sse_pwa_aktif() is True


def test_batas_sambungan_per_akun_memutus_yang_terlama():
    async def _jalan():
        loop = asyncio.get_running_loop()
        with desktop_stream._lock:
            desktop_stream._pelanggan.clear()
        p1 = desktop_stream.daftar(3, "admin", loop, user_id=10)
        p2 = desktop_stream.daftar(3, "admin", loop, user_id=10)
        lain = desktop_stream.daftar(3, "staff", loop, user_id=11)
        p3 = desktop_stream.daftar(3, "admin", loop, user_id=10)   # melebihi batas 2 untuk akun 10
        await asyncio.sleep(0.05)
        assert p1.antrean.get_nowait() is None                       # yang TERLAMA diputus (sentinel)
        assert p2.antrean.empty() and p3.antrean.empty() and lain.antrean.empty()
        assert desktop_stream.jumlah_pelanggan(3) == 3               # p2, p3, dan akun lain
        with desktop_stream._lock:
            desktop_stream._pelanggan.clear()
    asyncio.run(_jalan())
