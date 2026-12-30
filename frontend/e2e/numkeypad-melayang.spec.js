// e2e/numkeypad-melayang.spec.js — Keypad angka (Tips / Uang Cash Diterima, dll) di perangkat sentuh (PERMINTAAN Owner):
//  * layar LEBAR (laptop Windows layar sentuh, tablet landscape): keypad MELAYANG menempel di bawah/atas kolom,
//    TIDAK mendorong konten (tanpa spacer, tanpa scroll otomatis), tidak menutupi kolom yang diisi
//  * layar SEMPIT (HP): tetap bottom sheet di dasar layar
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.use({ hasTouch: true });

// Kolom uji disuntik ke halaman setelah login (MugenUI = const global top-level, bukan properti window).
async function suntikKolom(page, atasPx) {
  await page.evaluate((atas) => {
    const host = document.createElement("div");
    host.id = "uji-host";
    host.style.cssText = `position:fixed;top:${atas}px;left:220px;width:260px;z-index:10;`;
    const input = document.createElement("input");
    input.id = "uji-tips";
    host.appendChild(input);
    document.body.appendChild(host);
    MugenUI.attachNumericKeypad(input, { rupiah: true, label: "Tips" });
  }, atasPx);
}
const sheet = (page) => page.locator(".numkeypad-sheet");
// kartu punya animasi masuk (geser + pudar) -- ukur posisi SETELAH animasinya selesai
const tungguAnimasi = (page) => page.waitForTimeout(500);

test.describe("Keypad angka — layar lebar (melayang)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page, "e2eowner", "e2eowner12345");
  });

  test("tampil MELAYANG di bawah kolom, tidak mendorong konten, tidak menutupi kolom", async ({ page }) => {
    await suntikKolom(page, 200);
    const scrollSebelum = await page.evaluate(() => document.scrollingElement.scrollTop);
    await page.locator("#uji-tips").tap();
    await expect(page.locator(".numkeypad-overlay--melayang")).toHaveCount(1);
    await expect(sheet(page)).toBeVisible();
    await tungguAnimasi(page);

    const input = await page.locator("#uji-tips").boundingBox();
    const s = await sheet(page).boundingBox();
    expect(s.y).toBeGreaterThanOrEqual(input.y + input.height);          // di BAWAH kolom
    expect(s.y).toBeLessThan(input.y + input.height + 30);                // menempel dekat kolom
    expect(s.x + s.width).toBeLessThanOrEqual(1280);
    expect(s.width).toBeLessThan(400);                                    // kartu, bukan selebar layar

    // TIDAK mendorong konten: tidak ada spacer ditambahkan & posisi scroll tak berubah & kolom tidak bergeser
    expect(await page.locator("body > div[aria-hidden=true][style*='flex:none']").count()).toBe(0);
    expect(await page.evaluate(() => document.scrollingElement.scrollTop)).toBe(scrollSebelum);
    const inputSesudah = await page.locator("#uji-tips").boundingBox();
    expect(inputSesudah.y).toBe(input.y);
  });

  test("kolom dekat dasar layar -> keypad muncul DI ATAS kolom (tidak menutupi) dan tetap tidak mendorong", async ({ page }) => {
    await suntikKolom(page, 700);
    const input = await page.locator("#uji-tips").boundingBox();
    await page.locator("#uji-tips").tap();
    await expect(sheet(page)).toBeVisible();
    await tungguAnimasi(page);
    const s = await sheet(page).boundingBox();
    expect(s.y + s.height).toBeLessThanOrEqual(input.y);                  // sepenuhnya di atas kolom
    expect(s.y).toBeGreaterThanOrEqual(0);
    expect((await page.locator("#uji-tips").boundingBox()).y).toBe(input.y);
  });

  test("mengetik lewat keypad mengisi kolom; Selesai menutup; tetap di dalam layar saat jendela diperkecil", async ({ page }) => {
    await suntikKolom(page, 200);
    await page.locator("#uji-tips").tap();
    await page.locator(".numkeypad-btn", { hasText: /^2$/ }).tap();
    await page.locator(".numkeypad-btn", { hasText: /^5$/ }).tap();
    await page.locator(".numkeypad-btn", { hasText: /^00$/ }).tap();
    await expect(page.locator("#uji-tips")).toHaveValue("Rp 2.500");
    await expect(page.locator(".numkeypad-nilai")).toHaveText("Rp2.500");

    // jendela diubah ukurannya -> kartu tetap di dalam layar
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.waitForTimeout(200);
    const s = await sheet(page).boundingBox();
    expect(s.x + s.width).toBeLessThanOrEqual(1000);
    expect(s.y + s.height).toBeLessThanOrEqual(700);

    await page.locator(".numkeypad-enter").tap();
    await expect(page.locator(".numkeypad-overlay")).toHaveCount(0);
  });
});

test.describe("Keypad angka — layar sempit (HP)", () => {
  test("tetap bottom sheet di dasar layar", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await login(page, "e2eowner", "e2eowner12345");
    await suntikKolom(page, 150);
    await page.locator("#uji-tips").tap();
    await expect(sheet(page)).toBeVisible();
    await expect(page.locator(".numkeypad-overlay--melayang")).toHaveCount(0);
    await tungguAnimasi(page);
    const s = await sheet(page).boundingBox();
    expect(Math.round(s.y + s.height)).toBe(800);                         // menempel di dasar layar
  });
});
