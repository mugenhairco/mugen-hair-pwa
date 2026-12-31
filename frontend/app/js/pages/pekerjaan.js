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
// REDESIGN UI/UX "Checklist & Riwayat Pekerjaan" (PERMINTAAN Owner,
// lanjutan dari revisi berkala di atas) -- MURNI TAMPILAN, backend/skema/
// validasi/mekanisme checklist & pencatatan SAMA SEKALI TIDAK disentuh:
// - Checklist Hari Ini (Kru): header ringkas (judul+tanggal+progress bar
//   linear) + SATU kartu accordion per pekerjaan berkala (tertutup
//   default, isi = SEMUA periode hari itu termasuk yang belum waktunya --
//   redup, TIDAK disembunyikan) + grid 2 kolom kartu kecil utk satu_kali
//   (hijau lembut = selesai, netral = belum).
// - Riwayat Pekerjaan (Kru/Owner/Admin, SATU fungsi `renderRiwayat()`
//   dipakai ketiganya persis seperti sebelumnya): dikelompokkan per
//   TANGGAL, di dalamnya SATU kartu accordion per Kru (tertutup default),
//   isinya rincian pekerjaan berkala (dikelompokkan per nama, semua
//   periode tetap terlihat) + daftar ringkas pekerjaan satu_kali -- TIDAK
//   ADA riwayat yang dihilangkan/digabung, cuma dikumpulkan di balik
//   accordion.
// - Pantauan Owner/Admin "Checklist Hari Ini -- Semua Kru" (di tab Kelola
//   Pekerjaan, DIKONFIRMASI Owner ikut diredesain konsisten): SATU kartu
//   accordion per Kru, isinya PAKAI ULANG helper kartu checklist yang
//   sama (`_bangunIsiChecklist()`, interaktif=false -- read-only, backend
//   memang menolak Owner menandai selesai atas nama Kru lain).
// Komponen baru yang dipakai: `MugenUI.accordionCard()` (ui.js, generik,
// max-height dihitung dari scrollHeight asli -- bukan konstanta, supaya
// tidak pernah kepotong apa pun isinya) + CSS `.jk-*` (style.css).

