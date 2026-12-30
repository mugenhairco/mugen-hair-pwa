// e2e/numkeypad-tanpa-dorong.spec.js — Keypad angka (Tips / Uang Cash Diterima, dll) di perangkat sentuh (PERMINTAAN Owner):
//  * layar LEBAR (laptop Windows layar sentuh, tablet landscape): keypad rata di DASAR layar dan TIDAK mendorong
//    konten (tanpa spacer, tanpa scroll otomatis, kolom tidak bergeser)
//  * layar SEMPIT (HP): perilaku semula -- bottom sheet + ruang tambahan supaya kolom tidak tertutup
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
const spacer = (page) => page.locator("body > div[aria-hidden=true][style*='flex:none']");

test.describe("Keypad angka — layar lebar (rata dasar, tanpa mendorong konten)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1500);   // beri waktu router/dashboard selesai (hashchange menutup keypad)
  });

  for (const [nama, atas] of [["kolom di bagian atas", 200], ["kolom dekat dasar layar", 700]]) {
    test(`${nama}: keypad rata di dasar layar dan konten TIDAK terdorong`, async ({ page }) => {
      await suntikKolom(page, atas);
      const scrollSebelum = await page.evaluate(() => document.scrollingElement.scrollTop);
      const input = await page.locator("#uji-tips").boundingBox();
      await page.locator("#uji-tips").tap();
      await expect(sheet(page)).toBeVisible();
      await tungguAnimasi(page);

      const s = await sheet(page).boundingBox();
      expect(Math.round(s.y + s.height)).toBe(800);                        // menempel di dasar layar
      expect(s.y).toBeGreaterThan(300);                                    // bukan di tengah layar
      expect(s.width).toBeLessThanOrEqual(460);                            // lebar bottom sheet seperti semula

      // konten TIDAK terdorong: tanpa spacer, posisi scroll tetap, kolom tidak bergeser
      expect(await spacer(page).count()).toBe(0);
      expect(await page.evaluate(() => document.scrollingElement.scrollTop)).toBe(scrollSebelum);
      expect((await page.locator("#uji-tips").boundingBox()).y).toBe(input.y);
    });
  }

  test("mengetik lewat keypad mengisi kolom (nilai tampil di kepala keypad); Selesai menutup", async ({ page }) => {
    await suntikKolom(page, 700);   // kolom boleh tertutup keypad -- nilainya tetap terlihat di kepala keypad
    await page.locator("#uji-tips").tap();
    await page.locator(".numkeypad-btn", { hasText: /^2$/ }).tap();
    await page.locator(".numkeypad-btn", { hasText: /^5$/ }).tap();
    await page.locator(".numkeypad-btn", { hasText: /^00$/ }).tap();
    await expect(page.locator("#uji-tips")).toHaveValue("Rp 2.500");
    await expect(page.locator(".numkeypad-nilai")).toHaveText("Rp2.500");
    await page.locator(".numkeypad-enter").tap();
    await expect(page.locator(".numkeypad-overlay")).toHaveCount(0);
  });
});

test.describe("Keypad angka — layar sempit (HP)", () => {
  test("tetap bottom sheet di dasar layar dengan ruang tambahan (perilaku semula)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1500);
    await suntikKolom(page, 150);
    await page.locator("#uji-tips").tap();
    await expect(sheet(page)).toBeVisible();
    await tungguAnimasi(page);
    const s = await sheet(page).boundingBox();
    expect(Math.round(s.y + s.height)).toBe(800);                         // menempel di dasar layar
    expect(await spacer(page).count()).toBe(1);                           // ruang tambahan (perilaku HP) tetap ada
  });
});
