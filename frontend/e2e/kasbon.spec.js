// e2e/kasbon.spec.js — REVISI UI/UX menu Kasbon (PERMINTAAN Owner): halaman
// admin dibungkus tab ("Daftar Kasbon"), kartu "Bayar Kasbon"/"Riwayat
// Pembayaran"/"Filter" yang dulu berdiri sendiri digabung jadi SATU modal
// "Riwayat" per baris -- modal itu sekarang juga punya form Bayar DAN
// riwayat pembayaran yang BISA DIEDIT (koreksi tanggal/jumlah/keterangan
// salah input, lihat kasbon_db.py::edit_pembayaran_kasbon()). Modal hanya
// tertutup lewat ikon X (MugenUI.infoModal(), TIDAK ada tombol "Tutup"
// teks) -- lihat catatan panjang di pages/kasbon.js::bukaModalRiwayat().
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("Kasbon (Owner) — tab Daftar Kasbon + modal Riwayat", () => {
  test("Tambah Kasbon, Bayar, Edit riwayat pembayaran -- semua lewat satu modal", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    // "Kasbon" ada DI DALAM grup collapsible "Karyawan" (nav.js) -- buka
    // grupnya dulu baru klik submenu-nya.
    await page.click("text=Karyawan");
    await page.waitForTimeout(300);
    await page.click("text=Kasbon");
    await page.waitForTimeout(1000);

    // Satu tab "Daftar Kasbon" (pola MugenUI.tabs()) -- tidak ada lagi
    // kartu "Bayar Kasbon"/"Riwayat Pembayaran"/"Filter" berdiri sendiri.
    await expect(page.locator(".mugen-tabs button", { hasText: "Daftar Kasbon" })).toBeVisible();
    await expect(page.locator("h2", { hasText: "Bayar Kasbon" })).toHaveCount(0);
    await expect(page.locator("h2", { hasText: "Filter" })).toHaveCount(0);

    // ---- Tambah Kasbon ----
    await expect(page.locator("h2", { hasText: "Tambah Kasbon" })).toBeVisible();
    const selBarber = page.locator("select").first();
    await selBarber.selectOption({ label: "E2E Barber" });
    // Field Jumlah dipasangi MugenUI.attachNumericKeypad({rupiah:true}) --
    // type DIPAKSA jadi "text" di sana (lihat ui.js), jadi dicari lewat
    // placeholder-nya ("—"), bukan type="number".
    const inputJumlah = page.locator('input[placeholder="—"]').first();
    await inputJumlah.fill("500000");
    await page.locator('button:has-text("Simpan")').first().click();
    await page.waitForTimeout(1000);

    // ---- Baris baru muncul di Daftar Kasbon, buka "Riwayat" ----
    const baris = page.locator("tr", { hasText: "E2E Barber" }).first();
    await expect(baris).toContainText("Rp 500.000");
    // Tombol aksi seragam seperti Booking List: ⋮ (.aksi-btn) -> menu ber-ikon.
    await baris.locator("button.aksi-btn").click();
    await page.locator(".aksi-menu-item", { hasText: "Riwayat" }).click();
    await page.waitForTimeout(500);

    const modal = page.locator(".modal-box--info");
    await expect(modal).toBeVisible();
    await expect(modal.locator("h3", { hasText: "Riwayat Pembayaran" })).toBeVisible();
    // TIDAK ada tombol "Tutup" teks -- hanya ikon X.
    await expect(modal.locator("button", { hasText: "Tutup" })).toHaveCount(0);

    // ---- Bayar sebagian dari dalam modal ----
    const inputJumlahBayar = modal.locator('input[placeholder="—"]').first();
    await inputJumlahBayar.fill("200000");
    await modal.locator('button:has-text("Simpan Pembayaran")').click();
    await page.waitForTimeout(800);

    await expect(modal).toContainText("Rp 300.000"); // Sisa
    const barisRiwayat = modal.locator("tr", { hasText: "Rp 200.000" }).first();
    await expect(barisRiwayat).toBeVisible();

    // ---- Edit tanggal pembayaran yang baru dibuat (koreksi salah input) ----
    await barisRiwayat.locator("button.aksi-btn").click();
    await page.locator(".aksi-menu-item", { hasText: "Edit" }).click();
    await page.waitForTimeout(300);
    await expect(modal.locator("h3", { hasText: "Edit Pembayaran" })).toBeVisible();
    const inputTanggalEdit = modal.locator('input[type="date"]').last();
    await inputTanggalEdit.fill("2026-01-10");
    await modal.locator('button:has-text("Simpan Perubahan")').click();
    await page.waitForTimeout(800);

    await expect(modal).toContainText("10-01-2026");
    // Sisa TIDAK ikut berubah hanya karena tanggal dikoreksi.
    await expect(modal).toContainText("Rp 300.000");

    // ---- Tutup HANYA lewat ikon X ----
    await modal.locator(".modal-close-x").click();
    await page.waitForTimeout(500);
    await expect(modal).toHaveCount(0);

    // Daftar Kasbon di belakang modal ikut menampilkan sisa terbaru.
    await expect(page.locator("tr", { hasText: "E2E Barber" }).first()).toContainText("Rp 300.000");
  });
});
