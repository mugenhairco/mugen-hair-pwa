// service-worker.js
// TAHAP 1 (skeleton): cache app-shell dasar saja, supaya PWA bisa di-install
// dan sudah tervalidasi sebagai service worker. Strategi caching untuk data
// (API calls) akan disempurnakan di tahap-tahap berikutnya sesuai kebutuhan
// tiap modul (Dashboard, Input Data, dst) — SENGAJA belum agresif men-cache
// data supaya tidak menampilkan data basi/salah ke user (data transaksi &
// stok harus selalu akurat, bukan dari cache lama).

// REVISI: dinaikkan v7 -> v8 karena revisi ini mengubah isi beberapa file
// yang ikut di-cache app-shell (nav.js, router.js, dashboard_owner.js,
// dashboard_barber.js, pengaturan.js, rekap.js). TANPA menaikkan
// CACHE_NAME, browser tidak akan menganggap service-worker.js berubah
// (byte-nya identik), jadi service worker LAMA yang sudah ter-install di
// perangkat user akan terus menyajikan versi JS LAMA dari Cache Storage
// selamanya walau server sudah di-deploy ulang dengan kode baru -- persis
// gejala "deploy sukses tapi tampilan masih perilaku lama". Setiap revisi
// berikutnya yang mengubah file di APP_SHELL WAJIB menaikkan angka ini.
// v8 -> v9: kartu "Jumlah Service" (dashboard_owner.js, dashboard_barber.js)
// dan perbaikan login.js (autocapitalize).
// v9 -> v10: konfirmasi Keluar, spinner loading global + delay 1,5 detik di
// semua tombol yang memanggil server (ui.js, api.js, nav.js, login.js, dan
// semua pages/*.js), bugfix pesan error login (api.js), grafik pendapatan
// harian/bulanan khusus Dashboard Owner (dashboard_owner.js, style.css).
// v10 -> v11: Modul BOOKING baru -- halaman publik /book (book_public.js)
// dan halaman internal Booking (booking.js) ditambahkan ke APP_SHELL,
// nav.js/router.js/style.css berubah untuk mendukungnya.
// v11 -> v12: Penyempurnaan Form Booking Customer -- book_public.js (header/
// banner/footer/pesan dari Setting, kalender ikut Hari Operasional & Hari
// Libur Toko, foto barber, label/instruksi metode pembayaran custom),
// booking.js (Hari Operasional, Hari Libur Toko, Label & Instruksi Metode
// Pembayaran, Link Booking, kontrol status/foto/urutan barber & urutan
// service), pengaturan.js (Tagline/Deskripsi/Website/Banner di Identitas,
// kontrol status/foto/urutan barber, urutan layanan), style.css berubah.
// v12 -> v13: Perbaikan UI/UX halaman booking -- book_public.js (animasi
// slide+fade antar step, kartu "Booking Berhasil" dirapikan jadi field
// berlabel), style.css berubah.
// v13 -> v14: REVISI -- Modul Produk (Harga Modal/Harga Jual, tipe transaksi
// Tester) di produk.js; kartu "Penjualan Produk" di dashboard_owner.js;
// label acuan Bonus Service dinamis (bukan hardcode Dry Cut + Cut & Wash
// lagi) di dashboard_owner.js/dashboard_barber.js; tab Setting > Bonus
// Service & Setting > Uang Harian baru di pengaturan.js; loading animation
// + teks kustom saat Sign Out (nav.js) dan withLoading() diperluas
// (ui.js); bugfix konsistensi loading di booking.js (QRIS merchant);
// style.css berubah.
// v14 -> v15: REVISI UI/UX Modern -- tema TERANG baru menggantikan tema
// gelap+emas (style.css, palet warna/radius/shadow/tipografi/animasi
// menyeluruh termasuk Web Booking), watermark developer + theme-color baru
// (index.html, manifest.json), label RAFIQ dihapus dari tampilan Barber
// (pengaturan.js, data/logika is_rafiq tidak berubah).
// v15 -> v16: REVISI UI/UX -- Dark Mode & Light Mode per akun (theme.js
// baru, style.css token gelap + switch, endpoint /api/auth/tema,
// Setting > Tampilan di pengaturan.js, switch di sidebar untuk Barber di
// nav.js, router.js memaksa tema TERANG khusus di halaman Web Booking);
// toast sukses/info dihilangkan total, hanya toast error yang tampil
// (ui.js), teks proses ditambahkan di banyak withLoading() (login.js,
// book_public.js, booking.js, produk.js, pengaturan.js, input_data.js,
// pengeluaran.js, sinkronisasi.js); transisi Fade In murni opacity di
// area konten tiap pindah menu (style.css, .content); animasi Slide+Fade
// di halaman Login HANYA saat aplikasi pertama dibuka/setelah Logout
// (state.js, router.js, nav.js, login.js); halaman awal Web Booking kini
// tombol besar "BOOKING" dengan animasi terbang lintasan Z + motion blur
// sebelum form wizard muncul (book_public.js, style.css); Dashboard Owner:
// judul/deskripsi "Service Bulan Ini" disederhanakan jadi judul tabel
// "SERVICE BULAN INI", header "Customer" di tabel Per Barber jadi
// "Service" (dashboard_owner.js).
// v16 -> v17: REVISI Struktur Setting -- tab "Komisi & Bonus" disederhanakan
// jadi "Komisi" (persentase komisi + aturan potongan Bonus Customer saja),
// Target Bonus Service (tier) pindah ke tab Bonus Service jadi satu pusat
// pengaturan bonus, Potongan Modal Chemical dihapus digantikan Harga Modal
// per-service (dipakai langsung oleh hitung_komisi_service, lihat
// database.py/revisi_setting_migrasi.py), tab Layanan dapat kolom "Nilai
// Komisi Barber" (tampilan, dihitung otomatis), tab Uang Harian dapat field
// Target Jumlah Service Harian yang bisa diatur bebas (dulu hardcode 3)
// (semua di pengaturan.js); teks progress Dashboard Barber disederhanakan
// (dashboard_barber.js); Notifikasi Booking Baru -- badge jumlah booking
// belum dikonfirmasi di menu Booking + suara pengingat sintesis Web Audio
// (khusus Admin), modul baru js/booking_notif.js ditambahkan ke APP_SHELL,
// nav.js/app.js/booking.js/style.css berubah untuk mendukungnya.
// v17 -> v18: AUDIT SINKRONISASI ANTAR DEVICE -- booking.js (Booking List,
// Calendar, Toko Libur, Barber Holiday, Closed Slot, "booking saya" untuk
// Barber) dan dashboard_owner.js (grafik harian/bulanan) sebelumnya TIDAK
// PERNAH menampilkan offlineBanner walau semua fetch-nya memakai
// useCache:true -- kalau jaringan sempat putus sesaat, halaman-halaman itu
// diam-diam menampilkan data cache lokal LAMA tanpa tanda apa pun, salah
// satu penyebab gejala "kadang sinkron kadang tidak" yang dilaporkan.
// Sekarang semuanya konsisten menampilkan offlineBanner. produk.js: dropdown
// filter Riwayat Mutasi sekarang ikut di-refresh setelah Tambah/Ubah Produk
// (sebelumnya baru muncul setelah halaman dibuka ulang). Lihat juga
// perubahan backend (database.py WAL mode, main.py logging + endpoint
// /api/health/diagnostik) di CHANGELOG README -- tidak memengaruhi
// APP_SHELL frontend tapi bagian dari perbaikan yang sama.
// v20 -> v21: REVISI Menu Booking & Aset PWA -- nomor WhatsApp customer di
// Menu Booking (booking.js) sekarang link wa.me yang bisa langsung diklik;
// perbaikan logo/banner yang kadang tidak muncul/rusak/lambat saat aplikasi
// pertama dibuka (brand.js: preload + sembunyikan sampai TERBUKTI berhasil
// dimuat alih-alih tampil sebagai ikon rusak; login.js: terapkan cache
// lebih dulu sebelum menunggu refresh dari server; book_public.js: banner
// booking pakai pola sama; index.html: preconnect ke backend Render).
// v21 -> v22: Penyempurnaan Metode Pembayaran Booking (book_public.js) --
// kalau cuma 1 metode pembayaran aktif, customer langsung diarahkan ke
// detailnya tanpa perlu memilih; selector metode tetap tampil seperti
// biasa kalau 2+ metode aktif; tombol "Download QRIS" baru (fetch->blob->
// anchor download, dengan fallback buka tab baru) supaya customer bisa
// unduh gambar QRIS kualitas asli, kompatibel browser & PWA Android/iPhone.
// v22 -> v23: REVISI Penyempurnaan Sistem Booking -- alur Metode Pembayaran
// diubah jadi Ringkasan+Metode -> tombol Konfirmasi -> loading -> Halaman
// Pembayaran (QRIS/transfer/cash) yang baru terpisah, tombol Download QRIS
// didesain ulang modern (ikon + ripple, style.css) dengan nama file rapi
// "<Nama-Barbershop>-QRIS.<ext>" (book_public.js). Slot jam booking hari
// ini kini dihitung memakai zona waktu Asia/Jakarta (WIB) di backend
// (booking_db.py, requirements.txt: tzdata) supaya konsisten dengan jam
// WIB customer, bukan jam server (Render defaultnya UTC).
// v23 -> v24: PR 1 "Revisi Konsep Website Booking" -- tab baru "Website
// Content" di Booking Panel (booking.js, KHUSUS Owner/'admin', TIDAK
// pernah untuk staff) untuk mengelola konten CMS halaman publik /book yang
// akan dibangun ulang jadi landing page penuh di PR 2 (Hero/About/Gallery/
// Visit Us/Social/Footer/Booking CTA/Contact) -- backend baru
// website_content.py + routers/website.py (/api/website/*), tabel baru
// website_gallery (postgres_schema.py sekaligus). style.css: grid
// thumbnail Gallery drag & drop.
// v24 -> v25: PR 2 "Revisi Konsep Website Booking" -- book_public.js
// dibangun ulang total: halaman awal "BOOKING" terbang diganti landing
// page penuh (Hero/About/Gallery/Visit Us/Connect With Us/Closing,
// konsumsi /api/website/* dari PR 1), wizard booking hanya muncul setelah
// tombol "Book Appointment" ditekan, urutan step diubah (Choose Barber ->
// Choose Service -> Select Date -> Select Time -> Your Details -> Payment
// -- Service sekarang SEBELUM Date/Time supaya slot langsung
// duration-aware sejak awal), SELURUH teks UI diterjemahkan ke Bahasa
// Inggris, indikator "Langkah X dari Y" diganti pagination dots di bawah
// konten. style.css: CSS landing page baru, CSS "BOOKING" terbang lama
// dihapus (sudah tidak dipakai), durasi animasi step disamakan ke 300ms.
// v25 -> v26: PR 3 "Revisi Konsep Website Booking" (terakhir dari 3 PR) --
// SEO (title/meta description/keywords/OG Image, di-inject ke <head> saat
// landing page dibuka), Branding (Primary/Secondary Color HANYA berlaku
// di halaman publik /book lewat CSS custom property scoped, Favicon &
// Splash Screen upload dengan catatan jujur soal PWA yang sudah
// ter-install), Footer legal (Privacy Policy & Terms and Conditions,
// tampil lewat overlay tanpa route baru). Backend: website_content.py +
// routers/website.py bertambah field/endpoint baru (reuse tabel settings
// yang sudah ada, tidak ada skema baru), booking.js (tab Website Content)
// dapat card SEO & Branding baru.
// v26 -> v27: REVISI STRUKTUR WEBSITE CONTENT -- Tagline/Deskripsi/Alamat/
// Nomor WA/Website/Jam Operasional/Header/Footer dipindah TOTAL dari Setting
// > Identitas Barbershop & Booking Settings ke Booking > Website Content
// (pengaturan_identitas.py, booking_db.py, pengaturan.js, booking.js);
// SEO/Branding warna/Favicon/Splash Screen/Footer legal DIHAPUS TOTAL, tidak
// ada penggantinya (website_content.py, routers/website.py, booking.js).
// Hero sekarang mendukung Gambar ATAU Video (hero-image endpoint baru,
// format video fleksibel MP4/MOV/WEBM/dst). Background Website baru --
// Image (upload + slider opacity) atau Light/Dark preset polos, kontras
// otomatis menyesuaikan (background-image endpoint baru, book_public.js
// terapkanBackground()). book_public.js dibangun ulang total: urutan
// section Hero/About/Gallery/Visit Us/Opening Hours/Book Appointment/
// Connect With Us/Footer, SATU tombol Book Appointment saja (link selalu ke
// wizard, tidak bisa diatur), Connect With Us jadi ikon kecil horizontal
// (Instagram/TikTok/WhatsApp saja, auto-hide kalau semua kosong), setiap
// section/elemen kosong TIDAK PERNAH dirender (bukan disembunyikan CSS) --
// tidak ada lagi kotak/jarak kosong. Watermark developer BESAR disembunyikan
// khusus di /book (router.js + book_public.js, class body.book-public-
// active), watermark KECIL footer tetap tampil di mana pun tanpa perubahan.
// style.css: preset warna Light/Dark background, layer gambar background +
// opacity, styling Connect With Us baru, CSS legal/SEO/Branding/Closing lama
// yang sudah tidak terpakai dihapus.
// v27 -> v28: Laporan PDF (Setting > Backup) -- Laporan Transaksi & Laporan
// Pengeluaran sekarang dipilih lewat rentang tanggal bebas (Dari - Sampai,
// pengaturan.js) alih-alih Bulan/Tahun, supaya teks "Periode:" di PDF
// menunjukkan rentang tanggal sebenarnya (mis. "3 - 25 Juli 2026"), bukan
// cuma nama bulan & tahun (laporan_pdf.py, database.py get_transaksi_list(),
// pengeluaran_db.py get_pengeluaran_list(), routers/pengaturan.py). Rekap
// Bulanan Barber TETAP Tahun+Bulan (perhitungan bonus/komisi/uang harian
// bertumpu pada batas bulan kalender, tidak diubah).
// v28 -> v29: Modul Karyawan (Fase 1) -- Slip Gaji Otomatis. Sidebar dapat
// mekanisme grup/submenu BARU (sebelumnya 100% flat, nav.js) supaya modul
// Karyawan berikutnya (Kasbon, Reimburse, dst) tinggal menambah entri
// tanpa mengubah mekanismenya lagi; grup dengan 1 child (kondisi saat ini)
// otomatis dirender flat, "naik kelas" jadi dropdown begitu child kedua
// ditambahkan. Slip Gaji = Gaji Pokok (field baru per-barber, opsional,
// default 0, backend slip_gaji_db.py) + Komisi/Tips/Uang Harian/Bonus
// Customer (dari database.get_ringkasan_barber_bulan() yang SUDAH ADA,
// bukan dihitung ulang) - Potongan Kasbon (selalu 0/manual, modul Kasbon
// belum ada) - Potongan Lain (manual) = Total Diterima, dengan status
// Belum/Sudah Dibayar (terkunci begitu Sudah Dibayar). Halaman baru
// pages/slip_gaji.js (satu halaman, sudut pandang beda untuk Owner/Admin
// vs Barber, sama seperti pola Rekap), unduh PDF lewat laporan_pdf.py
// (helper tata letak yang sama dipakai ulang, TIDAK ada layout PDF baru).
// v30: Modul Karyawan Fase 2 (Kasbon Karyawan) -- halaman baru
// pages/kasbon.js, grup sidebar "Karyawan" sekarang punya 2 child (Slip
// Gaji + Kasbon) jadi benar-benar dirender sebagai dropdown (lihat nav.js).
// v31: Modul Karyawan Fase 3 (Komisi -- Audit & Penyesuaian) -- halaman baru
// pages/komisi.js (penyesuaian bonus/potongan komisi manual + audit trail,
// terintegrasi ke Slip Gaji lewat kolom penyesuaian_komisi), grup sidebar
// "Karyawan" sekarang punya 3 child (Slip Gaji/Kasbon/Komisi).
// v32: Modul Karyawan Fase 4 (Reimburse) + Fase 5 (Izin & Cuti) -- dua
// halaman baru pages/reimburse.js (klaim self-service barber + upload
// bukti + approval, terintegrasi ke Slip Gaji lewat kolom reimburse) dan
// pages/izin_cuti.js (pengajuan izin/cuti self-service + approval + badge
// notifikasi lewat js/izin_notif.js baru), grup sidebar "Karyawan"
// sekarang punya 5 child. nav.js: mekanisme badge digeneralisasi (data-
// driven lewat badgeId/badgeRoles, bukan hardcode "#/booking" lagi).
// v33: Modul Keuangan Fase 1 (Pemasukan) + Fase 2 (Transfer Kas/Bank) --
// dua halaman baru pages/pemasukan.js (cermin pengeluaran.js) dan
// pages/transfer.js. Grup sidebar baru "Keuangan" berisi Pemasukan/
// Pengeluaran/Transfer Kas-Bank -- Pengeluaran DIPINDAH ke grup ini (hash
// #/pengeluaran & halamannya TIDAK berubah, murni penataan ulang sidebar).
// v34: Transfer Kas/Bank DIHAPUS TOTAL, diganti pages/uang_kas.js (Saldo
// Kas Awal + penyesuaian manual). Karyawan non-barber (Kasir/OB/Kru)
// ditambah, tab Setting > Barber jadi Setting > Karyawan.
// v35: Seluruh ikon aplikasi (favicon, ikon manifest PWA semua ukuran,
// maskable, apple-touch-icon) diganti dari placeholder logo "M" ke logo
// resmi MUGEN Hair Co. -- nama file TIDAK berubah, jadi CACHE_NAME WAJIB
// dinaikkan supaya instalasi yang sudah ada tidak terus memakai ikon lama
// dari cache (pola sama seperti setiap perubahan APP_SHELL lain).
// v36: Fitur Hapus Rekap Transaksi khusus Owner -- dialog konfirmasi
// modern baru (ui.js: confirmModal(), style.css: .modal-*) + tombol
// Hapus di tabel Rekap Transaksi (rekap.js).
// v37: Perluasan Hapus Rekap Transaksi -- kolom Aksi (Owner) sekarang juga
// menghapus klaim Reimburse yang sudah disetujui, dan membatalkan
// pembayaran Kasbon manual (bukan hasil potong otomatis Slip Gaji),
// rekap.js.
// v38: Dukungan Barber + Non-Barber -- Input Data punya dropdown Input
// Data Barber/Non-Barber baru (input_data.js), Rekap Transaksi menampilkan
// & menghapus baris Gaji Non-Barber juga (rekap.js), Setting > Karyawan
// bisa membuat role kustom Non-Barber (pengaturan.js).
// v39: Perbaikan Alur Cetak PDF -- tombol "Cetak PDF" di SELURUH halaman
// (Rekap, Slip Gaji, Kasbon, Komisi, Reimburse, Izin & Cuti, Pemasukan,
// Pengeluaran, Uang Kas) sekarang menampilkan Preview PDF dulu (Zoom/Nomor
// Halaman/Download/Print/Kembali, lihat pdf_preview.js + vendor/pdfjs/),
// TIDAK langsung mengunduh. Rekap Transaksi PDF punya pilihan Jenis
// Laporan baru "Rekap Periode (Ringkasan)" (satu baris per karyawan untuk
// seluruh periode). Kolom Service di seluruh tampilan Rekap sekarang
// multi-baris (satu jenis service per baris, bukan digabung koma).
// v40: Revisi kolom Keterangan -- Rekap Periode (Ringkasan) sekarang punya
// kolom Keterangan (Catatan/Kasbon/Reimburse/tiap hari Libur, satu baris
// per info, lihat rekap_ringkasan.py). Kolom Ket. di Rekap Transaksi
// (layar) dan Ket di Rekap Detail (PDF) sekarang juga multi-baris kalau
// berisi lebih dari satu info, bukan digabung titik-koma (ui.js
// keteranganCell(), laporan_pdf.py _sel_keterangan()).
// v44 -> v45: FONDASI Multi-Tenant Phase 2.2 -- Tenant Branding & Platform
// Branding (White Label). brand.js dirombak: sumber data pindah dari
// /api/pengaturan/identitas ke /api/tenant/branding (fallback platform
// "Developer" saat tenant belum dikenali), favicon & warna Primary/
// Secondary sekarang ikut diterapkan secara dinamis (bukan cuma nama/logo).
// refresh() (fetch ke server) sekarang HANYA dipanggil sekali saat app.js
// boot + sekali lagi tepat setelah login berhasil -- router.js (dipanggil
// tiap pindah menu) sekarang pakai applyToDom() dari cache saja, TIDAK
// fetch ulang tiap navigasi. Tab baru Setting > Branding (pengaturan.js).
// index.html/manifest.json: fallback statis sebelum JS jalan diganti dari
// "MUGEN Hair Co." jadi "Developer" (branding platform generik, BUKAN
// nama satu tenant tertentu). style.css: token --accent-secondary baru.
// v45 -> v46: Setting > Branding tab baru (pengaturan.js) -- Nama
// Barbershop, Logo, Favicon (upload/hapus), Primary/Secondary Color,
// Tagline, Alamat, WhatsApp, Email, Website dalam satu form, plus entri
// baru di grup Setting pada Hak Akses Admin ("izin_setting_branding").
// v46 -> v47: brand.js -- query string `?tenant=<slug>` di URL saat ini
// (mekanisme tenant discovery yang sudah ada sejak Phase 1) sekarang juga
// dipakai untuk menampilkan branding tenant SEBELUM login, ditemukan lewat
// verifikasi E2E langsung (link khusus per-toko sebelumnya cuma didukung
// endpoint publik lain seperti /book, belum di brand.js).
// v55 -> v56: FONDASI Multi-Tenant Phase 3 (Subscription & Tenant
// Lifecycle) -- subscription.js baru (cache akses_diblokir app-wide),
// pages/subscription_blocked.js baru (halaman status saat Expired/
// Suspended/Cancelled), router.js/app.js/login.js mengalihkan tenant yang
// diblokir, pengaturan.js tab baru "Subscription" (Owner read-only),
// superadmin.js kelola package/status/trial/grace/pembayaran VA per toko,
// book_public.js menampilkan "Booking Tidak Tersedia" saat diblokir,
// style.css badge-warning baru.
// v56 -> v57: PERBAIKAN MEKANISME CACHE & UPDATE PWA -- keluhan "harus
// Hard Refresh/hapus cache manual tiap deploy baru" diperbaiki di EMPAT
// lapisan sekaligus:
// 1. install: precache SEKARANG fetch(url, {cache:"reload"}) satu per
//    satu (bukan cache.addAll() polos) -- addAll() tidak menjamin bypass
//    HTTP cache browser/CDN, jadi precache BISA SAJA diam-diam mengambil
//    byte LAMA walau CACHE_NAME sudah berubah, kalau host menyajikan
//    Cache-Control yang agresif untuk file statis.
// 2. fetch: navigasi (buka halaman/reload, event.request.mode ===
//    "navigate") sekarang NETWORK-FIRST (fallback ke cache index.html
//    HANYA saat offline) -- sebelumnya cache-first PENUH, jadi index.html
//    (dan referensi <script>/<link> ?v=... di dalamnya) bisa tersaji dari
//    cache lama sampai proses update Service Worker BENAR-BENAR kelar,
//    walau user sudah menekan reload biasa.
// 3. APP_SHELL sekarang membawa query "?v=<versi>" (index.html memakai
//    query yang SAMA persis untuk tiap <script src>/<link href>) --
//    cache-busting di lapisan URL, independen total dari Service Worker
//    (tetap benar walau SW gagal register/browser tidak mendukungnya).
// 4. app.js: registrasi sekarang pakai updateViaCache:"none" (paksa
//    browser SELALU network-check byte service-worker.js INI SENDIRI,
//    tidak pernah dari HTTP cache -- ini file paling kritis untuk selalu
//    fresh, karena SELURUH mekanisme deteksi update bergantung padanya),
//    mengecek update tiap 1 jam + tiap tab kembali terlihat. REVISI v204:
//    update sekarang DIAM-DIAM (tidak ada banner/notifikasi apa pun lagi,
//    lihat catatan v203 -> v204 di dekat ASSET_VERSION di bawah) -- TETAP
//    TIDAK PERNAH reload otomatis di tengah sesi (prinsipnya tidak berubah,
//    cuma caranya memberi tahu user yang dihapus).
// v57 -> v58: FONDASI Multi-Tenant Phase 4 (Billing & Payment Midtrans) --
// pages/billing.js baru (halaman Owner: paket & status langganan, katalog
// paket upgrade/downgrade/perpanjang, checkout Snap Midtrans dimuat
// dinamis, riwayat invoice), nav.js/router.js menu & rute baru "#/billing"
// (khusus role admin, TERPISAH dari tab Subscription read-only Phase 3
// yang tidak diubah).
// v58 -> v59: FONDASI Multi-Tenant Phase 4 lanjutan -- superadmin.js
// tiga kartu baru (Paket Billing: harga/durasi/urutan/status/deskripsi/
// limit + checkbox fitur per paket, Katalog Fitur: tambah/nonaktifkan/
// hapus, Monitoring Pembayaran: invoice seluruh toko), kartu Phase 3 yang
// sudah ada TIDAK diubah.
// v69 -> v70: Efisiensi polling badge notifikasi -- booking_notif.js/
// izin_notif.js sekarang pause otomatis (Page Visibility API) saat tab
// disembunyikan/pindah tab lain (SEBELUMNYA: setInterval POLL_MS=15000
// terus jalan app-wide tanpa henti walau tab di background), lalu refresh
// SEKALI + lanjut polling lagi begitu tab terlihat kembali -- mengurangi
// request idle ke backend TANPA mengubah frekuensi (tetap 15 detik) atau
// logika/akurasi badge sama sekali saat tab aktif dilihat.
// v70 -> v71: badge Izin & Cuti (izin_notif.js) TIDAK lagi polling
// periodik sama sekali (SEBELUMNYA: setInterval 15 detik + pause saat tab
// hidden dari revisi v70 di atas) -- sekarang MURNI event-driven: refresh
// hanya saat aplikasi pertama dibuka, tiap kali user berpindah menu
// (router.js::handle()), dan tepat setelah aksi Setujui/Tolak
// (izin_cuti.js) -- permintaan eksplisit Owner supaya backend TIDAK
// dihubungi sama sekali selagi tidak ada aksi apa pun. booking_notif.js
// (badge + suara pengingat Booking baru) TIDAK ikut diubah -- tetap
// polling periodik (dengan pause saat tab hidden dari v70), karena
// notifikasi booking baru butuh lebih real-time (ada suara pengingat).
// v71 -> v72: BUGFIX KRITIS -- Super Admin sempat menampilkan branding
// tenant TERAKHIR yang login di perangkat itu (nama/logo/favicon/warna),
// bukan branding platform, karena cache localStorage branding & slug
// tenant "diingat" TIDAK dihapus saat logout (by design, untuk UX tenant
// yang login lagi) sehingga sempat terbaca/terkirim sebelum refresh()
// selesai. brand.js sekarang mengecek role sesi SEKARANG secara SINKRON
// di dua titik (module load + awal refresh(), SEBELUM `await` apa pun)
// -- Super Admin SELALU dipaksa branding platform + cache tenant
// dibersihkan seketika, TANPA menunggu jaringan, TIDAK ADA jeda/flash
// branding tenant sama sekali lagi (hard refresh, login baru, maupun
// mode Incognito).
// v72 -> v73: 4 micro-interaction terakhir dari checklist Premium UX
// (fondasi + rollout ke seluruh halaman sudah selesai sebelumnya) --
// shake singkat pada .login-error begitu pesan validasi muncul, transisi
// hover/press + fade-in pada Kalender Booking publik (book_public.js),
// tooltip CSS murni ([data-tooltip]) menggantikan title native HANYA di
// sidebar collapsed (nav.js), dan override prefers-reduced-motion untuk
// accordion sidebar (.nav-group-toggle dkk, transisi aslinya tidak
// berubah). Semua CSS murni, tanpa JS baru kecuali penggantian atribut
// title -> data-tooltip/aria-label di nav.js.
// v73 -> v74: BUGFIX Rekap Transaksi (KHUSUS akun Barber, TIDAK mengubah
// tampilan Owner/Admin/Super Admin sama sekali): kolom Komisi yang
// sebelumnya tidak pernah ditampilkan sekarang muncul, Reimburse/Kasbon
// Dibayar jadi kolom sendiri (bukan tersembunyi di dalam Pendapatan), dan
// Pendapatan sekarang benar-benar total baris itu (Komisi+Uang Harian+
// Tips, sebelumnya Uang Harian tidak ikut terhitung) -- lihat rekap.js
// (kolomBarber, isAdmin branch TIDAK disentuh) & laporan_pdf.py
// (buat_pdf_rekap_transaksi(is_barber=...), PDF Barber sekarang landscape
// supaya header tidak terpotong seperti sebelumnya).
// v74 -> v75: BUGFIX Register (Landing Page SaaS): halaman registrasi
// tenant baru sebelumnya bisa menampilkan nama/logo tenant LAIN yang
// pernah login/dibuka di perangkat itu (cache branding tenant-aware,
// pola sama seperti Login) -- SEKARANG SELALU platform "Rivoir" lewat
// MugenBrand.refreshPlatformOnly() (brand.js) + app.js melewati
// MugenBrand.refresh() tenant-aware khusus untuk hash #/register supaya
// tidak balapan/menimpa balik. Halaman lain (Login, dst) TIDAK berubah.
// v75 -> v76: FITUR Alamat Website Tenant (Dashboard Super Admin > Daftar
// Toko): kolom baru "Alamat Website" -- URL subdomain tenant (dari slug)
// atau custom domain (kalau sudah diisi, otomatis ikut begitu berubah di
// masa depan), link bisa diklik langsung + tombol Salin/Buka, "Belum
// dibuat" untuk tenant tanpa slug/domain -- lihat superadmin.js,
// tenant_db.get_website_url(). Murni tampilan/derivasi, tidak ada kolom
// database baru, tidak menyentuh registrasi/autentikasi/multi-tenant.
// v76 -> v77: FITUR Email, Verifikasi Email, Lupa Kata Sandi (Resend) --
// tiga halaman publik baru (lupa_password.js, reset_password.js,
// verify_email.js, semua branding platform Rivoir), tombol "Lupa Kata
// Sandi?" + gerbang "email belum diverifikasi" di login.js, layar "cek
// email Anda" menggantikan auto-login di register.js (tenant baru wajib
// verifikasi dulu sebelum bisa login -- alur #/billing/checkout/webhook
// itu sendiri TIDAK berubah, hanya bergeser ke SETELAH verifikasi), dan
// tab Pengaturan > Profil (Owner menambah/verifikasi email sendiri,
// khusus tenant lama yang belum punya). Tidak mengubah database/JWT/API
// yang sudah ada -- lihat ui.js (ambilQueryHash), router.js (3 route
// baru).
// v77 -> v78: FITUR Subdomain Otomatis per Tenant -- slug hasil registrasi
// mandiri sekarang tanpa pemisah ("mugenhairco", bukan "mugen-hair-co"),
// resolusi tenant dari subdomain (<slug>.rivoirsett.com) AKTIF SECARA
// DEFAULT (sebelumnya opt-in lewat env var kosong), halaman baru "Tenant
// Tidak Ditemukan" (pages/tenant_not_found.js) ditampilkan lewat
// tenant_guard.js di app.js kalau subdomain yang dibuka tidak dikenal
// backend. Root Landing Page (frontend/index.html) redirect bare
// subdomain tenant ke /app/. Tidak mengubah database/JWT/API/isolasi
// data multi-tenant yang sudah ada.
//
// v78 -> v79: FITUR Undangan User Tenant -- field Email opsional di form
// "Tambah User" (Pengaturan > User, pengaturan.js), kirim email undangan
// verifikasi otomatis kalau diisi (backend: routers/pengaturan.py,
// email_templates.py::template_undangan_user()). Tidak mengubah alur
// login/pembuatan user yang sudah ada (password Owner tetap langsung
// berlaku, TIDAK menunggu verifikasi apa pun).
//
// CATATAN PENTING soal ASSET_VERSION di bawah -- WAJIB angka literal DI
// FILE INI (BUKAN diimpor dari file lain mana pun): satu-satunya sinyal
// yang membuat browser mendeteksi "ada Service Worker baru" adalah
// PERBEDAAN BYTE pada file service-worker.js YANG TERDAFTAR itu sendiri
// (algoritma update Service Worker: fetch ulang, bandingkan byte, kalau
// beda baru dianggap "installing"). Kalau angka versi diimpor dari file
// lain, mengubah file LAIN itu TIDAK mengubah SATU BYTE PUN di
// service-worker.js -- browser tidak akan pernah menganggap ada update,
// MEKANISME INI JADI TIDAK BERFUNGSI SAMA SEKALI. Karena itu: SETIAP
// deploy yang mengubah APP_SHELL atau css/style.css WAJIB menaikkan angka
// DI SINI (ASSET_VERSION) DAN query "?v=..." di index.html ke angka yang
// SAMA -- dua tempat, disiplin manual, TIDAK BISA disatukan lewat import
// selama proyek ini tidak memakai proses build (lihat README "tidak ada
// proses build").
// v81 -> v82: HOTFIX Migrasi Subdomain -- redirect URL lama root domain
// (rivoirsett.com/app/*) -> mugen.rivoirsett.com (index.html), tombol Ubah
// Slug tenant di Super Admin (superadmin.js). CATATAN: v80 -> v81
// (PR "Fitur Hapus Tenant") sebelumnya HANYA menaikkan angka ini tanpa ikut
// menaikkan query "?v=..." di index.html (kelalaian, diperbaiki sekarang --
// kedua tempat WAJIB sama, lihat komentar panjang di bawah) -- v82 dipakai
// SEKALIGUS untuk menutup celah itu.
// v82 -> v83: Payment Gateway booking customer (Checkout/Choose Payment
// Channel/Menunggu Pembayaran/Payment Failed/Expired, book_public.js) +
// penghapusan metode Cash (book_public.js, booking.js) + kartu "Payment
// Gateway" booking di Super Admin (superadmin.js, payment_gateway_db.py) --
// DAN Payment Gateway Billing SaaS (Midtrans) dipindah dari environment
// variable ke kartu "Billing SaaS -- Payment Gateway (Midtrans)" di Super
// Admin, DB-backed (superadmin.js, billing_gateway_db.py, midtrans_client.py).
// css/style.css juga berubah (kelas baru book-countdown/book-va-*/
// book-qris-placeholder untuk flow Payment Gateway booking).
// v83 -> v84: REVISI kartu "Billing SaaS -- Payment Gateway" di Super Admin
// (superadmin.js) supaya provider-agnostic -- judul dilepas dari
// "(Midtrans)", TIDAK ADA dropdown Provider, form diperluas jadi tujuh
// field generik (environment/api_key/server_key/client_key/merchant_id/
// secret_key/webhook_url, tidak semua wajib diisi). Alur checkout/webhook/
// aktivasi (midtrans_client.py/billing_webhook.py) TIDAK diubah.
// v84 -> v85: BUGFIX Rekap -- tombol Hapus untuk baris "Keterangan Libur"
// di kolom Aksi (rekap.js), sebelumnya selalu dash karena baris ini tidak
// punya "id" (dihapus lewat barber_id+tanggal, bukan id). Notifikasi sukses
// Setting > Bonus Service/Target Bonus Service/Uang Harian/Hak Akses Admin
// (pengaturan.js) sekarang selalu tampil (force:true, sebelumnya bisa
// senyap kalau toast lain baru saja tampil).
// v85 -> v86: FITUR Logo Resmi Rivoir -- seluruh file ikon platform di
// icons/ (favicon.ico, icon-72..512.png, icon-maskable-192/512.png,
// apple-touch-icon.png) diganti dari logo pita infinity lama ke logo "R"
// resmi Rivoir (nama file TIDAK berubah, jadi ASSET_VERSION WAJIB naik
// supaya pengguna yang sudah install PWA ini tidak terus melihat ikon
// lama dari cache). Ini favicon PLATFORM/default (fallback saat tenant
// belum punya favicon_url sendiri, lihat app/js/brand.js) -- BUKAN
// perubahan pada mekanisme favicon per-tenant itu sendiri, yang tetap
// utuh apa adanya.
// v86 -> v87: REVISI UI/UX Premium Web Booking Tenant -- redesign visual
// menyeluruh halaman /book (style.css blok .book-*, book_public.js) supaya
// identitas visualnya selaras dengan aplikasi kasir: hero premium (scrim
// gradient + glass tagline), step tracker bergaya, kartu/tombol premium
// (gradient, hover lift, ripple diperluas ke lebih banyak tombol), empty
// state & error state (tombol Try Again) baru, reveal-on-scroll section
// landing, kalender .ics client-side di layar Appointment Confirmed. TIDAK
// ADA perubahan API/endpoint/logika booking/validasi -- murni tampilan.
// v87 -> v88: BUGFIX Landing Page /book dirender dobel -- app.js SENGAJA
// memanggil MugenRouter.handle() dua kali saat boot (sekali langsung via
// init(), sekali lagi setelah MugenSubscription.refresh() resolve, untuk
// keperluan halaman internal), dan untuk hash #/book (yang punya operasi
// async sendiri) ini membuat PageBookPublic.render() terpanggil dua kali
// tumpang tindih -- seluruh section landing (Hero/About/Opening Hours/Book
// Appointment CTA/dst) tampil dobel, terlihat seperti halaman kembar.
// Ditambahkan guard di router.js (handle()): panggilan handle() kedua
// dengan hash PERSIS SAMA seperti panggilan sebelumnya (tanpa navigasi
// nyata di antaranya) tidak lagi memicu render ulang. TIDAK ADA perubahan
// API/endpoint/logika booking -- murni perbaikan struktur render.
// v88 -> v89: FITUR Kompatibilitas URL Booking (Instagram Bio dkk) -- link
// booking publik SEBELUMNYA hash route "/app/#/book" (Instagram Bio dkk
// otomatis meng-encode "#" jadi "%23" begitu ditempel, link jadi gagal
// terbuka). router.js/tenant_guard.js sekarang JUGA mendeteksi PATH ASLI
// "/book" & "/app/book" (bukan cuma hash "#/book") lewat location.pathname,
// dipasangkan dengan rewrite rule server baru (lihat render.yaml) supaya
// refresh halaman juga tetap berfungsi di path itu. Backend: tenant_db.py::
// get_booking_url() sekarang menghasilkan "https://<booking_slug>.
// rivoirsett.com/book" (bukan lagi "/app/#/book") untuk link BARU yang
// ditampilkan Setting > Booking/Super Admin -- hash "/app/#/book" LAMA
// tetap didukung penuh (kompatibilitas mundur), TIDAK ADA perubahan API/
// endpoint/logika booking, murni cara URL-nya diakses.
// v89 -> v90: PERBAIKAN PERFORMA (halaman /book lambat saat pertama kali
// dibuka) -- diprofilkan (Playwright + CDP network throttling ~4Mbps/50ms
// RTT, meniru kondisi mobile): waktu sampai Hero booking terlihat 2942ms,
// bottleneck TERBESAR adalah pdfjs_boot.js yang men-`import` STATIS
// vendor/pdfjs/pdf.min.js (512KB) di SETIAP halaman termasuk /book -- file
// besar ini sendirian memonopoli bandwidth ~2000ms dan menunda SEMUA
// request lain (termasuk panggilan API booking). pdfjs_boot.js sekarang
// HANYA mengunduhnya lewat `import()` DINAMIS begitu fitur Preview PDF
// sungguhan dipakai (pdf_preview.js::ensurePdfJs() memicunya) -- fitur
// Preview PDF sendiri TIDAK berubah perilakunya sama sekali (diverifikasi
// end-to-end: klik Cetak PDF, canvas preview tetap render dengan benar).
// Hasil setelah perbaikan: waktu sampai Hero terlihat turun ke ~1930ms
// (turun ~35%, ~1000ms lebih cepat), diukur konsisten di 3x pengulangan.
// Sempat dicoba juga menambah "defer" ke ~35 <script> lain di index.html,
// TAPI diukur TIDAK memberi perbaikan tambahan (browser modern sudah
// mengunduh script paralel walau tanpa "defer") -- TIDAK jadi dipakai,
// lihat komentar di index.html. TIDAK ADA perubahan UI/alur booking/
// database/fitur lain -- murni KAPAN pdf.min.js diunduh.
// v90 -> v91: FITUR Landing Page & Pricing -- Setting > Billing (billing.js)
// dapat toggle siklus Bulanan/6 Bulan (badge "Paling Hemat", hitung hemat
// dibanding bulanan) + benefit "Custom Feature Request" khusus paket
// Enterprise, siklus terpilih dikirim ke POST /api/billing/checkout.
// TIDAK ADA perubahan pada Dashboard/Booking/POS/modul internal lain --
// HANYA billing.js yang berubah.
// v91 -> v92: Revisi Landing Page & Restrukturisasi Super Admin --
// pages/superadmin.js dipecah jadi 5 tab (Dashboard/Tenant/Paket/Landing
// Page/Payment Gateway, lihat MugenUI.tabs()), fitur Testimonial dihapus
// total dari kartu Landing Page, kartu Kontak disederhanakan (Email &
// WhatsApp saja) + kartu Footer (tagline) baru. TIDAK ADA perubahan pada
// Dashboard/Booking/POS/modul internal lain -- HANYA superadmin.js yang
// berubah.
// v92 -> v93: Implementasi Payment Gateway & Riwayat Transaksi Multi-Tenant
// -- proyek berhenti mengasumsikan Midtrans sebagai provider tetap (satu
// provider generik, dua modul TERPISAH: billing_gateway_client.py untuk
// langganan SaaS, payment_gateway_client.py BARU untuk booking customer).
// Payment Gateway booking SEKARANG SUNGGUHAN (bukan simulasi) -- book_public.js
// dirombak total: fase channel/VA palsu/tombol "Cek Status Pembayaran" yang
// menandai lunas sendiri DIHAPUS, diganti checkout hosted provider sungguhan
// + polling read-only status pembayaran (booking_gateway_webhook.py, HANYA
// webhook resmi provider yang boleh mengubah status). booking.js (badge
// status 7-state + tombol Detail untuk booking gateway), riwayat_transaksi.js
// BARU (menu Keuangan > Riwayat Transaksi tenant), superadmin.js dapat tab
// baru "Riwayat Transaksi" (monitoring lintas-tenant + filter/cari/ringkasan/
// detail/export CSV) + hint URL webhook aktif, label "Midtrans" di
// billing.js/superadmin.js/landing.js/index.html/manifest.json digenerikkan.
// v93 -> v94: Perbaikan pasca-audit kesiapan Payment Gateway (booking &
// langganan SaaS) -- webhook TIDAK LAGI bisa "diturunkan" statusnya oleh
// notifikasi basi/keluar urutan (guard STATUS_FINAL di booking_gateway_db.py/
// billing_webhook.py, celah yang sebelumnya bisa membatalkan booking yang
// SUDAH DIBAYAR). Endpoint baru "Cek Ulang ke Provider" (jalur rekonsiliasi
// manual untuk transaksi/invoice yang macet karena webhook tidak pernah
// sampai) -- tombolnya ditambahkan di riwayat_transaksi.js, booking.js
// (Detail modal), dan billing.js (Riwayat Pembayaran). book_public.js:
// popup checkout yang diblokir browser sekarang terdeteksi & diberi tahu
// (toast), bukan diam-diam gagal tanpa keterangan.
// v96 -> v97: toast SUKSES/INFO diaktifkan kembali untuk SEMUA tombol
// Simpan/Edit/Hapus/Input (sebelumnya cuma aksi besar seperti pembayaran/
// booking) -- ui.js::toast() tidak lagi menyaring type non-error secara
// default, ditambah penataan tumpukan (stacking) supaya beberapa toast
// yang tampil hampir bersamaan tidak saling menimpa.
// v97 -> v98: Modul BARU Absensi (GPS Check In/Out Geofencing) -- halaman
// baru js/pages/absensi.js (menu sidebar "Absensi", nav.js/router.js),
// tab baru "Absensi" di Setting (pengaturan.js) untuk Pengaturan Absensi
// (Jam Masuk/Pulang, Toleransi, Radius, Lokasi Toko). Modul berdiri
// sendiri, TIDAK mengubah halaman lain yang sudah ada.
// v98 -> v99: FITUR Notifikasi WhatsApp Otomatis Booking -- tab baru
// "WhatsApp" di Setting (pengaturan.js, KHUSUS Owner) untuk menghubungkan
// token Fonnte milik toko sendiri. Pesan otomatis dikirim dari backend
// (booking_db.py) saat customer pilih QRIS, saat pembayaran diverifikasi
// (manual/gateway), dan saat booking dibatalkan -- TIDAK ada halaman/route
// frontend baru selain tab Setting ini.
// v99 -> v100: FITUR Batas Absensi (feedback Owner) -- Check In sekarang
// ditolak KERAS kalau sebelum jam_masuk (celah lama: bisa Check In
// sebelum toko buka). Check Out sebelum jam_pulang SEKARANG DIIZINKAN
// (sebelumnya ditolak keras) tapi memotong limit "Pulang Lebih Awal"
// bulanan -- SAMA seperti limit "Keterlambatan" bulanan untuk Check In
// terlambat (120 menit/bulan masing-masing, reset otomatis tiap tanggal
// 1, TIDAK PERNAH memblokir absensi walau limit habis -- cuma dicatat di
// Keterangan). Panel baru "Sisa Limit Bulan Ini" (ikon peringatan + teks
// merah kalau sisa <=40 menit) & kolom "Keterangan" ditambahkan ke
// absensi.js (Barber & Owner/Admin). FITUR BARU: Koreksi Absensi -- Barber
// lupa Check In/Check Out bisa mengajukan koreksi (jam yang seharusnya +
// alasan), diproses (Setujui/Tolak) Owner/Admin di menu Absensi (izin
// baru izin_absensi_koreksi untuk staff, ditambahkan ke tab Hak Akses
// Admin di pengaturan.js).
// v100 -> v101: REVISI Batas Absensi (feedback Owner lanjutan) -- besar
// limit Keterlambatan & Pulang Lebih Awal (sebelumnya konstanta tetap 120
// menit/bulan) SEKARANG BISA DIATUR Owner/Admin lewat Setting > Absensi
// (attendance_settings.batas_menit_terlambat/batas_menit_pulang_awal,
// dua field baru terpisah). Kolom Keterangan di Daftar Absensi Owner &
// Riwayat Absensi Saya Barber sekarang benar-benar menandai ikon
// peringatan + teks merah begitu SATU kejadian (terlambat/pulang lebih
// awal) terjadi SAAT limit bulan itu sudah habis (sebelumnya baris
// "keterangan_per_tanggal" versi kaya ini cuma dihitung di endpoint
// ringkasan-bulan, TIDAK PERNAH sampai ke kolom Keterangan tabel utama --
// celah yang diperbaiki di attendance_db.py::get_log_list()/_lengkapi()).
// v101 -> v102: REVISI UI Absensi (feedback Owner) -- form "Pengaturan
// Absensi" (Jam Masuk/Pulang, Toleransi, Radius, Limit Keterlambatan/
// Pulang Lebih Awal, Lokasi Toko) DIPINDAHKAN dari tab Setting > Absensi
// ke menu utama Absensi sendiri (kartu baru di atas Dashboard, lihat
// pages/absensi.js::renderPengaturanAbsensi()) -- satu tempat, tidak lagi
// terpisah dari panel Sisa Limit/Koreksi/Daftar Absensi. Tab "Absensi" di
// Setting (pages/pengaturan.js) DIHAPUS total. Gate izin_absensi_pengaturan
// TIDAK berubah (staff tetap perlu izin ini, sekarang melindungi kartu di
// halaman Absensi, bukan tab Setting). TIDAK ADA perubahan endpoint/logika
// backend.
// v102 -> v103: FITUR Hapus Log Audit (feedback Owner) -- tombol "Hapus
// Semua Log Audit" baru di kartu "Log Audit Percobaan Check In/Out" (menu
// Absensi), hard delete PERMANEN sampai ke database (DELETE
// /api/attendance/audit, backend require_admin -- KHUSUS Owner, TIDAK bisa
// didelegasikan ke staff karena log ini sendiri bukti investigasi Fake
// GPS). Tombol hanya tampil untuk Owner.
// v103 -> v104: FITUR Reset Riwayat Absensi Karyawan (feedback Owner) --
// kartu baru "Reset Riwayat Absensi Karyawan" di menu Absensi (bawah kartu
// Log Audit), hard delete PERMANEN attendance_logs (DELETE
// /api/attendance/riwayat, backend require_owner_or_staff -- Owner ATAU
// Admin/staff SAMA-SAMA boleh, TANPA delegasi permission terpisah, BEDA
// dari Hapus Log Audit yang KHUSUS Owner) untuk mengantisipasi data yang
// menumpuk. Bisa pilih satu barber atau "Semua Barber".
// v104 -> v105: REVISI UI/UX Absensi Barber (feedback Owner) -- dasbord
// Absensi barber dibuat lebih menarik: "Sisa Limit Bulan Ini" jadi diagram
// lingkaran (progress ring) animasi, "Status Absensi Hari Ini" jadi ilustrasi
// SVG per status + animasi pulse khusus "Sedang Bekerja", baris "Riwayat
// Absensi Saya" fade-in bertahap saat dimuat, dan baris "Keterangan" limit
// habis animasi shake sekali saat muncul (ui.js, css/style.css). Tombol
// Check In/Check Out & Ajukan Koreksi sekarang WAJIB konfirmasi lewat modal
// (MugenUI.confirmModal) sebelum jalan, dan semua pesan error (termasuk izin
// lokasi ditolak) sekarang tampil sebagai modal (MugenUI.infoModal), BUKAN
// teks merah inline lagi (pages/absensi.js). TIDAK ada perubahan backend.
// v105 -> v106: PERBAIKAN PERFORMA (loading awal lambat) -- 20 modul
// js/pages/*.js yang besar (dashboard_owner.js, dashboard_barber.js,
// input_data.js, rekap.js, pengeluaran.js, pemasukan.js, uang_kas.js,
// riwayat_transaksi.js, slip_gaji.js, kasbon.js, komisi.js, reimburse.js,
// izin_cuti.js, absensi.js, pengaturan.js, billing.js, produk.js,
// booking.js, book_public.js, superadmin.js -- total ratusan KB) TIDAK lagi
// dimuat lewat <script> biasa di index.html di awal aplikasi dibuka,
// SEKARANG dimuat DINAMIS oleh modul baru js/page_loader.js HANYA saat
// menunya benar-benar dibuka (router.js, index.html). File-file itu TETAP
// terdaftar di APP_SHELL di bawah (precache saat instalasi TIDAK berubah,
// jadi tetap berfungsi offline persis seperti sebelumnya begitu Service
// Worker pernah selesai terpasang sekali) -- yang berubah HANYA kapan
// browser memintanya (lazy, bukan di awal), bukan APAKAH di-cache.
// v106 -> v107: FITUR Uang Harian Dinamis Berdasarkan Absensi (opt-in per
// Tenant, default MATI -- Uang Harian tetap sistem lama tanpa perubahan
// sampai Tenant sengaja mengaktifkan) -- Tenant sekarang bisa memilih
// toleransi harian dan/atau limit bulanan (keterlambatan & pulang lebih
// awal diatur TERPISAH) sebagai dasar potongan Uang Harian, digabung
// dengan Service Rule opsional. Field baru "Toleransi Pulang Lebih Awal"
// di kartu Pengaturan Absensi (pages/absensi.js, KHUSUS dipakai fitur ini,
// TIDAK mengubah logika Absensi itu sendiri) + kartu baru "Uang Harian
// Dinamis Berdasarkan Absensi" di Setting > Uang Harian
// (pages/pengaturan.js) + kartu "Rincian Uang Harian" (breakdown
// transparan per tanggal) di halaman Absensi Barber saat fitur ini aktif
// (pages/absensi.js). TIDAK ADA perubahan pada modul Absensi (attendance)
// itu sendiri.
// v107 -> v108: PERBAIKAN Uang Harian Dinamis (feedback Owner) -- tanggal
// yang TIDAK punya data Absensi sama sekali (termasuk SELURUH riwayat dari
// sebelum fitur Absensi ada) sebelumnya bisa salah dihitung (Rp0 di
// agregat bulanan, TIDAK KONSISTEN dengan breakdown per-hari yang tampak
// 100% cair) begitu Tenant mengaktifkan fitur ini -- sekarang tanggal
// tanpa data Absensi otomatis fallback ke sistem LAMA (jumlah service vs
// target) untuk tanggal itu SAJA, konsisten di breakdown maupun agregat
// (pages/absensi.js: kartu Rincian menampilkan catatan penjelasan saat ini
// terjadi).
// v108 -> v109: FITUR Toleransi Absen Lebih Awal (feedback Owner) --
// sebelumnya Check In SELALU ditolak keras sebelum Jam Masuk PERSIS (tidak
// ada cara Barber Check In lebih awal walau cuma untuk bersiap-siap
// sebelum toko buka). Kartu Pengaturan Absensi (pages/absensi.js) sekarang
// punya field baru "Toleransi Absen Lebih Awal (menit)" -- opsional per
// tenant, default 0 (perilaku lama, tanpa perubahan). TIDAK ADA perubahan
// pada definisi Jam Masuk/status tepat waktu itu sendiri.
// v109 -> v110: FITUR Notifikasi Push (Web Push/VAPID, termasuk iPhone
// lewat PWA "Add to Home Screen" sejak iOS 16.4) -- js/push_notif.js baru
// (subscribe/unsubscribe, kartu UI dipakai pages/pengaturan.js tab Profil
// utk admin/staff DAN pages/izin_cuti.js renderBarberView utk barber),
// event listener push/notificationclick baru di bawah. Opt-in penuh:
// TIDAK ditampilkan sama sekali kalau Owner belum mengisi VAPID_* di
// hosting (GET /api/push/vapid-public-key enabled=false), TIDAK PERNAH
// auto-prompt izin notifikasi. Dipicu backend saat Booking Baru (ke
// admin/staff) dan Pengajuan Izin/Cuti baru (ke admin/staff) + status
// disetujui/ditolak (ke barber ybs) -- semua "best effort", gagal kirim
// TIDAK PERNAH menggagalkan operasi bisnis yang memicunya. Notifikasi
// SELALU getar (opsi `vibrate`, terpisah dari nada dering -- tetap terasa
// walau perangkat di-silent, KHUSUS Android/Chrome, iOS Safari mengabaikan
// opsi ini dan selalu ikut pengaturan getar SISTEM).
// v110 -> v111: FITUR Kebijakan Cuti Dinamis (feedback Owner) -- kartu
// baru "Pengaturan Izin & Cuti" (pages/pengaturan.js tab Karyawan): Kuota
// Cuti per periode (boleh dipecah beberapa kali), Minimal H- pengajuan,
// Maksimal karyawan Cuti bersamaan. Opsional per tenant, default 0/off
// penuh (perilaku lama, tanpa batasan apa pun). HANYA berlaku jenis Cuti
// (Izin tidak tersentuh). Validasi dilakukan di BACKEND (izin_cuti_db.py),
// bukan hanya frontend. Owner/Admin/Staff tetap bebas membuat pengajuan
// atas nama karyawan kapan pun (melewati kebijakan ini).
// v111 -> v112: FITUR Izin Lokasi & Notifikasi Push otomatis KHUSUS APK
// Android (android-app/, Capacitor) -- js/native_app.js baru, dipanggil
// pages/login.js begitu login berhasil DAN Capacitor.isNativePlatform()
// true (di browser biasa tidak melakukan apa-apa sama sekali, tetap murni
// opt-in lewat push_notif.js seperti sebelumnya). Kolom baru
// users.lokasi_lat/lokasi_lng/lokasi_updated_at di backend (lihat
// lokasi_user_migrasi.py) + endpoint PUT /api/auth/lokasi.
// v112 -> v113: FITUR Tampilan Operasional Harian Booking khusus Barber
// (pages/booking.js) -- 3 tab baru: "Hari Ini" (kartu, HANYA hari ini,
// diurut jam, booking lewat diredupkan + badge "Selesai", booking
// berikutnya ditonjolkan badge "Berikutnya"), "Akan Datang" (kartu
// dikelompokkan per tanggal, tanpa batas atas), "Semua Booking" (TABEL
// LAMA, TIDAK diubah). Backend: GET /api/booking/mine sekarang menerima
// `tanggal`/`dari_tanggal` opsional (default None = perilaku lama sama
// sekali tidak berubah).
// v113 -> v114: FITUR Reset Riwayat Booking (mengantisipasi data menumpuk,
// pola SAMA seperti Reset Riwayat Absensi) -- kartu baru di Booking >
// Booking Settings, tombol "Hapus Riwayat Booking" (Owner ATAU Admin/
// staff) dengan filter tanggal opsional. Backend: DELETE
// /api/booking/riwayat (cascade booking_items + transaksi/log Payment
// Gateway terkait, aman dari FK orphan).
// v114 -> v115: BUGFIX tab "Hari Ini"/"Akan Datang" (pages/booking.js) --
// booking dari tanggal LAIN ikut tercampur kalau backend yang dipanggil
// kebetulan versi lama (mengabaikan parameter tanggal/dari_tanggal yang
// belum dikenalnya). Filter tanggal sekarang DIULANG di frontend sebagai
// pertahanan lapis kedua -- backend TETAP satu-satunya yang seharusnya
// memfilter, ini murni jaring pengaman kalau deploy backend/frontend
// sempat tidak sinkron.
// v115 -> v116: FITUR DIY error monitoring (bukan Sentry) -- modul baru
// js/error_report.js ditambahkan ke APP_SHELL. Owner melihat hasilnya
// lewat Setting > Log Error (pages/pengaturan.js, sudah dimuat dinamis,
// tidak perlu masuk APP_SHELL_BER_VERSI terpisah).
// FITUR Log Error DIHAPUS TOTAL belakangan (diminta Owner) -- js/
// error_report.js dihapus dari APP_SHELL lagi (lihat catatan versi
// ASSET_VERSION terbaru di bawah untuk nomor versi persisnya).
// v134 -> v135: Faspay SNAP Return/Landing Page universal "/book/return"
// (audit lanjutan #5) -- book_public.js menambah cabang render statis baru
// (renderPembayaranKembali()), TIDAK ADA file baru ditambahkan ke APP_SHELL.
// Merge dari master (PR #158, Pembayaran Manual QRIS Tenant + Notifikasi
// WhatsApp) juga tercakup di v135 ini -- angka ini sudah lebih tinggi dari
// v131 milik master, jadi tetap cukup untuk cache-bust kedua lineage.
// v135 -> v136: AUDIT menu Booking (permintaan Owner) -- pages/booking.js:
// (1) tombol "Verifikasi Booking" (kirim ulang WA "silakan bayar" walau
// Fonnte sudah otomatis mengirim sekali saat booking dibuat) DIHAPUS,
// "Payment Diterima" di-relabel "Verifikasi" (HANYA ubah status, tidak
// pernah kirim ulang WA); (2) begitu terverifikasi, "Batalkan" diganti
// "Reschedule" (flow Batalkan Booking untuk booking belum terverifikasi
// TIDAK berubah); (3) form Reschedule baru (ubah tanggal/jam/barber/service,
// tetap cek ketersediaan slot, harga boleh berubah tapi status pembayaran
// tetap Terverifikasi) lewat endpoint baru POST /api/booking/{id}/reschedule;
// (4) highlight kuning No. Transaksi untuk booking "advance" (dibuat lebih
// awal dari tanggal appointment-nya); (5) tombol Refresh Booking List
// (manggil ulang load() yang sudah ada, TIDAK ADA endpoint/polling baru).
// v136 -> v137: AUDIT Hak Akses User / Kelola Izin (permintaan Owner) --
// tiap menu sidebar sekarang punya SATU level (Tidak Ada Akses/Baca/Baca &
// Edit) alih-alih checklist izin_* mentah per aksi (lihat permissions.py::
// MENU_DEFS). File BARU js/menu_access.js ditambahkan ke APP_SHELL (helper
// bersama fetch+cache level menu, dipakai halaman-halaman Input Data/Rekap/
// Booking/Karyawan/Absensi/Keuangan/Produk). pages/pengaturan.js: form
// "Kelola Izin" (tab Hak Akses User) sekarang punya dropdown per menu.
// Setiap halaman menu operasional menampilkan HANYA
// MugenUI.emptyState("Anda tidak memiliki akses ke menu ini.") kalau
// levelnya "none" (tanpa fetch data sama sekali), dan menyembunyikan/
// menonaktifkan tombol tambah/edit/hapus/approve kalau levelnya "read".
// v140 -> v141: BUGFIX teks Pengaturan Super Admin > Faspay SNAP Advance --
// keterangan URL webhook masih menunjuk endpoint gabungan LAMA
// (`/api/public/gateway/snap-notification`) yang sudah DIHAPUS TOTAL sejak
// audit lanjutan #3 (lihat routers/snap_advance.py) begitu Faspay
// mengonfirmasi tertulis: satu Merchant ID = SATU domain, TAPI tiap produk
// SNAP (VA/QRIS/Direct Debit) punya path Payment Notification sendiri.
// pages/superadmin.js sekarang menampilkan ketiga path resmi yang benar-benar
// aktif di notification_router (root, TANPA prefix `/api`) -- supaya Super
// Admin tidak salah mendaftarkan URL basi ke tim Faspay. TIDAK ADA perubahan
// logika/endpoint apa pun, MURNI perbaikan teks yang ditampilkan.
// v141 -> v142: BUGFIX flag "enabled" konfigurasi Faspay SNAP Advance --
// sebelumnya mensyaratkan Client ID/Client Secret terisi (asumsi awal skema
// token B2B), TERNYATA KELIRU per klarifikasi tertulis Faspay: signature
// SELURUH request SNAP (Create VA/QRIS/Direct Debit) HANYA memakai header
// X-TIMESTAMP/X-SIGNATURE/X-PARTNER-ID/X-EXTERNAL-ID/CHANNEL-ID, Client
// ID/Secret TIDAK PERNAH dipakai (lihat snap_advance_db.py::get_config()).
// Field sekarang disyaratkan: merchant_id, partner_id, channel_id,
// private_key -- Super Admin BOLEH mengosongkan Client ID/Client Secret
// sepenuhnya. Label kedua field itu di form ini juga diberi keterangan
// "opsional". TIDAK ADA perubahan endpoint/format request ke Faspay.
// v142 -> v143: Migrasi Faspay SNAP Advance -- checkout booking (metode
// "gateway") & billing SaaS SEKARANG SUNGGUHAN lewat SNAP (VA/QRIS,
// payment_provider_client.py seam dinamis), MENGGANTIKAN Xpress v4.
// book_public.js: renderFaseMetode() dapat sub-pilihan channel VA/QRIS,
// renderFaseWaiting() menampilkan nomor VA/kode QR langsung (TIDAK ADA
// lagi window.open()/hosted checkout), polling arah baru
// /api/public/booking/snap-status/{payment_reference}. billing.js:
// pilihChannelModal() baru sebelum checkout, modal VA/QR (infoModal())
// menggantikan window.open(snap_redirect_url). riwayat_transaksi.js/
// booking.js/superadmin.js: branching provider Xpress vs SNAP untuk
// Detail/Cek Ulang + copy diperbarui. Direct Debit TETAP TIDAK ada UI
// customer (backend masih PENDING FASPAY).
// v143 -> v144: Fitur multi-bank VA -- Super Admin bisa aktifkan LEBIH DARI
// SATU bank VA sekaligus (dulu satu default tunggal snap_va_channel_code),
// customer memilih bank tujuan sendiri saat checkout (book_public.js/
// billing.js: grid kartu ber-"logo" -- monogram warna, BUKAN aset logo
// resmi bank, lihat ui.js::bankLogoBadge()). superadmin.js: dropdown Bank
// VA Default diganti daftar checkbox Bank VA Aktif.
// v144 -> v145: REVISI tampilan (diminta Owner) -- logo ASLI (BCA/BNI/BRI/
// Mandiri, berkas img/banks/*.png) menggantikan monogram warna untuk
// keempat bank itu (bank lain tetap monogram, belum ada berkas logo).
// Nama bank sekarang lengkap (mis. "Bank Central Asia", BUKAN "BCA VA
// (Dynamic)") lewat ui.js::bankNamaLengkap(). book_public.js: "Payment
// Gateway" TIDAK LAGI tampil sebagai satu pilihan pembungkus -- Virtual
// Account & QRIS langsung sejajar dengan metode lain di satu daftar
// pilihan (backend/API TIDAK berubah, murni tampilan).
// v145 -> v146: Enforcement fitur/paket -- absensi.js gerbang tombol Excel
// dengan kode fitur yang benar ("export_excel", bukan "export_pdf"),
// booking.js hapus gerbang "qris" basi, nav.js sembunyikan menu Absensi
// kalau paket tidak menyertakannya, router.js tampilkan blok upgrade kalau
// URL #/absensi dibuka langsung tanpa fitur itu, pengaturan.js gerbang tab
// WhatsApp dengan fitur "whatsapp_reminder" (backend sekarang juga
// menegakkannya, lihat routers/pengaturan.py).
// v146 -> v147: REVISI feedback Owner -- menu fitur yang belum termasuk
// paket tenant SEKARANG TETAP TAMPIL (bukan disembunyikan), diredupkan +
// ikon gembok (nav.js::_terkunciFitur()/_elLink()), klik tetap mengarah ke
// halamannya yang menampilkan blok "Upgrade Paket" (pola sudah ada di
// router.js untuk #/absensi). Kartu "Link Booking" di menu Booking >
// Booking Settings sekarang diberi catatan jelas kalau fitur "booking_online"
// belum termasuk paket toko (link/pengaturan slug TETAP ditampilkan, boleh
// disiapkan lebih dulu, tapi Owner diberi tahu belum bisa diakses customer).
// v147 -> v148: REVISI feedback Owner -- pesan blok upgrade dipersingkat
// jadi "Upgrade untuk menikmati fitur ini." (feature_access.js). Gerbang
// fitur Absensi dipindah dari router.js (mengganti seluruh konten) ke
// DALAM absensi.js sendiri (judul halaman tetap tampil dulu, pola sama
// seperti WhatsApp/Log Error). WhatsApp dipindah dari tab Setting jadi
// menu utama sidebar sendiri (pages/whatsapp.js baru). Hamburger mobile
// disembunyikan selama sidebar terbuka supaya tidak menutupi logo toko.
// v148 -> v149: REVISI feedback Owner -- halaman WhatsApp (pages/whatsapp.js):
// hapus 2 paragraf keterangan (deskripsi fitur & cara hubungkan ke Fonnte),
// label "Token API Fonnte" jadi "Token API" saja.
// v149 -> v150: REVISI feedback Owner -- watermark developer BESAR ("Rivoir"
// di background, dev-watermark-bg) dan footer "Powered by Rivoir"
// (dev-watermark-footer) DIHAPUS TOTAL dari index.html/style.css, jadi
// tidak tampil lagi di halaman manapun.
// v150 -> v151: BUGFIX tampilan tidak rapi di HP (ditemukan Owner, dicek
// langsung lewat browser -- bukan tebakan dari kode): (1) checkbox ikut
// ketimpa aturan `input,select,textarea{width:100%}` global, membuatnya
// melebar penuh & mendorong label di sebelahnya (mis. Booking > Payment
// Settings) menjauh -- checkbox/radio sekarang dikecualikan. (2) `.row`
// (dipakai di banyak halaman, mis. Dashboard > Bulanan/Periode) tidak
// dibatasi max-width, jadi di layar sempit sebagian isinya (mis. dropdown
// tahun) terdorong keluar viewport & disembunyikan diam-diam oleh
// overflow-x:hidden alih-alih wrap ke baris baru -- sekarang diberi
// max-width:100% supaya flex-wrap-nya benar-benar aktif.
// v151 -> v152: PENYESUAIAN & SISTEM DINAMIS CUTI DAN IZIN (permintaan
// Owner, Agustus 2026) -- kuota/periode Izin & Cuti sekarang sepenuhnya
// dinamis lewat Pengaturan Izin & Cuti (Setting > Karyawan): mode kuota
// terpisah (saldo Izin & Cuti sendiri-sendiri) atau gabungan (satu saldo
// bersama), jumlah kuota, durasi periode, tanggal mulai periode (angkar
// bebas, TIDAK lagi selalu Januari), H-min pengajuan Izin & Cuti TERPISAH
// total (mengubah satu tidak memengaruhi yang lain). Tanpa carry-over --
// periode baru selalu kuota penuh sesuai konfigurasi Owner. Kartu "Sisa
// Kuota" baru di halaman Izin & Cuti (barber lihat miliknya sendiri,
// Owner/Admin lihat siapa pun lewat filter karyawan). Migrasi Agustus
// 2026: saldo cuti akhir Agustus (Jack 5/Roma 3/Rafik 7/Rendi 0/Mifta 0)
// dicatat sebagai riwayat, konfigurasi periode awal (10 hari/3 bulan
// mulai 1 September 2026) di-seed otomatis -- HANYA untuk tenant yang
// benar-benar punya kelima nama karyawan itu, lihat izin_cuti_migrasi.py.
// v152 -> v153: PERMINTAAN OWNER -- Auto-Libur Tidak Absen: barber yang
// tidak check-in Absensi pada hari kerja (toko buka, bukan hari libur
// toko/Barber Holiday, belum ada Izin/Cuti lain di tanggal itu) otomatis
// direkap jadi Cuti & mengurangi kuota Cuti -- default OFF, diaktifkan +
// dipicu manual per bulan lewat Pengaturan Izin & Cuti (TIDAK ADA
// scheduler di proyek ini, lihat auto_libur_db.py).
// v153 -> v154: PERBAIKAN Sistem Kuota IZIN & CUTI (permintaan Owner) --
// model kuota "Terpisah" (saldo Izin & Cuti sendiri-sendiri) DIHAPUS,
// SEKARANG HANYA SATU saldo kuota BERSAMA Izin+Cuti (kuota_gabungan_hari)
// yang didukung. Aturan pengajuan tetap beda per jenis: Izin boleh
// mendadak (tanpa H-min) tapi maksimal 2 hari berturut-turut per
// pengajuan (lebih dari itu wajib pakai Cuti); Cuti tetap pakai Minimal
// H- dinamis + Maksimal Cuti Bersamaan dinamis (keduanya Owner-editable,
// tidak berubah). Data tenant yang sudah terlanjur memakai mode
// "Terpisah" otomatis dilipat jadi kuota gabungan saat boot (idempotent,
// lihat izin_cuti_migrasi.py::migrasi_konsolidasi_kuota_gabungan()).
// v154 -> v155: KOREKSI Owner -- Auto-Libur SEKARANG bertingkat: tidak
// check-in dicatat Libur dulu (mengurangi "Kuota Libur/bulan" baru,
// Owner-editable, direset tiap bulan kalender), baru jatuh ke kuota
// gabungan Izin&Cuti kalau Kuota Libur sudah habis, dan tetap dicatat
// Libur (distabilo merah di Rekap Bulanan) kalau KEDUA kuota itu sama-
// sama habis. Kartu "Sisa Kuota" (Izin+Cuti & Libur baru) DIPINDAH dari
// halaman Izin & Cuti ke halaman Absensi (barber), lengkap dengan status
// merah + keterangan saat kuota habis. Absensi > Owner juga dapat tabel
// baru "Sisa Kuota Izin, Cuti & Libur" (semua barber sekaligus, baris
// merah kalau kuota habis) -- lihat auto_libur_db.py/routers/izin_cuti.py.
// v155 -> v156: Koreksi Absensi yang disetujui SEKARANG membatalkan catatan
// Auto-Libur (Libur/Cuti otomatis) yang sudah terlanjur dibuat untuk tanggal
// yang sama -- kuota otomatis kembali (dihitung live, bukan counter), dan
// Owner melihat toast + tabel "Sisa Kuota" ter-refresh saat approve Koreksi
// (absensi.js) -- lihat auto_libur_db.py::batalkan_auto_libur_untuk_tanggal().
// v156 -> v157: PERBAIKAN Owner (3 celah logika Cuti/Izin/Libur): (1) Izin/
// Cuti baru ditolak kalau tanggalnya sudah tercatat Libur; (2) Check In yang
// ternyata jatuh di tengah/awal rentang Cuti/Izin yang disetujui SEKARANG
// minta konfirmasi dulu (absensi.js), lalu memotong/membatalkan rentang itu
// otomatis + kuota kembali; Kelola Izin (izin_cuti.js) dapat tombol
// "Batalkan" untuk pengajuan yang sudah Disetujui; (3) Auto-Libur SEKARANG
// otomatis real-time (begitu jam Pulang lewat) -- tombol manual "Proses
// Auto-Libur" di Pengaturan DIHAPUS TOTAL (pengaturan.js).
// v157 -> v158: PERMINTAAN Owner -- kartu/tabel "Izin + Cuti" (Absensi
// barber, Absensi Owner, Kelola Izin per-barber) sekarang menampilkan
// TERPAKAI/kuota (mis. "10/10 hari" saat habis), BUKAN LAGI sisa/kuota
// (sebelumnya "0/10 hari") -- konsisten dengan kartu Libur yang sudah
// terpakai/kuota sejak awal (absensi.js, izin_cuti.js).
// v158 -> v159: PERMINTAAN Owner -- "Verifikasi Pembayaran Tanpa Menunggu
// Admin": tombol "Saya Sudah Bayar" BARU di halaman menunggu pembayaran
// booking customer (book_public.js) DAN modal checkout Billing/Perpanjang
// Langganan SaaS (billing.js) -- MURNI trigger pengecekan ULANG ke provider
// (endpoint publik baru POST /api/public/booking/snap-cek-ulang/{ref} untuk
// booking, endpoint tenant yang SUDAH ADA POST /api/billing/invoices/{id}/
// cek-ulang untuk billing), TIDAK PERNAH mengklaim status sendiri -- sama
// persis fungsi tombol admin "Cek Ulang ke Provider". Kalau provider belum
// melihat pembayaran, countdown tetap jalan (bukan dianggap gagal).
// v159 -> v160: PERMINTAAN Owner -- "Alat Uji Sertifikasi Faspay" (SEMENTARA)
// di Super Admin > Faspay SNAP Advance: 2 tombol baru ("Uji Skenario Error --
// VA"/"QRIS") yang sengaja mengirim request rusak (signature salah/field
// hilang/format salah/external-id duplikat) ke SANDBOX Faspay supaya
// responsnya tercatat asli di Render Logs, dipakai melengkapi dokumen UAT
// sesuai permintaan tim Faspay (butuh X-SIGNATURE/response ASLI, bukan
// contoh). Backend: modul baru snap_advance_diagnostic.py + endpoint
// POST /api/superadmin/snap-advance/uji-sertifikasi/{produk}, HANYA jalan
// saat environment=sandbox (guard keras).
// v160 -> v161: PERMINTAAN Owner (masih sertifikasi Faspay) -- Alat Uji
// Sertifikasi QRIS diperluas: tambah skenario "Invalid Merchant" (Generate
// QR dengan merchantId salah) dan "Transaction Not Found" (Query Payment
// dengan referenceNo yang tidak pernah ada), supaya SEMUA skenario error
// generik yang diminta Faspay tercakup, bukan cuma 4 yang pertama. Backend
// juga sekarang mencatat SETIAP notifikasi webhook Faspay yang MASUK ke log
// server (SNAP WEBHOOK IN, level INFO) SEBELUM verifikasi signature --
// dipakai mendiagnosis kenapa satu notifikasi nyata sempat ditolak 400
// (lihat routers/snap_advance.py) & sekaligus jadi bukti asli untuk
// skenario "Payment Notification" begitu notifikasi berikutnya diterima.
// v161 -> v162: sertifikasi Faspay SANDBOX SELESAI (webhook VA & QRIS
// terbukti diverifikasi sukses) -- alat uji sementara (snap_advance_diagnostic.py,
// tombol "Alat Uji Sertifikasi Faspay", debug variasi formula webhook)
// DIHAPUS, sudah tidak diperlukan. Faspay mulai proses onboarding
// Production -- Super Admin > Faspay SNAP Advance sekarang menyimpan
// kredensial (Private Key/Public Key Faspay/Client Secret/Webhook Secret)
// TERPISAH per environment (Sandbox vs Production), supaya ganti
// Environment tidak lagi menimpa kredensial sandbox yang sudah teruji.
// v162 -> v163: Requirement Owner (Service Durasi, Validasi Booking, Barber
// Holiday Mingguan & Hapus Booking) -- (1) field Durasi (menit) baru di
// Pengaturan > Layanan; (2) pesan penjelasan + saran waktu alternatif saat
// customer memilih slot yang tidak tersedia (book_public.js, slot booked/
// closed sekarang bisa diklik untuk lihat alasannya, bukan disabled polos);
// (3) Barber Holiday diganti dari input tanggal manual jadi jadwal libur
// MINGGUAN rutin per barber (booking.js tab "Jadwal Libur Mingguan
// Barber"), otomatis dikalahkan kalau barber ternyata Check In di hari
// libur mingguannya sendiri; (4) tombol Hapus Booking PERMANEN baru di
// List Booking (izin terpisah dari Batalkan), modal konfirmasi di tengah
// layar (reuse MugenUI.confirmModal yang sudah ada), slot langsung
// terbuka lagi setelah dihapus.
// v163 -> v164: Perbaikan Sistem Billing/Subscription Tenant -- (1)
// perpanjangan langganan SEKARANG SELALU menyambung dari periode_selesai
// tersimpan (tenant_subscriptions, kolom baru), TIDAK PERNAH dari tanggal
// bayar (perbaikan bug pembayaran telat menggeser siklus); (2) perpanjangan
// bulanan/6-bulanan/tahunan memakai matematika kalender sungguhan (31 Jan +
// 1 bulan -> 28/29 Feb), bukan hitungan hari tetap; (3) tombol baru "↻
// Reset Subscription" di Super Admin > Kelola Tenant > Subscription, dengan
// modal konfirmasi before->after, TIDAK menyentuh invoice/riwayat
// pembayaran sama sekali; (4) auto-suspend otomatis 7 hari setelah periode
// berakhir tanpa pembayaran, halaman blokir baru "Langganan Anda Telah
// Berakhir" + tombol "Perpanjang Langganan", otomatis aktif lagi begitu
// dibayar tanpa aksi Super Admin; (5) halaman Billing tenant TIDAK LAGI
// menampilkan riwayat pembayaran/invoice (Super Admin tetap bisa melihat
// semua riwayat).
// v164 -> v165: Kontrol Sesi Login Satu-Device per Akun -- login di
// device/browser lain (Owner/Admin/Barber/Superadmin) otomatis mencabut
// sesi sebelumnya DI BACKEND (bukan cuma dihapus di frontend); device lama
// dianggap logout di request BERIKUTNYA (murni lewat interceptor 401 yang
// sudah ada, TANPA polling/heartbeat tambahan apa pun). Akun Barber yang
// berbeda tetap bebas login bersamaan. Tombol Keluar sekarang juga
// mencabut sesi di backend (bukan cuma menghapus token lokal).
// v165 -> v166: Optimasi Bandwidth Render -- badge notifikasi booking
// (booking_notif.js) TIDAK lagi polling periodik ke server (dulu tiap 15
// detik SELAMA aplikasi terbuka) -- sekarang murni event-driven (refresh
// saat app dibuka/login, tiap pindah menu, setelah aksi Verifikasi/
// Batalkan, klik tombol "Muat Ulang" di Booking, dan saat tab kembali
// terlihat), pola sama seperti badge Izin & Cuti. Backend: endpoint
// gambar upload (logo/favicon/hero/galeri/foto barber/QRIS) sekarang
// cacheable 1 tahun di browser selama URL-nya membawa `?v=<versi>`
// (selalu begitu sejak awal) -- sebelumnya dipaksa no-store, jadi
// gambar yang sama diunduh ulang penuh tiap buka halaman. Tambah
// GZipMiddleware (kompresi transparan, tidak mengubah isi respons).
// v166 -> v167: PERMINTAAN Owner -- fitur "Auto-Libur Tidak Absen" (barber
// yang tidak Check In sampai jam Pulang otomatis dicatat Libur/Cuti)
// DIHAPUS TOTAL: loop background real-time, sapuan bulanan, cascade
// Libur->Cuti&Izin->Libur kelebihan kuota, kartu "Sisa Kuota Libur",
// toggle+kuota "Auto-Libur Tidak Absen" di Pengaturan Izin & Cuti, dan
// stabilo merah "Hari Libur" di Rekap Bulanan. Satu-satunya cara mencatat
// Barber Holiday/libur sekarang MANUAL lewat menu Input Data > Tandai
// Libur (tidak berubah). Kolom DB terkait dibiarkan di skema (riwayat
// lama tetap ada, tidak dihapus/dimigrasikan).
// v167 -> v168: PERMINTAAN Owner -- halaman booking publik (book_public.js
// Step 1 Choose Barber): kartu barber yang libur HARI INI (jadwal libur
// mingguan) TIDAK lagi diblokir total ("On Vacation", tidak bisa diklik) --
// sekarang tetap bisa diklik (label jadi "Off today"), customer lanjut ke
// Step 3 kalender dan pilih tanggal lain yang barber itu tidak libur. Kalau
// akhirnya tetap memilih tanggal yang ternyata hari libur barber ini, Step 4
// (Select Time) sudah menangani sendiri (pesan "is on leave on this date",
// logic ini sudah ada sebelumnya, tidak berubah).
// v168 -> v169: PERMINTAAN Owner -- "Kuota Libur per Bulan" dikembalikan
// (sempat ikut terhapus bersama Auto-Libur di v167) TAPI sekarang dipicu
// MANUAL lewat Input Data > Tandai Libur (bukan sweep otomatis) --
// kuota_libur_db.py. Selama kuota bulan itu masih tersedia, Tandai Libur
// berjalan seperti biasa; begitu habis, Tandai Libur berikutnya OTOMATIS
// dicatat sebagai Cuti (mengurangi Kuota Izin & Cuti); kalau KEDUA kuota
// itu sama-sama habis, tanggal tetap dicatat Libur tapi distabilo merah
// di Rekap Bulanan. Kartu "Sisa Kuota Libur" (Absensi barber & Owner) dan
// input "Kuota Libur per Bulan" (Pengaturan Izin & Cuti) dikembalikan --
// TANPA toggle "Aktifkan Auto-Libur" (fitur sweep otomatisnya permanen
// dihapus, tidak dikembalikan).
// v169 -> v170: PERMINTAAN Owner, tiga perubahan -- (1) fitur Log Error (DIY
// error monitoring) DIHAPUS TOTAL, js/error_report.js DIHAPUS dari
// APP_SHELL (tidak ada file baru ditambahkan); (2) BUGFIX tab Barber
// Holiday (pages/booking.js) -- centang hari libur lalu Simpan, refresh,
// centangnya hilang lagi (akar masalah di backend, murni field JSON yang
// tidak di-parse, tidak ada perubahan file frontend baru selain yang di
// poin 3); (3) tombol "Hapus Semua" ditambahkan di tab Closed Slot
// (pages/booking.js), menghapus seluruh slot ditutup bulan yang sedang
// ditampilkan; (4) BUGFIX kalender Select Date di halaman booking publik
// (css/style.css::.book-calendar-cell) -- sel tanggal mewarisi padding
// horizontal 36px dari aturan generik `button`, membuat grid 7 kolom
// overflow di layar HP sempit (kolom Sabtu & sebagian Jumat terpotong/
// terdorong keluar viewport) -- padding dihapus, tidak ada file baru.
// v170 -> v171: FITUR BARU -- Auto-Refresh Booking via Push (event-driven,
// BUKAN polling): push "Booking Baru" (push_service.py) sekarang membawa
// field `jenis="booking_baru"` di payload-nya; listener "push" di bawah
// (tidak diubah strukturnya, HANYA ditambah) merelai payload itu lewat
// postMessage ke setiap tab app yang sedang terbuka. js/app.js (file lain,
// tidak dihapus dari sini) mendengarkan pesan itu lalu memanggil
// MugenBookingNotif.refreshNow() SEKETIKA (bukan menunggu reminder 60
// detik) dan merender ulang halaman Booking kalau sedang dibuka --
// SELURUHNYA reaksi atas push yang memang sudah dikirim backend, TIDAK
// menambah polling/timer jaringan apa pun saat idle.
// v171 -> v172: PERMINTAAN Owner -- nomor WhatsApp customer TIDAK lagi
// ditampilkan ke akun Barber (hanya Owner/Admin yang boleh menghubungi
// customer langsung). Dihapus di backend (GET /api/booking/mine, lihat
// routers/booking.py::booking_saya()) DAN di pages/booking.js (kartu
// "Hari Ini"/"Akan Datang" + kolom tabel "Semua Booking", keduanya
// EKSKLUSIF tampilan Barber) -- tampilan Booking List/Calendar milik
// Owner/Admin TIDAK berubah, tetap menampilkan nomor WhatsApp seperti
// sebelumnya.
// v172 -> v173: FITUR BARU -- Reminder Absensi via WhatsApp (permintaan
// Owner): tab baru "Reminder Absensi" di menu WhatsApp (pages/whatsapp.js,
// terpisah dari tab "Notifikasi Booking"), Owner atur aktif/nonaktif +
// template pesan Check In/Check Out. Field baru "Nomor WhatsApp" di form
// Tambah/Edit Karyawan (pages/pengaturan.js). Pengirimannya dipicu
// endpoint cron terpisah (routers/cron_reminder.py) yang "diketuk"
// layanan penjadwal GRATIS dari LUAR aplikasi secara berkala -- TIDAK ADA
// proses baru yang berjalan terus-menerus di server (lihat
// absensi_reminder_db.py).
// v173 -> v174: REVISI UI/UX -- teks statis "Memuat aplikasi..." (index.html,
// tampil SEBELUM router.js/app.js sempat merender apa pun) diganti animasi
// spinner modern di tengah layar (css/style.css::.boot-loading, reuse
// keyframe mugen-spin yang sudah dipakai .loading-overlay). Murni tampilan,
// tidak mengubah urutan/logika boot apa pun.
// v174 -> v175: REVISI Owner -- Pengingat Check Out (absensi_reminder_db.py)
// SEBELUMNYA dikirim 1 jam setelah jam tutup toko, sekarang dikirim PERSIS
// begitu jam tutup lewat. Teks deskripsi tab "Reminder Absensi"
// (pages/whatsapp.js) diperbarui mengikuti.
// v175 -> v176: REVISI Owner -- hapus "orientation": "portrait-primary" dari
// manifest.json (sebelumnya mengunci aplikasi terinstall SELALU portrait,
// mengganggu Owner yang pakai tablet landscape). Diuji manual lintas
// beberapa ukuran viewport (tablet & HP landscape) -- TIDAK ada overflow
// halaman/elemen terpotong ditemukan (lihat .table-wrap yang sudah ada di
// ui.js::buildTable() untuk tabel lebar, scroll horizontal sendiri per
// tabel, bukan bug). manifest.json ada di _APP_SHELL_TANPA_VERSI (precache
// TANPA query ?v=), jadi bump ASSET_VERSION di sini WAJIB supaya Service
// Worker benar-benar mengambil ulang manifest.json yang baru, bukan
// menyajikan versi lama dari cache selamanya.
// v176 -> v177: PERMINTAAN Owner -- hapus section "Grafik Pendapatan"
// (Harian + Bulanan) dari Dashboard Owner (dashboard_owner.js), termasuk
// endpoint backend /owner/grafik-harian & /owner/grafik-bulanan dan
// ui.js::barChart() (tidak dipakai di mana pun lagi setelah ini).
// v177 -> v178: PERMINTAAN Owner -- Simpan Transaksi baru (Input Data)
// tidak lagi menunggu jawaban server (form langsung kosong, request jalan
// di belakang) supaya kasir tidak merasa loading tiap simpan satu
// transaksi; jaga-jaga tab ditutup sebelum server menjawab, transaksi
// yang belum terkonfirmasi disimpan ke localStorage dan ditampilkan lagi
// lewat banner saat halaman dibuka ulang (input_data.js). Tandai Libur
// TETAP menunggu jawaban server (hasilnya Libur/Cuti/Kelebihan Kuota
// ditentukan server, tidak bisa ditebak di browser) -- tidak ada
// perubahan struktural di sana, sudah pakai spinner inline sebelumnya.
// v178 -> v179: PERMINTAAN Owner -- perlakuan instan di atas (v178) berlaku
// juga untuk Simpan KOREKSI transaksi (bukan cuma transaksi baru) --
// input_data.js, jaring pengaman localStorage yang sama dipakai ulang
// (entry koreksi dibedakan lewat `editId`, kirim PUT bukan POST saat retry).
// v179 -> v180: PERMINTAAN Owner -- 3 perubahan:
// (1) Dashboard (Owner/Admin & Barber) tidak fetch ulang ke server setiap
// dibuka lagi (pindah menu lalu balik) kalau TIDAK ADA simpan/edit/hapus
// apa pun sejak terakhir dimuat di sesi ini -- state.js (dashboardKotor,
// in-memory) + api.js (menandai kotor di setiap request mutasi) +
// dashboard_owner.js/dashboard_barber.js (cache in-memory hasil fetch
// terakhir, dipakai ulang instan kalau belum kotor).
// (2) Produk (Tambah/Ubah Produk & Restock/Jual/Tester) sekarang instan
// seperti Simpan Transaksi -- produk.js, jaring pengaman localStorage sendiri.
// (3) Absensi: "Ajukan Koreksi Absensi" (sisi barber) instan + jaring
// pengaman localStorage; tombol "Setujui"/"Tolak" (sisi Admin/Owner) tidak
// lagi blokir tombol menunggu server (refresh kartu Limit/Kuota/Absensi
// tetap menunggu hasil ASLI, tidak ditebak) -- absensi.js.
// v203 -> v204: PERMINTAAN Owner -- hapus banner "Versi baru tersedia" +
// tombol "Muat Ulang" manual (pwa_update.js, DIHAPUS total dari sini, app.js
// & index.html). Update sekarang BENAR-BENAR DIAM-DIAM: skipWaiting()/
// clients.claim() di bawah SUDAH membuat Service Worker baru aktif begitu
// selesai install (tidak diubah) -- yang diubah HANYA sisi app.js, tidak lagi
// memberi tahu user sama sekali. User otomatis mendapat versi terbaru pada
// kunjungan BERIKUTNYA (buka tab baru/reopen PWA/refresh manual untuk alasan
// lain) karena Service Worker & cache barunya sudah siap sejak kunjungan
// sebelumnya -- SENGAJA TIDAK menambah reload paksa di tengah sesi (mis.
// saat tab disembunyikan) supaya prinsip lama TETAP terjaga: tidak pernah
// reload tanpa aksi user yang bisa menghilangkan data form yang belum
// tersimpan.
// v204 -> v205: PERMINTAAN Owner -- menu Absensi (status Check In/Out hari
// ini, Daftar Absensi, dkk, sisi barber -- lihat renderBarberView()) dan
// Izin & Cuti (SEMUA role) sekarang ikut pola cache DOM tanpa-jeda yang
// SAMA PERSIS seperti yang sudah ada untuk Absensi sisi Admin/Owner
// (_cacheAdminDom) -- pindah ke menu lain lalu kembali TIDAK dibangun
// ulang dari nol. Data terbaru (termasuk perubahan dari perangkat/sesi
// LAIN -- barber lain Check In, pengajuan Izin/Cuti baru, dst) HANYA
// muncul kalau halaman di-refresh (F5) -- trade-off yang SENGAJA diminta
// Owner. Aksi di sesi INI SENDIRI tetap langsung ter-update saat itu juga
// (elemen DOM yang di-cache adalah elemen LIVE yang sama, bukan salinan).
// v205 -> v206: PERBAIKAN PERFORMA (keluhan Owner: menu Rekap terasa ada
// jeda) -- rekap.js::render() SEBELUMNYA meng-await fetch daftar Barber+
// Karyawan (buat opsi dropdown filter) DULU sebelum renderBody() dipanggil
// sama sekali, BERURUTAN (serial) dengan fetch data tabel -- padahal
// dropdown itu TIDAK PERNAH jadi prasyarat data tabel, dan data tabel
// sendiri sudah punya mekanisme cache sendiri (_cacheTerakhir/
// halamanPerluRefresh, pola sama Dashboard) yang seharusnya bisa tampil
// INSTAN tanpa fetch sama sekali kalau belum ada perubahan. Fetch Barber+
// Karyawan sekarang TIDAK di-await lagi -- jalan di belakang layar,
// opsi dropdown disisipi begitu selesai, TIDAK PERNAH lagi menghalangi
// tabel yang sudah siap dari cache.
// v206 -> v207: PERMINTAAN Owner ("menu terasa ada jeda loading") -- Input
// Data sekarang ikut pola cache tanpa-jeda yang sama seperti Dashboard/
// Rekap/Produk sebelumnya (lihat input_data.js::_cacheTerakhir -- Daftar
// Transaksi, Data Gaji Non-Barber, Status & Daftar Manual Customer).
// Seksi Manual Customer & Non-Barber (tersembunyi sampai dropdown mode
// dipilih) juga tidak lagi memblokir render() halaman menunggu fetch-nya
// -- lihat api.js untuk daftar lengkap menu lain yang akan menyusul
// didaftarkan ke hook dirty-marking yang sama.
// v207 -> v208: PERMINTAAN Owner (lanjutan v207) -- menu Karyawan (Slip
// Gaji, Kasbon, Komisi, Reimburse, barber maupun admin) sekarang ikut
// pola cache tanpa-jeda yang sama. Hanya berlaku untuk pemuatan AWAL --
// generate/tambah/edit/hapus/bayar/setujui/tolak/upload bukti/ganti
// filter tetap fetch ulang seperti biasa.
// v208 -> v209: PERMINTAAN Owner (lanjutan v207/v208) -- menu Keuangan
// (Pemasukan, Pengeluaran, Uang Kas) sekarang ikut pola cache tanpa-jeda
// yang sama. Riwayat Transaksi (Payment Gateway) & Settlement Faspay
// SENGAJA TETAP fetch ulang setiap dibuka (status berubah lewat webhook
// bank/gateway, bukan aksi akun ini -- lihat catatan di masing-masing
// file).
// v209 -> v210: PERMINTAAN Owner (lanjutan v207-v209) -- menu WhatsApp
// (Notifikasi Booking & Reminder Absensi, murni form setting, tidak ada
// log real-time) sekarang ikut pola cache tanpa-jeda. Billing SENGAJA
// TIDAK ikut -- status subscription/pembayaran berubah lewat webhook
// payment gateway, sama seperti Riwayat Transaksi/Settlement Faspay
// (lihat catatan di billing.js).
// v210 -> v211: PERMINTAAN Owner (lanjutan v207-v210, TERAKHIR) -- menu
// Setting (Branding, Komisi, Bonus Service, Uang Harian [termasuk mode
// Dinamis], Karyawan/Barber, Pengaturan Izin & Cuti, Layanan, User, Hak
// Akses User, Profil) sekarang ikut pola cache tanpa-jeda yang sama,
// per-tab -- ganti tab manual tetap fetch ulang. Tampilan & Backup tidak
// butuh cache (tidak ada fetch GET apa pun di tab itu). Subscription
// SENGAJA TIDAK ikut -- status dikelola Super Admin dari luar, sama
// seperti Billing.
// v211 -> v212: PERMINTAAN Owner -- tombol Hapus untuk Transaksi & Data
// Gaji Non-Barber di menu Input Data DIHAPUS (lihat input_data.js) --
// redundan dengan Rekap > Transaksi yang sudah punya aksi Hapus yang
// sama untuk kedua jenis baris ini. Tombol Koreksi TETAP ada. Tombol
// Hapus di bagian Manual Customer (sebelum "Tutup & Simpan") SENGAJA
// TIDAK ikut dihapus -- baris itu belum jadi transaksi, tidak ada
// padanannya di Rekap.
// v212 -> v213: PERMINTAAN Owner -- (1) tab Setting > Uang Harian dapat
// saklar ON/OFF utama (lihat pengaturan.js::renderUangHarian() +
// database.py::uang_harian_syarat_aktif()) -- default ON (tidak mengubah
// tenant lama), OFF menyembunyikan total checklist Acuan Service/Target
// & kartu Uang Harian Dinamis, Uang Harian langsung cair penuh per hari
// barber tercatat Check In; (2) tab Subscription DIHAPUS dari Setting
// (sudah ada menu Billing, endpoint /api/subscription/me TETAP ada); (3)
// tab User + Hak Akses User digabung jadi "User & Hak Akses" (bagian Hak
// Akses TETAP Owner-only); (4) tab Tampilan + Profil digabung jadi
// "Tampilan & Profil" (Profil tetap tampil tanpa syarat izin apa pun);
// (5) tab Website Content (menu Booking) disederhanakan -- Hero Video,
// kartu Choose Barber (Foto Barber), Foto About, Gallery, Opening Hours,
// dan Contact (termasuk Nomor Telepon) dihapus dari admin (lihat
// booking.js::renderWebsiteContent()) -- halaman publik /book TAMPILAN-
// nya TIDAK berubah, murni simplifikasi form admin.
// v213 -> v214: PERBAIKAN BUG KRITIS pembayaran -- QRIS Faspay SNAP Advance
// untuk akun non-"direct merchant" TIDAK PERNAH mengisi field qrUrl (lihat
// snap_advance_client.py::buat_transaksi_qris()), hanya qrImageUrl
// (disimpan sebagai qr_content). Sebelumnya book_public.js/billing.js/
// billing_checkout_shared.js/superadmin.js HANYA menampilkan qr_url,
// TIDAK PERNAH fallback ke qr_content -- customer tenant non-direct-
// merchant melihat halaman "Menunggu Konfirmasi Pembayaran" KOSONG tanpa
// QR/link apa pun sama sekali, booking QRIS tidak bisa diselesaikan.
// Sekarang fallback ke tombol/link "Buka Halaman QRIS" (window.open ke
// qr_content) kalau qr_url kosong, di keempat tempat itu.
// v214 -> v215: PERMINTAAN Owner -- payment settings (metode aktif, label/
// instruksi, upload foto QRIS) dipindah TOTAL dari Setting > Booking Owner
// ke Superadmin per tenant (lihat routers/superadmin.py, tab baru di
// renderSubscriptionManager() superadmin.js) -- tab "Payment Settings" di
// booking.js DIHAPUS. Metode "Transfer Bank" dihapus total dari booking
// publik, metode baru "Cash (Bayar di Toko)" ditambahkan (TIDAK butuh
// verifikasi Admin, langsung "terverifikasi" saat booking dibuat). Countdown
// 15 menit Payment Gateway SEKARANG akurat (dihitung dari created_at
// transaksi di server, bukan Date.now() saat render -- lihat
// booking_db.py::_gateway_detik_tersisa()), TIDAK reset lagi kalau customer
// kembali lewat fitur baru "Sudah Booking?" (link di landing page, cari
// booking TERBARU lewat nomor WA -- POST /api/public/booking/cek-status).
// Booking Payment Gateway yang telat bayar >15 menit SEKARANG benar-benar
// dibatalkan & slotnya dibuka lagi, TANPA cron/proses latar belakang --
// dipicu lazy oleh kunjungan nyata ke halaman booking publik/cek slot (lihat
// booking_db.py::batalkan_booking_gateway_kedaluwarsa()). QRIS fallback
// (qr_content) sekarang auto-terbuka di tab baru di klik Confirm yang sama
// (tombol manual tetap ada sebagai fallback kalau popup diblokir browser).
// v215 -> v216: FITUR BARU menu "Point of Sale" (Kasir walk-in) -- dua tab:
// "Kasir" (pilih Barber dan/atau Produk -> Service -> Payment, metode QRIS
// manual/Payment Gateway reuse TOTAL konfigurasi booking publik, satu kali
// scan/pembayaran bisa mencakup Service + Produk sekaligus) dan "Transaksi
// Hari Ini" (gabungan booking online yang lunas + transaksi Kasir hari itu,
// dipecah tab Service/Produk). Begitu transaksi Kasir (bagian Service)
// lunas, backend merekonstruksi ULANG baris Rekap Transaksi barber+hari itu
// (pos_db.py::_rebuild_transaksi_barber_hari()) supaya tetap 1 baris per
// barber per hari walau banyak customer walk-in berbeda dibayar sepanjang
// hari -- PERMINTAAN Owner eksplisit. Bagian Produk reuse TOTAL
// database.jual_produk() (1 baris mutasi per produk per penjualan, TIDAK
// diagregasi). Hak akses baru (izin_pos_lihat/izin_pos_kelola) -- Superadmin
// perlu mengaktifkan menu ini dulu di Package Permission Tree paket yang
// sesuai (key baru, belum ada paket mana pun yang menyertakannya).
//
// v216 -> v217: bugfix -- link "Sudah booking? Cek status di sini" di
// landing page publik (book_public.js) SELALU turun ke baris baru di bawah
// tombol "Book Appointment", di layar manapun (sebelumnya nempel sebaris
// di layar lebar/tablet-laptop karena display:inline-block, cuma turun
// baris sendiri di layar sempit/iPhone karena tombolnya baru penuh 100%
// lebar di situ -- lihat .book-sudah-booking-link di style.css).
//
// v217 -> v218: UX -- menu Input Data (mode Barber) dipecah jadi 2 tab:
// "Input & Libur" (form Tambah Transaksi + Tandai Libur) dan "Transaksi
// Bulan Ini" (tabelnya sendiri) -- sebelumnya satu halaman memanjang,
// tombol Tandai Libur susah dijangkau kalau tabel transaksi bulan itu
// panjang (laporan Owner).
//
// v218 -> v219: FITUR POS Keranjang Multi-Barber (PERMINTAAN Owner) --
// wizard Kasir sekarang keranjang (barber+service+tips per entri, "+
// Tambah ke Keranjang"), satu checkout/satu pembayaran bisa mencakup
// BEBERAPA barber sekaligus (anak cukur Barber A, bapak cukur Barber B,
// 1x scan), 1 barber bisa dapat >1 customer service sama (ulang entri),
// tips manual kasir PER BARBER (ikut masuk total ditagihkan). Jalur cepat
// 1 customer TETAP tanpa klik "Tambah ke Keranjang" (form yang masih
// terisi otomatis ikut saat "Lanjut ke Payment"). Tab "Transaksi Hari
// Ini": tombol Hapus per baris (sumber Kasir saja) -- restock produk +
// rebuild Rekap otomatis, spinner di tombol, tanpa reload halaman.
//
// v219 -> v220: FITUR tombol "Batalkan" di layar "Menunggu Konfirmasi
// Pembayaran" (Payment Gateway POS) -- antisipasi Kasir salah input
// sebelum customer sempat scan & bayar (PERMINTAAN Owner). Endpoint baru
// POST /api/pos/transaksi/{id}/batalkan (reuse pos_db.batalkan_pos()).
// Keranjang/Produk SENGAJA tidak direset setelah batal -- kasir biasanya
// mau langsung memperbaiki input yang salah, bukan ketik ulang semuanya.
//
// v220 -> v221: FITUR Cash di POS (PERMINTAAN Owner) -- kasir input
// nominal uang diterima, sistem hitung kembalian otomatis (endpoint baru
// POST /api/pos/transaksi/{id}/bayar-cash, reuse pola pos_db.verifikasi_
// manual()/_tandai_lunas()). Kalau cuma SATU metode pembayaran aktif,
// Kasir TIDAK dipaksa memilih lagi (langsung dipakai). Tab "Transaksi
// Hari Ini": rincian total per metode (Payment Gateway/QRIS Manual/Cash,
// termasuk tips & produk) + total keseluruhan. Bugfix: migrasi lama
// _hapus_metode_cash() (booking_migrasi.py) yang diam-diam menghapus
// "cash" dari metode aktif tiap startup aplikasi -- dihapus, sudah tidak
// relevan sejak Cash dikembalikan ke booking_db.METODE_VALID.
//
// v221 -> v222: FITUR Custom Numeric Keypad (PERMINTAAN Owner, khusus
// input Tips & Uang Cash Diterima di POS) -- lihat MugenUI.
// attachNumericKeypad() (ui.js). HANYA di perangkat touch (pointer kasar
// -- HP/tablet): input dibuat readonly (keyboard virtual bawaan perangkat
// TIDAK PERNAH muncul), keypad custom overlay (7 8 9 / 4 5 6 / 1 2 3 / 0
// 00 backspace / ENTER) muncul di bawah layar saat input difokus/diklik,
// tertutup lagi setelah ENTER atau tap di luar keypad (nilai TIDAK
// dihapus). Laptop/desktop (pointer halus/mouse) sama sekali tidak kena
// -- perilaku input native (klik, keyboard fisik) tidak berubah.
//
// v222 -> v223: Keypad custom (v222 di atas) sekarang dipasang juga di
// input Qty Produk POS -- SATU set perilaku yang sama (touch-only, tutup
// keyboard bawaan, dsb) di SELURUH input angka di wizard Kasir.
//
// v223 -> v224: FITUR Cash POS terpisah dari Cash Booking (PERMINTAAN
// Owner): toggle baru "Cash untuk Point of Sale" di Superadmin > Payment
// Settings (pos_cash_aktif, lihat pos_db.get/set_pos_cash_aktif()) --
// TERPISAH TOTAL dari checkbox "Cash (Bayar di Toko)" milik Booking
// publik, mengaktifkan salah satu TIDAK PERNAH otomatis mengaktifkan
// yang lain. Label Cash di POS cukup "Cash" (tanpa "(Bayar di Toko)").
//
// v224 -> v225: Tab Kasir & Transaksi Hari Ini (POS) TIDAK PERNAH loading
// lagi setelah pemuatan pertama di satu sesi -- cache module-level (lihat
// pages/pos.js: _cachePengaturan/_cacheTransaksiHariIni). Begitu SATU
// transaksi POS lunas, barisnya langsung disuntikkan ke cache Transaksi
// Hari Ini (_suntikTransaksiBaru(), optimistic update TANPA fetch ulang)
// supaya pindah ke tab itu langsung tampil, bukan fetch+skeleton lagi.
//
// v225 -> v226: FITUR BARU Absen Mandiri -- halaman publik "/absen" (tanpa
// login) untuk Check In/Check Out GPS karyawan Non-Barber (Kasir/OB/Kru/dst,
// yang tidak pernah punya akun login, lihat karyawan_migrasi.py). File baru
// pages/absen_mandiri.js (lihat daftar APP_SHELL di bawah) + router.js
// (pathAdalahHalamanAbsen()) + absensi.js (kartu "Link Absen Mandiri" &
// panel "Perangkat Terikat" di Setting > Absensi).
// v226 -> v227: PENGHAPUSAN Input Data Barber (keputusan Owner: jalur input
// transaksi harian hanya POS & Manual Customer) -- mode "Input Data Barber"
// (form Tambah/Koreksi Transaksi + tab "Transaksi Bulan Ini" + kartu
// "Tandai Libur") dihapus total dari pages/input_data.js (Manual Customer &
// Non-Barber TIDAK berubah). Tandai Libur pindah ke pages/absensi.js (tab
// "Kuota Cuti & Libur"), Koreksi Transaksi pindah ke pages/rekap.js (tombol
// Koreksi di samping Hapus, baris bertipe transaksi).
//
// v227 -> v228: BUGFIX Absen Mandiri -- pages/absen_mandiri.js lupa expose
// window.PageAbsenMandiri di akhir file (pola wajib untuk lazy-load lewat
// page_loader.js, lihat pages/book_public.js/input_data.js), menyebabkan
// "Gagal memuat halaman" tiap kali /absen dibuka walau script-nya sendiri
// berhasil di-fetch.
//
// v228 -> v229: FITUR Sinkronisasi Booking -> Rekap (PERMINTAAN Owner):
// booking yang sudah lunas (Booking Online maupun Booking Mandiri) kini
// otomatis masuk Rekap/Komisi/Slip Gaji, sama seperti POS -- SEBELUMNYA
// booking "berdiri sendiri", tidak pernah tersambung ke tabel transaksi
// sama sekali. pages/rekap.js: tombol "Koreksi" disembunyikan juga untuk
// baris sumber="booking" (dikelola otomatis, mengedit langsung berisiko
// tertimpa sinkronisasi berikutnya).
//
// v229 -> v230: FITUR "Rekap tidak refresh, cuma tambah baris diam-diam"
// kini jalan juga untuk POS (PERMINTAAN Owner: sebelumnya mekanisme ini
// cuma pernah tersambung ke form Input Data Barber yang sekarang sudah
// dihapus, jadi transaksi POS SELALU bikin Rekap full-reload/skeleton
// loading tiap ada checkout baru). pages/pos.js: suntikKeRekap() dipanggil
// setelah lunas (cash/QRIS manual/gateway/race-condition batal) --
// backend (routers/pos.py) kini ikut mengembalikan "rekap_transaksi_ids".
// BUGFIX terkait: database.py::_baris_rekap_dari_transaksi() lupa membawa
// field "sumber" (dipakai gate tombol Koreksi SEJAK v228->v229 di atas --
// sebelumnya selalu undefined, jadi Koreksi salah tampil untuk baris
// pos/manual_customer/booking). rekap.js::suntikBarisTransaksi() juga
// diperbaiki: baris sumber="pos"/"booking"/"manual_customer" dibangun
// ULANG (hapus+insert) tiap sinkronisasi -- id-nya TIDAK stabil antar
// rebuild, jadi upsert baris begitu kini dicocokkan lewat kombinasi
// (barber_id, tanggal, sumber), bukan id (yang bisa berubah dan tadinya
// bikin baris dobel kalau Rekap sedang terbuka saat checkout kedua).
//
// v230 -> v231: FITUR Tampilkan Tips & Nomor Urut di POS "Transaksi Hari
// Ini" (PERMINTAAN Owner): kolom "No" (nomor urut tampilan) ditambah di
// tabel Service & Produk, kolom "Tips" ditambah di tabel Service (HANYA
// terisi untuk baris sumber="pos" -- Booking Online/Mandiri tidak punya
// konsep tips). "Total Keseluruhan"/rincian per metode pembayaran
// SEBENARNYA sudah menghitung tips sejak awal (dihitung dari total_harga
// mentah, BUKAN dari kolom Nominal yang sengaja tidak menyertakan tips) --
// kolom Tips baru ini cuma menampilkan rinciannya supaya tidak kelihatan
// seperti tips "hilang" saat baris dijumlah manual.
// v231 -> v232: FITUR Filter Barber di POS "Transaksi Hari Ini"
// (PERMINTAAN Owner): dropdown baru di atas tabel Service, opsinya
// diambil dari barber yang benar-benar punya transaksi hari ini (bukan
// semua barber aktif) -- filter MURNI tampilan (client-side), "Rincian
// Pembayaran"/"Total Keseluruhan" TETAP untuk seluruh hari. Backend
// (pos_db.get_transaksi_hari_ini()) kini ikut mengembalikan "barber_id"
// per baris service (sumber="pos" MAUPUN "booking") supaya filter bisa
// cocok lewat id, bukan nama.
// v232 -> v233: FITUR "+ Tambah Transaksi" (Susulan) di Rekap (PERMINTAAN
// Owner): untuk transaksi walk-in yang beneran kelewat tidak diinput
// sama sekali di hari itu -- BEDA dari "Koreksi" yang mengedit baris yang
// SUDAH ada. Pakai endpoint lama POST /api/input-data/transaksi (bekas
// form Input Barber yang sudah dihapus tampilannya) dengan flag baru
// `susulan: true` -- SENGAJA tidak ikut aturan "satu tanggal satu mode",
// supaya tidak ditolak walau tanggal itu sudah terpakai mode POS hari
// itu (skenario paling umum). Baris hasilnya ditandai sumber=
// "manual_susulan", aman berdampingan (tidak pernah ikut rebuild
// otomatis POS/Booking/Manual Customer), tetap boleh di-Koreksi/Hapus
// seperti baris manual biasa. Izinnya SAMA PERSIS tombol Koreksi
// (izin_input_data_kelola) -- Owner bisa kasih izin ini ke Kasir juga
// lewat Pengaturan Izin, tidak perlu izin baru.
// v233 -> v234: REVISI "+ Tambah Transaksi" (Susulan) di Rekap +
// bentuk tombol Aksi (PERMINTAAN Owner):
// 1. Link "+ Tambah Transaksi" dipindah ke BAWAH tabel Transaksi (pojok
//    kiri, sejajar kolom "Tanggal"), bentuknya diubah dari tombol penuh
//    jadi link teks polos (gaya "Lupa Kata Sandi?" di Login, class CSS
//    baru .text-link-aksi).
// 2. REVISI PERMINTAAN Owner: submit form ini sekarang MENGGANTI TOTAL
//    seluruh baris transaksi barber+tanggal yang dipilih (apa pun
//    sumbernya -- pos/booking/manual_customer/lama), BUKAN menambah di
//    samping yang sudah ada -- lihat database.py::ganti_transaksi_barber_
//    hari() & endpoint baru GET /api/input-data/transaksi-gabungan.
//    Supaya admin tidak tidak sengaja menghapus data yang sudah benar,
//    form ini PRE-FILL otomatis begitu Barber & Tanggal dipilih (gabungan
//    SEMUA baris yang sudah ada untuk kombinasi itu).
// 3. Tombol "Hapus" di POS > Transaksi Hari Ini juga diubah jadi link
//    teks polos yang sama (class .text-link-aksi), supaya tinggi
//    barisnya sama dengan baris Booking Online (yang Aksi-nya cuma "-").
// v234 -> v235: BUGFIX "Rekap masih loading walau ada data baru dari POS"
// (PERMINTAAN Owner): akar masalahnya -- api.js menandai flag "rekap"
// KOTOR untuk SETIAP mutasi di seluruh aplikasi (termasuk mutasi POS yang
// BARUSAN memicu suntik diam-diam itu sendiri), jadi walau cache sudah
// akurat lewat suntikBarisTransaksi(), tab Transaksi tetap fetch ulang +
// skeleton begitu dibuka lagi (flag "rekap"-nya tetap kotor). Diperbaiki
// dengan flag TERPISAH khusus tab Transaksi ("rekap_transaksi", lihat
// api.js & pages/rekap.js) -- suntikBarisTransaksi() & fungsi baru
// gantiBarisTransaksi() (dipakai "+ Tambah Transaksi", REPLACE TOTAL --
// buang SEMUA baris lama barber+tanggal itu apa pun sumbernya, bukan
// upsert satu sumber) membersihkan flag ini begitu berhasil menyuntik.
// "+ Tambah Transaksi" sekarang juga ikut diam-diam (tabel yang sedang
// terbuka langsung dirender ulang dari cache, tanpa fetch/skeleton),
// bukan cuma untuk pembukaan Rekap berikutnya.
// v235 -> v236: Perbaikan tampilan link "Tambah Transaksi" di Rekap
// Transaksi (PERMINTAAN Owner): dipindah supaya SEJAJAR satu baris
// dengan pagination tanggal ("‹ 1 ... 20 21 ›"), bukan di bawahnya
// sendiri terpisah -- dan simbol "+" di depan labelnya dihapus.
// v236 -> v237: FITUR Rekonsiliasi Pembayaran Booking (PERMINTAAN Owner):
// booking yang dibayar di muka hari ini untuk layanan di tanggal lain
// sebelumnya bikin "Rincian Pembayaran Hari Ini"/Total Keseluruhan di POS
// tidak sinkron dengan uang fisik/settlement QRIS-Gateway yang BENERAN
// diterima hari itu (uang masuk hari ini malah baru dihitung di hari
// layanannya). Sekarang Total Keseluruhan dihitung dari tanggal
// PEMBAYARAN diterima (bukan tanggal layanan), dengan baris rincian
// warna merah ("+"/"-") yang menjelaskan selisihnya secara transparan --
// baris customer yang sudah bayar di tanggal lain juga ditandai font
// merah di tabel Service. SATU paket dengan ini: metode Cash (Bayar di
// Toko) untuk booking TIDAK LAGI otomatis "lunas" begitu dibuat --
// Kasir/Admin wajib klik "Sudah Bayar" begitu customer BENAR-BENAR
// membayar fisik (customer bisa saja batal/tidak datang, uang Cash
// belum tentu diterima hanya karena tanggal appointment-nya tiba).
// v237 -> v238: BUGFIX "form & halaman bisa goyang-goyang kiri-kanan di HP"
// (PERMINTAAN Owner, ditemukan di modal "Tambah Transaksi Susulan"):
// akar masalahnya -- aturan global `.row > * { min-width: 140px }`
// (dipakai filter bar lain) ikut membebani baris 2-kolom (nama service +
// input qty) di modal Koreksi/Tambah Transaksi (pages/rekap.js), bikin
// baris itu butuh ruang lebih lebar dari layar HP sempit -- diperbaiki
// dengan min-width:0 eksplisit di kedua kolom itu. Pengaman TAMBAHAN
// (global, style.css): overflow-x:hidden di html/body (modal posisinya
// fixed, escape dari overflow-x:hidden .content yang sudah ada) +
// .modal-box, dan 100dvh menggantikan 100vh untuk max-height modal
// (lebih akurat di Safari/Chrome mobile yang address bar-nya bisa
// sembul/sembunyi).
// v238 -> v239: FITUR keypad angka custom untuk modal Koreksi/Tambah
// Transaksi Susulan di Rekap (PERMINTAAN Owner): field Jumlah per-service
// & Tips sekarang pakai MugenUI.attachNumericKeypad() yang sudah ada
// (dipakai POS untuk Tips/Uang Cash) -- konsisten dengan form lain di
// aplikasi. BUGFIX terkait yang ditemukan: .numkeypad-overlay z-index-nya
// (9400) ternyata di BAWAH .modal-overlay (9500) -- keypad yang dibuka
// dari DALAM modal jadi tidak bisa diklik (ketutup modal walau secara
// visual terlihat di depan). Dinaikkan ke 9550.
// v239 -> v240: PERMINTAAN Owner -- (1) pengeluaran/penyesuaian Uang Kas
// yang membuat saldo jadi minus TIDAK LAGI ditolak (uang_kas_db.py --
// bugfix audit sebelumnya dibatalkan, pencatatan pengeluaran tidak boleh
// terhambat saldo tercatat); (2) semua field Nominal/Jumlah (Rp) di menu
// Keuangan & Karyawan (Pengeluaran, Uang Kas, Pemasukan, Kasbon, Komisi,
// Reimburse, Slip Gaji) sekarang tampil berformat Rupiah DAN pakai keypad
// angka custom yang sudah ada (MugenUI.attachNumericKeypad(..., {rupiah:
// true})), konsisten dengan POS/Rekap -- field pembacaannya ikut diganti
// ke MugenUI.bacaRupiahWajib()/parseAngka() (baru, lihat ui.js), BUKAN lagi
// Number()/bacaAngkaWajib() langsung (string berformat "Rp X.XXX" bakal
// dibaca NaN->0 kalau tetap pakai itu). Penyesuaian Komisi di Slip Gaji
// DIKECUALIKAN (boleh negatif, keypad custom tidak punya tombol minus).
// v240 -> v241: BUGFIX "Rekap masih loading ~5 detik walau cuma input
// Pengeluaran" (PERMINTAAN Owner): tab Pengeluaran (dan tidak sengaja ikut
// tab Bulanan, satu flag "rekap") di menu Rekap SEBELUMNYA belum punya
// suntik diam-diam (beda dari tab Transaksi yang sudah dari fitur POS/
// Booking) -- setiap mutasi (termasuk Tambah/Koreksi/Hapus Pengeluaran)
// menandai flag "rekap" kotor lewat hook generik di api.js, jadi tab ini
// SELALU fetch ulang + skeleton begitu Rekap dibuka lagi. Ditambahkan
// PageRekap.suntikBarisPengeluaran()/hapusBarisPengeluaran() (pola sama
// suntikBarisTransaksi() punya POS) -- pages/pengeluaran.js memanggilnya
// setelah Tambah/Koreksi/Hapus sukses, upsert/hapus langsung ke cache tab
// Pengeluaran lalu membersihkan flag "rekap" lagi, supaya Rekap tidak
// fetch ulang kalau datanya sudah disuntik sendiri.
// v241 -> v242: PERMINTAAN Owner -- (1) Booking Mandiri metode QRIS (statis
// manual maupun dinamis gateway) sekarang ikut dapat pesan WhatsApp
// reminder & konfirmasi pembayaran seperti Booking Online, sebelumnya
// diblokir total oleh guard sumber="kasir_mandiri" (booking_db.py); metode
// lain & jenis pesan lain tetap diblokir seperti semula. (2) BUGFIX:
// "Transaksi Hari Ini" POS tidak langsung update saat booking yang sudah
// lunas dihapus dari List Booking -- ditambahkan PagePos.
// hapusBookingDariPos() (kebalikan suntikBookingLunas()), dipanggil
// booking.js setelah hapus sukses.
// v242 -> v243: BUGFIX "Daftar Absensi (menu Admin) tidak ada kolom
// Tanggal" (PERMINTAAN Owner) -- tidak kentara selama filter Periode
// default "Hari Ini", tapi begitu diganti Minggu Ini/Bulan Ini/Rentang
// Tanggal (banyak baris per barber lintas hari), tidak ada cara tahu
// baris mana untuk tanggal mana tanpa buka "Lihat Detail" satu per satu.
// Ditambahkan kolom Tanggal (data `r.tanggal` sudah ada, tinggal
// ditampilkan).
// v243 -> v244: PERMINTAAN Owner -- (1) BUGFIX tab Transaksi Rekap default
// ke tanggal TERAKHIR yang ada data, bukan hari ini -- dulu sama saja
// (transaksi tidak pernah bertanggal masa depan), sekarang booking advance
// (dibayar hari ini untuk layanan nanti) bisa bikin baris bertanggal depan,
// jadi dicari eksplisit index hari ini (WIB); kalau hari ini belum ada
// transaksi, mundur ke tanggal terakhir SEBELUM hari ini (bukan tanggal
// depan manapun). (2) BUGFIX pagination tanggal Rekap: dekat ujung
// (halaman 1-2 atau mendekati akhir) jendela nomor menciut jadi 2-3 angka
// -- sekarang jendela 3-nomor-tengah digeser utuh saat mentok, total nomor
// yang tampil (1 awal + 3 tengah + 1 akhir) SELALU 5 di posisi mana pun.
// v244 -> v245: BUGFIX "Rekap masih refresh penuh (skeleton+fetch) saat
// Koreksi Transaksi" (PERMINTAAN Owner -- audit "apakah Rekap masih
// refresh saat data baru/koreksi/hapus"): onSelesai() tombol Koreksi
// SEBELUMNYA menyerahkan baris transaksi MENTAH (database.get_transaksi(),
// bukan bentuk baris Rekap siap-pakai) ke pemanggil, yang cuma bisa load()
// ulang penuh -- sekarang pola SAMA PERSIS "+ Tambah Transaksi"/suntik POS:
// ambil dulu bentuk baris Rekap lewat GET /api/rekap/transaksi/baris/{id},
// suntikBarisTransaksi() (upsert by id) + render ulang dari cache, TANPA
// fetch/skeleton. Diverifikasi lewat Playwright (MutationObserver
// mendeteksi elemen skeleton): tidak ada skeleton muncul saat submit
// Koreksi. "+ Tambah Transaksi"/data baru dari POS/Booking sudah diam-diam
// sejak awal (tidak berubah); "🗑 Hapus" SENGAJA tetap fetch ulang penuh
// TAPI hanya di kunjungan BERIKUTNYA (baris langsung hilang dari DOM saat
// diklik, tidak ada reload seketika) -- angka agregat (komisi/dst) butuh
// dihitung ulang server, sama seperti precedent pos.js.
// v245 -> v246: FITUR "Hapus Transaksi di Rekap 100% diam-diam, TIDAK
// PERNAH fetch ulang" (PERMINTAAN Owner): SEBELUMNYA tombol "🗑 Hapus"
// cuma membuang <tr> dari DOM (tampilan yang sedang terbuka langsung
// benar), TANPA menyentuh cache -- kunjungan Rekap BERIKUTNYA tetap
// fetch+skeleton sekali untuk "memperbaiki" cache yang sebenarnya sudah
// benar di layar. Ditambahkan hapusBarisTransaksi() (buang baris dari
// cache + bersihkan flag) -- beda dari Hapus POS (produk/stok, butuh
// angka server), baris Transaksi di sini tidak melibatkan stok apa pun,
// total/pengelompokan per tanggal selalu dihitung ULANG dari cache di
// setiap render, jadi 100% aman dihitung sendiri di frontend. Diverifikasi
// lewat Playwright: tidak ada skeleton baik saat menghapus maupun saat
// kembali ke tab Transaksi setelahnya.
// v290 -> v291: Rekap Transaksi -- baris POS + Booking (Online/Mandiri)
// digabung jadi SATU baris per barber/hari (sumber='pos_booking', bukan
// lagi 'pos'+'booking' terpisah), PERMINTAAN Owner. Tombol "Koreksi" ikut
// disesuaikan (SUMBER_TERKELOLA_OTOMATIS) supaya baris gabungan ini tetap
// tersembunyi dari Koreksi manual, sama seperti sebelumnya.
// v291 -> v292: BUGFIX -- baris Rekap LAMA yang sumbernya masih "pos"/
// "booking" (belum sempat ter-rebuild ke "pos_booking" sejak penggabungan
// v291) salah menampilkan tombol Koreksi (seharusnya tersembunyi, baris
// itu tetap berisiko dibangun-ulang otomatis kapan saja).
// v292 -> v293: FITUR Muat Bertahap Rekap Transaksi (PERMINTAAN Owner --
// Rekap terasa lambat karena menunggu satu bulan penuh sebelum tampil apa
// pun). Tab Transaksi sekarang mengambil jendela ~14 hari terakhir dulu
// (tampilan awal cepat), baru melengkapi satu bulan penuh di belakang
// layar tanpa reload terlihat. Tab Bulanan/Pengeluaran menunggu tab
// Transaksi selesai total sebelum mulai fetch sendiri, supaya tidak
// rebutan jalur ke server. Backend: GET /api/rekap/transaksi sekarang
// menerima tanggal_mulai/tanggal_selesai (opsional).
// v293 -> v294: FITUR Muat Satu-Satu (PERMINTAAN Owner, revisi dari jendela
// 14 hari v293): tab Transaksi sekarang mencoba tanggal demi tanggal
// SECEPAT mungkin (mundur dari hari ini, satu hari kalender per permintaan
// lewat endpoint tanggal tunggal yang sudah lama ada -- TANPA pengecekan/
// daftar tanggal terpisah dulu, tanggal kosong cuma dilewati), berjalan
// bersamaan dengan fetch satu-bulan-penuh di belakang layar. Backend:
// BUGFIX -- parameter `tanggal` (satu hari) sekarang ikut membatasi baris
// Reimburse/Kasbon/Gaji Non-Barber juga (sebelumnya unbounded/seluruh
// riwayat kalau dipakai tanpa tahun/bulan).
// v294 -> v295: FITUR Muat Satu-Satu DIBATASI 5 hari (PERMINTAAN Owner --
// versi tanpa batas ternyata membebani server 20-30x lipat per buka Rekap,
// karena biaya tandai_rekap_transaksi_kuota() dkk hampir sama besar apa
// pun panjang rentang tanggalnya sejak dioptimasi batch -- N request
// satu-hari costnya ~N kali request satu-bulan-penuh). Probe satu-satu
// sekarang berhenti setelah MAKSIMAL 5 tanggal kalender (ada datanya atau
// tidak), sisanya diserahkan sepenuhnya ke fetch satu-bulan-penuh yang
// tetap berjalan bersamaan sejak awal.
// v295 -> v296: BUGFIX ketahanan -- titik awal cursor Muat Satu-Satu
// sekarang SELALU diturunkan dari MugenUI.isoHariIniWib() (zona waktu
// toko/WIB) dibandingkan sebagai Date OBJECT penuh, bukan membandingkan
// komponen tahun/bulan new Date() browser-local terhadap komponen WIB
// secara terpisah -- itu bisa meleset ke tanggal BESOK kalau zona
// waktu/jam perangkat browser pernah beda dari WIB.
// v296 -> v297: BUGFIX .content (kontainer scroll utama shell app) tidak
// memperhitungkan env(safe-area-inset-bottom) di padding bawahnya --
// akibatnya baris paginasi/"Tambah Transaksi" paling bawah Rekap Transaksi
// bisa ketutupan area home-indicator iPhone. Ditambahkan di rule dasar
// .content maupun override mobile (<=820px).
// v297 -> v298: BUGFIX (PERMINTAAN Owner "jangan terpotong") -- link
// "Tambah Transaksi" + nomor pagination Rekap Transaksi sebelumnya
// dipaksa satu baris nowrap+overflow-x:auto di layar sempit, membuat
// nomor halaman terakhir kepotong tepi layar di iPhone (geser ke
// samping tidak kelihatan jelas). Sekarang di layar <=480px pagination
// boleh pindah ke barisnya sendiri (tetap rata kanan) di bawah link --
// keduanya selalu utuh kelihatan. Layar >480px tetap satu baris seperti
// semula.
// v298 -> v299: REVISI (PERMINTAAN Owner -- tidak suka pagination pindah
// baris sendiri di bawah link): dikembalikan ke SATU baris nowrap seperti
// semula. Supaya tetap tidak ada yang kepotong di layar <=480px: satu
// nomor tengah pagination dikurangi (rekap.js::_daftarHalamanPaginasi,
// UKURAN_JENDELA 2 bukan 3) DAN seluruh tombol pagination diperkecil
// (29px, font 12px). overflow-x:auto dipertahankan sebagai jaring
// pengaman terakhir, bukan mekanisme utama lagi.
// v299 -> v300: PERMINTAAN Owner (2 perubahan UI):
// (1) Tombol "Hapus" kolom Aksi tab Transaksi Rekap (juga Reimburse/
// Kasbon/Gaji Non-Barber/Keterangan Libur di tab yang sama) sekarang link
// teks polos (gaya "Lupa Kata Sandi?"), BUKAN tombol pil merah -- lihat
// class .text-link-aksi baru dipakai tombolAksi() di rekap.js.
// (2) Kolom Aksi tab Karyawan/Layanan/User & Hak Akses (Setting) --
// sebelumnya sampai 6 tombol sejajar per baris -- sekarang satu tombol
// menu "⋮" (MugenUI.bukaMenuAksi(), pola SAMA PERSIS Booking List/Daftar
// Produk). Seluruh kondisi/aksi tiap tombol lama TIDAK berubah.
// v300 -> v301: REDESAIN RESPONSIVE halaman Rekap (PERMINTAAN Owner,
// "Modern SaaS Dashboard -- Card Based Layout"). Filter (Bulan/Tahun/
// Karyawan) & Pengaturan Laporan PDF (Periode/Jenis Laporan/Cetak PDF)
// masing-masing dibungkus kartu terpisah dengan grid responsif (3 kolom
// desktop, 2 tablet, 1 kolom HP, Cetak PDF full-width di HP). Dua input
// tanggal terpisah (Periode PDF) digantikan SATU komponen Date Range
// Picker baru (MugenUI.dateRangePicker() di ui.js, popover kalender
// portal ke document.body) -- format tampilan DD/MM/YYYY, nilai
// internal TETAP ISO (YYYY-MM-DD) lewat getValue(), kontrak data yang
// dikirim ke backend TIDAK berubah sama sekali dari sebelumnya.
// v301 -> v302: REVISI (PERMINTAAN Owner "kotaknya terlalu tinggi,
// kecilkan hurufnya"): kartu Filter & Pengaturan Laporan PDF (Rekap)
// dipakaikan class .rekap-card (padding lebih kecil, judul lebih
// kecil), field di dalam grid-nya (select/input/trigger Date Range
// Picker/tombol Cetak PDF) dibuat lebih kompak (padding & font-size
// diperkecil). Hanya tampilan -- tidak ada perubahan fungsi/data.
// v302 -> v303: PERMINTAAN Owner (tab Bulanan/Pengeluaran: "tidak perlu
// kartu Laporan PDF, ganti ikon print saja") -- kartu "Laporan PDF" di
// kedua tab itu DIHAPUS, tombol Cetak PDF-nya diganti ikon print polos
// (ikon baru MugenIcons.print, icons.js) disisipkan di header kartu
// Filter (kanan judul "Filter"). Tab Transaksi TIDAK berubah (tetap
// tombol teks penuh, Periode/Jenis Laporan tetap ada). Fungsi/endpoint
// Cetak PDF tidak berubah sama sekali, hanya bentuk tombolnya.
// v303 -> v304: REVISI (PERMINTAAN Owner "ikon print-nya untuk ke-3
// tab, posisi di samping dropdown Jenis Laporan") -- tombol Cetak PDF
// tab Transaksi SEKARANG JUGA ikon polos (konsisten dengan Bulanan/
// Pengeluaran, bukan tombol teks "Cetak PDF" lagi), diletakkan satu
// baris dengan select Jenis Laporan (bukan kolom grid sendiri lagi) --
// kartu "Pengaturan Laporan PDF" sekarang cuma 2 field (Periode Laporan,
// Jenis Laporan+ikon). Fungsi/endpoint tidak berubah, hanya tampilan.
// v304 -> v305: PERMINTAAN Owner, 2 revisi:
// (1) Rekap: label teks "Bulan"/"Tahun"/"Karyawan"/"Periode Laporan
// (opsional)"/"Jenis Laporan" di atas tiap dropdown/input DIHAPUS --
// ikon di selectIcon()/trigger Date Range Picker sudah cukup jadi
// penanda, kartu Filter & Pengaturan Laporan PDF jadi lebih pendek lagi.
// (2) Produk > Riwayat Mutasi: kolom Aksi (Koreksi/Hapus, dua tombol
// sejajar) diganti SATU menu "⋮" (MugenUI.bukaMenuAksi()), konsisten
// dengan kolom Aksi Daftar Produk yang sudah lebih dulu pakai pola ini.
// Tombol Cetak PDF Riwayat Mutasi juga diganti ikon print polos
// (MugenIcons.print), disisipkan ke baris filter yang sama (bukan baris
// sendiri lagi).
// v305 -> v306: PERMINTAAN Owner ("hapus fitur Periode, jangan cuma
// disembunyikan -- tulisan Bulanan juga dihapus karena memang tidak ada
// pilihan lagi") -- Dashboard Owner/Admin: mode "Periode" (rentang
// tanggal bebas) beserta tab switcher "Bulanan"/"Periode" DIHAPUS
// PERMANEN dari frontend (bukan disembunyikan lewat CSS/kondisi) --
// hanya tersisa picker Bulan+Tahun langsung tanpa tab apa pun, sama
// seperti sebelum fitur Periode ditambahkan. Endpoint backend
// /api/dashboard/owner/periode TIDAK dihapus (dibiarkan ada tanpa
// konsumen UI, pola sama seperti endpoint laporan PDF lama di Backup).
// v306 -> v307: PERMINTAAN Owner (Rekap Transaksi): link teks "Tambah
// Transaksi" (sebelumnya sejajar baris pagination) dipindah & disembunyikan
// di balik ikon judul halaman "Rekap" -- klik ikon itu sekarang membuka
// modal Tambah Transaksi yang sama persis, berfungsi dari tab mana pun
// (Transaksi/Bulanan/Pengeluaran). Tulisan tanggal ("22 November 2026"/
// "Tanggal X dari Y") yang sebelumnya selalu turun ke barisnya sendiri di
// atas sekarang sejajar satu baris dengan paginasi (ruang yang tadinya
// dipakai teks "Tambah Transaksi" sudah tidak perlu lagi).
// v307 -> v308: PERMINTAAN Owner -- (1) urutan menu sidebar: Point of Sale
// pindah ke posisi 2, Input Data ke posisi 4, Karyawan ke posisi 8 (lihat
// nav.js, isi menu TIDAK berubah, murni urutan). (2) BUGFIX tab Booking >
// Calendar: tanggal yang dipilih sempat "hilang" (CSS variable --book-
// grad-primary/--book-shadow-glow hanya terdefinisi di scope .book-public,
// dipakai di luar scope itu di kalender admin -- lihat
// .book-calendar--admin di style.css). (3) Booking List sekarang muat
// bertahap: 10 booking terbaru masuk tampil dulu, baru disusul data
// lengkap (booking_db.py::get_booking_list() param `limit`) -- termasuk
// bugfix race condition yang ditemukan saat verifikasi (jalur cepat yang
// telat sempat menimpa jalur penuh yang sudah tampil lebih dulu).
// v308 -> v309: BUGFIX Booking Mandiri (laporan Owner: "halaman cuma
// memberikan keterangan di bawah tanpa reaksi atau kembali default") --
// setelah booking berhasil dibuat, seluruh form (nama/WA/Barber/Service/
// tanggal/jam/metode/channel/bank) sekarang kembali ke kondisi kosong
// otomatis, siap dipakai mencatat customer walk-in berikutnya. Kartu hasil
// booking (konfirmasi) tetap tampil di bawah seperti sebelumnya.
// v309 -> v310: FITUR Link Cek Status Booking Langsung (PERMINTAAN Owner)
// -- link baru (/book/status/<token>) disisipkan OTOMATIS ke pesan WhatsApp
// booking (reminder QRIS/konfirmasi pembayaran/pembatalan, placeholder baru
// {link_status}) supaya customer bisa klik langsung lihat status booking-nya
// (atau scan ulang QRIS yang kelewat) TANPA mengetik ulang nomor WA. Juga
// BUGFIX: pesan "Pembatalan" sekarang ikut terkirim untuk Booking Mandiri
// metode QRIS (sebelumnya diblokir total untuk semua jenis pesan Booking
// Mandiri tanpa pengecualian).
// v310 -> v311: BUGFIX halaman link status (PERMINTAAN Owner): tombol
// "Back to Home"/"Booking Baru" dibuang total di halaman ini (sebelumnya
// terlihat "tidak berfungsi" -- token tetap di URL membuat halaman
// menampilkan dirinya sendiri lagi). FITUR BARU: link "Ada kendala
// pembayaran? Hubungi kami" (gaya sama seperti "Lupa Kata Sandi?") di
// SEMUA fase, mengarah ke WhatsApp toko (Website Content > Connect With
// Us).
// v311 -> v312: tambah ikon WhatsApp (reuse IKON_WHATSAPP_SVG, sama
// seperti ikon Connect With Us) di link "Ada kendala pembayaran? Hubungi
// kami".
// v312 -> v313: BUGFIX "polling tanpa henti" (audit, laporan Owner) --
// layar "Lihat QRIS/VA" Booking Mandiri (pages/booking.js) sekarang
// berhenti polling sendiri begitu kartunya hilang dari layar (dulu TIDAK
// ADA pengecekan ini sama sekali, beda dari polling sejenis lain di
// codebase -- bisa jalan selamanya tiap 4 detik di background kalau
// kasir membuat Booking Mandiri gateway lain sebelum transaksi lama
// lunas/batal).
// v313 -> v314: audit menyeluruh babak 2 -- tabel Komisi Sales (Super
// Admin) sekarang mengenal status "dibatalkan" (komisi yang dibatalkan
// otomatis saat Super Admin mengoreksi status pembayaran subscription
// dari 'paid' ke status lain SEBELUM komisinya dicairkan) -- badge &
// tombol aksi disesuaikan supaya tidak salah tampil sebagai "Belum
// Dibayar".
// v314 -> v315: audit menyeluruh babak 2 -- BUGFIX "tambah max-attempts
// di polling frontend": pages/booking.js (Booking Mandiri gateway) dan
// pages/book_public.js (dua polling QRIS/VA publik) sekarang punya batas
// percobaan (selain guard DOM yang sudah ada) supaya tidak pernah polling
// selamanya tiap 3-4 detik kalau tab/kartu dibiarkan terbuka jauh lebih
// lama dari jendela gateway 15 menit.
// v315 -> v316: BUGFIX "Rekap masih loading penuh setelah Bayar Kasbon/
// Setujui Reimburse" (keluhan Owner) -- pages/kasbon.js (setelah Bayar
// Kasbon) dan pages/reimburse.js (setelah Setujui klaim) sekarang
// menyuntikkan baris baru ke cache Rekap Transaksi secara diam-diam
// (pages/rekap.js::suntikBarisKasbon()/suntikBarisReimburse(), pola sama
// suntikBarisPengeluaran() yang sudah ada) -- tab Transaksi tidak lagi
// fetch ulang+skeleton tiap kali dibuka setelah dua aksi ini.
// v316 -> v317: lanjutan BUGFIX sama -- pages/slip_gaji.js (Tandai
// Dibayar/Batalkan Status, potongan kasbon otomatis bisa menyentuh
// beberapa baris sekaligus lewat FIFO, rekap.js::suntikBarisKasbon()/
// hapusBarisKasbon() baru) dan pages/izin_cuti.js (Setujui/Tolak/
// Batalkan Pengajuan -- TIDAK pernah mengubah data Rekap sama sekali,
// jadi cukup bersihkan flag kotornya langsung, tidak perlu suntik baris)
// sekarang juga tidak memaksa Rekap Transaksi/Bulanan fetch ulang kalau
// memang tidak ada yang berubah di sana.
// v317 -> v318: FITUR BARU Lupa Kata Sandi Karyawan via OTP WhatsApp
// (PERMINTAAN Owner) -- rancangan AWAL (toggle "Saya Owner"/"Saya
// Karyawan") -- DIGANTIKAN oleh v319 di bawah sebelum pernah dirilis.
// v318 -> v319: REVISI (PERMINTAAN Owner: "saya tidak mau ada dua
// pilihan seperti itu") -- halaman "Lupa Kata Sandi" sekarang SATU form
// saja (username + nomor HP) untuk Owner MAUPUN Karyawan, tidak ada
// toggle lagi. Backend (routers/auth_router.py::lupa_password_telepon())
// otomatis menentukan channel berdasarkan role akun: karyawan (barber)
// dapat kode OTP lewat WhatsApp (cocokkan ke barbers.nomor_whatsapp),
// Owner (admin) dapat LINK reset lewat email seperti biasa (cocokkan
// nomor HP ke tenants.whatsapp, bukan membaca email sama sekali di
// halaman ini) -- endpoint email langsung (/lupa-password) yang lama
// TETAP ada apa adanya (dipakai test_email_auth.py), hanya tidak lagi
// ditautkan langsung dari UI.
// v319 -> v320: PERMINTAAN Owner -- hapus paragraf penjelasan di halaman
// Lupa Kata Sandi ("Masukkan username & nomor HP... ke tempat yang
// sesuai"), form-nya sudah cukup jelas tanpa teks itu.
// v320 -> v321: BUGFIX "Rekap tetap loading penuh saat input pengeluaran"
// (dibuktikan lewat reproduksi langsung, Owner melaporkan fix sebelumnya
// belum cukup) -- rekap.js::suntikBarisPengeluaran()/hapusBarisPengeluaran()
// SEBELUMNYA hanya membersihkan flag "rekap" (tab Bulanan/Pengeluaran),
// padahal api.js juga menandai flag "rekap_transaksi" (tab Transaksi) KOTOR
// untuk mutasi Pengeluaran ini. Tab Transaksi SELALU tampil PERTAMA setiap
// Rekap dibuka, jadi walau tab Pengeluaran sendiri sudah benar tanpa
// reload, user tetap melihat skeleton loading di tab Transaksi yang
// tampil duluan. Sekarang kedua fungsi itu juga membersihkan
// "rekap_transaksi" (aman -- Pengeluaran tidak pernah muncul di tab
// Transaksi sama sekali).
// v321 -> v322: PERLUASAN bugfix v320->v321 di atas ke menu LAIN yang
// mutasinya TIDAK PERNAH berhubungan sama sekali dengan data Rekap (tab
// Transaksi maupun Bulanan), tapi api.js tetap menandai "rekap"/
// "rekap_transaksi" KOTOR untuk setiap mutasinya (blanket default) --
// Produk, Pemasukan, Uang Kas, Komisi (Penyesuaian), WhatsApp (termasuk
// Reminder Absensi) -- setiap save/hapus di menu-menu ini sekarang juga
// membersihkan kedua flag itu, supaya Rekap tidak reload penuh tanpa
// alasan saat dibuka lagi. Pengaturan (umum) SENGAJA TIDAK diikutkan --
// sebagian sub-fiturnya (bonus tiers, syarat/target uang harian, status
// aktif barber) justru DIBACA LIVE oleh tab Bulanan, jadi reload Rekap
// setelah mengubahnya memang perilaku yang benar, bukan bug.
// v322 -> v323: PERBAIKAN AKAR MASALAH (menggantikan tambal-sulam
// per-halaman v321/v322 di atas) -- api.js::request() TIDAK LAGI mengotori
// SEMUA flag + dashboard untuk SETIAP mutasi (blanket default lama).
// Sekarang tiap endpoint dipetakan (lihat POLA_FLAG_PRESISI di api.js,
// hasil riset menyeluruh kode backend) ke flag yang BENAR relevan
// untuknya -- endpoint yang belum/tidak sempat diverifikasi tetap jatuh
// ke default konservatif (kotori semua, SAMA seperti sebelumnya, TIDAK
// ada regresi). Juga BUGFIX KRITIS: suntikBarisPengeluaran()/
// hapusBarisPengeluaran() (rekap.js) SEBELUMNYA (v321) membersihkan
// "rekap_transaksi" TANPA PEDULI sumber_dana -- padahal Pengeluaran
// sumber_dana="karyawan" membuat baris Reimburse OTOMATIS yang MUNCUL di
// tab Transaksi (reimburse_db.py::buat_reimburse_sistem()), jadi flag itu
// SEHARUSNYA tetap kotor untuk kasus itu (sekarang hanya dibersihkan
// untuk sumber_dana="kas"). FITUR BARU -- suntik diam-diam ke List
// Booking (Owner/Admin/Staff) DAN tab Hari Ini/Akan Datang/Semua Booking
// (Barber): payload push "booking_baru" (push_service.py/booking_db.py)
// sekarang membawa baris booking lengkap, diteruskan service-worker.js
// (listener "push" di bawah) -> app.js -> pages/booking.js::
// refreshDiamDiam() yang langsung menyuntik baris itu ke tabel/kartu yang
// sedang tampil TANPA fetch ulang ke server sama sekali (jatuh kembali ke
// fetch diam-diam lama kalau tab belum siap/baris tidak cocok filter).
// v323 -> v324: BUGFIX (ditemukan lewat code review PR #305, BUKAN
// laporan Owner) -- suntikBarisPengeluaran() (rekap.js) sebelumnya hanya
// melihat sumber_dana BARU, tidak cukup untuk kasus KOREKSI yang
// mengubah sumber dana dari "karyawan" ke "kas": backend menghapus baris
// Reimburse otomatis yang lama (pengeluaran_db.py::koreksi_pengeluaran())
// saat transisi itu, tapi flag "rekap_transaksi" sempat dibersihkan buta
// padahal baris Reimburse yang terhapus itu masih nyangkut di cache tab
// Transaksi -- data uang basi tanpa tanda apa pun. Sekarang pemanggil
// (pengeluaran.js) meneruskan sumber_dana SEBELUM diedit, flag hanya
// dibersihkan kalau TIDAK ada transisi dari "karyawan". Juga perbaikan
// kecil di suntik Booking List: push yang masuk persis saat filter
// sedang diganti tidak lagi memicu fetch ulang kedua yang mubazir.
// v324 -> v325: BUGFIX GANDA (dilaporkan Owner) pages/absensi.js --
// (1) tombol "Lihat Detail" di Daftar Absensi tidak menampilkan apa-apa:
// latitude/longitude dikirim sebagai NUMBER (bukan string), MugenUI.el()
// hanya mengonversi child bertipe string jadi text node otomatis, child
// berupa number dilempar apa adanya ke appendChild() yang melempar
// TypeError dan menggagalkan SELURUH pembangunan modal SEBELUM infoModal()
// sempat dipanggil -- tanpa pesan error terlihat. (2) Dashboard Absensi
// ("Hadir"/dst) & tabel Daftar Absensi basi, harus refresh penuh (F5) baru
// muncul data baru: cache DOM admin (_cacheAdminDom, BUGFIX PERFORMA
// sebelumnya) membuat render() berhenti memasang ulang DOM lama APA
// ADANYA tanpa pernah memanggil ulang loadDashboard()/loadList() --
// cocok untuk tab Pengaturan/Kuota Cuti (jarang berubah), SALAH untuk
// data agregat lintas-barber yang berubah tiap ada Check In/Out dari
// device LAIN. Sekarang render() memanggil ulang keduanya (via
// _cacheAdminRefresh) setiap kali cache dipakai ulang, tanpa membangun
// ulang seluruh DOM.
// v325 -> v326: PERMINTAAN Owner (Web Booking + halaman Lupa Kata Sandi).
// (1) lupa_password.js: "Nomor HP" -> "Nomor Handphone" (placeholder,
// label, pesan error) supaya lebih profesional. (2) book_public.js: tombol
// "Download QRIS" (pill + teks) diganti jadi ikon download saja, dipindah
// jadi badge bundar melayang di pojok kanan-bawah gambar QRIS (bukan lagi
// baris terpisah di bawahnya) -- pojok kanan-bawah dipilih supaya tidak
// menimpa pola kotak pemandu QR code (selalu ada di 3 pojok lainnya).
// v326 -> v327: PERMINTAAN Owner ("saya tidak suka bundar seperti itu") --
// badge ikon Download QRIS diganti dari bundar (border-radius:50%) jadi
// kotak membulat (var(--book-radius-sm)), konsisten dengan sudut gambar
// QRIS di sekelilingnya.
// v327 -> v328: PERMINTAAN Owner ("tidak usah kasih fil atau warna") --
// badge ikon Download QRIS dilepas kotak warna/bayangannya sama sekali,
// jadi ikon polos (abu-abu, menggelap jadi warna aksen saat hover).
// v328 -> v329: BUGFIX (dilaporkan Owner: "Tab Transaksi Hari Ini tidak
// menyuntik data diam-diam kalau ada user lain yang input, padahal Rekap
// tab Transaksi sudah"). Akar masalah: cache "Transaksi Hari Ini" (pages/
// pos.js) TIDAK PERNAH dianggap kotor oleh mutasi apa pun (beda dari
// "rekap"/"rekap_transaksi" yang sudah lama terdaftar di flag default) --
// sekali dimuat sesi ini, cache-nya SELAMANYA dianggap valid kecuali lewat
// suntik diam-diam dari aksi SESI INI SENDIRI (checkout/verifikasi booking)
// -- transaksi dari device/akun LAIN tidak pernah memicu apa pun. "pos_
// transaksi" sekarang didaftarkan di flag default konservatif (api.js),
// dan setiap suntik diam-diam diikuti tandaiHalamanBersih() supaya checkout
// MILIK SESI INI SENDIRI tetap tidak pernah memicu loading ulang -- hanya
// mutasi LAIN (termasuk dari device lain, atau aksi tidak terkait di
// browser yang sama) yang membuat render berikutnya fetch ulang. Perilaku
// sekarang SAMA PERSIS seperti Rekap tab Transaksi (keterbatasan yang sama:
// tetap bukan real-time, baru ter-refresh begitu tab ini dibuka lagi).
// v329 -> v330: FITUR Notifikasi Push "Transaksi POS Baru" (PERMINTAAN
// Owner, "kerjakan dengan teliti" -- lanjutan BUGFIX "pos_transaksi" v329,
// yang hanya menjamin tab "Transaksi Hari Ini" fetch ulang PENUH begitu
// dibuka/dipindah-balik lagi, BUKAN real-time selama tab itu SEDANG
// dilihat). Backend (pos_db.py::_tandai_lunas()) sekarang mengirim push
// "pos_transaksi_lunas" (role admin/staff, pola SAMA PERSIS booking_baru)
// setiap transaksi POS lunas (cash/QRIS manual/gateway) -- app.js merelai
// ke pages/pos.js::suntikTransaksiLunas() kalau #/pos sedang terbuka,
// menyisipkan baris itu LANGSUNG ke DOM yang sedang tampil (kalau tab
// "Transaksi Hari Ini" aktif) ATAU diam-diam ke cache saja (kalau tab
// "Kasir" yang aktif, baru tampil begitu pindah tab) -- TANPA fetch ulang
// ke server sama sekali, baik checkout milik sesi sendiri MAUPUN dari
// device/user lain. Diverifikasi end-to-end: wiring backend (spy
// push_service.kirim_ke_role, pastikan tepat 1x panggilan per checkout,
// payload benar) + injeksi DOM frontend lewat Playwright (baris baru
// tampil seketika tanpa reload/klik apa pun).
// v422 -> v423: BUGFIX Notifikasi Live Chat (PERMINTAAN Owner): (1) format
// judul notifikasi sekarang identitas pengirim saja (nama kontak atau
// nomor HP), tanpa embel-embel "Live Chat --" (routers/live_chat_baileys.py).
// (2) Akar masalah "notifikasi diklik malah membuka service-worker.js
// sebagai teks mentah di iPhone": url relatif ("#/live-chat" polos) yang
// diteruskan ke clients.openWindow()/WindowClient.navigate() diresolusi
// relatif terhadap SCRIPT service worker ini sendiri, bukan root app --
// backend sekarang SELALU mengirim url absolut ("/app/..."), DAN
// notificationclick di bawah sekarang menormalkan url APA PUN lewat
// self.registration.scope sebagai jaring pengaman kedua. (3) Notifikasi
// diklik sekarang membuka thread kontak yang bersangkutan di widget Live
// Chat mengambang (bukan cuma halaman utama) lewat parameter query
// `live_chat_nomor` yang dibaca app.js saat boot (lihat live_chat_widget.js
// ::bukaKontak()).
// v423 -> v424: PERMINTAAN Owner -- notifikasi push Live Chat "Pesan
// terkirim ... dari HP toko" tidak lagi tampil sebagai banner sistem
// (staf toko sendiri yang mengirim), lewat flag `notifikasi_sistem: false`
// opsional di payload push (push_service.py) yang dibaca listener "push"
// di bawah -- relay "suntik diam-diam" ke tab terbuka TETAP jalan seperti
// biasa, independen dari banner sistemnya.
// v424 -> v425: PERMINTAAN Owner -- entri sidebar "Live Chat" (nav.js)
// disembunyikan, widget mengambang pojok kanan bawah sudah cukup. Route
// #/live-chat sendiri TIDAK dihapus.
// v425 -> v426: PERMINTAAN Owner -- bunyi notifikasi KHUSUS (file MP3
// sendiri, frontend/app/sounds/live_chat_masuk.mp3) untuk pesan Live Chat
// customer baru MASUK, diputar lewat live_chat_widget.js::
// mainkanSuaraPesanMasuk() dipicu app.js SETIAP kali push "live_chat_masuk"
// berarah "masuk" diterima -- berbunyi selama app ini punya minimal satu
// tab/instance terbuka (TIDAK terikat ke widget/halaman Live Chat sedang
// dibuka atau tidak). KETERBATASAN PLATFORM: kalau app benar-benar tertutup
// total, Web Push API tidak punya opsi "sound" sama sekali -- hanya nada
// notifikasi default sistem HP yang berbunyi.
// v426 -> v427: BUGFIX laporan Owner -- notifikasi push Live Chat masih
// memicu nada notifikasi SISTEM walau app sedang dibuka (menimpa/membuat
// bingung suara kustom live_chat_masuk.mp3 yang baru ditambahkan).
// showNotification() untuk jenis "live_chat_masuk" sekarang dilewati kalau
// ada minimal satu tab/instance app yang terbuka (tab itu akan memutar
// suara kustomnya sendiri) -- tetap tampil normal kalau app benar-benar
// tertutup total. Push lain (booking_baru, izin_cuti, dst) tidak berubah.
// v427 -> v428: BUGFIX Scroll Jump Booking List (pages/booking.js) --
// tampilkanRows() dan jalur sukses load() dulu mengosongkan tableWrap
// (innerHTML="") sebelum memasang tabel baru, menimbulkan jeda tinggi
// kontainer menyusut yang bisa memicu browser meng-clamp scrollTop
// .content turun -- diganti bangun elemen baru dulu, pasang sekaligus
// lewat replaceChildren().
// v428 -> v429: BUGFIX Scroll Jump Rekap (pages/rekap.js, tab Daftar
// Transaksi) -- renderDenganData() dan load() dulu mengosongkan tableWrap
// (innerHTML="") sebelum tabel/ring baru siap, sama akar masalah dengan
// Booking List. Sekarang renderDenganData() bangun elemen baru dulu, pasang
// sekaligus lewat replaceChildren(); dan load() hanya menampilkan ring
// loading besar kalau tableWrap benar-benar belum berisi apa pun (tabel
// lama dipertahankan apa adanya selama ganti filter/reload, ditimpa SEKALI
// begitu data baru siap).
// v429 -> v430: BUGFIX Scroll Jump Booking List lanjutan (pages/booking.js)
// -- replaceChildren() atomic di tampilkanRows()/load() ternyata belum
// cukup: kontainer yang sebenarnya discroll BUKAN window, tapi <main
// id="content"> (overflow-y:auto). Tambah _jagaScrollSaatUbahTabel() --
// simpan scrollTop kontainer itu sebelum tabel diganti, pulihkan sesudahnya
// (synchronous) -- dipakai tampilkanRows() dan jalur sukses load(), jadi
// berlaku konsisten untuk Verifikasi/Batalkan/Reschedule/Hapus/pencarian/
// suntik diam-diam.
// v430 -> v431: BUGFIX Scroll Jump Booking List lanjutan #2 (pages/
// booking.js) -- mempertahankan scrollTop NUMERIK saja (v430) belum cukup:
// kalau baris yang hilang ada DI ATAS area yang sedang dilihat, scrollTop
// yang sama jadi menunjuk ke baris lain (konten tetap "geser" walau angka
// scrollTop-nya sendiri tidak berubah). _jagaScrollSaatUbahTabel() sekarang
// melakukan "scroll anchoring" manual berbasis id booking -- cari baris
// yang sedang di tepi atas viewport sebelum tabel diganti, lalu setelah
// tabel baru terpasang cari baris dengan id SAMA dan geser scrollTop supaya
// baris itu tetap di posisi layar yang sama; kalau baris acuan itu sendiri
// yang hilang (baru dibatalkan/dihapus), pakai tetangga terdekatnya yang
// masih ada.
// v432: perbaikan idempotensi checkout dan cache transaksi POS.
// v432 -> v433: BUGFIX (laporan Owner, POS #161/#163 macet 'menunggu'
// selamanya di gateway QRIS tanpa nomor WhatsApp) -- pos.js::
// _buatTransaksiAman() sekarang membersihkan checkout_key untuk SEMUA 422
// (gagal definitif, backend sudah menandai pos 'batal'), bukan hanya 422
// non-gateway -- selaras dengan pos_db.py yang sekarang membedakan
// ValueError/GatewayRequestError (definitif) dari kegagalan genuinely
// ambigu (409).
// v433 -> v434: RAPIKAN tampilan _opsiPemulihanCheckout() (kartu "Pulihkan
// Checkout") -- sebelumnya 2 tombol default menempel langsung di teks,
// berantakan/mepet di layar lebar. "Pulihkan Checkout" sekarang
// btn-primary full-width (pola SAMA persis btnLanjut/btnBuat di file
// yang sama), "Saya sudah memeriksa checkout sebelumnya" jadi link teks
// (.text-link-aksi, pola SAMA dipakai "Draft Baru"/"Batal") di baris
// terpisah di bawahnya.
// v434 -> v435: BUGFIX (laporan Owner: gambar QRIS -- manual MAUPUN
// payment gateway -- tampil BESAR SEKALI di laptop/tablet, HP aman) --
// akar masalah: `.book-qris-img` sendiri width:100% TANPA max-width,
// pembatas 240px cuma datang dari pembungkus `.book-qris-wrap`, tapi
// beberapa titik render (pos.js fase "bayar" non-draft x2, booking.js
// kasir mandiri, book_public.js booking publik x3) TIDAK membungkusnya
// -- jadi ikut lebar penuh container (bisa 800px+ di layar lebar).
// Dibungkus `.book-qris-wrap` di SEMUA titik, konsisten dengan pola yang
// sudah benar di fase draft POS. Diverifikasi lewat harness Playwright
// lokal: lebar gambar 868px -> 240px setelah dibungkus.
// pos.js juga: Kasir TIDAK lagi wajib isi "Uang Diterima" di pembayaran
// Cash -- dikosongkan berarti uang pas, transaksi tetap bisa
// diselesaikan (sebelumnya terblokir validasi "kurang dari total"
// karena input kosong dibaca sebagai 0).
// v435 -> v436: PERMINTAAN Owner -- QRIS Payment Gateway (dinamis Faspay
// SNAP) sekarang tampil dengan frame khas QRIS pada umumnya (header
// hitam "QRIS" + footer "Scan pakai aplikasi apapun") -- TANPA nama
// toko/Rivoir sama sekali. Helper baru MugenUI.qrisGatewayFrame() (ui.js)
// + CSS .book-qris-frame (style.css), dipakai di 5 titik render QRIS
// gateway (pos.js x2, booking.js, book_public.js x2). QRIS manual upload
// Super Admin TIDAK disentuh, tetap polos seperti sebelumnya.
// v436 -> v437: PERMINTAAN Owner (antisipasi race "customer sudah scan &
// bayar tepat sebelum Kasir klik Batalkan, notifikasi gateway belum
// sempat masuk" -- lihat BUGFIX pos_db.py::batalkan_pos()): tombol
// "Batalkan" di layar Menunggu Konfirmasi Pembayaran Payment Gateway POS
// sekarang DIKUNCI (disabled) sampai Kasir cek status ke provider dulu
// lewat tombol "Saya Sudah Bayar" (endpoint /cek-ulang) MINIMAL SEKALI --
// keterangan kecil di bawah tombol menjelaskan supaya kasir tidak
// bingung kenapa tombolnya tidak bisa diklik.
// v437 -> v438: BUGFIX (laporan Owner: popup konfirmasi bawaan browser di
// "Saya sudah memeriksa checkout sebelumnya" (kartu Pulihkan Checkout)
// terlihat kasar/tidak terpercaya -- "gentlemen.rivoirsett.com says") --
// window.confirm() diganti MugenUI.confirmModal() (modal kustom, pola
// sama dipakai seluruh app ini), pesannya juga disederhanakan.
// v438 -> v439: PERMINTAAN Owner -- pesan modal "Hapus Data Pemulihan?"
// dipersingkat lagi jadi "Pastikan transaksi sebelumnya sudah selesai."
// v439 -> v440: PERMINTAAN Owner (referensi foto kartu QRIS fisik asli) --
// frame QRIS Payment Gateway didesain ulang meniru kartu QRIS fisik:
// header wordmark "QRIS" + "GPN", NAMA TOKO (MugenBrand.get().
// nama_barbershop -- keputusan sebelumnya "tanpa nama toko" DIBATALKAN,
// Owner sekarang eksplisit minta nama toko tampil), kode QR, tagline
// "SATU QRIS UNTUK SEMUA". SENGAJA TANPA NMID/"Dicetak oleh"/"Versi
// cetak" (diminta dihilangkan, elemen cetak fisik tidak relevan untuk
// kode dinamis). Tombol "Pulihkan Checkout" (kartu Pulihkan Checkout)
// juga diubah dari tombol solid jadi link teks+ikon RefreshCcw, pola
// sama tombol "Saya sudah memeriksa..." di sebelahnya -- sekalian
// BUGFIX kecil di MugenUI.withButtonLoading(): restore sekarang pakai
// innerHTML (bukan textContent) supaya ikon tombol tidak hilang setelah
// loading selesai.
// v440 -> v441: PERMINTAAN Owner -- frame QRIS Payment Gateway TIDAK lagi
// desain ulang CSS, tapi pakai FOTO kartu QRIS fisik asli apa adanya
// (img/qris_frame_dasar.webp, dipotong dari foto referensi Owner -- area
// NMID/"A01"/"Dicetak oleh"/"Versi cetak" dihapus permanen saat pembuatan
// berkas, ditempel ulang pakai potongan background foto itu sendiri dari
// baris yang sama supaya pola titik + gradasinya tetap menyambung mulus,
// bukan kotak warna flat). Nama toko (MugenBrand.get().nama_barbershop)
// dan kode QR (dinamis Faspay) ditumpuk DI ATAS foto lewat posisi absolute
// persis di koordinat "TOKO SAHARA"/kotak barcode aslinya -- lihat
// MugenUI.qrisGatewayFrame() di ui.js + .book-qris-frame* di style.css.
// v441 -> v442: PERMINTAAN Owner (referensi baru foto QRIS BCA, "sangat
// tidak mirip" atas revisi v441) -- qris_frame_dasar.webp diganti total,
// SEKARANG salinan LANGSUNG foto referensi (bukan rekonstruksi CSS/pattern
// tile dari nol lagi, yang ternyata tidak mirip karena background aslinya
// TIDAK full pattern -- cuma di 2 zona, strip kanan + pita bawah, sisanya
// polos putih). Hanya 4 area disunting dari foto asli: nama merchant+NMID
// (ditimpa putih, latar aslinya memang putih), A01 dipindah ke slot NMID
// (Owner konfirmasi "Tampilkan A01 saja"), "Dicetak oleh"/"Versi cetak"
// dihapus (pola asli ditempel ulang dari sebelahnya), kotak QR ditimpa
// putih (cegah sliver QR asli mengintip di tepi overlay dinamis). Posisi
// %/font-size .book-qris-frame-merchant/-qr di style.css + ambang auto-
// shrink nama toko panjang di ui.js ikut disesuaikan ke tata letak baru.
// v442 -> v443: PERMINTAAN Owner -- tombol "Saya Sudah Bayar" (kartu
// Menunggu Pembayaran Gateway POS, kedua jalur: non-draft & draft) direlabel
// jadi "Konfirmasi Pembayaran". Keterangan kecil di bawah tombol ("Klik
// ... dulu untuk cek status sebelum bisa membatalkan" / "Status sudah
// dicek...") DIHAPUS total (bukan cuma diubah teksnya) -- SENGAJA TANPA
// keterangan apa pun sekarang. Logika kunci tombol "Batalkan" (disabled
// sampai status dicek ke provider minimal sekali) TIDAK berubah sama
// sekali, cuma tampilannya yang dirapikan.
// v443 -> v444: BUGFIX (laporan Owner: daftar kartu layanan di POS/
// Booking Mandiri/Booking Online terasa "macet/nge-lag" begitu digulir
// sampai mentok atas/bawah) -- .pos-service-grid & .book-service-list
// (style.css) sama-sama pakai overscroll-behavior:contain, yang MEMANG
// sengaja mencegah scroll chaining ke scroll induk begitu daftar mentok.
// Diganti ke "auto" (nilai standar) supaya scroll tetap di dalam daftar
// selama masih bisa digulir, lalu otomatis diteruskan ke scroll halaman
// induk begitu mentok -- di kedua arah, murni CSS, tanpa JS/listener
// apa pun. Diverifikasi lewat simulasi wheel-event Playwright (scrollTop
// daftar vs scrollTop induk sebelum/sesudah mentok, kedua arah).
// v444 -> v445: FITUR Koreksi Stok Rahasia (PERMINTAAN Owner) -- klik ikon
// judul halaman Produk (HANYA tampak/berfungsi untuk Owner murni, role
// 'admin', BUKAN staff Admin walau punya izin_produk_mutasi) membuka modal
// daftar produk dengan tempat edit sisa stok langsung, TANPA tercatat di
// Riwayat Mutasi sama sekali. Backend: baris produk_mutasi tipe baru
// 'koreksi_rahasia' (database.py::atur_stok_rahasia_produk()) -- ikut
// dihitung ke sisa stok (get_stok_produk/_saldo_valid/arsipkan_dan_hapus_
// mutasi_lama) tapi SELALU dikecualikan dari get_mutasi_produk_list() (jadi
// tidak muncul di GET/PDF Riwayat Mutasi) dan diblokir dari jalur Koreksi/
// Hapus Mutasi biasa. Endpoint baru PUT /api/produk/{id}/stok-rahasia
// (require_admin, BUKAN izin_produk_mutasi). Frontend: ikon judul "Produk"
// dikait-klik pakai pola SAMA PERSIS seperti ikon judul "Rekap" (class
// "page-title-icon--clickable", lihat router.js::_sinkronTopbar()) --
// ui.js::pageTitle() sendiri TIDAK diubah.
// v445 -> v446: BUGFIX pemakaian bandwidth Render (laporan Owner "bandwidth
// 700MB baru tanggal 7") -- dikonfirmasi LANGSUNG lewat log produksi:
// GET /api/live-chat/kontak terus dipanggil setiap 3 detik oleh
// pages/live_chat.js (halaman Inbox) MAUPUN live_chat_widget.js (widget
// mengambang), TANPA PERNAH berhenti walau tab/window sedang TIDAK dilihat
// (document.visibilityState != "visible") -- cuma berhenti kalau
// halaman/panel-nya sendiri ditutup. Diperbaiki DUA lapis di kedua file:
// (1) interval 3s -> 6s, (2) _pollTick() sekarang skip fetch-nya sendiri
// (timer TETAP hidup, BUKAN diberhentikan) selama tab tidak visible --
// listener visibilitychange yang SUDAH ADA di kedua file tetap memicu
// refresh instan begitu tab dilihat lagi, jadi tidak ada delay tambahan
// yang terasa saat benar-benar dipakai. TIDAK ada perubahan data/tampilan
// apa pun (daftar kontak, status dibaca, dst semua identik) -- murni
// mengurangi frekuensi fetch saat halaman ditinggal terbuka tanpa dilihat.
// v446 -> v447: REVISI lanjutan bandwidth Render (keputusan Owner, setelah
// diskusi panjang): timer setInterval polling Live Chat (sisa dari v446 di
// atas) DIHAPUS TOTAL dari pages/live_chat.js DAN live_chat_widget.js --
// bukan cuma diperlambat lagi. Alasan: pesan masuk/keluar SUDAH SEPENUHNYA
// real-time lewat push "live_chat_masuk" yang sudah ada (dua arah, lihat
// live_chat_baileys.py), jadi timer itu sebetulnya cuma jaring pengaman
// untuk status "sudah dibaca di WA asli" + fallback kalau push gagal --
// nilainya kecil dibanding biaya bandwidth-nya. Jaring pengaman itu
// SEKARANG dipicu push "booking_baru" yang SUDAH ADA (app.js memanggil
// MugenLiveChatWidget.refreshKontakSaatBookingBaru()/PageLiveChat yang
// sama, HANYA kalau widget/halaman Live Chat sedang terbuka) -- Owner
// menilai booking online baru biasanya diikuti pesan WA customer juga.
// Hasilnya: TIDAK ADA LAGI trafik jaringan berkala apa pun dari Live Chat
// selama tidak ada aktivitas (booking baru ATAU pesan baru) -- sesuai
// permintaan "saat render tidur tidak ada lagi polling, walaupun aplikasi
// terbuka".
// v447 -> v448: REVISI TEGAS lanjutan (Owner: "walaupun ada aktivitas
// pindah halaman/menu, itu jangan ada polling -- polling itu HANYA kalau
// ada booking online masuk"). Ternyata widget Live Chat (live_chat_
// widget.js) MASIH fetch /api/live-chat/kontak setiap kali pindah menu
// lewat router.js (fungsi refreshBadge(), dipanggil app-wide di setiap
// navigasi, TIDAK terkait aktivitas chat/booking sama sekali) -- dihapus
// total. refreshBadge() SEKARANG murni mengatur tampil/sembunyi widget,
// TIDAK fetch jaringan lagi. Fetch data HANYA tersisa di 4 titik yang
// disengaja: (1) SATU KALI saat boot/login (init()), (2) sekali tiap
// widget dibentangkan, (3) push "live_chat_masuk" (pesan baru -- bukan
// "polling", ini pesan yang memang baru terjadi), (4) push "booking_baru"
// (jaring pengaman yang disengaja). Pindah menu/halaman berkali-kali,
// baik widget terbuka maupun tertutup, TIDAK memicu jaringan apa pun lagi.
// v448 -> v449: pola yang SAMA diterapkan ke badge Booking (booking_notif.js,
// PERMINTAAN Owner: "badge booking perbarui kalau ada booking baru saja") --
// router.js TIDAK LAGI memanggil MugenBookingNotif.refreshNow() di setiap
// pindah menu, DAN booking_notif.js TIDAK LAGI mendaftarkan listener
// visibilitychange (tab kembali terlihat juga tidak lagi fetch). Badge
// Booking sekarang HANYA diperbarui: sekali saat boot/login, push
// "booking_baru" (real-time), dan setelah admin sendiri Verifikasi/
// Batalkan booking (aksi sendiri, bukan "polling").
// v449 -> v450: BUGFIX (laporan Owner: badge+suara booking baru muncul
// normal, TAPI baris baru TIDAK muncul di tabel Booking List kalau
// halaman ditinggal beberapa menit tanpa disentuh -- harus pindah menu
// dulu baru kelihatan). Root cause: pola SAMA PERSIS bug lama Live Chat
// (PWA/iOS membekukan JavaScript halaman begitu tidak di depan mata) --
// listener "message" app.js yang memicu PageBooking.refreshDiamDiam()
// saat push "booking_baru" tiba tidak sempat berjalan karena halaman
// sedang dibekukan. pages/live_chat.js SUDAH punya penangkal (listener
// visibilitychange, menyegarkan diam-diam begitu halaman terlihat lagi)
// -- pages/booking.js BELUM pernah punya penangkal serupa sampai sekarang.
// Ditambahkan listener yang SAMA PERSIS: menyegarkan diam-diam begitu
// halaman Booking terlihat lagi (HANYA kalau menu Booking aktif & salah
// satu tab booking sedang terbuka).
// v450 -> v452: diagnostik sementara (log console di app.js/pages/
// booking.js/service-worker.js) sempat ditambahkan untuk melacak laporan
// Owner "badge+baris Booking List tidak ter-update dari push booking_baru
// walau suara muncul". AKAR MASALAH KETEMU (lihat v453 di bawah) -- log
// diagnostik itu sudah dihapus lagi, relay SW->halaman terbukti baik-baik
// saja sepanjang investigasi.
// v452 -> v453: akar masalah di atas BUKAN di kode relay sama sekali --
// dikonfirmasi lewat database produksi (push_subscriptions) & log Render:
// (1) akun admin/staff yang diuji belum pernah mengaktifkan subscription
// push sama sekali (opt-in, lihat push_notif.js), dan (2) setelah
// diaktifkan, push ke endpoint notify.windows.com (WNS, dipakai Edge/
// Windows) SELALU ditolak 400 Bad Request -- lihat BUGFIX ttl eksplisit
// di backend push_service.py. "Suara" yang terdengar Owner selama ini
// adalah reminder LOKAL booking_notif.js (bunyi ulang tiap 60 detik dari
// booking lama yang belum diverifikasi), tidak berhubungan dengan push
// yang gagal terkirim itu sama sekali.
// v453 -> v454: BUGFIX LANJUTAN (laporan Owner: setelah fix v453 live,
// baris booking baru sudah muncul, TAPI badge sidebar cuma muncul SEKALI
// lalu hilang lagi begitu pindah menu, padahal booking itu masih belum
// diverifikasi): router.js::shell() membuat ULANG elemen badge dari nol
// (selalu tersembunyi) di SETIAP navigasi, dan booking_notif.js SENGAJA
// tidak fetch ulang saat navigasi biasa (aturan "ZERO polling" Owner).
// Diperbaiki TANPA fetch jaringan baru: booking_notif.js::
// terapkanBadgeDariCache() menerapkan ulang angka terakhir yang sudah
// diketahui ke badge baru itu, dipanggil router.js::shell() tiap
// navigasi -- pola sama seperti MugenBrand.applyToDom() di situ.
// v454 -> v455: PERMINTAAN Owner ("hilangkan loading penuh Booking
// List", dengan syarat: tetap fetch server, push lintas-device utk
// Verifikasi/Batalkan/Reschedule juga -- bukan cuma booking_baru,
// backend validasi konflik, stale-while-revalidate). Relay push di
// listener "push" bawah ini TIDAK berubah sama sekali (sudah generik,
// meneruskan `jenis` apa pun apa adanya) -- jenis baru "booking_berubah"
// (lihat booking_db.py) otomatis ikut terelai tanpa perlu kode baru di
// sini. Perubahan sesungguhnya ada di app.js (reaksi jenis baru ini) dan
// pages/booking.js (cache _cacheBookingList level-aplikasi + stale-
// while-revalidate utk tab Booking List).
// v455 -> v456: TAMBAHAN WAJIB Owner (perlindungan urutan mutasi & push):
// (1) lock _kunci_booking diuji lagi dengan 2 skenario deterministik
// (reschedule->batalkan tetap konsisten, batalkan->reschedule ditolak
// tanpa mengubah jadwal) -- tidak ada perubahan kode relay di sini.
// (2) FITUR Anti Stale-Push: kolom baru `versi` di bookings (lihat
// booking_versi_migrasi.py), dinaikkan booking_db.py setiap mutasi nyata
// -- pages/booking.js::_perbaruiSemuaCacheBookingList() sekarang menolak
// push "booking_baru"/"booking_berubah" yang tiba TIDAK berurutan
// (versi lebih kecil/sama dari yang sudah di cache, ATAU payload tanpa
// versi yang bisa dipercaya) supaya tidak pernah menimpa data yang
// sudah lebih baru.
// v456 -> v457: FITUR BARU (PERMINTAAN Owner): link "Syarat & Ketentuan
// Booking Online" di fase Pembayaran (book_public.js), isi teksnya
// diatur Owner lewat tab Website Content (booking.js) -- field baru
// `syarat_ketentuan_booking` (website_content.py/routers/website.py,
// tabel settings key-value yang sudah ada, tanpa migrasi baru). Klik
// link -> kartu modal (MugenUI.infoModal(), sudah ada) menampilkan isinya.
// v457 -> v458: teks link + judul modal fitur ini diterjemahkan ke
// Bahasa Inggris (PERMINTAAN Owner) -- menyesuaikan sisa halaman
// book_public.js yang memang berbahasa Inggris. Isi Syarat & Ketentuan
// sendiri (textarea Website Content) tetap bebas diisi Owner.
// v458 -> v459: BUGFIX (laporan Owner): tombol "Lanjut ke Pembayaran"
// di fase Checkout Summary masih Bahasa Indonesia, padahal sisa fase
// wizard sudah Inggris -- diganti "Continue to Payment".
// v459 -> v460: REDESIGN (PERMINTAAN Owner) kartu Payment Method --
// tiap opsi sekarang ikon badge + judul + deskripsi singkat (Inggris)
// + indikator radio BULAT (ganti border-highlight polos), TANPA
// pengelompokan "online"/"di toko" (opsiMetode() tetap flat seperti
// semula). Checkbox Choose Service juga diganti bulat penuh (konsisten
// dengan radio Payment Method baru).
// v460 -> v461: BUGFIX (laporan Owner): ikon kartu Payment Method tidak
// muncul (MugenIcons.* sengaja tanpa width/height bawaan, beda dari
// IKON_*_SVG lokal lain yang dipakai .book-dlx-icon-badge) -- tambah
// aturan ukuran svg scoped ke .book-metode-btn. Label default "Cash
// (Bayar di Toko)" juga disingkat jadi "Cash" saja (deskripsi "Pay
// directly at the barbershop" sudah menjelaskan maksudnya).
// v461 -> v462: PERMINTAAN Owner: kartu Booking Summary & Booking
// Berhasil (.book-appt-card/.book-appt-total-box/.book-info-box/
// .book-appt-ref-chip) dikembalikan jadi PUTIH (var(--bg-card)), bukan
// lagi kartu gelap "Dark Luxury" -- badge ikon kotak (.book-dlx-icon-badge)
// SENGAJA tetap gelap, kontras bagus di atas kartu putih.
// v462 -> v463: PERMINTAAN Owner: kartu Booking Summary & Booking Berhasil
// (.book-appt-card/.book-appt-total-box) dihilangkan total (background/
// border/shadow dihapus) -- isinya langsung di atas background halaman,
// dipisah garis tipis antar bagian. Badge ikon kotak (.book-dlx-icon-badge)
// ikut dihapus kotaknya, tinggal bentuk ikonnya saja (warna var(--accent)).
// Icon Layanan TETAP gunting (tidak diganti clipper/razor).
// v474 -> v475: BUGFIX (laporan Owner: tombol Upload ke Rekap tetap
// tercentang/non-klik walau sudah ada transaksi baru setelah upload) --
// tiga commit SEBELUMNYA (pos.js: fix timer overdue & fix ikon "Sudah
// diupload", booking_notif.js: fallback badge Booking) LUPA menaikkan
// angka ini, jadi browser yang sudah pernah membuka app ini terus
// menyajikan byte LAMA dari Cache Storage untuk kedua file itu walau
// server sudah menyajikan kode yang sudah diperbaiki di URL (?v=474)
// yang sama persis -- persis gejala yang catatan panjang di atas sudah
// peringatkan. TIDAK ada perubahan file APP_SHELL lain di revisi ini.
// v475 -> v476: REVISI karakter nada notifikasi Live Chat (PERMINTAAN
// Owner) -- live_chat_widget.js::_bangunDanMainkanNada() diganti dari
// nada tunggal jadi dua-nada+harmonik orisinal (lihat catatan panjang di
// file itu).
// v476 -> v477: BUGFIX (laporan Owner: tab "Riwayat Absensi Saya" tidak
// otomatis menambah baris baru & ring "Sisa Limit Bulan Ini" tidak ikut
// update setelah Barber Check In/Check Out) -- absensi.js::checkIn()/
// lakukanAksi() SEBELUMNYA hanya memanggil load() (refresh tab "Absensi"
// sendiri), loadHistory()/loadLimitSaya() cuma dipanggil SEKALI saat
// halaman pertama dibuka -- sekarang dipanggil ulang juga di sini.
// v477 -> v478: REVISI UI/UX menu Kasbon (Owner/Admin, PERMINTAAN Owner)
// -- pages/kasbon.js::renderAdminView() dirombak: dibungkus tab ("Daftar
// Kasbon"), kartu "Bayar Kasbon"/"Riwayat Pembayaran"/"Filter" dihapus,
// digabung jadi satu modal "Riwayat" per baris (riwayat pembayaran
// SEKARANG bisa diedit -- lihat kasbon_db.py::edit_pembayaran_kasbon()
// BARU di backend). Tombol Edit/Hapus kasbon pindah ke dalam modal itu.
// v478 -> v479: PERMINTAAN Owner -- logo yang diupload di tab Branding
// (Setting) TIDAK lagi ditampilkan di halaman booking publik (#/book) --
// pages/book_public.js: hero & header wizard (dulu identitas.logo_url).
// v479 -> v480: PERMINTAAN Owner -- logo tenant dihapus dari kop surat
// SEMUA laporan PDF (laporan_pdf.py::_header_footer_factory(), nama
// toko/judul/periode rata kiri mengisi ruang bekas logo). Nama tenant di
// sidebar JUGA dihapus (nav.js), logo sidebar diperbesar (style.css
// ".brand-logo"/".sidebar.collapsed .brand-logo") mengisi kotak brand.
// v480 -> v481: PERMINTAAN Owner -- nama toko (.brand-name) dihapus dari
// kartu Login/Register/Lupa Password/Reset Password/Verifikasi Email/
// Subscription Blocked, logo (.login-logo) diperbesar 56px->120px. Tenant
// yang belum upload logo sendiri sekarang jatuh ke logo bawaan Rivoir
// (brand.js::LOGO_FALLBACK_RIVOIR, "../icons/icon-512.png") -- berlaku di
// SEMUA ".brand-logo" (termasuk sidebar), bukan dibiarkan kosong lagi.
// v481 -> v482: PERMINTAAN Owner -- format upload Logo (Setting > Branding)
// dibatasi HANYA PNG (pages/pengaturan.js, accept="image/png" + pesan
// error) supaya tidak ada background solid (JPG/WEBP tidak transparan) --
// backend (pengaturan_identitas.py::EXT_KE_CONTENT_TYPE) yang menegakkan.
// v482 -> v483: PERMINTAAN Owner ("logo masih kecil, banyak bagian
// kosong") -- ".brand-logo"/".login-logo" (style.css) sebelumnya kotak
// PERSEGI (width=height tetap), logo lebar (mis. "Nama Toko" + ikon)
// disusutkan object-fit:contain menyisakan spasi kosong atas-bawah.
// Diganti max-width/max-height (width/height:auto) -- logo sekarang
// mengikuti rasio aspek aslinya, tidak ada lagi spasi kosong buatan.
// v483 -> v484: PERMINTAAN Owner -- Interval Slot (Setting > Booking,
// pages/booking.js) jadi dropdown 30/60 menit saja (bukan input bebas),
// Durasi Layanan (Setting > Layanan, pages/pengaturan.js) jadi dropdown
// kelipatan interval tersebut (maks 240 menit/4 jam) -- mencegah durasi
// "ganjil" (mis. 35/45 menit) yang menyisakan sisa waktu antar-booking
// tidak bisa ditawarkan sebagai slot berikutnya.
// v484 -> v485: FITUR Kru (OB) -- akun Kru (role=staff + Role custom
// ber-izin_pekerjaan_lihat, dikaitkan ke barber jabatan='kru'), dashboard
// & menu "Pekerjaan" (checklist harian, riwayat, laporan aktivitas),
// jam kerja per-Kru (Setting > Karyawan), absensi self-service dipakai
// bersama Barber. Fitur "Absen Mandiri" (non-login) DIHAPUS TOTAL.
// v485 -> v486: HOTFIX laporan Owner pasca-deploy Kru (OB) -- sidebar
// (nav.js) sempat menampilkan SEMUA menu (termasuk yang tidak dipunyai
// Role staff ini) selama beberapa detik sebelum menghilang (hasSync()
// fail-open di render PERTAMA, sekarang re-render otomatis begitu cache
// izin terisi, tidak lagi menunggu navigasi berikutnya); label footer
// sidebar akun Kru (staff+barber_id) SEBELUMNYA ikut tertulis "Admin"
// (menyesatkan), sekarang "Kru".
// v486 -> v487: PERMINTAAN Owner -- Kru boleh Check In SATU JAM lebih awal
// dari jadwal kerjanya (hardcode, tanpa setting UI); tab "Laporan
// Aktivitas" DIHAPUS TOTAL (bukan disembunyikan); kartu "Rincian Uang
// Harian" TIDAK PERNAH muncul untuk Kru (tetap untuk Barber); label menu
// sidebar "Pekerjaan" diganti "Operasional Kru" (hash/izin tidak berubah).
// v487 -> v488: REVISI PERMINTAAN Owner -- Kru TIDAK LAGI dibatasi jendela
// waktu Check In/Out sama sekali (toleransi 1 jam v487 di atas DIHAPUS,
// diganti "boleh jam berapa saja"); kartu "Sisa Limit Bulan Ini" DIHAPUS
// TOTAL untuk Kru (bukan disembunyikan, limit/kuota bulanan tidak berlaku
// untuk Kru); Riwayat Absensi Kru tetap dapat keterangan "Terlambat/Pulang
// lebih awal X menit" mengikuti jam kerja PRIBADI Kru (backend-only,
// attendance_db.py, tidak butuh bump versi sendiri).
// v488 -> v489: PERMINTAAN Owner -- jenis pekerjaan "Berkala" (checklist
// Pekerjaan Kru dicentang ULANG tiap interval tertentu dalam satu hari,
// mis. tiap 2 jam), di samping "Satu Kali Sehari" yang sudah ada. Batas
// jam periode berkala mengikuti jam kerja PRIBADI Kru yang ditugaskan.
// Form Kelola Pekerjaan dapat pilihan jenis + jadwal; tabel aksinya diganti
// menu "⋮" (pola sama seperti Daftar Produk); Checklist Hari Ini & Riwayat
// menampilkan status 4 nilai (Bisa Dikerjakan/Belum Waktunya/Selesai/
// Terlewat) per periode.
// v489 -> v490: REVISI PERMINTAAN Owner -- tab "Checklist Hari Ini" tidak
// lagi menampilkan SETIAP periode pekerjaan berkala sebagai baris terpisah
// -- dikelompokkan jadi SATU kartu per pekerjaan (satu checkbox utk periode
// aktif/berikutnya, ringkasan jumlah periode terlewat, tombol "Lihat
// detail" utk membuka daftar semua periode). Backend/data periode TIDAK
// berubah sama sekali (murni tampilan) -- pekerjaan "Satu Kali Sehari"
// tetap baris sederhana seperti sebelumnya, di bagian bawah.
// v490 -> v491: REDESAIN UI Checklist & Riwayat Pekerjaan (permintaan Owner)
// -- Checklist Kru: header ringkas (tanggal + progress bar), pekerjaan
// berkala jadi kartu accordion (helper baru MugenUI.accordionCard() di
// ui.js, bukan tombol "Lihat detail" lagi), pekerjaan satu_kali jadi grid
// 2 kolom kartu kecil. Pantauan Owner/Admin "Checklist Hari Ini Semua Kru"
// ikut dirombak pakai helper kartu yang sama. Riwayat Pekerjaan (Kru/
// Owner/Admin) dirombak dari tabel panjang jadi kartu dikelompokkan per
// tanggal -> per kru (accordion). SEMUA logika jadwal/status/mekanisme
// checklist/riwayat/hak akses TIDAK berubah -- murni tampilan (CSS baru
// blok ".jk-*" di style.css, helper baru di ui.js, render ulang di
// pekerjaan.js).
// v491 -> v492: REVISI PERMINTAAN Owner -- checkbox periode aktif kartu
// berkala DIHAPUS dari header (yang selalu terlihat saat kartu tertutup),
// Kru WAJIB buka kartu (tap header) dulu utk menandai periode selesai --
// checkbox-nya sekarang ada DI DALAM baris periode "bisa_dikerjakan" itu
// sendiri. Murni tampilan (pekerjaan.js), mekanisme checklist tidak
// berubah.
// v492 -> v493: REDESIGN Dashboard Kru + penamaan kategori "Pekerjaan
// Terjadwal"/"Pekerjaan Insidental" (PERMINTAAN Owner, ganti nama
// "Pekerjaan Berulang"/"Pekerjaan Tidak Berulang" -- HANYA label tampilan,
// field/enum/API TIDAK berubah) -- dashboard_kru.js dirombak total (header
// sapaan+nama+tanggal, kartu Absensi, kartu Progress Pekerjaan, bagian
// Pekerjaan Terjadwal/Insidental ringkas, TANPA riwayat/grafik/keuangan).
// Label "Terlewat" -> "Terlambat" konsisten di Checklist/Riwayat/Dashboard.
// Ikon baru MugenIcons.user (icons.js). Backend HANYA tambah field
// nama_barber di GET /api/attendance/today (routers/attendance.py) --
// logika/skema/mekanisme lain TIDAK disentuh.
// v493 -> v494: FITUR BARU Reply WhatsApp (kutipan pesan, dua arah) pada
// Widget Live Chat mengambang SAJA (PERMINTAAN Owner -- pages/live_chat.js
// TIDAK ikut diubah) -- tombol reply hover/tap per bubble, bar "Membalas:
// ..." di atas kotak ketik, kutipan DI DALAM bubble (live resolve kalau
// pesan asli masih di jendela yang sama, fallback snapshot beku kalau
// tidak -- TIDAK ada fetch tambahan). Sekalian: keterangan "Foto sudah
// dihapus otomatis" menggantikan thumbnail gambar yang sudah di-soft-
// delete oleh retensi harian (SEBELUMNYA hard-delete seluruh baris).
// Ikon baru MugenIcons.reply (icons.js), CSS baru .live-chat-bubble-quote/
// -reply-btn/.rfc-reply-preview* (style.css). Backend: live_chat_db.py/
// live_chat_baileys_db.py/postgres_schema.py/baileys_client.py/routers/
// live_chat*.py/baileys-service/index.js -- field/endpoint BARU murni
// tambahan (opsional, default None/null), TIDAK mengubah mekanisme pesan
// biasa/notifikasi/unread badge/webhook/polling yang sudah ada.
const ASSET_VERSION = "729";
const CACHE_NAME = "mugen-hair-shell-v" + ASSET_VERSION;

