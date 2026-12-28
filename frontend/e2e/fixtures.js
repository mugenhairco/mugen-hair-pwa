// e2e/fixtures.js — Fixture bersama SEMUA spec E2E: intercept panggilan API
// ke domain production (frontend/config.js commit hardcode
// "https://api.rivoirsett.com") supaya diarahkan ke backend E2E lokal
// (127.0.0.1:8031, lihat backend/e2e_server.py) -- MURNI redirect
// network-level di dalam browser test, TIDAK mengubah file tracked apa
// pun (config.js produksi tetap apa adanya).
const base = require("@playwright/test");

const API_LOCAL = "http://127.0.0.1:8031";

const test = base.test.extend({
  page: async ({ page }, use) => {
    await page.route("https://api.rivoirsett.com/**", async (route) => {
      // Sambungan SSE aplikasi desktop (GET /api/desktop/stream, hanya dibuka
      // kalau userAgent memuat "Electron/") TIDAK pernah selesai sendiri --
      // route.fetch() menunggu seluruh body sehingga akan menggantung. Jawab
      // dengan SSE kosong; spec yang menguji SSE memasang route-nya sendiri
      // (route yang dipasang belakangan didahulukan).
      if (route.request().url().includes("/api/desktop/stream")) {
        await route.fulfill({
          status: 200, contentType: "text/event-stream",
          headers: { "access-control-allow-origin": "*" }, body: ": terhubung\n\n",
        });
        return;
      }
      const newUrl = route.request().url().replace("https://api.rivoirsett.com", API_LOCAL);
      const response = await route.fetch({ url: newUrl });
      await route.fulfill({ response });
    });
    await use(page);
  },
});

module.exports = { test, expect: base.expect };
