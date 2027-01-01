"""test_live_chat_jendela.py — FITUR Jendela Malam Live Chat (PERMINTAAN Owner)
=============================================================================
Cakupan sisi backend (sisi sidecar diuji di frontend/e2e/baileys-penahan.spec.js):
  * live_chat_jendela.baca_konfigurasi()/dalam_jendela_malam(): batas jam WIB (22.00 s/d 07.00), env "off".
  * live_chat_jendela.beri_tahu_aktif(): HANYA di jendela malam, dibatasi 1x/menit per tenant, jalan di thread latar.
  * _kirim_ping(): memanggil POST /tenant/{id}/aktif milik sidecar; semua error ditelan.
  * endpoint Live Chat yang dipakai manusia (daftar kontak, buka thread, kirim balasan) memberi tahu sidecar.
  * lapor_pesan(tertunda=True): pesan TETAP disimpan, TANPA notifikasi push/SSE per pesan.
  * /ringkasan: SATU notifikasi "N pesan baru semalam" (data.arah = "ringkasan", bukan "masuk")."""

import threading
from datetime import datetime, timezone

import pytest
from fastapi import HTTPException

import baileys_client
import live_chat_db
import live_chat_jendela
import push_service
from routers import live_chat_baileys
from routers.live_chat_baileys import PesanBody, RingkasanBody


def _utc(jam_wib: int, menit: int = 0) -> datetime:
    """Waktu UTC yang bersesuaian dengan jam_wib:menit WIB pada satu hari tetap."""
    return datetime(2027, 1, 5, (jam_wib - 7) % 24, menit, tzinfo=timezone.utc)


@pytest.fixture(autouse=True)
def _bersihkan_ping():
    live_chat_jendela._ping_terakhir.clear()
    yield
    live_chat_jendela._ping_terakhir.clear()


# ---------------------------------------------------------------- konfigurasi & batas jam

def test_baca_konfigurasi():
    assert live_chat_jendela.baca_konfigurasi("22-7") == (22, 7)
    assert live_chat_jendela.baca_konfigurasi(" 23 - 6 ") == (23, 6)
    for nilai in ("off", "OFF", "mati", "", "abc", "22-22", "25-7", "22-99"):
        assert live_chat_jendela.baca_konfigurasi(nilai) is None


def test_baca_konfigurasi_default_dari_env(monkeypatch):
    monkeypatch.delenv("LIVE_CHAT_JENDELA_MALAM", raising=False)
    assert live_chat_jendela.baca_konfigurasi() == (22, 7)
    monkeypatch.setenv("LIVE_CHAT_JENDELA_MALAM", "off")
    assert live_chat_jendela.baca_konfigurasi() is None


def test_batas_jam_wib(monkeypatch):
    monkeypatch.setenv("LIVE_CHAT_JENDELA_MALAM", "22-7")
    d = live_chat_jendela.dalam_jendela_malam
    assert d(_utc(21, 59)) is False
    assert d(_utc(22, 0)) is True
    assert d(_utc(23, 30)) is True
    assert d(_utc(0, 0)) is True
    assert d(_utc(6, 59)) is True
    assert d(_utc(7, 0)) is False
    assert d(_utc(12, 0)) is False


def test_jendela_mati_kalau_env_off(monkeypatch):
    monkeypatch.setenv("LIVE_CHAT_JENDELA_MALAM", "off")
    assert live_chat_jendela.dalam_jendela_malam(_utc(23)) is False


def test_jendela_tanpa_lewat_tengah_malam(monkeypatch):
    monkeypatch.setenv("LIVE_CHAT_JENDELA_MALAM", "1-5")
    d = live_chat_jendela.dalam_jendela_malam
    assert d(_utc(0, 59)) is False
    assert d(_utc(1, 0)) is True
    assert d(_utc(4, 59)) is True
    assert d(_utc(5, 0)) is False


# ---------------------------------------------------------------- ping ke sidecar

