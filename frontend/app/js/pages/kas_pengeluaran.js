// pages/kas_pengeluaran.js — Menu gabungan "Kas & Pengeluaran".
// Menggantikan dua menu terpisah (Uang Kas = pages/uang_kas.js, dan
// Pengeluaran = pages/pengeluaran.js) yang menampilkan riwayat hampir sama:
// setiap Pengeluaran bersumber "Uang Kas" otomatis membuat satu baris
// penyesuaian kas "kurang" (lihat pengeluaran_db.py), jadi di dua menu lama
// transaksi yang sama tampil dobel.
//
// Di sini: SATU kartu saldo + SATU riwayat gabungan (penyesuaian kas +
// pengeluaran). Baris penyesuaian OTOMATIS dari pengeluaran (keterangan
// berawalan "Pengeluaran: ") TIDAK ditampilkan terpisah -- sudah diwakili
// baris Pengeluaran-nya. Backend/API TIDAK berubah: hak akses tetap dipisah
// per menu ("uang_kas" & "pengeluaran") lewat MugenMenuAccess.

const PageKasPengeluaran = (() => {
  const AWALAN_OTOMATIS = "Pengeluaran: ";
  let _cache = null; // { userId, url, rows }

  function todayIso() {
    return MugenUI.isoHariIniWib();
  }

  function tanggalPendek(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-");
    const bln = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    return `${d} ${bln[Number(m) - 1]} ${y}`;
  }

  function pesanError(e) {
    return e && e.detail && e.detail.detail ? e.detail.detail : (e && e.message) || "Terjadi kesalahan.";
  }

  function punyaIzinPaket(key) {
    return typeof MugenFeature === "undefined" || MugenFeature.hasIzin(key);
  }

  async function render(root) {
    const today = new Date();
    const UKURAN_HALAMAN = 10;

    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Kas & Pengeluaran", MugenIcons.keuangan));

    // Hak akses TETAP dipisah per menu lama. Bagian yang tidak diizinkan
    // (hak akses staff ATAU paket tenant) disembunyikan total.
    const [levelKas0, levelPgl0] = await Promise.all([MugenMenuAccess.get("uang_kas"), MugenMenuAccess.get("pengeluaran")]);
    const levelKas = punyaIzinPaket("izin_uang_kas_lihat") ? levelKas0 : "none";
    const levelPgl = punyaIzinPaket("izin_pengeluaran_lihat") ? levelPgl0 : "none";
    const adaKas = levelKas !== "none";
    const adaPgl = levelPgl !== "none";
    if (!adaKas && !adaPgl) {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    const bolehEditKas = levelKas === "write";
    const bolehEditPgl = levelPgl === "write";

    root.appendChild(MugenUI.el("div", { class: "subtitle uk-sub" }, "Saldo kas toko, penyesuaian kas, dan pengeluaran dalam satu riwayat."));
    const grid = MugenUI.el("div", { class: "uk-grid" + (adaKas ? "" : " uk-grid--tunggal") });
    root.appendChild(grid);

    // ---------------- Kolom kiri: saldo (hanya jika boleh lihat Uang Kas) ----------------
    const heroAngka = MugenUI.el("div", { class: "uk-hero-angka" });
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
    const btnPengeluaran = MugenUI.el("button", { type: "button", class: "btn-primary uk-btn-utama" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.plus }), "Tambah Pengeluaran",
    ]);
    const btnAturSaldoAwal = MugenUI.el("button", { type: "button", class: "uk-btn-garis" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.setting }), "Atur Saldo Awal",
    ]);

    if (adaKas) {
      heroAngka.appendChild(MugenUI.skeleton("line", { width: "180px" }));
      const tombolAksi = [];
      if (bolehEditKas) tombolAksi.push(btnPenyesuaian);
      if (bolehEditPgl) tombolAksi.push(btnPengeluaran);
      if (bolehEditKas) tombolAksi.push(btnAturSaldoAwal);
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
              MugenUI.el("div", {}, [MugenUI.el("div", { class: "uk-ringkas-label" }, "Perubahan Bersih"), nilaiBersih]),
            ]),
          ]),
        ]),
        ...(tombolAksi.length ? [MugenUI.el("div", { class: "uk-aksi" }, tombolAksi)] : []),
        infoDiubah,
        MugenUI.el("div", { class: "bs-info" }, [
          MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
          MugenUI.el("span", {}, "Saldo saat ini = saldo kas awal + penyesuaian tambah − penyesuaian kurang − pengeluaran bersumber Uang Kas."),
        ]),
      ]);
      const poin = (t) => MugenUI.el("li", {}, [MugenUI.el("span", { class: "uk-cek", html: MugenIcons.checkCircle }), t]);
      const kartuTentang = MugenUI.el("div", { class: "card uk-tentang" }, [
        MugenUI.el("h3", {}, [MugenUI.el("span", { class: "uk-tentang-ikon", html: MugenIcons.wallet }), "Tentang Kas & Pengeluaran"]),
        MugenUI.el("ul", {}, [
          poin("Penyesuaian Kas: menambah atau mengurangi saldo secara manual."),
          poin("Pengeluaran dengan sumber dana Uang Kas otomatis mengurangi saldo."),
          poin("Pengeluaran dengan sumber Uang Karyawan menjadi klaim Reimburse."),
          poin("Saldo kas boleh bernilai minus."),
        ]),
      ]);
      grid.appendChild(MugenUI.el("div", { class: "uk-kiri" }, [kartuSaldo, kartuTentang]));
    }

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

    async function muatSaldo() {
      if (!adaKas) return;
      try {
        const [awal, saatIni] = await Promise.all([
          MugenApi.get("/api/uang-kas/saldo-awal"),
          MugenApi.get("/api/uang-kas/saldo"),
        ]);
        terapkanSaldo({ awal, saatIni });
      } catch (e) {
        heroAngka.textContent = pesanError(e);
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

    function selesaiMutasi() {
      muatSaldo();
      // PERBAIKAN (kedipan setelah simpan/edit/hapus): muat ulang SENYAP -- daftar lama tetap tampil sampai data baru
      // tiba, tanpa fade/skeleton (lihat MugenUI.refreshInto opsi senyap).
      loadList({ senyap: true });
    }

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
          await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put("/api/uang-kas/saldo-awal", { saldo }));
          MugenUI.toast("Saldo Kas Awal disimpan.", "success");
          modal.close();
          muatSaldo();
        } catch (e) {
          err.textContent = pesanError(e);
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
          const body = { tanggal: inputTanggal.value, jenis: selJenis.value, jumlah, keterangan: inputKeterangan.value.trim() };
          if (rowEdit) {
            await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put(`/api/uang-kas/${rowEdit.id}`, body));
            MugenUI.toast("Penyesuaian kas diperbarui.", "success");
          } else {
            await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.post("/api/uang-kas", body));
            MugenUI.toast("Penyesuaian kas disimpan.", "success");
          }
          modal.close();
          selesaiMutasi();
        } catch (e) {
          err.textContent = pesanError(e);
        }
      });
    }

    // ---- Tambah / Edit Pengeluaran ----
    let barbers = null;
    let kategoriOptions = null;
    async function pastikanRefPengeluaran() {
      if (barbers && kategoriOptions) return true;
      try {
        [barbers, kategoriOptions] = await Promise.all([
          MugenApi.get("/api/input-data/karyawan", { useCache: true }),
          MugenApi.get("/api/pengeluaran/kategori", { useCache: true }),
        ]);
        return true;
      } catch (e) {
        MugenUI.toast(pesanError(e), "error");
        return false;
      }
    }

    async function bukaModalPengeluaran(rowEdit = null) {
      if (!(await pastikanRefPengeluaran())) return;
      // `sumber_dana` SEBELUM diedit dibutuhkan PageRekap.suntikBarisPengeluaran()
      // (transisi "karyawan" -> "kas" menghapus baris Reimburse terkait).
      const sumberDanaSebelumEdit = rowEdit ? (rowEdit.sumber_dana || "kas") : null;
      const listId = "kp-kategori-list";
      const datalist = MugenUI.el("datalist", { id: listId });
      for (const k of kategoriOptions) datalist.appendChild(MugenUI.el("option", { value: k }));
      const inputTanggal = MugenUI.el("input", { type: "date", value: rowEdit ? rowEdit.tanggal : todayIso() });
      const inputKategori = MugenUI.el("input", { type: "text", list: listId, placeholder: "mis. Operasional", value: rowEdit ? (rowEdit.kategori || "") : "" });
      const inputKeterangan = MugenUI.el("input", { type: "text", placeholder: "Untuk apa pengeluaran ini", value: rowEdit ? (rowEdit.keterangan || "") : "" });
      const inputNominal = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
      MugenUI.attachNumericKeypad(inputNominal, { rupiah: true });
      if (rowEdit) inputNominal.value = MugenUI.formatRupiah(rowEdit.jumlah);
      const selSumberDana = MugenUI.el("select", {}, [
        MugenUI.el("option", { value: "kas" }, "Uang Kas"),
        MugenUI.el("option", { value: "karyawan" }, "Uang Karyawan"),
      ]);
      selSumberDana.value = rowEdit ? (rowEdit.sumber_dana || "kas") : "kas";
      const selBarber = MugenUI.el("select");
      selBarber.appendChild(MugenUI.el("option", { value: "" }, "-- pilih karyawan --"));
      for (const b of barbers) selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
      selBarber.value = rowEdit && rowEdit.barber_id ? String(rowEdit.barber_id) : "";
      const wrapKaryawan = MugenUI.el("div", {}, [
        lblModal("Karyawan (barber/kasir/ob/kru)"), MugenUI.selectIcon(MugenIcons.karyawan, selBarber),
      ]);
      const terapkanSumber = () => { wrapKaryawan.style.display = selSumberDana.value === "karyawan" ? "" : "none"; };
      selSumberDana.addEventListener("change", terapkanSumber);
      terapkanSumber();
      const inputAktif = MugenUI.el("input", { type: "checkbox" });
      inputAktif.checked = rowEdit ? !!rowEdit.aktif : true;
      const err = MugenUI.el("div", { class: "login-error" });
      const btnSimpan = tombolSimpan(rowEdit ? "Simpan Perubahan" : "Simpan");
      let modal;
      modal = MugenUI.infoModal({
        body: badanModal({
          judul: rowEdit ? "Edit Pengeluaran" : "Tambah Pengeluaran",
          sub: rowEdit ? `Ubah pengeluaran #${rowEdit.id}.` : "Catat pengeluaran toko.",
          ikon: MugenIcons.keuangan,
          isi: [
            datalist,
            lblModal("Tanggal"), MugenUI.selectIcon(MugenIcons.calendar, inputTanggal),
            lblModal("Kategori"), inputKategori,
            lblModal("Keterangan"), inputKeterangan,
            lblModal("Nominal (Rp)"), inputNominal,
            lblModal("Sumber Dana"), MugenUI.selectIcon(MugenIcons.keuangan, selSumberDana),
            wrapKaryawan,
            MugenUI.el("label", {}, [inputAktif, " Status Aktif"]),
            err,
          ],
          btnSimpan, tutup: () => modal.close(),
        }),
      });
      btnSimpan.addEventListener("click", async () => {
        err.textContent = "";
        const nominal = MugenUI.bacaRupiahWajib(inputNominal);
        const body = {
          tanggal: inputTanggal.value,
          kategori: inputKategori.value.trim(),
          keterangan: inputKeterangan.value.trim(),
          jumlah: nominal,
          sumber_dana: selSumberDana.value,
          barber_id: selSumberDana.value === "karyawan" && selBarber.value ? Number(selBarber.value) : null,
          aktif: inputAktif.checked,
        };
        if (!body.kategori) { err.textContent = "Kategori tidak boleh kosong."; return; }
        if (!body.keterangan) { err.textContent = "Keterangan tidak boleh kosong."; return; }
        if (nominal === null) { err.textContent = "Nominal wajib diisi."; return; }
        if (nominal <= 0) { err.textContent = "Nominal harus lebih dari 0."; return; }
        if (body.sumber_dana === "karyawan" && !body.barber_id) { err.textContent = "Pilih karyawan dulu."; return; }
        try {
          let savedRow;
          await MugenUI.withButtonLoading(btnSimpan, async () => {
            if (rowEdit) {
              savedRow = await MugenApi.put(`/api/pengeluaran/${rowEdit.id}`, body);
              MugenUI.toast("Pengeluaran diperbarui.", "success");
            } else {
              savedRow = await MugenApi.post("/api/pengeluaran", body);
              MugenUI.toast("Pengeluaran disimpan.", "success");
            }
          });
          if (typeof PageRekap !== "undefined" && typeof PageRekap.suntikBarisPengeluaran === "function") {
            PageRekap.suntikBarisPengeluaran(savedRow, sumberDanaSebelumEdit);
          }
          if (!kategoriOptions.includes(body.kategori)) kategoriOptions.push(body.kategori);
          modal.close();
          selesaiMutasi();
        } catch (e) {
          err.textContent = pesanError(e);
        }
      });
    }

    btnPenyesuaian.addEventListener("click", () => bukaModalPenyesuaian());
    btnPengeluaran.addEventListener("click", () => bukaModalPengeluaran());
    btnAturSaldoAwal.addEventListener("click", () => bukaModalSaldoAwal());

    // ---------------- Kolom kanan: riwayat gabungan ----------------
    const selBulan = MugenUI.el("select");
    selBulan.appendChild(MugenUI.el("option", { value: "" }, "Semua Bulan"));
    for (let m = 1; m <= 12; m++) selBulan.appendChild(MugenUI.el("option", { value: String(m) }, MugenUI.namaBulan(m)));
    const selTahun = MugenUI.el("select");
    selTahun.appendChild(MugenUI.el("option", { value: "" }, "Semua Tahun"));
    for (let y = today.getFullYear() - 2; y <= today.getFullYear() + 1; y++) selTahun.appendChild(MugenUI.el("option", { value: String(y) }, String(y)));
    selBulan.value = String(today.getMonth() + 1);
    selTahun.value = String(today.getFullYear());
    const selJenisFilter = MugenUI.el("select");
    selJenisFilter.appendChild(MugenUI.el("option", { value: "" }, "Semua Jenis"));
    if (adaKas) selJenisFilter.appendChild(MugenUI.el("option", { value: "penyesuaian" }, "Penyesuaian Kas"));
    if (adaPgl) selJenisFilter.appendChild(MugenUI.el("option", { value: "pengeluaran" }, "Pengeluaran"));
    const inputCari = MugenUI.el("input", { type: "text", placeholder: "Cari keterangan/kategori..." });

    // Cetak PDF: dua laporan berbeda (kas / pengeluaran) -- kalau keduanya
    // boleh diakses, tombol membuka menu pilihan; kalau satu, langsung.
    function cetakKas() {
      const qs = new URLSearchParams();
      if (selBulan.value) qs.set("bulan", selBulan.value);
      if (selTahun.value) qs.set("tahun", selTahun.value);
      const periode = selBulan.value && selTahun.value ? `${MugenUI.namaBulan(Number(selBulan.value))} ${selTahun.value}` : selTahun.value || "Semua Periode";
      MugenPdfPreview.open({
        generate: () => MugenApi.fetchBlob(`/api/uang-kas/pdf?${qs}`),
        filename: MugenUI.namaFileAman(`Laporan Uang Kas ${periode}.pdf`),
      });
    }
    function cetakPengeluaran() {
      // Endpoint PDF pengeluaran mewajibkan tahun & bulan -- default ke periode sekarang.
      const tahun = selTahun.value || String(today.getFullYear());
      const bulan = selBulan.value || String(today.getMonth() + 1);
      const qs = new URLSearchParams({ tahun, bulan });
      if (inputCari.value.trim()) qs.set("cari", inputCari.value.trim());
      MugenPdfPreview.open({
        generate: () => MugenApi.fetchBlob(`/api/pengeluaran/pdf?${qs}`),
        filename: MugenUI.namaFileAman(`Laporan Pengeluaran ${MugenUI.namaBulan(Number(bulan))} ${tahun}.pdf`),
      });
    }
    const btnPdf = MugenUI.el("button", { type: "button", class: "pr-cetak" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.print }), "Cetak PDF",
    ]);
    btnPdf.addEventListener("click", (e) => {
      if (adaKas && adaPgl) {
        e.stopPropagation();
        MugenUI.bukaMenuAksi(btnPdf, [
          { label: "Laporan Uang Kas", onClick: cetakKas },
          { label: "Laporan Pengeluaran", onClick: cetakPengeluaran },
        ]);
      } else if (adaKas) cetakKas();
      else cetakPengeluaran();
    });
    // Feature Gating "export_pdf": lihat catatan sama di pages/rekap.js.
    const tombolPdf = typeof MugenFeature !== "undefined" && !MugenFeature.has("export_pdf")
      ? MugenFeature.upgradeBlock("Export PDF") : btnPdf;

    const listBody = MugenUI.el("div");
    const lblFilter = (t) => MugenUI.el("label", { class: "bm-label" }, t);
    grid.appendChild(MugenUI.el("div", { class: "card uk-riwayat" }, [
      MugenUI.el("div", { class: "pr-kepala" }, [
        MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.dokumen }),
        MugenUI.el("div", { class: "pr-kepala-teks" }, [
          MugenUI.el("h2", {}, "Riwayat Kas & Pengeluaran"),
          MugenUI.el("div", { class: "subtitle" }, "Penyesuaian kas dan pengeluaran, terbaru di atas."),
        ]),
        tombolPdf,
      ]),
      ...(!adaKas && bolehEditPgl ? [MugenUI.el("div", { class: "uk-aksi" }, [btnPengeluaran])] : []),
      MugenUI.el("div", { class: "uk-filter uk-filter--empat" }, [
        MugenUI.el("div", {}, [lblFilter("Bulan"), MugenUI.selectIcon(MugenIcons.calendar, selBulan)]),
        MugenUI.el("div", {}, [lblFilter("Tahun"), MugenUI.selectIcon(MugenIcons.calendar, selTahun)]),
        MugenUI.el("div", {}, [lblFilter("Jenis"), MugenUI.selectIcon(MugenIcons.tag, selJenisFilter)]),
        MugenUI.el("div", {}, [lblFilter("Cari"), inputCari]),
      ]),
      listBody,
    ]));

    let halaman = 1;
    let rowsTerakhir = [];

    async function hapusItem(r) {
      const pengeluaran = r.tipe === "pengeluaran";
      const pesan = pengeluaran
        ? `Hapus pengeluaran "${r.keterangan}" tanggal ${r.tanggal}?`
        : `Hapus penyesuaian kas tanggal ${r.tanggal}?`;
      if (!(await MugenUI.confirmModal({ message: pesan, danger: true }))) return;
      try {
        if (pengeluaran) {
          await MugenApi.del(`/api/pengeluaran/${r.id}`);
          MugenUI.toast("Pengeluaran dihapus.", "success");
          if (typeof PageRekap !== "undefined" && typeof PageRekap.hapusBarisPengeluaran === "function") {
            PageRekap.hapusBarisPengeluaran(r.id, r.tanggal, r.sumber_dana);
          }
        } else {
          await MugenApi.del(`/api/uang-kas/${r.id}`);
          MugenUI.toast("Penyesuaian kas dihapus.", "success");
        }
        selesaiMutasi();
      } catch (e) {
        MugenUI.toast(pesanError(e), "error");
      }
    }

    function barisItem(r) {
      const pengeluaran = r.tipe === "pengeluaran";
      const keluar = pengeluaran || r.jenis === "kurang";
      let judul; let sub; let ikon;
      if (pengeluaran) {
        judul = `Pengeluaran · ${r.kategori || "-"}`;
        const sumber = r.sumber_dana === "karyawan" ? `Uang Karyawan (${r.nama_barber || "-"})` : "Uang Kas";
        sub = `${tanggalPendek(r.tanggal)} · ${r.keterangan || "-"} · ${sumber}${r.aktif ? "" : " · Nonaktif"}`;
        ikon = MugenIcons.minusLingkaran;
      } else {
        judul = r.jenis === "tambah" ? "Penyesuaian Tambah" : "Penyesuaian Kurang";
        sub = `${tanggalPendek(r.tanggal)}${r.keterangan ? " · " + r.keterangan : ""}`;
        ikon = keluar ? MugenIcons.panahTurun : MugenIcons.panahNaik;
      }
      const kids = [
        MugenUI.el("span", { class: "uk-baris-ikon " + (keluar ? "uk-kurang" : "uk-tambah"), html: ikon }),
        MugenUI.el("div", { class: "uk-baris-teks" }, [
          MugenUI.el("div", { class: "uk-baris-judul" }, judul),
          MugenUI.el("div", { class: "uk-baris-sub" }, sub),
        ]),
        MugenUI.el("div", { class: "uk-baris-nilai " + (keluar ? "uk-negatif" : "uk-positif") }, `${keluar ? "-" : "+"}${MugenUI.formatRupiah(r.jumlah)}`),
      ];
      const bolehUbah = pengeluaran ? bolehEditPgl : (bolehEditKas && !r.otomatis);
      if (pengeluaran && r.terkunci) {
        kids.push(MugenUI.el("span", { class: "subtitle uk-terkunci", title: "Reimburse terkait sudah dibayar lewat Slip Gaji -- tidak bisa diubah/dihapus." }, "Terkunci"));
      } else if (bolehUbah) {
        const btnAksi = MugenUI.el("button", { type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical });
        btnAksi.addEventListener("click", (e) => {
          e.stopPropagation();
          MugenUI.bukaMenuAksi(btnAksi, [
            { label: "Edit", onClick: () => (pengeluaran ? bukaModalPengeluaran(r) : bukaModalPenyesuaian(r)) },
            { label: "Hapus", danger: true, onClick: () => hapusItem(r) },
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
        wrap.appendChild(MugenUI.emptyState("Belum ada data kas atau pengeluaran."));
        return wrap;
      }
      const jumlahHalaman = Math.max(1, Math.ceil(rows.length / UKURAN_HALAMAN));
      halaman = Math.min(Math.max(1, halaman), jumlahHalaman);
      const mulai = (halaman - 1) * UKURAN_HALAMAN;
      const slice = rows.slice(mulai, mulai + UKURAN_HALAMAN);
      for (const r of slice) wrap.appendChild(barisItem(r));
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

    // Gabungkan dua sumber data jadi satu daftar seragam, terbaru di atas.
    async function ambilGabungan() {
      const jenis = selJenisFilter.value;
      const cari = inputCari.value.trim();
      const pakaiKas = adaKas && jenis !== "pengeluaran";
      const pakaiPgl = adaPgl && jenis !== "penyesuaian";
      const qsKas = new URLSearchParams();
      if (selBulan.value) qsKas.set("bulan", selBulan.value);
      if (selTahun.value) qsKas.set("tahun", selTahun.value);
      const qsPgl = new URLSearchParams(qsKas);
      if (cari) qsPgl.set("cari", cari);
      const [kas, pgl] = await Promise.all([
        pakaiKas ? MugenApi.get(`/api/uang-kas?${qsKas}`) : [],
        pakaiPgl ? MugenApi.get(`/api/pengeluaran?${qsPgl}`, { useCache: true }) : [],
      ]);
      const cariKecil = cari.toLowerCase();
      const rows = [];
      for (const k of (Array.isArray(kas) ? kas : [])) {
        const ket = k.keterangan || "";
        const otomatis = ket.startsWith(AWALAN_OTOMATIS);
        // Baris otomatis dari Pengeluaran sudah diwakili baris Pengeluaran-nya.
        if (otomatis && adaPgl) continue;
        if (cariKecil && !ket.toLowerCase().includes(cariKecil)) continue;
        rows.push({ ...k, tipe: "penyesuaian", otomatis });
      }
      for (const p of (Array.isArray(pgl) ? pgl : [])) rows.push({ ...p, tipe: "pengeluaran" });
      rows.sort((a, b) => (a.tanggal === b.tanggal ? (b.id - a.id) : (a.tanggal < b.tanggal ? 1 : -1)));
      return rows;
    }

    let urutanTerkini = 0;
    const _RESPON_BASI = Symbol("respon-basi");

    async function loadList(opts = {}) {
      const url = `${selBulan.value}|${selTahun.value}|${selJenisFilter.value}|${inputCari.value.trim()}`;
      const userId = MugenState.getUser().id;
      // Cache lintas navigasi: hanya dipakai kalau tidak ada mutasi sejak
      // terakhir dimuat (flag diatur otomatis oleh api.js).
      if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("uang_kas") && !MugenState.halamanPerluRefresh("pengeluaran")
        && _cache && _cache.userId === userId && _cache.url === url) {
        listBody.innerHTML = "";
        listBody.appendChild(tabelDariRows(_cache.rows));
        return;
      }
      const urutanSaya = ++urutanTerkini;
      try {
        await MugenUI.refreshInto(listBody, async () => {
          const rows = await ambilGabungan();
          if (urutanSaya !== urutanTerkini) throw _RESPON_BASI;
          _cache = { userId, url, rows };
          MugenState.tandaiHalamanBersih("uang_kas");
          MugenState.tandaiHalamanBersih("pengeluaran");
          return tabelDariRows(rows);
        }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 5, rows: 4 } });
      } catch (e) {
        if (e === _RESPON_BASI) return;
        listBody.innerHTML = "";
        listBody.appendChild(MugenUI.errorState(pesanError(e)));
      }
    }

    let debounceTimer = null;
    selBulan.addEventListener("change", () => { halaman = 1; loadList(); });
    selTahun.addEventListener("change", () => { halaman = 1; loadList(); });
    selJenisFilter.addEventListener("change", () => { halaman = 1; loadList(); });
    inputCari.addEventListener("input", () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => { halaman = 1; loadList(); }, 300);
    });

    muatSaldo();
    loadList({ bisaDariCache: true });
  }

  return { render };
})();

// Lazy-load: expose eksplisit ke window supaya page_loader.js bisa
// memverifikasi modul berhasil dimuat (lihat catatan di pages/uang_kas.js).
window.PageKasPengeluaran = PageKasPengeluaran;
