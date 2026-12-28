// pages/settlement_faspay.js — "Rekap Payment Gateway": rekap harian transaksi
// pembayaran online (QRIS, Virtual Account, Direct Debit) toko INI SENDIRI.
// Rekap resmi dibuat OTOMATIS pukul 00.05 WIB untuk hari sebelumnya; transaksi
// HARI INI dibaca langsung (label "Belum Direkap"). Tenant hanya MELIHAT.
//
// Tata letak: pilih tanggal (panah hari sebelum/sesudah + "Hari Ini") -> kotak
// ringkasan hari itu -> riwayat rekap beberapa hari terakhir -> rincian
// transaksi hari yang dipilih. Tampilan dipakai bersama Super Admin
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

    root.appendChild(MugenUI.el("div", { class: "rf-header" }, [
      MugenUI.el("div", {}, [
        MugenUI.pageTitle("Rekap Payment Gateway", MugenIcons.gateway),
        MugenUI.el("div", { class: "subtitle" }, "Ringkasan dan detail transaksi pembayaran online (QRIS, Virtual Account, e-wallet) per tanggal."),
      ]),
      MugenUI.el("div", { class: "rf-header-badge" }, [
        MugenUI.el("span", { class: "rf-header-badge-ikon", html: MugenIcons.calendar }),
        MugenUI.el("span", {}, "Rekap dibuat otomatis setiap hari pukul 00.05 WIB"),
      ]),
    ]));

    if (level === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }

    // ---- Bar pilih tanggal ----
    const inputTanggal = MugenUI.el("input", { type: "date", "aria-label": "Pilih tanggal" });
    const btnKemarin = MugenUI.el("button", { type: "button", class: "rf-nav-btn", "aria-label": "Hari sebelumnya", html: MugenIcons.chevronKiri });
    const btnBesok = MugenUI.el("button", { type: "button", class: "rf-nav-btn", "aria-label": "Hari berikutnya", html: MugenIcons.chevronKanan });
    const btnHariIni = MugenUI.el("button", { type: "button", class: "rf-hari-ini" }, "Hari Ini");
    root.appendChild(MugenUI.el("div", { class: "card rf-bar-tanggal" }, [
      MugenUI.el("span", { class: "rf-bar-label" }, "Pilih Tanggal"),
      MugenUI.el("div", { class: "rf-input-tanggal" }, [
        MugenUI.el("span", { class: "rf-input-tanggal-ikon", html: MugenIcons.calendar }), inputTanggal,
      ]),
      MugenUI.el("div", { class: "rf-bar-aksi" }, [btnKemarin, btnHariIni, btnBesok]),
    ]));

    const wadahTiles = MugenUI.el("div");
    const riwayatCard = MugenUI.el("div", { class: "card" });
    const wadahRincian = MugenUI.el("div", { class: "card rf-kartu-rincian" });
    root.appendChild(wadahTiles);
    root.appendChild(riwayatCard);
    root.appendChild(wadahRincian);

    const btnUnduh = MugenUI.el("button", { type: "button", class: "rf-btn-unduh" }, [
      MugenUI.el("span", { class: "rf-btn-ikon", html: MugenIcons.download }), "Unduh Rekap",
    ]);
    riwayatCard.appendChild(MugenUI.el("div", { class: "rf-riwayat-kepala" }, [
      MugenUI.el("h2", {}, "Riwayat Rekap Harian"), btnUnduh,
    ]));
    const riwayatBody = MugenUI.el("div");
    riwayatCard.appendChild(riwayatBody);

    let hariIni = null;       // transaksi hari berjalan (belum direkap)
    let daftar = [];          // rekap tersimpan beberapa hari terakhir
    let detailAktif = null;   // rincian tanggal yang sedang dipilih
    let tanggalAktif = null;

    function barisRiwayat() {
      const baris = [...daftar];
      if (hariIni && hariIni.jumlah_transaksi > 0 && !baris.some((r) => r.tanggal === hariIni.tanggal)) baris.unshift(hariIni);
      return baris;
    }

    function gambarRiwayat() {
      riwayatBody.innerHTML = "";
      riwayatBody.appendChild(MugenRekapFaspay.tabelRiwayat(barisRiwayat(), {
        tanggalAktif,
        onDetail: (baris) => pilihTanggal(baris.tanggal),
        emptyText: "Belum ada rekap. Rekap dibuat otomatis tiap pukul 00.05 WIB untuk hari yang punya transaksi pembayaran online.",
      }));
    }

    function gambarDetail(detail, tanggal) {
      detailAktif = detail;
      wadahTiles.innerHTML = "";
      wadahRincian.innerHTML = "";
      btnUnduh.disabled = !detail || !(detail.items || []).length;
      if (!detail) {
        wadahRincian.appendChild(MugenUI.emptyState(
          `Tidak ada transaksi pembayaran online pada ${MugenRekapFaspay.tanggalSingkat(tanggal)}.`));
        return;
      }
      wadahTiles.appendChild(MugenRekapFaspay.kotakRingkasan(detail));
      wadahRincian.appendChild(MugenRekapFaspay.rincian(detail));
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

    async function pilihTanggal(tanggal) {
      tanggalAktif = tanggal;
      inputTanggal.value = tanggal;
      gambarRiwayat();
      try {
        gambarDetail(await ambilDetail(tanggal), tanggal);
      } catch (e) {
        wadahTiles.innerHTML = "";
        wadahRincian.innerHTML = "";
        wadahRincian.appendChild(MugenUI.errorState(e.message));
      }
    }

    inputTanggal.addEventListener("change", () => { if (inputTanggal.value) pilihTanggal(inputTanggal.value); });
    btnKemarin.addEventListener("click", () => tanggalAktif && pilihTanggal(_geser(tanggalAktif, -1)));
    btnBesok.addEventListener("click", () => {
      if (tanggalAktif && hariIni && tanggalAktif < hariIni.tanggal) pilihTanggal(_geser(tanggalAktif, 1));
    });
    btnHariIni.addEventListener("click", () => hariIni && pilihTanggal(hariIni.tanggal));
    btnUnduh.addEventListener("click", () => detailAktif && MugenRekapFaspay.unduhCsv(detailAktif));

    // ---- Muat awal ----
    await MugenUI.refreshInto(riwayatBody, async () => {
      try {
        hariIni = await MugenApi.get("/api/settlement-faspay/hari-berjalan");
        inputTanggal.max = hariIni.tanggal;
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
