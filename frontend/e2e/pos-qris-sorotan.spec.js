// e2e/pos-qris-sorotan.spec.js — Layar QRIS gateway di POS: tulisan QRIS + nama toko + penanda memuat tampil
// selama kode QR dibuat; setelah kode QR tampil, layar belakang redup dan blok QR membesar 1/4.
// Respons API Payment Gateway di-mock (tanpa jaringan ke Faspay).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

// service worker aplikasi diblokir supaya permintaan gambar QR palsu bisa dicegat dan ditunda oleh tes
test.use({ serviceWorkers: "block" });

const LOCAL = (u) => u.replace("https://api.rivoirsett.com", "http://127.0.0.1:8031");
const CORS = { "access-control-allow-origin": "*" };

function urlQrContoh() {
  const N = 21, M = 0, T = N + 2 * M;
  let rects = "";
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (((x * 7 + y * 13 + x * y) % 5) < 2) rects += `<rect x='${x + M}' y='${y + M}' width='1' height='1'/>`;
  return "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${T} ${T}' width='${T * 10}' height='${T * 10}' shape-rendering='crispEdges'><rect width='${T}' height='${T}' fill='#fff'/>${rects}</svg>`);
}

async function siapkan(page, { jedaMs = 0, gagal = false, jedaGambarMs = 0 } = {}) {
  await page.setViewportSize({ width: 1280, height: 900 });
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
    const buka = await page.evaluate(() => window.__buka);
    expect(Math.abs((await tinggiBlok()) - tinggiMemuat)).toBeLessThan(3);                     // tata letak tetap sama saat semuanya muncul
    expect(buka).toEqual({ ada: true, siap: true });                                          // saat dibuka, gambar QR sudah termuat
    await expect(page.locator(".pos-qris-logo svg").first()).toBeVisible();
    await expect(page.locator(".pos-qris-gateway .pos-qris-merchant")).toHaveCount(0);        // nama toko tidak ditampilkan
    const panel = page.locator(".pos-sorot-panel");
    await expect(panel).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(1300);   // gerakan membesar (0,95 dtk) selesai
    const skala = await panel.evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);
    expect(skala).toBeGreaterThan(1.2);
    expect(skala).toBeLessThan(1.27);
    expect(await panel.evaluate((e) => getComputedStyle(e).boxShadow)).toBe("none");              // kartu tanpa bayangan saat membesar
    expect(await panel.evaluate((e) => getComputedStyle(e).borderTopLeftRadius)).toBe("14px");   // lengkung sudut kartu dikurangi sedikit (22px -> 14px)
    // kartu putih lebih sempit (kiri/kanan dikurangi 38%), tinggi tetap; tulisan petunjuk persis di bawah kartu
    const geo = await page.evaluate(() => {
      const p = document.querySelector(".pos-sorot-panel").getBoundingClientRect(), t = document.querySelector(".pos-sorot-petunjuk").getBoundingClientRect();
      const b = document.querySelector(".pos-qris-blok").getBoundingClientRect();
      return { pw: p.width, ph: p.height, pcx: p.left + p.width / 2, pb: p.bottom, tcx: t.left + t.width / 2, tt: t.top, bw: b.width, bh: b.height };
    });
    expect(Math.abs(geo.pw / skala - (0.924 * geo.bw + 12.4))).toBeLessThan(1.5);              // lebar kartu = kotak 92,4% blok + 2 x 6,2px
    expect(Math.abs(geo.ph / skala - (geo.bh + 20))).toBeLessThan(1.5);                         // tinggi kartu tidak berubah
    expect(Math.abs(geo.tcx - geo.pcx)).toBeLessThan(2);                                        // petunjuk di tengah kartu
    expect(geo.tt - geo.pb).toBeGreaterThan(5);                                                 // tepat di bawah kartu (bukan di tepi layar)
    expect(geo.tt - geo.pb).toBeLessThan(22);
    // gerakan membesar pelan (bukan kilat yang mengejutkan)
    expect(await panel.evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration))).toBeGreaterThanOrEqual(0.8);                                                         // membesar 1/4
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
    const asal = await page.locator(".pos-sorot-panel").boundingBox();
    await panel.click();
    // menutup mulus: layar kembali terang dan kartu mengecil bertahap (bukan hilang mendadak)
    await page.waitForTimeout(120);
    const tengah = await page.locator(".pos-sorot-panel").evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a).catch(() => null);
    expect(tengah).not.toBeNull();
    expect(tengah).toBeLessThan(1.25);
    expect(tengah).toBeGreaterThan(1);                                                         // masih dalam perjalanan
    // menutup tanpa letupan: layar terang kembali selama gerakan yang sama, bayangan & latar putih kartu memudar bersama
    const tutupInfo = await page.evaluate(() => {
      const l = document.querySelector(".pos-sorot"), p = document.querySelector(".pos-sorot-panel");
      const csl = getComputedStyle(l), csp = getComputedStyle(p);
      return { durLapis: parseFloat(csl.transitionDuration), durLatar: csp.transitionProperty.includes("background-color") };
    });
    expect(tutupInfo.durLapis).toBeGreaterThanOrEqual(0.55);
    expect(tutupInfo.durLatar).toBe(true);
    await expect(page.locator(".pos-sorot")).toHaveCount(0, { timeout: 3000 });
    await expect(page.locator(".pos-sorot-panel")).toHaveCount(0);
    // kartu asli kembali terlihat di tempat semula, tombol Cek Status bisa dipakai
    const blok = page.locator(".pos-qris-blok");
    await expect(blok).toBeVisible();
    const kembali = await blok.boundingBox();
    expect(Math.abs((kembali.x + kembali.width / 2) - (asal.x + asal.width / 2))).toBeLessThan(2);
    expect(Math.abs((kembali.y + kembali.height / 2) - (asal.y + asal.height / 2))).toBeLessThan(2);
    await expect(page.getByRole("button", { name: /Cek Status Pembayaran/ })).toBeVisible();

    // klik 1 kali pada kartu QRIS di halaman: tidak terjadi apa-apa
    await blok.click();
    await page.waitForTimeout(700);
    await expect(page.locator(".pos-sorot")).toHaveCount(0);
    // klik 2 kali: menyorot lagi (layar redup + kartu membesar), dan TIDAK langsung tertutup oleh ketukan susulan
    await blok.dblclick();
    await expect(page.locator(".pos-sorot-panel")).toBeVisible({ timeout: 3000 });
    await page.waitForTimeout(1300);
    await expect(page.locator(".pos-sorot-panel")).toHaveCount(1);
    expect(await page.locator(".pos-sorot").evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
    expect(await page.locator(".pos-sorot-panel").evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a)).toBeGreaterThan(1.2);
    // klik 1 kali pada kartu yang membesar: kembali seperti awal
    await page.locator(".pos-sorot-panel").click();
    await expect(page.locator(".pos-sorot")).toHaveCount(0, { timeout: 3000 });
    await expect(page.locator(".pos-sorot-panel")).toHaveCount(0);
    await expect(blok).toBeVisible();
    // dan bisa disorot lagi untuk kali ketiga
    await blok.dblclick();
    await expect(page.locator(".pos-sorot-panel")).toBeVisible({ timeout: 3000 });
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
