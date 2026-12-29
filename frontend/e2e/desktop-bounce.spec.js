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

test.describe("Aplikasi desktop (Electron) — pantulan scroll layar sentuh", () => {
  test.use({ userAgent: UA_ELECTRON, hasTouch: true });

  test("Jari menarik saat mentok bawah: bergeser; jari diangkat: memantul kembali", async ({ page }) => {
    await siapkan(page);
    const cdp = await page.context().newCDPSession(page);
    const kirim = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 700, y }] });
    await kirim("touchStart", 400);
    for (let y = 380; y >= 300; y -= 20) await kirim("touchMove", y); // jari ke atas = dorong melewati dasar
    await expect.poll(() => transform(page)).toMatch(/translate3d\(0px, -\d/);
    await page.waitForTimeout(300); // jari masih menempel: TIDAK boleh lepas sendiri
    expect(await transform(page)).toMatch(/translate3d\(0px, -\d/);
    await kirim("touchEnd");
    await expect.poll(() => transform(page), { timeout: 3000 }).toBe("");
  });

  test("Mentok atas: jari menarik ke bawah bergeser lalu kembali saat diangkat", async ({ page }) => {
    await siapkan(page);
    await page.evaluate(() => { document.querySelector(".content").scrollTop = 0; });
    const cdp = await page.context().newCDPSession(page);
    const kirim = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 700, y }] });
    await kirim("touchStart", 200);
    for (let y = 220; y <= 300; y += 20) await kirim("touchMove", y);
    await expect.poll(() => transform(page)).toMatch(/translate3d\(0px, \d/);
    await kirim("touchEnd");
    await expect.poll(() => transform(page), { timeout: 3000 }).toBe("");
  });
});

test.describe("Aplikasi desktop (Electron) — isi lebih pendek dari layar (layar penuh)", () => {
  test.use({ userAgent: UA_ELECTRON });

  test("Halaman tanpa overflow tetap memantul saat didorong (roda)", async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 2400 }); // sangat tinggi => isi tidak perlu digulir
    await login(page, "e2eowner", "e2eowner12345");
    await page.goto("/app/#/pengaturan");
    await page.waitForTimeout(1500);
    const meluap = await page.evaluate(() => { const c = document.querySelector(".content"); return c.scrollHeight > c.clientHeight + 1; });
    expect(meluap).toBe(false);
    await page.mouse.move(700, 600);
    await page.mouse.wheel(0, 100);
    await expect.poll(() => transform(page)).toMatch(/translate3d\(0px, -\d/);
    await expect.poll(() => transform(page), { timeout: 3000 }).toBe("");
    await page.mouse.wheel(0, -100);
    await expect.poll(() => transform(page)).toMatch(/translate3d\(0px, \d/);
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
