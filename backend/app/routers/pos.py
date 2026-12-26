"""routers/pos.py — /api/pos/* (Point of Sale, Kasir walk-in)
=============================================================================
Menu BARU khusus hak akses sendiri (izin_pos_lihat/izin_pos_kelola, lihat
permissions.py) -- Kasir pilih Barber/Produk, Service, lalu Payment (QRIS
manual/Payment Gateway, SAMA PERSIS metode booking publik, lihat
booking_db.get_payment_settings()). Seluruh logika bisnis (mode eksklusif,
rebuild Rekap 1x/barber/hari, cascade produk) ada di pos_db.py -- router ini
HANYA meneruskan request & mengubah ValueError jadi HTTP 422, pola SAMA
PERSIS router lain di aplikasi ini."""

from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Header
from pydantic import BaseModel

import database as db
import booking_db
import payment_provider_client
import pos_db
import pos_draft_db
import rekap_gabungan_db
import snap_payment_db
import snap_webhook
from auth import require_menu_read, require_permission

router = APIRouter(prefix="/api/pos", tags=["pos"])

WIB = ZoneInfo("Asia/Jakarta")
# PERMINTAAN Owner: "cash" sekarang ditawarkan juga di Point of Sale (lihat
# pos_db.bayar_cash()) -- memakai toggle metode_aktif YANG SAMA dengan
# Booking publik (booking_db.get_payment_settings()), BUKAN toggle terpisah.
METODE_POS_VALID = {"qris", "gateway", "cash"}


def _hari_ini_wib() -> str:
    return datetime.now(WIB).strftime("%Y-%m-%d")


@router.get("/pengaturan")
def ambil_pengaturan(user: dict = Depends(require_menu_read("pos"))):
    """Barber/Service/Produk aktif + metode pembayaran -- SATU panggilan di
    awal (cache penuh di frontend, TANPA loading lagi tiap pindah langkah
    pilih Barber/Service/Produk, pola SAMA PERSIS wizard booking publik)."""
    tenant_id = user["tenant_id"]
    # PERMINTAAN Owner (lihat pos_db.py::batalkan_pos_gateway_kedaluwarsa()):
    # titik pemicu kedua -- SETIAP kali Kasir membuka/pindah ke tab Kasir
    # POS ikut membersihkan transaksi Payment Gateway tenant ini yang sudah
    # lewat 15 menit & belum dibayar. Lazy, tanpa cron.
    pos_db.batalkan_pos_gateway_kedaluwarsa(tenant_id=tenant_id)
    payment_settings = booking_db.get_payment_settings(tenant_id=tenant_id)
    # PERMINTAAN Owner: Cash untuk POS adalah toggle TERPISAH dari Cash
    # untuk Booking publik (lihat pos_db.get_pos_cash_aktif()) -- qris/
    # gateway TETAP ikut toggle metode_aktif yang sama dipakai Booking
    # (tidak diminta dipisah), hanya "cash" yang sumbernya beda sama
    # sekali. Label di POS cukup "Cash" (TANPA "(Bayar di Toko)" seperti
    # di Booking -- walk-in jelas sudah di toko).
    metode_aktif = [m for m in payment_settings["metode_aktif"] if m in METODE_POS_VALID and m != "cash"]
    if pos_db.get_pos_cash_aktif(tenant_id):
        metode_aktif.append("cash")
    metode_nama = {**payment_settings["metode_nama"], "cash": "Cash"}
    return {
        "barbers": db.get_barbers(hanya_aktif=True, tenant_id=tenant_id),
        "services": db.get_services(hanya_aktif=True, tenant_id=tenant_id),
        "produk": db.get_produk_list(hanya_aktif=True, tenant_id=tenant_id),
        "metode_aktif": metode_aktif,
        "metode_nama": metode_nama,
        "metode_instruksi": payment_settings["metode_instruksi"],
        "qris_merchant_nama": payment_settings["qris_merchant_nama"],
        "qris_url": payment_settings["qris_url"],
        "snap_gateway_enabled": payment_provider_client.is_enabled(),
        "snap_channel_aktif": payment_provider_client.channel_aktif() if payment_provider_client.is_enabled() else [],
        "snap_va_bank_aktif": payment_provider_client.va_bank_aktif(),
        "snap_qris_label": payment_provider_client.channel_label("qris"),
    }


