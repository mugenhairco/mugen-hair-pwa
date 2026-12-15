// e2e/live-chat-audio.spec.js — BUGFIX (audit iOS Control Center/Spotify
// berhenti + race condition resume()/suspend()):
//
// 1) live_chat_widget.js::mainkanSuaraPesanMasuk() SEBELUM perbaikan ini
//    memakai HTMLAudioElement (`new Audio(...)` + `.play()`), yang diduga
//    kuat jadi pemicu WebKit/iOS mendaftarkan halaman sebagai pemutar media
//    aktif ("Now Playing") -- lalu REVISI SELANJUTNYA memakai
//    AudioBufferSourceNode (decode MP3), dan SEKARANG oscillator sintetis
//    murni (SAMA teknik booking_notif.js), TIDAK ADA HTMLMediaElement
//    maupun fetch/decode MP3 sama sekali lagi.
// 2) Revisi AudioBufferSourceNode sempat py dua jalur suspend INDEPENDEN
//    (unlock vs notifikasi sungguhan) yang bisa RACE -- satu bisa
//    men-suspend context PERSIS saat yang lain baru mulai memutar,
//    membuat notifikasi hilang tanpa jejak (start() pada context suspended
//    = silent, bukan error). SEKARANG disatukan lewat SATU rantai FIFO
//    (_antrePemutaran()) -- test di bawah membuktikan dua notifikasi
//    berdekatan TETAP berbunyi UTUH berurutan, bukan ditimpa/dipotong.
// 3) booking_notif.js::playChime() punya race SERUPA lewat setTimeout
//    independen per panggilan -- diperbaiki jadi event-driven (onended
//    oscillator terakhir) + counter, supaya dua notifikasi Booking
//    berdekatan (DIBIARKAN tumpang tindih akustik, BEDA dari Live Chat yang
//    diserialisasi) tidak saling memotong lewat suspend yang prematur.
//
// PENTING -- KETERBATASAN TEST INI: Playwright/Chromium TIDAK bisa
// mensimulasikan Control Center iOS maupun AVAudioSession native sama
// sekali -- test ini HANYA memverifikasi KONTRAK KODE (tidak ada
// HTMLAudioElement, satu AudioContext dipakai ulang, context TIDAK
// suspended sebelum suara selesai DAN suspended lagi setelah benar-benar
// selesai, dua notifikasi berdekatan tidak saling memotong). Pembuktian
// SUNGGUHAN bahwa Spotify tidak berhenti/Control Center tidak menampilkan
// toko ini WAJIB diuji manual di iPhone fisik -- lihat laporan commit.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

