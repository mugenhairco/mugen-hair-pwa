// pages/dashboard_kru.js — FITUR Kru (OB): dashboard ringkas murni (status
// absensi hari ini + ringkasan checklist Pekerjaan) -- SAMA filosofinya
// dengan dashboard_barber.js (ringkasan read-only, aksi sesungguhnya --
// Check In/Out, centang pekerjaan -- ada di menu Absensi/Pekerjaan
// masing-masing, BUKAN di sini). Backend (routers/attendance.py/jobdesk.py)
// yang menjamin data ini selalu milik akun yang login sendiri.
//
// REDESIGN (PERMINTAAN Owner): tampilan dirombak total jadi lebih modern/
// ringkas -- header sapaan berdasarkan waktu + nama kru + tanggal, kartu
// Absensi (status + jam masuk/pulang), kartu Progress Pekerjaan (progress
// bar + pesan singkat), lalu dua bagian ringkas pekerjaan hari ini
// "Pekerjaan Terjadwal" (jenis berkala) & "Pekerjaan Insidental" (jenis
// satu_kali) -- PENAMAAN BARU, konsisten dgn Riwayat Pekerjaan/Checklist
// Hari Ini (lihat pages/pekerjaan.js). SENGAJA TIDAK ada riwayat/grafik/
// info keuangan di sini (PERMINTAAN eksplisit Owner) -- murni ringkasan
// operasional HARI INI, data/endpoint/logika checklist & absensi SAMA
// SEKALI TIDAK berubah (hanya field BARU `nama_barber` ditambahkan ke
// /api/attendance/today, lihat routers/attendance.py, supaya header bisa
// menyapa dengan nama asli, bukan username login).

