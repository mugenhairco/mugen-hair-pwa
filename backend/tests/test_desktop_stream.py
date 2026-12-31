"""test_desktop_stream.py — SSE untuk aplikasi desktop Rivoir (Electron, tanpa
Web Push): hub sambungan (desktop_stream.py), aliran SSE-nya, pemicu dari
push_service.kirim_ke_role(), dan endpoint GET /api/desktop/stream.

Test sengaja TIDAK membaca respons streaming lewat TestClient (sambungan SSE
tidak pernah selesai sendiri, TestClient bisa menggantung) -- generator
aliran() dan fungsi endpoint diuji langsung."""

import asyncio
import threading
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

import desktop_stream
import push_service
from routers import desktop_stream as router_desktop_stream


@pytest.fixture(autouse=True)
def _bersihkan_hub():
    with desktop_stream._lock:
        desktop_stream._pelanggan.clear()
    yield
    with desktop_stream._lock:
        desktop_stream._pelanggan.clear()


async def _tidak_terputus():
    return False


async def _terputus():
    return True


# ---------------------------------------------------------------------------
# Hub: daftar / publish / lepas
# ---------------------------------------------------------------------------

def test_publish_sampai_ke_pelanggan_dari_thread_lain():
    async def _jalan():
        p = desktop_stream.daftar(1, "admin", asyncio.get_running_loop())
        t = threading.Thread(target=desktop_stream.publish, args=(1, ["admin", "staff"], {"a": 1}))
        t.start()
        t.join()
        assert await asyncio.wait_for(p.antrean.get(), timeout=2) == {"a": 1}
        desktop_stream.lepas(p)
    asyncio.run(_jalan())


def test_publish_diskop_ke_tenant_dan_role():
    async def _jalan():
        loop = asyncio.get_running_loop()
        admin_a = desktop_stream.daftar(1, "admin", loop)
        staff_a = desktop_stream.daftar(1, "staff", loop)
        admin_b = desktop_stream.daftar(2, "admin", loop)
        dituju = desktop_stream.publish(1, ["admin"], {"x": 1})
        assert dituju == 1
        assert await asyncio.wait_for(admin_a.antrean.get(), timeout=2) == {"x": 1}
        await asyncio.sleep(0.05)
        assert staff_a.antrean.empty()   # role tidak termasuk
        assert admin_b.antrean.empty()   # tenant lain tidak menerima
        for p in (admin_a, staff_a, admin_b):
            desktop_stream.lepas(p)
    asyncio.run(_jalan())


def test_publish_tanpa_pelanggan_tidak_melakukan_apa_apa():
    assert desktop_stream.publish(99, ["admin", "staff"], {"x": 1}) == 0


def test_lepas_membersihkan_hub():
    async def _jalan():
        p = desktop_stream.daftar(3, "admin", asyncio.get_running_loop())
        assert desktop_stream.jumlah_pelanggan(3) == 1
        desktop_stream.lepas(p)
        assert desktop_stream.jumlah_pelanggan(3) == 0
        desktop_stream.lepas(p)  # idempoten
    asyncio.run(_jalan())


def test_melebihi_batas_memutus_sambungan_terlama(monkeypatch):
    monkeypatch.setattr(desktop_stream, "MAKS_SAMBUNGAN_PER_TENANT", 2)

    async def _jalan():
        loop = asyncio.get_running_loop()
        p1 = desktop_stream.daftar(4, "admin", loop)
        p2 = desktop_stream.daftar(4, "admin", loop)
        p3 = desktop_stream.daftar(4, "admin", loop)
        assert desktop_stream.jumlah_pelanggan(4) == 2
        # yang TERLAMA (p1) diberi sentinel None supaya generator-nya berhenti
        assert await asyncio.wait_for(p1.antrean.get(), timeout=2) is None
        for p in (p1, p2, p3):
            desktop_stream.lepas(p)
    asyncio.run(_jalan())


# ---------------------------------------------------------------------------
# Aliran SSE
# ---------------------------------------------------------------------------

