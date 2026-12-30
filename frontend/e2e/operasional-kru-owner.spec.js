// e2e/operasional-kru-owner.spec.js — Operasional Kru (Owner), redesain sesuai mockup:
//  * dua kolom di layar lebar (form + daftar di kiri, checklist semua kru di kanan), bertumpuk di HP
//  * Jenis Pekerjaan = dua kartu pilihan (Insidental / Berkala); Berkala menampilkan jam mulai + interval
//  * daftar pekerjaan memakai lencana (Insidental/Berkala, Aktif/Nonaktif); checklist per kru tertutup di awal,
//    berisi progres + baris status (ikon, nama, lencana, jam)
// Fungsi (simpan/edit/aksi) tidak berubah -- API sungguhan di backend E2E.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

async function buka(page, lebar = 1440) {
  await page.setViewportSize({ width: lebar, height: 1000 });
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(1200);
  await page.locator('nav a[href="#/pekerjaan"]').click();
  await expect(page.locator(".kk-grid")).toBeVisible();
}

test.describe("Operasional Kru — tampilan Owner", () => {
  test("dua kolom di layar lebar; subjudul tampil; bertumpuk di layar sempit", async ({ page }) => {
    await buka(page, 1440);
    await expect(page.locator(".kk-subjudul")).toHaveText("Atur pekerjaan harian kru dan pantau progresnya.");
    const form = await page.locator(".kk-kartu", { hasText: "Tambah Pekerjaan" }).boundingBox();
    const daftar = await page.locator(".kk-kartu", { hasText: "Daftar Pekerjaan" }).first().boundingBox();
    const pantau = await page.locator(".kk-kartu", { hasText: "Checklist Hari Ini — Semua Kru" }).boundingBox();
    expect(pantau.x).toBeGreaterThan(form.x + form.width - 2);              // checklist di kolom kanan
    expect(Math.abs(form.x - daftar.x)).toBeLessThan(2);                     // form & daftar sekolom
    expect(daftar.y).toBeGreaterThan(form.y + form.height - 2);              // daftar di bawah form
    await page.setViewportSize({ width: 700, height: 1000 });
    await page.waitForTimeout(300);
    const formSempit = await page.locator(".kk-kartu", { hasText: "Tambah Pekerjaan" }).boundingBox();
    const pantauSempit = await page.locator(".kk-kartu", { hasText: "Checklist Hari Ini — Semua Kru" }).boundingBox();
    expect(pantauSempit.y).toBeGreaterThan(formSempit.y + formSempit.height - 2);   // bertumpuk
  });

  test("kartu jenis: Insidental default; Berkala memunculkan jam mulai + interval; Batal mengembalikan", async ({ page }) => {
    await buka(page);
    const insidental = page.locator(".kk-jenis-kartu", { hasText: "Insidental" });
    const berkala = page.locator(".kk-jenis-kartu", { hasText: "Berkala" });
    await expect(insidental).toHaveClass(/aktif/);
    await expect(page.locator(".kk-berkala")).toBeHidden();
    await berkala.click();
    await expect(berkala).toHaveClass(/aktif/);
    await expect(insidental).not.toHaveClass(/aktif/);
    await expect(page.locator(".kk-berkala")).toBeVisible();
    await page.locator(".kw-btn-batal").click();
    await expect(insidental).toHaveClass(/aktif/);
    await expect(page.locator(".kk-berkala")).toBeHidden();
  });

  test("simpan pekerjaan insidental -> muncul di daftar dengan lencana; edit mengisi form; nonaktifkan mengubah lencana", async ({ page }) => {
    await buka(page);
    const nama = `E2E Insidental ${Date.now()}`;
    await page.locator(".kk-kartu input[type=text]").first().fill(nama);
    await page.locator(".kw-btn-simpan").click();
    const baris = page.locator("tr", { hasText: nama });
    await expect(baris).toBeVisible();
    await expect(baris.locator(".kk-chip--insidental")).toHaveText("Insidental");
    await expect(baris.locator(".kk-chip--aktif")).toHaveText("Aktif");
    await expect(baris).toContainText("Belum ditugaskan");

    await baris.locator(".aksi-btn").click();
    await page.locator(".aksi-menu-item", { hasText: /^Edit$/ }).click();
    await expect(page.locator(".kk-kartu h3", { hasText: "Edit Pekerjaan" })).toBeVisible();
    await expect(page.locator(".kk-kartu input[type=text]").first()).toHaveValue(nama);
    await expect(page.locator(".kw-btn-simpan")).toContainText("Simpan Perubahan");
    await page.locator(".kw-btn-batal").click();
    await expect(page.locator(".kk-kartu h3", { hasText: "Tambah Pekerjaan" })).toBeVisible();

    await baris.locator(".aksi-btn").click();
    await page.locator(".aksi-menu-item", { hasText: /^Nonaktifkan$/ }).click();
    await expect(baris.locator(".kk-chip--nonaktif")).toHaveText("Nonaktif");
  });

  test("validasi: nama kosong dan Berkala tanpa kru ditolak dengan pesan", async ({ page }) => {
    await buka(page);
    await page.locator(".kw-btn-simpan").click();
    await expect(page.locator(".kk-kartu .login-error", { hasText: "Nama pekerjaan tidak boleh kosong" })).toBeVisible();
    await page.locator(".kk-kartu input[type=text]").first().fill("E2E Berkala Tanpa Kru");
    await page.locator(".kk-jenis-kartu", { hasText: "Berkala" }).click();
    await page.locator(".kw-btn-simpan").click();
    await expect(page.locator(".kk-kartu .login-error", { hasText: "harus ditugaskan ke Kru" })).toBeVisible();
  });

  test("checklist per kru: tertutup di awal; dibuka menampilkan progres dan baris status", async ({ page }) => {
    await buka(page);
    const kartu = page.locator(".kk-acc").first();
    await expect(kartu.locator(".kk-kru-nama")).toBeVisible();
    await expect(kartu.locator(".kk-chip-progres")).toContainText("selesai");
    await expect(kartu).not.toHaveClass(/jk-acc--open/);
    await kartu.locator(".jk-acc-header").click();
    await expect(kartu).toHaveClass(/jk-acc--open/);
    await expect(kartu.locator(".kk-progres-persen")).toContainText("%");
    expect(await kartu.locator(".kk-baris-job").count()).toBeGreaterThan(0);
    await expect(kartu.locator(".kk-baris-job .kk-chip-status").first()).toBeVisible();
  });
});
