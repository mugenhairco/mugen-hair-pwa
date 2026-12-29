// booking_notif.js — REVISI: Notifikasi Booking Baru (badge menu Booking +
// notifikasi suara), KHUSUS Admin/Owner -- HANYA Admin yang bisa
// verifikasi/batalkan booking (lihat routers/booking.py, require_admin di
// endpoint /verifikasi & /batalkan), jadi badge/suara ini tidak berguna
// (dan tidak ditampilkan) untuk akun Barber.
//
// OPTIMASI BANDWIDTH (permintaan Owner): SEBELUMNYA polling periodik ke
// /api/booking/belum-dikonfirmasi setiap beberapa detik SELAMA aplikasi
// terbuka. REVISI LANJUTAN (PERMINTAAN Owner TEGAS, konsisten dengan
// Live Chat, lihat live_chat_widget.js): pindah menu/halaman MAUPUN tab
// kembali terlihat TIDAK BOLEH memicu fetch jaringan sama sekali lagi --
// badge SEKARANG diperbarui HANYA pada 3 momen: (1) SATU KALI saat app
// pertama dibuka/login (init(), lihat di bawah), (2) push "booking_baru"
// real-time (app.js, SATU-SATUNYA jaring pengaman untuk booking yang
// masuk selagi admin tidak melakukan apa pun), (3) setelah admin sendiri
// melakukan aksi Verifikasi/Batalkan booking (booking.js -- ini reaksi
// atas aksi admin sendiri, BUKAN "polling").
//
// Suara pengingat: karena tidak ada akses legal untuk menyertakan file suara
// asli iPhone (aset berhak cipta Apple), suara di sini disintesis LANGSUNG
// lewat Web Audio API (osilator + amplop volume) -- dua nada lonceng lembut
// menaik, meniru KARAKTERNYA (lembut, jernih, elegan) tanpa menyalin
// melodi/aset asli apa pun. Konsisten dengan filosofi PWA ini yang lain
// (grafik SVG, animasi CSS) -- tanpa aset eksternal, tetap berfungsi offline.

