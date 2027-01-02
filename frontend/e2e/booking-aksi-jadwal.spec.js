// e2e/booking-aksi-jadwal.spec.js — Booking List: menu aksi "⋮" berikon dan modal "Jadwal Ulang" bertampilan baru.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const LOCAL = (u) => u.replace("https://api.rivoirsett.com", "http://127.0.0.1:8031");

async function bukaBookingList(page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  // booking pertama pada daftar dipaksa: aktif + terverifikasi + bukan gateway (supaya muncul menu "Jadwal Ulang")
  await page.route(/\/api\/booking\?/, async (route) => {
    const resp = await route.fetch({ url: LOCAL(route.request().url()) });
    const data = await resp.json();
    const daftar = Array.isArray(data) ? data : (data.items || data.bookings || []);
    // SEMUA baris dipaksa (bukan hanya yang pertama di respons): urutan tampil di layar bisa berbeda dari urutan respons kalau
    // spec lain sudah membuat booking baru, sehingga baris "pertama" di layar belum tentu baris pertama di respons.
    for (const baris of daftar) {
      Object.assign(baris, { status_booking: "aktif", status_pembayaran: "terverifikasi", metode_pembayaran: "cash", gateway_transaksi_id: null, customer_nama: "Dimas Putra" });
    }
    await route.fulfill({ response: resp, json: data });
  });
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(1200);
  await page.evaluate(() => { location.hash = "#/booking"; });
  await page.waitForTimeout(1500);
}

test.describe("Booking List: menu aksi dan Jadwal Ulang", () => {
  test("menu aksi berikon: Jadwal Ulang, Batalkan/Hapus Booking berwarna merah, tampil sebagai kartu rapi", async ({ page }) => {
    await bukaBookingList(page);
    const aksi = page.locator("button.aksi-btn").first();
    await expect(aksi).toBeVisible({ timeout: 10000 });
    await aksi.click();
    const menu = page.locator(".aksi-menu--ikon");
    await expect(menu).toBeVisible();
    const item = menu.locator(".aksi-menu-item");
    await expect(item.filter({ hasText: "Jadwal Ulang" })).toHaveCount(1);
    await expect(item.filter({ hasText: "Hapus Booking" })).toHaveCount(1);
    expect(await item.count()).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < await item.count(); i++) await expect(item.nth(i).locator(".aksi-menu-ikon svg")).toHaveCount(1);   // semua berikon
    await expect(item.filter({ hasText: "Hapus Booking" })).toHaveClass(/danger/);
    expect(await menu.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius))).toBeGreaterThanOrEqual(14);
    // sorot ungu saat disentuh
    await item.filter({ hasText: "Jadwal Ulang" }).hover();
    await page.waitForTimeout(250);
    expect(await item.filter({ hasText: "Jadwal Ulang" }).evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(237, 231, 255)");
  });

  test("modal Jadwal Ulang: kepala berikon, Tanggal + Jam berdampingan, service berkotak centang, ringkasan total, Batal/Simpan", async ({ page }) => {
    await bukaBookingList(page);
    await page.locator("button.aksi-btn").first().click();
    await page.locator(".aksi-menu-item", { hasText: "Jadwal Ulang" }).click();
    const modal = page.locator(".modal-box--jadwal");
    await expect(modal).toBeVisible();
    await expect(modal.locator(".rs-kepala h3")).toContainText("Jadwal Ulang – Dimas Putra");
    await expect(modal.locator(".rs-kepala-sub")).toHaveText("Ubah jadwal, barber, dan layanan booking.");
    await expect(modal.locator(".rs-dua .rs-input-ikon")).toHaveCount(2);                 // Tanggal + Jam Mulai berdampingan
    const [a, b] = await modal.locator(".rs-dua > div").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
    expect(Math.abs(a - b)).toBeLessThan(2);
    expect(await modal.locator(".rs-service-baris").count()).toBeGreaterThan(0);
    await expect(modal.getByRole("button", { name: "Batal" })).toBeVisible();
    await expect(modal.getByRole("button", { name: /Simpan Jadwal Ulang/ })).toBeVisible();
    // ringkasan mengikuti centang service
    const cbs = modal.locator(".rs-service-baris input[type=checkbox]");
    const n = await cbs.count();
    for (let i = 0; i < n; i++) if (await cbs.nth(i).isChecked()) await cbs.nth(i).uncheck();
    await expect(modal.locator(".rs-ringkas-judul")).toHaveText("0 Service Dipilih");
    await cbs.nth(0).check();
    await expect(modal.locator(".rs-ringkas-judul")).toHaveText("1 Service Dipilih");
    await expect(modal.locator(".rs-total-nilai")).toContainText("Rp");
    await cbs.nth(1).check();
    await expect(modal.locator(".rs-ringkas-judul")).toHaveText("2 Service Dipilih");
    // Batal menutup modal
    await modal.getByRole("button", { name: "Batal" }).click();
    await expect(page.locator(".modal-box--jadwal")).toHaveCount(0, { timeout: 3000 });
  });
});
