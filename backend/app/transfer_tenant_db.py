"""transfer_tenant_db.py — Uang yang harus ditransfer pemilik aplikasi ke tenant
=============================================================================
Uang yang MASUK ke rekening Payment Gateway dari customer tenant (booking
online + kasir POS yang dibayar lewat Payment Gateway, status PAID) adalah
milik tenant. Modul ini menghitung per tenant:

    uang_masuk         = jumlah transaksi PAID tipe BOOKING + POS
    nominal_potongan   = uang_masuk x potongan_persen / 100 (dibulatkan ke rupiah)
    harus_ditransfer   = uang_masuk - nominal_potongan

`potongan_persen` DINAMIS per tenant (Super Admin mengisi di Manajemen Tenant,
default 0). Angka yang BELUM ditransfer selalu memakai persen terkini. Pembayaran langganan/lifetime tenant KE Rivoir (SAAS_BILLING,
LIFETIME_LICENSE) SENGAJA tidak dihitung: itu uang Rivoir, bukan uang tenant.

Filter tanggal memakai created_at transaksi dalam hari WIB (sama persis
dengan Rekap Payment Gateway), kosong = seluruh waktu.

"Tandai sudah ditransfer": transaksi yang sudah ditandai TIDAK dihitung lagi
(tenant_transfer_items, satu transaksi hanya bisa masuk satu transfer), dan
hasilnya disimpan sebagai SNAPSHOT di tenant_transfer_log (uang masuk, persen,
potongan, jumlah transfer saat itu) -- mengubah persen potongan di kemudian
hari TIDAK mengubah catatan transfer yang sudah tersimpan."""

from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

import faspay_settlement_db
import snap_payment_db
import tenant_db
from database import get_conn
from db_compat import IntegrityError

JENIS_UANG_TENANT = (snap_payment_db.TRANSACTION_TYPE_BOOKING, snap_payment_db.TRANSACTION_TYPE_POS)


