// preload.js -- jembatan MINIMAL (contextIsolation aktif, tanpa akses Node) agar
// halaman offline.html bisa meminta "Coba Lagi" ke proses utama.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("rivoirDesktop", {
  coba: () => ipcRenderer.send("rivoir:coba-lagi"),
  tampilkan: () => ipcRenderer.send("rivoir:tampilkan"), // munculkan jendela yang disembunyikan di tray
});
