// e2e/live-chat-suara-desktop.spec.js — Suara Live Chat di APLIKASI DESKTOP
// memakai file sounds/live_chat_notif.wav lewat Web Audio di semua perangkat
// (aplikasi desktop, HP, browser); gagal memuat -> nada sintetis.
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const sumber = fs.readFileSync(path.join(__dirname, "../app/js/live_chat_widget.js"), "utf8");
const sw = fs.readFileSync(path.join(__dirname, "../app/service-worker.js"), "utf8");

test("file suara ada, WAV 16-bit mono, 1,5-2,5 detik, dan terdaftar di precache", () => {
  const buf = fs.readFileSync(path.join(__dirname, "../app/sounds/live_chat_notif.wav"));
  expect(buf.toString("ascii", 0, 4)).toBe("RIFF");
  expect(buf.toString("ascii", 8, 12)).toBe("WAVE");
  const kanal = buf.readUInt16LE(22), laju = buf.readUInt32LE(24), bit = buf.readUInt16LE(34);
  expect(kanal).toBe(1);
  expect(bit).toBe(16);
  const detik = (buf.length - 44) / (laju * kanal * (bit / 8));
  expect(detik).toBeGreaterThan(1.5);
  expect(detik).toBeLessThan(2.5);
  expect(buf.length).toBeLessThan(200 * 1024);
  expect(sw).toContain('"/app/sounds/live_chat_notif.wav"');
});

test("kode: file dimuat/diputar lewat Web Audio di semua perangkat, bukan elemen <audio>, dengan cadangan nada sintetis", () => {
  expect(sumber).toMatch(/if \(_bufferSuara\) return _mainkanBufferSuara/);
  expect(sumber).toMatch(/function _muatBufferSuara\(ctx\) \{\s*if \(_bufferSuara/);
  expect(sumber).not.toMatch(/_bufferSuara\s*&&\s*_DESKTOP|_DESKTOP\s*&&\s*_bufferSuara/); // tidak lagi khusus desktop
  expect(sumber).toMatch(/_muatBufferSuara\(ctx\);\s*return new Promise/); // belum termuat -> nada sintetis
  expect(sumber).toMatch(/ctx\.createBufferSource\(\)/);
  expect(sumber).toMatch(/decodeAudioData/);
  const kode = sumber.replace(/^\s*\/\/.*$/gm, ""); // abaikan komentar
  expect(kode).not.toMatch(/new Audio\(/);
  expect(sumber).toMatch(/_oscAktifSet\.add\(src\)/); // ikut dihentikan saat logout
});

test("file suara bisa diunduh dan didecode Web Audio (Chromium)", async ({ page, baseURL }) => {
  await page.goto("/app/");
  const hasil = await page.evaluate(async () => {
    const r = await fetch("sounds/live_chat_notif.wav");
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const buf = await ctx.decodeAudioData(await r.arrayBuffer());
    return { status: r.status, tipe: r.headers.get("content-type"), durasi: buf.duration, kanal: buf.numberOfChannels };
  });
  expect(hasil.status).toBe(200);
  expect(hasil.kanal).toBe(1);
  expect(hasil.durasi).toBeGreaterThan(1.5);
  expect(hasil.durasi).toBeLessThan(2.5);
});
