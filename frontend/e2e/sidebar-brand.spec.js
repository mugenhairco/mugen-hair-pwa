// e2e/sidebar-brand.spec.js — PERMINTAAN Owner: nama tenant (.brand-name)
// dihapus dari kotak brand SIDEBAR dan dari kartu Login/Register/Lupa
// Password/Reset Password/Verifikasi Email/Subscription Blocked -- logo
// (.brand-logo/.login-logo) diperbesar jadi satu-satunya identitas visual.
// Tenant yang BELUM upload logo sendiri jatuh ke logo bawaan Rivoir (lihat
// brand.js::LOGO_FALLBACK_RIVOIR) -- TIDAK PERNAH dibiarkan kosong lagi.
const fs = require("fs");
const path = require("path");
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const API_LOCAL = "http://127.0.0.1:8031";

test.describe("Brand (sidebar + halaman Login) — nama tenant dihapus, logo diperbesar + fallback Rivoir", () => {
  test("Sidebar: tidak ada nama tenant, logo diperbesar, fallback Rivoir kalau tenant belum upload logo", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1500);

    const brandBox = page.locator(".sidebar .brand");
    await expect(brandBox).toBeVisible();
    // TIDAK ada elemen teks nama tenant di kotak brand sidebar sama sekali.
    await expect(brandBox.locator(".brand-name")).toHaveCount(0);
    // Desain sidebar baru: logo dalam kotak putih + teks platform "Rivoir / POS · Point of Sale"
    // (identitas platform, BUKAN nama tenant).
    await expect(brandBox.locator(".brand-judul")).toHaveText("Rivoir");
    await expect(brandBox.locator(".brand-sub")).toHaveText("POS · Point of Sale");

    const logo = brandBox.locator(".brand-logo");
    await expect(logo).toHaveCount(1);
    const lebar = await logo.evaluate((el) => parseFloat(getComputedStyle(el).width));
    // Kotak logo tetap 44px (lihat ".sidebar .brand-logo" di style.css).
    expect(lebar).toBeGreaterThanOrEqual(40);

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

  test("Halaman Login: tidak ada nama toko, tampil logo Rivoir lengkap", async ({ page }) => {
    await page.goto("/app/#/login", { waitUntil: "networkidle" });
    await page.waitForTimeout(800);

    // TIDAK ada elemen teks nama toko di halaman Login sama sekali.
    await expect(page.locator(".brand-name")).toHaveCount(0);

    // PERMINTAAN Owner: login platform menampilkan logo Rivoir lengkap (logo-rivoir.png),
    // bukan logo besar bawaan. Tanpa sesi/slug subdomain halaman Login SELALU platform.
    await expect(page.locator(".brand-logo.login-logo")).toHaveCount(0);
    const lockup = page.locator(".login-lockup");
    await expect(lockup).toBeVisible();
    await expect(lockup.locator("img")).toHaveAttribute("alt", "Rivoir");
    const src = await lockup.locator("img").evaluate((el) => el.src);
    expect(src).toContain("logo-rivoir.png");
  });

  test("Sidebar: logo lebar (rasio non-persegi) ikut rasio aspek asli, tidak dipaksa masuk kotak persegi", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1500);

    // Upload logo LEBAR (bca.png, 200x67px, rasio ~2.98:1) lewat page.request
    // (APIRequestContext terpisah dari halaman -- lihat catatan panjang soal
    // page.route()/route.fetch() kehilangan isi body multipart/form-data di
    // book-public-no-logo.spec.js, keterbatasan Playwright bukan bug app).
    // Desain sidebar terbaru (restyle sidebar): logo dimasukkan ke kotak putih persegi 44x44
    // dengan object-fit: contain, di samping teks "Rivoir / POS · Point of Sale".
    const token = await page.evaluate(() => localStorage.getItem("mugen_token"));
    const uploadRes = await page.request.post(`${API_LOCAL}/api/pengaturan/logo`, {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: fs.createReadStream(path.join(__dirname, "../app/img/banks/bca.png")) },
    });
    expect(uploadRes.ok()).toBeTruthy();
    expect((await uploadRes.json()).logo_url).toBeTruthy();

    // Reload supaya sidebar mengambil ulang identitas (brand.js) dengan
    // logo yang baru saja diupload.
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(1000);

    const logo = page.locator(".sidebar .brand-logo");
    await expect(logo).toBeVisible();
    const { lebar, tinggi } = await logo.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { lebar: parseFloat(cs.width), tinggi: parseFloat(cs.height) };
    });
    // Desain sidebar baru: logo SELALU dalam kotak putih persegi 44x44 (object-fit: contain), jadi logo
    // lebar tetap muat utuh di dalam kotak -- tidak melebar keluar dan tidak memotong ttulisan sebelahnya.
    expect(lebar).toBeLessThanOrEqual(44);
    expect(tinggi).toBeLessThanOrEqual(44);
    expect(await logo.evaluate((el) => getComputedStyle(el).objectFit)).toBe("contain");
    await expect(page.locator(".sidebar .brand .brand-judul")).toBeVisible();
  });
});
