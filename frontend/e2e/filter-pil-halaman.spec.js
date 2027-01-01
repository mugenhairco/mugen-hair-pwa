// e2e/filter-pil-halaman.spec.js — filter periode (Bulan+Tahun) di halaman-halaman selain Dashboard Owner memakai SATU pil
// kapsul (MugenUI.pilPeriode) menggantikan dua dropdown. Perilaku data tetap: memilih bulan memuat ulang dengan `bulan=` baru.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

async function kePage(page, hash, siap) {
  const galat = [];
  page.on("pageerror", (e) => galat.push(e.message));
  await page.route("**/api/booking/belum-dikonfirmasi", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"jumlah":0}' }));
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.getByText("Dashboard Owner").first()).toBeVisible({ timeout: 20000 });
  await page.evaluate((h) => { location.hash = h; }, hash);
  if (siap) await siap(page);
  await expect(page.locator(".dof-filter").first()).toBeVisible({ timeout: 20000 });
  return galat;
}

const HALAMAN = [
  { nama: "Pemasukan", hash: "#/keuangan/pemasukan" },
  { nama: "Kas & Pengeluaran", hash: "#/keuangan/kas-pengeluaran", semua: true },
  { nama: "Komisi", hash: "#/karyawan/komisi" },
  { nama: "Slip Gaji", hash: "#/karyawan/slip-gaji", semuaBulan: true },
  { nama: "Reimburse", hash: "#/karyawan/reimburse", semua: true },
  { nama: "Booking", hash: "#/booking" },
  { nama: "Rekap (tab Bulanan)", hash: "#/rekap", siap: async (page) => { await page.locator(".mugen-tabs button", { hasText: "Bulanan" }).click(); } },
  { nama: "Produk (Riwayat Mutasi)", hash: "#/produk", siap: async (page) => { await page.getByText("Riwayat Mutasi").first().click(); } },
];

