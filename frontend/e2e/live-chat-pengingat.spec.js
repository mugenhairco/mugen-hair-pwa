// e2e/live-chat-pengingat.spec.js — Pengingat bunyi Live Chat (PERMINTAAN Owner, model pengingat booking):
//  * chat masuk yang belum dibuka -> nada dibunyikan ulang tiap 1 MENIT (murni timer lokal di aplikasi)
//  * berhenti begitu chatnya dibuka di Live Chat
//  * berhenti otomatis 60 MENIT sesudah pesan masuk (pengaman: chat sengaja didiamkan)
//  * berhenti juga begitu daftar kontak terbaru menunjukkan chat itu TIDAK punya pesan belum dibaca lagi (sudah dibaca/
//    dibalas dari HP toko atau perangkat lain) -- BUGFIX "suara terus berbunyi walau tidak ada chat belum dibaca"
//  * pesan keluar / thread yang sedang tampil tidak memicu pengingat
// Satu "bunyi" = TEPAT 3 osilator Web Audio (lihat live-chat-suara.spec.js), jadi jumlah bunyi = osilator / 3.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const NOMOR = "6281234567890";
const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

async function mulai(page, { kontak = [] } = {}) {
  await page.addInitScript(() => {
    window.__osc = 0;
    const A = window.AudioContext || window.webkitAudioContext;
    const co = A.prototype.createOscillator;
    A.prototype.createOscillator = function (...a) { window.__osc++; return co.apply(this, a); };
  });
  // Pengingat booking (booking_notif.js) memakai osilator yang sama -- nolkan supaya hitungan murni milik Live Chat.
  await page.route("**/api/booking/belum-dikonfirmasi", (r) => r.fulfill(json({ jumlah: 0 })));
  await page.route("**/api/live-chat/kontak", (r) => r.fulfill(json(kontak)));
  await page.route("**/api/live-chat/pesan/**", (r) => r.fulfill(json({ pesan: [], ada_lebih_lama: false, ada_lebih_baru: false })));
  await page.clock.install();
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(500);
  // Daftar kontak dimuat sekali saat BOOT dengan sesi tersimpan (init()) -- muat ulang halaman supaya kasus
  // "aplikasi dibuka saat ada chat belum dibuka" benar-benar lewat jalur boot itu.
  if (kontak.length) { await page.reload({ waitUntil: "networkidle" }); await page.waitForTimeout(800); }
  await page.evaluate(() => { window.__osc = 0; });
}

const bunyi = async (page) => Math.round((await page.evaluate(() => window.__osc)) / 3);
const menit = async (page, n) => { for (let i = 0; i < n; i++) { await page.clock.runFor(60000); await page.waitForTimeout(40); } };
const masuk = (page, arah = "masuk") => page.evaluate(([n, a]) => window.MugenLiveChatWidget.suntikPesanMasuk({ nomor_wa: n, arah: a }), [NOMOR, arah]);

