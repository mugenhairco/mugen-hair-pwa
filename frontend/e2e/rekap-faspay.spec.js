// e2e/rekap-faspay.spec.js — Halaman tenant "Rekap Pembayaran Faspay"
// (sebelumnya "Settlement Faspay"): bahasa sehari-hari, kotak ringkasan,
// rincian dengan keterangan jelas tiap transaksi, TANPA tombol submit
// (rekap dibuat otomatis sistem pukul 00.05 WIB). Respons API di-mock.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const CORS = { "access-control-allow-origin": "*" };

const RINGKAS = {
  id: 7, tanggal: "2026-12-27", jumlah_transaksi: 3, total_nominal: 400000,
  jumlah_berhasil: 1, jumlah_menunggu: 1, jumlah_tidak_dibayar: 1,
  status_tampil: "menunggu_pemeriksaan", status_tampil_label: "Menunggu Pemeriksaan",
};
const DETAIL = {
  ...RINGKAS,
  keterangan_status: "Rekap ini sudah dibuat otomatis oleh sistem. Pemeriksaan akhir ke Faspay (rekonsiliasi H+1) akan dilakukan oleh tim Rivoir.",
  items: [
    { id: 1, order_id: "ORD-001", metode_label: "QRIS", nominal: 150000, status_pembayaran: "PAID", kategori: "berhasil", ada_perbedaan: false,
      keterangan: "Pembayaran diterima (berdasarkan kabar dari Faspay). Pemeriksaan akhir oleh tim Rivoir belum dilakukan." },
    { id: 2, order_id: "ORD-002", metode_label: "Virtual Account", nominal: 125000, status_pembayaran: "PENDING", kategori: "menunggu", ada_perbedaan: false,
      keterangan: "Batas waktu pembayaran sudah lewat, tetapi belum ada kabar dari Faspay." },
    { id: 3, order_id: "ORD-003", metode_label: "QRIS", nominal: 125000, status_pembayaran: "EXPIRED", kategori: "tidak_dibayar", ada_perbedaan: false,
      keterangan: "Pelanggan tidak membayar sampai batas waktu 15 menit habis (tidak scan QRIS), sehingga transaksi otomatis dibatalkan. Ini bukan kesalahan aplikasi." },
  ],
};

async function pasangMock(page) {
  await page.route("**/api/settlement-faspay", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify([RINGKAS]) }));
  await page.route("**/api/settlement-faspay/7", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(DETAIL) }));
}

async function bukaHalaman(page) {
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.locator(".sidebar")).toBeVisible();
  await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = "#/settlement-faspay"; });
}

test.describe("Rekap Pembayaran Faspay (tenant)", () => {
  test("Bahasa biasa, kotak ringkasan, dan tidak ada tombol submit", async ({ page }) => {
    await pasangMock(page);
    await bukaHalaman(page);
    await expect(page.locator(".page-topbar")).toContainText("Rekap Pembayaran Faspay");
    await expect(page.getByText("dibuat otomatis setiap hari pukul 00.05 WIB")).toBeVisible();
    await expect(page.locator(".rf-tile")).toHaveCount(4);
    await expect(page.locator(".rf-tile-angka").first()).toHaveText("3");
    await expect(page.getByText("Menunggu Pemeriksaan").first()).toBeVisible();
    await expect(page.locator("button:has-text('Submit')")).toHaveCount(0);
    await expect(page.getByText("Closing Faspay")).toHaveCount(0);
    for (const istilah of ["Reconciled", "Final Mismatch", "pending_faspay"]) {
      await expect(page.getByText(istilah)).toHaveCount(0);
    }
  });

  test("Lihat Detail menampilkan keterangan jelas dan tab memfilter transaksi", async ({ page }) => {
    await pasangMock(page);
    await bukaHalaman(page);
    await page.locator("button:has-text('Lihat Detail')").first().click();
    await expect(page.getByText("Rincian Rekap")).toBeVisible();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
    await expect(page.getByText("Pelanggan tidak membayar sampai batas waktu 15 menit habis (tidak scan QRIS)")).toBeVisible();
    await expect(page.getByText("Ini bukan kesalahan aplikasi.")).toBeVisible();

    await page.locator(".rf-tab", { hasText: "Tidak Dibayar (1)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(1);
    await expect(page.locator(".rf-rincian tbody tr.rf-baris-merah")).toHaveCount(1);

    await page.locator(".rf-tab", { hasText: "Menunggu Konfirmasi (1)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(1);
    await expect(page.getByText("belum ada kabar dari Faspay")).toBeVisible();

    await page.locator(".rf-tutup").click();
    await expect(page.getByText("Rincian Rekap")).toHaveCount(0);
  });
});
