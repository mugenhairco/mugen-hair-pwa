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
  nominal_berhasil: 150000, nominal_menunggu: 125000, nominal_tidak_dibayar: 125000, nominal_perlu_tindakan: 0,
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
  jumlah_berhasil: 0, jumlah_menunggu: 0, jumlah_tidak_dibayar: 0, jumlah_perlu_tindakan: 0,
  nominal_berhasil: 0, nominal_menunggu: 0, nominal_tidak_dibayar: 0, nominal_perlu_tindakan: 0, items: [],
  status_tampil: "menunggu_pemeriksaan", status_tampil_label: "Belum Direkap",
  keterangan_status: "Transaksi akan direkap otomatis oleh sistem.",
};

const json = (data) => ({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(data) });

// `rekap`: { "2026-12-27": {ringkas, detail} } -- daftar rekap tersimpan per tanggal.
async function pasangApi(page, { hariIni = HARI_INI_KOSONG, rekap = null, diminta = [] } = {}) {
  const peta = rekap || { [RINGKAS.tanggal]: { ringkas: RINGKAS, detail: DETAIL } };
  await page.route("**/api/settlement-faspay/hari-berjalan", (r) => r.fulfill(json(hariIni)));
  await page.route("**/api/settlement-faspay?*", (r) => {
    const q = new URL(r.request().url()).searchParams;
    diminta.push(Object.fromEntries(q.entries()));
    const tgl = q.get("tanggal");
    const semua = Object.values(peta).map((x) => x.ringkas);
    if (tgl === "terbaru") return r.fulfill(json(semua.slice(0, 1)));
    if (tgl) return r.fulfill(json(semua.filter((x) => x.tanggal === tgl)));
    return r.fulfill(json(semua));
  });
  for (const { ringkas, detail } of Object.values(peta)) {
    await page.route(`**/api/settlement-faspay/${ringkas.id}`, (r) => r.fulfill(json(detail)));
  }
}

async function bukaHalaman(page) {
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.locator(".sidebar")).toBeVisible();
  await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = "#/settlement-faspay"; });
}

const TRX_HARI_INI = {
  id: 31, order_id: "ORD-031", waktu_wib: "10:15", no_transaksi: "Booking #20", jenis_label: "Booking", customer: "Rina",
  info_tambahan: "", metode_label: "QRIS", payment_method: "qris", nominal: 75000, status_pembayaran: "PAID", kategori: "berhasil",
  ada_perbedaan: false, keterangan: "", status_transaksi_label: "Pembayaran Berhasil", status_transaksi_warna: "hijau",
};
const HARI_INI_ADA = {
  ...HARI_INI_KOSONG, jumlah_transaksi: 1, total_nominal: 75000, jumlah_berhasil: 1, nominal_berhasil: 75000,
  items: [TRX_HARI_INI],
};

