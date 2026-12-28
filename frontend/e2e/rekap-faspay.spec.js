// e2e/rekap-faspay.spec.js — Halaman tenant "Rekap Payment Gateway"
// (sebelumnya "Settlement Faspay"): bahasa sehari-hari, kotak ringkasan,
// rincian dengan keterangan jelas tiap transaksi, TANPA tombol submit
// (rekap dibuat otomatis sistem pukul 00.05 WIB). Respons API di-mock.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const CORS = { "access-control-allow-origin": "*" };

const RINGKAS = {
  id: 7, tanggal: "2026-12-27", jumlah_transaksi: 3, total_nominal: 400000,
  jumlah_berhasil: 1, jumlah_menunggu: 1, jumlah_tidak_dibayar: 1, jumlah_perlu_tindakan: 0,
  status_tampil: "menunggu_pemeriksaan", status_tampil_label: "Menunggu Pemeriksaan",
};
const DETAIL = {
  ...RINGKAS,
  keterangan_status: "Rekap dibuat otomatis oleh sistem. Pemeriksaan ke Payment Gateway berjalan otomatis setiap malam.",
  items: [
    { id: 1, order_id: "ORD-001", waktu_wib: "20:27", no_transaksi: "POS-20261227-0045", jenis_label: "Kasir (POS)", customer: "Pelanggan kasir", info_tambahan: "Dibuat oleh: kasir1", metode_label: "QRIS", nominal: 150000, status_pembayaran: "PAID", kategori: "berhasil", ada_perbedaan: false,
      keterangan: "",
      status_transaksi_label: "Pembayaran Berhasil", status_transaksi_warna: "hijau" },
    { id: 2, order_id: "ORD-002", waktu_wib: "14:05", no_transaksi: "Booking #12", jenis_label: "Booking", customer: "Budi Santoso", info_tambahan: "Jadwal: 29 Des 2026 11:00", metode_label: "Virtual Account", nominal: 125000, status_pembayaran: "PENDING", kategori: "menunggu", ada_perbedaan: false,
      keterangan: "",
      status_transaksi_label: "Menunggu Konfirmasi", status_transaksi_warna: "kuning" },
    { id: 3, order_id: "ORD-003", waktu_wib: "09:10", no_transaksi: "Booking #13", jenis_label: "Booking", customer: "Ani", info_tambahan: "Jadwal: 29 Des 2026 13:00", metode_label: "QRIS", nominal: 125000, status_pembayaran: "EXPIRED", kategori: "tidak_dibayar", ada_perbedaan: false,
      keterangan: "Tidak ada pembayaran sampai batas waktu 15 menit. Akan dipastikan ke Payment Gateway.",
      status_transaksi_label: "Tidak Dibayar", status_transaksi_warna: "abu" },
  ],
};

const DETAIL_TINDAKAN = {
  ...RINGKAS, id: 8, tanggal: "2026-12-26", jumlah_transaksi: 1, jumlah_berhasil: 0, jumlah_menunggu: 0,
  jumlah_tidak_dibayar: 0, jumlah_perlu_tindakan: 1,
  status_tampil: "perlu_tindakan", status_tampil_label: "Perlu Tindakan",
  keterangan_status: "Ada 1 transaksi yang perlu ditindaklanjuti (lihat tab \"Perlu Tindakan\").",
  items: [
    { id: 9, order_id: "ORD-009", waktu_wib: "21:00", no_transaksi: "Booking #14", jenis_label: "Booking", customer: "Dewi", info_tambahan: "", metode_label: "QRIS", nominal: 90000, status_pembayaran: "EXPIRED", kategori: "perlu_tindakan", ada_perbedaan: true,
      keterangan: "Dibayar setelah batas waktu 15 menit: uang sudah masuk, tetapi booking sudah dibatalkan otomatis. Hubungi pelanggan untuk booking ulang atau pengembalian dana.",
      status_transaksi_label: "Dibayar Terlambat", status_transaksi_warna: "merah" },
  ],
};