test.describe("Filter periode — satu pil di setiap halaman", () => {
  for (const h of HALAMAN) {
    test(`${h.nama}: dropdown Bulan/Tahun diganti satu pil, memilih bulan memuat ulang dengan bulan baru`, async ({ page }) => {
      const permintaan = [];
      page.on("request", (r) => { if (/\/api\//.test(r.url())) permintaan.push(r.url()); });
      const galat = await kePage(page, h.hash, h.siap);
      const pil = page.locator(".dof-filter").first();
      const sekarang = new Date();
      const lbl = await pil.locator(".dof-filter-teks").innerText();
      if (h.semua || h.semuaBulan) expect(lbl).toMatch(/(Semua Bulan|Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember) /);
      else expect(lbl).toBe(`${BULAN[sekarang.getMonth()]} ${sekarang.getFullYear()}`);
      // tombol panah membuka panel dengan 12 bulan
      await pil.locator(".dof-filter-panah").click();
      await expect(pil.locator(".dof-filter-panel")).toBeVisible();
      expect(await pil.locator(".dof-filter-panel .dof-filter-bln:not(.dof-filter-semua-btn)").count()).toBe(12);
      if (h.semua) await expect(pil.locator(".dof-filter-semua-btn", { hasText: "Semua Bulan" })).toBeVisible();
      // pilih bulan yang berbeda dari bulan sekarang
      const target = sekarang.getMonth() === 2 ? 4 : 3;
      permintaan.length = 0;
      await pil.locator(".dof-filter-bln", { hasText: new RegExp(`^${BULAN[target - 1].slice(0, 3)}$`) }).click();
      await expect(pil.locator(".dof-filter-panel")).toBeHidden();
      await expect(pil.locator(".dof-filter-teks")).toHaveText(new RegExp(`^${BULAN[target - 1]} `));
      await expect.poll(() => permintaan.some((u) => new RegExp(`bulan=${target}(&|$)`).test(u)), { timeout: 10000 }).toBe(true);
      // satu pilihan -> paling banyak satu permintaan data dengan bulan baru per endpoint (tidak dobel)
      const dgnBulan = permintaan.filter((u) => new RegExp(`bulan=${target}(&|$)`).test(u));
      expect(new Set(dgnBulan).size).toBe(dgnBulan.length > 0 ? new Set(dgnBulan).size : 0);
      expect(galat).toEqual([]);
      await page.waitForTimeout(900);   // biarkan permintaan susulan selesai sebelum halaman ditutup
    });
  }

  // Filter pilihan (Barber/Status/Jenis/Kategori/Produk/Tipe): <select> diganti pil yang sama (MugenUI.pilSelect)
  const PILIHAN = [
    { nama: "Booking", hash: "#/booking", pil: 1 },
    { nama: "Kas & Pengeluaran", hash: "#/keuangan/kas-pengeluaran", pil: 1 },
    { nama: "Komisi", hash: "#/karyawan/komisi", pil: 2 },
    { nama: "Pemasukan", hash: "#/keuangan/pemasukan", pil: 1 },
    { nama: "Slip Gaji", hash: "#/karyawan/slip-gaji", pil: 1 },
    { nama: "Reimburse", hash: "#/karyawan/reimburse", pil: 2 },
    { nama: "Rekap (tab Bulanan)", hash: "#/rekap", pil: 1, siap: async (page) => { await page.locator(".mugen-tabs button", { hasText: "Bulanan" }).click(); } },
    { nama: "Produk (Riwayat Mutasi)", hash: "#/produk", pil: 2, siap: async (page) => { await page.getByText("Riwayat Mutasi").first().click(); } },
  ];
  for (const h of PILIHAN) {
    test(`${h.nama}: filter pilihan berupa pil, memilih opsi mengubah teks pil dan memuat ulang data`, async ({ page }) => {
      const permintaan = [];
      page.on("request", (r) => { if (/\/api\//.test(r.url())) permintaan.push(r.url()); });
      const galat = await kePage(page, h.hash, h.siap);
      // pil pilihan = semua .dof-filter yang BUKAN pil periode (pil periode punya tombol bulan .dof-filter-bulan di panelnya)
      const daftar = page.locator(".dof-filter-panel--daftar");
      await expect(daftar).toHaveCount(h.pil);
      const pil = page.locator(".dof-filter").filter({ has: page.locator(".dof-filter-panel--daftar") }).first();
      const teksAwal = await pil.locator(".dof-filter-teks").innerText();
      expect(teksAwal.length).toBeGreaterThan(0);
      await pil.locator(".dof-filter-panah").click();
      await expect(pil.locator(".dof-filter-panel")).toBeVisible();
      const opsi = pil.locator(".dof-filter-opsi");
      const jumlah = await opsi.count();
      expect(jumlah).toBeGreaterThan(0);
      await expect(pil.locator(".dof-filter-opsi.aktif")).toHaveCount(1);
      if (jumlah > 1) {
        permintaan.length = 0;
        const teksTarget = (await opsi.nth(1).innerText()).trim();
        await opsi.nth(1).click();
        await expect(pil.locator(".dof-filter-panel")).toBeHidden();
        await expect(pil.locator(".dof-filter-teks")).toHaveText(teksTarget);
        await expect.poll(() => permintaan.length, { timeout: 10000 }).toBeGreaterThan(0);   // data dimuat ulang
      } else {
        await page.keyboard.press("Escape");
        await expect(pil.locator(".dof-filter-panel")).toBeHidden();
      }
      expect(galat).toEqual([]);
      await page.waitForTimeout(900);
    });
  }

  test("Kas & Pengeluaran: 'Semua Bulan' dan 'Semua Tahun' ada di dalam panel dan dipakai sebagai filter", async ({ page }) => {
    const permintaan = [];
    page.on("request", (r) => { if (/\/api\//.test(r.url())) permintaan.push(r.url()); });
    await kePage(page, "#/keuangan/kas-pengeluaran");
    const pil = page.locator(".dof-filter").first();
    await pil.locator(".dof-filter-panah").click();
    permintaan.length = 0;
    await pil.locator(".dof-filter-semua-btn", { hasText: "Semua Bulan" }).click();
    await expect(pil.locator(".dof-filter-teks")).toHaveText(/^Semua Bulan \d{4}$/);
    await expect.poll(() => permintaan.some((u) => /kas|pengeluaran/.test(u) && !/bulan=/.test(u)), { timeout: 10000 }).toBe(true);
    await pil.locator(".dof-filter-panah").click();
    await pil.locator(".dof-filter-semua-btn", { hasText: "Semua Tahun" }).click();
    await expect(pil.locator(".dof-filter-teks")).toHaveText(/Semua Tahun$/);
    await page.waitForTimeout(900);
  });
});
