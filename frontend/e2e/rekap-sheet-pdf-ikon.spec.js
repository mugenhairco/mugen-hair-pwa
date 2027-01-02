// e2e/rekap-sheet-pdf-ikon.spec.js — BUGFIX (laporan Owner): di sheet "Cetak Laporan PDF" (Rekap), ikon dan tulisan pada pilihan
// "Jenis Laporan" dan "Karyawan" saling timpa. Tulisan harus mulai SETELAH ikon.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test("sheet Cetak Laporan PDF: tulisan Jenis Laporan/Karyawan tidak menimpa ikon", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route("**/api/booking/belum-dikonfirmasi", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"jumlah":0}' }));
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.getByText("Dashboard Owner").first()).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => { location.hash = "#/rekap"; });
  await expect(page.getByText("Daftar Transaksi").first()).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: /Cetak PDF/ }).first().click();
  const sheet = page.locator(".rekap-sheet");
  await expect(sheet).toBeVisible();
  const pilihan = sheet.locator(".rekap-sheet-field .select-icon-wrap");
  expect(await pilihan.count()).toBeGreaterThanOrEqual(2);                       // Jenis Laporan + Karyawan
  await page.waitForTimeout(400);                                                 // tunggu animasi sheet naik
  const hasil = await pilihan.evaluateAll((els) => els.map((w) => {
    const ikon = w.querySelector(".select-icon svg").getBoundingClientRect();
    const sel = w.querySelector("select");
    const mulaiTulisan = sel.getBoundingClientRect().left + parseFloat(getComputedStyle(sel).paddingLeft);
    return { ikonKanan: ikon.right, mulaiTulisan };
  }));
  for (const h of hasil) expect(h.mulaiTulisan).toBeGreaterThan(h.ikonKanan + 4);   // ada jarak antara ikon dan tulisan
  await page.waitForTimeout(500);
});
