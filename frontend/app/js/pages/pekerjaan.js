// pages/pekerjaan.js — FITUR Kru (OB): checklist Jobdesk harian.
// Kru (akun staff+barber_id, lihat auth.require_kru) -- tab "Checklist Hari
// Ini" (centang pekerjaan miliknya), "Riwayat Pekerjaan" (miliknya sendiri),
// "Laporan Aktivitas" (ringkasan absensi+pekerjaan per periode).
// Owner/Admin (izin_pekerjaan_kelola) -- tab "Kelola Pekerjaan" (CRUD
// master jobdesk + tugaskan ke Kru + pantau checklist semua Kru hari ini),
// "Riwayat Pekerjaan" (SEMUA Kru, bisa difilter per karyawan/tanggal).
// Perlindungan sesungguhnya tetap di backend (routers/jobdesk.py).

const PagePekerjaan = (() => {
  function _adalahKru(user) {
    return user.role === "staff" && user.barber_id != null;
  }

  async function render(root) {
    root.innerHTML = "";
    const user = MugenState.getUser();
    root.appendChild(MugenUI.pageTitle("Pekerjaan", MugenIcons.pekerjaan));

    const isKru = _adalahKru(user);
    let bolehKelola = false;
    try {
      bolehKelola = await MugenMenuAccess.has("izin_pekerjaan_kelola");
    } catch (e) { /* fail-open sudah ditangani MugenMenuAccess.has() sendiri */ }

    const tabItems = [];
    if (isKru) tabItems.push({ key: "checklist", label: "Checklist Hari Ini" });
    if (bolehKelola) tabItems.push({ key: "kelola", label: "Kelola Pekerjaan" });
    tabItems.push({ key: "riwayat", label: "Riwayat Pekerjaan" });
    if (isKru) tabItems.push({ key: "laporan", label: "Laporan Aktivitas" });

    if (!tabItems.length) {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }

    const body = MugenUI.el("div");
    const tabsCtl = MugenUI.tabs(tabItems, { onChange: renderBody });
    root.appendChild(tabsCtl.bar);
    root.appendChild(body);
    requestAnimationFrame(tabsCtl.moveIndicator);

    async function renderBody(activeTab) {
      body.innerHTML = "";
      if (activeTab === "checklist") await renderChecklist(body);
      else if (activeTab === "kelola") await renderKelola(body);
      else if (activeTab === "riwayat") await renderRiwayat(body, bolehKelola);
      else if (activeTab === "laporan") await renderLaporan(body);
    }
    await renderBody(tabsCtl.active);
  }

  // ============================= Kru: Checklist Hari Ini =============================

  async function renderChecklist(root) {
    const card = MugenUI.el("div", { class: "card" });
    root.appendChild(card);
    card.appendChild(MugenUI.el("h2", {}, "Checklist Hari Ini"));
    const listEl = MugenUI.el("div");
    card.appendChild(listEl);

    async function muat() {
      await MugenUI.refreshInto(listEl, async () => {
        let checklist;
        try {
          checklist = await MugenApi.get("/api/jobdesk/checklist-saya");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        if (!checklist.length) return MugenUI.emptyState("Belum ada pekerjaan yang ditugaskan Owner untuk Anda.");
        const wrap = MugenUI.el("div");
        for (const item of checklist) {
          const baris = MugenUI.el("label", {
            class: "row", style: "align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);",
          });
          const checkbox = MugenUI.el("input", { type: "checkbox" });
          checkbox.checked = item.selesai;
          checkbox.disabled = item.selesai;
          baris.appendChild(checkbox);
          const teks = MugenUI.el("span", { style: item.selesai ? "text-decoration:line-through;color:var(--text-muted);" : "" },
            item.nama + (item.selesai ? ` (selesai ${item.selesai_at.slice(11, 16)})` : ""));
          baris.appendChild(teks);
          checkbox.addEventListener("change", async () => {
            if (!checkbox.checked) { checkbox.checked = true; return; }
            checkbox.disabled = true;
            try {
              await MugenApi.post(`/api/jobdesk/${item.id}/selesai`, {});
              MugenUI.toast("Pekerjaan ditandai selesai.", "success");
              muat();
            } catch (e) {
              checkbox.checked = false;
              checkbox.disabled = false;
              MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
            }
          });
          wrap.appendChild(baris);
        }
        return wrap;
      }, { skeleton: { kind: "table", cols: 1, rows: 4 } });
    }
    await muat();
  }

  // ============================= Owner/Admin: Kelola Pekerjaan =============================

  async function renderKelola(root) {
    const formCard = MugenUI.el("div", { class: "card" });
    const listCard = MugenUI.el("div", { class: "card" });
    const pantauCard = MugenUI.el("div", { class: "card" });
    root.appendChild(formCard);
    root.appendChild(listCard);
    root.appendChild(pantauCard);

    let daftarKru = [];
    try {
      daftarKru = await MugenApi.get("/api/jobdesk/daftar-kru");
    } catch (e) { /* kalau gagal, dropdown Kru kosong -- CRUD nama/aktif tetap jalan */ }

    let editingId = null;
    formCard.appendChild(MugenUI.el("h2", {}, "Tambah Pekerjaan"));
    const formTitle = formCard.lastChild;
    const inputNama = MugenUI.el("input", { type: "text", placeholder: "mis. Menyapu area barbershop" });
    const selKru = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "— Belum ditugaskan —"),
      ...daftarKru.map((k) => MugenUI.el("option", { value: String(k.id) }, k.nama)),
    ]);
    const btnSubmit = MugenUI.el("button", { class: "btn-primary" }, "Simpan");
    const btnBatal = MugenUI.el("button", { style: "display:none;" }, "Batal Edit");
    const formError = MugenUI.el("div", { class: "login-error" });

    formCard.appendChild(MugenUI.el("label", {}, "Nama Pekerjaan"));
    formCard.appendChild(inputNama);
    formCard.appendChild(MugenUI.el("label", {}, "Tugaskan ke Kru"));
    formCard.appendChild(selKru);
    formCard.appendChild(formError);
    formCard.appendChild(MugenUI.el("div", { class: "row", style: "flex:none;margin-top:12px;" }, [btnSubmit, btnBatal]));

    function resetForm() {
      editingId = null;
      formTitle.textContent = "Tambah Pekerjaan";
      btnSubmit.textContent = "Simpan";
      btnBatal.style.display = "none";
      inputNama.value = "";
      selKru.value = "";
      formError.textContent = "";
    }
    btnBatal.addEventListener("click", resetForm);

    btnSubmit.addEventListener("click", async () => {
      formError.textContent = "";
      if (!inputNama.value.trim()) { formError.textContent = "Nama pekerjaan tidak boleh kosong."; return; }
      const barber_id = selKru.value ? Number(selKru.value) : null;
      try {
        await MugenUI.withButtonLoading(btnSubmit, async () => {
          if (editingId) {
            await MugenApi.put(`/api/jobdesk/${editingId}`, {
              nama: inputNama.value.trim(), barber_id, hapus_penugasan: !barber_id,
            });
            MugenUI.toast("Pekerjaan diperbarui.", "success");
          } else {
            await MugenApi.post("/api/jobdesk", { nama: inputNama.value.trim(), barber_id });
            MugenUI.toast("Pekerjaan ditambahkan.", "success");
          }
        });
        resetForm();
        loadList();
      } catch (e) {
        formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    listCard.appendChild(MugenUI.el("h2", {}, "Daftar Pekerjaan"));
    const listBody = MugenUI.el("div");
    listCard.appendChild(listBody);

    const namaKru = {};
    for (const k of daftarKru) namaKru[k.id] = k.nama;

    function tabelPekerjaan(rows) {
      return MugenUI.buildTable([
        { key: "nama", label: "Nama" },
        { key: "barber_id", label: "Ditugaskan ke", format: (v) => v ? (namaKru[v] || "(karyawan dihapus)") : "— Belum ditugaskan —" },
        { key: "aktif", label: "Status", format: (v) => MugenUI.el("span", { class: "badge" + (v ? "" : " badge-libur") }, v ? "Aktif" : "Nonaktif") },
        {
          key: "aksi", label: "Aksi", format: (_, r) => {
            const btnEdit = MugenUI.el("button", {}, "Edit");
            btnEdit.addEventListener("click", () => {
              editingId = r.id;
              formTitle.textContent = `Edit Pekerjaan #${r.id}`;
              btnSubmit.textContent = "Simpan Perubahan";
              btnBatal.style.display = "";
              inputNama.value = r.nama;
              selKru.value = r.barber_id ? String(r.barber_id) : "";
              formError.textContent = "";
              formCard.scrollIntoView({ behavior: "smooth" });
            });
            const btnToggle = MugenUI.el("button", {}, r.aktif ? "Nonaktifkan" : "Aktifkan");
            btnToggle.addEventListener("click", async () => {
              try {
                await MugenApi.put(`/api/jobdesk/${r.id}`, { aktif: !r.aktif });
                loadList();
              } catch (e) {
                MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
              }
            });
            const btnHapus = MugenUI.el("button", {}, "Hapus");
            btnHapus.addEventListener("click", async () => {
              const ok = await MugenUI.confirmModal({
                title: "Hapus Pekerjaan",
                message: `Hapus pekerjaan "${r.nama}" permanen? Riwayat yang sudah ada tetap tersimpan.`,
                confirmText: "Ya, Hapus",
              });
              if (!ok) return;
              try {
                await MugenApi.del(`/api/jobdesk/${r.id}`);
                MugenUI.toast("Pekerjaan dihapus.", "success");
                loadList();
              } catch (e) {
                MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
              }
            });
            return MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:6px;" }, [btnEdit, btnToggle, btnHapus]);
          },
        },
      ], rows, { emptyText: "Belum ada pekerjaan. Tambahkan lewat form di atas." });
    }

    async function loadList() {
      await MugenUI.refreshInto(listBody, async () => {
        let rows;
        try {
          rows = await MugenApi.get("/api/jobdesk");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        return tabelPekerjaan(rows);
      }, { skeleton: { kind: "table", cols: 4, rows: 3 } });
    }
    await loadList();

    // ---- Pantauan Owner: checklist hari ini SEMUA Kru sekaligus (ketentuan
    // Dashboard Owner -- "pekerjaan selesai/belum selesai, nama Kru yang
    // menyelesaikan, waktu aktual penyelesaian"). Pakai endpoint yang sudah
    // ada (GET /api/jobdesk/checklist/{barber_id}), satu panggilan per Kru.
    pantauCard.appendChild(MugenUI.el("h2", {}, "Checklist Hari Ini — Semua Kru"));
    const pantauBody = MugenUI.el("div");
    pantauCard.appendChild(pantauBody);

    async function muatPantauan() {
      await MugenUI.refreshInto(pantauBody, async () => {
        if (!daftarKru.length) return MugenUI.emptyState("Belum ada karyawan Kru.");
        const hasil = await Promise.all(daftarKru.map(async (k) => {
          try {
            return { kru: k, checklist: await MugenApi.get(`/api/jobdesk/checklist/${k.id}`) };
          } catch (e) {
            return { kru: k, checklist: null };
          }
        }));
        const wrap = MugenUI.el("div");
        for (const { kru, checklist } of hasil) {
          const sub = MugenUI.el("div", { style: "margin-bottom:18px;" });
          const jumlahSelesai = checklist ? checklist.filter((c) => c.selesai).length : 0;
          sub.appendChild(MugenUI.el("h3", {}, `${kru.nama} (${jumlahSelesai}/${checklist ? checklist.length : 0} selesai)`));
          if (!checklist) {
            sub.appendChild(MugenUI.errorState("Gagal memuat checklist Kru ini."));
          } else if (!checklist.length) {
            sub.appendChild(MugenUI.emptyState("Belum ada pekerjaan ditugaskan ke Kru ini."));
          } else {
            sub.appendChild(MugenUI.buildTable([
              { key: "nama", label: "Pekerjaan" },
              {
                key: "selesai", label: "Status",
                format: (v) => MugenUI.el("span", { class: "badge" + (v ? "" : " badge-libur") }, v ? "Selesai" : "Belum Selesai"),
              },
              { key: "selesai_at", label: "Waktu Selesai", format: (v) => v ? v.slice(11, 16) : "-" },
            ], checklist));
          }
          wrap.appendChild(sub);
        }
        return wrap;
      }, { skeleton: { kind: "table", cols: 3, rows: 4 } });
    }
    await muatPantauan();
  }

  // ============================= Riwayat Pekerjaan =============================

  async function renderRiwayat(root, bolehKelola) {
    const card = MugenUI.el("div", { class: "card" });
    root.appendChild(card);
    card.appendChild(MugenUI.el("h2", {}, "Riwayat Pekerjaan"));

    let daftarKru = [];
    if (bolehKelola) {
      try {
        daftarKru = await MugenApi.get("/api/jobdesk/daftar-kru");
      } catch (e) { /* filter karyawan opsional, tetap tampil tanpa filter kalau gagal */ }
    }

    const filterRow = MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:10px;margin-bottom:12px;" });
    let selKaryawan = null;
    if (bolehKelola) {
      selKaryawan = MugenUI.el("select", {}, [
        MugenUI.el("option", { value: "" }, "Semua Kru"),
        ...daftarKru.map((k) => MugenUI.el("option", { value: String(k.id) }, k.nama)),
      ]);
      filterRow.appendChild(selKaryawan);
    }
    const inputDari = MugenUI.el("input", { type: "date" });
    const inputSampai = MugenUI.el("input", { type: "date" });
    const btnFilter = MugenUI.el("button", {}, "Terapkan Filter");
    filterRow.appendChild(inputDari);
    filterRow.appendChild(inputSampai);
    filterRow.appendChild(btnFilter);
    card.appendChild(filterRow);

    const listBody = MugenUI.el("div");
    card.appendChild(listBody);

    function tabelRiwayat(rows) {
      const kolom = [
        { key: "tanggal", label: "Tanggal" },
        { key: "nama_snapshot", label: "Pekerjaan" },
        { key: "selesai_at", label: "Waktu Selesai", format: (v) => v ? v.slice(11, 16) : "-" },
      ];
      if (bolehKelola) kolom.splice(1, 0, { key: "nama_barber", label: "Kru" });
      return MugenUI.buildTable(kolom, rows, { emptyText: "Belum ada riwayat pekerjaan." });
    }

    async function muat() {
      await MugenUI.refreshInto(listBody, async () => {
        const endpoint = bolehKelola ? "/api/jobdesk/riwayat" : "/api/jobdesk/riwayat-saya";
        const params = new URLSearchParams();
        if (bolehKelola && selKaryawan.value) params.set("barber_id", selKaryawan.value);
        if (inputDari.value) params.set("tanggal_dari", inputDari.value);
        if (inputSampai.value) params.set("tanggal_sampai", inputSampai.value);
        const qs = params.toString();
        let rows;
        try {
          rows = await MugenApi.get(endpoint + (qs ? `?${qs}` : ""));
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        return tabelRiwayat(rows);
      }, { skeleton: { kind: "table", cols: bolehKelola ? 4 : 3, rows: 4 } });
    }
    btnFilter.addEventListener("click", muat);
    await muat();
  }

  // ============================= Kru: Laporan Aktivitas =============================

  async function renderLaporan(root) {
    const card = MugenUI.el("div", { class: "card" });
    root.appendChild(card);
    card.appendChild(MugenUI.el("h2", {}, "Laporan Aktivitas"));
    card.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Ringkasan absensi (check-in/out) dan jumlah pekerjaan selesai per hari."));

    const hariIni = new Date();
    const awalBulan = new Date(hariIni.getFullYear(), hariIni.getMonth(), 1);
    const filterRow = MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:10px;margin:12px 0;" });
    const inputDari = MugenUI.el("input", { type: "date", value: awalBulan.toISOString().slice(0, 10) });
    const inputSampai = MugenUI.el("input", { type: "date", value: hariIni.toISOString().slice(0, 10) });
    const btnFilter = MugenUI.el("button", {}, "Terapkan");
    filterRow.appendChild(inputDari);
    filterRow.appendChild(inputSampai);
    filterRow.appendChild(btnFilter);
    card.appendChild(filterRow);

    const listBody = MugenUI.el("div");
    card.appendChild(listBody);

    async function muat() {
      await MugenUI.refreshInto(listBody, async () => {
        let rows;
        try {
          rows = await MugenApi.get(`/api/jobdesk/laporan-aktivitas-saya?tanggal_dari=${inputDari.value}&tanggal_sampai=${inputSampai.value}`);
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        return MugenUI.buildTable([
          { key: "tanggal", label: "Tanggal" },
          { key: "check_in_at", label: "Check In", format: (v) => v ? v.slice(11, 16) : "-" },
          { key: "check_out_at", label: "Check Out", format: (v) => v ? v.slice(11, 16) : "-" },
          { key: "jumlah_pekerjaan_selesai", label: "Pekerjaan Selesai" },
        ], rows, { emptyText: "Belum ada aktivitas di periode ini." });
      }, { skeleton: { kind: "table", cols: 4, rows: 4 } });
    }
    btnFilter.addEventListener("click", muat);
    await muat();
  }

  return { render };
})();

window.PagePekerjaan = PagePekerjaan;
