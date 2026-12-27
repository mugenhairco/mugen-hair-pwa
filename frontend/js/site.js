/* site.js — perilaku situs statis Rivoir (Beranda, Fitur, Solusi, Harga,
   Bantuan). Dipakai bersama semua halaman; tiap fitur aktif hanya kalau
   elemen penandanya ada di halaman. */
(function () {
  "use strict";

  // ---------- util ----------
  function apiBase() {
    if (window.MUGEN_API_BASE) return window.MUGEN_API_BASE;
    const h = location.hostname;
    if (h === "localhost" || h === "127.0.0.1") return "http://localhost:8000";
    return "";
  }
  async function apiGet(path) {
    const r = await fetch(apiBase() + path);
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }
  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (k === "class") e.className = v;
      else if (k === "html") e.innerHTML = v;
      else e.setAttribute(k, v);
    });
    (Array.isArray(children) ? children : children == null ? [] : [children]).forEach((c) => {
      e.append(c.nodeType ? c : document.createTextNode(c));
    });
    return e;
  }
  function icon(nama) {
    return `<svg class="rv-i" aria-hidden="true"><use href="/icons/sprite.svg#i-${nama}"></use></svg>`;
  }
  function formatRupiah(n) {
    return "Rp " + Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  // ---------- navbar ----------
  function initNav() {
    const nav = document.querySelector(".rv-nav");
    const burger = document.querySelector(".rv-burger");
    if (!nav || !burger) return;
    burger.addEventListener("click", () => {
      const open = nav.classList.toggle("open");
      burger.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  // ---------- Fitur: tab ----------
  function initFiturTabs() {
    const tabs = Array.from(document.querySelectorAll("[data-tab]"));
    if (!tabs.length) return;
    function pilih(nama, dariHash) {
      if (!tabs.some((t) => t.dataset.tab === nama)) nama = tabs[0].dataset.tab;
      tabs.forEach((t) => {
        const on = t.dataset.tab === nama;
        t.classList.toggle("on", on);
        t.setAttribute("aria-selected", on ? "true" : "false");
      });
      document.querySelectorAll("[data-panel], [data-hero]").forEach((p) => {
        p.classList.toggle("on", (p.dataset.panel || p.dataset.hero) === nama);
      });
      if (!dariHash && history.replaceState) history.replaceState(null, "", "#" + nama);
    }
    tabs.forEach((t) => t.addEventListener("click", () => pilih(t.dataset.tab)));
    pilih((location.hash || "").replace("#", ""), true);
    window.addEventListener("hashchange", () => pilih((location.hash || "").replace("#", ""), true));
  }

  // ---------- Solusi: kartu pilihan ----------
  function initSolusi() {
    const cards = document.querySelectorAll(".rv-sol-card");
    if (!cards.length) return;
    function pilih(k, dariHash) {
      if (!Array.from(cards).some((c) => c.dataset.sol === k)) k = cards[0].dataset.sol;
      cards.forEach((c) => {
        const on = c.dataset.sol === k;
        c.classList.toggle("on", on);
        c.setAttribute("aria-pressed", on ? "true" : "false");
      });
      document.querySelectorAll("[data-solpanel]").forEach((p) => p.classList.toggle("on", p.dataset.solpanel === k));
      if (!dariHash && history.replaceState) history.replaceState(null, "", "#" + k);
    }
    cards.forEach((c) => c.addEventListener("click", () => pilih(c.dataset.sol)));
    pilih((location.hash || "").replace("#", ""), true);
    window.addEventListener("hashchange", () => pilih((location.hash || "").replace("#", ""), true));
  }

  // ---------- Harga ----------
  const MARKETING_FITUR = {
    free: ["Dashboard Bisnis (ringkasan pendapatan & performa toko)", "Booking Online untuk pelanggan"],
    basic: ["Dashboard Bisnis (ringkasan pendapatan & performa toko)", "Booking Online untuk pelanggan", "Manajemen Barber & Layanan", "Export Laporan PDF"],
    pro: ["Dashboard Bisnis (ringkasan pendapatan & performa toko)", "Booking Online untuk pelanggan", "Manajemen Barber & Layanan", "Export Laporan PDF & Excel", "Role Custom & Hak Akses Staff", "Pengaturan Komisi & Gaji Otomatis"],
    enterprise: ["Dashboard Bisnis (ringkasan pendapatan & performa toko)", "Booking Online untuk pelanggan", "Manajemen Barber & Layanan", "Export Laporan PDF & Excel", "Role Custom & Hak Akses Staff", "Pengaturan Komisi & Gaji Otomatis", "Aplikasi Barber (login mandiri untuk tiap barber)", "Dukungan Prioritas"],
  };

  function initHarga() {
    const grid = document.getElementById("rv-price-grid");
    if (!grid) return;
    const toggle = document.getElementById("rv-cycle");
    let siklus = "bulanan";
    let paket = [];

    function render() {
      grid.innerHTML = "";
      paket.forEach((p) => {
        const pakai6 = siklus === "6bulan" && p.harga > 0 && p.harga_6bulan;
        const pakaiTahunan = siklus === "tahunan" && p.harga > 0 && p.harga_tahunan;
        const harga = pakai6 ? p.harga_6bulan : pakaiTahunan ? p.harga_tahunan : p.harga;
        const durasi = p.harga > 0 ? (pakai6 ? " / 6 bulan" : pakaiTahunan ? " / tahun" : (Number(p.durasi_hari) === 30 ? " / bulan" : ` / ${p.durasi_hari} hari`)) : "";
        const hemat6 = pakai6 ? p.harga * 6 - p.harga_6bulan : 0;
        const hot = p.kode === "pro";
        const card = el("div", { class: "rv-price" + (hot ? " hot" : "") });
        if (hot) card.appendChild(el("span", { class: "rv-hot-tag" }, "Paling Populer"));
        const IKON_PAKET = { free: "scissors", basic: "store", pro: "store", enterprise: "layers" };
        card.appendChild(el("span", { class: "rv-ico-tile", html: icon(IKON_PAKET[p.kode] || "store") }));
        card.appendChild(el("h3", {}, p.nama));
        if (pakaiTahunan) card.appendChild(el("span", { class: "rv-pill rv-save-tag" }, "⭐ Paling Hemat"));
        else if (pakai6 && hemat6 > 0) card.appendChild(el("span", { class: "rv-pill rv-save-tag" }, "Paling Hemat"));
        card.appendChild(el("p", { class: "rv-pdesc" }, p.deskripsi || ""));
        card.appendChild(el("div", { class: "rv-pamt" }, [harga > 0 ? formatRupiah(harga) : "Gratis", el("small", {}, durasi)]));
        if (pakai6 && hemat6 > 0) card.appendChild(el("div", { class: "rv-pnote" }, `Hemat ${formatRupiah(hemat6)} dibanding bulanan`));
        if (pakaiTahunan) {
          card.appendChild(el("div", { class: "rv-pnote" }, `Setara ${formatRupiah(Math.round(p.harga_tahunan / 12))}/bulan`));
          card.appendChild(el("div", { class: "rv-pnote" }, "Hemat dengan pembayaran tahunan"));
        }
        const fitur = MARKETING_FITUR[p.kode] || [];
        card.appendChild(el("ul", { class: "rv-checks" }, fitur.map((t) =>
          el("li", {}, [el("span", { class: "rv-chk", html: icon("check") }), t]))));
        const btn = el("a", { href: "/app/#/register", class: "rv-btn" }, "Pilih Paket");
        btn.addEventListener("click", () => {
          try {
            sessionStorage.setItem("mugen_pending_package_kode", p.kode);
            sessionStorage.setItem("mugen_pending_package_siklus", siklus);
          } catch (e) { /* mode privat: abaikan */ }
        });
        card.appendChild(btn);
        grid.appendChild(card);
      });
    }

    if (toggle) {
      toggle.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
        siklus = b.dataset.siklus;
        toggle.querySelectorAll("button").forEach((x) => {
          x.classList.toggle("on", x === b);
          x.setAttribute("aria-selected", x === b ? "true" : "false");
        });
        render();
      }));
    }
    apiGet("/api/public/landing/packages").then((d) => { paket = d; render(); }).catch((e) => {
      grid.innerHTML = "";
      grid.appendChild(el("p", { class: "rv-loading" }, "Paket belum tersedia saat ini."));
      console.error(e);
    });
  }

  // ---------- FAQ ----------
  function initFaq() {
    const wrap = document.getElementById("rv-faq");
    if (!wrap) return;
    apiGet("/api/public/landing/faq").then((list) => {
      wrap.innerHTML = "";
      if (!list.length) { wrap.appendChild(el("p", { class: "rv-loading" }, "Belum ada FAQ.")); return; }
      list.forEach((f) => {
        const jawab = el("div", { class: "rv-faq-a" }, el("div", {}, f.jawaban));
        const item = el("div", { class: "rv-faq-item" }, [
          el("button", { type: "button", class: "rv-faq-q" }, [el("span", {}, f.pertanyaan), el("span", { html: icon("plus") })]),
          jawab,
        ]);
        item.querySelector("button").addEventListener("click", () => {
          const buka = item.classList.toggle("open");
          jawab.style.maxHeight = buka ? jawab.scrollHeight + "px" : "0";
        });
        wrap.appendChild(item);
      });
    }).catch((e) => {
      wrap.innerHTML = "";
      wrap.appendChild(el("p", { class: "rv-loading" }, "FAQ belum tersedia."));
      console.error(e);
    });
  }

  // ---------- Kontak (kanal bantuan) ----------
  function nomorWaMe(nomor) {
    let d = String(nomor || "").replace(/\D/g, "");
    if (d.startsWith("0")) d = "62" + d.slice(1);
    else if (!d.startsWith("62")) d = "62" + d;
    return d;
  }
  function initKontak() {
    const wa = document.getElementById("rv-ch-wa");
    const mail = document.getElementById("rv-ch-mail");
    if (!wa && !mail) return;
    apiGet("/api/public/landing/contact").then((c) => {
      const kosong = document.getElementById("rv-ch-empty");
      if (kosong && !c.platform_contact_whatsapp && !c.platform_contact_email) kosong.hidden = false;
      if (wa) {
        if (c.platform_contact_whatsapp) {
          wa.href = `https://wa.me/${nomorWaMe(c.platform_contact_whatsapp)}`;
          wa.target = "_blank"; wa.rel = "noopener";
          wa.querySelector("small").textContent = c.platform_contact_whatsapp;
        } else wa.style.display = "none";
      }
      if (mail) {
        if (c.platform_contact_email) {
          mail.href = `mailto:${c.platform_contact_email}`;
          mail.querySelector("small").textContent = c.platform_contact_email;
        } else mail.style.display = "none";
      }
    }).catch((e) => console.error(e));
  }

  // ---------- Footer ----------
  function initFooter() {
    const y = document.getElementById("rv-year");
    if (y) y.textContent = new Date().getFullYear();
    const tag = document.getElementById("rv-foot-tag");
    if (!tag) return;
    apiGet("/api/public/landing/footer").then((f) => {
      if (f.platform_footer_tagline) tag.textContent = f.platform_footer_tagline;
    }).catch(() => {});
  }

  // ---------- Bantuan: kategori, pencarian, panduan ----------
  const PANDUAN = {
    mulai: {
      judul: "Panduan Populer",
      daftar: [
        ["Cara memulai & mengatur bisnis di Rivoir", "Daftar toko baru, lalu lengkapi profil bisnis, tambahkan barber dan layanan dari menu Setting. Setelah itu toko Anda siap menerima booking dan transaksi."],
        ["Mengaktifkan booking online untuk pelanggan", "Atur jam operasional, layanan, dan metode pembayaran booking, lalu bagikan link booking toko Anda ke pelanggan."],
        ["Mengatur layanan, harga, dan durasi", "Kelola daftar layanan, harga, dan durasi dari Setting > Layanan. Layanan yang aktif otomatis tampil di halaman booking."],
        ["Mengelola tim, komisi, dan uang harian", "Tambahkan barber dan karyawan, atur skema komisi serta uang harian, dan pantau kehadiran lewat menu Absensi."],
        ["Melihat laporan bisnis harian & bulanan", "Pantau pendapatan, jumlah service, dan performa barber lewat Dashboard dan menu Rekap."],
      ],
    },
    booking: {
      judul: "Panduan Booking Online",
      daftar: [
        ["Mengatur jadwal dan jam operasional", "Tentukan hari dan jam buka toko agar pelanggan hanya bisa memilih jadwal yang tersedia."],
        ["Menerima pembayaran booking online", "Aktifkan metode pembayaran yang Anda inginkan; status pembayaran booking dipantau dari daftar booking."],
        ["Notifikasi WhatsApp otomatis untuk booking", "Atur pesan WhatsApp otomatis untuk pelanggan, seperti konfirmasi dan pengingat booking."],
        ["Membagikan link booking toko", "Salin link booking toko Anda dan bagikan lewat Instagram, WhatsApp, atau media lainnya."],
      ],
    },
    pos: {
      judul: "Panduan POS & Penjualan",
      daftar: [
        ["Mencatat transaksi di POS", "Pilih barber dan layanan, tambahkan produk bila perlu, lalu selesaikan pembayaran."],
        ["Mengelola produk dan stok", "Tambah produk, pantau stok, dan catat mutasi stok dari menu Produk."],
        ["Pembayaran tunai dan QRIS", "Pilih metode pembayaran saat checkout; pembayaran tunai menghitung kembalian otomatis."],
        ["Upload transaksi ke Rekap", "Upload transaksi hari ini ke Rekap agar tampil di akun barber terkait."],
      ],
    },
    tim: {
      judul: "Panduan Tim & SDM",
      daftar: [
        ["Menambah barber dan karyawan", "Tambahkan anggota tim lengkap dengan peran dan akun login masing-masing."],
        ["Mengatur komisi dan bonus", "Tentukan komisi per service, bonus target, dan uang harian untuk tim Anda."],
        ["Absensi dan koreksi absensi", "Pantau check in/out harian; karyawan dapat mengajukan koreksi yang Anda setujui atau tolak."],
        ["Tugas Kru (checklist pekerjaan)", "Buat checklist pekerjaan berulang atau insidental dan pantau progres penyelesaiannya."],
      ],
    },
    pengaturan: {
      judul: "Panduan Pengaturan",
      daftar: [
        ["Mengatur profil dan branding bisnis", "Isi nama, logo, kontak, dan tampilan brand toko Anda."],
        ["Mengatur hak akses pengguna", "Buat role dan atur menu apa saja yang boleh dibuka tiap pengguna."],
        ["Notifikasi dan pengingat otomatis", "Atur notifikasi booking serta pengingat absensi untuk tim dan pelanggan."],
        ["Tema terang atau gelap", "Pilih tampilan terang atau gelap dari menu Setting > Tampilan."],
      ],
    },
  };

  function initBantuan() {
    const list = document.getElementById("rv-guides");
    if (!list) return;
    const judul = document.getElementById("rv-guide-title");
    const cari = document.getElementById("rv-search-input");
    const btnSemua = document.getElementById("rv-all-guides");
    const cats = document.querySelectorAll(".rv-cat");
    let kat = "mulai";
    let semua = false;

    function item(j, d) {
      const g = el("div", { class: "rv-guide" }, [
        el("button", { type: "button" }, [el("span", { class: "gi", html: icon("book") }), el("span", { class: "gt" }, j), el("span", { class: "ga", html: icon("arrow-right") })]),
        el("div", { class: "rv-guide-body" }, d),
      ]);
      g.querySelector("button").addEventListener("click", () => g.classList.toggle("open"));
      return g;
    }
    function render() {
      const q = (cari.value || "").trim().toLowerCase();
      list.innerHTML = "";
      let data;
      if (q || semua) {
        data = [];
        Object.values(PANDUAN).forEach((k) => k.daftar.forEach((x) => data.push(x)));
        if (q) data = data.filter(([j, d]) => (j + " " + d).toLowerCase().includes(q));
        judul.innerHTML = icon("flame") + (q ? "Hasil Pencarian" : "Semua Panduan");
      } else {
        data = PANDUAN[kat].daftar;
        judul.innerHTML = icon("flame") + PANDUAN[kat].judul;
      }
      if (!data.length) list.appendChild(el("p", { class: "rv-noresult" }, "Panduan tidak ditemukan. Coba kata kunci lain atau hubungi tim kami."));
      data.forEach(([j, d]) => list.appendChild(item(j, d)));
      btnSemua.firstChild.textContent = semua ? "Tampilkan Panduan Populer " : "Lihat Semua Panduan ";
    }
    cats.forEach((c) => c.addEventListener("click", () => {
      kat = c.dataset.kat; semua = false; cari.value = "";
      cats.forEach((x) => x.classList.toggle("on", x === c));
      render();
    }));
    cari.addEventListener("input", render);
    btnSemua.addEventListener("click", () => { semua = !semua; cari.value = ""; render(); });
    const awal = (location.hash || "").replace("#", "");
    if (PANDUAN[awal]) {
      kat = awal;
      cats.forEach((x) => x.classList.toggle("on", x.dataset.kat === awal));
    }
    render();
  }


  // ---------- Tutorial fitur (jendela) ----------
  const TUTORIAL = {
    "booking-online": {
      judul: "Booking Online", ikon: "calendar", art: "calendar", kat: "booking",
      intro: "Pelanggan memesan sendiri lewat link booking toko Anda. Jadwal, barber, dan pembayaran masuk otomatis ke sistem.",
      langkah: [
        ["Siapkan layanan", "Buka Setting > Layanan, lalu isi nama layanan, harga, dan durasi."],
        ["Siapkan barber", "Tambahkan barber dari menu Karyawan agar muncul sebagai pilihan di halaman booking."],
        ["Atur jadwal dan pembayaran", "Tentukan jam operasional dan metode pembayaran booking yang Anda terima."],
        ["Bagikan link booking", "Salin link booking toko dan bagikan lewat Instagram, WhatsApp, atau media lainnya."],
        ["Pantau booking masuk", "Lihat dan kelola semua booking dari menu Booking. Atur pesan WhatsApp otomatis lewat menu WhatsApp."],
      ],
      tips: "Booking yang sudah dibayar dan terverifikasi otomatis ikut tercatat di rekap transaksi.",
    },
    "pos": {
      judul: "POS & Penjualan", ikon: "pos", art: "pos", kat: "pos",
      intro: "Catat transaksi kasir dengan cepat: layanan, tips, produk, dan pembayaran dalam satu alur.",
      langkah: [
        ["Buka Point of Sale", "Pilih barber yang mengerjakan layanan."],
        ["Pilih layanan", "Centang layanan yang dikerjakan, isi tips bila ada, lalu tekan Tambah ke Keranjang."],
        ["Tambahkan produk", "Bila pelanggan membeli produk, tambahkan juga ke keranjang."],
        ["Pilih metode pembayaran", "Pilih tunai atau metode lain. Untuk tunai, masukkan uang diterima dan kembalian dihitung otomatis."],
        ["Selesaikan transaksi", "Transaksi tersimpan dan muncul di tab Transaksi Hari Ini. Dari sana Anda bisa melihat detail dan mengupload ke Rekap."],
      ],
      tips: "Transaksi yang belum diupload ke Rekap bisa diupload sekaligus lewat tombol Upload ke Rekap di Detail transaksi hari ini.",
    },
    "stok-produk": {
      judul: "Stok Produk", ikon: "box", art: "boxes", kat: "pos",
      intro: "Kelola produk yang dijual dan pantau stoknya supaya tidak kehabisan tanpa disadari.",
      langkah: [
        ["Buka menu Produk", "Di sini semua produk toko Anda tercatat."],
        ["Tambah produk", "Isi nama, harga, dan jumlah stok awal."],
        ["Catat mutasi stok", "Catat stok masuk atau keluar agar jumlah stok selalu sesuai kondisi sebenarnya."],
        ["Jual lewat POS", "Produk yang dijual di Point of Sale tercatat sebagai penjualan produk pada transaksi."],
      ],
      tips: "Cek riwayat mutasi secara berkala untuk menemukan selisih stok lebih cepat.",
    },
    "manajemen-tim": {
      judul: "Manajemen Tim", ikon: "users", art: "team-list", kat: "tim",
      intro: "Satukan data barber, kasir, dan kru beserta hak akses dan kehadirannya.",
      langkah: [
        ["Tambah anggota tim", "Buka menu Karyawan lalu tambahkan barber atau karyawan."],
        ["Buat akun dan hak akses", "Di Setting > User & Hak Akses, buat role dan akun login, lalu atur menu yang boleh dibuka tiap pengguna."],
        ["Pantau kehadiran", "Lihat check in dan check out harian di menu Absensi."],
        ["Setujui koreksi absensi", "Bila ada yang lupa absen, koreksi yang diajukan bisa Anda setujui atau tolak dari tab koreksi."],
      ],
      tips: "Setiap barber bisa masuk ke aplikasinya sendiri untuk melihat jadwal dan performanya.",
    },
    "komisi-bonus": {
      judul: "Komisi & Bonus", ikon: "percent", art: "coins", kat: "tim",
      intro: "Atur insentif tim dengan aturan yang jelas dan dihitung otomatis dari transaksi.",
      langkah: [
        ["Buka Setting", "Pilih bagian Komisi untuk mengatur persentase komisi per service."],
        ["Atur bonus", "Di Bonus Service, tentukan bonus untuk target atau layanan tertentu."],
        ["Atur uang harian", "Di Uang Harian, tentukan nominal yang diterima tiap hari kerja."],
        ["Lihat hasilnya", "Komisi dan pendapatan tiap barber terlihat di Rekap serta di aplikasi barber masing-masing."],
      ],
      tips: "Perubahan aturan berlaku untuk transaksi berikutnya.",
    },
    "tugas-kru": {
      judul: "Tugas Kru", ikon: "check-square", art: "checklist", kat: "tim",
      intro: "Bagikan pekerjaan harian ke kru dalam bentuk checklist dan pantau penyelesaiannya.",
      langkah: [
        ["Buka Operasional Kru", "Di sinilah daftar pekerjaan dikelola."],
        ["Buat checklist", "Tambahkan pekerjaan, baik yang berulang maupun yang hanya sekali (insidental)."],
        ["Atur jadwal dan penugasan", "Tentukan kapan pekerjaan muncul dan siapa yang mengerjakannya."],
        ["Pantau progres", "Kru menandai pekerjaan yang selesai, dan Anda melihat progresnya dari dashboard."],
      ],
      tips: "Riwayat pekerjaan tersimpan sehingga Anda bisa meninjau apa yang sudah dikerjakan.",
    },
    "dashboard-bisnis": {
      judul: "Dashboard Bisnis", ikon: "chart", art: "dash", kat: "mulai",
      intro: "Lihat kondisi toko sekilas: pendapatan, jumlah service, dan layanan yang paling laris.",
      langkah: [
        ["Buka Dashboard", "Ringkasan hari ini langsung tampil begitu Anda masuk."],
        ["Baca ringkasan", "Perhatikan pendapatan, jumlah service, dan performa toko."],
        ["Lihat grafik", "Grafik pendapatan membantu melihat tren harian dan bulanan."],
        ["Cek layanan terpopuler", "Ketahui layanan mana yang paling sering dipesan."],
      ],
      tips: "Hak akses menentukan angka apa saja yang terlihat oleh Admin.",
    },
    "rekap-transaksi": {
      judul: "Rekap Transaksi", ikon: "doc", art: "rekap", kat: "pos",
      intro: "Rekap transaksi per barber dan per periode, siap dibagikan atau diarsipkan.",
      langkah: [
        ["Buka menu Rekap", "Transaksi yang sudah diupload dari POS dan booking terverifikasi tampil di sini."],
        ["Pilih periode", "Tentukan rentang tanggal yang ingin dilihat."],
        ["Saring data", "Filter berdasarkan barber atau kata kunci bila perlu."],
        ["Ekspor laporan", "Unduh rekap dalam format PDF atau Excel."],
      ],
      tips: "Pastikan transaksi hari ini sudah diupload dari POS agar masuk ke rekap.",
    },
    "performa-barber": {
      judul: "Performa Barber", ikon: "users", art: "performa", kat: "tim",
      intro: "Pantau kontribusi tiap barber: jumlah service, komisi, dan pendapatan.",
      langkah: [
        ["Buka Rekap atau Dashboard", "Lihat rincian per barber pada periode yang dipilih."],
        ["Bandingkan kontribusi", "Lihat jumlah service dan pendapatan tiap barber."],
        ["Cek komisi dan tips", "Komisi serta tips yang diterima dihitung otomatis dari transaksi."],
        ["Barber melihat sendiri", "Setiap barber dapat melihat jadwal, booking, komisi, dan performanya di aplikasinya."],
      ],
      tips: "Transparansi data membantu tim memahami hasil kerjanya sendiri.",
    },
  };

  function initTutorial() {
    const pemicu = document.querySelectorAll("[data-tutor]");
    if (!pemicu.length) return;
    let ov = null, terakhir = null;
    function tutup() {
      if (!ov) return;
      ov.remove(); ov = null;
      document.body.style.overflow = "";
      document.removeEventListener("keydown", tombol);
      if (terakhir) terakhir.focus();
    }
    function tombol(e) { if (e.key === "Escape") tutup(); }
    function buka(kunci, pemicuEl) {
      const d = TUTORIAL[kunci];
      if (!d) return false;
      terakhir = pemicuEl;
      tutup();
      const x = el("button", { type: "button", class: "rv-modal-x", "aria-label": "Tutup", html: icon("x") });
      const langkah = el("ol", { class: "rv-steps" }, d.langkah.map(([j, t]) =>
        el("li", {}, [el("div", {}, [el("b", {}, j), el("span", {}, t)])])));
      const box = el("div", { class: "rv-modal", role: "dialog", "aria-modal": "true", "aria-label": "Tutorial " + d.judul }, [
        x,
        el("div", { class: "rv-modal-head" }, [
          el("span", { class: "rv-ico-tile", html: icon(d.ikon) }),
          el("div", {}, [el("small", {}, "Tutorial"), el("h2", {}, d.judul)]),
        ]),
        el("p", { class: "rv-modal-intro" }, d.intro),
        el("div", { class: "rv-modal-art" }, el("img", { src: `/img/${d.art}.svg`, alt: "" })),
        langkah,
        el("div", { class: "rv-modal-tip", html: icon("info") + "<span></span>" }),
        el("div", { class: "rv-modal-act" }, [
          el("a", { class: "rv-btn rv-btn-primary rv-btn-sm", href: "/app/#/register" }, "Coba Gratis 30 Hari"),
          el("a", { class: "rv-btn rv-btn-outline rv-btn-sm", href: "/bantuan/#" + d.kat }, "Panduan Lainnya"),
        ]),
      ]);
      box.querySelector(".rv-modal-tip span").textContent = d.tips;
      ov = el("div", { class: "rv-modal-ov" }, box);
      ov.addEventListener("click", (e) => { if (e.target === ov) tutup(); });
      x.addEventListener("click", tutup);
      document.body.appendChild(ov);
      document.body.style.overflow = "hidden";
      document.addEventListener("keydown", tombol);
      x.focus();
      return true;
    }
    pemicu.forEach((a) => a.addEventListener("click", (e) => {
      if (buka(a.dataset.tutor, a)) e.preventDefault();
    }));
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("/service-worker.js", { updateViaCache: "none" }).catch(() => {});
      });
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    initNav();
    initFiturTabs();
    initSolusi();
    initHarga();
    initFaq();
    initKontak();
    initBantuan();
    initTutorial();
    initFooter();
    registerServiceWorker();
  });
})();