function _pasangPerekamAudioContext(page) {
  return page.addInitScript(() => {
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
}

test.describe("Live Chat — mekanisme suara (Web Audio API, bukan HTMLAudioElement)", () => {
  test("tidak membuat <audio>/<video>, satu AudioContext dipakai ulang", async ({ page }) => {
    await _pasangPerekamAudioContext(page);
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    const sebelum = await page.evaluate(() => document.querySelectorAll("audio, video").length);
    expect(sebelum).toBe(0);

    const hasil = await page.evaluate(async () => {
      await window.MugenLiveChatWidget.mainkanSuaraPesanMasuk();
      await new Promise((resolve) => setTimeout(resolve, 800)); // nada sintetis ~0.45 detik, beri margin aman.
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

  // BUGFIX race condition resume()/suspend(): dua notifikasi Live Chat
  // berdekatan HARUS berbunyi berurutan UTUH (diserialisasi lewat
  // _antrePemutaran()), bukan ditimpa (dua AudioContext/sumber main
  // bersamaan) ataupun terpotong (salah satu di-suspend duluan sebelum
  // keduanya benar-benar selesai). Nada sintetis berdurasi ~0.45 detik
  // (lihat _bangunDanMainkanNada()) -- dua panggilan berurutan penuh makan
  // waktu ~0.9 detik total.
  test("dua notifikasi Live Chat berdekatan -- berbunyi berurutan utuh, tidak saling memotong", async ({ page }) => {
    await _pasangPerekamAudioContext(page);
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      // Hitung berapa kali oscillator dibuat -- dua panggilan yang benar
      // SEHARUSNYA menghasilkan TEPAT 2 oscillator (satu nada per
      // panggilan), tidak lebih (tidak ada retry/duplikasi) tidak kurang
      // (tidak ada yang diam-diam dilewati).
      window.__jumlahOscillator = 0;
      const ctxList = window.__audioContextsDibuat;
      const AsliCtx = window.AudioContext;
      const buatSekaliLagi = AsliCtx.prototype.createOscillator;
      AsliCtx.prototype.createOscillator = function (...args) {
        window.__jumlahOscillator += 1;
        return buatSekaliLagi.apply(this, args);
      };
      void ctxList;
    });

    // Panggil DUA KALI berdekatan TANPA menunggu yang pertama selesai --
    // simulasi dua pesan customer masuk nyaris bersamaan.
    await page.evaluate(() => {
      window.MugenLiveChatWidget.mainkanSuaraPesanMasuk();
      window.MugenLiveChatWidget.mainkanSuaraPesanMasuk();
    });

    // Tengah jendela panggilan PERTAMA (~0.45 detik) -- context HARUS masih
    // "running" (notifikasi pertama belum selesai, belum ada alasan suspend).
    await page.waitForTimeout(250);
    const tengahPertama = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(tengahPertama).toBe("running");

    // Tengah jendela panggilan KEDUA (dimulai setelah yang pertama selesai,
    // ~0.45-0.9 detik dari awal) -- context HARUS MASIH "running" -- kalau
    // sebelum perbaikan, context bisa SUDAH suspended duluan (race), yang
    // berarti notifikasi kedua TIDAK BERBUNYI (start() pada context
    // suspended = silent, tanpa error apa pun).
    await page.waitForTimeout(400); // total ~650ms dari awal -- di tengah panggilan kedua.
    const tengahKedua = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(tengahKedua).toBe("running");

    // Setelah KEDUANYA benar-benar selesai (~0.9 detik + margin) -- context
    // akhirnya suspended lagi, DAN tepat 2 oscillator yang pernah dibuat
    // (tidak ada yang ditimpa/diduplikasi).
    await page.waitForTimeout(600); // total ~1250ms dari awal.
    const hasilAkhir = await page.evaluate(() => ({
      state: window.__audioContextsDibuat[0].state,
      jumlahOscillator: window.__jumlahOscillator,
    }));
    expect(hasilAkhir.state).toBe("suspended");
    expect(hasilAkhir.jumlahOscillator).toBe(2);
  });
});

test.describe("Booking — mekanisme suara (race condition setTimeout)", () => {
  // BUGFIX race condition setTimeout: dua notifikasi Booking berdekatan
  // HARUS tetap berbunyi UTUH (TIDAK diserialisasi seperti Live Chat --
  // boleh tumpang tindih akustik -- tapi TIDAK BOLEH saling memotong lewat
  // suspend yang prematur). Dipicu lewat jalur publik SUNGGUHAN
  // (refreshNow() -> _poll() -> bandingkan jumlah -> playChime()), BUKAN
  // memanggil internal langsung -- mock /api/booking/belum-dikonfirmasi
  // dengan angka yang naik tiap panggilan.
  test("dua notifikasi Booking berdekatan -- tidak saling memotong lewat suspend prematur", async ({ page }) => {
    await _pasangPerekamAudioContext(page);

    let panggilan = 0;
    await page.route("**/api/booking/belum-dikonfirmasi", async (route) => {
      panggilan += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jumlah: panggilan }) });
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    // Panggilan PERTAMA cuma menetapkan baseline (lastCount null -> 1) --
    // playChime() SENGAJA TIDAK dipanggil untuk hasil poll pertama (lihat
    // _poll(): `lastCount !== null && jumlah > lastCount`), jadi ini TIDAK
    // dihitung sebagai salah satu dari "dua notifikasi berdekatan" di bawah.
    await page.evaluate(() => MugenBookingNotif.refreshNow());
    await page.waitForTimeout(150);

    // Chime Booking (dua nada, lihat booking_notif.js::playChime()) berakhir
    // ~1.12 detik SETELAH dipicu. Panggilan KETIGA (chime B) dipicu SEBELUM
    // panggilan KEDUA (chime A) selesai -- chime A akan selesai duluan,
    // chime B masih berjalan sesaat setelahnya.
    await page.evaluate(() => MugenBookingNotif.refreshNow()); // jumlah naik -> chime A mulai (t=0 relatif chime).
    await page.waitForTimeout(400);
    await page.evaluate(() => MugenBookingNotif.refreshNow()); // jumlah naik lagi -> chime B mulai (t=400ms, chime A berakhir ~1120ms).

    // t=~1450ms (relatif chime A): chime A SUDAH selesai (berakhir ~1120ms),
    // TAPI chime B (mulai t=400ms, berakhir ~400+1120=1520ms) MASIH
    // berjalan -- context HARUS masih "running". Sebelum perbaikan
    // (setTimeout independen milik chime A terjadwal tepat di ~1120ms),
    // context ini akan SUDAH "suspended" di titik ini, memotong chime B.
    await page.waitForTimeout(1050); // total ~1450ms sejak chime A dipicu.
    const tengahChimeB = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(tengahChimeB).toBe("running");

    // t=~1900ms: KEDUA chime benar-benar selesai -- context akhirnya suspended.
    await page.waitForTimeout(450); // total ~1900ms.
    const akhir = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(akhir).toBe("suspended");
  });
});
