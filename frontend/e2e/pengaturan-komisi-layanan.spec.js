// e2e/pengaturan-komisi-layanan.spec.js — FITUR BARU Komisi Per Layanan (PERMINTAAN Owner).
//  * tab "Komisi" (Persentase Komisi global) dihapus dari Setting Owner
//  * kartu Tambah Layanan: form "Komisi Barber" TEPAT di bawah Nama Layanan, dua pilihan
//    Persentase (%) / Nominal (Rp), default Persentase 40
//  * estimasi komisi mengikuti pilihan; validasi sisi browser (nominal maks. Harga - Modal); daftar layanan menampilkan komisi masing-masing
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

async function bukaLayanan(page) {
  await login(page, "e2eowner", "e2eowner12345");
  await page.locator('a[aria-label="Setting"]').click();
  await page.waitForTimeout(700);
}
const kolom = (page, awal) => page.locator(".ly-form .pa-kolom", { hasText: awal });

test.describe("Setting Owner — Komisi per layanan", () => {
  test("tab Komisi global sudah tidak ada", async ({ page }) => {
    await bukaLayanan(page);
    await expect(page.locator(".mugen-tabs button", { hasText: "Layanan" }).first()).toBeVisible();
    await expect(page.locator(".mugen-tabs button", { hasText: /^Komisi$/ })).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("Pengaturan Komisi");
  });

  test("form komisi tepat di bawah Nama Layanan; default Persentase 40; estimasi mengikuti pilihan", async ({ page }) => {
    await bukaLayanan(page);
    await page.locator(".mugen-tabs button", { hasText: "Layanan" }).click();
    await page.waitForTimeout(700);

    const nama = await kolom(page, "Nama Layanan").boundingBox();
    const komisi = await kolom(page, "Komisi Barber").boundingBox();
    const harga = await kolom(page, /^Harga \(Rp\)/).boundingBox();
    expect(nama.y).toBeLessThan(komisi.y);
    expect(komisi.y).toBeLessThan(harga.y);

    const btnPersen = page.locator(".ly-segmen-btn", { hasText: "Persentase (%)" });
    const btnNominal = page.locator(".ly-segmen-btn", { hasText: "Nominal (Rp)" });
    const inputKomisi = page.locator(".ly-komisi-kotak input");
    await expect(btnPersen).toHaveClass(/aktif/);
    await expect(btnNominal).not.toHaveClass(/aktif/);
    await expect(inputKomisi).toHaveValue("40");

    await kolom(page, /^Harga \(Rp\)/).locator("input").fill("100000");
    await kolom(page, /^Harga Modal/).locator("input").fill("20000");
    // Persentase: (100000 - 20000) x 40% = 32.000
    await expect(page.locator(".ly-estimasi-nilai")).toContainText("32.000");
    await inputKomisi.fill("25");
    await expect(page.locator(".ly-estimasi-nilai")).toContainText("20.000");   // 80.000 x 25%

    // Nominal: Rp tetap, modal TIDAK dikurangkan
    await btnNominal.click();
    await expect(btnNominal).toHaveClass(/aktif/);
    await expect(page.locator(".ly-komisi-kotak > span", { hasText: "Rp" })).toBeVisible();
    await expect(page.locator(".ly-komisi-kotak > span", { hasText: "%" })).toBeHidden();
    await inputKomisi.fill("15000");
    await expect(page.locator(".ly-estimasi-nilai")).toContainText("15.000");

    // kembali ke Persentase -> awalan "Rp" hilang, "%" muncul
    await btnPersen.click();
    await expect(page.locator(".ly-komisi-kotak > span", { hasText: "%" })).toBeVisible();
    await expect(page.locator(".ly-komisi-kotak > span", { hasText: "Rp" })).toBeHidden();
  });

  test("validasi di browser: persen > 100 dan nominal > harga ditolak tanpa mengirim", async ({ page }) => {
    await bukaLayanan(page);
    await page.locator(".mugen-tabs button", { hasText: "Layanan" }).click();
    await page.waitForTimeout(700);
    let terkirim = 0;
    await page.route("**/api/pengaturan/service", (r) => { if (r.request().method() === "POST") terkirim++; return r.continue(); });

    await page.locator(".ly-form input[type=text]").first().fill("E2E Komisi Ditolak");
    await kolom(page, /^Harga \(Rp\)/).locator("input").fill("50000");
    await kolom(page, /^Harga Modal/).locator("input").fill("0");
    await page.locator(".ly-komisi-kotak input").fill("150");
    await page.locator("button", { hasText: "Simpan Layanan" }).first().click();
    await expect(page.locator(".login-error", { hasText: "maksimal 100%" })).toBeVisible();

    await page.locator(".ly-segmen-btn", { hasText: "Nominal (Rp)" }).click();
    await page.locator(".ly-komisi-kotak input").fill("60000");
    await page.locator("button", { hasText: "Simpan Layanan" }).first().click();
    await expect(page.locator(".login-error", { hasText: "tidak boleh lebih besar dari Harga - Modal" })).toBeVisible();
    // batas = Harga - Modal (bukan Harga saja): harga 110.000, modal 10.000 -> maksimal 100.000
    await kolom(page, /^Harga \(Rp\)/).locator("input").fill("110000");
    await kolom(page, /^Harga Modal/).locator("input").fill("10000");
    await page.locator(".ly-komisi-kotak input").fill("100001");
    await page.locator("button", { hasText: "Simpan Layanan" }).first().click();
    await expect(page.locator(".login-error", { hasText: "maksimal Rp 100.000" })).toBeVisible();
    expect(terkirim).toBe(0);
  });

  test("simpan layanan dengan komisi nominal dan persentase -> daftar menampilkan komisi masing-masing", async ({ page }) => {
    await bukaLayanan(page);
    await page.locator(".mugen-tabs button", { hasText: "Layanan" }).click();
    await page.waitForTimeout(700);
    const sufiks = Date.now();
    const namaNominal = `E2E Nominal ${sufiks}`;
    const namaPersen = `E2E Persen ${sufiks}`;

    // --- nominal
    await page.locator(".ly-form input[type=text]").first().fill(namaNominal);
    await kolom(page, /^Harga \(Rp\)/).locator("input").fill("100000");
    await kolom(page, /^Harga Modal/).locator("input").fill("30000");
    await page.locator(".ly-segmen-btn", { hasText: "Nominal (Rp)" }).click();
    await page.locator(".ly-komisi-kotak input").fill("15000");
    const kirimNominal = page.waitForRequest((r) => r.url().endsWith("/api/pengaturan/service") && r.method() === "POST");
    await page.locator("button", { hasText: "Simpan Layanan" }).first().click();
    const body1 = (await kirimNominal).postDataJSON();
    expect(body1).toMatchObject({ nama: namaNominal, komisi_tipe: "nominal", komisi_nilai: 15000 });
    const barisNominal = page.locator(".ly-baris", { hasText: namaNominal });
    await expect(barisNominal).toBeVisible();
    await expect(barisNominal).toContainText("Rp 15.000");
    await expect(barisNominal).toContainText("Nominal tetap");

    // --- persentase (form kembali ke default 40 setelah simpan)
    await expect(page.locator(".ly-segmen-btn", { hasText: "Persentase (%)" })).toHaveClass(/aktif/);
    await expect(page.locator(".ly-komisi-kotak input")).toHaveValue("40");
    await page.locator(".ly-form input[type=text]").first().fill(namaPersen);
    await kolom(page, /^Harga \(Rp\)/).locator("input").fill("100000");
    await kolom(page, /^Harga Modal/).locator("input").fill("20000");
    await page.locator(".ly-komisi-kotak input").fill("25");
    const kirimPersen = page.waitForRequest((r) => r.url().endsWith("/api/pengaturan/service") && r.method() === "POST");
    await page.locator("button", { hasText: "Simpan Layanan" }).first().click();
    const body2 = (await kirimPersen).postDataJSON();
    expect(body2).toMatchObject({ komisi_tipe: "persen", komisi_nilai: 25 });
    const barisPersen = page.locator(".ly-baris", { hasText: namaPersen });
    await expect(barisPersen).toBeVisible();
    await expect(barisPersen).toContainText("Rp 20.000");      // (100000 - 20000) x 25%
    await expect(barisPersen).toContainText("25%");

    // --- Edit: form terisi dengan komisi layanan itu
    await barisNominal.locator(".aksi-btn").click();
    await page.locator(".aksi-menu-item", { hasText: /^Edit$/ }).click();
    await expect(page.locator(".ly-segmen-btn", { hasText: "Nominal (Rp)" })).toHaveClass(/aktif/);
    await expect(page.locator(".ly-komisi-kotak input")).toHaveValue("15000");
  });
});
