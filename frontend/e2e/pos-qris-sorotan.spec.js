// e2e/pos-qris-sorotan.spec.js — Layar QRIS gateway di POS: tulisan QRIS + nama toko + penanda memuat tampil
// selama kode QR dibuat; setelah kode QR tampil, layar belakang redup dan blok QR membesar 1/4.
// Respons API Payment Gateway di-mock (tanpa jaringan ke Faspay).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

// service worker aplikasi diblokir supaya permintaan gambar QR palsu bisa dicegat dan ditunda oleh tes
test.use({ serviceWorkers: "block" });

const LOCAL = (u) => u.replace("https://api.rivoirsett.com", "http://127.0.0.1:8031");
const CORS = { "access-control-allow-origin": "*" };

// Gambar QR contoh: 33 x 33 modul dengan pola penanda sudut 7x7 dan margin putih bawaan 4 modul (1 modul = 10px).
function urlQrContoh() {
  const N = 33, M = 4, T = N + 2 * M;
  const penanda = (x, y) => (x < 7 && y < 7) || (x >= N - 7 && y < 7) || (x < 7 && y >= N - 7);
  const nyala = (x, y) => {
    if (penanda(x, y)) {
      const lx = x >= N - 7 ? x - (N - 7) : x, ly = y >= N - 7 ? y - (N - 7) : y;
      return lx === 0 || ly === 0 || lx === 6 || ly === 6 || (lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4);
    }
    return ((x * 7 + y * 13 + x * y) % 5) < 2;
  };
  let rects = "";
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (nyala(x, y)) rects += `<rect x='${x + M}' y='${y + M}' width='1' height='1'/>`;
  return "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${T} ${T}' width='${T * 10}' height='${T * 10}' shape-rendering='crispEdges'><rect width='${T}' height='${T}' fill='#fff'/>${rects}</svg>`);
}

async function siapkan(page, { jedaMs = 0, gagal = false, jedaGambarMs = 0, kanvasTercemar = false } = {}) {
  await page.setViewportSize({ width: 1280, height: 900 });
  if (kanvasTercemar) {
    // meniru gambar dari server tanpa izin CORS: membaca piksel kanvas melempar SecurityError
    await page.addInitScript(() => { CanvasRenderingContext2D.prototype.getImageData = function () { throw new DOMException("Canvas tercemar", "SecurityError"); }; });
  }
  await login(page, "e2eowner", "e2eowner12345");
  await page.route("**/api/pos/pengaturan", async (route) => {
    const resp = await route.fetch({ url: LOCAL(route.request().url()) });
    const j = await resp.json();
    j.metode_aktif = Array.from(new Set([...(j.metode_aktif || []), "gateway"]));
    j.snap_channel_aktif = ["qris"];
    await route.fulfill({ response: resp, json: j });
  });
  await page.route("**/api/pos/transaksi", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    if (jedaMs) await new Promise((r) => setTimeout(r, jedaMs));
    if (gagal) {
      await route.fulfill({ status: 422, contentType: "application/json", headers: CORS, body: JSON.stringify({ detail: "Gagal membuat QRIS uji." }) });
      return;
    }
    await route.fulfill({
      status: 200, contentType: "application/json", headers: CORS,
      body: JSON.stringify({ id: 9001, status: "menunggu", metode_pembayaran: "gateway", channel: "qris", total_harga: 25000,
        created_at: new Date().toISOString().slice(0, 19), qr_url: jedaGambarMs ? "https://qr-uji.test/kode.svg" : urlQrContoh(), payment_reference: "POS-1-9001-abc" }),
    });
  });
  if (jedaGambarMs) {
    // gambar kode QR dari penyedia datang terlambat (setelah respons pembuatan transaksi)
    await page.route("https://qr-uji.test/kode.svg", async (route) => {
      await new Promise((r) => setTimeout(r, jedaGambarMs));
      const svg = decodeURIComponent(urlQrContoh().split(",")[1]);
      await route.fulfill({ status: 200, contentType: "image/svg+xml", headers: CORS, body: svg });
    });
  }
  await page.route("**/api/pos/transaksi/9001/status", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ status: "PENDING" }) }));
  await page.locator(".nav-item:has-text('Point of Sale'), a:has-text('Point of Sale')").first().click();
  await page.waitForTimeout(1200);
  await page.locator(".mugen-dropdown").first().click();
  await page.locator(".mugen-dropdown-option, .mugen-dropdown li, [role=option]").first().click();
  await page.getByText("Beard Trim", { exact: true }).first().click();
  await page.getByRole("button", { name: /Tambah ke Keranjang/ }).click();
  await page.getByRole("button", { name: /Lanjut ke Pembayaran/ }).click();
  await page.locator(".pos-metode-kartu").nth(1).click();
}

