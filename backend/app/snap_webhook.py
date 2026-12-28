"""snap_webhook.py — Webhook Faspay SNAP Advance: TIGA endpoint per produk
(VA/QRIS/Direct Debit), DUA domain (Booking Payment Tenant + SaaS Billing)
=============================================================================
KOREKSI (audit lanjutan #3, klarifikasi resmi Faspay): instruksi migrasi #3
awalnya diartikan "satu URL notifikasi gabungan untuk semua produk" --
TERNYATA KELIRU. Faspay mengonfirmasi tertulis: mereka mengatur SATU
domain/url_merchant per Merchant ID, TAPI tiap PRODUK SNAP (VA/QRIS/Direct
Debit) punya PATH notification sendiri di bawah domain itu (lihat
routers/snap_advance.py untuk ketiga path resmi & alasan lengkapnya). "Satu
webhook Faspay per Merchant ID" tetap benar levelnya -- SATU Merchant ID
TETAP hanya berurusan dengan SATU domain/url_merchant, cuma path di bawahnya
BUKAN satu, melainkan tiga (satu per produk). Modul INI (business logic:
verifikasi signature, parsing payload, state machine, cascade) TIDAK
berubah sama sekali akibat koreksi ini -- HANYA jenis notifikasi yang
tadinya ditebak dari isi payload (workaround endpoint gabungan) sekarang
EKSPLISIT dari parameter `jenis` yang dioper pemanggil (routers/snap_advance.py,
tahu persis endpoint mana yang dipukul). Flow:

    Faspay Webhook
    -> Payment Transaction (snap_payment_db.get_transaksi_by_reference())
    -> Determine Transaction Type (snap_payment_db.tentukan_tipe_transaksi())
    -> idempotency check + update status (snap_payment_db.update_status())
    -> cascade ke domain masing-masing:
       - BOOKING -> booking_db.verifikasi_pembayaran()/batalkan_booking()
         (FUNGSI YANG SAMA dipakai staff manual & webhook Xpress lama --
         TIDAK ditulis ulang, lihat booking_gateway_webhook.py untuk pola
         yang ditiru PERSIS di sini).
       - SAAS_BILLING -> billing_webhook._terapkan_status_invoice() (FUNGSI
         YANG SAMA dipakai webhook Xpress lama untuk billing -- TIDAK
         ditulis ulang, TERMASUK lock per-tenant billing_webhook._kunci_tenant()
         yang sudah menangani race condition penyambungan periode
         langganan, lihat catatan lengkap di modul itu).

DUA FUNGSI TERPISAH SENGAJA (pola sama seperti booking_gateway_webhook.py::
_terapkan_status() vs proses_notifikasi()):
1. `terapkan_status_transaksi()` -- CORE, NYATA, DIUJI PENUH. Menerima
   payment_reference + status_baru yang SUDAH divalidasi/dipetakan --
   TIDAK menyentuh HTTP/signature/parsing payload mentah Faspay sama
   sekali (idempotency, dispatch tipe, cross-domain isolation -- SEMUA
   nyata & diuji).
2. `proses_notifikasi()` -- ENVELOPE luar yang menerima payload mentah
   Faspay: memverifikasi signature SUNGGUHAN (bukan lagi stub, lihat
   snap_advance_client.py::verifikasi_signature_webhook()), mem-parsing
   payload VA/QRIS/Direct Debit, lalu memanggil terapkan_status_transaksi()
   (CORE di atas). Dipisah murni supaya CORE tetap teruji tanpa bergantung
   HTTP/signature -- BUKAN lagi karena salah satunya masih PENDING FASPAY."""

import json
import logging
from decimal import Decimal, InvalidOperation

import billing_invoice_db
import billing_webhook
import booking_db
import pos_db
import sales_db
import snap_advance_client
import snap_advance_db
import snap_payment_db

logger = logging.getLogger(__name__)

# Pemetaan vocabulary SNAP Advance (CREATED/PENDING/PAID/FAILED/EXPIRED/
# CANCELLED, lihat snap_payment_db.py) -> vocabulary billing_webhook.py yang
# SUDAH ADA (paid/pending/denied/cancelled/expired) -- MURNI pemetaan string
# internal proyek ini sendiri (BUKAN sesuatu yang perlu dikonfirmasi Faspay),
# supaya cascade SAAS_BILLING bisa memanggil billing_webhook._terapkan_status_invoice()
# TANPA mengubah vocabulary status invoice yang sudah proven & dipakai luas.
_STATUS_KE_VOCAB_BILLING = {
    snap_payment_db.STATUS_PAID: billing_webhook.STATUS_PAID,
    snap_payment_db.STATUS_PENDING: billing_webhook.STATUS_PENDING,
    snap_payment_db.STATUS_FAILED: billing_webhook.STATUS_DENIED,
    snap_payment_db.STATUS_EXPIRED: billing_webhook.STATUS_EXPIRED,
    snap_payment_db.STATUS_CANCELLED: billing_webhook.STATUS_CANCELLED,
}