// Path navigasi ("/", "/index.html") SENGAJA TIDAK diberi query ?v= --
// permintaan navigasi browser yang SEBENARNYA (buka/reload halaman) selalu
// ke URL polos tanpa query itu, jadi kunci cache-nya harus cocok persis
// supaya fallback offline (lihat event "fetch" di bawah) bisa menemukannya.
// Aset lain (JS/CSS/PDF.js) dapat query ?v= yang SAMA persis dengan yang
// dipakai index.html, supaya kunci cache Service Worker cocok dengan URL
// yang benar-benar diminta halaman.
// vendor/pdfjs/*: TIDAK diberi query ?v= -- pdfjs_boot.js meng-import
// keduanya lewat path absolut TANPA query (import statement statis + nilai
// literal workerSrc, lihat file itu, sengaja "TIDAK dimodifikasi" karena
// build resmi pdfjs-dist apa adanya) -- kalau kedua entri ini dikasih query
// di sini tapi TIDAK di pdfjs_boot.js, kuncinya tidak akan pernah cocok
// dengan permintaan sungguhan (selalu network, bukan cache -- tidak fatal,
// tapi menghilangkan manfaat offline-nya).
// FONDASI Multi-Tenant Phase 5 (Landing Page SaaS): file ini (dan seluruh
// APP_SHELL di bawah) sekarang HIDUP di /app/ (Landing Page publik BARU
// dipasang terpisah di root "/", lihat frontend/index.html + frontend/
// service-worker.js) -- Service Worker ini didaftarkan dari app.js dengan
// path relatif "service-worker.js" (TIDAK diubah), yang otomatis memberi
// scope default "/app/" (scope = folder tempat file SW berada) TANPA perlu
// opsi `scope` eksplisit. SELURUH path di bawah karena itu diberi awalan
// "/app/" -- KECUALI /icons/* (tetap satu folder bersama di root, dipakai
// Landing Page maupun App yang sama).
const _APP_SHELL_TANPA_VERSI = [
  "/app/", "/app/index.html", "/app/manifest.json",
  "/app/vendor/pdfjs/pdf.min.js", "/app/vendor/pdfjs/pdf.worker.min.js",
];
const _APP_SHELL_BER_VERSI = [
  "/app/config.js",
  "/app/css/style.css",
  "/app/js/pdfjs_boot.js",
  "/app/js/state.js",
  "/app/js/theme.js",
  "/app/js/api.js",
  "/app/js/ui.js",
  "/app/js/icons.js",
  "/app/js/pdf_preview.js",
  "/app/js/brand.js",
  "/app/js/subscription.js",
  "/app/js/menu_access.js",
  "/app/js/nav.js",
  "/app/js/booking_notif.js",
  "/app/js/izin_notif.js",
  // FITUR BARU Persistent Floating Live Chat: file baru non-lazy, harus
  // terdaftar di sini juga (lihat catatan v70->v71 di dekat
  // booking_notif.js -- semua modul app-wide sejak boot wajib masuk
  // APP_SHELL, lazy ATAU tidak).
  "/app/js/live_chat_cache.js",
  "/app/js/live_chat_widget.js",
  "/app/js/push_notif.js",
  "/app/js/desktop_bounce.js",
  "/app/js/desktop_stream.js",
  "/app/js/rekap_faspay.js",
  "/app/js/native_app.js",
  "/app/js/page_loader.js",
  "/app/js/router.js",
  "/app/js/app.js",
  "/app/js/pages/login.js",
  "/app/js/pages/register.js",
  "/app/js/pages/lupa_password.js",
  "/app/js/pages/reset_password.js",
  "/app/js/pages/verify_email.js",
  "/app/js/pages/dashboard_owner.js",
  "/app/js/pages/dashboard_barber.js",
  "/app/js/pages/dashboard_kru.js",
  "/app/js/pages/input_data.js",
  "/app/js/pages/rekap.js",
  "/app/js/pages/pemasukan.js",
  "/app/js/pages/kas_pengeluaran.js",
  "/app/js/pages/slip_gaji.js",
  "/app/js/pages/kasbon.js",
  "/app/js/pages/komisi.js",
  "/app/js/pages/reimburse.js",
  "/app/js/pages/izin_cuti.js",
  "/app/js/pages/absensi.js",
  "/app/js/pages/pekerjaan.js",
  "/app/js/pages/pengaturan.js",
  "/app/js/pages/billing.js",
  // FITUR Notifikasi H-7 & Perpanjangan Cepat: alur checkout dipakai
  // BERSAMA pages/billing.js & pages/perpanjangan.js -- file baru, harus
  // terdaftar di sini juga (lihat catatan page_loader.js soal file
  // lazy-load tetap wajib masuk APP_SHELL).
  "/app/js/billing_checkout_shared.js",
  "/app/js/pages/perpanjangan.js",
  "/app/js/pages/produk.js",
  "/app/js/pages/booking.js",
  // FITUR BARU Point of Sale (Kasir walk-in): file baru, harus terdaftar
  // di sini juga (lihat catatan page_loader.js soal file lazy-load tetap
  // wajib masuk APP_SHELL).
  "/app/js/pages/pos.js",
  // REVISI (feedback Owner): tab WhatsApp di Setting dipindah jadi menu
  // sidebar sendiri -- file baru, harus terdaftar di sini juga (lihat
  // catatan page_loader.js soal file lazy-load tetap wajib masuk APP_SHELL).
  "/app/js/pages/whatsapp.js",
  "/app/js/pages/book_public.js",
  "/app/js/pages/settlement_faspay.js",
  "/app/js/pages/superadmin.js",
  // FITUR Program Afiliasi Sales/Marketing: Portal Sales (role 'sales'),
  // file baru -- harus terdaftar di sini juga (lihat catatan page_loader.js
  // soal file lazy-load tetap wajib masuk APP_SHELL).
  "/app/js/pages/sales_portal.js",
  // FITUR BARU Live Chat (Inbox WhatsApp customer): file baru, harus
  // terdaftar di sini juga (lihat catatan page_loader.js soal file
  // lazy-load tetap wajib masuk APP_SHELL).
  "/app/js/pages/live_chat.js",
  "/app/js/pages/subscription_blocked.js",
  "/app/js/pages/tenant_not_found.js",
  "/app/js/tenant_guard.js",
  // Fitur multi-bank VA: logo bank resmi (BCA/BNI/BRI/Mandiri) untuk grid
  // pilihan bank booking/billing -- lihat ui.js::bankLogoBadge().
  "/app/img/banks/bca.png",
  "/app/img/banks/bni.png",
  "/app/img/banks/bri.png",
  "/app/img/banks/mandiri.png",
  // QRIS Payment Gateway: foto kartu QRIS fisik asli (NMID/Dicetak oleh/Versi
  // cetak sudah dihapus permanen) sebagai dasar MugenUI.qrisGatewayFrame().
  "/app/img/qris_frame_dasar.webp",
];
const APP_SHELL = [
  ..._APP_SHELL_TANPA_VERSI,
  ..._APP_SHELL_BER_VERSI.map((p) => `${p}?v=${ASSET_VERSION}`),
  // TAHAP 13: ikon PWA -- TIDAK diberi query ?v= (jarang berubah, dan
  // manifest.json/index.html <link> merujuknya TANPA query juga).
  "/icons/favicon.ico",
  "/icons/icon-72.png",
  "/icons/icon-96.png",
  "/icons/icon-128.png",
  "/icons/icon-144.png",
  "/icons/icon-152.png",
  "/icons/icon-192.png",
  "/icons/icon-384.png",
  "/icons/icon-512.png",
  "/icons/logo-rivoir.png",
  "/icons/icon-maskable-192.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL.map((url) =>
          // {cache:"reload"} MEMAKSA fetch ini bypass HTTP cache browser
          // sepenuhnya (selalu network sungguhan) -- lihat catatan #2 di
          // changelog v56->v57 atas kenapa cache.addAll() polos tidak cukup.
          fetch(url, { cache: "reload" }).then((response) => {
            if (!response.ok) throw new Error(`Precache gagal untuk ${url}: HTTP ${response.status}`);
            return cache.put(url, response);
          })
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // JANGAN cache request ke API — data bisnis harus selalu fresh dari server,
  // tidak boleh ada risiko menampilkan angka lama/salah dari cache.
  if (url.pathname.startsWith("/api/")) {
    return; // biarkan lewat langsung ke network, tidak disentuh service worker
  }

  // Navigasi (buka halaman/reload) -- NETWORK-FIRST, fallback ke cache
  // index.html HANYA saat offline/network gagal. Lihat catatan #3 di
  // changelog v56->v57 atas kenapa ini WAJIB diubah dari cache-first.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match("/app/index.html"))
    );
    return;
  }

  // Aset lain (JS/CSS/PDF.js/ikon, termasuk yang membawa query ?v=...) --
  // cache-first seperti sebelumnya, aman karena URL-nya sendiri sudah unik
  // per versi (lihat APP_SHELL di atas) dan CACHE_NAME baru otomatis
  // membuat bucket cache baru saat Service Worker versi baru aktif.
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});

