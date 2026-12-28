"""faspay_settlement_db.py — Settlement Faspay per Terminal (Tenant)
=============================================================================
"Terminal" = Tenant (keputusan eksplisit Owner) -- fokus HANYA transaksi
Faspay SNAP Advance (snap_payment_transactions/snap_payment_db.py), TIDAK
menyentuh modul Xpress v4 (booking_payment_transactions/subscription_invoices)
maupun flow checkout/webhook/return URL/polling SNAP yang sudah ada sama
sekali -- modul ini MURNI membaca snap_payment_transactions (sumber data
yang SUDAH ADA & teruji) lalu menambah lapisan closing/rekonsiliasi baru di
atasnya.

DUA TAHAP pencocokan (SESUAI instruksi: real-time TIDAK boleh menganggap
data Faspay tersedia langsung, H+1 baru rekonsiliasi final):

1. REAL-TIME (buat_settlement(), saat closing diajukan) -- MURNI mengecek
   konsistensi data LOKAL kita sendiri (hasil webhook Payment Notification
   yang sudah masuk): transaksi yang statusnya SUDAH final (PAID/FAILED/
   EXPIRED/CANCELLED) dianggap "match", yang masih menggantung (CREATED/
   PENDING -- webhook belum/tidak pernah sampai) ditandai "pending_faspay"
   (WARNING). TIDAK memanggil Faspay sama sekali di tahap ini.

2. H+1 (jalankan_rekonsiliasi_h1(), MANUAL dipicu Super Admin -- proyek ini
   TIDAK punya infrastruktur scheduler/cron sama sekali, pola konsisten
   dengan "Cek Ulang ke Provider" yang sudah ada di booking.py) -- untuk
   TIAP transaksi, panggil Inquiry API SNAP Advance yang SUDAH
   diimplementasikan sungguhan (snap_advance_client.inquiry_status_va()/
   query_payment_qris()/status_direct_debit(), dikonfirmasi 1:1 ke dokumen
   resmi Faspay) sebagai sumber independen, lalu bandingkan nominal/status/
   reference terhadap data lokal.

KETERBATASAN JUJUR (BUKAN diselesaikan dengan menebak):
- "Missing in Terminal Settlement" (Faspay punya transaksi yang TIDAK kita
  ketahui) TIDAK bisa dideteksi -- Inquiry SNAP Advance yang terdokumentasi
  HANYA lookup-per-referensi (per transaksi kita SUDAH tahu), BUKAN endpoint
  daftar/laporan settlement per periode. Kategori ini TIDAK PERNAH
  dihasilkan modul ini.
- Item channel "direct_debit"/"ewallet" butuh `channel_code` spesifik (1
  dari 14 kode resmi) yang DIPILIH SAAT PEMBAYARAN DIBUAT tapi TIDAK
  tersimpan per-transaksi di snap_payment_transactions (gap skema yang SUDAH
  ADA sebelum modul ini, BUKAN diperkenalkan di sini) -- item kategori ini
  ditandai "tidak_bisa_dicek" di H+1, TIDAK ditebak channel_code-nya.
- QRIS memakai `snap_qris_channel_code` KONFIGURASI PLATFORM SAAT INI
  (bukan snapshot per-transaksi -- kolom itu juga tidak ada) sebagai
  best-effort; kalau Super Admin mengubah default ini SETELAH transaksi
  lama dibuat, Inquiry H+1 transaksi lama bisa salah channel -- item
  tersebut akan gagal Inquiry dan masuk "tidak_bisa_dicek", BUKAN
  disalahartikan diam-diam."""

import logging
import re
import threading
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import gateway_client_base as core
import snap_advance_client
import snap_advance_db
import snap_payment_db
import snap_webhook
import tenant_db
from database import get_conn

logger = logging.getLogger("mugen.faspay_settlement")

STATUS_RECONCILED = "RECONCILED"
STATUS_WARNING = "WARNING"
STATUS_FINAL_MISMATCH = "FINAL_MISMATCH"
STATUS_VALID = {STATUS_RECONCILED, STATUS_WARNING, STATUS_FINAL_MISMATCH}

MATCH_MATCH = "match"
MATCH_PENDING_FASPAY = "pending_faspay"

H1_FINAL_MATCH = "final_match"
# Didefinisikan untuk kelengkapan skema (UI perlu tahu kategori ini ADA)
# TAPI TIDAK PERNAH dihasilkan modul ini saat ini -- snap_advance_client.py
# belum membedakan "Faspay bilang referensi tidak ditemukan" dari error lain
# (GatewayRequestError generik untuk SEMUA responseCode gagal), jadi
# _cek_transaksi_ke_faspay() TIDAK menebak sebuah error berarti "missing di
# Faspay" -- selalu jatuh ke H1_TIDAK_BISA_DICEK yang jujur.
H1_MISSING_DI_FASPAY = "missing_di_faspay"
H1_AMOUNT_MISMATCH = "amount_mismatch"
H1_STATUS_MISMATCH = "status_mismatch"
H1_REFERENCE_MISMATCH = "reference_mismatch"
H1_TIDAK_BISA_DICEK = "tidak_bisa_dicek"
# Hasil pemeriksaan ke Payment Gateway yang BARU (pemeriksaan otomatis tiap malam):
# - dipastikan_tidak_dibayar: transaksi yang di Rivoir belum final (menunggu) /
#   sudah kita tutup, dan Payment Gateway memastikan memang TIDAK dibayar
#   (atau masa berlakunya sudah habis tanpa pembayaran). Bukan masalah.
# - dibayar_terlambat: Rivoir sudah menutup transaksi (kedaluwarsa 15 menit /
#   gagal / dibatalkan) TAPI Payment Gateway mencatat sudah DIBAYAR -- uang
#   masuk, booking sudah dibatalkan. Perlu tindakan.
# - belum_tercatat: Rivoir masih menunggu, Payment Gateway mencatat sudah
#   DIBAYAR (kabar pembayaran tidak pernah sampai). Perlu tindakan.
# - belum_final: Payment Gateway belum memberi hasil akhir (kode QR/VA masih
#   berlaku) -> diperiksa ulang malam berikutnya.
H1_DIPASTIKAN_TIDAK_DIBAYAR = "dipastikan_tidak_dibayar"
H1_DIBAYAR_TERLAMBAT = "dibayar_terlambat"
H1_BELUM_TERCATAT = "belum_tercatat"
H1_BELUM_FINAL = "belum_final"
# gagal_cek_sementara: pemanggilan ke Payment Gateway gagal karena gangguan
# sambungan/timeout -> diperiksa ulang malam berikutnya (bukan masalah data).
H1_GAGAL_CEK_SEMENTARA = "gagal_cek_sementara"
TANDA_SEMENTARA = "[sementara] "  # awalan pesan error sementara dari _cek_transaksi_ke_faspay()
H1_AMAN = {H1_FINAL_MATCH, H1_DIPASTIKAN_TIDAK_DIBAYAR}
H1_DIULANG = {H1_BELUM_FINAL, H1_GAGAL_CEK_SEMENTARA}  # diperiksa ulang malam berikutnya
H1_PERLU_TINDAKAN = {H1_DIBAYAR_TERLAMBAT, H1_BELUM_TERCATAT}

# Channel SNAP yang Inquiry-nya SUDAH diimplementasikan sungguhan (lihat
# snap_advance_client.py) -- "ewallet" DISPATCH lewat status_direct_debit()
# yang sama (E-Wallet = kategori channel di dalam Direct Debit, BUKAN
# produk terpisah, lihat catatan snap_advance_client.py audit lanjutan #4).
_CHANNEL_BISA_DICEK_LANGSUNG = {"va"}  # qris/direct_debit/ewallet perlu channel_code, lihat _cek_transaksi_ke_faspay()

