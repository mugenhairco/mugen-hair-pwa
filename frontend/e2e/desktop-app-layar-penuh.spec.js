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

// ---- Ikon tray: menutup jendela hanya menyembunyikan ke tray ----
test("tray: ada ikon tray dengan menu Buka Rivoir / Keluar", () => {
  expect(sumber).toMatch(/new Tray\(/);
  expect(sumber).toMatch(/label:\s*"Buka Rivoir"/);
  expect(sumber).toMatch(/label:\s*"Keluar"/);
  expect(sumber).toMatch(/setLoginItemSettings/);
});

test("tray: menutup jendela (X/Alt+F4) disembunyikan, bukan keluar; Keluar sungguhan lewat flag", () => {
  expect(sumber).toMatch(/jendela\.on\("close",[\s\S]*?e\.preventDefault\(\);\s*jendela\.hide\(\)/);
  expect(sumber).toMatch(/before-quit"[\s\S]*?sedangKeluar = true/);
  expect(sumber).toMatch(/backgroundThrottling:\s*false/);
});

test("tray: klik pemberitahuan memunculkan jendela lewat preload (rivoir:tampilkan)", () => {
  const preload = fs.readFileSync(path.join(__dirname, "../../desktop-app/src/preload.js"), "utf8");
  expect(preload).toMatch(/tampilkan:\s*\(\)\s*=>\s*ipcRenderer\.send\("rivoir:tampilkan"\)/);
  expect(sumber).toMatch(/ipcMain\.on\("rivoir:tampilkan"/);
  const stream = fs.readFileSync(path.join(__dirname, "../app/js/desktop_stream.js"), "utf8");
  const booking = fs.readFileSync(path.join(__dirname, "../app/js/booking_notif.js"), "utf8");
  expect(stream).toMatch(/rivoirDesktop\.tampilkan/);
  expect(booking).toMatch(/rivoirDesktop\.tampilkan/);
});

// ---- Suara notifikasi: tanpa "kresek" di aplikasi desktop ----
test("suara: pemberitahuan sistem dibisukan (hanya chime Rivoir yang berbunyi)", () => {
  const stream = fs.readFileSync(path.join(__dirname, "../app/js/desktop_stream.js"), "utf8");
  const booking = fs.readFileSync(path.join(__dirname, "../app/js/booking_notif.js"), "utf8");
  expect(stream).toMatch(/new Notification\([^)]*\{\s*silent:\s*true/);
  expect(booking).toMatch(/new Notification\("Booking baru",\s*\{\s*silent:\s*true/);
});

test("suara: Electron tidak suspend/resume context tiap bunyi; chat lewat gain master; nada turun ke nol", () => {
  const chat = fs.readFileSync(path.join(__dirname, "../app/js/live_chat_widget.js"), "utf8");
  const booking = fs.readFileSync(path.join(__dirname, "../app/js/booking_notif.js"), "utf8");
  for (const src of [chat, booking]) {
    expect(src).toMatch(/_DESKTOP\s*=\s*\/Electron\\\/\//);
    expect(src).toMatch(/TUNDA_MULAI_S\s*=\s*_DESKTOP \? 0\.08 : 0/);
    expect(src).toMatch(/ctx\.currentTime \+ TUNDA_MULAI_S/);
  }
  expect(chat).toMatch(/GAIN_MASTER\s*=\s*_DESKTOP \? 0\.35 : 1/);
  expect(chat).toMatch(/gain\.connect\(master\)/);
  expect(chat).toMatch(/gainHarmonik\.connect\(master\)/);
  // nada sintetis lewat master; satu-satunya sambungan langsung ke destination = pemutar file desktop (buffer)
  expect((chat.match(/gain\.connect\(ctx\.destination\)/g) || []).length).toBe(1);
  expect(chat).toMatch(/!_DESKTOP && ctx && ctx\.state === "running"\) ctx\.suspend/);
  expect(booking.match(/!_DESKTOP && panggilanAktif <= 0/g).length).toBeGreaterThanOrEqual(3);
  expect(booking).toMatch(/linearRampToValueAtTime\(0, now \+ n\.start \+ n\.dur/);
});