test.describe("Rekap Payment Gateway (tenant)", () => {
  test("Sidebar owner: Rekap Payment Gateway menu utama, Riwayat Transaksi sudah tidak ada", async ({ page }) => {
    await pasangApi(page);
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

  test("Hari ini kosong: otomatis memilih rekap terbaru, rincian langsung tampil, tanpa tombol submit", async ({ page }) => {
    await pasangApi(page);
    await bukaHalaman(page);
    await expect(page.locator(".page-topbar")).toContainText("Rekap Payment Gateway");
    await expect(page.getByText("Rekap dibuat otomatis setiap hari pukul 00.05 WIB")).toHaveCount(0);   // lencana header dihapus
    await expect(page.locator('input[type="date"]')).toHaveValue("2026-12-27");
    // kotak ringkasan: total, nominal, berhasil, menunggu, tidak dibayar (dengan nominal)
    await expect(page.locator(".rf-tile")).toHaveCount(5);
    await expect(page.locator(".rf-tile").first().locator(".rf-tile-angka")).toHaveText("3");
    await expect(page.locator(".rf-tile--hijau")).toContainText("Rp");
    await expect(page.locator(".rf-tile--hijau .rf-tile-sub")).toContainText("150.000");
    // rincian tampil otomatis (tanpa klik)
    await expect(page.getByText("Rincian Transaksi")).toBeVisible();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
    await expect(page.locator("button:has-text('Submit')")).toHaveCount(0);
    for (const istilah of ["Reconciled", "Final Mismatch", "pending_faspay", "Faspay"]) {
      await expect(page.getByText(istilah)).toHaveCount(0);
    }
  });

  test("Hari ini ada transaksi: dipilih otomatis, berlabel Belum Direkap, masuk riwayat", async ({ page }) => {
    await pasangApi(page, { hariIni: HARI_INI_ADA });
    await bukaHalaman(page);
    await expect(page.locator('input[type="date"]')).toHaveValue("2026-12-28");
    await expect(page.locator(".rf-rincian .rf-pill").filter({ hasText: "Belum Direkap" })).toBeVisible();
    await expect(page.getByText("Transaksi akan direkap otomatis oleh sistem.")).toBeVisible();
    await expect(page.getByText("belum direkap. Rekap resmi")).toHaveCount(0);
    await expect(page.getByText("Booking #20")).toBeVisible();
    await expect(page.getByText("Rina")).toBeVisible();
    // baris hari ini ada di Riwayat Rekap Harian bersama rekap tersimpan, dan baris aktif ditandai
    await expect(page.locator("table.data-table tbody tr")).toHaveCount(2 + 1);   // riwayat (2) + rincian (1)
    await expect(page.locator("tr.rf-baris-aktif")).toHaveCount(1);
  });

  test("Pilih tanggal: panah hari sebelumnya, Hari Ini, dan tanggal kosong memanggil API satu hari", async ({ page }) => {
    const diminta = [];
    await pasangApi(page, { hariIni: HARI_INI_ADA, diminta });
    await bukaHalaman(page);
    await expect(page.locator('input[type="date"]')).toHaveValue("2026-12-28");
    await page.getByRole("button", { name: "Hari sebelumnya" }).click();          // 27 Des: ada rekap
    await expect(page.locator('input[type="date"]')).toHaveValue("2026-12-27");
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
    await page.getByRole("button", { name: "Hari sebelumnya" }).click();          // 26 Des: tidak ada
    await expect(page.getByText("Tidak ada transaksi pembayaran online pada 26 Des 2026")).toBeVisible();
    expect(diminta.some((q) => q.tanggal === "2026-12-26")).toBe(true);
    await page.getByRole("button", { name: "Hari Ini" }).click();
    await expect(page.locator('input[type="date"]')).toHaveValue("2026-12-28");
    await expect(page.getByText("Booking #20")).toBeVisible();
    // riwayat dibatasi beberapa hari terakhir (bukan semua data)
    expect(diminta.some((q) => q.tanggal_mulai === "2026-12-22" && q.tanggal_selesai === "2026-12-28")).toBe(true);
  });

  test("Rincian: kolom lengkap, keterangan jelas, tab memfilter transaksi", async ({ page }) => {
    await pasangApi(page);
    await bukaHalaman(page);
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
    const baris = page.locator(".rf-rincian tbody tr").first();
    await expect(baris).toContainText("20:27");
    await expect(baris).toContainText("POS-20261227-0045");
    await expect(baris).toContainText("Pelanggan kasir");
    await expect(baris).toContainText("Dibuat oleh: kasir1");
    await expect(baris).toContainText("ORD-001");
    await expect(baris).toContainText("QRIS");
    await expect(page.locator(".rf-rincian tbody tr").nth(1)).toContainText("Booking #12");
    await expect(page.locator(".rf-rincian tbody tr").nth(1)).toContainText("Budi Santoso");
    await expect(page.locator(".rf-rincian tbody tr").nth(1)).toContainText("Jadwal: 29 Des 2026 11:00");
    await expect(page.getByText("Tidak ada pembayaran sampai batas waktu 15 menit.")).toBeVisible();
    // pembayaran berhasil: kolom Keterangan kosong
    await expect(page.locator(".rf-rincian tbody tr").first().locator("td").last()).toHaveText("");

    await page.locator(".rf-tab", { hasText: "Tidak Dibayar (1)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(1);
    await expect(page.locator(".rf-rincian tbody tr.rf-baris-merah")).toHaveCount(1);

    await page.locator(".rf-tab", { hasText: "Menunggu (1)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(1);
    await expect(page.locator(".rf-rincian tbody tr").first().locator("td").last()).toHaveText("");
    await page.locator(".rf-tab", { hasText: "Semua (3)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
  });

  test("Unduh Rekap menghasilkan file CSV hari yang dipilih", async ({ page }) => {
    await pasangApi(page);
    await bukaHalaman(page);
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
    const [unduhan] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Unduh Rekap" }).click(),
    ]);
    expect(unduhan.suggestedFilename()).toBe("rekap-payment-gateway-2026-12-27.csv");
  });

  test("Transaksi dibayar terlambat: kotak dan tab Perlu Tindakan muncul dengan penjelasan uang sudah masuk", async ({ page }) => {
    const ringkas = { ...DETAIL_TINDAKAN };
    delete ringkas.items;
    await pasangApi(page, { rekap: { [ringkas.tanggal]: { ringkas, detail: DETAIL_TINDAKAN } } });
    await bukaHalaman(page);
    await expect(page.locator(".rf-tile")).toHaveCount(6);
    await expect(page.locator(".rf-tile--merah .rf-tile-angka")).toHaveText("1");
    await expect(page.locator("table .rf-pill--merah").filter({ hasText: "Perlu Tindakan" })).toBeVisible();
    await expect(page.locator(".rf-tab", { hasText: "Perlu Tindakan (1)" })).toBeVisible();
    await expect(page.getByText("uang sudah masuk, tetapi booking sudah dibatalkan otomatis")).toBeVisible();
    await expect(page.locator(".rf-rincian tbody tr.rf-baris-tindakan")).toHaveCount(1);
    await expect(page.locator(".rf-rincian .rf-pill--merah").filter({ hasText: "Dibayar Terlambat" })).toBeVisible();
  });
});
