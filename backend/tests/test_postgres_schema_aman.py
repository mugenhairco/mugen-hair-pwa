"""Regresi HOTFIX: karakter '%' di dalam string DDL postgres_schema (termasuk di KOMENTAR SQL, mis. "40%" atau
"% dari") membuat psycopg2 menganggapnya penanda format parameter -> `IndexError: tuple index out of range` saat
create_all() jalan di PostgreSQL -> aplikasi gagal start ("Application startup failed") di deploy produksi.
Test ini statis (tanpa PostgreSQL) supaya kesalahan seperti itu tertangkap di CI sebelum deploy."""

import postgres_schema


def _string_ddl():
    for nama in dir(postgres_schema):
        nilai = getattr(postgres_schema, nama)
        if not nama.startswith("__") and isinstance(nilai, str) and any(k in nilai for k in ("CREATE TABLE", "ALTER TABLE", "CREATE INDEX", "CREATE UNIQUE")):
            yield nama, nilai


def test_string_ddl_tidak_mengandung_karakter_persen():
    ditemukan = list(_string_ddl())
    assert ditemukan, "string DDL postgres_schema tidak ditemukan -- test ini perlu disesuaikan"
    for nama, nilai in ditemukan:
        assert "%" not in nilai, f"{nama} mengandung '%' (pakai kata 'persen', atau '%%' kalau memang perlu) -- merusak psycopg2"
