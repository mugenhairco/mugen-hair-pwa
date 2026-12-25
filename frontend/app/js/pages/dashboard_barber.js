// pages/dashboard_barber.js — HANYA menampilkan data barber yang login
// sendiri. Backend (routers/dashboard.py) yang memastikan ini, bukan
// frontend — jadi meskipun frontend dimodifikasi, seorang Barber tetap
// tidak bisa melihat data barber lain.

const PageDashboardBarber = (() => {
  // PERMINTAAN OWNER: lihat catatan lengkap pola yang sama persis di
  // pages/dashboard_owner.js (_cacheTerakhir/_ambilDariCache) -- in-memory,
  // modul-level supaya bertahan lintas navigasi menu, direset tiap reload app.
  let _cacheTerakhir = null; // { userId, urlA, urlB, urlC, data: [r, rekapRows, rSebelum] } | null

  function _ambilDariCache(userId, urlA, urlB, urlC) {
    if (!_cacheTerakhir) return null;
    if (_cacheTerakhir.userId !== userId || _cacheTerakhir.urlA !== urlA
      || _cacheTerakhir.urlB !== urlB || _cacheTerakhir.urlC !== urlC) return null;
    return _cacheTerakhir.data;
  }

  // FITUR "Dashboard tidak perlu refresh semua, cukup data yang berubah
  // saja" (PERMINTAAN Owner) -- lihat catatan lengkap pola yang sama persis
  // di dashboard_owner.js::refreshDiamDiam(). Tiga url (dashboard bulan ini +
  // rekap transaksi + dashboard bulan lalu, untuk badge tren "Jumlah
  // Service") disegarkan bersamaan, sama seperti load() di bawah.
  async function refreshDiamDiam() {
    if (!_cacheTerakhir) return;
    const { userId, urlA, urlB, urlC } = _cacheTerakhir;
    try {
      const [r, rekapRows, rSebelum] = await Promise.all([MugenApi.get(urlA), MugenApi.get(urlB), MugenApi.get(urlC)]);
      if (r.__offline || rekapRows.__offline) return;
      _cacheTerakhir = { userId, urlA, urlB, urlC, data: [r, rekapRows, rSebelum] };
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
  function cardJumlahServiceTrend(rincian, rSebelum, warna) {
    const total = (rincian || []).reduce((jumlah, item) => jumlah + item.jumlah, 0);
    let persen = null;
    if (rSebelum && !rSebelum.__error && !rSebelum.__offline) {
      const totalSebelum = (rSebelum.rincian_service || []).reduce((jumlah, item) => jumlah + item.jumlah, 0);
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

  // Judul section di luar kartu (mis. "Rekap Transaksi Bulanan") -- ikon
  // chip + teks tebal, menggantikan <h2> polos (default browser) yang
  // dipakai sebelumnya supaya konsisten ukurannya dengan redesain ini.
  function sectionHead(icon, title) {
    return MugenUI.el("div", { class: "db-section-head" }, [
      MugenUI.el("span", { class: "db-icon-sm icon-chip--purple2", html: icon }),
      MugenUI.el("h2", {}, title),
    ]);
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

  // Satu baris ringkas "Rekap Transaksi Bulanan" (dipakai BAIK preview 3
  // baris teratas MAUPUN seluruh baris setelah "Lihat Selengkapnya" dibuka,
  // lihat rekapTransaksiSection() di bawah -- PERMINTAAN Owner: baris yang
  // terbuka harus SAMA PERSIS gayanya dengan 3 baris di atasnya, bukan
  // tabel kolom yang beda). TANGGAL (hari+bulan singkat) kiri, nama
  // service+jumlah tengah, tiga nilai (Uang Harian/Komisi/Total) kanan.
  function txPreviewRow(row) {
    const [, m, d] = row.tanggal.split("-");
    const total = (row.uang_harian || 0) + row.pendapatan;
    return MugenUI.el("div", { class: "db-tx-row" }, [
      MugenUI.el("div", { class: "db-tx-date" }, [
        MugenUI.el("div", { class: "db-tx-date-day" }, d),
        MugenUI.el("div", { class: "db-tx-date-month" }, MugenUI.namaBulan(Number(m)).slice(0, 3)),
      ]),
      MugenUI.el("div", { class: "db-tx-mid" }, [
        MugenUI.el("div", { class: "db-tx-mid-service" }, MugenUI.serviceCell(row.daftar_service)),
        MugenUI.el("div", { class: "db-tx-mid-sub" }, `${row.jumlah_service} service`),
      ]),
      MugenUI.el("div", { class: "db-tx-values" }, [
        MugenUI.el("div", { class: "db-tx-value" }, [
          MugenUI.el("div", { class: "db-tx-value-label" }, "Uang Harian"),
          MugenUI.el("div", { class: "db-tx-value-amount" }, MugenUI.formatRupiah(row.uang_harian)),
        ]),
        MugenUI.el("div", { class: "db-tx-value" }, [
          MugenUI.el("div", { class: "db-tx-value-label" }, "Komisi"),
          MugenUI.el("div", { class: "db-tx-value-amount" }, MugenUI.formatRupiah(row.pendapatan)),
        ]),
        MugenUI.el("div", { class: "db-tx-value" }, [
          MugenUI.el("div", { class: "db-tx-value-label" }, "Total"),
          MugenUI.el("div", { class: "db-tx-value-amount db-tx-value-amount--total" }, MugenUI.formatRupiah(total)),
        ]),
      ]),
    ]);
  }

  // Rekap Transaksi Bulanan (khusus halaman ini, akun Barber sendiri) --
  // REDESAIN (PERMINTAAN Owner, "satu layar"): SEBELUMNYA tabel penuh
  // langsung terbuka (semua baris) -- SEKARANG preview 3 baris teratas +
  // tombol "Lihat Selengkapnya" yang menampilkan SISA baris (ke-4 dst)
  // dengan gaya baris YANG SAMA (txPreviewRow(), PERMINTAAN Owner: "data
  // yang ditampilkan barisnya harus sama kaya 3 diatasnya" -- bukan tabel
  // kolom penuh yang beda gaya seperti draf awal). Backend sudah otomatis
  // membatasi hasil ke barber yang sedang login (lihat
  // routers/rekap.py::rekap_transaksi()).
  function rekapTransaksiSection(rows) {
    const transaksiRows = rows.filter((r) => r.tipe === "transaksi");
    const card = MugenUI.el("div", { class: "card" });
    if (transaksiRows.length === 0) {
      card.appendChild(MugenUI.emptyState("Belum ada transaksi bulan ini."));
      return card;
    }
    card.appendChild(MugenUI.el("div", {}, transaksiRows.slice(0, 3).map(txPreviewRow)));
    if (transaksiRows.length > 3) {
      let terbuka = false;
      const labelTutup = "Sembunyikan";
      const labelBuka = `Lihat Selengkapnya (${transaksiRows.length - 3} lagi)`;
      const labelSpan = MugenUI.el("span", {}, labelBuka);
      const sisaWrap = MugenUI.el("div", {
        style: "display:none;margin-top:4px;",
      }, transaksiRows.slice(3).map(txPreviewRow));
      const tombol = MugenUI.el("button", { type: "button", class: "db-tx-expand" }, [
        labelSpan,
        MugenUI.el("span", { class: "db-tx-expand-chevron" }, "⌄"),
      ]);
      tombol.addEventListener("click", () => {
        terbuka = !terbuka;
        tombol.classList.toggle("db-tx-expand--open", terbuka);
        sisaWrap.style.display = terbuka ? "" : "none";
        labelSpan.textContent = terbuka ? labelTutup : labelBuka;
      });
      card.appendChild(tombol);
      card.appendChild(sisaWrap);
    }
    return card;
  }

  // Kartu ringkasan Kasbon/Reimburse (PERMINTAAN Owner, contoh foto baru):
  // SEBELUMNYA tabel penuh per baris -- SEKARANG kartu ringkas (jumlah
  // baris + total) yang mengarahkan ke halaman Kasbon/Reimburse (menu
  // "Karyawan", sudah ada & bisa diakses akun Barber) untuk rinciannya,
  // sama seperti baris menu lain yang bertanda "›". Data (jumlah & total)
  // TETAP dari rows yang SAMA (/api/rekap/transaksi bulan ini) -- hanya
  // ditampilkan sebagai ringkasan, tidak ada sumber data baru.
  function kartuRingkasanLink(title, icon, rowsTipe, hash) {
    const total = rowsTipe.reduce((jumlah, r) => jumlah + Math.abs(r.pendapatan), 0);
    const card = MugenUI.el("div", {
      class: "card db-link-card", role: "button", tabindex: "0",
    }, [
      MugenUI.el("div", { class: "db-link-card-head" }, [
        MugenUI.el("div", { class: "db-link-card-title" }, [
          MugenUI.el("span", { class: "db-icon-sm icon-chip--purple2", html: icon }),
          MugenUI.el("span", {}, title),
        ]),
        MugenUI.el("div", {}, [
          MugenUI.el("span", { class: "db-link-count" }, String(rowsTipe.length)),
          MugenUI.el("span", { class: "db-link-chevron" }, "›"),
        ]),
      ]),
      MugenUI.el("div", {}, [
        MugenUI.el("div", { class: "db-link-total-label" }, "Total"),
        MugenUI.el("div", { class: "db-link-total-value" }, MugenUI.formatRupiah(total)),
      ]),
    ]);
    const buka = () => { location.hash = hash; };
    card.addEventListener("click", buka);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); buka(); }
    });
    return card;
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
    const header = MugenUI.el("div", { style: "display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;" });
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
      MugenUI.selectIcon(MugenIcons.calendar, selBulan),
      MugenUI.selectIcon(MugenIcons.calendar, selTahun),
    ]));
    root.appendChild(header);

    const body = MugenUI.el("div");
    root.appendChild(body);

    async function load(opts = {}) {
      const urlA = `/api/dashboard/barber?tahun=${tahun}&bulan=${bulan}`;
      const urlB = `/api/rekap/transaksi?tahun=${tahun}&bulan=${bulan}`;
      // Bulan SEBELUMNYA -- murni untuk badge tren "Jumlah Service" (lihat
      // cardJumlahServiceTrend() di atas), endpoint yang dipanggil SAMA
      // PERSIS dengan urlA, tidak ada endpoint/skema baru.
      let bulanSebelum = bulan - 1, tahunSebelum = tahun;
      if (bulanSebelum < 1) { bulanSebelum = 12; tahunSebelum = tahun - 1; }
      const urlC = `/api/dashboard/barber?tahun=${tahunSebelum}&bulan=${bulanSebelum}`;

      // PERMINTAAN OWNER: lihat catatan lengkap di dashboard_owner.js --
      // Dashboard dibuka lagi tanpa ada simpan/edit/hapus apa pun sejak
      // terakhir kali berhasil dimuat = tampilkan ulang hasil terakhir
      // instan, tanpa fetch/skeleton. Hanya untuk pemuatan AWAL.
      if (opts.bisaDariCache && !MugenState.dashboardPerluRefresh()) {
        const cached = _ambilDariCache(MugenState.getUser().id, urlA, urlB, urlC);
        if (cached) {
          renderDenganData(cached[0], cached[1], cached[2]);
          return;
        }
      }

      const urutanSaya = ++urutanTerkini;
      // REVISI UI/UX (PERMINTAAN Owner, "kalau banyak kartu yang perlu
      // loading, cukup tampilkan 1 saja"): SEMULA 3 skeleton kartu
      // terpisah -- SEKARANG satu loadingRing() tunggal di tengah body,
      // mewakili fetch Promise.all() di bawah (satu putaran loading,
      // bukan N ring independen).
      body.innerHTML = "";
      body.appendChild(MugenUI.el("div", { style: "display:flex;justify-content:center;padding:48px 0;" },
        MugenUI.loadingRing(80).el));
      try {
        // rSebelum (bulan lalu, murni utk badge tren) SENGAJA tidak boleh
        // membuat seluruh Dashboard gagal kalau dia error (mis. belum ada
        // data sama sekali di bulan sebelumnya) -- ditangkap sendiri,
        // ditandai __error supaya cardJumlahServiceTrend() tahu harus
        // menyembunyikan badge, bukan ikut melempar ke catch luar.
        const [r, rekapRows, rSebelum] = await Promise.all([
          MugenApi.get(urlA, { useCache: true }),
          MugenApi.get(urlB, { useCache: true }),
          MugenApi.get(urlC, { useCache: true }).catch(() => ({ __error: true })),
        ]);
        if (urutanSaya !== urutanTerkini) return; // respons basi, biarkan panggilan terbaru yang merender
        if (!r.__offline && !rekapRows.__offline) {
          _cacheTerakhir = { userId: MugenState.getUser().id, urlA, urlB, urlC, data: [r, rekapRows, rSebelum] };
          MugenState.tandaiDashboardBersih();
        }
        renderDenganData(r, rekapRows, rSebelum);
      } catch (e) {
        if (urutanSaya !== urutanTerkini) return; // respons basi, jangan timpa hasil yang lebih baru
        body.innerHTML = "";
        body.appendChild(MugenUI.el("div", { class: "card" }, MugenUI.errorState(e.message)));
      }
    }

    function renderDenganData(r, rekapRows, rSebelum) {
        body.innerHTML = "";
        if (r.__offline) body.appendChild(MugenUI.offlineBanner(r.__cachedAt));

        // REVISI: kartu "Bonus Kehadiran" dihapus total (fitur dihapus).
        body.appendChild(MugenUI.el("div", { class: "db-stat-grid" }, [
          statCard("Total Pendapatan", r.total_pendapatan, MugenIcons.labaKotor, "blue"),
          statCard("Komisi", r.komisi, MugenIcons.komisi, "green"),
          statCard("Tips", r.tips, MugenIcons.tips, "orange"),
          statCard("Uang Harian", r.uang_harian, MugenIcons.uangHarian, "purple"),
        ]));
        body.appendChild(cardJumlahServiceTrend(r.rincian_service, rSebelum, "blue"));

        body.appendChild(progressTargetCard(r));

        const totalServiceBulan = (r.rincian_service || []).reduce((j, it) => j + it.jumlah, 0);
        body.appendChild(MugenUI.accordionCard({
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
              r.rincian_service,
            ),
          ]),
        }));

        const rows = Array.isArray(rekapRows) ? rekapRows : [];
        if (rekapRows.__offline) body.appendChild(MugenUI.offlineBanner(rekapRows.__cachedAt));

        body.appendChild(sectionHead(MugenIcons.inputData, "Rekap Transaksi Bulanan"));
        body.appendChild(rekapTransaksiSection(rows));

        const kasbonRows = rows.filter((r2) => r2.tipe === "kasbon");
        const reimburseRows = rows.filter((r2) => r2.tipe === "reimburse");
        if (kasbonRows.length > 0 || reimburseRows.length > 0) {
          const grid = MugenUI.el("div", { class: "db-link-grid", style: "margin-top:14px;" });
          if (kasbonRows.length > 0) grid.appendChild(kartuRingkasanLink("Kasbon", MugenIcons.wallet, kasbonRows, "#/karyawan/kasbon"));
          if (reimburseRows.length > 0) grid.appendChild(kartuRingkasanLink("Reimburse", MugenIcons.billing, reimburseRows, "#/karyawan/reimburse"));
          body.appendChild(grid);
        }
    }

    // REVISI UI/UX Premium (Contextual Loading): tanpa overlay layar penuh
    // -- skeleton di body sendiri (lihat load() di atas) sudah cukup.
    selBulan.addEventListener("change", () => { bulan = Number(selBulan.value); load(); });
    selTahun.addEventListener("change", () => { tahun = Number(selTahun.value); load(); });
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
