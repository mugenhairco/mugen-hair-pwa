// e2e/booking-online-qris-wizard.spec.js — Wizard Booking Online (halaman publik) sampai layar tunggu pembayaran QRIS
// (Payment Gateway). Alur UI asli: barber -> service -> tanggal -> jam -> data diri -> ringkasan -> pembayaran -> Confirm.
// Respons POST /api/public/booking dan pengaturan metode di-mock (tanpa Faspay).
//  * layar tunggu TANPA tampilan kartu (tidak ada pembungkus .card), isi tampil polos
//  * tombol "I've Paid" langsung tampil; hitung mundur ada
//  * kartu QRIS desain POS tanpa efek zoom + baris Powered by / Secure Payment muat di dalam kotaknya
//  * tidak ada judul "Awaiting Payment Confirmation" untuk QRIS
const { test, expect } = require("./fixtures");

const API_LOCAL = "http://127.0.0.1:8031";
const QR = "data:image/svg+xml;utf8," + encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 21 21' width='210' height='210'><rect width='21' height='21' fill='#fff'/>" +
  "<rect x='1' y='1' width='7' height='7'/><rect x='13' y='1' width='7' height='7'/><rect x='1' y='13' width='7' height='7'/></svg>");
const json = (body) => ({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify(body) });

test("wizard Booking Online -> layar tunggu QRIS: tanpa kartu, I've Paid tampil, tanpa zoom, baris keamanan muat", async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 932 });
  await page.route("https://api.rivoirsett.com/**", async (route) => {
    const req = route.request();
    const u = new URL(req.url().replace("https://api.rivoirsett.com", API_LOCAL));
    if (!u.searchParams.has("tenant")) u.searchParams.set("tenant", "mugen-hair-co");
    if (req.method() === "GET" && u.pathname === "/api/public/booking/pengaturan") {
      const j = await (await route.fetch({ url: u.toString() })).json();
      j.metode_aktif = ["gateway"]; j.snap_channel_aktif = ["qris"];   // hanya Payment Gateway QRIS
      return route.fulfill(json(j));
    }
    if (req.method() === "POST" && u.pathname === "/api/public/booking") {
      return route.fulfill(json({
        id: 9001, status: "pending", metode_pembayaran: "gateway", channel: "qris", qr_url: QR, nomor_transaksi: "1715020119MH",
        gateway_detik_tersisa: 866, payment_reference: "PAY-UJI-WIZ", total_harga: 35000 }));
    }
    if (u.pathname.includes("/api/public/booking/snap-status/")) return route.fulfill(json({ status: "PENDING" }));
    const response = await route.fetch({ url: u.toString() });
    await route.fulfill({ response });
  });

  await page.goto("/app/#/book", { waitUntil: "networkidle" });
  await page.click(".book-cta-btn");
  await page.locator("text=E2E Barber").first().click();
  await page.locator("text=Dry Cut").first().click();
  await page.locator("button", { hasText: "Continue" }).click();
  await page.locator(".book-date-strip-chip").nth(3).click();
  await page.locator(".book-slot-available").nth(4).click();
  await page.locator('input[placeholder="Full name"]').fill("Andi Pelanggan");
  await page.locator('input[type="tel"]').fill("081234567890");
  await page.locator("button", { hasText: "Continue" }).click();
  await page.locator("button", { hasText: "Continue to Payment" }).click();
  await page.locator("button", { hasText: /^Confirm$/ }).click();

  // layar tunggu pembayaran
  await expect(page.locator(".book-countdown")).toBeVisible({ timeout: 8000 });
  await expect(page.locator(".book-body")).toContainText("Total Payment");
  // tanpa tampilan kartu: tidak ada pembungkus .card di layar ini; pembungkus polos tanpa bingkai/bayangan
  await expect(page.locator(".book-body .card")).toHaveCount(0);
  const polos = page.locator(".book-body .book-polos");
  await expect(polos).toHaveCount(1);
  const gaya = await polos.evaluate((e) => { const c = getComputedStyle(e); return { b: c.borderTopWidth, s: c.boxShadow, p: c.paddingTop }; });
  expect(gaya).toEqual({ b: "0px", s: "none", p: "0px" });
  // tombol I've Paid langsung tampil (polling otomatis belum habis)
  await expect(page.locator("button", { hasText: "I've Paid" })).toBeVisible();
  // desain "C" (permintaan Owner): bilah ringkas di ATAS kode QR -- ikon jam + hitung mundur kiri, tombol kanan, satu baris
  const bilah = page.locator(".book-bayar-bar");
  await expect(bilah).toHaveCount(1);
  await expect(bilah.locator(".book-countdown")).toBeVisible();
  await expect(bilah.locator("button", { hasText: "I've Paid" })).toBeVisible();
  const g = await page.evaluate(() => {
    const bar = document.querySelector(".book-bayar-bar").getBoundingClientRect();
    const w = document.querySelector(".book-bayar-bar .book-countdown").getBoundingClientRect();
    const b = document.querySelector(".book-bayar-bar button").getBoundingClientRect();
    const qr = document.querySelector(".pos-qris-gateway").getBoundingClientRect();
    return { atasQr: bar.bottom <= qr.top, satuBaris: Math.abs((w.top + w.height / 2) - (b.top + b.height / 2)) < 6,
             kiriKanan: w.right < b.left, muat: b.right <= bar.right + 0.5 && w.left >= bar.left - 0.5 };
  });
  expect(g).toEqual({ atasQr: true, satuBaris: true, kiriKanan: true, muat: true });
  // tanpa judul Awaiting Payment untuk QRIS
  await expect(page.locator(".book-body")).not.toContainText("Awaiting Payment Confirmation");
  // kartu QRIS desain POS + tanpa zoom
  await expect(page.locator(".pos-qris-gateway .pos-qris-logo svg")).toHaveCount(1);
  await expect(page.locator(".pos-qris-gateway .pos-qris-gateway-qr img")).toHaveCount(1);
  await expect(page.locator(".pos-qris-gateway")).not.toHaveClass(/pos-qris-tunggu(?!-)/, { timeout: 8000 });
  await page.waitForTimeout(1200);   // lewati jeda sorotan otomatis POS: tidak boleh muncul di booking online
  await expect(page.locator(".pos-sorot")).toHaveCount(0);
  // baris Powered by / Secure Payment tidak keluar dari kotaknya
  const keluar = await page.evaluate(() => {
    const baris = document.querySelector(".pos-aman-baris").getBoundingClientRect();
    return [...document.querySelectorAll(".pos-aman-kiri, .pos-aman-kanan")]
      .some((e) => { const r = e.getBoundingClientRect(); return r.right > baris.right + 0.5 || r.left < baris.left - 0.5; });
  });
  expect(keluar).toBe(false);
  await expect(page.locator(".pos-aman-baris")).toContainText("Powered by Payment Gateway");
  await expect(page.locator(".pos-aman-baris")).toContainText("Secure Payment");
});
