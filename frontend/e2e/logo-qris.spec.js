// e2e/logo-qris.spec.js — Logo QRIS vektor + kode QR di layar pembayaran QRIS POS: kode QR memenuhi blok (tanpa
// bingkai), logo QRIS membesar sebanding dengan lebar kode QR.
const { test, expect } = require("./fixtures");

async function ukur(page, lebarViewport, tinggiViewport) {
  await page.setViewportSize({ width: lebarViewport, height: tinggiViewport });
  await page.goto("/app/#/login", { waitUntil: "networkidle" });
  return page.evaluate(() => {
    document.querySelectorAll(".uji-qris").forEach((e) => e.remove());
    const kartu = document.createElement("div");
    kartu.className = "uji-qris";
    kartu.style.cssText = "position:fixed;left:0;top:0;width:900px;background:#fff;";
    kartu.innerHTML = `<div class="pos-qris-gateway"><div class="pos-qris-blok">
      <div class="pos-qris-logo" role="img" aria-label="QRIS">${MugenIcons.logoQris}</div>
      <div class="pos-qris-gateway-qr"><img alt="QRIS" width="400" height="400" src="data:image/svg+xml;utf8,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><rect width='10' height='10' fill='#ccc'/></svg>")}"></div>
    </div></div>`;
    document.body.appendChild(kartu);
    const gateway = kartu.querySelector(".pos-qris-gateway"), blok = kartu.querySelector(".pos-qris-blok");
    const kotakQr = kartu.querySelector(".pos-qris-gateway-qr"), img = kotakQr.querySelector("img");
    const svg = kartu.querySelector(".pos-qris-logo svg");
    const cs = getComputedStyle(kotakQr), csG = getComputedStyle(gateway);
    const rb = blok.getBoundingClientRect(), rg = gateway.getBoundingClientRect(), rq = img.getBoundingClientRect(), rs = svg.getBoundingClientRect();
    return {
      lebarGateway: Math.round(rg.width), lebarBlok: Math.round(rb.width), lebarQr: Math.round(rq.width), tinggiQr: Math.round(rq.height),
      jarakLogoQr: kotakQr.getBoundingClientRect().top - rs.bottom, lebarKotak: kotakQr.getBoundingClientRect().width, padKiri: cs.paddingLeft, tinggiLogo: rs.height, rasioLogo: rs.width / rs.height,
      isi: getComputedStyle(svg.querySelector("path")).fill, warnaTeks: getComputedStyle(svg.parentElement).color, jumlahPath: svg.querySelectorAll("path").length,
      garisTepi: cs.borderTopWidth + "|" + cs.borderLeftWidth, sudut: cs.borderTopLeftRadius, bayangan: cs.boxShadow, padding: cs.paddingTop,
      jarakSamping: csG.paddingLeft, jarakAtas: csG.paddingTop, jarakBawah: csG.paddingBottom,
    };
  });
}

test.describe("Logo QRIS + kode QR (POS)", () => {
  test("logo vektor berproporsi benar, mengikuti warna teks; kode QR tanpa bingkai dan memenuhi blok", async ({ page }) => {
    const h = await ukur(page, 1280, 900);
    expect(h.jumlahPath).toBe(1);
    expect(h.rasioLogo).toBeGreaterThan(2.4);            // proporsi 193 x 78 (~2,47), dengan garis siku
    expect(h.rasioLogo).toBeLessThan(2.55);
    expect(h.isi).toBe(h.warnaTeks);                     // memakai currentColor (warna teks tema)
    // kode QR: tanpa bingkai/garis tepi/sudut/bayangan sama sekali
    expect(h.garisTepi).toBe("0px|0px");
    expect(h.sudut).toBe("0px");
    expect(h.bayangan).toBe("none");
    expect(Math.abs(parseFloat(h.padding) - 0.1 * h.lebarBlok)).toBeLessThan(1);   // ruang kosong 10% lebar tiap sisi
    // kode QR memenuhi blok; jarak ke tepi kartu hanya tipis
    expect(Math.abs(h.lebarQr - 0.8 * h.lebarBlok)).toBeLessThan(1.5);   // gambar QR = 80% lebar blok
    expect(h.jarakSamping).toBe("8px");
    // kiri/kanan dikurangi 38% (10% -> 6,2%), atas/bawah tetap 10%; ukuran gambar QR tidak berubah
    expect(Math.abs(parseFloat(h.padKiri) - 0.062 * h.lebarBlok)).toBeLessThan(1);
    expect(Math.abs(h.lebarKotak - 0.924 * h.lebarBlok)).toBeLessThan(1.5);
    expect(Math.abs(h.jarakLogoQr - 26.4)).toBeLessThan(0.6);   // jarak logo ke QR: 16px lama + 65%
  });

  test("kartu lebar: kode QR dibatasi (48% tinggi layar - 55px) supaya zoom 1/4 tetap muat; logo membesar sebanding (23,4% lebar QR)", async ({ page }) => {
    const h = await ukur(page, 1280, 900);
    expect(h.lebarGateway).toBeGreaterThan(800);          // kartu lebar
    expect(Math.abs(h.lebarBlok - 377)).toBeLessThanOrEqual(2);   // 0,48 x 900 - 55
    expect(Math.abs(h.tinggiLogo - 0.234 * h.lebarBlok)).toBeLessThan(2);
    const sedang = await ukur(page, 1280, 700);
    expect(Math.abs(sedang.lebarBlok - 281)).toBeLessThanOrEqual(2);  // 0,48 x 700 - 55
    expect(Math.abs(sedang.tinggiLogo - 0.234 * sedang.lebarBlok)).toBeLessThan(2);
    const pendek = await ukur(page, 1280, 400);
    expect(pendek.lebarBlok).toBe(240);                      // batas bawah
  });
  test("kartu sempit (HP/tablet tegak): kode QR selebar kartu dikurangi jarak tipis", async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 1000 });
    await page.goto("/app/#/login", { waitUntil: "networkidle" });
    const r = await page.evaluate(() => {
      const kartu = document.createElement("div");
      kartu.style.cssText = "position:fixed;left:0;top:0;width:380px;background:#fff;";
      kartu.innerHTML = `<div class="pos-qris-gateway"><div class="pos-qris-blok"><div class="pos-qris-logo">${MugenIcons.logoQris}</div><div class="pos-qris-gateway-qr"><img alt="QRIS" width="400" height="400" src="data:image/svg+xml;utf8,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><rect width='10' height='10'/></svg>")}"></div></div></div>`;
      document.body.appendChild(kartu);
      return { blok: Math.round(kartu.querySelector(".pos-qris-blok").getBoundingClientRect().width), qr: Math.round(kartu.querySelector("img").getBoundingClientRect().width), logo: kartu.querySelector(".pos-qris-logo svg").getBoundingClientRect().height };
    });
    expect(r.blok).toBe(364);                              // 380 - 2 x 8
    expect(Math.abs(r.qr - 0.8 * 364)).toBeLessThan(1.5);  // gambar QR 80% (ruang kosong 10% tiap sisi)
    expect(Math.abs(r.logo - 0.234 * 364)).toBeLessThan(2);
  });
});