# BUGFIX (laporan Owner: jam di beberapa fitur tidak mengikuti WIB) -- _now()
# SEBELUMNYA memakai datetime.now() polos (jam SISTEM SERVER, Render = UTC,
# 7 jam di belakang WIB) untuk submitted_at. _bisa_h1() di bawah membaca
# tanggal KALENDER dari submitted_at itu untuk aturan "H+1" -- kalau
# submitted_at tersimpan tanpa offset zona waktu, tanggal kalendernya bisa
# salah (mundur satu hari) persis di jendela tengah malam-07:00 WIB. now()
# dengan offset eksplisit (+07:00) menjaga keduanya (penyimpanan & _bisa_h1()
# di bawah) konsisten memakai tanggal kalender WIB, sama seperti catatan WIB
# di booking_db.py.
WIB = ZoneInfo("Asia/Jakarta")


def _now() -> str:
    return datetime.now(WIB).isoformat(timespec="seconds")


UTC = ZoneInfo("UTC")
JEDA_WIB_JAM = 7


def _rentang_utc_untuk_tanggal_wib(tanggal: str) -> tuple:
    """`snap_payment_transactions.created_at` disimpan NAIF dalam UTC (server
    Render berjalan di UTC, `datetime.now()` polos) -- terbukti dari data
    produksi (pos_transaksi.jam 20:27 WIB <-> created_at 13:27). Satu hari
    WIB 'tanggal' = [tanggal-1 17:00:00 UTC, tanggal 17:00:00 UTC). Tanpa
    konversi ini transaksi jam 00:00-07:00 WIB masuk hari sebelumnya."""
    hari = datetime.strptime(tanggal, "%Y-%m-%d").date()
    mulai = (hari - timedelta(days=1)).isoformat() + "T17:00:00"
    akhir = hari.isoformat() + "T17:00:00"
    return mulai, akhir


def _tanggal_wib_dari_created_at(created_at: str):
    """'2026-12-26T13:27:56' (UTC naif) -> date WIB (2026-12-26)."""
    try:
        w = datetime.fromisoformat(created_at)
    except (TypeError, ValueError):
        return None
    return (w + timedelta(hours=JEDA_WIB_JAM)).date()


# Transaksi yang QR/VA-nya TIDAK PERNAH terbit (gagal saat create ke Payment
# Gateway; dicatat FAILED dengan sumber "create_gagal") tidak ada di sisi
# Payment Gateway, jadi tidak ikut direkap -- bukan transaksi yang "ditolak
# bank pelanggan", dan tidak ada uang/pemeriksaan yang perlu dicocokkan.
_SQL_BUKAN_CREATE_GAGAL = (
    "NOT (status = 'FAILED' AND provider_transaction_id IS NULL AND EXISTS ("
    "SELECT 1 FROM snap_payment_status_log l WHERE l.transaction_id = snap_payment_transactions.id "
    "AND l.sumber = 'create_gagal'))"
)


def _ambil_transaksi_tenant_tanggal(tenant_id: int, tanggal: str) -> list:
    """`tanggal`: 'YYYY-MM-DD' (hari WIB). Filter `created_at` (BUKAN
    paid_at) supaya "seluruh transaksi pada tanggal tersebut" ikut mencakup
    yang masih pending/gagal, bukan cuma yang berhasil dibayar (pola sama
    seperti transaction_report_db.py::list_transactions() untuk filter
    tanggal)."""
    mulai, akhir = _rentang_utc_untuk_tanggal_wib(tanggal)
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM snap_payment_transactions WHERE tenant_id = ? "
            f"AND created_at >= ? AND created_at < ? AND {_SQL_BUKAN_CREATE_GAGAL} ORDER BY id ASC",
            (tenant_id, mulai, akhir),
        ).fetchall()
        return [dict(r) for r in rows]


def _hitung_item_realtime(transaksi: dict) -> tuple:
    """Return (match_status, match_detail) MURNI dari data lokal -- TIDAK
    memanggil Faspay (lihat catatan modul, tahap real-time)."""
    if transaksi["status"] in snap_payment_db.STATUS_FINAL:
        return MATCH_MATCH, None
    return MATCH_PENDING_FASPAY, (
        f"Status lokal masih '{transaksi['status']}' -- belum ada notifikasi "
        f"final dari Faspay saat closing ini diajukan."
    )


def preview_settlement(tenant_id: int, tanggal: str) -> dict:
    """Dipanggil endpoint GET preview (TIDAK menulis apa pun) -- terminal
    melihat daftar & total SEBELUM benar-benar Submit Settlement."""
    transaksi_list = _ambil_transaksi_tenant_tanggal(tenant_id, tanggal)
    items = []
    jumlah_match = 0
    jumlah_warning = 0
    for t in transaksi_list:
        match_status, match_detail = _hitung_item_realtime(t)
        if match_status == MATCH_MATCH:
            jumlah_match += 1
        else:
            jumlah_warning += 1
        items.append({
            "snap_transaction_id": t["id"], "order_id": t["payment_reference"],
            "reference_id_provider": t["provider_transaction_id"], "payment_method": t["channel"],
            "nominal": t["amount"], "status_pembayaran": t["status"], "timestamp_transaksi": t["created_at"],
            "match_status": match_status, "match_detail": match_detail,
        })
    return {
        "tanggal": tanggal, "jumlah_transaksi": len(items),
        "total_nominal": sum(t["amount"] for t in transaksi_list),
        "jumlah_match": jumlah_match, "jumlah_warning": jumlah_warning,
        "status_rekonsiliasi": STATUS_WARNING if jumlah_warning else STATUS_RECONCILED,
        "items": items,
    }


def hari_ini_wib() -> str:
    return datetime.now(WIB).date().isoformat()


def preview_hari_berjalan(tenant_id: int) -> dict:
    """Transaksi HARI INI (WIB) milik satu toko dalam bentuk yang sama dengan
    rincian rekap (kategori, keterangan, nomor transaksi, nama customer),
    TANPA menyimpan apa pun. Rekap resmi baru dibuat pukul 00.05 WIB besok
    dan baru diperiksa ke Payment Gateway malam harinya."""
    tanggal = hari_ini_wib()
    ringkas = preview_settlement(tenant_id, tanggal)
    settlement = {
        "id": None, "tenant_id": tenant_id, "tanggal": tanggal, "belum_direkap": True,
        "jumlah_transaksi": ringkas["jumlah_transaksi"], "total_nominal": ringkas["total_nominal"],
        "jumlah_match": ringkas["jumlah_match"], "jumlah_warning": ringkas["jumlah_warning"],
        "status_rekonsiliasi": ringkas["status_rekonsiliasi"], "submitted_at": None,
        "h1_dijalankan_at": None, "items": ringkas["items"],
    }
    with get_conn() as conn:
        transaksi_map, booking_map, pos_map = _peta_referensi(conn, settlement["items"])
    _perkaya_settlement(settlement, transaksi_map, booking_map, pos_map)
    settlement["status_tampil_label"] = "Belum Direkap"
    settlement["keterangan_status"] = "Transaksi akan direkap otomatis oleh sistem."
    return settlement


def sudah_ada_settlement(tenant_id: int, tanggal: str) -> bool:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id FROM faspay_settlements WHERE tenant_id = ? AND tanggal = ?", (tenant_id, tanggal),
        ).fetchone()
        return row is not None


