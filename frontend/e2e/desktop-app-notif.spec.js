// e2e/desktop-app-notif.spec.js — Aplikasi desktop Rivoir (Electron, folder
// desktop-app/) TIDAK punya layanan Web Push (FCM): pushManager.subscribe()
// selalu gagal dengan "Registration failed - push service not available".
// Karena itu, saat berjalan di Electron (userAgent memuat "Electron/"):
//   1. kartu Pengaturan > Notifikasi Push TIDAK menampilkan tombol
//      "Aktifkan Notifikasi", melainkan penjelasan singkat;
//   2. booking baru yang terdeteksi polling memunculkan pemberitahuan sistem
//      lewat Notification API lokal (browser/HP TIDAK berubah perilakunya).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const UA_ELECTRON =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Rivoir/1.0.0 Chrome/130.0.0.0 Electron/45.0.0 Safari/537.36";

async function mockVapidAktif(page) {
  await page.route("**/api/push/vapid-public-key", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ enabled: true, public_key: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" }),
    })
  );
}

async function bukaKartuNotif(page) {
  // tunggu shell + dashboard selesai dirender dulu, baru pindah menu lewat
  // hash (goto hash langsung bisa "ditimpa" redirect dashboard setelah login)
  await expect(page.locator(".sidebar")).toBeVisible();
  await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = "#/pengaturan"; });
  await page.locator('.mugen-tabs button:has-text("Tampilan & Profil")').click();
  const judul = page.locator("h3", { hasText: "Notifikasi Push" });
  await expect(judul).toBeVisible();
  return judul.locator("xpath=..");
}

test.describe("Aplikasi desktop (Electron) — notifikasi", () => {
  test.use({ userAgent: UA_ELECTRON });

  test("Kartu Notifikasi Push: tanpa tombol aktifkan, ada penjelasan aplikasi desktop", async ({ page }) => {
    await mockVapidAktif(page);
    await login(page, "e2eowner", "e2eowner12345");
    const kartu = await bukaKartuNotif(page);
    await expect(kartu).toContainText("Aplikasi desktop");
    await expect(kartu).toContainText("notifikasi push tidak tersedia");
    await expect(page.locator(".tp-btn-notif")).toHaveCount(0);
  });

  test("Booking baru masuk memunculkan pemberitahuan sistem (Notification API)", async ({ page }) => {
    await page.addInitScript(() => {
      window.__notif = [];
      function N(judul, opsi) { window.__notif.push([judul, opsi && opsi.body]); this.close = () => {}; }
      N.permission = "granted";
      N.requestPermission = async () => "granted";
      window.Notification = N;
    });
    let jumlah = 1;
    await page.route("**/api/booking/belum-dikonfirmasi", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ jumlah }) })
    );
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1500);
    await page.evaluate(() => MugenBookingNotif.refreshNow());
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.__notif.length)).toBe(0); // baseline, bukan "booking baru"
    jumlah = 3;
    await page.evaluate(() => MugenBookingNotif.refreshNow());
    await expect.poll(() => page.evaluate(() => window.__notif.length)).toBe(1);
    const [judul, isi] = await page.evaluate(() => window.__notif[0]);
    expect(judul).toBe("Booking baru");
    expect(isi).toContain("2 booking baru");
  });
});

test.describe("Browser biasa — notifikasi tidak berubah", () => {
  test("Kartu Notifikasi Push tetap punya tombol aktifkan & tanpa pemberitahuan sistem tambahan", async ({ page }) => {
    await mockVapidAktif(page);
    await page.addInitScript(() => {
      window.__notif = [];
      function N(judul, opsi) { window.__notif.push([judul, opsi && opsi.body]); this.close = () => {}; }
      N.permission = "granted";
      N.requestPermission = async () => "granted";
      window.Notification = N;
    });
    let jumlah = 1;
    await page.route("**/api/booking/belum-dikonfirmasi", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ jumlah }) })
    );
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1500);
    await page.evaluate(() => MugenBookingNotif.refreshNow());
    await page.waitForTimeout(300);
    jumlah = 4;
    await page.evaluate(() => MugenBookingNotif.refreshNow());
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => window.__notif.length)).toBe(0);
    await bukaKartuNotif(page);
    await expect(page.locator(".tp-btn-notif")).toHaveCount(1);
  });
});