# FITUR Program Afiliasi Sales/Marketing -- Lisensi Lifetime (Beli Putus):
# pemetaan vocabulary SNAP Advance -> vocabulary sales_db.PAYMENT_STATUS_VALID
# ('pending'/'paid'/'failed'/'expired'/'cancelled', lihat sales_db.py).
_STATUS_KE_PAYMENT_STATUS_LIFETIME = {
    snap_payment_db.STATUS_PAID: "paid",
    snap_payment_db.STATUS_PENDING: "pending",
    snap_payment_db.STATUS_FAILED: "failed",
    snap_payment_db.STATUS_EXPIRED: "expired",
    snap_payment_db.STATUS_CANCELLED: "cancelled",
}


def terapkan_status_transaksi(transaksi: dict, status_baru: str, sumber: str,
                               provider_transaction_id: str = None, paid_at: str = None) -> dict:
    """Titik SATU-SATUNYA yang benar-benar menulis perubahan status transaksi
    SNAP + cascade ke domain masing-masing -- dipanggil proses_notifikasi()
    (webhook resmi, PENDING) DAN akan dipanggil rekonsiliasi manual (kalau/
    begitu cek_status_transaksi() sudah nyata), supaya KEDUA jalur PERSIS
    sama aturannya (guard status final/idempotency/cascade), TIDAK ada jalur
    pintas kedua yang berperilaku beda -- pola SAMA PERSIS
    booking_gateway_webhook.py::_terapkan_status().

    Perbaikan Billing/Subscription (requirement Owner poin 7 -- pengerasan/
    defense-in-depth, BUKAN perbaikan bug): notifikasi DUPLIKAT MURNI
    (status baru == status transaksi yang SUDAH tersimpan) di-short-circuit
    di SINI, sebelum memanggil snap_payment_db.update_status() sama sekali.
    Perilaku AKHIR identik dengan sebelumnya TANPA baris ini -- guard
    idempoten yang SEBENARNYA sudah ada di billing_webhook.py::
    _terapkan_status_invoice() (pengecekan `invoice["status"] == status_baru`)
    untuk SAAS_BILLING, dan di booking_db.py untuk BOOKING -- baris ini
    murni menghindari round-trip update_status()+cascade yang tidak perlu
    untuk kasus duplikat paling umum (retry provider mengirim status yang
    SAMA berkali-kali), TIDAK mengganti/melemahkan guard yang sudah ada.

    REVISI (audit payment gateway, Temuan #3): short-circuit duplikat di
    bawah SEBELUMNYA hanya mencoba ULANG cascade untuk transaction_type
    POS -- kalau worker crash SETELAH status tersimpan PAID tapi SEBELUM
    cascade ke booking/invoice SaaS selesai, webhook PAID BERIKUTNYA
    (status_baru == status lama, masuk short-circuit ini) untuk
    BOOKING/SAAS_BILLING/LIFETIME_LICENSE dulu LANGSUNG return tanpa
    mencoba cascade lagi -- booking/invoice itu bisa tertinggal TIDAK
    PERNAH terverifikasi/aktif walau transaksi SNAP-nya sendiri sudah
    PAID. Sekarang _cascade() (helper baru di bawah, SATU-SATUNYA titik
    dispatch per transaction_type, dipakai jalur normal DI BAWAH juga)
    dicoba ulang untuk SEMUA transaction_type, bukan cuma POS -- aman
    karena _cascade_booking()/_cascade_saas_billing()/
    _cascade_lifetime_license()/_cascade_pos() SEMUANYA sudah idempoten
    (masing-masing CAS/pengecekan status "sudah sama" sendiri, lihat
    docstring tiap fungsi -- TIDAK PERNAH menggandakan aktivasi/efek)."""
    if transaksi["status"] == status_baru:
        # Worker bisa saja crash SETELAH status tersimpan tapi SEBELUM
        # cascade ke domainnya selesai -- transisi cascade SEMUA domain
        # sudah idempoten, aman dicoba ulang di sini.
        if status_baru in (snap_payment_db.STATUS_PAID, snap_payment_db.STATUS_FAILED,
                            snap_payment_db.STATUS_EXPIRED, snap_payment_db.STATUS_CANCELLED):
            _cascade(transaksi, status_baru, sumber)
        return transaksi

    transaksi_setelah = snap_payment_db.update_status(
        transaksi["id"], status_baru, sumber=sumber,
        provider_transaction_id=provider_transaction_id, paid_at=paid_at,
    )
    if transaksi_setelah["status"] != status_baru:
        # Ditolak guard status final (transaksi["status"] SUDAH final tapi
        # BEDA dari status_baru -- kasus duplikat status SAMA sudah
        # ditangani short-circuit di atas) -- tidak ada apa pun yang
        # berubah, cascade TIDAK boleh dieksekusi (SESUAI instruksi migrasi
        # #6: "Booking tetap hanya sekali dianggap PAID").
        if status_baru == snap_payment_db.STATUS_PAID and transaksi_setelah["status"] in (
                snap_payment_db.STATUS_EXPIRED, snap_payment_db.STATUS_FAILED, snap_payment_db.STATUS_CANCELLED):
            # Uang MASUK padahal transaksi sudah ditutup (mis. admin membatalkan booking, customer
            # tetap memindai QR yang sama). Booking TIDAK dihidupkan kembali -- owner diberi tahu.
            _beritahu_pembayaran_terlambat(transaksi_setelah)
        return transaksi_setelah

    _cascade(transaksi, status_baru, sumber)
    return snap_payment_db.get_transaksi(transaksi["id"])


