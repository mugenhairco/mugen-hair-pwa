// e2e/pricing-tahunan.spec.js — Halaman Harga situs statis (frontend/harga/
// index.html, BUKAN frontend/app/): toggle Bulanan / 6 Bulan / Tahunan
// menampilkan harga, badge, dan catatan "Setara Rp.../bulan" yang benar,
// dan mode Bulanan tetap identik (tanpa regresi) setelah berpindah-pindah mode.
const { test, expect } = require("./fixtures");

const KARTU = "#rv-price-grid .rv-price";
const TOGGLE = (page, teks) => page.locator("#rv-cycle button", { hasText: teks });

test.describe("Halaman Harga — toggle siklus langganan", () => {
  test("toggle Bulanan/6 Bulan/Tahunan menampilkan harga & badge yang benar", async ({ page }) => {
    await page.goto("/harga/", { waitUntil: "networkidle" });
    await expect(page.locator(KARTU).first()).toBeVisible({ timeout: 10000 });

    // --- Bulanan (default): tidak ada badge penghematan. ---
    await expect(page.locator(".rv-save-tag")).toHaveCount(0);
    await expect(page.locator("#rv-price-grid")).toContainText("Rp 188.000");

    // --- 6 Bulan ---
    await TOGGLE(page, "6 Bulan").click();
    await expect(page.locator("#rv-price-grid")).toContainText("Rp 950.000");
    await expect(page.locator(".rv-save-tag").first()).toHaveText("Paling Hemat");
    await expect(page.locator("#rv-price-grid")).toContainText("Hemat Rp");
    await expect(page.locator("#rv-price-grid")).not.toContainText("Setara Rp");

    // --- Tahunan ---
    await TOGGLE(page, "Tahunan").click();
    await expect(page.locator("#rv-price-grid")).toContainText("Rp 1.560.000");
    await expect(page.locator("#rv-price-grid")).toContainText("/ tahun");
    await expect(page.locator("#rv-price-grid")).toContainText("Setara Rp 130.000/bulan");
    await expect(page.locator("#rv-price-grid")).toContainText("Hemat dengan pembayaran tahunan");
    await expect(page.locator(".rv-save-tag").first()).toHaveText("⭐ Paling Hemat");
    await expect(page.locator("#rv-price-grid")).not.toContainText("Rp 950.000");

    // --- Kembali ke Bulanan: persis seperti semula. ---
    await TOGGLE(page, "Bulanan").click();
    await expect(page.locator(".rv-save-tag")).toHaveCount(0);
    await expect(page.locator("#rv-price-grid")).toContainText("Rp 188.000");
    await expect(page.locator("#rv-price-grid")).not.toContainText("Setara Rp");
  });

  test("toggle & badge Tahunan tidak terpotong di viewport mobile", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto("/harga/", { waitUntil: "networkidle" });
    await expect(page.locator(KARTU).first()).toBeVisible({ timeout: 10000 });

    const btnTahunan = TOGGLE(page, "Tahunan");
    await expect(btnTahunan).toBeVisible();
    const btnBox = await btnTahunan.boundingBox();
    const toggleBox = await page.locator("#rv-cycle").boundingBox();
    expect(btnBox.x + btnBox.width).toBeLessThanOrEqual(375 + 1);
    expect(toggleBox.x + toggleBox.width).toBeLessThanOrEqual(375 + 1);

    await btnTahunan.click();
    const badge = page.locator(".rv-save-tag").first();
    await expect(badge).toBeVisible();
    const badgeBox = await badge.boundingBox();
    expect(badgeBox.x).toBeGreaterThanOrEqual(-1);
    expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(375 + 1);
  });
});
