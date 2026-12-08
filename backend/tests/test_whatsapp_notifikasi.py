"""test_whatsapp_notifikasi.py — FITUR Notifikasi WhatsApp Otomatis Booking
=============================================================================
Cakupan: whatsapp_service.kirim_whatsapp() tidak pernah memanggil jaringan
kalau token belum diisi, token per-tenant (isolasi), template pesan berisi
nominal/nama/tanggal yang benar, TIGA titik pemicu di booking_db.py
(buat_booking metode qris, verifikasi_pembayaran, batalkan_booking) memanggil
notifikasi TEPAT SATU KALI (idempoten -- guard status SEBELUM update),
verifikasi_pembayaran() dipicu dari DUA jalur (manual staff & webhook Faspay
otomatis) sama-sama mengirim notifikasi (SATU fungsi, DUA pemicu), dan
endpoint Setting > WhatsApp (require_admin, staff ditolak).

SEMUA test memonkeypatch whatsapp_service.kirim_whatsapp/requests.post --
TIDAK PERNAH memanggil Fonnte sungguhan."""

import hashlib
import itertools
from datetime import timedelta

import pytest

import billing_db
import booking_db
import booking_gateway_db
import booking_gateway_webhook
import database as db
import live_chat_baileys_db
import live_chat_db
import payment_gateway_db
import subscription_db
import tenant_db
import whatsapp_service
import whatsapp_templates
from booking_db import _hari_ini_wib


@pytest.fixture(autouse=True)
def _default_barber_app_dan_absensi_aktif():
    """OVERRIDE fixture autouse SAMA PERSIS namanya di conftest.py jadi
    no-op (TIDAK memonkeypatch feature_access.tenant_has_menu_access() ke
    selalu True) -- REVISI Work #2: "whatsapp_reminder" bukan lagi kode
    fitur tersendiri (lihat billing_db.py::hapus_fitur_absorbed_ke_tree()),
    diwakili root key pohon permissions.PERMISSION_TREE (izin_whatsapp_
    lihat), dicek lewat feature_access.tenant_has_menu_access() di
    booking_db.py::_kirim_notifikasi_wa_booking() -- SELURUH test "tanpa
    fitur ini TIDAK mengirim" di file ini butuh perilaku fail-closed
    SUNGGUHAN, bukan dipaksa True lewat patch global. Ini AMAN (tidak
    mematahkan test lain di file ini yang memanggil _beri_fitur_whatsapp_
    reminder()) karena paket "free" (paket DEFAULT, sudah ada SEJAK BOOT)
    otomatis mendapat izin_whatsapp_lihat=True lewat migrasi_grandfather_
    package_permissions() -- whatsapp_reminder MEMANG sudah digrandfather
    sejak awal (beda dari absensi), jadi perilaku asli ini tetap identik
    dengan patch global untuk SEMUA test yang sudah ada."""
    yield


def _beri_fitur_whatsapp_reminder(tenant_id):
    """Feature Gating "whatsapp_reminder" (AUDIT "fitur hardcode di
    Superadmin", lihat billing_db.py::seed_grandfather_fitur_baru_
    digerbang()): fitur ini SUDAH otomatis ter-grandfather ke SEMUA paket
    default sejak boot (fitur ini sebelumnya selalu gratis untuk semua
    tenant) -- baris ini HANYA perlu membuat baris tenant_subscriptions itu
    sendiri (fail-CLOSED tanpa baris subscription sama sekali, lihat
    feature_access.py), TIDAK perlu assign manual apa pun."""
    subscription_db.create_default_subscription(tenant_id, package="free", status="active")

_urutan_unik = itertools.count(1)


def _siapkan_barber_dan_service(tenant_id, nominal=100000, metode_aktif=None):
    booking_db.update_payment_settings(metode_aktif=metode_aktif or ["qris", "gateway"],
                                        tenant_id=tenant_id)
    n = next(_urutan_unik)
    barber_id = db.add_barber(f"Barber WA T{tenant_id}-{n}", tenant_id=tenant_id)
    service_id = db.add_service(f"Potong Rambut WA T{tenant_id}-{n}", nominal, tenant_id=tenant_id)
    return barber_id, service_id


