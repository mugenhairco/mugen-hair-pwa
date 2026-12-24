// pages/dashboard_owner.js
// REVISI: kartu "Bonus Kehadiran" dihapus (fitur Bonus Kehadiran dihapus
// total); ditambah kartu "Total Customer", bagian "Progress Target
// Service", dan "Service Bulan Ini" (dengan dropdown pilihan barber).
// REVISI Hak Akses Admin:
// - Kartu "Total Pendapatan Barber" DIHAPUS (nilainya sama persis dengan
//   "Total Komisi Barber" -- dua kartu untuk satu angka yang sama).
// - REVISI ("hilangkan fitur untuk menyembunyikan nilai kartu"): fitur
//   collapse/expand per kartu (klik judul untuk sembunyikan nilainya,
//   status tersimpan di localStorage) DIHAPUS TOTAL -- nilai kartu SELALU
//   tampil, tidak ada lagi panah/klik untuk sembunyikan. Tombol "Collapse
//   All"/"Expand All" (pengatur semua kartu sekaligus) SUDAH LEBIH DULU
//   dihapus (permintaan Owner terpisah, "bagian atas berantakan").
// - Halaman ini SEKARANG JUGA dipakai untuk role 'staff' (Admin, lihat
//   router.js::resolveDashboardPage) -- backend (routers/dashboard.py)
//   sudah memfilter field yang tidak diizinkan Owner jadi `null` untuk
//   role ini, dan mengosongkan `per_barber` sama sekali. Kartu dengan
//   nilai `null` TIDAK dirender sama sekali (bukan ditampilkan sebagai
//   "Rp 0", supaya tidak menyesatkan), dan bagian "SERVICE BULAN INI"/
//   "Grafik Pendapatan" (di luar cakupan Dashboard Admin, lihat
//   spesifikasi) hanya dirender untuk role 'admin' (Owner).
// REVISI (PERMINTAAN Owner): tabel "Per Barber" (ringkasan Komisi/Tips/
//   Uang Harian/Bonus Customer/Total per baris barber) DIHAPUS PERMANEN --
//   lihat catatan lengkap di dekat bagian "SERVICE BULAN INI" di bawah.

