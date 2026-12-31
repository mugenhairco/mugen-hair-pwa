// e2e/qris-gateway-booking.spec.js — Desain QRIS Payment Gateway POS dipakai juga di Booking Online (halaman publik).
//  * MugenUI.qrisKartuGateway(): logo QRIS + kode QR di kartu putih, penanda memuat sampai QR termuat (desain POS)
//  * Booking Online: TANPA efek zoom (tidak ada sorotan otomatis, ketuk dua kali tidak menyorot, kursor biasa,
//    tidak ada tulisan "ketuk untuk menutup"); POS (default) tetap dengan sorotan
//  * penjaga sumber: book_public.js (2 tempat) memakai kartu itu -- bukan lagi bingkai lama qrisGatewayFrame --
//    judul "Awaiting Payment Confirmation" dihapus untuk QRIS, baris "Powered by"/"Secure Payment" ada;
//    pos.js memakai implementasi bersama yang SAMA (bukan salinan sendiri)
const fs = require("fs");
const path = require("path");
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const QR = "data:image/svg+xml;utf8," + encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 21 21' width='210' height='210'><rect width='21' height='21' fill='#fff'/>" +
  "<rect x='1' y='1' width='7' height='7'/><rect x='13' y='1' width='7' height='7'/><rect x='1' y='13' width='7' height='7'/></svg>");