def buat_settlement(tenant_id: int, tenant_nama: str, tanggal: str, user: dict, submitted_at: str = None) -> dict:
    """Submit Settlement -- SEKALI dibuat, TIDAK ADA endpoint UPDATE/DELETE
    untuk tenant sama sekali (immutable dari sisi terminal, sesuai
    spesifikasi "settlement dikunci dan tidak dapat diubah oleh terminal").
    Menolak (ValueError) kalau tenant ini SUDAH submit untuk tanggal yang
    sama -- satu closing per tenant per hari, pola sama seperti tutup_hari()
    di manual_customer_db.py."""
    if sudah_ada_settlement(tenant_id, tanggal):
        raise ValueError(f"Settlement Faspay untuk tanggal {tanggal} sudah pernah diajukan tenant ini.")

    ringkas = preview_settlement(tenant_id, tanggal)
    now = submitted_at or _now()
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO faspay_settlements "
            "(tenant_id, tenant_nama, tanggal, dibuat_oleh_user_id, dibuat_oleh_nama, "
            "jumlah_transaksi, total_nominal, jumlah_match, jumlah_warning, jumlah_final_mismatch, "
            "status_rekonsiliasi, submitted_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
            (tenant_id, tenant_nama, tanggal, user["id"], user.get("username") or "-",
             ringkas["jumlah_transaksi"], ringkas["total_nominal"], ringkas["jumlah_match"],
             ringkas["jumlah_warning"], ringkas["status_rekonsiliasi"], now),
        )
        settlement_id = cur.lastrowid
        for it in ringkas["items"]:
            conn.execute(
                "INSERT INTO faspay_settlement_items "
                "(settlement_id, snap_transaction_id, order_id, reference_id_provider, payment_method, "
                "nominal, status_pembayaran, timestamp_transaksi, match_status, match_detail) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (settlement_id, it["snap_transaction_id"], it["order_id"], it["reference_id_provider"],
                 it["payment_method"], it["nominal"], it["status_pembayaran"], it["timestamp_transaksi"],
                 it["match_status"], it["match_detail"]),
            )
    return get_settlement(settlement_id)


# ---------------------------------------------------------------------------
# Settlement OTOMATIS harian (PERMINTAAN Owner: tenant tidak perlu ingat
# men-submit, tidak ada hari yang terlewat) -- dipicu cron EKSTERNAL jam
# 00:05 WIB (routers/cron_settlement_faspay.py).
# ---------------------------------------------------------------------------

# Hari ke belakang yang dikejar tiap menjalankan (di luar kemarin): kalau
# panggilan cron semalam gagal, hari itu tetap dibuatkan di panggilan
# berikutnya. Dibatasi supaya jalan pertama TIDAK membanjiri riwayat lama.
HARI_SUSULAN_OTOMATIS = 3

# `dibuat_oleh_user_id` NOT NULL -- 0 = bukan user (sistem).
USER_SISTEM = {"id": 0, "username": "Sistem (otomatis)"}


def jalankan_settlement_otomatis(hari_susulan: int = HARI_SUSULAN_OTOMATIS) -> dict:
    """Buat settlement untuk setiap (tenant, tanggal) yang PUNYA transaksi
    Faspay SNAP dan BELUM punya settlement, untuk tanggal SEBELUM hari ini
    WIB (hari yang masih berjalan belum selesai, tidak pernah disettle di
    sini) sampai `hari_susulan` hari ke belakang.

    Idempoten: pasangan yang sudah punya settlement (otomatis MAUPUN manual
    tenant) dilewati. Hari tanpa transaksi tidak dibuatkan baris. Satu
    tenant/tanggal gagal TIDAK menghentikan yang lain -- dicatat log &
    dilanjutkan (pola SAMA data_purge_db/absensi_reminder_db).

    `submitted_at` diisi akhir tanggal settlement itu sendiri (23:59:59 WIB),
    BUKAN waktu cron berjalan: aturan H+1 (_bisa_h1()) membaca tanggal dari
    submitted_at, sehingga rekonsiliasi H+1 settlement otomatis bisa
    dijalankan mulai hari berikutnya sesuai spesifikasi -- bukan tertunda
    satu hari lagi karena cron berjalan lewat tengah malam."""
    hari_ini = datetime.now(WIB).date()
    # Awal hari WIB D = (D-1) 17:00 UTC (created_at naif UTC, lihat
    # _rentang_utc_untuk_tanggal_wib()). Ambil hanya yang SEBELUM hari ini
    # WIB dan dalam jendela susulan, lalu kelompokkan per tanggal WIB.
    awal_jendela, _ = _rentang_utc_untuk_tanggal_wib((hari_ini - timedelta(days=hari_susulan)).isoformat())
    awal_hari_ini, _ = _rentang_utc_untuk_tanggal_wib(hari_ini.isoformat())
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT DISTINCT tenant_id, created_at FROM snap_payment_transactions "
            f"WHERE created_at >= ? AND created_at < ? AND {_SQL_BUKAN_CREATE_GAGAL}",
            (awal_jendela, awal_hari_ini),
        ).fetchall()
    unik = set()
    for r in rows:
        tgl = _tanggal_wib_dari_created_at(r["created_at"])
        if tgl is not None and tgl < hari_ini:
            unik.add((r["tenant_id"], tgl.isoformat()))
    pasangan = sorted(unik, key=lambda x: (x[1], x[0]))

    ringkasan = {"diperiksa": len(pasangan), "dibuat": 0, "sudah_ada": 0, "tenant_tidak_aktif": 0, "gagal": 0}
    for tenant_id, tanggal in pasangan:
        try:
            tenant = tenant_db.get_tenant(tenant_id)
            if not tenant or tenant.get("status") != "aktif":
                ringkasan["tenant_tidak_aktif"] += 1
                continue
            if sudah_ada_settlement(tenant_id, tanggal):
                ringkasan["sudah_ada"] += 1
                continue
            buat_settlement(tenant_id, tenant["nama_barbershop"], tanggal, USER_SISTEM,
                            submitted_at=f"{tanggal}T23:59:59+07:00")
            ringkasan["dibuat"] += 1
        except ValueError:
            ringkasan["sudah_ada"] += 1  # kalah balapan dengan submit lain di detik yang sama
        except Exception as e:
            ringkasan["gagal"] += 1
            logger.error("Settlement otomatis GAGAL tenant_id=%s tanggal=%s: %s: %s",
                         tenant_id, tanggal, type(e).__name__, e, exc_info=True)
    return ringkasan


def _peta_referensi(conn, items: list) -> tuple:
    """(transaksi_map, booking_map, pos_map) untuk memperkaya item rekap."""
    transaksi_map = {}
    ids = [i["snap_transaction_id"] for i in items]
    if ids:
        marks = ",".join("?" for _ in ids)
        trx_rows = conn.execute(
            "SELECT id, created_at, expired_at, transaction_type, booking_id, pos_transaksi_id, "
            f"subscription_invoice_id, lifetime_purchase_id FROM snap_payment_transactions WHERE id IN ({marks})", ids,
        ).fetchall()
        transaksi_map = {r["id"]: dict(r) for r in trx_rows}
    booking_map, pos_map = {}, {}
    booking_ids = sorted({t["booking_id"] for t in transaksi_map.values() if t.get("booking_id")})
    if booking_ids:
        marks_b = ",".join("?" for _ in booking_ids)
        booking_map = {r["id"]: dict(r) for r in conn.execute(
            f"SELECT id, customer_nama, tanggal, jam_mulai FROM bookings WHERE id IN ({marks_b})", booking_ids,
        ).fetchall()}
    pos_ids = sorted({t["pos_transaksi_id"] for t in transaksi_map.values() if t.get("pos_transaksi_id")})
    if pos_ids:
        marks_p = ",".join("?" for _ in pos_ids)
        pos_map = {r["id"]: dict(r) for r in conn.execute(
            f"SELECT id, tanggal, dibuat_oleh FROM pos_transaksi WHERE id IN ({marks_p})", pos_ids,
        ).fetchall()}
    return transaksi_map, booking_map, pos_map


