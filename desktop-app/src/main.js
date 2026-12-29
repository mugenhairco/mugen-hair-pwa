// main.js -- proses utama aplikasi desktop Rivoir (Electron).
//
// Pembungkus TIPIS: jendela ini memuat https://rivoirsett.com/app/ langsung
// (sama seperti membuka PWA di browser), JADI setiap deploy frontend/backend
// otomatis terlihat tanpa perlu build ulang aplikasi desktop. Tidak ada
// salinan frontend/ di sini.
const { app, BrowserWindow, Menu, shell, ipcMain, screen } = require("electron");
const fs = require("fs");
const path = require("path");

const START_URL = process.env.RIVOIR_URL || "https://rivoirsett.com/app/";
const HOST_INTERNAL = /^(?:[a-z0-9-]+\.)*rivoirsett\.com$/i;

let jendela = null;

function urlInternal(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "file:") return true; // offline.html lokal
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    if (process.env.RIVOIR_URL) return u.origin === new URL(START_URL).origin; // mode pengembangan
    return u.protocol === "https:" && HOST_INTERNAL.test(u.hostname);
  } catch (e) {
    return false;
  }
}

function bukaDiBrowser(url) {
  try {
    const u = new URL(url);
    if (["https:", "http:", "mailto:", "tel:"].includes(u.protocol)) shell.openExternal(url);
  } catch (e) { /* abaikan URL tidak valid */ }
}

// ---- ukuran/posisi jendela diingat antar-sesi ----
function berkasState() {
  return path.join(app.getPath("userData"), "window-state.json");
}
function bacaState() {
  try {
    const s = JSON.parse(fs.readFileSync(berkasState(), "utf8"));
    const area = screen.getDisplayMatching({ x: s.x || 0, y: s.y || 0, width: s.width || 100, height: s.height || 100 }).workArea;
    const dalamLayar = s.x >= area.x - 20 && s.y >= area.y - 20 && s.x < area.x + area.width && s.y < area.y + area.height;
    return { width: s.width || 1280, height: s.height || 820, x: dalamLayar ? s.x : undefined, y: dalamLayar ? s.y : undefined, maksimal: !!s.maksimal };
  } catch (e) {
    return { width: 1280, height: 820, maksimal: false };
  }
}
function simpanState(win) {
  try {
    // Aplikasi selalu dibuka layar penuh: batas jendela saat layar penuh = ukuran
    // layar, BUKAN ukuran jendela normal -> jangan menimpa state yang tersimpan.
    if (win.isFullScreen()) return;
    const maksimal = win.isMaximized();
    const b = maksimal ? (win._batasNormal || win.getNormalBounds()) : win.getBounds();
    fs.writeFileSync(berkasState(), JSON.stringify({ ...b, maksimal }));
  } catch (e) { /* tidak kritis */ }
}

function buatMenu() {
  const adaMac = process.platform === "darwin";
  const templat = [
    ...(adaMac ? [{ role: "appMenu" }] : []),
    {
      label: "Rivoir",
      submenu: [
        { label: "Muat Ulang", accelerator: "CmdOrCtrl+R", click: () => jendela && jendela.webContents.reload() },
        { label: "Beranda Aplikasi", accelerator: "CmdOrCtrl+Shift+H", click: () => jendela && jendela.loadURL(START_URL) },
        { type: "separator" },
        { label: "Buka di Browser", click: () => bukaDiBrowser(jendela ? jendela.webContents.getURL() : START_URL) },
        { type: "separator" },
        adaMac ? { role: "close", label: "Tutup Jendela" } : { role: "quit", label: "Keluar" },
      ],
    },
    { label: "Edit", submenu: [{ role: "undo", label: "Urungkan" }, { role: "redo", label: "Ulangi" }, { type: "separator" }, { role: "cut", label: "Potong" }, { role: "copy", label: "Salin" }, { role: "paste", label: "Tempel" }, { role: "selectAll", label: "Pilih Semua" }] },
    {
      label: "Tampilan",
      submenu: [
        { role: "zoomIn", label: "Perbesar" },
        { role: "zoomOut", label: "Perkecil" },
        { role: "resetZoom", label: "Ukuran Normal" },
        { type: "separator" },
        { role: "togglefullscreen", label: "Layar Penuh" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(templat));
}

function buatJendela() {
  const st = bacaState();
  jendela = new BrowserWindow({
    width: st.width,
    height: st.height,
    x: st.x,
    y: st.y,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: "Rivoir",
    icon: path.join(__dirname, "icon.png"),
    backgroundColor: "#F5F7FA",
    autoHideMenuBar: true,
    // Langsung layar penuh: title bar (logo R + nama jendela + tombol) tidak tampil.
    // Keluar/masuk lagi lewat F11 (Ctrl+Cmd+F di macOS); Alt+F4 menutup aplikasi.
    fullscreen: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (st.maksimal && !jendela.isFullScreen()) jendela.maximize();
  jendela.once("ready-to-show", () => jendela.show());

  // Link di luar Rivoir (WhatsApp, gateway pembayaran, dsb.) dibuka di browser
  // bawaan sistem; link Rivoir sendiri (mis. pratinjau PDF) tetap di dalam app.
  jendela.webContents.setWindowOpenHandler(({ url }) => {
    if (urlInternal(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: path.join(__dirname, "icon.png") } };
    bukaDiBrowser(url);
    return { action: "deny" };
  });
  jendela.webContents.on("will-navigate", (e, url) => {
    if (!urlInternal(url)) { e.preventDefault(); bukaDiBrowser(url); }
  });

  // Tanpa internet / server tidak terjangkau -> halaman offline lokal.
  jendela.webContents.on("did-fail-load", (_e, kode, deskripsi, url, utama) => {
    if (!utama || kode === -3) return; // -3 = dibatalkan (navigasi lain)
    if (url && url.startsWith("file:")) return;
    jendela.loadFile(path.join(__dirname, "offline.html"), { query: { e: String(deskripsi || kode) } });
  });

  // Izin yang dibutuhkan fitur Rivoir (lokasi absensi, notifikasi, kamera/foto,
  // clipboard) HANYA untuk situs Rivoir sendiri.
  const izin = jendela.webContents.session;
  const diizinkan = new Set(["geolocation", "notifications", "media", "clipboard-read", "clipboard-sanitized-write", "fullscreen"]);
  izin.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(diizinkan.has(permission) && urlInternal(details.requestingUrl || wc.getURL()));
  });

  jendela.on("close", () => simpanState(jendela));
  jendela.on("resize", () => { if (!jendela.isMaximized() && !jendela.isFullScreen()) jendela._batasNormal = jendela.getBounds(); });
  jendela.on("closed", () => { jendela = null; });

  jendela.loadURL(START_URL);
}

// Satu jendela saja: membuka aplikasi lagi cukup memunculkan jendela yang ada.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (jendela) {
      if (jendela.isMinimized()) jendela.restore();
      jendela.focus();
    }
  });

  ipcMain.on("rivoir:coba-lagi", () => { if (jendela) jendela.loadURL(START_URL); });

  app.whenReady().then(() => {
    buatMenu();
    buatJendela();
    app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) buatJendela(); });
  });

  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
