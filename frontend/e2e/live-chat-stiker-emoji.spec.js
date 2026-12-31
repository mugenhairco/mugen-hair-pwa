// e2e/live-chat-stiker-emoji.spec.js — Live Chat widget: STIKER masuk + pemilih EMOJI (PERMINTAAN Owner).
//  * stiker (jenis 'gambar' + file_nama_asli 'stiker') tampil langsung sebagai gambar kecil tanpa latar bubble,
//    tanpa thumbnail/lightbox; stiker yang sudah dihapus otomatis menampilkan keterangan
//  * kutipan balasan atas stiker berlabel "🙂 Stiker"
//  * tombol emoji membuka panel, emoji disisipkan di posisi kursor, tab kategori, Esc / klik luar menutup
// API Live Chat di-mock (tanpa WhatsApp sungguhan).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const NOMOR = "628111222333";
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const lokal = (th, bl, tg, j, m) => { const p = (n) => String(n).padStart(2, "0"); return `${th}-${p(bl)}-${p(tg)}T${p(j)}:${p(m)}:00`; };

async function siapkan(page, pesan) {
  const diminta = { penuh: [], thumb: [] };
  await page.route("**/api/live-chat/kontak", (r) => r.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify([{ nomor_wa: NOMOR, nama_kontak: "Budi", preview: "🙂 Stiker", waktu_terakhir: lokal(2020, 3, 5, 9, 7), belum_dibuka: 0, penting: false }]),
  }));
  await page.route(new RegExp(`/api/live-chat/pesan/${NOMOR}(\\?.*)?$`), (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(pesan) }));
  await page.route("**/api/live-chat/media/kuota", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ terpakai: 0, batas: 20971520, sisa: 20971520 }) }));
  await page.route("**/api/live-chat/gambar/*/thumbnail", (r) => { diminta.thumb.push(r.request().url()); return r.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 }); });
  await page.route(/\/api\/live-chat\/gambar\/\d+$/, (r) => { diminta.penuh.push(r.request().url()); return r.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 }); });
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(800);
  await page.locator(".rfc-fab").click();
  await page.locator(".rfc-k-item").first().click();
  await expect(page.locator(".rfc-thread .live-chat-bubble").first()).toBeVisible();
  return diminta;
}

const THREAD = [
  { id: 1, arah: "masuk", jenis: "gambar", file_nama_asli: "stiker", waktu: lokal(2020, 3, 5, 9, 1), gambar_dihapus_otomatis: 0 },
  { id: 2, arah: "masuk", jenis: "gambar", waktu: lokal(2020, 3, 5, 9, 2), gambar_dihapus_otomatis: 0 },
  { id: 3, arah: "masuk", jenis: "gambar", file_nama_asli: "stiker", waktu: lokal(2020, 3, 5, 9, 3), gambar_dihapus_otomatis: 1 },
  { id: 4, arah: "keluar", jenis: "teks", isi_teks: "Siap kak 👍", waktu: lokal(2020, 3, 5, 9, 4), status_kirim: "terkirim",
    balas_ke_pesan_id: 1, balas_ke_preview_jenis: "teks", balas_ke_preview_teks: "🙂 Stiker", balas_ke_gambar_dihapus: false },
];

