// e2e/dashboard-owner-filter-periode.spec.js — RESTYLE filter periode Dashboard Owner: satu pil ungu pipih "Januari 2027"
// (ikon kalender + tombol panah; HANYA tombol panah yang bisa diklik) yang membuka panel tahun/bulan. Perilaku data sama seperti dua dropdown lama:
// memilih periode memuat ulang /api/dashboard/owner?tahun=..&bulan=.. SEKALI.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

async function buka(page) {
  const permintaan = [];
  await page.route("**/api/booking/belum-dikonfirmasi", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"jumlah":0}' }));
  page.on("request", (r) => {
    const m = /\/api\/dashboard\/owner\?tahun=(\d+)&bulan=(\d+)/.exec(r.url());
    if (m) permintaan.push({ tahun: Number(m[1]), bulan: Number(m[2]) });
  });
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.locator(".dof-filter-panah")).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(500);
  return permintaan;
}
const sekarang = () => { const d = new Date(); return { tahun: d.getFullYear(), bulan: d.getMonth() + 1 }; };

test.describe("Dashboard Owner — filter periode", () => {
  // biarkan permintaan susulan selesai sebelum halaman ditutup (hindari "Fetch response has been disposed" di fixture)
  test.afterEach(async ({ page }) => { await page.waitForTimeout(800); });
  test("satu pil ungu berisi bulan+tahun sekarang dengan ikon kalender dan tombol panah", async ({ page }) => {
    await buka(page);
    const { tahun, bulan } = sekarang();
    await expect(page.locator(".dof-filter-teks")).toHaveText(`${BULAN[bulan - 1]} ${tahun}`);
    await expect(page.locator(".dof-filter-ikon svg")).toBeVisible();
    await expect(page.locator(".dof-filter-panah svg")).toBeVisible();
    await expect(page.locator(".dof-filter-panel")).toBeHidden();
    expect(await page.locator("select").filter({ has: page.locator("option", { hasText: "Januari" }) }).count()).toBe(0);   // dropdown lama sudah tidak ada
  });

  test("pil kapsul pipih, warna tetap seperti semula, tanpa bingkai saat diklik", async ({ page }) => {
    await buka(page);
    const g = await page.locator(".dof-filter-tombol").evaluate((e) => {
      const c = getComputedStyle(e), a = getComputedStyle(e.querySelector(".dof-filter-panah")), i = getComputedStyle(e.querySelector(".dof-filter-isi"));
      return { tinggi: e.getBoundingClientRect().height, radius: parseFloat(c.borderTopLeftRadius), bayangan: c.boxShadow,
               latarPanah: a.backgroundColor, warnaPanah: a.color, latarIsi: i.backgroundImage, hurufPil: parseFloat(i.fontSize) };
    });
    expect(g.tinggi).toBeLessThanOrEqual(30);                       // kecil & pipih
    expect(g.hurufPil).toBeLessThanOrEqual(12);                     // huruf kecil, lebih kecil dari teks tombol biasa
    expect(g.radius).toBeGreaterThanOrEqual(18);                    // ujung membulat penuh (kapsul) seperti gambar acuan
    expect(g.bayangan).toBe("none");                                // tanpa bayangan
    expect(g.latarIsi).toContain("linear-gradient");                // gradasi ungu semula (#5B21B6 -> #7C3AED)
    expect(g.latarIsi).toContain("rgb(91, 33, 182)");
    expect(g.latarIsi).toContain("rgb(124, 58, 237)");
    expect(g.latarPanah).toBe("rgb(237, 233, 254)");                // segmen panah lavender semula (#EDE9FE)
    expect(g.warnaPanah).toBe("rgb(91, 33, 182)");                  // ikon panah ungu tua semula (#5B21B6)
    await page.locator(".dof-filter-panah").click();
    const f = await page.locator(".dof-filter-panah").evaluate((e) => { const c = getComputedStyle(e); return { gaya: c.outlineStyle, lebar: c.outlineWidth, bayangan: c.boxShadow }; });
    expect(f.gaya === "none" || f.lebar === "0px").toBe(true);      // tidak ada bingkai/cincin fokus setelah diklik
    expect(f.bayangan).toBe("none");
    // mouse masih di atas tombol setelah diklik: garis tepi TIDAK boleh berubah gelap (bingkai dari aturan global button:hover)
    const tepi = await page.locator(".dof-filter-panah").evaluate((e) => getComputedStyle(e).borderTopColor);
    expect(tepi).toBe("rgb(221, 214, 254)");
  });

  test("hanya tombol panah yang bisa diklik: mengetuk tulisan bulan/tahun atau ikon kalender tidak membuka panel", async ({ page }) => {
    await buka(page);
    await page.locator(".dof-filter-teks").click();
    await expect(page.locator(".dof-filter-panel")).toBeHidden();
    await page.locator(".dof-filter-ikon").click();
    await expect(page.locator(".dof-filter-panel")).toBeHidden();
    expect(await page.locator(".dof-filter-isi").evaluate((e) => e.tagName)).not.toBe("BUTTON");
    await page.locator(".dof-filter-panah").click();
    await expect(page.locator(".dof-filter-panel")).toBeVisible();
    await page.locator(".dof-filter-panah").click();                // panah juga menutup lagi
    await expect(page.locator(".dof-filter-panel")).toBeHidden();
  });

  test("panel rapat: tombol bulan kecil memenuhi kartu, tanpa ruang kosong", async ({ page }) => {
    await buka(page);
    await page.locator(".dof-filter-panah").click();
    const r = await page.evaluate(() => {
      const p = document.querySelector(".dof-filter-panel"), pc = getComputedStyle(p);
      const grid = document.querySelector(".dof-filter-bulan"), gc = getComputedStyle(grid);
      const btn = document.querySelector(".dof-filter-bln").getBoundingClientRect();
      const gr = grid.getBoundingClientRect(), pr = p.getBoundingClientRect();
      return { padKiri: parseFloat(pc.paddingLeft), padKanan: parseFloat(pc.paddingRight), gap: parseFloat(gc.columnGap),
               tinggiTombol: btn.height, lebarTombol: btn.width, hurufBulan: parseFloat(getComputedStyle(document.querySelector(".dof-filter-bln")).fontSize), radius: parseFloat(pc.borderTopLeftRadius),
               sisaKiri: gr.left - pr.left, sisaKanan: pr.right - gr.right, lebarPanel: pr.width, bayanganPanel: pc.boxShadow,
               enam: new Set([...document.querySelectorAll(".dof-filter-bln")].map((e) => Math.round(e.getBoundingClientRect().top))).size === 2 };
    });
    expect(r.tinggiTombol).toBeLessThanOrEqual(22);                  // tombol bulan kecil, mepet ke tulisan
    expect(r.hurufBulan).toBeLessThanOrEqual(9.7);                   // huruf panel = 12px dikurangi 20%
    expect(r.lebarTombol).toBeLessThanOrEqual(30);
    expect(r.padKiri).toBeLessThanOrEqual(8);
    expect(r.padKanan).toBeLessThanOrEqual(8);
    expect(r.gap).toBeLessThanOrEqual(6);
    expect(r.bayanganPanel).toBe("none");                            // panel juga tanpa bayangan
    expect(r.radius).toBeGreaterThanOrEqual(12);                     // kartu membulat seperti gambar acuan
    expect(r.enam).toBe(true);                                       // 6 kolom x 2 baris
    expect(r.sisaKiri).toBeLessThanOrEqual(9);                       // padding + garis tepi saja
    expect(r.sisaKanan).toBeLessThanOrEqual(9);
    expect(r.lebarPanel).toBeLessThanOrEqual(210);                          // lebar pas isi, bukan kartu lebar dengan ruang kosong
  });

  test("ketuk tombol panah membuka panel dengan tahun dan 12 bulan; bulan sekarang bertanda aktif", async ({ page }) => {
    await buka(page);
    const { tahun, bulan } = sekarang();
    await page.locator(".dof-filter-panah").click();
    await expect(page.locator(".dof-filter-panel")).toBeVisible();
    await expect(page.locator(".dof-filter-panah")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".dof-filter-thn-teks")).toHaveText(`${BULAN[bulan - 1]} ${tahun}`);
    await expect(page.locator(".dof-filter-bln")).toHaveCount(12);
    await expect(page.locator(".dof-filter-bln.aktif")).toHaveCount(1);
    await expect(page.locator(".dof-filter-bln.aktif")).toHaveAttribute("aria-label", `${BULAN[bulan - 1]} ${tahun}`);
  });

  test("memilih bulan lain: panel menutup, label berubah, data dimuat ulang SEKALI untuk periode itu", async ({ page }) => {
    const permintaan = await buka(page);
    const { tahun, bulan } = sekarang();
    const target = bulan === 1 ? 2 : 1;
    const sebelum = permintaan.length;
    await page.locator(".dof-filter-panah").click();
    await page.locator(".dof-filter-bln", { hasText: BULAN[target - 1].slice(0, 3) }).first().click();
    await expect(page.locator(".dof-filter-panel")).toBeHidden();
    await expect(page.locator(".dof-filter-teks")).toHaveText(`${BULAN[target - 1]} ${tahun}`);
    await expect.poll(() => permintaan.length - sebelum).toBe(1);
    expect(permintaan[permintaan.length - 1]).toEqual({ tahun, bulan: target });
  });

  test("ganti tahun lewat ‹ lalu pilih bulan: periode (tahun baru, bulan dipilih) dimuat", async ({ page }) => {
    const permintaan = await buka(page);
    const { tahun } = sekarang();
    const sebelum = permintaan.length;
    await page.locator(".dof-filter-panah").click();
    await page.getByRole("button", { name: "Tahun sebelumnya" }).click();
    await expect(page.locator(".dof-filter-panel")).toBeVisible();                  // tidak ikut tertutup saat tombol tahun diklik
    await expect(page.locator(".dof-filter-thn-teks")).toHaveText(String(tahun - 1));
    await expect(page.locator(".dof-filter-bln.aktif")).toHaveCount(0);             // bulan aktif hanya di tahun yang sedang dipilih
    await page.locator(".dof-filter-bln", { hasText: "Mar" }).click();
    await expect(page.locator(".dof-filter-teks")).toHaveText(`Maret ${tahun - 1}`);
    await expect.poll(() => permintaan.length - sebelum).toBe(1);
    expect(permintaan[permintaan.length - 1]).toEqual({ tahun: tahun - 1, bulan: 3 });
  });

  test("memilih periode yang sama tidak memuat ulang; batas tahun (sekarang-2 s/d sekarang+1)", async ({ page }) => {
    const permintaan = await buka(page);
    const { tahun, bulan } = sekarang();
    await page.locator(".dof-filter-panah").click();
    const sebelum = permintaan.length;
    await page.locator(".dof-filter-bln.aktif").click();
    await page.waitForTimeout(400);
    expect(permintaan.length).toBe(sebelum);
    await page.locator(".dof-filter-panah").click();
    for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Tahun sebelumnya" }).click();
    await expect(page.locator(".dof-filter-thn-teks")).toHaveText(String(tahun - 2));
    await expect(page.getByRole("button", { name: "Tahun sebelumnya" })).toBeDisabled();
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Tahun berikutnya" }).click();
    await expect(page.locator(".dof-filter-thn-teks")).toHaveText(String(tahun + 1));
    await expect(page.getByRole("button", { name: "Tahun berikutnya" })).toBeDisabled();
    expect(BULAN[bulan - 1]).toBeTruthy();
  });

  test("klik di luar dan tombol Escape menutup panel", async ({ page }) => {
    await buka(page);
    await page.locator(".dof-filter-panah").click();
    await expect(page.locator(".dof-filter-panel")).toBeVisible();
    await page.mouse.click(5, 400);
    await expect(page.locator(".dof-filter-panel")).toBeHidden();
    await page.locator(".dof-filter-panah").click();
    await expect(page.locator(".dof-filter-panel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".dof-filter-panel")).toBeHidden();
  });

  test("layar HP (390px): pil dan panel tidak keluar dari layar", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await buka(page);
    const kotakPil = await page.locator(".dof-filter-tombol").boundingBox();
    expect(kotakPil.x).toBeGreaterThanOrEqual(0);
    expect(kotakPil.x + kotakPil.width).toBeLessThanOrEqual(390);
    await page.locator(".dof-filter-panah").click();
    const kotakPanel = await page.locator(".dof-filter-panel").boundingBox();
    expect(kotakPanel.x).toBeGreaterThanOrEqual(0);
    expect(kotakPanel.x + kotakPanel.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
