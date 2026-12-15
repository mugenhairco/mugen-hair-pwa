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

  // BUGFIX (audit lanjutan -- Promise _bangunDanMainkanNada() menggantung
  // saat logout di tengah pemutaran): SEBELUM perbaikan ini,
  // _nonaktifkanMekanismeSuara() mengosongkan `onended` SEBELUM stop(),
  // membuat Promise yang sedang di-await _antrePemutaran() TIDAK PERNAH
  // resolve -- rantai FIFO rusak PERMANEN untuk sisa sesi, bahkan setelah
  // login kembali (reset paksa yang DULU ada di situ cuma menyembunyikan
  // gejalanya di level variabel modul, bukan menyelesaikan Promise yang
  // sudah terlanjur menggantung). Test ini memverifikasi: logout PERSIS di
  // tengah notifikasi sedang berbunyi, lalu login lagi (TANPA reload
  // halaman -- state modul JS tetap sama, persis skenario nyata), harus
  // TETAP bisa memutar notifikasi berikutnya dengan benar.
  test("logout di tengah notifikasi Live Chat tidak membuat giliran yang sudah antre menggantung selamanya", async ({ page }) => {
    await _pasangPerekamAudioContext(page);
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    // PENTING: harus ADA giliran KEDUA yang sudah terlanjur antre (memanggil
    // _antrePemutaran(), menangkap `_rantaiPemutaran` SAAT ITU sebagai closure)
    // SEBELUM logout mengganggu giliran PERTAMA -- kalau cuma satu giliran
    // yang terganggu lalu dicoba lagi SETELAH logout/login selesai, bug lama
    // (onended dikosongkan sebelum stop()) TIDAK AKAN TERLIHAT, karena
    // reset paksa _rantaiPemutaran/_jumlahMenungguGiliran di kode LAMA
    // membuat PANGGILAN BARU memakai rantai yang sudah "dibersihkan" --
    // giliran yang SUDAH antre SEBELUM reset itulah yang menggantung
    // permanen (closure-nya menunjuk Promise LAMA yang tidak pernah
    // resolve), bukan panggilan baru setelah itu.
    await page.evaluate(() => {
      window.MugenLiveChatWidget.mainkanSuaraPesanMasuk(); // giliran A -- mulai main (~0.45 detik).
      window.__promiseGiliranB = window.MugenLiveChatWidget.mainkanSuaraPesanMasuk(); // giliran B -- SUDAH antre menunggu giliran A, closure-nya sudah "terkunci".
    });
    await page.waitForTimeout(100); // di tengah pemutaran giliran A, giliran B masih menunggu di antrean.

    // Logout PERSIS di tengah giliran A sedang berbunyi DAN giliran B sudah
    // antre di belakangnya -- simulasi TANPA reload halaman (simpan
    // token/user lama lalu setSession() ulang + refreshBadge(), pola SAMA
    // PERSIS yang dipanggil router.js setelah login sungguhan -- BUKAN
    // page.goto() yang akan me-reload & mengosongkan state modul).
    await page.evaluate(async () => {
      const tokenLama = MugenState.getToken();
      const userLama = MugenState.getUser();
      MugenState.clearSession();
      window.MugenLiveChatWidget.refreshBadge(); // titik SAMA yang dipanggil router.js saat logout.
      await new Promise((resolve) => setTimeout(resolve, 300));
      // "Login lagi" tanpa reload -- pakai token lama yang masih valid.
      MugenState.setSession(tokenLama, userLama);
      window.MugenLiveChatWidget.refreshBadge(); // titik SAMA yang dipanggil router.js setelah login.
    });

    // Giliran B (SUDAH antre SEBELUM logout) harus TETAP resolve -- race
    // dengan timeout supaya test ini sendiri tidak macet tanpa batas kalau
    // bug-nya ada (giliran B akan menggantung SELAMANYA, bukan timeout
    // sebentar, jadi 3 detik cukup membedakan "menggantung" dari "lambat").
    const giliranBSelesai = await page.evaluate(async () => {
      let selesai = false;
      await Promise.race([
        window.__promiseGiliranB.then(() => { selesai = true; }),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
      return selesai;
    });
    expect(giliranBSelesai).toBe(true); // TIDAK menggantung -- benar-benar resolve.

    // Notifikasi berikutnya (giliran C, setelah semuanya beres) harus tetap
    // berbunyi normal & context kembali suspended setelah selesai.
    await page.evaluate(() => { window.MugenLiveChatWidget.mainkanSuaraPesanMasuk(); });
    await page.waitForTimeout(700);
    const stateAkhir = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(stateAkhir).toBe("suspended");
  });
});