const HARI_INI_KOSONG = {
  id: null, tanggal: "2026-12-28", belum_direkap: true, jumlah_transaksi: 0, total_nominal: 0,
  jumlah_berhasil: 0, jumlah_menunggu: 0, jumlah_tidak_dibayar: 0, jumlah_perlu_tindakan: 0, items: [],
  status_tampil: "menunggu_pemeriksaan", status_tampil_label: "Belum Direkap",
  keterangan_status: "Transaksi hari ini, belum direkap. Rekap resmi dibuat otomatis pukul 00.05 WIB lalu diperiksa ke Payment Gateway malam harinya.",
};

async function pasangHariIni(page, data = HARI_INI_KOSONG) {
  await page.route("**/api/settlement-faspay/hari-berjalan", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(data) }));
}

async function pasangMock(page) {
  await pasangHariIni(page);
  await page.route("**/api/settlement-faspay?*", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify([RINGKAS]) }));
  await page.route("**/api/settlement-faspay/7", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(DETAIL) }));
}

async function pasangMockTindakan(page) {
  await pasangHariIni(page);
  const ringkas = { ...DETAIL_TINDAKAN };
  delete ringkas.items;
  await page.route("**/api/settlement-faspay?*", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify([ringkas]) }));
  await page.route("**/api/settlement-faspay/8", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(DETAIL_TINDAKAN) }));
}

async function bukaHalaman(page) {
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.locator(".sidebar")).toBeVisible();
  await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = "#/settlement-faspay"; });
}

