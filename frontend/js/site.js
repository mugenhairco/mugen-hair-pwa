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

    // Daftar fitur bertingkat: paket di atasnya cukup menulis "Semua fitur <paket sebelumnya>"
    // lalu hanya fitur tambahan -- kartu jadi ringkas dan sama dengan pola mockup.
    const URUTAN = ["free", "basic", "pro", "enterprise"];
    function fiturKartu(kode) {
      const penuh = MARKETING_FITUR[kode] || [];
      const i = URUTAN.indexOf(kode);
      if (i <= 0) return penuh;
      const sebelum = paket.find((x) => x.kode === URUTAN[i - 1]);
      const dasar = MARKETING_FITUR[URUTAN[i - 1]];
      if (!sebelum || !dasar) return penuh;
      const tambahan = penuh.filter((f) => dasar.indexOf(f) === -1);
      return ["Semua fitur " + sebelum.nama, ...tambahan];
    }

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
        card.appendChild(el("ul", { class: "rv-checks" }, fiturKartu(p.kode).map((t, i) =>
          el("li", { class: t.indexOf("Semua fitur ") === 0 ? "rv-inherit" : "" }, [el("span", { class: "rv-chk", html: icon("check") }), t]))));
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
    mulai: { judul: "Panduan Populer", daftar: [
      ["Cara memulai & mengatur bisnis di Rivoir", "Daftar toko, lengkapi profil, tambahkan barber dan layanan.", "mulai-bisnis"],
      ["Mengaktifkan booking online untuk pelanggan", "Atur layanan, barber, jadwal, lalu bagikan link booking.", "booking-online"],
      ["Mengatur layanan, harga, dan durasi", "Kelola daftar layanan dari Setting > Layanan.", "layanan-harga"],
      ["Mengelola tim, komisi, dan uang harian", "Tambah tim, atur komisi dan uang harian, pantau kehadiran.", "tim-komisi-harian"],
      ["Melihat laporan bisnis harian & bulanan", "Pantau lewat Dashboard dan menu Rekap.", "laporan-bisnis"],
    ] },
    booking: { judul: "Panduan Booking Online", daftar: [
      ["Mengatur jadwal dan jam operasional", "Tentukan hari dan jam buka agar pelanggan memilih jadwal yang tersedia.", "jadwal-jam"],
      ["Menerima pembayaran booking online", "Pembayaran lewat payment gateway terkonfirmasi otomatis, tanpa cek manual.", "pembayaran-booking"],
      ["Notifikasi WhatsApp otomatis untuk booking", "Kirim konfirmasi dan pengingat booking ke pelanggan.", "notifikasi-wa"],
      ["Membagikan link booking toko", "Salin link booking dan bagikan ke pelanggan.", "link-booking"],
    ] },
    pos: { judul: "Panduan POS & Penjualan", daftar: [
      ["Mencatat transaksi di POS", "Pilih barber, layanan, produk, lalu selesaikan pembayaran.", "pos"],
      ["Mengelola produk dan stok", "Tambah produk dan catat mutasi stok dari menu Produk.", "stok-produk"],
      ["Pembayaran tunai dan QRIS", "Pilih metode pembayaran saat checkout.", "pembayaran-pos"],
      ["Upload transaksi ke Rekap", "Upload transaksi hari ini agar masuk ke Rekap dan akun barber.", "upload-rekap"],
    ] },
    tim: { judul: "Panduan Tim & SDM", daftar: [
      ["Menambah barber dan karyawan", "Tambahkan anggota tim lengkap dengan peran dan akunnya.", "manajemen-tim"],
      ["Mengatur komisi dan bonus", "Tentukan komisi per service, bonus, dan uang harian.", "komisi-bonus"],
      ["Absensi dan koreksi absensi", "Pantau check in/out dan setujui koreksi absensi.", "absensi-koreksi"],
      ["Tugas Kru (checklist pekerjaan)", "Buat checklist pekerjaan dan pantau progresnya.", "tugas-kru"],
    ] },
    pengaturan: { judul: "Panduan Pengaturan", daftar: [
      ["Mengatur profil dan branding bisnis", "Isi nama, logo, dan kontak toko.", "profil-branding"],
      ["Mengatur hak akses pengguna", "Buat role dan atur menu yang boleh dibuka.", "hak-akses"],
      ["Notifikasi dan pengingat otomatis", "Atur notifikasi booking dan reminder absensi.", "notifikasi-pengingat"],
      ["Tema terang atau gelap", "Pilih tampilan terang atau gelap.", "tema"],
    ] },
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

    function item(j, d, kunci) {
      const g = el("div", { class: "rv-guide" }, [
        el("button", { type: "button" }, [
          el("span", { class: "gi", html: icon("book") }),
          el("span", { class: "gt" }, [el("b", {}, j), el("small", {}, d)]),
          el("span", { class: "ga", html: icon("arrow-right") }),
        ]),
      ]);
      g.querySelector("button").addEventListener("click", (e) => bukaTutorial(kunci, e.currentTarget, j));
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
      data.forEach(([j, d, k]) => list.appendChild(item(j, d, k)));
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
      intro: "Pelanggan memesan sendiri lewat link booking toko Anda. Jadwal, barber, dan pembayaran masuk otomatis ke sistem, tanpa perlu Anda cek satu per satu.",
      langkah: [
        ["Siapkan layanan", "Buka Setting > Layanan, lalu isi nama layanan, harga, dan durasi."],
        ["Siapkan barber", "Tambahkan barber dari menu Karyawan agar muncul sebagai pilihan di halaman booking."],
        ["Atur jadwal dan pembayaran", "Tentukan jam operasional, lalu aktifkan pembayaran online lewat payment gateway agar pembayaran terkonfirmasi otomatis."],
        ["Bagikan link booking", "Salin link booking toko dan bagikan lewat Instagram, WhatsApp, atau media lainnya."],
        ["Booking terkonfirmasi otomatis", "Begitu pelanggan membayar, payment gateway langsung mengonfirmasi dan booking menjadi aktif. Anda tidak perlu mengecek sudah bayar atau belum."],
        ["Pantau booking masuk", "Lihat dan kelola semua booking dari menu Booking. Atur pesan WhatsApp otomatis lewat menu WhatsApp."],
      ],
      tips: "Pembayaran lewat payment gateway terkonfirmasi otomatis dan dana masuk ke toko Anda, lalu booking ikut tercatat di rekap transaksi.",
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
        ["Buka menu Rekap", "Transaksi yang sudah diupload dari POS dan booking yang sudah dibayar tampil di sini."],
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

    "mulai-bisnis": {
      judul: "Cara memulai & mengatur bisnis di Rivoir", ikon: "rocket", art: "shop", kat: "mulai",
      intro: "Langkah awal supaya toko Anda siap menerima booking dan mencatat transaksi.",
      langkah: [
        ["Daftarkan toko", "Buat akun lewat tombol Mulai Gratis, lalu masuk ke dashboard."],
        ["Lengkapi profil bisnis", "Di Setting, isi nama, logo, dan kontak toko pada bagian Branding."],
        ["Tambahkan barber dan layanan", "Isi menu Karyawan dan Setting > Layanan dengan barber, layanan, harga, serta durasinya."],
        ["Mulai bertransaksi", "Catat transaksi lewat Point of Sale dan bagikan link booking ke pelanggan."],
      ],
      tips: "Anda bisa mencoba semua fitur gratis selama masa percobaan sebelum memilih paket.",
    },
    "layanan-harga": {
      judul: "Mengatur layanan, harga, dan durasi", ikon: "tag", art: "toggles", kat: "mulai",
      intro: "Daftar layanan menentukan apa yang bisa dipilih pelanggan saat booking dan kasir saat transaksi.",
      langkah: [
        ["Buka Setting > Layanan", "Di sini seluruh layanan toko Anda dikelola."],
        ["Tambah atau ubah layanan", "Isi nama layanan, harga, dan durasinya."],
        ["Aktifkan atau nonaktifkan", "Layanan yang aktif tampil di halaman booking dan di POS."],
      ],
      tips: "Durasi layanan dipakai untuk menentukan jadwal yang tersedia saat pelanggan booking.",
    },
    "tim-komisi-harian": {
      judul: "Mengelola tim, komisi, dan uang harian", ikon: "users", art: "team-hero", kat: "mulai",
      intro: "Atur siapa saja anggota tim dan bagaimana mereka mendapat penghasilan.",
      langkah: [
        ["Tambah anggota tim", "Daftarkan barber dan karyawan di menu Karyawan."],
        ["Atur komisi", "Di Setting > Komisi, tentukan komisi per service; Bonus Service untuk bonus tambahan."],
        ["Atur uang harian", "Di Setting > Uang Harian, tentukan uang harian untuk hari kerja."],
        ["Pantau kehadiran", "Cek absensi harian di menu Absensi."],
      ],
      tips: "Uang harian dapat dikaitkan dengan kehadiran, sesuai pengaturan Anda.",
    },
    "laporan-bisnis": {
      judul: "Melihat laporan bisnis harian & bulanan", ikon: "chart", art: "dash", kat: "mulai",
      intro: "Pantau perkembangan toko dari ringkasan singkat sampai rekap detail.",
      langkah: [
        ["Mulai dari Dashboard", "Lihat pendapatan, jumlah service, dan grafik tren."],
        ["Buka menu Rekap", "Pilih periode harian atau bulanan yang ingin dilihat."],
        ["Saring dan ekspor", "Filter per barber lalu unduh laporan dalam bentuk PDF atau Excel."],
      ],
      tips: "Upload transaksi dari POS ke Rekap agar angkanya lengkap.",
    },
    "jadwal-jam": {
      judul: "Mengatur jadwal dan jam operasional", ikon: "clock", art: "calendar", kat: "booking",
      intro: "Jadwal menentukan hari dan jam yang bisa dipilih pelanggan saat booking.",
      langkah: [
        ["Buka pengaturan booking", "Masuk ke menu Booking lalu pilih pengaturan."],
        ["Tentukan hari dan jam buka", "Isi jam operasional dan hari libur toko."],
        ["Pastikan jadwal barber", "Setiap barber hanya muncul pada jadwal kerjanya."],
      ],
      tips: "Jadwal yang rapi mencegah pelanggan memesan di jam yang tidak tersedia.",
    },
    "pembayaran-booking": {
      judul: "Menerima pembayaran booking online", ikon: "card", art: "pos", kat: "booking",
      intro: "Pelanggan membayar saat booking lewat payment gateway. Pembayaran terkonfirmasi otomatis, jadi Anda tidak perlu mengecek manual.",
      langkah: [
        ["Aktifkan pembayaran online", "Aktifkan metode pembayaran lewat payment gateway di pengaturan booking."],
        ["Pelanggan membayar", "Pelanggan menyelesaikan pembayaran sesuai metode yang dipilih saat booking."],
        ["Terkonfirmasi otomatis", "Payment gateway mengonfirmasi pembayaran secara otomatis dan dana masuk ke toko Anda. Tidak perlu cek sudah bayar atau belum."],
        ["Booking aktif", "Booking langsung aktif dan ikut masuk ke rekap transaksi."],
      ],
      tips: "Status pembayaran setiap booking tetap terlihat di daftar booking, dan metode manual (misalnya bayar di tempat) tetap bisa Anda konfirmasi sendiri.",
    },
    "notifikasi-wa": {
      judul: "Notifikasi WhatsApp otomatis untuk booking", ikon: "message", art: "notif", kat: "booking",
      intro: "Kirim pesan WhatsApp otomatis ke pelanggan, seperti konfirmasi dan pengingat booking.",
      langkah: [
        ["Buka menu WhatsApp", "Pilih bagian Notifikasi Booking."],
        ["Sambungkan WhatsApp toko", "Ikuti langkah penyambungan nomor WhatsApp Anda."],
        ["Atur isi pesan", "Sesuaikan pesan yang dikirim, atau pakai pesan bawaan."],
      ],
      tips: "Pesan bawaan bisa dikembalikan kapan saja bila Anda ingin mengulang dari awal.",
    },
    "link-booking": {
      judul: "Membagikan link booking toko", ikon: "arrow-right", art: "calendar", kat: "booking",
      intro: "Pelanggan memesan lewat satu link khusus untuk toko Anda.",
      langkah: [
        ["Siapkan layanan dan barber", "Link hanya berguna bila layanan dan barber sudah diisi."],
        ["Salin link booking", "Ambil link booking toko dari menu Booking atau pengaturan toko."],
        ["Bagikan ke pelanggan", "Tempel di bio Instagram, WhatsApp, atau media lain."],
      ],
      tips: "Link booking dapat dibuka dari HP tanpa perlu memasang aplikasi.",
    },
    "pembayaran-pos": {
      judul: "Pembayaran tunai dan QRIS di POS", ikon: "pos", art: "pos", kat: "pos",
      intro: "Pilih cara pembayaran yang dipakai pelanggan di kasir.",
      langkah: [
        ["Selesaikan keranjang", "Tambahkan layanan dan produk, lalu lanjut ke pembayaran."],
        ["Pilih metode", "Pilih tunai atau QRIS sesuai yang tersedia di toko Anda."],
        ["Untuk tunai", "Masukkan uang diterima, kembalian dihitung otomatis. Kosongkan bila uang pas."],
        ["Selesaikan", "Transaksi tersimpan dan muncul di Transaksi Hari Ini."],
      ],
      tips: "Metode yang tampil mengikuti pengaturan pembayaran toko Anda.",
    },
    "upload-rekap": {
      judul: "Upload transaksi ke Rekap", ikon: "chart", art: "rekap", kat: "pos",
      intro: "Upload memindahkan transaksi hari ini ke Rekap dan membagikannya ke akun barber terkait.",
      langkah: [
        ["Buka Transaksi Hari Ini", "Di Point of Sale, pilih tab Transaksi Hari Ini lalu tekan Detail."],
        ["Tekan Upload ke Rekap", "Periksa ringkasan jumlah transaksi POS, booking, barber, dan total."],
        ["Konfirmasi", "Tekan Upload ke Rekap pada dialog konfirmasi."],
      ],
      tips: "Hanya transaksi yang memenuhi syarat dan belum diupload yang ikut terupload.",
    },
    "absensi-koreksi": {
      judul: "Absensi dan koreksi absensi", ikon: "clock", art: "team-list", kat: "tim",
      intro: "Pantau check in/out tim dan tangani koreksi bila ada yang lupa absen.",
      langkah: [
        ["Buka menu Absensi", "Daftar Absensi menampilkan kehadiran harian."],
        ["Karyawan mengajukan koreksi", "Karyawan yang lupa check in/out mengajukan koreksi lengkap dengan alasan."],
        ["Setujui atau tolak", "Di tab Pengajuan Koreksi, tekan Setujui (boleh beri catatan) atau Tolak."],
      ],
      tips: "Koreksi yang disetujui ikut memengaruhi perhitungan uang harian.",
    },
    "profil-branding": {
      judul: "Mengatur profil dan branding bisnis", ikon: "store", art: "shop", kat: "pengaturan",
      intro: "Tampilkan identitas toko Anda di aplikasi dan halaman booking.",
      langkah: [
        ["Buka Setting > Branding", "Di sini identitas toko Anda dikelola."],
        ["Isi nama dan kontak", "Lengkapi nama toko dan informasi kontak."],
        ["Unggah logo", "Logo ikut tampil pada tampilan toko."],
      ],
      tips: "Pastikan kontak yang diisi aktif agar pelanggan mudah menghubungi toko.",
    },
    "hak-akses": {
      judul: "Mengatur hak akses pengguna", ikon: "shield", art: "toggles", kat: "pengaturan",
      intro: "Tentukan menu apa saja yang boleh dibuka tiap pengguna.",
      langkah: [
        ["Buka Setting > User & Hak Akses", "Kelola akun dan role di sini."],
        ["Buat role", "Tambahkan role baru, misalnya Admin atau Kasir."],
        ["Atur izin", "Centang menu yang boleh diakses role tersebut."],
        ["Tambah pengguna", "Buat akun dan pilih role yang sesuai."],
      ],
      tips: "Berikan akses seperlunya saja agar data toko tetap aman.",
    },
    "notifikasi-pengingat": {
      judul: "Notifikasi dan pengingat otomatis", ikon: "bell", art: "notif", kat: "pengaturan",
      intro: "Biarkan sistem mengingatkan tim dan pelanggan secara otomatis.",
      langkah: [
        ["Buka menu WhatsApp", "Pilih Notifikasi Booking atau Reminder Absensi."],
        ["Aktifkan pengingat", "Nyalakan notifikasi yang Anda butuhkan."],
        ["Sesuaikan pesan", "Ubah isi pesan sesuai gaya toko Anda."],
      ],
      tips: "Reminder absensi membantu tim tidak lupa check in dan check out.",
    },
    "tema": {
      judul: "Tema terang atau gelap", ikon: "monitor", art: "settings", kat: "pengaturan",
      intro: "Pilih tampilan yang paling nyaman di mata Anda.",
      langkah: [
        ["Buka Setting > Tampilan & Profil", "Pengaturan tampilan ada di sini."],
        ["Pilih tema", "Aktifkan mode gelap atau kembali ke mode terang."],
      ],
      tips: "Pilihan tema tersimpan pada akun Anda.",
    },
    "aplikasi-barber": {
      judul: "Aplikasi Sendiri untuk Setiap Barber", ikon: "phone", art: "performa", kat: "tim",
      intro: "Setiap barber punya akses sendiri untuk mengelola pekerjaannya, tanpa harus bertanya ke Owner atau Admin.",
      langkah: [
        ["Owner membuatkan akun", "Tambahkan barber di menu Karyawan, lalu buat akun login dan role-nya di Setting > User & Hak Akses."],
        ["Barber masuk dengan akunnya", "Barber login dari HP atau komputer dan hanya melihat menu yang diizinkan untuknya."],
        ["Pantau jadwal dan booking pribadi", "Booking pelanggan yang memilih barber tersebut masuk ke jadwalnya."],
        ["Absensi dan koreksi", "Barber check in/out sendiri dan bisa mengajukan koreksi bila lupa."],
        ["Lihat komisi dan performa", "Komisi, tips, dan jumlah service pribadinya terlihat setelah transaksi diupload ke Rekap."],
      ],
      tips: "Barber tidak bisa melihat data barber lain, sehingga privasi tim tetap terjaga.",
    },
  };

  let _ov = null, _terakhir = null;
  function tutupTutorial() {
    if (!_ov) return;
    _ov.remove(); _ov = null;
    document.body.style.overflow = "";
    document.removeEventListener("keydown", _tombolEsc);
    if (_terakhir && _terakhir.focus) _terakhir.focus();
  }
  function _tombolEsc(e) { if (e.key === "Escape") tutupTutorial(); }
  function bukaTutorial(kunci, pemicuEl, judulOverride) {
    const d = TUTORIAL[kunci];
    if (!d) return false;
    _terakhir = pemicuEl;
    tutupTutorial();
    const judul = judulOverride || d.judul;
    const x = el("button", { type: "button", class: "rv-modal-x", "aria-label": "Tutup", html: icon("x") });
    const langkah = el("ol", { class: "rv-steps" }, d.langkah.map(([j, t]) =>
      el("li", {}, [el("div", {}, [el("b", {}, j), el("span", {}, t)])])));
    const diBantuan = location.pathname.indexOf("/bantuan") === 0;
    const tombolKedua = diBantuan
      ? el("button", { type: "button", class: "rv-btn rv-btn-outline rv-btn-sm" }, "Tutup")
      : el("a", { class: "rv-btn rv-btn-outline rv-btn-sm", href: "/bantuan/#" + d.kat }, "Panduan Lainnya");
    if (diBantuan) tombolKedua.addEventListener("click", tutupTutorial);
    const box = el("div", { class: "rv-modal", role: "dialog", "aria-modal": "true", "aria-label": "Tutorial " + judul }, [
      x,
      el("div", { class: "rv-modal-head" }, [
        el("span", { class: "rv-ico-tile", html: icon(d.ikon) }),
        el("div", {}, [el("small", {}, "Tutorial"), el("h2", {}, judul)]),
      ]),
      el("p", { class: "rv-modal-intro" }, d.intro),
      el("div", { class: "rv-modal-art" }, el("img", { src: `/img/${d.art}.svg`, alt: "" })),
      langkah,
      el("div", { class: "rv-modal-tip", html: icon("info") + "<span></span>" }),
      el("div", { class: "rv-modal-act" }, [
        el("a", { class: "rv-btn rv-btn-primary rv-btn-sm", href: "/app/#/register" }, "Coba Gratis 30 Hari"),
        tombolKedua,
      ]),
    ]);
    box.querySelector(".rv-modal-tip span").textContent = d.tips;
    _ov = el("div", { class: "rv-modal-ov" }, box);
    _ov.addEventListener("click", (e) => { if (e.target === _ov) tutupTutorial(); });
    x.addEventListener("click", tutupTutorial);
    document.body.appendChild(_ov);
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", _tombolEsc);
    x.focus();
    return true;
  }

  function initTutorial() {
    document.querySelectorAll("[data-tutor]").forEach((a) => a.addEventListener("click", (e) => {
      if (bukaTutorial(a.dataset.tutor, a)) e.preventDefault();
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