class ProdukItemBody(BaseModel):
    produk_id: int
    jumlah: int


class JasaItemBody(BaseModel):
    """FITUR Keranjang Multi-Barber (PERMINTAAN Owner) -- satu entri per
    barber yang dipakai di checkout ini, lihat pos_db.buat_transaksi()."""
    barber_id: int
    service_ids: list[int] = []
    tips: int = 0


class BuatTransaksiBody(BaseModel):
    jasa_items: list[JasaItemBody] = []
    produk_items: list[ProdukItemBody] = []
    metode_pembayaran: str
    channel: str | None = None
    bank_code: str | None = None
    idempotency_key: str | None = None


@router.post("/transaksi")
def buat_transaksi(body: BuatTransaksiBody, user: dict = Depends(require_permission("izin_pos_kelola")),
                   idempotency_key: str | None = Header(default=None, alias="Idempotency-Key")):
    if body.idempotency_key is not None and idempotency_key is not None and body.idempotency_key != idempotency_key:
        raise HTTPException(status_code=422, detail="Kunci idempotensi body dan header berbeda.")
    try:
        return pos_db.buat_transaksi(
            user["tenant_id"], jasa_items=[item.model_dump() for item in body.jasa_items],
            produk_items=[item.model_dump() for item in body.produk_items],
            metode_pembayaran=body.metode_pembayaran, channel=body.channel, bank_code=body.bank_code,
            dibuat_oleh=user["username"], idempotency_key=body.idempotency_key if body.idempotency_key is not None else idempotency_key,
        )
    except pos_db.IdempotencyConflict as e:
        raise HTTPException(status_code=409, detail=str(e))
    except pos_db.IdempotencyNotReady as e:
        raise HTTPException(status_code=409, detail=str(e), headers={"Retry-After": "2"})
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


class BuatDraftBody(BaseModel):
    barber_id: int
    customer_nama: str


@router.get("/draft")
def ambil_draft_list(user: dict = Depends(require_menu_read("pos"))):
    """FITUR BARU Draft POS: kartu di tab Kasir yang disiapkan lebih awal
    (Barber + Nama Customer) sebelum customer-nya benar-benar siap bayar --
    lihat pos_draft_db.py untuk arsitektur lengkap. Tersimpan di server,
    sama bagi semua kasir/device tenant ini (BUKAN per-device)."""
    return pos_draft_db.list_draft(user["tenant_id"])


@router.post("/draft")
def buat_draft(body: BuatDraftBody, user: dict = Depends(require_permission("izin_pos_kelola"))):
    nama = body.customer_nama.strip()
    if not nama:
        raise HTTPException(status_code=422, detail="Nama Customer tidak boleh kosong.")
    return pos_draft_db.buat_draft(user["tenant_id"], body.barber_id, nama, user["username"])


class UbahDraftBody(BaseModel):
    customer_nama: str


@router.put("/draft/{draft_id}")
def ubah_draft(draft_id: int, body: UbahDraftBody, user: dict = Depends(require_permission("izin_pos_kelola"))):
    """Ganti nama customer draft (tombol pensil di rincian draft, tab Draft)."""
    nama = body.customer_nama.strip()
    if not nama:
        raise HTTPException(status_code=422, detail="Nama Customer tidak boleh kosong.")
    draft = pos_draft_db.ubah_nama_customer(user["tenant_id"], draft_id, nama)
    if draft is None:
        raise HTTPException(status_code=404, detail="Draft tidak ditemukan.")
    return draft


