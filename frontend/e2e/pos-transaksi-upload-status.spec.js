// e2e/pos-transaksi-upload-status.spec.js — BUGFIX (laporan Owner: ikon
// "Sudah diupload" tampil di modal Detail Transaksi padahal transaksi itu
// BELUM PERNAH diupload -- dikonfirmasi lewat data produksi Neon,
// pos_transaksi.diupload_ke_rekap masih 0 walau modal sudah menampilkan
// centang non-aktif):
//
// pages/pos.js::_cacheTransaksiHariIni.data.ada_belum_diupload SEBELUMNYA
// HANYA diperbarui (ke `false`) tepat setelah klik "Upload" berhasil --
// TIDAK PERNAH di-set ULANG ke `true` saat transaksi/booking BARU (checkout
// sesi ini sendiri MAUPUN push dari device lain, lewat
// suntikTransaksiLunas()/suntikBookingLunas()) disuntik ke cache yang
// SUDAH terbuka sesi ini. Kalau cache terakhir kali dihitung backend SAAT
// tidak ada yang pending (baseline kosong), flag basi `false` itu nyangkut
// terus walau transaksi BARU (yang pasti belum diupload) masuk -- modal
// Detail Transaksi salah menampilkan "Sudah diupload".
//
// Dipicu lewat API publik PagePos.suntikTransaksiLunas() (SAMA PERSIS
// jalur nyata push "pos_transaksi_lunas", lihat app.js) -- BUKAN memanggil
// internal langsung.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("POS — status upload di modal Detail Transaksi", () => {
  test("transaksi baru disuntik ke cache -- ikon harus Upload, bukan Sudah diupload", async ({ page }) => {
    await page.route("**/api/pos/transaksi-hari-ini", async (route) => {
      // Baseline: TIDAK ADA transaksi sama sekali hari ini -- backend
      // genuinely menghitung ada_belum_diupload: false (tidak ada yang
      // pending) SAAT tab ini pertama kali dibuka sesi ini.
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({
          service: [], produk: [], rincian_metode: {}, total_keseluruhan: 0,
          penyesuaian: [], rincian_service: [], rincian_per_barber: [],
          total_tips: 0, total_produk: 0, ada_belum_diupload: false,
        }),
      });
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.click('nav a[href="#/pos"]');
    await page.waitForTimeout(1000);
    await page.click("text=Transaksi Hari Ini");
    await page.waitForTimeout(500);

    // Transaksi BARU "masuk" (checkout sesi ini sendiri ATAU push dari
    // device lain) -- disuntik lewat jalur publik yang SAMA PERSIS dipakai
    // app.js untuk push "pos_transaksi_lunas", BUKAN fetch ulang.
    const tanggalHariIni = await page.evaluate(() => MugenUI.isoHariIniWib());
    await page.evaluate((tanggal) => {
      PagePos.suntikTransaksiLunas({
        id: 999001, tanggal, jam: "16:35", metode_pembayaran: "qris", total_harga: 120000,
        daftar_barber: [{
          barber_id: 1, nama: "Romen",
          daftar_service: [{ nama: "Haircut + Wash", harga: 120000 }],
          tips: 0,
        }],
        daftar_produk: [],
      });
    }, tanggalHariIni);
    await page.waitForTimeout(300);

    await page.click("text=Detail");
    await page.waitForTimeout(300);

    // Transaksi ini BARU (diupload_ke_rekap PASTI 0 di server) -- ikon
    // HARUS "Upload ke Rekap", BUKAN "Sudah diupload".
    // (tombol sekarang berlabel teks, bukan atribut aria-label)
    await expect(page.locator("button.pos-btn-upload", { hasText: "Upload ke Rekap" })).toBeVisible();
    await expect(page.locator("button.pos-btn-upload", { hasText: "Sudah diupload" })).toHaveCount(0);
  });
});