test.describe("Booking — mekanisme suara (race condition setTimeout)", () => {
  // BUGFIX race condition setTimeout: dua notifikasi Booking berdekatan
  // HARUS tetap berbunyi UTUH (TIDAK diserialisasi seperti Live Chat --
  // boleh tumpang tindih akustik -- tapi TIDAK BOLEH saling memotong lewat
  // suspend yang prematur). Dipicu lewat jalur publik SUNGGUHAN
  // (refreshNow() -> _poll() -> bandingkan jumlah -> playChime()), BUKAN
  // memanggil internal langsung -- mock /api/booking/belum-dikonfirmasi.
  //
  // BUGFIX test ini sendiri: SEBELUMNYA mock ini auto-increment (`panggilan
  // += 1` di SETIAP request) -- ternyata keliru, karena MugenBookingNotif.
  // init() SENDIRI otomatis memanggil _poll() satu kali saat boot/login
  // (app.js DOMContentLoaded), DI LUAR kendali test ini. Dengan mock
  // auto-increment, poll otomatis itu ikut "memakai" satu angka, membuat
  // panggilan "baseline" eksplisit di bawah ini TANPA SENGAJA ikut melihat
  // kenaikan dan memicu chime ekstra yang tidak diperhitungkan -- test ini
  // SEBELUMNYA cuma kebetulan tetap lolos karena margin waktu longgar,
  // BUKAN karena skenarionya benar-benar seperti yang dimaksud. SEKARANG:
  // nilai dikendalikan PENUH oleh test (nilaiJumlah) -- poll apa pun di
  // luar kendali test ini (termasuk init() otomatis) akan membaca nilai
  // yang SAMA selama belum sengaja dinaikkan, jadi TIDAK PERNAH memicu
  // chime tak terduga.
  test("dua notifikasi Booking berdekatan -- tidak saling memotong lewat suspend prematur", async ({ page }) => {
    await _pasangPerekamAudioContext(page);

    let nilaiJumlah = 1;
    await page.route("**/api/booking/belum-dikonfirmasi", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jumlah: nilaiJumlah }) });
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    // Baseline eksplisit (nilai TIDAK dinaikkan) -- aman dipanggil berapa
    // kali pun (termasuk duplikat dari init() otomatis saat login), lastCount
    // -> 1, TIDAK memicu chime (1 > 1 == false).
    await page.evaluate(() => MugenBookingNotif.refreshNow());
    await page.waitForTimeout(150);

    // Chime Booking (dua nada, lihat booking_notif.js::playChime()) berakhir
    // ~1.12 detik SETELAH dipicu. Chime B dipicu SEBELUM chime A selesai --
    // chime A akan selesai duluan, chime B masih berjalan sesaat setelahnya.
    nilaiJumlah = 2;
    await page.evaluate(() => MugenBookingNotif.refreshNow()); // jumlah naik -> chime A mulai (t=0 relatif chime).
    await page.waitForTimeout(400);
    nilaiJumlah = 3;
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

  // BUGFIX (audit lanjutan -- oscillator aktif tidak dihentikan & panggilanAktif
  // tidak sinkron setelah logout): SEBELUM perbaikan ini,
  // _nonaktifkanMekanismeSuara() HANYA men-suspend context secara langsung,
  // TIDAK PERNAH memanggil .stop() pada oscillator yang sedang aktif satu
  // per satu -- karena currentTime context BERHENTI MAJU selagi suspended,
  // oscillator yang terganggu tetap "membeku" di jadwal lamanya dan
  // akhirnya tetap memicu onended begitu context di-resume lagi nanti
  // (sehingga cuma mengecek state akhir/timing TIDAK CUKUP membedakan
  // kode lama vs baru -- SUDAH dicoba, keduanya berakhir "suspended" pada
  // waktu yang mirip). Pembeda yang SEBENARNYA: apakah oscillator yang
  // sedang aktif benar-benar di-stop() PAKSA saat logout (kode baru) atau
  // dibiarkan apa adanya (kode lama, cuma context-nya yang disuspend).
  // Diverifikasi di sini dengan instrumentasi .stop() per-oscillator --
  // oscillator "penutup" (oscTerakhir) SEHARUSNYA dipanggil stop() DUA KALI
  // (sekali dari jadwal normal playChime(), sekali lagi dari
  // _nonaktifkanMekanismeSuara() saat logout) kalau perbaikan ini benar.
  test("logout di tengah notifikasi Booking -- oscillator aktif benar-benar dihentikan paksa, bukan cuma context di-suspend", async ({ page }) => {
    await _pasangPerekamAudioContext(page);
    // BUGFIX test ini sendiri: HARUS addInitScript (bukan page.evaluate()
    // biasa) -- login() di bawah memanggil page.goto() yang me-reload
    // halaman, menghapus state window apa pun yang dipasang lewat
    // page.evaluate() SEBELUM reload itu terjadi.
    await page.addInitScript(() => {
      window.__rekamStopOsc = [];
      const AsliCtx = window.AudioContext || window.webkitAudioContext;
      const asliCreateOscillator = AsliCtx.prototype.createOscillator;
      AsliCtx.prototype.createOscillator = function (...args) {
        const osc = asliCreateOscillator.apply(this, args);
        const rec = { jumlahStop: 0 };
        window.__rekamStopOsc.push(rec);
        const asliStop = osc.stop.bind(osc);
        osc.stop = (...stopArgs) => {
          rec.jumlahStop += 1;
          return asliStop(...stopArgs);
        };
        return osc;
      };
    });

    // BUGFIX test ini sendiri: SEBELUMNYA mock ini auto-increment
    // (`panggilan += 1` tiap request), sama seperti test "dua notifikasi
    // berdekatan" di atas -- MugenBookingNotif.init() memanggil _poll()
    // SENDIRI secara otomatis saat login (DOMContentLoaded di app.js),
    // ikut "memakai" satu angka SEBELUM panggilan "baseline" eksplisit di
    // bawah ini sempat jalan. Akibatnya baseline eksplisit itu TANPA
    // SENGAJA melihat kenaikan dan memicu CHIME KE-1 yang tidak
    // diperhitungkan, lalu panggilan "trigger" di bawah memicu CHIME KE-2
    // -- totalnya 2 chime (4 oscillator, debug: [1,2,1,2]), bukan 1 chime
    // (2 oscillator) seperti yang dimaksud test ini. SEKARANG: nilai
    // dikendalikan PENUH oleh test (nilaiJumlah), KEBAL dari poll otomatis
    // apa pun yang terjadi di luar kendali test ini.
    let nilaiJumlah = 1;
    await page.route("**/api/booking/belum-dikonfirmasi", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jumlah: nilaiJumlah }) });
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    await page.evaluate(() => MugenBookingNotif.refreshNow()); // baseline (nilai TIDAK dinaikkan), TIDAK ada chime.
    await page.waitForTimeout(150);
    nilaiJumlah = 2;
    await page.evaluate(() => MugenBookingNotif.refreshNow()); // chime mulai -- 2 oscillator dibuat (notes[0]/notes[1]), masing-masing SUDAH distop() sekali (jadwal normal).
    await page.waitForTimeout(200); // di tengah pemutaran (notes[1]/oscTerakhir belum selesai, dijadwalkan berakhir ~1.12 detik).

    // Logout PERSIS di tengah chime sedang berbunyi -- titik SAMA yang
    // dipanggil router.js (terapkanBadgeDariCache()) saat logout sungguhan.
    await page.evaluate(() => {
      MugenState.clearSession();
      MugenBookingNotif.terapkanBadgeDariCache();
    });

    const jumlahStopOscTerakhir = await page.evaluate(() => window.__rekamStopOsc[window.__rekamStopOsc.length - 1].jumlahStop);
    expect(jumlahStopOscTerakhir).toBe(2); // 1x jadwal normal + 1x paksa dari _nonaktifkanMekanismeSuara() saat logout.
  });
});
