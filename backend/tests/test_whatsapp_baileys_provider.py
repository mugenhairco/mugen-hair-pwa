"""test_whatsapp_baileys_provider.py — FITUR Baileys sebagai Provider
Alternatif WhatsApp (OTP + Reminder), PERMINTAAN Owner
=============================================================================
Cakupan: whatsapp_service.get_provider()/set_provider() (default "fonnte",
validasi nilai), kirim_whatsapp() jadi dispatcher provider (TANPA kirim
dobel di jalur apa pun), is_enabled() provider-aware, endpoint Setting >
WhatsApp (PUT/GET provider, validasi 422), dan fast-fail baileys_client
generik (TIDAK sleep sama sekali saat percobaan_maks=1 dipaksa eksplisit).

REVISI (PERMINTAAN Owner: "ada perubahan saat yang digunakan baileys,
pastikan baileys berhasil, jangan dilemparkan ke fonte" -- lihat docstring
whatsapp_service.py): fallback OTOMATIS ke Fonnte kalau provider="baileys"
gagal DIHAPUS TOTAL -- provider="baileys" sekarang retry sendiri (pola SAMA
seperti Live Chat, baileys_client.PERCOBAAN_MAKS=8 default, TIDAK LAGI
di-override jadi 1/fast-fail dari whatsapp_service.py) dan GAGAL TOTAL
(bukan fallback) kalau retry itu tetap habis.

SEMUA test memonkeypatch live_chat_baileys_db.kirim_terpasang/
baileys_client.kirim_pesan_lewat_baileys/whatsapp_service.requests.post --
TIDAK PERNAH memanggil Fonnte maupun sidecar Baileys sungguhan. File
test_whatsapp_notifikasi.py (provider "fonnte" tanpa setting apa pun)
TETAP dijalankan TANPA modifikasi sebagai bukti byte-for-byte unchanged."""

import pytest

import baileys_client
import live_chat_baileys_db
import whatsapp_service


class _RespFonnteSukses:
    status_code = 200
    def json(self): return {"status": True}


class _RespFonnteGagal:
    status_code = 200
    def json(self): return {"status": False, "reason": "token salah"}


def _gagal_kalau_dipanggil(*a, **kw):
    raise AssertionError("TIDAK BOLEH dipanggil di jalur ini.")


# ---------------------------------------------------------------------------
# get_provider()/set_provider() -- default & validasi
# ---------------------------------------------------------------------------

