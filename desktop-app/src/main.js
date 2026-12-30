// main.js -- proses utama aplikasi desktop Rivoir (Electron).
//
// Pembungkus TIPIS: jendela ini memuat https://rivoirsett.com/app/ langsung
// (sama seperti membuka PWA di browser), JADI setiap deploy frontend/backend
// otomatis terlihat tanpa perlu build ulang aplikasi desktop. Tidak ada
// salinan frontend/ di sini.
const { app, BrowserWindow, Menu, Tray, nativeImage, shell, ipcMain, screen } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const START_URL = process.env.RIVOIR_URL || "https://rivoirsett.com/app/";
const HOST_INTERNAL = /^(?:[a-z0-9-]+\.)*rivoirsett\.com$/i;

let jendela = null;
let tray = null;
let sedangKeluar = false; // true hanya saat pengguna memilih "Keluar" (menu/tray) -- menutup jendela (X, Alt+F4) HANYA menyembunyikan ke tray
const MULAI_TERSEMBUNYI = process.argv.includes("--tersembunyi"); // dipakai saat jalan otomatis bersama Windows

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

function tampilkanJendela() {
  if (!jendela) { buatJendela(); return; }
  if (jendela.isMinimized()) jendela.restore();
  if (!jendela.isVisible()) jendela.show();
  jendela.focus();
}

function keluarSungguhan() {
  sedangKeluar = true;
  app.quit();
}

// Ikon di baki sistem (dekat jam): aplikasi TETAP berjalan di latar belakang saat
// jendela ditutup, jadi sambungan notifikasi (booking baru / Live Chat) tidak putus.
function buatTray() {
  try {
    let ikon = nativeImage.createFromPath(path.join(__dirname, "icon.png"));
    if (!ikon.isEmpty()) ikon = ikon.resize({ width: 32, height: 32 });
    tray = new Tray(ikon);
    tray.setToolTip("Rivoir");
    const bangunMenu = () => Menu.buildFromTemplate([
      { label: "Buka Rivoir", click: () => tampilkanJendela() },
      { type: "separator" },
      {
        label: "Jalankan otomatis saat Windows menyala",
        type: "checkbox",
        checked: !!app.getLoginItemSettings().openAtLogin,
        visible: process.platform === "win32" || process.platform === "darwin",
        click: (item) => {
          try { app.setLoginItemSettings({ openAtLogin: item.checked, args: item.checked ? ["--tersembunyi"] : [] }); } catch (e) { /* tidak kritis */ }
        },
      },
      { type: "separator" },
      { label: "Keluar", click: () => keluarSungguhan() },
    ]);
    tray.on("click", () => tampilkanJendela());
    tray.setContextMenu(bangunMenu());
  } catch (e) { /* tray tidak tersedia (mis. Linux tanpa AppIndicator): jendela tetap bisa ditutup normal */ tray = null; }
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
        adaMac ? { role: "close", label: "Tutup Jendela" } : { label: "Keluar", click: () => keluarSungguhan() },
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
      // Jendela disembunyikan ke tray tetap harus menerima kabar real-time tanpa timer diperlambat.
      backgroundThrottling: false,
    },
  });
  if (st.maksimal && !jendela.isFullScreen()) jendela.maximize();
  jendela.once("ready-to-show", () => { if (!MULAI_TERSEMBUNYI || !tray) jendela.show(); });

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

  jendela.on("close", (e) => {
    simpanState(jendela);
    // Ditutup (X / Alt+F4) -> sembunyikan ke tray supaya notifikasi tetap masuk.
    if (!sedangKeluar && tray) { e.preventDefault(); jendela.hide(); }
  });
  jendela.on("resize", () => { if (!jendela.isMaximized() && !jendela.isFullScreen()) jendela._batasNormal = jendela.getBounds(); });
  jendela.on("closed", () => { jendela = null; });

  jendela.loadURL(START_URL);
}

// Satu jendela saja: membuka aplikasi lagi cukup memunculkan jendela yang ada.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => tampilkanJendela());
  app.on("before-quit", () => { sedangKeluar = true; });

  ipcMain.on("rivoir:coba-lagi", () => { if (jendela) jendela.loadURL(START_URL); });
  // Live Chat: buka file (PDF/Excel/foto) dengan aplikasi bawaan sistem. Isi dikirim dari halaman
  // Rivoir sebagai ArrayBuffer; disimpan ke folder sementara dengan nama aman (hanya ekstensi
  // yang diizinkan, tanpa path dari luar) lalu dibuka lewat shell.openPath.
  ipcMain.handle("rivoir:buka-file", async (event, nama, isi) => {
    try {
      if (!urlInternal(event.senderFrame ? event.senderFrame.url : "")) return { ok: false, error: "sumber tidak dikenal" };
      const dasar = path.basename(String(nama || "file")).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 120) || "file";
      const ext = path.extname(dasar).toLowerCase();
      if (![".pdf", ".xls", ".xlsx", ".jpg", ".jpeg", ".png", ".webp"].includes(ext)) return { ok: false, error: "jenis file tidak diizinkan" };
      const data = Buffer.from(isi);
      if (!data.length || data.length > 12 * 1024 * 1024) return { ok: false, error: "ukuran file tidak valid" };
      const folder = path.join(os.tmpdir(), "rivoir-file");
      fs.mkdirSync(folder, { recursive: true });
      // bersihkan file sementara yang lebih dari 1 hari
      for (const f of fs.readdirSync(folder)) {
        try { const fp = path.join(folder, f); if (Date.now() - fs.statSync(fp).mtimeMs > 24 * 3600 * 1000) fs.unlinkSync(fp); } catch (e) { /* abaikan */ }
      }
      const tujuan = path.join(folder, crypto.randomBytes(4).toString("hex") + "-" + dasar);
      fs.writeFileSync(tujuan, data);
      const galat = await shell.openPath(tujuan);
      return galat ? { ok: false, error: galat } : { ok: true };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  // Klik pemberitahuan sistem saat jendela disembunyikan di tray -> munculkan lagi.
  ipcMain.on("rivoir:tampilkan", () => tampilkanJendela());

  app.whenReady().then(() => {
    buatMenu();
    buatJendela();
    buatTray();
    app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) buatJendela(); });
  });

  // Jendela hanya disembunyikan ke tray (bukan dihancurkan), jadi event ini tidak
  // terpicu saat pengguna menutup jendela; keluar sungguhan lewat menu/tray "Keluar".
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