test.describe("Live Chat — pengingat bunyi", () => {
  test("chat masuk belum dibuka -> berbunyi ulang tiap 1 menit", async ({ page }) => {
    await mulai(page);
    await masuk(page);
    expect(await bunyi(page)).toBe(0);          // bunyi PERTAMA urusan push (app.js), bukan timer ini
    await menit(page, 1);
    await expect.poll(() => bunyi(page)).toBe(1);
    await menit(page, 2);
    await expect.poll(() => bunyi(page)).toBe(3);
  });

  test("chat dibuka di Live Chat -> bunyi berhenti", async ({ page }) => {
    await mulai(page);
    await masuk(page);
    await menit(page, 1);
    await expect.poll(() => bunyi(page)).toBe(1);
    await page.evaluate((n) => window.MugenLiveChatWidget.bukaKontak(n), NOMOR);
    await menit(page, 3);
    expect(await bunyi(page)).toBe(1);
  });

  test("membuka chat LAIN tidak menghentikan pengingat chat yang belum dibuka", async ({ page }) => {
    await mulai(page);
    await masuk(page);
    await page.evaluate(() => window.MugenLiveChatWidget.tandaiDibukaUntukPengingat("6289999"));
    await menit(page, 2);
    await expect.poll(() => bunyi(page)).toBe(2);
  });

  test("lewat 60 menit tidak dibuka -> bunyi dihilangkan (chat masuk 55 menit lalu: tepat 4 bunyi lagi, lalu senyap)", async ({ page }) => {
    // Nada diputar lewat antrean FIFO yang menunggu nada selesai (~1,9 dtk WAKTU NYATA, bukan waktu jam palsu), jadi
    // jendela 60 menit diuji lewat chat yang SUDAH 55 menit belum dibuka saat aplikasi dibuka -- sisa 5 menit = 4 bunyi
    // (menit ke-1..4; pada menit ke-5 umurnya genap 60 menit -> dihapus, tidak berbunyi).
    const lalu = new Date(Date.now() - 55 * 60000).toISOString();
    await mulai(page, { kontak: [{ nomor_wa: NOMOR, nama_kontak: "Lama", preview: "tes", waktu_terakhir: lalu, belum_dibuka: 1, penting: false }] });
    await menit(page, 4);
    await expect.poll(() => bunyi(page), { timeout: 15000 }).toBe(4);
    await menit(page, 8);
    await page.waitForTimeout(3000);
    expect(await bunyi(page)).toBe(4);
  });

  test("pesan baru dari nomor yang sama memulai ulang jendela 60 menit", async ({ page }) => {
    await mulai(page);
    await masuk(page);
    await menit(page, 50);
    await masuk(page);                           // pesan baru di menit ke-50
    await menit(page, 30);                       // menit ke-80: pesan pertama sudah >60 menit, pesan baru baru 30 menit
    const sebelum = await bunyi(page);
    await menit(page, 2);
    await expect.poll(() => bunyi(page)).toBe(sebelum + 2);
  });

  test("chat sudah tidak punya pesan belum dibaca (dibaca/dibalas dari HP toko, badge 0) -> bunyi berhenti", async ({ page }) => {
    const baru = new Date(Date.now() - 60000).toISOString();
    await mulai(page, { kontak: [{ nomor_wa: NOMOR, nama_kontak: "Budi", preview: "tes", waktu_terakhir: baru, belum_dibuka: 1, penting: false }] });
    await menit(page, 1);
    await expect.poll(() => bunyi(page), { timeout: 15000 }).toBe(1);             // masih ada belum dibaca -> terus berbunyi
    // chat dibaca/dibalas dari HP toko: daftar kontak terbaru melaporkan belum_dibuka = 0
    await page.route("**/api/live-chat/kontak", (r) => r.fulfill(json([{ nomor_wa: NOMOR, nama_kontak: "Budi", preview: "tes", waktu_terakhir: baru, belum_dibuka: 0, penting: false }])));
    await masuk(page, "keluar");                                                    // kabar balasan/dibaca -> widget memuat ulang daftar kontak
    await page.waitForTimeout(300);
    await menit(page, 4);
    expect(await bunyi(page)).toBe(1);                                              // tidak berbunyi lagi
  });

  test("chat LAIN yang sudah tidak belum dibaca tidak menghentikan pengingat chat yang masih belum dibaca", async ({ page }) => {
    const baru = new Date(Date.now() - 60000).toISOString();
    await mulai(page, { kontak: [
      { nomor_wa: NOMOR, nama_kontak: "Budi", preview: "tes", waktu_terakhir: baru, belum_dibuka: 1, penting: false },
      { nomor_wa: "6289999", nama_kontak: "Sari", preview: "ok", waktu_terakhir: baru, belum_dibuka: 0, penting: false },
    ] });
    await menit(page, 2);
    await expect.poll(() => bunyi(page), { timeout: 15000 }).toBe(2);
  });

  test("pesan KELUAR tidak memicu pengingat", async ({ page }) => {
    await mulai(page);
    await masuk(page, "keluar");
    await menit(page, 3);
    expect(await bunyi(page)).toBe(0);
  });

  test("aplikasi dibuka saat ada chat belum dibuka yang masuk <60 menit lalu -> pengingat langsung lanjut; chat lama (>60 menit) tidak", async ({ page }) => {
    const iso = (menitLalu) => new Date(Date.now() - menitLalu * 60000).toISOString();
    await mulai(page, { kontak: [
      { nomor_wa: NOMOR, nama_kontak: "Baru", preview: "halo", waktu_terakhir: iso(10), belum_dibuka: 2, penting: false },
      { nomor_wa: "6280000", nama_kontak: "Lama", preview: "tes", waktu_terakhir: iso(180), belum_dibuka: 1, penting: false },
    ] });
    await menit(page, 2);
    await expect.poll(() => bunyi(page)).toBe(2);   // hanya SATU chat yang dihitung, bukan 1 bunyi per kontak
    await page.evaluate((n) => window.MugenLiveChatWidget.tandaiDibukaUntukPengingat(n), NOMOR);
    await menit(page, 3);
    expect(await bunyi(page)).toBe(2);              // chat lama >60 menit tidak pernah ikut berbunyi
  });

  test("kode: tanpa cron; tiap bunyi hanya memuat ulang daftar kontak SEKALI (lewat _muatKontak) sebelum berbunyi", async () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs.readFileSync(path.join(__dirname, "../app/js/live_chat_widget.js"), "utf8").replace(/^\s*\/\/.*$/gm, "");
    const fn = src.match(/async function _tickPengingat\(\) \{[\s\S]*?\n  \}/)[0];
    expect(fn).not.toMatch(/MugenApi|fetch\(|setInterval/);          // tidak memanggil jaringan langsung; satu-satunya jalur = _muatKontak()
    expect((fn.match(/_muatKontak\(\)/g) || []).length).toBe(1);     // tepat satu muat ulang per bunyi
    expect(src).toMatch(/PENGINGAT_JEDA_MS = 60000/);
    expect(src).toMatch(/PENGINGAT_BATAS_MS = 60 \* 60000/);
    expect(fs.existsSync(path.join(__dirname, "../../backend/app/routers/cron_live_chat_pengingat.py"))).toBe(false);
  });

  test("bunyi pengingat memuat ulang daftar kontak dulu: chat yang ternyata sudah dibaca dari HP toko (tanpa ada kabar ke aplikasi) TIDAK berbunyi lagi", async ({ page }) => {
    const baru = new Date(Date.now() - 60000).toISOString();
    await mulai(page, { kontak: [{ nomor_wa: NOMOR, nama_kontak: "Budi", preview: "tes", waktu_terakhir: baru, belum_dibuka: 1, penting: false }] });
    await menit(page, 1);
    await expect.poll(() => bunyi(page), { timeout: 15000 }).toBe(1);             // masih belum dibaca -> berbunyi
    // dibaca dari HP toko: TIDAK ada event apa pun ke aplikasi, hanya data server yang berubah
    await page.route("**/api/live-chat/kontak", (r) => r.fulfill(json([{ nomor_wa: NOMOR, nama_kontak: "Budi", preview: "tes", waktu_terakhir: baru, belum_dibuka: 0, penting: false }])));
    await menit(page, 3);
    await page.waitForTimeout(500);
    expect(await bunyi(page)).toBe(1);                                              // tick berikutnya memuat ulang lalu diam
  });
});