def _beritahu_pembayaran_terlambat(transaksi: dict) -> None:
    """Push ke admin/staff toko: ada pembayaran masuk untuk transaksi yang sudah
    ditutup. Dikirim SEKALI per transaksi (retry webhook tidak mengirim ulang)
    dan best-effort -- kegagalan kirim tidak boleh menggagalkan webhook."""
    try:
        if snap_payment_db.jumlah_pembayaran_diabaikan(transaksi["id"]) != 1:
            return
        import push_service  # import lokal: hindari import siklik
        tenant_id = transaksi.get("tenant_id")
        if tenant_id is None:
            return
        nominal = f"Rp {int(transaksi.get('amount') or 0):,}".replace(",", ".")
        tipe = transaksi.get("transaction_type")
        if tipe == snap_payment_db.TRANSACTION_TYPE_BOOKING:
            b = booking_db.get_booking(transaksi["booking_id"]) if transaksi.get("booking_id") else None
            asal = f"booking {b.get('customer_nama') or ''} ({b.get('tanggal')} {b.get('jam_mulai')})".replace("  ", " ") if b else "booking"
        elif tipe == snap_payment_db.TRANSACTION_TYPE_POS:
            asal = "transaksi kasir (POS)"
        else:
            asal = "transaksi"
        push_service.kirim_ke_role(
            tenant_id, ["admin", "staff"],
            title="Pembayaran Masuk, Booking Sudah Dibatalkan" if tipe == snap_payment_db.TRANSACTION_TYPE_BOOKING
            else "Pembayaran Masuk untuk Transaksi yang Sudah Ditutup",
            body=f"{nominal} sudah dibayar untuk {asal} yang sudah dibatalkan/kedaluwarsa. "
                 "Hubungi pelanggan untuk booking ulang atau pengembalian dana.",
            url="/app/#/settlement-faspay", jenis="pembayaran_terlambat",
        )
    except Exception as e:  # noqa: BLE001 -- best-effort, jangan menggagalkan webhook
        logger.error("Notifikasi pembayaran terlambat transaksi #%s GAGAL: %s: %s",
                     transaksi.get("id"), type(e).__name__, e)


def _cascade(transaksi: dict, status_baru: str, sumber: str) -> None:
    """Dispatch cascade per transaction_type -- SATU titik dipakai jalur
    normal DAN perbaikan duplikat PAID/terputus di terapkan_status_transaksi()
    di atas (REVISI audit payment gateway, Temuan #3), supaya KEDUANYA
    PERSIS sama logikanya, tidak ada cabang kedua yang bisa drift."""
    if transaksi["transaction_type"] == snap_payment_db.TRANSACTION_TYPE_BOOKING:
        _cascade_booking(transaksi["booking_id"], status_baru)
    elif transaksi["transaction_type"] == snap_payment_db.TRANSACTION_TYPE_SAAS_BILLING:
        _cascade_saas_billing(transaksi["subscription_invoice_id"], status_baru, sumber)
    elif transaksi["transaction_type"] == snap_payment_db.TRANSACTION_TYPE_LIFETIME_LICENSE:
        _cascade_lifetime_license(transaksi["lifetime_purchase_id"], status_baru)
    elif transaksi["transaction_type"] == snap_payment_db.TRANSACTION_TYPE_POS:
        _cascade_pos(transaksi["pos_transaksi_id"], status_baru)


def _cascade_booking(booking_id: int, status_baru: str):
    """Domain BOOKING -- reuse TOTAL booking_db.py, TIDAK ada logika bisnis
    booking baru ditulis di sini (SESUAI instruksi migrasi #7: "Jangan
    mengubah aturan bisnis booking yang tidak berkaitan dengan payment
    gateway"). `oleh=None` -- tidak ada admin manusia di jalur webhook,
    SAMA seperti cascade Xpress lama (booking_gateway_webhook.py)."""
    if status_baru == snap_payment_db.STATUS_PAID:
        try:
            booking_db.verifikasi_pembayaran(booking_id, oleh=None)
        except ValueError:
            pass  # booking sudah dibatalkan duluan -- transaksi SNAP tetap tercatat PAID apa adanya
    elif status_baru in (snap_payment_db.STATUS_FAILED, snap_payment_db.STATUS_EXPIRED, snap_payment_db.STATUS_CANCELLED):
        try:
            booking_db.batalkan_booking(booking_id)
        except ValueError:
            pass  # booking sudah tidak ada/sudah dibatalkan -- abaikan, transaksi tetap tercatat


