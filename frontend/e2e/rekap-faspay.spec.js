// e2e/rekap-faspay.spec.js — Halaman tenant "Rekap Payment Gateway"
// (sebelumnya "Settlement Faspay"): bahasa sehari-hari, dua kartu berdampingan
// (Riwayat Rekap Harian + Rincian Transaksi), kolom berukuran tetap, TANPA filter
// tanggal / kartu ringkasan / unduh / tombol submit (rekap dibuat otomatis sistem
// pukul 00.05 WIB). Respons API di-mock.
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
      keterangan_singkat: "Tidak ada pembayaran",
      status_transaksi_label: "Kedaluwarsa", status_transaksi_warna: "oranye" },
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
      keterangan_singkat: "Uang sudah masuk",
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
  test("Sidebar owner: Payment Gateway di MENU UTAMA tepat di bawah Input Data, Riwayat Transaksi sudah tidak ada", async ({ page }) => {
    await pasangApi(page);
    await login(page, "e2eowner", "e2eowner12345");
    await expect(page.locator(".sidebar")).toBeVisible();
    const menu = page.locator('.sidebar a[href="#/settlement-faspay"]');
    await expect(menu).toBeVisible();
    await expect(menu).toHaveAttribute("aria-label", "Payment Gateway");
    await expect(page.locator(".sidebar").getByText("Rekap Payment Gateway")).toHaveCount(0);   // nama lama sudah diganti
    // urutan: Input Data lalu Payment Gateway, masih dalam bagian MENU UTAMA (sebelum judul OPERASIONAL)
    const urutan = await page.locator(".sidebar .nav-bagian, .sidebar nav a").evaluateAll((els) =>
      els.map((e) => (e.classList.contains("nav-bagian") ? "#" + e.textContent.trim() : (e.getAttribute("aria-label") || e.textContent.trim()))));
    const iInput = urutan.findIndex((t) => t === "Input Data"), iPg = urutan.findIndex((t) => t === "Payment Gateway");
    const iOperasional = urutan.findIndex((t) => t === "#OPERASIONAL");
    expect(iPg).toBe(iInput + 1);
    expect(iPg).toBeLessThan(iOperasional);
    // menu utama: BUKAN anak di dalam submenu grup (Keuangan)
    await expect(page.locator('.sidebar .nav-submenu a[href="#/settlement-faspay"]')).toHaveCount(0);
    await expect(page.locator('.sidebar a[href="#/keuangan/riwayat-transaksi"]')).toHaveCount(0);
    await expect(page.locator(".sidebar").getByText("Riwayat Transaksi")).toHaveCount(0);
  });

  test("Hari ini kosong: otomatis memilih rekap terbaru, dua kartu berdampingan, tanpa filter tanggal/kartu ringkasan/unduh", async ({ page }) => {
    await pasangApi(page);
    await page.setViewportSize({ width: 1600, height: 900 });
    await bukaHalaman(page);
    await expect(page.locator(".rf-header h1")).toContainText("Payment Gateway");   // judul sama dengan menu lain (pageTitle)
    await expect(page.getByText("Rekap dibuat otomatis setiap hari pukul 00.05 WIB")).toHaveCount(0);   // lencana header dihapus
    // yang dihapus: pilih tanggal, Hari Ini, kartu ringkasan, Unduh Rekap
    await expect(page.locator('input[type="date"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hari Ini" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Unduh Rekap" })).toHaveCount(0);
    await expect(page.locator(".rf-tile")).toHaveCount(0);
    // kiri: Riwayat Rekap Harian, kanan: Rincian Transaksi tanggal terbaru -- berdampingan
    const kiri = page.locator(".rf-owner-kiri");
    const kanan = page.locator(".rf-owner-kanan");
    await expect(kiri).toContainText("Riwayat Rekap Harian");
    await expect(kanan).toContainText("Rincian Transaksi – 27 Des 2026");
    await expect(kanan.locator(".rf-lencana-aktif")).toHaveText(/Rekap Aktif/);
    const bk = await kiri.boundingBox();
    const bn = await kanan.boundingBox();
    expect(bn.x).toBeGreaterThan(bk.x + bk.width - 1);   // kanan di sebelah kanan kiri
    expect(Math.abs(bn.y - bk.y)).toBeLessThan(4);       // sejajar di baris yang sama
    // sama seperti POS: tetap KIRI-KANAN sampai layar 900px (laptop 1280/1440 dan tablet 1024)
    for (const lebar of [1440, 1280, 1024, 900]) {
      await page.setViewportSize({ width: lebar, height: 900 });
      await expect.poll(async () => {
        const k = await kiri.boundingBox();
        const n = await kanan.boundingBox();
        return n.x >= k.x + k.width - 1 && Math.abs(n.y - k.y) < 4;
      }, { message: `kiri-kanan di lebar ${lebar}` }).toBe(true);
    }
    // di bawah 900px (batas yang sama dengan POS): bertumpuk, rincian di bawah riwayat
    await page.setViewportSize({ width: 880, height: 900 });
    await expect.poll(async () => {
      const k = await kiri.boundingBox();
      const n = await kanan.boundingBox();
      return n.y - (k.y + k.height);
    }).toBeGreaterThanOrEqual(0);
    await page.setViewportSize({ width: 1600, height: 900 });
    // rincian tampil otomatis (tanpa klik), tab memuat jumlahnya
    await expect(kanan.locator("tbody tr")).toHaveCount(3);
    await expect(kanan.locator(".rf-tab", { hasText: "Semua (3)" })).toBeVisible();
    await expect(page.locator("button:has-text('Submit')")).toHaveCount(0);
    for (const istilah of ["Reconciled", "Final Mismatch", "pending_faspay", "Faspay"]) {
      await expect(page.getByText(istilah)).toHaveCount(0);
    }
  });

  test("Hari ini ada transaksi: dipilih otomatis dan masuk riwayat", async ({ page }) => {
    await pasangApi(page, { hariIni: HARI_INI_ADA });
    await bukaHalaman(page);
    await expect(page.locator(".rf-owner-kanan")).toContainText("Rincian Transaksi – 28 Des 2026");
    await expect(page.getByText("Booking #20")).toBeVisible();
    await expect(page.getByText("Rina")).toBeVisible();
    // baris hari ini ada di Riwayat Rekap Harian bersama rekap tersimpan, dan baris aktif ditandai
    await expect(page.locator(".rf-owner-kiri tbody tr")).toHaveCount(2);
    await expect(page.locator(".rf-owner-kiri tbody tr").first()).toContainText("28 Des 2026");
    await expect(page.locator("tr.rf-baris-aktif")).toHaveCount(1);
  });

  test("Klik baris tanggal memindah rincian; riwayat dibatasi beberapa hari terakhir", async ({ page }) => {
    const diminta = [];
    await pasangApi(page, { hariIni: HARI_INI_ADA, diminta });
    await bukaHalaman(page);
    await expect(page.locator(".rf-owner-kanan")).toContainText("28 Des 2026");
    await page.locator(".rf-owner-kiri tbody tr", { hasText: "27 Des 2026" }).click();
    await expect(page.locator(".rf-owner-kanan")).toContainText("Rincian Transaksi – 27 Des 2026");
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
    await page.locator(".rf-owner-kiri tbody tr", { hasText: "28 Des 2026" }).click();
    await expect(page.getByText("Booking #20")).toBeVisible();
    expect(diminta.some((q) => q.tanggal_mulai === "2026-12-22" && q.tanggal_selesai === "2026-12-28")).toBe(true);
  });

  test("Klik tanggal lain: kartu rincian langsung loading (bukan tanggal lama), lalu terisi tanggal baru", async ({ page }) => {
    await pasangApi(page, { hariIni: HARI_INI_ADA });
    // perlambat respons detail 27 Des supaya keadaan loading terlihat (didaftarkan SETELAH pasangApi: menang)
    await page.route("**/api/settlement-faspay/7", async (r) => {
      await new Promise((selesai) => setTimeout(selesai, 1500));
      await r.fulfill(json(DETAIL));
    });
    await bukaHalaman(page);
    await expect(page.locator(".rf-owner-kanan")).toContainText("Rincian Transaksi – 28 Des 2026");
    await page.locator(".rf-owner-kiri tbody tr", { hasText: "27 Des 2026" }).click();
    // langsung: baris aktif pindah dan kartu rincian loading, TIDAK lagi menampilkan 28 Des
    await expect(page.locator(".rf-owner-kiri tr.rf-baris-aktif")).toContainText("27 Des 2026");
    await expect(page.locator(".rf-owner-kanan .content-spinner-wrap")).toBeVisible();
    await expect(page.locator(".rf-owner-kanan")).not.toContainText("28 Des 2026");
    // selesai dimuat: rincian tanggal baru
    await expect(page.locator(".rf-owner-kanan")).toContainText("Rincian Transaksi – 27 Des 2026", { timeout: 8000 });
    await expect(page.locator(".rf-owner-kanan .content-spinner-wrap")).toHaveCount(0);
  });

  test("Kartu riwayat: kolom Tanggal, Transaksi, Total Nominal, Status Rekap + panah; rincian status di pil atas tabel rincian", async ({ page }) => {
    await pasangApi(page);
    await page.setViewportSize({ width: 1600, height: 900 });
    await bukaHalaman(page);
    await expect(page.locator(".rf-owner-kiri thead th")).toHaveText(["Tanggal", "Transaksi", "Total Nominal", "Status Rekap", ""]);
    await expect(page.locator(".rf-owner-kiri .rf-info-ikon")).toHaveCount(1);          // ikon info di kepala Status Rekap
    await expect(page.locator(".rf-owner-kiri button")).toHaveCount(0);                  // tombol mata/Lihat Detail dihapus
    await expect(page.locator(".rf-owner-kiri tbody tr").first().locator(".rf-chevron svg")).toHaveCount(1);   // panah ">"
    const sel = page.locator(".rf-owner-kiri tbody tr").first().locator("td");
    await expect(sel.nth(0)).toHaveText("27 Des 2026");
    await expect(sel.nth(1)).toHaveText("3");
    await expect(sel.nth(2)).toContainText("400.000");
    await expect(sel.nth(3)).toContainText("Sedang Diperiksa");
    await expect(sel.nth(3).locator(".rf-pill--kuning")).toHaveCount(1);
    // rincian status ada di pil di atas tabel rincian (jumlah per kelompok)
    await expect(page.locator(".rf-owner-kanan .rf-tab", { hasText: "Berhasil (1)" })).toBeVisible();
    await expect(page.locator(".rf-owner-kanan .rf-tab", { hasText: "Menunggu (1)" })).toBeVisible();
    await expect(page.locator(".rf-owner-kanan .rf-tab", { hasText: "Tidak Dibayar (0)" })).toBeVisible();
    await expect(page.locator(".rf-owner-kanan .rf-tab", { hasText: "Kedaluwarsa (1)" })).toBeVisible();   // status EXPIRED punya pil sendiri
    // pil filter berikon berwarna; kepala kartu berpita ungu
    await expect(page.locator(".rf-owner-kanan .rf-tab .rf-tab-ikon")).toHaveCount(4);
    await expect(page.locator(".rf-owner-kanan .rf-tab-ikon--berhasil svg")).toHaveCount(1);
    await expect(page.locator(".rf-owner-kiri .rf-judul-kartu")).toHaveCSS("border-top-left-radius", "16px");
    // label "Rekap Aktif" tetap ada
    await expect(page.locator(".rf-owner-kanan .rf-lencana-aktif")).toHaveText(/Rekap Aktif/);
    // baris bisa dipilih lewat keyboard
    const baris = page.locator(".rf-owner-kiri tbody tr").first();
    await expect(baris).toHaveAttribute("tabindex", "0");
    await expect(baris).toHaveCSS("cursor", "pointer");
  });

  test("Status Rekap: 4 keadaan berwarna + keterangan arti status di bawah tabel", async ({ page }) => {
    const mk = (id, tanggal, status) => ({ ...RINGKAS, id, tanggal, status_tampil: status });
    const rekap = {
      "2026-12-27": { ringkas: mk(7, "2026-12-27", "sesuai"), detail: DETAIL },
      "2026-12-26": { ringkas: mk(6, "2026-12-26", "menunggu_pemeriksaan"), detail: DETAIL },
      "2026-12-25": { ringkas: mk(5, "2026-12-25", "perlu_tindakan"), detail: DETAIL },
    };
    const hariIni = { ...HARI_INI_KOSONG, jumlah_transaksi: 2, total_nominal: 250000 };
    await pasangApi(page, { hariIni, rekap });
    await page.setViewportSize({ width: 1600, height: 900 });
    await bukaHalaman(page);
    const baris = page.locator(".rf-owner-kiri tbody tr");
    await expect(baris.nth(0).locator("td").nth(3)).toContainText("Transaksi Berjalan");
    await expect(baris.nth(0).locator(".rf-pill--ungu")).toHaveCount(1);
    await expect(baris.nth(1).locator("td").nth(3)).toContainText("Selesai");
    await expect(baris.nth(1).locator(".rf-pill--hijau")).toHaveCount(1);
    await expect(baris.nth(2).locator("td").nth(3)).toContainText("Sedang Diperiksa");
    await expect(baris.nth(2).locator(".rf-pill--kuning")).toHaveCount(1);
    await expect(baris.nth(3).locator("td").nth(3)).toContainText("Perlu Tindakan");
    await expect(baris.nth(3).locator(".rf-pill--merah")).toHaveCount(1);
    const ket = page.locator(".rf-owner-kiri .rf-legenda-baris");
    await expect(ket).toHaveCount(4);
    await expect(ket.nth(0)).toContainText("Transaksi Berjalan: transaksi hari ini, belum direkap.");
    await expect(ket.nth(1)).toContainText("Selesai: rekap sudah dibuat dan diperiksa.");
    await expect(ket.nth(2)).toContainText("Sedang Diperiksa: proses pemeriksaan ke Payment Gateway.");
    await expect(ket.nth(3)).toContainText("Perlu Tindakan: ada transaksi yang perlu ditangani.");
    await expect(page.locator(".rf-owner-kiri")).not.toContainText("Faspay");
  });

  test("Rincian Transaksi: transaksi terbaru di baris paling atas (walau data datang urut terlama dulu)", async ({ page }) => {
    const terbalik = JSON.parse(JSON.stringify(DETAIL));
    terbalik.items = [...terbalik.items].sort((a, b) => a.waktu_wib.localeCompare(b.waktu_wib));   // 09:10, 14:05, 20:27
    await pasangApi(page, { rekap: { [RINGKAS.tanggal]: { ringkas: RINGKAS, detail: terbalik } } });
    await page.setViewportSize({ width: 1280, height: 900 });
    await bukaHalaman(page);
    const waktu = page.locator(".rf-rincian tbody tr td:first-child");
    await expect(waktu).toHaveCount(3);
    await expect(waktu.nth(0)).toContainText("20:27");   // terbaru
    await expect(waktu.nth(1)).toContainText("14:05");
    await expect(waktu.nth(2)).toContainText("09:10");   // terlama
  });

  test("Kolom berukuran tetap: teks panjang dipotong dan lebar kolom tidak berubah antar tab", async ({ page }) => {
    const panjang = JSON.parse(JSON.stringify(DETAIL));
    panjang.items[1].customer = "Nama Pelanggan Yang Sangat Panjang Sekali Sampai Tidak Muat Di Kolomnya";
    await pasangApi(page, { rekap: { [RINGKAS.tanggal]: { ringkas: RINGKAS, detail: panjang } } });
    await page.setViewportSize({ width: 1280, height: 900 });
    await bukaHalaman(page);
    const sel = page.locator(".rf-rincian tbody tr").nth(1).locator("td").nth(1).locator(".rf-trunc");
    await expect(sel).toHaveText(/Sangat Panjang/);
    expect(await sel.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);   // terpotong, tidak membesarkan kolom
    expect(await sel.evaluate((e) => getComputedStyle(e).textOverflow)).toBe("ellipsis");
    await expect(sel).toHaveAttribute("title", /Nama Pelanggan Yang Sangat Panjang/);
    const lebarKolom = await page.locator(".rf-tbl-rincian th").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
    await page.locator(".rf-tab", { hasText: "Berhasil (1)" }).click();            // ganti isi tabel: lebar kolom tidak berubah
    const lebarSetelah = await page.locator(".rf-tbl-rincian th").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
    expect(lebarSetelah).toEqual(lebarKolom);
  });

  test("Rincian: kolom tetap, keterangan jelas, tab memfilter transaksi", async ({ page }) => {
    await pasangApi(page);
    await bukaHalaman(page);
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
    await expect(page.locator(".rf-rincian thead th")).toHaveText(["Waktu", "Pelanggan", "No. Transaksi", "Nominal", "Status", "Keterangan"]);   // kolom Metode disembunyikan
    const baris = page.locator(".rf-rincian tbody tr").first();
    await expect(baris).toContainText("20:27");
    await expect(baris).toContainText("POS-20261227-0045");
    await expect(baris).toContainText("Pelanggan kasir");
    await expect(baris).not.toContainText("QRIS");   // kolom Metode disembunyikan
    await expect(baris).toContainText("Berhasil");
    await expect(page.locator(".rf-rincian tbody tr").nth(1)).toContainText("Booking #12");
    await expect(page.locator(".rf-rincian tbody tr").nth(1)).toContainText("Budi Santoso");
    const ketPendek = page.locator(".rf-rincian tbody tr").nth(2).locator("td").last();
    await expect(ketPendek).toHaveText("Tidak ada pembayaran");                       // singkat, tidak dijabarkan
    await expect(ketPendek.locator(".rf-trunc2")).toHaveAttribute("title", /batas waktu 15 menit/);   // penjelasan lengkap di tooltip
    // pembayaran berhasil: kolom Keterangan hanya tanda "–"
    await expect(page.locator(".rf-rincian tbody tr").first().locator("td").last()).toHaveText("–");

    await page.locator(".rf-tab", { hasText: "Kedaluwarsa (1)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(1);

    await page.locator(".rf-tab", { hasText: "Menunggu (1)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(1);
    await expect(page.locator(".rf-rincian tbody tr").first().locator("td").last()).toHaveText("–");
    await page.locator(".rf-tab", { hasText: "Semua (3)" }).click();
    await expect(page.locator(".rf-rincian tbody tr")).toHaveCount(3);
  });

  test("Transaksi dibayar terlambat: kotak dan tab Perlu Tindakan muncul dengan penjelasan uang sudah masuk", async ({ page }) => {
    const ringkas = { ...DETAIL_TINDAKAN };
    delete ringkas.items;
    await pasangApi(page, { rekap: { [ringkas.tanggal]: { ringkas, detail: DETAIL_TINDAKAN } } });
    await bukaHalaman(page);
    await expect(page.locator(".rf-tab", { hasText: "Perlu Tindakan (1)" })).toBeVisible();
    await expect(page.locator(".rf-rincian tbody tr")).toContainText("Uang sudah masuk");
    await expect(page.locator(".rf-rincian tbody tr.rf-baris-tindakan")).toHaveCount(1);
    const pilTerlambat = page.locator(".rf-rincian .rf-pill--merah").filter({ hasText: "Terlambat" });
    await expect(pilTerlambat).toBeVisible();
    await expect(pilTerlambat).toHaveAttribute("title", "Dibayar Terlambat");   // label lengkap di tooltip
  });
});