def get_settlement(settlement_id: int, tenant_id: int = None) -> dict | None:
    """`tenant_id` diisi dari endpoint tenant-login (isolasi Tenant ->
    Terminal -> Periode) -- None untuk Super Admin, pola sama persis
    booking_gateway_db.get_transaksi()."""
    with get_conn() as conn:
        if tenant_id is not None:
            row = conn.execute(
                "SELECT * FROM faspay_settlements WHERE id = ? AND tenant_id = ?", (settlement_id, tenant_id),
            ).fetchone()
        else:
            row = conn.execute("SELECT * FROM faspay_settlements WHERE id = ?", (settlement_id,)).fetchone()
        if row is None:
            return None
        settlement = dict(row)
        items = conn.execute(
            "SELECT * FROM faspay_settlement_items WHERE settlement_id = ? ORDER BY id ASC", (settlement_id,),
        ).fetchall()
        settlement["items"] = [dict(i) for i in items]
        transaksi_map, booking_map, pos_map = _peta_referensi(conn, settlement["items"])
    _perkaya_settlement(settlement, transaksi_map, booking_map, pos_map)
    return settlement


# ---------------------------------------------------------------------------
# Penjelasan berbahasa biasa untuk tenant & Super Admin (PERMINTAAN Owner:
# kata-kata mudah dipahami, tidak ambigu soal penyebab -- pelanggan tidak
# membayar vs masalah data; istilah "Faspay" diganti "Payment Gateway").
# Murni TAMPILAN: dihitung saat dibaca dari snapshot item + hasil pemeriksaan
# + kolom expired_at transaksi, TIDAK mengubah data tersimpan.
# ---------------------------------------------------------------------------

KATEGORI_BERHASIL = "berhasil"
KATEGORI_MENUNGGU = "menunggu"
KATEGORI_TIDAK_DIBAYAR = "tidak_dibayar"
KATEGORI_PERLU_TINDAKAN = "perlu_tindakan"
KATEGORI_LABEL = {
    KATEGORI_BERHASIL: "Pembayaran Berhasil",
    KATEGORI_MENUNGGU: "Menunggu Konfirmasi",
    KATEGORI_TIDAK_DIBAYAR: "Tidak Dibayar",
    KATEGORI_PERLU_TINDAKAN: "Perlu Tindakan",
}
LABEL_METODE = {"va": "Virtual Account", "qris": "QRIS", "direct_debit": "Direct Debit", "ewallet": "E-Wallet"}
_TIDAK_DIBAYAR = {"EXPIRED", "FAILED", "CANCELLED"}
# Batas waktu pembayaran yang dihormati aplikasi (booking_db/pos_db.GATEWAY_EXPIRE_MENIT).
# Nilai bawaan; yang berlaku diatur Super Admin per jenis transaksi (lihat _batas_waktu_menit()).
BATAS_WAKTU_MENIT = 15


def _batas_waktu_menit(item: dict) -> int:
    """Batas waktu bayar (menit) untuk transaksi `item`: POS memakai pengaturan POS,
    selain itu pengaturan booking. Jatuh ke BATAS_WAKTU_MENIT kalau config tidak terbaca."""
    try:
        import snap_advance_db
        return snap_advance_db.masa_berlaku_menit("pos" if item.get("pos_transaksi_id") else "booking")
    except Exception:
        return BATAS_WAKTU_MENIT


def _dibayar_setelah_ditutup(item: dict) -> bool:
    """Payment Gateway sudah mengabari "dibayar" TETAPI transaksi di Rivoir sudah
    ditutup (dibatalkan admin/kasir, kedaluwarsa 15 menit, atau gagal). Tanda
    `dibayar_terlambat` diisi dari log status transaksi (lihat
    _tandai_dibayar_terlambat) -- langsung terlihat tanpa menunggu pemeriksaan
    malam hari."""
    return bool(item.get("dibayar_terlambat")) and item.get("status_pembayaran") != "PAID"


def _tandai_dibayar_terlambat(items: list) -> None:
    """Isi `dibayar_terlambat` pada item (in-place) dari log status transaksi."""
    terlambat = snap_payment_db.ids_dibayar_setelah_ditutup([i.get("snap_transaction_id") for i in items])
    for it in items:
        it["dibayar_terlambat"] = it.get("snap_transaction_id") in terlambat


def _kategori_item(item: dict) -> str:
    h1 = item.get("h1_match_status")
    status = item["status_pembayaran"]
    if h1 in H1_PERLU_TINDAKAN or _dibayar_setelah_ditutup(item):
        return KATEGORI_PERLU_TINDAKAN
    if status == "PAID":
        return KATEGORI_BERHASIL
    if status in _TIDAK_DIBAYAR or h1 == H1_DIPASTIKAN_TIDAK_DIBAYAR:
        return KATEGORI_TIDAK_DIBAYAR
    return KATEGORI_MENUNGGU


def _label_status_transaksi(item: dict, kategori: str) -> tuple:
    """(label, warna) pil "Status Transaksi" per baris."""
    h1 = item.get("h1_match_status")
    status = item["status_pembayaran"]
    if h1 == H1_DIBAYAR_TERLAMBAT or _dibayar_setelah_ditutup(item):
        return "Dibayar Terlambat", "merah"
    if h1 == H1_BELUM_TERCATAT:
        return "Belum Tercatat", "merah"
    if kategori == KATEGORI_BERHASIL:
        return "Pembayaran Berhasil", "hijau"
    if kategori == KATEGORI_MENUNGGU:
        return "Menunggu Konfirmasi", "kuning"
    if status == "FAILED":
        return "Gagal", "abu"
    if status == "CANCELLED":
        return "Dibatalkan", "abu"
    if status == "EXPIRED":
        return "Kedaluwarsa", "oranye"
    return "Tidak Dibayar", "abu"


def _parse_waktu(nilai):
    if not nilai:
        return None
    try:
        w = datetime.fromisoformat(nilai)
    except (TypeError, ValueError):
        return None
    return w if w.tzinfo else w.replace(tzinfo=WIB)


def _parse_created_at_utc(nilai):
    """created_at snap (naif) = UTC -> datetime aware UTC."""
    if not nilai:
        return None
    try:
        w = datetime.fromisoformat(nilai)
    except (TypeError, ValueError):
        return None
    return w.replace(tzinfo=UTC) if w.tzinfo is None else w


_BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]


def _tanggal_singkat(iso: str) -> str:
    """'2026-12-27' -> '27 Des 2026'."""
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", iso or "")
    if not m:
        return iso or "-"
    return f"{int(m.group(3))} {_BULAN[int(m.group(2)) - 1]} {m.group(1)}"


def _waktu_wib(created_at: str) -> str:
    """created_at UTC-naif -> 'HH:MM' WIB."""
    w = _parse_created_at_utc(created_at)
    return w.astimezone(WIB).strftime("%H:%M") if w else "-"


def _hitung_status_tampil(settlement: dict, mismatch_lain: int, perlu_tindakan: int, belum_final: int) -> tuple:
    """(kode, label) status rekap untuk tampilan. Urutan: belum pernah
    diperiksa -> Menunggu Pemeriksaan; ada yang perlu tindakan -> Perlu
    Tindakan; ada perbedaan data -> Ada Perbedaan; masih ada yang belum
    final di Payment Gateway -> Menunggu Pemeriksaan; selain itu Sesuai."""
    # Perlu Tindakan didahulukan walau belum pernah diperiksa: uang yang masuk setelah
    # transaksi ditutup sudah diketahui dari kabar pembayaran, tidak perlu menunggu pemeriksaan.
    if perlu_tindakan > 0:
        return "perlu_tindakan", "Perlu Tindakan"
    if not settlement.get("h1_dijalankan_at"):
        return "menunggu_pemeriksaan", "Menunggu Pemeriksaan"
    if mismatch_lain > 0:
        return "ada_perbedaan", "Ada Perbedaan"
    if belum_final > 0:
        return "menunggu_pemeriksaan", "Menunggu Pemeriksaan"
    return "sesuai", "Sesuai"


def _sebab_tidak_bisa_dicek(detail: str) -> str:
    """Terjemahkan pesan teknis jadi sebab singkat berbahasa biasa."""
    d = (detail or "").lower()
    if "channel_code spesifik" in d or "direct debit" in d or "e-wallet" in d:
        return "metode e-wallet belum bisa dicek otomatis"
    if "va_number" in d:
        return "nomor VA tidak tersimpan"
    if "channel_code (bank va)" in d:
        return "kode bank VA tidak tersimpan"
    if "provider_transaction_id" in d:
        return "nomor referensi QRIS tidak tersimpan"
    if "channelcode qris" in d:
        return "kode channel QRIS belum diatur"
    if "tidak didukung" in d or "refund" in d:
        return "status refund belum didukung"
    return "sebab teknis"