@router.delete("/draft/{draft_id}")
def hapus_draft(draft_id: int, user: dict = Depends(require_permission("izin_pos_kelola"))):
    ok = pos_draft_db.hapus_draft(user["tenant_id"], draft_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Draft tidak ditemukan.")
    return {"ok": True}


def _pastikan_pos_tenant_sama(user: dict, pos: dict | None):
    if pos is None or pos.get("tenant_id") != user.get("tenant_id"):
        raise HTTPException(status_code=404, detail="Transaksi Point of Sale tidak ditemukan.")


@router.get("/transaksi/{pos_id}")
def ambil_transaksi(pos_id: int, user: dict = Depends(require_permission("izin_pos_kelola"))):
    pos = pos_db.get_pos_transaksi(pos_id)
    _pastikan_pos_tenant_sama(user, pos)
    return pos


@router.post("/transaksi/{pos_id}/batalkan")
def batalkan_pos(pos_id: int, user: dict = Depends(require_permission("izin_pos_kelola"))):
    """Tombol "Batalkan" di layar Menunggu Konfirmasi Pembayaran (Payment
    Gateway) -- antisipasi Kasir salah input (salah Barber/Service/total)
    SEBELUM customer sempat scan & bayar. Reuse TOTAL pos_db.batalkan_pos()
    (SAMA PERSIS fungsi yang sudah ada untuk cascade webhook gagal/
    kedaluwarsa) -- no-op (balas apa adanya) kalau transaksi ini TERNYATA
    sudah lunas/batal duluan (race jarang: customer sempat bayar tepat
    sebelum Kasir klik Batalkan), bukan dianggap error.

    BUGFIX (laporan Owner: "payment gateway tidak bisa dibatalkan sama
    sekali, padahal customer belum scan/bayar"): endpoint ini SEBELUMNYA
    menolak dengan 409 SETIAP transaksi gateway yang masih 'menunggu' --
    PERSIS satu-satunya status yang kasir ingin batalkan, jadi tombol
    "Batalkan" untuk gateway TIDAK PERNAH bisa dipakai sama sekali. Guard
    itu ditambahkan PR "Pencegahan transaksi POS ganda" sebagai jaring
    pengaman SEMENTARA karena pos_db.batalkan_pos() saat itu belum benar2
    menandai transaksi gateway-nya batal (cuma di komentar, kodenya belum
    ditulis) -- fix ASLI sekarang BARU benar2 diimplementasikan di
    pos_db.batalkan_pos() itu sendiri (reuse pola booking_db.py::
    batalkan_booking() yang sudah lama terbukti aman), jadi guard di sini
    sudah tidak perlu lagi -- DIHAPUS."""
    pos = pos_db.get_pos_transaksi(pos_id)
    _pastikan_pos_tenant_sama(user, pos)
    hasil = pos_db.batalkan_pos(pos_id)
    # FITUR "Rekap tidak refresh, cuma tambah baris diam-diam": race jarang
    # di atas (customer bayar tepat sebelum Kasir klik Batalkan) bisa
    # mengembalikan status 'lunas' -- lampirkan juga supaya kasus itu ikut
    # tersuntik, bukan cuma status 'batal' biasa (yang tidak relevan).
    if hasil["status"] == "lunas":
        hasil["rekap_transaksi_ids"] = pos_db.get_rekap_transaksi_ids(pos_id)
    return hasil


class BayarCashBody(BaseModel):
    uang_diterima: int


@router.post("/transaksi/{pos_id}/bayar-cash")
def bayar_cash_pos(pos_id: int, body: BayarCashBody, user: dict = Depends(require_permission("izin_pos_kelola"))):
    """Tombol "Selesaikan Transaksi" di layar Kasir (metode Cash) -- lihat
    pos_db.bayar_cash()."""
    _pastikan_pos_tenant_sama(user, pos_db.get_pos_transaksi(pos_id))
    try:
        hasil = pos_db.bayar_cash(pos_id, user["tenant_id"], body.uang_diterima)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    # FITUR "Rekap tidak refresh, cuma tambah baris diam-diam": lihat
    # pos_db.get_rekap_transaksi_ids().
    hasil["rekap_transaksi_ids"] = pos_db.get_rekap_transaksi_ids(pos_id)
    return hasil


@router.post("/transaksi/{pos_id}/verifikasi")
def verifikasi_manual(pos_id: int, user: dict = Depends(require_permission("izin_pos_kelola"))):
    """Tombol "Payment Diterima" (metode QRIS manual) -- Kasir sendiri yang
    melihat notifikasi pembayaran masuk, lihat docstring pos_db.
    verifikasi_manual()."""
    _pastikan_pos_tenant_sama(user, pos_db.get_pos_transaksi(pos_id))
    try:
        hasil = pos_db.verifikasi_manual(pos_id, user["tenant_id"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    # FITUR "Rekap tidak refresh, cuma tambah baris diam-diam": lihat
    # pos_db.get_rekap_transaksi_ids().
    hasil["rekap_transaksi_ids"] = pos_db.get_rekap_transaksi_ids(pos_id)
    return hasil


@router.get("/transaksi/{pos_id}/status")
def status_transaksi(pos_id: int, user: dict = Depends(require_permission("izin_pos_kelola"))):
    """Polling status Payment Gateway -- dipakai frontend tiap beberapa
    detik selagi menunggu konfirmasi (pola SAMA PERSIS routers/booking.py::
    public_snap_status())."""
    pos = pos_db.get_pos_transaksi(pos_id)
    _pastikan_pos_tenant_sama(user, pos)
    if pos["metode_pembayaran"] != "gateway":
        raise HTTPException(status_code=422, detail="Transaksi ini bukan Payment Gateway.")
    transaksi = snap_payment_db.get_transaksi_terkini_untuk_pos(pos_id)
    if transaksi is None:
        raise HTTPException(status_code=404, detail="Transaksi pembayaran tidak ditemukan.")
    if transaksi["status"] in ("PAID", "FAILED", "EXPIRED", "CANCELLED"):
        transaksi = snap_webhook.terapkan_status_transaksi(transaksi, transaksi["status"], sumber="pos_status")
    hasil = {"status": transaksi["status"], "pos_status": pos_db.get_pos_transaksi(pos_id)["status"]}
    # FITUR "Rekap tidak refresh, cuma tambah baris diam-diam": webhook
    # gateway sudah memicu cascade SEBELUM polling ini mendeteksi PAID
    # (lihat pos_db.get_rekap_transaksi_ids()) -- HANYA dilampirkan saat
    # PAID, supaya frontend tidak mencoba suntik baris yang belum ada.
    if transaksi["status"] == "PAID":
        hasil["rekap_transaksi_ids"] = pos_db.get_rekap_transaksi_ids(pos_id)
    return hasil


@router.post("/transaksi/{pos_id}/cek-ulang")
def cek_ulang(pos_id: int, user: dict = Depends(require_permission("izin_pos_kelola"))):
    """Tombol "Saya Sudah Bayar"/rekonsiliasi manual Payment Gateway --
    reuse TOTAL snap_webhook.rekonsiliasi_manual() (SAMA PERSIS dipakai
    booking/billing), lihat modul itu."""
    pos = pos_db.get_pos_transaksi(pos_id)
    _pastikan_pos_tenant_sama(user, pos)
    if pos["metode_pembayaran"] != "gateway":
        raise HTTPException(status_code=422, detail="Transaksi ini bukan Payment Gateway.")
    transaksi = snap_payment_db.get_transaksi_terkini_untuk_pos(pos_id)
    if transaksi is None:
        raise HTTPException(status_code=404, detail="Transaksi pembayaran tidak ditemukan.")
    try:
        hasil = snap_webhook.rekonsiliasi_manual(transaksi["id"], user["tenant_id"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"status": hasil["status"], "pos_status": pos_db.get_pos_transaksi(pos_id)["status"]}


@router.delete("/transaksi/{pos_id}")
def hapus_transaksi_lunas(pos_id: int, user: dict = Depends(require_permission("izin_pos_kelola"))):
    """Tombol Hapus per baris di tab "Transaksi Hari Ini" (PERMINTAAN
    Owner) -- lihat pos_db.hapus_transaksi_lunas()."""
    try:
        pos_db.hapus_transaksi_lunas(pos_id, user["tenant_id"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"ok": True}


@router.get("/transaksi-hari-ini")
def transaksi_hari_ini(tanggal: str = None, user: dict = Depends(require_menu_read("pos"))):
    """Tab "Transaksi Hari Ini" -- gabungan booking online (terverifikasi)
    + transaksi POS (lunas) pada tanggal ini, lihat pos_db.
    get_transaksi_hari_ini(). Default hari ini (WIB) kalau `tanggal` tidak
    diisi."""
    return pos_db.get_transaksi_hari_ini(user["tenant_id"], tanggal or _hari_ini_wib())


@router.post("/transaksi-hari-ini/upload")
def upload_transaksi_hari_ini(user: dict = Depends(require_permission("izin_pos_kelola"))):
    """FITUR BARU Upload Manual Transaksi Hari Ini -> Rekap (PERMINTAAN
    Owner): tombol ikon upload di kartu Detail (pages/pos.js) -- SELALU
    hari ini (WIB), tab ini TIDAK punya navigasi tanggal lain. Lihat
    rekap_gabungan_db.upload_transaksi_hari_ini() untuk logika lengkap
    (idempotent, aman dipanggil berkali-kali sehari). `rekap_transaksi_ids`
    dipakai frontend suntik diam-diam ke Rekap (pola SAMA PERSIS payment
    POS biasa, lihat get_rekap_transaksi_ids()).

    FITUR BARU Penguncian Upload Rekap (PERMINTAAN Owner): ditolak 422
    SELAMA masih ada booking "overdue" (menunggu_verifikasi, dibuat sebelum
    hari ini -- metode manual, lihat booking_db.get_booking_overdue_
    verifikasi()) -- Kasir/Admin/Owner WAJIB menjawab dialog Ya/Tidak untuk
    SEMUA booking itu dulu (GET/POST /booking-overdue di bawah) sebelum
    Upload bisa dipakai lagi, SUPAYA tidak ada kontribusi booking yang
    terlewat dari Rekap."""
    overdue = booking_db.get_booking_overdue_verifikasi(user["tenant_id"])
    if overdue:
        raise HTTPException(
            status_code=422,
            detail=f"Masih ada {len(overdue)} booking yang belum diverifikasi/dibatalkan (overdue). "
                   "Selesaikan dulu semua booking yang menggantung sebelum Upload.",
        )
    tanggal = _hari_ini_wib()
    hasil = rekap_gabungan_db.upload_transaksi_hari_ini(user["tenant_id"], tanggal)
    rekap_transaksi_ids = pos_db.get_rekap_transaksi_ids_untuk_barber(tanggal, hasil["barber_ids"])
    return {"ok": True, **hasil, "rekap_transaksi_ids": rekap_transaksi_ids}


@router.get("/booking-overdue")
def booking_overdue_list(user: dict = Depends(require_menu_read("pos"))):
    """FITUR BARU Penguncian Upload Rekap (PERMINTAAN Owner): daftar booking
    "overdue" (menunggu_verifikasi, dibuat sebelum hari ini WIB, metode
    manual) milik tenant ini -- dipakai pages/pos.js untuk menampilkan
    dialog konfirmasi Ya/Tidak satu per satu SEBELUM layar POS bisa dipakai.
    Lihat booking_db.get_booking_overdue_verifikasi()."""
    return booking_db.get_booking_overdue_verifikasi(user["tenant_id"])


class ResolveBookingOverdueBody(BaseModel):
    sudah_bayar: bool


@router.post("/booking-overdue/{booking_id}/resolve")
def booking_overdue_resolve(booking_id: int, body: ResolveBookingOverdueBody,
                             user: dict = Depends(require_permission("izin_pos_kelola"))):
    """Jawaban dialog "apakah customer ini sudah membayar [tanggal booking
    dibuat]?" untuk SATU booking overdue (lihat booking_overdue_list() di
    atas) -- `sudah_bayar=True` ("Ya") memverifikasi dengan tanggal
    pembayaran = tanggal booking itu dibuat + langsung masuk Rekap;
    `sudah_bayar=False` ("Tidak") membatalkan booking (notifikasi WA tetap
    terkirim). Lihat booking_db.resolve_booking_overdue()."""
    booking = booking_db.get_booking(booking_id)
    if booking is None or booking.get("tenant_id") != user.get("tenant_id"):
        raise HTTPException(status_code=404, detail="Booking tidak ditemukan.")
    try:
        hasil = booking_db.resolve_booking_overdue(booking_id, body.sudah_bayar, oleh=user.get("username"))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return hasil
