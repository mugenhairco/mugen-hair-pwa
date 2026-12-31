// pages/kasbon.js — Modul Karyawan (Fase 2): Kasbon Karyawan.
// Satu halaman, dua sudut pandang (pola yang sama seperti pages/slip_gaji.js):
// - Owner ('admin') selalu penuh; 'staff' (Admin) HANYA kalau diberi izin
//   izin_kasbon (Setting > Hak Akses Admin) -- lihat renderAdminView().
//   Backend (routers/kasbon.py) yang benar-benar menegakkan ini, frontend
//   di sini hanya menampilkan pesan error kalau ditolak server.
// - 'barber': hanya melihat kasbon & riwayat pembayaran miliknya sendiri,
//   read-only (tidak ada tombol Tambah/Edit/Hapus/Bayar) -- lihat
//   renderBarberView().
//
// Saldo kasbon (kolom Sisa) HANYA benar-benar berkurang saat Slip Gaji yang
// memotongnya ditandai Sudah Dibayar (lihat slip_gaji_db.tandai_status() +
// kasbon_db.terapkan_potongan_slip_gaji()) -- bukan halaman ini yang
// melakukan itu, halaman ini murni untuk kasbon manual (tambah/edit/hapus/
// bayar langsung).

const PageKasbon = (() => {
  // PERMINTAAN OWNER: pola SAMA seperti slip_gaji.js/produk.js -- simpan
  // hasil fetch TERAKHIR (Daftar Kasbon, barber maupun admin -- dibedakan
  // otomatis lewat `url`) di LUAR render() supaya bertahan lintas navigasi
  // menu. Kalau Kasbon dibuka lagi TANPA ada tambah/edit/hapus/bayar apa
  // pun sejak terakhir kali berhasil dimuat (lihat
  // state.js::halamanPerluRefresh("kasbon")) DAN filter (url) yang aktif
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

  function badgeStatus(status) {
    return MugenUI.el("span", { class: "badge" + (status === "lunas" ? "" : " badge-libur") },
      status === "lunas" ? "Lunas" : "Belum Lunas");
  }

  // Perbaikan Alur Cetak PDF: tombol "Cetak PDF" menampilkan Preview PDF
  // dulu (Zoom/Nomor Halaman/Download/Print/Kembali), TIDAK langsung
  // mengunduh -- lihat pdf_preview.js. `computeFilename` (opsional) dipakai
  // membuat nama file otomatis dari filter yang aktif saat tombol diklik.
  function tombolDownloadPdf(getParams, computeFilename) {
    // Feature Gating "export_pdf": lihat catatan sama di pages/rekap.js.
    if (typeof MugenFeature !== "undefined" && !MugenFeature.has("export_pdf")) {
      return MugenFeature.upgradeBlock("Export PDF");
    }
    const btn = MugenUI.el("button", {}, "Cetak PDF");
    btn.addEventListener("click", () => {
      const qs = new URLSearchParams(getParams());
      const filename = computeFilename ? computeFilename() : "Laporan Kasbon.pdf";
      MugenPdfPreview.open({
        generate: () => MugenApi.fetchBlob(`/api/kasbon/pdf?${qs}`),
        filename: MugenUI.namaFileAman(filename),
      });
    });
    return btn;
  }

  async function tampilkanRiwayat(riwayatCard, riwayatBody, kasbon) {
    riwayatCard.querySelector("h2").textContent = `Riwayat Pembayaran — ${kasbon.nama_barber} (${kasbon.tanggal})`;
    // REVISI UI/UX Premium: refreshInto() (skeleton + crossfade) menggantikan
    // pola innerHTML="Memuat..." manual -- lihat catatan di ui.js.
    await MugenUI.refreshInto(riwayatBody, async () => {
      try {
        const data = await MugenApi.get(`/api/kasbon/${kasbon.id}/pembayaran`);
        const rows = Array.isArray(data) ? data : [];
        return MugenUI.buildTable(
          [
            { key: "tanggal", label: "Tanggal", format: MugenUI.formatTanggal },
            { key: "jumlah", label: "Jumlah", format: MugenUI.formatRupiah },
            { key: "sumber", label: "Sumber", format: (v) => v === "potong_gaji" ? "Potong Gaji" : "Manual" },
            { key: "keterangan", label: "Keterangan", format: (v) => v || "-" },
          ],
          rows,
          { emptyText: "Belum ada pembayaran." },
        );
      } catch (e) {
        return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
      }
    }, { skeleton: { kind: "table", cols: 4, rows: 4 } });
    riwayatCard.scrollIntoView({ behavior: "smooth" });
  }

  // ================= BARBER: daftar milik sendiri, read-only =================
  async function renderBarberView(root) {
    const user = MugenState.getUser();
    root.appendChild(MugenUI.el("div", { class: "subtitle" }, "Riwayat Kasbon Anda."));

    const saldoCard = MugenUI.el("div", { class: "card" });
    const listCard = MugenUI.el("div", { class: "card" });
    const riwayatCard = MugenUI.el("div", { class: "card" });
    root.appendChild(saldoCard);
    root.appendChild(listCard);
    root.appendChild(riwayatCard);

    saldoCard.appendChild(MugenUI.el("h2", {}, "Saldo Kasbon Belum Lunas"));
    const saldoText = MugenUI.el("div", { style: "font-size:1.4em;font-weight:600;" });
    saldoCard.appendChild(saldoText);
    saldoText.appendChild(MugenUI.skeleton("line", { width: "140px" }));
    try {
      const saldo = await MugenApi.get(`/api/kasbon/saldo/${user.barber_id}`);
      saldoText.textContent = MugenUI.formatRupiah(saldo.saldo);
    } catch (e) {
      saldoText.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
    }

    listCard.appendChild(MugenUI.el("h2", {}, "Riwayat Kasbon"));
    listCard.appendChild(tombolDownloadPdf(() => ({}), () => "Laporan Kasbon Saya.pdf"));
    const listBody = MugenUI.el("div");
    listCard.appendChild(listBody);

    riwayatCard.appendChild(MugenUI.el("h2", {}, "Riwayat Pembayaran"));
    const riwayatBody = MugenUI.el("div", {}, "Klik \"Riwayat\" pada salah satu kasbon di atas untuk melihat riwayat pembayarannya.");
    riwayatCard.appendChild(riwayatBody);

    function tabelDariRowsBarber(rows) {
      return MugenUI.buildTable(
        [
          { key: "tanggal", label: "Tanggal", format: MugenUI.formatTanggal },
          { key: "jumlah", label: "Jumlah", format: MugenUI.formatRupiah },
          { key: "sisa", label: "Sisa", format: MugenUI.formatRupiah },
          { key: "status", label: "Status", format: badgeStatus },
          { key: "keterangan", label: "Keterangan", format: (v) => v || "-" },
          {
            key: "aksi", label: "Aksi", format: (_, r) => {
              return MugenUI.tombolAksi([
                { label: "Riwayat", icon: MugenIcons.clock, onClick: () => tampilkanRiwayat(riwayatCard, riwayatBody, r) },
              ]);
            },
          },
        ],
        rows,
        { emptyText: "Belum ada Kasbon." },
      );
    }

    // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade)
    // menggantikan pola innerHTML="Memuat..." manual -- lihat catatan di ui.js.
    async function muat(opts = {}) {
      const url = "/api/kasbon";

      // PERMINTAAN OWNER: lihat catatan panjang di produk.js::loadProdukList()
      // -- pola SAMA PERSIS. Hanya dicek untuk pemuatan AWAL.
      if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("kasbon")) {
        const cached = _ambilDariCache("daftar", MugenState.getUser().id, url);
        if (cached) {
          listBody.innerHTML = "";
          listBody.appendChild(tabelDariRowsBarber(cached));
          return;
        }
      }

      await MugenUI.refreshInto(listBody, async () => {
        try {
          const data = await MugenApi.get(url);
          const rows = Array.isArray(data) ? data : [];
          _simpanKeCache("daftar", MugenState.getUser().id, url, rows);
          MugenState.tandaiHalamanBersih("kasbon");
          return tabelDariRowsBarber(rows);
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
      }, { skeleton: { kind: "table", cols: 6, rows: 4 } });
    }
    muat({ bisaDariCache: true });
  }

  // ================= OWNER/ADMIN: kelola semua kasbon =================
  async function renderAdminView(root) {
    // AUDIT Hak Akses Menu (permintaan Owner): "Tidak Ada Akses" -- HANYA
    // pesan kosong, tanpa form/data apa pun.
    const levelKasbon = await MugenMenuAccess.get("kasbon");
    if (levelKasbon === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    const bolehEdit = levelKasbon === "write";
    // REVISI Hak Akses (sub-item Hapus terpisah, lihat permissions.py::
    // PERMISSION_TREE izin_kasbon_hapus) -- tombol Hapus SEKARANG punya
    // saklar sendiri, terpisah dari izin_kasbon (Tambah & Kelola).
    const bolehHapus = await MugenMenuAccess.has("izin_kasbon_hapus");

    const today = new Date();
    let editingId = null;
    let barbers = [];
    try {
      barbers = await MugenApi.get("/api/input-data/karyawan", { useCache: true });
    } catch (e) { /* opsional -- form tetap tampil, dropdown Karyawan cuma kosong */ }

    // REVISI UI/UX (PERMINTAAN Owner): halaman ini SEBELUMNYA menumpuk
    // banyak kartu sekaligus di satu layar (Tambah/Edit Kasbon, Bayar
    // Kasbon, Filter, Daftar Kasbon, Riwayat Pembayaran) -- membingungkan.
    // Sekarang dibungkus tab (pola sama seperti pages/absensi.js) -- untuk
    // sekarang baru ADA SATU tab "Daftar Kasbon". Kartu "Bayar Kasbon" dan
    // "Riwayat Pembayaran" yang dulu berdiri sendiri DIHAPUS -- gabung jadi
    // SATU modal "Riwayat" (lihat bukaModalRiwayat() di bawah) yang dibuka
    // dari tombol "Riwayat" per baris Daftar Kasbon: modal itu sekarang
    // juga memuat form Bayar (dulu kartu sendiri), riwayat pembayaran YANG
    // BISA DIEDIT (dulu read-only, PERMINTAAN Owner: tanggal bayar yang
    // salah input bisa terjadi), dan tombol Edit/Hapus untuk kasbon itu
    // sendiri (dulu di baris tabel Daftar Kasbon langsung). Kartu "Filter"
    // (Karyawan/Status/Bulan/Tahun) DIHAPUS total -- tabel sekarang selalu
    // menampilkan SEMUA kasbon tanpa batas bulan/tahun. Tombol "Cetak PDF"
    // (dulu di kartu Filter, pakai nilai filter) TETAP ADA tapi TANPA
    // filter lagi (selalu ekspor semua), pindah ke dalam kartu form Tambah/
    // Edit Kasbon (fallback: kalau form itu tersembunyi untuk user Hak
    // Akses "Baca", tombolnya pindah ke kartu Daftar Kasbon supaya tetap
    // bisa diakses, sama seperti sebelumnya).
    const tabItemsKasbon = [{ key: "daftar", label: "Daftar Kasbon" }];
    const panelsKasbon = {};
    for (const item of tabItemsKasbon) {
      panelsKasbon[item.key] = MugenUI.el("div", { style: item.key === tabItemsKasbon[0].key ? "" : "display:none;" });
    }
    const tabsWidgetKasbon = MugenUI.tabs(tabItemsKasbon, {
      onChange: (key) => { for (const k in panelsKasbon) panelsKasbon[k].style.display = k === key ? "" : "none"; },
    });
    root.appendChild(tabsWidgetKasbon.bar);
    for (const item of tabItemsKasbon) root.appendChild(panelsKasbon[item.key]);
    tabsWidgetKasbon.moveIndicator();
    const panelDaftar = panelsKasbon.daftar;

    const tombolPdf = tombolDownloadPdf(() => ({}), () => "Laporan Kasbon.pdf");

    const formCard = MugenUI.el("div", { class: "card" });
    const listCard = MugenUI.el("div", { class: "card" });
    // Hak Akses Menu: level "Baca" -- sembunyikan form Tambah/Edit Kasbon
    // (data tetap tampil di listCard di bawah). Cetak PDF tetap harus bisa
    // diakses walau form disembunyikan -- lihat catatan panjang di atas.
    if (bolehEdit) panelDaftar.appendChild(formCard);
    panelDaftar.appendChild(listCard);

    // ---- Form Tambah / Edit Kasbon ----
    const formTitle = MugenUI.el("h2", {}, "Tambah Kasbon");
    const selBarber = MugenUI.el("select");
    for (const b of barbers) selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
    const inputTanggal = MugenUI.el("input", { type: "date", value: todayIso(), max: todayIso() });
    const inputJumlah = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
    MugenUI.attachNumericKeypad(inputJumlah, { rupiah: true });
    const inputKeterangan = MugenUI.el("input", { type: "text", placeholder: "Opsional" });
    const lockedNote = MugenUI.el("div", { class: "subtitle", style: "display:none;" },
      "Kasbon ini sudah punya riwayat pembayaran -- Tanggal dan Jumlah terkunci, hanya Keterangan yang bisa diubah.");
    const btnSubmit = MugenUI.el("button", { class: "btn-primary" }, "Simpan");
    const btnBatal = MugenUI.el("button", { style: "display:none;" }, "Batal Edit");
    const formError = MugenUI.el("div", { class: "login-error" });

    formCard.appendChild(formTitle);
    formCard.appendChild(MugenUI.el("label", {}, "Karyawan"));
    formCard.appendChild(MugenUI.selectIcon(MugenIcons.karyawan, selBarber));
    formCard.appendChild(MugenUI.el("label", {}, "Tanggal"));
    formCard.appendChild(inputTanggal);
    formCard.appendChild(MugenUI.el("label", {}, "Jumlah (Rp)"));
    formCard.appendChild(inputJumlah);
    formCard.appendChild(MugenUI.el("label", {}, "Keterangan"));
    formCard.appendChild(inputKeterangan);
    formCard.appendChild(lockedNote);
    formCard.appendChild(formError);
    formCard.appendChild(MugenUI.el("div", { class: "row", style: "flex:none;margin-top:12px;" }, [btnSubmit, btnBatal]));
    // Cetak PDF -- lihat catatan panjang "REVISI UI/UX" di atas kenapa
    // pindah ke sini (TANPA filter lagi, selalu ekspor semua kasbon).
    formCard.appendChild(MugenUI.el("div", { style: "margin-top:12px;" }, tombolPdf));

    function resetForm() {
      editingId = null;
      formTitle.textContent = "Tambah Kasbon";
      btnSubmit.textContent = "Simpan";
      btnBatal.style.display = "none";
      selBarber.disabled = false;
      inputTanggal.disabled = false;
      inputJumlah.disabled = false;
      inputTanggal.value = todayIso();
      inputJumlah.value = "";
      inputKeterangan.value = "";
      lockedNote.style.display = "none";
      formError.textContent = "";
    }

    function isiFormUntukEdit(k) {
      editingId = k.id;
      const locked = k.sisa < k.jumlah;
      formTitle.textContent = `Edit Kasbon #${k.id}`;
      btnSubmit.textContent = "Simpan Perubahan";
      btnBatal.style.display = "";
      selBarber.value = String(k.barber_id);
      selBarber.disabled = true; // barber kasbon tidak bisa dipindah lewat form edit
      inputTanggal.value = k.tanggal;
      inputTanggal.disabled = locked;
      inputJumlah.value = MugenUI.formatRupiah(k.jumlah);
      inputJumlah.disabled = locked;
      inputKeterangan.value = k.keterangan || "";
      lockedNote.style.display = locked ? "" : "none";
      formError.textContent = "";
      formCard.scrollIntoView({ behavior: "smooth" });
    }

    btnBatal.addEventListener("click", resetForm);

    btnSubmit.addEventListener("click", async () => {
      formError.textContent = "";
      if (!selBarber.value) { formError.textContent = "Pilih karyawan dulu."; return; }
      // PERMINTAAN Owner ("nilai kosong tidak otomatis dianggap 0"):
      // bacaAngkaWajib() -> null kalau field dikosongkan -- field ini
      // cuma relevan kalau sedang BISA diedit (baru, atau edit tanpa
      // terkunci riwayat pembayaran).
      const jumlah = MugenUI.bacaRupiahWajib(inputJumlah);
      if (!inputJumlah.disabled) {
        if (jumlah === null) { formError.textContent = "Jumlah wajib diisi."; return; }
        if (jumlah <= 0) { formError.textContent = "Jumlah harus lebih dari 0."; return; }
      }
      try {
        if (editingId) {
          const body = { keterangan: inputKeterangan.value.trim() };
          if (!inputTanggal.disabled) body.tanggal = inputTanggal.value;
          if (!inputJumlah.disabled) body.jumlah = jumlah;
          // REVISI UI/UX Premium: withButtonLoading() (spinner inline di
          // tombol) menggantikan withLoading() (overlay layar penuh) untuk
          // aksi CRUD rutin -- lihat catatan di ui.js.
          await MugenUI.withButtonLoading(btnSubmit, () => MugenApi.put(`/api/kasbon/${editingId}`, body));
          MugenUI.toast("Kasbon diperbarui.", "success");
        } else {
          await MugenUI.withButtonLoading(btnSubmit, () => MugenApi.post("/api/kasbon", {
            barber_id: Number(selBarber.value), tanggal: inputTanggal.value,
            jumlah, keterangan: inputKeterangan.value.trim(),
          }));
          MugenUI.toast("Kasbon disimpan.", "success");
        }
        resetForm();
        loadList({ senyap: true });
      } catch (e) {
        formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // ---- Daftar ----
    listCard.appendChild(MugenUI.el("h2", {}, "Daftar Kasbon"));
    // Fallback Cetak PDF untuk Hak Akses "Baca" (formCard/tombolPdf di
    // atas tersembunyi untuknya) -- lihat catatan panjang "REVISI UI/UX"
    // di atas.
    if (!bolehEdit) listCard.appendChild(MugenUI.el("div", { style: "margin-bottom:12px;" }, tombolPdf));
    const listBody = MugenUI.el("div");
    listCard.appendChild(listBody);

    function tabelDariRowsAdmin(rows) {
      return MugenUI.buildTable(
        [
          { key: "tanggal", label: "Tanggal", format: MugenUI.formatTanggal },
          { key: "nama_barber", label: "Karyawan" },
          { key: "jumlah", label: "Jumlah", format: MugenUI.formatRupiah },
          { key: "sisa", label: "Sisa", format: MugenUI.formatRupiah },
          { key: "status", label: "Status", format: badgeStatus },
          { key: "keterangan", label: "Keterangan", format: (v) => v || "-" },
          {
            // REVISI UI/UX (lihat catatan panjang di atas): Bayar/Edit/
            // Hapus yang dulu di sini pindah ke DALAM modal "Riwayat" --
            // kolom Aksi baris tabel sekarang HANYA tombol "Riwayat".
            key: "aksi", label: "Aksi", format: (_, r) => {
              return MugenUI.tombolAksi([
                { label: "Riwayat", icon: MugenIcons.clock, onClick: () => bukaModalRiwayat(r) },
              ]);
            },
          },
        ],
        rows,
        { emptyText: "Belum ada Kasbon." },
      );
    }

    // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade)
    // menggantikan pola innerHTML="Memuat..." manual -- lihat catatan di ui.js.
    // REVISI UI/UX (lihat catatan panjang di atas): Filter (Karyawan/
    // Status/Bulan/Tahun) DIHAPUS -- selalu memuat SEMUA kasbon tenant ini,
    // tanpa query string apa pun.
    async function loadList(opts = {}) {
      const url = "/api/kasbon";

      // PERMINTAAN OWNER: lihat catatan panjang di produk.js::loadProdukList()
      // -- pola SAMA PERSIS. Hanya dicek untuk pemuatan AWAL.
      if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("kasbon")) {
        const cached = _ambilDariCache("daftar", MugenState.getUser().id, url);
        if (cached) {
          listBody.innerHTML = "";
          listBody.appendChild(tabelDariRowsAdmin(cached));
          return;
        }
      }

      await MugenUI.refreshInto(listBody, async () => {
        try {
          const data = await MugenApi.get(url);
          const rows = Array.isArray(data) ? data : [];
          _simpanKeCache("daftar", MugenState.getUser().id, url, rows);
          MugenState.tandaiHalamanBersih("kasbon");
          return tabelDariRowsAdmin(rows);
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
      }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 7, rows: 4 } });
    }

    // ---- Modal "Riwayat" (PERMINTAAN Owner, lihat catatan panjang
    // "REVISI UI/UX" di atas fungsi ini) -- SATU tempat gabungan: info +
    // Edit/Hapus kasbon itu sendiri, riwayat pembayaran YANG BISA DIEDIT
    // (koreksi tanggal/jumlah/keterangan salah input), dan form Bayar
    // (pembayaran baru). Dibangun lewat MugenUI.infoModal() (sudah
    // tertutup HANYA lewat ikon X atau klik di luar kotak -- TIDAK ada
    // tombol "Tutup" teks, PERMINTAAN Owner persis begini) -- overlay/box
    // modal itu sendiri dipertahankan selama modal terbuka, HANYA isinya
    // (`wrap`) yang dibongkar-pasang ulang tiap refresh() supaya tidak
    // ada animasi tutup-buka berulang tiap aksi (Bayar/Edit/Edit
    // Riwayat) yang semuanya TERJADI DI DALAM modal yang sama, modal baru
    // benar-benar tertutup saat user sendiri klik X.
    function bukaModalRiwayat(kasbonAwal) {
      const wrap = MugenUI.el("div");
      const modalCtl = MugenUI.infoModal({ title: `Riwayat Kasbon — ${kasbonAwal.nama_barber}`, body: wrap });

      let kasbonSaatIni = kasbonAwal;
      // null = form di bawah dalam mode "Bayar" (pembayaran baru). Berisi
      // {id, tanggal, jumlah, keterangan} = mode "Edit" pembayaran yang
      // sudah ada (diisi tombol Edit per baris riwayat di bawah).
      let editDraft = null;

      async function refresh() {
        // PERBAIKAN (kedipan modal): isi lama TETAP tampil selama data baru diambil; baru dikosongkan
        // sesaat sebelum diganti (sebelumnya dikosongkan dulu, sehingga modal sempat kosong tiap Simpan).
        let kasbon, rows;
        try {
          kasbon = await MugenApi.get(`/api/kasbon/${kasbonSaatIni.id}`);
          rows = await MugenApi.get(`/api/kasbon/${kasbonSaatIni.id}/pembayaran`);
        } catch (e) {
          wrap.innerHTML = "";
          wrap.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
          return;
        }
        wrap.innerHTML = "";
        kasbonSaatIni = kasbon;
        rows = Array.isArray(rows) ? rows : [];

        wrap.appendChild(MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:16px;margin-bottom:12px;" }, [
          infoItemKasbon("Tanggal Kasbon", MugenUI.formatTanggal(kasbon.tanggal)),
          infoItemKasbon("Jumlah", MugenUI.formatRupiah(kasbon.jumlah)),
          infoItemKasbon("Sisa", MugenUI.formatRupiah(kasbon.sisa)),
          infoItemKasbon("Status", null, badgeStatus(kasbon.status)),
        ]));
        if (kasbon.keterangan) wrap.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-bottom:12px;" }, kasbon.keterangan));

        // ---- Edit/Hapus kasbon itu sendiri (PINDAH dari baris tabel
        // Daftar Kasbon ke sini, PERMINTAAN Owner) ----
        if (bolehEdit) {
          const aksiKasbon = MugenUI.el("div", { class: "row", style: "flex:none;margin-bottom:16px;" });
          const btnEditKasbon = MugenUI.el("button", {}, "Edit Kasbon");
          btnEditKasbon.addEventListener("click", () => { modalCtl.close(); isiFormUntukEdit(kasbonSaatIni); });
          aksiKasbon.appendChild(btnEditKasbon);
          if (bolehHapus && kasbon.sisa >= kasbon.jumlah) { // belum ada pembayaran sama sekali
            const btnHapusKasbon = MugenUI.el("button", { class: "btn-danger" }, "Hapus Kasbon");
            btnHapusKasbon.addEventListener("click", async () => {
              if (!(await MugenUI.confirmModal({ message: `Hapus kasbon ${kasbon.nama_barber} tanggal ${kasbon.tanggal}?`, danger: true }))) return;
              try {
                await MugenUI.withButtonLoading(btnHapusKasbon, () => MugenApi.del(`/api/kasbon/${kasbon.id}`));
                MugenUI.toast("Kasbon dihapus.", "success");
                modalCtl.close();
                loadList({ senyap: true });
              } catch (e) {
                MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
              }
            });
            aksiKasbon.appendChild(btnHapusKasbon);
          }
          wrap.appendChild(aksiKasbon);
        }

        // ---- Riwayat Pembayaran (BISA DIEDIT, PERMINTAAN Owner: koreksi
        // kesalahan tanggal bayar tanpa Batalkan+bayar ulang) ----
        wrap.appendChild(MugenUI.el("h3", {}, "Riwayat Pembayaran"));
        wrap.appendChild(MugenUI.buildTable(
          [
            { key: "tanggal", label: "Tanggal", format: MugenUI.formatTanggal },
            { key: "jumlah", label: "Jumlah", format: MugenUI.formatRupiah },
            { key: "sumber", label: "Sumber", format: (v) => v === "potong_gaji" ? "Potong Gaji" : "Manual" },
            { key: "keterangan", label: "Keterangan", format: (v) => v || "-" },
            ...(bolehEdit ? [{
              key: "aksi", label: "Aksi", format: (_, p) => {
                if (p.sumber !== "manual") return ""; // potong_gaji dikoreksi lewat Slip Gaji, bukan di sini
                return MugenUI.tombolAksi([
                  {
                    label: "Edit", icon: MugenIcons.pensil, onClick: () => {
                      editDraft = { id: p.id, tanggal: p.tanggal, jumlah: p.jumlah, keterangan: p.keterangan || "" };
                      refresh();
                    },
                  },
                ]);
              },
            }] : []),
          ],
          rows,
          { emptyText: "Belum ada pembayaran." },
        ));

        // ---- Form Bayar (pembayaran baru) / Edit (pembayaran yang sudah
        // ada, kalau editDraft terisi lewat tombol Edit di atas) ----
        if (bolehEdit) {
          wrap.appendChild(MugenUI.el("h3", {}, editDraft ? `Edit Pembayaran #${editDraft.id}` : "Bayar Kasbon"));
          const inputTgl = MugenUI.el("input", { type: "date", value: editDraft ? editDraft.tanggal : todayIso(), max: todayIso() });
          const inputJml = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
          MugenUI.attachNumericKeypad(inputJml, { rupiah: true });
          inputJml.value = MugenUI.formatRupiah(editDraft ? editDraft.jumlah : kasbon.sisa);
          const inputKet = MugenUI.el("input", { type: "text", placeholder: "Opsional" });
          inputKet.value = editDraft ? editDraft.keterangan : "";
          const errBayar = MugenUI.el("div", { class: "login-error" });
          const btnSimpanBayar = MugenUI.el("button", { class: "btn-primary" }, editDraft ? "Simpan Perubahan" : "Simpan Pembayaran");
          const btnBatalEditBayar = MugenUI.el("button", { style: editDraft ? "" : "display:none;" }, "Batal");
          btnBatalEditBayar.addEventListener("click", () => { editDraft = null; refresh(); });

          wrap.appendChild(MugenUI.el("label", {}, "Tanggal Bayar"));
          wrap.appendChild(inputTgl);
          wrap.appendChild(MugenUI.el("label", {}, "Jumlah (Rp)"));
          wrap.appendChild(inputJml);
          wrap.appendChild(MugenUI.el("label", {}, "Keterangan"));
          wrap.appendChild(inputKet);
          wrap.appendChild(errBayar);
          wrap.appendChild(MugenUI.el("div", { style: "margin-top:12px;" }, [btnSimpanBayar, btnBatalEditBayar]));

          btnSimpanBayar.addEventListener("click", async () => {
            errBayar.textContent = "";
            const jumlahInput = MugenUI.bacaRupiahWajib(inputJml);
            if (jumlahInput === null) { errBayar.textContent = "Jumlah wajib diisi."; return; }
            if (jumlahInput <= 0) { errBayar.textContent = "Jumlah harus lebih dari 0."; return; }
            try {
              if (editDraft) {
                await MugenUI.withButtonLoading(btnSimpanBayar, () => MugenApi.put(`/api/kasbon/pembayaran/${editDraft.id}`, {
                  tanggal: inputTgl.value, jumlah: jumlahInput, keterangan: inputKet.value.trim(),
                }));
                MugenUI.toast("Riwayat pembayaran diperbarui.", "success");
                editDraft = null;
              } else {
                // REVISI UI/UX Premium: withButtonLoading() (spinner inline
                // di tombol) menggantikan withLoading() (overlay layar penuh).
                const hasil = await MugenUI.withButtonLoading(btnSimpanBayar, () => MugenApi.post(`/api/kasbon/${kasbonSaatIni.id}/pembayaran`, {
                  tanggal: inputTgl.value, jumlah: jumlahInput, keterangan: inputKet.value.trim(),
                }));
                MugenUI.toast("Pembayaran kasbon disimpan.", "success");
                // BUGFIX "Rekap masih loading penuh setelah Bayar Kasbon"
                // (PERMINTAAN Owner): suntik diam-diam baris "Kasbon
                // Dibayar" ke cache Rekap Transaksi -- lihat kasbon_db.py::
                // bayar_kasbon() untuk shape `hasil.pembayaran` dan
                // pages/rekap.js::suntikBarisKasbon() untuk detail
                // lengkapnya. TIDAK ada suntik serupa untuk jalur Edit di
                // atas -- cache Rekap Transaksi cukup ditandai basi lewat
                // hook mutasi generik api.js (PUT /api/kasbon/pembayaran/
                // {id} tidak cocok pola presisi mana pun di sana), fetch
                // ulang SEKALI begitu dibuka lagi.
                if (typeof PageRekap !== "undefined" && typeof PageRekap.suntikBarisKasbon === "function") {
                  PageRekap.suntikBarisKasbon(hasil.pembayaran);
                }
              }
              await refresh();
              loadList({ senyap: true });
            } catch (e) {
              errBayar.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
            }
          });
        }
      }

      refresh();
    }

    function infoItemKasbon(label, text, node) {
      return MugenUI.el("div", {}, [
        MugenUI.el("div", { class: "subtitle" }, label),
        node || MugenUI.el("div", { style: "font-weight:600;" }, text),
      ]);
    }

    resetForm();
    loadList({ bisaDariCache: true });
  }

  async function render(root) {
    const user = MugenState.getUser();
    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Kasbon Karyawan", MugenIcons.karyawan));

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
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageKasbon begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageKasbon = PageKasbon;