def _cascade_pos(pos_transaksi_id: int, status_baru: str):
    """Domain POS (Point of Sale, Kasir walk-in) -- reuse TOTAL pos_db.py,
    TIDAK ada logika bisnis POS baru ditulis di sini, pola SAMA PERSIS
    _cascade_booking() di atas. `oleh=None` -- tidak ada admin manusia di
    jalur webhook."""
    if status_baru == snap_payment_db.STATUS_PAID:
        try:
            pos_db.tandai_lunas_dari_gateway(pos_transaksi_id)
        except ValueError:
            pass  # transaksi POS sudah dibatalkan/diproses duluan -- transaksi SNAP tetap tercatat PAID apa adanya
    elif status_baru in (snap_payment_db.STATUS_FAILED, snap_payment_db.STATUS_EXPIRED, snap_payment_db.STATUS_CANCELLED):
        try:
            pos_db.batalkan_pos(pos_transaksi_id)
        except ValueError:
            pass  # transaksi POS sudah tidak ada/sudah diproses -- abaikan, transaksi tetap tercatat


def _cascade_saas_billing(subscription_invoice_id: int, status_baru: str, sumber: str):
    """Domain SAAS_BILLING -- reuse TOTAL billing_webhook._terapkan_status_invoice()
    (TERMASUK lock per-tenant billing_webhook._kunci_tenant(), lihat
    catatan lengkap race condition penyambungan periode di modul itu) --
    TIDAK ada logika bisnis billing baru ditulis di sini (SESUAI instruksi
    migrasi #8: "Pastikan payment booking dan payment SaaS tidak tercampur")."""
    invoice = billing_invoice_db.get_invoice(subscription_invoice_id)
    if invoice is None:
        return  # invoice sudah dihapus/tidak ada -- transaksi SNAP tetap tercatat apa adanya
    status_billing = _STATUS_KE_VOCAB_BILLING[status_baru]
    with billing_webhook._kunci_tenant(invoice["tenant_id"]):
        billing_webhook._terapkan_status_invoice(invoice, status_billing, sumber=sumber)


def _cascade_lifetime_license(lifetime_purchase_id: int, status_baru: str):
    """Domain LIFETIME_LICENSE (FITUR Program Afiliasi Sales/Marketing) --
    reuse TOTAL sales_db.tandai_status_lifetime() (kalau 'paid': SEKALIGUS
    meng-upgrade subscription tenant jadi akses permanen + catat komisi
    otomatis, lihat docstring modul itu) -- TIDAK ada logika bisnis baru
    ditulis di sini, pola SAMA PERSIS _cascade_booking()/
    _cascade_saas_billing() di atas. Status SNAP yang tidak dipetakan
    (seharusnya tidak pernah terjadi, lihat _STATUS_KE_PAYMENT_STATUS_LIFETIME)
    diabaikan diam-diam, BUKAN dilempar ke pemanggil (pola sama persis
    _cascade_booking() dkk -- cascade kegagalan tidak boleh menggagalkan
    pencatatan status transaksi SNAP itu sendiri)."""
    payment_status = _STATUS_KE_PAYMENT_STATUS_LIFETIME.get(status_baru)
    if payment_status is None:
        return
    try:
        sales_db.tandai_status_lifetime(lifetime_purchase_id, payment_status)
    except ValueError:
        pass  # transaksi Lifetime sudah tidak ada -- transaksi SNAP tetap tercatat apa adanya


# Pemetaan `latestTransactionStatus` (dokumen resmi VA & Direct Debit yang
# diberikan Owner, KEDUANYA memakai daftar kode yang sama) -> vocabulary
# status internal snap_payment_db.py. "04" (Refunded) SENGAJA TIDAK
# dipetakan -- snap_payment_db.STATUS_VALID tidak punya representasi refund
# (keputusan arsitektur sebelumnya: scope migrasi tidak menyebutkan refund
# sama sekali, TIDAK ditambahkan supaya tidak mengarang state yang tidak
# diminta) -- notifikasi berkode "04" akan DITOLAK dengan pesan jelas (lihat
# _map_latest_transaction_status()) supaya kelihatan perlu penanganan
# manual, BUKAN diam-diam disalahartikan jadi status lain yang keliru.
_STATUS_CODE_KE_INTERNAL = {
    "00": snap_payment_db.STATUS_PAID,       # Success
    "01": snap_payment_db.STATUS_PENDING,    # Initiated
    "02": snap_payment_db.STATUS_PENDING,    # Paying
    "03": snap_payment_db.STATUS_PENDING,    # Pending
    "05": snap_payment_db.STATUS_CANCELLED,  # Canceled
    "06": snap_payment_db.STATUS_FAILED,     # Failed
    "07": snap_payment_db.STATUS_EXPIRED,    # Not Found / Expired (dokumen Faspay memakai kode "07" dobel untuk 2 arti -- perlu klarifikasi Faspay, "Expired" dipakai di sini karena lebih actionable utk notifikasi push)
}


def _map_latest_transaction_status(status_code: str) -> str:
    if status_code not in _STATUS_CODE_KE_INTERNAL:
        raise ValueError(
            f"latestTransactionStatus SNAP Advance tidak didukung: {status_code!r}. "
            f"Kalau ini kode \"04\" (Refunded), sistem ini belum punya representasi status refund -- "
            f"perlu penanganan manual, lihat catatan snap_payment_db.STATUS_VALID."
        )
    return _STATUS_CODE_KE_INTERNAL[status_code]


