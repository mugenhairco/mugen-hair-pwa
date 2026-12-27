// pages/uang_kas.js — Modul Keuangan (pengganti Transfer Kas/Bank): Uang Kas.
// Struktur mengikuti pola pages/pemasukan.js -- KHUSUS role admin/staff
// (barber tidak melihat menunya di nav.js, DAN router.js melempar barber
// keluar dari halaman ini kalau nekat buka lewat URL langsung). Backend
// (routers/uang_kas.py) juga menolak semua request dari barber lewat
// dependency require_owner_or_staff.
//
// BEDA dari Pemasukan/Pengeluaran: bukan daftar transaksi individual,
// tapi SATU Saldo Kas Awal (bisa diubah kapan pun) + ledger penyesuaian
// manual (tambah/kurang) -- Saldo Saat Ini = Saldo Kas Awal + seluruh
// penyesuaian, dihitung backend (uang_kas_db.get_saldo_kas()).

const PageUangKas = (() => {
  // PERMINTAAN OWNER: pola SAMA seperti pemasukan.js/produk.js -- simpan
  // hasil fetch TERAKHIR (Saldo Kas & Daftar Penyesuaian) di LUAR render()
  // supaya bertahan lintas navigasi menu. Kalau Uang Kas dibuka lagi TANPA
  // ada ubah Saldo Awal/tambah/edit/hapus penyesuaian apa pun sejak
  // terakhir kali BAGIAN itu berhasil dimuat (lihat
  // state.js::halamanPerluRefresh("uang_kas")) DAN filter (url) yang aktif
  // sama persis, tampilkan ulang data ini TANPA fetch/skeleton.
  let _cacheTerakhir = {}; // { [bagian]: { userId, url, data } }

  function _ambilDariCache(bagian, userId, url) {
    const c = _cacheTerakhir[bagian];
    if (!c || c.userId !== userId || c.url !== url) return null;
    return c.data;
  }

  function _simpanKeCache(bagian, userId, url, data) {
    _cacheTerakhir[bagian] = { userId, url, data };
  }

  function todayIso() {
    // BUGFIX (audit): lihat catatan lengkap di MugenUI.isoHariIniWib().
    return MugenUI.isoHariIniWib();
  }

  // "2026-12-27" -> "27 Des 2026" (restyle Uang Kas)
  function tanggalPendekKas(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-");
    const bln = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    return `${d} ${bln[Number(m) - 1]} ${y}`;
  }

  async function render(root) {
    const today = new Date();
    const UKURAN_HALAMAN = 10;

    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Uang Kas", MugenIcons.keuangan));

    // AUDIT Hak Akses Menu (permintaan Owner): "Tidak Ada Akses" -- HANYA
    // pesan kosong, tanpa saldo/form/data apa pun.
    const levelUangKas = await MugenMenuAccess.get("uang_kas");
    if (levelUangKas === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    const bolehEdit = levelUangKas === "write";

    // RESTYLE Uang Kas (PERMINTAAN Owner, tampilan saja): kartu saldo ungu
    // bergradasi + siluet gelombang di kiri, Riwayat Perubahan Kas di kanan.
    // Form penyesuaian & Atur Saldo Awal jadi modal; logika/API tidak berubah.
    root.appendChild(MugenUI.el("div", { class: "subtitle uk-sub" }, "Mengelola saldo kas toko dan pencatatan penyesuaian kas."));
    const grid = MugenUI.el("div", { class: "uk-grid" });
    root.appendChild(grid);

    // ---------------- Kolom kiri: saldo ----------------
    const heroAngka = MugenUI.el("div", { class: "uk-hero-angka" });
    heroAngka.appendChild(MugenUI.skeleton("line", { width: "180px" }));
    const badgeSaldo = MugenUI.el("span", { class: "uk-badge-saldo" }, [
      MugenUI.el("span", { class: "uk-badge-ikon", html: MugenIcons.checkCircle }), "Saldo Aktif",
    ]);
    const nilaiSaldoAwal = MugenUI.el("div", { class: "uk-ringkas-nilai" }, "-");
    const nilaiBersih = MugenUI.el("div", { class: "uk-ringkas-nilai" }, "-");
    const infoDiubah = MugenUI.el("div", { class: "uk-diubah" }, "");
    const saldoAwalSaatIni = { saldo: 0 };

    const btnPenyesuaian = MugenUI.el("button", { type: "button", class: "btn-primary uk-btn-utama" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.plus }), "Penyesuaian Kas",
    ]);
    const btnAturSaldoAwal = MugenUI.el("button", { type: "button", class: "uk-btn-garis" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.setting }), "Atur Saldo Awal",
    ]);

    const kartuSaldo = MugenUI.el("div", { class: "card uk-kartu-saldo" }, [
      MugenUI.el("div", { class: "uk-hero" }, [
        MugenUI.el("div", { class: "uk-hero-atas" }, [MugenUI.el("h2", {}, "Saldo Kas Saat Ini"), badgeSaldo]),
        heroAngka,
        MugenUI.el("div", { class: "uk-ringkas" }, [
          MugenUI.el("div", { class: "uk-ringkas-item" }, [
            MugenUI.el("span", { class: "uk-ringkas-ikon", html: MugenIcons.koin }),
            MugenUI.el("div", {}, [MugenUI.el("div", { class: "uk-ringkas-label" }, "Saldo Kas Awal"), nilaiSaldoAwal]),
          ]),
          MugenUI.el("span", { class: "uk-ringkas-sekat" }),
          MugenUI.el("div", { class: "uk-ringkas-item" }, [
            MugenUI.el("span", { class: "uk-ringkas-ikon", html: MugenIcons.panahBolakBalik }),
            MugenUI.el("div", {}, [MugenUI.el("div", { class: "uk-ringkas-label" }, "Penyesuaian Bersih"), nilaiBersih]),
          ]),
        ]),
      ]),
      ...(bolehEdit ? [MugenUI.el("div", { class: "uk-aksi" }, [btnPenyesuaian, btnAturSaldoAwal])] : []),
      infoDiubah,
      MugenUI.el("div", { class: "bs-info" }, [
        MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
        MugenUI.el("span", {}, "Saldo saat ini dihitung dari saldo kas awal + total penyesuaian tambah − total penyesuaian kurang."),
      ]),
    ]);
    const poin = (t) => MugenUI.el("li", {}, [MugenUI.el("span", { class: "uk-cek", html: MugenIcons.checkCircle }), t]);
    const kartuTentang = MugenUI.el("div", { class: "card uk-tentang" }, [
      MugenUI.el("h3", {}, [MugenUI.el("span", { class: "uk-tentang-ikon", html: MugenIcons.wallet }), "Tentang Uang Kas"]),
      MugenUI.el("ul", {}, [
        poin("Digunakan untuk mencatat saldo kas toko."),
        poin("Penyesuaian Kas: menambah atau mengurangi saldo."),
        poin("Pengeluaran dengan sumber dana Uang Kas akan otomatis mengurangi saldo."),
        poin("Saldo kas boleh bernilai minus."),
      ]),
    ]);
    grid.appendChild(MugenUI.el("div", { class: "uk-kiri" }, [kartuSaldo, kartuTentang]));

    function terapkanSaldo({ awal, saatIni }) {
      saldoAwalSaatIni.saldo = awal.saldo || 0;
      heroAngka.textContent = MugenUI.formatRupiah(saatIni.saldo);
      badgeSaldo.classList.toggle("uk-badge-saldo--minus", saatIni.saldo < 0);
      badgeSaldo.lastChild.textContent = saatIni.saldo < 0 ? "Saldo Minus" : "Saldo Aktif";
      nilaiSaldoAwal.textContent = MugenUI.formatRupiah(awal.saldo || 0);
      const bersih = (saatIni.saldo || 0) - (awal.saldo || 0);
      nilaiBersih.textContent = `${bersih < 0 ? "-" : "+"}${MugenUI.formatRupiah(Math.abs(bersih))}`;
      nilaiBersih.classList.toggle("uk-negatif", bersih < 0);
      nilaiBersih.classList.toggle("uk-positif", bersih >= 0);
      infoDiubah.textContent = awal.diubah_oleh ? `Saldo awal terakhir diubah oleh ${awal.diubah_oleh} (${awal.updated_at || "-"})` : "";
    }

    async function muatSaldo(opts = {}) {
      const url = "/api/uang-kas/saldo-awal+saldo"; // gabungan dua endpoint, selalu sama (tanpa filter)

      // PERMINTAAN OWNER: lihat catatan panjang di produk.js::loadProdukList()
      // -- pola SAMA PERSIS. Hanya dicek untuk pemuatan AWAL.
      if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("uang_kas")) {
        const cached = _ambilDariCache("saldo", MugenState.getUser().id, url);
        if (cached) {
          terapkanSaldo(cached);
          return;
        }
      }

      try {
        const [awal, saatIni] = await Promise.all([
          MugenApi.get("/api/uang-kas/saldo-awal"),
          MugenApi.get("/api/uang-kas/saldo"),
        ]);
        _simpanKeCache("saldo", MugenState.getUser().id, url, { awal, saatIni });
        MugenState.tandaiHalamanBersih("uang_kas");
        terapkanSaldo({ awal, saatIni });
      } catch (e) {
        heroAngka.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    }

    // ---------------- Modal bersama ----------------
    function badanModal({ judul, sub, ikon, isi, btnSimpan, tutup }) {
      const btnBatal = MugenUI.el("button", { type: "button", class: "pr-btn-batal" }, "Batal");
      btnBatal.addEventListener("click", () => tutup());
      return [
        MugenUI.el("div", { class: "pr-modal-kepala" }, [
          MugenUI.el("span", { class: "bm-head-ikon", html: ikon }),
          MugenUI.el("div", {}, [MugenUI.el("h3", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
        ]),
        MugenUI.el("div", { class: "pr-sekat" }),
        ...isi,
        MugenUI.el("div", { class: "pr-sekat" }),
        MugenUI.el("div", { class: "pr-modal-aksi" }, [btnBatal, btnSimpan]),
      ];
    }
    const lblModal = (t, wajib = true) => MugenUI.el("label", { class: "bm-label" }, [t, ...(wajib ? [MugenUI.el("span", { class: "bm-wajib" }, " *")] : [])]);
    const tombolSimpan = (teks) => MugenUI.el("button", { class: "btn-primary pr-btn-simpan", type: "button" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), teks,
    ]);

    // ---- Atur Saldo Awal ----
    function bukaModalSaldoAwal() {
      const inputSaldoAwal = MugenUI.el("input", { type: "number", min: "0", placeholder: "0" });
      MugenUI.attachNumericKeypad(inputSaldoAwal, { rupiah: true });
      inputSaldoAwal.value = saldoAwalSaatIni.saldo ? MugenUI.formatRupiah(saldoAwalSaatIni.saldo) : "";
      const err = MugenUI.el("div", { class: "login-error" });
      const btnSimpan = tombolSimpan("Simpan Saldo Awal");
      let modal;
      modal = MugenUI.infoModal({
        body: badanModal({
          judul: "Atur Saldo Awal", sub: "Ubah saldo kas awal toko.", ikon: MugenIcons.setting,
          isi: [lblModal("Saldo Kas Awal (Rp)"), MugenUI.selectIcon(MugenIcons.tag, inputSaldoAwal), err],
          btnSimpan, tutup: () => modal.close(),
        }),
      });
      btnSimpan.addEventListener("click", async () => {
        err.textContent = "";
        const saldo = MugenUI.bacaRupiahWajib(inputSaldoAwal);
        if (saldo === null || saldo < 0) { err.textContent = "Saldo Kas Awal wajib diisi dan tidak boleh negatif."; return; }
        try {
          // REVISI UI/UX Premium: spinner inline di tombol Simpan, bukan overlay layar penuh.
          await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put("/api/uang-kas/saldo-awal", { saldo }));
          MugenUI.toast("Saldo Kas Awal disimpan.", "success");
          modal.close();
          muatSaldo();
          // Data Uang Kas TIDAK PERNAH dibaca Rekap (tab manapun).
          MugenState.tandaiHalamanBersih("rekap");
          MugenState.tandaiHalamanBersih("rekap_transaksi");
        } catch (e) {
          err.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
    }

    // ---- Tambah / Edit Penyesuaian ----
    function bukaModalPenyesuaian(rowEdit = null) {
      const inputTanggal = MugenUI.el("input", { type: "date", value: rowEdit ? rowEdit.tanggal : todayIso(), max: todayIso() });
      const selJenis = MugenUI.el("select", {}, [
        MugenUI.el("option", { value: "tambah" }, "Tambah"),
        MugenUI.el("option", { value: "kurang" }, "Kurang"),
      ]);
      selJenis.value = rowEdit ? rowEdit.jenis : "tambah";
      const inputJumlah = MugenUI.el("input", { type: "number", min: "0", placeholder: "0" });
      MugenUI.attachNumericKeypad(inputJumlah, { rupiah: true });
      if (rowEdit) inputJumlah.value = MugenUI.formatRupiah(rowEdit.jumlah);
      const inputKeterangan = MugenUI.el("input", { type: "text", placeholder: "mis. Koreksi selisih hitung fisik", value: rowEdit ? (rowEdit.keterangan || "") : "" });
      const err = MugenUI.el("div", { class: "login-error" });
      const btnSimpan = tombolSimpan(rowEdit ? "Simpan Perubahan" : "Simpan");
      let modal;
      modal = MugenUI.infoModal({
        body: badanModal({
          judul: rowEdit ? "Edit Penyesuaian Kas" : "Penyesuaian Kas",
          sub: rowEdit ? `Ubah penyesuaian #${rowEdit.id}.` : "Tambah atau kurangi saldo kas toko.",
          ikon: MugenIcons.wallet,
          isi: [
            lblModal("Tanggal"), MugenUI.selectIcon(MugenIcons.calendar, inputTanggal),
            lblModal("Jenis"), MugenUI.selectIcon(MugenIcons.tag, selJenis),
            lblModal("Jumlah (Rp)"), inputJumlah,
            lblModal("Keterangan", false), inputKeterangan,
            err,
          ],
          btnSimpan, tutup: () => modal.close(),
        }),
      });
      btnSimpan.addEventListener("click", async () => {
        err.textContent = "";
        const jumlah = MugenUI.bacaRupiahWajib(inputJumlah);
        if (jumlah === null || jumlah <= 0) { err.textContent = "Jumlah harus lebih dari 0."; return; }
        try {
          const body = {
            tanggal: inputTanggal.value, jenis: selJenis.value,
            jumlah, keterangan: inputKeterangan.value.trim(),
          };
          // REVISI UI/UX Premium: spinner inline di tombol Simpan, bukan overlay layar penuh.
          if (rowEdit) {
            await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put(`/api/uang-kas/${rowEdit.id}`, body));
            MugenUI.toast("Penyesuaian kas diperbarui.", "success");
          } else {
            await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.post("/api/uang-kas", body));
            MugenUI.toast("Penyesuaian kas disimpan.", "success");
          }
          modal.close();
          muatSaldo();
          loadList();
          MugenState.tandaiHalamanBersih("rekap");
          MugenState.tandaiHalamanBersih("rekap_transaksi");
        } catch (e) {
          err.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
    }
    btnPenyesuaian.addEventListener("click", () => bukaModalPenyesuaian());
    btnAturSaldoAwal.addEventListener("click", () => bukaModalSaldoAwal());

    // ---------------- Kolom kanan: riwayat ----------------
    const selBulan = MugenUI.el("select");
    selBulan.appendChild(MugenUI.el("option", { value: "" }, "Semua Bulan"));
    for (let m = 1; m <= 12; m++) selBulan.appendChild(MugenUI.el("option", { value: String(m) }, MugenUI.namaBulan(m)));
    const selTahun = MugenUI.el("select");
    selTahun.appendChild(MugenUI.el("option", { value: "" }, "Semua Tahun"));
    for (let y = today.getFullYear() - 2; y <= today.getFullYear() + 1; y++) selTahun.appendChild(MugenUI.el("option", { value: String(y) }, String(y)));
    selBulan.value = String(today.getMonth() + 1);
    selTahun.value = String(today.getFullYear());

    // Perbaikan Alur Cetak PDF: Preview PDF dulu, TIDAK langsung mengunduh
    // -- lihat pdf_preview.js.
    const btnDownloadPdf = MugenUI.el("button", { type: "button", class: "pr-cetak" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.print }), "Cetak PDF",
    ]);
    btnDownloadPdf.addEventListener("click", () => {
      const qs = new URLSearchParams();
      if (selBulan.value) qs.set("bulan", selBulan.value);
      if (selTahun.value) qs.set("tahun", selTahun.value);
      const periode = selBulan.value && selTahun.value ? `${MugenUI.namaBulan(Number(selBulan.value))} ${selTahun.value}` : selTahun.value || "Semua Periode";
      MugenPdfPreview.open({
        generate: () => MugenApi.fetchBlob(`/api/uang-kas/pdf?${qs}`),
        filename: MugenUI.namaFileAman(`Laporan Uang Kas ${periode}.pdf`),
      });
    });
    // Feature Gating "export_pdf": lihat catatan sama di pages/rekap.js.
    const tombolPdf = typeof MugenFeature !== "undefined" && !MugenFeature.has("export_pdf")
      ? MugenFeature.upgradeBlock("Export PDF") : btnDownloadPdf;

    const listBody = MugenUI.el("div");
    const lblFilter = (t) => MugenUI.el("label", { class: "bm-label" }, t);
    grid.appendChild(MugenUI.el("div", { class: "card uk-riwayat" }, [
      MugenUI.el("div", { class: "pr-kepala" }, [
        MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.dokumen }),
        MugenUI.el("div", { class: "pr-kepala-teks" }, [
          MugenUI.el("h2", {}, "Riwayat Perubahan Kas"),
          MugenUI.el("div", { class: "subtitle" }, "Daftar penyesuaian kas (tambah / kurang)."),
        ]),
        tombolPdf,
      ]),
      MugenUI.el("div", { class: "uk-filter" }, [
        MugenUI.el("div", {}, [lblFilter("Bulan"), MugenUI.selectIcon(MugenIcons.calendar, selBulan)]),
        MugenUI.el("div", {}, [lblFilter("Tahun"), MugenUI.selectIcon(MugenIcons.calendar, selTahun)]),
      ]),
      listBody,
    ]));

    let halaman = 1;
    let rowsTerakhir = [];

    function barisPenyesuaian(r) {
      const tambah = r.jenis === "tambah";
      const kids = [
        MugenUI.el("span", { class: "uk-baris-ikon " + (tambah ? "uk-tambah" : "uk-kurang"), html: tambah ? MugenIcons.panahNaik : MugenIcons.panahTurun }),
        MugenUI.el("div", { class: "uk-baris-teks" }, [
          MugenUI.el("div", { class: "uk-baris-judul" }, tambah ? "Penyesuaian Tambah" : "Penyesuaian Kurang"),
          MugenUI.el("div", { class: "uk-baris-sub" }, `${tanggalPendekKas(r.tanggal)}${r.keterangan ? " · " + r.keterangan : ""}`),
        ]),
        MugenUI.el("div", { class: "uk-baris-nilai " + (tambah ? "uk-positif" : "uk-negatif") }, `${tambah ? "+" : "-"}${MugenUI.formatRupiah(r.jumlah)}`),
      ];
      if (bolehEdit) {
        const btnAksi = MugenUI.el("button", { type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical });
        btnAksi.addEventListener("click", (e) => {
          e.stopPropagation();
          MugenUI.bukaMenuAksi(btnAksi, [
            { label: "Edit", onClick: () => bukaModalPenyesuaian(r) },
            {
              label: "Hapus", danger: true, onClick: async () => {
                if (!(await MugenUI.confirmModal({ message: `Hapus penyesuaian kas tanggal ${r.tanggal}?`, danger: true }))) return;
                try {
                  await MugenApi.del(`/api/uang-kas/${r.id}`);
                  MugenUI.toast("Penyesuaian kas dihapus.", "success");
                  muatSaldo();
                  loadList();
                  MugenState.tandaiHalamanBersih("rekap");
                  MugenState.tandaiHalamanBersih("rekap_transaksi");
                } catch (e2) {
                  MugenUI.toast(e2.detail && e2.detail.detail ? e2.detail.detail : e2.message, "error");
                }
              },
            },
          ]);
        });
        kids.push(btnAksi);
      }
      return MugenUI.el("div", { class: "uk-baris" }, kids);
    }

    function tabelDariRows(rows) {
      rowsTerakhir = rows;
      const wrap = MugenUI.el("div", { class: "uk-daftar" });
      if (!rows.length) {
        wrap.appendChild(MugenUI.emptyState("Belum ada penyesuaian kas."));
        return wrap;
      }
      const jumlahHalaman = Math.max(1, Math.ceil(rows.length / UKURAN_HALAMAN));
      halaman = Math.min(Math.max(1, halaman), jumlahHalaman);
      const mulai = (halaman - 1) * UKURAN_HALAMAN;
      const slice = rows.slice(mulai, mulai + UKURAN_HALAMAN);
      for (const r of slice) wrap.appendChild(barisPenyesuaian(r));
      const footer = MugenUI.el("div", { class: "bk-footer" }, [
        MugenUI.el("span", { class: "bk-footer-teks" }, `Menampilkan ${mulai + 1} – ${mulai + slice.length} dari ${rows.length} data`),
      ]);
      if (jumlahHalaman > 1) {
        footer.appendChild(MugenUI.buatPaginasi({
          halaman, jumlah: jumlahHalaman,
          onUbah: (h) => { halaman = h; listBody.replaceChildren(tabelDariRows(rowsTerakhir)); },
        }));
      }
      wrap.appendChild(footer);
      return wrap;
    }

    async function loadList(opts = {}) {
      const qs = new URLSearchParams();
      if (selBulan.value) qs.set("bulan", selBulan.value);
      if (selTahun.value) qs.set("tahun", selTahun.value);
      const url = `/api/uang-kas?${qs}`;

      // PERMINTAAN OWNER: lihat catatan panjang di produk.js::loadProdukList()
      // -- pola SAMA PERSIS. Hanya dicek untuk pemuatan AWAL.
      if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("uang_kas")) {
        const cached = _ambilDariCache("daftar", MugenState.getUser().id, url);
        if (cached) {
          listBody.innerHTML = "";
          listBody.appendChild(tabelDariRows(cached));
          return;
        }
      }

      // REVISI UI/UX Premium: skeleton tabel + crossfade lewat refreshInto(),
      // menggantikan teks "Memuat..." dan penggantian innerHTML manual.
      try {
        await MugenUI.refreshInto(listBody, async () => {
          const data = await MugenApi.get(url);
          const rows = Array.isArray(data) ? data : [];
          _simpanKeCache("daftar", MugenState.getUser().id, url, rows);
          MugenState.tandaiHalamanBersih("uang_kas");
          return tabelDariRows(rows);
        }, { skeleton: { kind: "table", cols: 5, rows: 4 } });
      } catch (e) {
        listBody.innerHTML = "";
        listBody.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
      }
    }

    selBulan.addEventListener("change", () => { halaman = 1; loadList(); });
    selTahun.addEventListener("change", () => { halaman = 1; loadList(); });

    muatSaldo({ bisaDariCache: true });
    loadList({ bisaDariCache: true });
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageUangKas begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageUangKas = PageUangKas;
