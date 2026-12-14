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

## Server Live Chat (Baileys) ada di akun Render LAIN -- tidak terlihat dari sini

Owner memakai **akun Render terpisah** untuk server Live Chat (sidecar
Node.js `baileys-service/`) -- BUKAN akun/workspace Render yang terhubung
ke tool `mcp__Render__*` di sesi ini. Service `mugen-hair-baileys` yang
TERLIHAT lewat tool Render sesi ini (workspace "My Workspace") **belum
pasti** server produksi yang sungguhan dipakai untuk Live Chat -- JANGAN
simpulkan status deploy/suspend/live dari situ sebagai kebenaran mutlak
soal server Live Chat yang sedang dipakai Owner. Kalau Owner tanya soal
status server Live Chat dan hasil cek lewat tool Render sesi ini terasa
tidak sinkron dengan apa yang Owner lihat sendiri, TANYAKAN dulu alih-alih
langsung percaya hasil tool -- kemungkinan besar itu akun/service yang
berbeda, bukan bug.

## CODE MODIFICATION & DEBUGGING RULES

### 1. Jangan Membaca Seluruh Codebase dari Awal

Setiap kali melakukan perbaikan, perubahan fitur, penambahan fitur, debugging, atau menangani bug dan error:

* DILARANG membaca atau menganalisis seluruh codebase dari awal tanpa alasan teknis yang jelas.
* Jangan melakukan full project scan untuk pekerjaan yang hanya menyangkut bagian tertentu.
* Jangan membaca file yang tidak memiliki hubungan langsung dengan pekerjaan.
* Jangan mengulang analisis file yang sebelumnya sudah dipahami dan masih relevan.

### 2. Gunakan Targeted Code Analysis

Sebelum melakukan perubahan:

1. Identifikasi lokasi kode yang berkaitan dengan masalah atau permintaan.
2. Telusuri hanya file, komponen, function, API endpoint, database query, atau konfigurasi yang berhubungan.
3. Periksa dependency dan alur kode yang benar-benar terdampak.
4. Pahami hubungan antara kode terkait sebelum melakukan perubahan.
5. Jika sudah menemukan penyebab masalah, langsung fokus pada bagian tersebut.

### 3. Pertahankan Kode yang Tidak Berkaitan

* Jangan mengubah kode di luar ruang lingkup pekerjaan.
* Jangan melakukan refactoring besar jika tidak diminta.
* Jangan mengubah struktur atau arsitektur aplikasi tanpa kebutuhan teknis yang jelas.
* Jangan menghapus fitur yang sudah berjalan dengan baik.
* Pertahankan kompatibilitas dengan fitur lain yang sudah ada.
* Hindari perubahan yang berpotensi menimbulkan bug baru.

### 4. Debugging dan Error Handling

Ketika menemukan bug atau error:

1. Identifikasi error berdasarkan pesan, stack trace, log, dan lokasi kejadian.
2. Telusuri sumber error secara spesifik.
3. Periksa kode yang menjadi penyebab langsung dan dependency yang relevan.
4. Jangan melakukan pemeriksaan seluruh aplikasi jika sumber masalah sudah dapat dipersempit.
5. Perbaiki akar masalah (root cause), bukan hanya menyembunyikan gejalanya.
6. Jangan mengubah bagian lain yang tidak berkaitan dengan error tersebut.

### 5. Testing Setelah Perubahan

Setelah melakukan perubahan:

* Jalankan test yang berkaitan dengan kode yang diubah.
* Periksa kemungkinan dampak terhadap fungsi yang memiliki hubungan langsung.
* Pastikan tidak ada error baru akibat perubahan.
* Jangan menjalankan full test suite jika tidak diperlukan, kecuali perubahan memiliki dampak luas atau membutuhkan verifikasi menyeluruh.
* **PERMINTAAN Owner (WAJIB)**: setiap ada perubahan kode (bugfix maupun fitur baru), SELALU tambahkan test baru yang memverifikasi perubahan itu sebelum push -- supaya CI test di GitHub (`pytest` check) tidak failed karena perubahan tidak tercover. Jalankan test baru itu (minimal test file yang relevan, lihat poin di atas) lokal dulu sampai lolos, baru push.
* **PERMINTAAN Owner (WAJIB)**: cek/verifikasi FULL test suite (lintas banyak file/modul) HARUS lewat CI GitHub (`pytest` check setelah push), BUKAN dijalankan penuh secara lokal di sesi ini -- lokal cukup test file yang relevan langsung dengan perubahan (poin di atas). Jangan jalankan `pytest` tanpa target file/filter tertentu di sesi lokal.

### 6. Pengecualian

Pemeriksaan lintas modul atau seluruh codebase hanya diperbolehkan apabila:

* Masalah terbukti melibatkan banyak modul.
* Terjadi konflik dependency antarbagian.
* Perubahan menyangkut arsitektur atau struktur utama aplikasi.
* Diperlukan untuk menemukan root cause yang tidak dapat diidentifikasi melalui pemeriksaan terarah.

Jika perlu memperluas pemeriksaan, lakukan secara bertahap berdasarkan bukti teknis, bukan langsung membaca seluruh project.

### 7. Prinsip Utama

WORK SMART, NOT SCAN EVERYTHING.

Fokus pada kode yang relevan, pahami alur yang terdampak, lakukan perubahan sekecil mungkin, dan pastikan hasilnya benar.

Prioritaskan:

* Minimal code changes.
* Targeted file inspection.
* Root cause analysis.
* No unrelated modifications.
* Preserve existing functionality.
* Efficient token and context usage.
