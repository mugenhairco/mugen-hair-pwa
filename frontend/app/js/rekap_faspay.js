// rekap_faspay.js — Tampilan "Rekap Pembayaran Faspay" yang DIPAKAI BERSAMA
// halaman tenant (pages/settlement_faspay.js) dan Super Admin
// (pages/superadmin.js). Bahasa sehari-hari, tiap transaksi punya keterangan
// yang jelas penyebabnya (pelanggan tidak membayar vs perbedaan data).
// Teks keterangan dibuat backend (faspay_settlement_db.py::_perkaya_settlement)
// supaya tenant dan Super Admin selalu melihat kalimat yang sama.
const MugenRekapFaspay = (() => {
  const PILL_STATUS = {
    sesuai: { kelas: "rf-pill--hijau", ikon: "checkCircle" },
    menunggu_pemeriksaan: { kelas: "rf-pill--kuning", ikon: "clock" },
    ada_perbedaan: { kelas: "rf-pill--merah", ikon: "alertTriangle" },
    perlu_tindakan: { kelas: "rf-pill--merah", ikon: "alertTriangle" },
  };

  const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  // "2026-12-27" -> "27 Des 2026" (lebih mudah dibaca daripada 27-12-2026).
  function tanggalSingkat(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
    if (!m) return iso || "-";
    return `${parseInt(m[3], 10)} ${BULAN[parseInt(m[2], 10) - 1] || m[2]} ${m[1]}`;
  }

  function _ikon(nama) {
    return MugenUI.el("span", { class: "rf-pill-ikon", html: (MugenIcons && MugenIcons[nama]) || "" });
  }

  function _pill(kelas, ikon, teks) {
    return MugenUI.el("span", { class: "rf-pill " + kelas }, [_ikon(ikon), teks]);
  }

  function statusPill(kode, label) {
    const p = PILL_STATUS[kode] || PILL_STATUS.menunggu_pemeriksaan;
    return _pill(p.kelas, p.ikon, label || "-");
  }

  // Pil "Status Transaksi" per baris: label & warna dihitung backend
  // (item.status_transaksi_label / status_transaksi_warna).
  const WARNA_PILL = {
    hijau: { kelas: "rf-pill--hijau", ikon: "checkCircle" },
    kuning: { kelas: "rf-pill--kuning", ikon: "clock" },
    abu: { kelas: "rf-pill--abu", ikon: "xCircle" },
    merah: { kelas: "rf-pill--merah", ikon: "alertTriangle" },
    oranye: { kelas: "rf-pill--oranye", ikon: "clock" },
  };
  function statusTransaksiPill(item) {
    const p = WARNA_PILL[item.status_transaksi_warna] || WARNA_PILL.kuning;
    return _pill(p.kelas, p.ikon, item.status_transaksi_label || "-");
  }

  // Label status transaksi versi pemilik toko (lebih singkat, muat di kolom tetap).
  const LABEL_PENDEK_OWNER = { "Pembayaran Berhasil": "Berhasil", "Menunggu Konfirmasi": "Menunggu", "Dibayar Terlambat": "Terlambat" };
  function statusTransaksiPillOwner(item) {
    const p = WARNA_PILL[item.status_transaksi_warna] || WARNA_PILL.kuning;
    const label = item.status_transaksi_label || "-";
    const pil = _pill(p.kelas, p.ikon, LABEL_PENDEK_OWNER[label] || label);
    pil.title = label;   // label lengkap sebagai tooltip
    return pil;
  }

  // `sub` (opsional): teks kecil di bawah angka, mis. nominal rupiah.
  function _tile(ikon, kelasWarna, angka, label, sub) {
    return MugenUI.el("div", { class: "rf-tile " + kelasWarna }, [
      MugenUI.el("span", { class: "rf-tile-ikon", html: (MugenIcons && MugenIcons[ikon]) || "" }),
      MugenUI.el("div", {}, [
        MugenUI.el("div", { class: "rf-tile-label" }, label),
        MugenUI.el("div", { class: "rf-tile-angka" }, String(angka ?? 0)),
        ...(sub != null ? [MugenUI.el("div", { class: "rf-tile-sub" }, sub)] : []),
      ]),
    ]);
  }

  function _rp(n) { return n == null ? null : `(${MugenUI.formatRupiah(n)})`; }

  // Kotak ringkasan untuk SATU rekap (settlement): total transaksi, total
  // nominal, lalu per kelompok (jumlah + nominalnya).
  function kotakRingkasan(s) {
    const kotak = [
      _tile("layers", "rf-tile--biru", s.jumlah_transaksi, "Total Transaksi"),
      _tile("wallet", "rf-tile--ungu", MugenUI.formatRupiah(s.total_nominal), "Total Nominal"),
      _tile("checkCircle", "rf-tile--hijau", s.jumlah_berhasil, "Pembayaran Berhasil", _rp(s.nominal_berhasil)),
      _tile("clock", "rf-tile--kuning", s.jumlah_menunggu, "Menunggu Konfirmasi", _rp(s.nominal_menunggu)),
      _tile("xCircle", "rf-tile--abu", s.jumlah_tidak_dibayar, "Tidak Dibayar", _rp(s.nominal_tidak_dibayar)),
    ];
    // Kotak keenam HANYA muncul kalau ada yang perlu ditindaklanjuti.
    if (s.jumlah_perlu_tindakan > 0) {
      kotak.push(_tile("alertTriangle", "rf-tile--merah", s.jumlah_perlu_tindakan, "Perlu Tindakan", _rp(s.nominal_perlu_tindakan)));
    }
    return MugenUI.el("div", { class: "rf-tiles" }, kotak);
  }

  // "Status Rekap" per hari (versi pemilik toko): 4 keadaan berwarna, sama dengan keterangan
  // di bawah tabel (lihat keteranganStatusRekap). `belum_direkap` = transaksi hari berjalan.
  const STATUS_REKAP_OWNER = {
    berjalan: { kelas: "rf-pill--ungu", ikon: null, label: "Transaksi Berjalan" },
    selesai: { kelas: "rf-pill--hijau", ikon: "centang", label: "Selesai" },
    diperiksa: { kelas: "rf-pill--kuning", ikon: "clock", label: "Sedang Diperiksa" },
    tindakan: { kelas: "rf-pill--merah", ikon: "alertTriangle", label: "Perlu Tindakan" },
  };
  function kodeStatusRekapOwner(r) {
    if (r.belum_direkap) return "berjalan";
    if (r.status_tampil === "sesuai") return "selesai";
    if (r.status_tampil === "perlu_tindakan" || r.status_tampil === "ada_perbedaan") return "tindakan";
    return "diperiksa";
  }
  function statusRekapPillOwner(r) {
    const p = STATUS_REKAP_OWNER[kodeStatusRekapOwner(r)];
    const pil = MugenUI.el("span", { class: "rf-pill " + p.kelas }, [
      p.ikon ? _ikon(p.ikon) : MugenUI.el("span", { class: "rf-titik" }),
      p.label,
    ]);
    pil.title = p.label;
    return pil;
  }

  const IKON_TAB_OWNER = { berhasil: "centang", menunggu: "clock", tidak_dibayar: "close", kedaluwarsa: "clock", perlu_tindakan: "alertTriangle" };

  // Penjelasan arti tiap Status Rekap (ditampilkan di bawah tabel riwayat, pemilik toko).
  function keteranganStatusRekap() {
    const baris = [
      ["berjalan", "Transaksi Berjalan", "transaksi hari ini, belum direkap."],
      ["selesai", "Selesai", "rekap sudah dibuat dan diperiksa."],
      ["diperiksa", "Sedang Diperiksa", "proses pemeriksaan ke Payment Gateway."],
      ["tindakan", "Perlu Tindakan", "ada transaksi yang perlu ditangani."],
    ];
    return MugenUI.el("ul", { class: "rf-legenda" }, baris.map(([kode, judul, arti]) => {
      const p = STATUS_REKAP_OWNER[kode];
      return MugenUI.el("li", { class: "rf-legenda-baris" }, [
        kode === "berjalan"
          ? MugenUI.el("span", { class: "rf-legenda-ikon rf-legenda--ungu" }, [MugenUI.el("span", { class: "rf-titik" })])
          : MugenUI.el("span", { class: "rf-legenda-ikon rf-legenda--" + kode, html: (MugenIcons && MugenIcons[kode === "selesai" ? "checkCircle" : kode === "diperiksa" ? "clock" : "alertCircle"]) || "" }),
        MugenUI.el("span", {}, [MugenUI.el("b", {}, judul + ":"), " " + arti]),
      ]);
    }));
  }

  // Tabel riwayat rekap. `tampilkanToko`: kolom nama toko (Super Admin).
  // `gaya: "owner"`: kolom ringkas (Tanggal, Transaksi, Total Nominal, Status Rekap); baris diklik untuk
  // membuka rincian harinya. Rincian status (Berhasil/Menunggu/Tidak Dibayar/Perlu Tindakan)
  // ada di pil di atas tabel rincian.
  function tabelRiwayat(data, { onDetail, tampilkanToko = false, idAktif = null, tanggalAktif = null, emptyText, gaya = "ringkas" } = {}) {
    if (gaya === "owner") {
      // Satu baris = satu hari; KLIK BARIS untuk membuka rinciannya (tanpa kolom Status/Aksi).
      const tabel = MugenUI.buildTable([
        { key: "tanggal", label: "Tanggal", format: (v) => MugenUI.el("span", { class: "rf-sel-utama" }, tanggalSingkat(v)) },
        { key: "jumlah_transaksi", label: "Transaksi", format: (v) => MugenUI.el("span", { class: "rf-angka-biasa" }, String(v ?? 0)) },
        { key: "total_nominal", label: "Total Nominal", format: (v) => MugenUI.el("span", { class: "rf-angka-biasa" }, MugenUI.formatRupiah(v)) },
        { key: "status_tampil", label: "Status Rekap", format: (_, r) => statusRekapPillOwner(r) },
        { key: "_buka", label: "", format: () => MugenUI.el("span", { class: "rf-chevron", html: (MugenIcons && MugenIcons.chevronKanan) || "" }) },
      ], data, {
        emptyText: emptyText || "Belum ada rekap pembayaran.",
        rowClass: (r) => (tanggalAktif != null && r.tanggal === tanggalAktif ? "rf-baris-aktif" : ""),
        onRowClick: (r, tr) => onDetail && onDetail(r, tr),
      });
      // ikon info di kepala "Status Rekap": arti tiap status ada di keterangan bawah tabel
      const kepalaStatus = tabel.querySelector("thead th:nth-child(4)");
      if (kepalaStatus) {
        const info = MugenUI.el("span", { class: "rf-info-ikon", html: (MugenIcons && MugenIcons.infoCircle) || "" });
        info.title = "Arti status ada di keterangan di bawah tabel";
        kepalaStatus.appendChild(info);
      }
      // baris bisa dipilih dengan klik maupun keyboard (Enter / spasi)
      const barisData = [...tabel.querySelectorAll("tbody tr")];
      if (data && data.length) {
        barisData.forEach((tr, i) => {
          tr.classList.add("rf-baris-klik");
          tr.tabIndex = 0;
          tr.setAttribute("role", "button");
          tr.setAttribute("aria-label", `Lihat rincian ${tanggalSingkat(data[i].tanggal)}`);
          tr.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onDetail && onDetail(data[i], tr); }
          });
        });
      }
      return tabel;
    }
    const kolom = [];
    if (tampilkanToko) {
      kolom.push({
        key: "tenant_nama", label: "Toko", format: (v) => MugenUI.el("span", { class: "rf-toko" }, [
          MugenUI.el("span", { class: "rf-toko-ikon", html: (MugenIcons && MugenIcons.toko) || "" }), v || "-",
        ]),
      });
    }
    // Super Admin punya kolom Toko + sidebar sempit: label dipendekkan supaya
    // semua kolom (termasuk Aksi) muat tanpa digeser.
    const ringkas = tampilkanToko;
    kolom.push(
      { key: "tanggal", label: "Tanggal", format: tanggalSingkat },
      { key: "jumlah_transaksi", label: ringkas ? "Transaksi" : "Jumlah Transaksi" },
      { key: "total_nominal", label: "Total Nominal", format: MugenUI.formatRupiah },
      { key: "jumlah_berhasil", label: ringkas ? "Berhasil" : "Pembayaran Berhasil", format: (v) => MugenUI.el("span", { class: "rf-angka rf-angka--hijau" }, String(v ?? 0)) },
      { key: "jumlah_menunggu", label: ringkas ? "Menunggu" : "Menunggu Konfirmasi", format: (v) => MugenUI.el("span", { class: "rf-angka rf-angka--kuning" }, String(v ?? 0)) },
      { key: "jumlah_tidak_dibayar", label: "Tidak Dibayar", format: (v) => String(v ?? 0) },
      { key: "status_tampil", label: "Status", format: (_, r) => statusPill(r.status_tampil, r.status_tampil_label) },
      {
        key: "aksi", label: "Aksi", format: (_, r) => {
          const btn = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder rf-btn-detail" }, "Lihat Detail");
          btn.addEventListener("click", () => onDetail && onDetail(r, btn));
          return btn;
        },
      },
    );
    return MugenUI.buildTable(kolom, data, {
      emptyText: emptyText || "Belum ada rekap pembayaran.",
      rowClass: (r) => ((idAktif != null && r.id === idAktif) || (tanggalAktif != null && r.tanggal === tanggalAktif) ? "rf-baris-aktif" : ""),
    });
  }

  function _ikonMetode(item) {
    const m = String(item.payment_method || item.metode_label || "").toLowerCase();
    const nama = m.includes("qris") ? "qris" : (m.includes("va") || m.includes("virtual") ? "bank" : "wallet");
    return MugenUI.el("span", { class: "rf-metode-ikon", html: (MugenIcons && MugenIcons[nama]) || "" });
  }

  // Unduh rincian satu rekap sebagai CSV (dibuat di browser dari data yang sudah tampil).
  function unduhCsv(s) {
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const baris = [["Tanggal", "Waktu (WIB)", "No. Transaksi", "Order ID", "Pelanggan", "Metode", "Nominal", "Status", "Keterangan"]];
    for (const i of (s.items || [])) {
      baris.push([s.tanggal, i.waktu_wib, i.no_transaksi, i.order_id, i.customer, i.metode_label, i.nominal,
        i.status_transaksi_label, i.keterangan]);
    }
    const csv = "\uFEFF" + baris.map((r) => r.map(esc).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = MugenUI.el("a", { href: url, download: `rekap-payment-gateway-${s.tanggal}.csv` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Rincian transaksi satu hari: ringkasan status, tab kelompok, dan daftar
  // transaksi dengan keterangannya. `onTutup` opsional (tombol X).
  // `aksiTambahan` opsional (elemen, mis. tombol periksa ke Payment Gateway).
  function rincian(s, { onTutup, aksiTambahan, tampilkanToko = false, gaya = "ringkas" } = {}) {
    const lengkap = gaya === "lengkap";   // Super Admin: kotak status + keterangan + aksi pemeriksaan
    const owner = gaya === "owner";       // Pemilik toko: kepala berikon, tanpa baris info, kolom tetap
    const wadah = MugenUI.el("div", { class: "rf-rincian" });
    // Pemilik toko: transaksi TERBARU di baris paling atas (jam terbesar dulu; kalau jamnya sama, id transaksi terbesar dulu).
    const terbaruDulu = (a, b) => String(b.waktu_wib || "").localeCompare(String(a.waktu_wib || ""))
      || (Number(b.snap_transaction_id) || 0) - (Number(a.snap_transaction_id) || 0);
    const items = owner ? [...(s.items || [])].sort(terbaruDulu) : (s.items || []);
    const kepala = owner ? MugenUI.el("div", { class: "rf-judul-halaman rf-judul-kartu" }, [
      MugenUI.el("span", { class: "rf-judul-ikon rf-judul-ikon--kecil", html: (MugenIcons && MugenIcons.dokumen) || "" }),
      MugenUI.el("div", { class: "rf-kepala-teks" }, [
        MugenUI.el("h2", {}, `Rincian Transaksi – ${tanggalSingkat(s.tanggal)}`),
        MugenUI.el("div", { class: "subtitle" }, "Transaksi pembayaran online pada tanggal terpilih."),
      ]),
      MugenUI.el("span", { class: "rf-pill rf-pill--hijau rf-lencana-aktif" }, [_ikon("centang"), "Rekap Aktif"]),
    ]) : MugenUI.el("div", { class: "rf-rincian-kepala" }, [
      MugenUI.el("h2", {}, `Rincian Transaksi — ${tanggalSingkat(s.tanggal)}${tampilkanToko && s.tenant_nama ? ` (${s.tenant_nama})` : ""}`),
      ...(lengkap || owner ? [] : [MugenUI.el("span", { class: "rf-jumlah-trx" }, `${items.length} transaksi`)]),
    ]);
    if (onTutup) {
      const x = MugenUI.el("button", { type: "button", class: "rf-tutup", "aria-label": "Tutup rincian", html: MugenIcons.close });
      x.addEventListener("click", onTutup);
      kepala.appendChild(x);
    }
    wadah.appendChild(kepala);

    if (lengkap) {
      wadah.appendChild(MugenUI.el("div", { class: "rf-info-baris" }, [
        MugenUI.el("div", { class: "rf-info-kotak" }, [
          MugenUI.el("div", {}, [MugenUI.el("div", { class: "rf-kecil" }, "Status Rekap"), statusPill(s.status_tampil, s.status_tampil_label)]),
          MugenUI.el("div", {}, [MugenUI.el("div", { class: "rf-kecil" }, "Jumlah Transaksi"), MugenUI.el("div", { class: "rf-besar" }, String(s.jumlah_transaksi))]),
          MugenUI.el("div", {}, [MugenUI.el("div", { class: "rf-kecil" }, "Total Nominal"), MugenUI.el("div", { class: "rf-besar" }, MugenUI.formatRupiah(s.total_nominal))]),
        ]),
        MugenUI.el("div", { class: "rf-ket-kotak" }, [
          MugenUI.el("span", { class: "rf-ket-ikon", html: MugenIcons.infoCircle }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "rf-ket-judul" }, "Keterangan"),
            MugenUI.el("div", {}, s.keterangan_status || ""),
          ]),
        ]),
      ]));
    } else if (!owner) {
      wadah.appendChild(MugenUI.el("div", { class: "rf-info-ringkas" }, [
        statusPill(s.status_tampil, s.status_tampil_label),
        MugenUI.el("span", {}, s.keterangan_status || ""),
      ]));
    }

    if (aksiTambahan) wadah.appendChild(aksiTambahan);

    // Pemilik toko: transaksi berstatus EXPIRED (tidak dibayar sampai batas waktu) punya pil sendiri.
    const kedaluwarsa = (i) => i.kategori === "tidak_dibayar" && i.status_pembayaran === "EXPIRED";
    const TAB = lengkap ? [
      { kunci: "semua", label: `Daftar Transaksi (${items.length})` },
      { kunci: "berhasil", label: `Pembayaran Berhasil (${s.jumlah_berhasil})` },
      { kunci: "menunggu", label: `Menunggu Konfirmasi (${s.jumlah_menunggu})` },
      { kunci: "tidak_dibayar", label: `Tidak Dibayar (${s.jumlah_tidak_dibayar})` },
    ] : [
      { kunci: "semua", label: `Semua (${items.length})` },
      { kunci: "berhasil", label: `Berhasil (${s.jumlah_berhasil})` },
      { kunci: "menunggu", label: `Menunggu (${s.jumlah_menunggu})` },
      { kunci: "tidak_dibayar", label: `Tidak Dibayar (${items.filter((i) => i.kategori === "tidak_dibayar" && !kedaluwarsa(i)).length})` },
      { kunci: "kedaluwarsa", label: `Kedaluwarsa (${items.filter(kedaluwarsa).length})` },
    ];
    if (s.jumlah_perlu_tindakan > 0) {
      TAB.push({ kunci: "perlu_tindakan", label: `Perlu Tindakan (${s.jumlah_perlu_tindakan})`, merah: true });
    }
    const barTab = MugenUI.el("div", { class: "rf-tab-bar", role: "tablist" });
    const isiTabel = MugenUI.el("div", { class: "rf-tabel" + (owner ? " rf-tabel--tetap rf-tbl-rincian" : "") });
    const tombolTab = {};

    function tampilkan(kunci) {
      for (const k of Object.keys(tombolTab)) tombolTab[k].classList.toggle("aktif", k === kunci);
      const baris = kunci === "semua" ? items
        : kunci === "kedaluwarsa" ? items.filter(kedaluwarsa)
        : (owner && kunci === "tidak_dibayar") ? items.filter((i) => i.kategori === "tidak_dibayar" && !kedaluwarsa(i))
        : items.filter((i) => i.kategori === kunci);
      isiTabel.innerHTML = "";
      const kolWaktu = { key: "waktu_wib", label: "Waktu", format: (v) => v || "-" };
      if (owner) {
        // Kolom berukuran tetap: teks panjang dipotong (judul lengkap di tooltip).
        const potong = (teks, tip) => MugenUI.el("span", { class: "rf-trunc", title: tip || teks || "" }, teks || "-");
        isiTabel.appendChild(MugenUI.buildTable([
          kolWaktu,
          { key: "customer", label: "Pelanggan", format: (v, r) => potong(v, [v, r.info_tambahan].filter(Boolean).join(" · ")) },
          { key: "no_transaksi", label: "No. Transaksi", format: (v, r) => potong(v, [v, r.order_id].filter(Boolean).join(" · ")) },
          // Kolom "Metode" disembunyikan untuk pemilik toko (PERMINTAAN Owner); datanya tetap ada.
          { key: "nominal", label: "Nominal", format: (v) => MugenUI.el("strong", { class: "rf-trunc rf-nominal" }, MugenUI.formatRupiah(v)) },
          { key: "status_pembayaran", label: "Status", format: (_, r) => statusTransaksiPillOwner(r) },
          {
            // Keterangan SINGKAT (2-3 kata); penjelasan lengkap muncul sebagai tooltip.
            key: "keterangan_singkat", label: "Keterangan",
            format: (v, r) => (v ? MugenUI.el("div", { class: "rf-trunc2", title: r.keterangan || v }, v) : "–"),
          },
        ], baris, {
          emptyText: "Tidak ada transaksi di kelompok ini.",
          rowClass: (r) => (r.kategori === "perlu_tindakan" ? "rf-baris-tindakan" : ""),
        }));
        return;
      }
      const kolPelanggan = {
        key: "customer", label: lengkap ? "Customer" : "Pelanggan", format: (v, r) => MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "rf-sel-utama" }, v || "-"),
          ...(r.info_tambahan ? [MugenUI.el("div", { class: "rf-sel-kecil" }, r.info_tambahan)] : []),
        ]),
      };
      const kolNoTrx = {
        key: "no_transaksi", label: "No. Transaksi", format: (v, r) => MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "rf-sel-utama" }, v || "-"),
          ...(lengkap ? [] : [MugenUI.el("span", { class: "rf-order" }, r.order_id || "")]),
        ]),
      };
      const kolOrder = { key: "order_id", label: "Order ID", format: (v) => MugenUI.el("span", { class: "rf-order" }, v || "-") };
      const kolMetode = {
        key: "metode_label", label: lengkap ? "Metode" : "Metode Pembayaran",
        format: (v, r) => MugenUI.el("div", { class: "rf-metode" }, [_ikonMetode(r), MugenUI.el("span", {}, v || "-")]),
      };
      const kolNominal = { key: "nominal", label: "Nominal", format: (v) => MugenUI.el("strong", { class: "rf-nominal" }, MugenUI.formatRupiah(v)) };
      const kolStatus = { key: "status_pembayaran", label: lengkap ? "Status Transaksi" : "Status", format: (_, r) => statusTransaksiPill(r) };
      const kolKet = { key: "keterangan", label: "Keterangan", format: (v) => (v ? MugenUI.el("div", { class: "rf-ket-sel" }, v) : "") };
      isiTabel.appendChild(MugenUI.buildTable(
        lengkap
          ? [kolWaktu, kolNoTrx, kolPelanggan, kolOrder, kolMetode, kolNominal, kolStatus, kolKet]
          : [kolWaktu, kolPelanggan, kolNoTrx, kolMetode, kolNominal, kolStatus, kolKet],
        baris,
        {
          emptyText: "Tidak ada transaksi di kelompok ini.",
          rowClass: (r) => (r.kategori === "perlu_tindakan" ? "rf-baris-tindakan" : (r.kategori === "tidak_dibayar" ? "rf-baris-merah" : (r.ada_perbedaan ? "rf-baris-kuning" : ""))),
        },
      ));
    }
    for (const t of TAB) {
      // Pemilik toko: tiap pil filter berikon berwarna (centang hijau, jam oranye, silang merah, segitiga).
      const ikonTab = owner && IKON_TAB_OWNER[t.kunci];
      const b = MugenUI.el("button", { type: "button", class: "rf-tab" + (t.merah ? " rf-tab--merah" : ""), role: "tab" },
        ikonTab ? [MugenUI.el("span", { class: "rf-tab-ikon rf-tab-ikon--" + t.kunci, html: (MugenIcons && MugenIcons[ikonTab]) || "" }), t.label] : t.label);
      b.addEventListener("click", () => tampilkan(t.kunci));
      tombolTab[t.kunci] = b;
      barTab.appendChild(b);
    }
    wadah.appendChild(barTab);
    wadah.appendChild(isiTabel);
    tampilkan("semua");
    return wadah;
  }

  return { statusPill, statusRekapPillOwner, keteranganStatusRekap, statusTransaksiPill, kotakRingkasan, tabelRiwayat, rincian, tanggalSingkat, unduhCsv };
})();

window.MugenRekapFaspay = MugenRekapFaspay;