def _keterangan_pemeriksaan(item: dict, batas_menit: int = None):
    """Keterangan singkat HANYA kalau pemeriksaan ke Payment Gateway
    menemukan data yang berbeda / uang yang perlu ditindaklanjuti; None
    kalau tidak ada (belum diperiksa / cocok / dipastikan tidak dibayar --
    ditangani _keterangan_item)."""
    h1 = item.get("h1_match_status")
    if batas_menit is None:
        batas_menit = _batas_waktu_menit(item)
    if h1 == H1_DIBAYAR_TERLAMBAT or _dibayar_setelah_ditutup(item):
        return (f"Dibayar setelah booking dibatalkan atau melewati batas waktu {batas_menit} menit: uang sudah "
                "masuk, tetapi booking tidak aktif. Hubungi pelanggan untuk booking ulang atau pengembalian dana.")
    # data berbeda antara Rivoir dan Payment Gateway (termasuk pembayaran yang belum tercatat)
    if h1 in (H1_BELUM_TERCATAT, H1_STATUS_MISMATCH, H1_AMOUNT_MISMATCH, H1_REFERENCE_MISMATCH):
        return "Rivoir akan memeriksa."
    return None


def _keterangan_item(item: dict, transaksi: dict | None, waktu_closing) -> str:
    """Keterangan SINGKAT. Pembayaran berhasil dan transaksi yang masih
    menunggu = kosong; data berbeda = "Rivoir akan memeriksa."; penyebab
    hanya ditulis untuk yang tidak berhasil.
    Kalau pengecekan ke Payment Gateway gagal untuk transaksi yang tidak
    berhasil, sebabnya ditambahkan di belakang kalimat utamanya."""
    status = item["status_pembayaran"]
    batas = _batas_waktu_menit(transaksi or item)
    perhatian = _keterangan_pemeriksaan(item, batas)
    if perhatian:
        return perhatian
    h1 = item.get("h1_match_status")
    dipastikan = h1 in H1_AMAN  # sudah diperiksa ke Payment Gateway & tidak ada masalah

    # Pembayaran berhasil dan transaksi yang MASIH MENUNGGU: tanpa keterangan.
    if _kategori_item(item) in (KATEGORI_BERHASIL, KATEGORI_MENUNGGU):
        return ""
    # kalimat tambahan kalau pengecekan ke Payment Gateway tidak berhasil
    sufiks = None
    if h1 in (H1_TIDAK_BISA_DICEK, H1_MISSING_DI_FASPAY):
        sufiks = f"Belum bisa dicek ke Payment Gateway: {_sebab_tidak_bisa_dicek(item.get('h1_match_detail'))}."
    elif h1 == H1_GAGAL_CEK_SEMENTARA:
        sufiks = "Pengecekan ke Payment Gateway gagal sementara, dicoba lagi otomatis malam berikutnya."
    tambah = f" {sufiks}" if sufiks else ""

    if status == "EXPIRED":
        if dipastikan:
            return f"Pelanggan tidak membayar sampai batas waktu {batas} menit, jadi transaksi otomatis dibatalkan."
        return (f"Tidak ada pembayaran sampai batas waktu {batas} menit. "
                + (sufiks or "Akan dipastikan ke Payment Gateway."))
    if h1 == H1_DIPASTIKAN_TIDAK_DIBAYAR:
        return "Pelanggan tidak membayar sampai batas waktu habis (sudah dipastikan Payment Gateway)."
    if status == "FAILED":
        return "Pembayaran ditolak atau gagal diproses oleh bank atau e-wallet pelanggan." + tambah
    if status == "CANCELLED":
        return "Dibatalkan sebelum dibayar. Tidak ada uang yang masuk." + tambah
    return ""


def _keterangan_singkat(item: dict) -> str:
    """Keterangan SANGAT singkat (2-3 kata) untuk tabel rincian pemilik toko, supaya
    muat di kolom tetap tanpa terpotong. Penjelasan lengkapnya tetap ada di
    `keterangan` (dipakai Super Admin dan tooltip). Kosong untuk transaksi
    berhasil / masih menunggu."""
    h1 = item.get("h1_match_status")
    status = item["status_pembayaran"]
    if h1 == H1_DIBAYAR_TERLAMBAT or _dibayar_setelah_ditutup(item):
        return "Uang sudah masuk"
    if h1 in (H1_BELUM_TERCATAT, H1_STATUS_MISMATCH, H1_AMOUNT_MISMATCH, H1_REFERENCE_MISMATCH):
        return "Sedang diperiksa"
    if _kategori_item(item) in (KATEGORI_BERHASIL, KATEGORI_MENUNGGU):
        return ""
    if status == "EXPIRED" or h1 == H1_DIPASTIKAN_TIDAK_DIBAYAR:
        return "Tidak ada pembayaran"
    if status == "FAILED":
        return "Pembayaran gagal"
    if status == "CANCELLED":
        return "Batal sebelum bayar"
    return ""


def _keterangan_status(settlement: dict, kode: str, perlu_tindakan: int, mismatch_lain: int, belum_final: int,
                       tidak_bisa: int = 0) -> str:
    if kode == "menunggu_pemeriksaan" and not settlement.get("h1_dijalankan_at"):
        return "Rekap dibuat otomatis oleh sistem. Pemeriksaan ke Payment Gateway berjalan otomatis setiap malam."
    if kode == "menunggu_pemeriksaan":
        return f"{belum_final} transaksi belum mendapat hasil akhir dari Payment Gateway. Dicek lagi otomatis tiap malam."
    if kode == "perlu_tindakan":
        return f"Ada {perlu_tindakan} transaksi yang perlu ditindaklanjuti (lihat tab \"Perlu Tindakan\")."
    if kode == "ada_perbedaan":
        return f"Ada {mismatch_lain} transaksi yang datanya berbeda dengan Payment Gateway. Rivoir akan memeriksa."
    teks = "Semua transaksi sudah diperiksa dan sesuai dengan Payment Gateway."
    if tidak_bisa:
        teks = (f"Pemeriksaan selesai. {tidak_bisa} transaksi belum bisa dicek otomatis ke Payment Gateway "
                "(akan dicek manual oleh tim Rivoir).")
    return teks


def _hitung_kategori(items: list) -> dict:
    hitung = {KATEGORI_BERHASIL: 0, KATEGORI_MENUNGGU: 0, KATEGORI_TIDAK_DIBAYAR: 0, KATEGORI_PERLU_TINDAKAN: 0}
    nominal = {k: 0 for k in hitung}
    belum_final = 0
    mismatch_lain = 0
    tidak_bisa = 0
    for it in items:
        kat = _kategori_item(it)
        hitung[kat] += 1
        nominal[kat] += int(it.get("nominal") or 0)
        h1 = it.get("h1_match_status")
        if h1 in H1_DIULANG:
            belum_final += 1
        elif h1 in (H1_TIDAK_BISA_DICEK, H1_MISSING_DI_FASPAY):
            tidak_bisa += 1
        elif h1 is not None and h1 not in H1_AMAN and h1 not in H1_PERLU_TINDAKAN:
            mismatch_lain += 1
    return {"hitung": hitung, "nominal": nominal, "belum_final": belum_final, "mismatch_lain": mismatch_lain,
            "tidak_bisa": tidak_bisa}