test.describe("POS: layar QRIS gateway (memuat + sorotan)", () => {
  test("QRIS + QR muncul serentak setelah QR terbit; selama menunggu hanya loading aplikasi; lalu layar meredup dan blok membesar 1/4", async ({ page }) => {
    await siapkan(page, { jedaMs: 1500, jedaGambarMs: 1500 });
    // catat saat blok QRIS dibuka (serentak) dan apakah gambar QR saat itu sudah termuat
    await page.evaluate(() => {
      window.__buka = null;
      new MutationObserver(() => {
        const g = document.querySelector(".pos-qris-gateway");
        if (g && !g.classList.contains("pos-qris-tunggu") && !window.__buka) {
          const i = g.querySelector("img");
          window.__buka = { ada: !!i, siap: !!(i && i.complete && i.naturalWidth > 0) };
        }
      }).observe(document.body, { subtree: true, attributes: true, childList: true });
    });
    await page.getByRole("button", { name: /Buat Pembayaran/ }).click();

    // 1) selama transaksi dibuat: hanya loading standar aplikasi; logo QRIS BELUM tampil
    const cincin = page.locator(".pos-qris-tunggu-cincin.mugen-loading-ring--titik");
    await expect(cincin).toBeVisible();
    const opasitas = (sel) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).opacity);
    expect(await opasitas(".pos-qris-blok")).toBe("0");
    await expect(page.locator(".pos-qris-gateway.pos-qris-tunggu")).toHaveCount(1);
    await expect(page.locator(".pos-sorot")).toHaveCount(0);
    const tinggiBlok = () => page.locator(".pos-qris-gateway").evaluate((e) => Math.round(e.getBoundingClientRect().height));
    const tinggiMemuat = await tinggiBlok();
    const lebarQrAwal = await page.locator(".pos-qris-gateway-qr").first().evaluate((e) => e.getBoundingClientRect().width);
    const tinggiLogoAwal = await page.locator(".pos-qris-logo svg").first().evaluate((e) => e.getBoundingClientRect().height);

    // 2) transaksi terbit tetapi gambar QR belum termuat: masih hanya loading, tulisan QRIS tetap tersembunyi
    await expect(page.locator(".pos-qris-gateway-qr img")).toHaveCount(1, { timeout: 10000 });
    await page.waitForTimeout(400);
    expect(await tinggiBlok()).toBe(tinggiMemuat);                                            // kartu tidak menyusut/melompat
    await expect(page.locator(".pos-qris-gateway.pos-qris-tunggu")).toHaveCount(1);
    expect(await opasitas(".pos-qris-blok")).toBe("0");
    await expect(cincin).toBeVisible();

    // 3) gambar QR termuat: logo QRIS dan kode QR muncul SERENTAK, penanda memuat hilang
    await expect(page.locator(".pos-qris-gateway.pos-qris-tunggu")).toHaveCount(0, { timeout: 10000 });
    await expect(page.locator(".pos-qris-tunggu-cincin")).toHaveCount(0);
    // kode QR diperbesar hingga hampir memenuhi kotaknya: margin bawaan 4 modul dipotong, tersisa 1 modul
    const potong = await page.locator(".pos-qris-gateway-qr img").first().evaluate((e) => ({
      lebar: parseFloat(e.style.width), kiri: parseFloat(e.style.marginLeft), atas: parseFloat(e.style.marginTop),
      kotak: e.parentElement.classList.contains("pos-qris-rapat"),
    }));
    expect(potong.kotak).toBe(true);
    expect(Math.abs(potong.lebar - (41 / 35) * 100)).toBeLessThan(0.8);                       // gambar 41 modul = 117% lebar kotak 35 modul
    expect(Math.abs(potong.kiri + (3 / 35) * 100)).toBeLessThan(0.8);
    expect(Math.abs(potong.atas + (3 / 35) * 100)).toBeLessThan(0.8);
    const buka = await page.evaluate(() => window.__buka);
    // bingkai putih mengecil (tersisa jarak satu modul), kode QR dan logo TETAP berukuran semula
    const akhir = await page.locator(".pos-qris-gateway-qr").first().evaluate((e) => {
      const i = e.querySelector("img").getBoundingClientRect(), l = document.querySelector(".pos-qris-logo svg").getBoundingClientRect();
      return { kotak: e.getBoundingClientRect().width, gambar: i.width, logo: l.height };
    });
    expect(Math.abs(akhir.gambar - lebarQrAwal)).toBeLessThan(1.5);                          // ukuran QR sama seperti sebelum diperbesar
    expect(Math.abs(akhir.kotak - lebarQrAwal * (35 / 41))).toBeLessThan(1.5);               // kotak putih = kode + 1 modul tiap sisi
    expect(Math.abs(akhir.logo - tinggiLogoAwal)).toBeLessThan(1.5);                         // logo tidak ikut mengecil
    expect(await tinggiBlok()).toBeLessThan(tinggiMemuat);
    expect(buka).toEqual({ ada: true, siap: true });                                          // saat dibuka, gambar QR sudah termuat
    await expect(page.locator(".pos-qris-logo svg").first()).toBeVisible();
    await expect(page.locator(".pos-qris-gateway .pos-qris-merchant")).toHaveCount(0);        // nama toko tidak ditampilkan
    const panel = page.locator(".pos-sorot-panel");
    await expect(panel).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(800);   // gerakan membesar selesai
    const skala = await panel.evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);
    expect(skala).toBeGreaterThan(1.2);
    expect(skala).toBeLessThan(1.27);                                                         // membesar 1/4
    expect(await page.locator(".pos-sorot").evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
    const lapis = await page.locator(".pos-sorot").boundingBox();
    expect(lapis.width).toBeGreaterThanOrEqual(1279);                                          // menutup seluruh layar
    // isi sorotan tetap lengkap dan terang: logo dan kode QR
    await expect(panel.locator(".pos-qris-logo svg")).toBeVisible();
    await expect(panel.locator("img")).toBeVisible();
    await expect(panel.locator(".pos-qris-merchant")).toHaveCount(0);

    // 3) mengetuk area gelap TIDAK menutup; hanya kartu putih QRIS yang menutup
    await page.locator(".pos-sorot").click({ position: { x: 20, y: 20 } });
    await page.waitForTimeout(500);
    await expect(page.locator(".pos-sorot-panel")).toHaveCount(1);
    await expect(page.locator(".pos-sorot")).toHaveCount(1);
    const asal = await page.locator(".pos-qris-blok").first().boundingBox();                 // posisi kartu asli (tersembunyi selama sorotan)
    await panel.click();
    // menutup mulus: layar kembali terang dan kartu mengecil bertahap (bukan hilang mendadak)
    await page.waitForTimeout(120);
    const tengah = await page.locator(".pos-sorot-panel").evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a).catch(() => null);
    expect(tengah).not.toBeNull();
    expect(tengah).toBeLessThan(1.25);
    expect(tengah).toBeGreaterThan(1);                                                         // masih dalam perjalanan
    await expect(page.locator(".pos-sorot")).toHaveCount(0, { timeout: 3000 });
    await expect(page.locator(".pos-sorot-panel")).toHaveCount(0);
    // kartu asli kembali terlihat di tempat semula, tombol Cek Status bisa dipakai
    const blok = page.locator(".pos-qris-blok");
    await expect(blok).toBeVisible();
    const kembali = await blok.boundingBox();
    expect(Math.abs((kembali.x + kembali.width / 2) - (asal.x + asal.width / 2))).toBeLessThan(2);
    expect(Math.abs((kembali.y + kembali.height / 2) - (asal.y + asal.height / 2))).toBeLessThan(2);
    await expect(page.getByRole("button", { name: /Cek Status Pembayaran/ })).toBeVisible();
  });

  test("gambar QR tidak bisa dibaca pikselnya (tanpa izin CORS): tidak dipotong sama sekali, blok tetap tampil", async ({ page }) => {
    await siapkan(page, { jedaMs: 300, jedaGambarMs: 400, kanvasTercemar: true });
    await page.getByRole("button", { name: /Buat Pembayaran/ }).click();
    await expect(page.locator(".pos-qris-gateway.pos-qris-tunggu")).toHaveCount(0, { timeout: 10000 });
    const img = page.locator(".pos-qris-gateway-qr img").first();
    await expect(img).toBeVisible();
    expect(await img.evaluate((e) => e.style.width + "|" + e.style.marginLeft + "|" + e.parentElement.classList.contains("pos-qris-rapat"))).toBe("||false");
  });

  test("kalau pembuatan QR gagal: layar memuat hilang, kembali ke layar pembayaran dengan pesan error", async ({ page }) => {
    await siapkan(page, { jedaMs: 600, gagal: true });
    await page.getByRole("button", { name: /Buat Pembayaran/ }).click();
    await expect(page.locator(".pos-qris-tunggu-cincin")).toBeVisible();
    await expect(page.locator(".pos-qris-tunggu-cincin")).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator(".pos-sorot")).toHaveCount(0);
    await expect(page.getByText("Gagal membuat QRIS uji.")).toBeVisible();
    await expect(page.getByRole("button", { name: /Buat Pembayaran/ })).toBeVisible();
  });
});