def _map_payment_flag_status(payment_flag_status) -> str:
    """BUGFIX (dikonfirmasi dari error live "Cek Ulang ke Provider" --
    respons Inquiry Status VA sungguhan TIDAK memakai
    `additionalInfo.latestTransactionStatus` seperti payload webhook
    notifikasi, melainkan `paymentFlagStatus` LANGSUNG di virtualAccountData,
    lihat snap_advance_client.py::inquiry_status_va()). HANYA "00"
    (dikonfirmasi resmi = Success/sudah dibayar) yang dipetakan ke PAID --
    nilai lain (termasuk None/belum ada field ini sama sekali, mis. VA yang
    memang belum dibayar) dianggap masih PENDING, BUKAN error -- "Cek Ulang
    ke Provider" pada transaksi yang genuinely belum dibayar HARUS tetap
    berhasil (hanya melapor "belum ada perubahan"), bukan melempar
    exception."""
    if payment_flag_status == "00":
        return snap_payment_db.STATUS_PAID
    return snap_payment_db.STATUS_PENDING


JENIS_VALID = {"va", "qris", "direct_debit"}


def _ekstrak_notifikasi(payload: dict, jenis: str) -> tuple:
    """Payload VA Dynamic vs Direct Debit/QRIS BEDA BENTUK (dikonfirmasi
    dari dokumen resmi Faspay yang diberikan Owner):
    - VA Dynamic: transaksi diidentifikasi lewat `trxId` (BUKAN
      partnerReferenceNo), `latestTransactionStatus` bersarang di
      `additionalInfo`.
    - Direct Debit & QRIS: KEBETULAN SAMA PERSIS bentuk payload notifikasinya
      -- transaksi diidentifikasi lewat `originalPartnerReferenceNo`,
      `latestTransactionStatus` field TOP-LEVEL (BUKAN di dalam
      `additionalInfo` seperti VA -- beda dari VA, gampang salah kalau
      disamakan).
    `jenis` EKSPLISIT dari pemanggil (routers/snap_advance.py tahu persis
    endpoint mana yang dipukul, lihat catatan modul) -- TIDAK LAGI ditebak
    dari isi payload seperti sebelum path notification per-produk
    dikonfirmasi Faspay.
    Return (payment_reference, provider_transaction_id, status_code, paid_at)."""
    if jenis not in JENIS_VALID:
        raise ValueError(f"Jenis notifikasi SNAP Advance tidak dikenal: {jenis!r}.")
    info = payload.get("additionalInfo") or {}
    if jenis == "va":
        return (payload.get("trxId"), payload.get("paymentRequestId"),
                info.get("latestTransactionStatus"), info.get("paymentDate"))
    return (payload.get("originalPartnerReferenceNo"), payload.get("originalReferenceNo"),
            payload.get("latestTransactionStatus"), info.get("paymentDate"))


def _ekstrak_amount(payload: dict, jenis: str) -> tuple[int | None, str | None]:
    """BUGFIX KEAMANAN (audit "susuri menyeluruh" -- "SNAP webhook tidak
    cocokkan nominal pembayaran"): webhook Xpress lama (booking_gateway_webhook.py/
    billing_webhook.py) SELALU mencocokkan `bill_total` dari payload dengan
    nominal transaksi tersimpan SEBELUM mempercayai statusnya -- webhook
    SNAP Advance ini TIDAK PERNAH melakukan pengecekan yang sama. Risiko
    utamanya BUKAN pemalsuan (signature RSA tetap WAJIB valid dulu,
    butuh private key Faspay) melainkan Faspay mengirim notifikasi PAID
    untuk pembayaran SEBAGIAN atau nominal yang salah -- tanpa cek ini,
    transaksi tetap dianggap lunas PENUH.

    Nama field BEDA per jenis (lihat _ekstrak_notifikasi() di atas untuk
    pola serupa): `paidAmount` untuk VA, `amount` untuk QRIS/Direct Debit,
    keduanya berbentuk {"value": "...", "currency": "IDR"}. Return
    (None, None) (BUKAN (0, None)) kalau field ini tidak dikirim sama
    sekali ATAU bentuknya tidak bisa diparsing sebagai angka -- SENGAJA
    tidak menolak notifikasi semata-mata karena field ini kosong (beberapa
    notifikasi, mis. status non-final, tidak selalu menyertakannya).

    REVISI (audit payment gateway, Temuan #2): dulu caller HANYA
    membandingkan nominal kalau nilainya benar-benar ada (status PAID
    dengan nominal kosong/tidak valid LOLOS tanpa validasi sama sekali) --
    sekarang `currency` JUGA diekstrak (dulu tidak pernah dibaca walau
    sudah ada di docstring), dan proses_notifikasi() di bawah MEWAJIBKAN
    keduanya valid+cocok KHUSUS status PAID (lihat di sana) -- status
    non-final TETAP permisif seperti sebelumnya.

    BUGFIX (audit payment gateway lanjutan, Temuan #4): dulu memakai
    `round(float(nilai))` -- float BUKAN representasi presisi untuk
    nominal desimal (mis. "99999.6" bisa jadi genap/ganjil tergantung
    representasi biner-nya), dan round() MEMBULATKAN nominal pecahan jadi
    bilangan bulat yang BISA KEBETULAN cocok dengan nominal transaksi yang
    SEBENARNYA BEDA (mis. transaksi 100000, payload "99999.6" dibulatkan
    jadi 100000 -> LOLOS validasi padahal nominal sungguhan BEDA). IDR
    TIDAK PUNYA pecahan sama sekali -- nominal pecahan APA PUN SEKARANG
    ditolak TEGAS (diperlakukan sama seperti nilai tidak valid/tidak bisa
    diparsing, BUKAN dibulatkan) lewat Decimal (presisi EXACT dari string
    payload, bukan biner float) + pengecekan `to_integral_value()`."""
    field = payload.get("paidAmount") if jenis == "va" else payload.get("amount")
    if not isinstance(field, dict):
        return None, None
    currency = field.get("currency")
    nilai = field.get("value")
    if nilai is None:
        return None, currency
    try:
        desimal = Decimal(str(nilai))
    except (InvalidOperation, ValueError, TypeError):
        return None, currency
    if desimal != desimal.to_integral_value():
        return None, currency  # nominal pecahan -- TOLAK, JANGAN dibulatkan
    return int(desimal), currency


