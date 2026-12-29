// e2e/superadmin-payment-gateway.spec.js — Super Admin > Payment Gateway: tampilan kartu per seksi (Faspay SNAP Advance)
// dengan navigasi seksi di kiri, pilihan Environment, kolom rahasia + tombol mata, alamat webhook + salin, dan tombol simpan.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("Super Admin: Payment Gateway (tampilan baru)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "e2esuper", "e2esuper12345");
    await page.locator("a:has-text('Payment Gateway'), .nav-item:has-text('Payment Gateway')").first().click();
    await expect(page.locator(".pgw-halaman")).toBeVisible({ timeout: 10000 });
    // tunggu konfigurasi selesai dimuat (kalau tidak, hasil muat bisa menimpa isian/pilihan tes)
    await expect(page.locator("#pgw-seksi-transaksi input[type=number]").first()).toHaveValue("30");
  });

  test("tanpa kartu/tulisan provider (Faspay SNAP Advance, Xpress); enam menu seksi ada", async ({ page }) => {
    await expect(page.locator(".pgw-provider, .pgw-pill-aktif")).toHaveCount(0);
    await expect(page.locator(".pgw-halaman")).not.toContainText(/Xpress|SNAP Advance/i);
    for (const judul of ["Konfigurasi Utama", "Kredensial Sandbox", "Kredensial Production", "Kanal Pembayaran", "Pengaturan Transaksi", "Alamat Webhook"]) {
      await expect(page.locator(".pgw-seksi h2", { hasText: judul })).toHaveCount(1);
      await expect(page.locator(".pgw-nav-item", { hasText: judul })).toHaveCount(1);
    }
  });

  test("Environment berupa dua pilihan bulat dan nilainya ikut tersimpan saat Simpan Konfigurasi", async ({ page }) => {
    await expect(page.locator(".pgw-env-pilihan.aktif")).toHaveText("Sandbox");
    await page.locator(".pgw-env-pilihan", { hasText: "Production" }).click();
    await expect(page.locator(".pgw-env-pilihan.aktif")).toHaveText("Production");
    let terkirim = null;
    await page.route("**/api/superadmin/snap-advance/config", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      terkirim = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await page.getByRole("button", { name: /Simpan Konfigurasi/ }).click();
    await expect.poll(() => terkirim && terkirim.environment).toBe("production");
    expect(terkirim).toHaveProperty("masa_berlaku_booking_menit");
    expect(terkirim).toHaveProperty("channel_id");
  });

  test("kolom rahasia disamarkan dan bisa dibuka lewat tombol mata; alamat webhook tersedia dengan tombol salin", async ({ page }) => {
    await page.locator(".pgw-nav-item", { hasText: "Kredensial Sandbox" }).click();
    const seksi = page.locator("#pgw-seksi-sandbox");
    const secret = seksi.locator("input.pgw-input-rahasia").first();
    await expect(secret).toHaveAttribute("type", "password");
    await seksi.locator(".pgw-mata").first().click();
    await expect(secret).toHaveAttribute("type", "text");
    const pk = seksi.locator("textarea.pgw-input-rahasia").first();
    await expect(pk).toHaveClass(/pgw-tersembunyi/);
    await seksi.locator(".pgw-mata").nth(1).click();
    await expect(pk).not.toHaveClass(/pgw-tersembunyi/);
    await page.locator(".pgw-nav-item", { hasText: "Alamat Webhook" }).click();
    const urls = await page.locator("#pgw-seksi-webhook input[readonly]").evaluateAll((els) => els.map((e) => e.value));
    expect(urls).toHaveLength(3);
    expect(urls[0]).toMatch(/\/v1\.0\/transfer-va\/payment$/);
    expect(urls[1]).toMatch(/\/v1\.0\/qr\/qr-mpm-notify$/);
    expect(urls[2]).toMatch(/\/v1\.0\/debit\/notify$/);
    await expect(page.locator("#pgw-seksi-webhook .pgw-salin")).toHaveCount(3);
  });

  test("menu di kiri bekerja seperti tab: hanya satu seksi tampil, berpindah saat menu diklik", async ({ page }) => {
    const urutan = [["Konfigurasi Utama", "utama"], ["Kredensial Sandbox", "sandbox"], ["Kredensial Production", "production"],
      ["Kanal Pembayaran", "kanal"], ["Pengaturan Transaksi", "transaksi"], ["Alamat Webhook", "webhook"]];
    // awalnya hanya Konfigurasi Utama
    await expect(page.locator(".pgw-seksi:visible")).toHaveCount(1);
    await expect(page.locator("#pgw-seksi-utama")).toBeVisible();
    for (const [nama, id] of urutan) {
      await page.locator(".pgw-nav-item", { hasText: nama }).click();
      await expect(page.locator(".pgw-nav-item.aktif")).toHaveText(nama);
      await expect(page.locator(".pgw-seksi:visible")).toHaveCount(1);
      await expect(page.locator("#pgw-seksi-" + id)).toBeVisible();
    }
  });

  test("isian di seksi yang sedang tersembunyi tetap ikut tersimpan", async ({ page }) => {
    await page.locator(".pgw-nav-item", { hasText: "Pengaturan Transaksi" }).click();
    const timeout = page.locator("#pgw-seksi-transaksi input[type=number]").first();
    await expect(timeout).toHaveValue("30");   // tunggu konfigurasi selesai dimuat dulu (supaya tidak menimpa isian)
    await timeout.fill("45");
    await page.locator(".pgw-nav-item", { hasText: "Konfigurasi Utama" }).click();   // seksi transaksi kini tersembunyi
    let terkirim = null;
    await page.route("**/api/superadmin/snap-advance/config", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      terkirim = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await page.getByRole("button", { name: /Simpan Konfigurasi/ }).click();
    await expect.poll(() => terkirim && terkirim.timeout_detik).toBe(45);
  });

  test("layar sempit: navigasi seksi menjadi deretan tombol dan seksi tersusun satu kolom", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 900 });
    const arah = await page.locator(".pgw-nav").evaluate((e) => getComputedStyle(e).flexDirection);
    expect(arah).toBe("row");
    const kolom = await page.locator(".pgw-tata").evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length);
    expect(kolom).toBe(1);
  });
});
