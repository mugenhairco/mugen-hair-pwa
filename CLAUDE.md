# Catatan kerja untuk Claude di repo ini

## Selalu manfaatkan konektor Neon untuk cek skema database nyata

Database produksi aplikasi ini adalah Postgres di **Neon** (project "Mugen").
Sebelum menebak-nebak kolom/tabel apa yang ada (misalnya saat menulis test
harness, migrasi baru, atau debugging query) -- **cek dulu skema ASLI lewat
tool Neon** (`mcp__Neon__get_database_tables`, `inspect_database`, atau
`run_sql` read-only), bukan rekonstruksi manual dari grep migration file yang
tersebar di banyak modul (`*_migrasi.py`, blok ALTER inline di `postgres_schema.py`,
dst). Ini menghindari coba-gagal berulang (contoh nyata: kolom `services.modal`,
`bookings.tenant_id` yang sempat tidak ketebak saat bikin test harness untuk
fitur Upload Rekap).

Catatan: skema lokal (SQLite, `database.py`/`*_db.py` + modul `*_migrasi.py`)
tetap sumber kebenaran untuk *perilaku* migrasi incremental (ALTER TABLE
idempotent dst) -- Neon dipakai untuk **verifikasi cepat** state skema nyata
saat ragu, bukan pengganti proses migrasi itu sendiri.

## Selalu manfaatkan konektor Sentry untuk cek error produksi nyata

Monitoring error aplikasi ini sudah aktif lewat **Sentry** (project
`rivoir-backend`, opt-in lewat env var `SENTRY_DSN` di `main.py`). Saat
mendiagnosis bug yang dilaporkan Owner terjadi di PRODUKSI (bukan cuma lokal),
atau sebelum/sesudah fitur baru dideploy -- **cek dulu lewat tool Sentry**
(`mcp__Sentry__search_errors`, `get_issue_details`, `get_event_stacktrace`)
untuk lihat stack trace & frekuensi error nyata, bukan cuma menebak dari baca
kode atau menunggu Owner menyalin pesan error manual. Berguna juga untuk
verifikasi pasif: setelah fitur baru live, cek apakah ada error baru muncul
di project itu yang berkaitan.
