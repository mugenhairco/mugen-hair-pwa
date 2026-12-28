"""transfer_tenant_db.py — Uang yang harus ditransfer pemilik aplikasi ke tenant
=============================================================================
Uang yang MASUK ke rekening Payment Gateway dari customer tenant (booking
online + kasir POS yang dibayar lewat Payment Gateway, status PAID) adalah
milik tenant. Modul ini menghitung per tenant:

    uang_masuk         = jumlah transaksi PAID tipe BOOKING + POS
    nominal_potongan   = uang_masuk x potongan_persen / 100 (dibulatkan ke rupiah)
    harus_ditransfer   = uang_masuk - nominal_potongan

`potongan_persen` DINAMIS per tenant (Super Admin mengisi lewat form, default
0). Pembayaran langganan/lifetime tenant KE Rivoir (SAAS_BILLING,
LIFETIME_LICENSE) SENGAJA tidak dihitung: itu uang Rivoir, bukan uang tenant.

Filter tanggal memakai created_at transaksi dalam hari WIB (sama persis
dengan Rekap Payment Gateway), kosong = seluruh waktu."""

from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

import faspay_settlement_db
import snap_payment_db
import tenant_db
from database import get_conn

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


def hitung_per_tenant(tanggal_mulai: str = None, tanggal_selesai: str = None) -> dict:
    mulai = _validasi_tanggal(tanggal_mulai, "tanggal_mulai")
    selesai = _validasi_tanggal(tanggal_selesai, "tanggal_selesai")
    if mulai and selesai and mulai > selesai:
        raise ValueError("tanggal_mulai tidak boleh setelah tanggal_selesai.")
    kondisi = ["status = 'PAID'", f"transaction_type IN ({', '.join('?' for _ in JENIS_UANG_TENANT)})"]
    params = list(JENIS_UANG_TENANT)
    if mulai:
        kondisi.append("created_at >= ?")
        params.append(faspay_settlement_db._rentang_utc_untuk_tanggal_wib(mulai)[0])
    if selesai:
        kondisi.append("created_at < ?")
        params.append(faspay_settlement_db._rentang_utc_untuk_tanggal_wib(selesai)[1])
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT tenant_id, COUNT(*) AS jumlah, COALESCE(SUM(amount), 0) AS total, "
            "COALESCE(SUM(CASE WHEN transaction_type = ? THEN amount ELSE 0 END), 0) AS booking, "
            "COALESCE(SUM(CASE WHEN transaction_type = ? THEN amount ELSE 0 END), 0) AS pos "
            f"FROM snap_payment_transactions WHERE {' AND '.join(kondisi)} GROUP BY tenant_id",
            [snap_payment_db.TRANSACTION_TYPE_BOOKING, snap_payment_db.TRANSACTION_TYPE_POS] + params,
        ).fetchall()
        agregat = {r["tenant_id"]: dict(r) for r in rows}
        config = {r["tenant_id"]: r["potongan_persen"] for r in conn.execute(
            "SELECT tenant_id, potongan_persen FROM tenant_transfer_config").fetchall()}

    items, total = [], {"jumlah_transaksi": 0, "uang_masuk": 0, "nominal_potongan": 0, "harus_ditransfer": 0}
    for t in tenant_db.list_tenants():
        a = agregat.get(t["id"], {"jumlah": 0, "total": 0, "booking": 0, "pos": 0})
        try:
            persen = Decimal(config.get(t["id"], "0"))
        except (InvalidOperation, ValueError):
            persen = Decimal("0")
        uang_masuk = int(a["total"])
        potongan = hitung_potongan(uang_masuk, persen)
        item = {
            "tenant_id": t["id"], "nama_barbershop": t.get("nama_barbershop"), "status": t.get("status"),
            "jumlah_transaksi": int(a["jumlah"]), "uang_masuk_booking": int(a["booking"]),
            "uang_masuk_pos": int(a["pos"]), "uang_masuk": uang_masuk,
            "potongan_persen": float(persen), "nominal_potongan": potongan,
            "harus_ditransfer": uang_masuk - potongan,
        }
        items.append(item)
        for k in total:
            total[k] += item[k]
    items.sort(key=lambda x: (-x["harus_ditransfer"], (x["nama_barbershop"] or "").lower()))
    return {"tanggal_mulai": mulai, "tanggal_selesai": selesai, "items": items, "total": total}
