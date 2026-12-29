// e2e/booking-tab-pipih.spec.js — pil tab menu Booking lebih pipih (tinggi dikurangi), ukuran font tetap 14px;
// pil tab halaman lain (POS) tidak berubah.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

async function ukurTab(page, hash) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForTimeout(1800);
  return page.locator(".mt-scroll button.mt-tab").first().evaluate((e) => {
    const c = getComputedStyle(e);
    return { tinggi: e.getBoundingClientRect().height, font: c.fontSize, bolds: c.fontWeight };
  });
}

test("pil tab menu Booking pipih, font tetap 14px; pil tab POS tidak berubah", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(1000);
  const booking = await ukurTab(page, "#/booking");
  expect(booking.font).toBe("14px");                       // ukuran font dipertahankan
  expect(booking.tinggi).toBeLessThanOrEqual(34);          // sebelumnya 40px
  expect(booking.tinggi).toBeGreaterThanOrEqual(28);
  await expect(page.locator(".mugen-tabs.bk-tabs-pipih")).toHaveCount(1);
  const pos = await ukurTab(page, "#/pos");
  expect(pos.tinggi).toBeGreaterThanOrEqual(38);           // POS tetap memakai pil standar
  await expect(page.locator(".mugen-tabs.bk-tabs-pipih")).toHaveCount(0);
});