def _buat_booking(tenant_id, metode_pembayaran, nominal=100000, hari_offset=1):
    barber_id, service_id = _siapkan_barber_dan_service(tenant_id, nominal)
    tanggal = (_hari_ini_wib() + timedelta(days=hari_offset)).isoformat()
    return booking_db.buat_booking(barber_id=barber_id, tanggal=tanggal, jam_mulai="10:00",
                                    service_ids=[service_id], customer_nama="Budi",
                                    customer_whatsapp="081234567890", metode_pembayaran=metode_pembayaran,
                                    tenant_id=tenant_id)


# ---------------------------------------------------------------------------
# whatsapp_service.py -- token gating, isolasi per-tenant
# ---------------------------------------------------------------------------

def test_kirim_whatsapp_tanpa_token_tidak_memanggil_jaringan(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]

    def _gagal_kalau_dipanggil(*a, **kw):
        raise AssertionError("requests.post TIDAK BOLEH dipanggil kalau token belum diisi.")
    monkeypatch.setattr("whatsapp_service.requests.post", _gagal_kalau_dipanggil)

    assert whatsapp_service.is_enabled(tenant_id=tenant_id) is False
    assert whatsapp_service.kirim_whatsapp("081234567890", "tes", tenant_id=tenant_id) is False


def test_token_tersimpan_per_tenant_terisolasi(two_tenants):
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    whatsapp_service.set_token("token-punya-a", tenant_id=tenant_a)
    assert whatsapp_service.get_token(tenant_id=tenant_a) == "token-punya-a"
    assert whatsapp_service.get_token(tenant_id=tenant_b) == ""
    assert whatsapp_service.is_enabled(tenant_id=tenant_a) is True
    assert whatsapp_service.is_enabled(tenant_id=tenant_b) is False