def _isi_ringkasan(settlement: dict, items: list) -> tuple:
    """Isi field hitungan + status tampil ke `settlement` (in-place).
    Return (kode_status, perlu_tindakan, mismatch_lain, belum_final)."""
    h = _hitung_kategori(items)
    hitung = h["hitung"]
    settlement["jumlah_berhasil"] = hitung[KATEGORI_BERHASIL]
    settlement["jumlah_menunggu"] = hitung[KATEGORI_MENUNGGU]
    settlement["jumlah_tidak_dibayar"] = hitung[KATEGORI_TIDAK_DIBAYAR]
    settlement["jumlah_perlu_tindakan"] = hitung[KATEGORI_PERLU_TINDAKAN]
    nominal = h["nominal"]
    settlement["nominal_berhasil"] = nominal[KATEGORI_BERHASIL]
    settlement["nominal_menunggu"] = nominal[KATEGORI_MENUNGGU]
    settlement["nominal_tidak_dibayar"] = nominal[KATEGORI_TIDAK_DIBAYAR]
    settlement["nominal_perlu_tindakan"] = nominal[KATEGORI_PERLU_TINDAKAN]
    settlement["jumlah_belum_final"] = h["belum_final"]
    kode, label = _hitung_status_tampil(settlement, h["mismatch_lain"], hitung[KATEGORI_PERLU_TINDAKAN], h["belum_final"])
    settlement["status_tampil"], settlement["status_tampil_label"] = kode, label
    settlement["jumlah_tidak_bisa_dicek"] = h["tidak_bisa"]
    return kode, hitung[KATEGORI_PERLU_TINDAKAN], h["mismatch_lain"], h["belum_final"], h["tidak_bisa"]


def _referensi_item(trx: dict | None, item: dict, booking_map: dict, pos_map: dict) -> dict:
    """Bantu tenant mengenali transaksi: nomor transaksi yang MEREKA kenal
    (nomor booking / nomor transaksi kasir seperti yang tampil di POS),
    nama customer, dan keterangan tambahan. Order ID teknis tetap ada di
    kolom sendiri."""
    hasil = {"jenis_label": "-", "no_transaksi": item.get("order_id") or "-", "customer": "-", "info_tambahan": ""}
    if not trx:
        return hasil
    tipe = trx.get("transaction_type")
    if tipe == snap_payment_db.TRANSACTION_TYPE_BOOKING:
        b = booking_map.get(trx.get("booking_id"))
        hasil["jenis_label"] = "Booking"
        hasil["no_transaksi"] = f"Booking #{trx.get('booking_id')}"
        if b:
            hasil["customer"] = b.get("customer_nama") or "-"
            hasil["info_tambahan"] = f"Jadwal: {_tanggal_singkat(b.get('tanggal'))} {b.get('jam_mulai') or ''}".strip()
    elif tipe == snap_payment_db.TRANSACTION_TYPE_POS:
        p = pos_map.get(trx.get("pos_transaksi_id"))
        hasil["jenis_label"] = "Kasir (POS)"
        tgl = (p.get("tanggal") if p else None) or ""
        # format PERSIS yang tampil di layar kasir saat transaksi selesai
        # (pages/pos.js: "POS-YYYYMMDD-" + id 4 digit).
        hasil["no_transaksi"] = f"POS-{tgl.replace('-', '')}-{int(trx['pos_transaksi_id']):04d}" if tgl else f"POS-{trx.get('pos_transaksi_id')}"
        hasil["customer"] = "Pelanggan kasir"
        if p and p.get("dibuat_oleh"):
            hasil["info_tambahan"] = f"Dibuat oleh: {p['dibuat_oleh']}"
    elif tipe == snap_payment_db.TRANSACTION_TYPE_SAAS_BILLING:
        hasil["jenis_label"] = "Langganan Rivoir"
        hasil["no_transaksi"] = f"Langganan #{trx.get('subscription_invoice_id')}"
        hasil["info_tambahan"] = "Tagihan langganan aplikasi"
    elif tipe == snap_payment_db.TRANSACTION_TYPE_LIFETIME_LICENSE:
        hasil["jenis_label"] = "Lisensi Seumur Hidup"
        hasil["no_transaksi"] = f"Lisensi #{trx.get('lifetime_purchase_id')}"
        hasil["info_tambahan"] = "Pembelian lisensi aplikasi"
    return hasil


def _perkaya_settlement(settlement: dict, transaksi_map: dict, booking_map: dict = None, pos_map: dict = None) -> None:
    """Tambah field tampilan ke settlement + item-itemnya (in-place)."""
    waktu_closing = _parse_waktu(settlement.get("submitted_at"))
    _tandai_dibayar_terlambat(settlement["items"])
    for item in settlement["items"]:
        kat = _kategori_item(item)
        label_status, warna = _label_status_transaksi(item, kat)
        item["kategori"] = kat
        item["kategori_label"] = KATEGORI_LABEL[kat]
        item["status_transaksi_label"] = label_status
        item["status_transaksi_warna"] = warna
        item["metode_label"] = LABEL_METODE.get(item.get("payment_method"), (item.get("payment_method") or "-").upper())
        trx = transaksi_map.get(item["snap_transaction_id"])
        item["keterangan"] = _keterangan_item(item, trx, waktu_closing)
        item["keterangan_singkat"] = _keterangan_singkat(item)
        item.update(_referensi_item(trx, item, booking_map or {}, pos_map or {}))
        item["waktu_wib"] = _waktu_wib(trx.get("created_at") if trx else item.get("timestamp_transaksi"))
        item["ada_perbedaan"] = item.get("h1_match_status") not in (None, *H1_AMAN) or _dibayar_setelah_ditutup(item)
    kode, perlu, lain, belum, tidak_bisa = _isi_ringkasan(settlement, settlement["items"])
    settlement["keterangan_status"] = _keterangan_status(settlement, kode, perlu, lain, belum, tidak_bisa)


def list_settlements(tenant_id: int = None, status: str = None,
                      tanggal_mulai: str = None, tanggal_selesai: str = None, tanggal: str = None) -> list:
    """`tenant_id=None` -- SELURUH tenant (khusus Super Admin, lihat
    routers/faspay_settlement_superadmin.py). Diisi -- hanya tenant itu
    (endpoint tenant-login, isolasi WAJIB).

    `tanggal` = SATU hari saja ('YYYY-MM-DD'), atau "terbaru" = tanggal
    terbaru yang punya rekap (untuk tampilan awal, jadi layar tidak memuat
    semua hari sekaligus). Kalau diisi, tanggal_mulai/selesai diabaikan."""
    if tanggal == "terbaru":
        with get_conn() as conn:
            if tenant_id is not None:
                row = conn.execute("SELECT MAX(tanggal) AS t FROM faspay_settlements WHERE tenant_id = ?", (tenant_id,)).fetchone()
            else:
                row = conn.execute("SELECT MAX(tanggal) AS t FROM faspay_settlements").fetchone()
        tanggal = row["t"] if row and row["t"] else None
        if tanggal is None:
            return []
    if tanggal:
        tanggal_mulai = tanggal_selesai = tanggal
    q = "SELECT * FROM faspay_settlements WHERE 1=1"
    params = []
    if tenant_id is not None:
        q += " AND tenant_id = ?"; params.append(tenant_id)
    if status is not None:
        q += " AND status_rekonsiliasi = ?"; params.append(status)
    if tanggal_mulai is not None:
        q += " AND tanggal >= ?"; params.append(tanggal_mulai)
    if tanggal_selesai is not None:
        q += " AND tanggal <= ?"; params.append(tanggal_selesai)
    q += " ORDER BY id DESC"
    with get_conn() as conn:
        hasil = [dict(r) for r in conn.execute(q, params).fetchall()]
        items_per_id = {}
        if hasil:
            marks = ",".join("?" for _ in hasil)
            rows = conn.execute(
                "SELECT settlement_id, snap_transaction_id, status_pembayaran, h1_match_status, nominal FROM faspay_settlement_items "
                f"WHERE settlement_id IN ({marks})",
                [r["id"] for r in hasil],
            ).fetchall()
            for r in rows:
                items_per_id.setdefault(r["settlement_id"], []).append(dict(r))
    for r in hasil:
        item_r = items_per_id.get(r["id"], [])
        _tandai_dibayar_terlambat(item_r)
        _isi_ringkasan(r, item_r)
    return hasil


