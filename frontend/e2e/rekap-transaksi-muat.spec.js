// e2e/rekap-transaksi-muat.spec.js — Rekap: (1) tanggal default H-1 (kecuali data hari ini sudah ada), (2) pemuatan tab
// Transaksi. (Tab Bulanan/Pengeluaran sudah DIHAPUS dari Rekap -- tes pindah-tab/loading-antar-tab ikut dihapus.)
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const LOCAL = (u) => u.replace("https://api.rivoirsett.com", "http://127.0.0.1:8031");
const CORS = { "access-control-allow-origin": "*" };
const dua = (n) => String(n).padStart(2, "0");

async function masuk(page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(1200);
}
async function infoTanggal(page) {
  return page.evaluate(() => {
    const hariIni = MugenUI.isoHariIniWib();
    const [y, m, d] = hariIni.split("-").map(Number);
    const k = new Date(Date.UTC(y, m - 1, d - 1));
    const kemarin = `${k.getUTCFullYear()}-${String(k.getUTCMonth() + 1).padStart(2, "0")}-${String(k.getUTCDate()).padStart(2, "0")}`;
    return { hariIni, kemarin, hariKe: d, kemarinSebulan: kemarin.slice(0, 7) === hariIni.slice(0, 7), kemarinHariKe: k.getUTCDate() };
  });
}
const barisUji = (tanggal) => ({
  id: 7001, tanggal, barber_id: 1, nama_barber: "E2E Barber", tipe: "transaksi", daftar_service: "Dry Cut x1", jumlah_service: 1,
  uang_harian: 0, tips: 0, pendapatan: 50000, keterangan: "",
});
const labelHalaman = (page) => page.locator(".rekap-slide-nav").first();
const nomorAktif = (page) => page.locator(".rekap-page-num.active").first();

test.describe("Rekap Transaksi", () => {
  test("default tanggal = kemarin (H-1) saat belum ada data hari ini", async ({ page }) => {
    await masuk(page);
    const tHariIni = await infoTanggal(page);
    // Deterministik: spec lain di suite yang sama bisa sudah membuat transaksi HARI INI di database E2E -- buang baris hari
    // ini dari respons supaya keadaan "belum ada data hari ini" benar-benar terpenuhi.
    await page.route(/\/api\/rekap\/transaksi\?/, async (route) => {
      const url = route.request().url();
      const asli = await route.fetch({ url: LOCAL(url) });
      const data = await asli.json();
      const bersih = Array.isArray(data) ? data.filter((r) => r.tanggal !== tHariIni.hariIni) : data;
      await route.fulfill({ response: asli, json: bersih, headers: { ...asli.headers(), ...CORS } });
    });
    await page.evaluate(() => { location.hash = "#/rekap"; });
    const t = await infoTanggal(page);
    await expect(nomorAktif(page)).toBeVisible({ timeout: 15000 });
    const harapan = t.kemarinSebulan ? t.kemarinHariKe : t.hariKe;      // tanggal 1: kemarin di bulan lain -> pakai hari ini
    await expect(nomorAktif(page)).toHaveText(String(harapan));
  });

  test("default tanggal = hari ini kalau data hari ini sudah ada di Rekap (sudah diupload)", async ({ page }) => {
    await masuk(page);
    const t = await infoTanggal(page);
    await page.route(/\/api\/rekap\/transaksi\?/, async (route) => {
      const url = route.request().url();
      const asli = await route.fetch({ url: LOCAL(url) });
      const data = await asli.json();
      const q = new URL(url).searchParams;
      // hanya permintaan satu-bulan-penuh dan probe hari ini yang memuat baris hari ini
      if (!q.get("tanggal") || q.get("tanggal") === t.hariIni) data.push(barisUji(t.hariIni));
      await route.fulfill({ response: asli, json: data, headers: { ...asli.headers(), ...CORS } });
    });
    await page.evaluate(() => { location.hash = "#/rekap"; });
    await expect(nomorAktif(page)).toBeVisible({ timeout: 15000 });
    await expect(nomorAktif(page)).toHaveText(String(t.hariKe));
  });
});
