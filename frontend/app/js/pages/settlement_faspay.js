// pages/settlement_faspay.js — "Rekap Payment Gateway" (sebelumnya
// "Settlement Faspay"): rekap harian transaksi pembayaran online (QRIS,
// Virtual Account, Direct Debit) toko INI SENDIRI, dibuat OTOMATIS oleh
// sistem pukul 00.05 WIB untuk hari sebelumnya. Tenant hanya MELIHAT.
// Bahasa sehari-hari + keterangan tiap transaksi yang jelas penyebabnya;
// tampilannya dipakai bersama Super Admin (js/rekap_faspay.js).
//
// Backend (routers/faspay_settlement.py) SELALU men-scope tenant_id dari
// akun login, TIDAK PERNAH menerima tenant_id dari parameter apa pun di sini.
//
// PERMINTAAN OWNER (menu tanpa jeda loading): sama seperti
// riwayat_transaksi.js -- halaman ini SENGAJA TIDAK diikutkan ke pola
// cache halamanKotor, karena status rekap berubah lewat pemeriksaan
// Super Admin ke Faspay, bukan dari aksi akun yang sedang login ini.

const PageSettlementFaspay = (() => {
  async function render(root) {
    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Rekap Payment Gateway", MugenIcons.keuangan));
    root.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Rekap harian transaksi pembayaran online (QRIS, Virtual Account, Direct Debit) yang dibuat otomatis setiap hari pukul 00.05 WIB untuk transaksi hari sebelumnya. Anda tidak perlu mengajukan apa pun."));

    const level = await MugenMenuAccess.get("settlement_faspay");
    if (level === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }

    const wadahTiles = MugenUI.el("div");
    const riwayatCard = MugenUI.el("div", { class: "card" });
    const wadahRincian = MugenUI.el("div");
    root.appendChild(wadahTiles);
    root.appendChild(riwayatCard);
    root.appendChild(wadahRincian);

    riwayatCard.appendChild(MugenUI.el("h2", {}, "Rekap Pembayaran"));
    // Tampil PER HARI saja (bukan semua hari sekaligus): awalnya tanggal
    // terbaru yang punya rekap, bisa diganti lewat pilihan tanggal.
    const inputTanggal = MugenUI.el("input", { type: "date" });
    const btnTampil = MugenUI.el("button", { class: "btn-primary" }, "Tampilkan");
    const btnTerbaru = MugenUI.el("button", { type: "button" }, "Tanggal Terbaru");
    riwayatCard.appendChild(MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:8px;align-items:flex-end;" }, [
      MugenUI.el("div", {}, [MugenUI.el("label", {}, "Tanggal"), inputTanggal]), btnTampil, btnTerbaru,
    ]));
    const riwayatBody = MugenUI.el("div", { style: "margin-top:8px;" });
    riwayatCard.appendChild(riwayatBody);

    let daftar = [];
    let idAktif = null;

    function gambarTiles(s) {
      wadahTiles.innerHTML = "";
      if (s) wadahTiles.appendChild(MugenRekapFaspay.kotakRingkasan(s));
    }

    function gambarRiwayat() {
      riwayatBody.innerHTML = "";
      riwayatBody.appendChild(MugenRekapFaspay.tabelRiwayat(daftar, {
        idAktif,
        onDetail: (baris, tombol) => bukaRincian(baris, tombol),
        emptyText: "Belum ada rekap. Rekap dibuat otomatis tiap pukul 00.05 WIB untuk hari yang punya transaksi pembayaran online.",
      }));
    }

    async function bukaRincian(baris, tombol) {
      try {
        const detail = await MugenUI.withButtonLoading(tombol, () => MugenApi.get(`/api/settlement-faspay/${baris.id}`));
        idAktif = baris.id;
        gambarTiles(detail);
        gambarRiwayat();
        wadahRincian.innerHTML = "";
        const kartu = MugenUI.el("div", { class: "card" }, [
          MugenRekapFaspay.rincian(detail, {
            onTutup: () => { idAktif = null; wadahRincian.innerHTML = ""; gambarTiles(daftar[0]); gambarRiwayat(); },
          }),
        ]);
        wadahRincian.appendChild(kartu);
        kartu.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    }

    async function muat(tanggal) {
      await MugenUI.refreshInto(riwayatBody, async () => {
        try {
          idAktif = null;
          wadahRincian.innerHTML = "";
          daftar = await MugenApi.get(`/api/settlement-faspay?tanggal=${encodeURIComponent(tanggal || "terbaru")}`);
          if (daftar[0] && daftar[0].tanggal) inputTanggal.value = daftar[0].tanggal;
          gambarTiles(daftar[0]);
          return MugenRekapFaspay.tabelRiwayat(daftar, {
            idAktif,
            onDetail: (baris, tombol) => bukaRincian(baris, tombol),
            emptyText: "Tidak ada rekap pada tanggal ini. Rekap dibuat otomatis tiap pukul 00.05 WIB untuk hari yang punya transaksi pembayaran online.",
          });
        } catch (e) {
          return MugenUI.errorState(e.message);
        }
      }, { skeleton: { kind: "table", cols: 8, rows: 3 } });
    }
    btnTampil.addEventListener("click", () => { if (inputTanggal.value) muat(inputTanggal.value); });
    btnTerbaru.addEventListener("click", () => muat("terbaru"));
    await muat("terbaru");
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js (lihat
// catatan identik di pages/riwayat_transaksi.js) -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul berhasil dimuat.
window.PageSettlementFaspay = PageSettlementFaspay;
