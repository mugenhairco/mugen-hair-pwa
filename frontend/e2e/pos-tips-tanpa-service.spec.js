// e2e/pos-tips-tanpa-service.spec.js — POS Kasir: tips boleh dicatat TANPA memilih service, tetapi Barber WAJIB.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

async function bukaKasir(page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, "e2eowner", "e2eowner12345");
  await page.locator(".nav-item:has-text('Point of Sale'), a:has-text('Point of Sale')").first().click();
  await page.waitForTimeout(1200);
}
async function pilihBarber(page) {
  await page.locator(".mugen-dropdown").first().click();
  await page.locator(".mugen-dropdown-option, .mugen-dropdown li, [role=option]").first().click();
}

test.describe("POS: tips tanpa service", () => {
  test("tips tanpa barber ditolak; tips + barber tanpa service masuk keranjang sebagai 'Tips saja'", async ({ page }) => {
    await bukaKasir(page);
    const tips = page.locator(".pos-tips-input");
    await tips.fill("15000");
    await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
    await expect(page.getByText("Pilih Barber terlebih dahulu.")).toBeVisible();          // barber wajib
    await pilihBarber(page);
    await tips.fill("0");
    await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
    await expect(page.getByText(/Pilih minimal satu Service atau isi Tips/)).toBeVisible();   // tanpa service DAN tanpa tips ditolak
    await tips.fill("15000");
    await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
    const baris = page.locator(".pos-keranjang-box .pos-item-row");
    await expect(baris).toHaveCount(1);
    await expect(baris.first()).toContainText("Tips saja");
    await expect(baris.first().locator(".pos-item-total")).toContainText("15.000");
  });

  test("Lanjut ke Pembayaran dengan tips saja: transaksi dibuat dengan service kosong dan total = tips", async ({ page }) => {
    await bukaKasir(page);
    await pilihBarber(page);
    await page.locator(".pos-tips-input").fill("20000");
    const permintaan = page.waitForRequest((r) => r.url().includes("/api/pos/transaksi") && r.method() === "POST");
    const jawaban = page.waitForResponse((r) => r.url().includes("/api/pos/transaksi") && r.request().method() === "POST");
    await page.getByRole("button", { name: /Lanjut ke Pembayaran/ }).click();      // form terisi langsung dianggap baris terakhir
    // layar pembayaran: total = tips, metode tunggal (QRIS) sudah terpilih, lalu buat transaksi
    await expect(page.getByText("Total Pembayaran").first()).toBeVisible();
    await expect(page.locator(".pos-ring-row, .pos-box").filter({ hasText: "Rp 20.000" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Buat Pembayaran" }).click();
    const payload = (await permintaan).postDataJSON();
    expect(payload.jasa_items).toHaveLength(1);
    expect(payload.jasa_items[0].service_ids).toEqual([]);
    expect(payload.jasa_items[0].tips).toBe(20000);
    expect(payload.produk_items).toEqual([]);
    const resp = await jawaban;
    expect(resp.status()).toBe(200);                                                  // backend menerima (tips tanpa service)
    const data = await resp.json();
    expect(data.total_harga).toBe(20000);
    expect(data.total_tips).toBe(20000);
  });
});