def test_provider_default_fonnte_tanpa_setting_apa_pun(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    assert whatsapp_service.get_provider(tenant_id=tenant_id) == whatsapp_service.PROVIDER_FONNTE


def test_set_provider_tidak_dikenal_ditolak(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    with pytest.raises(ValueError):
        whatsapp_service.set_provider("whatsapp-bot-lain", tenant_id=tenant_id)
    # Tetap default, tidak ikut tersimpan separuh jalan.
    assert whatsapp_service.get_provider(tenant_id=tenant_id) == whatsapp_service.PROVIDER_FONNTE


def test_set_provider_baileys_tersimpan_per_tenant(two_tenants):
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    whatsapp_service.set_provider(whatsapp_service.PROVIDER_BAILEYS, tenant_id=tenant_a)
    assert whatsapp_service.get_provider(tenant_id=tenant_a) == whatsapp_service.PROVIDER_BAILEYS
    assert whatsapp_service.get_provider(tenant_id=tenant_b) == whatsapp_service.PROVIDER_FONNTE


# ---------------------------------------------------------------------------
# kirim_whatsapp() -- dispatcher provider + fallback, tanpa kirim dobel
# ---------------------------------------------------------------------------

def test_provider_fonnte_default_perilaku_tidak_berubah(single_tenant, monkeypatch):
    """Reuse persis test_kirim_whatsapp_sukses di test_whatsapp_notifikasi.py
    -- tenant TIDAK pernah set_provider() (default "fonnte") harus tetap
    langsung lewat Fonnte, Baileys TIDAK PERNAH disentuh sama sekali."""
    tenant_id = single_tenant["tenant_id"]
    whatsapp_service.set_token("token-valid", tenant_id=tenant_id)
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", _gagal_kalau_dipanggil)
    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", _gagal_kalau_dipanggil)

    dipanggil = {}
    def _post(url, data=None, headers=None, timeout=None):
        dipanggil["data"] = data
        return _RespFonnteSukses()
    monkeypatch.setattr(whatsapp_service.requests, "post", _post)

    assert whatsapp_service.kirim_whatsapp("081234567890", "halo", tenant_id=tenant_id) is True
    assert dipanggil["data"]["target"] == "6281234567890"


def test_baileys_tersambung_sukses_fonnte_tidak_dipanggil(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    whatsapp_service.set_provider(whatsapp_service.PROVIDER_BAILEYS, tenant_id=tenant_id)
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: True)

    panggilan_baileys = []
    def _kirim_baileys(tenant_id_arg, nomor_wa, pesan, **kw):
        panggilan_baileys.append((tenant_id_arg, nomor_wa, pesan, kw))
        return "baileys-msg-id-123"
    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", _kirim_baileys)
    monkeypatch.setattr(whatsapp_service.requests, "post", _gagal_kalau_dipanggil)

    assert whatsapp_service.kirim_whatsapp("081234567890", "halo", tenant_id=tenant_id) is True
    assert len(panggilan_baileys) == 1
    assert panggilan_baileys[0][0] == tenant_id
    # REVISI: TIDAK ADA LAGI override percobaan_maks=1 (fast-fail) dari
    # whatsapp_service.py -- dipanggil TANPA kwarg apa pun, supaya
    # baileys_client.kirim_pesan_lewat_baileys() pakai default retry-nya
    # SENDIRI (PERCOBAAN_MAKS=8, sama seperti Live Chat).
    assert panggilan_baileys[0][3] == {}


def test_kirim_whatsapp_dengan_id_mengembalikan_baileys_msg_id(single_tenant, monkeypatch):
    """BUGFIX (notifikasi booking tercatat dobel di Live Chat untuk provider
    Baileys): booking_db.py::_kirim_notifikasi_wa_booking() butuh
    baileys_msg_id ini supaya baris yang dicatat ke Live Chat bisa
    di-dedup dengan BENAR terhadap event "echo" pesan keluar yang nanti
    dilaporkan balik oleh baileys-service sendiri."""
    tenant_id = single_tenant["tenant_id"]
    whatsapp_service.set_provider(whatsapp_service.PROVIDER_BAILEYS, tenant_id=tenant_id)
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: True)
    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", lambda *a, **kw: "baileys-msg-id-999")
    monkeypatch.setattr(whatsapp_service.requests, "post", _gagal_kalau_dipanggil)

    terkirim, baileys_msg_id = whatsapp_service.kirim_whatsapp_dengan_id("081234567890", "halo", tenant_id=tenant_id)
    assert terkirim is True
    assert baileys_msg_id == "baileys-msg-id-999"


def test_kirim_whatsapp_dengan_id_fonnte_tidak_ada_baileys_msg_id(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    whatsapp_service.set_token("token-valid", tenant_id=tenant_id)
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", _gagal_kalau_dipanggil)
    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", _gagal_kalau_dipanggil)
    monkeypatch.setattr(whatsapp_service.requests, "post", lambda *a, **kw: _RespFonnteSukses())

    terkirim, baileys_msg_id = whatsapp_service.kirim_whatsapp_dengan_id("081234567890", "halo", tenant_id=tenant_id)
    assert terkirim is True
    assert baileys_msg_id is None


def test_baileys_belum_tersambung_gagal_total_tidak_fallback_fonnte(single_tenant, monkeypatch):
    """REVISI (PERMINTAAN Owner: "jangan dilemparkan ke fonte"): sesi Baileys
    belum tersambung sama sekali -> GAGAL TOTAL, Fonnte TIDAK PERNAH
    disentuh walau token fallback-nya ada -- beda dari perilaku LAMA yang
    langsung lempar ke Fonnte di sini."""
    tenant_id = single_tenant["tenant_id"]
    whatsapp_service.set_provider(whatsapp_service.PROVIDER_BAILEYS, tenant_id=tenant_id)
    whatsapp_service.set_token("token-tidak-boleh-dipakai", tenant_id=tenant_id)
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: False)
    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", _gagal_kalau_dipanggil)
    monkeypatch.setattr(whatsapp_service.requests, "post", _gagal_kalau_dipanggil)

    assert whatsapp_service.kirim_whatsapp("081234567890", "halo", tenant_id=tenant_id) is False


def test_baileys_tersambung_tapi_gagal_tidak_fallback_fonnte(single_tenant, monkeypatch):
    """REVISI (PERMINTAAN Owner: "pastikan baileys berhasil, jangan
    dilemparkan ke fonte"): Baileys gagal (retry internalnya sudah habis,
    disimulasikan di sini lewat exception pada SATU panggilan ke fungsi
    level-tinggi kirim_pesan_lewat_baileys()) -> GAGAL TOTAL, Fonnte TIDAK
    PERNAH dipanggil sama sekali -- beda dari perilaku LAMA yang fallback
    Fonnte tepat satu kali di sini."""
    tenant_id = single_tenant["tenant_id"]
    whatsapp_service.set_provider(whatsapp_service.PROVIDER_BAILEYS, tenant_id=tenant_id)
    whatsapp_service.set_token("token-tidak-boleh-dipakai", tenant_id=tenant_id)
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: True)

    panggilan_baileys = []
    def _kirim_baileys_gagal(*a, **kw):
        panggilan_baileys.append(1)
        raise RuntimeError("Service Baileys menolak kirim: {...}")
    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", _kirim_baileys_gagal)
    monkeypatch.setattr(whatsapp_service.requests, "post", _gagal_kalau_dipanggil)

    assert whatsapp_service.kirim_whatsapp("081234567890", "halo", tenant_id=tenant_id) is False
    assert len(panggilan_baileys) == 1