def balas_notifikasi(jenis: str, payload: dict) -> dict:
    """Body acknowledgment SESUAI dokumen resmi Faspay per jenis notifikasi
    -- WAJIB dipakai sebagai respons HTTP endpoint webhook (routers/
    snap_advance.py) SETELAH proses_notifikasi() sukses, BUKAN echo
    transaksi internal kita (bentuknya tidak dijamin cocok ekspektasi
    Faspay, berisiko Faspay mengira gagal & retry terus-menerus). `jenis`
    EKSPLISIT dari pemanggil (lihat _ekstrak_notifikasi())."""
    if jenis not in JENIS_VALID:
        raise ValueError(f"Jenis notifikasi SNAP Advance tidak dikenal: {jenis!r}.")
    if jenis == "va":
        return {
            "responseCode": "2002500", "responseMessage": "Successful",
            "virtualAccountData": {
                "partnerServiceId": payload.get("partnerServiceId"),
                "customerNo": payload.get("customerNo"),
                "virtualAccountNo": payload.get("virtualAccountNo"),
                "paymentRequestId": payload.get("paymentRequestId"),
                "paidAmount": payload.get("paidAmount"),
            },
        }
    if jenis == "qris":
        return {"responseCode": "2005200", "responseMessage": "Request has been processed successfully"}
    return {"responseCode": "2005600", "responseMessage": "Request has been processed successfully"}


def proses_notifikasi(raw_body: str, signature_header: str, timestamp_header: str, jenis: str, path: str) -> dict:
    """Envelope luar webhook -- memverifikasi signature (mencakup `path`
    endpoint resmi yang dipukul, WAJIB untuk formula stringToSign SNAP,
    lihat gateway_client_base.py::sign_sha256_rsa()), mem-parsing payload
    VA/Direct Debit/QRIS SESUAI `jenis` (lihat _ekstrak_notifikasi()), lalu
    memanggil terapkan_status_transaksi() (CORE, sudah diuji penuh sejak
    awal). `jenis`/`path` dioper EKSPLISIT oleh routers/snap_advance.py
    (satu endpoint per produk, lihat catatan modul) -- E-Wallet (audit
    lanjutan #4, kategori channel di dalam Direct Debit, BUKAN produk
    terpisah) TERCAKUP lewat jenis "direct_debit" yang sama, tidak ada
    handler tersendiri."""
    # BUGFIX-guard SENGAJA di posisi ini (SEBELUM parsing payload apa pun):
    # signature WAJIB divalidasi dulu sebelum satu field pun dari body
    # dipercaya -- pola SAMA PERSIS booking_gateway_webhook.py::
    # proses_notifikasi() (verifikasi_signature() dipanggil SEBELUM
    # get_transaksi_by_order_id()). verifikasi_signature_webhook() return
    # False (BUKAN exception) baik untuk "belum dikonfigurasi" MAUPUN
    # "signature tidak valid" -- KEDUANYA ditolak sama (pola sama persis
    # gateway_client_base.py::verify_sha512() dkk).
    if not snap_advance_client.verifikasi_signature_webhook(raw_body, signature_header, timestamp_header, path=path):
        raise ValueError("Signature Payment Notification SNAP Advance tidak valid atau belum dikonfigurasi.")
    payload = json.loads(raw_body)
    payment_reference, provider_transaction_id, status_code, paid_at = _ekstrak_notifikasi(payload, jenis)
    if not payment_reference:
        raise ValueError("Payload notifikasi SNAP Advance tidak berisi referensi transaksi.")
    transaksi = snap_payment_db.get_transaksi_by_reference(payment_reference)
    if transaksi is None:
        raise ValueError(f"payment_reference tidak dikenal: {payment_reference}")
    # BUGFIX (audit "susuri menyeluruh" -- "status catatan webhook keliru"):
    # SEBELUMNYA catat_webhook_diterima(berhasil=True) ditulis SEBELUM
    # _map_latest_transaction_status() -- untuk kode "04" (Refund) atau
    # kode yang tidak dikenal, fungsi itu melempar ValueError (request
    # dibalas 400), TAPI kolom audit webhook_processing_status TETAP
    # tercatat "diterima_sukses", menyesatkan saat troubleshooting.
    # Dipindah ke SETELAH mapping status berhasil (dan setelah cek nominal
    # di bawah) -- notifikasi yang DITOLAK sekarang TIDAK tercatat sebagai
    # "diterima_sukses" sama sekali. Dipindah LEBIH AWAL (SEBELUM cek
    # nominal, dulu SESUDAH) -- Temuan #2 butuh tahu status_baru DULU
    # untuk menentukan seberapa ketat validasi nominal di bawah.
    status_baru = _map_latest_transaction_status(status_code)
    # BUGFIX KEAMANAN -- lihat docstring _ekstrak_amount() di atas.
    nominal_payload, currency_payload = _ekstrak_amount(payload, jenis)
    if status_baru == snap_payment_db.STATUS_PAID:
        # REVISI (audit payment gateway, Temuan #2): notifikasi PAID WAJIB
        # membawa nominal+currency yang valid DAN cocok -- BEDA dari status
        # non-final (PENDING dkk) di cabang else di bawah, yang boleh
        # tidak menyertakan field ini sama sekali (lihat docstring
        # _ekstrak_amount()). Tanpa pengetatan ini, notifikasi PAID dengan
        # nominal kosong/tidak valid/mata uang bukan IDR lolos tanpa
        # validasi apa pun, transaksi tetap dianggap lunas PENUH.
        if nominal_payload is None:
            raise ValueError("Notifikasi PAID dari Faspay tanpa nominal pembayaran yang valid -- ditolak.")
        if currency_payload != "IDR":
            raise ValueError(f"Notifikasi PAID dari Faspay dengan mata uang bukan IDR ({currency_payload!r}) -- ditolak.")
        if nominal_payload != int(transaksi["amount"]):
            raise ValueError(
                f"Nominal pembayaran dari Faspay tidak cocok dengan transaksi "
                f"(payload={nominal_payload}, transaksi={transaksi['amount']})."
            )
    elif nominal_payload is not None and nominal_payload != int(transaksi["amount"]):
        # Status non-final yang KEBETULAN menyertakan nominal -- tetap
        # divalidasi kalau ada (perilaku lama, dipertahankan), tapi tidak
        # diwajibkan seperti PAID di atas.
        raise ValueError(
            f"Nominal pembayaran dari Faspay tidak cocok dengan transaksi "
            f"(payload={nominal_payload}, transaksi={transaksi['amount']})."
        )
    snap_payment_db.catat_webhook_diterima(transaksi["id"], raw_body, berhasil=True)
    return terapkan_status_transaksi(transaksi, status_baru, sumber="webhook",
                                      provider_transaction_id=provider_transaction_id, paid_at=paid_at)


