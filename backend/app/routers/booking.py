"""routers/booking.py — Modul BOOKING
=======================================
Dua router dalam SATU file ini (dipisah lewat prefix & dependency, bukan
file terpisah, supaya mudah dilihat sekali baca):

1. `public_router` (prefix `/api/public/booking`) — TANPA login sama
   sekali (halaman publik `/book`). Hanya data yang memang boleh dilihat
   siapa saja (nama barber, nama+harga+durasi service, jam operasional,
   ketersediaan slot, info pembayaran/QRIS) -- TIDAK ADA data sensitif
   toko (omzet, komisi, dst) yang bocor lewat endpoint ini.
2. `router` (prefix `/api/booking`) — tiga tingkat akses lewat dependency
   berbeda per endpoint:
   - `Depends(require_menu_read("booking"))` (root `izin_booking_lihat`) /
     `Depends(require_menu_read("riwayat_transaksi"))` (dua endpoint
     /transactions*, root `izin_riwayat_transaksi_lihat`): LIHAT (GET) --
     Owner selalu lolos, staff tergantung root menu terkait.
   - `Depends(require_permission(...))`: TULIS -- satu key PER TAB (lihat
     permissions.py::PERMISSION_TREE), BUKAN lagi 3 key kasar (izin_booking_
     kelola/batalkan/pengaturan): `izin_booking_list` (verifikasi/terima/
     reschedule/batalkan booking), `izin_booking_hapus` (hapus permanen +
     reset riwayat), `izin_booking_closed_slot`, `izin_booking_operating_
     hours` (jam operasional + toko libur), `izin_booking_barber_holiday`,
     `izin_booking_payment_settings` (termasuk QRIS), `izin_booking_settings`
     (booking slug), `izin_riwayat_transaksi` -- Owner bisa memberi/menahan
     akses per tab TANPA terikat satu sama lain. Ubah status/urutan/foto
     Barber & urutan Service (meski path-nya di /api/booking/*, dipanggil
     dari tab Karyawan/Layanan di Setting, BUKAN dari menu Booking) memakai
     `izin_setting_karyawan`/`izin_setting_layanan`.
   - `Depends(require_barber)` (hanya endpoint `/mine`): Barber, HANYA
     booking miliknya sendiri (barber_id diambil dari akun login, sama
     persis pola seperti /api/dashboard/barber -- bukan dari parameter
     request, supaya Barber tidak bisa mengintip booking barber lain).

Barber Holiday SENGAJA tidak punya endpoint baru di sini -- dikelola
lewat /api/input-data/libur yang SUDAH ADA (lihat catatan di booking_db.py)."""

import json
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel

import billing_limits
import booking_db
import booking_gateway_db
import booking_gateway_webhook
import database as db
import feature_access
import gateway_client_base
import payment_gateway_client
import payment_gateway_db
import payment_provider_client
import r2_storage
import rate_limit_db
import snap_advance_db
import snap_payment_db
import snap_webhook
import subscription_db
import tenant_db
from auth import require_barber, require_owner_or_staff, require_permission, require_menu_read, resolve_tenant_publik

router = APIRouter(prefix="/api/booking", tags=["booking"])
public_router = APIRouter(prefix="/api/public/booking", tags=["booking-public"])

# BUGFIX (laporan Owner: jam di beberapa fitur tidak mengikuti WIB) -- sama
# seperti catatan panjang di booking_db.py (lihat WIB di sana): `date.today()`
# polos mengikuti jam SISTEM SERVER (Render = UTC, 7 jam di belakang WIB),
# BUKAN waktu Indonesia. Dua endpoint publik di bawah (public_barbers()/
# public_pengaturan()) SEBELUMNYA memakai date.today() polos -- status
# "libur hari ini" & highlight "Toko Libur" di kalender /book bisa salah
# tanggal persis di jendela tengah malam-07:00 WIB (server masih menganggap
# ini "kemarin").
_WIB = ZoneInfo("Asia/Jakarta")


def _hari_ini_wib() -> date:
    return datetime.now(_WIB).date()


def resolve_tenant_publik_aktif(tenant_id: int = Depends(resolve_tenant_publik)) -> int:
    """FONDASI Multi-Tenant Phase 3: pembungkus resolve_tenant_publik (auth.py,
    TIDAK disentuh sama sekali di sini) -- dipakai SEMUA endpoint publik yang
    benar-benar menyediakan/menerima data booking (barbers, foto, services,
    pengaturan, slot, qris, buat booking), TIDAK dipakai endpoint
    /subscription-status sendiri (tujuannya justru melaporkan status
    tersebut, jadi harus tetap bisa diakses walau statusnya diblokir).
    Tenant TANPA baris subscription (lihat subscription_db.akses_diblokir())
    dianggap TIDAK diblokir -- fail-open, sama seperti dashboard internal."""
    if subscription_db.akses_diblokir(tenant_id):
        raise HTTPException(
            status_code=403,
            detail="Halaman booking toko ini sedang tidak tersedia. Hubungi pemilik toko untuk informasi lebih lanjut.",
        )
    return tenant_id


def _parse_service_ids(service_ids: str | None) -> list:
    if not service_ids:
        return []
    hasil = []
    for bagian in service_ids.split(","):
        bagian = bagian.strip()
        if bagian:
            hasil.append(int(bagian))
    return hasil


# =====================================================================
# PUBLIC -- halaman /book, tanpa login
# =====================================================================


@public_router.get("/subscription-status")
def public_subscription_status(tenant_id: int = Depends(resolve_tenant_publik)):
    """FONDASI Multi-Tenant Phase 3: dipanggil book_public.js PALING AWAL
    (sebelum endpoint publik lain mana pun) supaya halaman booking bisa
    langsung menampilkan halaman "tidak tersedia" tanpa sempat memanggil
    /barbers, /services, /pengaturan, dst yang JUSTRU akan ditolak 403 oleh
    resolve_tenant_publik_aktif() kalau statusnya diblokir. SENGAJA memakai
    resolve_tenant_publik POLOS (bukan varian _aktif) -- endpoint ini
    JUSTRU yang melaporkan status itu, jadi harus selalu bisa diakses."""
    return {"tersedia": not subscription_db.akses_diblokir(tenant_id)}


def _pastikan_booking_online_aktif(tenant_id: int) -> None:
    """AUDIT (enforcement paket/subscription): SEBELUMNYA hanya
    public_pengaturan()/public_buat_booking() (di bawah) yang menegakkan
    fitur "booking_online" -- barbers/barber-foto/services/slot/qris di
    bawah TIDAK, jadi tenant TANPA fitur ini tetap membocorkan daftar
    barber+foto, daftar layanan+harga, slot ketersediaan, dan gambar QRIS
    ke siapa pun yang tahu tenant slug-nya (endpoint publik, tanpa login).
    Dipanggil di awal SETIAP endpoint publik lain di bawah supaya
    konsisten, satu fungsi bukan diulang manual di tiap endpoint."""
    if not feature_access.tenant_has_feature(tenant_id, "booking_online"):
        raise HTTPException(status_code=403, detail="Booking online tidak tersedia untuk toko ini.")


