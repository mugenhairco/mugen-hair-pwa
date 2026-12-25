"""test_db_compat_translate_kutip_dua.py — BUGFIX PRODUKSI (deploy PR #471
dan #479 gagal total, "IndexError: tuple index out of range" di
postgres_schema.create_all()): db_compat._TOKEN_RE (dipakai _translate()
untuk mengganti '?' -> '%s' di LUAR string literal) SEBELUMNYA hanya
melindungi string literal berkutip SATU ('...'), BUKAN berkutip DUA ("...").

Komentar SQL "-- BUGFIX PERFORMA \"Sudah Booking?\" ..." di
postgres_schema.py (ditambahkan PR #471) punya '?' di dalam kutip dua --
ikut tertukar jadi placeholder "%s" palsu oleh _translate(), lalu psycopg2
gagal begitu dipanggil dengan params=() (tuple kosong, nilai default
db_compat._PGConn.execute()/_PGCursor.execute() untuk statement DDL polos
yang memang tidak punya parameter apa pun).

Dua lapis pengujian:
1. Reproduksi persis string yang sebelumnya menyebabkan bug (regression
   test sempit, langsung menunjuk akar masalah).
2. Pemindaian SELURUH statement DDL di postgres_schema._TABLES -- supaya
   kalau suatu saat ada komentar/teks baru dengan pola sama ('?' di dalam
   kutip dua, atau '%' tunggal yang lolos tidak di-escape '%%'), test ini
   gagal SEBELUM sempat dideploy, bukan ketemu lagi di produksi."""

import re

from conftest import APP_DIR  # noqa: F401  (memastikan sys.path sudah disiapkan conftest)

import db_compat
import postgres_schema

_PERSEN_TUNGGAL_RE = re.compile(r"%(?!%)")


def test_tanda_tanya_di_dalam_kutip_dua_tidak_ikut_diterjemahkan():
    komentar_asli = '-- BUGFIX PERFORMA "Sudah Booking?" (lihat migrasi)'
    hasil = db_compat._translate(komentar_asli)
    assert hasil == komentar_asli, (
        "'?' di dalam kutip dua HARUS tetap apa adanya (bukan tertukar jadi '%s') -- "
        f"dapat: {hasil!r}"
    )
    assert "%s" not in hasil


def test_tanda_tanya_placeholder_asli_tetap_diterjemahkan():
    # Pastikan perbaikan di atas tidak sampai merusak jalur placeholder
    # ASLI (bare '?' di luar kutip apa pun) -- harus tetap jadi '%s'.
    query = "SELECT * FROM t WHERE id = ? AND nama = ?"
    hasil = db_compat._translate(query)
    assert hasil == "SELECT * FROM t WHERE id = %s AND nama = %s"


def test_tanda_tanya_di_dalam_kutip_satu_tetap_aman_seperti_sebelumnya():
    query = "SELECT * FROM t WHERE ket = 'kenapa?' AND id = ?"
    hasil = db_compat._translate(query)
    assert hasil == "SELECT * FROM t WHERE ket = 'kenapa?' AND id = %s"


def test_seluruh_statement_ddl_bebas_dari_placeholder_tak_disengaja():
    """create_all() memanggil conn.execute(statement) TANPA params (tuple
    kosong) untuk setiap statement DDL di _TABLES -- setelah _translate(),
    statement itu TIDAK BOLEH mengandung '%' tunggal (tidak di-escape
    '%%') sama sekali, karena psycopg2 akan selalu gagal IndexError begitu
    mencoba mengisi placeholder yang tidak punya pasangan nilai."""
    gagal = []
    for pernyataan in postgres_schema._TABLES.strip().split(";\n\n"):
        pernyataan = pernyataan.strip()
        if not pernyataan:
            continue
        hasil = db_compat._translate(pernyataan)
        if _PERSEN_TUNGGAL_RE.search(hasil):
            gagal.append(pernyataan.splitlines()[0][:100])
    assert not gagal, (
        "Statement DDL berikut mengandung '%' tunggal (atau '?' di luar kutip) "
        f"setelah _translate() -- akan gagal di Postgres (params=() kosong): {gagal}"
    )