# ---------------------------------------------------------------------------
# is_enabled() -- provider-aware
# ---------------------------------------------------------------------------

def test_is_enabled_fonnte_default_tidak_berubah(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    assert whatsapp_service.is_enabled(tenant_id=tenant_id) is False
    whatsapp_service.set_token("x", tenant_id=tenant_id)
    assert whatsapp_service.is_enabled(tenant_id=tenant_id) is True


def test_is_enabled_baileys_provider(single_tenant, monkeypatch):
    """REVISI (fallback Fonnte untuk provider=baileys dihapus total): token
    Fonnte TIDAK LAGI relevan untuk tenant provider=baileys -- HANYA
    kirim_terpasang() yang menentukan is_enabled(), beda dari perilaku LAMA
    yang menganggap token fallback cukup walau Baileys belum tersambung."""
    tenant_id = single_tenant["tenant_id"]
    whatsapp_service.set_provider(whatsapp_service.PROVIDER_BAILEYS, tenant_id=tenant_id)
    whatsapp_service.set_token("token-tidak-lagi-relevan", tenant_id=tenant_id)

    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: False)
    assert whatsapp_service.is_enabled(tenant_id=tenant_id) is False  # token Fonnte TIDAK ikut dihitung lagi

    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: True)
    assert whatsapp_service.is_enabled(tenant_id=tenant_id) is True  # tersambung


# ---------------------------------------------------------------------------
# Endpoint Setting > WhatsApp -- provider round-trip + validasi
# ---------------------------------------------------------------------------

def _beri_fitur_whatsapp_reminder(tenant_id):
    import subscription_db
    subscription_db.create_default_subscription(tenant_id, package="free", status="active")