def _pasang_ping_palsu(monkeypatch):
    dipanggil = []
    ada = threading.Event()

    def _palsu(tenant_id):
        dipanggil.append(tenant_id)
        ada.set()

    monkeypatch.setattr(live_chat_jendela, "_kirim_ping", _palsu)
    return dipanggil, ada


def test_ping_hanya_di_jendela_malam(monkeypatch):
    monkeypatch.setenv("LIVE_CHAT_JENDELA_MALAM", "22-7")
    dipanggil, ada = _pasang_ping_palsu(monkeypatch)
    assert live_chat_jendela.beri_tahu_aktif(5, _utc(14)) is False      # siang: tidak ada panggilan jaringan sama sekali
    assert not ada.wait(0.3)
    assert dipanggil == []
    assert live_chat_jendela.beri_tahu_aktif(5, _utc(23)) is True       # malam: dijadwalkan
    assert ada.wait(2)
    assert dipanggil == [5]


def test_ping_dibatasi_sekali_per_menit_per_tenant(monkeypatch):
    monkeypatch.setenv("LIVE_CHAT_JENDELA_MALAM", "22-7")
    dipanggil, ada = _pasang_ping_palsu(monkeypatch)
    assert live_chat_jendela.beri_tahu_aktif(5, _utc(23)) is True
    assert live_chat_jendela.beri_tahu_aktif(5, _utc(23)) is False      # terlalu cepat untuk tenant yang sama
    assert live_chat_jendela.beri_tahu_aktif(6, _utc(23)) is True       # tenant lain tidak ikut terbatasi
    assert ada.wait(2)


def test_ping_tidak_aktif_kalau_jendela_off(monkeypatch):
    monkeypatch.setenv("LIVE_CHAT_JENDELA_MALAM", "off")
    dipanggil, ada = _pasang_ping_palsu(monkeypatch)
    assert live_chat_jendela.beri_tahu_aktif(5, _utc(23)) is False
    assert not ada.wait(0.3)


def test_kirim_ping_memanggil_endpoint_aktif_sidecar(monkeypatch):
    panggilan = {}

    def _palsu(method, path, **kw):
        panggilan.update(method=method, path=path, kw=kw)

    monkeypatch.setattr(baileys_client, "BAILEYS_SERVICE_URL", "http://sidecar.test")
    monkeypatch.setattr(baileys_client, "request_baileys_retry", _palsu)
    live_chat_jendela._kirim_ping(7)
    assert panggilan["method"] == "POST"
    assert panggilan["path"] == "/tenant/7/aktif"
    assert panggilan["kw"]["percobaan_maks"] == 1            # tanpa retry berulang: best-effort


def test_kirim_ping_tanpa_url_sidecar_tidak_melakukan_apa_apa(monkeypatch):
    monkeypatch.setattr(baileys_client, "BAILEYS_SERVICE_URL", "")

    def _harus_tidak_dipanggil(*a, **k):
        raise AssertionError("tidak boleh ada panggilan jaringan")

    monkeypatch.setattr(baileys_client, "request_baileys_retry", _harus_tidak_dipanggil)
    live_chat_jendela._kirim_ping(7)


def test_kirim_ping_menelan_semua_error(monkeypatch):
    def _gagal(*a, **k):
        raise RuntimeError("sidecar mati")

    monkeypatch.setattr(baileys_client, "BAILEYS_SERVICE_URL", "http://sidecar.test")
    monkeypatch.setattr(baileys_client, "request_baileys_retry", _gagal)
    live_chat_jendela._kirim_ping(7)                         # tidak melempar


# ---------------------------------------------------------------- endpoint Live Chat memberi tahu sidecar

def test_endpoint_live_chat_memberi_tahu_sidecar_aktif(single_tenant, monkeypatch):
    client, tenant_id, headers = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    dicatat = []
    monkeypatch.setattr(live_chat_jendela, "beri_tahu_aktif", lambda tid, *a, **k: dicatat.append(tid))

    assert client.get("/api/live-chat/kontak", headers=headers).status_code == 200
    assert dicatat == [tenant_id]
    client.get("/api/live-chat/pesan/6281111111111", headers=headers)
    assert dicatat == [tenant_id, tenant_id]
    client.post("/api/live-chat/kirim/6281111111111", json={"pesan": "halo"}, headers=headers)   # boleh gagal (belum tersambung)
    assert dicatat == [tenant_id, tenant_id, tenant_id]


