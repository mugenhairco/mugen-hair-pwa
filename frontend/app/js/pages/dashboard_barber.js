// pages/dashboard_barber.js — HANYA menampilkan data barber yang login
// sendiri. Backend (routers/dashboard.py) yang memastikan ini, bukan
// frontend — jadi meskipun frontend dimodifikasi, seorang Barber tetap
// tidak bisa melihat data barber lain.

const PageDashboardBarber = (() => {
  // PERMINTAAN OWNER: lihat catatan lengkap pola yang sama persis di
  // pages/dashboard_owner.js (_cacheTerakhir/_ambilDariCache) -- in-memory,
  // modul-level supaya bertahan lintas navigasi menu, direset tiap reload app.
  let _cacheTerakhir = null; // { userId, urlA, urlC, data: { r, rSebelum } } | null

  function _ambilDariCache(userId, urlA, urlC) {
    if (!_cacheTerakhir) return null;
    if (_cacheTerakhir.userId !== userId || _cacheTerakhir.urlA !== urlA
      || _cacheTerakhir.urlC !== urlC) return null;
    return _cacheTerakhir.data;
  }

  // FITUR "Dashboard tidak perlu refresh semua, cukup data yang berubah
  // saja" (PERMINTAAN Owner) -- lihat catatan lengkap pola yang sama persis
  // di dashboard_owner.js::refreshDiamDiam(). Dua url (dashboard bulan ini +
  // jumlah service bulan lalu, untuk badge tren "Jumlah Service") disegarkan
  // bersamaan, sama seperti load() di bawah. (Kasbon/Reimburse SUDAH
  // DIHAPUS dari Dashboard Barber -- tidak ada lagi fetch /api/rekap/transaksi.)
  async function refreshDiamDiam() {
    if (!_cacheTerakhir) return;
    const { userId, urlA, urlC } = _cacheTerakhir;
    try {
      const [r, rSebelum] = await Promise.all([
        MugenApi.get(urlA),
        MugenApi.get(urlC).catch(() => ({ __error: true })),
      ]);
      if (r.__offline) return;
      _cacheTerakhir = { userId, urlA, urlC, data: { r, rSebelum } };
      MugenState.tandaiDashboardBersih();
    } catch (e) {
      // best-effort -- diam saja, Dashboard tetap benar begitu dibuka manual.
    }
  }

  // REDESAIN UI/UX (PERMINTAAN Owner, contoh foto baru): kartu statistik
  // jadi baris ikon(bundar, kiri)+teks(label+angka, kanan) -- bukan lagi
  // ikon-di-atas-angka seperti sebelumnya. Warna kartu TETAP per kategori
  // ("blue"/"green"/"orange"/"purple", reuse ".card--xxx"/".icon-chip--xxx2"
  // yang SUDAH ADA apa adanya, cuma dikomposisi dengan class layout baru
  // ".db-stat-card"/".db-stat-icon" -- lihat style.css).
  function statCard(label, value, icon, warna) {
    return MugenUI.el("div", { class: "card card--" + warna + " db-stat-card" }, [
      MugenUI.el("span", { class: "db-stat-icon icon-chip--" + warna + "2", html: icon }),
      MugenUI.el("div", { class: "db-stat-text" }, [
        MugenUI.el("div", { class: "db-stat-label" }, label),
        MugenUI.el("div", { class: "db-stat-value" }, MugenUI.formatRupiah(value)),
      ]),
    ]);
  }

  // Kartu "Jumlah Service" lebar (1 baris penuh di grid, lihat
  // panggilannya di bawah) -- total KESELURUHAN service milik barber ini
  // sendiri bulan berjalan, PLUS badge tren dibanding bulan lalu (dihitung
  // dari data ASLI, bukan contoh): panggil ULANG endpoint dashboard yang
  // SUDAH ADA untuk bulan sebelumnya (lihat load() di bawah, `rSebelum`),
  // tidak ada endpoint/skema baru. Kalau data bulan lalu gagal dimuat atau
  // totalnya 0 (tidak ada pembanding yang masuk akal), badge disembunyikan
  // sama sekali -- tidak menampilkan persentase yang menyesatkan.
  // `total` = angka jumlah service bulan ini (bukan lagi daftar rincian) --
  // supaya kartu ini bisa tampil DULUAN begitu endpoint ringan
  // /barber/jumlah-service selesai, tanpa menunggu ringkasan penuh.
  function cardJumlahServiceTrend(total, rSebelum, warna) {
    let persen = null;
    if (rSebelum && !rSebelum.__error && !rSebelum.__offline) {
      const totalSebelum = rSebelum.jumlah_service_bulan || 0;
      if (totalSebelum > 0) persen = Math.round(((total - totalSebelum) / totalSebelum) * 100);
    }
    const turun = persen !== null && persen < 0;

    const main = MugenUI.el("div", { class: "db-trend-main" }, [
      MugenUI.el("span", { class: "db-stat-icon icon-chip--" + warna + "2", html: MugenIcons.service }),
      MugenUI.el("div", { class: "db-stat-text" }, [
        MugenUI.el("div", { class: "db-stat-label" }, "Jumlah Service"),
        MugenUI.el("div", { class: "db-stat-value" }, `${total} service`),
      ]),
    ]);
    const row = MugenUI.el("div", { class: "db-trend-row" }, [main]);

    if (persen !== null) {
      main.style.flex = "1 1 auto";
      row.appendChild(MugenUI.el("div", { class: "db-trend-divider" }));
      row.appendChild(MugenUI.el("div", { class: "db-trend-side" }, [
        MugenUI.el("div", { class: "db-trend-badge" + (turun ? " db-trend-badge--down" : "") }, [
          MugenUI.el("span", { style: turun ? "display:inline-flex;transform:scaleY(-1);" : "display:inline-flex;", html: MugenIcons.trendingUp }),
          `${turun ? "" : "+"}${persen}%`,
        ]),
        MugenUI.el("div", { class: "db-trend-sub" }, "dibanding bulan lalu"),
      ]));
    }

    const card = MugenUI.el("div", { class: "card card--" + warna + " db-trend-card" }, row);
    if (persen !== null) {
      card.appendChild(MugenUI.el("div", {
        class: "db-trend-wave",
        html: '<svg viewBox="0 0 80 30" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2 22 Q14 6 26 18 T50 12 T78 4" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
      }));
    }
    return card;
  }

  // REVISI: Target Bonus Service sekarang bertingkat (banyak tier, diatur
  // lewat Setting) -- progress ditampilkan menuju tier berikutnya yang
  // belum tercapai, lewat progress bar visual (PERMINTAAN Owner, contoh
  // foto baru) menggantikan baris teks naratif yang sebelumnya dipakai di
  // sini. Semua angka (jumlah_service/target/bonus/progress_target) berasal
  // dari `r.bonus_customer_detail`/`r.progress_target` yang SUDAH dihitung
  // backend (database.py::_hitung_bonus_customer_inti()) -- TIDAK ada
  // perhitungan baru di sini, murni tampilan ulang data yang sama.
  function progressTargetCard(r) {
    const bd = r.bonus_customer_detail;

    if (!bd.tiers.length) {
      return MugenUI.el("div", { class: "card" }, [
        MugenUI.el("div", { class: "db-progress-head-left" }, [
          MugenUI.el("span", { class: "db-icon-sm icon-chip--purple2", html: MugenIcons.bonusCustomer }),
          MugenUI.el("h2", { style: "margin:0;" }, "Progress Target Service"),
        ]),
        MugenUI.el("div", { style: "margin-top:12px;color:var(--text-dim);font-size:13px;" },
          "Belum ada target bonus diatur oleh Owner."),
      ]);
    }

    // Nomor tier (1-based) murni untuk LABEL tampilan ("Tier 2 Tercapai")
    // -- dicari dari posisi target di `bd.tiers` (sudah terurut naik dari
    // backend, target dijamin unik -- lihat set_bonus_customer_tiers()),
    // bukan field baru dari backend.
    const tierIdx = (target) => bd.tiers.findIndex((t) => t.target === target) + 1;
    const maxed = !bd.tier_berikutnya;
    const pct = Math.max(0, Math.min(100, r.progress_target));

    const head = MugenUI.el("div", { class: "db-progress-head" }, [
      MugenUI.el("div", { class: "db-progress-head-left" }, [
        MugenUI.el("span", { class: "db-icon-sm icon-chip--purple2", html: MugenIcons.bonusCustomer }),
        MugenUI.el("h2", { style: "margin:0;" }, "Progress Target Service"),
      ]),
    ]);
    if (bd.tier_tercapai) {
      head.appendChild(MugenUI.el("div", { class: "db-progress-pill" }, [
        MugenUI.el("span", { html: MugenIcons.checkCircle }),
        `Tier ${tierIdx(bd.tier_tercapai.target)} Tercapai`,
      ]));
    }

    const children = [
      head,
      MugenUI.el("div", { class: "db-progress-numbers" }, [
        MugenUI.el("div", { class: "db-progress-numbers-main" }, `${bd.jumlah_service} / ${bd.target} service`),
        MugenUI.el("div", { class: "db-progress-numbers-pct" }, `${pct}%`),
      ]),
      MugenUI.el("div", { class: "db-progress-track" }, [
        MugenUI.el("div", { class: "db-progress-fill", style: `width:${pct}%;` }),
      ]),
    ];

    if (!maxed) {
      children.push(MugenUI.el("div", { class: "db-progress-divider" }));
      children.push(MugenUI.el("div", { class: "db-progress-footer" }, [
        MugenUI.el("div", { class: "db-progress-footer-item" }, [
          MugenUI.el("span", { class: "db-icon-sm icon-chip--purple2", html: MugenIcons.target }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "db-progress-footer-label" }, "Target berikutnya"),
            MugenUI.el("div", { class: "db-progress-footer-value" },
              `${bd.tier_berikutnya.target} service (Tier ${tierIdx(bd.tier_berikutnya.target)})`),
          ]),
        ]),
        MugenUI.el("div", { class: "db-progress-footer-item" }, [
          MugenUI.el("span", { class: "db-icon-sm icon-chip--purple2", html: MugenIcons.tips }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "db-progress-footer-label" }, "Bonus berikutnya"),
            MugenUI.el("div", { class: "db-progress-footer-value" }, MugenUI.formatRupiah(bd.tier_berikutnya.bonus)),
          ]),
        ]),
      ]));
    } else if (bd.tier_tercapai) {
      children.push(MugenUI.el("div", { style: "margin-top:12px;color:var(--text-dim);font-size:13px;" },
        "Sudah mencapai tier tertinggi bulan ini."));
    }

    return MugenUI.el("div", { class: "card" }, children);
  }

  // BUGFIX (audit, race condition): lihat catatan lengkap di
  // pages/dashboard_owner.js (pola sama persis) -- membalik bulan/tahun
  // dengan cepat bisa membuat dua fetch tumpang tindih selesai TIDAK
  // berurutan, data bulan yang lebih lama bisa menimpa bulan yang lebih baru.
  let urutanTerkini = 0;

  function render(root) {
    const today = new Date();
    let tahun = today.getFullYear();
    let bulan = today.getMonth() + 1;

    root.innerHTML = "";
    const header = MugenUI.el("div", { style: "display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:10px;" });
    const headerLeft = MugenUI.el("div", {});
    headerLeft.appendChild(MugenUI.pageTitle("Dashboard Barber", MugenIcons.dashboard));
    headerLeft.appendChild(MugenUI.el("div", { class: "db-subtitle" }, "Ringkasan performa dan pendapatan kamu"));
    header.appendChild(headerLeft);

    const selBulan = MugenUI.el("select");
    for (let m = 1; m <= 12; m++) selBulan.appendChild(MugenUI.el("option", { value: String(m) }, MugenUI.namaBulan(m)));
    selBulan.value = String(bulan);
    const selTahun = MugenUI.el("select");
    for (let y = today.getFullYear() - 2; y <= today.getFullYear() + 1; y++) selTahun.appendChild(MugenUI.el("option", { value: String(y) }, String(y)));
    selTahun.value = String(tahun);
    header.appendChild(MugenUI.el("div", { class: "row", style: "flex:none;" }, [
      MugenUI.pilPeriode(selBulan, selTahun),
    ]));
    root.appendChild(header);

    const body = MugenUI.el("div");
    root.appendChild(body);

    // RENDER BERTAHAP (PERMINTAAN Owner: "data yang sudah siap tampilkan
    // duluan, dari atas ke bawah muncul satu-satu, tidak perlu menunggu
    // semua selesai"). Body dibagi jadi "slot" berurutan tetap; tiap slot
    // diisi begitu datanya siap. Satu loadingRing() tunggal di dasar body
    // (bukan banyak skeleton) hilang begitu ringkasan penuh selesai.
    function buatSlot() {
      const slot = {
        banner: MugenUI.el("div"),
        stat: MugenUI.el("div"),
        trend: MugenUI.el("div"),
        progress: MugenUI.el("div"),
        service: MugenUI.el("div"),
        ring: MugenUI.el("div"),
      };
      body.innerHTML = "";
      [slot.banner, slot.stat, slot.trend, slot.progress, slot.service, slot.ring].forEach((el) => body.appendChild(el));
      return slot;
    }

    function ringDi(slot) {
      slot.ring.innerHTML = "";
      slot.ring.appendChild(MugenUI.el("div", { style: "display:flex;justify-content:center;padding:32px 0;" },
        MugenUI.loadingRing(64).el));
    }

    function isiTrend(slot, total, rSebelum) {
      slot.trend.innerHTML = "";
      slot.trend.appendChild(cardJumlahServiceTrend(total, rSebelum, "blue"));
    }

    // Isi slot yang bergantung pada ringkasan penuh `r` (/api/dashboard/barber).
    function isiDariRingkasan(slot, r, rSebelum) {
      slot.ring.innerHTML = "";
      slot.banner.innerHTML = "";
      if (r.__offline) slot.banner.appendChild(MugenUI.offlineBanner(r.__cachedAt));

      // REVISI: kartu "Bonus Kehadiran" dihapus total (fitur dihapus).
      slot.stat.innerHTML = "";
      slot.stat.appendChild(MugenUI.el("div", { class: "db-stat-grid" }, [
        statCard("Total Pendapatan", r.total_pendapatan, MugenIcons.labaKotor, "blue"),
        statCard("Komisi", r.komisi, MugenIcons.komisi, "green"),
        statCard("Tips", r.tips, MugenIcons.tips, "orange"),
        statCard("Uang Harian", r.uang_harian, MugenIcons.uangHarian, "purple"),
      ]));

      const rincian = r.rincian_service || [];
      const totalServiceBulan = rincian.reduce((j, it) => j + it.jumlah, 0);
      isiTrend(slot, totalServiceBulan, rSebelum);

      slot.progress.innerHTML = "";
      slot.progress.appendChild(progressTargetCard(r));

      // REVISI (PERMINTAAN Owner): "Rekap Transaksi Bulanan" dan kartu
      // Kasbon/Reimburse DIHAPUS dari Dashboard -- cukup ringkasan "satu
      // layar"; rincian transaksi lengkap ada di menu "Rekap".
      slot.service.innerHTML = "";
      slot.service.appendChild(MugenUI.accordionCard({
        header: MugenUI.el("div", { class: "db-acc-head" }, [
          MugenUI.el("span", { class: "db-icon-sm icon-chip--purple2", html: MugenIcons.rekap }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "db-acc-head-title" }, "Service Bulan Ini"),
            MugenUI.el("div", { class: "db-acc-head-sub" }, `${totalServiceBulan} service tercatat`),
          ]),
        ]),
        body: MugenUI.el("div", { class: "jk-acc-body-inner" }, [
          MugenUI.buildTable(
            [
              { key: "nama_service", label: "Service" },
              { key: "jumlah", label: "Jumlah" },
            ],
            rincian,
          ),
        ]),
      }));
    }

    async function load(opts = {}) {
      const urlA = `/api/dashboard/barber?tahun=${tahun}&bulan=${bulan}`;
      // Jumlah service bulan INI lewat endpoint ringan (1 query) -- hanya
      // supaya kartu tren bisa tampil duluan sebelum ringkasan penuh selesai.
      const urlD = `/api/dashboard/barber/jumlah-service?tahun=${tahun}&bulan=${bulan}`;
      // Bulan SEBELUMNYA -- murni untuk badge tren "Jumlah Service" (lihat
      // cardJumlahServiceTrend() di atas). OPTIMASI BEBAN SERVER: pakai
      // endpoint RINGAN khusus (/barber/jumlah-service = 1 query), bukan
      // dashboard penuh -- lihat routers/dashboard.py.
      // Respons: { tahun, bulan, jumlah_service_bulan }.
      let bulanSebelum = bulan - 1, tahunSebelum = tahun;
      if (bulanSebelum < 1) { bulanSebelum = 12; tahunSebelum = tahun - 1; }
      const urlC = `/api/dashboard/barber/jumlah-service?tahun=${tahunSebelum}&bulan=${bulanSebelum}`;

      // PERMINTAAN OWNER: lihat catatan lengkap di dashboard_owner.js --
      // Dashboard dibuka lagi tanpa ada simpan/edit/hapus apa pun sejak
      // terakhir kali berhasil dimuat = tampilkan ulang hasil terakhir
      // instan, tanpa fetch/loading. Hanya untuk pemuatan AWAL.
      if (opts.bisaDariCache && !MugenState.dashboardPerluRefresh()) {
        const cached = _ambilDariCache(MugenState.getUser().id, urlA, urlC);
        if (cached) {
          isiDariRingkasan(buatSlot(), cached.r, cached.rSebelum);
          return;
        }
      }

      const urutanSaya = ++urutanTerkini;
      const slot = buatSlot();
      ringDi(slot);

      // rSebelum (bulan lalu, murni utk badge tren) SENGAJA tidak boleh
      // membuat seluruh Dashboard gagal kalau dia error -- ditangkap
      // sendiri, ditandai __error supaya cardJumlahServiceTrend() tahu
      // harus menyembunyikan badge.
      const pSebelum = MugenApi.get(urlC, { useCache: true }).catch(() => ({ __error: true }));
      const pRingan = MugenApi.get(urlD, { useCache: true }).catch(() => null);
      const pPenuh = MugenApi.get(urlA, { useCache: true });

      // Kartu tren tampil duluan begitu angka bulan ini + bulan lalu siap
      // (dua endpoint ringan), tanpa menunggu ringkasan penuh.
      Promise.all([pRingan, pSebelum]).then(([ringan, rSebelum]) => {
        if (urutanSaya !== urutanTerkini) return;
        if (!ringan || ringan.__offline || typeof ringan.jumlah_service_bulan !== "number") return;
        if (slot.stat.firstChild) return; // ringkasan penuh sudah tampil lebih dulu -- sudah memuat kartu tren-nya
        isiTrend(slot, ringan.jumlah_service_bulan, rSebelum);
      });

      try {
        const r = await pPenuh;
        const rSebelum = await pSebelum;
        if (urutanSaya !== urutanTerkini) return; // respons basi, biarkan panggilan terbaru yang merender
        if (!r.__offline) {
          _cacheTerakhir = { userId: MugenState.getUser().id, urlA, urlC, data: { r, rSebelum } };
          MugenState.tandaiDashboardBersih();
        }
        isiDariRingkasan(slot, r, rSebelum);
      } catch (e) {
        if (urutanSaya !== urutanTerkini) return; // respons basi, jangan timpa hasil yang lebih baru
        slot.ring.innerHTML = "";
        slot.stat.innerHTML = "";
        slot.stat.appendChild(MugenUI.el("div", { class: "card" }, MugenUI.errorState(e.message)));
      }
    }

    // REVISI UI/UX Premium (Contextual Loading): tanpa overlay layar penuh
    // -- skeleton di body sendiri (lihat load() di atas) sudah cukup.
    // Pil periode memicu SATU event change untuk perubahan bulan+tahun sekaligus: baca keduanya di sini.
    selBulan.addEventListener("change", () => { bulan = Number(selBulan.value); tahun = Number(selTahun.value); load(); });
    selTahun.addEventListener("change", () => { bulan = Number(selBulan.value); tahun = Number(selTahun.value); load(); });
    // bisaDariCache: true HANYA di pemuatan AWAL -- ganti bulan/tahun manual
    // oleh user (kedua handler di atas) SELALU fetch ulang.
    load({ bisaDariCache: true });
  }

  return { render, refreshDiamDiam };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageDashboardBarber begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageDashboardBarber = PageDashboardBarber;