test.describe("Live Chat — stiker masuk", () => {
  test("stiker tampil langsung sebagai gambar kecil (tanpa thumbnail/lightbox), foto biasa tetap lazy", async ({ page }) => {
    const diminta = await siapkan(page, THREAD);
    await expect(page.locator(".live-chat-stiker")).toHaveCount(1);
    await expect(page.locator(".live-chat-bubble--stiker")).toHaveCount(1); // hanya stiker aktif yang tanpa latar; keterangan "dihapus" tetap di bubble biasa
    const ukuran = await page.locator(".live-chat-stiker").evaluate((e) => ({ w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height }));
    expect(ukuran.w).toBeLessThanOrEqual(130); expect(ukuran.h).toBeLessThanOrEqual(130);
    // stiker: file penuh langsung diminta, TANPA thumbnail; foto biasa: thumbnail saja (penuh baru saat diklik)
    expect(diminta.penuh.filter((u) => /\/gambar\/1$/.test(u)).length).toBe(1);
    expect(diminta.thumb.filter((u) => /\/gambar\/1\/thumbnail$/.test(u)).length).toBe(0);
    expect(diminta.thumb.filter((u) => /\/gambar\/2\/thumbnail$/.test(u)).length).toBe(1);
    expect(diminta.penuh.filter((u) => /\/gambar\/2$/.test(u)).length).toBe(0);
    // stiker tidak membuka lightbox saat diklik
    await page.locator(".live-chat-stiker").click();
    await expect(page.locator(".rfc-lightbox")).toHaveCount(0);
    // stiker yang sudah dihapus otomatis -> keterangan, tanpa permintaan jaringan
    await expect(page.locator(".live-chat-bubble-img-dihapus")).toContainText("Stiker sudah dihapus otomatis");
    expect(diminta.penuh.filter((u) => /\/gambar\/3$/.test(u)).length).toBe(0);
  });

  test("kutipan balasan atas stiker berlabel 🙂 Stiker", async ({ page }) => {
    await siapkan(page, THREAD);
    await expect(page.locator(".live-chat-bubble-quote-teks").first()).toHaveText("🙂 Stiker");
  });
});

test.describe("Live Chat — pemilih emoji", () => {
  const mulai = (page) => siapkan(page, [{ id: 1, arah: "masuk", jenis: "teks", isi_teks: "halo", waktu: lokal(2020, 3, 5, 9, 7) }]);

  test("tombol emoji membuka panel; emoji disisipkan di posisi kursor dan panel tetap terbuka", async ({ page }) => {
    await mulai(page);
    const kotak = page.locator(".rfc-input-bar textarea");
    const panel = page.locator(".rfc-emoji-panel");
    await expect(panel).toBeHidden();
    await kotak.fill("HaloKak");
    await kotak.evaluate((e) => { e.focus(); e.setSelectionRange(4, 4); });   // kursor di antara "Halo" dan "Kak"
    await page.locator(".rfc-emoji-btn").click();
    await expect(panel).toBeVisible();
    expect(await panel.locator(".rfc-emoji-item").count()).toBeGreaterThan(40);
    await panel.locator(".rfc-emoji-item").first().click();
    await expect(kotak).toHaveValue("Halo😀Kak");
    await panel.locator(".rfc-emoji-item").nth(1).click();
    await expect(kotak).toHaveValue("Halo😀😃Kak");
    await expect(panel).toBeVisible();
  });

  test("tab kategori mengganti isi; Esc dan klik di luar menutup panel", async ({ page }) => {
    await mulai(page);
    await page.locator(".rfc-emoji-btn").click();
    const panel = page.locator(".rfc-emoji-panel");
    await expect(panel.locator(".rfc-emoji-tab-btn.aktif")).toHaveCount(1);
    const pertamaSebelum = await panel.locator(".rfc-emoji-item").first().textContent();
    await panel.locator(".rfc-emoji-tab-btn").nth(2).click();                 // Hati & simbol
    await expect(panel.locator(".rfc-emoji-item").first()).not.toHaveText(pertamaSebelum);
    await expect(panel.locator(".rfc-emoji-item").first()).toHaveText("❤️");
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await page.locator(".rfc-emoji-btn").click();
    await expect(panel).toBeVisible();
    await page.locator(".rfc-thread").click({ position: { x: 4, y: 4 } });    // klik di luar panel
    await expect(panel).toBeHidden();
  });

  test("panel berada tepat di atas kotak ketik dan tidak melebihi lebar panel Live Chat", async ({ page }) => {
    await mulai(page);
    await page.locator(".rfc-emoji-btn").click();
    const panel = await page.locator(".rfc-emoji-panel").boundingBox();
    const bar = await page.locator(".rfc-input-bar").boundingBox();
    const induk = await page.locator(".rfc-panel").boundingBox();
    expect(panel.y + panel.height).toBeLessThanOrEqual(bar.y + 1);
    expect(panel.x).toBeGreaterThanOrEqual(induk.x - 1);
    expect(panel.x + panel.width).toBeLessThanOrEqual(induk.x + induk.width + 1);
  });
});
