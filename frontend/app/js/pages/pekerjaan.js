// pages/pekerjaan.js — FITUR Kru (OB): checklist Jobdesk harian ("Operasional
// Kru" di sidebar, lihat nav.js).
// Kru (akun staff+barber_id, lihat auth.require_kru) -- tab "Checklist Hari
// Ini" (centang pekerjaan miliknya), "Riwayat Pekerjaan" (miliknya sendiri).
// Owner/Admin (izin_pekerjaan_kelola) -- tab "Kelola Pekerjaan" (CRUD
// master jobdesk + tugaskan ke Kru + pantau checklist semua Kru hari ini),
// "Riwayat Pekerjaan" (SEMUA Kru, bisa difilter per karyawan/tanggal).
// Perlindungan sesungguhnya tetap di backend (routers/jobdesk.py).
//
// PERMINTAAN Owner: tab "Laporan Aktivitas" DIHAPUS TOTAL (dianggap tidak
// berguna) -- bukan disembunyikan, endpoint backend-nya (GET /api/jobdesk/
// laporan-aktivitas-saya) & izin_laporan_aktivitas_lihat juga sudah dihapus.
//
// REVISI (PERMINTAAN Owner): jenis pekerjaan "Berkala" (dicentang ULANG
// tiap interval tertentu, mis. tiap 2 jam) di samping "Satu Kali Sehari"
// yang sudah ada -- backend (jobdesk_db.py) yang menghitung status 4 nilai
// per periode (bisa_dikerjakan/belum_waktunya/selesai/terlewat), halaman
// ini murni menampilkan apa adanya (TIDAK ada hitung mundur/waktu di sisi
// klien). Checklist berkala tampil di ATAS checklist satu kali (urutan
// dari backend, TIDAK diubah di sini).
//
// REVISI LANJUTAN (PERMINTAAN Owner: "jangan tampilkan setiap periode
// sebagai baris terpisah"): tab "Checklist Hari Ini" sekarang
// MENGELOMPOKKAN baris API (satu baris/periode, dari backend, TIDAK
// diubah -- lihat _kelompokkanChecklist()) jadi SATU kartu per jobdesk
// berkala (_kartuBerkala()) -- satu checkbox utk periode yang SEDANG
// AKTIF/berikutnya saja, ringkasan jumlah terlewat, dan "Lihat detail"
// utk membuka daftar SEMUA periode (dibaca apa adanya dari data yang
// SAMA, tidak ada data yang hilang/disembunyikan permanen). Pekerjaan
// 'satu_kali' TETAP baris sederhana seperti sebelumnya (_barisChecklist(),
// TIDAK disentuh) -- grouping HANYA berubah TAMPILAN, endpoint & validasi
// backend (routers/jobdesk.py, jobdesk_db.py) SAMA SEKALI TIDAK berubah.