@public_router.get("/barbers")
def public_barbers(tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    """Semua barber AKTIF ditampilkan (barber non-aktif/dihapus Owner tidak
    relevan untuk booking baru), diurutkan sesuai `urutan` yang diatur
    Owner. Status 'libur hari ini' / 'cuti' disertakan untuk tampilan awal
    (abu-abu/On Vacation) sebelum tanggal dipilih -- validasi yang
    SEBENARNYA tetap dicek ulang per tanggal lewat /slot dan saat submit."""
    _pastikan_booking_online_aktif(tenant_id)
    hari_ini = _hari_ini_wib().isoformat()
    barbers = sorted(db.get_barbers(hanya_aktif=True, tenant_id=tenant_id), key=lambda b: (b.get("urutan") or 0, b["nama"]))
    # AUDIT 404 file media: <img src> yang memuat foto_url di bawah tidak
    # bisa membawa Bearer token/Origin (lihat tenant_db.slug_untuk_url_media()
    # untuk penjelasan lengkap) -- slug disisipkan di sini supaya GET
    # /api/public/booking/barber-foto/{id} bisa resolve tenant-nya lewat
    # query string, sama seperti perbaikan logo/favicon.
    slug = tenant_db.slug_untuk_url_media(tenant_id)
    param_tenant = f"&tenant={slug}" if slug else ""
    # BUGFIX PERFORMA (audit "susuri menyeluruh" -- "N+1 query di halaman
    # Booking publik"): SATU batch untuk SEMUA barber, bukan is_barber_libur()
    # per barber -- lihat docstring booking_db.is_barber_libur_batch().
    barber_libur_ids = booking_db.is_barber_libur_batch([b["id"] for b in barbers], hari_ini)
    hasil = []
    for b in barbers:
        cuti = b.get("status_booking") == "cuti"
        hasil.append({
            "id": b["id"], "nama": b["nama"],
            "foto_url": f"/api/public/booking/barber-foto/{b['id']}?v={b['foto_filename']}{param_tenant}" if b.get("foto_filename") else None,
            "libur_hari_ini": cuti or b["id"] in barber_libur_ids,
        })
    return hasil


@public_router.get("/barber-foto/{barber_id}")
def public_barber_foto(barber_id: int, tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    _pastikan_booking_online_aktif(tenant_id)
    barber = db.get_barber(barber_id)
    if barber is None or barber.get("tenant_id") != tenant_id:
        raise HTTPException(status_code=404, detail="Foto belum diatur.")
    data, content_type = booking_db.get_foto_barber_data(barber_id)
    if data is None:
        raise HTTPException(status_code=404, detail="Foto belum diatur.")
    return Response(content=data, media_type=content_type)


@public_router.get("/services")
def public_services(tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    _pastikan_booking_online_aktif(tenant_id)
    services = sorted(db.get_services(hanya_aktif=True, tenant_id=tenant_id), key=lambda s: (s.get("urutan") or 0, s["nama"]))
    return [
        {"id": s["id"], "nama": s["nama"], "harga": s["harga"], "durasi_menit": s.get("durasi_menit") or 60}
        for s in services
    ]


@public_router.get("/pengaturan")
def public_pengaturan(tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    """Semua yang dibutuhkan wizard /book: jam operasional, hari operasional,
    interval slot, maksimal hari booking ke depan, teks header/footer/pesan,
    metode pembayaran aktif + label/instruksi + info QRIS/transfer bank
    (kalau aktif), dan daftar tanggal Toko Libur dalam rentang kalender yang
    terlihat (supaya kalender bisa langsung meng-abu-kan tanggal itu tanpa
    perlu tebak-tebakan per tanggal).

    Feature Gating: kalau paket tenant ini TIDAK menyertakan fitur
    "booking_online", balas payload PENDEK `{"booking_online": False}`
    (BUKAN HTTPException) -- ini panggilan BOOTSTRAP halaman /book, frontend
    (book_public.js) perlu bisa membedakan "fitur tidak tersedia" (tampilkan
    pesan ramah) dari error jaringan biasa.

    REVISI (diminta Owner): "qris" BUKAN LAGI fitur yang di-gerbang per
    paket -- QRIS adalah metode pembayaran INTI yang harus tersedia untuk
    SEMUA paket tanpa kecuali, jadi tidak masuk akal ditawarkan sebagai
    checkbox opsional per paket (beda dari WhatsApp Reminder/Export Excel
    dkk yang MEMANG opsional). Lihat billing_db.py::_FITUR_DEFAULT untuk
    audit lengkapnya -- kode "qris" DIHAPUS TOTAL dari katalog fitur.

    PERMINTAAN Owner: baileys-service SEKARANG selalu bangun (plan/
    konfigurasinya tidak lagi auto-tidur) -- pancingan
    "baileys_client.pancing_bangun_di_latar()" yang SEBELUMNYA dipanggil di
    sini pada SETIAP kunjungan halaman /book DIHAPUS, tidak ada lagi alasan
    membangunkannya di titik bootstrap ini."""
    if not feature_access.tenant_has_feature(tenant_id, "booking_online"):
        return {"booking_online": False}
    # PERMINTAAN OWNER (lihat booking_db.py::batalkan_booking_gateway_kedaluwarsa()):
    # titik pemicu kedua -- SIAPA PUN buka halaman booking publik toko ini
    # ikut membersihkan booking Payment Gateway yang sudah lewat 15 menit &
    # belum bayar. Lazy, tanpa cron.
    booking_db.batalkan_booking_gateway_kedaluwarsa(tenant_id=tenant_id)
    # PERBAIKAN PERFORMA (permintaan Owner): get_booking_settings() dan
    # get_payment_settings() DI BAWAH sebelumnya masing-masing memanggil
    # db.get_all_settings(tenant_id) SENDIRI -- dua round-trip DB untuk
    # data tenant yang SAMA PERSIS. Fetch SEKALI di sini, oper ke keduanya
    # lewat `semua_settings` (lihat catatan lengkap di booking_db.py::
    # get_booking_settings()).
    semua_settings = db.get_all_settings(tenant_id=tenant_id)
    booking_settings = booking_db.get_booking_settings(tenant_id=tenant_id, semua_settings=semua_settings)
    hari_ini = _hari_ini_wib()
    batas = hari_ini + timedelta(days=booking_settings["maksimal_hari_kedepan"])
    toko_libur_tanggal = [
        tl["tanggal"] for tl in booking_db.get_toko_libur_list(tenant_id=tenant_id)
        if hari_ini.isoformat() <= tl["tanggal"] <= batas.isoformat()
    ]
    payment_settings = booking_db.get_payment_settings(tenant_id=tenant_id, semua_settings=semua_settings)
    return {
        "booking_online": True,
        **booking_settings,
        **payment_settings,
        # Payment Gateway: daftar channel (QRIS/VA/GoPay/dst) + urutannya
        # dikonfigurasi PLATFORM-WIDE oleh Super Admin (payment_gateway_db.py),
        # BUKAN per-tenant -- hanya relevan kalau tenant ini mengaktifkan
        # metode "gateway" di atas, tapi dikirim apa adanya di sini (pola
        # sama seperti qris_url/bank_nama yang juga selalu dikirim terlepas
        # metode itu aktif atau tidak).
        "pgw_channels": payment_gateway_db.get_public_channels(),
        # Payment Gateway: Client Key + URL script checkout hosted -- SENGAJA
        # dikirim apa adanya terlepas metode "gateway" aktif/tidak (Client
        # Key MEMANG dirancang untuk frontend, lihat payment_gateway_client.py),
        # dipakai book_public.js memuat script checkout PERSIS begitu customer
        # pilih metode Payment Gateway (pola sama seperti billing.js muat Snap.js).
        "pgw_client_key": payment_gateway_client.client_key() if payment_gateway_client.is_enabled() else None,
        "pgw_checkout_script_url": payment_gateway_client.client_script_url() if payment_gateway_client.is_enabled() else None,
        # Migrasi Faspay SNAP Advance: metode "gateway" sekarang lewat SNAP
        # (VA/QRIS), bukan lagi Xpress v4 -- customer memilih channel di
        # sini (TIDAK ADA halaman checkout hosted seperti Xpress dulu).
        # `snap_gateway_enabled` dicek TERPISAH dari pgw_* di atas supaya
        # frontend tahu metode "gateway" masih tersedia sekalipun Xpress
        # sendiri sudah tidak aktif lagi.
        "snap_gateway_enabled": payment_provider_client.is_enabled(),
        "snap_channel_aktif": payment_provider_client.channel_aktif() if payment_provider_client.is_enabled() else [],
        # Migrasi multi-bank VA: bukan lagi satu label tunggal -- daftar
        # {channelCode: label} bank yang Super Admin aktifkan, customer
        # memilih salah satu (lihat BookingCreateBody.bank_code di bawah).
        "snap_va_bank_aktif": payment_provider_client.va_bank_aktif(),
        "snap_qris_label": payment_provider_client.channel_label("qris"),
        # FITUR BARU E-Wallet via Direct Debit (PERMINTAAN Owner): pola
        # SAMA PERSIS snap_va_bank_aktif di atas -- {channelCode: label}
        # channel E-Wallet (ShopeePay/DANA/OVO) yang Super Admin aktifkan.
        "snap_direct_debit_ewallet_aktif": payment_provider_client.direct_debit_ewallet_aktif(),
        "toko_libur_tanggal": toko_libur_tanggal,
    }


@public_router.get("/slot")
def public_slot(barber_id: int, tanggal: str, service_ids: str = None,
                 tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    _pastikan_booking_online_aktif(tenant_id)
    try:
        return booking_db.hitung_slot(barber_id, tanggal, _parse_service_ids(service_ids), tenant_id=tenant_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@public_router.get("/qris")
def public_qris(v: str | None = None, tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    # REVISI (diminta Owner): "qris" bukan lagi fitur ber-gerbang paket --
    # lihat catatan lengkap di public_pengaturan() di atas. SENGAJA TIDAK
    # ikut digerbang "booking_online" seperti barbers/services/slot di atas
    # (dicoba saat audit lanjutan, TAPI ada test eksplisit yang mendokumentasikan
    # keputusan produk: QRIS metode inti, harus tetap bekerja walau tenant
    # TIDAK punya subscription/fitur apa pun sama sekali -- lihat
    # test_feature_access.py::test_qris_endpoints_bekerja_tanpa_subscription_atau_fitur_apa_pun).
    data, content_type = booking_db.get_qris_data(tenant_id=tenant_id)
    if data is None:
        raise HTTPException(status_code=404, detail="QRIS belum diatur.")
    return Response(content=data, media_type=content_type)


class BookingCreateBody(BaseModel):
    barber_id: int
    tanggal: str
    jam_mulai: str
    service_ids: list[int]
    customer_nama: str
    customer_whatsapp: str
    metode_pembayaran: str
    channel: str | None = None
    bank_code: str | None = None
    catatan: str | None = None


@public_router.post("")
def public_buat_booking(body: BookingCreateBody, request: Request,
                         tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    # BUGFIX (audit "susuri menyeluruh" -- "tidak ada rate limit di
    # endpoint publik booking/cek-status"): endpoint ini sebelumnya bisa
    # dipanggil tanpa batas sama sekali -- script bisa memenuhi SEMUA slot
    # booking yang ada. Batas longgar (20 booking/10 menit per IP) --
    # cukup untuk pemakaian wajar (satu HP/komputer bisa dipakai booking
    # beberapa orang sekaligus, mis. keluarga/warnet) tapi menahan spam.
    if not rate_limit_db.cek_dan_catat("booking_buat", rate_limit_db.ambil_ip_client(request), 20, 600):
        raise HTTPException(status_code=429, detail="Terlalu banyak percobaan booking. Coba lagi beberapa menit lagi.")
    # Feature Gating "booking_online": lapis pertahanan kedua (public_pengaturan
    # di atas SUDAH menyembunyikan wizard-nya dari frontend kalau fitur ini
    # tidak aktif, tapi endpoint publik ini bisa dipanggil langsung tanpa
    # lewat UI, jadi ditegakkan juga di sini).
    if not feature_access.tenant_has_feature(tenant_id, "booking_online"):
        raise HTTPException(status_code=403, detail="Booking online tidak tersedia untuk toko ini.")
    # Migrasi Faspay SNAP Advance: metode "gateway" sekarang lewat
    # payment_provider_client.py (SNAP VA/QRIS), BUKAN lagi Xpress v4 --
    # kalau belum dikonfigurasi/channel-nya belum aktif, TOLAK SEBELUM
    # booking dibuat sama sekali (pola sama seperti sebelumnya, BUKAN
    # membuat booking yang tidak akan pernah bisa dibayar).
    if body.metode_pembayaran == "gateway":
        if not payment_provider_client.is_enabled():
            raise HTTPException(status_code=503, detail="Payment Gateway belum aktif -- silakan pilih metode pembayaran lain.")
        if body.channel not in payment_provider_client.channel_aktif():
            raise HTTPException(status_code=422, detail="Channel pembayaran tidak tersedia -- silakan pilih channel lain.")
        # Fitur multi-bank VA: bank_code WAJIB salah satu yang Super Admin
        # aktifkan (payment_provider_client.va_bank_aktif()) -- ditolak SEBELUM
        # booking dibuat, bukan menunggu error mentah dari lapisan provider.
        if body.channel == "va" and body.bank_code not in payment_provider_client.va_bank_aktif():
            raise HTTPException(status_code=422, detail="Bank VA tidak tersedia -- silakan pilih bank lain.")
        # FITUR BARU E-Wallet via Direct Debit (PERMINTAAN Owner): pola
        # SAMA PERSIS validasi VA di atas -- bank_code (dipakai ulang
        # sebagai "channel_code yang dipilih customer" generik, BUKAN
        # field baru) WAJIB salah satu yang Super Admin aktifkan.
        if body.channel == "direct_debit" and body.bank_code not in payment_provider_client.direct_debit_ewallet_aktif():
            raise HTTPException(status_code=422, detail="Channel E-Wallet tidak tersedia -- silakan pilih channel lain.")
        # QRIS SNAP mewajibkan nomor WhatsApp customer (lihat
        # snap_advance_client.py::buat_transaksi_qris() -- melempar ValueError
        # bare kalau kosong, BUKAN GatewayError, jadi TIDAK akan tertangkap
        # except di bawah) -- ditolak rapi di sini SEBELUM booking dibuat,
        # bukan menunggu error mentah dari lapisan provider.
        if body.channel == "qris" and not body.customer_whatsapp:
            raise HTTPException(status_code=422, detail="Nomor WhatsApp wajib diisi untuk pembayaran QRIS.")
    try:
        billing_limits.pastikan_boleh_tambah_booking(tenant_id)  # FONDASI Multi-Tenant Phase 4
        booking = booking_db.buat_booking(
            barber_id=body.barber_id, tanggal=body.tanggal, jam_mulai=body.jam_mulai,
            service_ids=body.service_ids, customer_nama=body.customer_nama,
            customer_whatsapp=body.customer_whatsapp, metode_pembayaran=body.metode_pembayaran,
            catatan=body.catatan, tenant_id=tenant_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))

    if body.metode_pembayaran != "gateway":
        return booking
    try:
        return _checkout_gateway_booking(booking, body.channel, body.bank_code, tenant_id)
    except gateway_client_base.GatewayError as e:
        raise HTTPException(status_code=502, detail=f"Gagal membuat transaksi pembayaran: {e}")


def _checkout_gateway_booking(booking: dict, channel: str, bank_code: str | None, tenant_id: int) -> dict:
    """Migrasi Faspay SNAP Advance: booking SUDAH tersimpan
    (status_pembayaran='menunggu_verifikasi', slot TERISI) -- sekarang
    buat transaksi SNAP SUNGGUHAN (VA/QRIS) ke Faspay lewat seam
    payment_provider_client.py (BUKAN memanggil snap_advance_client.py
    langsung -- lihat catatan modul payment_provider_client.py soal kenapa).
    Urutan 3 langkah (catat lokal CREATED -> panggil provider -> catat
    hasilnya) pola SAMA seperti dulu Xpress v4 (booking_gateway_db.buat_transaksi()
    dipanggil SETELAH payment_gateway_client.buat_transaksi() sukses),
    hanya tabelnya sekarang snap_payment_transactions (SATU tabel yang
    sudah dipakai webhook cascade -- lihat snap_webhook.py).

    DIEKSTRAK (FITUR Booking Mandiri) jadi helper TERPISAH supaya
    public_buat_booking() (customer lewat wizard publik) DAN
    buat_booking_mandiri() (kasir, di bawah) memanggil SATU implementasi
    yang sama -- checkout gateway (termasuk guard rollback kalau provider
    menolak) TIDAK PERNAH boleh ada dua versi yang bisa drift. Melempar
    gateway_client_base.GatewayError ke atas kalau provider gagal
    (pemanggil WAJIB membalas 502 dengan pesan jelas, lihat kedua
    endpoint)."""
    # BUGFIX (audit payment gateway, Temuan #4): untuk QRIS, snapshot
    # channel_code AKTIF SAAT INI (sumber SAMA PERSIS dengan yang akan
    # dipakai snap_advance_client.py::buat_transaksi_qris() sesaat lagi
    # di bawah) ke baris transaksi -- supaya rekonsiliasi transaksi lama
    # nanti bisa memakai channel code SAAT TRANSAKSI DIBUAT, BUKAN
    # konfigurasi Super Admin yang mungkin sudah berubah (lihat
    # snap_webhook.py::rekonsiliasi_manual()). VA TIDAK berubah (sudah
    # snapshot channel_code=bank_code sejak fitur multi-bank).
    channel_code_qris = snap_advance_db.get_config_internal().get("snap_qris_channel_code") \
        if channel == "qris" else None
    # FITUR BARU E-Wallet via Direct Debit: channel_code = bank_code (dipakai
    # ulang sebagai "channel_code yang dipilih customer" generik), SAMA
    # perlakuannya dengan "va" -- sudah dipilih customer & divalidasi
    # pemanggil (public_buat_booking()/buat_booking_mandiri()).
    channel_code_dipakai = bank_code if channel in ("va", "direct_debit") else channel_code_qris
    row = snap_payment_db.buat_transaksi(
        snap_payment_db.TRANSACTION_TYPE_BOOKING, tenant_id, booking["total_harga"],
        booking_id=booking["id"], channel=channel, channel_code=channel_code_dipakai,
    )
    customer_details = {"nama": booking["customer_nama"][:128], "whatsapp": booking["customer_whatsapp"]}
    try:
        # BUGFIX (audit payment gateway, Temuan #2): teruskan channel_code
        # QRIS yang SAMA (channel_code_qris, sudah di-snapshot ke baris DB
        # di atas) ke payment_provider_client.buat_transaksi() -- SEBELUMNYA
        # selalu None untuk QRIS di sini, membuat snap_advance_client.py
        # baca ULANG config Super Admin SAAT INI untuk payload Faspay,
        # berpotensi BEDA dari yang baru saja disnapshot ke DB kalau Super
        # Admin mengganti config di antara dua baris ini.
        hasil = payment_provider_client.buat_transaksi(
            channel, row["payment_reference"], booking["total_harga"], customer_details,
            channel_code=channel_code_dipakai,
        )
    except gateway_client_base.GatewayTimeoutError:
        # BUGFIX (audit payment gateway, Temuan #1): timeout TIDAK berarti
        # Faspay menolak -- request create-transaction bisa saja SUDAH
        # diterima/diproses di sisi provider, kita cuma tidak sempat
        # membaca responsnya (pola SAMA PERSIS pos_db.py::buat_transaksi(),
        # lihat except Exception di sana -- GatewayTimeoutError SENGAJA
        # dipisah dari GatewayNotConfiguredError/GatewayRequestError yang
        # genuinely tidak ambigu). JANGAN tandai FAILED/batalkan booking di
        # sini -- transaksi SNAP tetap berstatus CREATED (non-final,
        # snap_payment_db.update_status() tetap mengizinkan transisi
        # CREATED->PAID kalau webhook Faspay TETAP datang nanti), booking
        # tetap menunggu_verifikasi (slot TIDAK dilepas) -- rekonsiliasi
        # (webhook terlambat ATAU kedaluwarsa otomatis 15 menit, lihat
        # booking_db.py::batalkan_booking_gateway_kedaluwarsa(), yang
        # SEKARANG mengecualikan baris ambigu seperti ini) yang menentukan
        # nasib akhirnya, BUKAN ditebak gagal di sini.
        #
        # REVISI (audit payment gateway lanjutan, Temuan #1): sebelumnya
        # exception ini di-raise ulang -- caller (public_buat_booking())
        # mengubahnya jadi HTTP 502 generik yang MEMBUANG payment_reference
        # booking ini sama sekali, padahal baris SNAP (row, status CREATED)
        # DAN booking sudah tersimpan. Customer kehilangan satu-satunya
        # pegangan untuk "melanjutkan" transaksi yang sama (tidak ada VA/QR
        # untuk ditampilkan, TAPI payment_reference tetap valid untuk
        # polling snap-status/cek-ulang & untuk Faspay mencocokkan webhook
        # yang mungkin tetap datang) -- SEKARANG dikembalikan 200 dengan
        # bentuk SAMA seperti checkout sukses (va_number/qr_* kosong,
        # frontend SUDAH menangani field kosong ini apa adanya, lihat
        # book_public.js::isiKontenSnapWaiting()/booking.js render QRIS
        # Booking Mandiri -- TIDAK ADA perubahan UI) -- SATU-SATUNYA cara
        # ini "dilanjutkan pakai payment_reference yang sama" TANPA
        # membuat transaksi/booking baru.
        booking["payment_reference"] = row["payment_reference"]
        booking["channel"] = channel
        booking["va_number"] = None
        booking["channel_code"] = None
        booking["va_bank_label"] = None
        booking["ewallet_label"] = None
        booking["qr_url"] = None
        booking["qr_content"] = None
        booking["ewallet_deeplink_url"] = None
        booking["expired_at"] = None
        booking["gateway_detik_tersisa"] = booking_db._gateway_detik_tersisa(row["created_at"])
        booking["gateway_channel"] = channel
        return booking
    except gateway_client_base.GatewayError:
        snap_payment_db.update_status(row["id"], "FAILED", sumber="create_gagal")
        booking_db.batalkan_booking(booking["id"])
        raise

    transaksi_setelah = snap_payment_db.catat_hasil_create_transaction(
        row["id"], provider_transaction_id=hasil.get("provider_transaction_id"),
        va_number=hasil.get("va_number"), qr_content=hasil.get("qr_content"), qr_url=hasil.get("qr_url"),
        ewallet_deeplink_url=hasil.get("ewallet_deeplink_url"),
        expired_at=hasil.get("expired_at"), provider_response=hasil.get("provider_response"), status="PENDING",
        # QRIS: simpan penyedia yang BENAR-BENAR terbit (bisa beda dari yang dipilih kalau pindah otomatis)
        channel_code=hasil.get("channel_code") if channel == "qris" else None,
    )
    booking["payment_reference"] = row["payment_reference"]
    booking["channel"] = channel
    booking["va_number"] = hasil.get("va_number")
    # REVISI tampilan (diminta Owner): channel_code disertakan APA ADANYA
    # supaya frontend bisa memetakan ke nama bank lengkap sendiri (bukan
    # label teknis "va_bank_label" di bawah yang masih mengandung
    # "(Dynamic)" -- TETAP dikirim untuk kompatibilitas mundur, tapi
    # book_public.js/billing.js SEKARANG memakai channel_code + peta
    # lokalnya sendiri, lihat ui.js::bankNamaLengkap()).
    booking["channel_code"] = hasil.get("channel_code")
    booking["va_bank_label"] = snap_advance_db.VA_CHANNEL_CODE_LABEL.get(hasil.get("channel_code"))
    # FITUR BARU E-Wallet via Direct Debit: pola SAMA PERSIS va_bank_label
    # di atas, label lengkap channel E-Wallet (ShopeePay/DANA/OVO) yang
    # BENAR-BENAR dipakai transaksi ini.
    booking["ewallet_label"] = snap_advance_db.DIRECT_DEBIT_EWALLET_LABEL.get(hasil.get("channel_code"))
    booking["qr_url"] = hasil.get("qr_url")
    booking["qr_content"] = hasil.get("qr_content")
    booking["ewallet_deeplink_url"] = hasil.get("ewallet_deeplink_url")
    booking["expired_at"] = hasil.get("expired_at")
    # PERMINTAAN OWNER: countdown 15 menit TAMPILAN, dihitung dari waktu
    # transaksi INI dibuat (created_at) -- lihat booking_db.py::
    # _gateway_detik_tersisa() untuk alasan kenapa durasi (bukan timestamp
    # mentah) yang dikirim ke frontend.
    booking["gateway_detik_tersisa"] = booking_db._gateway_detik_tersisa(transaksi_setelah["created_at"])
    # FITUR Notifikasi WhatsApp Otomatis Booking (BUGFIX laporan Owner:
    # booking metode Payment Gateway TIDAK PERNAH dapat WA apa pun saat
    # dibuat, beda dari metode "qris" statis yang langsung dapat
    # reminder_qris di booking_db.py::buat_booking() -- SENGAJA begitu
    # sebelumnya karena checkout VA/QRIS baru selesai DI SINI, setelah
    # buat_booking() return, jadi tidak bisa ditempel di sana). Ditempel
    # di SATU titik ini (BUKAN di buat_booking()) supaya berlaku untuk
    # kedua pemanggil (public_buat_booking() DAN buat_booking_mandiri(),
    # lihat docstring fungsi ini) sekaligus, dan supaya `channel`
    # (`booking["gateway_channel"]`, dipakai gerbang is_qris Booking
    # Mandiri di atas) sudah pasti benar-benar terisi -- checkout BARU
    # saja sukses tepat sebelum baris ini. "best effort", TIDAK PERNAH
    # menggagalkan respons booking/checkout utamanya (lihat
    # _kirim_notifikasi_wa_booking(), sudah membungkus diri sendiri
    # try/except).
    booking["gateway_channel"] = channel
    booking_db._jalankan_di_belakang(booking_db._kirim_notifikasi_wa_booking, booking, "reminder_gateway")
    return booking


@public_router.get("/gateway-status/{order_id}")
def public_gateway_status(order_id: str, tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    """Endpoint READ-ONLY untuk wizard booking publik POLL status
    pembayaran (lihat book_public.js) -- TIDAK PERNAH mengubah status apa
    pun, murni membaca. Status pembayaran booking HANYA berubah lewat
    booking_gateway_webhook.py (notifikasi resmi provider tervalidasi
    signature), TIDAK PERNAH dari endpoint ini/klik customer. Payload
    SENGAJA minim (status + info tampilan dasar saja, TANPA data sensitif
    toko) karena endpoint ini publik tanpa login."""
    transaksi = booking_gateway_db.get_transaksi_by_order_id(order_id)
    if transaksi is None or transaksi["tenant_id"] != tenant_id:
        raise HTTPException(status_code=404, detail="Transaksi tidak ditemukan.")
    return {
        "status_pembayaran": transaksi["status_pembayaran"],
        "channel_pembayaran": transaksi["channel_pembayaran"],
        "nominal": transaksi["nominal"],
    }


@public_router.get("/snap-status/{payment_reference}")
def public_snap_status(payment_reference: str, tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    """Endpoint READ-ONLY setara public_gateway_status() di atas, TAPI
    untuk checkout Faspay SNAP Advance (booking_gateway_db tidak pernah
    tahu transaksi ini -- SNAP tersimpan di snap_payment_transactions,
    lihat catatan public_buat_booking()). Status HANYA berubah lewat
    snap_webhook.py (notifikasi resmi Faspay tervalidasi signature), TIDAK
    PERNAH dari endpoint ini."""
    transaksi = snap_payment_db.get_transaksi_by_reference(payment_reference)
    if transaksi is None or transaksi["tenant_id"] != tenant_id:
        raise HTTPException(status_code=404, detail="Transaksi tidak ditemukan.")
    # PERMINTAAN OWNER (lihat booking_db.py::batalkan_booking_gateway_kedaluwarsa()):
    # titik pemicu ketiga -- endpoint ini SUDAH di-poll otomatis tiap 3
    # detik SELAMA tab customer masih terbuka, jadi cukup ditempeli di sini
    # (scoped SATU payment_reference ini saja) -- TIDAK perlu endpoint/aksi
    # terpisah saat countdown di layar habis.
    booking_db.batalkan_booking_gateway_kedaluwarsa(payment_reference=payment_reference)
    transaksi = snap_payment_db.get_transaksi_by_reference(payment_reference)
    return {
        "status": transaksi["status"],
        "channel": transaksi["channel"],
        "amount": transaksi["amount"],
        "va_number": transaksi["va_number"],
        # Fitur multi-bank VA: channel_code = bank yang BENAR-BENAR dipakai
        # transaksi ini (tersimpan, BUKAN dibaca ulang dari config Super
        # Admin yang bisa saja sudah berubah) -- REVISI tampilan: frontend
        # sekarang memetakan sendiri ke nama lengkap (ui.js::bankNamaLengkap()),
        # va_bank_label (masih mengandung "(Dynamic)") TETAP dikirim untuk
        # kompatibilitas mundur saja.
        "channel_code": transaksi["channel_code"],
        "va_bank_label": snap_advance_db.VA_CHANNEL_CODE_LABEL.get(transaksi["channel_code"]),
        "ewallet_label": snap_advance_db.DIRECT_DEBIT_EWALLET_LABEL.get(transaksi["channel_code"]),
        "qr_url": transaksi["qr_url"],
        "qr_content": transaksi["qr_content"],
        "ewallet_deeplink_url": transaksi["ewallet_deeplink_url"],
        "expired_at": transaksi["expired_at"],
        "gateway_detik_tersisa": booking_db._gateway_detik_tersisa(transaksi["created_at"]),
    }


@public_router.post("/snap-cek-ulang/{payment_reference}")
def public_snap_cek_ulang(payment_reference: str, request: Request,
                           tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    """Tombol customer "Saya Sudah Bayar" (halaman booking publik, saat
    countdown VA/QRIS berjalan) -- TRIGGER pengecekan status KE PROVIDER,
    FUNGSI PERSIS SAMA dengan tombol admin "Cek Ulang ke Provider"
    (cek_ulang_transaksi_snap() di atas, lihat snap_webhook.py::
    rekonsiliasi_manual()) -- HANYA beda cara menemukan baris transaksi
    (payment_reference publik yang sudah dipegang customer sejak booking
    dibuat, sama seperti dipakai public_snap_status() di atas, BUKAN
    transaksi_id+login staff). Sumber kebenaran status TETAP provider
    (Faspay) -- endpoint ini TIDAK PERNAH menandai transaksi berhasil
    sendiri, murni memicu query ulang lalu menerapkan hasilnya lewat
    terapkan_status_transaksi() (jalur SAMA PERSIS webhook resmi).

    BUGFIX (audit "susuri menyeluruh" -- "tidak ada rate limit di endpoint
    publik booking/cek-status"): endpoint ini memicu PANGGILAN KELUAR ke
    Faspay setiap dipanggil -- dibatasi per payment_reference (1x/5 detik,
    cukup untuk klik ulang wajar TANPA membiarkan satu transaksi memicu
    panggilan Faspay bertubi-tubi) DAN per IP (30x/10 menit, jaring
    pengaman kedua kalau satu pengunjung mencoba banyak payment_reference
    berbeda)."""
    if not rate_limit_db.cek_dan_catat("snap_cek_ulang_ref", payment_reference, 1, 5):
        raise HTTPException(status_code=429, detail="Mohon tunggu beberapa detik sebelum memeriksa ulang lagi.")
    if not rate_limit_db.cek_dan_catat("snap_cek_ulang_ip", rate_limit_db.ambil_ip_client(request), 30, 600):
        raise HTTPException(status_code=429, detail="Terlalu banyak percobaan. Coba lagi beberapa menit lagi.")
    transaksi = snap_payment_db.get_transaksi_by_reference(payment_reference)
    if transaksi is None or transaksi["tenant_id"] != tenant_id:
        raise HTTPException(status_code=404, detail="Transaksi tidak ditemukan.")
    # PERMINTAAN OWNER: kalau sudah lewat 15 menit, KITA tidak lagi
    # menghormati transaksi ini -- dibatalkan di sini SEBELUM repot
    # menghubungi Faspay sama sekali (hemat satu panggilan API eksternal).
    if booking_db.batalkan_booking_gateway_kedaluwarsa(payment_reference=payment_reference):
        transaksi = snap_payment_db.get_transaksi_by_reference(payment_reference)
        return {
            "status": transaksi["status"], "channel": transaksi["channel"], "amount": transaksi["amount"],
            "va_number": transaksi["va_number"], "channel_code": transaksi["channel_code"],
            "va_bank_label": snap_advance_db.VA_CHANNEL_CODE_LABEL.get(transaksi["channel_code"]),
            "ewallet_label": snap_advance_db.DIRECT_DEBIT_EWALLET_LABEL.get(transaksi["channel_code"]),
            "qr_url": transaksi["qr_url"], "qr_content": transaksi["qr_content"],
            "ewallet_deeplink_url": transaksi["ewallet_deeplink_url"],
            "expired_at": transaksi["expired_at"],
            "gateway_detik_tersisa": 0,
        }
    try:
        hasil = snap_webhook.rekonsiliasi_manual(transaksi["id"], tenant_id=tenant_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except gateway_client_base.GatewayError as e:
        raise HTTPException(status_code=502, detail=f"Gagal menghubungi Payment Gateway: {e}")
    return {
        "status": hasil["status"],
        "channel": hasil["channel"],
        "amount": hasil["amount"],
        "va_number": hasil["va_number"],
        "channel_code": hasil["channel_code"],
        "va_bank_label": snap_advance_db.VA_CHANNEL_CODE_LABEL.get(hasil["channel_code"]),
        "ewallet_label": snap_advance_db.DIRECT_DEBIT_EWALLET_LABEL.get(hasil["channel_code"]),
        "qr_url": hasil["qr_url"],
        "qr_content": hasil["qr_content"],
        "ewallet_deeplink_url": hasil["ewallet_deeplink_url"],
        "expired_at": hasil["expired_at"],
        "gateway_detik_tersisa": booking_db._gateway_detik_tersisa(hasil["created_at"]),
    }


class CekStatusBody(BaseModel):
    whatsapp: str


@public_router.post("/cek-status")
def public_cek_status(body: CekStatusBody, request: Request, tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    """FITUR "Sudah Booking?" (permintaan Owner): customer tidak sengaja
    menutup tab saat pembayaran -- masukkan nomor WA yang dipakai saat
    booking, dapat kembali status TERKINI booking TERBARU miliknya (bukan
    riwayat lengkap). `fase` yang dikembalikan -- lihat docstring lengkap
    di _bentuk_respons_cek_status() di bawah (SATU-SATUNYA tempat yang
    membentuk respons ini, dipakai BERSAMA public_cek_status_token()).

    BUGFIX (audit "susuri menyeluruh" -- "tidak ada rate limit di endpoint
    publik booking/cek-status"): endpoint ini menerima nomor WA APA PUN
    dan membalas data customer (nama, jadwal, status pembayaran) -- tanpa
    batas, bisa dipakai scraping nomor WA satu-satu. Dibatasi per IP
    (20x/10 menit, pola sama seperti public_buat_booking())."""
    if not rate_limit_db.cek_dan_catat("cek_status", rate_limit_db.ambil_ip_client(request), 20, 600):
        raise HTTPException(status_code=429, detail="Terlalu banyak percobaan. Coba lagi beberapa menit lagi.")
    booking = booking_db.cari_booking_terbaru_whatsapp(body.whatsapp, tenant_id)
    return _bentuk_respons_cek_status(booking, tenant_id)


@public_router.get("/status/{token}")
def public_cek_status_token(token: str, tenant_id: int = Depends(resolve_tenant_publik_aktif)):
    """FITUR Link Cek Status Booking Langsung (PERMINTAAN Owner): link yang
    disisipkan otomatis ke pesan WhatsApp booking (reminder QRIS/konfirmasi
    pembayaran/pembatalan -- lihat whatsapp_templates.py placeholder
    {link_status} & booking_db.py::_kirim_notifikasi_wa_booking()) --
    customer klik link, LANGSUNG lihat status booking SPESIFIK itu, TANPA
    mengetik ulang nomor WA sama sekali (beda dari public_cek_status() di
    atas, yang mencari booking TERBARU milik satu nomor WA -- token di
    sini sudah menunjuk SATU booking pasti). Respons SAMA PERSIS bentuknya
    dengan public_cek_status() (lihat _bentuk_respons_cek_status()), supaya
    frontend bisa pakai satu fungsi tampilan yang sama untuk keduanya.

    `tenant_id` (dari subdomain request, SAMA seperti endpoint publik
    lain) dicocokkan ULANG terhadap tenant pemilik booking -- token sudah
    unik per booking (index UNIQUE di kolom status_token), jadi ini
    murni lapis pertahanan kedua (kalau link kebetulan dibuka dari
    subdomain tenant lain), BUKAN syarat utama buat menemukan bookingnya."""
    booking = booking_db.get_booking_by_status_token(token)
    if booking is not None and booking["tenant_id"] != tenant_id:
        booking = None
    return _bentuk_respons_cek_status(booking, tenant_id)


def _bentuk_respons_cek_status(booking: dict | None, tenant_id: int) -> dict:
    """Dipakai BERSAMA public_cek_status() (lookup lewat nomor WA) dan
    public_cek_status_token() (lookup lewat link langsung) di atas -- SATU
    tempat yang menentukan bentuk respons & `fase`-nya supaya keduanya
    SELALU konsisten:
      - "dibatalkan": tampilkan pesan dibatalkan, tawarkan booking ulang.
      - "lewat": tanggal+jam appointment sudah lewat, tawarkan booking baru.
      - "menunggu_gateway": tampilkan ulang QR/VA + countdown (SAMA seperti
        baru booking) -- hanya kalau belum lewat GATEWAY_EXPIRE_MENIT
        (lihat batalkan_booking_gateway_kedaluwarsa() yang dipanggil di
        sini juga, titik pemicu ke-4 secara alami lewat fitur ini).
      - "menunggu_manual": metode QRIS (foto manual) belum diverifikasi
        Admin -- tampilkan ulang foto QRIS + instruksi.
      - "selesai": sudah lunas/terverifikasi (metode apa pun, TERMASUK
        cash yang memang SELALU langsung terverifikasi) -- tampilkan
        Bukti Booking."""
    if booking is None:
        return {"ditemukan": False}

    ringkas = {
        "ditemukan": True, "nomor_transaksi": booking.get("nomor_transaksi"),
        "nama_barber": booking["nama_barber"], "tanggal": booking["tanggal"], "jam_mulai": booking["jam_mulai"],
        "daftar_service": booking["daftar_service"], "total_harga": booking["total_harga"],
        "customer_nama": booking["customer_nama"],
    }

    if booking["status_booking"] == "dibatalkan":
        return {**ringkas, "fase": "dibatalkan"}

    hari_ini = booking_db._hari_ini_wib().isoformat()
    sekarang_jam = booking_db._sekarang_wib().strftime("%H:%M")
    lewat = booking["tanggal"] < hari_ini or (booking["tanggal"] == hari_ini and booking["jam_selesai"] < sekarang_jam)
    if lewat:
        return {**ringkas, "fase": "lewat"}

    if booking["metode_pembayaran"] == "gateway" and booking["status_pembayaran"] != "terverifikasi":
        booking_db.batalkan_booking_gateway_kedaluwarsa(
            tenant_id=tenant_id, barber_id=booking["barber_id"], tanggal=booking["tanggal"])
        booking = booking_db.get_booking(booking["id"])
        if booking["status_booking"] == "dibatalkan":
            return {**ringkas, "fase": "dibatalkan"}
        transaksi = snap_payment_db.get_transaksi_terkini_untuk_booking(booking["id"])
        if transaksi is not None and transaksi["status"] in (snap_payment_db.STATUS_CREATED, snap_payment_db.STATUS_PENDING):
            return {
                **ringkas, "fase": "menunggu_gateway",
                "payment_reference": transaksi["payment_reference"], "channel": transaksi["channel"],
                "channel_code": transaksi["channel_code"],
                "va_bank_label": snap_advance_db.VA_CHANNEL_CODE_LABEL.get(transaksi["channel_code"]),
                "ewallet_label": snap_advance_db.DIRECT_DEBIT_EWALLET_LABEL.get(transaksi["channel_code"]),
                "va_number": transaksi["va_number"], "qr_url": transaksi["qr_url"],
                "qr_content": transaksi["qr_content"],
                "ewallet_deeplink_url": transaksi["ewallet_deeplink_url"],
                "gateway_detik_tersisa": booking_db._gateway_detik_tersisa(transaksi["created_at"]),
            }
        # PAID -- jatuh ke "selesai" di bawah.

    if booking["metode_pembayaran"] == "qris" and booking["status_pembayaran"] != "terverifikasi":
        payment_settings = booking_db.get_payment_settings(tenant_id=tenant_id)
        return {
            **ringkas, "fase": "menunggu_manual",
            "qris_url": payment_settings["qris_url"], "qris_merchant_nama": payment_settings["qris_merchant_nama"],
            "metode_instruksi": payment_settings["metode_instruksi"].get("qris"),
        }

    return {**ringkas, "fase": "selesai"}


# =====================================================================
# ADMIN/OWNER
# =====================================================================


_TIDAK_DIBERI = object()


def _terjemahkan_transaksi_snap_ke_gateway(t: dict, booking_ringkas=_TIDAK_DIBERI) -> dict:
    """Migrasi Faspay SNAP Advance: terjemahkan SATU baris
    snap_payment_transactions ke bentuk baris booking_payment_transactions
    (Xpress v4) yang SUDAH dikenal frontend (riwayat_transaksi.js/
    booking.js TIDAK PERLU tahu ada dua tabel berbeda) -- dipakai list
    (list_transaksi_gateway()) MAUPUN detail (detail_transaksi_snap())
    supaya keduanya konsisten satu tempat.

    BUGFIX PERFORMA (audit "susuri menyeluruh" -- "N+1 query di Riwayat
    Transaksi Gateway"): `booking_ringkas` opsional -- caller yang SUDAH
    mengambil ringkasan booking lewat booking_db.get_booking_ringkas_batch()
    (list_transaksi_gateway(), banyak baris SEKALIGUS) bisa mengopernya di
    sini LANGSUNG (termasuk None kalau booking_id ini TIDAK ditemukan di
    hasil batch) supaya TIDAK fetch ulang per baris. Caller tunggal
    (detail_transaksi_snap(), satu baris saja) biarkan default (sentinel
    _TIDAK_DIBERI) -- fetch sendiri lewat get_booking() seperti sebelumnya,
    overhead-nya tidak masalah untuk satu baris."""
    if booking_ringkas is _TIDAK_DIBERI:
        booking = booking_db.get_booking(t["booking_id"]) if t["booking_id"] else None
        booking_ringkas = {
            "nomor_transaksi": booking.get("nomor_transaksi"), "customer_nama": booking.get("customer_nama"),
            "nama_barber": booking.get("nama_barber"), "daftar_service": booking.get("daftar_service"),
        } if booking else None
    status_terjemahan = booking_db._SNAP_STATUS_KE_VOCAB_GATEWAY.get(t["status"], t["status"])
    return {
        "id": t["id"], "tenant_id": t["tenant_id"], "booking_id": t["booking_id"],
        "order_id": t["payment_reference"],
        "nomor_transaksi": booking_ringkas.get("nomor_transaksi") if booking_ringkas else None,
        "customer_nama": booking_ringkas.get("customer_nama") if booking_ringkas else None,
        "barber_nama": booking_ringkas.get("nama_barber") if booking_ringkas else None,
        "layanan": booking_ringkas.get("daftar_service") if booking_ringkas else None,
        "nominal": t["amount"], "metode_pembayaran": "gateway", "channel_pembayaran": t["channel"],
        "status_pembayaran": status_terjemahan, "transaction_id_provider": t["provider_transaction_id"],
        "reference_id_provider": t["payment_reference"], "checkout_token": None, "checkout_redirect_url": None,
        "created_at": t["created_at"], "updated_at": t["updated_at"], "paid_at": t["paid_at"],
        "provider": "snap_advance",
    }


def _pastikan_booking_tenant_sama(user: dict, booking: dict | None):
    """FONDASI Multi-Tenant Phase 1: fetch-then-authorize -- `bookings` sudah
    punya kolom tenant_id langsung (lihat tenant_migrasi.py), get_booking()
    sendiri sudah otomatis menyertakannya lewat SELECT bk.*."""
    if booking is None or booking.get("tenant_id") != user.get("tenant_id"):
        raise HTTPException(status_code=404, detail="Booking tidak ditemukan.")


def _pastikan_closed_slot_tenant_sama(user: dict, closed_slot: dict | None):
    if closed_slot is None or closed_slot.get("tenant_id") != user.get("tenant_id"):
        raise HTTPException(status_code=404, detail="Data closed slot tidak ditemukan.")


def _pastikan_toko_libur_tenant_sama(user: dict, toko_libur: dict | None):
    if toko_libur is None or toko_libur.get("tenant_id") != user.get("tenant_id"):
        raise HTTPException(status_code=404, detail="Data libur toko tidak ditemukan.")


@router.get("")
def list_booking(tahun: int = None, bulan: int = None, barber_id: int = None,
                  status_booking: str = None, limit: int = None,
                  user: dict = Depends(require_menu_read("booking"))):
    """Dipakai Booking List & Calendar (Calendar cukup mengelompokkan hasil
    yang sama per tanggal di frontend, tidak perlu endpoint terpisah).
    `limit` opsional (FITUR Muat Bertahap Booking List, PERMINTAAN Owner):
    lihat catatan lengkap di booking_db.py::get_booking_list()."""
    return booking_db.get_booking_list(barber_id=barber_id, tahun=tahun, bulan=bulan,
                                        status_booking=status_booking, tenant_id=user["tenant_id"],
                                        limit=limit)


# =============================================================================
# FITUR Booking Mandiri (PERMINTAAN Owner): kasir mencatat customer WALK-IN
# langsung dari menu Booking (tab "Booking Mandiri", lihat pages/booking.js)
# -- BUKAN wizard publik customer, SELALU staff yang sudah login (sama akses
# dengan tab Booking List: izin_booking_mandiri). Tiga endpoint:
# /mandiri/pengaturan (shell form: barber/service/metode aktif + kalender,
# cache "sekali per sesi" pola pos.js), /mandiri/slot (ketersediaan jam per
# Barber+tanggal, SELALU fresh TIDAK di-cache), /mandiri (POST, buat booking).
# =============================================================================
@router.get("/mandiri/pengaturan")
def ambil_pengaturan_booking_mandiri(user: dict = Depends(require_permission("izin_booking_mandiri"))):
    tenant_id = user["tenant_id"]
    semua_settings = db.get_all_settings(tenant_id=tenant_id)
    booking_settings = booking_db.get_booking_settings(tenant_id=tenant_id, semua_settings=semua_settings)
    payment_settings = booking_db.get_payment_settings(tenant_id=tenant_id, semua_settings=semua_settings)
    hari_ini = _hari_ini_wib()
    batas = hari_ini + timedelta(days=booking_settings["maksimal_hari_kedepan"])
    toko_libur_tanggal = [
        tl["tanggal"] for tl in booking_db.get_toko_libur_list(tenant_id=tenant_id)
        if hari_ini.isoformat() <= tl["tanggal"] <= batas.isoformat()
    ]
    barbers = sorted(db.get_barbers(hanya_aktif=True, tenant_id=tenant_id), key=lambda b: (b.get("urutan") or 0, b["nama"]))
    services = sorted(db.get_services(hanya_aktif=True, tenant_id=tenant_id), key=lambda s: (s.get("urutan") or 0, s["nama"]))
    return {
        **booking_settings, **payment_settings,
        "barbers": [{"id": b["id"], "nama": b["nama"]} for b in barbers],
        "services": [
            {"id": s["id"], "nama": s["nama"], "harga": s["harga"], "durasi_menit": s.get("durasi_menit") or 60}
            for s in services
        ],
        "snap_gateway_enabled": payment_provider_client.is_enabled(),
        "snap_channel_aktif": payment_provider_client.channel_aktif() if payment_provider_client.is_enabled() else [],
        "snap_va_bank_aktif": payment_provider_client.va_bank_aktif(),
        "snap_direct_debit_ewallet_aktif": payment_provider_client.direct_debit_ewallet_aktif(),
        "toko_libur_tanggal": toko_libur_tanggal,
    }


@router.get("/mandiri/slot")
def ambil_slot_booking_mandiri(barber_id: int, tanggal: str, service_ids: str = None,
                                user: dict = Depends(require_permission("izin_booking_mandiri"))):
    """Mirror public_slot() -- logika SAMA PERSIS (booking_db.hitung_slot()),
    hanya lewat sesi staff yang sudah login (tenant_id dari akun, BUKAN
    slug). PERMINTAAN Owner: endpoint ini SELALU dipanggil fresh begitu
    kasir ganti Barber/tanggal di tab Booking Mandiri, TIDAK PERNAH
    di-cache (beda dari shell form di /mandiri/pengaturan di atas)."""
    try:
        return booking_db.hitung_slot(barber_id, tanggal, _parse_service_ids(service_ids), tenant_id=user["tenant_id"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/mandiri/libur")
def ambil_libur_booking_mandiri(barber_id: int, tahun: int, bulan: int,
                                 user: dict = Depends(require_permission("izin_booking_mandiri"))):
    """PERMINTAAN Owner: kalender Booking Mandiri harus menonaktifkan
    tanggal Barber Holiday (bukan cuma kasih pesan belakangan di langkah
    jam seperti sebelumnya). `tanggal_libur` sudah gabungan absensi_libur
    manual + pola Libur Mingguan (lihat database.get_libur_list(), yang
    otomatis memanggil _pastikan_libur_mingguan_sebelum_hitung() dulu) --
    SATU sumber kebenaran yang sama dipakai booking_db.is_barber_libur().
    `cuti`: status cuti PANJANG (barbers.status_booking == "cuti") ->
    SEMUA tanggal diblok, frontend tinggal cek flag ini dulu.

    BUGFIX KEAMANAN (audit "susuri menyeluruh" -- "/mandiri/libur bocor
    status cuti lintas tenant"): SEBELUMNYA booking_db.is_barber_cuti()
    dipanggil langsung dengan barber_id APA ADANYA, TANPA verifikasi
    kepemilikan tenant (BEDA dari tanggal_libur di bawah, yang SUDAH aman
    karena get_libur_list() sendiri memfilter tenant_id) -- staff Tenant A
    bisa menebak barber_id milik Tenant B dan mengetahui status cuti
    panjangnya. _pastikan_barber_tenant_sama() (sudah dipakai 5 endpoint
    lain di file ini) ditambahkan di sini juga."""
    _pastikan_barber_tenant_sama(user, barber_id)
    tanggal_libur = [
        row["tanggal"] for row in db.get_libur_list(barber_id=barber_id, tahun=tahun, bulan=bulan, tenant_id=user["tenant_id"])
    ]
    return {"cuti": booking_db.is_barber_cuti(barber_id), "tanggal_libur": tanggal_libur}


class BookingMandiriBody(BaseModel):
    barber_id: int
    tanggal: str
    jam_mulai: str
    service_ids: list[int]
    customer_nama: str
    customer_whatsapp: str | None = None
    metode_pembayaran: str
    channel: str | None = None
    bank_code: str | None = None
    catatan: str | None = None


@router.post("/mandiri")
def buat_booking_mandiri(body: BookingMandiriBody, user: dict = Depends(require_permission("izin_booking_mandiri"))):
    """Nama WAJIB, WhatsApp OPSIONAL (lihat booking_db.buat_booking()
    param `sumber="kasir_mandiri"`). `metode_pembayaran` boleh "bayar_nanti"
    (baru) ATAU salah satu metode aktif Superadmin (qris/gateway/cash) --
    validasi channel/bank_code utk "gateway" SAMA PERSIS public_buat_booking()
    di atas. "gateway" langsung buat transaksi SUNGGUHAN (VA/QRIS) begitu
    booking tersimpan, lewat _checkout_gateway_booking() (SATU implementasi
    yang sama dipakai booking publik, lihat docstring-nya)."""
    tenant_id = user["tenant_id"]
    if body.metode_pembayaran == "gateway":
        if not payment_provider_client.is_enabled():
            raise HTTPException(status_code=503, detail="Payment Gateway belum aktif -- silakan pilih metode pembayaran lain.")
        if body.channel not in payment_provider_client.channel_aktif():
            raise HTTPException(status_code=422, detail="Channel pembayaran tidak tersedia -- silakan pilih channel lain.")
        if body.channel == "va" and body.bank_code not in payment_provider_client.va_bank_aktif():
            raise HTTPException(status_code=422, detail="Bank VA tidak tersedia -- silakan pilih bank lain.")
        if body.channel == "direct_debit" and body.bank_code not in payment_provider_client.direct_debit_ewallet_aktif():
            raise HTTPException(status_code=422, detail="Channel E-Wallet tidak tersedia -- silakan pilih channel lain.")
        if body.channel == "qris" and not (body.customer_whatsapp or "").strip():
            raise HTTPException(status_code=422, detail="Nomor WhatsApp wajib diisi untuk pembayaran QRIS.")
    try:
        billing_limits.pastikan_boleh_tambah_booking(tenant_id)
        booking = booking_db.buat_booking(
            barber_id=body.barber_id, tanggal=body.tanggal, jam_mulai=body.jam_mulai,
            service_ids=body.service_ids, customer_nama=body.customer_nama,
            customer_whatsapp=body.customer_whatsapp or "", metode_pembayaran=body.metode_pembayaran,
            catatan=body.catatan, tenant_id=tenant_id, sumber="kasir_mandiri",
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    if body.metode_pembayaran != "gateway":
        return booking
    try:
        return _checkout_gateway_booking(booking, body.channel, body.bank_code, tenant_id)
    except gateway_client_base.GatewayError as e:
        raise HTTPException(status_code=502, detail=f"Gagal membuat transaksi pembayaran: {e}")


@router.get("/transactions")
def list_transaksi_gateway(
    tanggal_mulai: str = None, tanggal_selesai: str = None,
    status_pembayaran: str = None, metode_pembayaran: str = None,
    user: dict = Depends(require_menu_read("riwayat_transaksi")),
):
    """Riwayat Transaksi Tenant (Implementasi Payment Gateway & Riwayat
    Transaksi Multi-Tenant) -- SELALU di-scope tenant_id dari akun login,
    TIDAK PERNAH menerima tenant_id dari parameter request (lihat
    booking_gateway_db.py::list_transaksi() untuk alasan lengkap isolasi
    multi-tenant)."""
    hasil_xpress = booking_gateway_db.list_transaksi(
        tenant_id=user["tenant_id"], tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
        status_pembayaran=status_pembayaran, metode_pembayaran=metode_pembayaran,
    )
    for t in hasil_xpress:
        t["provider"] = "xpress"
    # Migrasi Faspay SNAP Advance: gabung dengan transaksi SNAP (tabel
    # TERPISAH, snap_payment_transactions) supaya Riwayat Transaksi tetap
    # menampilkan SATU daftar utuh pasca migrasi checkout gateway ke SNAP --
    # diterjemahkan ke bentuk baris booking_payment_transactions yang SUDAH
    # dikenal frontend (riwayat_transaksi.js TIDAK PERLU berubah untuk
    # list ini, lihat catatan modul). metode_pembayaran/status_pembayaran
    # difilter di sini (bukan di query) karena datang dari sumber berbeda.
    if metode_pembayaran is None or metode_pembayaran == "gateway":
        daftar_snap = snap_payment_db.list_transaksi(user["tenant_id"], transaction_type=snap_payment_db.TRANSACTION_TYPE_BOOKING)
        # BUGFIX PERFORMA -- lihat docstring booking_db.get_booking_ringkas_batch()
        # dan _terjemahkan_transaksi_snap_ke_gateway() di atas: SATU batch
        # untuk SEMUA baris, bukan satu get_booking() per baris.
        ringkas_batch = booking_db.get_booking_ringkas_batch([t["booking_id"] for t in daftar_snap])
        for t in daftar_snap:
            baris = _terjemahkan_transaksi_snap_ke_gateway(t, ringkas_batch.get(t["booking_id"]))
            if status_pembayaran is not None and baris["status_pembayaran"] != status_pembayaran:
                continue
            if tanggal_mulai is not None and baris["created_at"] < tanggal_mulai:
                continue
            if tanggal_selesai is not None and baris["created_at"] > tanggal_selesai:
                continue
            hasil_xpress.append(baris)
    hasil_xpress.sort(key=lambda t: t["created_at"], reverse=True)
    return hasil_xpress


@router.get("/transactions/{transaksi_id}")
def detail_transaksi_gateway(transaksi_id: int, user: dict = Depends(require_menu_read("riwayat_transaksi"))):
    transaksi = booking_gateway_db.get_transaksi(transaksi_id, tenant_id=user["tenant_id"])
    if transaksi is None:
        raise HTTPException(status_code=404, detail="Transaksi tidak ditemukan.")
    transaksi["status_log"] = booking_gateway_db.list_status_log(transaksi_id)
    return transaksi


@router.post("/transactions/{transaksi_id}/cek-ulang")
def cek_ulang_transaksi_gateway(transaksi_id: int, user: dict = Depends(require_permission("izin_riwayat_transaksi"))):
    """AUDIT (Implementasi Payment Gateway & Riwayat Transaksi Multi-Tenant --
    perbaikan pasca-audit kesiapan): jalur RESMI untuk transaksi yang macet
    karena webhook TIDAK PERNAH sampai sama sekali (bukan telat/duplikat --
    itu sudah ditangani otomatis). TIDAK PERNAH menerima klaim status dari
    staff -- endpoint ini murni memicu server memanggil ULANG API provider
    (Server Key sendiri) lalu menerapkan hasilnya lewat jalur yang SAMA
    PERSIS dengan webhook resmi (lihat booking_gateway_webhook.py::
    rekonsiliasi_manual()), TERMASUK guard urutan status yang sama."""
    try:
        return booking_gateway_webhook.rekonsiliasi_manual(transaksi_id, tenant_id=user["tenant_id"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except gateway_client_base.GatewayError as e:
        raise HTTPException(status_code=502, detail=f"Gagal menghubungi Payment Gateway: {e}")


@router.get("/transactions/snap/{transaksi_id}")
def detail_transaksi_snap(transaksi_id: int, user: dict = Depends(require_menu_read("riwayat_transaksi"))):
    """Padanan detail_transaksi_gateway() di atas TAPI untuk transaksi
    Faspay SNAP Advance (tabel TERPISAH snap_payment_transactions) --
    lihat catatan modul soal migrasi checkout gateway ke SNAP."""
    transaksi = snap_payment_db.get_transaksi(transaksi_id, tenant_id=user["tenant_id"])
    if transaksi is None:
        raise HTTPException(status_code=404, detail="Transaksi tidak ditemukan.")
    baris = _terjemahkan_transaksi_snap_ke_gateway(transaksi)
    baris["status_log"] = [
        {**log, "status_lama": booking_db._SNAP_STATUS_KE_VOCAB_GATEWAY.get(log["status_lama"], log["status_lama"]),
         "status_baru": booking_db._SNAP_STATUS_KE_VOCAB_GATEWAY.get(log["status_baru"], log["status_baru"])}
        for log in snap_payment_db.list_status_log(transaksi_id)
    ]
    return baris


@router.post("/transactions/snap/{transaksi_id}/cek-ulang")
def cek_ulang_transaksi_snap(transaksi_id: int, user: dict = Depends(require_permission("izin_riwayat_transaksi"))):
    """Padanan cek_ulang_transaksi_gateway() di atas TAPI untuk transaksi
    Faspay SNAP Advance -- lihat snap_webhook.py::rekonsiliasi_manual().
    Hasilnya diterjemahkan SAMA seperti detail_transaksi_snap() di atas
    supaya modal detail di frontend (dibuka ulang dengan hasil ini
    langsung, lihat riwayat_transaksi.js/booking.js) tetap konsisten
    bentuknya -- status_log TIDAK ikut disertakan di sini, pola SAMA
    PERSIS booking_gateway_webhook.rekonsiliasi_manual() (perilaku lawas,
    bukan regresi baru)."""
    try:
        return _terjemahkan_transaksi_snap_ke_gateway(snap_webhook.rekonsiliasi_manual(transaksi_id, tenant_id=user["tenant_id"]))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except gateway_client_base.GatewayError as e:
        raise HTTPException(status_code=502, detail=f"Gagal menghubungi Payment Gateway: {e}")


@router.get("/belum-dikonfirmasi")
def jumlah_belum_dikonfirmasi(user: dict = Depends(require_menu_read("booking"))):
    """REVISI: Notifikasi Booking Baru -- di-poll berkala oleh frontend
    (nav.js) untuk badge menu Booking + pemicu notifikasi suara. Ringan
    (SATU angka COUNT(*), bukan daftar booking) supaya aman dipanggil
    tiap beberapa detik tanpa membebani server."""
    return {"jumlah": booking_db.hitung_booking_belum_dikonfirmasi(tenant_id=user["tenant_id"])}


@router.post("/{booking_id}/verifikasi")
def verifikasi_booking(booking_id: int, user: dict = Depends(require_permission("izin_booking_list"))):
    booking = booking_db.get_booking(booking_id)
    _pastikan_booking_tenant_sama(user, booking)
    # Implementasi Payment Gateway & Riwayat Transaksi Multi-Tenant: booking
    # metode "gateway" TIDAK BOLEH diverifikasi manual oleh staff -- status
    # pembayarannya HANYA boleh berubah lewat webhook resmi provider
    # (booking_gateway_webhook.py), SAMA SEKALI TIDAK PERNAH dari klik siapa
    # pun (customer MAUPUN staff) supaya tidak ada celah "tandai lunas"
    # tanpa pembayaran nyata.
    if booking["metode_pembayaran"] == "gateway":
        raise HTTPException(
            status_code=422,
            detail="Booking Payment Gateway tidak bisa diverifikasi manual -- status hanya berubah otomatis begitu pembayaran terkonfirmasi dari provider.",
        )
    try:
        booking_db.verifikasi_pembayaran(booking_id, oleh=user.get("username"))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return booking_db.get_booking(booking_id)


@router.post("/{booking_id}/terima")
def terima_booking(booking_id: int, user: dict = Depends(require_permission("izin_booking_list"))):
    """FITUR Pembayaran Manual QRIS Tenant + Notifikasi WhatsApp: "Verifikasi
    Booking" -- INDEPENDEN dari endpoint verifikasi_booking() di atas
    ("Payment Diterima"), lihat booking_db.terima_booking() untuk penjelasan
    lengkap. Metode "gateway" TIDAK relevan untuk aksi manual ini (checkout
    & pembayaran 100% otomatis lewat Faspay, admin tidak pernah perlu
    "menerima" booking metode ini) -- guard SAMA seperti endpoint di atas."""
    booking = booking_db.get_booking(booking_id)
    _pastikan_booking_tenant_sama(user, booking)
    if booking["metode_pembayaran"] == "gateway":
        raise HTTPException(
            status_code=422,
            detail="Booking Payment Gateway tidak perlu diverifikasi manual -- checkout & pembayaran berjalan otomatis lewat Faspay.",
        )
    try:
        booking_db.terima_booking(booking_id, oleh=user.get("username"))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return booking_db.get_booking(booking_id)


class RescheduleBody(BaseModel):
    barber_id: int | None = None
    tanggal: str | None = None
    jam_mulai: str | None = None
    service_ids: list[int] | None = None


@router.post("/{booking_id}/reschedule")
def reschedule_booking(booking_id: int, body: RescheduleBody, user: dict = Depends(require_permission("izin_booking_list"))):
    """Item #3 spek Booking: admin ubah tanggal/jam/barber/service booking
    yang sudah terverifikasi -- lihat booking_db.reschedule_booking().
    Metode "gateway" ditolak di sini juga (lapis pertama, SAMA seperti
    verifikasi_booking()/terima_booking() di atas) -- payment gateway TIDAK
    BOLEH disentuh."""
    booking = booking_db.get_booking(booking_id)
    _pastikan_booking_tenant_sama(user, booking)
    if booking["metode_pembayaran"] == "gateway":
        raise HTTPException(
            status_code=422,
            detail="Booking Payment Gateway tidak bisa dijadwal ulang -- payment gateway tidak boleh diubah manual.",
        )
    try:
        return booking_db.reschedule_booking(
            booking_id, tenant_id=user["tenant_id"], barber_id=body.barber_id, tanggal=body.tanggal,
            jam_mulai=body.jam_mulai, service_ids=body.service_ids,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/{booking_id}/batalkan")
def batalkan_booking(booking_id: int, user: dict = Depends(require_permission("izin_booking_list"))):
    _pastikan_booking_tenant_sama(user, booking_db.get_booking(booking_id))
    try:
        booking_db.batalkan_booking(booking_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return booking_db.get_booking(booking_id)


@router.post("/{booking_id}/tandai-dilihat")
def tandai_booking_dilihat(booking_id: int, user: dict = Depends(require_permission("izin_booking_list"))):
    """FITUR Unread Row Highlight (List Booking Owner/Admin, lihat
    booking_db.tandai_booking_dilihat()): dipanggil pages/booking.js begitu
    staff klik tombol aksi apa pun (Verifikasi/Batalkan/Reschedule) ATAU
    klik barisnya langsung (khusus booking metode gateway, lihat
    bookingTable() di frontend). TIDAK memvalidasi status_booking/metode
    apa pun -- murni penanda "sudah dilihat", aman dipanggil untuk booking
    status apa pun, berkali-kali."""
    _pastikan_booking_tenant_sama(user, booking_db.get_booking(booking_id))
    return booking_db.tandai_booking_dilihat(booking_id)


@router.post("/{booking_id}/matikan-notifikasi-suara")
def matikan_notifikasi_suara(booking_id: int, user: dict = Depends(require_permission("izin_booking_list"))):
    """FITUR Matikan Notifikasi Suara per-Booking (PERMINTAAN Owner, lihat
    booking_db.matikan_notifikasi_suara_booking()): dipanggil pages/
    booking.js begitu staff klik "No. Transaksi" booking yang masih
    menunggu verifikasi -- booking ini berhenti ikut dihitung di badge/
    chime booking_notif.js (lihat booking_db.hitung_booking_belum_
    dikonfirmasi()), permanen & berlaku untuk semua staff/device."""
    _pastikan_booking_tenant_sama(user, booking_db.get_booking(booking_id))
    return booking_db.matikan_notifikasi_suara_booking(booking_id)


class ClosedSlotBody(BaseModel):
    barber_id: int
    tanggal: str
    jam_mulai: str
    jam_selesai: str
    keterangan: str | None = None


@router.get("/closed-slot")
def list_closed_slot(barber_id: int = None, tahun: int = None, bulan: int = None,
                      user: dict = Depends(require_menu_read("booking"))):
    return booking_db.get_closed_slot_list(barber_id=barber_id, tahun=tahun, bulan=bulan,
                                            tenant_id=user["tenant_id"])


@router.post("/closed-slot")
def tambah_closed_slot(body: ClosedSlotBody, user: dict = Depends(require_permission("izin_booking_closed_slot"))):
    try:
        new_id = booking_db.tambah_closed_slot(
            body.barber_id, body.tanggal, body.jam_mulai, body.jam_selesai, body.keterangan,
            tenant_id=user["tenant_id"],
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"id": new_id}


@router.delete("/closed-slot/{closed_slot_id}")
def hapus_closed_slot(closed_slot_id: int, user: dict = Depends(require_permission("izin_booking_closed_slot"))):
    _pastikan_closed_slot_tenant_sama(user, booking_db.get_closed_slot(closed_slot_id))
    booking_db.hapus_closed_slot(closed_slot_id)
    return {"ok": True}


@router.delete("/closed-slot")
def hapus_semua_closed_slot(tahun: int = None, bulan: int = None,
                             user: dict = Depends(require_permission("izin_booking_closed_slot"))):
    """Tombol "Hapus Semua" di tab Closed Slot (pages/booking.js::
    renderClosedSlot()) -- lingkup SAMA PERSIS dengan filter GET /closed-slot
    yang sedang ditampilkan (bulan berjalan), BUKAN seluruh riwayat
    sepanjang masa, lihat docstring booking_db.py::hapus_semua_closed_slot()."""
    jumlah = booking_db.hapus_semua_closed_slot(user["tenant_id"], tahun=tahun, bulan=bulan)
    return {"ok": True, "jumlah_terhapus": jumlah}


class BookingSettingsBody(BaseModel):
    jam_buka: str | None = None
    jam_tutup: str | None = None
    interval_menit: int | None = None
    maksimal_hari_kedepan: int | None = None
    hari_operasional: list[str] | None = None
    pesan_penutup: str | None = None
    pesan_nama_kosong: str | None = None
    pesan_whatsapp_invalid: str | None = None


@router.get("/pengaturan")
def ambil_booking_settings(user: dict = Depends(require_menu_read("booking"))):
    return booking_db.get_booking_settings(tenant_id=user["tenant_id"])


@router.put("/pengaturan")
def simpan_booking_settings(body: BookingSettingsBody, user: dict = Depends(require_permission("izin_booking_operating_hours"))):
    try:
        booking_db.update_booking_settings(**body.model_dump(), tenant_id=user["tenant_id"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return booking_db.get_booking_settings(tenant_id=user["tenant_id"])


# FITUR Reset Riwayat Booking (mengantisipasi data menumpuk) -- aksi ini
# menghapus SELURUH riwayat booking tenant TANPA undo (destruktif &
# ireversibel) -- REVISI tree permissions.py: digerbang izin_booking_hapus
# (sama dengan DELETE /{booking_id} permanen -- dua-duanya hapus permanen
# tanpa undo, jadi Owner mengatur satu saklar yang sama untuk keduanya).
# Absensi TIDAK ikut diubah (di luar cakupan permintaan ini). `sebelum_tanggal`
# opsional -- kosong = hapus SEMUA booking tenant ini, sama seperti
# barber_id kosong = "Semua Barber" di Absensi.
@router.delete("/riwayat")
def hapus_riwayat(sebelum_tanggal: str = None, user: dict = Depends(require_permission("izin_booking_hapus"))):
    jumlah = booking_db.hapus_riwayat_booking(tenant_id=user["tenant_id"], sebelum_tanggal=sebelum_tanggal)
    return {"ok": True, "jumlah_dihapus": jumlah}


def _booking_slug_hasil(tenant_id: int) -> dict:
    t = tenant_db.get_tenant(tenant_id)
    return {"booking_slug": t.get("booking_slug") if t else None, "booking_url": tenant_db.get_booking_url(t or {})}


@router.get("/booking-slug")
def ambil_booking_slug(user: dict = Depends(require_menu_read("booking"))):
    """FITUR URL Booking Publik per Tenant: dipakai Setting > Booking
    (kartu "Link Booking" yang SUDAH ADA, TIDAK ada menu baru) untuk
    menampilkan booking_slug TERKINI + URL lengkapnya (subdomain
    <booking_slug>.rivoirsett.com/book, lihat tenant_db.py::
    get_booking_url())."""
    return _booking_slug_hasil(user["tenant_id"])


class BookingSlugBody(BaseModel):
    booking_slug: str


@router.put("/booking-slug")
def ubah_booking_slug(body: BookingSlugBody, user: dict = Depends(require_permission("izin_booking_settings"))):
    """FITUR URL Booking Publik per Tenant (item 7 spesifikasi): validasi
    format + keunikan ditegakkan DI tenant_db.py::set_booking_slug()
    (pool gabungan slug+booking_slug SELURUH tenant) -- pesan error di
    sini SELALU string polos di `detail` (pola sama seperti endpoint lain
    di aplikasi ini) supaya frontend bisa langsung menampilkannya sebagai
    "slug tidak tersedia" tanpa pemetaan tambahan."""
    try:
        tenant_db.set_booking_slug(user["tenant_id"], body.booking_slug)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _booking_slug_hasil(user["tenant_id"])


# PERMINTAAN OWNER: Payment Settings (metode aktif, label/instruksi, upload
# foto QRIS) DIPINDAH TOTAL ke Super Admin -- lihat routers/superadmin.py.
# Owner tenant TIDAK PUNYA LAGI endpoint apa pun ke sini (dulu
# /payment-settings GET/PUT + /qris POST/DELETE ada di sini).

# BUGFIX (routing shadow): endpoint generik `/{booking_id}` di bawah ini
# SENGAJA ditaruh SETELAH semua path literal single-segment lain di router
# ini (/riwayat, /qris, dst) -- Starlette mencocokkan route berdasarkan
# URUTAN DIDAFTARKAN, path literal HARUS lebih dulu supaya tidak
# "tertelan" oleh pola generik yang menganggap "riwayat"/"qris" sebagai
# nilai booking_id (ditemukan lewat regresi test_qris_endpoints_bekerja_
# tanpa_subscription_atau_fitur_apa_pun & test_router_hapus_riwayat_boleh_
# untuk_staff -- keduanya sempat salah tertangkap ke sini).
@router.delete("/{booking_id}")
def hapus_booking(booking_id: int, user: dict = Depends(require_permission("izin_booking_hapus"))):
    """Requirement Owner: Hapus PERMANEN satu booking, TERLEPAS dari status
    apa pun (termasuk 'terverifikasi') -- BEDA izin dari /batalkan (lihat
    catatan izin_booking_hapus di permissions.py: Batalkan otomatis kirim
    WhatsApp pembatalan ke customer, Hapus tidak). Slot yang dipakai
    booking ini otomatis terbuka lagi (lihat booking_db.py::hapus_booking())."""
    _pastikan_booking_tenant_sama(user, booking_db.get_booking(booking_id))
    try:
        booking_db.hapus_booking(booking_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"ok": True}


# ---- TOKO LIBUR (hari libur SELURUH toko, beda dari Barber Holiday) ----

class TokoLiburBody(BaseModel):
    tanggal: str
    keterangan: str | None = None


@router.get("/toko-libur")
def list_toko_libur(tahun: int = None, bulan: int = None, user: dict = Depends(require_menu_read("booking"))):
    return booking_db.get_toko_libur_list(tahun=tahun, bulan=bulan, tenant_id=user["tenant_id"])


@router.post("/toko-libur")
def tambah_toko_libur(body: TokoLiburBody, user: dict = Depends(require_permission("izin_booking_operating_hours"))):
    try:
        new_id = booking_db.tambah_toko_libur(body.tanggal, body.keterangan, tenant_id=user["tenant_id"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"id": new_id}


@router.delete("/toko-libur/{toko_libur_id}")
def hapus_toko_libur(toko_libur_id: int, user: dict = Depends(require_permission("izin_booking_operating_hours"))):
    _pastikan_toko_libur_tenant_sama(user, booking_db.get_toko_libur(toko_libur_id))
    booking_db.hapus_toko_libur(toko_libur_id)
    return {"ok": True}


# ---- BARBER: status booking, foto, urutan (field TAMBAHAN modul Booking;
# nama/harga/aktif/dst tetap lewat /api/pengaturan/barber yang sudah ada) ----

class BarberStatusBody(BaseModel):
    status_booking: str


class BarberUrutanBody(BaseModel):
    urutan: int


class BarberHariLiburBody(BaseModel):
    hari_list: list[str]


def _barber_publik(barber_id: int):
    """db.get_barber() lewat SELECT * -- ikut membawa kolom biner
    (foto_data BLOB, sejak Tahap 16) yang TIDAK bisa di-serialize jadi JSON
    (bug laten yang ditemukan saat audit migrasi R2 ini: endpoint di bawah
    akan crash 500 begitu barber yang disasar punya foto tersimpan -- murni
    bug pre-existing, tidak terkait R2, tapi jadi kelihatan sekarang karena
    baru diuji end-to-end dengan foto sungguhan). Field biner/internal
    dibuang di sini SEBELUM dikembalikan ke client -- frontend sudah selalu
    memakai `foto_url` (dari /api/public/booking/barbers), tidak pernah
    membaca foto_data/foto_r2_key langsung dari respons endpoint ini."""
    barber = db.get_barber(barber_id)
    if barber:
        barber.pop("foto_data", None)
        barber.pop("foto_r2_key", None)
        # BUGFIX (Barber Holiday, sama seperti routers/input_data.py::
        # _tanpa_kolom_biner()): SELECT * membawa hari_libur_mingguan
        # mentah sebagai STRING JSON, bukan list -- di-parse di sini juga
        # supaya respons PUT /hari-libur (dan endpoint lain yang lewat
        # fungsi ini) konsisten dengan /api/input-data/barbers.
        if "hari_libur_mingguan" in barber:
            try:
                barber["hari_libur_mingguan"] = json.loads(barber["hari_libur_mingguan"] or "[]")
            except (TypeError, ValueError):
                barber["hari_libur_mingguan"] = []
    return barber


def _pastikan_barber_tenant_sama(user: dict, barber_id: int):
    """FONDASI Multi-Tenant Phase 1: fetch-then-authorize -- SEBELUMNYA
    keempat endpoint di bawah ini menerima barber_id APA ADANYA tanpa
    verifikasi kepemilikan sama sekali, artinya Owner Tenant A bisa
    mengubah status/urutan/foto barber milik Tenant B hanya dengan menebak
    ID-nya. 404 dipakai supaya tidak membocorkan bahwa barber_id itu
    sebenarnya ada, milik tenant lain."""
    barber = db.get_barber(barber_id)
    if barber is None or barber.get("tenant_id") != user.get("tenant_id"):
        raise HTTPException(status_code=404, detail="Barber tidak ditemukan.")


# 4 endpoint barber (status/urutan/foto) + 1 endpoint service (urutan) di
# bawah ini DIPANGGIL dari tab Karyawan/Layanan di Setting (bukan dari menu
# Booking), TAPI tetap digerbang izin_booking_list (BUKAN izin_setting_
# karyawan/layanan) -- sengaja, supaya migrasi mewarisi nilai LAMA
# izin_booking_kelola yang memang dulu menggerbangnya (lihat user_roles_db.py::
# migrasi_role_staff_default()); memakai izin_setting_karyawan/layanan di sini
# akan mengeskalasi staff lama ke akses Setting > Karyawan/Layanan PENUH
# (edit nama/gaji/harga), yang DULU memang Owner-only murni -- regresi
# privilege yang tidak diinginkan.
@router.put("/barber/{barber_id}/status")
def ubah_status_barber(barber_id: int, body: BarberStatusBody, user: dict = Depends(require_permission("izin_booking_list"))):
    _pastikan_barber_tenant_sama(user, barber_id)
    try:
        booking_db.set_status_booking_barber(barber_id, body.status_booking)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _barber_publik(barber_id)


@router.put("/barber/{barber_id}/urutan")
def ubah_urutan_barber(barber_id: int, body: BarberUrutanBody, user: dict = Depends(require_permission("izin_booking_list"))):
    _pastikan_barber_tenant_sama(user, barber_id)
    try:
        booking_db.set_urutan_barber(barber_id, body.urutan)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _barber_publik(barber_id)


@router.put("/barber/{barber_id}/hari-libur")
def ubah_hari_libur_mingguan_barber(barber_id: int, body: BarberHariLiburBody,
                                     user: dict = Depends(require_permission("izin_booking_barber_holiday"))):
    """Requirement Owner (Barber Holiday jadi jadwal libur MINGGUAN) --
    lihat booking_db.py::is_barber_libur()/set_hari_libur_mingguan()."""
    _pastikan_barber_tenant_sama(user, barber_id)
    try:
        booking_db.set_hari_libur_mingguan(barber_id, body.hari_list)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _barber_publik(barber_id)


@router.post("/barber/{barber_id}/foto")
async def upload_foto_barber(barber_id: int, file: UploadFile = File(...), user: dict = Depends(require_permission("izin_booking_list"))):
    _pastikan_barber_tenant_sama(user, barber_id)
    konten = await file.read()
    try:
        booking_db.simpan_foto_barber(barber_id, file.filename, konten)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except r2_storage.R2Error as e:
        raise HTTPException(status_code=502, detail=str(e))
    return _barber_publik(barber_id)


@router.delete("/barber/{barber_id}/foto")
def hapus_foto_barber_endpoint(barber_id: int, user: dict = Depends(require_permission("izin_booking_list"))):
    _pastikan_barber_tenant_sama(user, barber_id)
    try:
        booking_db.hapus_foto_barber(barber_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _barber_publik(barber_id)


# ---- SERVICE: urutan (field TAMBAHAN modul Booking; nama/harga/durasi/dst
# tetap lewat /api/pengaturan/service yang sudah ada) ----

class ServiceUrutanBody(BaseModel):
    urutan: int


@router.put("/service/{service_id}/urutan")
def ubah_urutan_service(service_id: int, body: ServiceUrutanBody, user: dict = Depends(require_permission("izin_booking_list"))):
    service = db.get_service(service_id)
    if service is None or service.get("tenant_id") != user["tenant_id"]:
        raise HTTPException(status_code=404, detail="Layanan tidak ditemukan.")
    try:
        booking_db.set_urutan_service(service_id, body.urutan)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return db.get_service(service_id)


# =====================================================================
# BARBER -- hanya booking miliknya sendiri
# =====================================================================


@router.get("/mine")
def booking_saya(tahun: int = None, bulan: int = None, tanggal: str = None, dari_tanggal: str = None,
                  user: dict = Depends(require_barber)):
    # FITUR Booking "Hari Ini"/"Akan Datang" (tampilan kartu operasional,
    # lihat pages/booking.js): `tanggal` (persis satu hari) & `dari_tanggal`
    # (>= satu tanggal, tanpa batas atas) TIDAK mengubah perilaku lama sama
    # sekali kalau tidak dikirim (default None) -- tab "Semua Booking" tetap
    # memakai tahun/bulan seperti sebelumnya.
    barber_id = user.get("barber_id")
    if barber_id is None:
        raise HTTPException(status_code=400, detail="Akun ini belum dikaitkan ke data Barber. Hubungi Owner.")
    daftar = booking_db.get_booking_list(barber_id=barber_id, tahun=tahun, bulan=bulan, tanggal=tanggal,
                                          dari_tanggal=dari_tanggal, tenant_id=user["tenant_id"])
    # PERMINTAAN Owner: nomor WhatsApp customer TIDAK ditampilkan ke akun
    # Barber (hanya Owner/Admin yang boleh menghubungi customer langsung) --
    # dihapus di sini (BUKAN hanya disembunyikan di frontend) supaya
    # respons API endpoint ini sendiri sudah bersih, sama seperti pola
    # pembersihan field lain di codebase ini (mis. _tanpa_kolom_biner()).
    for b in daftar:
        b.pop("customer_whatsapp", None)
    return daftar


# BUGFIX CI (FITUR Booking Mandiri -- regresi ditemukan lewat e2e/booking-
# barber.spec.js merah di PR): FastAPI/Starlette mencocokkan route berurutan
# SESUAI urutan didaftarkan -- "/{booking_id}" (satu segmen path, sembarang
# nilai) awalnya ditaruh tepat setelah list_booking() di atas, SEBELUM
# banyak path literal satu-segmen lain (/belum-dikonfirmasi, /transactions,
# /pengaturan, /booking-slug, /toko-libur, DAN /mine milik Barber) -- semua
# itu juga "cocok" ke pola "/{booking_id}", lalu gagal dikonversi ke int,
# balas 422 -- bukan 404 ke endpoint literalnya. WAJIB didaftarkan PALING
# AKHIR (SETELAH seluruh path GET satu-segmen lain di router ini) supaya
# tidak pernah membayangi yang lain lagi -- JANGAN dipindah ke dekat
# list_booking() lagi, dan endpoint GET satu-segmen BARU di masa depan WAJIB
# didaftarkan SEBELUM baris ini, bukan sesudahnya.
@router.get("/{booking_id}")
def detail_booking(booking_id: int, user: dict = Depends(require_menu_read("booking"))):
    """FITUR Booking Mandiri: dipakai layar tunggu Payment Gateway (poll
    status_pembayaran sampai 'terverifikasi', SAMA pola seperti
    book_public.js poll /gateway-status, versi staff login)."""
    booking = booking_db.get_booking(booking_id)
    _pastikan_booking_tenant_sama(user, booking)
    if booking is None:
        raise HTTPException(status_code=404, detail="Booking tidak ditemukan.")
    return booking