const PageDashboardKru = (() => {
  function _sapaanWaktu() {
    const jam = Number(new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Jakarta", hour: "numeric", hour12: false,
    }).format(new Date()));
    if (jam < 11) return "Selamat Pagi";
    if (jam < 15) return "Selamat Siang";
    if (jam < 18) return "Selamat Sore";
    return "Selamat Malam";
  }

  const LABEL_STATUS_ABSENSI = {
    belum_check_in: "Belum Check In hari ini.",
    tidak_check_in: "Tidak Check In hari ini.",
    sedang_bekerja: "Sedang bekerja.",
    tidak_check_out: "Belum Check Out.",
    sudah_check_out: "Sudah Check Out.",
  };

  // Kelompokkan baris checklist (satu baris/periode utk jenis berkala) jadi
  // satu per jobdesk -- pola SAMA PERSIS pekerjaan.js::_kelompokkanChecklist(),
  // diduplikasi kecil di sini (BUKAN di-export lintas modul) karena hanya
  // dipakai utk ringkasan status "saat ini" per job, bukan render kartu
  // accordion penuh seperti di pages/pekerjaan.js.
  function _kelompokkanBerkala(checklist) {
    const urutanId = [];
    const map = new Map();
    for (const item of checklist) {
      if (item.jenis !== "berkala") continue;
      if (!map.has(item.id)) {
        map.set(item.id, { id: item.id, nama: item.nama, items: [] });
        urutanId.push(item.id);
      }
      map.get(item.id).items.push(item);
    }
    return urutanId.map((id) => map.get(id));
  }

  // Satu job berkala bisa punya banyak periode hari ini -- ringkasan
  // Dashboard HANYA menampilkan SATU status "saat ini" yang paling relevan:
  // periode yang sedang bisa dikerjakan (kalau ada), kalau tidak ada periode
  // TERAKHIR yang sudah lewat (selesai/terlambat), kalau SEMUA periode masih
  // di depan (hari baru mulai) pakai periode PALING AWAL (belum waktunya).
  // Murni pemilihan tampilan (tidak menyimpan/mengubah data apa pun).
  function _statusTerkiniBerkala(items) {
    return items.find((i) => i.status === "bisa_dikerjakan")
      || [...items].reverse().find((i) => i.status === "selesai" || i.status === "terlewat")
      || items.find((i) => i.status === "belum_waktunya")
      || items[0];
  }

  function _barisPekerjaanTerjadwal(grup) {
    const terkini = _statusTerkiniBerkala(grup.items);
    const row = MugenUI.el("div", {
      class: "jk-periode-row" + (terkini.status === "belum_waktunya" ? " jk-periode-row--redup" : ""),
    });
    row.appendChild(MugenUI.el("span", { class: "jk-job-title" }, [
      MugenUI.el("span", { class: "jk-icon-sm", html: MugenIcons.refreshCcw }),
      grup.nama,
    ]));
    if (terkini.status === "selesai") {
      row.appendChild(MugenUI.el("span", { class: "badge badge-success" }, "Selesai"));
    } else if (terkini.status === "terlewat") {
      row.appendChild(MugenUI.el("span", { class: "badge badge-warning" }, "Terlambat"));
    } else if (terkini.status === "belum_waktunya") {
      row.appendChild(MugenUI.el("span", {}, "Belum waktunya"));
    } else {
      row.appendChild(MugenUI.el("span", { class: "badge" }, "Belum Selesai"));
    }
    return row;
  }

  function _kartuPekerjaanInsidental(item) {
    const selesai = item.status === "selesai";
    const card = MugenUI.el("div", { class: "jk-card-simple" + (selesai ? " jk-card-simple--selesai" : "") });
    card.appendChild(MugenUI.el("div", { class: "jk-card-simple-nama" }, [
      MugenUI.el("span", { class: "jk-icon-sm", html: MugenIcons.pekerjaan }),
      item.nama,
    ]));
    card.appendChild(MugenUI.el("div", { class: "jk-card-simple-status" },
      selesai ? `Selesai ${(item.selesai_at || "").slice(11, 16)}` : "Belum selesai"));
    return card;
  }

  function _pesanProgress(total, selesai) {
    if (total === 0) return "";
    if (selesai === total) return "Semua pekerjaan hari ini sudah selesai.";
    if (selesai / total >= 0.75) return "Sedikit lagi selesai!";
    return "Masih ada pekerjaan yang perlu diselesaikan.";
  }

  async function render(root) {
    root.innerHTML = "";

    const headerCard = MugenUI.el("div", { class: "card" });
    const kartuAbsensi = MugenUI.el("div", { class: "card" });
    const kartuProgress = MugenUI.el("div", { class: "card" });
    const kartuTerjadwal = MugenUI.el("div", { class: "card" });
    const kartuInsidental = MugenUI.el("div", { class: "card" });
    root.appendChild(headerCard);
    root.appendChild(kartuAbsensi);
    root.appendChild(kartuProgress);
    root.appendChild(kartuTerjadwal);
    root.appendChild(kartuInsidental);

    await Promise.all([
      MugenUI.refreshInto(headerCard, async () => {
        let today;
        try {
          today = await MugenApi.get("/api/attendance/today");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const nama = today.nama_barber || MugenState.getUser().username;
        const wrap = MugenUI.el("div", { class: "jk-header-top" }, [
          MugenUI.el("div", { class: "row", style: "flex:none;gap:12px;align-items:center;" }, [
            MugenUI.el("span", { class: "page-title-icon icon-chip--accent", html: MugenIcons.user }),
            MugenUI.el("div", { class: "jk-header-title" }, `${_sapaanWaktu()}, ${nama}`),
          ]),
          MugenUI.el("div", { class: "jk-header-date" }, MugenUI.namaTanggalIndo(MugenUI.isoHariIniWib())),
        ]);
        return wrap;
      }),
      MugenUI.refreshInto(kartuAbsensi, async () => {
        let today;
        try {
          today = await MugenApi.get("/api/attendance/today");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const log = today.log || {};
        const statusTeks = LABEL_STATUS_ABSENSI[today.status] || "-";
        const jamMasuk = log.check_in_at ? log.check_in_at.slice(11, 16) : "-";
        const jamPulang = log.check_out_at ? log.check_out_at.slice(11, 16) : "-";
        const btn = MugenUI.el("a", { href: "#/absensi", class: "btn-primary" }, "Buka Absensi");
        return MugenUI.el("div", {}, [
          MugenUI.el("h2", {}, "Absensi Hari Ini"),
          MugenUI.el("div", { class: "subtitle" }, statusTeks),
          MugenUI.el("div", { class: "jk-job-summary" }, [
            `Jam Masuk: ${jamMasuk}`,
            `Jam Pulang: ${jamPulang}`,
          ]),
          MugenUI.el("div", { style: "margin-top:12px;" }, btn),
        ]);
      }),
      MugenUI.refreshInto(kartuProgress, async () => {
        let checklist;
        try {
          checklist = await MugenApi.get("/api/jobdesk/checklist-saya");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const total = checklist.length;
        const selesai = checklist.filter((c) => c.status === "selesai").length;
        const belum = total - selesai;
        const persen = total ? Math.round((selesai / total) * 100) : 0;
        const btn = MugenUI.el("a", { href: "#/pekerjaan", class: "btn-primary" }, "Buka Pekerjaan");
        const track = MugenUI.el("div", { class: "jk-progress-track" });
        track.appendChild(MugenUI.el("div", { class: "jk-progress-fill", style: `width:${persen}%;` }));
        return MugenUI.el("div", {}, [
          MugenUI.el("h2", {}, "Progress Pekerjaan"),
          MugenUI.el("div", { class: "subtitle" },
            total === 0 ? "Belum ada pekerjaan yang ditugaskan." : `${selesai} dari ${total} pekerjaan selesai`),
          track,
          ...(total > 0 ? [
            MugenUI.el("div", { class: "jk-job-summary" }, [
              MugenUI.el("span", { class: "badge badge-success" }, `${selesai} selesai`),
              ...(belum > 0 ? [MugenUI.el("span", { class: "badge badge-warning" }, `${belum} belum selesai`)] : []),
            ]),
            MugenUI.el("div", { class: "jk-header-ringkasan" }, _pesanProgress(total, selesai)),
          ] : []),
          MugenUI.el("div", { style: "margin-top:12px;" }, btn),
        ]);
      }),
      MugenUI.refreshInto(kartuTerjadwal, async () => {
        let checklist;
        try {
          checklist = await MugenApi.get("/api/jobdesk/checklist-saya");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const grup = _kelompokkanBerkala(checklist);
        const wrap = MugenUI.el("div", {}, [MugenUI.el("h2", {}, "Pekerjaan Terjadwal")]);
        if (!grup.length) {
          wrap.appendChild(MugenUI.emptyState("Belum ada pekerjaan terjadwal hari ini."));
          return wrap;
        }
        for (const g of grup) wrap.appendChild(_barisPekerjaanTerjadwal(g));
        return wrap;
      }),
      MugenUI.refreshInto(kartuInsidental, async () => {
        let checklist;
        try {
          checklist = await MugenApi.get("/api/jobdesk/checklist-saya");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const itemSatuKali = checklist.filter((c) => c.jenis !== "berkala");
        const wrap = MugenUI.el("div", {}, [MugenUI.el("h2", {}, "Pekerjaan Insidental")]);
        if (!itemSatuKali.length) {
          wrap.appendChild(MugenUI.emptyState("Belum ada pekerjaan insidental hari ini."));
          return wrap;
        }
        const grid = MugenUI.el("div", { class: "jk-grid-2" });
        for (const item of itemSatuKali) grid.appendChild(_kartuPekerjaanInsidental(item));
        wrap.appendChild(grid);
        return wrap;
      }),
    ]);
  }

  return { render };
})();

window.PageDashboardKru = PageDashboardKru;
