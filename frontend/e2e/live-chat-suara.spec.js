// e2e/live-chat-suara.spec.js — Suara Live Chat memakai data suara TERTANAM
// (js/live_chat_suara.js: PCM 16-bit base64) lewat Web Audio di semua perangkat
// (aplikasi desktop, HP, browser); data tidak ada -> nada sintetis.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");
const fs = require("fs");
const path = require("path");

const baca = (rel) => fs.readFileSync(path.join(__dirname, rel), "utf8");

test("data suara: PCM 16-bit, 1,5-2,5 detik, ukuran wajar, terdaftar di index.html & precache", () => {
  const data = baca("../app/js/live_chat_suara.js");
  const laju = Number((data.match(/sampleRate:\s*(\d+)/) || [])[1]);
  const b64 = (data.match(/pcm16Base64:\s*"([A-Za-z0-9+/=]+)"/) || [])[1];
  expect(laju).toBeGreaterThanOrEqual(22050); // batas bawah createBuffer di Safari lama
  expect(b64).toBeTruthy();
  const byteLen = Buffer.from(b64, "base64").length;
  expect(byteLen % 2).toBe(0);
  const detik = byteLen / 2 / laju;
  expect(detik).toBeGreaterThan(1.5);
  expect(detik).toBeLessThan(2.5);
  expect(data.length).toBeLessThan(200 * 1024);
  const html = baca("../app/index.html");
  expect(html.indexOf("js/live_chat_suara.js")).toBeGreaterThan(-1);
  expect(html.indexOf("js/live_chat_suara.js")).toBeLessThan(html.indexOf("js/live_chat_widget.js")); // data dimuat dulu
  expect(baca("../app/service-worker.js")).toContain('"/app/js/live_chat_suara.js"');
});

test("kode: AudioBuffer dari data tertanam lewat Web Audio, bukan <audio>/fetch, dengan cadangan nada sintetis", () => {
  const kode = baca("../app/js/live_chat_widget.js").replace(/^\s*\/\/.*$/gm, ""); // abaikan komentar
  expect(kode).toMatch(/const bufferSuara = _ambilBufferSuara\(ctx\);\s*if \(bufferSuara\) return _mainkanBufferSuara/);
  expect(kode).toMatch(/ctx\.createBuffer\(1, n, d\.sampleRate\)/);
  expect(kode).toMatch(/ctx\.createBufferSource\(\)/);
  expect(kode).not.toMatch(/new Audio\(/);
  expect(kode).not.toMatch(/decodeAudioData|live_chat_notif/);
  expect(kode).toMatch(/_oscAktifSet\.add\(src\)/); // ikut dihentikan saat logout
});

test("notifikasi pertama sudah memakai suara tertanam (buffer source, tanpa oscillator)", async ({ page }) => {
  await page.addInitScript(() => {
    window.__hitung = { buffer: 0, osc: 0 };
    const A = window.AudioContext || window.webkitAudioContext;
    const cs = A.prototype.createBufferSource, co = A.prototype.createOscillator;
    A.prototype.createBufferSource = function (...a) { window.__hitung.buffer++; return cs.apply(this, a); };
    A.prototype.createOscillator = function (...a) { window.__hitung.osc++; return co.apply(this, a); };
  });
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.MugenLiveChatWidget.mainkanSuaraPesanMasuk());
  await expect.poll(() => page.evaluate(() => window.__hitung.buffer), { timeout: 3000 }).toBe(1);
  expect(await page.evaluate(() => window.__hitung.osc)).toBe(0);
});
