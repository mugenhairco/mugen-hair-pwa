// e2e/desktop-app-layar-penuh.spec.js — Aplikasi desktop Rivoir (Electron,
// desktop-app/src/main.js) harus langsung dibuka layar penuh supaya title bar
// (logo R + nama jendela) tidak tampil. Cek berbasis sumber (Electron tidak
// dijalankan di CI).
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const sumber = fs.readFileSync(path.join(__dirname, "../../desktop-app/src/main.js"), "utf8");

test("jendela desktop dibuat dengan fullscreen: true", () => {
  const blok = sumber.slice(sumber.indexOf("new BrowserWindow({"), sumber.indexOf("webPreferences"));
  expect(blok).toMatch(/fullscreen:\s*true/);
});

test("state jendela tidak ditimpa ukuran layar penuh", () => {
  expect(sumber).toMatch(/function simpanState[\s\S]*?isFullScreen\(\)\) return;/);
  expect(sumber).toMatch(/!jendela\.isFullScreen\(\)\) jendela\._batasNormal/);
});

test("menu Layar Penuh (F11) tetap tersedia untuk keluar/masuk", () => {
  expect(sumber).toMatch(/role:\s*"togglefullscreen"/);
});
