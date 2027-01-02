// e2e/pos-keranjang-tahan-pindah-menu.spec.js — POS: tab "Draft" sudah dihapus total, dan isi keranjang Kasir
// (barber/service/tips/produk, termasuk isian form yang belum ditambahkan) TIDAK hilang saat pindah menu/tab.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const LOCAL = (u) => u.replace("https://api.rivoirsett.com", "http://127.0.0.1:8031");
const PRODUK = [
  { id: 901, nama: "Pomade Matte", harga_jual: 85000, stok: 12 },
  { id: 902, nama: "Hair Clay", harga_jual: 95000, stok: 8 },
];

const menuPos = (page) => page.locator(".nav-item:has-text('Point of Sale'), a:has-text('Point of Sale')").first();

async function bukaKasir(page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, "e2eowner", "e2eowner12345");
  await page.route("**/api/pos/pengaturan", async (route) => {
    const resp = await route.fetch({ url: LOCAL(route.request().url()) });
    const j = await resp.json();
    j.produk = PRODUK;
    await route.fulfill({ response: resp, json: j });
  });
  await menuPos(page).click();
  await page.waitForTimeout(1200);
}
async function pilihBarber(page) {
  await page.locator(".mugen-dropdown").first().click();
  await page.locator(".mugen-dropdown-option, .mugen-dropdown li, [role=option]").first().click();
}
async function tambahProduk(page) {
  await page.getByRole("button", { name: /Tambah Produk/ }).click();
  const modal = page.locator(".pos-produk-modal");
  const baris = modal.locator(".ppm-baris", { hasText: "Hair Clay" });
  await baris.getByRole("button", { name: /Tambah Hair Clay/ }).click();
  await baris.getByRole("button", { name: /Tambah Hair Clay/ }).click();
  await modal.getByRole("button", { name: /Tambahkan ke Transaksi/ }).click();
  await expect(page.locator(".pos-produk-modal-overlay.open")).toHaveCount(0);
}
async function pergiLaluKembali(page, hash = "#/produk") {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForTimeout(1000);
  await menuPos(page).click();
  await page.waitForTimeout(1200);
}
const kunciKeranjang = (page) => page.evaluate(() =>
  Object.keys(localStorage).filter((k) => k.startsWith("pos_keranjang_v1:")));

