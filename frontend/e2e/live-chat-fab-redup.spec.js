// e2e/live-chat-fab-redup.spec.js — tombol mengambang Live Chat (PERMINTAAN Owner):
//  * warna ungu pekat seperti tombol utama (#6D28D9)
//  * 2 detik tidak dipakai -> meredup supaya konten di belakangnya terlihat, TAPI tidak pernah hilang 100%
//  * disentuh/di-hover -> terang penuh lagi; panel ditutup -> terang lagi lalu meredup lagi
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const opacity = (page) => page.locator(".rfc-fab").evaluate((e) => Number(getComputedStyle(e).opacity));

async function mulai(page) {
  await page.route("**/api/live-chat/kontak", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.locator(".rfc-fab")).toBeVisible();
}

test.describe("Live Chat — tombol mengambang", () => {
  test("ungu pekat (#6D28D9) dan ikon putih", async ({ page }) => {
    await mulai(page);
    const gaya = await page.locator(".rfc-fab").evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, warna: getComputedStyle(e).color }));
    expect(gaya.bg).toBe("rgb(109, 40, 217)");
    expect(gaya.warna).toBe("rgb(255, 255, 255)");
  });

  test("2 detik tidak dipakai -> meredup tapi TIDAK hilang total (opacity antara 0.2 dan 0.6)", async ({ page }) => {
    await mulai(page);
    await page.mouse.move(5, 5);
    await expect(page.locator(".rfc-fab")).toHaveClass(/rfc-fab--redup/, { timeout: 6000 });
    await page.waitForTimeout(700);   // tunggu transisi 500ms selesai
    const o = await opacity(page);
    expect(o).toBeGreaterThan(0.2);
    expect(o).toBeLessThan(0.6);
  });

  test("di-hover -> terang penuh dan tetap terang selama kursor di atasnya; setelah lepas, meredup lagi", async ({ page }) => {
    await mulai(page);
    await page.mouse.move(5, 5);
    await expect(page.locator(".rfc-fab")).toHaveClass(/rfc-fab--redup/, { timeout: 6000 });
    await page.locator(".rfc-fab").hover();
    await expect(page.locator(".rfc-fab")).not.toHaveClass(/rfc-fab--redup/);
    await page.waitForTimeout(2600);                                   // lebih lama dari 2 detik, kursor masih di atas
    await expect(page.locator(".rfc-fab")).not.toHaveClass(/rfc-fab--redup/);
    await page.mouse.move(5, 5);                                       // kursor pergi
    await expect(page.locator(".rfc-fab")).toHaveClass(/rfc-fab--redup/, { timeout: 6000 });
  });

  test("panel dibuka lalu ditutup -> tombol terang lagi, kemudian meredup lagi setelah 2 detik", async ({ page }) => {
    await mulai(page);
    await page.mouse.move(5, 5);
    await expect(page.locator(".rfc-fab")).toHaveClass(/rfc-fab--redup/, { timeout: 6000 });
    await page.locator(".rfc-fab").click({ force: true });
    await expect(page.locator(".rfc-panel")).toBeVisible();
    await page.locator(".rfc-panel .rfc-header button[aria-label='Tutup']").click();
    await expect(page.locator(".rfc-panel")).toBeHidden();
    await expect(page.locator(".rfc-fab")).not.toHaveClass(/rfc-fab--redup/);
    await page.mouse.move(5, 5);
    await expect(page.locator(".rfc-fab")).toHaveClass(/rfc-fab--redup/, { timeout: 6000 });
  });
});
