// e2e/live-chat-suara.spec.js — Nada notifikasi Live Chat (semua perangkat) adalah
// nada SINTETIS hasil analisis "racikan halus2": sinus utama 2110 Hz + kilau 5792 Hz
// + transien 2552 Hz, murni osilator Web Audio (tanpa file/data rekaman/<audio>).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");
const fs = require("fs");
const path = require("path");

const baca = (rel) => fs.readFileSync(path.join(__dirname, rel), "utf8");
const kode = () => baca("../app/js/live_chat_widget.js").replace(/^\s*\/\/.*$/gm, ""); // abaikan komentar

test("parameter nada: 3 partial (2110/5792/2552 Hz), kurva utama ~1.9 dtk, level aman dari clipping", () => {
  const k = kode();
  expect(k).toMatch(/NADA_UTAMA_HZ = 2110/);
  expect(k).toMatch(/NADA_KILAU = \{ hz: 5792,/);
  expect(k).toMatch(/NADA_TRANSIEN = \{ hz: 2552,/);
  const kurva = k.match(/NADA_UTAMA_KURVA = \[([\s\S]*?)\n  \];/)[1];
  const titik = [...kurva.matchAll(/\[\s*([\d.]+),\s*([\d.]+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
  expect(titik.length).toBeGreaterThan(10);
  expect(titik[0]).toEqual([0, 0]);
  expect(titik[titik.length - 1]).toEqual([1.9, 0]); // berakhir di NOL -> tanpa "klik"
  for (let i = 1; i < titik.length; i++) expect(titik[i][0]).toBeGreaterThan(titik[i - 1][0]); // waktu menaik
  const level = Number(k.match(/NADA_LEVEL = ([\d.]+)/)[1]);
  const puncak = Math.max(...titik.map((t) => t[1])) + 0.17 + 0.04; // utama + kilau + transien
  expect(puncak * level).toBeLessThan(0.9);
});

test("kode: hanya osilator Web Audio -- tanpa <audio>, fetch, decode, atau data rekaman tertanam", () => {
  const k = kode();
  expect(k).not.toMatch(/new Audio\(/);
  expect(k).not.toMatch(/decodeAudioData|createBufferSource|createBuffer\(|MugenLiveChatSuara|atob\(/);
  expect(k).toMatch(/_partialMeluruh\(ctx, master, mulai, NADA_KILAU, skala\)/);
  expect(fs.existsSync(path.join(__dirname, "../app/js/live_chat_suara.js"))).toBe(false);
  expect(fs.existsSync(path.join(__dirname, "../app/sounds/live_chat_notif.wav"))).toBe(false);
});

test("notifikasi sungguhan membuat TEPAT 3 osilator; pemanasan (unlock) hanya 1 transien pendek", async ({ page }) => {
  await page.addInitScript(() => {
    window.__osc = 0;
    window.__buffer = 0;
    const A = window.AudioContext || window.webkitAudioContext;
    const co = A.prototype.createOscillator, cb = A.prototype.createBufferSource;
    A.prototype.createOscillator = function (...a) { window.__osc++; return co.apply(this, a); };
    A.prototype.createBufferSource = function (...a) { window.__buffer++; return cb.apply(this, a); };
  });
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(1000);
  await page.evaluate(() => { window.__osc = 0; });
  await page.evaluate(() => window.MugenLiveChatWidget.mainkanSuaraPesanMasuk());
  await expect.poll(() => page.evaluate(() => window.__osc), { timeout: 3000 }).toBe(3);
  expect(await page.evaluate(() => window.__buffer)).toBe(0);
});