const MugenBookingNotif = (() => {
  const REMINDER_MS = 60000; // 1 menit, sesuai instruksi -- MURNI lokal (bunyi ulang dari
                             // lastCount yang sudah diketahui), TIDAK ADA request jaringan
                             // sama sekali, jadi TIDAK disentuh oleh optimasi bandwidth ini.

  let lastCount = null; // null = belum pernah polling sukses (baseline belum diketahui)
  let reminderTimer = null;
  let audioCtx = null;
  // Aplikasi desktop (Electron/Windows): suspend() -> resume() berulang membangunkan
  // perangkat audio dari idle TIAP bunyi, dan itu terdengar "kresek" di awal nada.
  // Di Windows tidak ada masalah audio ducking seperti Safari/iOS/macOS, jadi di
  // Electron context dibiarkan berjalan (senyap) -- tidak disuspend setelah chime.
  const _DESKTOP = /Electron\//.test((typeof navigator !== "undefined" && navigator.userAgent) || "");
  const TUNDA_MULAI_S = _DESKTOP ? 0.08 : 0; // (hanya desktop) beri perangkat audio waktu stabil sebelum nada pertama (anti-"tik" di awal)
  let _listenerUnlockTerpasang = false;
  // BUGFIX (audit lanjutan): oscillator "penutup" (oscTerakhir, lihat
  // playChime() di bawah) dari SETIAP panggilan playChime() yang masih
  // aktif -- Booking SENGAJA TIDAK diserialisasi seperti Live Chat (boleh
  // tumpang tindih akustik), jadi BISA ada lebih dari satu oscillator aktif
  // sekaligus. Dipakai _nonaktifkanMekanismeSuara() untuk menghentikan
  // SEMUANYA dengan benar saat logout (lihat catatan di sana).
  let _oscTerakhirAktifSet = new Set();
  // BUGFIX (audit lanjutan -- HANYA oscTerakhir yang dilacak, oscillator
  // nada LAIN dalam chime yang sama tidak pernah dihentikan paksa saat
  // logout): _oscTerakhirAktifSet di atas HANYA berisi oscillator
  // "penutup" (nada yang berakhir paling akhir) per panggilan playChime()
  // -- oscillator nada LAIN (mis. nada pertama, durasi lebih pendek) TIDAK
  // PERNAH masuk situ, jadi _nonaktifkanMekanismeSuara() SEBELUMNYA tidak
  // pernah menghentikannya secara paksa saat logout -- kalau context
  // ter-suspend (lewat onended oscTerakhir ATAU paksa logout) SEBELUM
  // oscillator nada lain itu sempat mencapai waktu stop() alaminya
  // sendiri, dia "membeku" (currentTime context berhenti maju) dan
  // berpotensi berbunyi lagi/nyangkut begitu context di-resume lagi nanti
  // (mis. setelah re-login). SEKARANG: SEMUA oscillator (bukan cuma yang
  // "terakhir") dilacak di set terpisah ini lewat addEventListener("ended")
  // (BUKAN `.onended =` -- supaya tidak bentrok dengan `.onended` milik
  // oscTerakhir yang dipakai logika panggilanAktif/suspend, lihat
  // playChime()), dan _nonaktifkanMekanismeSuara() menghentikan SEMUANYA.
  let _semuaOscAktif = new Set();

  // ---- Suara: satu AudioContext dipakai ulang (bukan bikin baru tiap
  // bunyi) supaya lebih hemat & lebih andal lolos kebijakan autoplay
  // browser (context yang sama akan tetap "unlocked" begitu sempat
  // di-resume oleh interaksi user pertama, lihat _unlockAudio di bawah). ----
  //
  // BUGFIX (laporan Owner: musik app lain/Spotify mengecil TERUS-MENERUS
  // selama Rivoir terbuka, BUKAN cuma sesaat saat ada bunyi "ting", sampai
  // Rivoir ditutup total -- beda dari kasus live_chat_widget.js yang cuma
  // sesaat per notifikasi): akar masalahnya DUA hal sekaligus di sini.
  // (1) Listener unlock pointerdown/keydown DULU dipasang TANPA SYARAT
  // sejak script dimuat (termasuk di halaman Login, SEBELUM ada sesi) --
  // sentuhan pertama APA PUN sudah meng-ctx.resume() context ini walau
  // user belum tentu login/butuh pengingat booking sama sekali. (2) YANG
  // LEBIH PARAH: ctx.resume() dipanggil di beberapa tempat tapi ctx.suspend()
  // TIDAK PERNAH dipanggil sama sekali -- begitu context ini pernah masuk
  // state "running", dia TETAP "running" SELAMANYA (bukan cuma selama
  // durasi chime ~1 detik), dan context Web Audio yang "running" itu
  // sendiri (bukan cuma saat oscillator-nya berbunyi) yang membuat OS
  // (terutama Safari/iOS/macOS) menahan audio session aktif terus-menerus.
  // SEKARANG: listener unlock HANYA dipasang setelah _bolehPoll() true
  // (lihat _aktifkanMekanismeSuara()/_nonaktifkanMekanismeSuara() di bawah,
  // dipanggil dari terapkanBadgeDariCache() -- titik yang SUDAH dipanggil
  // router.js di SETIAP navigasi SPA, termasuk tepat setelah login/logout/
  // sesi kedaluwarsa -- dan dari _poll() untuk kasus boot pertama), DAN
  // playChime() sekarang men-suspend context ini otomatis begitu durasi
  // chime-nya benar-benar selesai (lihat akhir playChime() di bawah),
  // bukan dibiarkan "running" tanpa batas waktu.
  function _getAudioCtx() {
    if (audioCtx) return audioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
    return audioCtx;
  }

  // BUGFIX (audit lanjutan -- status "interrupted" Safari/iOS tidak
  // ditangani): AudioContext.state DI SAFARI/iOS bisa berupa "interrupted"
  // (non-standar, di luar suspended/running/closed) -- terjadi mis. saat
  // ada panggilan telepon/Siri masuk sementara context ini "running".
  // SEBELUMNYA kode di sini HANYA mengecek `=== "suspended"`, jadi context
  // yang berstatus "interrupted" TIDAK PERNAH dicoba di-resume lagi oleh
  // jalur mana pun di bawah -- notifikasi bisa bisu permanen sampai ada
  // unlock listener BARU terpasang (yang TIDAK terjadi lagi setelah unlock
  // pertama, lihat _aktifkanMekanismeSuara() -- listener-nya {once:true}).
  function _perluResume(ctx) {
    return ctx.state === "suspended" || ctx.state === "interrupted";
  }

  // BUGFIX (audit lanjutan -- context dibiarkan "running" selamanya kalau
  // TIDAK ADA booking baru sama sekali selama sesi): SEBELUMNYA fungsi ini
  // cuma resume() tanpa pernah suspend() balik -- kalau TIDAK ADA
  // playChime() yang kebetulan terpanggil setelah pemanasan ini (mis. user
  // klik-klik tapi tidak ada booking baru sepanjang sesi), context tetap
  // "running" SAMPAI sesi berakhir, mereproduksi PERSIS gejala bug ducking
  // asli yang catatan panjang di _getAudioCtx() di atas klaim sudah
  // diperbaiki (klaim itu HANYA benar kalau playChime() memang terpanggil).
  // SEKARANG: suspend lagi SEKETIKA setelah pemanasan selesai, TAPI HANYA
  // kalau tidak ada playChime() yang sedang/akan memakai context ini
  // (`panggilanAktif <= 0`) -- counter yang SAMA dipakai playChime() sendiri
  // (lihat di bawah), jadi tidak perlu mekanisme baru terpisah, dan aman
  // dari race: panggilanAktif ditambah SECARA SINKRON di awal playChime()
  // (tidak ada await sebelum itu), jadi nilainya SUDAH akurat kapan pun
  // callback .then() di bawah ini kebetulan jalan.
  function _unlockAudio() {
    if (!_bolehPoll()) return;
    const ctx = _getAudioCtx();
    if (ctx && _perluResume(ctx)) {
      ctx.resume().then(() => {
        if (!_DESKTOP && panggilanAktif <= 0 && ctx.state === "running") ctx.suspend().catch(() => {});
      }).catch(() => {});
    }
  }

  // Pasang listener unlock HANYA setelah login+role terverifikasi (lihat
  // catatan panjang di atas) -- aman dipanggil berkali-kali, guard
  // _listenerUnlockTerpasang mencegah listener dobel terpasang.
  function _aktifkanMekanismeSuara() {
    if (_listenerUnlockTerpasang || !_bolehPoll()) return;
    _listenerUnlockTerpasang = true;
    ["pointerdown", "keydown"].forEach((ev) =>
      document.addEventListener(ev, _unlockAudio, { once: true, passive: true }));
  }

  // Dipanggil begitu _bolehPoll() berubah jadi false (logout/sesi
  // kedaluwarsa) -- hentikan reminder timer, hentikan SEMUA chime yang
  // masih aktif DENGAN BENAR, dan lepas listener unlock yang belum sempat
  // terpicu. Re-login berikutnya memasangnya lagi dari nol lewat
  // _aktifkanMekanismeSuara() di atas.
  //
  // BUGFIX (audit lanjutan -- panggilanAktif tidak sinkron setelah logout):
  // SEBELUMNYA fungsi ini cuma suspend() context langsung tanpa menghentikan
  // oscillator aktif satu per satu -- `panggilanAktif` (lihat playChime())
  // jadi tidak pernah dikurangi untuk chime yang terganggu, bisa membuat
  // playChime() BERIKUTNYA (setelah re-login) salah menyimpulkan "masih ada
  // yang menunggu" dan melewatkan suspend() yang semestinya terjadi.
  // SEKARANG: setiap oscillator "penutup" yang masih tercatat aktif
  // (_oscTerakhirAktifSet, lihat playChime()) dihentikan SATU PER SATU lewat
  // stop()-nya SENDIRI -- onended-nya TIDAK dikosongkan, jadi tetap memicu
  // pengurangan panggilanAktif yang benar (pola SAMA PERSIS perbaikan
  // live_chat_widget.js::_nonaktifkanMekanismeSuara()) -- BUKAN sekadar
  // mereset panggilanAktif=0 secara paksa, yang bisa membuat hitungan basi
  // kalau oscillator-nya ternyata belum benar-benar berhenti. Suspend()
  // LANGSUNG di sini HANYA dipanggil kalau TIDAK ADA satu pun oscillator
  // yang baru saja dihentikan (set kosong) -- kalau ADA, biarkan onended
  // masing-masing (lewat jalur counter yang sama seperti biasa) yang
  // memutuskan suspend, supaya tidak pernah ada dua keputusan suspend yang
  // berebut/race.
  function _nonaktifkanMekanismeSuara() {
    _hentikanReminder();
    // Hentikan SEMUA oscillator yang masih aktif (bukan cuma oscTerakhir
    // milik tiap panggilan) -- lihat catatan _semuaOscAktif di atas.
    // oscTerakhir ikut ada di set ini juga, jadi onended-nya (logika
    // panggilanAktif/suspend) tetap terpasang & tetap terpanggil wajar.
    for (const osc of _semuaOscAktif) {
      try { osc.stop(); } catch (e) {}
    }
    if (_semuaOscAktif.size === 0 && audioCtx && audioCtx.state === "running") {
      audioCtx.suspend().catch(() => {});
    }
    ["pointerdown", "keydown"].forEach((ev) =>
      document.removeEventListener(ev, _unlockAudio));
    _listenerUnlockTerpasang = false;
  }

  // BUGFIX (audit lanjutan -- race condition setTimeout antar panggilan):
  // SEBELUMNYA setiap playChime() menjadwalkan setTimeout(durasiTotalMs)
  // SENDIRI-SENDIRI untuk suspend context -- kalau DUA panggilan terjadi
  // berdekatan (mis. reminder 60 detik & push "booking_baru" nyaris
  // bersamaan, atau dua booking baru beruntun), setTimeout milik panggilan
  // PERTAMA bisa men-suspend context TEPAT SAAT panggilan KEDUA masih
  // aktif berbunyi -- chime kedua terpotong di tengah, bukan karena
  // durasinya memang sependek itu. Dua masalah sekaligus: (1) durasi
  // ditebak dari angka notes[] saat ITU dijadwalkan, bukan event nyata, (2)
  // TIDAK ADA koordinasi antar panggilan yang tumpang tindih. SEKARANG
  // diperbaiki dengan DUA perubahan: oscillator yang notenya berakhir
  // PALING TERAKHIR dipasangi onended (event-driven, presisi -- bukan lagi
  // setTimeout menebak durasi), DAN counter `panggilanAktif` menghitung
  // berapa panggilan playChime() yang CATATANnya belum selesai -- suspend
  // HANYA dieksekusi kalau TIDAK ADA panggilan lain yang masih menunggu
  // notenya sendiri selesai, supaya chime manapun yang sedang aktif
  // (termasuk dari panggilan LAIN yang tumpang tindih) tidak pernah
  // terpotong gara-gara panggilan lain keburu selesai duluan.
  let panggilanAktif = 0;

  // BUGFIX (audit lanjutan -- resume() tidak ditunggu/dicek hasilnya):
  // SEBELUMNYA ctx.resume() dipanggil fire-and-forget (.catch(() => {})
  // saja) lalu KODE LANGSUNG LANJUT membuat oscillator & menaikkan
  // panggilanAktif SEOLAH context sudah pasti "running" -- kalau resume()
  // gagal (autoplay diblokir) atau context berstatus "interrupted"
  // (lihat _perluResume() di atas) dan TIDAK PERNAH benar-benar jadi
  // "running", onended oscillator-nya juga TIDAK PERNAH terpanggil (waktu
  // context tidak pernah maju), sehingga panggilanAktif bocor permanen
  // (tidak pernah turun lagi ke 0) -- justru mereproduksi bug ducking yang
  // perbaikan ini coba cegah. SEKARANG playChime() async -- ditunggu dulu
  // resume()-nya BENAR-BENAR berhasil (dan state BENAR-BENAR "running")
  // sebelum satu oscillator pun dibuat atau penghitung apa pun disentuh.
  async function playChime() {
    if (!_bolehPoll()) return;
    const ctx = _getAudioCtx();
    if (!ctx) return;
    if (_perluResume(ctx)) {
      try {
        await ctx.resume();
      } catch (e) {
        return; // gagal (autoplay diblokir/ditolak) -- jangan buat oscillator ATAU menghitung apa pun.
      }
      // resume() resolve TAPI state ternyata tetap bukan "running" (mis.
      // masih "interrupted", atau logout terjadi persis selagi menunggu
      // await di atas) -- jangan lanjut.
      if (ctx.state !== "running" || !_bolehPoll()) return;
    }
    let sudahMenghitung = false; // dipakai finally di bawah -- jangan kurangi panggilanAktif kalau belum sempat ditambah.
    let oscTerakhir = null;
    let akhirTerakhir = -1; // start+dur milik oscTerakhir -- dipakai cari nada yang SELESAI paling akhir, DIPERBARUI per iterasi (lihat BUGFIX di bawah).
    try {
      const now = ctx.currentTime + TUNDA_MULAI_S;
      // Dua nada menaik (B5 -> E6), sine wave lembut, amplop volume landai
      // (attack cepat 20ms, decay eksponensial) -- durasi total ~1 detik,
      // sedikit lebih panjang dari bunyi notifikasi sekilas biasa supaya
      // cukup terasa sebagai pengingat.
      const notes = [
        { freq: 987.77, start: 0, dur: 0.55 },
        { freq: 1318.51, start: 0.17, dur: 0.9 },
      ];
      const master = ctx.createGain();
      master.gain.value = 0.22;
      master.connect(ctx.destination);
      panggilanAktif += 1;
      sudahMenghitung = true;
      // BUGFIX (audit lanjutan -- exception di tengah loop memotong nada
      // yang sudah berhasil jalan): SEBELUMNYA onended HANYA dipasang ke
      // oscTerakhir SETELAH seluruh loop selesai -- kalau exception terjadi
      // di tengah (mis. createOscillator() gagal untuk nada KEDUA, SETELAH
      // nada PERTAMA sukses start()/stop()), catch di bawah langsung
      // mengurangi panggilanAktif & BISA langsung suspend() -- padahal
      // oscillator nada PERTAMA (sudah terlanjur start(), masih aktif
      // berbunyi) belum tentu selesai, jadi ikut terpotong. SEKARANG
      // oscTerakhir/onended-nya diperbarui DI DALAM loop, SETIAP kali
      // berhasil membuat satu nada -- kalau exception terjadi di nada
      // berikutnya, nada SEBELUMNYA yang sudah berhasil tetap punya
      // onended terpasang dengan benar (TIDAK pernah dipotong), dan nada
      // LAMA yang digantikan (bukan lagi "yang terakhir") dilepas
      // onended-nya (fire-and-forget, aman -- BEDA dari live_chat_widget.js
      // yang Promise-based, di sini tidak ada yang menunggu resolve()-nya).
      for (const n of notes) {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = n.freq;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now + n.start);
        gain.gain.linearRampToValueAtTime(1, now + n.start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + n.start + n.dur);
        gain.gain.linearRampToValueAtTime(0, now + n.start + n.dur + 0.04); // turun ke NOL sebelum osc.stop -> tidak ada "klik" di ujung
        osc.connect(gain);
        gain.connect(master);
        osc.start(now + n.start);
        osc.stop(now + n.start + n.dur + 0.05);
        // Lacak SEMUA oscillator (bukan cuma oscTerakhir di bawah) --
        // lihat catatan _semuaOscAktif di atas file ini.
        _semuaOscAktif.add(osc);
        osc.addEventListener("ended", () => _semuaOscAktif.delete(osc));
        if (n.start + n.dur > akhirTerakhir) {
          if (oscTerakhir) {
            // Kandidat lama tidak lagi "yang terakhir" -- lepas onended DAN
            // keluarkan dari _oscTerakhirAktifSet (BUKAN dibatalkan
            // pemutarannya -- nadanya tetap jalan & berhenti sendiri sesuai
            // jadwal, cuma tidak lagi "ditunggu" penghitung panggilanAktif
            // ATAU _nonaktifkanMekanismeSuara(), supaya tidak ada referensi
            // basi yang tertinggal di set).
            oscTerakhir.onended = null;
            _oscTerakhirAktifSet.delete(oscTerakhir);
          }
          oscTerakhir = osc;
          akhirTerakhir = n.start + n.dur;
          _oscTerakhirAktifSet.add(oscTerakhir);
          oscTerakhir.onended = () => {
            _oscTerakhirAktifSet.delete(oscTerakhir);
            // BUGFIX Audio Ducking (lihat catatan panjang di _getAudioCtx()
            // di atas, DAN catatan race condition di atas fungsi ini):
            // suspend context ini HANYA begitu oscillator yang berakhir
            // PALING TERAKHIR benar-benar selesai (onended, event-driven)
            // DAN tidak ada panggilan lain yang masih menunggu notenya
            // sendiri (panggilanAktif <= 0 setelah panggilan ini
            // dikurangi) -- supaya audio session HANYA aktif selama ada
            // bunyi "ting" yang SUNGGUHAN masih berjalan (dari panggilan
            // manapun), tidak menggantung "running" tanpa batas waktu, DAN
            // tidak pernah memotong chime panggilan lain yang masih aktif.
            panggilanAktif -= 1;
            if (!_DESKTOP && panggilanAktif <= 0 && audioCtx && audioCtx.state === "running") {
              audioCtx.suspend().catch(() => {});
            }
          };
        }
      }
    } catch (e) {
      // Web Audio tidak didukung/diblokir, ATAU exception terjadi SEBELUM
      // nada mana pun berhasil dibuat sama sekali (oscTerakhir masih null)
      // -- TIDAK ADA yang sedang/akan berbunyi untuk panggilan ini, aman
      // dikurangi & (kalau perlu) disuspend LANGSUNG di sini. Kalau
      // oscTerakhir SUDAH terisi (minimal satu nada berhasil), onended-nya
      // SUDAH terpasang di loop atas dan akan menangani decrement+suspend
      // SENDIRI begitu benar-benar selesai -- TIDAK disentuh di sini supaya
      // tidak pernah memotongnya.
      if (sudahMenghitung && !oscTerakhir) {
        panggilanAktif -= 1;
        if (!_DESKTOP && panggilanAktif <= 0 && audioCtx && audioCtx.state === "running") {
          audioCtx.suspend().catch(() => {});
        }
      }
    }
  }

  // ---- Badge di sidebar (elemen dibuat oleh nav.js, id="booking-badge"
  // HANYA untuk admin -- lihat nav.js). Dicari ulang tiap poll (bukan
  // disimpan referensinya) karena sidebar di-render ULANG setiap pindah
  // menu (lihat router.js shell()), jadi elemen lama sudah tidak ada lagi
  // di DOM setelah navigasi. ----
  function _updateBadge(jumlah) {
    const badge = document.getElementById("booking-badge");
    if (!badge) return;
    if (jumlah > 0) {
      badge.textContent = jumlah > 99 ? "99+" : String(jumlah);
      badge.style.display = "";
    } else {
      badge.style.display = "none";
    }
  }

  function _bolehPoll() {
    if (typeof MugenState === "undefined" || !MugenState.isLoggedIn()) return false;
    const user = MugenState.getUser();
    return !!user && (user.role === "admin" || user.role === "staff");
  }

  function _hentikanReminder() {
    if (reminderTimer) {
      clearInterval(reminderTimer);
      reminderTimer = null;
    }
  }

  function _mulaiReminder() {
    if (reminderTimer) return; // sudah jalan
    reminderTimer = setInterval(() => {
      if (!_bolehPoll() || !(lastCount > 0)) {
        _hentikanReminder();
        return;
      }
      playChime();
    }, REMINDER_MS);
  }

  // Aplikasi desktop (Electron): tidak ada Web Push, jadi tampilkan
  // pemberitahuan sistem lewat Notification API lokal begitu booking baru
  // terdeteksi (aplikasi harus terbuka). Di browser/HP perilaku TIDAK berubah.
  async function _pemberitahuanDesktop(selisih) {
    try {
      if (typeof MugenPushNotif === "undefined" || !MugenPushNotif.isDesktopApp()) return;
      if (!("Notification" in window)) return;
      if (Notification.permission === "default") await Notification.requestPermission();
      if (Notification.permission !== "granted") return;
      const n = new Notification("Booking baru", {
        silent: true, // bunyi sudah dimainkan chime Rivoir; jangan tumpuk dengan nada bawaan Windows (terdengar kresek)
        body: selisih > 1 ? `${selisih} booking baru menunggu konfirmasi.` : "Ada booking baru menunggu konfirmasi.",
        icon: "../icons/icon-192.png",
      });
      n.onclick = () => { try { if (window.rivoirDesktop && window.rivoirDesktop.tampilkan) window.rivoirDesktop.tampilkan(); window.focus(); location.hash = "#/booking"; } catch (e) { /* abaikan */ } };
    } catch (e) { /* pemberitahuan bersifat tambahan, jangan ganggu polling */ }
  }

  async function _poll() {
    if (!_bolehPoll()) {
      _nonaktifkanMekanismeSuara();
      _updateBadge(0);
      lastCount = null;
      return;
    }
    _aktifkanMekanismeSuara();
    try {
      const hasil = await MugenApi.get("/api/booking/belum-dikonfirmasi");
      const jumlah = hasil.jumlah || 0;
      _updateBadge(jumlah);
      // Bunyi "booking baru masuk" HANYA kalau sudah ada baseline sebelumnya
      // (lastCount !== null) DAN angkanya naik -- supaya poll PERTAMA
      // setelah login/buka app (baseline belum diketahui) tidak dianggap
      // "booking baru" walau kebetulan sudah ada tunggakan booking lama.
      if (lastCount !== null && jumlah > lastCount) {
        playChime();
        _pemberitahuanDesktop(jumlah - lastCount);
      }
      lastCount = jumlah;
      if (jumlah > 0) _mulaiReminder();
      else _hentikanReminder();
    } catch (e) {
      // offline/gagal fetch -- diamkan, dicoba lagi di poll berikutnya (pola sama seperti sync_helper.py retry)
    }
  }

  // Dipanggil app.js (push "booking_baru") dan booking.js (setelah aksi
  // Verifikasi/Batalkan) -- DUA-DUANYA jalur nyata ("ada booking baru" atau
  // "admin baru saja bertindak"), BUKAN navigasi/visibility lagi (lihat
  // catatan panjang di atas file ini).
  function refreshNow() {
    _poll();
  }

  // REVISI (PERMINTAAN Owner TEGAS, versi awal): HANYA SATU KALI saat app
  // dibuka/login -- badge SELEBIHNYA mengandalkan PENUH push notification
  // "booking_baru"/"booking_berubah" (lihat app.js) untuk tetap akurat,
  // TANPA fetch tambahan apa pun saat navigasi/tab kembali terlihat.
  //
  // REVISI LANJUTAN (laporan Owner: badge tidak muncul SELAMA SPA dipakai,
  // baru muncul setelah F5 -- dikonfirmasi: booking yang bersangkutan
  // MEMANG masih genuinely menunggu verifikasi di server, bukan soal
  // notif_suara_dimatikan/field lain): push notification TIDAK SELALU
  // sampai ke tab yang sedang terbuka (keterbatasan Web Push -- browser/OS
  // bisa menunda atau gagal mengirim pesan dari Service Worker ke tab
  // foreground, DI LUAR kendali kode aplikasi ini) -- begitu push itu
  // gagal sampai, badge tidak PERNAH diperbarui lagi sampai reload penuh
  // (yang memanggil init() dari awal). PERMINTAAN Owner (disetujui
  // eksplisit, MELUNAKKAN pembatasan "zero polling" versi awal di atas,
  // BUKAN mengembalikan timer/interval): tambahkan jaring pengaman
  // event-driven (BUKAN polling berkala) -- lihat _pollUlangLatarBelakang()
  // di bawah, dipanggil HANYA saat (1) tab kembali terlihat
  // (visibilitychange) dan (2) setiap navigasi SPA (terapkanBadgeDariCache()
  // di bawah, dipanggil router.js). Reminder chime (playChime(), lihat
  // _mulaiReminder()) TETAP TIDAK terpengaruh -- itu murni bunyi lokal dari
  // lastCount yang sudah diketahui, tanpa request jaringan apa pun.
  function init() {
    _poll();
  }

  // Guard anti-tumpang-tindih (pola SAMA PERSIS pages/pos.js::
  // _cekUlangOverdueKalauPerlu()) -- kalau visibilitychange & navigasi SPA
  // kebetulan memicu hampir bersamaan, cukup SATU permintaan jaringan yang
  // benar-benar jalan, bukan dua sekaligus.
  let _sedangPollUlangLatarBelakang = false;
  async function _pollUlangLatarBelakang() {
    if (_sedangPollUlangLatarBelakang || !_bolehPoll()) return;
    _sedangPollUlangLatarBelakang = true;
    try {
      await _poll();
    } finally {
      _sedangPollUlangLatarBelakang = false;
    }
  }

  // Jaring pengaman push gagal sampai (lihat catatan panjang di init() di
  // atas) -- SATU listener document-level, didaftarkan SEKALI untuk sisa
  // umur SPA (bukan tiap render halaman), konsisten dengan pola
  // visibilitychange lain di seluruh aplikasi ini (mis. pages/booking.js).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") _pollUlangLatarBelakang();
  });

  // BUGFIX (laporan Owner: badge Booking cuma muncul SEKALI saat ada push
  // "booking_baru" masuk, lalu hilang lagi begitu pindah menu -- padahal
  // booking itu masih belum diverifikasi): router.js::shell() membuat
  // ULANG elemen <span id="booking-badge"> dari nol di SETIAP navigasi
  // (selalu tersembunyi di awal, lihat nav.js), dan refreshNow()/_poll()
  // SENGAJA TIDAK dipanggil lagi saat navigasi biasa (lihat catatan "ZERO
  // polling" panjang di atas file ini) -- badge baru itu jadi tidak
  // pernah terisi lagi sampai push/aksi berikutnya. Diperbaiki TANPA
  // menambah fetch jaringan apa pun: terapkan ULANG `lastCount` yang
  // SUDAH diketahui ke badge baru itu -- pola sama seperti MugenBrand.
  // applyToDom() di router.js::shell() (terapkan dari cache, bukan
  // refresh ulang ke server).
  function terapkanBadgeDariCache() {
    // BUGFIX Audio Ducking: dipanggil router.js di SETIAP navigasi SPA
    // (lihat docstring di atas) -- titik ini sudah pasti jalan tepat
    // setelah login berhasil, logout, maupun sesi kedaluwarsa, jadi dipakai
    // sekalian untuk cek ulang kelayakan mekanisme suara (lihat
    // _aktifkanMekanismeSuara()/_nonaktifkanMekanismeSuara() di atas),
    // pola SAMA PERSIS live_chat_widget.js::refreshBadge().
    if (_bolehPoll()) _aktifkanMekanismeSuara();
    else _nonaktifkanMekanismeSuara();
    // Terapkan DULU dari cache (instan, tanpa jaringan) supaya badge dari
    // elemen <span id="booking-badge"> yang baru dibuat router.js langsung
    // benar SEKETIKA -- BARU SETELAH itu jaring pengaman push gagal sampai
    // (lihat catatan panjang di init() di atas) jalan di latar belakang,
    // fire-and-forget, TIDAK menunda navigasi/render halaman tujuan sama
    // sekali.
    _updateBadge(lastCount || 0);
    _pollUlangLatarBelakang();
  }

  return { init, refreshNow, terapkanBadgeDariCache };
})();
