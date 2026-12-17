// e2e/book-public-no-logo.spec.js — PERMINTAAN Owner: logo yang diupload di
// tab Branding (Setting) TIDAK boleh ditampilkan di halaman booking publik
// (#/book) -- lihat catatan panjang di pages/pengaturan.js::renderBranding()
// ("bukan halaman publik /book, yang tetap dikelola terpisah di Booking >
// Website Content") dan pages/book_public.js (Hero + header wizard, dulu
// keduanya merender identitas.logo_url).
const fs = require("fs");
const path = require("path");
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const API_LOCAL = "http://127.0.0.1:8031";
const TENANT_SLUG = "mugen-hair-co"; // slug tenant fixture E2E, lihat backend/e2e_server.py

test.describe("Halaman booking publik (#/book) — logo tab Branding tidak tampil", () => {
  test("Logo yang terpasang di Branding TIDAK muncul di hero maupun header wizard", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1500); // tunggu dashboard+sesi benar-benar siap (mugen_token tersimpan)

    // Upload logo lewat page.request (APIRequestContext terpisah dari
    // halaman, bicara LANGSUNG ke backend E2E) -- BUKAN lewat UI/fetch()
    // browser: page.route() generik fixtures.js (route.fetch() Node-side)
    // TERBUKTI kehilangan isi body multipart/form-data (file jadi 0 byte
    // sampai ke server -- FormData+File dalam fetch() browser memang tidak
    // bisa diandalkan diteruskan utuh lewat page.route()/route.fetch(),
    // keterbatasan Playwright, bukan bug aplikasi). page.request tidak
    // lewat jalur itu sama sekali, jadi byte file terkirim apa adanya.
    const token = await page.evaluate(() => localStorage.getItem("mugen_token"));
    const uploadRes = await page.request.post(`${API_LOCAL}/api/pengaturan/logo`, {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: fs.createReadStream(path.join(__dirname, "../app/img/banks/bca.png")) },
    });
    expect(uploadRes.ok()).toBeTruthy();
    const identitas = await uploadRes.json();
    // Pastikan upload BENAR-BENAR berhasil (logo_url terisi) -- supaya test
    // ini benar-benar menguji "logo ADA tapi disembunyikan", bukan cuma
    // kebetulan lolos karena tidak pernah ada logo sama sekali.
    expect(identitas.logo_url).toBeTruthy();

    // Endpoint /api/public/booking/* (barbers/services/subscription-status)
    // dipakai halaman #/book SELALU lewat resolve_tenant_publik() (auth.py)
    // -- BERBEDA dari /api/pengaturan/identitas (resolve_tenant_hibrid(),
    // jatuh ke tenant sesi login kalau ada token) -- resolve_tenant_publik()
    // SELALU murni query string `?tenant=<slug>` atau subdomain produksi
    // asli, TIDAK PERNAH jatuh ke sesi login. Server test ini jalan di
    // 127.0.0.1 tanpa subdomain tenant, jadi disuntik eksplisit di sini
    // (murni infrastruktur test, BUKAN perubahan kode aplikasi) --
    // menggantikan route generik fixtures.js HANYA selama kunjungan ke
    // halaman publik ini (didaftarkan SETELAH, lihat pola sama di
    // pos-overdue-retry.spec.js).
    await page.route("https://api.rivoirsett.com/**", async (route) => {
      const req = route.request();
      const u = new URL(req.url().replace("https://api.rivoirsett.com", API_LOCAL));
      if (!u.searchParams.has("tenant")) u.searchParams.set("tenant", TENANT_SLUG);
      const response = await route.fetch({ url: u.toString() });
      await route.fulfill({ response });
    });

    // ---- Halaman booking publik: Hero ----
    await page.goto("/app/#/book", { waitUntil: "networkidle" });
    await page.waitForTimeout(1000);
    await expect(page.locator("h1")).toContainText(identitas.nama_barbershop || "");
    await expect(page.locator('img[alt="Logo"]')).toHaveCount(0);
    await expect(page.locator(".book-hero-logo")).toHaveCount(0);

    // ---- Buka wizard booking: header ringkas (logo+nama) ----
    await page.click(".book-cta-btn");
    await page.waitForTimeout(1000);
    await expect(page.locator(".book-wizard-brand")).toBeVisible();
    await expect(page.locator('img[alt="Logo"]')).toHaveCount(0);
    await expect(page.locator(".book-wizard-logo")).toHaveCount(0);
  });
});
