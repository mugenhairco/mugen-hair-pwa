// e2e/sidebar-brand.spec.js — PERMINTAAN Owner: nama tenant (.brand-name)
// dihapus dari kotak brand SIDEBAR dan dari kartu Login/Register/Lupa
// Password/Reset Password/Verifikasi Email/Subscription Blocked -- logo
// (.brand-logo/.login-logo) diperbesar jadi satu-satunya identitas visual.
// Tenant yang BELUM upload logo sendiri jatuh ke logo bawaan Rivoir (lihat
// brand.js::LOGO_FALLBACK_RIVOIR) -- TIDAK PERNAH dibiarkan kosong lagi.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("Brand (sidebar + halaman Login) — nama tenant dihapus, logo diperbesar + fallback Rivoir", () => {
  test("Sidebar: tidak ada nama tenant, logo diperbesar, fallback Rivoir kalau tenant belum upload logo", async ({ page }) => {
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

    // SELALU ada gambar (logo tenant milik sendiri ATAU fallback Rivoir),
    // TIDAK PERNAH dibiarkan kosong/tersembunyi seperti dulu -- TIDAK
    // dipastikan src-nya PERSIS fallback di sini (tenant fixture e2e ini
    // bisa jadi SUDAH diupload logo oleh spec lain yang berbagi database
    // E2E yang sama, lihat catatan di playwright.config.js -- fallback
    // "icon-512.png" sendiri diverifikasi deterministik di test "Halaman
    // Login" di bawah, yang SELALU platform/tanpa logo tenant apa pun).
    await expect(logo).toBeVisible();
    const src = await logo.evaluate((el) => el.src);
    expect(src).toBeTruthy();
  });

  test("Halaman Login: tidak ada nama toko, logo diperbesar, fallback Rivoir", async ({ page }) => {
    await page.goto("/app/#/login", { waitUntil: "networkidle" });
    await page.waitForTimeout(800);

    // TIDAK ada elemen teks nama toko di halaman Login sama sekali.
    await expect(page.locator(".brand-name")).toHaveCount(0);

    const logo = page.locator(".brand-logo.login-logo");
    await expect(logo).toBeVisible();
    const lebar = await logo.evaluate((el) => parseFloat(getComputedStyle(el).width));
    // Ukuran LAMA 56px -- harus jauh lebih besar sekarang.
    expect(lebar).toBeGreaterThan(90);
    // Halaman Login tanpa sesi/slug subdomain SELALU platform -- belum
    // ada logo tenant, jadi harus jatuh ke logo bawaan Rivoir.
    const src = await logo.evaluate((el) => el.src);
    expect(src).toContain("icon-512.png");
  });
});
