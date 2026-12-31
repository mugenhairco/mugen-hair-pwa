// e2e/qris-gateway-booking.spec.js — Desain QRIS Payment Gateway POS dipakai juga di Booking Online (halaman publik).
//  * MugenUI.qrisKartuGateway(): logo QRIS + kode QR di kartu putih, penanda memuat sampai QR termuat, lalu sorotan zoom
//    otomatis (petunjuk tutup bisa diatur, Booking Online memakai bahasa Inggris); ketuk kartu menutup
//  * penjaga sumber: book_public.js (2 tempat) memakai kartu itu -- bukan lagi bingkai lama qrisGatewayFrame;
//    pos.js memakai implementasi bersama yang SAMA (bukan salinan sendiri)
const fs = require("fs");
const path = require("path");
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const QR = "data:image/svg+xml;utf8," + encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 21 21' width='210' height='210'><rect width='21' height='21' fill='#fff'/>" +
  "<rect x='1' y='1' width='7' height='7'/><rect x='13' y='1' width='7' height='7'/><rect x='1' y='13' width='7' height='7'/></svg>");

test.describe("QRIS Payment Gateway — desain POS di Booking Online", () => {
  test("kartu QRIS: logo + QR, memuat -> tampil serentak, sorotan zoom + petunjuk Inggris, ketuk menutup", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });   // lebar HP (customer booking online)
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    await page.evaluate((qr) => {
      const host = document.createElement("div");
      host.id = "uji-qris";
      host.style.cssText = "position:absolute;top:80px;left:20px;width:340px;background:#fff;";
      document.body.appendChild(host);
      const k = MugenUI.qrisKartuGateway(qr, { teksTutup: "Tap the QRIS card to close" });
      host.appendChild(k.el);
      setTimeout(() => k.sorot(), 0);
    }, QR);

    const gateway = page.locator("#uji-qris .pos-qris-gateway");
    await expect(gateway).toHaveCount(1);
    await expect(gateway.locator(".pos-qris-logo svg")).toHaveCount(1);          // logo QRIS
    await expect(gateway.locator(".pos-qris-gateway-qr img")).toHaveCount(1);    // kode QR di kartu putih
    // penanda memuat hilang begitu QR termuat (logo + QR muncul serentak)
    await expect(gateway).not.toHaveClass(/pos-qris-tunggu/, { timeout: 8000 });
    await expect(gateway.locator(".pos-qris-tunggu-cincin")).toHaveCount(0);
    expect(await gateway.locator(".pos-qris-blok").evaluate((e) => getComputedStyle(e).opacity)).toBe("1");

    // sorotan zoom otomatis dengan petunjuk berbahasa Inggris
    const petunjuk = page.locator(".pos-sorot-petunjuk");
    await expect(petunjuk).toHaveText("Tap the QRIS card to close", { timeout: 5000 });
    await expect(page.locator(".pos-sorot")).toHaveCount(1);
    await page.waitForTimeout(700);   // lewati jeda 400 ms yang mengabaikan ketukan susulan
    await page.locator(".pos-sorot-panel").click();
    await expect(page.locator(".pos-sorot")).toHaveCount(0, { timeout: 4000 });
    await expect(page.locator(".pos-sorot-panel")).toHaveCount(0);
  });

  test("penjaga sumber: Booking Online memakai kartu POS; POS memakai implementasi bersama", async () => {
    const dir = path.join(__dirname, "../app/js");
    const book = fs.readFileSync(path.join(dir, "pages/book_public.js"), "utf8");
    expect(book).not.toContain("qrisGatewayFrame");
    expect((book.match(/kartuQrisGatewayBooking\(/g) || []).length).toBeGreaterThanOrEqual(3);   // definisi + 2 pemakaian
    expect(book).toContain("MugenUI.qrisKartuGateway(");
    const pos = fs.readFileSync(path.join(dir, "pages/pos.js"), "utf8");
    expect(pos).toContain("MugenUI.qrisBlok");
    expect(pos).toContain("MugenUI.qrisTahan");
    expect(pos).toContain("MugenUI.qrisSorot(");
    expect(pos).not.toMatch(/function (blokQrisPos|tahanBlokQrisPos)\(/);   // tidak ada salinan sendiri lagi
  });
});