// FITUR Notifikasi Push (Web Push/VAPID, termasuk iPhone lewat PWA "Add to
// Home Screen" sejak iOS 16.4): payload dikirim backend (push_service.py)
// sebagai JSON {title, body, url, jenis?} -- lihat push_notif.js utk alur
// subscribe. Event ini menampilkan notifikasi sistem SEPERTI SEBELUMNYA,
// DAN (BARU) merelai payload itu lewat postMessage ke setiap tab app yang
// SEDANG TERBUKA -- supaya app.js bisa auto-refresh badge/daftar booking
// SEKETIKA push diterima, TANPA perlu Admin membuka notifikasi sistemnya
// dulu. Murni reaksi atas push yang memang sudah dikirim backend (event-
// driven), TIDAK menambah polling/timer jaringan apa pun -- lihat
// app.js::addEventListener("message", ...) utk sisi penerimanya.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = {};
  }
  const title = data.title || "Rivoir";
  // PERMINTAAN Owner (notifikasi "Pesan terkirim ... dari HP toko" tidak
  // perlu tampil -- staf toko sendiri yang mengirim): push_service.py bisa
  // mengirim `notifikasi_sistem: false` untuk melewati showNotification()
  // SAJA -- relay "suntik diam-diam" ke tab yang terbuka (di bawah) TETAP
  // jalan tanpa syarat, dua hal ini sengaja independen walau lewat push
  // yang sama. Default true (tidak ada field ini) -- semua push lain
  // (booking_baru, izin_cuti, dst) TIDAK berubah perilakunya.
  const tampilkanNotifikasiFlag = data.notifikasi_sistem !== false;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      // BUGFIX (laporan Owner: app sedang dibuka tapi yang bunyi malah nada
      // notifikasi SISTEM, bukan suara kustom Live Chat): showNotification()
      // SELALU memicu nada default OS (Web Push API tidak punya opsi suara
      // custom sama sekali) -- kalau minimal SATU tab/instance app sedang
      // terbuka, tab itu AKAN menerima relay postMessage di bawah dan BISA
      // memutar suara kustomnya sendiri lewat JS (lihat live_chat_widget.js::
      // mainkanSuaraPesanMasuk()), jadi notifikasi sistem jadi REDUNDAN --
      // dua suara sekaligus, yang sistem lebih dominan/membingungkan. KHUSUS
      // jenis "live_chat_masuk": lewati showNotification() kalau ada client
      // terbuka (biar suara kustom yang terdengar), TETAP tampilkan kalau
      // app benar-benar tertutup total (satu-satunya cara memberi tahu).
      // Push LAIN (booking_baru, izin_cuti, dst) TIDAK diubah -- tetap
      // selalu tampil system notif, tidak punya suara kustom pengganti.
      const tampilkanNotifikasi = tampilkanNotifikasiFlag
        && !(data.jenis === "live_chat_masuk" && clientList.length > 0);
      const tugas = [];
      if (tampilkanNotifikasi) {
        tugas.push(self.registration.showNotification(title, {
          body: data.body || "",
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          // Getar tetap terasa walau nada dering notifikasi perangkat
          // dimatikan/silent (opsi `vibrate` DIPISAH total dari volume/nada
          // dering sistem) -- pola pendek-jeda-panjang supaya terasa beda
          // dari getar notifikasi app lain. HANYA berlaku Android/Chrome;
          // iOS Safari mengabaikan opsi ini sepenuhnya dan selalu ikut
          // pengaturan getar/silent SISTEM (di luar kendali Web Push API,
          // tidak ada workaround dari sisi web).
          vibrate: [200, 100, 200],
          data: { url: data.url || "/app/" },
        }));
      }
      for (const client of clientList) {
        // PERMINTAAN Owner (suntik diam-diam ke List Booking): `data.data`
        // opsional -- baris booking lengkap (lihat push_service.py/
        // booking_db.py), diteruskan apa adanya ke app.js supaya bisa
        // disuntik langsung ke tabel/kartu TANPA fetch ulang. `|| null`
        // menjaga payload lama (tanpa field ini) tetap aman diproses.
        client.postMessage({ type: "push-notifikasi", jenis: data.jenis || null, url: data.url || "/app/", data: data.data || null, event_id: data.event_id || null });
      }
      return Promise.all(tugas);
    })
  );
});

// Klik notifikasi -- fokuskan tab PWA yang sudah terbuka kalau ada
// (hindari membuka tab baru berulang tiap kali notifikasi diklik), else
// buka tab baru ke url dari payload push di atas.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || "/app/";
  // BUGFIX (laporan Owner: notifikasi Live Chat diklik dari layar kunci/pusat
  // notifikasi iPhone malah membuka service-worker.js sebagai teks mentah):
  // `client.navigate()`/`clients.openWindow()` meresolusi URL RELATIF
  // terhadap lokasi SCRIPT service worker ini sendiri (mis. "/app/service-
  // worker.js"), BUKAN terhadap root app -- payload lama sempat mengirim
  // url berupa fragment polos ("#/live-chat") yang akhirnya menempel ke
  // "/app/service-worker.js#/live-chat". Resolusi eksplisit lewat scope
  // registrasi ("/app/") di sini membuatnya aman dari sumber payload mana
  // pun, bukan cuma payload yang sudah diperbaiki di backend.
  const url = new URL(rawUrl, self.registration.scope).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
