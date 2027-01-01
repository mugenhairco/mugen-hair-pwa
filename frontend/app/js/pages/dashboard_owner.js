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
    // RESTYLE Dashboard (PERMINTAAN Owner, tampilan saja): judul + subjudul di kiri.
    header.appendChild(MugenUI.el("div", { class: "dof-judul" }, [
      MugenUI.pageTitle(isOwner ? "Dashboard Owner" : "Dashboard Admin", MugenIcons.dashboard),
      MugenUI.el("div", { class: "subtitle" }, "Ringkasan performa dan keuangan tokomu."),
    ]));

    // PERMINTAAN Owner ("hapus fitur Periode, jangan cuma disembunyikan --
    // tulisan 'Bulanan' juga dihapus karena sudah tidak ada pilihan lagi
    // untuk dipilih"): mode "Periode" (rentang tanggal bebas) DIHAPUS
    // PERMANEN beserta tab switcher "Bulanan"/"Periode" -- hanya tersisa
    // picker Bulan+Tahun langsung tanpa tab apa pun, sama seperti sebelum
    // fitur Periode ditambahkan.
    // RESTYLE Filter periode (PERMINTAAN Owner, sesuai gambar referensi): SATU pil ungu pipih "Januari 2027" (ikon kalender +
    // tombol panah). Tombol panah diketuk membuka panel kecil: tahun (‹ 2027 ›) dan 12 bulan. Perilaku data SAMA seperti dua dropdown
    // sebelumnya: memilih periode mengubah `bulan`/`tahun` lalu load() SEKALI (tanpa overlay layar penuh).
    const tahunMin = today.getFullYear() - 2;
    const tahunMaks = today.getFullYear() + 1;
    let tahunPanel = tahun;
    const lblFilter = MugenUI.el("span", { class: "dof-filter-teks" });
    // HANYA tombol panah ke bawah yang bisa diklik (PERMINTAAN Owner); teks "Januari 2027" cuma penunjuk periode.
    const btnFilter = MugenUI.el("button", { type: "button", class: "dof-filter-panah", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": "Pilih bulan dan tahun", html: MugenIcons.chevronBawah });
    const pilFilter = MugenUI.el("div", { class: "dof-filter-tombol" }, [
      MugenUI.el("span", { class: "dof-filter-isi" }, [MugenUI.el("span", { class: "dof-filter-ikon", html: MugenIcons.calendar }), lblFilter]),
      btnFilter,
    ]);
    const panelFilter = MugenUI.el("div", { class: "dof-filter-panel", role: "dialog", "aria-label": "Pilih periode" });
    panelFilter.hidden = true;
    const picker = MugenUI.el("div", { class: "dof-filter" }, [pilFilter, panelFilter]);
    function labelFilter() { lblFilter.textContent = `${MugenUI.namaBulan(bulan)} ${tahun}`; }
    function tutupFilter() {
      panelFilter.hidden = true;
      picker.removeAttribute("data-buka");
      btnFilter.setAttribute("aria-expanded", "false");
    }
    function terapkanPeriode(b, t) {
      tutupFilter();
      if (b === bulan && t === tahun) return;
      bulan = b;
      tahun = t;
      labelFilter();
      load();
    }
    function renderPanelFilter() {
      panelFilter.innerHTML = "";
      const btnKiri = MugenUI.el("button", { type: "button", class: "dof-filter-thn-nav", "aria-label": "Tahun sebelumnya", html: MugenIcons.chevronKiri });
      const btnKanan = MugenUI.el("button", { type: "button", class: "dof-filter-thn-nav", "aria-label": "Tahun berikutnya", html: MugenIcons.chevronKanan });
      btnKiri.disabled = tahunPanel <= tahunMin;
      btnKanan.disabled = tahunPanel >= tahunMaks;
      btnKiri.addEventListener("click", () => { tahunPanel -= 1; renderPanelFilter(); });
      btnKanan.addEventListener("click", () => { tahunPanel += 1; renderPanelFilter(); });
      panelFilter.appendChild(MugenUI.el("div", { class: "dof-filter-thn" }, [
        btnKiri,
        // Tahun yang sedang dilihat sama dengan periode terpilih -> tampil "Januari 2027"; tahun lain -> hanya tahunnya.
        MugenUI.el("span", { class: "dof-filter-thn-teks" }, tahunPanel === tahun ? `${MugenUI.namaBulan(bulan)} ${tahun}` : String(tahunPanel)),
        btnKanan,
      ]));
      const grid = MugenUI.el("div", { class: "dof-filter-bulan" });
      for (let m = 1; m <= 12; m++) {
        const aktif = m === bulan && tahunPanel === tahun;
        const b = MugenUI.el("button", { type: "button", class: "dof-filter-bln" + (aktif ? " aktif" : ""), "aria-pressed": aktif ? "true" : "false", "aria-label": `${MugenUI.namaBulan(m)} ${tahunPanel}` }, String(MugenUI.namaBulan(m)).slice(0, 3));
        b.addEventListener("click", () => terapkanPeriode(m, tahunPanel));
        grid.appendChild(b);
      }
      panelFilter.appendChild(grid);
    }
    btnFilter.addEventListener("click", () => {
      if (!panelFilter.hidden) { tutupFilter(); return; }
      tahunPanel = tahun;
      renderPanelFilter();
      panelFilter.hidden = false;
      picker.setAttribute("data-buka", "1");
      btnFilter.setAttribute("aria-expanded", "true");
    });
    // Tutup saat klik di luar / tombol Escape; pendengar dilepas sendiri begitu halaman ini tidak ada lagi di layar.
    function pendengarLuar(ev) {
      if (!document.body.contains(picker)) { document.removeEventListener("click", pendengarLuar); document.removeEventListener("keydown", pendengarEsc); return; }
      // composedPath(): tombol tahun ‹ › membangun ulang isi panel saat diklik, jadi ev.target sudah terlepas dari DOM
      // ketika pendengar ini jalan -- cek lewat jalur kejadian, bukan picker.contains(ev.target).
      if (!ev.composedPath().includes(picker)) tutupFilter();
    }
    function pendengarEsc(ev) {
      if (!document.body.contains(picker)) { document.removeEventListener("click", pendengarLuar); document.removeEventListener("keydown", pendengarEsc); return; }
      if (ev.key === "Escape" && !panelFilter.hidden) { tutupFilter(); btnFilter.focus(); }
    }
    document.addEventListener("click", pendengarLuar);
    document.addEventListener("keydown", pendengarEsc);
    labelFilter();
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
      return MugenUI.el("div", { class: "dof-hero dof-hero-kartu" }, [
        MugenUI.el("div", { class: "dof-hero-head" }, [
          MugenUI.el("span", { class: "dof-hero-label" }, "Nilai Service"),
        ]),
        MugenUI.el("div", { class: "dof-hero-value" }, MugenUI.formatRupiah(nilai)),
        MugenUI.el("span", { class: "dof-hero-aksen" }),
      ]);
    }

    // "Ringkasan Keuangan": SEBELUMNYA tiap indikator kartu warna terpisah
    // (grid) -- SEKARANG satu baris per indikator dalam daftar vertikal
    // (ikon kiri, label, nominal rata kanan, garis pemisah tipis), ikuti
    // gambar referensi. Warna ikon per indikator TETAP SAMA seperti
    // sebelumnya (hanya wadah visualnya yang berubah dari kartu ke baris).
    function listRow(label, value, icon, warna, { negatif = false, sorot = false } = {}) {
      if (value === null || value === undefined) return null; // staff tanpa izin untuk baris ini
      const teks = (negatif && value > 0 ? "- " : "") + MugenUI.formatRupiah(value);
      return MugenUI.el("div", { class: "dof-list-row" + (sorot ? " dof-list-row--sorot" : "") }, [
        MugenUI.el("span", { class: "card-collapse-icon icon-chip--" + warna + "2", html: icon }),
        MugenUI.el("span", { class: "dof-list-label" }, label),
        MugenUI.el("span", { class: "dof-list-value" + (negatif && value > 0 ? " dof-list-value--negatif" : "") }, teks),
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
      btn7.classList.remove("active"); btn30.classList.add("active"); // default 30 Hari (sesuai desain)
      const totalValue = MugenUI.el("span", { class: "gp-total-value" }, "Rp 0");
      const totalLabel = MugenUI.el("span", { class: "gp-total-label" }, "");
      section.appendChild(MugenUI.el("div", { class: "gp-head" }, [
        MugenUI.el("div", { class: "gp-head-kiri" }, [
          titleRow(MugenIcons.rekap, "Pendapatan Harian", "purple"),
          MugenUI.el("div", { class: "gp-total-row" }, [MugenUI.el("span", { class: "gp-total-prefix" }, "Total:"), totalValue, totalLabel]),
        ]),
        MugenUI.el("div", { class: "gp-filter" }, [btn7, btn30]),
      ]));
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
        const W = 640, H = 250, padL = 96, padR = 12, padT = 18, padB = 30;
        const innerW = W - padL - padR, innerH = H - padT - padB;
        const rawMax = Math.max(...data.map((d) => d.nilai), 0);
        const stepGp = niceRoundUpGp(Math.max(rawMax / 6, 100000)); // minimal skala Rp 600.000 supaya data kosong tidak berlabel "Rp 1..Rp 6"
        const maxVal = stepGp * 6;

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
          .map((p, i) => `<circle class="gp-dot" style="animation-delay:${1 + i * 0.03}s" cx="${p.x}" cy="${p.y}" r="3.2" fill="#ffffff" stroke="#6D28D9" stroke-width="2"></circle>`)
          .join("");

        // REDESIGN (ikuti gambar referensi, PERMINTAAN Owner -- "Tampilkan
        // sumbu ... dan nominal"): 4 garis bantu horizontal + label nominal
        // di sumbu kiri (0, 1/3, 2/3, puncak) -- SEBELUMNYA tidak ada skala
        // nominal sama sekali, hanya label tanggal di sumbu bawah.
        const JUMLAH_TICK_GP = 7;
        let gridLines = "", yLabels = "";
        for (let i = 0; i < JUMLAH_TICK_GP; i++) {
          const frac = i / (JUMLAH_TICK_GP - 1);
          const yTick = padT + innerH - frac * innerH;
          gridLines += `<line class="gp-grid-line" x1="${padL}" y1="${yTick}" x2="${W - padR}" y2="${yTick}"></line>`;
          yLabels += `<text class="gp-y-label" x="${padL - 6}" y="${yTick + 3}" text-anchor="end">Rp ${Math.round(maxVal * frac).toLocaleString("id-ID")}</text>`;
        }

        const wrap = MugenUI.el("div", { class: "gp-chart-wrap" });
        wrap.innerHTML = `
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="gp-svg">
            <defs>
              <linearGradient id="gpAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#8B5CF6" stop-opacity="0.34" />
                <stop offset="60%" stop-color="#A78BFA" stop-opacity="0.14" />
                <stop offset="100%" stop-color="#C4B5FD" stop-opacity="0.02" />
              </linearGradient>
              <linearGradient id="gpLineGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#6D28D9" />
                <stop offset="100%" stop-color="#7C3AED" />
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

      muatGp(30);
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

        // RESTYLE (PERMINTAAN Owner, tampilan saja): grid kartu -- Nilai Service +
        // Jumlah Service (kiri atas), Ringkasan Keuangan (kanan atas),
        // Pendapatan Harian (kiri bawah), Service Terpopuler (kanan bawah).
        const grid = MugenUI.el("div", { class: "dof-grid" });
        body.appendChild(grid);

        // ================= NILAI SERVICE (hero) =================
        const hero = heroNilaiService(t.nilai_service);
        if (hero) { hero.classList.add("dof-area-hero"); grid.appendChild(hero); }

        // ================= RINGKASAN KEUANGAN =====
        const baris = [
          listRow("Total Komisi Barber", t.komisi, MugenIcons.service, "purple"),
          listRow("Total Tips", t.tips, MugenIcons.hadiah, "purple"),
          listRow("Uang Harian", t.uang_harian, MugenIcons.wallet, "purple"),
          listRow("Pengeluaran Toko", data.total_pengeluaran, MugenIcons.minusLingkaran, "purple", { negatif: true }),
          listRow("Penjualan Produk", data.penjualan_produk, MugenIcons.produk, "purple"),
          listRow("Laba Kotor Toko", data.laba_kotor, MugenIcons.rekap, "purple", { sorot: true }),
        ].filter((el) => el !== null);

        if (!hero && baris.length === 0) {
          body.appendChild(MugenUI.el("div", { class: "card" },
            "Belum ada kartu Dashboard yang diizinkan untuk akun Admin ini. Hubungi Owner untuk mengatur hak akses lewat Setting > Hak Akses Admin."));
        } else if (baris.length) {
          grid.appendChild(MugenUI.el("div", { class: "card dof-ringkasan dof-area-ringkasan" }, [
            MugenUI.el("h2", { class: "dof-kartu-judul" }, "Ringkasan Keuangan"),
            MugenUI.el("div", { class: "dof-list" }, baris),
          ]));
        }

        // ================= GRAFIK PENDAPATAN HARIAN =================
        // REVISI (PERMINTAAN Owner: Dashboard Admin disamakan dengan Owner):
        // Admin kini melihat tata letak yang sama. Grafik tampil untuk Admin
        // yang diizinkan Owner (izin_dashboard_nilai_service ->
        // data.grafik_diizinkan), panel Jumlah Service + Service Terpopuler
        // untuk yang punya izin_dashboard_jumlah_service
        // (data.jumlah_service_diizinkan). Owner selalu melihat semuanya.
        // Smooth area chart ungu, filter 7/30 Hari, tooltip, animasi reveal;
        // data NYATA dari GET /api/dashboard/owner/pendapatan-harian.
        if (isOwner || data.grafik_diizinkan) {
          grid.appendChild(MugenUI.el("div", { class: "card dof-grafik dof-area-grafik" }, renderGrafikPendapatan()));
        }
        if (!isOwner && !data.jumlah_service_diizinkan) return;

        // ================= JUMLAH SERVICE (panel ungu) =================
        // Dropdown barber ada DUA (panel ungu + kartu Service Terpopuler,
        // sesuai desain) tetapi SATU state: mengganti salah satu menyamakan
        // yang lain, lalu rincian dirender ulang (fungsi filter tidak berubah).
        function buatSelectBarber() {
          const sel = MugenUI.el("select", {});
          sel.appendChild(MugenUI.el("option", { value: "" }, "Semua Barber"));
          for (const r of data.per_barber) {
            sel.appendChild(MugenUI.el("option", { value: String(r.barber.id) }, r.barber.nama));
          }
          return sel;
        }
        const selBarberFilter = buatSelectBarber();
        const selBarberFilter2 = buatSelectBarber();

        const jumlahServiceValue = MugenUI.el("div", { class: "dof-js-angka" }, "0");
        grid.appendChild(MugenUI.el("div", { class: "dof-js-panel dof-area-js" }, [
          MugenUI.el("div", { class: "dof-js-kiri" }, [
            MugenUI.el("div", { class: "dof-js-judul" }, [
              MugenUI.el("span", { class: "dof-js-ikon", html: MugenIcons.service }),
              "Jumlah Service",
            ]),
            MugenUI.el("div", { class: "dof-js-select" }, MugenUI.selectIcon(MugenIcons.karyawan, selBarberFilter)),
          ]),
          MugenUI.el("span", { class: "dof-js-sekat" }),
          MugenUI.el("div", { class: "dof-js-kanan" }, [
            jumlahServiceValue,
            MugenUI.el("div", { class: "dof-js-satuan" }, "Service"),
          ]),
        ]));

        // ================= SERVICE TERPOPULER =================
        const serviceCard = MugenUI.el("div", { class: "card dof-populer dof-area-populer" });
        serviceCard.appendChild(MugenUI.el("div", { class: "dof-card-head" }, [
          titleRow(MugenIcons.layers, "Service Terpopuler", "purple"),
          MugenUI.el("div", { class: "dof-populer-select" }, MugenUI.selectIcon(MugenIcons.karyawan, selBarberFilter2)),
        ]));

        const serviceBox = MugenUI.el("div", { class: "sp-wrap" });
        serviceCard.appendChild(serviceBox);
        grid.appendChild(serviceCard);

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

          const list = MugenUI.el("div", { class: "dof-pop-list" });
          terurut.forEach((s, i) => {
            const persen = Math.max((s.jumlah / maxJumlah) * 100, 3);
            list.appendChild(MugenUI.el("div", { class: "dof-pop-row" }, [
              MugenUI.el("span", { class: "dof-pop-no" }, String(i + 1)),
              MugenUI.el("span", { class: "dof-pop-nama" }, s.nama_service),
              MugenUI.el("div", { class: "dof-pop-track" }, [
                MugenUI.el("div", { class: "dof-pop-fill", style: `width:${persen}%;` }),
              ]),
              MugenUI.el("span", { class: "dof-pop-jumlah" }, `${s.jumlah} Service`),
            ]));
          });
          serviceBox.appendChild(list);
        }
        selBarberFilter.addEventListener("change", () => { selBarberFilter2.value = selBarberFilter.value; renderRincianService(); });
        selBarberFilter2.addEventListener("change", () => { selBarberFilter.value = selBarberFilter2.value; renderRincianService(); });
        renderRincianService();
        // PERMINTAAN Owner: tabel "Per Barber" DIHAPUS PERMANEN dari sini;
        // `data.per_barber` TETAP dikirim backend & dipakai di atas (dropdown
        // filter + rincian service per barber dan ringkasan toko).
    }

    // REVISI UI/UX Premium (Contextual Loading): tanpa overlay layar penuh
    // -- skeleton di dalam body sendiri (lihat load() di atas) sudah jadi
    // feedback yang cukup, ganti bulan/tahun terasa instan.
    // (pemilihan periode ditangani terapkanPeriode() di filter pil di atas -- satu load() per pilihan)
    // bisaDariCache: true HANYA di pemuatan AWAL ini -- ganti bulan/tahun
    // manual oleh user (terapkanPeriode() di atas) SELALU fetch ulang.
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