# ---------------------------------------------------------------------------
# Pemeriksaan OTOMATIS ke Payment Gateway (rekonsiliasi) tiap malam, dipicu
# cron yang sama dengan pembuatan settlement. Kode QR/VA hanya berlaku sampai
# 23:59:59 hari pembuatan, jadi jam 00:05 hasilnya sudah final. Yang masih
# "belum_final" (kode masih berlaku di sana) diperiksa ulang malam berikutnya.
# ---------------------------------------------------------------------------

HARI_PEMERIKSAAN_OTOMATIS = 7
NAMA_PEMERIKSA_SISTEM = "Sistem (otomatis)"
_lock_pemeriksaan = threading.Lock()


def jalankan_pemeriksaan_otomatis(hari: int = HARI_PEMERIKSAAN_OTOMATIS) -> dict:
    """Periksa ke Payment Gateway semua rekap `hari` hari terakhir yang
    belum pernah diperiksa ATAU masih punya transaksi "belum_final". Satu
    rekap gagal TIDAK menghentikan yang lain. Idempoten; tidak berjalan
    ganda (kalau masih ada proses sebelumnya, dilewati)."""
    if not _lock_pemeriksaan.acquire(blocking=False):
        return {"dilewati": "pemeriksaan sebelumnya masih berjalan"}
    try:
        batas_bawah = (datetime.now(WIB).date() - timedelta(days=hari)).isoformat()
        with get_conn() as conn:
            rekap = conn.execute(
                "SELECT id, h1_dijalankan_at FROM faspay_settlements WHERE tanggal >= ? ORDER BY tanggal ASC, id ASC",
                (batas_bawah,),
            ).fetchall()
            belum_final = {r["settlement_id"] for r in conn.execute(
                "SELECT DISTINCT settlement_id FROM faspay_settlement_items WHERE h1_match_status IN (?, ?)",
                (H1_BELUM_FINAL, H1_GAGAL_CEK_SEMENTARA),
            ).fetchall()}
        ringkasan = {"diperiksa": 0, "belum_waktunya": 0, "gagal": 0}
        for r in rekap:
            if r["h1_dijalankan_at"] is not None and r["id"] not in belum_final:
                continue
            try:
                jalankan_rekonsiliasi_h1(r["id"], NAMA_PEMERIKSA_SISTEM)
                ringkasan["diperiksa"] += 1
            except ValueError:
                ringkasan["belum_waktunya"] += 1
            except Exception as e:
                ringkasan["gagal"] += 1
                logger.error("Pemeriksaan otomatis ke Payment Gateway GAGAL settlement_id=%s: %s: %s",
                             r["id"], type(e).__name__, e, exc_info=True)
        return ringkasan
    finally:
        _lock_pemeriksaan.release()


def mulai_pemeriksaan_otomatis_di_belakang() -> None:
    """Jalankan jalankan_pemeriksaan_otomatis() di thread latar belakang --
    memanggil Payment Gateway per transaksi bisa lama, jauh melewati batas
    waktu cron-job.org, jadi endpoint cron tidak menunggunya."""
    def _kerja():
        try:
            jalankan_pemeriksaan_otomatis()
        except Exception as e:
            logger.error("Pemeriksaan otomatis ke Payment Gateway GAGAL: %s: %s", type(e).__name__, e)
    threading.Thread(target=_kerja, name="pemeriksaan-settlement", daemon=True).start()


def _bisa_h1(settlement: dict) -> bool:
    """H+1 -- literally "hari setelah" tanggal closing diajukan, BUKAN
    24 jam presisi (sesuai spesifikasi "Jangan menganggap Settlement Report
    Faspay tersedia secara real-time")."""
    tanggal_submit = datetime.fromisoformat(settlement["submitted_at"]).date()
    return datetime.now(WIB).date() > tanggal_submit


def _cek_transaksi_ke_faspay(transaksi: dict) -> tuple:
    """Panggil Inquiry API SNAP Advance SUNGGUHAN untuk SATU transaksi --
    return (status_internal_gateway_atau_None, nominal_atau_None,
    reference_atau_None, error_atau_None). `status_internal_gateway` sudah
    dipetakan ke vocabulary lokal (PAID/PENDING/EXPIRED/...). `error`
    diisi kalau panggilan gagal/channel tidak bisa dicek (lihat catatan
    modul) -- pemanggil (jalankan_rekonsiliasi_h1()) yang menerjemahkan jadi
    h1_match_status, fungsi ini TIDAK PERNAH menebak.

    BUGFIX: Inquiry Status VA sungguhan memakai `paymentFlagStatus` (lihat
    snap_webhook._map_payment_flag_status()), BUKAN `latestTransactionStatus`
    seperti payload webhook -- SEBELUMNYA pemeriksaan VA di sini membaca
    field yang salah sehingga status VA tidak pernah benar-benar
    dibandingkan. `latestTransactionStatus` tetap dipakai sebagai cadangan
    kalau `paymentFlagStatus` tidak ada. Catatan: untuk VA, "belum dibayar"
    dan "kedaluwarsa" TIDAK bisa dibedakan dari respons (keduanya bukan "00"
    -> PENDING); pembeda ditentukan _bandingkan_h1() dari batas berlaku."""
    channel = transaksi["channel"]
    try:
        if channel == "va":
            if not transaksi.get("va_number"):
                return None, None, None, "va_number tidak tersedia secara lokal -- tidak bisa memanggil Inquiry Status VA."
            # Fitur multi-bank VA: channel_code WAJIB dari baris transaksi ini
            # SENDIRI (bank yang dipakai saat dibuat), BUKAN config Super
            # Admin saat ini -- lihat snap_webhook.py::rekonsiliasi_manual().
            if not transaksi.get("channel_code"):
                return None, None, None, "channel_code (bank VA) tidak tersedia secara lokal -- tidak bisa memanggil Inquiry Status VA."
            data = snap_advance_client.inquiry_status_va(
                transaksi["payment_reference"], transaksi["va_number"], transaksi["channel_code"])
            if data.get("paymentFlagStatus") is not None:
                status = snap_webhook._map_payment_flag_status(data.get("paymentFlagStatus"))
            elif data.get("latestTransactionStatus"):
                status = snap_webhook._map_latest_transaction_status(data.get("latestTransactionStatus"))
            else:
                status = snap_payment_db.STATUS_PENDING  # VA belum dibayar: tidak ada penanda sama sekali
            paid = data.get("paidAmount")
            return (status, paid.get("value") if isinstance(paid, dict) else paid, data.get("trxId"), None)
        if channel == "qris":
            if not transaksi.get("provider_transaction_id"):
                return None, None, None, "provider_transaction_id (referenceNo) tidak tersedia -- tidak bisa memanggil Query Payment QRIS."
            channel_code = transaksi.get("channel_code") or snap_advance_db.qris_channel_code_awal()
            if not channel_code:
                return None, None, None, "channelCode QRIS platform belum dikonfigurasi Super Admin."
            data = snap_advance_client.query_payment_qris(
                transaksi["payment_reference"], transaksi["provider_transaction_id"], channel_code,
            )
            amt = data.get("amount", {})
            kode = data.get("latestTransactionStatus")
            status = snap_webhook._map_latest_transaction_status(kode) if kode else None
            return (status, amt.get("value") if isinstance(amt, dict) else None,
                    data.get("originalReferenceNo"), None)
        if channel in ("direct_debit", "ewallet"):
            return None, None, None, (
                "channel_code spesifik (1 dari 14 kode resmi Direct Debit) tidak tersimpan per-transaksi "
                "di snap_payment_transactions -- tidak bisa memastikan channel mana yang harus di-Inquiry "
                "tanpa menebak (lihat catatan modul faspay_settlement_db.py)."
            )
        return None, None, None, f"Channel tidak dikenal: {channel!r}."
    except core.GatewayNotConfiguredError as e:
        return None, None, None, str(e)
    except core.GatewayError as e:
        # gangguan sambungan / timeout / penolakan sementara: diulang malam berikutnya
        return None, None, None, TANDA_SEMENTARA + str(e)
    except ValueError as e:
        return None, None, None, str(e)


