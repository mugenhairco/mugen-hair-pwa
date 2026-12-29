# Rivoir — Aplikasi Desktop (Windows, macOS, Linux)

Pembungkus [Electron](https://www.electronjs.org/) untuk aplikasi Rivoir, sama pola dengan
`android-app/`: jendela ini **memuat `https://rivoirsett.com/app/` langsung**, bukan membundel
salinan `frontend/`. Konsekuensinya, setiap deploy frontend/backend langsung terlihat di aplikasi
desktop **tanpa build ulang installer** — installer hanya perlu dibuat ulang bila isi folder ini
berubah (ikon, nama, perilaku jendela, dst).

Folder ini terpisah total dari `backend/` dan `frontend/`.

## Fitur aplikasi
- Jendela sendiri, ikon Rivoir, hanya satu jendela aktif. **Selalu dibuka layar penuh** (tanpa title bar/logo
  di pojok kiri); **F11** (Ctrl+Cmd+F di macOS) keluar/masuk layar penuh, Alt+F4 menutup aplikasi. Ukuran &
  posisi jendela normal tetap diingat untuk saat layar penuh dimatikan.
- **Ikon tray** (dekat jam Windows): menutup jendela (X / Alt+F4) hanya menyembunyikannya, aplikasi tetap berjalan
  sehingga notifikasi booking baru & Live Chat tetap masuk. Klik ikon = buka lagi; klik kanan = *Buka Rivoir*,
  *Jalankan otomatis saat Windows menyala* (opsional, mulai tersembunyi), dan **Keluar** (menutup sungguhan).
- Login, Dashboard, POS, Booking, Rekap, dst berjalan persis seperti di browser.
- Link ke luar Rivoir (WhatsApp, halaman payment gateway, dsb.) dibuka di browser bawaan sistem;
  halaman Rivoir/subdomain toko (`*.rivoirsett.com`) tetap di dalam aplikasi.
- Tidak ada internet / server tidak terjangkau → halaman "Tidak dapat terhubung" dengan tombol *Coba Lagi*.
- Menu: Muat Ulang (Ctrl/Cmd+R), Zoom, Layar Penuh, Buka di Browser.
- Izin yang diberikan hanya untuk situs Rivoir: lokasi, notifikasi, kamera/mikrofon, clipboard.

## Menjalankan (pengembangan)
```bash
cd desktop-app
npm install
npm start                       # memuat https://rivoirsett.com/app/
RIVOIR_URL=http://localhost:8000/app/ npm start   # memuat server lokal
```

## Membuat installer
Installer Windows/macOS harus dibuat di OS masing-masing — gunakan GitHub Actions:

- **Manual**: tab *Actions* → **Desktop App (Electron)** → *Run workflow*. Hasil ada di *Artifacts*.
- **Rilis**: `git tag desktop-v1.0.0 && git push origin desktop-v1.0.0` → installer otomatis
  terlampir di GitHub Release.

Lokal (untuk OS yang sedang dipakai): `npm run dist` (atau `dist:win` / `dist:mac` / `dist:linux`),
hasil di `desktop-app/dist/`.

| OS | Hasil |
|---|---|
| Windows | `Rivoir-<versi>-win-x64.exe` (installer NSIS) |
| macOS | `Rivoir-<versi>-mac-x64.dmg` dan `-arm64.dmg` |
| Linux | `Rivoir-<versi>-linux-x64.AppImage` dan `.deb` |

## Catatan penting
- **Belum ditandatangani (code signing).** Windows menampilkan peringatan *SmartScreen* ("Windows
  protected your PC" → *More info* → *Run anyway*), macOS meminta klik-kanan → *Open* saat pertama
  kali. Untuk menghilangkannya diperlukan sertifikat code signing (Windows) dan Apple Developer
  account (macOS) — bisa ditambahkan ke workflow belakangan.
- **Tidak ada auto-update untuk cangkangnya** (isi aplikasi selalu terbaru karena memuat situs
  langsung). Bila `desktop-app/` berubah, bagikan installer versi baru.
- **Absensi berbasis lokasi (geolokasi)**: Electron di Windows/Linux membutuhkan layanan lokasi
  sistem; pada komputer tanpa GPS akurasinya rendah. Absensi tetap disarankan lewat HP/Android.
- Mengubah versi: `version` di `package.json`, lalu tag baru `desktop-vX.Y.Z`.
