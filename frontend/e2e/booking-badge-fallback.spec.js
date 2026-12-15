// e2e/booking-badge-fallback.spec.js — BUGFIX (laporan Owner: badge
// Booking tidak muncul walau genuinely ada booking menunggu verifikasi,
// baru muncul setelah reload penuh/F5):
//
// badge_notif.js SEBELUMNYA HANYA memperbarui badge lewat 3 momen: (1)
// SEKALI saat app dibuka/login (init()), (2) push notification
// "booking_baru"/"booking_berubah" (app.js), (3) aksi admin sendiri
// (Verifikasi/Batalkan). TIDAK ADA pengecekan ulang ke server saat pindah
// menu atau tab kembali terlihat (PERMINTAAN Owner TEGAS versi awal,
// filosofi "zero polling"). Push notification TIDAK SELALU sampai ke tab
// yang sedang terbuka (keterbatasan Web Push, di luar kendali kode
// aplikasi) -- begitu push gagal sampai, badge tidak PERNAH ter-update
// lagi sampai reload penuh.
//
// PERMINTAAN Owner (disetujui eksplisit, MELUNAKKAN pembatasan "zero
// polling" versi awal): tambahkan jaring pengaman EVENT-DRIVEN (BUKAN
// timer/interval/polling berkala) -- cek ulang ke server HANYA saat (1)
// tab kembali terlihat (visibilitychange), (2) setiap navigasi SPA
// (terapkanBadgeDariCache(), dipanggil router.js::shell()).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("Badge Booking — jaring pengaman push gagal sampai", () => {
  test("navigasi SPA tanpa push -- badge tetap ter-update lewat fallback", async ({ page }) => {
    let jumlah = 0;
    await page.route("**/api/booking/belum-dikonfirmasi", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jumlah }) });
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    const badge = page.locator("#booking-badge");
    await expect(badge).toBeHidden(); // baseline: tidak ada yang menunggu verifikasi.

    // Booking baru "menunggu verifikasi" muncul di server -- TANPA push
    // notification apa pun yang sampai ke tab ini (disimulasikan dengan
    // TIDAK mengirim event push sama sekali, murni mengubah mock).
    jumlah = 1;

    // Navigasi SPA biasa (klik menu lain) -- TIDAK ADA push, hanya
    // mengandalkan fallback terapkanBadgeDariCache() di router.js::shell().
    await page.click("text=Produk");
    await page.waitForTimeout(500);

    await expect(badge).toBeVisible();
    await expect(badge).toHaveText("1");
  });

  test("tab kembali terlihat tanpa push -- badge tetap ter-update lewat fallback", async ({ page }) => {
    let jumlah = 0;
    await page.route("**/api/booking/belum-dikonfirmasi", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jumlah }) });
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    const badge = page.locator("#booking-badge");
    await expect(badge).toBeHidden();

    jumlah = 1;

    // Simulasikan tab kembali terlihat (dispatch event murni --
    // document.visibilityState di Playwright TETAP "visible", listener-nya
    // sendiri cuma mengecek state SAAT event ini terjadi, pola SAMA PERSIS
    // test overdue POS sebelumnya).
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(500);

    await expect(badge).toBeVisible();
    await expect(badge).toHaveText("1");
  });
});