def rekonsiliasi_manual(transaksi_id: int, tenant_id: int) -> dict:
    """AUDIT: jalur RESMI untuk transaksi SNAP yang macet karena webhook
    TIDAK PERNAH sampai sama sekali -- dipakai tombol "Cek Ulang ke
    Provider" (routers/booking.py & routers/billing.py, KEDUANYA lewat
    fungsi generik ini karena satu baris snap_payment_transactions sudah
    cukup mengenali domainnya sendiri lewat transaction_type). Pola SAMA
    PERSIS billing_webhook.rekonsiliasi_manual()/booking_gateway_webhook.
    rekonsiliasi_manual() -- TIDAK memerlukan verifikasi signature
    (panggilan KELUAR ke provider memakai private key server sendiri,
    BUKAN data masuk dari luar), tetap lewat terapkan_status_transaksi()
    yang SAMA PERSIS dipakai webhook resmi.

    REVISI (FITUR BARU E-Wallet via Direct Debit, PERMINTAAN Owner):
    channel="direct_debit" SEKARANG BISA dipakai checkout (lihat
    payment_provider_client.py) -- TAPI rekonsiliasi MANUAL untuk channel
    ini (fungsi ini) SENGAJA TETAP TIDAK diimplementasikan (lihat cabang
    `else` di bawah, pesan error khusus) -- field respons SNAP Direct
    Debit Status (servis 55) yang menandakan "sudah dibayar" BELUM
    dikonfirmasi byte-demi-byte seperti paymentFlagStatus (VA)/
    latestTransactionStatus (QRIS) sudah dikonfirmasi, jadi SENGAJA tidak
    ditebak untuk kode yang menyentuh uang sungguhan. Status transaksi
    E-Wallet TETAP ter-update OTOMATIS lewat webhook notifikasi resmi
    Faspay (proses_notifikasi() di atas, JENIS_VALID SUDAH mencakup
    "direct_debit") -- jalur SATU-SATUNYA yang dipakai untuk channel ini
    SEKARANG, "Saya Sudah Bayar"/"I've Paid" customer akan menampilkan
    pesan error yang jelas (BUKAN crash) kalau dipencet untuk transaksi
    E-Wallet."""
    transaksi = snap_payment_db.get_transaksi(transaksi_id, tenant_id=tenant_id)
    if transaksi is None:
        raise ValueError("Transaksi tidak ditemukan.")

    if (transaksi["transaction_type"] == snap_payment_db.TRANSACTION_TYPE_POS
            and transaksi["status"] in (snap_payment_db.STATUS_PAID, snap_payment_db.STATUS_FAILED,
                                       snap_payment_db.STATUS_EXPIRED, snap_payment_db.STATUS_CANCELLED)):
        return terapkan_status_transaksi(transaksi, transaksi["status"], sumber="rekonsiliasi_manual")

    if transaksi["channel"] == "va":
        # BUGFIX (audit payment gateway lanjutan, Temuan #1): guard ini
        # SEBELUMNYA hanya berlaku untuk TRANSACTION_TYPE_POS -- untuk
        # BOOKING/SAAS_BILLING yang create-transaction-nya TIMEOUT
        # (va_number TIDAK PERNAH tersimpan, lihat routers/booking.py::
        # _checkout_gateway_booking()/routers/billing.py::_proses_checkout()),
        # kode di bawah akan memanggil virtual_account_no[:8] dengan
        # va_number=None dan CRASH (TypeError), BUKAN error yang jelas.
        # Inquiry Status VA Faspay (dokumen resmi, lihat
        # snap_advance_client.py::inquiry_status_va()) WAJIB virtualAccountNo
        # -- TIDAK ADA cara mengecek status tanpanya -- jadi guard ini
        # SEKARANG berlaku untuk SEMUA transaction_type, bukan cuma POS.
        if not transaksi.get("va_number"):
            raise ValueError("Nomor VA belum tersedia; status pembayaran tidak dapat diperiksa otomatis. Hubungi operator.")
        # Fitur multi-bank VA: channel_code WAJIB dari baris transaksi ini
        # SENDIRI (bank yang benar-benar dipakai saat dibuat), BUKAN config
        # Super Admin saat ini -- Super Admin bisa saja sudah menonaktifkan/
        # ganti daftar bank aktif sejak transaksi ini dibuat.
        hasil_provider = snap_advance_client.cek_status_transaksi(
            transaksi["payment_reference"], channel="va", virtual_account_no=transaksi["va_number"],
            channel_code=transaksi["channel_code"],
        )
        # BUGFIX: Inquiry Status VA sungguhan memakai `paymentFlagStatus`
        # (lihat _map_payment_flag_status() di atas) -- BUKAN
        # `additionalInfo.latestTransactionStatus` (itu field payload
        # webhook notifikasi, beda respons/beda endpoint).
        status_baru = _map_payment_flag_status(hasil_provider.get("paymentFlagStatus"))
    elif transaksi["channel"] == "qris":
        # BUGFIX (audit payment gateway lanjutan, Temuan #1): sama seperti
        # cabang VA di atas -- guard ini SEKARANG berlaku untuk SEMUA
        # transaction_type (bukan cuma POS). Query Payment QRIS Faspay
        # (dokumen resmi, snap_advance_client.py::query_payment_qris())
        # WAJIB originalReferenceNo (provider_transaction_id) -- TIDAK ADA
        # cara mengecek status QRIS yang create-transaction-nya timeout
        # (provider_transaction_id TIDAK PERNAH tersimpan) hanya dengan
        # payment_reference saja.
        if not transaksi.get("provider_transaction_id"):
            raise ValueError("Referensi provider belum tersedia; status pembayaran tidak dapat diperiksa otomatis. Hubungi operator.")
        # BUGFIX (audit payment gateway, Temuan #4): channel_code QRIS
        # WAJIB dari baris transaksi ini SENDIRI (snapshot saat transaksi
        # dibuat, lihat routers/booking.py::_checkout_gateway_booking() dan
        # routers/billing.py::_proses_checkout()), BUKAN config Super Admin
        # SAAT INI -- pola SAMA PERSIS cabang VA di atas. Fallback ke config
        # Super Admin HANYA untuk baris lama (dibuat SEBELUM perbaikan ini,
        # channel_code masih NULL) supaya transaksi QRIS lama tetap bisa
        # direkonsiliasi, bukan tiba-tiba error.
        channel_code_qris = transaksi.get("channel_code") \
            or snap_advance_db.qris_channel_code_awal()
        hasil_provider = snap_advance_client.cek_status_transaksi(
            transaksi["payment_reference"], channel="qris",
            original_reference_no=transaksi["provider_transaction_id"],
            channel_code=channel_code_qris,
        )
        status_code = hasil_provider.get("latestTransactionStatus")
        status_baru = _map_latest_transaction_status(status_code)
    elif transaksi["channel"] == "direct_debit":
        # Lihat docstring fungsi ini -- SENGAJA tidak coba cek status manual
        # (field respons Faspay belum terkonfirmasi), pesan khusus supaya
        # customer tidak melihat teks internal "channel tidak didukung".
        raise ValueError(
            "Pengecekan manual belum tersedia untuk E-Wallet -- status akan "
            "diperbarui otomatis begitu notifikasi pembayaran dari Faspay diterima. "
            "Kalau sudah membayar tapi status belum berubah, hubungi admin toko."
        )
    else:
        raise ValueError(f"Rekonsiliasi manual belum didukung untuk channel {transaksi['channel']!r}.")

    return terapkan_status_transaksi(transaksi, status_baru, sumber="rekonsiliasi_manual")
