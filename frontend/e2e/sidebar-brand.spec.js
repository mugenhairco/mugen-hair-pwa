// e2e/sidebar-brand.spec.js — PERMINTAAN Owner: nama tenant (.brand-name)
// dihapus dari kotak brand SIDEBAR, logo (.brand-logo) diperbesar mengisi
// ruang -- lihat catatan panjang di nav.js/style.css. Class ".brand-name"/
// ".brand-logo" TETAP dipakai halaman lain (Login dkk, lewat brand.js) --
// test ini juga memastikan HALAMAN LOGIN TIDAK IKUT BERUBAH (scope fix
// murni sidebar).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("Sidebar — nama tenant dihapus, logo diperbesar", () => {
  test("Sidebar: tidak ada nama tenant, logo lebih besar dari sebelumnya", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1500);

    const brandBox = page.locator(".sidebar .brand");
    await expect(brandBox).toBeVisible();
    // TIDAK ada elemen teks nama tenant di kotak brand sidebar sama sekali.
    await expect(brandBox.locator(".brand-name")).toHaveCount(0);
    await expect(brandBox.locator("span")).toHaveCount(0);

    const logo = brandBox.locator(".brand-logo");
    await expect(logo).toHaveCount(1);
    const lebar = await logo.evaluate((el) => parseFloat(getComputedStyle(el).width));
    // Ukuran LAMA (sebelum perbaikan ini) adalah 52px -- harus jauh lebih
    // besar sekarang, bukan cuma beda tipis.
    expect(lebar).toBeGreaterThan(80);
  });

  test("Halaman Login TIDAK ikut berubah -- nama toko tetap tampil", async ({ page }) => {
    await page.goto("/app/#/login", { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    await expect(page.locator(".brand-name")).toBeVisible();
    const logo = page.locator(".brand-logo.login-logo");
    const lebar = await logo.evaluate((el) => parseFloat(getComputedStyle(el).width));
    expect(lebar).toBeLessThan(80); // ukuran login-logo (56px) tidak ikut membesar
  });
});