def test_aliran_kirim_pembuka_heartbeat_dan_event_lalu_lepas_saat_ditutup():
    async def _jalan():
        p = desktop_stream.daftar(5, "admin", asyncio.get_running_loop())
        gen = desktop_stream.aliran(p, _tidak_terputus, heartbeat=0.05, umur_maks=30)
        assert "terhubung" in await gen.__anext__()
        assert await gen.__anext__() == ": ping\n\n"
        desktop_stream.publish(5, ["admin"], {"jenis": "booking_baru", "title": "Booking Baru"})
        potongan = ""
        for _ in range(5):  # mungkin ada ping sebelum event
            potongan = await gen.__anext__()
            if potongan.startswith("event: push"):
                break
        assert potongan.startswith("event: push\ndata: ")
        assert '"jenis": "booking_baru"' in potongan
        assert potongan.endswith("\n\n")
        await gen.aclose()
        assert desktop_stream.jumlah_pelanggan(5) == 0
    asyncio.run(_jalan())


def test_aliran_berhenti_dan_melepas_saat_klien_terputus():
    async def _jalan():
        p = desktop_stream.daftar(6, "admin", asyncio.get_running_loop())
        potongan = [x async for x in desktop_stream.aliran(p, _terputus, heartbeat=0.05, umur_maks=30)]
        assert len(potongan) == 1 and "terhubung" in potongan[0]
        assert desktop_stream.jumlah_pelanggan(6) == 0
    asyncio.run(_jalan())


def test_aliran_ditutup_server_setelah_umur_maksimal():
    async def _jalan():
        p = desktop_stream.daftar(7, "admin", asyncio.get_running_loop())
        potongan = [x async for x in desktop_stream.aliran(p, _tidak_terputus, heartbeat=10, umur_maks=0.05)]
        assert "event: tutup" in potongan[-1]
        assert desktop_stream.jumlah_pelanggan(7) == 0
    asyncio.run(_jalan())


def test_aliran_berhenti_saat_menerima_sentinel_none():
    async def _jalan():
        p = desktop_stream.daftar(8, "admin", asyncio.get_running_loop())
        p.antrean.put_nowait(None)
        potongan = [x async for x in desktop_stream.aliran(p, _tidak_terputus, heartbeat=10, umur_maks=30)]
        assert len(potongan) == 1  # hanya pembuka
        assert desktop_stream.jumlah_pelanggan(8) == 0
    asyncio.run(_jalan())


# ---------------------------------------------------------------------------
# Pemicu: push_service.kirim_ke_role() juga mengabari desktop
# ---------------------------------------------------------------------------

@pytest.fixture()
def _rekam_publish(monkeypatch):
    rekam = []
    monkeypatch.setattr(push_service.desktop_stream, "publish",
                        lambda tenant_id, roles, event: rekam.append((tenant_id, roles, event)) or 0)
    monkeypatch.setattr(push_service, "_kirim_ke_daftar_subscription", lambda *a, **k: 0)
    monkeypatch.setattr(push_service.push_db, "get_subscriptions_untuk_role", lambda *a, **k: [])
    return rekam


def test_kirim_ke_role_dengan_jenis_ikut_dilepas_ke_desktop(_rekam_publish):
    push_service.kirim_ke_role(5, ["admin", "staff"], "Booking Baru", "Budi 10:00", url="/app/#/booking",
                               jenis="booking_baru", data={"id": 7})
    assert len(_rekam_publish) == 1
    tenant_id, roles, event = _rekam_publish[0]
    # `event_id` = pengenal kejadian yang sama dibawa Web Push & SSE (dedup di klien) -- acak, jadi diperiksa bentuknya saja.
    event_id = event.pop("event_id")
    assert len(event_id) == 32 and int(event_id, 16) >= 0
    assert (tenant_id, roles, event) == (5, ["admin", "staff"], {
        "type": "push-notifikasi", "title": "Booking Baru", "body": "Budi 10:00",
        "url": "/app/#/booking", "jenis": "booking_baru", "data": {"id": 7},
    })


def test_kirim_ke_role_tanpa_jenis_tidak_dilepas_ke_desktop(_rekam_publish):
    push_service.kirim_ke_role(5, ["admin"], "Judul", "Isi")
    assert _rekam_publish == []