const PagePekerjaan = (() => {
  function _formatInterval(menit) {
    if (!menit) return "-";
    return menit % 60 === 0 ? `${menit / 60} jam` : `${menit} menit`;
  }

  function _keMenit(jamHHMM) {
    const [j, m] = jamHHMM.split(":").map(Number);
    return j * 60 + m;
  }

  // Frekuensi pengulangan TIDAK dikirim langsung oleh /checklist-saya
  // (endpoint itu tidak membocorkan interval_menit, murni status per
  // periode) -- dihitung dari SELISIH periode_mulai 2 periode BERURUTAN
  // (periode_mulai TIDAK PERNAH dipotong jam tutup, beda dari periode_
  // selesai periode TERAKHIR yang bisa terpotong) supaya SELALU akurat
  // kalau harinya punya >1 periode. Kalau cuma ada SATU periode hari itu
  // (kasus pinggir), fallback ke selisih periode_selesai-nya sendiri --
  // best-effort, bisa under-estimate HANYA kalau periode tunggal itu
  // kebetulan terpotong jam tutup Kru (jarang, murni kosmetik di label).
  function _frekuensiBerkala(items) {
    const menit = items.length > 1
      ? _keMenit(items[1].periode_mulai) - _keMenit(items[0].periode_mulai)
      : _keMenit(items[0].periode_selesai) - _keMenit(items[0].periode_mulai);
    return _formatInterval(menit);
  }

  // REVISI PENAMAAN (PERMINTAAN Owner): label "Terlewat" -> "Terlambat" di
  // SELURUH tampilan (Checklist, Riwayat, Dashboard Kru) -- HANYA teks yang
  // ditampilkan, nilai status "terlewat" di backend/data TIDAK berubah.
  const LABEL_STATUS = {
    selesai: "Selesai", terlewat: "Terlambat",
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
    root.appendChild(MugenUI.el("div", { class: "subtitle kk-subjudul" },
      isKru ? "Checklist pekerjaan harian Anda." : "Atur pekerjaan harian kru dan pantau progresnya."));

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

  // ============================= Checklist: helper kartu bersama =============================
  // Dipakai dari DUA tempat: renderChecklist() (Kru sendiri, interaktif)
  // dan panel Pantauan Owner/Admin di renderKelola() (read-only).

  function _ringkasanChecklist(checklist) {
    const total = checklist.length;
    const selesai = checklist.filter((i) => i.status === "selesai").length;
    return { total, selesai };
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

  // Satu KARTU ACCORDION per jobdesk berkala -- tertutup default, header
  // selalu terlihat (nama + badge frekuensi + ringkasan selesai/terlewat,
  // TANPA checkbox -- REVISI PERMINTAAN Owner: Kru WAJIB buka kartu dulu
  // utk menandai selesai, checkbox-nya ada DI DALAM baris periode yang
  // sedang "bisa_dikerjakan"), isi (saat dibuka) = SEMUA periode hari itu
  // termasuk yang belum waktunya (redup, TIDAK disembunyikan -- PERMINTAAN
  // eksplisit Owner).
  function _kartuPekerjaanBerkala(grup, { interaktif, muatUlang }) {
    const { nama, items } = grup;
    const selesaiCount = items.filter((i) => i.status === "selesai").length;
    const terlewatCount = items.filter((i) => i.status === "terlewat").length;

    const headerTeks = MugenUI.el("div", {}, [
      MugenUI.el("div", { class: "jk-job-title" }, [
        MugenUI.el("span", { class: "jk-icon-sm", html: MugenIcons.refreshCcw }),
        nama,
        MugenUI.el("span", { class: "jk-job-freq" }, `Tiap ${_frekuensiBerkala(items)}`),
      ]),
      MugenUI.el("div", { class: "jk-job-summary" }, [
        `${selesaiCount}/${items.length} periode selesai`,
        ...(terlewatCount > 0 ? [MugenUI.el("span", { class: "badge badge-warning" }, `${terlewatCount} terlambat`)] : []),
      ]),
    ]);

    // REVISI (PERMINTAAN Owner): checkbox periode aktif DIHAPUS dari
    // header -- Kru WAJIB buka kartu (tap header utk expand) dulu utk
    // menandai selesai, checkbox-nya sekarang ada DI DALAM baris periode
    // "bisa_dikerjakan" itu sendiri (lihat loop bodyInner di bawah),
    // BUKAN lagi di header yang selalu terlihat saat tertutup.
    const bodyInner = MugenUI.el("div", { class: "jk-acc-body-inner" });
    for (const it of items) {
      const row = MugenUI.el("div", {
        class: "jk-periode-row" + (it.status === "belum_waktunya" ? " jk-periode-row--redup" : ""),
      });
      row.appendChild(MugenUI.el("span", { class: "jk-periode-jam" }, `${it.periode_mulai}–${it.periode_selesai}`));
      if (interaktif && it.status === "bisa_dikerjakan") {
        const checkbox = MugenUI.el("input", { type: "checkbox" });
        const checkRow = MugenUI.el("label", { class: "jk-job-checkrow" }, [checkbox, "Tandai selesai"]);
        checkbox.addEventListener("change", async () => {
          if (!checkbox.checked) { checkbox.checked = true; return; }
          checkbox.disabled = true;
          try {
            await MugenApi.post(`/api/jobdesk/${it.id}/selesai`, {});
            MugenUI.toast("Pekerjaan ditandai selesai.", "success");
            muatUlang();
          } catch (e2) {
            checkbox.checked = false;
            checkbox.disabled = false;
            MugenUI.toast(e2.detail && e2.detail.detail ? e2.detail.detail : e2.message, "error");
          }
        });
        row.appendChild(checkRow);
      } else if (it.status === "selesai") {
        row.appendChild(MugenUI.el("span", {}, `Selesai (${it.selesai_at.slice(11, 16)})`));
      } else {
        row.appendChild(badgeStatusPeriode(it.status));
      }
      bodyInner.appendChild(row);
    }

    return MugenUI.accordionCard({ header: headerTeks, body: bodyInner });
  }

  // Satu KARTU KECIL (grid 2 kolom di HP) utk pekerjaan satu_kali -- tanpa
  // accordion (isinya cuma nama+status, tidak perlu dibuka). Hijau lembut
  // kalau selesai, netral kalau belum (PERMINTAAN eksplisit Owner).
  function _kartuPekerjaanSatuKali(item, { interaktif, muatUlang }) {
    const selesai = item.status === "selesai";
    const card = MugenUI.el("div", { class: "jk-card-simple" + (selesai ? " jk-card-simple--selesai" : "") });
    card.appendChild(MugenUI.el("div", { class: "jk-card-simple-nama" }, item.nama));

    if (interaktif) {
      const checkbox = MugenUI.el("input", { type: "checkbox" });
      checkbox.checked = selesai;
      checkbox.disabled = selesai;
      const row = MugenUI.el("label", { class: "jk-card-simple-checkrow" }, [
        checkbox,
        MugenUI.el("span", { class: "jk-card-simple-status" },
          selesai ? `Selesai ${item.selesai_at.slice(11, 16)}` : "Belum selesai"),
      ]);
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
      card.appendChild(row);
    } else {
      card.appendChild(MugenUI.el("div", { class: "jk-card-simple-status" },
        selesai ? `Selesai ${item.selesai_at.slice(11, 16)}` : "Belum selesai"));
    }
    return card;
  }

  // Bangun isi checklist LENGKAP (kartu berkala + grid satu_kali) dari
  // SATU array hasil /checklist-saya ATAU /checklist/{barber_id} -- dipakai
  // Checklist Kru sendiri (interaktif=true) MAUPUN Pantauan Owner/Admin
  // (interaktif=false, read-only -- backend require_kru toh menolak Owner
  // menandai selesai atas nama Kru lain).
  function _bangunIsiChecklist(checklist, { interaktif, muatUlang }) {
    const wrap = MugenUI.el("div");
    if (!checklist.length) {
      wrap.appendChild(MugenUI.emptyState("Belum ada pekerjaan yang ditugaskan."));
      return wrap;
    }
    const grupBerkala = [];
    const itemSatuKali = [];
    for (const grup of _kelompokkanChecklist(checklist)) {
      if (grup.jenis === "berkala") grupBerkala.push(grup);
      else itemSatuKali.push(grup.items[0]);
    }
    // PERMINTAAN Owner (penamaan kategori konsisten di seluruh aplikasi):
    // "Pekerjaan Terjadwal" (jenis berkala) SELALU di atas "Pekerjaan
    // Insidental" (jenis satu_kali) -- urutan append di bawah SUDAH
    // mengikuti ini (grupBerkala dulu, baru itemSatuKali), judul bagian
    // ditambahkan di sini supaya konsisten dgn Riwayat Pekerjaan & Dashboard
    // Kru yang SAMA-SAMA menampilkan judul ini. Hanya muncul kalau isinya
    // ADA (jangan tampilkan judul kosong).
    if (grupBerkala.length) {
      wrap.appendChild(MugenUI.el("div", { class: "jk-rincian-heading" }, "Pekerjaan Terjadwal"));
      for (const grup of grupBerkala) wrap.appendChild(_kartuPekerjaanBerkala(grup, { interaktif, muatUlang }));
    }
    if (itemSatuKali.length) {
      wrap.appendChild(MugenUI.el("div", { class: "jk-rincian-heading" }, "Pekerjaan Insidental"));
      const grid = MugenUI.el("div", { class: "jk-grid-2" });
      for (const item of itemSatuKali) grid.appendChild(_kartuPekerjaanSatuKali(item, { interaktif, muatUlang }));
      wrap.appendChild(grid);
    }
    return wrap;
  }

  // ============================= Kru: Checklist Hari Ini =============================

  function _perbaruiHeaderChecklist(headerCard, total, selesai) {
    headerCard.innerHTML = "";
    const persen = total ? Math.round((selesai / total) * 100) : 0;
    headerCard.appendChild(MugenUI.el("div", { class: "jk-header-top" }, [
      MugenUI.el("div", { class: "jk-header-title" }, "Checklist Hari Ini"),
      MugenUI.el("div", { class: "jk-header-date" }, MugenUI.namaTanggalIndo(MugenUI.isoHariIniWib())),
    ]));
    headerCard.appendChild(MugenUI.el("div", { class: "jk-header-ringkasan" },
      total ? `${selesai} dari ${total} pekerjaan selesai` : "Belum ada pekerjaan yang ditugaskan Owner untuk Anda."));
    const track = MugenUI.el("div", { class: "jk-progress-track" });
    track.appendChild(MugenUI.el("div", { class: "jk-progress-fill", style: `width:${persen}%;` }));
    headerCard.appendChild(track);
  }

  async function renderChecklist(root) {
    const headerCard = MugenUI.el("div", { class: "card" });
    root.appendChild(headerCard);
    const listEl = MugenUI.el("div");
    root.appendChild(listEl);

    async function muat(opts = {}) {
      await MugenUI.refreshInto(listEl, async () => {
        let checklist;
        try {
          checklist = await MugenApi.get("/api/jobdesk/checklist-saya");
        } catch (e) {
          _perbaruiHeaderChecklist(headerCard, 0, 0);
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const { total, selesai } = _ringkasanChecklist(checklist);
        _perbaruiHeaderChecklist(headerCard, total, selesai);
        return _bangunIsiChecklist(checklist, { interaktif: true, muatUlang: () => muat({ senyap: true }) });
      }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 1, rows: 4 } });
    }
    await muat();
  }

  // ============================= Owner/Admin: Kelola Pekerjaan =============================

  async function renderKelola(root) {
    // REDESAIN (PERMINTAAN Owner, mockup): dua kolom di layar lebar -- kiri: form "Tambah Pekerjaan" + "Daftar
    // Pekerjaan", kanan: "Checklist Hari Ini -- Semua Kru"; bertumpuk di layar sempit. Fungsi (API, validasi, aksi
    // edit/nonaktif/hapus, pantauan read-only) TIDAK berubah, hanya tampilannya.
    const formCard = MugenUI.el("div", { class: "card kk-kartu" });
    const listCard = MugenUI.el("div", { class: "card kk-kartu" });
    const pantauCard = MugenUI.el("div", { class: "card kk-kartu" });
    root.appendChild(MugenUI.el("div", { class: "kk-grid" }, [
      MugenUI.el("div", { class: "kk-kolom" }, [formCard, listCard]),
      MugenUI.el("div", { class: "kk-kolom" }, [pantauCard]),
    ]));

    const kepala = (ikon, judul, sub) => MugenUI.el("div", { class: "kw-form-judul" }, [
      MugenUI.el("span", { class: "lk-ikon", html: ikon }),
      MugenUI.el("div", {}, [judul, MugenUI.el("div", { class: "subtitle" }, sub)]),
    ]);
    const lbl = (teks) => MugenUI.el("label", { class: "bm-label" }, [teks, MugenUI.el("span", { class: "bm-wajib" }, " *")]);

    let daftarKru = [];
    try {
      daftarKru = await MugenApi.get("/api/jobdesk/daftar-kru");
    } catch (e) { /* kalau gagal, dropdown Kru kosong -- CRUD nama/aktif tetap jalan */ }

    let editingId = null;
    const formTitle = MugenUI.el("h3", {}, "Tambah Pekerjaan");
    formCard.appendChild(kepala(MugenIcons.plusLingkaran, formTitle, "Buat pekerjaan baru untuk kru."));
    const inputNama = MugenUI.el("input", { type: "text", placeholder: "Contoh: Menyapu area barbershop" });
    // REVISI (PERMINTAAN Owner: jenis "Berkala"): "Jenis Pekerjaan" + (kalau
    // Berkala) jam mulai pengulangan + interval (angka + satuan menit/jam,
    // dikonversi ke menit sebelum dikirim -- backend HANYA menyimpan menit).
    // `selJenis` tetap jadi sumber nilai (tidak ditampilkan); yang terlihat dua kartu pilihan di bawah.
    const selJenis = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "satu_kali" }, "Insidental"),
      MugenUI.el("option", { value: "berkala" }, "Berkala"),
    ]);
    const kartuJenis = (nilai, judul, sub) => {
      const btn = MugenUI.el("button", { type: "button", class: "kk-jenis-kartu", role: "radio" }, [
        MugenUI.el("span", { class: "kk-radio" }),
        MugenUI.el("span", { class: "kk-jenis-teks" }, [
          MugenUI.el("span", { class: "kk-jenis-judul" }, judul),
          MugenUI.el("span", { class: "kk-jenis-sub" }, sub),
        ]),
      ]);
      btn.addEventListener("click", () => { selJenis.value = nilai; sinkronJenis(); });
      return btn;
    };
    const kartuInsidental = kartuJenis("satu_kali", "Insidental", "Pekerjaan satu kali (tidak berulang)");
    const kartuBerkala = kartuJenis("berkala", "Berkala", "Pekerjaan berulang sesuai interval waktu");
    const selKru = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "— Belum ditugaskan —"),
      ...daftarKru.map((k) => MugenUI.el("option", { value: String(k.id) }, k.nama)),
    ]);
    const inputJamMulai = MugenUI.el("input", { type: "time" });
    const inputIntervalAngka = MugenUI.el("input", { type: "number", min: "1" });
    const selIntervalSatuan = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "menit" }, "Menit"),
      MugenUI.el("option", { value: "jam" }, "Jam"),
    ]);
    const wrapBerkala = MugenUI.el("div", { class: "kk-berkala", style: "display:none;" }, [
      MugenUI.el("div", { class: "pa-kolom" }, [lbl("Jam Mulai Pengulangan"), inputJamMulai]),
      MugenUI.el("div", { class: "pa-kolom" }, [lbl("Interval Pengulangan"),
        MugenUI.el("div", { class: "kk-interval" }, [inputIntervalAngka, selIntervalSatuan])]),
    ]);
    const btnSubmit = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan kw-btn-simpan" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), MugenUI.el("span", {}, "Simpan Pekerjaan")]);
    const btnBatal = MugenUI.el("button", { type: "button", class: "br-btn-abu kw-btn-batal" }, "Batal");
    const formError = MugenUI.el("div", { class: "login-error" });

    formCard.appendChild(MugenUI.el("div", { class: "ly-form" }, [
      MugenUI.el("div", { class: "pa-kolom" }, [lbl("Nama Pekerjaan"), inputNama]),
      MugenUI.el("div", { class: "pa-kolom" }, [lbl("Jenis Pekerjaan"),
        MugenUI.el("div", { class: "kk-jenis", role: "radiogroup", "aria-label": "Jenis Pekerjaan" }, [kartuInsidental, kartuBerkala])]),
      MugenUI.el("div", { class: "pa-kolom" }, [lbl("Ditugaskan ke Kru"), MugenUI.selectIcon(MugenIcons.karyawan, selKru)]),
      wrapBerkala,
    ]));
    formCard.appendChild(formError);
    formCard.appendChild(MugenUI.el("div", { class: "ly-tombol" }, [btnBatal, btnSubmit]));

    function sinkronJenis() {
      const berkala = selJenis.value === "berkala";
      kartuBerkala.classList.toggle("aktif", berkala);
      kartuInsidental.classList.toggle("aktif", !berkala);
      kartuBerkala.setAttribute("aria-checked", String(berkala));
      kartuInsidental.setAttribute("aria-checked", String(!berkala));
      wrapBerkala.style.display = berkala ? "" : "none";
    }
    sinkronJenis();

    function resetForm() {
      editingId = null;
      formTitle.textContent = "Tambah Pekerjaan";
      btnSubmit.lastChild.textContent = "Simpan Pekerjaan";
      inputNama.value = "";
      selKru.value = "";
      selJenis.value = "satu_kali";
      inputJamMulai.value = "";
      inputIntervalAngka.value = "";
      selIntervalSatuan.value = "menit";
      sinkronJenis();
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
        loadList({ senyap: true });
      } catch (e) {
        formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    listCard.appendChild(kepala(MugenIcons.daftar, MugenUI.el("h3", {}, "Daftar Pekerjaan"), "Semua pekerjaan yang telah dibuat."));
    const listBody = MugenUI.el("div");
    listCard.appendChild(listBody);

    const namaKru = {};
    for (const k of daftarKru) namaKru[k.id] = k.nama;

    const chip = (kelas, ikon, isi) => MugenUI.el("span", { class: "kk-chip " + kelas }, [
      ...(ikon ? [MugenUI.el("span", { class: "kk-chip-ikon", html: ikon })] : []), isi]);

    function tabelPekerjaan(rows) {
      return MugenUI.buildTable([
        { key: "nama", label: "Nama Pekerjaan", format: (v) => MugenUI.el("span", { class: "kk-nama-pekerjaan" }, v) },
        {
          key: "barber_id", label: "Kru",
          format: (v) => v
            ? MugenUI.el("span", { class: "kk-kru" }, [MugenUI.el("span", { class: "kk-kru-ikon", html: MugenIcons.orang }), namaKru[v] || "(karyawan dihapus)"])
            : MugenUI.el("span", { class: "kk-kosong" }, "— Belum ditugaskan —"),
        },
        {
          key: "jenis", label: "Jenis / Jadwal",
          format: (v, r) => v === "berkala"
            ? chip("kk-chip--berkala", MugenIcons.ulangi, MugenUI.el("span", { class: "kk-chip-teks" }, [
              "Berkala", MugenUI.el("small", {}, `Tiap ${_formatInterval(r.interval_menit)} · mulai ${r.jam_mulai_pengulangan || "-"}`)]))
            : chip("kk-chip--insidental", null, "Insidental"),
        },
        {
          key: "aktif", label: "Status",
          format: (v) => v ? chip("kk-chip--aktif", MugenIcons.checkCircle, "Aktif") : chip("kk-chip--nonaktif", MugenIcons.jeda, "Nonaktif"),
        },
        {
          // PERMINTAAN Owner (pola "⋮" yang sudah ada di halaman lain, lihat
          // pages/produk.js) -- 3 tombol sejajar (Edit/Nonaktifkan/Hapus)
          // diganti SATU menu aksi.
          key: "aksi", label: "Aksi", format: (_, r) => {
            const items = [
              {
                label: "Edit", icon: MugenIcons.pensil, onClick: () => {
                  editingId = r.id;
                  formTitle.textContent = `Edit Pekerjaan #${r.id}`;
                  btnSubmit.lastChild.textContent = "Simpan Perubahan";
                  inputNama.value = r.nama;
                  selKru.value = r.barber_id ? String(r.barber_id) : "";
                  selJenis.value = r.jenis || "satu_kali";
                  sinkronJenis();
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
                label: r.aktif ? "Nonaktifkan" : "Aktifkan", icon: r.aktif ? MugenIcons.jeda : MugenIcons.centang, onClick: async () => {
                  try {
                    await MugenApi.put(`/api/jobdesk/${r.id}`, { aktif: !r.aktif });
                    loadList({ senyap: true });
                  } catch (e) {
                    MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                  }
                },
              },
              {
                label: "Hapus", icon: MugenIcons.tempatSampah, danger: true, onClick: async () => {
                  const ok = await MugenUI.confirmModal({
                    title: "Hapus Pekerjaan",
                    message: `Hapus pekerjaan "${r.nama}" permanen? Riwayat yang sudah ada tetap tersimpan.`,
                    confirmText: "Ya, Hapus",
                  });
                  if (!ok) return;
                  try {
                    await MugenApi.del(`/api/jobdesk/${r.id}`);
                    MugenUI.toast("Pekerjaan dihapus.", "success");
                    loadList({ senyap: true });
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

    async function loadList(opts = {}) {
      await MugenUI.refreshInto(listBody, async () => {
        let rows;
        try {
          rows = await MugenApi.get("/api/jobdesk");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        return tabelPekerjaan(rows);
      }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 5, rows: 3 } });
    }
    await loadList();

    // ---- Pantauan Owner: checklist hari ini SEMUA Kru sekaligus (ketentuan
    // Dashboard Owner -- "pekerjaan selesai/belum selesai, nama Kru yang
    // menyelesaikan, waktu aktual penyelesaian"). Pakai endpoint yang sudah
    // ada (GET /api/jobdesk/checklist/{barber_id}), satu panggilan per Kru.
    // REDESAIN: SATU kartu accordion per Kru (tertutup di awal), isinya daftar datar read-only: ikon status,
    // nama pekerjaan, lencana status, jam.
    pantauCard.appendChild(kepala(MugenIcons.pekerjaan, MugenUI.el("h3", {}, "Checklist Hari Ini — Semua Kru"),
      "Pantau progres pekerjaan seluruh kru hari ini."));
    const pantauBody = MugenUI.el("div");
    pantauCard.appendChild(pantauBody);

    const IKON_STATUS = {
      selesai: { kelas: "kk-st--selesai", ikon: MugenIcons.checkCircle },
      bisa_dikerjakan: { kelas: "kk-st--bisa", ikon: null },
      belum_waktunya: { kelas: "kk-st--belum", ikon: MugenIcons.clock },
      terlewat: { kelas: "kk-st--terlewat", ikon: MugenIcons.peringatanLingkaran },
    };

    function _jamItem(it) {
      if (it.status === "selesai" && it.selesai_at) return it.selesai_at.slice(11, 16);
      return it.periode_mulai || "-";
    }

    function barisPantauan(it) {
      const st = IKON_STATUS[it.status] || IKON_STATUS.bisa_dikerjakan;
      return MugenUI.el("div", { class: "kk-baris-job" }, [
        MugenUI.el("span", { class: "kk-st-ikon " + st.kelas, ...(st.ikon ? { html: st.ikon } : {}) }),
        MugenUI.el("span", { class: "kk-job-nama" }, it.nama),
        MugenUI.el("span", { class: "kk-chip-status " + st.kelas }, LABEL_STATUS[it.status] || it.status),
        MugenUI.el("span", { class: "kk-job-jam" }, _jamItem(it)),
      ]);
    }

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
        const wrap = MugenUI.el("div", { class: "kk-pantau" });
        for (const { kru, checklist } of hasil) {
          const bodyInner = MugenUI.el("div", { class: "jk-acc-body-inner kk-pantau-isi" });
          let sub, chipRingkas;
          if (!checklist) {
            sub = "Gagal memuat checklist.";
            chipRingkas = MugenUI.el("span", { class: "kk-chip-progres kk-chip-progres--nol" }, "-");
            bodyInner.appendChild(MugenUI.errorState("Gagal memuat checklist Kru ini."));
          } else {
            const { total, selesai } = _ringkasanChecklist(checklist);
            sub = total ? `${total} pekerjaan hari ini` : "Belum ada pekerjaan ditugaskan.";
            const kelasProgres = !total || selesai === 0 ? "kk-chip-progres--nol"
              : selesai === total ? "kk-chip-progres--penuh" : "kk-chip-progres--sebagian";
            chipRingkas = MugenUI.el("span", { class: "kk-chip-progres " + kelasProgres }, `${selesai}/${total} selesai`);
            if (checklist.length) {
              const persen = Math.round((selesai / total) * 100);
              bodyInner.appendChild(MugenUI.el("div", { class: "kk-progres" }, [
                MugenUI.el("div", { class: "kk-progres-track" }, [MugenUI.el("div", { class: "kk-progres-isi", style: `width:${persen}%;` })]),
                MugenUI.el("span", { class: "kk-progres-persen" }, `${persen}%`),
              ]));
              bodyInner.appendChild(MugenUI.el("div", { class: "kk-daftar-job" }, checklist.map(barisPantauan)));
            } else {
              bodyInner.appendChild(MugenUI.emptyState("Belum ada pekerjaan ditugaskan ke Kru ini."));
            }
          }
          const headerEl = MugenUI.el("div", { class: "kk-kru-head" }, [
            MugenUI.el("span", { class: "kk-avatar", html: MugenIcons.orang }),
            MugenUI.el("div", { class: "kk-kru-info" }, [
              MugenUI.el("div", { class: "kk-kru-nama" }, kru.nama),
              MugenUI.el("div", { class: "kk-kru-sub" }, sub),
            ]),
            chipRingkas,
          ]);
          wrap.appendChild(MugenUI.accordionCard({ header: headerEl, body: bodyInner, className: "kk-acc" }));
        }
        return wrap;
      }, { skeleton: { kind: "table", cols: 3, rows: 4 } });
    }
    await muatPantauan();
  }

  // ============================= Riwayat Pekerjaan =============================
  // Dikelompokkan per TANGGAL -> SATU kartu accordion per Kru di dalamnya
  // (tertutup default) -- SATU fungsi dipakai Kru sendiri (bolehKelola=
  // false, 1 kartu/tanggal = dirinya sendiri) MAUPUN Owner/Admin
  // (bolehKelola=true, bisa banyak kru per tanggal), PERSIS seperti
  // sebelumnya (cuma isi body-nya beda). Filter Owner/Admin yang sudah
  // ada (dropdown Kru, tanggal dari/sampai) TIDAK berubah.

  // Pisahkan baris riwayat SATU Kru SATU tanggal jadi 2 bagian: berkala
  // (dikelompokkan lagi per jobdesk -- SATU nama pekerjaan = SATU
  // kelompok, PERMINTAAN eksplisit) dan satu_kali (daftar ringkas).
  // `periode_mulai` adalah pembeda jenisnya (null = satu_kali, terisi =
  // berkala) -- SAMA PERSIS logika yang sudah dipakai backend, dibaca apa
  // adanya, TIDAK ada data yang diubah maknanya.
  function _pisahRincianKru(rows) {
    const berkalaMap = new Map();
    const urutanBerkala = [];
    const satuKali = [];
    for (const r of rows) {
      if (r.periode_mulai != null) {
        if (!berkalaMap.has(r.jobdesk_id)) {
          berkalaMap.set(r.jobdesk_id, { nama: r.nama_snapshot, rows: [] });
          urutanBerkala.push(r.jobdesk_id);
        }
        berkalaMap.get(r.jobdesk_id).rows.push(r);
      } else {
        satuKali.push(r);
      }
    }
    return { berkala: urutanBerkala.map((id) => berkalaMap.get(id)), satuKali };
  }

  // Satu kartu accordion per Kru per tanggal -- ringkasan "selesai vs
  // terlewat" (SATU-SATUNYA pasangan yang BENAR-BENAR tercatat di
  // jobdesk_completion -- pekerjaan satu_kali yang tidak pernah dicentang
  // TIDAK PERNAH masuk riwayat sama sekali, perilaku lama, TIDAK diubah).
  // REDESAIN tampilan (PERMINTAAN Owner, mockup Riwayat Pekerjaan): avatar + lencana ikon di header, isi dua panel
  // (Terjadwal | Insidental) -- data & logika pengelompokan SAMA seperti sebelumnya.
  function _kartuRiwayatKru(grupKru, { tampilkanNama, startOpen = false }) {
    const { nama_barber, rows } = grupKru;
    const selesaiCount = rows.filter((r) => r.status === "selesai").length;
    const terlewatCount = rows.filter((r) => r.status === "terlewat").length;
    const chip = (kelas, ikon, teks) => MugenUI.el("span", { class: "rw-chip " + kelas }, [
      MugenUI.el("span", { class: "rw-chip-ikon", html: ikon }), teks,
    ]);

    const header = MugenUI.el("div", { class: "rw-kru-head" }, [
      MugenUI.el("span", { class: "kk-avatar", html: MugenIcons.orang }),
      MugenUI.el("div", { class: "rw-kru-nama" }, tampilkanNama ? nama_barber : "Riwayat Saya"),
      MugenUI.el("div", { class: "rw-kru-chip" }, [
        chip("rw-chip--ok", MugenIcons.statusCheck, `${selesaiCount} selesai`),
        ...(terlewatCount > 0 ? [chip("rw-chip--tlt", MugenIcons.clock, `${terlewatCount} terlambat`)] : []),
      ]),
    ]);

    const { berkala, satuKali } = _pisahRincianKru(rows);
    const panel = (ikon, judul, isi) => MugenUI.el("div", { class: "rw-panel" }, [
      MugenUI.el("div", { class: "rw-panel-kepala" }, [MugenUI.el("span", { class: "rw-panel-ikon", html: ikon }), judul]),
      MugenUI.el("div", { class: "rw-panel-isi" }, isi),
    ]);
    const kolom = [];
    if (berkala.length) {
      const jobs = berkala.map((job) => MugenUI.el("div", { class: "rw-job" }, [
        MugenUI.el("div", { class: "rw-job-nama" }, job.nama),
        ...job.rows.map((r) => MugenUI.el("div", { class: "rw-periode" }, [
          MugenUI.el("span", { class: "rw-st-ikon rw-st-ikon--" + (r.status === "selesai" ? "ok" : "tlt"),
            html: r.status === "selesai" ? MugenIcons.statusCheck : MugenIcons.clock }),
          MugenUI.el("span", { class: "rw-periode-jam" }, `${r.periode_mulai} –`),
          r.status === "selesai"
            ? MugenUI.el("span", { class: "rw-pil rw-pil--ok" }, `Selesai (${r.selesai_at.slice(11, 16)})`)
            : (r.status === "terlewat"
              ? MugenUI.el("span", { class: "rw-pil rw-pil--tlt" }, "Terlambat")
              : badgeStatusPeriode(r.status)),
        ])),
      ]));
      kolom.push(panel(MugenIcons.calendar, "Pekerjaan Terjadwal", jobs));
    }
    if (satuKali.length) {
      const baris = satuKali.map((r) => MugenUI.el("div", { class: "rw-satu" }, [
        MugenUI.el("span", { class: "rw-st-ikon rw-st-ikon--ok", html: MugenIcons.statusCheck }),
        MugenUI.el("span", { class: "rw-satu-nama" }, r.nama_snapshot),
        r.selesai_at ? MugenUI.el("span", { class: "rw-pil rw-pil--ok" }, `Selesai ${r.selesai_at.slice(11, 16)}`) : MugenUI.el("span", {}, "-"),
      ]));
      kolom.push(panel(MugenIcons.bendera, "Pekerjaan Insidental", baris));
    }
    const bodyInner = MugenUI.el("div", { class: "jk-acc-body-inner" }, [
      MugenUI.el("div", { class: "rw-kolom" + (kolom.length === 1 ? " rw-kolom--satu" : "") }, kolom),
    ]);
    return MugenUI.accordionCard({ header, body: bodyInner, className: "rw-kru", startOpen });
  }

  // Group by tanggal (urutan dari backend, DESC, dipertahankan) -> dalam
  // tiap tanggal, group by barber_id (urutan kemunculan pertama).
  function _kelompokkanRiwayat(rows) {
    const tanggalMap = new Map();
    const urutanTanggal = [];
    for (const r of rows) {
      if (!tanggalMap.has(r.tanggal)) {
        tanggalMap.set(r.tanggal, { kruMap: new Map(), urutanKru: [] });
        urutanTanggal.push(r.tanggal);
      }
      const grupTanggal = tanggalMap.get(r.tanggal);
      if (!grupTanggal.kruMap.has(r.barber_id)) {
        grupTanggal.kruMap.set(r.barber_id, { barber_id: r.barber_id, nama_barber: r.nama_barber, rows: [] });
        grupTanggal.urutanKru.push(r.barber_id);
      }
      grupTanggal.kruMap.get(r.barber_id).rows.push(r);
    }
    return urutanTanggal.map((tanggal) => {
      const g = tanggalMap.get(tanggal);
      return { tanggal, kruList: g.urutanKru.map((id) => g.kruMap.get(id)) };
    });
  }

  // Satu kartu accordion per TANGGAL (header ikon kalender + tanggal, bisa dibuka/ditutup); tanggal terbaru terbuka
  // di awal, dan kartu Kru pertama di dalamnya ikut terbuka (sesuai mockup).
  function _renderGrupTanggalRiwayat(grup, bolehKelola, { pertama = false } = {}) {
    const header = MugenUI.el("div", { class: "rw-hari-head" }, [
      MugenUI.el("span", { class: "rw-hari-ikon", html: MugenIcons.calendar }),
      MugenUI.el("span", { class: "rw-hari-tanggal" }, MugenUI.namaTanggalIndo(grup.tanggal)),
    ]);
    const isi = MugenUI.el("div", { class: "rw-hari-isi" },
      grup.kruList.map((kru, i) => _kartuRiwayatKru(kru, { tampilkanNama: bolehKelola, startOpen: pertama && i === 0 })));
    return MugenUI.accordionCard({ header, body: isi, className: "rw-hari", startOpen: pertama });
  }

  async function renderRiwayat(root, bolehKelola) {
    // REDESAIN tampilan (mockup): kartu filter satu baris (Kru | Tanggal Dari | Tanggal Sampai | Terapkan Filter),
    // lalu kartu per tanggal. Filter & endpoint SAMA seperti sebelumnya.
    const card = MugenUI.el("div", { class: "card rw-filter" });
    root.appendChild(card);

    let daftarKru = [];
    if (bolehKelola) {
      try {
        daftarKru = await MugenApi.get("/api/jobdesk/daftar-kru");
      } catch (e) { /* filter karyawan opsional, tetap tampil tanpa filter kalau gagal */ }
    }

    const filterRow = MugenUI.el("div", { class: "rw-filter-baris" });
    const bungkusField = (label, kontrol) => MugenUI.el("div", { class: "rw-filter-field" }, [MugenUI.el("label", {}, label), kontrol]);
    let selKaryawan = null;
    if (bolehKelola) {
      selKaryawan = MugenUI.el("select", {}, [
        MugenUI.el("option", { value: "" }, "Semua Kru"),
        ...daftarKru.map((k) => MugenUI.el("option", { value: String(k.id) }, k.nama)),
      ]);
      filterRow.appendChild(bungkusField("Kru", MugenUI.selectIcon(MugenIcons.orang, selKaryawan)));
    }
    const inputDari = MugenUI.el("input", { type: "date" });
    const inputSampai = MugenUI.el("input", { type: "date" });
    const btnFilter = MugenUI.el("button", { class: "btn-primary rw-filter-btn" }, [
      MugenUI.el("span", { class: "rw-filter-btn-ikon", html: MugenIcons.filter }), "Terapkan Filter",
    ]);
    filterRow.appendChild(bungkusField("Tanggal Dari", MugenUI.el("div", { class: "rw-tgl" }, [MugenUI.el("span", { class: "rw-tgl-ikon", html: MugenIcons.calendar }), inputDari])));
    filterRow.appendChild(bungkusField("Tanggal Sampai", MugenUI.el("div", { class: "rw-tgl" }, [MugenUI.el("span", { class: "rw-tgl-ikon", html: MugenIcons.calendar }), inputSampai])));
    filterRow.appendChild(btnFilter);
    card.appendChild(filterRow);

    const listBody = MugenUI.el("div");
    root.appendChild(listBody);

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
        if (!rows.length) return MugenUI.emptyState("Belum ada riwayat pekerjaan.");
        const wrap = MugenUI.el("div");
        _kelompokkanRiwayat(rows).forEach((grup, i) => wrap.appendChild(_renderGrupTanggalRiwayat(grup, bolehKelola, { pertama: i === 0 })));
        return wrap;
      }, { skeleton: { kind: "table", cols: bolehKelola ? 6 : 5, rows: 4 } });
    }
    btnFilter.addEventListener("click", muat);
    await muat();
  }

  return { render };
})();

window.PagePekerjaan = PagePekerjaan;
