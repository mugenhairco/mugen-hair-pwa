// e2e/desktop-bounce.spec.js — Efek pantulan saat scroll mentok HANYA di
// aplikasi desktop (Electron, lihat js/desktop_bounce.js). Browser biasa tidak berubah.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const UA_ELECTRON =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Rivoir/1.0.0 Chrome/130.0.0.0 Electron/45.0.0 Safari/537.36";

async function siapkan(page) {
  await page.setViewportSize({ width: 1200, height: 600 });
  await login(page, "e2eowner", "e2eowner12345");
  await page.goto("/app/#/pengaturan");
  await page.waitForTimeout(1500);
  await page.evaluate(() => { const c = document.querySelector(".content"); c.scrollTop = c.scrollHeight; });
  await page.mouse.move(700, 300);
}
const transform = (page) => page.evaluate(() => document.querySelector(".content").style.transform || "");

test.describe("Aplikasi desktop (Electron) — pantulan scroll", () => {
  test.use({ userAgent: UA_ELECTRON });

  test("Mentok bawah: konten bergeser lalu memantul kembali; scroll biasa tidak memantul", async ({ page }) => {
    await siapkan(page);
    await page.mouse.wheel(0, 100);
    await expect.poll(() => transform(page)).toMatch(/translate3d\(0px, -\d/);
    await expect.poll(() => transform(page), { timeout: 3000 }).toBe("");
    // di tengah (belum mentok) tidak memantul
    await page.evaluate(() => { document.querySelector(".content").scrollTop = 50; });
    await page.mouse.wheel(0, 20);
    await page.waitForTimeout(100);
    expect(await transform(page)).toBe("");
  });

  test("Mentok atas: bergeser ke bawah lalu kembali", async ({ page }) => {
    await siapkan(page);
    await page.evaluate(() => { document.querySelector(".content").scrollTop = 0; });
    await page.mouse.wheel(0, -100);
    await expect.poll(() => transform(page)).toMatch(/translate3d\(0px, \d/);
    await expect.poll(() => transform(page), { timeout: 3000 }).toBe("");
  });
});

test.describe("Browser biasa — tanpa efek pantulan buatan", () => {
  test("Mentok bawah tidak menambah transform", async ({ page }) => {
    await siapkan(page);
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(150);
    expect(await transform(page)).toBe("");
  });
});
