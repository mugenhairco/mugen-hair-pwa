// e2e/pos-pilih-produk.spec.js — Modal "Pilih Produk" di POS: tanpa pil kategori; pencarian; baris produk dengan stok,
// stepper jumlah, tanda terpilih; "Stok Habis"; ringkasan (jenis · pcs, total); Batal membuang; Tambahkan ke Transaksi menerapkan.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const LOCAL = (u) => u.replace("https://api.rivoirsett.com", "http://127.0.0.1:8031");
const PRODUK = [
  { id: 901, nama: "Pomade Matte", harga_jual: 85000, stok: 12 },
  { id: 902, nama: "Hair Clay", harga_jual: 95000, stok: 8 },
  { id: 903, nama: "Sea Salt Spray", harga_jual: 75000, stok: 0 },
  { id: 904, nama: "Hair Tonic", harga_jual: 65000, stok: 24 },
];

async function bukaModal(page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, "e2eowner", "e2eowner12345");
  await page.route("**/api/pos/pengaturan", async (route) => {
    const resp = await route.fetch({ url: LOCAL(route.request().url()) });
    const j = await resp.json();
    j.produk = PRODUK;
    await route.fulfill({ response: resp, json: j });
  });
  await page.locator(".nav-item:has-text('Point of Sale'), a:has-text('Point of Sale')").first().click();
  await page.waitForTimeout(1200);
  await page.locator(".mugen-dropdown").first().click();
  await page.locator(".mugen-dropdown-option, .mugen-dropdown li, [role=option]").first().click();
  await page.getByText("Beard Trim", { exact: true }).first().click();
  await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
  await page.getByRole("button", { name: /Tambah Produk/ }).click();
  await expect(page.locator(".pos-produk-modal-overlay.open")).toBeVisible();
}