const PageDashboardOwner = (() => {
  // PERMINTAAN OWNER: simpan hasil fetch TERAKHIR (in-memory, hilang kalau
  // app di-reload) supaya kalau Dashboard dibuka lagi tanpa ada data baru
  // (lihat MugenState.dashboardPerluRefresh()), halaman bisa langsung
  // dirender ulang dari sini TANPA fetch/skeleton sama sekali. Disimpan di
  // LUAR render() (modul-level) supaya bertahan lintas navigasi menu;
  // `userId` dicocokkan supaya tidak salah pakai cache akun lain kalau ada
  // logout+login user berbeda tanpa reload app.
  let _cacheTerakhir = null; // { userId, url, data } | null

  function _ambilDariCache(userId, url) {
    if (!_cacheTerakhir) return null;
    if (_cacheTerakhir.userId !== userId || _cacheTerakhir.url !== url) return null;
    return _cacheTerakhir.data;
  }

  // FITUR "Dashboard tidak perlu refresh semua, cukup data yang berubah
  // saja" (PERMINTAAN Owner): dipanggil dari halaman lain (booking.js/
  // input_data.js, lazy-loaded via page_loader.js -- guard typeof WAJIB di
  // pemanggil) begitu ada data baru yang memengaruhi angka Dashboard (booking
  // lunas, transaksi Input Data baru/dikoreksi). HANYA menyegarkan
  // _cacheTerakhir di LATAR BELAKANG (fetch ulang url yang SAMA terakhir
  // kali Dashboard dimuat) -- TIDAK PERNAH menyentuh DOM (Dashboard, kalau
  // sedang dilihat, PASTI bukan halaman yang memicu ini -- SPA satu-halaman-
  // aktif-sekaligus, trigger-nya datang dari menu LAIN). Begitu selesai,
  // ditandai "bersih" (MugenState.tandaiDashboardBersih()) supaya next
  // kali user BENAR-BENAR membuka Dashboard, cache-hit yang SUDAH ADA
  // (lihat load() di bawah) langsung menampilkan angka terbaru INSTAN
  // TANPA skeleton -- bukan skeleton+fetch penuh seperti sebelumnya begitu
  // ada data baru di tempat lain. Belum pernah dibuka sesi ini (_cacheTerakhir
  // null) -> no-op aman, tidak ada apa pun yang perlu disegarkan.
  async function refreshDiamDiam() {
    if (!_cacheTerakhir) return;
    try {
      const data = await MugenApi.get(_cacheTerakhir.url);
      if (data.__offline) return; // bukan data sungguhan, jangan timpa cache yang valid
      _cacheTerakhir = { userId: _cacheTerakhir.userId, url: _cacheTerakhir.url, data };
      MugenState.tandaiDashboardBersih();
    } catch (e) {
      // best-effort -- diam saja, Dashboard tetap benar begitu dibuka manual
      // (dirty flag TIDAK ditandai bersih kalau refresh diam-diam ini gagal).
    }
  }

  // REDESIGN Dashboard Owner (REVISI -- Owner konfirmasi gambar referensi
  // MEMANG ada ilustrasi kursi barber, jadi DITAMBAHKAN kembali, beda dari
  // keputusan awal yang mengikuti larangan tertulis di spesifikasi):
  // ilustrasi dekoratif kursi barber + latar lingkaran ungu lembut, persis
  // posisi di gambar referensi (pojok kanan atas kartu "Nilai Service").
  // Inline SVG (konsisten dengan filosofi app ini -- lihat icons.js, TIDAK
  // ada aset gambar eksternal), MURNI dekoratif (aria-hidden), tidak
  // mengubah data/fungsi apa pun -- lihat .dof-hero-ilustrasi di style.css
  // untuk posisi & ukurannya.
  const ILUSTRASI_KURSI_BARBER = `
    <svg viewBox="0 0 160 160" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="dofKursiBg" cx="55%" cy="38%" r="60%">
          <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#A78BFA" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle cx="88" cy="68" r="68" fill="url(#dofKursiBg)"/>
      <ellipse cx="78" cy="142" rx="34" ry="6" fill="#1E1B4B" opacity="0.16"/>
      <g stroke="#334155" stroke-width="7" stroke-linecap="round">
        <path d="M78 97 l0 39"/>
        <path d="M78 136 l-26 10"/>
        <path d="M78 136 l26 10"/>
        <path d="M78 136 l0 12"/>
        <path d="M78 136 l-18 11"/>
        <path d="M78 136 l18 11"/>
      </g>
      <rect x="48" y="80" width="62" height="19" rx="9" fill="#4C3FBD"/>
      <rect x="36" y="74" width="16" height="12" rx="5" fill="#6D28D9"/>
      <rect x="106" y="74" width="16" height="12" rx="5" fill="#6D28D9"/>
      <rect x="94" y="94" width="20" height="8" rx="4" fill="#475569"/>
      <g transform="rotate(-9 56 56)">
        <rect x="42" y="20" width="28" height="74" rx="12" fill="#312E81"/>
        <rect x="46" y="12" width="20" height="18" rx="8" fill="#4338CA"/>
      </g>
    </svg>
  `;

  async function render(root) {
    // AUDIT Hak Akses Menu (permintaan Owner): "Tidak Ada Akses" ke menu
    // Dashboard -- tampilkan HANYA pesan kosong, tidak fetch/tampilkan
    // kartu apa pun. Kartu PER-FIELD (izin_dashboard_*) tetap jalan seperti
    // sebelumnya begitu level di atas "none" -- dua sistem izin berbeda,
    // level menu ini menggerbang SELURUH halaman, izin_dashboard_* di
    // bawahnya menggerbang kartu MANA yang tampil.
    if ((await MugenMenuAccess.get("dashboard")) === "none") {
      root.innerHTML = "";
      root.appendChild(MugenUI.pageTitle("Dashboard", MugenIcons.dashboard));
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    const today = new Date();
    let tahun = today.getFullYear();
    let bulan = today.getMonth() + 1;
    const isOwner = MugenState.getUser().role === "admin";

    root.innerHTML = "";
    const header = MugenUI.el("div", { style: "display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;" });
    header.appendChild(MugenUI.pageTitle(isOwner ? "Dashboard Owner" : "Dashboard Admin", MugenIcons.dashboard));

    // PERMINTAAN Owner ("hapus fitur Periode, jangan cuma disembunyikan --
    // tulisan 'Bulanan' juga dihapus karena sudah tidak ada pilihan lagi
    // untuk dipilih"): mode "Periode" (rentang tanggal bebas) DIHAPUS
    // PERMANEN beserta tab switcher "Bulanan"/"Periode" -- hanya tersisa
    // picker Bulan+Tahun langsung tanpa tab apa pun, sama seperti sebelum
    // fitur Periode ditambahkan.
    const selBulan = MugenUI.el("select");
    for (let m = 1; m <= 12; m++) selBulan.appendChild(MugenUI.el("option", { value: String(m) }, MugenUI.namaBulan(m)));
    selBulan.value = String(bulan);
    const selTahun = MugenUI.el("select");
    for (let y = today.getFullYear() - 2; y <= today.getFullYear() + 1; y++) selTahun.appendChild(MugenUI.el("option", { value: String(y) }, String(y)));
    selTahun.value = String(tahun);
    const picker = MugenUI.el("div", { class: "row", style: "flex:none;align-items:center;gap:10px;flex-wrap:wrap;" }, [
      MugenUI.selectIcon(MugenIcons.calendar, selBulan),
      MugenUI.selectIcon(MugenIcons.calendar, selTahun),
    ]);
    header.appendChild(picker);
    root.appendChild(header);

    const body = MugenUI.el("div");
    root.appendChild(body);

    // REDESIGN Dashboard Owner (ikuti gambar referensi, PERMINTAAN Owner):
    // menggantikan grid kartu warna besar (`card()`/`cardJumlahService()`
    // lama) dengan: hero "Nilai Service" (tanpa kartu, angka besar jadi
    // fokus utama) + daftar horizontal "Ringkasan Keuangan" (listRow()).
    // "Jumlah Service" SEKARANG panel ungu tersendiri (dibangun langsung di
    // renderDenganData(), bukan lagi via helper di sini, karena perlu
    // berbagi dropdown filter barber dengan kartu "Service Terpopuler" di
    // bawahnya). `titleRow()` generik (ikon+label, pola "card-collapse-
    // title" yang sudah ada) dipakai ulang di beberapa tempat di bawah.
    function titleRow(icon, label, warna) {
      return MugenUI.el("div", { class: "card-collapse-title" }, [
        MugenUI.el("span", { class: "card-collapse-icon icon-chip--" + warna + "2", html: icon }),
        MugenUI.el("span", {}, label),
      ]);
    }

    // "Nilai Service": SEBELUMNYA kartu putih biasa (sama seperti kartu
    // lain) -- SEKARANG hero tanpa bingkai/kartu, ikon ungu + label kecil
    // di atas, nominal besar & tebal jadi fokus utama halaman (PERMINTAAN
    // Owner, ikuti gambar referensi). Null-check SAMA PERSIS seperti
    // card() lama (Dashboard Admin tanpa izin kartu ini -- tidak dirender).
    function heroNilaiService(nilai) {
      if (nilai === null || nilai === undefined) return null;
      return MugenUI.el("div", { class: "dof-hero" }, [
        MugenUI.el("div", { class: "dof-hero-ilustrasi", html: ILUSTRASI_KURSI_BARBER }),
        MugenUI.el("div", { class: "dof-hero-head" }, [
          MugenUI.el("span", { class: "card-collapse-icon icon-chip--purple2", html: MugenIcons.service }),
          MugenUI.el("span", { class: "dof-hero-label" }, "Nilai Service"),
        ]),
        MugenUI.el("div", { class: "dof-hero-value" }, MugenUI.formatRupiah(nilai)),
      ]);
    }

    // "Ringkasan Keuangan": SEBELUMNYA tiap indikator kartu warna terpisah
    // (grid) -- SEKARANG satu baris per indikator dalam daftar vertikal
    // (ikon kiri, label, nominal rata kanan, garis pemisah tipis), ikuti
    // gambar referensi. Warna ikon per indikator TETAP SAMA seperti
    // sebelumnya (hanya wadah visualnya yang berubah dari kartu ke baris).
    function listRow(label, value, icon, warna) {
      if (value === null || value === undefined) return null; // staff tanpa izin untuk baris ini
      return MugenUI.el("div", { class: "dof-list-row" }, [
        MugenUI.el("span", { class: "card-collapse-icon icon-chip--" + warna + "2", html: icon }),
        MugenUI.el("span", { class: "dof-list-label" }, label),
        MugenUI.el("span", { class: "dof-list-value" }, MugenUI.formatRupiah(value)),
      ]);
    }

    // PERMINTAAN Owner: "Grafik Pendapatan Harian" -- smooth gradient area
    // chart (ungu->biru), tanpa library eksternal (SVG + animasi CSS
    // murni, konsisten dengan filosofi app ini -- lihat icons.js), filter
    // 7/30 Hari, tooltip sentuh/hover, animasi reveal kiri->kanan saat
    // dimuat. Data dari GET /api/dashboard/owner/pendapatan-harian.
    function formatTanggalPendekGp(iso) {
      const [, m, d] = iso.split("-").map(Number);
      const bulan = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
      return `${d} ${bulan[m - 1]}`;
    }

    // REDESIGN (ikuti gambar referensi, PERMINTAAN Owner -- "Tampilkan
    // sumbu ... dan nominal"): label sumbu kiri (mis. "3jt"/"500rb") --
    // formatter ringkas KHUSUS label sumbu grafik ini (TIDAK menggantikan
    // MugenUI.formatRupiah() yang dipakai di seluruh app, murni lokal di
    // sini supaya label sumbu tidak kepanjangan/tumpang tindih).
    function formatNominalRingkasGp(angka) {
      if (angka >= 1000000) {
        const jt = angka / 1000000;
        return (Number.isInteger(jt) ? jt : jt.toFixed(1).replace(/\.0$/, "")) + "jt";
      }
      if (angka >= 1000) {
        const rb = angka / 1000;
        return (Number.isInteger(rb) ? rb : rb.toFixed(1).replace(/\.0$/, "")) + "rb";
      }
      return String(Math.round(angka));
    }

    // Bulatkan ke atas ke "angka bagus" (1/2/5 x 10^n) -- dipakai sebagai
    // nilai puncak sumbu kiri supaya tick-nya bulat (mis. "3jt" bukan
    // "2.85jt"), pola umum axis-rounding chart library pada umumnya.
    function niceRoundUpGp(nilai) {
      if (nilai <= 0) return 1;
      const magnitude = Math.pow(10, Math.floor(Math.log10(nilai)));
      const residual = nilai / magnitude;
      const niceResidual = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 5 ? 5 : 10;
      return niceResidual * magnitude;
    }

    // Kurva halus lewat Catmull-Rom -> Bezier kubik (dikonversi per segmen)
    // -- pola umum utk smooth line chart tanpa library, titik kontrol
    // dihitung dari tetangga kiri/kanan tiap titik supaya transisinya mulus.
    function kurvaMulusGp(points) {
      let d = `M ${points[0].x} ${points[0].y}`;
      for (let i = 0; i < points.length - 1; i++) {
        const p0 = points[i - 1] || points[i];
        const p1 = points[i];
        const p2 = points[i + 1];
        const p3 = points[i + 2] || p2;
        const cp1x = p1.x + (p2.x - p0.x) / 6, cp1y = p1.y + (p2.y - p0.y) / 6;
        const cp2x = p2.x - (p3.x - p1.x) / 6, cp2y = p2.y - (p3.y - p1.y) / 6;
        d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`;
      }
      return d;
    }

    function renderGrafikPendapatan() {
      const section = MugenUI.el("div", { class: "grafik-pendapatan" });
      const btn7 = MugenUI.el("button", { type: "button", class: "gp-filter-btn active" }, "7 Hari");
      const btn30 = MugenUI.el("button", { type: "button", class: "gp-filter-btn" }, "30 Hari");
      section.appendChild(MugenUI.el("div", { class: "gp-head" }, [
        titleRow(MugenIcons.trendingUp, "Pendapatan Harian", "purple"),
        MugenUI.el("div", { class: "gp-filter" }, [btn7, btn30]),
      ]));
      const totalValue = MugenUI.el("span", { class: "gp-total-value" }, "Rp 0");
      const totalLabel = MugenUI.el("span", { class: "gp-total-label" }, "");
      section.appendChild(MugenUI.el("div", { class: "gp-total-row" }, [totalValue, totalLabel]));
      // BUGFIX (posisi scroll reset ke atas setelah refresh): chartWrap
      // SEKARANG polos, murni titik pasang untuk MugenUI.refreshInto() di
      // muatGp() di bawah -- gambar() tidak lagi memutasi chartWrap
      // langsung, tapi MEMBANGUN node baru (kelas "gp-chart-wrap" pindah
      // ke situ, supaya CSS position:relative-nya tetap kena elemen yang
      // benar) lalu di-return. Lihat catatan lengkap di bangunKontenBulanan()
      // (pages/rekap.js) untuk alasan penuh kenapa pola lama (kosongkan+
      // skeleton SEBELUM await fetch) bikin scroll ter-reset.
      const chartWrap = MugenUI.el("div");
      section.appendChild(chartWrap);

      function gambar(data, hari) {
        const total = data.reduce((s, d) => s + d.nilai, 0);
        totalValue.textContent = MugenUI.formatRupiah(total);
        totalLabel.textContent = `total ${hari} hari terakhir`;

        // REDESIGN (ikuti gambar referensi): padL diperbesar (10 -> 30) utk
        // beri ruang label sumbu kiri (mis. "3jt") -- JUMLAH_TICK_GP (4)
        // termasuk "0" paling bawah, sama seperti referensi (3jt/2jt/1jt/0).
        // niceRoundUpGp() DIPANGGIL ke rawMax/3 (bukan rawMax langsung) --
        // supaya SATU LANGKAH antar-tick ("step") sendiri yang bulat (mis.
        // 1jt), baru dikali 3 jadi puncak sumbu -- kalau niceRoundUpGp()
        // dipanggil ke rawMax langsung lalu tick dibagi rata 1/3-2/3,
        // angka tick TENGAH jadi pecahan ganjil (mis. "166.7rb").
        const W = 720, H = 220, padL = 30, padR = 10, padT = 18, padB = 28;
        const innerW = W - padL - padR, innerH = H - padT - padB;
        const rawMax = Math.max(...data.map((d) => d.nilai), 0);
        const stepGp = niceRoundUpGp(rawMax / 3);
        const maxVal = stepGp * 3;

        const points = data.map((d, i) => ({
          x: padL + (data.length === 1 ? innerW / 2 : (i / (data.length - 1)) * innerW),
          y: padT + innerH - (d.nilai / maxVal) * innerH,
          ...d,
        }));

        const linePath = kurvaMulusGp(points);
        const areaPath = `${linePath} L ${points[points.length - 1].x} ${padT + innerH} L ${points[0].x} ${padT + innerH} Z`;

        const everyNth = Math.max(1, Math.ceil(data.length / 7));
        const axisLabels = points
          .map((p, i) => (i % everyNth === 0 || i === points.length - 1)
            ? `<text class="gp-axis-label" x="${p.x}" y="${H - 6}" text-anchor="middle">${formatTanggalPendekGp(p.tanggal)}</text>`
            : "")
          .join("");
        const dots = points
          .map((p, i) => `<circle class="gp-dot" style="animation-delay:${1 + i * 0.03}s" cx="${p.x}" cy="${p.y}" r="3.2" fill="#ffffff" stroke="#7C5CFC" stroke-width="2"></circle>`)
          .join("");

        // REDESIGN (ikuti gambar referensi, PERMINTAAN Owner -- "Tampilkan
        // sumbu ... dan nominal"): 4 garis bantu horizontal + label nominal
        // di sumbu kiri (0, 1/3, 2/3, puncak) -- SEBELUMNYA tidak ada skala
        // nominal sama sekali, hanya label tanggal di sumbu bawah.
        const JUMLAH_TICK_GP = 4;
        let gridLines = "", yLabels = "";
        for (let i = 0; i < JUMLAH_TICK_GP; i++) {
          const frac = i / (JUMLAH_TICK_GP - 1);
          const yTick = padT + innerH - frac * innerH;
          gridLines += `<line class="gp-grid-line" x1="${padL}" y1="${yTick}" x2="${W - padR}" y2="${yTick}"></line>`;
          yLabels += `<text class="gp-y-label" x="${padL - 6}" y="${yTick + 3}" text-anchor="end">${formatNominalRingkasGp(maxVal * frac)}</text>`;
        }

        const wrap = MugenUI.el("div", { class: "gp-chart-wrap" });
        wrap.innerHTML = `
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="gp-svg">
            <defs>
              <linearGradient id="gpAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#8B5CF6" stop-opacity="0.38" />
                <stop offset="55%" stop-color="#6D7CF7" stop-opacity="0.16" />
                <stop offset="100%" stop-color="#3B82F6" stop-opacity="0" />
              </linearGradient>
              <linearGradient id="gpLineGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#8B5CF6" />
                <stop offset="100%" stop-color="#3B82F6" />
              </linearGradient>
              <clipPath id="gpRevealClip"><rect x="0" y="0" width="${W}" height="${H}" /></clipPath>
            </defs>
            ${gridLines}
            <g class="gp-reveal-clip"><rect x="0" y="0" width="${W}" height="${H}" fill="transparent" /></g>
            <g clip-path="url(#gpRevealClip)">
              <path d="${areaPath}" fill="url(#gpAreaGrad)"></path>
              <path class="gp-line-path" d="${linePath}" fill="none" stroke="url(#gpLineGrad)" stroke-width="3" stroke-linecap="round"></path>
              ${dots}
            </g>
            <line class="gp-guide-line" x1="0" y1="${padT}" x2="0" y2="${padT + innerH}"></line>
            ${axisLabels}
            ${yLabels}
            <rect class="gp-hover-catcher" x="0" y="0" width="${W}" height="${H}" fill="transparent"></rect>
          </svg>
        `;

        const svg = wrap.querySelector(".gp-svg");
        const guide = wrap.querySelector(".gp-guide-line");
        const catcher = wrap.querySelector(".gp-hover-catcher");
        const tooltip = MugenUI.el("div", { class: "gp-tooltip" }, [
          MugenUI.el("div", { class: "gp-tt-date" }),
          MugenUI.el("div", { class: "gp-tt-val" }),
        ]);
        wrap.appendChild(tooltip);

        function tampilkanDi(clientX) {
          const rect = svg.getBoundingClientRect();
          const svgX = ((clientX - rect.left) / rect.width) * W;
          let nearest = points[0], jarakTerdekat = Infinity;
          for (const p of points) {
            const jarak = Math.abs(p.x - svgX);
            if (jarak < jarakTerdekat) { jarakTerdekat = jarak; nearest = p; }
          }
          const px = (nearest.x / W) * rect.width + rect.left;
          const py = (nearest.y / H) * rect.height + rect.top;
          const wrapRect = wrap.getBoundingClientRect();
          tooltip.style.left = (px - wrapRect.left) + "px";
          tooltip.style.top = (py - wrapRect.top) + "px";
          tooltip.querySelector(".gp-tt-date").textContent = `${formatTanggalPendekGp(nearest.tanggal)} ${nearest.tanggal.slice(0, 4)}`;
          tooltip.querySelector(".gp-tt-val").textContent = MugenUI.formatRupiah(nearest.nilai);
          tooltip.classList.add("show");
          guide.setAttribute("x1", nearest.x);
          guide.setAttribute("x2", nearest.x);
          guide.classList.add("show");
        }
        function sembunyikanGp() {
          tooltip.classList.remove("show");
          guide.classList.remove("show");
        }
        catcher.addEventListener("mousemove", (e) => tampilkanDi(e.clientX));
        catcher.addEventListener("mouseleave", sembunyikanGp);
        catcher.addEventListener("touchstart", (e) => { tampilkanDi(e.touches[0].clientX); e.preventDefault(); }, { passive: false });
        catcher.addEventListener("touchmove", (e) => { tampilkanDi(e.touches[0].clientX); e.preventDefault(); }, { passive: false });
        catcher.addEventListener("touchend", sembunyikanGp);
        return wrap;
      }

      // REVISI UI/UX Premium: refreshInto() (skeleton + crossfade, TANPA
      // mengosongkan chartWrap sebelum fetch selesai -- lihat catatan di
      // deklarasi chartWrap di atas) menggantikan pola lama innerHTML=""+
      // skeleton manual SEBELUM await.
      async function muatGp(hari) {
        await MugenUI.refreshInto(chartWrap, async () => {
          try {
            const data = await MugenApi.get(`/api/dashboard/owner/pendapatan-harian?hari=${hari}`, { useCache: true });
            return gambar(data, hari);
          } catch (e) {
            return MugenUI.errorState(e.message);
          }
        }, { skeleton: { kind: "card", lines: 2 } });
      }

      btn7.addEventListener("click", () => {
        btn7.classList.add("active"); btn30.classList.remove("active");
        muatGp(7);
      });
      btn30.addEventListener("click", () => {
        btn30.classList.add("active"); btn7.classList.remove("active");
        muatGp(30);
      });

      muatGp(7);
      return section;
    }

    // BUGFIX (audit, race condition): dulu tidak ada penjagaan urutan
    // request -- membalik bulan/tahun dengan cepat bisa membuat dua
    // fetch tumpang tindih selesai TIDAK berurutan, data bulan yang
    // LEBIH LAMA bisa mendarat setelah bulan yang lebih baru dan diam-diam
    // menimpa dashboard dengan angka bulan yang salah.
    let urutanTerkini = 0;

    async function load(opts = {}) {
      const url = `/api/dashboard/owner?tahun=${tahun}&bulan=${bulan}`;

      // PERMINTAAN OWNER: begitu Dashboard dibuka lagi (pindah menu lalu
      // balik) TANPA ada simpan/edit/hapus apa pun sejak terakhir kali
      // Dashboard INI berhasil dimuat, tampilkan ulang hasil fetch terakhir
      // PERSIS seperti itu -- instan, tanpa skeleton/fetch sama sekali.
      // Hanya dicek untuk pemuatan AWAL (opts.bisaDariCache, dipanggil
      // SEKALI dari akhir render() di bawah) -- ganti bulan/tahun manual
      // oleh user (handler di bawah, TANPA opts) SELALU fetch ulang.
      if (opts.bisaDariCache && !MugenState.dashboardPerluRefresh()) {
        const cached = _ambilDariCache(MugenState.getUser().id, url);
        if (cached) {
          renderDenganData(cached);
          return;
        }
      }

      const urutanSaya = ++urutanTerkini;
      // REVISI UI/UX (PERMINTAAN Owner, "kalau banyak kartu yang perlu
      // loading, cukup tampilkan 1 saja"): SEMULA 3 skeleton kartu
      // terpisah (satu ring per kartu) -- SEKARANG satu loadingRing()
      // tunggal di tengah body, mewakili SATU fetch `/api/dashboard/owner`
      // yang sama (kartu-kartu nyata baru ada setelah fetch ini selesai,
      // lihat renderDenganData() di bawah -- bukan N fetch independen).
      body.innerHTML = "";
      body.appendChild(MugenUI.el("div", { style: "display:flex;justify-content:center;padding:48px 0;" },
        MugenUI.loadingRing(80).el));
      try {
        const data = await MugenApi.get(url, { useCache: true });
        if (urutanSaya !== urutanTerkini) return; // respons basi, biarkan panggilan terbaru yang merender
        if (!data.__offline) {
          // Cache offline (data.__offline) SENGAJA tidak disimpan ke sini --
          // bukan representasi data yang sebenarnya berhasil dimuat barusan.
          _cacheTerakhir = { userId: MugenState.getUser().id, url, data };
          MugenState.tandaiDashboardBersih();
        }
        renderDenganData(data);
      } catch (e) {
        if (urutanSaya !== urutanTerkini) return; // respons basi, jangan timpa hasil yang lebih baru
        body.innerHTML = "";
        body.appendChild(MugenUI.el("div", { class: "card" }, MugenUI.errorState(e.message)));
      }
    }

    function renderDenganData(data) {
        body.innerHTML = "";
        if (data.__offline) body.appendChild(MugenUI.offlineBanner(data.__cachedAt));

        const t = data.total_toko;

        // ================= NILAI SERVICE (hero) =================
        const hero = heroNilaiService(t.nilai_service);
        if (hero) body.appendChild(hero);

        // ================= RINGKASAN KEUANGAN (daftar horizontal) =====
        const baris = [
          listRow("Total Komisi Barber", t.komisi, MugenIcons.komisi, "green"),
          listRow("Total Tips", t.tips, MugenIcons.tips, "orange"),
          listRow("Uang Harian", t.uang_harian, MugenIcons.uangHarian, "purple"),
          listRow("Pengeluaran Toko", data.total_pengeluaran, MugenIcons.pengeluaran, "green"),
          listRow("Penjualan Produk", data.penjualan_produk, MugenIcons.penjualanProduk, "orange"),
          listRow("Laba Kotor Toko", data.laba_kotor, MugenIcons.labaKotor, "purple"),
        ].filter((el) => el !== null);

        if (!hero && baris.length === 0) {
          body.appendChild(MugenUI.el("div", { class: "card" },
            "Belum ada kartu Dashboard yang diizinkan untuk akun Admin ini. Hubungi Owner untuk mengatur hak akses lewat Setting > Hak Akses Admin."));
        } else if (baris.length) {
          body.appendChild(MugenUI.el("div", { class: "dof-list" }, baris));
        }

        // ================= BAGIAN KHUSUS OWNER =================
        // Jumlah Service, Grafik Pendapatan, dan Service Terpopuler BUKAN
        // bagian dari Dashboard Admin (lihat spesifikasi Hak Akses Admin --
        // hanya kartu ringkasan toko di atas yang bisa diizinkan Owner),
        // jadi tidak pernah dirender untuk role 'staff'.
        if (!isOwner) return;

        // ================= JUMLAH SERVICE (panel ungu) =================
        // REDESIGN (ikuti gambar referensi, PERMINTAAN Owner): SEBELUMNYA
        // kartu ini ("cardJumlahService") tampil di grid kartu atas, dan
        // dropdown filter barber-nya numpang di kartu "SERVICE BULAN INI"
        // di bawah (terpisah) -- SEKARANG jadi SATU panel ungu tersendiri
        // dengan dropdown-nya sendiri (ikuti gambar), yang nilainya
        // MENGIKUTI filter barber yang sama persis dipakai kartu "Service
        // Terpopuler" di bawah (satu dropdown, dua tampilan -- bukan dua
        // dropdown terpisah seperti sebelumnya). Fungsi filter barber yang
        // sudah ada TIDAK berubah, murni posisi UI-nya dipindah/disatukan.
        const selBarberFilter = MugenUI.el("select", {});
        selBarberFilter.appendChild(MugenUI.el("option", { value: "" }, "Semua Barber"));
        for (const r of data.per_barber) {
          selBarberFilter.appendChild(MugenUI.el("option", { value: String(r.barber.id) }, r.barber.nama));
        }
        // BUGFIX (lebar dropdown di header flex): `.select-icon-wrap`
        // (dipakai selectIcon() di bawah) punya width:100% -- sebagai anak
        // LANGSUNG flex row (.dof-card-head), width:100% itu jadi flex-
        // basis dan melebar mengisi hampir seluruh baris. Dibungkus div
        // lebar tetap di sini supaya width:100%-nya mengacu ke pembungkus
        // ini -- 155px cukup utk "Semua Barber" tanpa terpotong TAPI masih
        // cukup sempit supaya tetap satu baris dengan judul "Jumlah
        // Service" di layar HP sempit (lihat .dof-card-head, flex-wrap).
        // Nama barber yang jauh lebih panjang bisa saja terlihat terpotong
        // di tampilan TERTUTUP select (perilaku native <select> yang sudah
        // ada -- sama seperti dropdown ini SEBELUM redesain ini, max-width
        // 220px), opsi LENGKAP tetap terlihat saat dropdown dibuka.
        const selBarberFilterWrap = MugenUI.el("div", { style: "flex:0 0 auto;width:155px;" },
          MugenUI.selectIcon(MugenIcons.karyawan, selBarberFilter));

        const jumlahServiceValue = MugenUI.el("div", { class: "big-number" }, "0");
        const jumlahServicePanel = MugenUI.el("div", { class: "card card--purple" }, [
          MugenUI.el("div", { class: "dof-card-head" }, [
            titleRow(MugenIcons.rekap, "Jumlah Service", "purple"),
            selBarberFilterWrap,
          ]),
          jumlahServiceValue,
          MugenUI.el("div", { class: "dof-service-sub" }, "Total seluruh service bulan ini"),
        ]);
        body.appendChild(jumlahServicePanel);

        // ================= GRAFIK PENDAPATAN HARIAN =================
        // PERMINTAAN Owner (smooth gradient area chart, ungu->biru) --
        // REDESIGN (ikuti gambar referensi, REVISI): SEBELUMNYA dibungkus
        // kotak lavender ("menyatu" artinya "tidak dibungkus .card", TAPI
        // masih punya kotak warna sendiri) -- SEKARANG benar-benar menyatu
        // dengan background halaman (lihat .grafik-pendapatan di
        // style.css). Filter 7/30 Hari, tooltip saat disentuh/hover,
        // animasi reveal kiri->kanan saat pertama dimuat, SEKARANG + sumbu
        // nominal kiri (0/1jt/2jt/3jt dst). Data NYATA dari backend (GET
        // /api/dashboard/owner/pendapatan-harian, rumus sama persis dengan
        // "Nilai Service" di atas) -- BUKAN data dummy. Animasi/tooltip
        // MURNI lokal (CSS/SVG) setelah data diambil, TIDAK ada panggilan
        // server berulang -- satu fetch per load halaman atau per klik
        // ganti filter 7/30 Hari.
        body.appendChild(renderGrafikPendapatan());

        // ================= SERVICE TERPOPULER =================
        // REDESIGN (ikuti gambar referensi, PERMINTAAN Owner): header kartu
        // SEKARANG ikon bintang + judul "Service Terpopuler" + "Lihat
        // Semua" (teks statis, lihat .dof-link-inert -- daftar di bawahnya
        // SUDAH menampilkan seluruh service, tidak ada yang terpotong).
        // Badge periode ("Desember 2026") DIHAPUS -- info yang SAMA sudah
        // terlihat jelas dari filter Bulan/Tahun di atas halaman, bukan
        // informasi yang hilang. Dua stat-tile "Total Service"/"Best
        // Seller" (sp-stats) DIHAPUS juga -- "Total Service" SEKARANG satu-
        // satunya ditampilkan di panel "Jumlah Service" di atas (bukan
        // dihapus, cuma dipindah supaya tidak dobel), "Best Seller" tetap
        // terlihat sebagai baris nomor 1 di daftar terurut di bawah (data
        // SAMA, tidak hilang, hanya tidak diulang sebagai tile terpisah).
        const serviceCard = MugenUI.el("div", { class: "card" });
        serviceCard.appendChild(MugenUI.el("div", { class: "dof-card-head" }, [
          titleRow(MugenIcons.star, "Service Terpopuler", "purple"),
          MugenUI.el("span", { class: "dof-link-inert" }, "Lihat Semua ›"),
        ]));

        const serviceBox = MugenUI.el("div", { class: "sp-wrap" });
        serviceCard.appendChild(serviceBox);
        body.appendChild(serviceCard);

        function renderRincianService() {
          const rincian = !selBarberFilter.value
            ? data.rincian_service_semua_barber
            : (data.per_barber.find((x) => String(x.barber.id) === selBarberFilter.value) || {}).rincian_service;

          serviceBox.innerHTML = "";
          if (!rincian || rincian.length === 0) {
            jumlahServiceValue.textContent = "0";
            serviceBox.appendChild(MugenUI.emptyState("Belum ada service pada periode ini."));
            return;
          }

          const terurut = [...rincian].sort((a, b) => b.jumlah - a.jumlah);
          const totalTransaksi = terurut.reduce((jumlah, s) => jumlah + s.jumlah, 0);
          const maxJumlah = terurut[0].jumlah || 1;
          jumlahServiceValue.textContent = String(totalTransaksi);

          const list = MugenUI.el("div", { class: "sp-list" });
          terurut.forEach((s, i) => {
            const warnaBar = (i % 5) + 1;
            const persen = Math.max((s.jumlah / maxJumlah) * 100, 3);
            list.appendChild(MugenUI.el("div", { class: "sp-row" }, [
              MugenUI.el("div", { class: "sp-row-label" }, [
                MugenUI.el("span", {}, `${i + 1}. ${s.nama_service}`),
                MugenUI.el("span", { class: "sp-row-count" }, `${s.jumlah}x`),
              ]),
              MugenUI.el("div", { class: "sp-bar-track" }, [
                MugenUI.el("div", { class: "sp-bar-fill sp-bar--" + warnaBar, style: `width:${persen}%;` }),
              ]),
            ]));
          });
          serviceBox.appendChild(list);

          serviceBox.appendChild(MugenUI.el("div", { class: "sp-footer" }, [
            MugenUI.el("span", {}, "Total seluruh service"),
            MugenUI.el("strong", {}, `${totalTransaksi} transaksi`),
          ]));
        }
        selBarberFilter.addEventListener("change", renderRincianService);
        renderRincianService();
        // PERMINTAAN Owner: tabel "Per Barber" (ringkasan Komisi/Tips/Uang
        // Harian/Bonus Customer/Total per baris barber) DIHAPUS PERMANEN
        // dari sini -- bukan disembunyikan lewat CSS. `data.per_barber`
        // TETAP dikirim backend & TETAP dipakai di atas (dropdown filter +
        // rincian service per barber, SENGAJA TIDAK ikut dihapus) dan untuk
        // menghitung baris ringkasan "Total Komisi Barber"/"Total Tips"/dst
        // di atas (lihat total_toko di routers/dashboard.py) -- field-field
        // itu TIDAK bisa dihapus dari payload API tanpa merusak keduanya,
        // hanya tabel ini yang dihapus.
    }

    // REVISI UI/UX Premium (Contextual Loading): tanpa overlay layar penuh
    // -- skeleton di dalam body sendiri (lihat load() di atas) sudah jadi
    // feedback yang cukup, ganti bulan/tahun terasa instan.
    selBulan.addEventListener("change", () => { bulan = Number(selBulan.value); load(); });
    selTahun.addEventListener("change", () => { tahun = Number(selTahun.value); load(); });
    // bisaDariCache: true HANYA di pemuatan AWAL ini -- ganti bulan/tahun
    // manual oleh user (kedua handler di atas) SELALU fetch ulang.
    load({ bisaDariCache: true });
  }

  return { render, refreshDiamDiam };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageDashboardOwner begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageDashboardOwner = PageDashboardOwner;
