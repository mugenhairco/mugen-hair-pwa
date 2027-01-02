// e2e/booking-mandiri-ringkasan.spec.js — PERBAIKAN tampilan Booking Mandiri (PERMINTAAN Owner, sesuai gambar referensi):
// form per bagian TANPA nomor langkah, Barber berupa tombol pilihan, layanan terpilih berwarna penuh, dan kartu
// "Ringkasan Booking" di kanan yang terisi langsung + total harga + tombol Buat Booking.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

async function bukaMandiri(page) {
  const galat = [];
  page.on("pageerror", (e) => galat.push(e.message));
  await page.route("**/api/booking/belum-dikonfirmasi", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"jumlah":0}' }));
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.getByText("Dashboard Owner").first()).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => { location.hash = "#/booking"; });
  await page.locator(".mugen-tabs button", { hasText: "Booking Mandiri" }).click();
  await expect(page.locator(".bm-ringkasan")).toBeVisible({ timeout: 20000 });
  return galat;
}
const angka = (t) => Number(String(t).replace(/[^0-9]/g, ""));

test.describe("Booking Mandiri — tampilan baru dengan ringkasan", () => {
  test("Pilih Waktu selalu tampil walau tanggal belum dipilih; halaman muat satu layar, hanya daftar layanan yang digulir", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 });
    // Deterministik: tambahkan banyak layanan tiruan supaya daftar layanan PASTI lebih panjang dari ruangnya (jumlah layanan
    // di database E2E bisa berubah-ubah antar spec, dan tinggi huruf di CI berbeda dari lokal).
    await page.route("**/api/booking/mandiri/pengaturan", async (route) => {
      const asli = await route.fetch({ url: route.request().url().replace("https://api.rivoirsett.com", "http://127.0.0.1:8031") });
      const data = await asli.json();
      for (let i = 1; i <= 24; i++) data.services.push({ id: 900000 + i, nama: `Layanan Uji ${i}`, harga: 10000, durasi_menit: 30 });
      await route.fulfill({ response: asli, json: data, headers: { ...asli.headers(), "access-control-allow-origin": "*" } });
    });
    await bukaMandiri(page);
    await page.waitForTimeout(700);
    // kotak "Pilih Waktu" sudah ada sebelum Barber/Layanan/tanggal dipilih: jam-jam redup (tidak bisa diklik) + petunjuk
    await expect(page.locator(".bm-slot-judul")).toHaveText("Pilih Waktu");
    expect(await page.locator(".bm-slotbox .book-slot-btn").count()).toBeGreaterThan(3);
    expect(await page.locator(".bm-slotbox .book-slot-btn:not([disabled])").count()).toBe(0);
    expect(await page.locator(".bm-slot-petunjuk").count()).toBe(0);                  // tidak ada tulisan petunjuk
    expect(await page.getByText(/Pilih Barber, Layanan/).count()).toBe(0);
    await expect(page.locator(".bm-slot-legenda")).toBeVisible();
    expect(await page.getByText(/Slot Jam/).count()).toBe(0);
    // satu layar: area konten tidak punya gulir halaman; daftar layanan punya gulir sendiri
    const ukur = await page.evaluate(() => {
      const c = document.querySelector(".content"), g = document.querySelector(".bm-svc-grid"), form = document.querySelector(".bm-form");
      return { halaman: c.scrollHeight - c.clientHeight, gridGulir: g.scrollHeight - g.clientHeight, gridOverflow: getComputedStyle(g).overflowY, formGulir: form.scrollHeight - form.clientHeight };
    });
    expect(ukur.halaman).toBeLessThanOrEqual(2);       // tidak ada gulir halaman
    expect(ukur.gridOverflow).toBe("auto");
    expect(ukur.gridGulir).toBeGreaterThan(0);          // layanan lebih banyak dari ruang yang ada -> bisa digulir
    expect(ukur.formGulir).toBeLessThanOrEqual(2);      // bagian lain form tidak ikut tergulir
    // tombol Buat Booking dan total tetap terlihat tanpa menggulir
    await expect(page.locator(".bm-ringkasan .bm-submit")).toBeInViewport();
    await expect(page.locator(".bm-metode-dummy, .bm-seksi", { hasText: "Metode Pembayaran" })).toBeInViewport();
  });

  test("bagian form tanpa nomor langkah; Barber berupa tombol pilihan, bukan dropdown", async ({ page }) => {
    await bukaMandiri(page);
    const judul = await page.locator(".bm-form .bm-seksi h3").allInnerTexts();
    expect(judul).toEqual(["Data Customer", "Pilih Barber", "Pilih Layanan", "Pilih Jadwal", "Metode Pembayaran"]);
    for (const j of judul) expect(j).not.toMatch(/^\s*\d+[.)]?\s/);                   // tidak ada angka langkah
    expect(await page.locator(".bm-seksi").evaluateAll((els) => els.some((e) => /^\d+$/.test(e.textContent.trim())))).toBe(false);
    expect(await page.locator(".bm-chip").count()).toBeGreaterThan(0);
    expect(await page.locator(".bm-form .mugen-dropdown").count()).toBe(0);
    // awalnya ringkasan kosong dan total Rp 0
    await expect(page.locator(".bm-ringkasan .bm-ring-total strong")).toHaveText("Rp 0");
    await expect(page.locator(".bm-ringkasan").getByText("Ringkasan Booking")).toBeVisible();
    await page.waitForTimeout(600);
  });

  test("ringkasan terisi langsung: customer, barber, layanan + harga, tanggal, jam, metode, dan total harga", async ({ page }) => {
    const galat = await bukaMandiri(page);
    const nilai = (judul) => page.locator(".bm-ring-baris", { hasText: judul }).locator(".bm-ring-nilai");
    await page.locator(".bm-form input[type=text]").first().fill("Fajar Pratama");
    await expect(nilai("Customer")).toHaveText("Fajar Pratama");
    await page.locator(".bm-chip").first().click();
    await expect(page.locator(".bm-chip").first()).toHaveClass(/selected/);
    const namaBarber = (await page.locator(".bm-chip").first().locator("span").last().innerText()).trim();
    await expect(nilai("Barber")).toHaveText(namaBarber);
    // dua layanan: total = jumlah harga kedua kartu
    const kartu = page.locator(".bm-svc");
    // kartu layanan TIDAK menampilkan harga (harga hanya di Ringkasan Booking)
    expect(await kartu.nth(0).locator("small").count()).toBe(0);
    expect(await kartu.nth(0).innerText()).not.toMatch(/Rp/);
    await kartu.nth(0).click();
    await kartu.nth(1).click();
    await expect(kartu.nth(0)).toHaveClass(/selected/);
    await expect(page.locator(".bm-ring-layanan")).toHaveCount(2);
    const hargaBaris = async () => (await page.locator(".bm-ring-layanan span:last-child").allInnerTexts()).map(angka);
    const [harga1, harga2] = await hargaBaris();
    expect(harga1).toBeGreaterThan(0);
    expect(angka(await page.locator(".bm-ringkasan .bm-ring-total strong").innerText())).toBe(harga1 + harga2);
    // melepas satu layanan -> total turun
    await kartu.nth(1).click();
    await expect(page.locator(".bm-ring-layanan")).toHaveCount(1);
    expect(angka(await page.locator(".bm-ringkasan .bm-ring-total strong").innerText())).toBe(harga1);
    // tanggal + jam
    await page.locator(".bm-calendar-cell:not(.disabled):not(.empty)").nth(4).click();   // beberapa hari ke depan: aman dari pergantian hari/jam operasional hari ini
    await expect(nilai("Tanggal")).not.toHaveText("-");
    await expect(page.locator(".bm-slot-judul")).toHaveText("Pilih Waktu");
    const slot = page.locator(".book-slot-available").last();
    await expect(slot).toBeVisible({ timeout: 10000 });
    const jam = (await slot.innerText()).trim();
    await slot.click();
    await expect(nilai("Jam")).toHaveText(jam);
    // metode
    await page.locator(".bm-opsi", { hasText: "Bayar Nanti" }).click();
    await expect(nilai("Metode Pembayaran")).toHaveText("Bayar Nanti");
    expect(galat).toEqual([]);
    await page.waitForTimeout(600);
  });

  test("tombol Buat Booking ada di kartu ringkasan; data kurang -> pesan kesalahan tampil di kartu itu", async ({ page }) => {
    await bukaMandiri(page);
    const tombol = page.locator(".bm-ringkasan .bm-submit");
    await expect(tombol).toBeVisible();
    await tombol.click();
    await expect(page.locator(".bm-ringkasan .login-error")).toHaveText("Nama customer wajib diisi.");
    await page.locator(".bm-form input[type=text]").first().fill("Tamu Uji");
    await tombol.click();
    await expect(page.locator(".bm-ringkasan .login-error")).toHaveText("Pilih Barber terlebih dahulu.");
    await page.waitForTimeout(600);
  });

  test("Buat Booking berhasil (Bayar Nanti): kartu hasil tampil dan form + ringkasan kembali kosong", async ({ page }) => {
    await bukaMandiri(page);
    await page.locator(".bm-form input[type=text]").first().fill("Customer Ringkasan E2E");
    await page.locator(".bm-chip").first().click();
    await page.locator(".bm-svc").first().click();
    await page.locator(".bm-calendar-cell:not(.disabled):not(.empty)").nth(4).click();   // beberapa hari ke depan: aman dari pergantian hari/jam operasional hari ini
    const slot = page.locator(".book-slot-available").last();
    await expect(slot).toBeVisible({ timeout: 10000 });
    await slot.click();
    await page.locator(".bm-opsi", { hasText: "Bayar Nanti" }).click();
    const respons = page.waitForResponse((r) => /\/api\/booking\/mandiri$/.test(r.url()) && r.request().method() === "POST");
    await page.locator(".bm-ringkasan .bm-submit").click();
    const idBooking = (await (await respons).json()).id;
    await expect(page.locator(".bm-sukses")).toBeVisible({ timeout: 15000 });
    await expect(page.locator(".bm-ringkasan .bm-ring-total strong")).toHaveText("Rp 0");
    await expect(page.locator(".bm-ring-baris", { hasText: "Customer" }).locator(".bm-ring-nilai")).toHaveText("-");
    await expect(page.locator(".bm-chip.selected")).toHaveCount(0);
    // Bersihkan: hapus booking uji supaya tidak mengubah isi daftar Booking untuk spec lain di suite yang sama.
    expect(idBooking).toBeTruthy();
    await page.evaluate((id) => MugenApi.del(`/api/booking/${id}`), idBooking);
    await page.waitForTimeout(900);
  });
});
