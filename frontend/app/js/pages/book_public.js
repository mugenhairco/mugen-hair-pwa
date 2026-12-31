// pages/book_public.js — Halaman PUBLIK "/book" (hash #/book), TANPA LOGIN.
// Dirender LANGSUNG ke #app (bukan lewat MugenRouter.shell()) -- tidak ada
// sidebar/menu, karena ini bukan bagian dari aplikasi internal.
//
// REVISI STRUKTUR WEBSITE CONTENT: halaman ini SEKARANG mengikuti urutan
// section tetap Hero / About / Gallery / Visit Us / Opening Hours / Book
// Appointment / Connect With Us / Footer, dikonsumsi dari /api/website/content (SATU-SATUNYA sumber
// tampilan, lihat website_content.py) + /api/pengaturan/identitas (lewat
// brand.js, HANYA nama/email/logo -- identitas inti) + /api/public/booking/
// pengaturan (Opening Hours -- REUSE data yang sama dipakai slot booking,
// BUKAN sistem jam kedua). SEO meta/Favicon/Branding warna/Splash Screen/
// Footer legal (Privacy Policy/Terms)/CTA sebagai link eksternal SUDAH
// DIHAPUS TOTAL sesuai instruksi -- tidak ada penggantinya di halaman ini.
// REVISI Branding Rivoir: fitur "Background Website" (preset Light/Dark
// custom, upload gambar+opacity) SUDAH DIHAPUS TOTAL -- halaman ini
// sekarang selalu memakai satu background default (Light) yang sama
// seperti sebelumnya, tanpa opsi ganti apa pun (lihat :root[data-
// theme="dark"] .book-public di style.css, yang sudah memaksa palet Light
// terlepas dari tema akun -- itu SATU-SATUNYA sumber warna latar di sini
// sekarang, tidak ada override JS lagi).
//
// Setiap section WAJIB dinamis -- section/elemen yang datanya kosong TIDAK
// PERNAH dirender sama sekali (bukan disembunyikan lewat CSS), supaya tidak
// pernah ada kotak/jarak kosong tersisa di halaman. HANYA tombol Book
// Appointment (satu-satunya di seluruh halaman, di bawah Opening Hours, di
// atas Connect With Us) yang selalu tampil apa pun isi Heading/Subheading-nya.
//
// Wizard booking yang sudah ada (renderWizard) HANYA muncul setelah tombol
// Book Appointment ditekan -- urutan step-nya English, Service SEBELUM
// Date/Time (duration-aware sejak awal). Teks yang datang dari database
// (pesan custom Owner) SENGAJA TIDAK diterjemahkan otomatis.
//
// Data toko yang sensitif (Rating Google, Review pelanggan, Profil barber)
// SENGAJA tidak ditampilkan di landing page, sesuai instruksi -- barber baru
// muncul di dalam wizard booking.
//
// FASPAY SNAP -- Return/Landing Page UNIVERSAL "/book/return" (audit
// lanjutan #5): SATU URL yang sama untuk SELURUH tenant (https://<domain
// frontend>/book/return, TANPA tenant/parameter apa pun) yang didaftarkan
// ke Faspay sebagai Return/Landing Page SNAP Direct Debit/E-Wallet --
// customer diarahkan balik ke sini oleh Faspay/PJP (OVO/DANA/dst) SETELAH
// pembayaran selesai. SENGAJA murni tampilan statis, TIDAK memanggil API
// apa pun (aman dibuka tanpa parameter transaksi/tenant sama sekali,
// TIDAK bergantung bill_no/partnerReferenceNo/query string apa pun) --
// status pembayaran SUNGGUHAN TETAP HANYA ditentukan oleh Payment
// Notification Faspay (https://api.rivoirsett.com, lihat
// routers/snap_advance.py), BUKAN oleh kunjungan ke halaman ini. Route-nya
// SENDIRI sudah tercakup gratis oleh rewrite `/book/*` yang ada di
// render.yaml (destinasi app/index.html) + pathAdalahHalamanBook() di
// router.js (sudah mencocokkan path apa pun di bawah "/book/") -- TIDAK
// ada perubahan render.yaml/router.js yang diperlukan, murni cabang baru
// di dalam render() di bawah. Lihat renderPembayaranKembali().

