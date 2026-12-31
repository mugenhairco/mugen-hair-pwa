// pages/reimburse.js — Modul Karyawan (Fase 4): Reimburse.
// BEDA dari kasbon.js/komisi.js: klaim DIAJUKAN SENDIRI oleh Barber
// (self-service) -- barber boleh Tambah/Edit/Hapus/Upload Bukti untuk
// klaim MILIKNYA SENDIRI selama masih berstatus Pending, tanpa perlu
// izin_reimburse (itu HANYA berlaku untuk staff mengelola klaim SEMUA
// barber + aksi Setujui/Tolak, lihat routers/reimburse.py). Backend yang
// benar-benar menegakkan ini, frontend di sini hanya menampilkan pesan
// error kalau ditolak server.

const PageReimburse = (() => {
  // PERMINTAAN OWNER: pola SAMA seperti kasbon.js/produk.js -- simpan hasil
  // fetch TERAKHIR (Daftar Klaim Reimburse, barber maupun admin --
  // dibedakan otomatis lewat `url`) di LUAR render() supaya bertahan
  // lintas navigasi menu. Kalau Reimburse dibuka lagi TANPA ada ajukan/
  // edit/hapus/setujui/tolak/upload bukti apa pun sejak terakhir kali
  // berhasil dimuat (lihat state.js::halamanPerluRefresh("reimburse")) DAN
  // filter (url) yang aktif sama persis, tampilkan ulang data ini TANPA
  // fetch/skeleton.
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

  function badgeStatus(status) {
    const label = status === "disetujui" ? "Disetujui" : status === "ditolak" ? "Ditolak" : "Pending";
    return MugenUI.el("span", { class: "badge" + (status === "disetujui" ? "" : " badge-libur") }, label);
  }

  // Perbaikan Alur Cetak PDF: lihat catatan sama di pages/kasbon.js.
  function tombolDownloadPdf(getParams, computeFilename) {
    // Feature Gating "export_pdf": lihat catatan sama di pages/rekap.js.
    if (typeof MugenFeature !== "undefined" && !MugenFeature.has("export_pdf")) {
      return MugenFeature.upgradeBlock("Export PDF");
    }
    const btn = MugenUI.el("button", {}, "Cetak PDF");
    btn.addEventListener("click", () => {
      const qs = new URLSearchParams(getParams());
      const filename = computeFilename ? computeFilename() : "Laporan Reimburse.pdf";
      MugenPdfPreview.open({
        generate: () => MugenApi.fetchBlob(`/api/reimburse/pdf?${qs}`),
        filename: MugenUI.namaFileAman(filename),
      });
    });
    return btn;
  }

  function kolomBukti(r) {
    if (!r.bukti_filename) return MugenUI.el("span", { class: "subtitle" }, "-");
    const a = MugenUI.el("a", { href: `${MUGEN_API_BASE}/api/reimburse/${r.id}/bukti`, target: "_blank" }, "Lihat Bukti");
    return a;
  }

  async function unggahBukti(btn, id, file, onSelesai) {
    try {
      // REVISI UI/UX Premium: withButtonLoading() (spinner inline di
      // tombol) menggantikan withLoading() (overlay layar penuh).
      await MugenUI.withButtonLoading(btn, () => MugenApi.uploadFile(`/api/reimburse/${id}/bukti`, file));
      MugenUI.toast("Bukti berhasil diunggah.", "success");
      onSelesai();
    } catch (e) {
      MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
    }
  }

  // PERMINTAAN Owner (seluruh tombol aksi seragam seperti Booking List): tombol aksi baris = ⋮ (.aksi-btn) + menu
  // ber-ikon. `buatItems(btn, itemUpload)` mengembalikan array item menu; `itemUpload` = item "Upload/Ganti Bukti"
  // (memicu <input type=file> tersembunyi yang ikut ditaruh di sel supaya tetap ada di DOM saat menu sudah tertutup).
  function tombolAksiReimburse(r, onSelesai, buatItems) {
    const inputFile = MugenUI.el("input", { type: "file", accept: "image/jpeg,image/png,image/webp,application/pdf", style: "display:none;" });
    const tombol = MugenUI.tombolAksi((btn) => {
      inputFile.addEventListener("change", () => {
        if (inputFile.files[0]) unggahBukti(btn, r.id, inputFile.files[0], onSelesai);
      });
      const itemUpload = {
        label: r.bukti_filename ? "Ganti Bukti" : "Upload Bukti",
        icon: MugenIcons.upload,
        onClick: () => inputFile.click(),
      };
      return buatItems(btn, itemUpload);
    });
    return MugenUI.el("span", {}, [tombol, inputFile]);
  }

  // ================= BARBER: pengajuan milik sendiri =================
  async function renderBarberView(root) {
    const user = MugenState.getUser();
    let kategoriOptions = [];
    try {
      kategoriOptions = await MugenApi.get("/api/reimburse/kategori", { useCache: true });
    } catch (e) { /* opsional -- form tetap tampil */ }

    const formCard = MugenUI.el("div", { class: "card" });
    const listCard = MugenUI.el("div", { class: "card" });
    root.appendChild(formCard);
    root.appendChild(listCard);

    const kategoriListId = "reimburse-kategori-list";
    const datalist = MugenUI.el("datalist", { id: kategoriListId });
    for (const k of kategoriOptions) datalist.appendChild(MugenUI.el("option", { value: k }));
    root.appendChild(datalist);

    let editingId = null;
    const formTitle = MugenUI.el("h2", {}, "Ajukan Reimburse");
    const inputTanggal = MugenUI.el("input", { type: "date", value: todayIso(), max: todayIso() });
    const inputKategori = MugenUI.el("input", { type: "text", list: kategoriListId, placeholder: "mis. Transportasi" });
    const inputNominal = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
    MugenUI.attachNumericKeypad(inputNominal, { rupiah: true });
    const inputKeterangan = MugenUI.el("input", { type: "text", placeholder: "Opsional" });
    const btnSubmit = MugenUI.el("button", { class: "btn-primary" }, "Ajukan");
    const btnBatal = MugenUI.el("button", { style: "display:none;" }, "Batal Edit");
    const formError = MugenUI.el("div", { class: "login-error" });

    formCard.appendChild(formTitle);
    formCard.appendChild(MugenUI.el("label", {}, "Tanggal"));
    formCard.appendChild(inputTanggal);
    formCard.appendChild(MugenUI.el("label", {}, "Kategori"));
    formCard.appendChild(inputKategori);
    formCard.appendChild(MugenUI.el("label", {}, "Nominal (Rp)"));
    formCard.appendChild(inputNominal);
    formCard.appendChild(MugenUI.el("label", {}, "Keterangan"));
    formCard.appendChild(inputKeterangan);
    formCard.appendChild(formError);
    formCard.appendChild(MugenUI.el("div", { class: "row", style: "flex:none;margin-top:12px;" }, [btnSubmit, btnBatal]));

    function resetForm() {
      editingId = null;
      formTitle.textContent = "Ajukan Reimburse";
      btnSubmit.textContent = "Ajukan";
      btnBatal.style.display = "none";
      inputTanggal.value = todayIso();
      inputKategori.value = "";
      inputNominal.value = "";
      inputKeterangan.value = "";
      formError.textContent = "";
    }

    function isiFormUntukEdit(r) {
      editingId = r.id;
      formTitle.textContent = `Edit Klaim #${r.id}`;
      btnSubmit.textContent = "Simpan Perubahan";
      btnBatal.style.display = "";
      inputTanggal.value = r.tanggal;
      inputKategori.value = r.kategori;
      inputNominal.value = MugenUI.formatRupiah(r.nominal);
      inputKeterangan.value = r.keterangan || "";
      formError.textContent = "";
      formCard.scrollIntoView({ behavior: "smooth" });
    }

    btnBatal.addEventListener("click", resetForm);
    btnSubmit.addEventListener("click", async () => {
      formError.textContent = "";
      if (!inputKategori.value.trim()) { formError.textContent = "Kategori tidak boleh kosong."; return; }
      const nominal = MugenUI.bacaRupiahWajib(inputNominal);
      if (nominal === null) { formError.textContent = "Nominal wajib diisi."; return; }
      if (nominal <= 0) { formError.textContent = "Nominal harus lebih dari 0."; return; }
      try {
        const body = {
          tanggal: inputTanggal.value, kategori: inputKategori.value.trim(),
          nominal, keterangan: inputKeterangan.value.trim(),
        };
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        if (editingId) {
          await MugenUI.withButtonLoading(btnSubmit, () => MugenApi.put(`/api/reimburse/${editingId}`, body));
          MugenUI.toast("Klaim reimburse diperbarui.", "success");
        } else {
          await MugenUI.withButtonLoading(btnSubmit, () => MugenApi.post("/api/reimburse", body));
          MugenUI.toast("Klaim reimburse diajukan.", "success");
        }
        resetForm();
        loadList({ senyap: true });
      } catch (e) {
        formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    listCard.appendChild(MugenUI.el("h2", {}, "Riwayat Klaim Saya"));
    listCard.appendChild(tombolDownloadPdf(() => ({}), () => "Laporan Reimburse Saya.pdf"));
    const listBody = MugenUI.el("div");
    listCard.appendChild(listBody);

    function tabelDariRowsBarber(rows) {
      return MugenUI.buildTable(
        [
          { key: "tanggal", label: "Tanggal", format: MugenUI.formatTanggal },
          { key: "kategori", label: "Kategori" },
          { key: "nominal", label: "Nominal", format: MugenUI.formatRupiah },
          { key: "status", label: "Status", format: badgeStatus },
          { key: "catatan_approval", label: "Catatan", format: (v) => v || "-" },
          { key: "bukti", label: "Bukti", format: (_, r) => kolomBukti(r) },
          {
            key: "aksi", label: "Aksi", format: (_, r) => {
              if (r.status !== "pending") return MugenUI.el("span", { class: "subtitle" }, "-");
              return tombolAksiReimburse(r, () => loadList({ senyap: true }), (btn, itemUpload) => [
                itemUpload,
                { label: "Edit", icon: MugenIcons.pensil, onClick: () => isiFormUntukEdit(r) },
                {
                  label: "Hapus", icon: MugenIcons.tempatSampah, danger: true, onClick: async () => {
                    if (!(await MugenUI.confirmModal({ message: `Hapus klaim reimburse tanggal ${r.tanggal}?`, danger: true }))) return;
                    try {
                      await MugenUI.withButtonLoading(btn, () => MugenApi.del(`/api/reimburse/${r.id}`));
                      MugenUI.toast("Klaim reimburse dihapus.", "success");
                      loadList({ senyap: true });
                    } catch (e) {
                      MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                    }
                  },
                },
              ]);
            },
          },
        ],
        rows,
        { emptyText: "Belum ada klaim reimburse." },
      );
    }

    // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade)
    // menggantikan pola innerHTML="Memuat..." manual -- lihat catatan di ui.js.
    async function loadList(opts = {}) {
      const url = "/api/reimburse";

      // PERMINTAAN OWNER: lihat catatan panjang di produk.js::loadProdukList()
      // -- pola SAMA PERSIS. Hanya dicek untuk pemuatan AWAL.
      if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("reimburse")) {
        const cached = _ambilDariCache("daftar", MugenState.getUser().id, url);
        if (cached) {
          listBody.innerHTML = "";
          listBody.appendChild(tabelDariRowsBarber(cached));
          return;
        }
      }

      await MugenUI.refreshInto(listBody, async () => {
        let rows;
        try {
          const data = await MugenApi.get(url);
          rows = Array.isArray(data) ? data : [];
          _simpanKeCache("daftar", MugenState.getUser().id, url, rows);
          MugenState.tandaiHalamanBersih("reimburse");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        return tabelDariRowsBarber(rows);
      }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 7, rows: 4 } });
    }

    resetForm();
    loadList({ bisaDariCache: true });
  }

  // ================= OWNER/ADMIN: kelola & approve semua klaim =================
  async function renderAdminView(root) {
    // AUDIT Hak Akses Menu (permintaan Owner): "Tidak Ada Akses" -- HANYA
    // pesan kosong, tanpa form/data apa pun.
    const levelReimburse = await MugenMenuAccess.get("reimburse");
    if (levelReimburse === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    const bolehEdit = levelReimburse === "write";
    // REVISI Hak Akses (sub-item Tambah terpisah, lihat permissions.py::
    // PERMISSION_TREE izin_reimburse_tambah) -- form Tambah Klaim (atas
    // nama barber) SEKARANG punya saklar sendiri, terpisah dari
    // izin_reimburse (Setujui/Tolak).
    const bolehTambah = await MugenMenuAccess.has("izin_reimburse_tambah");

    const today = new Date();
    let editingId = null;
    let barbers = [];
    let kategoriOptions = [];
    try {
      [barbers, kategoriOptions] = await Promise.all([
        MugenApi.get("/api/input-data/karyawan", { useCache: true }),
        MugenApi.get("/api/reimburse/kategori", { useCache: true }),
      ]);
    } catch (e) { /* opsional */ }

    const formCard = MugenUI.el("div", { class: "card" });
    const filterCard = MugenUI.el("div", { class: "card" });
    const listCard = MugenUI.el("div", { class: "card" });
    // Hak Akses: form ini dipakai BERSAMA untuk Tambah (izin_reimburse_
    // tambah) MAUPUN Edit klaim pending yang sudah ada (izin_reimburse,
    // lewat tombol Edit per baris -- lihat isiFormUntukEdit()) -- tampil
    // kalau SALAH SATU dari keduanya aktif (tombol Tambah di bawah form
    // sendiri tetap disembunyikan terpisah kalau hanya izin_reimburse
    // yang aktif, lihat btnSubmit di bawah).
    if (bolehTambah || bolehEdit) root.appendChild(formCard);
    // Mode awal form = "Tambah" -- sembunyikan dari awal kalau HANYA
    // izin_reimburse (Setujui/Tolak) aktif tanpa izin_reimburse_tambah;
    // isiFormUntukEdit()/resetForm() di bawah membuka/menutupnya lagi
    // sesuai mode yang sedang aktif.
    if (!bolehTambah) formCard.style.display = "none";
    root.appendChild(filterCard);
    root.appendChild(listCard);

    const kategoriListId = "reimburse-kategori-list";
    const datalist = MugenUI.el("datalist", { id: kategoriListId });
    for (const k of kategoriOptions) datalist.appendChild(MugenUI.el("option", { value: k }));
    root.appendChild(datalist);

    // ---- Form Tambah / Edit (Owner bisa mengajukan atas nama barber) ----
    const formTitle = MugenUI.el("h2", {}, "Tambah Klaim Reimburse");
    const selBarber = MugenUI.el("select");
    for (const b of barbers) selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
    const inputTanggal = MugenUI.el("input", { type: "date", value: todayIso(), max: todayIso() });
    const inputKategori = MugenUI.el("input", { type: "text", list: kategoriListId, placeholder: "mis. Transportasi" });
    const inputNominal = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
    MugenUI.attachNumericKeypad(inputNominal, { rupiah: true });
    const inputKeterangan = MugenUI.el("input", { type: "text", placeholder: "Opsional" });
    const btnSubmit = MugenUI.el("button", { class: "btn-primary" }, "Simpan");
    const btnBatal = MugenUI.el("button", { style: "display:none;" }, "Batal Edit");
    const formError = MugenUI.el("div", { class: "login-error" });

    formCard.appendChild(formTitle);
    formCard.appendChild(MugenUI.el("label", {}, "Karyawan"));
    formCard.appendChild(MugenUI.selectIcon(MugenIcons.karyawan, selBarber));
    formCard.appendChild(MugenUI.el("label", {}, "Tanggal"));
    formCard.appendChild(inputTanggal);
    formCard.appendChild(MugenUI.el("label", {}, "Kategori"));
    formCard.appendChild(inputKategori);
    formCard.appendChild(MugenUI.el("label", {}, "Nominal (Rp)"));
    formCard.appendChild(inputNominal);
    formCard.appendChild(MugenUI.el("label", {}, "Keterangan"));
    formCard.appendChild(inputKeterangan);
    formCard.appendChild(formError);
    formCard.appendChild(MugenUI.el("div", { class: "row", style: "flex:none;margin-top:12px;" }, [btnSubmit, btnBatal]));

    function resetForm() {
      editingId = null;
      formTitle.textContent = "Tambah Klaim Reimburse";
      btnSubmit.textContent = "Simpan";
      btnBatal.style.display = "none";
      selBarber.disabled = false;
      inputTanggal.value = todayIso();
      inputKategori.value = "";
      inputNominal.value = "";
      inputKeterangan.value = "";
      formError.textContent = "";
      if (!bolehTambah) formCard.style.display = "none";
    }

    function isiFormUntukEdit(r) {
      formCard.style.display = "";
      editingId = r.id;
      formTitle.textContent = `Edit Klaim #${r.id}`;
      btnSubmit.textContent = "Simpan Perubahan";
      btnBatal.style.display = "";
      selBarber.value = String(r.barber_id);
      selBarber.disabled = true;
      inputTanggal.value = r.tanggal;
      inputKategori.value = r.kategori;
      inputNominal.value = MugenUI.formatRupiah(r.nominal);
      inputKeterangan.value = r.keterangan || "";
      formError.textContent = "";
      formCard.scrollIntoView({ behavior: "smooth" });
    }

    btnBatal.addEventListener("click", resetForm);
    btnSubmit.addEventListener("click", async () => {
      formError.textContent = "";
      if (!selBarber.value) { formError.textContent = "Pilih karyawan dulu."; return; }
      if (!inputKategori.value.trim()) { formError.textContent = "Kategori tidak boleh kosong."; return; }
      const nominal = MugenUI.bacaRupiahWajib(inputNominal);
      if (nominal === null) { formError.textContent = "Nominal wajib diisi."; return; }
      if (nominal <= 0) { formError.textContent = "Nominal harus lebih dari 0."; return; }
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        if (editingId) {
          await MugenUI.withButtonLoading(btnSubmit, () => MugenApi.put(`/api/reimburse/${editingId}`, {
            tanggal: inputTanggal.value, kategori: inputKategori.value.trim(),
            nominal, keterangan: inputKeterangan.value.trim(),
          }));
          MugenUI.toast("Klaim reimburse diperbarui.", "success");
        } else {
          await MugenUI.withButtonLoading(btnSubmit, () => MugenApi.post("/api/reimburse", {
            barber_id: Number(selBarber.value), tanggal: inputTanggal.value, kategori: inputKategori.value.trim(),
            nominal, keterangan: inputKeterangan.value.trim(),
          }));
          MugenUI.toast("Klaim reimburse disimpan.", "success");
        }
        resetForm();
        loadList({ senyap: true });
      } catch (e) {
        formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // ---- Filter ----
    filterCard.appendChild(MugenUI.el("h2", {}, "Filter"));
    const filBarber = MugenUI.el("select");
    filBarber.appendChild(MugenUI.el("option", { value: "" }, "Semua Karyawan"));
    for (const b of barbers) filBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
    const filStatus = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "Semua Status"),
      MugenUI.el("option", { value: "pending" }, "Pending"),
      MugenUI.el("option", { value: "disetujui" }, "Disetujui"),
      MugenUI.el("option", { value: "ditolak" }, "Ditolak"),
    ]);
    const filBulan = MugenUI.el("select");
    filBulan.appendChild(MugenUI.el("option", { value: "" }, "Semua Bulan"));
    for (let m = 1; m <= 12; m++) filBulan.appendChild(MugenUI.el("option", { value: String(m) }, MugenUI.namaBulan(m)));
    const filTahun = MugenUI.el("select");
    filTahun.appendChild(MugenUI.el("option", { value: "" }, "Semua Tahun"));
    for (let y = today.getFullYear() - 2; y <= today.getFullYear() + 1; y++) filTahun.appendChild(MugenUI.el("option", { value: String(y) }, String(y)));
    filterCard.appendChild(MugenUI.el("div", { class: "row", style: "flex:none;" }, [MugenUI.selectIcon(MugenIcons.karyawan, filBarber), MugenUI.selectIcon(MugenIcons.statusCheck, filStatus), MugenUI.selectIcon(MugenIcons.calendar, filBulan), MugenUI.selectIcon(MugenIcons.calendar, filTahun)]));
    filterCard.appendChild(tombolDownloadPdf(() => {
      const params = {};
      if (filBarber.value) params.barber_id = filBarber.value;
      if (filStatus.value) params.status = filStatus.value;
      if (filBulan.value) params.bulan = filBulan.value;
      if (filTahun.value) params.tahun = filTahun.value;
      return params;
    }, () => {
      const karyawan = filBarber.value ? (barbers.find((b) => String(b.id) === filBarber.value) || {}).nama || "Karyawan" : "Semua Karyawan";
      const label = { pending: "Pending", disetujui: "Disetujui", ditolak: "Ditolak" };
      const status = label[filStatus.value] || "";
      const periode = filBulan.value && filTahun.value ? `${MugenUI.namaBulan(Number(filBulan.value))} ${filTahun.value}` : filTahun.value || "";
      return ["Laporan Reimburse", karyawan, status, periode].filter(Boolean).join(" ") + ".pdf";
    }));

    // ---- Daftar ----
    listCard.appendChild(MugenUI.el("h2", {}, "Daftar Klaim Reimburse"));
    const listBody = MugenUI.el("div");
    listCard.appendChild(listBody);

    async function ubahStatus(btn, id, status) {
      let catatan = "";
      if (status === "ditolak") {
        catatan = prompt("Alasan penolakan (opsional):") || "";
      } else {
        catatan = prompt("Catatan approval (opsional):") || "";
      }
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        const hasil = await MugenUI.withButtonLoading(btn, () => MugenApi.put(`/api/reimburse/${id}/status`, { status, catatan_approval: catatan }));
        MugenUI.toast(`Klaim reimburse ${status === "disetujui" ? "disetujui" : "ditolak"}.`, "success");
        // BUGFIX "Rekap masih loading penuh setelah Setujui Reimburse"
        // (PERMINTAAN Owner, pola sama kasbon.js): HANYA berlaku untuk
        // "disetujui" -- klaim "ditolak" tidak pernah tampil di Rekap
        // Transaksi sama sekali (lihat reimburse_db.py::
        // gabung_ke_rekap_transaksi(), hanya menarik klaim status
        // 'disetujui'), jadi tidak ada baris yang perlu disuntik.
        if (status === "disetujui" && typeof PageRekap !== "undefined" && typeof PageRekap.suntikBarisReimburse === "function") {
          PageRekap.suntikBarisReimburse(hasil);
        }
        loadList({ senyap: true });
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    }

    function tabelDariRowsAdmin(rows) {
      return MugenUI.buildTable(
        [
          { key: "tanggal", label: "Tanggal", format: MugenUI.formatTanggal },
          { key: "nama_barber", label: "Karyawan" },
          { key: "kategori", label: "Kategori" },
          { key: "nominal", label: "Nominal", format: MugenUI.formatRupiah },
          { key: "status", label: "Status", format: badgeStatus },
          { key: "bukti", label: "Bukti", format: (_, r) => kolomBukti(r) },
          {
            key: "aksi", label: "Aksi", format: (_, r) => {
              // Hak Akses Menu: level "Baca" -- sembunyikan Setujui/Tolak/
              // Edit/Hapus (data tetap tampil).
              if (!bolehEdit) return MugenUI.el("span", {}, "-");
              if (r.status === "pending") {
                return tombolAksiReimburse(r, () => loadList({ senyap: true }), (btn, itemUpload) => [
                  { label: "Setujui", icon: MugenIcons.centang, onClick: () => ubahStatus(btn, r.id, "disetujui") },
                  { label: "Tolak", icon: MugenIcons.xCircle, danger: true, onClick: () => ubahStatus(btn, r.id, "ditolak") },
                  itemUpload,
                  { label: "Edit", icon: MugenIcons.pensil, onClick: () => isiFormUntukEdit(r) },
                  {
                    label: "Hapus", icon: MugenIcons.tempatSampah, danger: true, onClick: async () => {
                      if (!(await MugenUI.confirmModal({ message: `Hapus klaim reimburse ${r.nama_barber} tanggal ${r.tanggal}?`, danger: true }))) return;
                      try {
                        await MugenUI.withButtonLoading(btn, () => MugenApi.del(`/api/reimburse/${r.id}`));
                        MugenUI.toast("Klaim reimburse dihapus.", "success");
                        loadList({ senyap: true });
                      } catch (e) {
                        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                      }
                    },
                  },
                ]);
              }
              return MugenUI.el("span", { class: "subtitle" }, r.catatan_approval ? `Catatan: ${r.catatan_approval}` : "-");
            },
          },
        ],
        rows,
        { emptyText: "Belum ada klaim reimburse." },
      );
    }

    // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade)
    // menggantikan pola innerHTML="Memuat..." manual -- lihat catatan di ui.js.
    async function loadList(opts = {}) {
      const qs = new URLSearchParams();
      if (filBarber.value) qs.set("barber_id", filBarber.value);
      if (filStatus.value) qs.set("status", filStatus.value);
      if (filBulan.value) qs.set("bulan", filBulan.value);
      if (filTahun.value) qs.set("tahun", filTahun.value);
      const url = `/api/reimburse?${qs.toString()}`;

      // PERMINTAAN OWNER: lihat catatan panjang di produk.js::loadProdukList()
      // -- pola SAMA PERSIS. Hanya dicek untuk pemuatan AWAL.
      if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("reimburse")) {
        const cached = _ambilDariCache("daftar", MugenState.getUser().id, url);
        if (cached) {
          listBody.innerHTML = "";
          listBody.appendChild(tabelDariRowsAdmin(cached));
          return;
        }
      }

      await MugenUI.refreshInto(listBody, async () => {
        let rows;
        try {
          const data = await MugenApi.get(url);
          rows = Array.isArray(data) ? data : [];
          _simpanKeCache("daftar", MugenState.getUser().id, url, rows);
          MugenState.tandaiHalamanBersih("reimburse");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        return tabelDariRowsAdmin(rows);
      }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 6, rows: 4 } });
    }

    filBarber.addEventListener("change", () => loadList());
    filStatus.addEventListener("change", () => loadList());
    filBulan.addEventListener("change", () => loadList());
    filTahun.addEventListener("change", () => loadList());

    resetForm();
    loadList({ bisaDariCache: true });
  }

  async function render(root) {
    const user = MugenState.getUser();
    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Reimburse", MugenIcons.karyawan));

    if (user.role === "barber") {
      await renderBarberView(root);
    } else {
      await renderAdminView(root);
    }
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageReimburse begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageReimburse = PageReimburse;
