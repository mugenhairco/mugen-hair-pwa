// e2e/absensi.spec.js — Check In/Check Out (GPS Geofencing). Geolocation
// browser di-mock PERSIS ke titik toko yang diatur backend/e2e_server.py
// (Monas, Jakarta -- titik yang SAMA dipakai backend/tests/test_attendance.py)
// supaya Check In lolos validasi radius.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("Absensi — Check In", () => {
  test.use({
    permissions: ["geolocation"],
    geolocation: { latitude: -6.175392, longitude: 106.827153 },
  });

  test("Barber di dalam radius toko berhasil Check In", async ({ page }) => {
    await login(page, "e2ebarber", "e2epassword123");
    await page.click("text=Absensi");
    await page.waitForTimeout(1000);

    const btnCheckIn = page.locator('button:has-text("Check In")').first();
    await expect(btnCheckIn).toBeEnabled({ timeout: 10000 });
    await btnCheckIn.click();

    // Modal konfirmasi (MugenUI.confirmModal) -- tombol konfirmasi SELALU
    // elemen TERAKHIR di .modal-actions (lihat ui.js::confirmModal()).
    await page.locator(".modal-actions button:last-child").click();
    await page.waitForTimeout(2000);

    // Toast sukses SENGAJA disembunyikan app-wide (lihat ui.js::toast()) --
    // bukti Check In berhasil yang benar: tombol utama berganti jadi "Check Out"
    // (backend re-render status via load()) dan tidak ada lagi tombol "Check In".
    await expect(page.locator('button:has-text("Check Out")').first()).toBeEnabled({ timeout: 10000 });
    await expect(page.locator('button:has-text("Check In")')).toHaveCount(0);
  });

  // BUGFIX (laporan Owner: tab "Riwayat Absensi Saya" tidak otomatis
  // menambah baris baru & ring "Sisa Limit Bulan Ini" tidak ikut update
  // setelah Check In/Check Out) -- absensi.js::checkIn()/lakukanAksi()
  // SEBELUMNYA hanya memanggil load() (refresh tab "Absensi" sendiri),
  // loadHistory()/loadLimitSaya() cuma dipanggil SEKALI saat halaman
  // pertama dibuka. Test ini pakai Check OUT (BUKAN Check In lagi --
  // bergantung pada test di atas yang sudah Check In barber e2ebarber
  // HARI INI; aman karena workers:1/fullyParallel:false, seluruh spec
  // berbagi satu database E2E yang sama secara SERIAL, lihat catatan di
  // playwright.config.js) supaya tidak bentrok "sudah Check In hari ini".
  test("Check Out juga me-refresh Riwayat Absensi & Sisa Limit (TANPA reload)", async ({ page }) => {
    let panggilanHistory = 0;
    let panggilanLimit = 0;
    await page.route("**/api/attendance/history*", async (route) => {
      panggilanHistory += 1;
      await route.continue();
    });
    await page.route("**/api/attendance/ringkasan-bulan*", async (route) => {
      panggilanLimit += 1;
      await route.continue();
    });

    await login(page, "e2ebarber", "e2epassword123");
    await page.click("text=Absensi");
    await page.waitForTimeout(1500); // tunggu pemuatan awal (load()/loadHistory()/loadLimitSaya() pertama kali)

    const historyAwal = panggilanHistory;
    const limitAwal = panggilanLimit;
    expect(historyAwal).toBeGreaterThan(0);
    expect(limitAwal).toBeGreaterThan(0);

    const btnCheckOut = page.locator('button:has-text("Check Out")').first();
    await expect(btnCheckOut).toBeEnabled({ timeout: 10000 });
    await btnCheckOut.click();
    await page.locator(".modal-actions button:last-child").click();
    await page.waitForTimeout(2000);
    await expect(btnCheckOut).toBeDisabled({ timeout: 10000 });

    // Inti perbaikan: SEBELUM fix, lakukanAksi() hanya memanggil load()
    // (tab "Absensi" sendiri) -- jumlah panggilan ke /history & /ringkasan-
    // bulan akan TETAP sama (tidak bertambah) walau Check Out sukses.
    expect(panggilanHistory).toBeGreaterThan(historyAwal);
    expect(panggilanLimit).toBeGreaterThan(limitAwal);
  });
});
