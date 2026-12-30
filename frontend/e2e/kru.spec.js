// e2e/kru.spec.js — FITUR Kru (OB): akun login role=staff + Role custom
// "Kru (OB)" (ber-izin_pekerjaan_lihat, dikaitkan ke barber jabatan='kru',
// lihat backend/e2e_server.py). Fixture seed sudah menugaskan 2 pekerjaan
// ("Menyapu area barbershop", "Mengepel lantai") ke akun "e2ekru".
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const API_LOCAL = "http://127.0.0.1:8031";

test.describe("Kru (OB) — Dashboard & Pekerjaan", () => {
  test("Login Kru langsung ke dashboard khusus Kru (bukan dashboard Owner/Barber)", async ({ page }) => {
    await login(page, "e2ekru", "e2epassword123");
    // REDESIGN Dashboard Kru (PERMINTAAN Owner): header sekarang menyapa
    // berdasarkan waktu ("Selamat Pagi/Siang/Sore/Malam") + NAMA barber
    // asli ("E2E Kru", lihat e2e_server.py -- BUKAN username login
    // "e2ekru") -- regex supaya tidak bergantung jam sungguhan saat test
    // dijalankan.
    await expect(page.locator("text=/Selamat (Pagi|Siang|Sore|Malam), E2E Kru/").first())
      .toBeVisible({ timeout: 10000 });
    await expect(page.locator("text=Progress Pekerjaan")).toBeVisible();
    await expect(page.locator("text=Absensi Hari Ini")).toBeVisible();
    // getByRole heading: teks "Belum ada pekerjaan terjadwal hari ini." di bawahnya ikut cocok dengan text= (strict mode)
    await expect(page.getByRole("heading", { name: "Pekerjaan Terjadwal" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Pekerjaan Insidental" })).toBeVisible();
  });

  test("Kru mencentang checklist -- waktu selesai tercatat & tidak bisa dicentang ulang", async ({ page }) => {
    await login(page, "e2ekru", "e2epassword123");
    await page.locator(`nav a[href="#/pekerjaan"]`).click();
    await page.waitForTimeout(1000);

    // Kru HANYA melihat tab "Checklist Hari Ini"/"Riwayat Pekerjaan" --
    // TIDAK PERNAH "Kelola Pekerjaan" (izin_pekerjaan_kelola khusus Owner/
    // Admin, akun ini tidak diberi izin itu).
    await expect(page.locator(".mugen-tabs button", { hasText: "Kelola Pekerjaan" })).toHaveCount(0);
    await expect(page.locator(".mugen-tabs button", { hasText: "Checklist Hari Ini" })).toBeVisible();

    // Pekerjaan jenis satu_kali tampil sebagai kartu kecil (.jk-card-simple) di bagian "Pekerjaan Insidental".
    const barisSapu = page.locator(".jk-card-simple", { hasText: "Menyapu area barbershop" });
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
    await expect(barisSapu).toContainText("Selesai");

    // Pekerjaan lain ("Mengepel lantai") TIDAK IKUT tercentang -- murni per
    // jobdesk, bukan tandai-semua.
    const barisPel = page.locator(".jk-card-simple", { hasText: "Mengepel lantai" });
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

    // Redesain: kartu per tanggal (accordion, tanggal terbaru terbuka) berisi kartu kru; kartu kru pertama terbuka
    // dan menampilkan panel rincian + lencana ringkasan.
    const hari = page.locator(".rw-hari").first();
    await expect(hari).toHaveClass(/jk-acc--open/);
    const kru = hari.locator(".rw-kru").first();
    await expect(kru).toHaveClass(/jk-acc--open/);
    await expect(kru.locator(".rw-chip--ok")).toContainText("selesai");
    expect(await kru.locator(".rw-panel-kepala").count()).toBeGreaterThanOrEqual(1);
    // Chevron hanya berputar untuk kartunya sendiri (bukan ikut induk saat bersarang): kartu kru terbuka -> terputar.
    expect(await kru.locator("> .jk-acc-header .jk-acc-chevron").evaluate((e) => getComputedStyle(e).transform)).not.toBe("none");
    // Kartu tanggal bisa ditutup lewat headernya.
    await hari.locator("> .jk-acc-header").click();
    await expect(hari).not.toHaveClass(/jk-acc--open/);
  });

  test("Sidebar Kru: label 'Kru' (bukan 'Admin'), tidak ada menu tidak berhak, tanpa kartu Sisa Limit (khusus Barber)", async ({ page }) => {
    await login(page, "e2ekru", "e2epassword123");

    // BUGFIX (laporan Owner: "keterangan di bawah kaila masih admin"):
    // label footer sidebar akun Kru (staff+barber_id) harus "Kru", BUKAN
    // label generik "Admin" yang dipakai staff lain.
    await expect(page.locator(".user-box-info", { hasText: "Kru" })).toBeVisible({ timeout: 10000 });

    // BUGFIX (laporan Owner: sidebar sempat menampilkan SEMUA menu
    // beberapa detik sebelum menghilang) -- tunggu cache izin ter-apply,
    // lalu pastikan menu yang TIDAK dipunyai Role Kru (OB) (POS/Rekap/
    // Input Data/Booking/Produk -- fixture e2e_server.py cuma memberi
    // izin_pekerjaan_lihat/izin_riwayat_pekerjaan_lihat/izin_absensi_lihat)
    // SUDAH hilang, bukan menggantung tampil terus.
    await page.waitForTimeout(2000);
    await expect(page.locator(`nav a[href="#/pos"]`)).toHaveCount(0);
    await expect(page.locator(`nav a[href="#/rekap"]`)).toHaveCount(0);
    await expect(page.locator(`nav a[href="#/input-data"]`)).toHaveCount(0);
    await expect(page.locator(`nav a[href="#/booking"]`)).toHaveCount(0);
    await expect(page.locator(`nav a[href="#/produk"]`)).toHaveCount(0);
    // PERMINTAAN Owner: label menu ini "Operasional Kru" (bukan "Pekerjaan").
    await expect(page.locator(`nav a[href="#/pekerjaan"]`)).toContainText("Operasional Kru");
    await expect(page.locator(`nav a[href="#/absensi"]`)).toBeVisible();

    // BUGFIX (laporan Owner: panel "Sisa Limit Bulan Ini" menampilkan
    // "Admin tidak punya akses ke menu ini" untuk akun Kru) -- harus
    // tampil ringkasan miliknya sendiri, bukan pesan error oversight.
    await page.locator(`nav a[href="#/absensi"]`).click();
    await page.waitForTimeout(1000);
    // Akun Kru (staff+barber_id) TIDAK punya konsep limit/kuota bulanan -- kartu "Sisa Limit Bulan Ini" sengaja
    // dihapus total untuk Kru (lihat pages/absensi.js); yang tampil hanya kartu "Absensi Hari Ini".
    await expect(page.locator("text=Absensi Hari Ini").first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator("text=Sisa Limit Bulan Ini")).toHaveCount(0);
    await expect(page.locator("text=Admin tidak punya akses")).toHaveCount(0);
  });

  test("Tab 'Laporan Aktivitas' sudah dihapus total (bukan disembunyikan)", async ({ page }) => {
    await login(page, "e2ekru", "e2epassword123");
    await page.locator(`nav a[href="#/pekerjaan"]`).click();
    await page.waitForTimeout(1000);
    await expect(page.locator(".mugen-tabs button", { hasText: "Laporan Aktivitas" })).toHaveCount(0);
  });

  test("Kartu 'Rincian Uang Harian' TIDAK PERNAH muncul untuk Kru (tetap muncul untuk Barber)", async ({ page }) => {
    // Test ini login 3x (Owner/Barber/Kru) + 2 panggilan API langsung --
    // timeout default 30s sering mepet/kelewat, dinaikkan supaya tidak flaky.
    test.setTimeout(60000);
    // Owner aktifkan Uang Harian Dinamis (lewat page.request LANGSUNG ke
    // backend, bukan UI -- hanya perlu konfigurasinya menyala, bukan
    // menguji halaman Setting Uang Harian itu sendiri).
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1200);
    const token = await page.evaluate(() => localStorage.getItem("mugen_token"));
    const cfgRes = await page.request.put(`${API_LOCAL}/api/uang-harian-dinamis/config`, {
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      data: { aktif: true },
    });
    expect(cfgRes.ok()).toBeTruthy();

    try {
      // BUGFIX test ini sendiri: router.js melempar #/login ke #/dashboard
      // kalau SUDAH ada token tersimpan -- login() kedua/ketiga di SATU
      // test yang sama (tanpa logout dulu) membuat form login tidak pernah
      // muncul, lalu login() menunggu tombol submit yang tidak ada sampai
      // timeout. Hapus token dulu supaya #/login sungguhan ditampilkan.
      await page.evaluate(() => localStorage.removeItem("mugen_token"));

      // Barber TETAP melihat kartu ini (fitur ini memang untuk Barber).
      await login(page, "e2ebarber", "e2epassword123");
      await page.click(`nav a[href="#/absensi"]`);
      await page.waitForTimeout(1500);
      await expect(page.locator("text=Rincian Uang Harian")).toBeVisible({ timeout: 10000 });

      // PERMINTAAN Owner: Kru TIDAK PERNAH melihat kartu ini SAMA SEKALI
      // (Kru dibayar gaji_per_hari, bukan Uang Harian Dinamis) -- bukan
      // disembunyikan via CSS, panggilan API-nya sendiri tidak dijalankan.
      await page.evaluate(() => localStorage.removeItem("mugen_token"));
      await login(page, "e2ekru", "e2epassword123");
      await page.click(`nav a[href="#/absensi"]`);
      await page.waitForTimeout(1500);
      await expect(page.locator("text=Rincian Uang Harian")).toHaveCount(0);
    } finally {
      // Kembalikan konfigurasi supaya spec lain (mis. absensi.spec.js)
      // tidak terpengaruh -- database E2E dipakai BERSAMA secara serial.
      await page.request.put(`${API_LOCAL}/api/uang-harian-dinamis/config`, {
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        data: { aktif: false },
      });
    }
  });

  test("Owner melihat Kelola Pekerjaan + pantauan checklist semua Kru hari ini", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.locator(`nav a[href="#/pekerjaan"]`).click();
    await page.waitForTimeout(1000);

    // Owner TIDAK PERNAH melihat tab Kru sendiri ("Checklist Hari Ini") --
    // hanya "Kelola Pekerjaan" + "Riwayat Pekerjaan".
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
    // Redesain: kartu per kru -- "2 pekerjaan hari ini" + lencana "1/2 selesai"; semua tertutup di awal, dibuka dengan klik.
    const kartuKru = page.locator(".kk-acc", { hasText: "E2E Kru" });
    await expect(kartuKru).toContainText("2 pekerjaan hari ini");
    await expect(kartuKru.locator(".kk-chip-progres")).toHaveText("1/2 selesai");
    await expect(kartuKru).not.toHaveClass(/jk-acc--open/);
    await kartuKru.locator(".jk-acc-header").click();
    await expect(kartuKru.locator(".kk-progres-persen")).toHaveText("50%");
    await expect(kartuKru.locator(".kk-baris-job", { hasText: "Menyapu area barbershop" }).locator(".kk-chip-status")).toHaveText("Selesai");
    await expect(kartuKru.locator(".kk-baris-job", { hasText: "Mengepel lantai" }).locator(".kk-chip-status")).toHaveText("Bisa Dikerjakan");
  });
});