const PagePekerjaan = (() => {
  function _formatInterval(menit) {
    if (!menit) return "-";
    return menit % 60 === 0 ? `${menit / 60} jam` : `${menit} menit`;
  }

  const LABEL_STATUS = {
    selesai: "Selesai", terlewat: "Terlewat",
    bisa_dikerjakan: "Bisa Dikerjakan", belum_waktunya: "Belum Waktunya",
  };
  const BADGE_STATUS = {
    selesai: "badge-success", terlewat: "badge-warning", belum_waktunya: "badge-libur",
  };

  function badgeStatusPeriode(status) {
    const cls = BADGE_STATUS[status] || "";
    return MugenUI.el("span", { class: "badge" + (cls ? " " + cls : "") }, LABEL_STATUS[status] || status);
  }

  function _adalahKru(user) {
    return user.role === "staff" && user.barber_id != null;
  }

  async function render(root) {
    root.innerHTML = "";
    const user = MugenState.getUser();
    root.appendChild(MugenUI.pageTitle("Operasional Kru", MugenIcons.pekerjaan));

    const isKru = _adalahKru(user);
    let bolehKelola = false;
    try {
      bolehKelola = await MugenMenuAccess.has("izin_pekerjaan_kelola");
    } catch (e) { /* fail-open sudah ditangani MugenMenuAccess.has() sendiri */ }

    const tabItems = [];
    if (isKru) tabItems.push({ key: "checklist", label: "Checklist Hari Ini" });
    if (bolehKelola) tabItems.push({ key: "kelola", label: "Kelola Pekerjaan" });
    tabItems.push({ key: "riwayat", label: "Riwayat Pekerjaan" });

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
    }
    await renderBody(tabsCtl.active);
  }

  // ============================= Kru: Checklist Hari Ini =============================

  // Satu baris checklist -- item.status salah satu dari "bisa_dikerjakan"/
  // "belum_waktunya"/"selesai"/"terlewat" (dihitung backend, TIDAK ada
  // logika waktu di sisi klien sama sekali). `item.id` adalah jobdesk_id
  // yang SAMA utk semua baris periode jobdesk berkala yang sama -- backend
  // (tandai_selesai()) sendiri yang menentukan periode mana yang aktif
  // SEKARANG, jadi aman dipanggil apa adanya: HANYA baris berstatus
  // "bisa_dikerjakan" yang checkbox-nya aktif, jadi tidak pernah ambigu
  // periode mana yang dimaksud.
  function _barisChecklist(item, muatUlang) {
    const baris = MugenUI.el("label", {
      class: "row", style: "align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);",
    });
    const checkbox = MugenUI.el("input", { type: "checkbox" });
    checkbox.checked = item.status === "selesai";
    checkbox.disabled = item.status !== "bisa_dikerjakan";
    baris.appendChild(checkbox);

    const labelJam = item.periode_mulai ? `${item.periode_mulai}–${item.periode_selesai} ` : "";
    let teksEl;
    if (item.status === "selesai") {
      teksEl = MugenUI.el("span", { style: "text-decoration:line-through;color:var(--text-muted);" },
        `${labelJam}${item.nama} (selesai ${item.selesai_at.slice(11, 16)})`);
    } else if (item.status === "terlewat") {
      teksEl = MugenUI.el("span", {}, [`${labelJam}${item.nama} `, badgeStatusPeriode("terlewat")]);
    } else if (item.status === "belum_waktunya") {
      teksEl = MugenUI.el("span", { style: "color:var(--text-muted);" }, `${labelJam}${item.nama}`);
    } else {
      teksEl = MugenUI.el("span", {}, `${labelJam}${item.nama}`);
    }
    baris.appendChild(teksEl);

    checkbox.addEventListener("change", async () => {
      if (!checkbox.checked) { checkbox.checked = true; return; }
      checkbox.disabled = true;
      try {
        await MugenApi.post(`/api/jobdesk/${item.id}/selesai`, {});
        MugenUI.toast("Pekerjaan ditandai selesai.", "success");
        muatUlang();
      } catch (e) {
        checkbox.checked = false;
        checkbox.disabled = false;
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    });
    return baris;
  }

  // Kelompokkan baris API (satu baris/periode utk jobdesk berkala, satu
  // baris polos utk satu_kali, lihat jobdesk_db.py::get_checklist_hari_
  // ini()) jadi satu grup PER jobdesk (`item.id` SAMA utk semua periode
  // jobdesk berkala yang sama) -- urutan grup mengikuti urutan baris
  // PERTAMA kali muncul (backend SUDAH mengurutkan berkala dulu baru
  // satu_kali, jadi urutan grup otomatis ikut itu, TIDAK perlu diurut
  // ulang di sini).
  function _kelompokkanChecklist(checklist) {
    const urutanId = [];
    const map = new Map();
    for (const item of checklist) {
      if (!map.has(item.id)) {
        map.set(item.id, { id: item.id, nama: item.nama, jenis: item.jenis, items: [] });
        urutanId.push(item.id);
      }
      map.get(item.id).items.push(item);
    }
    return urutanId.map((id) => map.get(id));
  }

  // Satu baris READ-ONLY (tanpa checkbox) di dalam panel "Lihat detail" --
  // dipakai utk melihat SEMUA periode (selesai/terlewat/belum_waktunya)
  // satu jobdesk berkala tanpa kehilangan catatannya, walau cuma SATU
  // checkbox aktif yang ditampilkan di kartu (menghindari dua elemen
  // interaktif terikat ke aksi "tandai selesai" yang sama).
  function _barisDetailPeriode(item) {
    const baris = MugenUI.el("div", {
      class: "row", style: "align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid var(--border);font-size:13px;",
    });
    baris.appendChild(MugenUI.el("span", { style: "color:var(--text-muted);min-width:100px;" },
      `${item.periode_mulai}–${item.periode_selesai}`));
    if (item.status === "selesai") {
      baris.appendChild(MugenUI.el("span", {}, `Selesai (${item.selesai_at.slice(11, 16)})`));
    } else {
      baris.appendChild(badgeStatusPeriode(item.status));
    }
    return baris;
  }

  // Satu KARTU per jobdesk berkala (PERMINTAAN Owner: "jangan tampilkan
  // setiap periode sebagai baris terpisah") -- SATU checkbox utk periode
  // yang SEDANG AKTIF ("bisa_dikerjakan"); kalau tidak ada yang aktif
  // sekarang, checkbox mewakili periode BERIKUTNYA ("belum_waktunya"
  // paling awal) dalam keadaan disabled+redup; kalau SEMUA periode hari
  // itu sudah tutup (selesai/terlewat semua), tidak ada checkbox sama
  // sekali, cuma keterangan ringkas. Ringkasan jumlah terlewat + tombol
  // "Lihat detail" (daftar SEMUA periode, lihat _barisDetailPeriode())
  // SELALU tersedia -- data periode TIDAK PERNAH hilang, cuma tidak jadi
  // baris terpisah di tampilan utama.
  function _kartuBerkala(grup, muatUlang) {
    const { nama, items } = grup;
    const card = MugenUI.el("div", { class: "card", style: "margin-bottom:10px;" });

    const aktif = items.find((i) => i.status === "bisa_dikerjakan");
    const berikutnya = !aktif ? items.find((i) => i.status === "belum_waktunya") : null;
    const tampil = aktif || berikutnya;

    const headerRow = MugenUI.el("label", { class: "row", style: "align-items:center;gap:10px;" });
    let checkbox = null;
    if (tampil) {
      checkbox = MugenUI.el("input", { type: "checkbox" });
      checkbox.disabled = !aktif;
      headerRow.appendChild(checkbox);
    }
    const labelJam = tampil ? ` (${tampil.periode_mulai}–${tampil.periode_selesai})` : "";
    headerRow.appendChild(MugenUI.el("span", { style: (tampil && !aktif) ? "color:var(--text-muted);" : "" },
      `${nama}${labelJam}`));
    card.appendChild(headerRow);

    if (!tampil) {
      card.appendChild(MugenUI.el("div", { style: "color:var(--text-muted);font-size:13px;margin-top:4px;" },
        "Semua periode hari ini sudah selesai/berakhir."));
    }

    const selesaiCount = items.filter((i) => i.status === "selesai").length;
    const terlewatCount = items.filter((i) => i.status === "terlewat").length;
    const ringkasan = MugenUI.el("div", {
      style: "font-size:13px;margin-top:8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;",
    });
    ringkasan.appendChild(MugenUI.el("span", { style: "color:var(--text-muted);" },
      `${selesaiCount}/${items.length} periode selesai`));
    if (terlewatCount > 0) {
      ringkasan.appendChild(MugenUI.el("span", { class: "badge badge-warning" }, `${terlewatCount} periode terlewat`));
    }
    const btnDetail = MugenUI.el("button", { type: "button", style: "font-size:13px;padding:3px 12px;" }, "Lihat detail");
    ringkasan.appendChild(btnDetail);
    card.appendChild(ringkasan);

    const detailWrap = MugenUI.el("div", {
      style: "display:none;margin-top:10px;border-top:1px solid var(--border);padding-top:8px;",
    });
    card.appendChild(detailWrap);
    let detailDibuka = false;
    btnDetail.addEventListener("click", () => {
      detailDibuka = !detailDibuka;
      detailWrap.style.display = detailDibuka ? "" : "none";
      btnDetail.textContent = detailDibuka ? "Sembunyikan detail" : "Lihat detail";
      if (detailDibuka && !detailWrap.childElementCount) {
        for (const it of items) detailWrap.appendChild(_barisDetailPeriode(it));
      }
    });

    if (aktif && checkbox) {
      checkbox.addEventListener("change", async () => {
        if (!checkbox.checked) { checkbox.checked = true; return; }
        checkbox.disabled = true;
        try {
          await MugenApi.post(`/api/jobdesk/${aktif.id}/selesai`, {});
          MugenUI.toast("Pekerjaan ditandai selesai.", "success");
          muatUlang();
        } catch (e) {
          checkbox.checked = false;
          checkbox.disabled = false;
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });
    }
    return card;
  }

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
        for (const grup of _kelompokkanChecklist(checklist)) {
          wrap.appendChild(grup.jenis === "berkala" ? _kartuBerkala(grup, muat) : _barisChecklist(grup.items[0], muat));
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
    // REVISI (PERMINTAAN Owner: jenis "Berkala"): "Jenis Pekerjaan" + (kalau
    // Berkala) jam mulai pengulangan + interval (angka + satuan menit/jam,
    // dikonversi ke menit sebelum dikirim -- backend HANYA menyimpan menit).
    const selJenis = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "satu_kali" }, "Satu Kali Sehari"),
      MugenUI.el("option", { value: "berkala" }, "Berkala (berulang per interval)"),
    ]);
    const selKru = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "— Belum ditugaskan —"),
      ...daftarKru.map((k) => MugenUI.el("option", { value: String(k.id) }, k.nama)),
    ]);
    const inputJamMulai = MugenUI.el("input", { type: "time" });
    const inputIntervalAngka = MugenUI.el("input", { type: "number", min: "1", style: "width:90px;" });
    const selIntervalSatuan = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "menit" }, "Menit"),
      MugenUI.el("option", { value: "jam" }, "Jam"),
    ]);
    const wrapBerkala = MugenUI.el("div", { style: "display:none;" }, [
      MugenUI.el("label", {}, "Jam Mulai Pengulangan"),
      inputJamMulai,
      MugenUI.el("label", {}, "Interval Pengulangan"),
      MugenUI.el("div", { class: "row", style: "flex:none;gap:8px;" }, [inputIntervalAngka, selIntervalSatuan]),
    ]);
    const btnSubmit = MugenUI.el("button", { class: "btn-primary" }, "Simpan");
    const btnBatal = MugenUI.el("button", { style: "display:none;" }, "Batal Edit");
    const formError = MugenUI.el("div", { class: "login-error" });

    formCard.appendChild(MugenUI.el("label", {}, "Nama Pekerjaan"));
    formCard.appendChild(inputNama);
    formCard.appendChild(MugenUI.el("label", {}, "Jenis Pekerjaan"));
    formCard.appendChild(selJenis);
    formCard.appendChild(MugenUI.el("label", {}, "Tugaskan ke Kru"));
    formCard.appendChild(selKru);
    formCard.appendChild(wrapBerkala);
    formCard.appendChild(formError);
    formCard.appendChild(MugenUI.el("div", { class: "row", style: "flex:none;margin-top:12px;" }, [btnSubmit, btnBatal]));

    selJenis.addEventListener("change", () => {
      wrapBerkala.style.display = selJenis.value === "berkala" ? "" : "none";
    });

    function resetForm() {
      editingId = null;
      formTitle.textContent = "Tambah Pekerjaan";
      btnSubmit.textContent = "Simpan";
      btnBatal.style.display = "none";
      inputNama.value = "";
      selKru.value = "";
      selJenis.value = "satu_kali";
      inputJamMulai.value = "";
      inputIntervalAngka.value = "";
      selIntervalSatuan.value = "menit";
      wrapBerkala.style.display = "none";
      formError.textContent = "";
    }
    btnBatal.addEventListener("click", resetForm);

    btnSubmit.addEventListener("click", async () => {
      formError.textContent = "";
      if (!inputNama.value.trim()) { formError.textContent = "Nama pekerjaan tidak boleh kosong."; return; }
      const barber_id = selKru.value ? Number(selKru.value) : null;
      const jenis = selJenis.value;
      let jam_mulai_pengulangan = null, interval_menit = null;
      if (jenis === "berkala") {
        if (!barber_id) { formError.textContent = "Pekerjaan berkala harus ditugaskan ke Kru dulu."; return; }
        if (!inputJamMulai.value) { formError.textContent = "Isi jam mulai pengulangan."; return; }
        const angka = Number(inputIntervalAngka.value);
        if (!angka || angka <= 0) { formError.textContent = "Isi interval pengulangan (lebih dari 0)."; return; }
        jam_mulai_pengulangan = inputJamMulai.value;
        interval_menit = selIntervalSatuan.value === "jam" ? angka * 60 : angka;
      }
      const payload = { nama: inputNama.value.trim(), barber_id, jenis, jam_mulai_pengulangan, interval_menit };
      try {
        await MugenUI.withButtonLoading(btnSubmit, async () => {
          if (editingId) {
            await MugenApi.put(`/api/jobdesk/${editingId}`, { ...payload, hapus_penugasan: !barber_id });
            MugenUI.toast("Pekerjaan diperbarui.", "success");
          } else {
            await MugenApi.post("/api/jobdesk", payload);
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
        {
          key: "jenis", label: "Jenis",
          format: (v, r) => v === "berkala"
            ? `Berkala (${r.jam_mulai_pengulangan || "-"}, tiap ${_formatInterval(r.interval_menit)})`
            : "Satu Kali Sehari",
        },
        { key: "aktif", label: "Status", format: (v) => MugenUI.el("span", { class: "badge" + (v ? "" : " badge-libur") }, v ? "Aktif" : "Nonaktif") },
        {
          // PERMINTAAN Owner (pola "⋮" yang sudah ada di halaman lain, lihat
          // pages/produk.js) -- 3 tombol sejajar (Edit/Nonaktifkan/Hapus)
          // diganti SATU menu aksi.
          key: "aksi", label: "Aksi", format: (_, r) => {
            const items = [
              {
                label: "Edit", onClick: () => {
                  editingId = r.id;
                  formTitle.textContent = `Edit Pekerjaan #${r.id}`;
                  btnSubmit.textContent = "Simpan Perubahan";
                  btnBatal.style.display = "";
                  inputNama.value = r.nama;
                  selKru.value = r.barber_id ? String(r.barber_id) : "";
                  selJenis.value = r.jenis || "satu_kali";
                  wrapBerkala.style.display = selJenis.value === "berkala" ? "" : "none";
                  inputJamMulai.value = r.jam_mulai_pengulangan || "";
                  if (r.interval_menit && r.interval_menit % 60 === 0) {
                    inputIntervalAngka.value = r.interval_menit / 60;
                    selIntervalSatuan.value = "jam";
                  } else {
                    inputIntervalAngka.value = r.interval_menit || "";
                    selIntervalSatuan.value = "menit";
                  }
                  formError.textContent = "";
                  formCard.scrollIntoView({ behavior: "smooth" });
                },
              },
              {
                label: r.aktif ? "Nonaktifkan" : "Aktifkan", onClick: async () => {
                  try {
                    await MugenApi.put(`/api/jobdesk/${r.id}`, { aktif: !r.aktif });
                    loadList();
                  } catch (e) {
                    MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                  }
                },
              },
              {
                label: "Hapus", danger: true, onClick: async () => {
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
                },
              },
            ];
            const btnAksi = MugenUI.el("button", {
              type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical,
            });
            btnAksi.addEventListener("click", (e) => {
              e.stopPropagation();
              MugenUI.bukaMenuAksi(btnAksi, items);
            });
            return btnAksi;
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
      }, { skeleton: { kind: "table", cols: 5, rows: 3 } });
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
              { key: "periode_mulai", label: "Jam Periode", format: (v, r) => v ? `${v}–${r.periode_selesai}` : "-" },
              { key: "status", label: "Status", format: (v) => badgeStatusPeriode(v) },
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
        { key: "periode_mulai", label: "Periode", format: (v) => v || "-" },
        { key: "status", label: "Status", format: (v) => badgeStatusPeriode(v) },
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
      }, { skeleton: { kind: "table", cols: bolehKelola ? 6 : 5, rows: 4 } });
    }
    btnFilter.addEventListener("click", muat);
    await muat();
  }

  return { render };
})();

window.PagePekerjaan = PagePekerjaan;
