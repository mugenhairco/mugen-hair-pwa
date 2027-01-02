// e2e/rekap-tanpa-tab.spec.js — Rekap: tab "Bulanan" dan "Pengeluaran" DIHAPUS total (PERMINTAAN Owner: pengeluaran dilihat di
// menu Kas & Pengeluaran, rekap per periode di Rekap Transaksi). Tersisa satu halaman (Transaksi) TANPA tab bar; halaman lain
// yang dulu terhubung ke Rekap (Kas & Pengeluaran, Komisi) tetap berjalan tanpa galat.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

async function masuk(page) {
  const galat = [];
  page.on("pageerror", (e) => galat.push(e.message));
  await page.route("**/api/booking/belum-dikonfirmasi", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"jumlah":0}' }));
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.getByText("Dashboard Owner").first()).toBeVisible({ timeout: 20000 });
  return galat;
}

test.describe("Rekap tanpa tab Bulanan/Pengeluaran", () => {
  test("halaman Rekap langsung menampilkan Transaksi, tanpa tab bar dan tanpa tombol Bulanan/Pengeluaran", async ({ page }) => {
    const galat = await masuk(page);
    const permintaan = [];
    page.on("request", (r) => { if (/\/api\/rekap\//.test(r.url())) permintaan.push(new URL(r.url()).pathname); });
    await page.evaluate(() => { location.hash = "#/rekap"; });
    await expect(page.getByText("Daftar Transaksi").first()).toBeVisible({ timeout: 20000 });
    expect(await page.locator(".mugen-tabs").count()).toBe(0);
    expect(await page.getByRole("button", { name: "Bulanan", exact: true }).count()).toBe(0);
    expect(await page.getByRole("button", { name: "Pengeluaran", exact: true }).count()).toBe(0);
    await page.waitForTimeout(1500);
    expect(permintaan.some((u) => /\/api\/rekap\/transaksi/.test(u))).toBe(true);
    expect(permintaan.some((u) => /\/api\/rekap\/(bulanan|pengeluaran)/.test(u))).toBe(false);   // tidak ada lagi pemanggilan ke data tab lama
    expect(galat).toEqual([]);
  });

  test("Kas & Pengeluaran dan Komisi (yang dulu terhubung ke Rekap) tetap terbuka tanpa galat", async ({ page }) => {
    const galat = await masuk(page);
    await page.evaluate(() => { location.hash = "#/keuangan/kas-pengeluaran"; });
    await expect(page.getByText("Riwayat Kas & Pengeluaran").first()).toBeVisible({ timeout: 20000 });
    await page.evaluate(() => { location.hash = "#/karyawan/komisi"; });
    await expect(page.locator("h2", { hasText: "Tambah Penyesuaian Komisi" })).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(800);
    expect(galat).toEqual([]);
  });
});