test.describe("Rekap Pembayaran Faspay (tenant)", () => {
  test("Transaksi hari ini tampil langsung (belum direkap) dengan rincian per transaksi", async ({ page }) => {
    const hariIni = {
      ...HARI_INI_KOSONG, jumlah_transaksi: 1, total_nominal: 75000, jumlah_berhasil: 1,
      items: [{ id: 31, order_id: "ORD-031", waktu_wib: "10:15", no_transaksi: "Booking #20", jenis_label: "Booking", customer: "Rina", info_tambahan: "", metode_label: "QRIS", nominal: 75000, status_pembayaran: "PAID", kategori: "berhasil", ada_perbedaan: false, keterangan: "", status_transaksi_label: "Pembayaran Berhasil", status_transaksi_warna: "hijau" }],
    };
    await pasangMock(page);
    await pasangHariIni(page, hariIni);
    await bukaHalaman(page);
    await expect(page.getByText("Transaksi Hari Ini")).toBeVisible();
    await expect(page.getByText("belum direkap").first()).toBeVisible();
    await expect(page.getByText("1 transaksi, total")).toBeVisible();
    await page.locator(".card", { hasText: "Transaksi Hari Ini" }).getByRole("button", { name: "Lihat Detail" }).click();
    await expect(page.getByText("Booking #20")).toBeVisible();
    await expect(page.getByText("Rina")).toBeVisible();
  });

  test("Sidebar owner: Rekap Payment Gateway menu utama, Riwayat Transaksi sudah tidak ada", async ({ page }) => {
    await pasangMock(page);
    await login(page, "e2eowner", "e2eowner12345");
    await expect(page.locator(".sidebar")).toBeVisible();
    const menu = page.locator('.sidebar a[href="#/settlement-faspay"]');
    await expect(menu).toBeVisible();
    await expect(menu).toHaveText(/Rekap Payment Gateway/);
    // menu utama: BUKAN anak di dalam submenu grup (Keuangan)
    await expect(page.locator('.sidebar .nav-submenu a[href="#/settlement-faspay"]')).toHaveCount(0);
    await expect(page.locator('.sidebar a[href="#/keuangan/riwayat-transaksi"]')).toHaveCount(0);
    await expect(page.locator(".sidebar").getByText("Riwayat Transaksi")).toHaveCount(0);
  });

  test("Tampil per hari: awalnya tanggal terbaru, ganti tanggal memanggil API satu hari saja", async ({ page }) => {
    const diminta = [];
    await page.route("**/api/settlement-faspay?*", (r) => {
      const tgl = new URL(r.request().url()).searchParams.get("tanggal");
      diminta.push(tgl);
      const body = tgl === "2026-12-20" ? [] : [RINGKAS];
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(body) });
    });
    await bukaHalaman(page);
    await expect(page.getByText("Rekap Pembayaran").first()).toBeVisible();
    await expect.poll(() => diminta[0]).toBe("terbaru");
    const input = page.locator('input[type="date"]');
    await expect(input).toHaveValue(RINGKAS.tanggal);          // diisi dari rekap terbaru
    await input.fill("2026-12-20");
    await page.getByRole("button", { name: "Tampilkan" }).click();
    await expect.poll(() => diminta[diminta.length - 1]).toBe("2026-12-20");
    await expect(page.getByText("Tidak ada rekap pada tanggal ini")).toBeVisible();
  });

  test("Bahasa biasa, kotak ringkasan, dan tidak ada tombol submit", async ({ page }) => {
    await pasangMock(page);
    await bukaHalaman(page);
    await expect(page.locator(".page-topbar")).toContainText("Rekap Payment Gateway");
    await expect(page.getByText("dibuat otomatis setiap hari pukul 00.05 WIB")).toBeVisible();
    await expect(page.locator(".rf-tile")).toHaveCount(4);
    await expect(page.locator(".rf-tile-angka").first()).toHaveText("3");
    await expect(page.getByText("Menunggu Pemeriksaan").first()).toBeVisible();
    await expect(page.locator("button:has-text('Submit')")).toHaveCount(0);
    await expect(page.getByText("Closing Faspay")).toHaveCount(0);
    for (const istilah of ["Reconciled", "Final Mismatch", "pending_faspay", "Faspay"]) {
      await expect(page.getByText(istilah)).toHaveCount(0);
    }
  });

  test("Lihat Detail menampilkan keterangan jelas dan tab memfilter transaksi", async ({ page }) => {
    await pasangMock(page);
    await bukaHalaman(page);
    await page.locator("button:has-text('Lihat Detail')").first().click();
    await expect(page.getByText("Rincian Rekap")).toBeVisible();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
    // kolom yang dikenal tenant: waktu WIB, nomor transaksi kasir/booking, nama customer, Order ID teknis
    const baris = page.locator(".rf-rincian tbody tr").first();
    await expect(baris).toContainText("20:27");
    await expect(baris).toContainText("POS-20261227-0045");
    await expect(baris).toContainText("Pelanggan kasir");
    await expect(baris).toContainText("Dibuat oleh: kasir1");
    await expect(baris).toContainText("ORD-001");
    await expect(page.locator(".rf-rincian tbody tr").nth(1)).toContainText("Booking #12");
    await expect(page.locator(".rf-rincian tbody tr").nth(1)).toContainText("Budi Santoso");
    await expect(page.locator(".rf-rincian tbody tr").nth(1)).toContainText("Jadwal: 29 Des 2026 11:00");
    await expect(page.getByText("Tidak ada pembayaran sampai batas waktu 15 menit.")).toBeVisible();
    // pembayaran berhasil: kolom Keterangan kosong
    await expect(page.locator(".rf-rincian tbody tr").first().locator("td").last()).toHaveText("");

    await page.locator(".rf-tab", { hasText: "Tidak Dibayar (1)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(1);
    await expect(page.locator(".rf-rincian tbody tr.rf-baris-merah")).toHaveCount(1);

    await page.locator(".rf-tab", { hasText: "Menunggu Konfirmasi (1)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(1);
    await expect(page.locator(".rf-rincian tbody tr").first().locator("td").last()).toHaveText("");

    await page.locator(".rf-tutup").click();
    await expect(page.getByText("Rincian Rekap")).toHaveCount(0);
  });

  test("Transaksi dibayar terlambat: kotak dan tab Perlu Tindakan muncul dengan penjelasan uang sudah masuk", async ({ page }) => {
    await pasangMockTindakan(page);
    await bukaHalaman(page);
    await expect(page.locator(".rf-tile")).toHaveCount(5);
    await expect(page.locator(".rf-tile--merah .rf-tile-angka")).toHaveText("1");
    await expect(page.locator("table .rf-pill--merah").filter({ hasText: "Perlu Tindakan" })).toBeVisible();
    await page.locator("button:has-text('Lihat Detail')").first().click();
    await expect(page.locator(".rf-tab", { hasText: "Perlu Tindakan (1)" })).toBeVisible();
    await expect(page.getByText("uang sudah masuk, tetapi booking sudah dibatalkan otomatis")).toBeVisible();
    await expect(page.locator(".rf-rincian tbody tr.rf-baris-tindakan")).toHaveCount(1);
    await expect(page.locator(".rf-rincian .rf-pill--merah").filter({ hasText: "Dibayar Terlambat" })).toBeVisible();
  });
});