# ---------------------------------------------------------------- lapor_pesan(tertunda) & ringkasan

def _catat_push(monkeypatch):
    daftar = []

    def _catat(tid, roles, title, body, url=None, jenis=None, data=None, notifikasi_sistem=True):
        daftar.append({"tenant_id": tid, "roles": roles, "title": title, "body": body, "url": url,
                       "jenis": jenis, "data": data})
        return 1

    monkeypatch.setattr(push_service, "kirim_ke_role", _catat)
    return daftar


def test_pesan_tertunda_disimpan_tanpa_notifikasi(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    push = _catat_push(monkeypatch)
    body = PesanBody(arah="masuk", nomor_wa="6281111111111", isi_teks="Halo malam", baileys_msg_id="tunda-1",
                     waktu_wa_epoch=1798000000, tertunda=True)
    hasil = live_chat_baileys.lapor_pesan(tenant_id, body, x_baileys_secret="rahasia-test")
    assert hasil["ok"] is True and hasil["disimpan"] is True
    assert push == []                                          # TIDAK ada push per pesan
    pesan = live_chat_db.list_pesan_thread(tenant_id, "6281111111111")
    assert [p["isi_teks"] for p in pesan] == ["Halo malam"]    # tetap tersimpan


def test_pesan_biasa_tetap_memicu_notifikasi(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    push = _catat_push(monkeypatch)
    body = PesanBody(arah="masuk", nomor_wa="6281111111111", isi_teks="Halo siang", baileys_msg_id="biasa-1")
    assert body.tertunda is False                              # default perilaku lama
    live_chat_baileys.lapor_pesan(tenant_id, body, x_baileys_secret="rahasia-test")
    assert len(push) == 1 and push[0]["data"]["arah"] == "masuk"


def test_ringkasan_mengirim_satu_notifikasi(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    push = _catat_push(monkeypatch)
    hasil = live_chat_baileys.ringkasan_tertunda(tenant_id, RingkasanBody(jumlah=12), x_baileys_secret="rahasia-test")
    assert hasil == {"ok": True, "dikirim": True}
    assert len(push) == 1
    p = push[0]
    assert p["tenant_id"] == tenant_id and p["roles"] == ["admin", "staff"]
    assert p["title"] == "Live Chat" and p["body"] == "12 pesan baru semalam"
    assert p["jenis"] == "live_chat_masuk"
    assert p["data"] == {"arah": "ringkasan", "jumlah": 12}    # BUKAN "masuk": tidak memicu bunyi pengingat
    assert p["url"] == "/app/#/live-chat"


def test_ringkasan_satu_pesan_dan_nol(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    push = _catat_push(monkeypatch)
    live_chat_baileys.ringkasan_tertunda(tenant_id, RingkasanBody(jumlah=1), x_baileys_secret="rahasia-test")
    assert push[0]["body"] == "1 pesan baru semalam"
    push.clear()
    assert live_chat_baileys.ringkasan_tertunda(tenant_id, RingkasanBody(jumlah=0), x_baileys_secret="rahasia-test") == {"ok": True, "dikirim": False}
    assert live_chat_baileys.ringkasan_tertunda(tenant_id, RingkasanBody(jumlah=-3), x_baileys_secret="rahasia-test") == {"ok": True, "dikirim": False}
    assert push == []


def test_ringkasan_wajib_secret_internal(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    push = _catat_push(monkeypatch)
    for salah in (None, "salah"):
        with pytest.raises(HTTPException) as e:
            live_chat_baileys.ringkasan_tertunda(tenant_id, RingkasanBody(jumlah=5), x_baileys_secret=salah)
        assert e.value.status_code in (401, 403)
    assert push == []