def test_api_whatsapp_provider_round_trip(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    _beri_fitur_whatsapp_reminder(single_tenant["tenant_id"])

    r = client.put("/api/pengaturan/whatsapp", json={"provider": "baileys"}, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["provider"] == "baileys"
    assert "baileys_status" in r.json()

    r2 = client.get("/api/pengaturan/whatsapp", headers=headers)
    assert r2.status_code == 200
    assert r2.json()["provider"] == "baileys"


def test_api_whatsapp_provider_tidak_valid_ditolak(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    _beri_fitur_whatsapp_reminder(single_tenant["tenant_id"])

    r = client.put("/api/pengaturan/whatsapp", json={"provider": "telegram"}, headers=headers)
    assert r.status_code == 422
    # Tidak ikut mengubah provider tersimpan.
    r2 = client.get("/api/pengaturan/whatsapp", headers=headers)
    assert r2.json()["provider"] == "fonnte"


def test_api_whatsapp_provider_default_fonnte_di_get(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    _beri_fitur_whatsapp_reminder(single_tenant["tenant_id"])
    r = client.get("/api/pengaturan/whatsapp", headers=headers)
    assert r.status_code == 200
    assert r.json()["provider"] == "fonnte"


# ---------------------------------------------------------------------------
# Fast-fail Baileys -- TIDAK sleep sama sekali saat percobaan_maks=1
# ---------------------------------------------------------------------------

def test_fast_fail_percobaan_maks_satu_tidak_sleep(monkeypatch):
    import requests as requests_asli

    def _selalu_connection_error(*a, **kw):
        raise requests_asli.exceptions.ConnectionError("sidecar belum bangun")
    monkeypatch.setattr(baileys_client.requests, "request", _selalu_connection_error)

    def _sleep_tidak_boleh_dipanggil(*a, **kw):
        raise AssertionError("time.sleep TIDAK BOLEH dipanggil saat percobaan_maks=1 (fast-fail).")
    monkeypatch.setattr(baileys_client.time, "sleep", _sleep_tidak_boleh_dipanggil)
    monkeypatch.setattr(baileys_client, "BAILEYS_SERVICE_URL", "https://baileys.contoh.test")

    with pytest.raises(requests_asli.exceptions.ConnectionError):
        baileys_client.request_baileys_retry("POST", "/tenant/1/kirim", percobaan_maks=1)


# ---------------------------------------------------------------------------
# REVISI (PERMINTAAN Owner, laporan produksi "reminder absensi & notifikasi
# booking Baileys kadang tidak terkirim" -- ditemukan via Sentry: Baileys
# gagal berulang dengan HTTP 429 "Too Many Requests" dan ReadTimeout untuk
# tenant_id=4, KEDUANYA sebelumnya TIDAK di-retry sama sekali oleh
# request_baileys_retry(), cuma 502/503/ConnectionError): 429 & Timeout
# sekarang JUGA di-retry, bukan langsung dilempar sebagai kegagalan akhir.
# ---------------------------------------------------------------------------

def test_retry_429_rate_limit(monkeypatch):
    """HTTP 429 (rate limit sidecar/gowa) -- SEBELUMNYA langsung dikembalikan
    apa adanya (lalu raise_for_status() di kirim_pesan_lewat_baileys()
    melempar HTTPError seketika, TANPA retry) -- sekarang di-retry sampai
    berhasil, sama seperti 502/503."""
    class _Resp429:
        status_code = 429
    class _Resp200:
        status_code = 200
        def json(self): return {"ok": True, "baileys_msg_id": "abc"}
        def raise_for_status(self): pass

    percobaan = []
    def _request(method, url, timeout=None, **kw):
        percobaan.append(1)
        return _Resp429() if len(percobaan) == 1 else _Resp200()
    monkeypatch.setattr(baileys_client.requests, "request", _request)
    monkeypatch.setattr(baileys_client.time, "sleep", lambda *a, **kw: None)
    monkeypatch.setattr(baileys_client, "BAILEYS_SERVICE_URL", "https://baileys.contoh.test")

    hasil = baileys_client.kirim_pesan_lewat_baileys(1, "081234567890", "halo")
    assert hasil == "abc"
    assert len(percobaan) == 2  # gagal 429 sekali, lalu berhasil di percobaan kedua


def test_retry_readtimeout(monkeypatch):
    """requests.exceptions.ReadTimeout (BUKAN ConnectionError) -- SEBELUMNYA
    tidak tertangkap sama sekali oleh `except requests.exceptions.
    ConnectionError`, langsung lolos sebagai kegagalan akhir tanpa retry --
    sekarang tertangkap juga (via requests.exceptions.Timeout, parent class
    ReadTimeout) dan di-retry."""
    import requests as requests_asli

    class _Resp200:
        status_code = 200
        def json(self): return {"ok": True, "baileys_msg_id": "xyz"}
        def raise_for_status(self): pass

    percobaan = []
    def _request(method, url, timeout=None, **kw):
        percobaan.append(1)
        if len(percobaan) == 1:
            raise requests_asli.exceptions.ReadTimeout("read timed out")
        return _Resp200()
    monkeypatch.setattr(baileys_client.requests, "request", _request)
    monkeypatch.setattr(baileys_client.time, "sleep", lambda *a, **kw: None)
    monkeypatch.setattr(baileys_client, "BAILEYS_SERVICE_URL", "https://baileys.contoh.test")

    hasil = baileys_client.kirim_pesan_lewat_baileys(1, "081234567890", "halo")
    assert hasil == "xyz"
    assert len(percobaan) == 2


def test_live_chat_retry_lama_tidak_berubah(monkeypatch):
    """Pemanggil LAMA (Live Chat, TIDAK override percobaan_maks) tetap
    retry sampai PERCOBAAN_MAKS=8 kali seperti sebelum ekstraksi ke
    baileys_client.py -- regresi "tidak mengubah perilaku yang sudah ada"."""
    import requests as requests_asli

    percobaan_tercatat = []
    def _selalu_connection_error(*a, **kw):
        percobaan_tercatat.append(1)
        raise requests_asli.exceptions.ConnectionError("sidecar belum bangun")
    monkeypatch.setattr(baileys_client.requests, "request", _selalu_connection_error)
    monkeypatch.setattr(baileys_client.time, "sleep", lambda *a, **kw: None)
    monkeypatch.setattr(baileys_client, "BAILEYS_SERVICE_URL", "https://baileys.contoh.test")

    with pytest.raises(requests_asli.exceptions.ConnectionError):
        baileys_client.request_baileys_retry("POST", "/tenant/1/kirim")

    assert len(percobaan_tercatat) == baileys_client.PERCOBAAN_MAKS


# ---------------------------------------------------------------------------
# idempotency_key -- BUGFIX anti-kirim-dobel ke customer ASLI saat retry
# (laporan Owner: Live Chat mengirim pesan ke customer berkali-kali)
# ---------------------------------------------------------------------------

class _RespBaileysSukses:
    status_code = 200
    def json(self): return {"ok": True, "baileys_msg_id": "abc123"}
    def raise_for_status(self): pass


def test_kirim_pesan_lewat_baileys_sertakan_idempotency_key_sama_di_setiap_percobaan(monkeypatch):
    """Percobaan ulang (ConnectionError lalu sukses) HARUS mengirim
    idempotency_key yang SAMA persis di setiap percobaan -- itu yang
    dipakai baileys-service (lihat index.js::_pesanTerkirimCache) untuk
    mencegah sock.sendMessage() terpanggil dua kali untuk SATU balasan
    yang sama kalau koneksi putus setelah pesan asli sudah terkirim."""
    import requests as requests_asli

    panggilan = []

    def _request(method, url, timeout=None, json=None, **kw):
        panggilan.append(json)
        if len(panggilan) == 1:
            raise requests_asli.exceptions.ConnectionError("putus setelah pesan terkirim")
        return _RespBaileysSukses()

    monkeypatch.setattr(baileys_client.requests, "request", _request)
    monkeypatch.setattr(baileys_client.time, "sleep", lambda *a, **kw: None)
    monkeypatch.setattr(baileys_client, "BAILEYS_SERVICE_URL", "https://baileys.contoh.test")

    hasil = baileys_client.kirim_pesan_lewat_baileys(1, "081234567890", "halo")

    assert hasil == "abc123"
    assert len(panggilan) == 2
    assert panggilan[0]["nomor_wa"] == "081234567890" == panggilan[1]["nomor_wa"]
    assert panggilan[0]["pesan"] == "halo" == panggilan[1]["pesan"]
    assert panggilan[0]["idempotency_key"]  # tidak kosong
    assert panggilan[0]["idempotency_key"] == panggilan[1]["idempotency_key"]


def test_kirim_pesan_lewat_baileys_key_berbeda_antar_pesan_berbeda(monkeypatch):
    """Dua panggilan BERBEDA (dua balasan berbeda) harus punya
    idempotency_key YANG BERBEDA -- bukan nilai statis/konstan."""
    panggilan = []

    def _request(method, url, timeout=None, json=None, **kw):
        panggilan.append(json)
        return _RespBaileysSukses()

    monkeypatch.setattr(baileys_client.requests, "request", _request)
    monkeypatch.setattr(baileys_client, "BAILEYS_SERVICE_URL", "https://baileys.contoh.test")

    baileys_client.kirim_pesan_lewat_baileys(1, "081234567890", "pesan pertama")
    baileys_client.kirim_pesan_lewat_baileys(1, "081234567890", "pesan kedua")

    assert panggilan[0]["idempotency_key"] != panggilan[1]["idempotency_key"]
