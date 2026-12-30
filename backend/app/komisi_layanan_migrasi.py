"""komisi_layanan_migrasi.py -- FITUR BARU Komisi Per Layanan (PERMINTAAN Owner).

Sebelumnya komisi barber = (Harga - Modal) x `persentase_komisi` GLOBAL per tenant (Setting > Komisi).
Sekarang tiap layanan punya komisinya sendiri:
  * services.komisi_tipe  : 'persen' (default) atau 'nominal'
  * services.komisi_nilai : angka persen (mis. 40) atau rupiah per layanan (mis. 15000); default 40
    -> SEMUA layanan yang sudah ada otomatis 'persen' 40 lewat DEFAULT kolom (semua tenant produksi
       memang sudah memakai 40%, jadi angka komisi TIDAK berubah).
  * transaksi_detail.komisi_tipe / komisi_nilai : SNAPSHOT komisi layanan saat transaksi dibuat
    (pola sama seperti kolom `modal`), supaya mengubah komisi layanan kemudian hari TIDAK mengubah
    komisi transaksi lama. NULL = baris dari sebelum fitur ini -> dihitung dengan persentase global
    lama (perilaku persis sama seperti sebelumnya).

JALUR SQLITE SAJA (idempotent). Jalur PostgreSQL: ALTER TABLE ... ADD COLUMN IF NOT EXISTS di
postgres_schema.py."""

from database import get_conn


def migrasi_komisi_layanan():
    with get_conn() as conn:
        kolom_service = [r["name"] for r in conn.execute("PRAGMA table_info(services)").fetchall()]
        if "komisi_tipe" not in kolom_service:
            conn.execute("ALTER TABLE services ADD COLUMN komisi_tipe TEXT NOT NULL DEFAULT 'persen'")
        if "komisi_nilai" not in kolom_service:
            conn.execute("ALTER TABLE services ADD COLUMN komisi_nilai REAL NOT NULL DEFAULT 40")
        kolom_detail = [r["name"] for r in conn.execute("PRAGMA table_info(transaksi_detail)").fetchall()]
        if "komisi_tipe" not in kolom_detail:
            conn.execute("ALTER TABLE transaksi_detail ADD COLUMN komisi_tipe TEXT")
        if "komisi_nilai" not in kolom_detail:
            conn.execute("ALTER TABLE transaksi_detail ADD COLUMN komisi_nilai REAL")