test.describe("POS: tab Draft dihapus & keranjang tahan pindah menu", () => {
  test("tab POS hanya Kasir dan Transaksi Hari Ini (tanpa Draft)", async ({ page }) => {
    await bukaKasir(page);
    const tabs = page.locator(".pos-tabs-wrap .mugen-tab, .pos-tabs-wrap button");
    await expect(tabs.filter({ hasText: "Kasir" })).toHaveCount(1);
    await expect(tabs.filter({ hasText: "Transaksi Hari Ini" })).toHaveCount(1);
    await expect(page.locator(".pos-tabs-wrap").getByText("Draft")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Draft Baru/ })).toHaveCount(0);
  });

  test("keranjang + produk + isian form tetap ada setelah pindah ke menu lain lalu kembali", async ({ page }) => {
    await bukaKasir(page);
    await pilihBarber(page);
    await page.getByText("Beard Trim", { exact: true }).first().click();
    await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
    await tambahProduk(page);
    // isian form yang BELUM ditambahkan ke keranjang: service + tips
    await pilihBarber(page);
    await page.getByText("Beard Trim", { exact: true }).first().click();
    await page.locator(".pos-tips-input").fill("12000");
    const ringkasanSebelum = await page.locator(".pos-ringkasan-box").innerText();
    expect(await kunciKeranjang(page)).toHaveLength(1);

    await pergiLaluKembali(page);

    await expect(page.locator(".pos-keranjang-box .pos-item-row")).toHaveCount(1);
    await expect(page.locator(".pos-keranjang-box .pos-item-row").first()).toContainText("Beard Trim");
    const produk = page.locator(".pos-produk-box .pos-item-row", { hasText: "Hair Clay" });
    await expect(produk).toBeVisible();
    await expect(produk.locator(".pos-qty-value")).toHaveText("2");
    await expect(page.locator(".pos-svc-row.selected", { hasText: "Beard Trim" })).toHaveCount(1);
    await expect(page.locator(".pos-tips-input")).toHaveValue(/12\.?000/);
    expect(await page.locator(".pos-ringkasan-box").innerText()).toBe(ringkasanSebelum);
  });

  test("pindah tab POS (Transaksi Hari Ini lalu Kasir) tidak menghilangkan keranjang", async ({ page }) => {
    await bukaKasir(page);
    await pilihBarber(page);
    await page.getByText("Beard Trim", { exact: true }).first().click();
    await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
    await page.locator(".pos-tabs-wrap").getByText("Transaksi Hari Ini").click();
    await page.waitForTimeout(1000);
    await page.locator(".pos-tabs-wrap").getByText("Kasir", { exact: true }).click();
    await page.waitForTimeout(1000);
    await expect(page.locator(".pos-keranjang-box .pos-item-row")).toHaveCount(1);
    await page.waitForTimeout(800);
  });

  test("Kosongkan mengosongkan keranjang dan tetap kosong setelah pindah menu", async ({ page }) => {
    await bukaKasir(page);
    await pilihBarber(page);
    await page.getByText("Beard Trim", { exact: true }).first().click();
    await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
    await expect(page.locator(".pos-keranjang-box .pos-item-row")).toHaveCount(1);
    await page.getByRole("button", { name: /Kosongkan/ }).click();
    await page.getByRole("button", { name: "Ya", exact: true }).click();
    await expect(page.locator(".pos-keranjang-box .pos-item-row")).toHaveCount(0);
    expect(await kunciKeranjang(page)).toHaveLength(0);
    await pergiLaluKembali(page);
    await expect(page.locator(".pos-keranjang-box .pos-item-row")).toHaveCount(0);
    await page.waitForTimeout(800);
  });

  test("simpanan kedaluwarsa (tanggal kemarin) dan item usang (barber/service tidak ada) tidak dipulihkan", async ({ page }) => {
    await bukaKasir(page);
    await pilihBarber(page);
    await page.getByText("Beard Trim", { exact: true }).first().click();
    await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
    const [kunci] = await kunciKeranjang(page);
    // 1) tanggal kemarin -> dibuang
    await page.evaluate((k) => {
      const d = JSON.parse(localStorage.getItem(k)); d.tanggal = "2000-01-01"; localStorage.setItem(k, JSON.stringify(d));
    }, kunci);
    await pergiLaluKembali(page);
    await expect(page.locator(".pos-keranjang-box .pos-item-row")).toHaveCount(0);
    expect(await kunciKeranjang(page)).toHaveLength(0);
    // 2) barber/service/produk yang tidak ada lagi -> disaring, keranjang kosong
    await page.evaluate((k) => {
      const t = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
      localStorage.setItem(k, JSON.stringify({
        tanggal: t, keranjang: [{ barberId: 999999, serviceIds: [999998], tips: 0 }],
        formBarberId: 999999, formServiceIds: [999998], formTips: 0, produk: { 999997: 3 },
      }));
    }, kunci);
    await pergiLaluKembali(page);
    await expect(page.locator(".pos-keranjang-box .pos-item-row")).toHaveCount(0);
    await expect(page.locator(".pos-svc-row.selected")).toHaveCount(0);
    await page.waitForTimeout(800);
  });

  test("logout (clearSession) menghapus keranjang tersimpan", async ({ page }) => {
    await bukaKasir(page);
    await pilihBarber(page);
    await page.getByText("Beard Trim", { exact: true }).first().click();
    await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
    expect(await kunciKeranjang(page)).toHaveLength(1);
    await page.evaluate(() => MugenState.clearSession());
    expect(await kunciKeranjang(page)).toHaveLength(0);
  });
});