def migrasi_transfer_tenant():
    with get_conn() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS tenant_transfer_config (
                tenant_id        INTEGER PRIMARY KEY,
                potongan_persen  TEXT NOT NULL DEFAULT '0',
                diubah_oleh      TEXT,
                updated_at       TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS tenant_transfer_log (
                id                  INTEGER PRIMARY KEY AUTOINCREMENT,
                tenant_id           INTEGER NOT NULL,
                tenant_nama         TEXT NOT NULL,
                jumlah_transaksi    INTEGER NOT NULL,
                uang_masuk          INTEGER NOT NULL,
                uang_masuk_booking  INTEGER NOT NULL,
                uang_masuk_pos      INTEGER NOT NULL,
                potongan_persen     TEXT NOT NULL,
                nominal_potongan    INTEGER NOT NULL,
                jumlah_transfer     INTEGER NOT NULL,
                transaksi_pertama   TEXT,
                transaksi_terakhir  TEXT,
                catatan             TEXT,
                ditandai_oleh       TEXT NOT NULL,
                ditandai_at         TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS tenant_transfer_items (
                transfer_id         INTEGER NOT NULL,
                snap_transaction_id INTEGER NOT NULL UNIQUE
            )
        """)


def _ke_persen(nilai) -> Decimal:
    try:
        persen = Decimal(str(nilai).strip())
    except (InvalidOperation, ValueError, AttributeError):
        raise ValueError("Potongan harus berupa angka persen, contoh 5 atau 2.5.")
    if not persen.is_finite():
        raise ValueError("Potongan harus berupa angka persen, contoh 5 atau 2.5.")
    if persen < 0 or persen > 100:
        raise ValueError("Potongan harus antara 0 dan 100 persen.")
    return persen.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def get_potongan_persen(tenant_id: int) -> Decimal:
    with get_conn() as conn:
        row = conn.execute("SELECT potongan_persen FROM tenant_transfer_config WHERE tenant_id = ?",
                           (tenant_id,)).fetchone()
    if not row:
        return Decimal("0")
    try:
        return Decimal(row["potongan_persen"])
    except (InvalidOperation, ValueError):
        return Decimal("0")


def set_potongan_persen(tenant_id: int, persen, diubah_oleh: str) -> Decimal:
    nilai = _ke_persen(persen)
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO tenant_transfer_config (tenant_id, potongan_persen, diubah_oleh, updated_at) "
            "VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET potongan_persen = excluded.potongan_persen, "
            "diubah_oleh = excluded.diubah_oleh, updated_at = excluded.updated_at",
            (tenant_id, str(nilai), diubah_oleh, datetime.now().isoformat(timespec="seconds")),
        )
    return nilai


def hitung_potongan(uang_masuk: int, persen: Decimal) -> int:
    return int((Decimal(uang_masuk) * persen / Decimal(100)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _validasi_tanggal(nilai: str | None, nama: str):
    if not nilai:
        return None
    try:
        datetime.strptime(nilai, "%Y-%m-%d")
    except ValueError:
        raise ValueError(f"{nama} harus berformat YYYY-MM-DD.")
    return nilai


class DataBerubahError(Exception):
    """Angka di layar sudah tidak sama dengan data terbaru (ada transaksi
    baru / persen diubah) -- pemanggil membalas 409 dan layar dimuat ulang."""


def _ambil_belum_ditransfer(conn, tenant_id: int | None, tanggal_mulai, tanggal_selesai) -> list:
    mulai = _validasi_tanggal(tanggal_mulai, "tanggal_mulai")
    selesai = _validasi_tanggal(tanggal_selesai, "tanggal_selesai")
    if mulai and selesai and mulai > selesai:
        raise ValueError("tanggal_mulai tidak boleh setelah tanggal_selesai.")
    kondisi = ["t.status = 'PAID'", f"t.transaction_type IN ({', '.join('?' for _ in JENIS_UANG_TENANT)})",
               "NOT EXISTS (SELECT 1 FROM tenant_transfer_items i WHERE i.snap_transaction_id = t.id)"]
    params = list(JENIS_UANG_TENANT)
    if tenant_id is not None:
        kondisi.append("t.tenant_id = ?")
        params.append(tenant_id)
    if mulai:
        kondisi.append("t.created_at >= ?")
        params.append(faspay_settlement_db._rentang_utc_untuk_tanggal_wib(mulai)[0])
    if selesai:
        kondisi.append("t.created_at < ?")
        params.append(faspay_settlement_db._rentang_utc_untuk_tanggal_wib(selesai)[1])
    rows = conn.execute(
        "SELECT t.id, t.tenant_id, t.transaction_type, t.amount, t.created_at FROM snap_payment_transactions t "
        f"WHERE {' AND '.join(kondisi)} ORDER BY t.id ASC", params,
    ).fetchall()
    return [dict(r) for r in rows]


def _ringkas(rows: list) -> dict:
    booking = sum(r["amount"] for r in rows if r["transaction_type"] == snap_payment_db.TRANSACTION_TYPE_BOOKING)
    pos = sum(r["amount"] for r in rows if r["transaction_type"] == snap_payment_db.TRANSACTION_TYPE_POS)
    return {"jumlah_transaksi": len(rows), "uang_masuk_booking": int(booking), "uang_masuk_pos": int(pos),
            "uang_masuk": int(booking + pos)}


def get_semua_potongan() -> dict:
    """{tenant_id: persen (float)} -- tenant tanpa pengaturan = 0."""
    with get_conn() as conn:
        rows = conn.execute("SELECT tenant_id, potongan_persen FROM tenant_transfer_config").fetchall()
    hasil = {}
    for r in rows:
        try:
            hasil[r["tenant_id"]] = float(Decimal(r["potongan_persen"]))
        except (InvalidOperation, ValueError):
            hasil[r["tenant_id"]] = 0.0
    return hasil


def hitung_per_tenant(tanggal_mulai: str = None, tanggal_selesai: str = None) -> dict:
    """Uang masuk yang BELUM ditandai ditransfer, dipecah PER TOKO PER HARI
    TRANSAKSI (hari WIB), dengan persen potongan TERKINI. Toko/hari tanpa
    uang masuk tidak muncul."""
    with get_conn() as conn:
        rows = _ambil_belum_ditransfer(conn, None, tanggal_mulai, tanggal_selesai)
    per_kunci = {}
    for r in rows:
        tgl = faspay_settlement_db._tanggal_wib_dari_created_at(r["created_at"])
        per_kunci.setdefault((r["tenant_id"], tgl.isoformat() if tgl else "-"), []).append(r)
    potongan_map = get_semua_potongan()
    tenant_map = {t["id"]: t for t in tenant_db.list_tenants()}

    items, total = [], {"jumlah_transaksi": 0, "uang_masuk": 0, "nominal_potongan": 0, "harus_ditransfer": 0}
    for (tenant_id, tanggal), trx in per_kunci.items():
        t = tenant_map.get(tenant_id, {})
        ringkas = _ringkas(trx)
        persen = Decimal(str(potongan_map.get(tenant_id, 0)))
        potongan = hitung_potongan(ringkas["uang_masuk"], persen)
        item = {
            "tenant_id": tenant_id, "nama_barbershop": t.get("nama_barbershop"), "status": t.get("status"),
            "tanggal": tanggal, **ringkas, "potongan_persen": float(persen), "nominal_potongan": potongan,
            "harus_ditransfer": ringkas["uang_masuk"] - potongan,
        }
        items.append(item)
        for k in total:
            total[k] += item[k]
    items.sort(key=lambda x: ((x["nama_barbershop"] or "").lower()))
    items.sort(key=lambda x: x["tanggal"], reverse=True)
    return {"tanggal_mulai": tanggal_mulai or None, "tanggal_selesai": tanggal_selesai or None,
            "items": items, "total": total}


def tandai_ditransfer(tenant_id: int, oleh: str, *, tanggal_mulai: str = None, tanggal_selesai: str = None,
                      uang_masuk_diharapkan: int = None, persen_diharapkan=None, catatan: str = None) -> dict:
    """Tandai SEMUA uang masuk tenant yang belum ditransfer (dalam filter
    tanggal) sebagai sudah ditransfer dan simpan snapshot-nya. Kalau
    `uang_masuk_diharapkan`/`persen_diharapkan` (angka yang dilihat Super
    Admin di layar) tidak cocok dengan data terbaru -> DataBerubahError."""
    tenant = tenant_db.get_tenant(tenant_id)
    if tenant is None:
        raise LookupError("Toko tidak ditemukan.")
    persen = get_potongan_persen(tenant_id)
    if persen_diharapkan is not None and _ke_persen(persen_diharapkan) != persen:
        raise DataBerubahError("Persen potongan toko ini sudah berubah. Muat ulang halaman lalu coba lagi.")
    sekarang = datetime.now(faspay_settlement_db.WIB).isoformat(timespec="seconds")
    try:
        with get_conn() as conn:
            rows = _ambil_belum_ditransfer(conn, tenant_id, tanggal_mulai, tanggal_selesai)
            if not rows:
                raise ValueError("Tidak ada uang masuk yang belum ditransfer untuk toko ini.")
            ringkas = _ringkas(rows)
            if uang_masuk_diharapkan is not None and int(uang_masuk_diharapkan) != ringkas["uang_masuk"]:
                raise DataBerubahError("Ada transaksi baru atau perubahan sejak halaman dimuat. Muat ulang halaman lalu coba lagi.")
            potongan = hitung_potongan(ringkas["uang_masuk"], persen)
            tanggal_wib = sorted(filter(None, (faspay_settlement_db._tanggal_wib_dari_created_at(r["created_at"])
                                               for r in rows)))
            cur = conn.execute(
                "INSERT INTO tenant_transfer_log (tenant_id, tenant_nama, jumlah_transaksi, uang_masuk, "
                "uang_masuk_booking, uang_masuk_pos, potongan_persen, nominal_potongan, jumlah_transfer, "
                "transaksi_pertama, transaksi_terakhir, catatan, ditandai_oleh, ditandai_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (tenant_id, tenant.get("nama_barbershop") or "-", ringkas["jumlah_transaksi"], ringkas["uang_masuk"],
                 ringkas["uang_masuk_booking"], ringkas["uang_masuk_pos"], str(persen), potongan,
                 ringkas["uang_masuk"] - potongan,
                 tanggal_wib[0].isoformat() if tanggal_wib else None,
                 tanggal_wib[-1].isoformat() if tanggal_wib else None,
                 (catatan or "").strip()[:200] or None, oleh, sekarang),
            )
            transfer_id = cur.lastrowid
            for r in rows:
                conn.execute("INSERT INTO tenant_transfer_items (transfer_id, snap_transaction_id) VALUES (?, ?)",
                             (transfer_id, r["id"]))
    except IntegrityError:
        raise DataBerubahError("Transaksi ini baru saja ditandai ditransfer oleh proses lain. Muat ulang halaman.")
    return get_transfer(transfer_id)


def get_transfer(transfer_id: int) -> dict | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM tenant_transfer_log WHERE id = ?", (transfer_id,)).fetchone()
    return _format_log(dict(row)) if row else None


def _format_log(d: dict) -> dict:
    try:
        d["potongan_persen"] = float(Decimal(d["potongan_persen"]))
    except (InvalidOperation, ValueError):
        d["potongan_persen"] = 0.0
    return d


def riwayat_transfer(tenant_id: int = None, limit: int = 100) -> list:
    """Terbaru dulu. Snapshot -- tidak ikut berubah kalau persen potongan diubah."""
    kondisi, params = "", []
    if tenant_id is not None:
        kondisi, params = "WHERE tenant_id = ?", [tenant_id]
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM tenant_transfer_log {kondisi} ORDER BY id DESC LIMIT ?", params + [max(1, min(int(limit), 500))],
        ).fetchall()
    return [_format_log(dict(r)) for r in rows]