def test_kirim_whatsapp_sukses(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    whatsapp_service.set_token("token-valid", tenant_id=tenant_id)

    class _Resp:
        status_code = 200
        def json(self): return {"status": True}
    dipanggil = {}
    def _post(url, data=None, headers=None, timeout=None):
        dipanggil["url"] = url; dipanggil["data"] = data; dipanggil["headers"] = headers
        return _Resp()
    monkeypatch.setattr("whatsapp_service.requests.post", _post)

    assert whatsapp_service.kirim_whatsapp("081234567890", "halo", tenant_id=tenant_id) is True
    assert dipanggil["headers"]["Authorization"] == "token-valid"
    assert dipanggil["data"]["target"] == "6281234567890"
    assert dipanggil["data"]["message"] == "halo"


def test_kirim_whatsapp_ditolak_fonnte(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    whatsapp_service.set_token("token-invalid", tenant_id=tenant_id)

    class _Resp:
        status_code = 200
        def json(self): return {"status": False, "reason": "token salah"}
    monkeypatch.setattr("whatsapp_service.requests.post", lambda *a, **kw: _Resp())
    assert whatsapp_service.kirim_whatsapp("081234567890", "halo", tenant_id=tenant_id) is False


# ---------------------------------------------------------------------------
# whatsapp_templates.py -- isi pesan
# ---------------------------------------------------------------------------

def test_render_default_berisi_nominal_dan_layanan():
    booking = {"customer_nama": "Budi", "total_harga": 150000, "daftar_service": "Dry Cut",
               "tanggal": "2026-08-20", "jam_mulai": "10:00"}
    pesan = whatsapp_templates.render("reminder_qris", booking, "Rivoir Barbershop")
    assert "Budi" in pesan
    assert "Rp 150.000" in pesan
    assert "Dry Cut" in pesan
    assert "Rivoir Barbershop" in pesan
    assert "20 Agustus 2026" in pesan


def test_render_konfirmasi_dan_pembatalan_default():
    booking = {"customer_nama": "Sari", "total_harga": 75000, "daftar_service": "Cut & Wash",
               "tanggal": "2026-09-01", "jam_mulai": "14:30"}
    konfirmasi = whatsapp_templates.render("konfirmasi_pembayaran", booking, "Toko A")
    assert "Rp 75.000" in konfirmasi and "terima & verifikasi" in konfirmasi
    batal = whatsapp_templates.render("pembatalan", booking, "Toko A")
    assert "dibatalkan" in batal or "kami batalkan" in batal


def test_render_template_custom_menimpa_default():
    booking = {"customer_nama": "Budi", "total_harga": 150000, "daftar_service": "Dry Cut",
               "tanggal": "2026-08-20", "jam_mulai": "10:00"}
    custom = "Hai {nama}! Segera bayar {nominal} ya untuk {layanan}."
    pesan = whatsapp_templates.render("reminder_qris", booking, "Toko A", custom)
    assert pesan == "Hai Budi! Segera bayar Rp 150.000 ya untuk Dry Cut."


def test_render_template_custom_kosong_fallback_ke_default():
    booking = {"customer_nama": "Budi", "total_harga": 150000, "daftar_service": "Dry Cut",
               "tanggal": "2026-08-20", "jam_mulai": "10:00"}
    pesan = whatsapp_templates.render("reminder_qris", booking, "Toko A", "   ")
    assert pesan == whatsapp_templates.render("reminder_qris", booking, "Toko A", None)


def test_render_template_custom_placeholder_liar_tidak_crash():
    booking = {"customer_nama": "Budi", "total_harga": 150000, "daftar_service": "Dry Cut",
               "tanggal": "2026-08-20", "jam_mulai": "10:00"}
    custom = "Halo {nama}, ada { kurung tidak lengkap dan {placeholder_ngawur}."
    pesan = whatsapp_templates.render("reminder_qris", booking, "Toko A", custom)
    assert "Halo Budi" in pesan  # tidak melempar exception


def test_get_set_templates_per_tenant(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    kosong = whatsapp_service.get_templates(tenant_id=tenant_id)
    assert kosong["reminder_qris"] == ""

    whatsapp_service.set_templates({"reminder_qris": "Custom reminder {nama}"}, tenant_id=tenant_id)
    isi = whatsapp_service.get_templates(tenant_id=tenant_id)
    assert isi["reminder_qris"] == "Custom reminder {nama}"
    assert isi["konfirmasi_pembayaran"] == ""  # tidak ikut berubah


def test_set_templates_jenis_tidak_dikenal_ditolak(single_tenant):
    import pytest
    tenant_id = single_tenant["tenant_id"]
    with pytest.raises(ValueError):
        whatsapp_service.set_templates({"jenis_ngawur": "x"}, tenant_id=tenant_id)


# ---------------------------------------------------------------------------
# Titik pemicu di booking_db.py
# ---------------------------------------------------------------------------

def _pasang_penangkap_wa(monkeypatch):
    """BUGFIX (notifikasi booking tercatat dobel di Live Chat untuk provider
    Baileys): booking_db.py sekarang memanggil kirim_whatsapp_dengan_id()
    (BUKAN kirim_whatsapp() lagi) supaya baileys_msg_id ikut tercatat ke
    Live Chat -- monkeypatch target & bentuk return (tuple) disesuaikan,
    TIDAK ada perubahan pada apa yang diuji (tetap menangkap nomor/pesan/
    tenant_id yang sama persis).

    PERMINTAAN Owner (reminder absensi dobel -- lihat whatsapp_service.
    BAILEYS_TIMEOUT_DETIK_LATAR): booking_db.py sekarang SELALU menyertakan
    kwarg baileys_timeout_detik -- ditangkap juga (bukan cuma diterima diam-
    diam) supaya test_booking_pakai_timeout_baileys_latar() di bawah bisa
    memverifikasinya."""
    panggilan = []
    def _tangkap(nomor, pesan, tenant_id=None, baileys_timeout_detik=None):
        panggilan.append({"nomor": nomor, "pesan": pesan, "tenant_id": tenant_id,
                           "baileys_timeout_detik": baileys_timeout_detik})
        return True, None
    monkeypatch.setattr("booking_db.whatsapp_service.kirim_whatsapp_dengan_id", _tangkap)
    return panggilan


def test_buat_booking_qris_mengirim_reminder(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    panggilan = _pasang_penangkap_wa(monkeypatch)
    # Pesan Otomatis Berdasarkan Jam Operasional Tenant: WAJIB dikunci ke
    # dalam jam operasional default (10:00-20:00) -- kalau tidak, jumlah
    # panggilan di sini bisa jadi 2 (reminder QRIS + pesan luar jam
    # operasional) tergantung jam sungguhan saat test dijalankan, membuat
    # assert di bawah flaky.
    from datetime import datetime
    monkeypatch.setattr(booking_db, "_sekarang_wib", lambda: datetime.now(booking_db.WIB).replace(hour=12, minute=0))
    booking = _buat_booking(tenant_id, "qris")
    assert len(panggilan) == 1
    assert panggilan[0]["nomor"] == booking["customer_whatsapp"]
    assert panggilan[0]["tenant_id"] == tenant_id
    assert "segera" in panggilan[0]["pesan"].lower() or "silakan selesaikan pembayaran" in panggilan[0]["pesan"].lower()
    # PERMINTAAN Owner (reminder absensi dobel -- lihat whatsapp_service.
    # BAILEYS_TIMEOUT_DETIK_LATAR): notifikasi booking SELALU dipanggil lewat
    # _jalankan_di_belakang() (thread terpisah, TIDAK menahan respons booking
    # ke customer) -- aman & WAJIB memakai timeout Baileys yang lebih lama.
    assert panggilan[0]["baileys_timeout_detik"] == whatsapp_service.BAILEYS_TIMEOUT_DETIK_LATAR


# ---------------------------------------------------------------------------
# Pesan Otomatis Berdasarkan Jam Operasional Tenant: pesan WhatsApp
# "booking_luar_jam_operasional" (permintaan Owner -- "juga ingin ada pesan
# WhatsApp, tapi bisa diedit Owner", TAMBAHAN dari pesan layar konfirmasi
# yang sudah ada, lewat titik pemicu WA yang SAMA seperti reminder_qris dkk)
# ---------------------------------------------------------------------------

def _patch_sekarang(monkeypatch, jam, menit=0):
    from datetime import datetime
    monkeypatch.setattr(booking_db, "_sekarang_wib", lambda: datetime.now(booking_db.WIB).replace(hour=jam, minute=menit))


def test_buat_booking_luar_jam_operasional_mengirim_pesan_wa(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    _patch_sekarang(monkeypatch, 21, 0)  # default jam operasional 10:00-20:00 -- 21:00 sudah tutup
    panggilan = _pasang_penangkap_wa(monkeypatch)
    booking = _buat_booking(tenant_id, "gateway")
    assert len(panggilan) == 1
    assert panggilan[0]["nomor"] == booking["customer_whatsapp"]
    assert "di luar jam operasional" in panggilan[0]["pesan"].lower()
    assert "10:00" in panggilan[0]["pesan"]  # jam buka ASLI tenant, bukan hardcode lain


def test_buat_booking_dalam_jam_operasional_tidak_mengirim_pesan_luar_jam(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    _patch_sekarang(monkeypatch, 12, 0)  # dalam jam operasional default
    panggilan = _pasang_penangkap_wa(monkeypatch)
    _buat_booking(tenant_id, "gateway")  # metode "gateway" TIDAK punya pesan otomatis apa pun kalau dalam jam
    assert len(panggilan) == 0


def test_buat_booking_qris_luar_jam_operasional_mengirim_dua_pesan(single_tenant, monkeypatch):
    """Reminder QRIS dan pesan luar jam operasional TIDAK saling
    menggantikan -- keduanya relevan (satu soal pembayaran, satu soal toko
    tutup), jadi customer menerima DUA pesan WhatsApp."""
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    _patch_sekarang(monkeypatch, 21, 0)
    panggilan = _pasang_penangkap_wa(monkeypatch)
    _buat_booking(tenant_id, "qris")
    assert len(panggilan) == 2
    isi = [p["pesan"].lower() for p in panggilan]
    assert any("silakan selesaikan pembayaran" in p for p in isi)
    assert any("di luar jam operasional" in p for p in isi)


def test_buat_booking_luar_jam_operasional_tanpa_fitur_whatsapp_reminder_tidak_mengirim(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    _patch_sekarang(monkeypatch, 21, 0)
    panggilan = _pasang_penangkap_wa(monkeypatch)
    _buat_booking(tenant_id, "gateway")
    assert len(panggilan) == 0


def test_template_booking_luar_jam_operasional_bisa_diedit_owner(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    whatsapp_service.set_templates(
        {"booking_luar_jam_operasional": "Toko tutup ya {nama}, nanti dihubungi mulai {jam_buka}."},
        tenant_id=tenant_id,
    )
    _patch_sekarang(monkeypatch, 21, 0)
    panggilan = _pasang_penangkap_wa(monkeypatch)
    _buat_booking(tenant_id, "gateway")
    assert panggilan[0]["pesan"] == "Toko tutup ya Budi, nanti dihubungi mulai 10:00."


def test_jenis_pesan_booking_luar_jam_operasional_terdaftar_di_katalog():
    kunci = {j for j, _, _ in whatsapp_templates.JENIS_PESAN}
    assert "booking_luar_jam_operasional" in kunci
    assert "booking_luar_jam_operasional" in whatsapp_templates.DEFAULT_TEMPLATES
    assert "{jam_buka}" in whatsapp_templates.DEFAULT_TEMPLATES["booking_luar_jam_operasional"]


def test_buat_booking_gateway_tidak_mengirim_reminder(single_tenant, monkeypatch):
    """PERMINTAAN Owner (REVISI payment): metode "transfer" dihapus total
    dari aplikasi -- test ini dulu memakainya sebagai contoh metode selain
    "qris" yang tidak memicu reminder_qris saat booking dibuat. "gateway"
    dipakai sebagai penggantinya (SAMA PERSIS tidak memicu reminder_qris,
    lihat komentar booking_db.py::buat_booking() -- "gateway" dapat
    pesannya sendiri lewat verifikasi_pembayaran(), bukan di titik ini)."""
    tenant_id = single_tenant["tenant_id"]
    panggilan = _pasang_penangkap_wa(monkeypatch)
    _buat_booking(tenant_id, "gateway")
    assert len(panggilan) == 0


def test_buat_booking_qris_tidak_mengirim_reminder_tanpa_fitur_whatsapp_reminder(single_tenant, monkeypatch):
    """REVISI Work #2: "whatsapp_reminder" bukan lagi kode fitur tersendiri
    -- paket TANPA izin_whatsapp_lihat (dicabut manual Super Admin lewat
    Package Permission Tree, walau di-grandfather otomatis sejak boot)
    -- notifikasi TIDAK PERNAH dicoba dikirim sama sekali (bukan dicoba
    lalu gagal)."""
    import permissions
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    free = billing_db.get_package_by_kode("free")
    aktif = billing_db.get_package_permission_keys(free["id"])
    kunci_whatsapp = {"izin_whatsapp_lihat"} | permissions._descendants("izin_whatsapp_lihat")
    billing_db.set_package_permission_keys(free["id"], aktif - kunci_whatsapp)  # cabut izin_whatsapp_lihat
    panggilan = _pasang_penangkap_wa(monkeypatch)

    _buat_booking(tenant_id, "qris")

    assert len(panggilan) == 0


def test_kirim_notifikasi_wa_booking_tenant_id_none_tidak_mengirim(monkeypatch):
    """tenant_id None (exception handler global/kasus tidak diketahui) --
    diperlakukan sama seperti "tidak punya fitur" (fail-CLOSED), bukan
    exception."""
    panggilan = _pasang_penangkap_wa(monkeypatch)
    booking_db._kirim_notifikasi_wa_booking(
        {"tenant_id": None, "customer_whatsapp": "081234567890"}, "reminder_qris")
    assert len(panggilan) == 0


def test_verifikasi_pembayaran_mengirim_konfirmasi_dan_idempoten(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    booking = _buat_booking(tenant_id, "gateway")  # metode selain qris -- tidak ada pesan reminder duluan
    panggilan = _pasang_penangkap_wa(monkeypatch)

    booking_db.verifikasi_pembayaran(booking["id"])
    assert len(panggilan) == 1
    assert "terima & verifikasi" in panggilan[0]["pesan"]

    # Panggilan KEDUA (mis. klik dobel Admin) -- TIDAK boleh kirim pesan lagi.
    booking_db.verifikasi_pembayaran(booking["id"])
    assert len(panggilan) == 1


def test_batalkan_booking_mengirim_pembatalan_dan_idempoten(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    booking = _buat_booking(tenant_id, "gateway")
    panggilan = _pasang_penangkap_wa(monkeypatch)

    booking_db.batalkan_booking(booking["id"])
    assert len(panggilan) == 1
    assert "batalkan" in panggilan[0]["pesan"].lower()

    booking_db.batalkan_booking(booking["id"])
    assert len(panggilan) == 1


def test_webhook_faspay_sukses_memicu_notifikasi_yang_sama(single_tenant, monkeypatch):
    """Payment gateway (Faspay) sukses -> booking_gateway_webhook.py memanggil
    booking_db.verifikasi_pembayaran() -- SATU fungsi yang sama dipakai
    verifikasi manual staff, jadi notifikasi WA otomatis ikut terpicu TANPA
    kode tambahan apa pun di jalur webhook."""
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    payment_gateway_db.update_config(merchant_id="37070", server_key="bot-test", secret_key="pass-test")
    booking = _buat_booking(tenant_id, "gateway", nominal=100000)
    tenant = tenant_db.get_tenant(tenant_id)
    order_id = booking_gateway_db.buat_order_id(tenant_id, booking["id"])
    booking_gateway_db.buat_transaksi(
        order_id, tenant_id, tenant["nama_barbershop"] if tenant else "-", booking["id"],
        booking["customer_nama"], booking["nama_barber"], booking["daftar_service"], booking["total_harga"],
        checkout_token="tok-test", checkout_redirect_url="https://example.test/pay",
    )
    panggilan = _pasang_penangkap_wa(monkeypatch)

    tahap1 = hashlib.md5(f"bot-testpass-test{order_id}2".encode()).hexdigest()
    signature = hashlib.sha1(tahap1.encode()).hexdigest()
    payload = {
        "bill_no": order_id, "payment_status_code": "2", "bill_total": str(booking["total_harga"]),
        "signature": signature, "payment_channel": "QRIS", "trx_id": "899999999999", "payment_reff": "null",
    }
    booking_gateway_webhook.proses_notifikasi(payload)

    assert len(panggilan) == 1
    assert "terima & verifikasi" in panggilan[0]["pesan"]


def test_notifikasi_booking_provider_baileys_sertakan_baileys_msg_id_ke_live_chat(single_tenant, monkeypatch):
    """BUGFIX (laporan Owner: notifikasi booking otomatis tercatat 2-3x di
    Live Chat untuk tenant provider Baileys, padahal WhatsApp ASLI cuma
    menerima SATU pesan): baris yang dicatat ke live_chat_pesan di sini
    WAJIB menyertakan baileys_msg_id yang SAMA dengan yang "sungguhan"
    dikirim -- supaya event echo pesan keluar yang nanti dilaporkan balik
    oleh baileys-service bisa dikenali lewat baileys_msg_id_sudah_tersimpan()
    dan TIDAK dicatat ulang jadi baris kedua/ketiga."""
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    _patch_sekarang(monkeypatch, 12, 0)  # dalam jam operasional -- "gateway" tidak kirim apa pun saat buat_booking()
    whatsapp_service.set_provider(whatsapp_service.PROVIDER_BAILEYS, tenant_id=tenant_id)
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tid: True)
    import baileys_client
    monkeypatch.setattr(baileys_client, "kirim_pesan_lewat_baileys", lambda *a, **kw: "baileys-msg-id-booking-1")

    booking = _buat_booking(tenant_id, "gateway")  # metode selain qris -- tidak ada pesan reminder duluan
    booking_db.verifikasi_pembayaran(booking["id"])

    assert live_chat_db.baileys_msg_id_sudah_tersimpan("baileys-msg-id-booking-1") is True
    thread = live_chat_db.list_pesan_thread(tenant_id, whatsapp_service.normalisasi_nomor_wa(booking["customer_whatsapp"]))
    assert len(thread) == 1  # SATU baris saja, bukan dobel


# ---------------------------------------------------------------------------
# Endpoint Setting > WhatsApp (require_admin, KHUSUS Owner)
# ---------------------------------------------------------------------------

def test_api_whatsapp_settings_owner_bisa_simpan_dan_lihat(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    # AUDIT (enforcement paket/subscription): GET/PUT /api/pengaturan/whatsapp
    # sekarang digerbang fitur "whatsapp_reminder" (sebelumnya bocor tanpa
    # gate apa pun -- lihat routers/pengaturan.py).
    _beri_fitur_whatsapp_reminder(single_tenant["tenant_id"])
    r = client.put("/api/pengaturan/whatsapp", json={"fonnte_token": "token-abc"}, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["fonnte_token"] == "token-abc"
    assert r.json()["aktif"] is True

    r2 = client.get("/api/pengaturan/whatsapp", headers=headers)
    assert r2.status_code == 200
    assert r2.json()["fonnte_token"] == "token-abc"
    assert r2.json()["templates"]["reminder_qris"] == ""
    assert "reminder_qris" in r2.json()["defaults"]
    # BUGFIX (test basi, ditemukan lewat laporan CI Owner -- BUKAN bug
    # aplikasi): 3 jenis asli + "reminder_gateway" (Payment Gateway,
    # ditambah belakangan) + "booking_luar_jam_operasional" (Pesan
    # Otomatis Berdasarkan Jam Operasional Tenant, ditambah belakangan
    # juga) = 5 -- lihat whatsapp_templates.py::JENIS_PESAN. Assertion ini
    # tidak pernah ikut diperbarui saat "reminder_gateway" ditambahkan.
    assert len(r2.json()["jenis_pesan"]) == 5


def test_api_whatsapp_templates_simpan_tidak_menimpa_token(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    _beri_fitur_whatsapp_reminder(single_tenant["tenant_id"])
    client.put("/api/pengaturan/whatsapp", json={"fonnte_token": "token-tetap"}, headers=headers)
    r = client.put("/api/pengaturan/whatsapp", json={"templates": {"pembatalan": "Maaf {nama}, batal ya."}},
                    headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["fonnte_token"] == "token-tetap"  # tidak ikut ter-reset
    assert r.json()["templates"]["pembatalan"] == "Maaf {nama}, batal ya."


def test_booking_pakai_template_custom_kalau_sudah_diatur(single_tenant, monkeypatch):
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)
    whatsapp_service.set_templates({"pembatalan": "Maaf {nama}, booking {layanan} dibatalkan ya."},
                                    tenant_id=tenant_id)
    booking = _buat_booking(tenant_id, "gateway")
    panggilan = _pasang_penangkap_wa(monkeypatch)
    booking_db.batalkan_booking(booking["id"])
    assert panggilan[0]["pesan"] == f"Maaf Budi, booking {booking['daftar_service']} dibatalkan ya."


def test_api_whatsapp_settings_staff_ditolak(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    _beri_fitur_whatsapp_reminder(tenant_id)  # supaya 403 di bawah murni soal role, bukan tercampur gerbang fitur
    import auth_db
    auth_db.tambah_user("staffwa", "passwordS123", role="staff", tenant_id=tenant_id)
    r_login = client.post("/api/auth/login", json={"username": "staffwa", "password": "passwordS123"})
    headers_staff = {"Authorization": f"Bearer {r_login.json()['token']}"}

    assert client.get("/api/pengaturan/whatsapp", headers=headers_staff).status_code == 403
    assert client.put("/api/pengaturan/whatsapp", json={"fonnte_token": "x"}, headers=headers_staff).status_code == 403


def test_api_whatsapp_tes_tanpa_token_ditolak(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    _beri_fitur_whatsapp_reminder(single_tenant["tenant_id"])
    r = client.post("/api/pengaturan/whatsapp/tes", json={"nomor_tujuan": "081234567890"}, headers=headers)
    assert r.status_code == 422


def test_api_whatsapp_tes_dengan_token(single_tenant, monkeypatch):
    client, headers = single_tenant["client"], single_tenant["headers"]
    _beri_fitur_whatsapp_reminder(single_tenant["tenant_id"])
    client.put("/api/pengaturan/whatsapp", json={"fonnte_token": "token-ok"}, headers=headers)
    monkeypatch.setattr("routers.pengaturan.whatsapp_service.kirim_whatsapp", lambda *a, **kw: True)
    r = client.post("/api/pengaturan/whatsapp/tes", json={"nomor_tujuan": "081234567890"}, headers=headers)
    assert r.status_code == 200
    assert r.json()["ok"] is True


def test_tenant_isolation_token_tidak_bocor_via_api(two_tenants):
    client = two_tenants["client"]
    headers_a, headers_b = two_tenants["headers_a"], two_tenants["headers_b"]
    _beri_fitur_whatsapp_reminder(two_tenants["tenant_a"])
    _beri_fitur_whatsapp_reminder(two_tenants["tenant_b"])
    client.put("/api/pengaturan/whatsapp", json={"fonnte_token": "rahasia-a"}, headers=headers_a)
    r_b = client.get("/api/pengaturan/whatsapp", headers=headers_b)
    assert r_b.json()["fonnte_token"] == ""
