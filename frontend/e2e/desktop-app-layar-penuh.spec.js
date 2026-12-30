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

test("suara: Electron tidak suspend/resume context tiap bunyi; nada Live Chat berakhir di nol dan lewat master", () => {
  const chat = fs.readFileSync(path.join(__dirname, "../app/js/live_chat_widget.js"), "utf8");
  const booking = fs.readFileSync(path.join(__dirname, "../app/js/booking_notif.js"), "utf8");
  for (const src of [chat, booking]) {
    expect(src).toMatch(/_DESKTOP\s*=\s*\/Electron\\\/\//);
    expect(src).toMatch(/TUNDA_MULAI_S\s*=\s*_DESKTOP \? 0\.08 : 0/);
    expect(src).toMatch(/ctx\.currentTime \+ TUNDA_MULAI_S/);
  }
  // nada Live Chat: semua partial lewat satu master gain, level dijaga < 1.0, berakhir di NOL penuh
  expect(chat).toMatch(/NADA_LEVEL = 1\.6/);
  expect(chat).toMatch(/gain\.connect\(tujuan\)/);
  expect(chat).toMatch(/gain\.gain\.setValueAtTime\(0, mulai \+ p\.tahan\)/);
  expect(chat).toMatch(/!_DESKTOP && ctx && ctx\.state === "running"\) ctx\.suspend/);
  expect(booking.match(/!_DESKTOP && panggilanAktif <= 0/g).length).toBeGreaterThanOrEqual(3);
  expect(booking).toMatch(/linearRampToValueAtTime\(0, now \+ n\.start \+ n\.dur/);
});

// ---- Live Chat: buka PDF/Excel dengan aplikasi bawaan Windows (IPC) ----
test("buka file: preload mengekspos bukaFile dan main.js menyimpan ke folder sementara lalu shell.openPath (jenis dibatasi)", () => {
  const preload = fs.readFileSync(path.join(__dirname, "../../desktop-app/src/preload.js"), "utf8");
  expect(preload).toMatch(/bukaFile:\s*\(nama, isi\)\s*=>\s*ipcRenderer\.invoke\("rivoir:buka-file"/);
  expect(sumber).toMatch(/ipcMain\.handle\("rivoir:buka-file"/);
  expect(sumber).toMatch(/shell\.openPath\(tujuan\)/);
  expect(sumber).toMatch(/\[".pdf", ".xls", ".xlsx", ".jpg", ".jpeg", ".png", ".webp"\]\.includes\(ext\)/);   // hanya jenis yang diizinkan
  expect(sumber).toMatch(/path\.basename\(String\(nama/);                                              // nama file tidak boleh membawa path
  expect(sumber).toMatch(/urlInternal\(event\.senderFrame/);                                            // hanya dari halaman Rivoir
});
