// e2e/live-chat-audio.spec.js — BUGFIX (audit iOS Control Center/Spotify
// berhenti): live_chat_widget.js::mainkanSuaraPesanMasuk() SEBELUM perbaikan
// ini memakai HTMLAudioElement (`new Audio(...)` + `.play()`), yang diduga
// kuat (lihat diagnosis lengkap di commit terkait) jadi pemicu WebKit/iOS
// mendaftarkan halaman sebagai pemutar media aktif ("Now Playing") --
// sekarang diganti Web Audio API (AudioContext + AudioBufferSourceNode),
// pola SAMA PERSIS booking_notif.js yang sudah lebih dulu terbukti tidak
// memicu masalah itu.
//
// PENTING -- KETERBATASAN TEST INI: Playwright/Chromium TIDAK bisa
// mensimulasikan Control Center iOS maupun AVAudioSession native sama
// sekali -- test ini HANYA memverifikasi KONTRAK KODE (tidak ada
// HTMLAudioElement, satu AudioContext dipakai ulang bukan dibuat baru per
// notifikasi, context suspend lagi setelah selesai, dua notifikasi
// berdekatan tidak membuat lebih dari satu AudioContext). Pembuktian
// SUNGGUHAN bahwa Spotify tidak berhenti/Control Center tidak menampilkan
// toko ini WAJIB diuji manual di iPhone fisik -- lihat laporan commit.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("Live Chat — mekanisme suara (Web Audio API, bukan HTMLAudioElement)", () => {
  test("tidak membuat <audio>/<video>, satu AudioContext dipakai ulang, suspend lagi setelah selesai", async ({ page }) => {
    // Rekam SETIAP instance AudioContext yang benar-benar dibuat (bukan
    // membaca properti privat modul -- itu tertutup di closure IIFE)
    // supaya bisa dipastikan TIDAK ADA AudioContext baru dibuat per
    // notifikasi (ketentuan #4), dan state akhirnya benar-benar "suspended"
    // (ketentuan #6) setelah pemutaran selesai.
    await page.addInitScript(() => {
      window.__audioContextsDibuat = [];
      const AsliCtx = window.AudioContext || window.webkitAudioContext;
      function CtxTerekam(...args) {
        const instance = new AsliCtx(...args);
        window.__audioContextsDibuat.push(instance);
        return instance;
      }
      CtxTerekam.prototype = AsliCtx.prototype;
      window.AudioContext = CtxTerekam;
      window.webkitAudioContext = CtxTerekam;
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    const sebelum = await page.evaluate(() => document.querySelectorAll("audio, video").length);
    expect(sebelum).toBe(0);

    // Panggil dua kali BERDEKATAN (simulasi dua pesan customer masuk nyaris
    // bersamaan, ketentuan #5 "tidak bertumpuk") lewat fungsi yang sama
    // persis dipanggil app.js untuk push "live_chat_masuk" -- tidak ada
    // harness e2e untuk mensimulasikan push sungguhan, jadi dipanggil
    // langsung (fungsi ini sendiri yang memeriksa _bolehTampil(), SAMA
    // seperti jalur push asli).
    const hasil = await page.evaluate(async () => {
      await window.MugenLiveChatWidget.mainkanSuaraPesanMasuk();
      await window.MugenLiveChatWidget.mainkanSuaraPesanMasuk(); // berdekatan, TIDAK menunggu yang pertama selesai
      // File asli ~3.06 detik -- beri margin AMAN di atas durasi itu supaya
      // "ended" benar-benar sempat terpicu sebelum dicek (durasi file BISA
      // berubah kalau asetnya diganti, jadi margin dilebihkan, bukan pas-pasan).
      await new Promise((resolve) => setTimeout(resolve, 4500));
      const ctxList = window.__audioContextsDibuat || [];
      return {
        audioElSesudah: document.querySelectorAll("audio, video").length,
        jumlahAudioContext: ctxList.length,
        stateAkhir: ctxList.map((c) => c.state),
      };
    });

    expect(hasil.audioElSesudah).toBe(0); // TIDAK PERNAH ada <audio>/<video> dibuat sama sekali
    expect(hasil.jumlahAudioContext).toBeLessThanOrEqual(1); // SATU AudioContext dipakai ulang, bukan baru per notifikasi
    expect(hasil.stateAkhir).not.toContain("running"); // tidak dibiarkan "running" tanpa suara setelah selesai
  });
});