test.describe("POS: modal Pilih Produk", () => {
  test("tata letak: kepala, pencarian, daftar produk, ringkasan, tombol; tanpa pil kategori", async ({ page }) => {
    await bukaModal(page);
    const modal = page.locator(".pos-produk-modal");
    await expect(modal.locator("h3")).toHaveText("Pilih Produk");
    await expect(modal.getByText("Tambahkan produk ke transaksi.")).toBeVisible();
    await expect(modal.getByPlaceholder("Cari nama produk...")).toBeVisible();
    await expect(modal.getByText("Daftar Produk", { exact: true })).toBeVisible();
    await expect(modal.locator(".ppm-jumlah")).toHaveText("4 produk");
    await expect(modal.locator(".ppm-baris")).toHaveCount(4);
    // tidak ada pil kategori (Semua/Pomade/Spray/...)
    await expect(modal.locator(".ppm-kategori, .ppm-pil, [class*=kategori]")).toHaveCount(0);
    await expect(modal.getByText("Semua (")).toHaveCount(0);
    await expect(modal.locator(".ppm-ringkas-nilai")).toHaveText("0 jenis · 0 pcs");
    await expect(modal.locator(".ppm-total-nilai")).toHaveText(/Rp\s?0/);
    await expect(modal.getByRole("button", { name: "Batal" })).toBeVisible();
    await expect(modal.getByRole("button", { name: /Tambahkan ke Transaksi/ })).toBeVisible();
  });

  test("baris: harga + stok; stok 0 = 'Stok Habis' tanpa stepper; stepper mengubah jumlah, tanda terpilih, dan ringkasan", async ({ page }) => {
    await bukaModal(page);
    const modal = page.locator(".pos-produk-modal");
    const pomade = modal.locator(".ppm-baris", { hasText: "Pomade Matte" });
    await expect(pomade.locator(".ppm-harga")).toContainText("85.000");
    await expect(pomade.locator(".ppm-stok")).toHaveText("Stok: 12");
    const habis = modal.locator(".ppm-baris", { hasText: "Sea Salt Spray" });
    await expect(habis.getByText("Stok Habis")).toBeVisible();
    await expect(habis.locator(".ppm-stok")).toHaveText("Stok: 0");
    await expect(habis.locator(".ppm-qty-btn")).toHaveCount(0);
    await expect(pomade).not.toHaveClass(/terpilih/);
    await pomade.getByRole("button", { name: /Tambah Pomade Matte/ }).click();
    await expect(pomade).toHaveClass(/terpilih/);
    await expect(pomade.locator(".ppm-qty")).toHaveText("1");
    await expect(pomade.locator(".ppm-centang")).toHaveClass(/aktif/);
    await expect(modal.locator(".ppm-ringkas-nilai")).toHaveText("1 jenis · 1 pcs");
    await expect(modal.locator(".ppm-total-nilai")).toContainText("85.000");
    const clay = modal.locator(".ppm-baris", { hasText: "Hair Clay" });
    await clay.getByRole("button", { name: /Tambah Hair Clay/ }).click();
    await clay.getByRole("button", { name: /Tambah Hair Clay/ }).click();
    await expect(modal.locator(".ppm-ringkas-nilai")).toHaveText("2 jenis · 3 pcs");
    await expect(modal.locator(".ppm-total-nilai")).toContainText("275.000");   // 85.000 + 2 x 95.000
    await clay.getByRole("button", { name: /Kurangi Hair Clay/ }).click();
    await clay.getByRole("button", { name: /Kurangi Hair Clay/ }).click();
    await expect(clay).not.toHaveClass(/terpilih/);
    await expect(modal.locator(".ppm-ringkas-nilai")).toHaveText("1 jenis · 1 pcs");
  });

  test("jumlah dibatasi stok; pencarian menyaring dan memperbarui hitungan produk", async ({ page }) => {
    await bukaModal(page);
    const modal = page.locator(".pos-produk-modal");
    const clay = modal.locator(".ppm-baris", { hasText: "Hair Clay" });
    for (let i = 0; i < 10; i++) { if (await clay.getByRole("button", { name: /Tambah Hair Clay/ }).isEnabled()) await clay.getByRole("button", { name: /Tambah Hair Clay/ }).click(); }
    await expect(clay.locator(".ppm-qty")).toHaveText("8");                           // stok 8 = batas atas
    await expect(clay.getByRole("button", { name: /Tambah Hair Clay/ })).toBeDisabled();
    await modal.getByPlaceholder("Cari nama produk...").fill("hair");
    await expect(modal.locator(".ppm-jumlah")).toHaveText("2 produk");
    await expect(modal.locator(".ppm-baris")).toHaveCount(2);
    await expect(modal.locator(".ppm-ringkas-nilai")).toHaveText("1 jenis · 8 pcs");   // ringkasan mencakup semua pilihan, bukan hanya hasil cari
    await modal.getByPlaceholder("Cari nama produk...").fill("zzz");
    await expect(modal.getByText("Produk tidak ditemukan.")).toBeVisible();
  });

  test("Batal membuang pilihan; Tambahkan ke Transaksi menerapkannya ke transaksi", async ({ page }) => {
    await bukaModal(page);
    const modal = page.locator(".pos-produk-modal");
    await modal.locator(".ppm-baris", { hasText: "Hair Tonic" }).getByRole("button", { name: /Tambah Hair Tonic/ }).click();
    await modal.getByRole("button", { name: "Batal" }).click();
    await expect(page.locator(".pos-produk-modal-overlay.open")).toHaveCount(0);
    await expect(page.locator(".pos-produk-box")).not.toContainText("Hair Tonic");     // tidak masuk transaksi
    // buka lagi: pilihan sebelumnya sudah dibuang
    await page.getByRole("button", { name: /Tambah Produk/ }).click();
    await expect(modal.locator(".ppm-ringkas-nilai")).toHaveText("0 jenis · 0 pcs");
    await modal.locator(".ppm-baris", { hasText: "Hair Tonic" }).getByRole("button", { name: /Tambah Hair Tonic/ }).click();
    await modal.locator(".ppm-baris", { hasText: "Hair Tonic" }).getByRole("button", { name: /Tambah Hair Tonic/ }).click();
    await modal.getByRole("button", { name: /Tambahkan ke Transaksi/ }).click();
    await expect(page.locator(".pos-produk-modal-overlay.open")).toHaveCount(0);
    await expect(page.locator(".pos-produk-box")).toContainText("Hair Tonic");
    await expect(page.locator(".pos-produk-box .pos-qty-value")).toHaveText("2");
    // buka lagi: pilihan yang sudah ada ikut tampil (jumlah 2 terisi)
    await page.getByRole("button", { name: /Tambah Produk/ }).click();
    await expect(modal.locator(".ppm-baris", { hasText: "Hair Tonic" }).locator(".ppm-qty")).toHaveText("2");
    await expect(modal.locator(".ppm-ringkas-nilai")).toHaveText("1 jenis · 2 pcs");
  });

  test("kartu tidak berubah jadi bulat: radius sudut tetap 24px setelah dibuka-tutup berulang (morph dari tombol)", async ({ page }) => {
    await bukaModal(page);
    const modal = page.locator(".pos-produk-modal");
    for (let i = 0; i < 3; i++) {
      await page.waitForTimeout(600);   // animasi buka selesai
      const radius = await modal.evaluate((e) => getComputedStyle(e).borderTopLeftRadius);
      expect(radius).toBe("24px");
      const kotak = await modal.boundingBox();
      expect(kotak.height).toBeGreaterThan(kotak.width * 0.8);   // tetap kartu persegi panjang, bukan lingkaran/oval
      await modal.getByRole("button", { name: "Batal" }).click();
      await page.waitForTimeout(500);
      await page.getByRole("button", { name: /Tambah Produk/ }).click();
      await expect(page.locator(".pos-produk-modal-overlay.open")).toBeVisible();
    }
  });

  test("Draft: pilihan produk memakai modal Pilih Produk yang sama (Tambahkan ke Transaksi mengisi draft)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, "e2eowner", "e2eowner12345");
    await page.route("**/api/pos/pengaturan", async (route) => {
      const resp = await route.fetch({ url: LOCAL(route.request().url()) });
      const j = await resp.json();
      j.produk = PRODUK;
      await route.fulfill({ response: resp, json: j });
    });
    await page.locator(".nav-item:has-text('Point of Sale'), a:has-text('Point of Sale')").first().click();
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: /Draft/ }).first().click();
    await page.getByRole("button", { name: /Draft Baru/ }).click();
    await page.locator(".pos-draft-form .mugen-dropdown").first().click();
    await page.locator(".mugen-dropdown-option, .mugen-dropdown li, [role=option]").first().click();
    await page.locator(".pos-draft-form input[type=text]").fill("Pelanggan Uji");
    await page.getByRole("button", { name: "Simpan Draft" }).click();
    await page.getByRole("button", { name: /Lanjutkan Transaksi/ }).click();
    await page.getByRole("button", { name: /\+ Tambah Produk/ }).click();
    const modal = page.locator(".pos-produk-modal");
    await expect(modal.locator("h3")).toHaveText("Pilih Produk");            // modal yang sama dengan tab Kasir
    await expect(modal.locator(".ppm-baris")).toHaveCount(4);
    await modal.locator(".ppm-baris", { hasText: "Hair Clay" }).getByRole("button", { name: /Tambah Hair Clay/ }).click();
    await modal.locator(".ppm-baris", { hasText: "Hair Clay" }).getByRole("button", { name: /Tambah Hair Clay/ }).click();
    await expect(modal.locator(".ppm-ringkas-nilai")).toHaveText("1 jenis · 2 pcs");
    await modal.getByRole("button", { name: /Tambahkan ke Transaksi/ }).click();
    await expect(page.locator(".pos-produk-modal-overlay.open")).toHaveCount(0);
    const terpilih = page.locator(".pos-produk-terpilih-row", { hasText: "Hair Clay" });
    await expect(terpilih).toBeVisible();
    await expect(terpilih.locator(".pos-qty-value")).toHaveText("2");
  });
});
