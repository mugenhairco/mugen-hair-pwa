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
  };
  function statusTransaksiPill(item) {
    const p = WARNA_PILL[item.status_transaksi_warna] || WARNA_PILL.kuning;
    return _pill(p.kelas, p.ikon, item.status_transaksi_label || "-");
  }

  function _tile(ikon, kelasWarna, angka, label) {
    return MugenUI.el("div", { class: "rf-tile " + kelasWarna }, [
      MugenUI.el("span", { class: "rf-tile-ikon", html: (MugenIcons && MugenIcons[ikon]) || "" }),
      MugenUI.el("div", {}, [
        MugenUI.el("div", { class: "rf-tile-angka" }, String(angka ?? 0)),
        MugenUI.el("div", { class: "rf-tile-label" }, label),
      ]),
    ]);
  }

  // Empat kotak ringkasan untuk SATU rekap (settlement).
  function kotakRingkasan(s) {
    const kotak = [
      _tile("layers", "rf-tile--biru", s.jumlah_transaksi, "Total Transaksi"),
      _tile("checkCircle", "rf-tile--hijau", s.jumlah_berhasil, "Pembayaran Berhasil"),
      _tile("clock", "rf-tile--kuning", s.jumlah_menunggu, "Menunggu Konfirmasi (dari Payment Gateway)"),
      _tile("xCircle", "rf-tile--abu", s.jumlah_tidak_dibayar, "Tidak Dibayar (kedaluwarsa, gagal, atau dibatalkan)"),
    ];
    // Kotak kelima HANYA muncul kalau ada yang perlu ditindaklanjuti.
    if (s.jumlah_perlu_tindakan > 0) {
      kotak.push(_tile("alertTriangle", "rf-tile--merah", s.jumlah_perlu_tindakan, "Perlu Tindakan (uang sudah masuk tapi booking dibatalkan / belum tercatat)"));
    }
    return MugenUI.el("div", { class: "rf-tiles" }, kotak);
  }

  // Tabel riwayat rekap. `tampilkanToko`: kolom nama toko (Super Admin).
  function tabelRiwayat(data, { onDetail, tampilkanToko = false, idAktif = null, emptyText } = {}) {
    const kolom = [];
    if (tampilkanToko) kolom.push({ key: "tenant_nama", label: "Toko" });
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
          const btn = MugenUI.el("button", { type: "button", class: "rf-btn-detail" }, "Lihat Detail");
          btn.addEventListener("click", () => onDetail && onDetail(r, btn));
          return btn;
        },
      },
    );
    return MugenUI.buildTable(kolom, data, {
      emptyText: emptyText || "Belum ada rekap pembayaran.",
      rowClass: (r) => (idAktif != null && r.id === idAktif ? "rf-baris-aktif" : ""),
    });
  }

  // Rincian satu rekap: status, jumlah, total, keterangan, tab kategori,
  // dan daftar transaksi lengkap dengan keterangannya. `onTutup` opsional
  // (tombol X). `aksiTambahan` opsional (elemen, mis. tombol periksa ke Faspay).
  function rincian(s, { onTutup, aksiTambahan, tampilkanToko = false } = {}) {
    const wadah = MugenUI.el("div", { class: "rf-rincian" });
    const kepala = MugenUI.el("div", { class: "rf-rincian-kepala" }, [
      MugenUI.el("h2", {}, `Rincian Rekap — ${tanggalSingkat(s.tanggal)}${tampilkanToko && s.tenant_nama ? ` (${s.tenant_nama})` : ""}`),
    ]);
    if (onTutup) {
      const x = MugenUI.el("button", { type: "button", class: "rf-tutup", "aria-label": "Tutup rincian", html: MugenIcons.close });
      x.addEventListener("click", onTutup);
      kepala.appendChild(x);
    }
    wadah.appendChild(kepala);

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

    if (aksiTambahan) wadah.appendChild(aksiTambahan);

    const items = s.items || [];
    const TAB = [
      { kunci: "semua", label: `Daftar Transaksi (${items.length})`, ikon: null },
      { kunci: "berhasil", label: `Pembayaran Berhasil (${s.jumlah_berhasil})`, ikon: "checkCircle" },
      { kunci: "menunggu", label: `Menunggu Konfirmasi (${s.jumlah_menunggu})`, ikon: "clock" },
      { kunci: "tidak_dibayar", label: `Tidak Dibayar (${s.jumlah_tidak_dibayar})`, ikon: "xCircle" },
    ];
    if (s.jumlah_perlu_tindakan > 0) {
      TAB.push({ kunci: "perlu_tindakan", label: `Perlu Tindakan (${s.jumlah_perlu_tindakan})`, ikon: "alertTriangle" });
    }
    const barTab = MugenUI.el("div", { class: "rf-tab-bar", role: "tablist" });
    const isiTabel = MugenUI.el("div", { class: "rf-tabel" });
    const tombolTab = {};

    function tampilkan(kunci) {
      for (const k of Object.keys(tombolTab)) tombolTab[k].classList.toggle("aktif", k === kunci);
      const baris = kunci === "semua" ? items : items.filter((i) => i.kategori === kunci);
      isiTabel.innerHTML = "";
      isiTabel.appendChild(MugenUI.buildTable(
        [
          { key: "waktu_wib", label: "Waktu", format: (v) => v || "-" },
          {
            key: "no_transaksi", label: "No. Transaksi", format: (v, r) => MugenUI.el("div", {}, [
              MugenUI.el("div", { class: "rf-sel-utama" }, v || "-"),
              MugenUI.el("div", { class: "rf-sel-kecil" }, r.jenis_label || ""),
            ]),
          },
          {
            key: "customer", label: "Customer", format: (v, r) => MugenUI.el("div", {}, [
              MugenUI.el("div", { class: "rf-sel-utama" }, v || "-"),
              ...(r.info_tambahan ? [MugenUI.el("div", { class: "rf-sel-kecil" }, r.info_tambahan)] : []),
            ]),
          },
          { key: "order_id", label: "Order ID", format: (v) => MugenUI.el("span", { class: "rf-order" }, v || "-") },
          { key: "metode_label", label: "Metode" },
          { key: "nominal", label: "Nominal", format: MugenUI.formatRupiah },
          { key: "status_pembayaran", label: "Status Transaksi", format: (_, r) => statusTransaksiPill(r) },
          { key: "keterangan", label: "Keterangan", format: (v) => (v ? MugenUI.el("div", { class: "rf-ket-sel" }, v) : "") },
        ],
        baris,
        {
          emptyText: "Tidak ada transaksi di kelompok ini.",
          rowClass: (r) => (r.kategori === "perlu_tindakan" ? "rf-baris-tindakan" : (r.kategori === "tidak_dibayar" ? "rf-baris-merah" : (r.ada_perbedaan ? "rf-baris-kuning" : ""))),
        },
      ));
    }
    for (const t of TAB) {
      const b = MugenUI.el("button", { type: "button", class: "rf-tab", role: "tab" }, [
        ...(t.ikon ? [_ikon(t.ikon)] : []), t.label,
      ]);
      b.addEventListener("click", () => tampilkan(t.kunci));
      tombolTab[t.kunci] = b;
      barTab.appendChild(b);
    }
    wadah.appendChild(barTab);
    wadah.appendChild(isiTabel);
    tampilkan("semua");
    return wadah;
  }

  return { statusPill, statusTransaksiPill, kotakRingkasan, tabelRiwayat, rincian, tanggalSingkat };
})();

window.MugenRekapFaspay = MugenRekapFaspay;