def test_kirim_ke_role_notifikasi_sistem_false_diteruskan(_rekam_publish):
    push_service.kirim_ke_role(5, ["admin"], "Live Chat", "terkirim", jenis="live_chat_masuk",
                               data={"arah": "keluar"}, notifikasi_sistem=False)
    assert _rekam_publish[0][2]["notifikasi_sistem"] is False
    assert _rekam_publish[0][2]["data"] == {"arah": "keluar"}


# ---------------------------------------------------------------------------
# Endpoint GET /api/desktop/stream
# ---------------------------------------------------------------------------

def test_endpoint_butuh_login(single_tenant):
    r = single_tenant["client"].get("/api/desktop/stream")
    assert r.status_code in (401, 403)


def test_endpoint_mengembalikan_aliran_sse_dan_melepas_saat_ditutup():
    async def _jalan():
        req = SimpleNamespace(is_disconnected=_tidak_terputus)
        resp = await router_desktop_stream.stream(req, user={"tenant_id": 9, "role": "admin"})
        assert resp.media_type == "text/event-stream"
        assert resp.headers["content-encoding"] == "identity"  # cegah gzip menahan event
        assert desktop_stream.jumlah_pelanggan(9) == 1
        assert "terhubung" in await resp.body_iterator.__anext__()
        await resp.body_iterator.aclose()
        assert desktop_stream.jumlah_pelanggan(9) == 0
    asyncio.run(_jalan())


# ---- umur sambungan: putus & cek login ulang hanya pukul 00:00 dan 12:00 WIB ----

_WIB = timezone(timedelta(hours=7))


def test_batas_berikut_pagi_menuju_tengah_hari():
    assert desktop_stream.detik_sampai_batas_berikut(datetime(2026, 12, 29, 10, 0, 0, tzinfo=_WIB)) == 2 * 3600


def test_batas_berikut_siang_menuju_tengah_malam():
    assert desktop_stream.detik_sampai_batas_berikut(datetime(2026, 12, 29, 13, 0, 0, tzinfo=_WIB)) == 11 * 3600


def test_batas_tepat_pada_jam_batas_menunggu_12_jam():
    assert desktop_stream.detik_sampai_batas_berikut(datetime(2026, 12, 29, 12, 0, 0, tzinfo=_WIB)) == 12 * 3600
    assert desktop_stream.detik_sampai_batas_berikut(datetime(2026, 12, 29, 0, 0, 0, tzinfo=_WIB)) == 12 * 3600


def test_batas_sebelum_tengah_malam_dan_waktu_utc_dikonversi_ke_wib():
    # 23:59:50 WIB -> tersisa 10 dtk, tapi minimal UMUR_MIN_DETIK
    assert desktop_stream.detik_sampai_batas_berikut(datetime(2026, 12, 29, 23, 59, 50, tzinfo=_WIB)) == desktop_stream.UMUR_MIN_DETIK
    # 03:00 UTC = 10:00 WIB -> 2 jam ke 12:00 WIB
    assert desktop_stream.detik_sampai_batas_berikut(datetime(2026, 12, 29, 3, 0, 0, tzinfo=timezone.utc)) == 2 * 3600


def test_batas_tidak_pernah_lebih_dari_12_jam_dan_umur_maks_pengaman_12_jam():
    for jam in range(24):
        d = desktop_stream.detik_sampai_batas_berikut(datetime(2026, 12, 29, jam, 30, 0, tzinfo=_WIB))
        assert desktop_stream.UMUR_MIN_DETIK <= d <= 12 * 3600
    assert desktop_stream.UMUR_MAKS_DETIK == 12 * 3600


def test_endpoint_memakai_umur_sampai_batas_berikut(monkeypatch):
    monkeypatch.setattr(desktop_stream, "detik_sampai_batas_berikut", lambda *a, **k: 0.05)

    async def _jalan():
        req = SimpleNamespace(is_disconnected=_tidak_terputus)
        resp = await router_desktop_stream.stream(req, user={"tenant_id": 11, "role": "admin"})
        potongan = [x async for x in resp.body_iterator]
        assert any("event: tutup" in x for x in potongan)  # server menutup setelah umur habis
        assert desktop_stream.jumlah_pelanggan(11) == 0
    asyncio.run(_jalan())
