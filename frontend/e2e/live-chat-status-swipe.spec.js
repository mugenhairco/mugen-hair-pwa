// e2e/live-chat-status-swipe.spec.js — Widget Live Chat (Tahap 1 ala WhatsApp):
//  * status kirim: jam (menunggu) -> centang 1 (terkirim) / tanda seru (gagal, ketuk = kirim ulang)
//  * balas dengan GESER KE KANAN pada bubble (tombol "Balas" dihapus)
//  * pil tanggal "Hari ini" / "Kemarin" / "Sen, 28 Des"; keterangan waktu di bubble = jam saja
// API Live Chat di-mock (tidak butuh WhatsApp sungguhan).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const NOMOR = "628111222333";
const iso = (d) => d.toISOString().slice(0, 19); // dipakai apa adanya oleh widget (lokal)
function lokal(tahun, bulan, tgl, jam, menit) {
  const p = (n) => String(n).padStart(2, "0");
  return `${tahun}-${p(bulan)}-${p(tgl)}T${p(jam)}:${p(menit)}:00`;
}

async function siapkan(page, { pesan }) {
  await page.route("**/api/live-chat/kontak", (r) => r.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify([{ nomor_wa: NOMOR, nama_kontak: "Budi", preview: "halo", waktu_terakhir: lokal(2020, 3, 5, 9, 7), belum_dibuka: 0, penting: false }]),
  }));
  await page.route(`**/api/live-chat/pesan/${NOMOR}`, (r) => r.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify(pesan),
  }));
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(800);
  await page.locator(".rfc-fab").click();
  await page.locator(".rfc-k-item").first().click();
  await expect(page.locator(".rfc-thread .live-chat-bubble").first()).toBeVisible();
}

test.describe("Live Chat widget — tanggal, jam, status kirim", () => {
  test("pil tanggal ala WhatsApp, jam saja di bubble, tanpa tombol Balas, riwayat keluar = centang 1", async ({ page }) => {
    const sekarang = new Date();
    await siapkan(page, {
      pesan: [
        { id: 1, arah: "masuk", jenis: "teks", isi_teks: "pesan lama", waktu: lokal(2020, 3, 5, 9, 7) },
        { id: 2, arah: "keluar", jenis: "teks", isi_teks: "balasan lama", waktu: lokal(2020, 3, 5, 9, 9) },
        { id: 3, arah: "masuk", jenis: "teks", isi_teks: "pesan hari ini", waktu: lokal(sekarang.getFullYear(), sekarang.getMonth() + 1, sekarang.getDate(), 14, 5) },
      ],
    });
    const pil = await page.locator(".rfc-hari span").allTextContents();
    expect(pil).toEqual(["Kam, 5 Mar 2020", "Hari ini"]);
    const jam = await page.locator(".rfc-thread .live-chat-bubble-waktu span:first-child").allTextContents();
    expect(jam).toEqual(["09:07", "09:09", "14:05"]); // jam saja, tanpa tanggal
    await expect(page.locator(".live-chat-bubble-reply-btn")).toHaveCount(0);
    // hanya pesan keluar yang punya ikon status; riwayat = terkirim (centang 1)
    await expect(page.locator(".rfc-thread .live-chat-status")).toHaveCount(1);
    await expect(page.locator(".rfc-thread .live-chat-status--terkirim")).toHaveCount(1);
  });

  test("kirim: bubble langsung muncul dengan jam (menunggu) lalu centang 1; kotak ketik langsung kosong", async ({ page }) => {
    await siapkan(page, { pesan: [{ id: 1, arah: "masuk", jenis: "teks", isi_teks: "halo", waktu: lokal(2020, 3, 5, 9, 7) }] });
    let lepas;
    const tahan = new Promise((res) => { lepas = res; });
    await page.route(`**/api/live-chat/kirim/${NOMOR}`, async (r) => {
      await tahan;
      await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await page.locator(".rfc-input-bar textarea").fill("siap kak");
    await page.locator(".rfc-send-btn").click();
    const baru = page.locator(".rfc-thread .live-chat-bubble--keluar").last();
    await expect(baru).toContainText("siap kak");
    await expect(baru.locator(".live-chat-status--menunggu")).toHaveCount(1); // ikon jam
    await expect(page.locator(".rfc-input-bar textarea")).toHaveValue("");
    lepas();
    await expect(baru.locator(".live-chat-status--terkirim")).toHaveCount(1);
  });

  test("gagal kirim: tanda seru; ketuk = kirim ulang sampai terkirim", async ({ page }) => {
    await siapkan(page, { pesan: [{ id: 1, arah: "masuk", jenis: "teks", isi_teks: "halo", waktu: lokal(2020, 3, 5, 9, 7) }] });
    let gagal = true;
    await page.route(`**/api/live-chat/kirim/${NOMOR}`, (r) => gagal
      ? r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "WhatsApp terputus" }) })
      : r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await page.locator(".rfc-input-bar textarea").fill("coba kirim");
    await page.locator(".rfc-send-btn").click();
    const baru = page.locator(".rfc-thread .live-chat-bubble--keluar").last();
    await expect(baru.locator(".live-chat-status--gagal")).toHaveCount(1);
    gagal = false;
    await baru.locator(".live-chat-status--gagal").click();
    await expect(baru.locator(".live-chat-status--terkirim")).toHaveCount(1);
  });
});

test.describe("Live Chat widget — klik 2 kali untuk membalas (tanpa layar sentuh)", () => {
  test("klik 2 kali pada bubble (mouse) memulai balasan; klik 1 kali tidak", async ({ page }) => {
    await siapkan(page, { pesan: [{ id: 1, arah: "masuk", jenis: "teks", isi_teks: "pesan pelanggan", waktu: lokal(2020, 3, 5, 9, 7) }] });
    const bubble = page.locator(".rfc-thread .live-chat-bubble--masuk").first();
    await bubble.click();
    await expect(page.locator(".rfc-reply-preview-isi")).toHaveCount(0);
    await bubble.dblclick();
    await expect(page.locator(".rfc-reply-preview-isi")).toHaveText("pesan pelanggan");
  });
});

test.describe("Live Chat widget — geser kanan untuk membalas", () => {
  test.use({ hasTouch: true });

  async function geser(page, bubble, jarak) {
    const kotak = await bubble.boundingBox();
    const x = kotak.x + kotak.width / 2, y = kotak.y + kotak.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const kirim = (type, dx) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: x + dx, y }] });
    await kirim("touchStart", 0);
    for (let dx = 8; dx <= jarak; dx += 8) await kirim("touchMove", dx);
    await kirim("touchEnd", 0);
    await cdp.detach();
  }

  test("geser cukup jauh -> mulai membalas; geser pendek -> tidak", async ({ page }) => {
    await siapkan(page, { pesan: [{ id: 1, arah: "masuk", jenis: "teks", isi_teks: "pesan pelanggan", waktu: lokal(2020, 3, 5, 9, 7) }] });
    const bubble = page.locator(".rfc-thread .live-chat-bubble--masuk").first();
    await geser(page, bubble, 24); // pendek
    await expect(page.locator(".rfc-reply-preview")).toBeHidden(); // bar balas tidak tampil sebelum ada balasan (bukan bar ungu kosong)
    await geser(page, bubble, 100); // melewati ambang
    await expect(page.locator(".rfc-reply-preview")).toBeVisible();
    await expect(page.locator(".rfc-reply-preview-isi")).toHaveText("pesan pelanggan");
    // bubble kembali ke posisi semula setelah dilepas
    await expect.poll(() => bubble.evaluate((el) => el.style.transform || "")).toBe("");
  });
});
