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

async function _pasangPerekamAudioContext(page) {
  // Tes-tes di file ini menguji MEKANISME antrean/suspend dengan nada SINTETIS
  // (jumlah oscillator & lama bunyi ~0.65 dtk). File suara sungguhan
  // (sounds/live_chat_notif.wav, 1.9 dtk) dicegat supaya nada sintetis yang
  // dipakai -- pemutaran file diuji terpisah di live-chat-suara.spec.js.
  // (page.route TIDAK menjangkau permintaan yang dilayani service worker/precache,
  // jadi fetch-nya yang digagalkan langsung di halaman.)
  return page.addInitScript(() => {
    const fetchAsli = window.fetch.bind(window);
    window.fetch = (url, ...sisa) =>
      String(url && url.url ? url.url : url).includes("live_chat_notif.wav")
        ? Promise.reject(new Error("diblokir tes"))
        : fetchAsli(url, ...sisa);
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
      await new Promise((resolve) => setTimeout(resolve, 900)); // nada sintetis dua-nada ~0.65 detik (REVISI karakter nada), beri margin aman.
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
  // keduanya benar-benar selesai). Nada sintetis (REVISI karakter nada --
  // dua nada menaik + partial harmonik oktaf per nada, lihat
  // _bangunDanMainkanNada()) berdurasi ~0.65 detik (nada kedua mulai
  // tumpang tindih di 0.18 detik, berakhir+stop margin di 0.65 detik) --
  // dua panggilan berurutan penuh makan waktu ~1.3 detik total.
  test("dua notifikasi Live Chat berdekatan -- berbunyi berurutan utuh, tidak saling memotong", async ({ page }) => {
    await _pasangPerekamAudioContext(page);
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      // Hitung berapa kali oscillator dibuat -- dua panggilan yang benar
      // SEHARUSNYA menghasilkan TEPAT 8 oscillator (4 per panggilan --
      // fundamental+harmonik untuk KEDUA nada, lihat _bangunDanMainkanNada()),
      // tidak lebih (tidak ada retry/duplikasi) tidak kurang (tidak ada yang
      // diam-diam dilewati).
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

    // Tengah jendela panggilan PERTAMA (~0.65 detik) -- context HARUS masih
    // "running" (notifikasi pertama belum selesai, belum ada alasan suspend).
    await page.waitForTimeout(250);
    const tengahPertama = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(tengahPertama).toBe("running");

    // Tengah jendela panggilan KEDUA (dimulai setelah yang pertama selesai
    // ~0.65 detik, berakhir ~1.3 detik dari awal) -- context HARUS MASIH
    // "running" -- kalau sebelum perbaikan, context bisa SUDAH suspended
    // duluan (race), yang berarti notifikasi kedua TIDAK BERBUNYI (start()
    // pada context suspended = silent, tanpa error apa pun).
    await page.waitForTimeout(650); // total ~900ms dari awal -- solid di tengah panggilan kedua (0.65-1.3 detik).
    const tengahKedua = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(tengahKedua).toBe("running");

    // Setelah KEDUANYA benar-benar selesai (~1.3 detik + margin) -- context
    // akhirnya suspended lagi, DAN tepat 8 oscillator yang pernah dibuat
    // (tidak ada yang ditimpa/diduplikasi).
    await page.waitForTimeout(550); // total ~1450ms dari awal.
    const hasilAkhir = await page.evaluate(() => ({
      state: window.__audioContextsDibuat[0].state,
      jumlahOscillator: window.__jumlahOscillator,
    }));
    expect(hasilAkhir.state).toBe("suspended");
    expect(hasilAkhir.jumlahOscillator).toBe(8);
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
    // berbunyi normal & context kembali suspended setelah selesai. Nada
    // sintetis sekarang ~0.65 detik (REVISI karakter nada) -- margin
    // dinaikkan dari 700ms supaya tetap aman.
    await page.evaluate(() => { window.MugenLiveChatWidget.mainkanSuaraPesanMasuk(); });
    await page.waitForTimeout(900);
    const stateAkhir = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(stateAkhir).toBe("suspended");
  });

  // BUGFIX (audit lanjutan -- kegagalan resume() tidak dicek, FIFO bisa
  // macet permanen): SEBELUM perbaikan ini, `ctx.resume().catch(() => {})`
  // di _antrePemutaran() TIDAK PERNAH mengecek hasilnya -- kalau resume()
  // gagal (autoplay diblokir) atau context tetap TIDAK "running"
  // setelahnya, eksekusi tetap LANJUT memanggil _bangunDanMainkanNada(),
  // yang menjadwalkan oscillator pada context yang waktunya TIDAK PERNAH
  // maju -- onended-nya TIDAK PERNAH terpicu, Promise yang di-`await`
  // menggantung SELAMANYA, `finally` tidak pernah jalan, dan SELURUH
  // rantai FIFO (giliran manapun yang antre di belakangnya) ikut macet
  // permanen sampai tab di-reload. Diverifikasi dengan memaksa resume()
  // GAGAL pada giliran PERTAMA (simulasi autoplay diblokir) -- giliran itu
  // SENDIRI harus tetap "selesai" (melepas gilirannya lewat finally, bukan
  // menggantung), DAN giliran KEDUA (resume()-nya sukses) harus tetap
  // berbunyi normal, tidak ikut macet gara-gara giliran pertama gagal.
  test("resume() gagal pada satu giliran tidak membuat giliran berikutnya ikut macet", async ({ page }) => {
    await _pasangPerekamAudioContext(page);
    await page.addInitScript(() => {
      window.__resumeGagalBerikutnya = false; // diaktifkan test di tengah jalan, lewat page.evaluate().
      const AsliCtx = window.AudioContext || window.webkitAudioContext;
      const asliResume = AsliCtx.prototype.resume;
      AsliCtx.prototype.resume = function (...args) {
        if (window.__resumeGagalBerikutnya) {
          window.__resumeGagalBerikutnya = false; // sekali saja -- giliran berikutnya normal lagi.
          return Promise.reject(new Error("simulasi autoplay diblokir"));
        }
        return asliResume.apply(this, args);
      };
    });
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    const giliranASelesai = await page.evaluate(async () => {
      // Pakai flag ini (BUKAN dipaksa ke giliran tertentu) -- panggilan MANA
      // PUN yang kebetulan pertama kali benar-benar mencoba resume() (ctx
      // SUDAH "suspended" saat itu) yang akan mengalami kegagalan simulasi
      // ini; giliran lain yang tidak butuh resume() (ctx kebetulan sudah
      // "running") tidak terpengaruh flag ini sama sekali.
      window.__resumeGagalBerikutnya = true;
      let selesai = false;
      await Promise.race([
        window.MugenLiveChatWidget.mainkanSuaraPesanMasuk().then(() => { selesai = true; }),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
      return selesai;
    });
    // Giliran A SENDIRI harus tetap "selesai" (finally tetap jalan) walau
    // gagal resume -- BUKAN diam-diam menggantung hanya karena tidak jadi
    // berbunyi.
    expect(giliranASelesai).toBe(true);

    // Giliran B (setelah A, resume() kali ini SUKSES) harus benar-benar
    // berbunyi normal -- TIDAK ikut macet gara-gara giliran A gagal.
    const giliranBSelesai = await page.evaluate(async () => {
      let selesai = false;
      await Promise.race([
        window.MugenLiveChatWidget.mainkanSuaraPesanMasuk().then(() => { selesai = true; }),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
      return selesai;
    });
    expect(giliranBSelesai).toBe(true);

    // Margin dinaikkan dari 600ms -- nada sintetis sekarang ~0.65 detik
    // (REVISI karakter nada, dua nada+harmonik).
    await page.waitForTimeout(850);
    const stateAkhir2 = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(stateAkhir2).toBe("suspended"); // suspend lagi setelah giliran B benar-benar selesai -- tidak ada yang bocor.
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
  // SETIAP oscillator aktif (BUKAN cuma oscTerakhir) SEHARUSNYA dipanggil
  // stop() DUA KALI (sekali dari jadwal normal playChime(), sekali lagi
  // dari _nonaktifkanMekanismeSuara() saat logout) kalau perbaikan ini
  // benar -- lihat juga BUGFIX "lacak SEMUA oscillator" di _semuaOscAktif
  // (booking_notif.js): SEBELUM perbaikan itu, HANYA oscillator "penutup"
  // (nada yang berakhir paling akhir) yang pernah dilacak & dihentikan
  // paksa di sini -- nada LAIN (notes[0], indeks 0, durasi lebih pendek
  // TAPI MASIH AKTIF saat logout) tidak pernah ikut, cuma mengandalkan
  // jadwal stop() alaminya sendiri yang bisa "membeku" kalau context
  // keburu suspended lebih dulu oleh oscTerakhir.
  test("logout di tengah notifikasi Booking -- SEMUA oscillator aktif dihentikan paksa, bukan cuma yang terakhir", async ({ page }) => {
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

    const semuaJumlahStop = await page.evaluate(() => window.__rekamStopOsc.map((r) => r.jumlahStop));
    // KEDUA oscillator (notes[0] indeks 0 DAN oscTerakhir/notes[1] indeks 1)
    // harus distop() tepat 2 kali -- bukan cuma yang terakhir.
    expect(semuaJumlahStop).toEqual([2, 2]);
  });

  // BUGFIX (audit lanjutan -- kegagalan resume() tidak dicek, oscillator
  // tetap dibuat): SEBELUM perbaikan ini, ctx.resume().catch(() => {}) di
  // playChime() TIDAK PERNAH mengecek hasilnya -- kalau resume() gagal
  // (autoplay diblokir) ATAU context tetap TIDAK "running" setelahnya,
  // eksekusi tetap LANJUT membuat oscillator & menaikkan panggilanAktif
  // SEOLAH context sudah pasti jalan. CATATAN pengujian: mengandalkan
  // state/timing akhir (ducking permanen) TIDAK CUKUP membedakan kode lama
  // vs baru di sini -- karena currentTime context BERHENTI MAJU selagi
  // suspended (BUKAN dibuang), oscillator yang "terlanjur dibuat" tetap
  // membeku lalu IKUT TERBANGUN begitu context itu kebetulan di-resume lagi
  // NANTI oleh panggilan LAIN (mis. chime berikutnya yang resume()-nya
  // sukses) -- panggilanAktif yang "bocor" jadi ikut terkoreksi sendiri,
  // membuat assert ducking-permanen SALAH lolos untuk KEDUA versi kode
  // (sudah dicoba & terbukti false positive). Pembeda yang SEBENARNYA:
  // apakah oscillator SAMA SEKALI tidak dibuat (kode baru) begitu resume()
  // gagal, BUKAN cuma telat dibersihkan -- diverifikasi di sini lewat
  // instrumentasi jumlah createOscillator().
  test("resume() gagal pada satu chime Booking -- TIDAK ADA oscillator dibuat sama sekali", async ({ page }) => {
    await _pasangPerekamAudioContext(page);
    await page.addInitScript(() => {
      window.__resumeGagalBerikutnya = false;
      window.__jumlahOscillatorBooking = 0;
      const AsliCtx = window.AudioContext || window.webkitAudioContext;
      const asliResume = AsliCtx.prototype.resume;
      AsliCtx.prototype.resume = function (...args) {
        if (window.__resumeGagalBerikutnya) {
          window.__resumeGagalBerikutnya = false;
          return Promise.reject(new Error("simulasi autoplay diblokir"));
        }
        return asliResume.apply(this, args);
      };
      const asliCreateOscillator = AsliCtx.prototype.createOscillator;
      AsliCtx.prototype.createOscillator = function (...args) {
        window.__jumlahOscillatorBooking += 1;
        return asliCreateOscillator.apply(this, args);
      };
    });

    let nilaiJumlah = 1;
    await page.route("**/api/booking/belum-dikonfirmasi", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jumlah: nilaiJumlah }) });
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    await page.evaluate(() => MugenBookingNotif.refreshNow()); // baseline (nilai TIDAK dinaikkan), TIDAK ada chime.
    await page.waitForTimeout(150);

    // Chime PERTAMA -- GENUINELY berbunyi normal (resume() TIDAK dipaksa
    // gagal di sini), ditunggu sampai BENAR-BENAR selesai (~1.12 detik +
    // margin) supaya context sungguh-sungguh "suspended" lagi secara ALAMI
    // sebelum lanjut -- WAJIB, karena playChime() HANYA memanggil resume()
    // sama sekali kalau ctx.state === "suspended" (kalau context kebetulan
    // MASIH "running" dari chime sebelumnya, resume() tidak pernah
    // dipanggil, simulasi kegagalan di bawah tidak akan pernah teruji).
    nilaiJumlah = 2;
    await page.evaluate(() => MugenBookingNotif.refreshNow());
    await page.waitForTimeout(1300);
    const stateSebelumGagal = await page.evaluate(() => window.__audioContextsDibuat[0].state);
    expect(stateSebelumGagal).toBe("suspended"); // prasyarat test ini sendiri -- kalau ini gagal, chime KEDUA di bawah tidak benar-benar menguji resume().
    const jumlahOscSebelum = await page.evaluate(() => window.__jumlahOscillatorBooking);

    // Chime KEDUA -- SEKARANG context genuinely "suspended", paksa
    // resume()-nya gagal (simulasi autoplay diblokir). Tunggu SEBENTAR
    // SAJA -- cukup untuk playChime() mencoba & gagal, SENGAJA TIDAK
    // menunggu context di-resume lagi oleh panggilan lain (lihat catatan
    // di atas kenapa itu akan menyamarkan bug-nya).
    await page.evaluate(() => { window.__resumeGagalBerikutnya = true; });
    nilaiJumlah = 3;
    await page.evaluate(() => MugenBookingNotif.refreshNow());
    await page.waitForTimeout(300);

    const jumlahOscSesudah = await page.evaluate(() => window.__jumlahOscillatorBooking);
    // TIDAK ADA oscillator baru yang dibuat untuk chime yang resume()-nya
    // gagal -- kode lama akan membuat 2 (notes[0]/notes[1]) di sini WALAU
    // resume()-nya gagal.
    expect(jumlahOscSesudah).toBe(jumlahOscSebelum);
  });
});