test.describe("QRIS Payment Gateway — desain POS di Booking Online", () => {
  async function pasang(page, opsi) {
    await page.setViewportSize({ width: 390, height: 800 });   // lebar HP (customer booking online)
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);
    await page.evaluate(({ qr, opsi }) => {
      const host = document.createElement("div");
      host.id = "uji-qris";
      host.style.cssText = "position:absolute;top:80px;left:20px;width:340px;background:#fff;z-index:2500;";
      document.body.appendChild(host);
      const k = MugenUI.qrisKartuGateway(qr, opsi);
      host.appendChild(k.el);
      setTimeout(() => k.sorot(), 0);   // sama seperti pemanggil: sorot() dipanggil, tapi NO-OP bila zoom dimatikan
    }, { qr: QR, opsi });
    const gateway = page.locator("#uji-qris .pos-qris-gateway");
    await expect(gateway).toHaveCount(1);
    await expect(gateway.locator(".pos-qris-logo svg")).toHaveCount(1);          // logo QRIS
    await expect(gateway.locator(".pos-qris-gateway-qr img")).toHaveCount(1);    // kode QR di kartu putih
    // penanda memuat hilang begitu QR termuat (logo + QR muncul serentak)
    await expect(gateway).not.toHaveClass(/pos-qris-tunggu(?!-)/, { timeout: 8000 });
    await expect(gateway.locator(".pos-qris-tunggu-cincin")).toHaveCount(0);
    // transisi muncul 0,35 dtk: tunggu sampai benar-benar terlihat penuh (bukan membaca di tengah transisi)
    await expect.poll(() => gateway.locator(".pos-qris-blok").evaluate((e) => getComputedStyle(e).opacity), { timeout: 4000 }).toBe("1");
    return gateway;
  }

  test("Booking Online (zoom: false): kartu QRIS desain POS tanpa efek zoom/sorotan sama sekali", async ({ page }) => {
    const gateway = await pasang(page, { zoom: false });
    await page.waitForTimeout(1500);   // lewati jeda sorotan otomatis POS (480 ms) -- tidak boleh muncul
    await expect(page.locator(".pos-sorot")).toHaveCount(0);
    await expect(page.locator(".pos-sorot-petunjuk")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("Tap the QRIS card to close");
    // ketuk dua kali juga tidak menyorot
    const blok = gateway.locator(".pos-qris-blok");
    await blok.dblclick();
    await page.waitForTimeout(900);
    await expect(page.locator(".pos-sorot")).toHaveCount(0);
    expect(await blok.evaluate((e) => getComputedStyle(e).cursor)).toBe("default");
  });

  test("POS (default): sorotan zoom otomatis + ketuk menutup tetap ada", async ({ page }) => {
    await pasang(page, { teksTutup: "Ketuk kartu QRIS untuk menutup" });
    await expect(page.locator(".pos-sorot-petunjuk")).toHaveText("Ketuk kartu QRIS untuk menutup", { timeout: 5000 });
    await expect(page.locator(".pos-sorot")).toHaveCount(1);
    await page.waitForTimeout(700);   // lewati jeda 400 ms yang mengabaikan ketukan susulan
    await page.locator(".pos-sorot-panel").click();
    await expect(page.locator(".pos-sorot")).toHaveCount(0, { timeout: 4000 });
  });

  test("baris Powered by / Secure Payment tidak meluber di layar sempit; .book-polos tanpa tampilan kartu", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(800);
    for (const lebar of [320, 390]) {
      await page.setViewportSize({ width: lebar, height: 800 });
      await page.waitForTimeout(300);
      const hasil = await page.evaluate((lebar) => {
        const host = document.createElement("div");
        host.id = "uji-aman";
        host.style.cssText = `position:absolute;top:80px;left:16px;width:${lebar - 32}px;z-index:2500;background:#fff;`;
        host.appendChild(MugenUI.qrisBarisAman());
        const polos = document.createElement("div");
        polos.className = "book-polos";
        polos.textContent = "isi";
        host.appendChild(polos);
        document.body.appendChild(host);
        const baris = host.querySelector(".pos-aman-baris").getBoundingClientRect();
        const anak = [...host.querySelectorAll(".pos-aman-kiri, .pos-aman-kanan")].map((e) => e.getBoundingClientRect());
        const cs = getComputedStyle(polos);
        const out = {
          meluber: anak.some((r) => r.right > baris.right + 0.5 || r.left < baris.left - 0.5),
          border: cs.borderTopWidth, bayangan: cs.boxShadow, latar: cs.backgroundColor, padding: cs.paddingTop,
        };
        host.remove();
        return out;
      }, lebar);
      expect(hasil.meluber, `lebar ${lebar}`).toBe(false);
      expect(hasil.border).toBe("0px");
      expect(hasil.bayangan).toBe("none");
      expect(hasil.latar).toBe("rgba(0, 0, 0, 0)");
      expect(hasil.padding).toBe("0px");
    }
  });

  test("penjaga sumber: Booking Online memakai kartu POS tanpa zoom; judul QRIS dihapus; teks keamanan ada", async () => {
    const dir = path.join(__dirname, "../app/js");
    const book = fs.readFileSync(path.join(dir, "pages/book_public.js"), "utf8");
    expect(book).not.toContain("qrisGatewayFrame");
    expect((book.match(/kartuQrisGatewayBooking\(/g) || []).length).toBeGreaterThanOrEqual(3);   // definisi + 2 pemakaian
    expect(book).toContain("MugenUI.qrisKartuGateway(qrUrl, { zoom: false })");
    expect(book).not.toContain("Tap the QRIS card to close");
    // tombol "I've Paid" di KEDUA layar tunggu (status & wizard) tampil sejak awal, tidak disembunyikan
    expect(book).not.toMatch(/display:none;"\s*\},\s*"I've Paid"/);
    // judul "Awaiting Payment Confirmation" tidak tampil untuk QRIS (di kedua layar tunggu), tetap untuk metode lain
    expect(book).toContain('hasil.channel === "qris" ? "" : "Awaiting Payment Confirmation"');
    expect(book).toContain('state.bookingResult.channel !== "qris"');
    // layar tunggu pembayaran wizard: tampilan kartu dihilangkan (permintaan Owner) -> class book-polos, bukan "card"
    expect(book).toContain('MugenUI.el("div", { class: "book-polos" }, [');
    // dua tulisan dari POS ("Powered by Payment Gateway" dan "Pembayaran Aman", versi Inggris) lewat helper bersama
    expect(book).toContain("MugenUI.qrisBarisAman()");
    const ui = fs.readFileSync(path.join(dir, "ui.js"), "utf8");
    expect(ui).toContain('"Powered by "');
    expect(ui).toContain('"Secure Payment"');
    expect(ui).toContain('"Encrypted data (SSL)"');
    // layar Booking Mandiri (kasir) juga memakai desain yang sama, bukan bingkai lama
    const mandiri = fs.readFileSync(path.join(dir, "pages/booking.js"), "utf8");
    expect(mandiri).not.toContain("qrisGatewayFrame");
    expect(mandiri).toContain("MugenUI.qrisKartuGateway(booking.qr_url, { zoom: false })");
    expect(mandiri).toContain("MugenUI.qrisBarisAman()");
    const pos = fs.readFileSync(path.join(dir, "pages/pos.js"), "utf8");
    expect(pos).toContain("MugenUI.qrisBlok");
    expect(pos).toContain("MugenUI.qrisTahan");
    expect(pos).toContain("MugenUI.qrisSorot(");
    expect(pos).not.toMatch(/function (blokQrisPos|tahanBlokQrisPos)\(/);   // tidak ada salinan sendiri lagi
  });

  test("Booking Online: tombol I've Paid langsung tampil di layar tunggu pembayaran (tanpa menunggu polling habis)", async ({ page }) => {
    const API_LOCAL = "http://127.0.0.1:8031";
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.route("https://api.rivoirsett.com/**", async (route) => {
      const req = route.request();
      const u = new URL(req.url().replace("https://api.rivoirsett.com", API_LOCAL));
      if (!u.searchParams.has("tenant")) u.searchParams.set("tenant", "mugen-hair-co");
      if (req.method() === "POST" && u.pathname.endsWith("/api/public/booking/cek-status")) {
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({
          ditemukan: true, fase: "menunggu_gateway", channel: "qris", qr_url: QR, nomor_transaksi: "INV-UJI-0001",
          gateway_detik_tersisa: 600, nama_barber: "Rizky", tanggal: "2027-01-02", jam_mulai: "14:30", daftar_service: "Haircut",
          total_harga: 50000, payment_reference: "PAY-UJI-IPAID" }) });
      }
      if (u.pathname.includes("/api/public/booking/snap-status/")) {
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ status: "PENDING" }) });
      }
      const response = await route.fetch({ url: u.toString() });
      await route.fulfill({ response });
    });
    await page.goto("/app/#/book", { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    await page.locator(".book-sudah-booking-link").first().click();
    await page.waitForTimeout(400);
    await page.locator('input[type="tel"]').fill("081234567890");
    await page.locator("button", { hasText: "Check Status" }).click();

    const btn = page.locator("button", { hasText: "I've Paid" });
    await expect(btn).toBeVisible({ timeout: 6000 });          // tampil segera, polling otomatis (10x @3 dtk) belum habis
    await expect(btn).toBeEnabled();
    await expect(page.locator(".book-bayar-bar .book-countdown")).toBeVisible();   // desain "C": hitung mundur + tombol satu bilah
    await expect(page.locator(".book-bayar-bar button", { hasText: "I've Paid" })).toBeVisible();
    await expect(page.locator(".book-countdown")).toBeVisible();   // masih di layar tunggu, bukan setelah polling habis
  });
});