const PageBookPublic = (() => {
  // Payment Gateway booking (Implementasi Payment Gateway & Riwayat Transaksi
  // Multi-Tenant): script checkout hosted provider dimuat DINAMIS persis
  // begitu customer pilih metode "gateway" -- pola SAMA PERSIS dengan
  // muatSnapJs() di pages/billing.js (checkout SaaS Owner), scope module
  // (bukan per-render) supaya tidak dimuat ulang kalau customer bolak-balik
  // fase dalam satu kunjungan wizard yang sama.
  let _pgwScriptLoadPromise = null;
  function muatPgwCheckoutScript(src, clientKey) {
    if (window.snap) return Promise.resolve();
    if (_pgwScriptLoadPromise) return _pgwScriptLoadPromise;
    _pgwScriptLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.setAttribute("data-client-key", clientKey);
      script.onload = () => resolve();
      script.onerror = () => {
        _pgwScriptLoadPromise = null;
        reject(new Error("Failed to load payment module."));
      };
      document.head.appendChild(script);
    });
    return _pgwScriptLoadPromise;
  }

  // Nama hari/bulan Bahasa Inggris KHUSUS untuk halaman publik ini -- TIDAK
  // mengubah MugenUI.namaBulan/dst (dipakai aplikasi admin internal, tetap
  // Bahasa Indonesia). HARI_KEY tetap kunci Indonesia (kontrak dengan
  // backend, lihat booking_db.py HARI_LIST) -- hanya label tampilannya
  // (LABEL_HARI_EN) yang Inggris.
  const HARI = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const HARI_KEY = ["minggu", "senin", "selasa", "rabu", "kamis", "jumat", "sabtu"]; // index = Date.getDay()
  const URUTAN_HARI_TAMPIL = ["senin", "selasa", "rabu", "kamis", "jumat", "sabtu", "minggu"]; // Mon..Sun untuk Opening Hours
  const LABEL_HARI_EN = {
    senin: "Monday", selasa: "Tuesday", rabu: "Wednesday", kamis: "Thursday",
    jumat: "Friday", sabtu: "Saturday", minggu: "Sunday",
  };
  const BULAN = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];
  // Label stepper (PERMINTAAN Owner: dot saja tidak kasih tahu arah alur) --
  // index 0..5 = step 1..6, urutan SAMA PERSIS komentar TOTAL_STEP di
  // renderWizard(). Label HANYA ditampilkan di layar lebar (lihat
  // .book-step-label di style.css) -- di HP dot polos tetap seperti
  // sebelumnya supaya tidak sempit/wrap.
  const WIZARD_STEP_LABELS = ["Barber", "Service", "Date", "Time", "Details", "Payment"];

  function todayIso() {
    // BUGFIX (audit): lihat catatan lengkap di MugenUI.isoHariIniWib().
    return MugenUI.isoHariIniWib();
  }

  function tambahHari(iso, n) {
    // BUGFIX (audit): pola lama (new Date(iso+"T00:00:00") lalu
    // toISOString()) mengonversi balik ke UTC -- untuk browser di zona
    // waktu POSITIF (termasuk WIB, UTC+7, audiens utama halaman booking
    // publik ini), tengah malam lokal jatuh ke SORE HARI SEBELUMNYA dalam
    // UTC, jadi tanggal hasilnya mundur satu hari. MugenUI.tambahHariWib()
    // murni aritmatika kalender lokal, tidak konversi UTC sama sekali.
    return MugenUI.tambahHariWib(iso, n);
  }

  // REVISI UI/UX ("ganti desain Booking Summary & Booking Berhasil",
  // PERMINTAAN Owner, lihat gambar referensi yang dikirim): dipakai
  // BERSAMA renderFaseCheckout() (Booking Summary, sebelum bayar) DAN
  // renderConfirmed() (Booking Berhasil, sesudah bayar) -- satu bahasa
  // visual: tiap section punya badge ikon bundar + judul tebal (BUKAN
  // lagi label kecil huruf kapital semua), baris label/nilai sejajar
  // SATU baris (label kiri biasa, nilai kanan tebal -- BUKAN lagi
  // bertumpuk). Total TIDAK lagi di sini (lihat apptTotalBox() di bawah
  // untuk versi kotak disorot yang dipakai Booking Summary; Booking
  // Berhasil tetap pakai baris total polos di dalam apptCard, lihat
  // totalLabel/totalValue opsional).
  function apptRow(label, value) {
    if (value == null || value === "") return null;
    return MugenUI.el("div", { class: "book-appt-row" }, [
      MugenUI.el("span", { class: "book-appt-row-label" }, label),
      MugenUI.el("span", { class: "book-appt-row-value" }, value),
    ]);
  }

  // Dipakai BERSAMA renderConfirmed() DAN _renderHasilCekStatus() (keduanya
  // menampilkan "X layanan" di baris Layanan kartu Dark Luxury) -- satu
  // tempat satu-satunya supaya logika hitungnya SAMA PERSIS di kedua layar.
  function hitungJumlahLayanan(daftarService) {
    return String(daftarService || "").split(",").filter((s) => s.trim()).length || 1;
  }

  function apptSection(title, baris, icon) {
    const rows = baris.filter((b) => b != null);
    if (!rows.length) return null;
    const isi = [];
    if (title) {
      isi.push(MugenUI.el("div", { class: "book-appt-section-title" }, [
        icon ? MugenUI.el("span", { class: "book-dlx-icon-badge", html: icon }) : null,
        MugenUI.el("span", { style: "flex:1;" }, title),
      ]));
    }
    isi.push(...rows);
    return MugenUI.el("div", { class: "book-appt-section" }, isi);
  }

  function apptCard({ sections, totalLabel, totalValue }) {
    const isi = sections.map((s) => apptSection(s.title, s.rows, s.icon)).filter((s) => s != null);
    if (totalLabel != null) {
      isi.push(MugenUI.el("div", { class: "book-appt-total" }, [
        MugenUI.el("span", {}, totalLabel),
        MugenUI.el("span", { class: "book-appt-total-value" }, totalValue),
      ]));
    }
    return MugenUI.el("div", { class: "book-appt-card" }, isi);
  }

  // Kotak "Total Pembayaran" disorot -- TERPISAH dari apptCard(), dipakai
  // Booking Summary SAJA (Booking Berhasil tetap pakai baris total polos
  // di dalam kartu, lihat apptCard() di atas). `icon` opsional (badge
  // Lucide "wallet", konsisten dengan badge section lain).
  function apptTotalBox(label, subtitle, value, icon) {
    return MugenUI.el("div", { class: "book-appt-total-box" }, [
      MugenUI.el("div", { style: "display:flex;align-items:center;gap:12px;" }, [
        icon ? MugenUI.el("span", { class: "book-dlx-icon-badge", html: icon }) : null,
        MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "book-appt-total-box-label" }, label),
          subtitle ? MugenUI.el("div", { class: "book-appt-total-box-subtitle" }, subtitle) : null,
        ]),
      ]),
      MugenUI.el("span", { class: "book-appt-total-box-value" }, value),
    ]);
  }

  // Konversi nomor WhatsApp ke format internasional untuk link wa.me --
  // duplikasi kecil dari pola yang sama di booking.js (module berbeda,
  // konsisten dengan gaya codebase: helper kecil per-modul, bukan
  // cross-import lintas closure).
  function nomorKeFormatInternasional(nomorMentah) {
    const digits = String(nomorMentah || "").replace(/[^\d+]/g, "");
    if (digits.startsWith("+62")) return digits.slice(1);
    if (digits.startsWith("62")) return digits;
    if (digits.startsWith("0")) return "62" + digits.slice(1);
    return digits.replace(/^\+/, "");
  }

  // REVISI UI/UX Premium: step tracker (dot + garis penghubung berselang-
  // seling dalam SATU baris flex, TANPA positioning absolut) menggantikan
  // pagination dots polos -- dot yang SUDAH dilewati tampil "completed"
  // (centang kecil), dot AKTIF berdenyut (glow ring), garis di antara dot
  // yang sudah dilewati ikut terisi warna aksen. Signature/nama fungsi
  // TIDAK berubah (dipanggil persis sama di semua step), murni presentasi.
  function paginationDots(langkahAktif, totalLangkah) {
    const wrap = MugenUI.el("div", { class: "book-step-track" });
    for (let i = 1; i <= totalLangkah; i++) {
      const status = i < langkahAktif ? " completed" : i === langkahAktif ? " active" : "";
      const label = WIZARD_STEP_LABELS[i - 1];
      wrap.appendChild(MugenUI.el("div", { class: "book-step-dot-wrap" }, [
        MugenUI.el("span", { class: "book-dot-page" + status }),
        label ? MugenUI.el("span", { class: "book-step-label" + status }, label) : null,
      ]));
      if (i < totalLangkah) {
        wrap.appendChild(MugenUI.el("span", { class: "book-step-line" + (i < langkahAktif ? " filled" : "") }));
      }
    }
    return wrap;
  }

  // REVISI UI/UX Premium: empty state ringan (ikon bulat + teks + aksi
  // opsional) -- menggantikan `<div class="subtitle">` polos untuk kondisi
  // "belum ada data" (barber/slot/metode pembayaran/channel kosong), TANPA
  // mengubah KAPAN kondisi ini muncul (logika pengecekan tetap sama persis
  // di masing-masing pemanggil, ini murni tampilannya).
  function kosongState(ikon, teks, tombolAksi) {
    const el = MugenUI.el("div", { class: "book-empty" }, [
      MugenUI.el("div", { class: "book-empty-icon" }, ikon),
      MugenUI.el("div", {}, teks),
    ]);
    if (tombolAksi) el.appendChild(MugenUI.el("div", { class: "book-empty-action" }, tombolAksi));
    return el;
  }

  // REVISI UI/UX Premium: kartu error ringkas + tombol "Try Again" yang
  // memanggil ULANG fungsi render yang sama persis (retry murni re-render,
  // TIDAK ADA endpoint/logika baru) -- dipakai di ketiga titik try/catch
  // yang sebelumnya hanya menampilkan errorState() tanpa cara memulihkan
  // diri selain refresh manual browser.
  function errorStateRetry(pesan, onRetry) {
    const btn = MugenUI.el("button", { class: "btn-primary", type: "button", style: "margin-top:14px;" }, "Try Again");
    btn.addEventListener("click", onRetry);
    return MugenUI.el("div", { class: "card", style: "text-align:center;" }, [
      MugenUI.errorState(pesan),
      btn,
    ]);
  }

  // REVISI UI/UX Premium: reveal-on-scroll ringan (IntersectionObserver,
  // sekali per elemen, satu observer dipakai bersama) -- pola yang SAMA
  // dipakai Landing Page SaaS (lp-reveal), versi book-scoped di sini murni
  // presentasi, TIDAK menyentuh urutan/isi section yang sudah ditentukan
  // dinamis oleh data (lihat renderLanding()).
  let bookRevealObserver = null;
  function bookRevealObserve(elements) {
    if (!elements.length) return;
    if (!("IntersectionObserver" in window)) {
      elements.forEach((el) => el.classList.add("book-in-view"));
      return;
    }
    if (!bookRevealObserver) {
      bookRevealObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("book-in-view");
          bookRevealObserver.unobserve(entry.target);
        });
      }, { threshold: 0.12, rootMargin: "0px 0px -30px 0px" });
    }
    elements.forEach((el) => bookRevealObserver.observe(el));
  }

  // REVISI UI/UX Premium: kalender .ics (RFC 5545) dibuat MURNI di sisi
  // klien dari data booking yang SUDAH ada di layar (tanggal/jam_mulai/
  // jam_selesai/nama_barber/daftar_service) -- TIDAK ADA endpoint/field
  // baru dari backend. Tombol "Add to Calendar" pada layar Appointment
  // Confirmed mengunduh file ini lewat pola blob yang sama seperti
  // unduhGambar() di atas.
  function buatIcs(r, namaBarbershop) {
    const pad = (n) => String(n).padStart(2, "0");
    const [th, bl, tg] = [r.tanggal.slice(0, 4), r.tanggal.slice(5, 7), r.tanggal.slice(8, 10)];
    const [jm, mm] = r.jam_mulai.split(":");
    const [js, ms] = (r.jam_selesai || r.jam_mulai).split(":");
    const dtStart = `${th}${bl}${tg}T${pad(jm)}${pad(mm)}00`;
    const dtEnd = `${th}${bl}${tg}T${pad(js)}${pad(ms)}00`;
    const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
    const esc = (s) => String(s || "").replace(/[\\;,]/g, (m) => "\\" + m).replace(/\n/g, "\\n");
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Rivoir//Booking//EN",
      "BEGIN:VEVENT",
      `UID:booking-${r.id || Date.now()}@rivoir`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      `SUMMARY:${esc((namaBarbershop || "Rivoir") + " — " + (r.daftar_service || "Appointment"))}`,
      `DESCRIPTION:${esc(`Barber: ${r.nama_barber || "-"}\\nService: ${r.daftar_service || "-"}`)}`,
      "END:VEVENT", "END:VCALENDAR",
    ];
    return lines.join("\r\n");
  }

  function unduhIcs(r, namaBarbershop) {
    const blob = new Blob([buatIcs(r, namaBarbershop)], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = (namaBarbershop || "Rivoir").replace(/[^a-zA-Z0-9]+/g, "-") + "-Appointment.ics";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // REVISI: tombol "Download QRIS" -- ambil EKSTENSI file asli dari query
  // string "?v=" pada qris_url (lihat booking_db.py: qris_url selalu
  // berformat "/api/public/booking/qris?v=<nama_file_asli>"), lalu susun
  // nama file unduhan yang rapi berbasis nama barbershop (BUKAN hardcode
  // "MUGEN Hair Co." di source -- lihat brand.js/Tahap 10 -- supaya tetap
  // benar walau nama barbershop diganti lewat Setting), contoh hasil:
  // "MUGEN-Hair-Co-QRIS.png".
  function namaFileQris(qrisUrl, namaBarbershop) {
    const q = (qrisUrl || "").split("?")[1] || "";
    const namaAsli = new URLSearchParams(q).get("v") || "qris.png";
    const ext = (namaAsli.split(".").pop() || "png").toLowerCase();
    const dasar = (namaBarbershop || "QRIS").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "QRIS";
    return `${dasar}-QRIS.${ext}`;
  }

  // Ikon download (SVG inline, tanpa dependency CDN) untuk tombol Download QRIS.
  const IKON_DOWNLOAD_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/>' +
    '<path d="M7 10l5 5 5-5"/><path d="M5 21h14"/></svg>';

  // Ikon Connect With Us (SVG inline monokrom, ikut warna teks/aksen lewat
  // currentColor -- tidak butuh file/CDN apa pun, konsisten dengan ikon
  // Download QRIS di atas). Instagram/TikTok/WhatsApp SAJA sesuai instruksi.
  const IKON_INSTAGRAM_SVG =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/>' +
    '<circle cx="12" cy="12" r="4"/><circle cx="17.4" cy="6.6" r="0.9" fill="currentColor" stroke="none"/></svg>';
  const IKON_TIKTOK_SVG =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.6 5.82c-.9-.98-1.4-2.24-1.4-3.57h-3.02v13.44a3.03 3.03 0 1 1-2.14-2.9V9.68a6.04 6.04 0 1 0 5.16 5.98V9.4a8.7 8.7 0 0 0 5.1 1.63V8.02a5.6 5.6 0 0 1-3.7-2.2Z"/></svg>';
  const IKON_WHATSAPP_SVG =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.39 1.26 4.81L2 22l5.42-1.35a9.87 9.87 0 0 0 4.62 1.16h.01c5.46 0 9.91-4.45 9.91-9.91C21.96 6.45 17.5 2 12.04 2Zm5.63 14.02c-.24.67-1.4 1.28-1.93 1.35-.5.07-1.12.1-1.8-.11-.42-.13-.96-.31-1.65-.6-2.9-1.25-4.79-4.16-4.94-4.35-.14-.19-1.18-1.57-1.18-3 0-1.43.75-2.13 1.02-2.42.27-.29.58-.36.78-.36.2 0 .39 0 .56.01.18.01.42-.07.65.5.24.58.82 2 .89 2.14.07.14.11.31.02.5-.09.19-.14.31-.28.48-.14.17-.29.37-.42.5-.14.14-.28.29-.12.57.16.28.71 1.17 1.53 1.9 1.05.94 1.94 1.23 2.22 1.37.28.14.44.12.6-.07.16-.19.68-.79.86-1.06.18-.27.36-.22.6-.13.24.09 1.52.72 1.78.85.26.13.43.2.5.31.07.11.07.63-.17 1.3Z"/></svg>';

  // REVISI UI/UX "Dark Luxury" (PERMINTAAN Owner, spesifikasi detail):
  // seluruh ikon di bawah diganti versi SETARA Lucide Icons (outline,
  // stroke 1.8, ukuran tampil 22-24px di dalam wadah .book-dlx-icon-badge
  // 47x47 -- lihat style.css) -- menggantikan ikon custom sebelumnya.
  // IKON_KALENDER_SVG = Lucide "calendar-days" (dipakai badge "Jadwal
  // Booking"/"Detail Booking" DAN tombol "Add to Calendar", konsisten).
  const IKON_KALENDER_SVG =
    '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="4" rx="2"/>' +
    '<line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/>' +
    '<path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/></svg>';
  // PERMINTAAN Owner: ganti icon "Layanan" dari gunting ke razor blade --
  // Lucide Lab "razor-blade" (ekstensi resmi Lucide, BUKAN gambar bebas),
  // disamakan stroke-width (1.8, bukan 2 bawaan aslinya) supaya konsisten
  // dengan icon Lucide lain di file ini.
  const IKON_RAZOR_SVG =
    '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 8h-2V6H4v2H2v8h2v2h16v-2h2Z"/>' +
    '<path d="M6 11v2"/><path d="M10 12H6"/><circle cx="12" cy="12" r="2"/><path d="M18 12h-4"/><path d="M18 11v2"/></svg>';
  // Lucide "user-round" (badge "Detail Customer").
  const IKON_ORANG_SVG =
    '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="5"/>' +
    '<path d="M20 21a8 8 0 0 0-16 0"/></svg>';
  // Lucide "home" (tombol "Kembali ke Beranda").
  const IKON_RUMAH_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>' +
    '<polyline points="9 22 9 12 15 12 15 22"/></svg>';
  // Lucide "info" (kotak "Informasi Konfirmasi").
  const IKON_INFO_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/>' +
    '<path d="M12 16v-4"/><path d="M12 8h.01"/></svg>';
  // Lucide "file-text" (chip nomor referensi).
  const IKON_FILE_SVG =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/>' +
    '<path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>';
  // Lucide "copy" (chip nomor referensi).
  const IKON_SALIN_SVG =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2"/>' +
    '<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
  // Lucide "wallet" (badge kotak "Total Pembayaran").
  const IKON_DOMPET_SVG =
    '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>' +
    '<path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/></svg>';
  // Lucide "calendar-check" (icon hero "Booking Berhasil", GANTI centang
  // polos -- ukuran ditampilkan lebih besar, lihat .book-dlx-success-icon).
  const IKON_KALENDER_CENTANG_SVG =
    '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v4"/><path d="M16 2v4"/>' +
    '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="m9 16 2 2 4-4"/></svg>';
  // Lucide "circle-x" (icon hero "Booking Dibatalkan", lihat
  // _renderHasilCekStatus()::statusHero()).
  const IKON_SILANG_SVG =
    '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/>' +
    '<path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>';

  // Efek ripple ringan (murni CSS animasi + JS posisi klik) saat tombol
  // Download QRIS ditekan, supaya terasa modern tanpa perlu library apa pun.
  // Kartu QRIS Payment Gateway: DESAIN SAMA dengan POS (logo QRIS + kode QR di kartu putih, loading standar sampai
  // kode QR termuat) -- implementasinya dipakai bersama di MugenUI.qrisKartuGateway(). PERMINTAAN Owner: TANPA efek
  // sorotan zoom (tidak ada zoom otomatis, tidak ada ketuk dua kali, tidak ada tulisan "ketuk untuk menutup").
  // Mengembalikan [kartuQr, barisAman].
  function kartuQrisGatewayBooking(qrUrl) {
    const k = MugenUI.qrisKartuGateway(qrUrl, { zoom: false });
    return [k.el, MugenUI.qrisBarisAman()];
  }

  // Bilah pembayaran (PERMINTAAN Owner, desain "C" bilah ringkas, posisi di ATAS kode QR): satu baris berisi ikon jam +
  // hitung mundur di kiri dan tombol "I've Paid" di kanan. `countdownEl` & `btnSudahBayar` tetap elemen yang sama
  // dipakai logika polling/hitung mundur di pemanggil (hanya wadah & tampilannya yang baru).
  function barBayarBooking(countdownEl, btnSudahBayar) {
    return MugenUI.el("div", { class: "book-bayar-bar" }, [
      MugenUI.el("span", { class: "book-bayar-bar-waktu" }, [
        MugenUI.el("span", { class: "book-bayar-bar-jam", html: MugenIcons.clock }),
        countdownEl,
      ]),
      btnSudahBayar,
    ]);
  }

  function tambahkanEfekRipple(tombol) {
    tombol.addEventListener("click", (e) => {
      const rect = tombol.getBoundingClientRect();
      const ukuran = Math.max(rect.width, rect.height);
      const ripple = document.createElement("span");
      ripple.className = "book-ripple";
      ripple.style.width = ripple.style.height = ukuran + "px";
      const x = (e.clientX || rect.left + rect.width / 2) - rect.left - ukuran / 2;
      const y = (e.clientY || rect.top + rect.height / 2) - rect.top - ukuran / 2;
      ripple.style.left = x + "px";
      ripple.style.top = y + "px";
      tombol.appendChild(ripple);
      ripple.addEventListener("animationend", () => ripple.remove());
    });
  }

  // Unduh gambar lewat fetch->blob->anchor[download] supaya file benar-benar
  // TERSIMPAN (bukan cuma membuka gambar di tab baru) walau URL-nya beda
  // origin (frontend Render static vs backend Render API) -- atribut
  // download pada <a> TIDAK dihormati browser untuk URL cross-origin
  // langsung, tapi SELALU dihormati untuk blob: URL (dianggap same-origin).
  // Kalau fetch/blob gagal (offline, browser lawas, dsb.), fallback buka
  // gambar di tab baru supaya customer tetap bisa simpan manual (tekan lama
  // di HP / klik kanan "Simpan Gambar" di desktop).
  async function unduhGambar(url, namaFile) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error("failed to fetch image");
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = namaFile;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch (e) {
      window.open(url, "_blank");
    }
  }

  // Gambar dengan pola "sembunyikan sampai terbukti berhasil dimuat" (lihat
  // brand.js) -- dipakai berulang di landing page (Hero/About/Gallery),
  // supaya tidak pernah tampil sebagai ikon broken-image.
  function gambarAman(url, attrs) {
    const img = MugenUI.el("img", { ...attrs, style: (attrs.style || "") + "display:none;" });
    img.onload = () => { img.style.display = ""; };
    img.onerror = () => { img.style.display = "none"; img.removeAttribute("src"); };
    img.src = url;
    return img;
  }

  // FASPAY SNAP -- deteksi Return/Landing Page universal "/book/return"
  // (lihat catatan modul di atas). Cocok path ASLI ("/book/return",
  // "/app/book/return", boleh diikuti "/" atau query string apa pun) MAUPUN
  // varian hash ("#/book/return") -- SENGAJA startsWith, BUKAN exact match,
  // supaya trailing slash atau parameter apa pun yang mungkin ditambahkan
  // Faspay/PJP saat redirect TIDAK PERNAH membuat halaman ini gagal cocok
  // (instruksi eksplisit: halaman ini WAJIB aman dibuka tanpa parameter
  // transaksi apa pun, TIDAK boleh bergantung satu pun dari parameter itu).
  function isHalamanReturnPembayaran() {
    const p = location.pathname;
    if (p === "/book/return" || p.startsWith("/book/return/") || p.startsWith("/book/return?") ||
        p === "/app/book/return" || p.startsWith("/app/book/return/") || p.startsWith("/app/book/return?")) {
      return true;
    }
    const h = location.hash || "";
    return h === "#/book/return" || h.startsWith("#/book/return/") || h.startsWith("#/book/return?");
  }

  // FASPAY SNAP -- Return/Landing Page universal (lihat catatan modul).
  // MURNI statis, TIDAK ADA panggilan API sama sekali -- SENGAJA, supaya
  // halaman ini 100% aman dibuka tanpa identifier transaksi/tenant apa pun
  // (instruksi eksplisit #8), dan supaya visitnya sendiri TIDAK PERNAH bisa
  // disalahartikan sebagai penentu status pembayaran (yang TETAP HANYA
  // datang dari Payment Notification Faspay -- lihat snap_webhook.py).
  // TIDAK menyentuh flow subscription SaaS (scope KHUSUS booking tenant,
  // instruksi eksplisit #11) -- billing.js tidak diubah/disentuh di sini.
  function renderPembayaranKembali(root) {
    if (typeof MugenTheme !== "undefined") MugenTheme.forceLight();
    document.body.classList.add("book-public-active");
    const page = MugenUI.el("div", { class: "book-public book-landing" });
    root.appendChild(page);
    const hero = MugenUI.el("section", { class: "book-hero" });
    const heroContent = MugenUI.el("div", { class: "book-hero-content" });
    heroContent.appendChild(MugenUI.el("h1", {}, "Payment Is Being Processed"));
    heroContent.appendChild(MugenUI.el("div", { class: "book-hero-tagline" },
      "We are verifying your payment. Your booking status will update automatically once the payment is confirmed -- you don't need to do anything else on this page."));
    hero.appendChild(heroContent);
    page.appendChild(hero);
  }

  // FITUR Link Cek Status Booking Langsung (PERMINTAAN Owner, dikirim
  // otomatis lewat pesan WhatsApp -- lihat whatsapp_templates.py
  // placeholder {link_status}/booking_db.py::_kirim_notifikasi_wa_booking()
  // dan routers/booking.py::public_cek_status_token()): path
  // "/book/status/<token>" (pola SAMA PERSIS isHalamanReturnPembayaran()
  // di atas -- path ASLI didahulukan, hash fallback untuk kompatibilitas
  // kalau suatu saat ada yang membagikannya sebagai "#/book/status/..."
  // juga). Dicek PALING AWAL di render() (sebelum blok lain) persis
  // seperti isHalamanReturnPembayaran() -- SENGAJA regex longgar (bukan
  // exact match), supaya trailing slash tidak pernah membuat link gagal
  // cocok (instruksi yang sama dipakai komentar isHalamanReturnPembayaran()
  // di atas).
  function ambilTokenStatusDariUrl() {
    const p = location.pathname;
    let m = p.match(/^\/book\/status\/([^/?]+)/) || p.match(/^\/app\/book\/status\/([^/?]+)/);
    if (m) return decodeURIComponent(m[1]);
    const h = location.hash || "";
    m = h.match(/^#\/book\/status\/([^/?]+)/);
    if (m) return decodeURIComponent(m[1]);
    return null;
  }

  async function render(root) {
    root.innerHTML = "";
    if (isHalamanReturnPembayaran()) { renderPembayaranKembali(root); return; }
    const tokenStatus = ambilTokenStatusDariUrl();
    if (tokenStatus) { renderStatusToken(root, tokenStatus); return; }
    // REVISI UI/UX (Dark Mode): lapis pertahanan KEDUA di sisi JS -- router.js
    // sudah memanggil MugenTheme.forceLight() sebelum PageBookPublic.render()
    // dipanggil, tapi dipanggil ulang di sini juga supaya halaman ini tetap
    // benar walau suatu saat dipanggil dari jalur lain.
    if (typeof MugenTheme !== "undefined") MugenTheme.forceLight();
    // Lapis pertahanan KEDUA yang sama seperti forceLight() di atas
    // (router.js sudah menandai body.book-public-active lebih dulu).
    document.body.classList.add("book-public-active");

    // FONDASI Multi-Tenant Phase 3: dicek PALING AWAL, SEBELUM endpoint
    // publik lain mana pun (yang JUSTRU akan ditolak 403 oleh
    // resolve_tenant_publik_aktif kalau statusnya diblokir, lihat
    // routers/booking.py) -- supaya customer langsung melihat halaman
    // "tidak tersedia" yang rapi, bukan error mentah dari Promise.all()
    // gagal di renderLanding(). Endpoint ini SENDIRI selalu bisa diakses
    // (resolve_tenant_publik polos, bukan varian _aktif).
    try {
      const { tersedia } = await MugenApi.get("/api/public/booking/subscription-status");
      if (!tersedia) {
        renderTidakTersedia(root);
        return;
      }
    } catch (e) {
      // FITUR URL Booking Publik per Tenant (item 9 spesifikasi): 404 di
      // sini SATU-SATUNYA berarti resolve_tenant_publik() (auth.py) gagal
      // total menemukan tenant apa pun (slug MAUPUN booking_slug tidak
      // cocok) -- tampilkan halaman ramah "Booking page not found"
      // (Bahasa Inggris, SESUAI teks spesifikasi persis), BUKAN error
      // server mentah. Status LAIN (0/offline, 5xx, dst): lanjut ke
      // renderLanding() seperti biasa -- endpoint publik lain di sana
      // sudah punya penanganan error sendiri (lihat catch block
      // renderLanding()), jangan blokir halaman hanya karena SATU
      // pengecekan awal gagal karena network, bukan karena memang tidak
      // ditemukan/diblokir Super Admin.
      if (e && e.status === 404) {
        renderBookingPageNotFound(root);
        return;
      }
    }
    renderLanding(root);
  }

  // FITUR URL Booking Publik per Tenant (item 9 spesifikasi): halaman
  // "Booking page not found" -- dipakai KHUSUS saat tenant/booking_slug-nya
  // sendiri tidak ditemukan (404), BEDA dari renderTidakTersedia() (tenant
  // DITEMUKAN tapi subscription-nya tidak aktif -- pesan & penyebabnya
  // beda total). Teks Bahasa Inggris SESUAI spesifikasi persis, konsisten
  // dengan halaman ini yang sudah sepenuhnya Bahasa Inggris.
  function renderBookingPageNotFound(root) {
    const page = MugenUI.el("div", { class: "book-public book-landing" });
    root.appendChild(page);
    const hero = MugenUI.el("section", { class: "book-hero" });
    const heroContent = MugenUI.el("div", { class: "book-hero-content" });
    heroContent.appendChild(MugenUI.el("h1", {}, "Booking page not found"));
    heroContent.appendChild(MugenUI.el("div", { class: "book-hero-tagline" },
      "This booking link is invalid or no longer available."));
    hero.appendChild(heroContent);
    page.appendChild(hero);
  }

  // FONDASI Multi-Tenant Phase 3: halaman "tidak tersedia" saat subscription
  // tenant Expired/Suspended/Cancelled -- TIDAK memanggil endpoint publik
  // lain mana pun (semuanya akan ditolak 403), murni tampilan statis.
  function renderTidakTersedia(root) {
    const page = MugenUI.el("div", { class: "book-public book-landing" });
    root.appendChild(page);
    const hero = MugenUI.el("section", { class: "book-hero" });
    const heroContent = MugenUI.el("div", { class: "book-hero-content" });
    heroContent.appendChild(MugenUI.el("h1", {}, "Booking Unavailable"));
    heroContent.appendChild(MugenUI.el("div", { class: "book-hero-tagline" },
      "This store's booking page is currently unavailable. Please contact the store owner for more information."));
    hero.appendChild(heroContent);
    page.appendChild(hero);
  }

  // ================= LANDING PAGE (website resmi) =================
  // PERMINTAAN Owner: loading Web Booking = spinner HITAM polos, TANPA kartu
  // (menggantikan skeleton kartu/ring ungu bawaan aplikasi internal).
  function spinnerBooking(ukuran = 44, tinggi = 160) {
    return MugenUI.el("div", {
      class: "book-loading", style: `display:flex;align-items:center;justify-content:center;min-height:${tinggi}px;`,
    }, MugenUI.loadingRing(ukuran, { hitam: true }).el);
  }

  async function renderLanding(root) {
    const page = MugenUI.el("div", { class: "book-public book-landing" });
    root.appendChild(page);
    page.appendChild(spinnerBooking(44, 240)); // spinner selagi konten landing dimuat

    let content, gallery, pengaturan, identitas;
    try {
      [content, gallery, pengaturan] = await Promise.all([
        MugenApi.get("/api/website/content"),
        MugenApi.get("/api/website/gallery"),
        MugenApi.get("/api/public/booking/pengaturan"),
        MugenBrand.refresh(),
      ]);
      identitas = MugenBrand.get();
    } catch (e) {
      page.innerHTML = "";
      page.appendChild(errorStateRetry("Failed to load this page: " + e.message, () => { root.innerHTML = ""; renderLanding(root); }));
      return;
    }
    page.innerHTML = "";

    function bukaWizard() {
      root.innerHTML = "";
      renderWizard(root);
    }

    // ---- Hero -- hanya salah satu (Gambar ATAU Video) sesuai hero_tipe,
    // area media disembunyikan total kalau yang dipilih belum diisi. Tidak
    // ada lagi tombol CTA di sini -- SATU-SATUNYA tombol Book Appointment
    // ada di section tersendiri di bawah (lihat instruksi #7). ----
    const hero = MugenUI.el("section", { class: "book-hero" });
    let heroMediaEl = null;
    if (content.hero_tipe === "video" && content.hero_video_url) {
      heroMediaEl = MugenUI.el("video", {
        src: MUGEN_API_BASE + content.hero_video_url,
        autoplay: "autoplay", muted: "muted", loop: "loop", playsinline: "playsinline",
      });
    } else if (content.hero_tipe === "image" && content.hero_image_url) {
      heroMediaEl = gambarAman(MUGEN_API_BASE + content.hero_image_url, { alt: "Hero", class: "book-hero-img" });
    }
    if (heroMediaEl) hero.appendChild(MugenUI.el("div", { class: "book-hero-media" }, heroMediaEl));
    const heroContent = MugenUI.el("div", { class: "book-hero-content" });
    // PERMINTAAN Owner: logo yang diupload di tab Branding (Setting)
    // TIDAK ditampilkan di halaman booking publik ini -- dulu dirender di
    // sini lewat identitas.logo_url, sekarang dihapus (hanya nama toko).
    if (identitas.nama_barbershop) heroContent.appendChild(MugenUI.el("h1", {}, identitas.nama_barbershop));
    if (content.tagline) heroContent.appendChild(MugenUI.el("div", { class: "book-hero-tagline" }, content.tagline));
    if (heroContent.children.length) hero.appendChild(heroContent);
    if (heroMediaEl || heroContent.children.length) page.appendChild(hero);

    // FITUR Kuota Booking Bulanan (PERMINTAAN Owner): kalau paket langganan
    // tenant sudah mencapai batas booking bulan ini (content.booking_kuota_habis,
    // dihitung backend lewat billing_limits.kuota_booking_habis(), lihat
    // routers/website.py::ambil_content()), TIDAK boleh lagi ada ajakan
    // booking apa pun di halaman ini -- pesan pemeliharaan + link WA toko
    // tampil LANGSUNG di bawah foto hero, DAN section "Book Appointment"
    // (termasuk tombolnya) di bawah SAMA SEKALI tidak dirender (lihat
    // `kuotaHabis` di pemakaiannya). Link "Sudah booking? Cek status"
    // (BUKAN booking baru, cuma lihat status booking YANG SUDAH ADA) tetap
    // dipindah ke sini supaya customer lama tidak kehilangan akses itu.
    const kuotaHabis = !!content.booking_kuota_habis;
    if (kuotaHabis) {
      const maint = MugenUI.el("section", { class: "book-section book-maintenance book-reveal" });
      const box = MugenUI.el("div", { class: "book-maintenance-box" }, [
        MugenUI.el("p", {}, "Online booking is currently under maintenance. Please contact us to make an appointment."),
      ]);
      if (content.whatsapp) {
        const btnWa = MugenUI.el("a", {
          class: "book-maintenance-wa",
          href: `https://wa.me/${nomorKeFormatInternasional(content.whatsapp)}`,
          target: "_blank", rel: "noopener noreferrer",
        }, [MugenUI.el("span", { class: "nav-icon", html: IKON_WHATSAPP_SVG }), "Contact via WhatsApp"]);
        box.appendChild(btnWa);
      }
      maint.appendChild(box);
      const linkSudahBookingAtas = MugenUI.el("a", { href: "#", class: "book-sudah-booking-link" }, "Already booked? Check status here");
      linkSudahBookingAtas.addEventListener("click", (e) => {
        e.preventDefault();
        root.innerHTML = "";
        renderSudahBooking(root);
      });
      maint.appendChild(linkSudahBookingAtas);
      page.appendChild(maint);
    }

    // ---- About -- section (dan judulnya) hanya tampil kalau ADA isinya. ----
    if (content.about_judul || content.about_deskripsi || content.about_foto_url) {
      const about = MugenUI.el("section", { class: "book-section book-about book-reveal" });
      if (content.about_foto_url) {
        about.appendChild(gambarAman(MUGEN_API_BASE + content.about_foto_url, { alt: "About", class: "book-about-foto" }));
      }
      const aboutText = MugenUI.el("div", { class: "book-about-text" });
      if (content.about_judul) aboutText.appendChild(MugenUI.el("h2", {}, content.about_judul));
      if (content.about_deskripsi) aboutText.appendChild(MugenUI.el("p", {}, content.about_deskripsi));
      if (aboutText.children.length) about.appendChild(aboutText);
      page.appendChild(about);
    }

    // ---- Gallery ----
    if (gallery.length) {
      const gallerySec = MugenUI.el("section", { class: "book-section book-gallery book-reveal" });
      gallerySec.appendChild(MugenUI.el("h2", {}, "Our Work"));
      const slider = MugenUI.el("div", { class: "book-gallery-slider" });
      for (const foto of gallery) {
        slider.appendChild(
          foto.tipe === "video"
            ? MugenUI.el("video", {
                src: MUGEN_API_BASE + foto.foto_url, class: "book-gallery-slide",
                autoplay: "autoplay", muted: "muted", loop: "loop", playsinline: "playsinline",
              })
            : MugenUI.el("img", {
                src: MUGEN_API_BASE + foto.foto_url, alt: "Gallery", loading: "lazy", class: "book-gallery-slide",
              }),
        );
      }
      gallerySec.appendChild(slider);
      page.appendChild(gallerySec);
    }

    // ---- Visit Us -- HANYA peta/alamat/link (Opening Hours sekarang
    // section tersendiri di bawah, TIDAK lagi digabung ke sini). ----
    if (content.visit_maps_embed_url || content.alamat || content.visit_maps_link) {
      const visit = MugenUI.el("section", { class: "book-section book-visit book-reveal" });
      visit.appendChild(MugenUI.el("h2", {}, "Visit Us"));
      if (content.visit_maps_embed_url) {
        visit.appendChild(MugenUI.el("iframe", {
          src: content.visit_maps_embed_url, class: "book-maps-embed", loading: "lazy",
          referrerpolicy: "no-referrer-when-downgrade", allowfullscreen: "allowfullscreen",
        }));
      }
      if (content.alamat) visit.appendChild(MugenUI.el("div", { class: "book-visit-alamat" }, content.alamat));
      if (content.visit_maps_link) {
        visit.appendChild(MugenUI.el("a", {
          href: content.visit_maps_link, target: "_blank", rel: "noopener noreferrer", class: "book-maps-link",
        }, "Open in Google Maps"));
      }
      page.appendChild(visit);
    }

    // ---- Opening Hours -- section tersendiri (bukan lagi bagian dari
    // Visit Us), tetap SATU sumber data yang sama dengan slot booking
    // (booking_db.py, tab Operating Hours) -- tidak ada input terpisah. ----
    const hariAktif = pengaturan.hari_operasional || [];
    if (hariAktif.length) {
      const aktifTerurut = URUTAN_HARI_TAMPIL.filter((h) => hariAktif.includes(h));
      const liburTerurut = URUTAN_HARI_TAMPIL.filter((h) => !hariAktif.includes(h));
      const hours = MugenUI.el("section", { class: "book-section book-hours book-reveal" });
      hours.appendChild(MugenUI.el("h2", {}, "Opening Hours"));
      hours.appendChild(MugenUI.el("div", {},
        `${aktifTerurut.map((h) => LABEL_HARI_EN[h]).join(", ")}: ${pengaturan.jam_buka} – ${pengaturan.jam_tutup}`));
      if (liburTerurut.length) {
        hours.appendChild(MugenUI.el("div", { class: "subtitle" },
          `Closed: ${liburTerurut.map((h) => LABEL_HARI_EN[h]).join(", ")}`));
      }
      page.appendChild(hours);
    }

    // ---- Book Appointment -- SATU-SATUNYA tombol booking di seluruh
    // halaman, di bawah Opening Hours & di atas Connect With Us. Heading/
    // Subheading boleh kosong (layout menyesuaikan tanpa jarak kosong),
    // TAPI tombolnya SELALU tampil apa pun isinya, dan SELALU menuju
        // halaman booking (bukan link yang bisa diatur Owner).
    // PERMINTAAN Owner (kuota booking bulanan habis): section INI (+
    // tombolnya) TIDAK dirender sama sekali kalau `kuotaHabis` -- pesan
    // pemeliharaan+link WA+link "Sudah booking?" sudah tampil di bawah
    // hero (lihat atas), jadi tidak ada ajakan booking baru di sini lagi. ----
    if (!kuotaHabis) {
    const bookCta = MugenUI.el("section", { class: "book-section book-cta book-reveal" });
    if (content.booking_cta_judul) bookCta.appendChild(MugenUI.el("h2", {}, content.booking_cta_judul));
    if (content.booking_cta_subjudul) bookCta.appendChild(MugenUI.el("div", { class: "subtitle" }, content.booking_cta_subjudul));
    const btnCta = MugenUI.el("button", { class: "btn-primary book-cta-btn", type: "button" },
      content.booking_cta_tombol_teks || "Book Appointment");
    btnCta.addEventListener("click", bukaWizard);
    tambahkanEfekRipple(btnCta);
    bookCta.appendChild(btnCta);
    // FITUR resiliensi "Sudah Booking?": link kecil di bawah tombol utama --
    // customer yang tidak sengaja menutup tab saat proses bayar bisa kembali
    // lewat sini (lihat renderSudahBooking() di atas).
    const linkSudahBooking = MugenUI.el("a", { href: "#", class: "book-sudah-booking-link" }, "Already booked? Check status here");
    linkSudahBooking.addEventListener("click", (e) => {
      e.preventDefault();
      root.innerHTML = "";
      renderSudahBooking(root);
    });
    bookCta.appendChild(linkSudahBooking);
    page.appendChild(bookCta);
    }

    // ---- Connect With Us -- section kecil (heading lebih kecil, layout
    // horizontal), HANYA Instagram/TikTok/WhatsApp, ikon HANYA tampil kalau
    // link-nya terisi, section-nya sendiri disembunyikan total kalau
    // semuanya kosong. ----
    const social = [];
    if (content.instagram) social.push({ label: "Instagram", href: content.instagram, svg: IKON_INSTAGRAM_SVG });
    if (content.tiktok) social.push({ label: "TikTok", href: content.tiktok, svg: IKON_TIKTOK_SVG });
    if (content.whatsapp) social.push({ label: "WhatsApp", href: `https://wa.me/${nomorKeFormatInternasional(content.whatsapp)}`, svg: IKON_WHATSAPP_SVG });
    if (social.length) {
      const connect = MugenUI.el("section", { class: "book-section book-connect book-reveal" });
      connect.appendChild(MugenUI.el("h2", {}, "Connect With Us"));
      const row = MugenUI.el("div", { class: "book-connect-row" });
      for (const s of social) {
        row.appendChild(MugenUI.el("a", {
          href: s.href, target: "_blank", rel: "noopener noreferrer", class: "book-connect-link",
          "aria-label": s.label, title: s.label, html: s.svg,
        }));
      }
      connect.appendChild(row);
      page.appendChild(connect);
    }

    // ---- Footer -- TIDAK ada lagi konten CMS (copyright/pesan/Privacy
    // Policy/Terms, semua sudah dihapus total sesuai instruksi) -- tidak
    // ada elemen footer apa pun di sini.

    // REVISI UI/UX Premium: reveal-on-scroll untuk section landing di atas
    // (About/Gallery/Visit/Hours/Book Appointment/Connect) -- dipanggil
    // TERAKHIR, setelah SEMUA section (yang datanya ada) sudah ter-append,
    // supaya observer melihat posisi akhir elemen yang sebenarnya.
    bookRevealObserve(page.querySelectorAll(".book-reveal"));
  }

  // ================= "SUDAH BOOKING?" (cek status via nomor WA) =================
  // FITUR resiliensi: customer yang tidak sengaja menutup tab saat proses
  // bayar bisa kembali lewat sini, masukkan nomor WA yang sama dipakai saat
  // booking -- SATU-SATUNYA key pencarian (konsisten dengan model trust yang
  // sudah ada: nomor WA SUDAH jadi identitas de facto booking selama ini).
  // Server (POST /api/public/booking/cek-status, routers/booking.py) HANYA
  // mencari booking TERBARU milik nomor itu (bukan riwayat penuh), dan
  // mengembalikan field berbeda tergantung fase (lihat ringkasan di bawah).
  function _salinTeksKeClipboard(teks) {
    try {
      navigator.clipboard.writeText(teks);
      MugenUI.toast("Copied.", "success");
    } catch (e) {
      MugenUI.toast("Failed to copy -- please copy manually.", "error");
    }
  }

  // Tampilan hasil cek status -- dipakai BERSAMA renderSudahBooking() (cek
  // lewat nomor WA, di bawah) DAN renderStatusToken() (link langsung per
  // booking dari pesan WhatsApp, lihat lebih bawah lagi) supaya KEDUA jalur
  // masuk selalu menampilkan hasil yang identik, satu tempat satu-satunya
  // yang tahu cara merender tiap `fase` (lihat docstring _bentuk_respons_
  // cek_status() di routers/booking.py untuk daftar lengkap fase). `body`
  // = kontainer yang sudah disiapkan pemanggil, `kembaliKeBeranda` =
  // callback kembali ke halaman utama (beda elemen tapi perilaku SAMA di
  // kedua pemanggil).
  function _renderHasilCekStatus(body, hasil, kembaliKeBeranda, {
    tampilkanTombolNavigasi = true, whatsappToko = null,
  } = {}) {
    // BUGFIX (laporan Owner, link langsung dari pesan WA): tombol "Back to
    // Home"/"Booking Baru" di sini memanggil `kembaliKeBeranda`, yang untuk
    // renderStatusToken() di bawah TIDAK mengubah URL sama sekali (token
    // tetap ada di address bar) -- render() ulang mendeteksi token itu
    // LAGI dan menampilkan halaman status yang SAMA, terlihat seperti
    // tombolnya tidak berfungsi. Owner memilih membuang tombolnya total
    // untuk jalur link (BUKAN memperbaiki navigasinya) -- `tampilkanTombolNavigasi:
    // false` (dipakai renderStatusToken()) membuat fungsi ini sama sekali
    // tidak menambahkan tombol tsb, di SEMUA fase. renderSudahBooking()
    // (jalur form nomor WA lama) TIDAK terpengaruh (defaultnya tetap true,
    // kembaliKeBeranda-nya sendiri memang sudah benar di sana).
    function tombolKembali(tawarkanBookingBaru) {
      if (tampilkanTombolNavigasi) {
        const actions = MugenUI.el("div", { class: "book-selesai-actions" });
        if (tawarkanBookingBaru) {
          const btnBaru = MugenUI.el("button", { class: "btn-primary", type: "button" }, "New Booking");
          tambahkanEfekRipple(btnBaru);
          btnBaru.addEventListener("click", kembaliKeBeranda);
          actions.appendChild(btnBaru);
        }
        const btnBeranda = MugenUI.el("button", { type: "button" }, "Back to Home");
        tambahkanEfekRipple(btnBeranda);
        btnBeranda.addEventListener("click", kembaliKeBeranda);
        actions.appendChild(btnBeranda);
        body.appendChild(actions);
      }
      tambahkanLinkBantuanWa();
    }

    // FITUR BARU (PERMINTAAN Owner): link kecil gaya "Lupa Kata Sandi?"
    // (reuse class .book-sudah-booking-link, lihat login.js) di SEMUA fase
    // (termasuk sudah selesai/dibatalkan) -- `whatsappToko` (nomor WA toko
    // dari Website Content > Connect With Us, lihat renderStatusToken())
    // kosong/gagal dimuat = link ini TIDAK ditampilkan sama sekali, bukan
    // link rusak.
    function tambahkanLinkBantuanWa() {
      if (!whatsappToko) return;
      body.appendChild(MugenUI.el("a", {
        href: `https://wa.me/${nomorKeFormatInternasional(whatsappToko)}`,
        target: "_blank", rel: "noopener noreferrer", class: "book-sudah-booking-link",
        style: "display:inline-flex;align-items:center;justify-content:center;gap:6px;width:100%;margin-top:14px;",
      }, [
        MugenUI.el("span", { style: "display:inline-flex;", html: IKON_WHATSAPP_SVG }),
        MugenUI.el("span", {}, "Having trouble with payment? Contact us"),
      ]));
    }

    // REVISI UI/UX "Dark Luxury" (PERMINTAAN Owner: halaman cek status
    // booking -- entry WA/nomor TELEPON dan entry link token keduanya
    // reuse _renderHasilCekStatus() ini -- ikut gaya yang sama dengan
    // Booking Summary/Booking Berhasil). `icon`+`varian` menentukan warna
    // lingkaran hero (reuse .book-dlx-success-icon sebagai basis ukuran/
    // animasi, lihat modifier --danger/--neutral di style.css -- TANPA
    // modifier = hijau sukses, SAMA PERSIS renderConfirmed()).
    function statusHero(icon, varian, judul, subjudul) {
      const kelasIkon = "book-dlx-success-icon" + (varian ? ` book-dlx-hero-icon--${varian}` : "");
      return MugenUI.el("div", { class: "book-confirmed-hero" }, [
        MugenUI.el("div", { class: kelasIkon, html: icon }),
        ...(judul ? [MugenUI.el("h2", {}, judul)] : []),   // judul kosong = tanpa heading
        MugenUI.el("div", { class: "subtitle" }, subjudul),
      ]);
    }

    // Chip nomor referensi -- SAMA PERSIS pola renderConfirmed() (klik
    // untuk menyalin). `null` kalau `nomor` kosong (beberapa fase lama
    // tidak selalu mengembalikan nomor_transaksi).
    function refChipStatus(nomor) {
      if (!nomor) return null;
      const chip = MugenUI.el("button", { type: "button", class: "book-appt-ref-chip" }, [
        MugenUI.el("span", { class: "book-icon-inline", html: IKON_FILE_SVG }),
        MugenUI.el("span", {}, `Ref. ${nomor}`),
        MugenUI.el("span", { class: "book-icon-inline", html: IKON_SALIN_SVG }),
      ]);
      chip.addEventListener("click", () => _salinTeksKeClipboard(nomor));
      return MugenUI.el("div", { style: "text-align:center;" }, [chip]);
    }

    // Kartu "Detail Booking" Dark Luxury (dipakai fase "selesai"/
    // "menunggu_manual"/"menunggu_gateway") -- SAMA PERSIS struktur kartu
    // "Detail Booking" di renderConfirmed(), badge status warnanya
    // mengikuti `labelStatus`/`varianBadge` ("success" = hijau default
    // .book-status-badge, "neutral" = modifier abu-abu untuk fase
    // menunggu). `ekstra` (opsional) = elemen tambahan ditaruh SETELAH
    // baris Total (dipakai menunggu_manual/menunggu_gateway untuk
    // menampilkan QRIS/VA).
    function kartuDetailBooking(hasil, labelStatus, varianBadge, ekstra) {
      const jumlahLayanan = hitungJumlahLayanan(hasil.daftar_service);
      // PERMINTAAN Owner (kartu "Detail Booking" masih muncul berkotak
      // walau PR penghilangan kartu sudah jalan): class generik "card"
      // (lihat style.css::.card -- background/border/shadow/padding
      // SENDIRI, terpisah dari .book-appt-card) ketinggalan di sini,
      // jadi kotaknya tetap kepasang walau .book-appt-card sendiri sudah
      // polos. Dihapus -- SAMA PERSIS perlakuan apptCard() (Booking
      // Summary) yang dari awal TIDAK pernah pakai class "card" ini.
      return MugenUI.el("div", { class: "book-appt-card" }, [
        MugenUI.el("div", { class: "book-appt-section-title" }, [
          MugenUI.el("span", { class: "book-dlx-icon-badge", html: IKON_KALENDER_SVG }),
          MugenUI.el("span", { style: "flex:1;" }, "Booking Details"),
          labelStatus
            ? MugenUI.el("span", { class: "book-status-badge" + (varianBadge ? ` book-status-badge--${varianBadge}` : "") }, labelStatus)
            : null,
        ]),
        apptSection(null, [
          apptRow("Barber", hasil.nama_barber),
          apptRow("Date", MugenUI.formatTanggal(hasil.tanggal)),
          apptRow("Time", hasil.jam_mulai),
        ]),
        apptSection("Service", [apptRow(hasil.daftar_service, `${jumlahLayanan} service${jumlahLayanan > 1 ? "s" : ""}`)], IKON_RAZOR_SVG),
        MugenUI.el("div", { class: "book-appt-total" }, [
          MugenUI.el("span", {}, "Total"),
          MugenUI.el("span", { class: "book-appt-total-value" }, MugenUI.formatRupiah(hasil.total_harga)),
        ]),
        ...(ekstra || []),
      ]);
    }

    function renderHasil(hasil) {
      body.innerHTML = "";
      if (!hasil.ditemukan) {
        body.appendChild(statusHero(IKON_INFO_SVG, "neutral", "Booking Not Found",
          "No booking was found for that WhatsApp number/link."));
        tombolKembali();
        return;
      }
      if (hasil.fase === "dibatalkan") {
        body.appendChild(statusHero(IKON_SILANG_SVG, "danger", "Booking Cancelled",
          "This booking has been cancelled. Please make a new booking."));
        tombolKembali(true);
        return;
      }
      if (hasil.fase === "lewat") {
        body.appendChild(statusHero(IKON_KALENDER_CENTANG_SVG, "neutral", "Appointment Completed",
          "This booking's schedule has passed. Want to make a new booking?"));
        tombolKembali(true);
        return;
      }
      if (hasil.fase === "menunggu_manual") {
        const kontenItems = [];
        if (hasil.qris_url) {
          kontenItems.push(MugenUI.el("div", { class: "book-qris-wrap" },
            MugenUI.el("img", { src: MUGEN_API_BASE + hasil.qris_url, class: "book-qris-img", alt: "QRIS" })));
        }
        if (hasil.qris_merchant_nama) kontenItems.push(MugenUI.el("div", { style: "margin-top:8px;" }, hasil.qris_merchant_nama));
        if (hasil.metode_instruksi) kontenItems.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:4px;" }, hasil.metode_instruksi));
        body.appendChild(statusHero(IKON_DOMPET_SVG, "neutral", "Awaiting Payment Verification",
          "Complete the payment, then wait for our confirmation."));
        body.appendChild(refChipStatus(hasil.nomor_transaksi));
        body.appendChild(kartuDetailBooking(hasil, "Pending", "neutral", [
          MugenUI.el("div", { class: "book-appt-section", style: "border-top:1px solid var(--border);margin-top:14px;padding-top:14px;text-align:center;" }, kontenItems),
        ]));
        tombolKembali();
        return;
      }
      if (hasil.fase === "menunggu_gateway") {
        renderGatewayWaiting(hasil);
        return;
      }
      // fase === "selesai" (sudah diverifikasi/dibayar, metode apa pun)
      body.appendChild(statusHero(IKON_KALENDER_CENTANG_SVG, null, "Booking Confirmed",
        "Your booking has been confirmed."));
      body.appendChild(refChipStatus(hasil.nomor_transaksi));
      body.appendChild(kartuDetailBooking(hasil, "Accepted", null));
      tombolKembali();
    }

    // Menunggu Payment Gateway (VA/QRIS) -- SAMA PERSIS alur polling/countdown
    // akurat di renderFaseWaiting() wizard booking baru (lihat di bawah),
    // supaya countdown TIDAK reset walau customer baru kembali lewat sini.
    function renderGatewayWaiting(hasil) {
      body.innerHTML = "";
      body.appendChild(statusHero(IKON_DOMPET_SVG, "neutral",
        hasil.channel === "qris" ? "" : "Awaiting Payment Confirmation",   // QRIS: tulisan judul dihapus (permintaan Owner)
        "Complete the payment using the info below."));
      body.appendChild(refChipStatus(hasil.nomor_transaksi));
      const statusLabelEl = MugenUI.el("div", { class: "subtitle" }, "Waiting for payment to be completed.");
      const sisaAwal = Math.max(0, hasil.gateway_detik_tersisa || 0);
      const countdownEl = MugenUI.el("div", { class: "book-countdown" },
        `${String(Math.floor(sisaAwal / 60)).padStart(2, "0")}:${String(sisaAwal % 60).padStart(2, "0")}`);
      // PERBAIKAN Tombol "I've Paid" (konsisten di seluruh alur
      // pembayaran): disembunyikan DEFAULT -- selama auto-poll di bawah
      // masih berjalan, tombol manual tidak perlu tampil. Baru ditampilkan
      // (lihat pollTimer di bawah) kalau 10x percobaan habis DAN status
      // terbaru dicek ULANG sesaat sebelumnya masih PENDING.
      // PERMINTAAN Owner (revisi): tombol "I've Paid" SELALU tampil sejak layar tunggu terbuka (dulu disembunyikan sampai
      // polling otomatis 10x habis). Tombol hanya memicu cek ulang ke provider (bukan klaim status dari customer).
      const btnSudahBayar = MugenUI.el("button", { type: "button", class: "book-btn-pill book-bayar-btn" }, [MugenUI.el("span", { class: "book-bayar-btn-ikon", html: MugenIcons.statusCheck }), "I've Paid"]);
      tambahkanEfekRipple(btnSudahBayar);

      const kontenItems = [];
      if (hasil.channel === "va") {
        kontenItems.push(MugenUI.el("div", { class: "subtitle" },
          hasil.channel_code ? `Virtual Account ${MugenUI.bankNamaLengkap(hasil.channel_code, hasil.va_bank_label)}` : "Virtual Account"));
        const nomorRow = MugenUI.el("div", { style: "display:flex;align-items:center;gap:8px;justify-content:center;margin-top:4px;" }, [
          MugenUI.el("div", { style: "font-size:22px;font-weight:700;letter-spacing:1px;" }, hasil.va_number || "-"),
        ]);
        const btnSalin = MugenUI.el("button", { type: "button", class: "book-download-qris-btn" }, "Copy Number");
        tambahkanEfekRipple(btnSalin);
        btnSalin.addEventListener("click", () => _salinTeksKeClipboard(hasil.va_number || ""));
        nomorRow.appendChild(btnSalin);
        kontenItems.push(nomorRow);
        kontenItems.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
          "Transfer the EXACT Total Payment amount below to this Virtual Account number via m-banking/ATM."));
      } else if (hasil.channel === "qris") {
        if (hasil.qr_url) {
          kontenItems.push(...kartuQrisGatewayBooking(hasil.qr_url));
          kontenItems.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
            "Scan the QR code above using any e-wallet/m-banking app that supports QRIS."));
        } else if (hasil.qr_content) {
          const btnBukaQris = MugenUI.el("button", { type: "button", class: "book-download-qris-btn" }, "Open QRIS Page");
          tambahkanEfekRipple(btnBukaQris);
          btnBukaQris.addEventListener("click", () => window.open(hasil.qr_content, "_blank"));
          kontenItems.push(btnBukaQris);
          kontenItems.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
            "Click the button above to open the provider's QRIS payment page, then scan the QR code using any e-wallet/m-banking app that supports QRIS."));
        }
      } else if (hasil.channel === "direct_debit") {
        // FITUR BARU E-Wallet via Direct Debit (BELUM TERUJI ke Faspay) --
        // pola SAMA PERSIS isiKontenSnapWaiting(), lihat catatan di sana.
        kontenItems.push(MugenUI.el("div", { class: "subtitle" }, hasil.ewallet_label || "E-Wallet"));
        if (hasil.ewallet_deeplink_url) {
          const btnBukaEwallet = MugenUI.el("button", { type: "button", class: "book-download-qris-btn" }, "Open E-Wallet Payment");
          tambahkanEfekRipple(btnBukaEwallet);
          btnBukaEwallet.addEventListener("click", () => window.open(hasil.ewallet_deeplink_url, "_blank"));
          kontenItems.push(btnBukaEwallet);
        }
        kontenItems.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
          "Click the button above to open your e-wallet app and complete the payment."));
      }

      body.appendChild(kartuDetailBooking(hasil, "Pending", "neutral", [
        MugenUI.el("div", { class: "book-appt-section", style: "border-top:1px solid var(--border);margin-top:14px;padding-top:14px;text-align:center;" },
          [statusLabelEl, barBayarBooking(countdownEl, btnSudahBayar)]),
        MugenUI.el("div", { class: "book-appt-section", style: "text-align:center;" }, kontenItems),
      ]));
      tambahkanLinkBantuanWa();

      function terapkanStatusTerbaru(status) {
        if (status.status === "PAID") {
          clearInterval(pollTimer); clearInterval(countdownTimer);
          MugenUI.toast("Payment successful.", "success", { force: true });
          renderHasil({ ...hasil, fase: "selesai" });
          return true;
        }
        if (["FAILED", "CANCELLED", "EXPIRED"].includes(status.status)) {
          clearInterval(pollTimer); clearInterval(countdownTimer);
          renderHasil({ ...hasil, fase: "dibatalkan" });
          return true;
        }
        return false;
      }

      // BUGFIX PERFORMA (audit "susuri menyeluruh" -- "tambah max-attempts
      // di polling frontend"): guard DOM di atas tidak mencegah polling
      // jalan selamanya kalau customer membiarkan tab ini terbuka terus
      // (BUKAN ditutup) sampai server terus membalas error/PENDING tanpa
      // henti -- batas 400 percobaan (~20 menit di interval 3 detik,
      // melebihi jendela gateway 15 menit) sebagai jaring pengaman, BUKAN
      // mengubah kapan transaksi dianggap kedaluwarsa (itu tetap murni
      // keputusan server).
      let percobaanPollGateway = 0;
      // PERMINTAAN Owner (audit polling, batasi semua jadi 10 kali
      // percobaan): interval TIDAK berubah (3 detik) -- countdown 15
      // menit TETAP jalan seperti biasa walau auto-poll berhenti lebih
      // awal; tombol manual "I've Paid" (disembunyikan default, lihat di
      // atas) baru ditampilkan begitu 10x ini habis.
      // PERBAIKAN (anti request bertumpuk): isPollingGateway mencegah tick
      // ini jalan dobel kalau fetch tick sebelumnya belum selesai.
      const MAKS_PERCOBAAN_POLL_GATEWAY = 10;
      let isPollingGateway = false;
      const pollTimer = setInterval(async () => {
        if (!document.body.contains(countdownEl)) { clearInterval(pollTimer); return; }
        if (isPollingGateway) return;
        isPollingGateway = true;
        try {
          const sudahHabis = ++percobaanPollGateway > MAKS_PERCOBAAN_POLL_GATEWAY;
          if (sudahHabis) clearInterval(pollTimer);
          let status;
          try {
            status = await MugenApi.get(`/api/public/booking/snap-status/${hasil.payment_reference}`);
          } catch (e) {
            if (sudahHabis) {
              statusLabelEl.textContent = "Not detected automatically yet -- tap \"I've Paid\" after you've completed the payment.";
              btnSudahBayar.style.display = "";
            }
            return;
          }
          if (terapkanStatusTerbaru(status)) return; // PAID/terminal -- sudah pindah fase, tombol otomatis hilang
          if (sudahHabis) {
            statusLabelEl.textContent = "Not detected automatically yet -- tap \"I've Paid\" after you've completed the payment.";
            btnSudahBayar.style.display = "";
          } else if (status.status === "PENDING") {
            statusLabelEl.textContent = "Payment is being processed by the provider…";
          }
        } finally {
          isPollingGateway = false;
        }
      }, 3000);

      btnSudahBayar.addEventListener("click", async () => {
        if (!document.body.contains(countdownEl)) return;
        try {
          const status = await MugenUI.withButtonLoading(btnSudahBayar,
            () => MugenApi.post(`/api/public/booking/snap-cek-ulang/${hasil.payment_reference}`));
          if (!terapkanStatusTerbaru(status)) {
            statusLabelEl.textContent = "Payment not detected yet -- try again after you've completed the payment.";
          }
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });

      const deadline = Date.now() + sisaAwal * 1000;
      const countdownTimer = setInterval(() => {
        if (!document.body.contains(countdownEl)) { clearInterval(countdownTimer); return; }
        const sisaMs = deadline - Date.now();
        if (sisaMs <= 0) {
          clearInterval(countdownTimer);
          countdownEl.textContent = "00:00";
          MugenApi.get(`/api/public/booking/snap-status/${hasil.payment_reference}`).then(terapkanStatusTerbaru).catch(() => {});
          return;
        }
        const sisaDetik = Math.floor(sisaMs / 1000);
        const mm = String(Math.floor(sisaDetik / 60)).padStart(2, "0");
        const ss = String(sisaDetik % 60).padStart(2, "0");
        countdownEl.textContent = `${mm}:${ss}`;
        countdownEl.classList.toggle("book-countdown-urgent", sisaDetik < 60);
      }, 1000);
    }

    renderHasil(hasil);
  }

  async function renderSudahBooking(root) {
    if (typeof MugenTheme !== "undefined") MugenTheme.forceLight();
    document.body.classList.add("book-public-active");
    const page = MugenUI.el("div", { class: "book-public book-wizard-enter" });
    root.appendChild(page);
    let body = MugenUI.el("div", { class: "book-body" });
    page.appendChild(MugenUI.el("div", { class: "book-body-viewport" }, body));

    function kembaliKeBeranda() {
      root.innerHTML = "";
      render(root);
    }

    function renderForm() {
      body.innerHTML = "";
      body.appendChild(MugenUI.el("h2", {}, "Check Booking Status"));
      body.appendChild(MugenUI.el("div", { class: "subtitle" },
        "Enter the WhatsApp number you used when booking."));
      const inputWa = MugenUI.el("input", { type: "tel", placeholder: "+62 8xx-xxxx-xxxx" });
      const errorBox = MugenUI.el("div", { class: "login-error" });
      body.appendChild(MugenUI.el("label", {}, "WhatsApp Number"));
      body.appendChild(inputWa);
      body.appendChild(errorBox);
      const btnCek = MugenUI.el("button", { class: "btn-primary", type: "button", style: "width:100%;margin-top:16px;" }, "Check Status");
      tambahkanEfekRipple(btnCek);
      btnCek.addEventListener("click", async () => {
        errorBox.textContent = "";
        if (!inputWa.value.trim()) { errorBox.textContent = "WhatsApp number is required."; return; }
        try {
          const hasil = await MugenUI.withButtonLoading(btnCek,
            () => MugenApi.post("/api/public/booking/cek-status", { whatsapp: inputWa.value.trim() }));
          _renderHasilCekStatus(body, hasil, kembaliKeBeranda);
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
      body.appendChild(btnCek);
      const btnBatal = MugenUI.el("button", { type: "button", style: "width:100%;margin-top:8px;" }, "< Back to Home");
      btnBatal.addEventListener("click", kembaliKeBeranda);
      body.appendChild(btnBatal);
    }

    renderForm();
  }

  // ================= LINK CEK STATUS BOOKING LANGSUNG (dari pesan WA) =====
  // FITUR BARU (PERMINTAAN Owner): entry point KEDUA ke tampilan hasil cek
  // status yang SAMA PERSIS dengan renderSudahBooking() di atas (reuse
  // _renderHasilCekStatus()) -- bedanya di sini TIDAK ADA form isi nomor WA
  // sama sekali, token dari URL (disisipkan otomatis ke pesan WhatsApp,
  // lihat ambilTokenStatusDariUrl() di atas) sudah cukup untuk langsung
  // menemukan booking SPESIFIK yang dimaksud (lihat routers/booking.py::
  // public_cek_status_token()).
  async function renderStatusToken(root, token) {
    if (typeof MugenTheme !== "undefined") MugenTheme.forceLight();
    document.body.classList.add("book-public-active");
    const page = MugenUI.el("div", { class: "book-public book-wizard-enter" });
    root.appendChild(page);
    const body = MugenUI.el("div", { class: "book-body" });
    page.appendChild(MugenUI.el("div", { class: "book-body-viewport" }, body));

    body.appendChild(spinnerBooking(44, 200));
    let hasil;
    try {
      hasil = await MugenApi.get(`/api/public/booking/status/${encodeURIComponent(token)}`);
    } catch (e) {
      body.innerHTML = "";
      body.appendChild(errorStateRetry(
        e.detail && e.detail.detail ? e.detail.detail : e.message,
        () => renderStatusToken(root, token),
      ));
      return;
    }
    // FITUR BARU (PERMINTAAN Owner): nomor WA toko (Website Content >
    // Connect With Us) untuk link "Ada kendala pembayaran? Hubungi kami"
    // -- "best effort", gagal dimuat TIDAK BOLEH menghalangi tampilan
    // status utama (sudah berhasil di atas), link-nya cukup tidak muncul
    // (lihat _renderHasilCekStatus()::tambahkanLinkBantuanWa()).
    let whatsappToko = null;
    try {
      const content = await MugenApi.get("/api/website/content");
      whatsappToko = content.whatsapp || null;
    } catch (e) { /* lewati -- link bantuan cukup tidak tampil */ }
    body.innerHTML = "";
    // BUGFIX (PERMINTAAN Owner): tombol "Back to Home"/"Booking Baru"
    // dibuang total untuk jalur link langsung ini (tampilkanTombolNavigasi:
    // false) -- lihat komentar panjang di _renderHasilCekStatus() untuk
    // alasan lengkapnya (kembaliKeBeranda tidak bisa benar-benar
    // meninggalkan halaman ini selama token masih ada di URL).
    _renderHasilCekStatus(body, hasil, null, { tampilkanTombolNavigasi: false, whatsappToko });
  }

  // ================= WIZARD BOOKING =================
  async function renderWizard(root) {
    if (typeof MugenTheme !== "undefined") MugenTheme.forceLight();
    document.body.classList.add("book-public-active");
    const page = MugenUI.el("div", { class: "book-public book-wizard-enter" });
    root.appendChild(page);

    const wizardHeader = MugenUI.el("div", { class: "book-wizard-header" });
    page.appendChild(wizardHeader);

    const bodyViewport = MugenUI.el("div", { class: "book-body-viewport" });
    let body = MugenUI.el("div", { class: "book-body" });
    bodyViewport.appendChild(body);
    page.appendChild(bodyViewport);
    body.appendChild(spinnerBooking(44, 240)); // spinner selagi barbers/services/pengaturan dimuat

    // PERMINTAAN Owner: backend (Render free-tier) bisa "tidur" di luar jam
    // operasional -- request pertama ke endpoint /pengaturan di bawah jadi
    // yang membangunkannya (cold start, puluhan detik). Kalau lewat batas
    // waktu ini TANPA pesan apa pun, customer bisa mengira halaman error/
    // nge-hang. Pesan HANYA muncul kalau memang lambat (timer dibatalkan di
    // bawah begitu respons pertama datang) -- loading normal (backend sudah
    // bangun) tidak pernah menampilkannya sama sekali.
    const pesanServerLambatTimer = setTimeout(() => {
      body.appendChild(MugenUI.el("div", {
        style: "text-align:center;color:var(--text-dim);font-size:13px;margin-top:12px;padding:0 16px;",
      }, "Loading is slower outside operating hours. Please wait a moment for the server to return to normal."));
    }, 3000);

    // ---- state ----
    let step = 1;
    const TOTAL_STEP = 6; // Choose Barber, Choose Service, Select Date, Select Time, Your Details, Payment
    let pengaturan = null, barbers = [], services = [];
    // FITUR BARU (PERMINTAAN Owner): Syarat & Ketentuan Booking Online --
    // best-effort, SAMA POLA seperti whatsappToko di renderStatusToken()
    // (lihat atas): gagal dimuat TIDAK BOLEH menghalangi wizard booking,
    // link-nya cukup tidak tampil (lihat renderFaseMetode()).
    let syaratKetentuanBooking = null;
    let calendarShown = new Date(); // bulan yang lagi ditampilkan di kalender
    const state = {
      barberId: null, barberNama: "",
      tanggal: null,
      jam: null,
      serviceIds: [],
      nama: "", whatsapp: "",
      metode: null,
      // Migrasi Faspay SNAP Advance: sub-pilihan channel ("va"/"qris") saat
      // metode "gateway" dipilih -- lihat renderFaseMetode()/buatPayloadBooking().
      channel: null,
      // Fitur multi-bank VA: bank yang dipilih customer saat channel="va"
      // (mis. "702"=BCA) -- WAJIB diisi sebelum Confirm bisa ditekan.
      bankCode: null,
    };

    // AUDIT (enforcement paket/subscription): /barbers & /services SEKARANG
    // ikut digerbang "booking_online" di backend (sebelumnya bocor ke
    // tenant mana pun tanpa fitur ini -- lihat
    // routers/booking.py::_pastikan_booking_online_aktif()) -- jadi
    // TIDAK BOLEH lagi dipanggil bersamaan dengan /pengaturan di SATU
    // Promise.all (kalau fiturnya nonaktif, keduanya akan 403 dan
    // menjatuhkan seluruh wizard ke pesan error generik alih-alih pesan
    // ramah "Booking online belum tersedia" di bawah). /pengaturan +
    // MugenBrand.refresh() dulu (KEDUANYA tidak pernah digerbang fitur
    // ini), baru /barbers + /services kalau memang aktif.
    try {
      [pengaturan] = await Promise.all([
        MugenApi.get("/api/public/booking/pengaturan"),
        MugenBrand.refresh(),
      ]);
    } catch (e) {
      clearTimeout(pesanServerLambatTimer);
      body.innerHTML = ""; // buang skeleton sebelum tampilkan error
      body.appendChild(errorStateRetry("Failed to load the booking form: " + e.message, () => { root.innerHTML = ""; renderWizard(root); }));
      return;
    }
    clearTimeout(pesanServerLambatTimer);

    // Feature Gating "booking_online": paket tenant ini tidak menyertakan
    // fitur ini -- endpoint /pengaturan sengaja membalas payload PENDEK
    // {"booking_online": false} (lihat routers/booking.py::public_pengaturan),
    // tampilkan pesan ramah alih-alih lanjut ke Step 1 (Choose Barber).
    if (pengaturan.booking_online === false) {
      body.innerHTML = ""; // buang skeleton sebelum tampilkan pesan
      body.appendChild(MugenUI.el("div", { class: "card" }, "Online booking is not yet available for this store."));
      return;
    }

    try {
      const content = await MugenApi.get("/api/website/content");
      syaratKetentuanBooking = content.syarat_ketentuan_booking || null;
    } catch (e) { /* lewati -- link Syarat & Ketentuan cukup tidak tampil */ }

    try {
      [barbers, services] = await Promise.all([
        MugenApi.get("/api/public/booking/barbers"),
        MugenApi.get("/api/public/booking/services"),
      ]);
    } catch (e) {
      body.innerHTML = ""; // buang skeleton sebelum tampilkan error
      body.appendChild(errorStateRetry("Failed to load the booking form: " + e.message, () => { root.innerHTML = ""; renderWizard(root); }));
      return;
    }

    const identitas = MugenBrand.get();

    // Header wizard SENGAJA ringkas (logo/nama kecil + link kembali ke
    // Beranda) -- Hero besar sudah ditampilkan di landing page, tidak perlu
    // diulang di sini.
    wizardHeader.innerHTML = "";
    const wizardBrandRow = MugenUI.el("div", { class: "book-wizard-brand" });
    // PERMINTAAN Owner: lihat catatan panjang di Hero di atas -- logo tab
    // Branding juga tidak ditampilkan di header wizard ini.
    wizardBrandRow.appendChild(MugenUI.el("span", {}, identitas.nama_barbershop || "Rivoir"));
    wizardHeader.appendChild(wizardBrandRow);

    // ---- animasi perpindahan step: SAMA PERSIS dengan transisi antar menu
    // aplikasi (fade-in opacity murni, 300ms, lihat mugen-content-fade-in di
    // style.css) -- bukan animasi baru. router.js memicu animasi itu dengan
    // selalu membuat <main class="content"> BARU tiap navigasi (shell()),
    // jadi di sini dipakai teknik yang SAMA: `body` dibuat ulang (bukan
    // innerHTML="") tiap ganti step supaya kelas .book-step-fade-in
    // ter-trigger otomatis oleh browser. transitioning=true selama animasi
    // berjalan supaya klik ganda/step lain tidak nyelonong di tengah jalan.
    let transitioning = false;
    const ANIM_MS = 300;

    function prefersReducedMotion() {
      return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    // ---- riwayat browser: tiap masuk step 1-6 (SEBELUM booking benar-benar
    // dikirim ke server, lihat renderPayment()) push satu history state,
    // supaya tombol Back Android/Swipe Back iPhone/Browser Back bisa mundur
    // SATU step demi step (transisi sama seperti tombol Change di layar,
    // TIDAK reload/rerender halaman, state booking tetap tersimpan) sampai
    // akhirnya keluar wizard kembali ke landing page. SENGAJA TIDAK push
    // state untuk step 7/fase pembayaran -- booking sudah terkirim ke server
    // di titik itu, jadi Back dari sana cukup kembali ke Ringkasan Booking
    // (step 6) tanpa mengubah alur pengiriman booking itu sendiri.
    function pushHistoryStep(n) {
      history.pushState({ mugenBookStep: n }, "");
    }

    function onPopState(e) {
      // SENGAJA TIDAK menjaga `transitioning` di sini (beda dari goto(),
      // yang memang menjaganya untuk debounce klik ganda pada tombol di
      // layar) -- tombol Back Android/Swipe Back iPhone/Browser Back adalah
      // aksi OS yang browser SUDAH memprosesnya (history sudah berpindah),
      // jadi event ini TIDAK BOLEH diabaikan sekalipun sedang di tengah
      // animasi step sebelumnya (kalau diabaikan, tombol Back terasa
      // "tidak berfungsi" sampai ditekan lagi) -- renderAll()/
      // gantiBodyDenganFade() aman dipanggil susulan begitu (murni ganti
      // elemen `body`, tidak ada state yang rusak kalau dipanggil dua kali
      // berdekatan).
      const st = e.state;
      if (st && typeof st.mugenBookStep === "number") {
        if (st.mugenBookStep === step) return;
        step = st.mugenBookStep;
        renderAll("mundur");
      } else {
        window.removeEventListener("popstate", onPopState);
        root.innerHTML = "";
        render(root);
      }
    }
    window.addEventListener("popstate", onPopState);

    function goto(n) {
      if (transitioning || n === step) return;
      const arah = n > step ? "maju" : "mundur";
      step = n;
      if (n <= 6) pushHistoryStep(n);
      renderAll(arah);
    }

    function renderStepBody() {
      if (step === 1) renderChooseBarber();
      else if (step === 2) renderChooseService();
      else if (step === 3) renderSelectDate();
      else if (step === 4) renderSelectTime();
      else if (step === 5) renderYourDetails();
      else if (step === 6) renderPayment();
      else if (step === 7) renderConfirmed();
    }

    function renderAll(arah) {
      if (!arah || prefersReducedMotion()) {
        body.innerHTML = "";
        renderStepBody();
      } else {
        gantiBodyDenganFade();
      }
      window.scrollTo(0, 0);
    }

    // Body DIBUAT ULANG (bukan innerHTML="") -- elemen baru otomatis
    // ter-fade-in oleh CSS (persis mekanisme .content di router.js), body
    // lama langsung dilepas (BUKAN menunggu animasi keluar) supaya tidak ada
    // flash putih/kedip: background page & card sudah konsisten di kedua step.
    function gantiBodyDenganFade() {
      transitioning = true;
      page.classList.add("book-nav-disabled");
      const bodyLama = body;
      body = MugenUI.el("div", { class: "book-body book-step-fade-in" });
      bodyViewport.appendChild(body);
      renderStepBody();
      bodyLama.remove();
      setTimeout(() => {
        transitioning = false;
        page.classList.remove("book-nav-disabled");
      }, ANIM_MS);
    }

    // ================= STEP 1: CHOOSE BARBER =================
    function renderChooseBarber() {
      body.appendChild(MugenUI.el("h2", {}, "Choose Barber"));
      const grid = MugenUI.el("div", { class: "book-barber-grid" });
      for (const b of barbers) {
        // PERMINTAAN OWNER: barber yang libur HARI INI (b.libur_hari_ini)
        // TETAP bisa diklik -- cuma info "Off today", bukan diblokir total
        // seperti sebelumnya. Customer lanjut ke Step 3 (kalender) dan
        // pilih tanggal lain yang barber ini tidak libur; kalender/Step 4
        // sudah menangani sendiri kalau tanggal yang akhirnya dipilih
        // ternyata hari libur barber ini (lihat data.barber_libur di bawah).
        const card = MugenUI.el("button", {
          class: "book-barber-card",
          type: "button",
        }, [
          b.foto_url
            ? MugenUI.el("img", { src: MUGEN_API_BASE + b.foto_url, class: "book-barber-foto", alt: b.nama })
            : MugenUI.el("div", { class: "book-barber-foto book-barber-foto-kosong" }, b.nama.charAt(0).toUpperCase()),
          // PERMINTAAN Owner: keterangan libur di SAMPING nama -- "Mifta (off today)".
          MugenUI.el("div", { class: "book-barber-nama" }, [
            b.nama,
            ...(b.libur_hari_ini ? [MugenUI.el("span", { class: "book-barber-status" }, " (off\u00A0today)")] : []),
          ]),
        ]);
        card.addEventListener("click", () => {
          state.barberId = b.id;
          state.barberNama = b.nama;
          goto(2);
        });
        grid.appendChild(card);
      }
      if (barbers.length) {
        body.appendChild(grid);
      } else {
        body.appendChild(kosongState("✂️", "No barbers available for booking right now."));
      }
      body.appendChild(paginationDots(1, TOTAL_STEP));
    }

    // ================= STEP 2: CHOOSE SERVICE (boleh lebih dari satu) =================
    // REVISI: dipindah dari posisi 4 (setelah Date/Time) ke posisi 2 --
    // dengan service sudah diketahui SEBELUM Date/Time dipilih, Step 4
    // (Select Time) bisa langsung menghitung slot yang duration-aware sejak
    // awal, jadi tidak perlu lagi re-validasi jam terpakai SETELAH memilih
    // service seperti alur lama (lihat renderSelectTime()).
    function renderChooseService() {
      body.appendChild(MugenUI.el("h2", {}, "Choose Service"));
      const listBox = MugenUI.el("div", { class: "book-service-list" });
      const totalBox = MugenUI.el("div", { class: "book-service-total" });
      const errorBox = MugenUI.el("div", { class: "login-error" });

      function updateTotal() {
        const dipilih = services.filter((s) => state.serviceIds.includes(s.id));
        const totalHarga = dipilih.reduce((a, s) => a + s.harga, 0);
        const totalDurasi = dipilih.reduce((a, s) => a + s.durasi_menit, 0);
        totalBox.innerHTML = "";
        if (dipilih.length) {
          totalBox.appendChild(MugenUI.el("div", {}, `${dipilih.length} service(s) selected — Total ${MugenUI.formatRupiah(totalHarga)} (±\u00A0${totalDurasi}\u00A0min)`));
        }
      }

      for (const s of services) {
        const checkbox = MugenUI.el("input", { type: "checkbox" });
        checkbox.checked = state.serviceIds.includes(s.id);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) state.serviceIds.push(s.id);
          else state.serviceIds = state.serviceIds.filter((id) => id !== s.id);
          updateTotal();
        });
        const row = MugenUI.el("label", { class: "book-service-row" }, [
          checkbox,
          MugenUI.el("div", { class: "book-service-info" }, [
            MugenUI.el("div", {}, s.nama),
            MugenUI.el("div", { class: "subtitle" }, `${MugenUI.formatRupiah(s.harga)} · ${s.durasi_menit} min`),
          ]),
        ]);
        listBox.appendChild(row);
      }
      body.appendChild(listBox);
      updateTotal();
      // REVISI: link "‹ Change Barber" di atas step diganti "< Back" tunggal
      // di bawah, tepat di atas indikator lingkaran, rata kiri -- sama
      // seperti Booking Summary (lihat renderFasePilihMetode()).
      body.appendChild(MugenUI.el("div", { class: "book-nav-row" }, [
        MugenUI.el("button", { type: "button", onclick: () => goto(1) }, "< Back"),
      ]));
      body.appendChild(paginationDots(2, TOTAL_STEP));

      const btnLanjut = MugenUI.el("button", { class: "btn-primary", type: "button", style: "width:100%;" }, "Continue");
      tambahkanEfekRipple(btnLanjut);
      btnLanjut.addEventListener("click", () => {
        errorBox.textContent = "";
        if (!state.serviceIds.length) {
          errorBox.textContent = "Please select at least one service.";
          return;
        }
        goto(3);
      });
      // PERMINTAAN Owner: daftar service makin panjang kalau jumlah layanan
      // banyak -- ringkasan total + tombol Continue DIGABUNG jadi satu bar
      // yang nempel (sticky) di bawah layar, SELALU kelihatan tanpa perlu
      // scroll cari tombolnya, terlepas sepanjang apa pun listBox di atas
      // (yang sekarang scroll SENDIRI, lihat .book-service-list di
      // style.css). Back-link & stepper dots TETAP di alur normal (ikut
      // scroll bersama listBox), hanya ringkasan+tombol yang sticky.
      body.appendChild(MugenUI.el("div", { class: "book-sticky-bar" }, [totalBox, errorBox, btnLanjut]));
    }

    // ================= STEP 3: SELECT DATE (kalender visual) =================
    function renderSelectDate() {
      body.appendChild(MugenUI.el("h2", {}, `Select Date — ${state.barberNama}`));
      const minDate = todayIso();
      const maxDate = tambahHari(todayIso(), pengaturan.maksimal_hari_kedepan);
      const hariOperasional = pengaturan.hari_operasional || HARI_KEY;
      const tokoLiburSet = new Set(pengaturan.toko_libur_tanggal || []);

      // PERMINTAAN Owner: jalan pintas 7 hari ke depan di atas kalender
      // bulan penuh -- sebagian besar booking memang untuk minggu ini,
      // kalender bulan penuh butuh lebih banyak tap untuk kasus itu.
      // Aturan nonaktif SAMA PERSIS sel kalender di bawah (hari
      // operasional + toko libur), kalender penuh tetap ada sebagai
      // "pilih tanggal lain" untuk booking lebih jauh ke depan.
      const stripBox = MugenUI.el("div", { class: "book-date-strip" });
      for (let i = 0; i < 7; i++) {
        const iso = tambahHari(minDate, i);
        if (iso > maxDate) break;
        const [yy, mm, dd] = iso.split("-").map(Number);
        const d = new Date(yy, mm - 1, dd);
        const hariIni = HARI_KEY[d.getDay()];
        const nonaktif = !hariOperasional.includes(hariIni) || tokoLiburSet.has(iso);
        const chip = MugenUI.el("button", {
          type: "button",
          class: "book-date-strip-chip" + (nonaktif ? " disabled" : "") + (iso === state.tanggal ? " selected" : ""),
        }, [
          MugenUI.el("div", { class: "book-date-strip-dow" }, i === 0 ? "Today" : HARI[d.getDay()]),
          MugenUI.el("div", { class: "book-date-strip-day" }, String(d.getDate())),
        ]);
        if (nonaktif) {
          chip.disabled = true;
        } else {
          chip.addEventListener("click", () => {
            state.tanggal = iso;
            state.jam = null;
            goto(4);
          });
        }
        stripBox.appendChild(chip);
      }
      body.appendChild(stripBox);
      body.appendChild(MugenUI.el("div", { class: "book-date-strip-label" }, "Or pick another date:"));

      const calCard = MugenUI.el("div", { class: "book-calendar" });
      body.appendChild(calCard);

      function renderKalender() {
        calCard.innerHTML = "";
        const y = calendarShown.getFullYear();
        const m = calendarShown.getMonth(); // 0-11

        const nav = MugenUI.el("div", { class: "book-calendar-nav" });
        const btnPrev = MugenUI.el("button", { type: "button" }, "‹");
        const btnNext = MugenUI.el("button", { type: "button" }, "›");
        btnPrev.addEventListener("click", () => {
          calendarShown = new Date(y, m - 1, 1);
          renderKalender();
        });
        btnNext.addEventListener("click", () => {
          calendarShown = new Date(y, m + 1, 1);
          renderKalender();
        });
        nav.appendChild(btnPrev);
        nav.appendChild(MugenUI.el("div", {}, `${BULAN[m]} ${y}`));
        nav.appendChild(btnNext);
        calCard.appendChild(nav);

        const grid = MugenUI.el("div", { class: "book-calendar-grid" });
        for (const h of HARI) grid.appendChild(MugenUI.el("div", { class: "book-calendar-dow" }, h));

        const firstDay = new Date(y, m, 1);
        const startOffset = firstDay.getDay(); // 0=Sun
        const jumlahHari = new Date(y, m + 1, 0).getDate();
        for (let i = 0; i < startOffset; i++) grid.appendChild(MugenUI.el("div", { class: "book-calendar-cell empty" }));
        for (let d = 1; d <= jumlahHari; d++) {
          const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          const diluarRentang = iso < minDate || iso > maxDate;
          const hariIni = HARI_KEY[new Date(y, m, d).getDay()];
          const bukanHariOperasional = !hariOperasional.includes(hariIni);
          const tokoLibur = tokoLiburSet.has(iso);
          const nonaktif = diluarRentang || bukanHariOperasional || tokoLibur;
          const cell = MugenUI.el("button", {
            type: "button",
            class: "book-calendar-cell" + (nonaktif ? " disabled" : "") + (iso === state.tanggal ? " selected" : ""),
            title: tokoLibur ? "Closed for the day" : (bukanHariOperasional ? "Outside opening days" : ""),
          }, String(d));
          if (nonaktif) {
            cell.disabled = true;
          } else {
            cell.addEventListener("click", () => {
              state.tanggal = iso;
              state.jam = null;
              goto(4);
            });
          }
          grid.appendChild(cell);
        }
        calCard.appendChild(grid);
      }
      renderKalender();
      body.appendChild(MugenUI.el("div", { class: "book-nav-row" }, [
        MugenUI.el("button", { type: "button", onclick: () => goto(2) }, "< Back"),
      ]));
      body.appendChild(paginationDots(3, TOTAL_STEP));
    }

    // ================= STEP 4: SELECT TIME =================
    // REVISI: service_ids SUDAH diketahui sejak Step 2 -- slot yang
    // ditampilkan di sini langsung duration-aware sejak awal (dulu baru
    // duration-aware setelah re-validasi di step Pilih Service yang lama).
    async function renderSelectTime() {
      body.appendChild(MugenUI.el("h2", {}, `Select Time — ${MugenUI.formatTanggal(state.tanggal)}`));
      const slotBox = MugenUI.el("div");
      body.appendChild(slotBox);
      slotBox.appendChild(spinnerBooking(32, 90)); // spinner selagi slot waktu dimuat

      let data;
      try {
        data = await MugenApi.get(
          `/api/public/booking/slot?barber_id=${state.barberId}&tanggal=${state.tanggal}&service_ids=${state.serviceIds.join(",")}`,
        );
      } catch (e) {
        slotBox.innerHTML = "";
        slotBox.appendChild(errorStateRetry(e.detail && e.detail.detail ? e.detail.detail : e.message, () => {
          body.innerHTML = "";
          renderSelectTime();
        }));
        return;
      }
      slotBox.innerHTML = "";

      const btnPilihTanggalLain = MugenUI.el("button", { type: "button" }, "Choose another date");
      btnPilihTanggalLain.addEventListener("click", () => goto(3));

      if (data.barber_libur) {
        slotBox.appendChild(kosongState("🌴", `${state.barberNama} is on leave on this date. Please choose another date or barber.`, btnPilihTanggalLain));
      } else {
        // Requirement Owner (penjelasan waktu tidak tersedia + saran waktu
        // alternatif): slot non-available SEKARANG tetap bisa diklik (BUKAN
        // disabled seperti sebelumnya) -- klik menampilkan alasan spesifik +
        // 2-3 waktu terdekat yang benar-benar tersedia, dari data.slots yang
        // SUDAH ada di response ini (tidak perlu endpoint tambahan).
        const namaServiceTerpilih = services.filter((sv) => state.serviceIds.includes(sv.id)).map((sv) => sv.nama).join(", ");
        const jamKeMenit = (jam) => { const [h, m] = jam.split(":").map(Number); return h * 60 + m; };

        function saranWaktuTerdekat(jamKlik) {
          const tersedia = data.slots.filter((sl) => sl.status === "available");
          if (!tersedia.length) return "";
          const menitKlik = jamKeMenit(jamKlik);
          const terurut = [...tersedia].sort((a, b) => Math.abs(jamKeMenit(a.jam) - menitKlik) - Math.abs(jamKeMenit(b.jam) - menitKlik));
          return ` Suggested available times: ${terurut.slice(0, 3).map((sl) => sl.jam).join(", ")}.`;
        }

        function jelaskanSlotTidakTersedia(s) {
          if (data.toko_libur) return "This time is not available — the shop is closed on this date.";
          if (s.status === "closed" && s.conflict === undefined) {
            return `This time is not available — ${namaServiceTerpilih || "the selected service"} needs about ` +
              `${data.durasi_menit} min, which would run past closing time (${data.jam_tutup}).${saranWaktuTerdekat(s.jam)}`;
          }
          if (s.status === "booked" && s.conflict) {
            return `This time is not available. ${namaServiceTerpilih || "The selected service"} needs about ` +
              `${data.durasi_menit} min, and ${s.conflict.jam_mulai}–${s.conflict.jam_selesai} is already booked ` +
              `by another appointment.${saranWaktuTerdekat(s.jam)}`;
          }
          return `This time is not available.${saranWaktuTerdekat(s.jam)}`;
        }

        const messageBox = MugenUI.el("div", { class: "book-warning", style: "display:none;margin-top:10px;" });
        const grid = MugenUI.el("div", { class: "book-slot-grid" });
        for (const s of data.slots) {
          const btn = MugenUI.el("button", {
            type: "button",
            class: "book-slot-btn book-slot-" + s.status + (s.jam === state.jam ? " selected" : ""),
          }, s.jam);
          if (s.status === "available") {
            btn.addEventListener("click", () => {
              state.jam = s.jam;
              goto(5);
            });
          } else {
            btn.addEventListener("click", () => {
              messageBox.style.display = "";
              messageBox.textContent = jelaskanSlotTidakTersedia(s);
            });
          }
          grid.appendChild(btn);
        }
        slotBox.appendChild(grid);
        slotBox.appendChild(messageBox);
        slotBox.appendChild(MugenUI.el("div", { class: "book-legend" }, [
          MugenUI.el("span", { class: "book-legend-item" }, [MugenUI.el("span", { class: "book-dot book-slot-available" }), " Available"]),
          MugenUI.el("span", { class: "book-legend-item" }, [MugenUI.el("span", { class: "book-dot book-slot-booked" }), " Booked"]),
          MugenUI.el("span", { class: "book-legend-item" }, [MugenUI.el("span", { class: "book-dot book-slot-closed" }), " Closed"]),
        ]));
        if (!data.slots.some((s) => s.status === "available")) {
          const btnTanggalLain2 = MugenUI.el("button", { type: "button", style: "width:100%;margin-top:10px;" }, "Choose another date");
          btnTanggalLain2.addEventListener("click", () => goto(3));
          slotBox.appendChild(MugenUI.el("div", { class: "book-warning" },
            "There is no available time for this service on this date. Please choose another date."));
          slotBox.appendChild(btnTanggalLain2);
        }
      }
      body.appendChild(MugenUI.el("div", { class: "book-nav-row" }, [
        MugenUI.el("button", { type: "button", onclick: () => goto(3) }, "< Back"),
      ]));
      body.appendChild(paginationDots(4, TOTAL_STEP));
    }

    // ================= STEP 5: YOUR DETAILS (Nama + WhatsApp) =================
    function renderYourDetails() {
      body.appendChild(MugenUI.el("h2", {}, "Your Details"));
      const inputNama = MugenUI.el("input", { type: "text", placeholder: "Full name", value: state.nama });
      const inputWa = MugenUI.el("input", { type: "tel", placeholder: "+62 8xx-xxxx-xxxx", value: state.whatsapp });
      const errorBox = MugenUI.el("div", { class: "login-error" });

      body.appendChild(MugenUI.el("label", {}, "Name"));
      body.appendChild(inputNama);
      body.appendChild(MugenUI.el("label", {}, "WhatsApp Number"));
      body.appendChild(inputWa);
      body.appendChild(errorBox);
      body.appendChild(MugenUI.el("div", { class: "book-nav-row" }, [
        MugenUI.el("button", { type: "button", onclick: () => goto(4) }, "< Back"),
      ]));
      body.appendChild(paginationDots(5, TOTAL_STEP));

      const btnLanjut = MugenUI.el("button", { class: "btn-primary", type: "button", style: "width:100%;" }, "Continue");
      tambahkanEfekRipple(btnLanjut);
      btnLanjut.addEventListener("click", () => {
        errorBox.textContent = "";
        const nomorBersih = inputWa.value.trim().replace(/[\s-]/g, "");
        if (!inputNama.value.trim()) { errorBox.textContent = pengaturan.pesan_nama_kosong; return; }
        if (!/^\+?[0-9]{8,15}$/.test(nomorBersih)) { errorBox.textContent = pengaturan.pesan_whatsapp_invalid; return; }
        state.nama = inputNama.value.trim();
        state.whatsapp = inputWa.value.trim();
        goto(6);
      });
      body.appendChild(MugenUI.el("div", { style: "margin-top:12px;" }, btnLanjut));
    }

    // ================= STEP 6: PAYMENT =================
    // Fase (TANPA menambah step/goto baru -- pagination dots tetap di titik
    // ke-6 dari 6 selama semua fase ini): checkout -> metode -> lalu
    // bercabang dua --
    //   Transfer/QRIS: -> bayar (booking SUDAH dikirim ke server di titik
    //     Confirm, halaman ini murni instruksi).
    //   Payment Gateway: -> waiting (poll status) -> berhasil (goto(7),
    //     reuse renderConfirmed()) / gagal / kedaluwarsa.
    // Implementasi Payment Gateway & Riwayat Transaksi Multi-Tenant:
    // booking Payment Gateway SEKARANG SUNGGUHAN (bukan simulasi) -- Confirm
    // di fase "metode" langsung POST /api/public/booking untuk KEDUA jalur
    // (Transfer/QRIS MAUPUN Gateway, SAMA PERSIS), backend (routers/booking.py)
    // yang membuat transaksi checkout ke provider & mengembalikan
    // checkout_token/checkout_redirect_url. TIDAK ADA tombol/aksi frontend
    // mana pun yang menandai pembayaran "berhasil" sendiri -- status HANYA
    // pernah berubah lewat booking_gateway_webhook.py (notifikasi resmi
    // provider tervalidasi signature), fase "waiting" di sini murni POLL
    // GET /api/public/booking/gateway-status/{order_id} (read-only) untuk
    // tahu kapan webhook sudah mengonfirmasi.
    function renderPayment() {
      let fase = "checkout";
      const dipilih = services.filter((s) => state.serviceIds.includes(s.id));
      const totalHarga = dipilih.reduce((a, s) => a + s.harga, 0);
      const totalDurasi = dipilih.reduce((a, s) => a + s.durasi_menit, 0);
      const metodeNama = pengaturan.metode_nama || {};
      const metodeInstruksi = pengaturan.metode_instruksi || {};
      const metodeAktif = pengaturan.metode_aktif || [];
      const POLLING_INTERVAL_MS = 3000;
      const DURASI_ESTIMASI_MS = 15 * 60 * 1000;

      function baris(label, value, tebal) {
        return MugenUI.el("div", { style: "display:flex;justify-content:space-between;padding:4px 0;" + (tebal ? "font-weight:700;" : "") }, [
          MugenUI.el("span", { style: "color:var(--text-dim);" }, label),
          MugenUI.el("span", {}, value),
        ]);
      }

      function buatPayloadBooking(metode) {
        return {
          barber_id: state.barberId, tanggal: state.tanggal, jam_mulai: state.jam,
          service_ids: state.serviceIds, customer_nama: state.nama, customer_whatsapp: state.whatsapp,
          metode_pembayaran: metode,
          // Migrasi Faspay SNAP Advance: "gateway" sekarang butuh channel
          // (VA/QRIS) dipilih di muka -- SNAP tidak punya halaman hosted
          // seperti Xpress v4 dulu yang menawarkan semua channel sekaligus.
          channel: metode === "gateway" ? state.channel : undefined,
          // Fitur multi-bank VA + E-Wallet via Direct Debit: bank/channel
          // yang dipilih customer, cuma relevan kalau channel="va" ATAU
          // "direct_debit" (keduanya reuse field bank_code yang sama, lihat
          // renderBankBox()).
          bank_code: metode === "gateway" && (state.channel === "va" || state.channel === "direct_debit")
            ? state.bankCode : undefined,
        };
      }

      function isiKontenMetode() {
        const items = [];
        if (state.metode === "cash") {
          items.push(
            MugenUI.el("div", { class: "subtitle" }, metodeInstruksi.cash || ""),
          );
        } else if (state.metode === "qris") {
          if (pengaturan.qris_url) {
            const qrisFullUrl = MUGEN_API_BASE + pengaturan.qris_url;
            // PERMINTAAN Owner: tombol "Download QRIS" (pill + teks) diganti
            // jadi ikon download SAJA -- dipindah jadi badge bundar
            // melayang di pojok kanan-atas gambar QRIS (BUKAN lagi baris
            // terpisah di bawahnya) supaya tetap terlihat rapi/profesional
            // tanpa menyita tempat tambahan.
            const btnDownload = MugenUI.el("button", {
              type: "button",
              class: "book-download-qris-btn book-download-qris-btn--icon",
              "aria-label": "Download QRIS",
              title: "Download QRIS",
            }, MugenUI.el("span", { class: "book-download-qris-icon", html: IKON_DOWNLOAD_SVG }));
            tambahkanEfekRipple(btnDownload);
            btnDownload.addEventListener("click", () => unduhGambar(qrisFullUrl, namaFileQris(pengaturan.qris_url, identitas.nama_barbershop)));
            items.push(MugenUI.el("div", { class: "book-qris-wrap" }, [
              MugenUI.el("img", { src: qrisFullUrl, class: "book-qris-img", alt: "QRIS" }),
              btnDownload,
            ]));
          }
          items.push(MugenUI.el("div", { style: "margin-top:8px;" }, pengaturan.qris_merchant_nama || ""));
          items.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:4px;" }, metodeInstruksi.qris || ""));
        }
        return items;
      }

      // Review Booking: satu blok per info (label + value SAJA, tanpa tombol
      // Change per-field lagi -- satu link "< Back" tunggal di bawah
      // halaman, lihat renderFaseCheckout()/renderFaseMetode()).
      function seksiInfo(label, value) {
        return MugenUI.el("div", { class: "book-summary-field" }, [
          MugenUI.el("div", { class: "book-summary-label" }, label),
          MugenUI.el("div", { class: "book-summary-value" }, value),
        ]);
      }

      // ---- fase "checkout": Booking Summary murni (Checkout) ----
      function renderFaseCheckout() {
        body.appendChild(MugenUI.el("h2", {}, "Booking Summary"));
        // REVISI UI/UX: apptCard() sekarang SUDAH jadi kartu mandiri
        // (background var(--bg-card) sendiri, lihat style.css -- PERMINTAAN
        // Owner, awalnya gelap lalu dikembalikan putih) -- TIDAK lagi
        // dibungkus div ".card.book-summary-card" (dulu perlu karena
        // apptCard() cuma berisi section polos tanpa background sendiri;
        // membungkusnya lagi sekarang bikin kartu-dalam-kartu dobel).
        // ".book-summary-card"/".book-summary-field" TIDAK dihapus dari
        // style.css -- masih dipakai layar lain di luar scope ini.
        body.appendChild(apptCard({
          sections: [
            { title: "Booking Schedule", icon: IKON_KALENDER_SVG, rows: [
              apptRow("Barber", state.barberNama),
              apptRow("Date", MugenUI.formatTanggal(state.tanggal)),
              apptRow("Time", state.jam),
              apptRow("Duration", `± ${totalDurasi} min`),
            ] },
            { title: "Service", icon: IKON_RAZOR_SVG, rows: [
              apptRow(dipilih.map((s) => s.nama).join(", "), `${dipilih.length} service${dipilih.length > 1 ? "s" : ""}`),
            ] },
            { title: "Customer Details", icon: IKON_ORANG_SVG, rows: [
              apptRow("Name", state.nama),
              apptRow("WhatsApp", state.whatsapp),
            ] },
          ],
        }));
        body.appendChild(apptTotalBox("Total Payment", "Amount to be paid", MugenUI.formatRupiah(totalHarga), IKON_DOMPET_SVG));
        body.appendChild(MugenUI.el("div", { class: "book-nav-row" }, [
          MugenUI.el("button", { type: "button", onclick: () => goto(5) }, "< Back"),
        ]));
        body.appendChild(paginationDots(6, TOTAL_STEP));
        const btnLanjut = MugenUI.el("button", { class: "btn-primary", type: "button", style: "width:100%;margin-top:16px;" }, "Continue to Payment →");
        tambahkanEfekRipple(btnLanjut);
        btnLanjut.addEventListener("click", () => { fase = "metode"; gantiFase(); });
        body.appendChild(btnLanjut);
      }

      // ---- fase "metode": daftar metode pembayaran aktif ----
      // REVISI (diminta Owner): "Payment Gateway" TIDAK LAGI tampil sebagai
      // satu pilihan pembungkus yang butuh diklik dulu sebelum memilih VA/
      // QRIS -- customer langsung melihat "Virtual Account"/"QRIS" sejajar
      // dengan metode lain (transfer/qris manual) di SATU daftar pilihan.
      // Di baliknya tetap metode_pembayaran="gateway" + channel="va"/"qris"
      // (TIDAK ADA perubahan backend/API sama sekali) -- opsiMetode() di
      // bawah HANYA meratakan tampilan, satu klik langsung set state.metode
      // DAN state.channel sekaligus (dulu dua langkah terpisah lewat
      // channelBox).
      // REDESIGN (PERMINTAAN Owner): tiap opsi sekarang bawa ikon + deskripsi
      // singkat (Bahasa Inggris, TETAP hardcode di sini -- beda dari
      // metodeInstruksi yang Owner atur sendiri lewat Setting, itu teks
      // KONFIRMASI setelah dipilih, bukan deskripsi daftar ini) supaya
      // tampil seperti kartu metode pembayaran modern (ikon + judul +
      // keterangan + indikator radio bulat, lihat renderFaseMetode()).
      const DESKRIPSI_CHANNEL = {
        va: "Transfer via bank account",
        qris: "Scan using a payment application",
        // FITUR BARU E-Wallet via Direct Debit (PERMINTAAN Owner, BELUM
        // TERUJI ke Faspay -- lihat snap_advance_db.py): ShopeePay/DANA/OVO.
        direct_debit: "Pay using your e-wallet app",
      };
      const IKON_CHANNEL = { va: MugenIcons.bank, qris: MugenIcons.qris, direct_debit: MugenIcons.wallet };
      const DESKRIPSI_METODE = {
        qris: "Scan using a payment application",
        cash: "Pay directly at the barbershop",
      };
      const IKON_METODE = { qris: MugenIcons.qris, cash: MugenIcons.cash };

      function opsiMetode() {
        const snapChannelLabel = { va: "Virtual Account", qris: "QRIS", direct_debit: "E-Wallet" };
        const opsi = [];
        for (const m of metodeAktif) {
          if (m === "gateway") {
            for (const c of (pengaturan.snap_channel_aktif || [])) {
              // FITUR BARU E-Wallet via Direct Debit: channel ini TIDAK
              // DITAWARKAN sama sekali kalau belum ada SATU PUN channel
              // E-Wallet spesifik (ShopeePay/DANA/OVO) yang Super Admin
              // aktifkan -- pola SAMA seperti channel="va" seharusnya
              // (tidak ada guard setara untuk VA karena minimal SATU bank
              // VA aktif sudah jadi prasyarat implisit sejak fitur
              // multi-bank VA, lihat snap_va_bank_aktif).
              if (c === "direct_debit"
                  && !Object.keys(pengaturan.snap_direct_debit_ewallet_aktif || {}).length) continue;
              opsi.push({
                metode: "gateway", channel: c, label: snapChannelLabel[c] || c,
                desc: DESKRIPSI_CHANNEL[c] || "", icon: IKON_CHANNEL[c] || MugenIcons.gateway,
              });
            }
          } else {
            opsi.push({
              metode: m, channel: null, label: metodeNama[m] || m,
              desc: DESKRIPSI_METODE[m] || "", icon: IKON_METODE[m] || MugenIcons.gateway,
            });
          }
        }
        return opsi;
      }

      // Markup SATU baris opsi (dipakai baik jalur opsi.length===1 MAUPUN
      // banyak opsi di bawah, supaya tidak ada 2 versi markup berbeda):
      // ikon (badge gelap, reuse .book-dlx-icon-badge dari Booking Summary)
      // + judul/deskripsi + indikator radio bulat di kanan (BUKAN checkbox
      // kotak, PERMINTAAN Owner -- hanya satu metode yang bisa dipilih).
      function kontenOpsiMetode(o) {
        const info = [MugenUI.el("div", { class: "book-metode-title" }, o.label)];
        if (o.desc) info.push(MugenUI.el("div", { class: "book-metode-desc" }, o.desc));
        return [
          MugenUI.el("span", { class: "book-dlx-icon-badge", html: o.icon || "" }),
          MugenUI.el("div", { class: "book-metode-info" }, info),
          MugenUI.el("span", { class: "book-metode-radio" }),
        ];
      }

      function renderFaseMetode() {
        body.appendChild(MugenUI.el("h2", {}, "Payment Method"));
        const metodeBox = MugenUI.el("div", { class: "book-metode-list" });
        body.appendChild(metodeBox);
        // Fitur multi-bank VA: kotak pilihan bank TERPISAH, muncul HANYA
        // kalau channel="va" sedang dipilih -- daftar bank dari
        // pengaturan.snap_va_bank_aktif ({channelCode: label}, lihat
        // routers/booking.py::public_pengaturan()). Nama bank ditampilkan
        // versi lengkap (bankNamaLengkap()), BUKAN label mentah dari
        // backend yang masih mengandung istilah teknis "(Dynamic)".
        const bankBox = MugenUI.el("div", { class: "bank-grid" });
        // FITUR BARU E-Wallet via Direct Debit (PERMINTAAN Owner): reuse
        // POLA kotak pilihan bank VA di atas APA ADANYA -- "pilih salah
        // satu kode channel aktif dari daftar Super Admin" adalah logic
        // yang SAMA PERSIS, cuma sumber datanya beda (snap_direct_debit_
        // ewallet_aktif, bukan snap_va_bank_aktif). bankLogoBadge()/
        // bankNamaLengkap() (ui.js) SUDAH fallback aman untuk kode yang
        // bukan bank (badge warna generik + label apa adanya), jadi aman
        // dipakai ulang tanpa perubahan.
        function renderBankBox() {
          bankBox.innerHTML = "";
          if (state.metode !== "gateway" || (state.channel !== "va" && state.channel !== "direct_debit")) return;
          const bankAktif = state.channel === "va"
            ? (pengaturan.snap_va_bank_aktif || {})
            : (pengaturan.snap_direct_debit_ewallet_aktif || {});
          const kodeList = Object.keys(bankAktif);
          for (const kode of kodeList) {
            const card = MugenUI.el("button", {
              type: "button",
              class: "bank-card" + (state.bankCode === kode ? " selected" : ""),
            }, [MugenUI.bankLogoBadge(kode), MugenUI.el("span", {}, MugenUI.bankNamaLengkap(kode, bankAktif[kode]))]);
            card.addEventListener("click", () => {
              state.bankCode = kode;
              for (const el of bankBox.children) el.classList.remove("selected");
              card.classList.add("selected");
            });
            bankBox.appendChild(card);
          }
          if (kodeList.length === 1) state.bankCode = kodeList[0];
        }
        const errorBox = MugenUI.el("div", { class: "login-error" });

        const opsi = opsiMetode();
        if (!opsi.length) {
          metodeBox.appendChild(kosongState("💳", "No payment method is active yet. Please contact the barbershop."));
        } else if (opsi.length === 1) {
          state.metode = opsi[0].metode;
          state.channel = opsi[0].channel;
          metodeBox.appendChild(MugenUI.el("button", {
            type: "button",
            class: "book-metode-btn selected",
            disabled: "disabled",
          }, kontenOpsiMetode(opsi[0])));
          renderBankBox();
        } else {
          for (const o of opsi) {
            const dipilih = state.metode === o.metode && state.channel === o.channel;
            const btn = MugenUI.el("button", {
              type: "button",
              class: "book-metode-btn" + (dipilih ? " selected" : ""),
            }, kontenOpsiMetode(o));
            btn.addEventListener("click", () => {
              state.metode = o.metode;
              state.channel = o.channel;
              state.bankCode = null;
              for (const el of metodeBox.children) el.classList.remove("selected");
              btn.classList.add("selected");
              renderBankBox();
            });
            metodeBox.appendChild(btn);
          }
        }
        body.appendChild(bankBox);
        body.appendChild(errorBox);

        body.appendChild(MugenUI.el("div", { class: "book-nav-row" }, [
          MugenUI.el("button", { type: "button", onclick: () => { fase = "checkout"; gantiFase(); } }, "< Back"),
        ]));
        body.appendChild(paginationDots(6, TOTAL_STEP));

        // FITUR BARU (PERMINTAAN Owner): link "Syarat & Ketentuan Booking
        // Online", gaya SAMA PERSIS link "Lupa Kata Sandi?"/"Ada kendala
        // pembayaran?" (.book-sudah-booking-link) + icon kecil supaya
        // mudah dikenali. Kosong (Owner belum isi di Website Content) =
        // link TIDAK ditampilkan sama sekali, pola sama seperti
        // tambahkanLinkBantuanWa() (_renderHasilCekStatus()).
        if (syaratKetentuanBooking) {
          const linkSyarat = MugenUI.el("a", {
            href: "#", class: "book-sudah-booking-link",
            style: "display:inline-flex;align-items:center;justify-content:center;gap:6px;width:100%;margin-top:14px;",
          }, [
            MugenUI.el("span", { style: "display:inline-flex;", html: MugenIcons.syaratKetentuan }),
            MugenUI.el("span", {}, "By continuing with this booking, you agree to the Booking Online Terms & Conditions"),
          ]);
          linkSyarat.addEventListener("click", (e) => {
            e.preventDefault();
            MugenUI.infoModal({
              title: "Booking Online Terms & Conditions",
              body: MugenUI.el("div", { class: "book-syarat-ketentuan-body" }, syaratKetentuanBooking),
            });
          });
          body.appendChild(linkSyarat);
        }

        const btnKonfirmasi = MugenUI.el("button", { class: "btn-primary", type: "button", style: "width:100%;margin-top:16px;" }, "Confirm");
        tambahkanEfekRipple(btnKonfirmasi);
        btnKonfirmasi.addEventListener("click", async () => {
          errorBox.textContent = "";
          if (!state.metode) { errorBox.textContent = "Please select a payment method first."; return; }
          if (state.metode === "gateway" && !state.channel) { errorBox.textContent = "Please select VA/QRIS first."; return; }
          if (state.metode === "gateway" && state.channel === "va" && !state.bankCode) { errorBox.textContent = "Please select a bank first."; return; }
          if (state.metode === "gateway" && state.channel === "direct_debit" && !state.bankCode) { errorBox.textContent = "Please select an e-wallet first."; return; }
          try {
            // REVISI: pakai withButtonLoading (spinner kecil di tombol) alih-alih
            // withLoading (overlay pesan penuh) -- tombol sendiri yang mengelola
            // disabled/enabled + label selama request berjalan. Booking SUNGGUHAN
            // dikirim di sini untuk SEMUA metode termasuk "gateway" -- backend
            // (routers/booking.py::public_buat_booking()) yang membuat transaksi
            // checkout ke provider & mengembalikan checkout_token/redirect_url
            // kalau metodenya "gateway".
            const hasil = await MugenUI.withButtonLoading(btnKonfirmasi, () => MugenApi.post("/api/public/booking", buatPayloadBooking(state.metode)));
            state.bookingResult = hasil;
            if (state.metode === "gateway") {
              // REVISI UX: akun Faspay non-"direct merchant" (qr_content,
              // BUKAN qr_url -- lihat isiKontenSnapWaiting()) langsung
              // dibuka di tab baru di SINI, SATU klik yang sama dengan
              // Confirm -- customer TIDAK perlu klik tombol "Buka Halaman
              // QRIS" secara terpisah lagi. Tombol itu tetap ada sebagai
              // fallback kalau browser memblokir popup (klik langsung dari
              // handler ini seharusnya tetap dianggap user-gesture oleh
              // browser, tapi tidak semua browser/situasi konsisten).
              if (hasil.channel === "qris" && !hasil.qr_url && hasil.qr_content) {
                window.open(hasil.qr_content, "_blank");
              }
              // FITUR BARU E-Wallet via Direct Debit (BELUM TERUJI ke
              // Faspay): pola SAMA PERSIS QRIS non-"direct merchant" di
              // atas -- buka deeplink/redirect e-wallet langsung di tab
              // baru di SATU klik yang sama dengan Confirm.
              if (hasil.channel === "direct_debit" && hasil.ewallet_deeplink_url) {
                window.open(hasil.ewallet_deeplink_url, "_blank");
              }
              fase = "waiting";
              gantiFase();
              return;
            }
            MugenUI.toast("Booking successfully confirmed.", "success", { force: true }); // toast konfirmasi tambahan, fase "bayar" tetap tampil seperti biasa
            fase = "bayar";
            gantiFase();
          } catch (e) {
            errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
          }
        });
        body.appendChild(btnKonfirmasi);
      }

      function renderFasePembayaran() {
        // Booking SUDAH tersimpan di server pada titik ini (dibuat saat
        // tombol Confirm di fase sebelumnya ditekan) -- halaman ini murni
        // menampilkan instruksi/QRIS untuk diselesaikan pembayarannya,
        // TIDAK mengirim apa pun lagi ke server. HANYA dicapai lewat
        // Transfer/QRIS -- Payment Gateway punya fase "waiting" sendiri.
        const judul = state.metode === "qris" ? "QRIS Payment" : "Payment";
        body.appendChild(MugenUI.el("h2", {}, judul));
        body.appendChild(MugenUI.el("div", { class: "card" }, [
          baris("Total Payment", MugenUI.formatRupiah(totalHarga), true),
          MugenUI.el("hr"),
          ...isiKontenMetode(),
        ]));

        const btnLanjut = MugenUI.el("button", { class: "btn-primary", type: "button", style: "width:100%;margin-top:16px;" }, "Continue");
        tambahkanEfekRipple(btnLanjut);
        btnLanjut.addEventListener("click", () => goto(7));
        body.appendChild(btnLanjut);
      }

      function salinTeks(teks, btn) {
        try {
          navigator.clipboard.writeText(teks);
          MugenUI.toast("Copied.", "success");
        } catch (e) {
          MugenUI.toast("Failed to copy -- please copy manually.", "error");
        }
      }

      // Migrasi Faspay SNAP Advance: VA/QRIS TIDAK PUNYA halaman hosted
      // seperti Xpress v4 dulu (window.snap.pay()/window.open(redirect_url))
      // -- nomor VA / kode QR ditampilkan LANGSUNG di halaman ini, customer
      // menyelesaikan pembayaran lewat app bank/e-wallet miliknya sendiri.
      // Status SUNGGUHAN tetap 100% dari polling di bawah (webhook Faspay),
      // TIDAK PERNAH dari aksi customer di halaman ini.
      function isiKontenSnapWaiting() {
        const r = state.bookingResult;
        const items = [];
        if (r.channel === "va") {
          items.push(MugenUI.el("div", { class: "subtitle" },
            r.channel_code ? `Virtual Account ${MugenUI.bankNamaLengkap(r.channel_code, r.va_bank_label)}` : "Virtual Account"));
          const nomorRow = MugenUI.el("div", { style: "display:flex;align-items:center;gap:8px;justify-content:center;margin-top:4px;" }, [
            MugenUI.el("div", { style: "font-size:22px;font-weight:700;letter-spacing:1px;" }, r.va_number || "-"),
          ]);
          const btnSalin = MugenUI.el("button", { type: "button", class: "book-download-qris-btn" }, "Copy Number");
          tambahkanEfekRipple(btnSalin);
          btnSalin.addEventListener("click", () => salinTeks(r.va_number || "", btnSalin));
          nomorRow.appendChild(btnSalin);
          items.push(nomorRow);
          items.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
            "Transfer the EXACT Total Payment amount below to this Virtual Account number via m-banking/ATM."));
        } else if (r.channel === "qris") {
          if (r.qr_url) {
            items.push(...kartuQrisGatewayBooking(r.qr_url));
            items.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
              "Scan the QR code above using any e-wallet/m-banking app that supports QRIS."));
          } else if (r.qr_content) {
            // PERBAIKAN BUG: akun Faspay SNAP Advance non-"direct merchant"
            // TIDAK PERNAH mengisi qrUrl (lihat snap_advance_client.py::
            // buat_transaksi_qris()) -- qrImageUrl (qr_content, link ke
            // halaman Faspay yang menampilkan QR) SELALU ada sebagai
            // gantinya, dulu TIDAK PERNAH dipakai sama sekali di sini
            // sehingga customer tenant non-direct-merchant tidak pernah
            // melihat cara bayar QRIS apa pun (halaman kosong, cuma teks
            // instruksi tanpa QR/link apa-apa).
            const btnBukaQris = MugenUI.el("button", { type: "button", class: "book-download-qris-btn" }, "Open QRIS Page");
            tambahkanEfekRipple(btnBukaQris);
            btnBukaQris.addEventListener("click", () => window.open(r.qr_content, "_blank"));
            items.push(btnBukaQris);
            items.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
              "Click the button above to open the provider's QRIS payment page, then scan the QR code using any e-wallet/m-banking app that supports QRIS."));
          }
        } else if (r.channel === "direct_debit") {
          // FITUR BARU E-Wallet via Direct Debit (PERMINTAAN Owner, BELUM
          // TERUJI ke Faspay -- lihat snap_advance_db.py): pola SAMA
          // PERSIS cabang QRIS "Open QRIS Page" di atas, tombol membuka
          // deeplink/redirect e-wallet (ewallet_deeplink_url) di tab baru
          // -- SUDAH dibuka otomatis sekali saat Confirm (lihat handler
          // btnKonfirmasi di atas), tombol ini fallback kalau popup
          // diblokir/tab ditutup/customer kembali ke halaman ini lewat
          // Return URL (renderGatewayWaiting()).
          items.push(MugenUI.el("div", { class: "subtitle" }, r.ewallet_label || "E-Wallet"));
          if (r.ewallet_deeplink_url) {
            const btnBukaEwallet = MugenUI.el("button", { type: "button", class: "book-download-qris-btn" }, "Open E-Wallet Payment");
            tambahkanEfekRipple(btnBukaEwallet);
            btnBukaEwallet.addEventListener("click", () => window.open(r.ewallet_deeplink_url, "_blank"));
            items.push(btnBukaEwallet);
          }
          items.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
            "Click the button above to open your e-wallet app and complete the payment."));
        }
        return items;
      }

      // ---- fase "waiting": Menunggu konfirmasi Payment Gateway (poll) ----
      function renderFaseWaiting() {
        // Format Baru Nomor Transaksi Booking: booking BARU sudah punya
        // nomor_transaksi dari server (booking_db.buat_booking()) --
        // fallback ke rumus lama HANYA untuk booking lama (seharusnya
        // tidak terjadi di fase ini, booking baru saja dibuat, tapi tetap
        // dijaga konsisten dengan pemanggil lain).
        const invoiceRef = state.bookingResult.nomor_transaksi || MugenUI.buatNomorTransaksi(
          { daftar_service: dipilih.map((s) => s.nama).join(", "), tanggal: state.tanggal, jam_mulai: state.jam },
          identitas.nama_barbershop,
        );
        const paymentReference = state.bookingResult.payment_reference;
        // QRIS: tulisan judul "Awaiting Payment Confirmation" dihapus (permintaan Owner); VA/e-wallet tetap.
        if (state.bookingResult.channel !== "qris") body.appendChild(MugenUI.el("h2", {}, "Awaiting Payment Confirmation"));
        const statusLabelEl = MugenUI.el("div", { class: "subtitle" }, "Complete the payment using the info below.");
        const sisaAwal = Math.max(0, state.bookingResult.gateway_detik_tersisa || 0);
        const countdownEl = MugenUI.el("div", { class: "book-countdown" },
          `${String(Math.floor(sisaAwal / 60)).padStart(2, "0")}:${String(sisaAwal % 60).padStart(2, "0")}`);
        // Verifikasi Pembayaran Tanpa Menunggu Admin: tombol "Saya Sudah
        // Bayar" -- TRIGGER pengecekan ULANG ke provider (endpoint publik
        // POST snap-cek-ulang, FUNGSI PERSIS SAMA dengan tombol admin "Cek
        // Ulang ke Provider"), BUKAN klaim status dari customer sendiri.
        // Tombol dibiarkan tanpa class .btn-primary (bobot visual sekunder,
        // konsisten dengan hierarki tombol app) supaya proporsional -- tidak
        // bersaing dengan CTA utama halaman lain, tapi tetap mudah ditemukan
        // karena ditaruh langsung di bawah countdown.
        // PERBAIKAN Tombol "I've Paid" (konsisten di seluruh alur
        // pembayaran): disembunyikan DEFAULT -- lihat pollTimer di bawah,
        // baru ditampilkan setelah 10x percobaan habis DAN status terbaru
        // dicek ULANG masih PENDING.
        // PERMINTAAN Owner (revisi): tombol "I've Paid" SELALU tampil (dulu disembunyikan sampai polling 10x habis).
        const btnSudahBayar = MugenUI.el("button", { type: "button", class: "book-bayar-btn" }, [MugenUI.el("span", { class: "book-bayar-btn-ikon", html: MugenIcons.statusCheck }), "I've Paid"]);
        tambahkanEfekRipple(btnSudahBayar);
        // PERMINTAAN Owner: tampilan KARTU (kotak berbingkai/bayangan) di layar tunggu pembayaran dihilangkan --
        // isinya tampil polos di halaman (class book-polos, bukan lagi "card").
        body.appendChild(MugenUI.el("div", { class: "book-polos" }, [
          MugenUI.el("div", { style: "text-align:center;" }, [
            statusLabelEl,
            barBayarBooking(countdownEl, btnSudahBayar),
          ]),
          MugenUI.el("hr"),
          MugenUI.el("div", { style: "text-align:center;" }, isiKontenSnapWaiting()),
          MugenUI.el("hr"),
          seksiInfo("Invoice No.", invoiceRef),
          seksiInfo("Customer Name", state.nama),
          seksiInfo("Barber", state.barberNama),
          seksiInfo("Service", dipilih.map((s) => s.nama).join(", ")),
          MugenUI.el("hr"),
          baris("Total Payment", MugenUI.formatRupiah(totalHarga), true),
        ]));
        body.appendChild(MugenUI.el("div", { class: "subtitle", style: "text-align:center;margin-bottom:8px;" },
          "The status on this page updates automatically once your payment is officially confirmed by the provider -- no need to refresh manually."));

        // Satu titik penerap status SATU-SATUNYA -- dipakai polling otomatis
        // DAN tombol "Saya Sudah Bayar" di bawah, supaya perilaku transisi
        // fase (PAID/FAILED/CANCELLED/EXPIRED) PERSIS sama dari kedua jalur,
        // TIDAK ada logika kedua yang bisa mencong. Return true kalau fase
        // berpindah (pemanggil TIDAK perlu berbuat apa-apa lagi setelah ini).
        function terapkanStatusTerbaru(status) {
          if (status.status === "PAID") {
            clearInterval(pollTimer);
            MugenUI.toast("Payment successful.", "success", { force: true });
            goto(7);
            return true;
          }
          if (["FAILED", "CANCELLED"].includes(status.status)) {
            clearInterval(pollTimer);
            fase = "gagal";
            gantiFase();
            return true;
          }
          if (status.status === "EXPIRED") {
            clearInterval(pollTimer);
            fase = "kedaluwarsa";
            gantiFase();
            return true;
          }
          return false; // masih CREATED/PENDING -- belum ada perubahan fase
        }

        // Polling + countdown SAMA-SAMA self-clear begitu elemen ini sudah
        // tidak ada di DOM lagi (user pindah fase/keluar wizard lewat cara
        // APA PUN) -- pola guard yang sama seperti timer lain di file ini.
        // BUGFIX PERFORMA (audit "susuri menyeluruh" -- "tambah max-attempts
        // di polling frontend"): pola & alasan SAMA PERSIS renderGatewayWaiting()
        // di atas.
        let percobaanPollWizard = 0;
        // PERMINTAAN Owner (audit polling, batasi semua jadi 10 kali
        // percobaan): interval TIDAK berubah (3 detik) -- countdown 15
        // menit TETAP jalan seperti biasa walau auto-poll berhenti lebih
        // awal; tombol manual "I've Paid" (disembunyikan default, lihat
        // di atas) baru ditampilkan begitu 10x ini habis.
        // PERBAIKAN (anti request bertumpuk): isPollingWizard mencegah
        // tick ini jalan dobel kalau fetch tick sebelumnya belum selesai.
        const MAKS_PERCOBAAN_POLL_WIZARD = 10;
        let isPollingWizard = false;
        const pollTimer = setInterval(async () => {
          if (!document.body.contains(countdownEl)) { clearInterval(pollTimer); return; }
          if (isPollingWizard) return;
          isPollingWizard = true;
          try {
            const sudahHabis = ++percobaanPollWizard > MAKS_PERCOBAAN_POLL_WIZARD;
            if (sudahHabis) clearInterval(pollTimer);
            let status;
            try {
              status = await MugenApi.get(`/api/public/booking/snap-status/${paymentReference}`);
            } catch (e) {
              if (sudahHabis) {
                statusLabelEl.textContent = "Not detected automatically yet -- tap \"I've Paid\" after you've completed the payment.";
                btnSudahBayar.style.display = "";
              }
              return;
            }
            if (terapkanStatusTerbaru(status)) return; // PAID/terminal -- sudah pindah fase, tombol otomatis hilang
            if (sudahHabis) {
              statusLabelEl.textContent = "Not detected automatically yet -- tap \"I've Paid\" after you've completed the payment.";
              btnSudahBayar.style.display = "";
            } else if (status.status === "PENDING") {
              statusLabelEl.textContent = "Payment is being processed by the provider…";
            }
          } finally {
            isPollingWizard = false;
          }
        }, POLLING_INTERVAL_MS);

        // Tombol "Saya Sudah Bayar" -- SAMA SEKALI TIDAK mengubah status
        // sendiri, murni memicu server memanggil ULANG API provider (lihat
        // routers/booking.py::public_snap_cek_ulang()) lalu menerapkan
        // hasilnya lewat terapkanStatusTerbaru() yang SAMA PERSIS dipakai
        // polling di atas. Kalau provider belum melihat pembayaran, countdown
        // TETAP berjalan (TIDAK dianggap gagal) -- customer boleh menekan
        // tombol ini berkali-kali.
        btnSudahBayar.addEventListener("click", async () => {
          if (!document.body.contains(countdownEl)) return;
          try {
            const status = await MugenUI.withButtonLoading(btnSudahBayar,
              () => MugenApi.post(`/api/public/booking/snap-cek-ulang/${paymentReference}`));
            if (!terapkanStatusTerbaru(status)) {
              statusLabelEl.textContent = "Payment not detected yet -- try again after you've completed the payment.";
            }
          } catch (e) {
            MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
          }
        });

        // Countdown AKURAT: dihitung dari waktu transaksi sungguhan dibuat
        // di server (gateway_detik_tersisa, lihat booking_db::
        // _gateway_detik_tersisa()), BUKAN dari Date.now() saat halaman ini
        // render -- supaya tidak reset kalau customer kembali lewat "Sudah
        // Booking?" (lihat renderFaseSudahBookingGateway()). Begitu habis,
        // panggil snap-status SEKALI LAGI (server-lah yang benar-benar
        // membatalkan booking via batalkan_booking_gateway_kedaluwarsa()) --
        // fase baru pindah setelah server mengonfirmasi, TIDAK langsung di sini.
        const deadline = Date.now() + (state.bookingResult.gateway_detik_tersisa || 0) * 1000;
        const countdownTimer = setInterval(async () => {
          if (!document.body.contains(countdownEl)) { clearInterval(countdownTimer); return; }
          const sisaMs = deadline - Date.now();
          if (sisaMs <= 0) {
            clearInterval(countdownTimer);
            countdownEl.textContent = "00:00";
            try {
              const status = await MugenApi.get(`/api/public/booking/snap-status/${paymentReference}`);
              terapkanStatusTerbaru(status);
            } catch (e) { /* diam -- polling tick berikutnya (sudah berhenti) atau tombol "Saya Sudah Bayar" akan coba lagi */ }
            return;
          }
          const sisaDetik = Math.floor(sisaMs / 1000);
          const mm = String(Math.floor(sisaDetik / 60)).padStart(2, "0");
          const ss = String(sisaDetik % 60).padStart(2, "0");
          countdownEl.textContent = `${mm}:${ss}`;
          countdownEl.classList.toggle("book-countdown-urgent", sisaDetik < 60);
        }, 1000);
      }

      // ---- fase "gagal": Payment Failed/Cancelled ----
      function renderFaseGagal() {
        body.appendChild(MugenUI.el("div", { class: "card book-selesai" }, [
          MugenUI.el("div", { class: "book-selesai-icon book-selesai-icon-gagal" }, "✕"),
          MugenUI.el("h2", {}, "Payment Failed"),
          MugenUI.el("div", { class: "subtitle" }, "Payment failed or was cancelled. Please make a new booking to try again."),
        ]));
        const btnUlang = MugenUI.el("button", { class: "btn-primary", type: "button", style: "width:100%;margin-top:16px;" }, "Try Again");
        tambahkanEfekRipple(btnUlang);
        btnUlang.addEventListener("click", () => { fase = "metode"; gantiFase(); });
        body.appendChild(btnUlang);
      }

      // ---- fase "kedaluwarsa": Payment Expired ----
      function renderFaseKedaluwarsa() {
        body.appendChild(MugenUI.el("div", { class: "card book-selesai" }, [
          MugenUI.el("div", { class: "book-selesai-icon book-selesai-icon-gagal" }, "⏱"),
          MugenUI.el("h2", {}, "Payment Expired"),
          MugenUI.el("div", { class: "subtitle" }, "The payment deadline has passed. Please make a new payment."),
        ]));
        const btnBaru = MugenUI.el("button", { class: "btn-primary", type: "button", style: "width:100%;margin-top:16px;" }, "Make New Payment");
        tambahkanEfekRipple(btnBaru);
        btnBaru.addEventListener("click", () => { fase = "metode"; gantiFase(); });
        body.appendChild(btnBaru);
      }

      function gantiFase() {
        body.innerHTML = "";
        if (fase === "bayar") renderFasePembayaran();
        else if (fase === "metode") renderFaseMetode();
        else if (fase === "waiting") renderFaseWaiting();
        else if (fase === "gagal") renderFaseGagal();
        else if (fase === "kedaluwarsa") renderFaseKedaluwarsa();
        else renderFaseCheckout();
      }

      gantiFase();
    }

    // Pesan Otomatis Berdasarkan Jam Operasional Tenant (permintaan Owner):
    // `r.dibuat_di_luar_jam_operasional` dihitung SERVER-SIDE saat booking
    // ini dibuat (booking_db.buat_booking(), pakai waktu WIB AKTUAL saat
    // customer menekan Confirm -- BUKAN jam appointment yang dipilih,
    // BUKAN jam browser customer) -- field TRANSIEN, hanya ada di respons
    // booking BARU SAJA dibuat (state.bookingResult), TIDAK pernah
    // ditanyakan ulang setelah layar ini. Di dalam jam operasional: teks
    // pesan_penutup Owner TETAP APA ADANYA (tidak diubah sama sekali) --
    // di luar jam operasional: SELALU ganti dengan pesan yang menjelaskan
    // toko sedang tutup + jam buka berikutnya (dari pengaturan.jam_buka
    // ASLI milik tenant, TIDAK PERNAH hardcode 10:00/20:00).
    function pesanPenutupFinal(r) {
      if (r.dibuat_di_luar_jam_operasional) {
        return `Your booking has been received. ${identitas.nama_barbershop} is currently outside operating hours. `
          + `Our team will contact you to confirm during our next operating hours, starting at ${pengaturan.jam_buka}.`;
      }
      return pengaturan.pesan_penutup || "Thank you! We'll reach out to you on WhatsApp shortly to confirm.";
    }

    // ================= STEP 7: BOOKING BERHASIL =================
    // REVISI UI/UX ("ganti desain Booking Summary & Booking Berhasil",
    // PERMINTAAN Owner, lihat gambar referensi yang dikirim): icon+judul+
    // subjudul sekarang di LUAR kartu (polos, tanpa .card, beda dari
    // sebelumnya yang membungkus SEMUANYA -- termasuk detail booking --
    // dalam SATU .card.book-selesai) -- "Detail Booking" jadi kartu
    // TERSENDIRI dengan badge status "Diterima", dan pesan konfirmasi
    // (pesanPenutupFinal(), isinya TIDAK berubah) pindah ke kotak info
    // terpisah bergaya (IKON_INFO_SVG), bukan lagi teks polos `.subtitle`.
    // REVISI LANJUTAN (PERMINTAAN Owner: halaman cek status booking ikut
    // gaya yang sama): `.book-selesai`/`.book-selesai-icon` sekarang HANYA
    // dipakai renderPayment()::renderFaseGagal()/renderFaseKedaluwarsa()
    // (fase gagal/kedaluwarsa DI DALAM wizard booking baru -- DI LUAR
    // permintaan ini, sengaja TIDAK disentuh). _renderHasilCekStatus()
    // (renderHasil()/renderGatewayWaiting(), dipakai renderSudahBooking()/
    // renderStatusToken()) SUDAH ikut dipindah ke markup Dark Luxury yang
    // sama (lihat statusHero()/kartuDetailBooking() di atas).
    // `.book-selesai-actions` (flex kolom tombol polos, TANPA warna/bg)
    // TETAP dipakai kedua layar -- aman, tidak terikat tema terang/gelap.
    function renderConfirmed() {
      const r = state.bookingResult;
      const nomorTransaksi = r.nomor_transaksi || MugenUI.buatNomorTransaksi(r, identitas.nama_barbershop);
      const jumlahLayanan = hitungJumlahLayanan(r.daftar_service);

      body.appendChild(MugenUI.el("div", { class: "book-confirmed-hero" }, [
        MugenUI.el("div", { class: "book-dlx-success-icon", html: IKON_KALENDER_CENTANG_SVG }),
        MugenUI.el("h2", {}, "Booking Successful!"),
        MugenUI.el("div", { class: "subtitle" }, "Thank you, your booking has been received."),
      ]));

      // Chip nomor referensi -- klik untuk menyalin (reuse
      // _salinTeksKeClipboard(), SAMA PERSIS pola "Sudah Booking?").
      const refChip = MugenUI.el("button", { type: "button", class: "book-appt-ref-chip" }, [
        MugenUI.el("span", { class: "book-icon-inline", html: IKON_FILE_SVG }),
        MugenUI.el("span", {}, `Ref. ${nomorTransaksi}`),
        MugenUI.el("span", { class: "book-icon-inline", html: IKON_SALIN_SVG }),
      ]);
      refChip.addEventListener("click", () => _salinTeksKeClipboard(nomorTransaksi));
      body.appendChild(MugenUI.el("div", { style: "text-align:center;" }, [refChip]));

      body.appendChild(MugenUI.el("div", { class: "book-appt-card" }, [
        MugenUI.el("div", { class: "book-appt-section-title" }, [
          MugenUI.el("span", { class: "book-dlx-icon-badge", html: IKON_KALENDER_SVG }),
          MugenUI.el("span", { style: "flex:1;" }, "Booking Details"),
          MugenUI.el("span", { class: "book-status-badge" }, "Accepted"),
        ]),
        apptSection(null, [
          apptRow("Barber", r.nama_barber),
          apptRow("Date", MugenUI.formatTanggal(r.tanggal)),
          apptRow("Time", r.jam_mulai),
        ]),
        apptSection("Service", [apptRow(r.daftar_service, `${jumlahLayanan} service${jumlahLayanan > 1 ? "s" : ""}`)], IKON_RAZOR_SVG),
        MugenUI.el("div", { class: "book-appt-total" }, [
          MugenUI.el("span", {}, "Total"),
          MugenUI.el("span", { class: "book-appt-total-value" }, MugenUI.formatRupiah(r.total_harga)),
        ]),
      ]));

      body.appendChild(MugenUI.el("div", { class: "book-info-box" }, [
        MugenUI.el("span", { class: "book-info-box-icon", html: IKON_INFO_SVG }),
        MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "book-info-box-title" }, "Confirmation Information"),
          MugenUI.el("div", { class: "book-info-box-text" }, pesanPenutupFinal(r)),
        ]),
      ]));

      const actions = MugenUI.el("div", { class: "book-selesai-actions" });

      // REVISI UI/UX Premium: "Add to Calendar" -- file .ics dibuat MURNI di
      // klien dari data booking yang sudah tampil di layar (lihat buatIcs()),
      // TIDAK memanggil endpoint apa pun. Ikon SVG (IKON_KALENDER_SVG)
      // menggantikan emoji 📅 (PERMINTAAN Owner -- lihat catatan di
      // definisi IKON_KALENDER_SVG).
      const btnKalender = MugenUI.el("button", { type: "button", class: "book-btn-pill" }, [
        MugenUI.el("span", { class: "book-icon-inline", html: IKON_KALENDER_SVG }),
        "Add to Calendar",
      ]);
      tambahkanEfekRipple(btnKalender);
      btnKalender.addEventListener("click", () => unduhIcs(r, identitas.nama_barbershop));
      actions.appendChild(btnKalender);

      // "Kembali ke Beranda" -- kembali ke Landing Page (renderLanding), reuse
      // fungsi render() yang sama persis dipanggil router.js saat #/book
      // pertama dibuka (bukan endpoint/logika baru). PERMINTAAN Owner: tombol
      // "Book Another Appointment" DIHAPUS (ikut gambar referensi persis --
      // customer yang mau booking lagi tinggal buka halaman booking dari awal).
      const btnBeranda = MugenUI.el("button", { class: "btn-primary", type: "button" }, [
        MugenUI.el("span", { class: "book-icon-inline", html: IKON_RUMAH_SVG }),
        "Back to Home",
      ]);
      tambahkanEfekRipple(btnBeranda);
      btnBeranda.addEventListener("click", () => {
        window.removeEventListener("popstate", onPopState);
        root.innerHTML = "";
        render(root);
      });
      actions.appendChild(btnBeranda);

      body.appendChild(actions);
    }

    pushHistoryStep(1);
    renderAll();
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageBookPublic begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageBookPublic = PageBookPublic;
