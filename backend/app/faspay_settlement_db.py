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


def _ambil_transaksi_tenant_tanggal(tenant_id: int, tanggal: str) -> list:
    """`tanggal`: 'YYYY-MM-DD'. Filter `created_at` (BUKAN paid_at) supaya
    "seluruh transaksi Faspay pada tanggal tersebut" ikut mencakup yang
    masih pending/gagal, bukan cuma yang berhasil dibayar (pola sama
    seperti transaction_report_db.py::list_transactions() untuk filter
    tanggal)."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM snap_payment_transactions WHERE tenant_id = ? "
            "AND created_at >= ? AND created_at <= ? ORDER BY id ASC",
            (tenant_id, f"{tanggal}T00:00:00", f"{tanggal}T23:59:59"),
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
    batas_bawah = (hari_ini - timedelta(days=hari_susulan)).isoformat()
    batas_atas = hari_ini.isoformat()
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT DISTINCT tenant_id, substr(created_at, 1, 10) AS tanggal FROM snap_payment_transactions "
            "WHERE created_at >= ? AND created_at < ? ORDER BY tanggal ASC, tenant_id ASC",
            (f"{batas_bawah}T00:00:00", f"{batas_atas}T00:00:00"),
        ).fetchall()
        pasangan = [(r["tenant_id"], r["tanggal"]) for r in rows]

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
        transaksi_map = {}
        ids = [i["snap_transaction_id"] for i in settlement["items"]]
        if ids:
            marks = ",".join("?" for _ in ids)
            trx_rows = conn.execute(
                f"SELECT id, created_at, expired_at FROM snap_payment_transactions WHERE id IN ({marks})", ids,
            ).fetchall()
            transaksi_map = {r["id"]: dict(r) for r in trx_rows}
    _perkaya_settlement(settlement, transaksi_map)
    return settlement


# ---------------------------------------------------------------------------
# Penjelasan berbahasa biasa untuk tenant & Super Admin (PERMINTAAN Owner:
# kata-kata mudah dipahami, tidak ambigu soal penyebab -- pelanggan tidak
# membayar vs masalah data). Murni TAMPILAN: dihitung saat dibaca dari
# snapshot item + kolom expired_at transaksi, TIDAK mengubah data tersimpan.
# ---------------------------------------------------------------------------

KATEGORI_BERHASIL = "berhasil"
KATEGORI_MENUNGGU = "menunggu"
KATEGORI_TIDAK_DIBAYAR = "tidak_dibayar"
KATEGORI_LABEL = {
    KATEGORI_BERHASIL: "Pembayaran Berhasil",
    KATEGORI_MENUNGGU: "Menunggu Konfirmasi",
    KATEGORI_TIDAK_DIBAYAR: "Tidak Dibayar",
}
LABEL_METODE = {"va": "Virtual Account", "qris": "QRIS", "direct_debit": "Direct Debit", "ewallet": "E-Wallet"}
_LABEL_STATUS_RIVOIR = {
    "PAID": "sudah dibayar", "FAILED": "gagal", "EXPIRED": "tidak dibayar (batas waktu habis)",
    "CANCELLED": "dibatalkan", "CREATED": "belum dibayar", "PENDING": "belum dibayar",
}
_LABEL_STATUS_FASPAY = {
    "PAID": "sudah dibayar", "FAILED": "gagal", "EXPIRED": "tidak dibayar (batas waktu habis)",
    "CANCELLED": "dibatalkan", "CREATED": "belum dibayar", "PENDING": "belum dibayar",
}
_TIDAK_DIBAYAR = {"EXPIRED", "FAILED", "CANCELLED"}
_MENUNGGU = {"CREATED", "PENDING"}


def _kategori_dari_status(status: str) -> str:
    if status == "PAID":
        return KATEGORI_BERHASIL
    if status in _TIDAK_DIBAYAR:
        return KATEGORI_TIDAK_DIBAYAR
    return KATEGORI_MENUNGGU


def _parse_waktu(nilai):
    if not nilai:
        return None
    try:
        w = datetime.fromisoformat(nilai)
    except (TypeError, ValueError):
        return None
    return w if w.tzinfo else w.replace(tzinfo=WIB)


def _rupiah(n) -> str:
    try:
        return "Rp" + f"{int(n):,}".replace(",", ".")
    except (TypeError, ValueError):
        return "Rp-"


def _status_tampil(settlement: dict) -> tuple:
    """(kode, label) status rekap untuk tampilan: belum diperiksa ke Faspay
    -> Menunggu Pemeriksaan; sudah diperiksa -> Sesuai / Ada Perbedaan."""
    if not settlement.get("h1_dijalankan_at"):
        return "menunggu_pemeriksaan", "Menunggu Pemeriksaan"
    if (settlement.get("jumlah_final_mismatch") or 0) > 0:
        return "ada_perbedaan", "Ada Perbedaan"
    return "sesuai", "Sesuai"


def _keterangan_pemeriksaan(item: dict):
    """Keterangan khusus kalau pemeriksaan ke Faspay menemukan perbedaan;
    None kalau tidak ada perbedaan (belum diperiksa / cocok)."""
    h1 = item.get("h1_match_status")
    if h1 in (None, "final_match"):
        return None
    detail = item.get("h1_match_detail") or ""
    penutup = "Ini perbedaan data antara dua sistem, bukan kesalahan pelanggan. Tim Rivoir akan memeriksanya."
    if h1 == "status_mismatch":
        m = re.search(r"Status lokal '(\w+)' vs status Faspay '(\w+)'", detail)
        if m:
            return (f"Catatan Rivoir menulis \"{_LABEL_STATUS_RIVOIR.get(m.group(1), m.group(1))}\", "
                    f"tetapi catatan Faspay menulis \"{_LABEL_STATUS_FASPAY.get(m.group(2), m.group(2))}\". {penutup}")
        return f"Status pembayaran di Rivoir berbeda dengan di Faspay. {penutup}"
    if h1 == "amount_mismatch":
        m = re.search(r"Nominal lokal Rp([\d,]+) vs Faspay Rp([\d,]+)", detail)
        if m:
            x = _rupiah(m.group(1).replace(",", ""))
            y = _rupiah(m.group(2).replace(",", ""))
            return f"Nominal di Rivoir {x}, sedangkan di Faspay {y}. {penutup}"
        return f"Nominal di Rivoir berbeda dengan di Faspay. {penutup}"
    if h1 == "reference_mismatch":
        return f"Nomor referensi transaksi di Rivoir berbeda dengan di Faspay. {penutup}"
    return "Belum bisa dicocokkan otomatis ke Faspay untuk transaksi ini. Tim Rivoir akan memeriksanya manual."


def _keterangan_item(item: dict, transaksi: dict | None, waktu_closing) -> str:
    status = item["status_pembayaran"]
    channel = item.get("payment_method")
    perbedaan = _keterangan_pemeriksaan(item)
    if perbedaan:
        return perbedaan
    sudah_cocok = item.get("h1_match_status") == "final_match"
    tambahan = " Sudah dicocokkan dengan catatan Faspay." if sudah_cocok else ""

    if status == "PAID":
        if sudah_cocok:
            return "Pembayaran diterima dan sesuai dengan catatan Faspay."
        return "Pembayaran diterima (berdasarkan kabar dari Faspay). Pemeriksaan akhir oleh tim Rivoir belum dilakukan."
    if status == "EXPIRED":
        menit = None
        if transaksi:
            mulai, batas = _parse_waktu(transaksi.get("created_at")), _parse_waktu(transaksi.get("expired_at"))
            if mulai and batas:
                menit = round((batas - mulai).total_seconds() / 60)
        batas_teks = f"batas waktu {menit} menit" if menit and 1 <= menit <= 1440 else "batas waktu pembayaran"
        if channel == "qris":
            aksi = "tidak scan QRIS"
        elif channel == "va":
            aksi = "tidak transfer ke Virtual Account"
        else:
            aksi = "tidak menyelesaikan pembayaran di aplikasi e-wallet"
        return (f"Pelanggan tidak membayar sampai {batas_teks} habis ({aksi}), sehingga transaksi otomatis "
                f"dibatalkan. Ini bukan kesalahan aplikasi.{tambahan}")
    if status == "FAILED":
        return ("Pembayaran ditolak atau gagal diproses oleh bank atau e-wallet pelanggan, dan Faspay "
                f"memberi kabar gagal. Bukan kesalahan aplikasi Rivoir.{tambahan}")
    if status == "CANCELLED":
        return f"Transaksi dibatalkan sebelum dibayar, jadi tidak ada uang yang masuk.{tambahan}"
    # CREATED / PENDING: belum ada kabar akhir dari Faspay
    batas = _parse_waktu(transaksi.get("expired_at")) if transaksi else None
    if batas is not None and waktu_closing is not None and batas < waktu_closing:
        return ("Batas waktu pembayaran sudah lewat, tetapi belum ada kabar dari Faspay. Bisa jadi pelanggan "
                "tidak membayar, bisa juga kabarnya belum sampai. Akan diperiksa ulang oleh tim Rivoir.")
    return ("Belum ada kabar akhir dari Faspay (belum diketahui sudah dibayar atau belum). "
            "Akan diperiksa ulang oleh tim Rivoir.")


def _keterangan_status(settlement: dict, kode: str) -> str:
    if kode == "menunggu_pemeriksaan":
        return ("Rekap ini sudah dibuat otomatis oleh sistem. Pemeriksaan akhir ke Faspay (rekonsiliasi H+1) "
                "akan dilakukan oleh tim Rivoir.")
    if kode == "ada_perbedaan":
        n = settlement.get("jumlah_final_mismatch") or 0
        return (f"Rekap ini sudah diperiksa ke Faspay. Ada {n} transaksi yang datanya berbeda atau belum bisa "
                "dicocokkan; tim Rivoir sedang memeriksanya. Lihat keterangan di tiap transaksi.")
    return "Rekap ini sudah diperiksa ke Faspay dan semua datanya sesuai."


def _perkaya_settlement(settlement: dict, transaksi_map: dict) -> None:
    """Tambah field tampilan ke settlement + item-itemnya (in-place)."""
    waktu_closing = _parse_waktu(settlement.get("submitted_at"))
    hitung = {KATEGORI_BERHASIL: 0, KATEGORI_MENUNGGU: 0, KATEGORI_TIDAK_DIBAYAR: 0}
    for item in settlement["items"]:
        kat = _kategori_dari_status(item["status_pembayaran"])
        hitung[kat] += 1
        item["kategori"] = kat
        item["kategori_label"] = KATEGORI_LABEL[kat]
        item["metode_label"] = LABEL_METODE.get(item.get("payment_method"), (item.get("payment_method") or "-").upper())
        item["keterangan"] = _keterangan_item(item, transaksi_map.get(item["snap_transaction_id"]), waktu_closing)
        item["ada_perbedaan"] = item.get("h1_match_status") not in (None, "final_match")
    settlement["jumlah_berhasil"] = hitung[KATEGORI_BERHASIL]
    settlement["jumlah_menunggu"] = hitung[KATEGORI_MENUNGGU]
    settlement["jumlah_tidak_dibayar"] = hitung[KATEGORI_TIDAK_DIBAYAR]
    kode, label = _status_tampil(settlement)
    settlement["status_tampil"], settlement["status_tampil_label"] = kode, label
    settlement["keterangan_status"] = _keterangan_status(settlement, kode)


def list_settlements(tenant_id: int = None, status: str = None,
                      tanggal_mulai: str = None, tanggal_selesai: str = None) -> list:
    """`tenant_id=None` -- SELURUH tenant (khusus Super Admin, lihat
    routers/faspay_settlement_superadmin.py). Diisi -- hanya tenant itu
    (endpoint tenant-login, isolasi WAJIB)."""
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
        if hasil:
            marks = ",".join("?" for _ in hasil)
            agregat = conn.execute(
                "SELECT settlement_id, "
                "SUM(CASE WHEN status_pembayaran = 'PAID' THEN 1 ELSE 0 END) AS berhasil, "
                "SUM(CASE WHEN status_pembayaran IN ('CREATED', 'PENDING') THEN 1 ELSE 0 END) AS menunggu, "
                "SUM(CASE WHEN status_pembayaran IN ('EXPIRED', 'FAILED', 'CANCELLED') THEN 1 ELSE 0 END) AS tidak_dibayar "
                f"FROM faspay_settlement_items WHERE settlement_id IN ({marks}) GROUP BY settlement_id",
                [r["id"] for r in hasil],
            ).fetchall()
            per_id = {r["settlement_id"]: r for r in agregat}
        else:
            per_id = {}
    for r in hasil:
        a_ = per_id.get(r["id"])
        r["jumlah_berhasil"] = int(a_["berhasil"] or 0) if a_ else 0
        r["jumlah_menunggu"] = int(a_["menunggu"] or 0) if a_ else 0
        r["jumlah_tidak_dibayar"] = int(a_["tidak_dibayar"] or 0) if a_ else 0
        r["status_tampil"], r["status_tampil_label"] = _status_tampil(r)
    return hasil


def _bisa_h1(settlement: dict) -> bool:
    """H+1 -- literally "hari setelah" tanggal closing diajukan, BUKAN
    24 jam presisi (sesuai spesifikasi "Jangan menganggap Settlement Report
    Faspay tersedia secara real-time")."""
    tanggal_submit = datetime.fromisoformat(settlement["submitted_at"]).date()
    return datetime.now(WIB).date() > tanggal_submit


def _cek_transaksi_ke_faspay(transaksi: dict) -> tuple:
    """Panggil Inquiry API SNAP Advance SUNGGUHAN untuk SATU transaksi --
    return (status_code_faspay_atau_None, nominal_faspay_atau_None,
    reference_faspay_atau_None, error_atau_None). `error` diisi kalau
    panggilan gagal/channel tidak bisa dicek (lihat catatan modul) --
    pemanggil (jalankan_rekonsiliasi_h1()) yang menerjemahkan jadi
    h1_match_status, fungsi ini TIDAK PERNAH menebak."""
    channel = transaksi["channel"]
    try:
        if channel == "va":
            if not transaksi.get("va_number"):
                return None, None, None, "va_number tidak tersedia secara lokal -- tidak bisa memanggil Inquiry Status VA."
            # Fitur multi-bank VA: channel_code WAJIB dari baris transaksi ini
            # SENDIRI (bank yang dipakai saat dibuat), BUKAN config Super
            # Admin saat ini -- lihat snap_webhook.py::rekonsiliasi_manual()
            # untuk alasan lengkapnya (pola SAMA PERSIS di sini).
            if not transaksi.get("channel_code"):
                return None, None, None, "channel_code (bank VA) tidak tersedia secara lokal -- tidak bisa memanggil Inquiry Status VA."
            data = snap_advance_client.inquiry_status_va(
                transaksi["payment_reference"], transaksi["va_number"], transaksi["channel_code"])
            return (data.get("latestTransactionStatus"), data.get("paidAmount", {}).get("value")
                    if isinstance(data.get("paidAmount"), dict) else data.get("paidAmount"),
                    data.get("trxId"), None)
        if channel == "qris":
            if not transaksi.get("provider_transaction_id"):
                return None, None, None, "provider_transaction_id (referenceNo) tidak tersedia -- tidak bisa memanggil Query Payment QRIS."
            cfg = snap_advance_db.get_config_internal()
            if not cfg.get("snap_qris_channel_code"):
                return None, None, None, "channelCode QRIS platform belum dikonfigurasi Super Admin."
            data = snap_advance_client.query_payment_qris(
                transaksi["payment_reference"], transaksi["provider_transaction_id"], cfg["snap_qris_channel_code"],
            )
            amt = data.get("amount", {})
            return (data.get("latestTransactionStatus"), amt.get("value") if isinstance(amt, dict) else None,
                    data.get("originalReferenceNo"), None)
        if channel in ("direct_debit", "ewallet"):
            return None, None, None, (
                "channel_code spesifik (1 dari 14 kode resmi Direct Debit) tidak tersimpan per-transaksi "
                "di snap_payment_transactions -- tidak bisa memastikan channel mana yang harus di-Inquiry "
                "tanpa menebak (lihat catatan modul faspay_settlement_db.py)."
            )
        return None, None, None, f"Channel tidak dikenal: {channel!r}."
    except core.GatewayError as e:
        return None, None, None, str(e)


def _bandingkan_h1(transaksi: dict, status_code: str, nominal_faspay, reference_faspay: str) -> tuple:
    """Return (h1_match_status, h1_match_detail) SETELAH Inquiry SUKSES --
    order_id/reference SEBAGAI primary key (item ini SUDAH ditemukan lewat
    payment_reference kita sendiri, jadi "Reference Mismatch" di sini
    berarti Faspay mengembalikan referensi provider yang BEDA dari yang
    tercatat lokal, BUKAN referensi tidak ditemukan sama sekali -- itu
    sudah tercakup di jalur error _cek_transaksi_ke_faspay())."""
    try:
        status_faspay = snap_webhook._map_latest_transaction_status(status_code) if status_code else None
    except ValueError as e:
        return H1_TIDAK_BISA_DICEK, str(e)

    if status_faspay is not None and status_faspay != transaksi["status"]:
        return H1_STATUS_MISMATCH, (
            f"Status lokal '{transaksi['status']}' vs status Faspay '{status_faspay}' "
            f"(kode asli {status_code!r})."
        )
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
                status_code, nominal_faspay, reference_faspay, error = _cek_transaksi_ke_faspay(transaksi)
                if error is not None:
                    h1_status, h1_detail = H1_TIDAK_BISA_DICEK, error
                else:
                    h1_status, h1_detail = _bandingkan_h1(transaksi, status_code, nominal_faspay, reference_faspay)
            if h1_status not in (H1_FINAL_MATCH,):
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
