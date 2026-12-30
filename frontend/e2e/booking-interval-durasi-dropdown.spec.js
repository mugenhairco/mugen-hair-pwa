// e2e/booking-interval-durasi-dropdown.spec.js — PERMINTAAN Owner: Interval
// Slot (Setting > Booking) jadi dropdown 30/60 menit saja (bukan input
// bebas >=5 menit lagi), dan Durasi Layanan (Setting > Layanan) jadi
// dropdown kelipatan interval tersebut (maks 240 menit/4 jam) -- supaya
// durasi layanan SELALU pas dengan kandidat jam booking (hitung_slot(),
// langkahnya = interval), tidak pernah menyisakan sisa menit "ganjil"
// antar-booking. Lihat booking_db.py::update_booking_settings() (interval
// dibatasi 30/60 + ganti interval ditolak kalau ada layanan tidak sesuai
// kelipatan) dan pengaturan_service.py::_validasi_durasi_kelipatan_interval().
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

function kartuIntervalSlot(page) {
  // Kartu "Pengaturan Booking" (Interval Slot + Maksimal Hari) -- dicari
  // lewat label "Interval Slot (menit)" di dalamnya, supaya tombol
  // "Simpan" di kartu ini tidak rancu dengan kartu "Alamat Booking"
  // ("Simpan Alamat Booking") maupun kartu "Pesan Booking" (juga
  // bertombol polos "Simpan") di halaman yang sama.
  return page.locator(".card", { has: page.locator("label:text-is('Interval Slot (menit)')") });
}

async function bukaTab(page, menuLabel, namaTab) {
  // Klik link sidebar (bukan page.goto) -- navigasi hash SPA biasa, SAMA
  // seperti user sungguhan mengklik menu (page.goto ke hash berbeda saat
  // sudah login kadang memicu reload penuh, bukan hashchange SPA biasa).
  await page.locator(`a[aria-label="${menuLabel}"]`).click();
  await page.waitForTimeout(600);
  await page.locator(".mugen-tabs button", { hasText: namaTab }).click();
  await page.waitForTimeout(600);
}

test.describe("Interval Slot & Durasi Layanan -- dropdown kelipatan interval", () => {
  test("Interval Slot (Setting > Booking): dropdown cuma 30/60 menit", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await bukaTab(page, "Booking", "Booking Settings");

    const selInterval = page.locator("label:text-is('Interval Slot (menit)') + .select-icon-wrap select");
    await expect(selInterval).toBeVisible();
    const nilaiOpsi = await selInterval.locator("option").evaluateAll((els) => els.map((e) => e.value));
    // TIDAK ada input number bebas lagi di field ini (dulu min=5 step=5) --
    // sekarang HANYA dropdown, dan kalau belum pernah diatur (default 60
    // dari get_booking_settings()) opsinya PERSIS 30/60, tanpa opsi "nilai
    // lama" tambahan (60 ada di daftar standar).
    expect(nilaiOpsi).toEqual(["30", "60"]);
  });

  test("Durasi Layanan (Setting > Layanan) ikut kelipatan interval + ganti interval ditolak kalau ada layanan tidak sesuai", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");

    // ---- Set interval ke 30 menit dulu ----
    await bukaTab(page, "Booking", "Booking Settings");
    const selInterval = page.locator("label:text-is('Interval Slot (menit)') + .select-icon-wrap select");
    await selInterval.selectOption("30");
    // Match PERSIS "Simpan" (bukan substring) -- kartu "Alamat Booking" di
    // atas kartu ini punya tombol "Simpan Alamat Booking" yang juga
    // mengandung kata "Simpan", harus dihindari.
    await kartuIntervalSlot(page).locator("button", { hasText: /^Simpan$/ }).click();
    await page.waitForTimeout(800);

    // ---- Dropdown Durasi di tab Layanan harus mengikuti interval 30 ----
    await bukaTab(page, "Setting", "Layanan");
    const selDurasi = page.locator("label:text-is('Durasi') + .select-icon-wrap select");
    await expect(selDurasi).toBeVisible();
    const opsiDurasi = await selDurasi.locator("option").evaluateAll((els) => els.map((e) => e.value));
    expect(opsiDurasi).toEqual(["30", "60", "90", "120", "150", "180", "210", "240"]);

    // ---- Tambah layanan durasi 90 menit (sah untuk interval 30, TAPI
    // bukan kelipatan 60) ----
    const inputNama = page.locator(".ly-form input[type=text]").first();
    await inputNama.fill("E2E Coloring 90mnt");
    const inputHarga = page.locator(".ly-form .kw-rp input").nth(0);
    await inputHarga.fill("150000");
    // Harga Modal WAJIB diisi (boleh 0) -- bacaAngkaWajib() menolak field
    // kosong sebagai null, bukan diam-diam dianggap 0 (lihat ui.js).
    const inputModal = page.locator(".ly-form .kw-rp input").nth(1);
    await inputModal.fill("0");
    await selDurasi.selectOption("90");
    await page.locator("button", { hasText: "Simpan Layanan" }).first().click();
    await page.waitForTimeout(800);
    await expect(page.locator(".ly-baris", { hasText: "E2E Coloring 90mnt" }).first()).toBeVisible();

    // ---- Ganti interval ke 60 HARUS ditolak (layanan di atas jadi tidak
    // kelipatan 60) -- pesan error backend (nama layanan) harus tampil. ----
    await bukaTab(page, "Booking", "Booking Settings");
    await page.locator("label:text-is('Interval Slot (menit)') + .select-icon-wrap select").selectOption("60");
    await kartuIntervalSlot(page).locator("button", { hasText: /^Simpan$/ }).click();
    await page.waitForTimeout(800);
    await expect(page.locator(".login-error", { hasText: "E2E Coloring 90mnt" })).toBeVisible();
    // Interval TIDAK berubah (GET ulang pengaturan masih 30).
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    await page.locator(".mugen-tabs button", { hasText: "Booking Settings" }).click();
    await page.waitForTimeout(600);
    await expect(page.locator("label:text-is('Interval Slot (menit)') + .select-icon-wrap select")).toHaveValue("30");
  });
});