def _batas_berlaku_gateway(transaksi: dict):
    """Kapan kode QR/VA ini PASTI sudah tidak bisa dibayar lagi di Payment
    Gateway: expired_at dari Payment Gateway kalau tersimpan (VA), kalau
    tidak (QRIS tidak mengembalikannya) akhir tanggal pembuatan WIB -- sama
    dengan batas yang kita kirim saat membuat (23:59:59 hari itu)."""
    batas = _parse_waktu(transaksi.get("expired_at"))
    if batas is not None:
        return batas
    dibuat = _parse_created_at_utc(transaksi.get("created_at"))
    if dibuat is None:
        return None
    return dibuat.astimezone(WIB).replace(hour=23, minute=59, second=59, microsecond=0)


_TIDAK_DIBAYAR_FINAL = {snap_payment_db.STATUS_EXPIRED, snap_payment_db.STATUS_FAILED, snap_payment_db.STATUS_CANCELLED}


def _bandingkan_h1(transaksi: dict, status_gateway, nominal_faspay, reference_faspay: str, sekarang=None) -> tuple:
    """Return (h1_match_status, h1_match_detail) SETELAH Inquiry SUKSES.
    `status_gateway` = status internal hasil pemetaan (PAID/PENDING/EXPIRED/...)
    atau None kalau respons tidak membawa status.

    Aturan inti (L = status di Rivoir, G = status di Payment Gateway):
    - G sudah DIBAYAR: L juga dibayar -> lanjut cek nominal/referensi; L sudah
      kita tutup (kedaluwarsa/gagal/batal) -> DIBAYAR TERLAMBAT; L masih
      menunggu -> BELUM TERCATAT. Dua-duanya perlu tindakan.
    - G belum/tidak dibayar: L dibayar -> STATUS MISMATCH (masalah sungguhan).
      G sudah final tidak dibayar, atau G masih menunggu TAPI masa berlaku
      kode di Payment Gateway sudah habis -> aman (cocok / dipastikan tidak
      dibayar). G masih menunggu dan kode masih berlaku -> BELUM FINAL
      (diperiksa ulang malam berikutnya)."""
    sekarang = sekarang or datetime.now(WIB)
    L = transaksi["status"]
    G = status_gateway
    if G is not None:
        if G == snap_payment_db.STATUS_PAID:
            if L in _TIDAK_DIBAYAR_FINAL:
                return H1_DIBAYAR_TERLAMBAT, f"Status lokal '{L}' tetapi Payment Gateway mencatat sudah dibayar."
            if L != snap_payment_db.STATUS_PAID:
                return H1_BELUM_TERCATAT, f"Status lokal '{L}' tetapi Payment Gateway mencatat sudah dibayar."
        else:
            if L == snap_payment_db.STATUS_PAID:
                return H1_STATUS_MISMATCH, f"Status lokal '{L}' vs status Faspay '{G}'."
            if G in _TIDAK_DIBAYAR_FINAL:
                return (H1_FINAL_MATCH if L in _TIDAK_DIBAYAR_FINAL else H1_DIPASTIKAN_TIDAK_DIBAYAR), None
            batas = _batas_berlaku_gateway(transaksi)
            if batas is not None and sekarang > batas:
                return (H1_FINAL_MATCH if L in _TIDAK_DIBAYAR_FINAL else H1_DIPASTIKAN_TIDAK_DIBAYAR), None
            return H1_BELUM_FINAL, "Payment Gateway belum memberi hasil akhir dan kode pembayaran masih berlaku."
    if nominal_faspay is not None:
        try:
            if round(float(nominal_faspay)) != transaksi["amount"]:
                return H1_AMOUNT_MISMATCH, f"Nominal lokal Rp{transaksi['amount']:,} vs Faspay Rp{round(float(nominal_faspay)):,}."
        except (TypeError, ValueError):
            pass
    if (reference_faspay and transaksi.get("provider_transaction_id")
            and reference_faspay != transaksi["provider_transaction_id"]):
        return H1_REFERENCE_MISMATCH, (
            f"Reference lokal {transaksi['provider_transaction_id']!r} vs Faspay {reference_faspay!r}."
        )
    return H1_FINAL_MATCH, None


def jalankan_rekonsiliasi_h1(settlement_id: int, dijalankan_oleh: str) -> dict:
    """Rekonsiliasi FINAL (H+1) -- Super Admin. Idempoten/boleh diulang
    (mis. percobaan pertama sebagian gagal karena Faspay timeout) --
    SETIAP kali dijalankan, seluruh item dinilai ulang dari nol terhadap
    Inquiry API TERKINI, hasil sebelumnya ditimpa (bukan diakumulasi)."""
    settlement = get_settlement(settlement_id)
    if settlement is None:
        raise ValueError("Settlement tidak ditemukan.")
    if not _bisa_h1(settlement):
        raise ValueError(
            "Rekonsiliasi H+1 baru bisa dijalankan mulai hari setelah closing diajukan -- "
            "Settlement Report Faspay tidak dianggap tersedia secara real-time."
        )

    jumlah_final_mismatch = 0
    now = _now()
    with get_conn() as conn:
        for item in settlement["items"]:
            transaksi = conn.execute(
                "SELECT * FROM snap_payment_transactions WHERE id = ?", (item["snap_transaction_id"],),
            ).fetchone()
            if transaksi is None:
                # BUKAN H1_MISSING_DI_FASPAY -- itu istilahnya "Faspay tidak
                # punya referensi ini", sedangkan kasus ini kebalikannya
                # (baris LOKAL kita yang sudah tidak ada, belum sempat
                # bertanya ke Faspay sama sekali). Realistisnya tidak pernah
                # terjadi (tidak ada kode di proyek ini yang menghapus baris
                # snap_payment_transactions) -- guard defensif murni.
                h1_status, h1_detail = H1_TIDAK_BISA_DICEK, "Baris transaksi lokal sudah tidak ada (terhapus)."
            else:
                transaksi = dict(transaksi)
                status_gateway, nominal_faspay, reference_faspay, error = _cek_transaksi_ke_faspay(transaksi)
                if error is not None and error.startswith(TANDA_SEMENTARA):
                    h1_status, h1_detail = H1_GAGAL_CEK_SEMENTARA, error[len(TANDA_SEMENTARA):]
                elif error is not None:
                    h1_status, h1_detail = H1_TIDAK_BISA_DICEK, error
                else:
                    h1_status, h1_detail = _bandingkan_h1(transaksi, status_gateway, nominal_faspay, reference_faspay)
            # "belum_final" bukan masalah (diperiksa ulang malam berikutnya);
            # yang dihitung sebagai bermasalah hanya hasil di luar H1_AMAN.
            if h1_status not in H1_AMAN and h1_status not in H1_DIULANG:
                jumlah_final_mismatch += 1
            conn.execute(
                "UPDATE faspay_settlement_items SET h1_match_status = ?, h1_match_detail = ?, h1_checked_at = ? "
                "WHERE id = ?",
                (h1_status, h1_detail, now, item["id"]),
            )
        status_final = STATUS_FINAL_MISMATCH if jumlah_final_mismatch else STATUS_RECONCILED
        conn.execute(
            "UPDATE faspay_settlements SET status_rekonsiliasi = ?, jumlah_final_mismatch = ?, "
            "h1_dijalankan_at = ?, h1_dijalankan_oleh = ? WHERE id = ?",
            (status_final, jumlah_final_mismatch, now, dijalankan_oleh, settlement_id),
        )
    return get_settlement(settlement_id)
