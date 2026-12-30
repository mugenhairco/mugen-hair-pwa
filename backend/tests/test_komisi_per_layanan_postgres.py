"""test_komisi_per_layanan_postgres.py -- Komisi Per Layanan terhadap PostgreSQL SUNGGUHAN (jalur produksi),
bukan SQLite seperti test_komisi_per_layanan.py. Menutup celah: kolom DOUBLE PRECISION, akses baris, snapshot di
transaksi_detail, dan create_all() yang dijalankan DUA KALI (idempotent) -- hanya terlihat di PostgreSQL.

Dijalankan di SUBPROCESS dengan DATABASE_URL di-set sebelum import apa pun (lihat catatan teknis di
test_backup_postgres.py). Di-skip otomatis kalau tidak ada PostgreSQL (conftest.requires_postgres); di CI GitHub
PostgreSQL 16 tersedia sebagai service."""

import os
import subprocess
import sys
import textwrap

from conftest import requires_postgres, APP_DIR

DATABASE_URL = os.environ.get(
    "MUGEN_TEST_DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/mugen_test")

_SCRIPT = textwrap.dedent("""
    import os, sys
    sys.path.insert(0, {app_dir!r})
    os.environ["DATABASE_URL"] = {database_url!r}

    import db_compat
    with db_compat.get_conn() as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")

    import postgres_schema
    postgres_schema.create_all()
    postgres_schema.create_all()   # idempotent: kolom komisi tidak boleh error saat dijalankan ulang

    with db_compat.get_conn() as conn:
        kolom_service = {{r["column_name"] for r in conn.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'services'").fetchall()}}
        kolom_detail = {{r["column_name"] for r in conn.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'transaksi_detail'").fetchall()}}
    assert {{"komisi_tipe", "komisi_nilai"}} <= kolom_service, kolom_service
    assert {{"komisi_tipe", "komisi_nilai"}} <= kolom_detail, kolom_detail

    import tenant_db
    import database as db
    import pengaturan_service

    tenant = tenant_db.buat_tenant("pytest-komisi", "Pytest Komisi")
    barber = db.add_barber("Barber Komisi", tenant_id=tenant)
    sid = db.add_service("Potong Komisi", 100000, tenant_id=tenant)

    # layanan baru: default persen 40
    s = db.get_service(sid)
    assert s["komisi_tipe"] == "persen" and float(s["komisi_nilai"]) == 40.0, s

    # nominal 15.000 -> 2 layanan = 30.000, tidak dikurangi modal
    pengaturan_service.update_service_lengkap(sid, komisi_tipe="nominal", komisi_nilai=15000)
    tx = db.tambah_transaksi("2026-03-01", barber, [{{"service_id": sid, "jumlah": 2}}])
    t1 = db.get_transaksi(tx)
    assert t1["total_komisi"] == 30000, t1["total_komisi"]
    item = t1["items"][0]
    assert item["komisi_tipe"] == "nominal" and float(item["komisi_nilai"]) == 15000.0, item

    # ubah komisi layanan -> transaksi lama TIDAK berubah (snapshot), transaksi baru memakai komisi baru
    pengaturan_service.update_service_lengkap(sid, komisi_tipe="persen", komisi_nilai=50)
    assert db.get_transaksi(tx)["total_komisi"] == 30000
    tx2 = db.tambah_transaksi("2026-03-02", barber, [{{"service_id": sid, "jumlah": 1}}])
    assert db.get_transaksi(tx2)["total_komisi"] == 50000

    # jalur batch (get_transaksi_list) sama persis
    per_id = {{x["id"]: x["total_komisi"] for x in db.get_transaksi_list(tenant_id=tenant)}}
    assert per_id[tx] == 30000 and per_id[tx2] == 50000, per_id

    # batas komisi nominal: maksimal (Harga - Modal)
    pengaturan_service.update_service_lengkap(sid, modal=10000)
    try:
        pengaturan_service.update_service_lengkap(sid, komisi_tipe="nominal", komisi_nilai=95000)
        raise AssertionError("nominal 95.000 > (100.000 - 10.000) seharusnya ditolak")
    except ValueError as e:
        assert "Harga - Modal" in str(e)
    pengaturan_service.update_service_lengkap(sid, komisi_tipe="nominal", komisi_nilai=90000)

    print("SUBPROCESS_OK")
""")


@requires_postgres
def test_komisi_per_layanan_terhadap_postgres_sungguhan():
    proc = subprocess.run(
        [sys.executable, "-c", _SCRIPT.format(app_dir=APP_DIR, database_url=DATABASE_URL)],
        capture_output=True, text=True, timeout=120,
    )
    assert "SUBPROCESS_OK" in proc.stdout, f"stdout:\n{proc.stdout}\n\nstderr:\n{proc.stderr}"
