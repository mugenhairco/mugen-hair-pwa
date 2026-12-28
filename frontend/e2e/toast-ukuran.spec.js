// e2e/toast-ukuran.spec.js — Pop up pemberitahuan (toast) dari atas layar diperkecil 20% (440px -> 352px).
const { test, expect } = require("./fixtures");

test("toast dari atas layar berukuran 80% dari semula", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/app/#/login", { waitUntil: "networkidle" });
  await page.evaluate(() => MugenUI.toast("Pesan uji ukuran toast", "error"));
  const t = page.locator(".toast").first();
  await expect(t).toBeVisible();
  await page.waitForTimeout(700);   // animasi turun selesai
  const u = await page.evaluate(() => {
    const e = document.querySelector(".toast");
    const cs = (s) => getComputedStyle(e.querySelector(s));
    return { lebar: e.getBoundingClientRect().width, judul: cs(".toast-title").fontSize, pesan: cs(".toast-message").fontSize, ikon: e.querySelector(".toast-icon").getBoundingClientRect().width };
  });
  expect(Math.round(u.lebar)).toBe(352);                 // 440 x 0,8
  expect(u.judul).toBe("13.6px");                        // 17 x 0,8
  expect(u.pesan).toBe("11.2px");                        // 14 x 0,8
  expect(Math.round(u.ikon)).toBe(37);                   // 46 x 0,8
});
