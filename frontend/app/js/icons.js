// icons.js — PERMINTAAN Owner ("desain kurang ikon/ilustrasi"): kumpulan
// SVG ikon outline terpusat, dipakai sidebar navigasi (nav.js), kartu
// statistik Dashboard (dashboard_owner.js), empty state (ui.js), dan kolom
// Metode Pembayaran (booking.js/pos.js). SENGAJA inline SVG string (BUKAN
// font ikon/library eksternal dari CDN) -- konsisten dengan filosofi
// aplikasi ini menghindari aset eksternal (lihat booking_notif.js::
// playChime(), chime disintesis sendiri lewat Web Audio API dengan alasan
// yang sama persis: tanpa request jaringan tambahan, tetap berfungsi
// offline, ter-cache Service Worker seperti file JS lain). Gaya: outline
// 2px, stroke="currentColor" (otomatis ikut warna teks di sekitarnya,
// termasuk saat hover/active/dark mode -- tidak perlu varian warna
// terpisah), viewBox 24x24, ukuran tampil diatur lewat CSS (.icon-inline/
// .nav-icon/dst), BUKAN atribut width/height tetap di SVG-nya sendiri.

const MugenIcons = (() => {
  const S = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

  return {
    // ---- Sidebar navigasi ----
    dashboard: `<svg ${S}><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="12" width="8" height="9" rx="1.5"/><rect x="3" y="15" width="8" height="6" rx="1.5"/></svg>`,
    inputData: `<svg ${S}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M9 13h6"/><path d="M9 17h6"/></svg>`,
    rekap: `<svg ${S}><path d="M3 21h18"/><rect x="5" y="11" width="3.5" height="8" rx="0.5"/><rect x="10.3" y="6" width="3.5" height="13" rx="0.5"/><rect x="15.5" y="14" width="3.5" height="5" rx="0.5"/></svg>`,
    karyawan: `<svg ${S}><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16.5 6.2a3.2 3.2 0 0 1 0 6.1"/><path d="M15.5 14.3c2.8.5 5 2.8 5 5.7"/></svg>`,
    absensi: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/></svg>`,
    booking: `<svg ${S}><rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18"/><path d="M8 3v4"/><path d="M16 3v4"/></svg>`,
    keuangan: `<svg ${S}><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h13A2.5 2.5 0 0 1 21 7.5V9H3z"/><path d="M3 9v8a2.5 2.5 0 0 0 2.5 2.5h13A2.5 2.5 0 0 0 21 17V9"/><path d="M16 14h2"/></svg>`,
    pos: `<svg ${S}><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 4h2.3l2.1 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.6L21 7.5H6"/></svg>`,
    produk: `<svg ${S}><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/></svg>`,
    whatsapp: `<svg ${S}><path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 20l1.1-5.4A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8.5 9.8c.2 2.9 2.7 5.4 5.6 5.6" stroke-dasharray="0.1 3"/></svg>`,
    // FITUR BARU Live Chat (Inbox WhatsApp customer).
    liveChat: `<svg ${S}><path d="M4 4.5h16v11H8.5L4 19.5z"/><path d="M8 9h8"/><path d="M8 12.5h5"/></svg>`,
    billing: `<svg ${S}><rect x="2.5" y="5" width="19" height="14" rx="2.2"/><path d="M2.5 10h19"/><path d="M6 15h4"/></svg>`,
    setting: `<svg ${S}><circle cx="12" cy="12" r="3"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.4-2-3.4-2.3.8a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.5 2.5a7.6 7.6 0 0 0-2.6 1.5l-2.3-.8-2 3.4 2 1.4a7.6 7.6 0 0 0 0 3l-2 1.4 2 3.4 2.3-.8a7.6 7.6 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.6 7.6 0 0 0 2.6-1.5l2.3.8 2-3.4z"/></svg>`,
    // FITUR Kru (OB): ikon checklist (clipboard + centang) untuk menu
    // "Pekerjaan".
    pekerjaan: `<svg ${S}><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3.5h6v2H9z"/><path d="M8.5 12.5l2 2 4-4.2"/></svg>`,

    // ---- Kartu statistik Dashboard ----
    service: `<svg ${S}><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.3 7.8 19 19"/><path d="M19 5 8.3 16.2"/></svg>`,
    komisi: `<svg ${S}><rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 6v12M18 6v12"/></svg>`,
    tips: `<svg ${S}><path d="M12 3v3"/><path d="M12 21c3.5 0 6-2.5 6-6V9H6v6c0 3.5 2.5 6 6 6Z"/><path d="M6 11H4.5A2.5 2.5 0 0 0 4 15.9"/><path d="M18 11h1.5A2.5 2.5 0 0 1 20 15.9"/></svg>`,
    uangHarian: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="M12 7.5v9"/><path d="M15 9.8c0-1.3-1.3-2.3-3-2.3s-3 1-3 2.3c0 3 6 1.4 6 4.4 0 1.3-1.3 2.3-3 2.3s-3-1-3-2.3"/></svg>`,
    bonusCustomer: `<svg ${S}><rect x="3" y="9" width="18" height="11" rx="1.5"/><path d="M3 13h18"/><path d="M12 9v11"/><path d="M12 9c-1.8 0-3.3-1.3-3.3-3S10.2 3 12 4.6C13.8 3 15.3 4.2 15.3 6S13.8 9 12 9Z"/></svg>`,
    pengeluaran: `<svg ${S}><path d="M12 4v13"/><path d="M7 12l5 5 5-5"/><path d="M5 20h14"/></svg>`,
    penjualanProduk: `<svg ${S}><path d="M12.4 3h6.1A1.5 1.5 0 0 1 20 4.5v6.1a1.5 1.5 0 0 1-.44 1.06l-8 8a1.5 1.5 0 0 1-2.12 0l-6-6a1.5 1.5 0 0 1 0-2.12l8-8A1.5 1.5 0 0 1 12.4 3Z"/><circle cx="16" cy="7" r="1.3"/></svg>`,
    labaKotor: `<svg ${S}><path d="M3 7 10 14l4-4 7 7"/><path d="M14 7h7v7"/></svg>`,

    // ---- Lain-lain ----
    emptyBox: `<svg ${S}><path d="M3 9.5 12 5l9 4.5V18L12 22l-9-4.5Z"/><path d="M3 9.5 12 14l9-4.5"/><path d="M12 14v8"/></svg>`,
    // Logo QRIS (vektor, sudut tajam, dengan garis siku di kiri atas dan kanan bawah) -- mengikuti warna teks (currentColor)
    logoQris: `<svg viewBox="21 20 193 78" fill="currentColor" fill-rule="evenodd" aria-hidden="true" focusable="false"><path d="M80.25 95.25L80.25 71L68.25 71L68.25 95.25ZM62 82.5L62 71L44.25 71L44.25 35.25L35.2 35.25A3.2 3.2 0 0 0 32 38.45L32 79.3A3.2 3.2 0 0 0 35.2 82.5ZM98 82.5L98 65L116.5 82.5L132.5 82.5L115 65L132.5 65L132.5 35.25L85.75 35.25L85.75 47L120.75 47L120.75 53.25L85.75 53.25L85.75 82.5ZM150.5 82.5L150.5 35.25L138.25 35.25L138.25 82.5ZM203 82.5L203 53.25L171.25 53.25L171.25 47L203 47L203 35.25L155.75 35.25L155.75 65L187.75 65L187.75 71L155.75 71L155.75 82.5ZM62 65L62 53.25L50.5 53.25L50.5 65ZM80.25 65L80.25 38.45A3.2 3.2 0 0 0 77.05 35.25L50.5 35.25L50.5 47L68.25 47L68.25 65ZM54 61.25L54 56.25L58.75 56.25L58.75 61.25ZM23.9 46.9V27Q23.9 22.7 28.2 22.7H47.9V25.6H28.3Q26.9 25.6 26.9 27V46.9ZM211.3 71.1V91.1Q211.3 95.4 207 95.4H187.2V92.5H206.9Q208.3 92.5 208.3 91.1V71.1Z"/></svg>`,
    qris: `<svg ${S}><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM19 14h2M14 19h2M19 19h2"/></svg>`,
    cash: `<svg ${S}><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 10v4M18 10v4"/></svg>`,
    gateway: `<svg ${S}><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 9.5h20"/><path d="M6 14h4"/></svg>`,
    // FITUR BARU (PERMINTAAN Owner, redesign kartu Payment Method
    // book_public.js): ikon "bank klasik" untuk opsi Virtual Account --
    // atap segitiga + kolom + alas, gaya outline sama seperti ikon lain.
    sampah: `<svg ${S}><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m6 6 1 14h10l1-14"/><path d="M10 11v6M14 11v6"/></svg>`,
    tautanLuar: `<svg ${S}><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5H5V5h5"/></svg>`,
    tanya: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="M9.2 9.3a2.9 2.9 0 0 1 5.5 1.2c0 1.9-2.7 2.3-2.7 4"/><path d="M12 17.6h.01"/></svg>`,
    kutip: `<svg ${S}><path d="M10 7H6.5A2.5 2.5 0 0 0 4 9.5V13a2 2 0 0 0 2 2h3v-4H6.5"/><path d="M20 7h-3.5A2.5 2.5 0 0 0 14 9.5V13a2 2 0 0 0 2 2h3v-4h-2.5"/></svg>`,
    monitor: `<svg ${S}><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8"/><path d="M12 16v4"/></svg>`,
    kunci: `<svg ${S}><circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.7-8.7"/><path d="m16 7 3 3"/><path d="m14 9 2 2"/></svg>`,
    persen: `<svg ${S}><path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/></svg>`,
    tukar: `<svg ${S}><path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="m17 20 4-4-4-4"/><path d="M21 16H7"/></svg>`,
    bank: `<svg ${S}><path d="M12 3 21 9H3Z"/><path d="M5 9v9M9.5 9v9M14.5 9v9M19 9v9"/><path d="M3 21h18"/></svg>`,
    bayarNanti: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5l3.3 1.8"/></svg>`,
    // FITUR BARU E-Wallet via Direct Debit (ShopeePay/DANA/OVO) -- ikon
    // dompet sederhana untuk opsi pembayaran ini di book_public.js.
    wallet: `<svg ${S}><path d="M3 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M16 12h3v3h-3a1.5 1.5 0 0 1 0-3Z"/></svg>`,

    // ---- PERMINTAAN Owner ("ikon di tiap dropdown sesuai artinya"):
    // dipakai MugenUI.selectIcon() (ui.js) untuk ikon prefix di dalam
    // <select> (Bulan/Tahun/filter status/jenis/metode dkk) di seluruh app.
    calendar: `<svg ${S}><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
    filter: `<svg ${S}><path d="M4 5h16"/><path d="M7 12h10"/><path d="M10.5 19h3"/></svg>`,
    // REDESAIN Rekap Transaksi Barber (foto referensi Owner, kartu
    // "Pengaturan Laporan PDF"): ikon dokumen sederhana (sudut terlipat +
    // garis teks), dipakai badge kecil di header kartu -- BUKAN huruf
    // "PDF" literal (SVG outline, bukan font ikon), judul kartu di
    // sebelahnya sudah cukup jelas konteksnya.
    pdf: `<svg ${S}><path d="M7 2h7l4 4v15a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M14 2v4a1 1 0 0 0 1 1h4"/><path d="M9 13h6M9 17h4"/></svg>`,
    // Redesain POS (PERMINTAAN Owner, foto referensi): ikon aksi baris
    // Keranjang/Draft + tombol Lanjut ke Pembayaran.
    pensil: `<svg ${S}><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
    tempatSampah: `<svg ${S}><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>`,
    chevronKanan: `<svg ${S}><path d="m9 6 6 6-6 6"/></svg>`,
    chevronKiri: `<svg ${S}><path d="m15 6-6 6 6 6"/></svg>`,
    kartuBayar: `<svg ${S}><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/><path d="M6 15h4"/></svg>`,
    daftar: `<svg ${S}><path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>`,
    // Sheet "Cetak Laporan PDF" (PERMINTAAN Owner, foto referensi): ikon
    // dokumen dengan huruf "PDF" di dalamnya (beda dari `pdf` di atas yang
    // polos) -- dipakai badge besar di header bottom-sheet cetak PDF Rekap.
    pdfBadge: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 2h7l4 4v15a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M14 2v4a1 1 0 0 0 1 1h4"/><text x="12" y="17.6" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="6.4" font-weight="800" fill="currentColor" stroke="none">PDF</text></svg>`,
    tag: `<svg ${S}><path d="M12.4 3h6.1A1.5 1.5 0 0 1 20 4.5v6.1a1.5 1.5 0 0 1-.44 1.06l-8 8a1.5 1.5 0 0 1-2.12 0l-6-6a1.5 1.5 0 0 1 0-2.12l8-8A1.5 1.5 0 0 1 12.4 3Z"/><circle cx="16" cy="7" r="1.3"/></svg>`,
    statusCheck: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>`,
    centang: `<svg ${S}><path d="m5 12.5 4.5 4.5L19 7"/></svg>`,
    // lampiran file (paperclip) + berkas/dokumen (Live Chat kirim/terima file)
    lampiran: `<svg ${S}><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`,
    // emoji (wajah tersenyum) -- tombol pemilih emoji Live Chat
    emoji: `<svg ${S}><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`,
    // ikon halaman Operasional Kru (Owner): orang tunggal, ulangi (pekerjaan berkala), peringatan, jeda (nonaktif)
    bendera: `<svg ${S}><path d="M4 22V4"/><path d="M4 4h13l-2 4 2 4H4"/></svg>`,
    orang: `<svg ${S}><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,
    ulangi: `<svg ${S}><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>`,
    peringatanLingkaran: `<svg ${S}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
    jeda: `<svg ${S}><circle cx="12" cy="12" r="10"/><line x1="10" y1="9" x2="10" y2="15"/><line x1="14" y1="9" x2="14" y2="15"/></svg>`,
    berkas: `<svg ${S}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
    // dua centang (status pesan "diterima"/"dibaca" di Live Chat, glyph Lucide check-check)
    centangGanda: `<svg ${S}><path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/></svg>`,
    ilustrasiKomisi: `<svg viewBox="0 0 240 200" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M52 112c-14-30 4-62 44-72 28-7 62-2 82 16 22 20 20 58-4 78-28 24-84 26-112-4-4-6-8-12-10-18Z" fill="#EDE4FF"/><g transform="rotate(-8 105 105)"><rect x="62" y="38" width="86" height="116" rx="11" fill="#fff" stroke="#6D28D9" stroke-width="5"/><rect x="72" y="48" width="66" height="26" rx="5" fill="#8B5CF6"/><text x="105" y="69" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="22" font-weight="800" fill="#fff">%</text><g fill="#8B5CF6"><rect x="72" y="86" width="17" height="11" rx="5.5"/><rect x="96" y="86" width="17" height="11" rx="5.5"/><rect x="120" y="86" width="17" height="11" rx="5.5"/><rect x="72" y="104" width="17" height="11" rx="5.5"/><rect x="96" y="104" width="17" height="11" rx="5.5"/><rect x="120" y="104" width="17" height="11" rx="5.5"/><rect x="72" y="122" width="17" height="11" rx="5.5"/><rect x="96" y="122" width="17" height="11" rx="5.5"/><rect x="120" y="122" width="17" height="11" rx="5.5"/></g></g><g stroke="#6D28D9" stroke-width="4" fill="#A78BFA"><path d="M142 118v36c0 6 12 11 26 11s26-5 26-11v-36"/><ellipse cx="168" cy="118" rx="26" ry="11" fill="#C4B5FD"/><path d="M142 134c0 6 12 11 26 11s26-5 26-11" fill="none"/><path d="M142 148c0 6 12 11 26 11s26-5 26-11" fill="none"/></g><g stroke="#6D28D9" stroke-width="4" stroke-linecap="round" fill="none"><path d="M168 56l8-9"/><path d="M186 70l14-3"/><path d="M42 78l-9-5"/></g></svg>`,
    kalkulator: `<svg ${S}><rect x="5" y="3" width="14" height="18" rx="2.5"/><rect x="8" y="6" width="8" height="3.5" rx="1"/><path d="M8.5 13h.01M12 13h.01M15.5 13h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01"/></svg>`,
    gripTitik: `<svg ${S}><circle cx="9" cy="6" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.4" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.4" fill="currentColor" stroke="none"/></svg>`,
    plusLingkaran: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>`,
    perisai: `<svg ${S}><path d="M12 3 5 6v5c0 4.5 3 8.2 7 10 4-1.8 7-5.5 7-10V6l-7-3Z"/><path d="m9 12 2.2 2.2L15.5 10"/></svg>`,
    mahkota: `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><path d="M3 7.5 7.5 11 12 4.5 16.5 11 21 7.5 19.2 18H4.8L3 7.5Zm2.2 12.5h13.6v1.8H5.2V20Z"/></svg>`,
    penggunaGanda: `<svg ${S}><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><circle cx="17" cy="9" r="2.4"/><path d="M16.5 14.6c2.7.2 4.5 2 4.5 4.9"/></svg>`,
    mata: `<svg ${S}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>`,
    putarLingkaran: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5Z"/></svg>`,
    excel: `<svg ${S}><path d="M7 2h7l4 4v15a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M14 2v4a1 1 0 0 0 1 1h4"/><path d="m9.5 12 4 5m0-5-4 5"/></svg>`,
    // Ikon customer support (headset + mikrofon) -- tombol melayang Live Chat.
    headset: `<svg ${S}><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.8"/><rect x="17" y="14" width="4" height="6" rx="1.8"/><path d="M19 20c0 1.7-2.2 2-5 2"/><circle cx="13" cy="22" r=".6" fill="currentColor"/></svg>`,
    basisData: `<svg ${S}><ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6M4.5 11.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/></svg>`,
    kurungKurawal: `<svg ${S}><path d="M8 4c-2 0-3 1-3 3v2c0 1.5-.8 2.5-2 3 1.2.5 2 1.5 2 3v2c0 2 1 3 3 3M16 4c2 0 3 1 3 3v2c0 1.5.8 2.5 2 3-1.2.5-2 1.5-2 3v2c0 2-1 3-3 3"/></svg>`,
    mataCoret: `<svg ${S}><path d="M3 3l18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.3 4M6.5 7.5C3.6 9.2 2 12 2 12s3.6 7 10 7c1.6 0 3-.4 4.3-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`,
    lonceng: `<svg ${S}><path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>`,
    layarBulan: `<svg ${S}><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="M13.5 7a3.2 3.2 0 1 0 3.5 4.3A3 3 0 0 1 13.5 7Z"/></svg>`,
    toko: `<svg ${S}><path d="M4 9V7l2-4h12l2 4v2"/><path d="M4 9a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 6 0 2.5 2.5 0 0 0 5 0"/><path d="M5 12v9h14v-9"/><path d="M10 21v-5h4v5"/></svg>`,
    surat: `<svg ${S}><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>`,

    // PERMINTAAN Owner (tombol "Keluar" sidebar jadi ikon polos, bukan
    // tombol lebar): pintu + panah keluar -- dipakai nav.js::btnLogout
    // untuk SEMUA role (satu implementasi dipakai bersama).
    logout: `<svg ${S}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,

    // REDESIGN Dashboard Absensi (permintaan Owner, kartu statistik
    // berwarna "Tidak Check In"/"Belum Hadir"): dua ikon baru, mengikuti
    // gaya stroke SATU warna yang sama persis seperti ikon lain di atas
    // (bukan aset luar). `login` sengaja cermin PERSIS dari `logout` di
    // atas (arah panah dibalik) supaya terasa sepasang.
    login: `<svg ${S}><path d="M15 21h4a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-4"/><polyline points="8 7 3 12 8 17"/><line x1="3" y1="12" x2="15" y2="12"/></svg>`,
    personX: `<svg ${S}><circle cx="8" cy="8" r="3.2"/><path d="M2 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M17 8l5 5"/><path d="M22 8l-5 5"/></svg>`,

    // REDESIGN Dashboard Kru: ikon profil sederhana (header sapaan).
    user: `<svg ${S}><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/></svg>`,

    // FITUR BARU Reply WhatsApp (Live Chat, PERMINTAAN Owner): tombol
    // "balas" per bubble (hover/tap, lihat live_chat_widget.js).
    reply: `<svg ${S}><polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/></svg>`,

    // PERMINTAAN Owner (aksi per-baris tabel Daftar Produk jadi satu
    // tombol menu, bukan banyak tombol sejajar): titik tiga vertikal,
    // isi solid (BUKAN outline seperti ikon lain -- fill/stroke di-override
    // langsung di tiap <circle> supaya tetap pakai currentColor).
    moreVertical: `<svg ${S}><circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none"/></svg>`,

    // PERMINTAAN Owner (tombol Cetak PDF tab Bulanan/Pengeluaran Rekap --
    // "tidak perlu kartu Laporan PDF, ganti ikon print saja"): printer
    // klasik (badan + kertas keluar atas + kertas keluar bawah).
    print: `<svg ${S}><path d="M6 9V3h12v6"/><rect x="5" y="9" width="14" height="8" rx="1.5"/><path d="M6 17v4h12v-4"/></svg>`,

    // PERMINTAAN Owner (tombol "Tambah Produk" di header "Daftar Produk"
    // -- form pindah jadi modal): plus polos, dipakai jadi ikon prefix
    // tombol tambah/buat baru.
    plus: `<svg ${S}><path d="M12 5v14M5 12h14"/></svg>`,
    koin: `<svg ${S}><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></svg>`,
    panahNaik: `<svg ${S}><path d="M12 19V5M6 11l6-6 6 6"/></svg>`,
    panahTurun: `<svg ${S}><path d="M12 5v14M6 13l6 6 6-6"/></svg>`,
    panahBolakBalik: `<svg ${S}><path d="M8 4v16M4 16l4 4 4-4M16 20V4M12 8l4-4 4 4"/></svg>`,
    chevronGanda: `<svg ${S}><path d="m6 6 6 6-6 6M13 6l6 6-6 6"/></svg>`,
    hadiah: `<svg ${S}><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8"/><path d="M12 8c-1.5-3-5.5-3.5-5.5-1S9 8 12 8Zm0 0c1.5-3 5.5-3.5 5.5-1S15 8 12 8Z"/></svg>`,
    minusLingkaran: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>`,
    bintangKosong: `<svg ${S}><path d="M12 3.5l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.6-4.1 6.1-.6z"/></svg>`,
    bintangIsi: `<svg ${S} style="fill:currentColor"><path d="M12 3.5l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.6-4.1 6.1-.6z"/></svg>`,
    tester: `<svg ${S}><path d="M9 3h6M10 3v6.2L4.6 18.4A2 2 0 0 0 6.3 21.4h11.4a2 2 0 0 0 1.7-3L14 9.2V3"/><path d="M7.5 15h9"/></svg>`,
    jendela: `<svg ${S}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/></svg>`,
    gambar: `<svg ${S}><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="1.6"/><path d="m21 15-4.5-4.5L6 21"/></svg>`,
    bagikan: `<svg ${S}><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>`,
    dokumen: `<svg ${S}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>`,
    kalenderCek: `<svg ${S}><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18m-11 5 2 2 4-4"/></svg>`,
    instagram: `<svg ${S}><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/></svg>`,
    tiktok: `<svg ${S}><path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M14 3c.3 2.4 1.9 4 4.5 4.2"/></svg>`,
    tautan: `<svg ${S}><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg>`,
    salin: `<svg ${S}><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>`,
    bukaLuar: `<svg ${S}><path d="M14 4h6v6M20 4 10 14"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`,
    pesanChat: `<svg ${S}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/></svg>`,
    larang: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/></svg>`,
    chevronBawah: `<svg ${S}><path d="m6 9 6 6 6-6"/></svg>`,
    gunting: `<svg ${S}><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/></svg>`,
    simpan: `<svg ${S}><path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M7 3v5h8V3M7 21v-7h10v7"/></svg>`,
    calendarTambah: `<svg ${S}><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M12 13v6M9 16h6"/></svg>`,

    // PERMINTAAN Owner (pencarian produk di Daftar Produk, pakai ikon):
    // kaca pembesar -- dipakai MugenUI.selectIcon() sebagai prefix input
    // teks pencarian (fungsinya generik, bukan cuma untuk <select>).
    search: `<svg ${S}><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,

    // PERMINTAAN Owner (tombol "+ Tambah ke Keranjang" di Kasir POS jadi
    // ikon saja, tanpa teks): keranjang belanja klasik -- dipakai pos.js
    // di wizard checkout biasa (bukan di kartu Draft, yang submit-nya
    // langsung lewat tombol teks terpisah).
    keranjang: `<svg ${S}><path d="M3 4h2.2l2.1 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.6L21 8H6.5"/><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/></svg>`,

    // FITUR BARU (PERMINTAAN Owner): link "Syarat & Ketentuan Booking
    // Online" di fase Pembayaran book_public.js -- dokumen + centang
    // (menyampaikan "ketentuan yang disetujui"), gaya outline sama seperti
    // ikon lain di atas (BUKAN aset luar).
    syaratKetentuan: `<svg ${S}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="m8.5 14.2 2 2 4-4.4"/></svg>`,

    // PERMINTAAN Owner (klik "No. Transaksi" di Booking List mematikan
    // notifikasi suara booking itu secara permanen): lonceng + garis
    // silang -- indikator kecil di samping nomor yang sudah dimatikan,
    // dipakai pages/booking.js::bookingTable().
    bellOff: `<svg ${S}><path d="M8.5 5.5A4 4 0 0 1 16 8v3.5l2 3.5H6"/><path d="M10.5 18a1.8 1.8 0 0 0 3 0"/><line x1="3" y1="3" x2="21" y2="21"/></svg>`,
    close: `<svg ${S}><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`,

    // REVISI UI/UX Premium (PERMINTAAN Owner -- "Modern Floating Toast"):
    // 4 ikon status Lucide, dipakai ui.js::toast() -- warna ikon diatur
    // lewat CSS per jenis toast (.toast.success svg dst, bukan atribut
    // warna di sini), bentuknya SAMA PERSIS glyph resmi Lucide (check-
    // circle/x-circle/alert-triangle/info) supaya konsisten gaya outline
    // 2px yang sudah dipakai seluruh ikon lain di file ini.
    checkCircle: `<svg ${S}><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`,

    // PERMINTAAN Owner: ikon "Refresh CCW" (glyph resmi Lucide RefreshCcw)
    // untuk tombol "Pulihkan Checkout" (pages/pos.js) -- sekarang jadi link
    // teks+ikon, bukan tombol solid.
    refreshCcw: `<svg ${S}><path d="M3 2v6h6"/><path d="M21 12A9 9 0 0 0 6 5.3L3 8"/><path d="M21 22v-6h-6"/><path d="M3 12a9 9 0 0 0 15 6.7l3-2.7"/></svg>`,

    // FITUR BARU Upload Manual Transaksi Hari Ini -> Rekap (PERMINTAAN
    // Owner): ikon upload polos (tray + panah ke atas) untuk tombol
    // icon-only di kartu Detail (pages/pos.js).
    upload: `<svg ${S}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,

    // Tombol hapus keypad angka (glyph Lucide delete).
    backspace: `<svg ${S}><path d="M20 5H9l-7 7 7 7h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Z"/><path d="m18 9-6 6"/><path d="m12 9 6 6"/></svg>`,

    // PERMINTAAN Owner (dialog "Konfirmasi Upload Rekap"): ikon awan + panah
    // ke atas (glyph Lucide cloud-upload) -- lambang upload ke cloud/Rekap.
    cloudUpload: `<svg ${S}><path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2"/><path d="M12 12v9"/><path d="m16 16-4-4-4 4"/></svg>`,

    // FITUR BARU Dukungan Gambar Masuk Live Chat (PERMINTAAN Owner): ikon
    // download polos (tray + panah ke BAWAH, kebalikan `upload` di atas)
    // untuk tombol di tengah thumbnail -- gambar resolusi penuh baru
    // diunduh saat ikon ini diklik (pages/live_chat.js/live_chat_widget.js).
    download: `<svg ${S}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    xCircle: `<svg ${S}><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>`,
    alertTriangle: `<svg ${S}><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
    infoCircle: `<svg ${S}><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,

    // PERMINTAAN Owner ("Penyesuaian Animasi Sidebar Rivoir" -- desain
    // tombol hamburger): 3 garis rata kiri, baris PALING BAWAH sengaja
    // lebih pendek (bukan baris tengah) -- proporsi persis diukur dari
    // screenshot referensi Owner (garis atas & tengah sama panjang, garis
    // bawah ~45% panjangnya) -- HANYA bentuk ikon ini yang mengadopsi
    // referensi Claude AI (bukan desain/tampilan sidebar lainnya, lihat
    // router.js::shell()/style.css .hamburger).
    menuTrigger: `<svg ${S}><path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h7"/></svg>`,

    // FITUR BARU Persistent Floating Live Chat: tombol kembali (layar thread
    // -> daftar kontak), minimize (panel desktop -> tombol mengambang), dan
    // kirim (tombol input balasan) -- lihat live_chat_widget.js.
    arrowLeft: `<svg ${S}><path d="M19 12H5"/><path d="m11 18-6-6 6-6"/></svg>`,
    minimize: `<svg ${S}><path d="M5 12h14"/></svg>`,
    send: `<svg ${S}><path d="m3 11 18-8-8 18-2-8z"/><path d="M12 13 21 3"/></svg>`,

    // RESTRUKTURISASI Super Admin: ikon globe utk grup navigasi "Website"
    // (FAQ/Kontak/Footer Landing Page) -- belum ada ikon yang cocok di
    // daftar atas, SATU-SATUNYA ikon baru yang ditambah untuk redesain ini.
    website: `<svg ${S}><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>`,

    // REDESIGN Dashboard Owner (ikuti gambar referensi): 2 ikon baru --
    // "star" (header kartu "Service Terpopuler") dan "trendingUp" (header
    // grafik "Pendapatan Harian") -- tidak ada ikon cocok di daftar atas
    // yang belum dipakai konteks lain di halaman yang sama.
    star: `<svg ${S}><path d="M12 3.5l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.6-4.1 6.1-.6z"/></svg>`,
    trendingUp: `<svg ${S}><path d="M3 16l6-6 4 4 8-8"/><path d="M15 6h6v6"/></svg>`,

    // REDESIGN Absensi Barber (ikuti foto referensi): 5 ikon baru -- belum
    // ada yang cocok di daftar atas yang belum dipakai konteks lain.
    clock: `<svg ${S}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/></svg>`,
    mapPin: `<svg ${S}><path d="M12 21s7-6.6 7-11.5A7 7 0 0 0 5 9.5C5 14.4 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.3"/></svg>`,
    sun: `<svg ${S}><circle cx="12" cy="12" r="4.5"/><path d="M12 3v2.2M12 18.8V21M4.6 4.6l1.5 1.5M17.9 17.9l1.5 1.5M3 12h2.2M18.8 12H21M4.6 19.4l1.5-1.5M17.9 6.1l1.5-1.5"/></svg>`,
    layers: `<svg ${S}><path d="M12 3 2.5 8 12 13l9.5-5Z"/><path d="M2.5 13 12 18l9.5-5"/></svg>`,
    calendarEdit: `<svg ${S}><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M14.5 16.2 17 13.7l1.3 1.3-2.5 2.5-1.6.3z"/></svg>`,
    alertCircle: `<svg ${S}><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`,
    target: `<svg ${S}><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/></svg>`,
  };
})();

// PERBAIKAN PERFORMA: modul dimuat dinamis page_loader.js, lihat catatan
// window.PageXxx di bagian bawah file js/pages/*.js -- tapi file INI dimuat
// via <script> biasa (bukan lazy), langsung dipakai nav.js yang juga
// non-lazy, jadi top-level const sudah cukup, tidak perlu window.MugenIcons.
