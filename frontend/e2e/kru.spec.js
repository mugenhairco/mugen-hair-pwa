// e2e/kru.spec.js — FITUR Kru (OB): akun login role=staff + Role custom
// "Kru (OB)" (ber-izin_pekerjaan_lihat, dikaitkan ke barber jabatan='kru',
// lihat backend/e2e_server.py). Fixture seed sudah menugaskan 2 pekerjaan
// ("Menyapu area barbershop", "Mengepel lantai") ke akun "e2ekru".
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("Kru (OB) — Dashboard & Pekerjaan", () => {
  test("Login Kru langsung ke dashboard khusus Kru (bukan dashboard Owner/Barber)", async ({ page }) => {
    await login(page, "e2ekru", "e2epassword123");
    await expect(page.locator("text=Selamat datang, e2ekru").first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator("text=Pekerjaan Hari Ini")).toBeVisible();
    await expect(page.locator("text=Absensi Hari Ini")).toBeVisible();
  });

  test("Kru mencentang checklist -- waktu selesai tercatat & tidak bisa dicentang ulang", async ({ page }) => {
    await login(page, "e2ekru", "e2epassword123");
    await page.locator(`nav a[href="#/pekerjaan"]`).click();
    await page.waitForTimeout(1000);

    // Kru HANYA melihat tab "Checklist Hari Ini"/"Riwayat Pekerjaan"/
    // "Laporan Aktivitas" -- TIDAK PERNAH "Kelola Pekerjaan" (izin_
    // pekerjaan_kelola khusus Owner/Admin, akun ini tidak diberi izin itu).
    await expect(page.locator(".mugen-tabs button", { hasText: "Kelola Pekerjaan" })).toHaveCount(0);
    await expect(page.locator(".mugen-tabs button", { hasText: "Checklist Hari Ini" })).toBeVisible();

    const barisSapu = page.locator("label.row", { hasText: "Menyapu area barbershop" });
    const checkboxSapu = barisSapu.locator('input[type="checkbox"]');
    await expect(checkboxSapu).toBeVisible({ timeout: 10000 });
    await expect(checkboxSapu).not.toBeChecked();

    await checkboxSapu.check();
    await page.waitForTimeout(1500);

    // Sukses: checkbox disabled+checked (TIDAK bisa dicentang ulang -- Kru
    // tidak boleh memanipulasi waktu penyelesaian, lihat jobdesk_db.py::
    // tandai_selesai()) dan baris menampilkan jam selesai.
    await expect(checkboxSapu).toBeChecked();
    await expect(checkboxSapu).toBeDisabled();
    await expect(barisSapu.locator("span")).toContainText("selesai");

    // Pekerjaan lain ("Mengepel lantai") TIDAK IKUT tercentang -- murni per
    // jobdesk, bukan tandai-semua.
    const barisPel = page.locator("label.row", { hasText: "Mengepel lantai" });
    await expect(barisPel.locator('input[type="checkbox"]')).not.toBeChecked();
  });

  test("Riwayat Pekerjaan Kru (self) hanya menampilkan riwayat miliknya sendiri", async ({ page }) => {
    await login(page, "e2ekru", "e2epassword123");
    await page.locator(`nav a[href="#/pekerjaan"]`).click();
    await page.waitForTimeout(1000);
    await page.locator(".mugen-tabs button", { hasText: "Riwayat Pekerjaan" }).click();
    await page.waitForTimeout(1000);

    // Checklist di test sebelumnya sudah mencentang "Menyapu area
    // barbershop" -- harus muncul di riwayat (kolom "Kru" TIDAK tampil,
    // lihat renderRiwayat() bolehKelola=false, sudah pasti riwayat sendiri).
    await expect(page.locator("text=Menyapu area barbershop")).toBeVisible({ timeout: 10000 });
  });

  test("Sidebar Kru: label 'Kru' (bukan 'Admin'), tidak ada menu tidak berhak, Sisa Limit Bulan Ini tampil", async ({ page }) => {
    await login(page, "e2ekru", "e2epassword123");

    // BUGFIX (laporan Owner: "keterangan di bawah kaila masih admin"):
    // label footer sidebar akun Kru (staff+barber_id) harus "Kru", BUKAN
    // label generik "Admin" yang dipakai staff lain.
    await expect(page.locator(".user-box-info", { hasText: "Kru" })).toBeVisible({ timeout: 10000 });

    // BUGFIX (laporan Owner: sidebar sempat menampilkan SEMUA menu
    // beberapa detik sebelum menghilang) -- tunggu cache izin ter-apply,
    // lalu pastikan menu yang TIDAK dipunyai Role Kru (OB) (POS/Rekap/
    // Input Data/Booking/Produk -- fixture e2e_server.py cuma memberi
    // izin_pekerjaan_lihat/izin_riwayat_pekerjaan_lihat/izin_laporan_
    // aktivitas_lihat/izin_absensi_lihat) SUDAH hilang, bukan menggantung
    // tampil terus.
    await page.waitForTimeout(2000);
    await expect(page.locator(`nav a[href="#/pos"]`)).toHaveCount(0);
    await expect(page.locator(`nav a[href="#/rekap"]`)).toHaveCount(0);
    await expect(page.locator(`nav a[href="#/input-data"]`)).toHaveCount(0);
    await expect(page.locator(`nav a[href="#/booking"]`)).toHaveCount(0);
    await expect(page.locator(`nav a[href="#/produk"]`)).toHaveCount(0);
    await expect(page.locator(`nav a[href="#/pekerjaan"]`)).toBeVisible();
    await expect(page.locator(`nav a[href="#/absensi"]`)).toBeVisible();

    // BUGFIX (laporan Owner: panel "Sisa Limit Bulan Ini" menampilkan
    // "Admin tidak punya akses ke menu ini" untuk akun Kru) -- harus
    // tampil ringkasan miliknya sendiri, bukan pesan error oversight.
    await page.locator(`nav a[href="#/absensi"]`).click();
    await page.waitForTimeout(1000);
    await expect(page.locator("text=Sisa Limit Terlambat")).toBeVisible({ timeout: 10000 });
    await expect(page.locator("text=Admin tidak punya akses")).toHaveCount(0);
  });

  test("Owner melihat Kelola Pekerjaan + pantauan checklist semua Kru hari ini", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.locator(`nav a[href="#/pekerjaan"]`).click();
    await page.waitForTimeout(1000);

    // Owner TIDAK PERNAH melihat tab Kru sendiri ("Checklist Hari Ini"/
    // "Laporan Aktivitas") -- hanya "Kelola Pekerjaan" + "Riwayat Pekerjaan".
    await expect(page.locator(".mugen-tabs button", { hasText: "Checklist Hari Ini" })).toHaveCount(0);
    await page.locator(".mugen-tabs button", { hasText: "Kelola Pekerjaan" }).click();
    await page.waitForTimeout(1000);

    // Daftar Pekerjaan master -- kedua jobdesk fixture, ditugaskan ke "E2E Kru"
    // (muncul DUA KALI -- tabel master DAN pantauan checklist di bawahnya --
    // .first() cukup untuk memastikan baris itu ADA sama sekali).
    await expect(page.locator("text=Menyapu area barbershop").first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator("text=Mengepel lantai").first()).toBeVisible();

    // Pantauan Owner (requirement Dashboard Owner): checklist hari ini
    // SEMUA Kru -- heading ringkasan "E2E Kru (1/2 selesai)" (1 dari 2
    // jobdesk fixture sudah dicentang test sebelumnya) + status "Belum
    // Selesai" untuk jobdesk yang belum dicentang.
    await expect(page.getByRole("heading", { name: "E2E Kru (1/2 selesai)" })).toBeVisible();
    await expect(page.locator("text=Belum Selesai")).toBeVisible();
  });
});
