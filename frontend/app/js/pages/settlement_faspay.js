// pages/settlement_faspay.js — "Rekap Payment Gateway": rekap harian transaksi
// pembayaran online (QRIS, Virtual Account, Direct Debit) toko INI SENDIRI.
// Rekap resmi dibuat OTOMATIS pukul 00.05 WIB untuk hari sebelumnya; transaksi
// HARI INI dibaca langsung (label "Belum Direkap"). Tenant hanya MELIHAT.
//
// Tata letak: dua kartu berdampingan -- kiri "Riwayat Rekap Harian" (beberapa hari
// terakhir, tombol Lihat Detail), kanan "Rincian Transaksi" tanggal yang dipilih
// (tab Semua/Berhasil/Menunggu/Tidak Dibayar). Tampilan dipakai bersama Super Admin
// (js/rekap_faspay.js).
//
// Backend (routers/faspay_settlement.py) SELALU men-scope tenant_id dari
// akun login, TIDAK PERNAH menerima tenant_id dari parameter apa pun di sini.
//
// Halaman ini SENGAJA TIDAK diikutkan ke pola cache halamanKotor, karena
// status rekap berubah lewat pemeriksaan otomatis ke Payment Gateway, bukan
// dari aksi akun yang sedang login ini.

const PageSettlementFaspay = (() => {
  const HARI_RIWAYAT = 7;

  function _geser(tanggal, hari) {
    const d = new Date(`${tanggal}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + hari);
    return d.toISOString().slice(0, 10);
  }

  async function render(root) {
    root.innerHTML = "";
    const level = await MugenMenuAccess.get("settlement_faspay");

    // Judul SAMA seperti menu lain (MugenUI.pageTitle) supaya posisinya konsisten.
    root.appendChild(MugenUI.el("div", { class: "rf-header" }, [
      MugenUI.el("div", {}, [
        MugenUI.pageTitle("Rekap Payment Gateway", MugenIcons.gateway),
        MugenUI.el("div", { class: "subtitle" }, "Rangkuman dan rincian transaksi pembayaran online (QRIS, Virtual Account, e-wallet) per tanggal."),
      ]),
    ]));

    if (level === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }

    const riwayatCard = MugenUI.el("div", { class: "card rf-owner-kiri" });
    const wadahRincian = MugenUI.el("div", { class: "card rf-owner-kanan" });
    root.appendChild(MugenUI.el("div", { class: "rf-owner-grid" }, [riwayatCard, wadahRincian]));

    riwayatCard.appendChild(MugenUI.el("div", { class: "rf-judul-halaman rf-judul-kartu" }, [
      MugenUI.el("span", { class: "rf-judul-ikon rf-judul-ikon--kecil", html: MugenIcons.calendar || "" }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Riwayat Rekap Harian"),
        MugenUI.el("div", { class: "subtitle" }, "Daftar rekap transaksi per tanggal."),
      ]),
    ]));
    const riwayatBody = MugenUI.el("div", { class: "rf-tabel rf-tabel--tetap rf-tbl-riwayat" });
    riwayatCard.appendChild(riwayatBody);
    riwayatCard.appendChild(MugenRekapFaspay.keteranganStatusRekap());

    let hariIni = null;       // transaksi hari berjalan (belum direkap)
    let daftar = [];          // rekap tersimpan beberapa hari terakhir
    let tanggalAktif = null;

    function barisRiwayat() {
      const baris = [...daftar];
      if (hariIni && hariIni.jumlah_transaksi > 0 && !baris.some((r) => r.tanggal === hariIni.tanggal)) baris.unshift(hariIni);
      return baris;
    }

    function gambarRiwayat() {
      riwayatBody.innerHTML = "";
      riwayatBody.appendChild(MugenRekapFaspay.tabelRiwayat(barisRiwayat(), {
        gaya: "owner",
        tanggalAktif,
        onDetail: (baris) => pilihTanggal(baris.tanggal),
        emptyText: "Belum ada rekap. Rekap dibuat otomatis tiap pukul 00.05 WIB untuk hari yang punya transaksi pembayaran online.",
      }));
    }

    function gambarDetail(detail, tanggal) {
      wadahRincian.innerHTML = "";
      if (!detail) {
        wadahRincian.appendChild(MugenUI.emptyState(
          `Tidak ada transaksi pembayaran online pada ${MugenRekapFaspay.tanggalSingkat(tanggal)}.`));
        return;
      }
      wadahRincian.appendChild(MugenRekapFaspay.rincian(detail, { gaya: "owner" }));
    }

    async function ambilDetail(tanggal) {
      if (hariIni && tanggal === hariIni.tanggal) {
        hariIni = await MugenApi.get("/api/settlement-faspay/hari-berjalan");
        return hariIni.jumlah_transaksi > 0 ? hariIni : null;
      }
      const hasil = await MugenApi.get(`/api/settlement-faspay?tanggal=${encodeURIComponent(tanggal)}`);
      if (!hasil.length) return null;
      return MugenApi.get(`/api/settlement-faspay/${hasil[0].id}`);
    }

    let nomorPilihan = 0;   // penanda klik terakhir: respons lama tidak boleh menimpa pilihan yang lebih baru

    function gambarMemuat() {
      wadahRincian.innerHTML = "";
      wadahRincian.appendChild(MugenUI.skeleton("card", { lines: 10 }));
    }

    async function pilihTanggal(tanggal) {
      const saya = ++nomorPilihan;
      tanggalAktif = tanggal;
      gambarRiwayat();      // tombol & baris aktif langsung pindah
      gambarMemuat();       // kartu rincian langsung loading, bukan menampilkan tanggal lama
      try {
        const detail = await ambilDetail(tanggal);
        if (saya !== nomorPilihan) return;
        gambarDetail(detail, tanggal);
      } catch (e) {
        if (saya !== nomorPilihan) return;
        wadahRincian.innerHTML = "";
        wadahRincian.appendChild(MugenUI.errorState(e.message));
      }
    }

    // ---- Muat awal ----
    await MugenUI.refreshInto(riwayatBody, async () => {
      try {
        hariIni = await MugenApi.get("/api/settlement-faspay/hari-berjalan");
        daftar = await MugenApi.get(
          `/api/settlement-faspay?tanggal_mulai=${_geser(hariIni.tanggal, -(HARI_RIWAYAT - 1))}&tanggal_selesai=${hariIni.tanggal}`);
        return MugenUI.el("div");
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
    }, { skeleton: { kind: "table", cols: 8, rows: 3 } });
    if (!hariIni) return;

    // Tanggal awal: hari ini kalau sudah ada transaksi, kalau tidak rekap terbaru.
    let awal = hariIni.tanggal;
    if (!(hariIni.jumlah_transaksi > 0)) {
      if (daftar.length) {
        awal = daftar[0].tanggal;
      } else {
        try {
          const terbaru = await MugenApi.get("/api/settlement-faspay?tanggal=terbaru");
          if (terbaru.length) awal = terbaru[0].tanggal;
        } catch (e) { /* tetap hari ini */ }
      }
    }
    await pilihTanggal(awal);
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js -- expose
// eksplisit ke window supaya page_loader.js bisa memverifikasi modul berhasil dimuat.
window.PageSettlementFaspay = PageSettlementFaspay;
