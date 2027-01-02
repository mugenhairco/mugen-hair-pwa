// live_chat_widget.js — FITUR BARU Persistent Floating Live Chat (PERMINTAAN
// Owner): tombol chat mengambang gaya WhatsApp, selalu tampil di pojok
// kanan-bawah untuk Owner/Admin ('staff' dengan izin_live_chat_lihat), di
// LUAR <div id="app"> (lihat router.js::shell() -- appRoot.innerHTML="" tiap
// pindah menu akan menghapus APAPUN di dalam #app, jadi widget ini SENGAJA
// mount langsung ke document.body, SEKALI untuk sisa umur SPA, supaya
// riwayat percakapan & state buka/tutup TIDAK PERNAH hilang/dibuat ulang
// saat user berpindah menu -- pola arsitektur SAMA PERSIS modul app-wide
// lain yang sudah ada (booking_notif.js/izin_notif.js), hanya ini sekarang
// punya UI mengambang, bukan cuma badge angka.
//
// Data (kontak/thread/kirim/gambar) memakai endpoint backend YANG SAMA
// dengan halaman penuh Inbox Live Chat (pages/live_chat.js, #/live-chat) --
// TIDAK ADA endpoint baru. Kartu "Hubungkan WhatsApp" (status/QR Baileys)
// SENGAJA TIDAK ada di sini -- dipindah ke menu WhatsApp (PERMINTAAN Owner,
// lihat pages/whatsapp.js) karena itu kredensial sensitif (nomor WA toko),
// bukan percakapan sehari-hari.
//
// Pola permission SAMA PERSIS booking_notif.js/izin_notif.js: TIDAK ADA
// setInterval ke jaringan sama sekali. REVISI (PERMINTAAN Owner TEGAS,
// isu bandwidth Render: "walaupun ada aktivitas pindah halaman/menu, itu
// JANGAN ada polling -- polling itu HANYA kalau ada booking online
// masuk"): refreshBadge() SEKARANG murni mengatur tampil/sembunyi widget
// (kelayakan login+role+izin, dicek ULANG tiap pemanggilan, TANPA fetch
// jaringan apa pun) -- dipanggil tiap pindah menu lewat router.js & tab
// kembali terlihat, SAMA SEPERTI SEBELUMNYA, TAPI TIDAK LAGI memicu
// _muatKontak(). Fetch data kontak/badge HANYA terjadi di 4 titik: (1)
// SATU KALI saat boot/login (lihat init() di bawah -- supaya badge unread
// terisi sejak awal, bukan nol sampai ada push/dibentangkan), (2) sekali
// setiap widget DIBENTANGKAN (_bukaPanel()), (3) push "live_chat_masuk"
// (pesan masuk/keluar -- ini BUKAN "polling", ini pesan yang memang baru
// terjadi), (4) push "booking_baru" (SATU-SATUNYA jaring pengaman yang
// disengaja, lihat refreshKontakSaatBookingBaru() di bawah). TIDAK ADA
// fetch lain di luar 4 titik itu -- pindah menu/halaman berkali-kali
// selama widget terbuka maupun tertutup TIDAK memicu jaringan apa pun.

const MugenLiveChatWidget = (() => {
  // Perbedaan tampilan mobile (full screen) vs desktop (panel mengambang)
  // MURNI CSS (media query 820px, SAMA PERSIS breakpoint sidebar/topbar --
  // lihat router.js::_posisikanTopbar() -- di style.css ".rfc-panel") --
  // JS di bawah ini TIDAK bercabang berdasar ukuran layar sama sekali,
  // satu alur DOM/logika yang sama untuk kedua bentuk tampilan.

  let _dom = null; // root element, dibangun SEKALI (lihat _bangunDomSekali())
  let _elemFabBadge = null;
  // Tombol mengambang meredup (opacity 0.35, tidak pernah hilang total) kalau 2 detik tidak dipakai.
  let _elemFab = null;
  let _fabTimerRedup = null;
  let _fabKursorDiAtas = false;
  let _fabTotalBelumDibuka = 0;
  const _FAB_REDUP_MS = 2000;
  let _elemPanel = null;
  let _elemHeaderTitle = null;
  let _elemBtnBack = null;
  let _elemListWrap = null;
  let _elemList = null;
  let _elemThreadWrap = null;
  let _elemThread = null;
  let _elemInputBalas = null;
  let _elemInputFile = null;
  let _elemBtnKirim = null;
  let _tabsCtl = null;
  let _elemReplyPreview = null; // FITUR BARU Reply WhatsApp -- lihat _bangunDomSekali()/_setBalasKe()

  let _isOpenPanel = false;
  let _screen = "list"; // "list" | "thread"
  let _nomorAktif = null;
  let _kontakList = [];

  // FITUR BARU Pengingat Bunyi Live Chat (PERMINTAAN Owner, model SAMA seperti pengingat booking di booking_notif.js):
  // chat masuk yang BELUM DIBUKA di Live Chat -> nada notif dibunyikan ulang tiap 1 MENIT sampai chatnya dibuka, atau
  // otomatis berhenti 60 MENIT sesudah pesan itu masuk (pengaman: chat yang sengaja didiamkan tidak berbunyi terus).
  // Timer LOKAL di aplikasi (setInterval) -- TANPA cron. BUGFIX (laporan Owner: "suara terus berbunyi walau tidak ada chat
  // yang belum dibaca"): sebelum SETIAP bunyi pengingat, daftar kontak dimuat ulang SEKALI (hanya selama ada pengingat
  // aktif, maksimal 1 permintaan/menit, paling lama 60 menit per pesan) dan chat yang sudah tidak punya pesan belum dibaca
  // (dibaca/dibalas dari HP toko atau perangkat lain) dihapus dari pengingat -- lihat _pangkasPengingatSesuaiDaftar().
  // Seperti pengingat booking, hanya berbunyi selagi aplikasi terbuka (aplikasi tertutup = hanya notifikasi push pertama).
  const PENGINGAT_JEDA_MS = 60000;           // 1 menit
  const PENGINGAT_BATAS_MS = 60 * 60000;     // 60 menit sejak pesan masuk
  const _pengingat = new Map();              // nomor_wa -> ms waktu pesan masuk terakhir yang belum dibuka
  const _pengingatDicatat = new Map();       // nomor_wa -> ms kapan pengingat ini DICATAT di aplikasi (pengaman pemangkasan)
  let _pengingatTimer = null;
  let _pengingatDisemai = false;             // seed dari daftar kontak hanya SEKALI (saat boot), bukan tiap _muatKontak()
  // FITUR BARU Reply WhatsApp (kutipan pesan, PERMINTAAN Owner, Widget
  // mengambang SAJA -- lihat keputusan cakupan di pages/live_chat.js).
  // Diisi _setBalasKe() saat Admin menekan tombol "reply" pada sebuah
  // bubble: { id, label, teks } -- `id` adalah id live_chat_pesan (dikirim
  // sebagai balas_ke_pesan_id ke POST /kirim), `label`/`teks` HANYA untuk
  // tampilan bar pratinjau (lihat _renderReplyPreview()). Direset (null)
  // tiap pindah kontak (_bukaThread()) maupun setelah kirim sukses.
  let _balasKe = null;
  // FITUR BARU (PERMINTAAN Owner, SAMA PERSIS pages/live_chat.js): filter
  // tab "Semua"/"Belum Dibaca"/"Penting" -- MURNI client-side.
  let _filterAktif = "semua";
  let _cariQuery = ""; // RESTYLE: pencarian nama/nomor (client-side)
  // Daftar percakapan: tampil 10 terbaru dulu, "Muat lebih" menambah 10. Filter/pencarian/hitungan tetap atas SELURUH daftar
  // (hanya metadata ringan, tanpa isi pesan) -- jadi badge total & filter "Belum Dibaca"/"Penting" tetap benar.
  const _KONTAK_PER_HALAMAN = 10;
  let _jumlahKontakTampil = _KONTAK_PER_HALAMAN;
  let _elemHeaderSub = null;
  let _elemIkonHeader = null;
  let _btnHeaderStar = null;
  let _btnHeaderMenu = null;
  let _elemChips = null;
  // FITUR BARU Real-Time Update Live Chat (PERMINTAAN Owner, SAMA PERSIS
  // pages/live_chat.js): pesan masuk/keluar SELALU real-time lewat push
  // "live_chat_masuk" (lihat suntikPesanMasuk() di bawah -- app.js
  // meneruskannya TANPA SYARAT panel terbuka atau tidak). REVISI (laporan
  // Owner, isu bandwidth Render): timer setInterval yang SEBELUMNYA jadi
  // jaring pengaman untuk status "sudah dibaca di WA asli" (tidak ada push
  // khusus untuk itu) DIHAPUS TOTAL -- jaring pengamannya SEKARANG dipicu
  // push "booking_baru" yang SUDAH ADA (lihat refreshKontakSaatBookingBaru()
  // di bawah, dipanggil app.js) -- Owner menilai booking online baru
  // biasanya diikuti pesan WA customer juga, jadi momen itu dipakai
  // sekalian mengecek ulang kontak, TANPA timer jaringan apa pun yang jalan
  // sendiri selagi tidak ada aktivitas.

  // FITUR BARU Suara Notifikasi Pesan Masuk (PERMINTAAN Owner): dipakai
  // app.js SETIAP kali push "live_chat_masuk" berarah "masuk" (pesan
  // customer BARU, BUKAN pesan yang dikirim manual dari HP toko sendiri --
  // lihat routers/live_chat_baileys.py, field `arah` di payload `data`) --
  // jalan SELAMA app ini punya minimal satu tab/instance terbuka
  // (foreground ATAU background) DAN user SEDANG login (lihat _bolehTampil()
  // di bawah) -- TIDAK terikat ke widget/halaman Live Chat sedang dibuka
  // atau tidak (lihat app.js, listener push "live_chat_masuk").
  // KETERBATASAN PLATFORM (tidak bisa diakali dari kode PWA): kalau app
  // BENAR-BENAR tertutup total (tidak ada tab/instance sama sekali), suara
  // kustom ini TIDAK bisa diputar -- hanya nada default sistem HP yang
  // berbunyi (Web Push API tidak punya opsi "sound" sama sekali, baik iOS
  // maupun Android/Chrome, beda dari aplikasi native).
  //
  // BUGFIX (laporan Owner: musik app lain tetap mengecil lama -- audio
  // ducking -- walau masih di halaman Login/belum login, di HP maupun
  // Mac, sampai Rivoir ditutup total): akar masalahnya DULU listener
  // unlock pointerdown/keydown dipasang TANPA SYARAT begitu script ini
  // dimuat (termasuk di halaman Login, SEBELUM ada sesi sama sekali) --
  // sentuhan/ketikan pertama APA PUN di halaman Login sudah memicu
  // play()+pause() sekali, cukup untuk membuat OS (terutama Safari/macOS)
  // menahan audio session tetap aktif selama tab ini masih hidup, padahal
  // user belum tentu login/punya akses Live Chat sama sekali. SEKARANG:
  // listener unlock HANYA dipasang setelah _bolehTampil() true (lihat
  // _aktifkanMekanismeSuara()/_nonaktifkanMekanismeSuara() di bawah,
  // dipanggil dari refreshBadge() -- satu-satunya titik "cek ulang
  // kelayakan" yang SUDAH dipanggil di tiap navigasi SPA, termasuk tepat
  // setelah login berhasil/logout/sesi kedaluwarsa, lihat router.js baris
  // ~815 dan login.js yang memanggil MugenRouter.handle() langsung setelah
  // setSession()) -- dan mainkanSuaraPesanMasuk() sendiri MEMERIKSA ULANG
  // _bolehTampil() sebelum memutar sebagai lapis kedua (push bisa saja
  // sudah "in flight" tepat saat logout terjadi).
  //
  // BUGFIX LANJUTAN (audit iOS Control Center -- Spotify bisa BERHENTI,
  // bukan cuma mengecil, dan "MUGEN Hair Co." muncul sebagai pemutar media
  // di Control Center iPhone): akar masalah yang ditemukan -- fungsi ini
  // SEBELUMNYA memakai `HTMLAudioElement` sungguhan (`new Audio(...)` +
  // `.play()`), dan WebKit/iOS mendaftarkan HALAMAN sebagai pemutar media
  // aktif ("Now Playing") begitu `HTMLMediaElement.play()` dipanggil --
  // TIDAK PERLU `navigator.mediaSession` apa pun, murni efek samping bawaan
  // memutar `<audio>`/`<video>`. REVISI SELANJUTNYA (sempat memakai
  // AudioBufferSourceNode hasil decode MP3 asli): decode+fetch itu SEKARANG
  // DIHAPUS juga -- suara diganti sintesis murni OscillatorNode+GainNode
  // (SAMA teknik dengan booking_notif.js::playChime(), TIDAK ADA
  // HTMLMediaElement MAUPUN AudioBuffer/fetch jaringan sama sekali lagi di
  // sini), nada tunggal lembut dengan decay cepat yang mendekati karakter
  // file MP3 lama (durasi suara efektif file lama ~1.5 detik per
  // ffmpeg/silencedetect, nada tunggal -- BEDA dari chime Booking yang dua
  // nada menaik, supaya tetap mudah dibedakan). CATATAN JUJUR: kecocokan
  // timbre PERSIS dengan file lama TIDAK diverifikasi dengan telinga
  // (agen tidak bisa memutar audio) -- hanya durasi/karakter lembut-tunggal
  // yang didekati dari analisis ffmpeg.
  //
  // BUGFIX LANJUTAN LAGI (audit lanjutan -- race condition resume()/
  // suspend()): revisi SEBELUMNYA punya DUA jalur suspend INDEPENDEN --
  // (1) _unlockAudioPesanMasuk() resume() lalu suspend() lagi lewat
  // `.then()` ASINKRON terpisah, (2) mainkanSuaraPesanMasuk() resume() lalu
  // suspend() lewat `onended` sumbernya sendiri. Kalau KEDUANYA kebetulan
  // tumpang tindih (gesture unlock & push notifikasi nyaris bersamaan),
  // `.then()` jalur (1) bisa suspend context PERSIS saat jalur (2) baru
  // mulai memutar (resume()-nya sendiri belum tentu "menang" duluan) --
  // AudioBufferSourceNode/oscillator yang di-start() pada context yang
  // keburu suspended TIDAK BERBUNYI (silent, bukan error) -- notifikasi
  // hilang tanpa jejak. SEKARANG: HANYA ADA SATU jalur yang pernah memanggil
  // suspend() di seluruh file ini -- unlock dan notifikasi SUNGGUHAN
  // KEDUANYA lewat _antrePemutaran() yang SAMA (rantai Promise FIFO, lihat
  // di bawah), jadi tidak mungkin lagi dua keputusan resume/suspend
  // berjalan paralel yang bisa saling menimpa.
  //
  // Rantai Promise ini SEKALIAN menjawab permintaan "notifikasi tidak
  // bertumpuk atau terpotong": setiap panggilan (unlock MAUPUN notifikasi
  // sungguhan) HARUS menunggu giliran sebelumnya BENAR-BENAR selesai
  // (termasuk nada-nya habis diputar) sebelum mulai -- dua pesan masuk
  // berdekatan akan berbunyi BERURUTAN utuh, bukan ditimpa/dipotong.
  //
  // REVISI KARAKTER NADA (PERMINTAAN Owner, ganti nada notifikasi): nada
  // tunggal di atas (880->660, 0.4 detik) diganti nada ORISINAL dua-nada
  // menaik + partial harmonik oktaf (kesan "lonceng" lembut, lihat
  // _bangunDanMainkanNada() di bawah) -- Owner sempat minta nada ini
  // dibuat semirip mungkin ke nada AirDrop iPhone (bahkan diminta analisis
  // spektrum dari rekaman asli), TAPI DITOLAK: mereproduksi aset bersuara
  // sistem Apple dengan target kemiripan setinggi itu untuk dipakai di
  // produk komersial (Rivoir dijual ke toko lain) tetap berisiko sebagai
  // pelanggaran hak cipta terlepas dari metodenya (DSP/sintesis atau
  // bukan) -- SAMA PERSIS alasan nada lama ini TIDAK PERNAH memakai file
  // MP3 asli iPhone sejak awal (lihat BUGFIX LANJUTAN di atas). Nada baru
  // di bawah ini HANYA terinspirasi KARAKTER yang diminta Owner (pendek,
  // jernih, lembut, terasa modern) -- BUKAN rekonstruksi/target kemiripan
  // ke rekaman apa pun, dan durasinya SENGAJA 0.2 detik lebih panjang dari
  // nada lama (permintaan Owner eksplisit), tetap beda jelas dari dua-nada
  // Booking (interval, durasi, timbre semua beda).
  let _audioCtx = null;
  // Aplikasi desktop (Electron/Windows): lihat catatan _DESKTOP di booking_notif.js --
  // suspend/resume tiap bunyi + puncak gain 1 yang bertumpuk = "kresek". Context
  // dibiarkan berjalan dan nada dimulai setelah jeda singkat; volume jumlah semua
  // partial dijaga di bawah 1.0 (NADA_LEVEL) supaya tidak clipping.
  const _DESKTOP = /Electron\//.test((typeof navigator !== "undefined" && navigator.userAgent) || "");
  const TUNDA_MULAI_S = _DESKTOP ? 0.08 : 0; // HP/browser: perilaku lama tidak berubah
  let _listenerUnlockTerpasang = false;
  // SEMUA oscillator yang SEDANG main (fundamental + partial harmonik,
  // KEDUA nada) -- dipakai _nonaktifkanMekanismeSuara() untuk hentikan
  // paksa saat logout. BUKAN LAGI satu oscillator tunggal (`_oscAktif`)
  // seperti versi nada lama -- nada baru di _bangunDanMainkanNada() perlu
  // beberapa oscillator sekaligus per notifikasi, pola Set ini SAMA PERSIS
  // booking_notif.js::_semuaOscAktif (alasan sama: harus bisa menghentikan
  // SEMUANYA, bukan cuma satu, saat logout mendadak).
  let _oscAktifSet = new Set();
  let _rantaiPemutaran = Promise.resolve(); // "kunci" FIFO -- setiap giliran menunggu rantai SEBELUMNYA, lihat _antrePemutaran().
  let _jumlahMenungguGiliran = 0; // termasuk yang SEDANG main -- dipakai memutuskan boleh/tidaknya suspend di akhir giliran.

  function _getAudioCtx() {
    if (_audioCtx) return _audioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    _audioCtx = new Ctx(); // SATU AudioContext dipakai ulang seumur halaman -- TIDAK PERNAH dibuat baru per notifikasi.
    return _audioCtx;
  }

  // BUGFIX (audit lanjutan -- status "interrupted" Safari/iOS tidak
  // ditangani): sama seperti booking_notif.js -- AudioContext.state bisa
  // berupa "interrupted" (non-standar, di luar suspended/running/closed)
  // saat ada gangguan seperti telepon/Siri masuk. SEBELUMNYA kode di bawah
  // hanya mengecek `=== "suspended"`.
  function _perluResume(ctx) {
    return ctx.state === "suspended" || ctx.state === "interrupted";
  }

  function _bolehTampil() {
    if (typeof MugenState === "undefined" || !MugenState.isLoggedIn()) return false;
    const user = MugenState.getUser();
    return !!user && (user.role === "admin" || user.role === "staff");
  }

  // ---- Nada Live Chat (SINTETIS, semua perangkat) ----
  // Diturunkan dari analisis spektrum "racikan halus2" (PERMINTAAN Owner: dijadikan
  // sintetis dulu sebelum masuk Rivoir): suaranya ternyata hanya tiga bagian --
  // (1) nada utama sinus 2110 Hz yang meluruh perlahan (kurva volume di bawah,
  // diukur dari rekaman), (2) kilau sinus 5792 Hz yang meluruh cepat (tau ~0.09 dtk)
  // untuk kesan "ting" di awal, (3) transien sinus 2552 Hz sangat singkat di awal.
  // Murni osilator Web Audio (TANPA file, TANPA data rekaman, TANPA elemen <audio>)
  // -- jalur yang sama dengan nada lama, jadi aman untuk iOS (tidak jadi pemutar
  // "Now Playing"). Mirip tetapi tidak identik dengan rekamannya (ekor lebih bersih).
  const NADA_LEVEL = 1.6; // puncak jumlah ketiga partial ~0.6 skala penuh -- aman dari clipping
  const NADA_UTAMA_HZ = 2110;
  const NADA_UTAMA_KURVA = [ // [detik, amplitudo] -- diinterpolasi linear
    [0, 0], [0.012, 0.26], [0.10, 0.264], [0.175, 0.227], [0.25, 0.160], [0.325, 0.137],
    [0.40, 0.135], [0.475, 0.115], [0.55, 0.112], [0.625, 0.098], [0.70, 0.069],
    [0.775, 0.047], [0.85, 0.030], [0.925, 0.020], [1.0, 0.017], [1.2, 0.010],
    [1.5, 0.003], [1.9, 0],
  ];
  const NADA_KILAU = { hz: 5792, amp: 0.17, tau: 0.09, tahan: 0.8 };
  const NADA_TRANSIEN = { hz: 2552, amp: 0.04, tau: 0.02, tahan: 0.2 };

  // Satu partial yang meluruh eksponensial lalu dipaksa NOL penuh sebelum stop()
  // (tanpa "klik" di ujung). Dilacak di _oscAktifSet supaya logout bisa
  // menghentikannya (lihat _nonaktifkanMekanismeSuara()).
  function _partialMeluruh(ctx, tujuan, mulai, p, skala) {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(p.hz, mulai);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, mulai);
    gain.gain.linearRampToValueAtTime(p.amp * skala, mulai + 0.003);
    gain.gain.setTargetAtTime(0, mulai + 0.003, p.tau);
    gain.gain.setValueAtTime(0, mulai + p.tahan);
    osc.connect(gain);
    gain.connect(tujuan);
    osc.start(mulai);
    osc.stop(mulai + p.tahan + 0.02);
    _oscAktifSet.add(osc);
    osc.addEventListener("ended", () => _oscAktifSet.delete(osc));
    return osc;
  }

  // `gainPuncak` HAMPIR NOL untuk pemanasan unlock (lihat _unlockAudioPesanMasuk())
  // -- pemanasan cukup memutar transien pendek (0.2 dtk) supaya antrean pertama
  // tidak tertahan 1.9 dtk -- TAPI tetap benar-benar start()/stop() lewat jalur
  // ANTRIAN YANG SAMA (penting untuk race condition resume/suspend), dan
  // `gainPuncak`=1 untuk notifikasi sungguhan. Resolve() dipanggil tepat saat
  // oscillator yang selesai PALING AKHIR benar-benar berhenti (event-driven lewat
  // onended, BUKAN tebakan durasi lewat setTimeout).
  function _bangunDanMainkanNada(ctx, gainPuncak) {
    return new Promise((resolve) => {
      const mulai = ctx.currentTime + TUNDA_MULAI_S;
      const skala = Math.max(gainPuncak, 0.0001) * NADA_LEVEL;
      const master = ctx.createGain();
      master.gain.value = 1;
      master.connect(ctx.destination);
      const pemanasan = gainPuncak < 0.001;
      const transien = _partialMeluruh(ctx, master, mulai, NADA_TRANSIEN, skala);
      if (pemanasan) {
        transien.onended = () => resolve();
        return;
      }
      _partialMeluruh(ctx, master, mulai, NADA_KILAU, skala);
      const utama = ctx.createOscillator();
      utama.type = "sine";
      utama.frequency.setValueAtTime(NADA_UTAMA_HZ, mulai);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, mulai);
      for (let i = 1; i < NADA_UTAMA_KURVA.length; i++) {
        gain.gain.linearRampToValueAtTime(NADA_UTAMA_KURVA[i][1] * skala, mulai + NADA_UTAMA_KURVA[i][0]);
      }
      utama.connect(gain);
      gain.connect(master);
      const akhir = mulai + NADA_UTAMA_KURVA[NADA_UTAMA_KURVA.length - 1][0];
      utama.start(mulai);
      utama.stop(akhir + 0.05);
      _oscAktifSet.add(utama);
      utama.addEventListener("ended", () => _oscAktifSet.delete(utama));
      utama.onended = () => resolve(); // nada utama berakhir PALING AKHIR (1.9 dtk)
    });
  }

  // SATU-SATUNYA titik yang boleh memanggil ctx.suspend() di seluruh file
  // ini (lihat catatan panjang BUGFIX race condition di atas) -- dipakai
  // BAIK oleh unlock (gainPuncak nyaris nol) MAUPUN notifikasi sungguhan
  // (gainPuncak=1), SELALU lewat rantai FIFO _rantaiPemutaran supaya tidak
  // pernah ada dua keputusan resume/suspend berjalan paralel.
  async function _antrePemutaran(gainPuncak) {
    _jumlahMenungguGiliran += 1;
    const tungguGiliranSebelumnya = _rantaiPemutaran;
    let lepasGiliranIni;
    _rantaiPemutaran = new Promise((resolve) => { lepasGiliranIni = resolve; });
    await tungguGiliranSebelumnya; // FIFO -- tunggu SEMUA giliran sebelumnya tuntas (termasuk nadanya habis diputar).
    try {
      if (!_bolehTampil()) return;
      const ctx = _getAudioCtx();
      if (!ctx) return;
      // BUGFIX (audit lanjutan -- kegagalan resume() TIDAK dicek, FIFO bisa
      // macet permanen): SEBELUMNYA `.catch(() => {})` di sini cuma mencegah
      // unhandled rejection, TAPI eksekusi tetap LANJUT ke
      // _bangunDanMainkanNada() APA PUN hasil resume()-nya -- kalau resume()
      // gagal (autoplay diblokir) atau context berstatus "interrupted" dan
      // TIDAK PERNAH benar-benar jadi "running", oscillator yang dibuat di
      // _bangunDanMainkanNada() dijadwalkan pada context yang waktunya tidak
      // pernah maju -- onended-nya TIDAK PERNAH terpicu, Promise yang
      // di-await DI BAWAH menggantung SELAMANYA, `finally` tidak pernah
      // jalan, dan SELURUH rantai FIFO (giliran manapun yang antre di
      // belakangnya) ikut macet permanen sampai tab di-reload. SEKARANG:
      // resume() benar-benar ditunggu HASILNYA -- gagal ATAU context tetap
      // tidak "running" setelahnya -> `return` di sini (finally TETAP jalan
      // normal, melepas giliran berikutnya), TIDAK PERNAH membuat oscillator
      // pada context yang belum pasti running.
      if (_perluResume(ctx)) {
        try {
          await ctx.resume();
        } catch (e) {
          return; // gagal (autoplay diblokir/ditolak) -- jangan buat oscillator.
        }
        if (ctx.state !== "running") return; // resume() resolve TAPI tetap bukan "running" (mis. masih "interrupted").
      }
      if (!_bolehTampil()) return; // cek ulang -- resume() bisa menunda, user mungkin sudah logout.
      await _bangunDanMainkanNada(ctx, gainPuncak);
    } finally {
      _jumlahMenungguGiliran -= 1;
      lepasGiliranIni(); // persilakan giliran BERIKUTNYA (kalau ada yang sudah antre) jalan.
      // Suspend HANYA kalau TIDAK ADA giliran lain yang masih menunggu --
      // _jumlahMenungguGiliran SUDAH dikurangi barusan (giliran ini sendiri),
      // jadi 0 berarti benar-benar tidak ada antrean lagi di belakang.
      if (_jumlahMenungguGiliran <= 0) {
        const ctx = _getAudioCtx();
        if (!_DESKTOP && ctx && ctx.state === "running") ctx.suspend().catch(() => {});
      }
    }
  }

  // Kebijakan autoplay browser modern (termasuk Safari iOS) memblokir audio
  // SEBELUM ada interaksi user sama sekali -- "pemanasan" sekali di sini
  // (resume() dalam gesture, lewat _antrePemutaran() YANG SAMA dengan
  // notifikasi sungguhan) melepas kuncinya untuk resume() berikutnya yang
  // dipicu non-interaktif (push masuk saat user sedang di menu lain), pola
  // SAMA PERSIS booking_notif.js::_unlockAudio() tapi SEKARANG lewat jalur
  // antrian tunggal (lihat BUGFIX race condition di atas). Dipanggil
  // sebagai listener HANYA kalau _aktifkanMekanismeSuara() sudah
  // memasangnya (lihat di bawah) -- tapi tetap jaga-jaga cek ulang
  // _bolehTampil() di sini juga (lapis kedua, andai listener sempat
  // terpicu persis saat logout).
  function _unlockAudioPesanMasuk() {
    if (!_bolehTampil()) return;
    _antrePemutaran(0.0001).catch(() => {}); // nyaris tanpa suara, murni pemanasan -- lihat catatan di atas.
  }

  // Pasang listener unlock HANYA setelah login+role terverifikasi (lihat
  // catatan panjang di atas) -- aman dipanggil berkali-kali (mis. tiap
  // navigasi lewat refreshBadge()), guard _listenerUnlockTerpasang
  // mencegah listener dobel terpasang selama sesi yang sama.
  function _aktifkanMekanismeSuara() {
    if (_listenerUnlockTerpasang || !_bolehTampil()) return;
    _listenerUnlockTerpasang = true;
    ["pointerdown", "keydown"].forEach((ev) =>
      document.addEventListener(ev, _unlockAudioPesanMasuk, { once: true, passive: true }));
  }

  // Dipanggil begitu _bolehTampil() berubah jadi false (logout/sesi
  // kedaluwarsa, lihat refreshBadge()) -- hentikan pemutaran yang mungkin
  // sedang berjalan DAN lepas listener unlock yang belum sempat terpicu
  // (kalau listener SUDAH terpicu duluan karena {once:true},
  // removeEventListener di sini aman/no-op). Re-login berikutnya akan
  // memasangnya lagi dari nol lewat _aktifkanMekanismeSuara() di atas.
  //
  // BUGFIX (audit lanjutan -- Promise _bangunDanMainkanNada() menggantung
  // saat logout): SEBELUMNYA baris ini mengosongkan `_oscAktif.onended`
  // SEBELUM memanggil `.stop()` -- event "ended" yang tetap terpicu akibat
  // stop() itu jadi TIDAK PERNAH memanggil resolve() di
  // _bangunDanMainkanNada(), membuat Promise yang sedang di-`await`
  // _antrePemutaran() menggantung SELAMANYA untuk giliran itu -- `finally`
  // block-nya (yang mengurangi _jumlahMenungguGiliran & memanggil
  // lepasGiliranIni()) tidak pernah jalan, sehingga GILIRAN LAIN yang
  // sudah terlanjur antre di belakangnya (kalau ada) ikut menggantung
  // permanen juga, bahkan setelah re-login (reset paksa di bawah SEBELUMNYA
  // cuma menyembunyikan gejalanya di modul, bukan menyelesaikan Promise
  // yang sudah terlanjur menggantung).
  //
  // SEKARANG: onended TIDAK dikosongkan -- stop() di bawah memicu "ended"
  // seperti biasa, me-resolve Promise itu dengan benar, sehingga
  // _antrePemutaran() yang menunggunya BENAR-BENAR selesai (finally-nya
  // jalan). Giliran manapun yang sudah antre di belakangnya otomatis ikut
  // "lewat" dengan sendirinya lewat rantai FIFO yang SAMA (masing-masing
  // mengecek ulang _bolehTampil() di awal gilirannya sendiri dan berhenti
  // tanpa bersuara kalau memang sudah logout) -- TIDAK PERLU reset paksa
  // _rantaiPemutaran/_jumlahMenungguGiliran sama sekali, karena rantai
  // yang BENAR-BENAR selesai secara alami sudah otomatis bersih dengan
  // nilai yang akurat, siap dipakai lagi begitu re-login. Suspend() JUGA
  // TIDAK dipanggil langsung di sini lagi -- oscillator yang baru
  // dihentikan ini (lewat onended-nya sendiri, di _bangunDanMainkanNada())
  // yang akan memutuskan suspend lewat jalur SATU-SATUNYA yang sama
  // seperti biasa (_antrePemutaran()'s finally), supaya tidak pernah ada
  // DUA keputusan suspend yang berebut/race.
  function _nonaktifkanMekanismeSuara() {
    _hentikanSemuaPengingat(); // logout/izin dicabut -> tidak ada lagi bunyi berulang
    _pengingatDisemai = false; // login berikutnya (mungkin akun lain) disemai ulang
    // Hentikan SEMUA oscillator yang masih aktif (fundamental+harmonik,
    // kedua nada -- BUKAN LAGI satu oscillator tunggal, lihat catatan
    // _oscAktifSet di atas). Iterasi SALINAN array (bukan Set-nya
    // langsung) -- stop() di bawah bisa memicu "ended" (-> listener-nya
    // menghapus diri dari _oscAktifSet) SELAGI loop ini berjalan, mengubah
    // Set yang sedang di-iterasi langsung kalau tidak disalin dulu.
    for (const osc of Array.from(_oscAktifSet)) {
      try { osc.stop(); } catch (e) {}
      // JANGAN hapus dari _oscAktifSet di sini -- listener "ended"-nya
      // sendiri (di _bangunDanMainkanNada()) yang melakukan itu begitu
      // benar-benar "ended", konsisten dengan jalur normal (bukan jalur
      // paksa logout).
    }
    ["pointerdown", "keydown"].forEach((ev) =>
      document.removeEventListener(ev, _unlockAudioPesanMasuk));
    _listenerUnlockTerpasang = false;
  }

  function _hentikanTimerPengingat() {
    if (_pengingatTimer) { clearInterval(_pengingatTimer); _pengingatTimer = null; }
  }

  function _hentikanSemuaPengingat() {
    _pengingat.clear();
    _pengingatDicatat.clear();
    _hentikanTimerPengingat();
  }

  function _hapusPengingat(nomor) {
    _pengingat.delete(nomor);
    _pengingatDicatat.delete(nomor);
  }

  // BUGFIX (laporan Owner: "suara terus berbunyi walau tidak ada chat yang belum dibaca"): pengingat SEBELUMNYA hanya
  // berhenti kalau chat dibuka di Rivoir atau lewat 60 menit -- chat yang sudah dibaca/dibalas lewat HP toko atau
  // perangkat lain (badge belum dibaca sudah 0) tetap berbunyi sampai 60 menit. Sekarang pengingat untuk suatu chat ikut
  // berhenti begitu daftar kontak TERBARU yang sudah ada di aplikasi (tanpa fetch tambahan) menunjukkan chat itu tidak
  // punya pesan belum dibaca lagi. Kontak yang tidak ada di daftar dibiarkan; entri yang baru dicatat <20 detik juga
  // dibiarkan (daftar bisa saja belum menyusul pesan yang barusan masuk).
  function _pangkasPengingatSesuaiDaftar() {
    if (!_pengingat.size || !Array.isArray(_kontakList)) return;
    const sekarang = Date.now();
    for (const nomor of Array.from(_pengingat.keys())) {
      const k = _kontakList.find((x) => x.nomor_wa === nomor);
      if (!k || (k.belum_dibuka || 0) > 0) continue;
      if (sekarang - (_pengingatDicatat.get(nomor) || 0) < 20000) continue;
      _hapusPengingat(nomor);
    }
    if (!_pengingat.size) _hentikanTimerPengingat();
  }

  let _tickPengingatBerjalan = false;        // cegah dua tick tumpang-tindih kalau muat daftar kontak lambat

  async function _tickPengingat() {
    if (_tickPengingatBerjalan) return;
    _tickPengingatBerjalan = true;
    try {
      const sekarang = Date.now();
      for (const [nomor, sejak] of Array.from(_pengingat)) {
        if (sekarang - sejak >= PENGINGAT_BATAS_MS) _hapusPengingat(nomor); // lewat 60 menit -> berhenti untuk chat ini
      }
      if (!_pengingat.size || !_bolehTampil()) { _hentikanSemuaPengingat(); return; }
      // Cek status TERBARU sebelum berbunyi (gagal/offline -> pakai daftar terakhir yang ada, tetap berbunyi).
      await _muatKontak();
      _pangkasPengingatSesuaiDaftar();
      if (!_pengingat.size || !_bolehTampil()) { _hentikanSemuaPengingat(); return; }
      mainkanSuaraPesanMasuk();
    } finally {
      _tickPengingatBerjalan = false;
    }
  }

  // `sejakMs` = waktu pesan masuk (ms). Pesan baru dari nomor yang sama memulai ulang jendela 60 menitnya.
  function _catatPengingat(nomor, sejakMs) {
    if (!nomor || !_bolehTampil()) return;
    if (!(sejakMs > 0) || Date.now() - sejakMs >= PENGINGAT_BATAS_MS) return;
    _pengingat.set(nomor, sejakMs);
    _pengingatDicatat.set(nomor, Date.now());
    if (!_pengingatTimer) _pengingatTimer = setInterval(_tickPengingat, PENGINGAT_JEDA_MS);
  }

  // Chat dibuka di Live Chat (widget ATAU halaman Live Chat) -> pengingat untuk chat itu berhenti; kalau tidak ada lagi
  // yang tersisa, timer ikut dimatikan.
  function tandaiDibukaUntukPengingat(nomor) {
    if (!nomor) return;
    _hapusPengingat(nomor);
    if (!_pengingat.size) _hentikanTimerPengingat();
  }

  // Dipanggil SEKALI setelah daftar kontak pertama termuat: aplikasi baru dibuka sementara ada chat belum dibuka yang
  // masuk <60 menit lalu -> pengingat langsung lanjut (setara booking_notif.js yang membaca jumlah saat boot).
  function _semaiPengingat(daftar) {
    if (_pengingatDisemai) return;
    _pengingatDisemai = true;
    for (const k of daftar || []) {
      if (!(k.belum_dibuka > 0) || !k.waktu_terakhir) continue;
      const ms = Date.parse(k.waktu_terakhir);
      if (!isNaN(ms)) _catatPengingat(k.nomor_wa, ms);
    }
  }

  function mainkanSuaraPesanMasuk() {
    // BUGFIX: wajib login+role (admin/staff) -- push "live_chat_masuk" yang
    // tiba saat user belum login (mis. masih di halaman Login) atau sudah
    // logout TIDAK boleh memutar suara sama sekali. (_antrePemutaran() juga
    // memeriksa ulang ini sendiri sebagai lapis kedua/ketiga.)
    if (!_bolehTampil()) return;
    return _antrePemutaran(1).catch(() => {});
  }

  // RESTYLE: pemisah tanggal di percakapan ("Hari ini", "Kemarin", atau tanggal).
  function _kunciHari(iso) {
    if (!iso) return null;
    const d = new Date(iso.replace(" ", "T"));
    return isNaN(d.getTime()) ? null : d.toDateString();
  }
  // Pil tanggal ala WhatsApp: "Hari ini", "Kemarin", selain itu "Sen, 28 Des"
  // (tahun ditambahkan hanya kalau bukan tahun berjalan: "Sen, 28 Des 2025").
  const _HARI_SINGKAT = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const _BULAN_SINGKAT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  function _labelHari(iso) {
    const d = new Date(iso.replace(" ", "T"));
    const sekarang = new Date();
    if (d.toDateString() === sekarang.toDateString()) return "Hari ini";
    const kemarin = new Date(sekarang); kemarin.setDate(sekarang.getDate() - 1);
    if (d.toDateString() === kemarin.toDateString()) return "Kemarin";
    const dasar = `${_HARI_SINGKAT[d.getDay()]}, ${d.getDate()} ${_BULAN_SINGKAT[d.getMonth()]}`;
    return d.getFullYear() === sekarang.getFullYear() ? dasar : `${dasar} ${d.getFullYear()}`;
  }

  // Keterangan waktu di dalam bubble: JAM SAJA ("14:05"), tanpa tanggal -- tanggalnya
  // sudah ada di pil pemisah hari.
  function _formatJam(iso) {
    if (!iso) return "";
    const d = new Date(iso.replace(" ", "T"));
    if (isNaN(d.getTime())) return "";
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  function _formatWaktu(iso) {
    if (!iso) return "";
    const d = new Date(iso.replace(" ", "T"));
    if (isNaN(d.getTime())) return "";
    const sekarang = new Date();
    const sameDay = d.toDateString() === sekarang.toDateString();
    const jam = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    if (sameDay) return jam;
    return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short" }) + " " + jam;
  }

  // FITUR BARU Dukungan Gambar Masuk -- Lazy-Load Download (PERMINTAAN
  // Owner): pola PERSIS pages/live_chat.js::_bungkusGambar() -- JANGAN
  // auto-tampilkan gambar penuh, tampilkan thumbnail + ikon download,
  // gambar penuh baru diunduh saat diklik (mengganti thumbnail di tempat
  // yang sama, bukan lightbox).
  async function _bungkusGambar(p) {
    // FITUR BARU Retensi Gambar -- Keterangan Foto Dihapus Otomatis
    // (PERMINTAAN Owner): gambar yang sudah di-soft-delete (lihat live_
    // chat_db.py::hapus_gambar_sudah_dibaca()) -- baris TETAP ada (riwayat
    // percakapan tidak bolong), tapi gambar_filename/data sudah NULL,
    // jadi JANGAN coba fetch thumbnail (pasti 404) -- tampilkan keterangan
    // langsung.
    if (p.gambar_dihapus_otomatis) {
      return MugenUI.el("div", { class: "live-chat-bubble-img-dihapus" }, "📷 Foto sudah dihapus otomatis");
    }
    const wrap = MugenUI.el("div", { class: "live-chat-bubble-img-wrap" },
      MugenUI.el("div", { class: "subtitle" }, "Memuat..."));
    const sumberPenuh = () => (p._blobUrl ? p._blobUrl : () => MugenApi.fetchBlob(`/api/live-chat/gambar/${p.id}`));
    const pasangKlik = (img) => {
      img.classList.add("dapat-diklik");
      img.addEventListener("click", () => _bukaLightbox(sumberPenuh()));
    };

    // Pesan yang baru saja dikirim dari sini: pakai foto lokal (belum ada thumbnail di server).
    if (p._blobUrl) {
      wrap.innerHTML = "";
      const img = MugenUI.el("img", { src: p._blobUrl, class: "live-chat-bubble-img-thumb", alt: "Foto" });
      pasangKlik(img);
      wrap.appendChild(img);
      return wrap;
    }
    try {
      const blob = await MugenApi.fetchBlob(`/api/live-chat/gambar/${p.id}/thumbnail`);
      const url = URL.createObjectURL(blob);
      wrap.innerHTML = "";
      const img = MugenUI.el("img", { src: url, class: "live-chat-bubble-img-thumb", alt: "Pratinjau gambar" });
      pasangKlik(img);
      wrap.appendChild(img);
    } catch (e) {
      // Thumbnail tidak ada (gagal dibuat) -- tetap sediakan tombol untuk membuka foto penuh.
      wrap.innerHTML = "";
      const btn = MugenUI.el("button", { type: "button", class: "live-chat-img-buka" }, "📷 Buka foto");
      btn.addEventListener("click", () => _bukaLightbox(sumberPenuh()));
      wrap.appendChild(btn);
    }
    return wrap;
  }

  // FITUR BARU Terima Stiker: stiker WhatsApp (WebP kecil, jenis='gambar' + file_nama_asli='stiker')
  // langsung tampil di bubble tanpa thumbnail/lightbox. Blob di-cache per sesi supaya membuka ulang
  // percakapan tidak mengunduh stiker yang sama berkali-kali.
  const _cacheStiker = new Map();
  const _STIKER_NAMA = "stiker";
  function _adalahStiker(p) { return !!p && p.jenis === "gambar" && p.file_nama_asli === _STIKER_NAMA; }
  async function _bungkusStiker(p) {
    if (p.gambar_dihapus_otomatis) {
      return MugenUI.el("div", { class: "live-chat-bubble-img-dihapus" }, "🙂 Stiker sudah dihapus otomatis");
    }
    const wrap = MugenUI.el("div", { class: "live-chat-stiker-wrap" });
    try {
      let url = _cacheStiker.get(p.id);
      if (!url) {
        const blob = await MugenApi.fetchBlob(`/api/live-chat/gambar/${p.id}`);
        url = URL.createObjectURL(blob);
        _cacheStiker.set(p.id, url);
      }
      wrap.appendChild(MugenUI.el("img", { src: url, class: "live-chat-stiker", alt: "Stiker" }));
    } catch (e) {
      wrap.appendChild(MugenUI.el("div", { class: "live-chat-bubble-img-dihapus" }, "🙂 Stiker tidak dapat dimuat"));
    }
    return wrap;
  }

  // ---- Tampilan foto penuh di TENGAH aplikasi, latar diredupkan ----
  // `sumber` = URL (string) atau fungsi async yang mengembalikan Blob. Ditutup dengan klik di luar
  // foto, tombol X, atau Esc.
  let _lightboxEl = null;
  let _lightboxEsc = null;
  function _tutupLightbox() {
    if (_lightboxEsc) { document.removeEventListener("keydown", _lightboxEsc, true); _lightboxEsc = null; }
    if (_lightboxEl) { _lightboxEl.remove(); _lightboxEl = null; }
  }
  async function _bukaLightbox(sumber) {
    _tutupLightbox();
    const overlay = MugenUI.el("div", { class: "rfc-lightbox", role: "dialog", "aria-modal": "true", "aria-label": "Foto" });
    const btnTutup = MugenUI.el("button", { type: "button", class: "rfc-lightbox-tutup", "aria-label": "Tutup", html: MugenIcons.close });
    const muat = MugenUI.el("div", { class: "rfc-lightbox-muat" }, MugenUI.loadingRing(48).el);
    overlay.append(btnTutup, muat);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) _tutupLightbox(); });
    btnTutup.addEventListener("click", _tutupLightbox);
    _lightboxEsc = (e) => { if (e.key === "Escape") { e.stopPropagation(); _tutupLightbox(); } };
    document.addEventListener("keydown", _lightboxEsc, true);
    document.body.appendChild(overlay);
    _lightboxEl = overlay;
    try {
      const url = typeof sumber === "string" ? sumber : URL.createObjectURL(await sumber());
      if (_lightboxEl !== overlay) return; // sudah ditutup sebelum selesai dimuat
      const img = MugenUI.el("img", { src: url, class: "rfc-lightbox-img", alt: "Foto" });
      muat.remove();
      overlay.appendChild(img);
    } catch (e) {
      _tutupLightbox();
      MugenUI.toast("Gagal memuat foto.", "error");
    }
  }

  // ---- Bubble dokumen (PDF/Excel): klik = buka dengan aplikasi bawaan perangkat ----
  function _labelUkuran(bytes) {
    if (!bytes && bytes !== 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
  }
  function _jenisDokumen(nama) {
    const ext = (nama || "").includes(".") ? nama.split(".").pop().toLowerCase() : "";
    return ext === "pdf" ? { label: "PDF", kelas: "pdf" } : { label: "Excel", kelas: "excel" };
  }
  function _bungkusDokumen(p) {
    const nama = p.file_nama_asli || "Dokumen";
    if (p.gambar_dihapus_otomatis) {
      return MugenUI.el("div", { class: "live-chat-bubble-img-dihapus" }, `📄 File sudah dihapus otomatis: ${nama}`);
    }
    const jenis = _jenisDokumen(nama);
    const kartu = MugenUI.el("button", { type: "button", class: "live-chat-dokumen", title: "Buka file" }, [
      MugenUI.el("span", { class: "live-chat-dokumen-ikon live-chat-dokumen-ikon--" + jenis.kelas, html: MugenIcons.berkas }),
      MugenUI.el("span", { class: "live-chat-dokumen-info" }, [
        MugenUI.el("span", { class: "live-chat-dokumen-nama" }, nama),
        MugenUI.el("span", { class: "live-chat-dokumen-meta" }, `${jenis.label} · ${_labelUkuran(p.file_ukuran)}`),
      ]),
    ]);
    kartu.addEventListener("click", async () => {
      if (kartu.classList.contains("memuat")) return;
      kartu.classList.add("memuat");
      try {
        const blob = p._file ? p._file : await MugenApi.fetchBlob(`/api/live-chat/file/${p.id}`);
        await _bukaDokumen(blob, nama);
      } catch (e) {
        MugenUI.toast(e && e.status === 404 ? "File sudah tidak tersedia." : "Gagal membuka file.", "error");
      } finally {
        kartu.classList.remove("memuat");
      }
    });
    return kartu;
  }
  // Aplikasi desktop (Electron): disimpan sementara lalu dibuka dengan aplikasi bawaan Windows
  // (lihat desktop-app/src/main.js, "rivoir:buka-file"). Browser/HP: diunduh -- perangkat yang
  // membukanya dengan aplikasi bawaan (penampil PDF / Excel).
  async function _bukaDokumen(blob, nama) {
    if (window.rivoirDesktop && typeof window.rivoirDesktop.bukaFile === "function") {
      const hasil = await window.rivoirDesktop.bukaFile(nama, await blob.arrayBuffer());
      if (hasil && hasil.ok === false) throw new Error(hasil.error || "gagal membuka");
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nama;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // FITUR BARU Reply WhatsApp (kutipan pesan, PERMINTAAN Owner, Widget
  // mengambang SAJA): cuplikan tampilan utk kutipan DI DALAM bubble
  // MAUPUN bar pratinjau "Membalas: ..." di atas kotak ketik -- SATU
  // fungsi dipakai kedua tempat biar konsisten.
  function _previewTeksBalasKe(p) {
    if (_adalahStiker(p)) return "🙂 Stiker";
    if (p.jenis === "gambar") return p.gambar_dihapus_otomatis ? "📷 Foto sudah dihapus otomatis" : "📷 Gambar";
    if (p.jenis === "dokumen") return "📄 " + (p.file_nama_asli || "Dokumen");
    return p.isi_teks || "";
  }

  function _renderReplyPreview() {
    if (!_elemReplyPreview) return;
    _elemReplyPreview.innerHTML = "";
    if (!_balasKe) {
      _elemReplyPreview.hidden = true;
      return;
    }
    _elemReplyPreview.hidden = false;
    const btnClose = MugenUI.el("button", {
      type: "button", class: "aksi-btn rfc-reply-preview-close", "aria-label": "Batal membalas", html: MugenIcons.close,
    });
    btnClose.addEventListener("click", () => _setBalasKe(null));
    _elemReplyPreview.appendChild(MugenUI.el("span", { class: "rfc-reply-preview-ikon", html: MugenIcons.reply }));
    _elemReplyPreview.appendChild(MugenUI.el("div", { class: "rfc-reply-preview-teks" }, [
      MugenUI.el("div", { class: "rfc-reply-preview-label" }, "Membalas:"),
      MugenUI.el("div", { class: "rfc-reply-preview-isi" }, _balasKe.teks || "(pesan kosong)"),
    ]));
    _elemReplyPreview.appendChild(btnClose);
  }

  function _setBalasKe(target) {
    _balasKe = target;
    _renderReplyPreview();
  }

  // Klik kutipan DI DALAM bubble -> scroll+sorot pesan aslinya KALAU
  // sedang tampil di jendela pesan yang dimuat -- TIDAK ADA penanganan
  // khusus kalau tidak ketemu (DIKONFIRMASI Owner), diamkan saja.
  function _klikKutipan(targetId) {
    if (targetId == null || !_elemThread) return;
    const target = _elemThread.querySelector(`[data-pesan-id="${targetId}"]`);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.remove("live-chat-bubble--highlight");
    void target.offsetWidth; // paksa reflow supaya animasi bisa diulang walau class sama persis sebelumnya
    target.classList.add("live-chat-bubble--highlight");
  }

  // Balas dengan GESER KE KANAN pada bubble (seperti WhatsApp) -- menggantikan tombol
  // "Balas". Geser hanya untuk sentuhan/pena (mouse tidak ikut, supaya tidak bentrok
  // dengan menyeleksi teks; mouse memakai KLIK 2 KALI, lihat di bawah). Bubble ikut bergeser (maks. ~70px, makin berat), ikon balas
  // muncul di kiri; lepas setelah melewati ambang -> mulai membalas, selain itu
  // kembali ke posisi semula.
  const SWIPE_AMBANG_PX = 56;
  const SWIPE_MAKS_PX = 72;
  function _pasangSwipeBalas(bubble, p) {
    const ikon = MugenUI.el("span", { class: "live-chat-swipe-ikon", html: MugenIcons.reply, "aria-hidden": "true" });
    bubble.appendChild(ikon);
    let awal = null;     // { id, x, y }
    let menggeser = false;
    let dx = 0;

    function _terapkan(geser) {
      bubble.style.transform = geser > 0 ? `translateX(${geser}px)` : "";
      const kemajuan = Math.min(geser / SWIPE_AMBANG_PX, 1);
      ikon.style.opacity = String(kemajuan);
      ikon.style.left = (-geser / 2 - 15) + "px"; // tengah celah yang terbuka di kiri bubble
      ikon.style.transform = `translateY(-50%) scale(${0.6 + 0.4 * kemajuan})`;
      ikon.classList.toggle("siap", geser >= SWIPE_AMBANG_PX);
    }
    function _selesai(batal) {
      if (!awal) return;
      const berhasil = menggeser && !batal && dx >= SWIPE_AMBANG_PX;
      const id = awal.id;
      awal = null;
      if (menggeser) {
        try { bubble.releasePointerCapture(id); } catch (e) { /* abaikan */ }
        bubble.style.transition = "transform 180ms ease";
        _terapkan(0);
        setTimeout(() => { bubble.style.transition = ""; }, 200);
      }
      menggeser = false;
      dx = 0;
      if (berhasil) {
        _setBalasKe({ id: p.id, teks: _previewTeksBalasKe(p) });
        if (_elemInputBalas) _elemInputBalas.focus();
      }
    }

    // Perangkat tanpa layar sentuh (mouse): KLIK 2 KALI pada bubble untuk membalas.
    // Diabaikan kalau interaksi terakhir berupa sentuhan/pena (di sana pakai geser).
    let terakhirMouse = false;
    bubble.addEventListener("dblclick", () => {
      if (!terakhirMouse) return;
      try { window.getSelection().removeAllRanges(); } catch (e) { /* abaikan */ }
      _setBalasKe({ id: p.id, teks: _previewTeksBalasKe(p) });
      if (_elemInputBalas) _elemInputBalas.focus();
    });
    bubble.addEventListener("pointerdown", (e) => {
      terakhirMouse = e.pointerType === "mouse";
      if (e.pointerType === "mouse" || !e.isPrimary) return;
      awal = { id: e.pointerId, x: e.clientX, y: e.clientY };
      menggeser = false;
      dx = 0;
    });
    bubble.addEventListener("pointermove", (e) => {
      if (!awal || e.pointerId !== awal.id) return;
      const selisihX = e.clientX - awal.x;
      const selisihY = e.clientY - awal.y;
      if (!menggeser) {
        if (Math.abs(selisihY) > 10 && Math.abs(selisihY) > Math.abs(selisihX)) { awal = null; return; } // gulir vertikal
        if (selisihX < 10 || Math.abs(selisihX) < Math.abs(selisihY)) return; // belum jelas / ke kiri
        menggeser = true;
        try { bubble.setPointerCapture(e.pointerId); } catch (err) { /* abaikan */ }
      }
      dx = Math.max(0, selisihX);
      // makin jauh makin berat (redaman), tidak melewati SWIPE_MAKS_PX
      _terapkan(SWIPE_MAKS_PX * (1 - Math.exp(-dx / SWIPE_MAKS_PX)));
    });
    bubble.addEventListener("pointerup", () => _selesai(false));
    bubble.addEventListener("pointercancel", () => _selesai(true));
  }

  // Ikon status pesan keluar: menunggu = jam, terkirim = centang 1, diterima = centang 2
  // (abu-abu), dibaca = centang 2 biru, gagal = tanda seru.
  const _STATUS_KIRIM = {
    menunggu: { ikon: () => MugenIcons.clock, label: "Menunggu dikirim" },
    terkirim: { ikon: () => MugenIcons.centang, label: "Terkirim" },
    diterima: { ikon: () => MugenIcons.centangGanda, label: "Masuk ke penerima" },
    dibaca: { ikon: () => MugenIcons.centangGanda, label: "Dibaca" },
    gagal: { ikon: () => MugenIcons.alertCircle, label: "Gagal terkirim -- ketuk untuk kirim ulang" },
  };
  function _isiIkonStatus(el, status) {
    const d = _STATUS_KIRIM[status] || _STATUS_KIRIM.terkirim;
    el.className = "live-chat-status live-chat-status--" + status;
    el.dataset.status = status;
    el.innerHTML = d.ikon();
    el.setAttribute("aria-label", d.label);
    el.setAttribute("title", d.label);
  }
  function _ikonStatus(status) {
    const el = MugenUI.el("span", { role: "img" });
    _isiIkonStatus(el, status);
    return el;
  }

  async function _bangunBubble(p) {
    // Keterangan dari Rivoir di tengah percakapan (mis. batas penggunaan layanan terlampaui):
    // bubble pemberitahuan di tengah, tanpa status/balas.
    if (p.jenis === "sistem") {
      const kotak = MugenUI.el("div", { class: "live-chat-sistem", role: "status" }, [
        MugenUI.el("span", { class: "live-chat-sistem-ikon", html: MugenIcons.alertCircle }),
        MugenUI.el("div", { class: "live-chat-sistem-isi" }, [
          MugenUI.el("div", { class: "live-chat-sistem-teks" }, p.isi_teks || ""),
          MugenUI.el("div", { class: "live-chat-sistem-waktu" }, _formatJam(p.waktu)),
        ]),
      ]);
      if (p.id != null) kotak.dataset.pesanId = String(p.id);
      return kotak;
    }
    const bubble = MugenUI.el("div", {
      class: "live-chat-bubble live-chat-bubble--" + (p.arah === "keluar" ? "keluar" : "masuk"),
    });
    if (p.id != null) bubble.dataset.pesanId = String(p.id);

    // Kutipan pesan asli DI DALAM bubble ini -- live_chat_db.py::list_
    // pesan_thread() SUDAH meresolve balas_ke_preview_jenis/_teks/
    // balas_ke_gambar_dihapus (live kalau pesan aslinya masih di jendela
    // yang sama, snapshot beku kalau tidak) -- jenis `null` berarti bukan
    // balasan sama sekali.
    if (p.balas_ke_preview_jenis) {
      const isiKutipan = p.balas_ke_preview_jenis === "gambar"
        ? (p.balas_ke_gambar_dihapus ? "📷 Foto sudah dihapus otomatis" : "📷 Gambar")
        : (p.balas_ke_preview_teks || "");
      const quote = MugenUI.el("div", { class: "live-chat-bubble-quote" }, [
        MugenUI.el("div", { class: "live-chat-bubble-quote-nama" }, "Pesan dibalas"),
        MugenUI.el("div", {
          class: "live-chat-bubble-quote-teks" + (isiKutipan ? "" : " live-chat-bubble-quote-teks--kosong"),
        }, isiKutipan || "(pesan tidak ditemukan)"),
      ]);
      quote.addEventListener("click", () => _klikKutipan(p.balas_ke_pesan_id));
      bubble.appendChild(quote);
    }

    if (_adalahStiker(p)) { if (!p.gambar_dihapus_otomatis) bubble.classList.add("live-chat-bubble--stiker"); bubble.appendChild(await _bungkusStiker(p)); }
    else if (p.jenis === "gambar") bubble.appendChild(await _bungkusGambar(p));
    else if (p.jenis === "dokumen") bubble.appendChild(_bungkusDokumen(p));
    else bubble.appendChild(MugenUI.el("div", { class: "live-chat-bubble-teks" }, p.isi_teks || ""));
    const barisWaktu = MugenUI.el("div", { class: "live-chat-bubble-waktu" }, [MugenUI.el("span", {}, _formatJam(p.waktu))]);
    if (p.arah === "keluar") {
      // Status kirim ala WhatsApp (hanya pesan keluar). Riwayat dari server = sudah
      // terkirim (pesan baru disimpan setelah berhasil dikirim); bubble yang baru saja
      // dikirim memakai "menunggu" lalu "terkirim"/"gagal".
      barisWaktu.appendChild(_ikonStatus(p.status_kirim || "terkirim"));
    }
    bubble.appendChild(barisWaktu);
    if (p.id != null) _pasangSwipeBalas(bubble, p);
    return bubble;
  }

  // ---- Layar daftar kontak ----

  // Satu kontak lolos filter tab yang sedang aktif -- SAMA PERSIS
  // pages/live_chat.js::_lolosFilter().
  function _lolosFilter(k) {
    if (_cariQuery) {
      const q = _cariQuery.toLowerCase();
      const cocok = (k.nama_kontak || "").toLowerCase().includes(q) || (k.nomor_wa || "").toLowerCase().includes(q);
      if (!cocok) return false;
    }
    if (_filterAktif === "belum_dibaca") return k.belum_dibuka > 0;
    if (_filterAktif === "penting") return !!k.penting;
    return true;
  }

  // RESTYLE: chip kategori dengan jumlah, mis. "Semua (12)" (jumlah dihitung
  // dari daftar yang sudah dimuat, tanpa API baru).
  function _renderChips() {
    if (!_elemChips) return;
    const hitung = {
      semua: _kontakList.length,
      belum_dibaca: _kontakList.filter((k) => k.belum_dibuka > 0).length,
      penting: _kontakList.filter((k) => k.penting).length,
    };
    const daftar = [["semua", "Semua"], ["belum_dibaca", "Belum Dibaca"], ["penting", "Penting"]];
    _elemChips.innerHTML = "";
    for (const [key, label] of daftar) {
      const chip = MugenUI.el("button", { type: "button", class: "rfc-chip" + (_filterAktif === key ? " aktif" : "") }, `${label} (${hitung[key]})`);
      chip.addEventListener("click", () => { _filterAktif = key; _jumlahKontakTampil = _KONTAK_PER_HALAMAN; _renderChips(); _renderListScreen(); });
      _elemChips.appendChild(chip);
    }
  }

  // FITUR BARU Menu Aksi per percakapan (PERMINTAAN Owner, SAMA PERSIS
  // pages/live_chat.js): "Tandai Penting" + "Hapus" (permanen).
  async function _tandaiPenting(nomor, pentingBaru) {
    try {
      await MugenApi.put(`/api/live-chat/kontak/${encodeURIComponent(nomor)}/penting`, { penting: pentingBaru });
      await _muatKontak();
    } catch (e) {
      MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
    }
  }

  async function _hapusKontak(nomor, nama) {
    if (!(await MugenUI.confirmModal({
      message: `Seluruh riwayat percakapan dengan "${nama || nomor}" akan dihapus PERMANEN -- termasuk semua pesan & gambar, tidak bisa dikembalikan. Lanjutkan?`,
      danger: true,
    }))) return;
    try {
      await MugenApi.del(`/api/live-chat/kontak/${encodeURIComponent(nomor)}`);
    } catch (e) {
      MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      return;
    }
    // Percakapan sudah dihapus di server -- buang juga salinan di memori & IndexedDB (jangan muncul lagi dari cache).
    _threadMem.delete(nomor);
    if (_th && _th.nomor === nomor) { _th = null; if (_elemThread) _elemThread.replaceChildren(); }
    if (typeof MugenLiveChatCache !== "undefined") MugenLiveChatCache.hapus(nomor);
    if (_nomorAktif === nomor) _kembaliKeList();
    await _muatKontak();
  }

  function _renderListScreen() {
    if (!_elemList) return;
    // Posisi scroll disimpan & dipulihkan -- daftar ini ikut disegarkan
    // setiap _muatKontak() dipanggil ulang (push pesan masuk/keluar,
    // refreshKontakSaatBookingBaru(), dst), tanpa ini admin yang sedang
    // scroll akan "dilempar" balik ke atas.
    const scrollSebelum = _elemList.scrollTop;
    _elemList.innerHTML = "";
    const terfilter = _kontakList.filter(_lolosFilter);
    if (!terfilter.length) {
      _elemList.appendChild(MugenUI.el("div", { class: "subtitle", style: "padding:20px;text-align:center;" },
        _kontakList.length ? "Tidak ada percakapan di kategori ini." : "Belum ada pesan masuk."));
      _elemList.scrollTop = scrollSebelum;
      return;
    }
    for (const k of terfilter.slice(0, _jumlahKontakTampil)) {
      const btnStar = MugenUI.el("button", {
        type: "button", class: "rfc-k-star" + (k.penting ? " aktif" : ""), "aria-label": k.penting ? "Lepas tandai penting" : "Tandai penting",
        html: k.penting ? MugenIcons.bintangIsi : MugenIcons.bintangKosong,
      });
      btnStar.addEventListener("click", (e) => { e.stopPropagation(); _tandaiPenting(k.nomor_wa, !k.penting); });
      const btnAksi = MugenUI.el("button", {
        type: "button", class: "rfc-k-menu", "aria-label": "Aksi", html: MugenIcons.moreVertical,
      });
      btnAksi.addEventListener("click", (e) => {
        e.stopPropagation();
        MugenUI.bukaMenuAksi(btnAksi, [
          { label: k.penting ? "Lepas Tandai Penting" : "Tandai Penting", onClick: () => _tandaiPenting(k.nomor_wa, !k.penting) },
          { label: "Hapus", danger: true, onClick: () => _hapusKontak(k.nomor_wa, k.nama_kontak) },
        ]);
      });
      const meta = [MugenUI.el("span", { class: "rfc-k-waktu" }, _formatWaktu(k.waktu_terakhir))];
      if (k.belum_dibuka > 0) meta.push(MugenUI.el("span", { class: "rfc-k-badge" }, String(k.belum_dibuka)));
      const item = MugenUI.el("div", {
        class: "rfc-k-item" + (k.belum_dibuka > 0 ? " rfc-k-item--baru" : ""),
        onclick: () => _bukaThread(k.nomor_wa),
      }, [
        MugenUI.el("div", { class: "rfc-k-teks" }, [
          MugenUI.el("div", { class: "rfc-k-nama" }, k.nama_kontak || k.nomor_wa),
          MugenUI.el("div", { class: "rfc-k-preview" }, k.preview || ""),
        ]),
        MugenUI.el("div", { class: "rfc-k-meta" }, meta),
        MugenUI.el("div", { class: "rfc-k-aksi" }, [btnStar, btnAksi]),
      ]);
      _elemList.appendChild(item);
    }
    if (terfilter.length > _jumlahKontakTampil) {
      const btnLebih = MugenUI.el("button", { type: "button", class: "rfc-k-lebih" },
        `Muat lebih (${terfilter.length - _jumlahKontakTampil} percakapan lagi)`);
      btnLebih.addEventListener("click", () => { _jumlahKontakTampil += _KONTAK_PER_HALAMAN; _renderListScreen(); });
      _elemList.appendChild(btnLebih);
    }
    _elemList.scrollTop = scrollSebelum;
  }

  // Tombol mengambang: terang penuh sekarang, lalu dijadwalkan meredup 2 detik kemudian (kecuali kursor
  // mouse sedang di atasnya). Dipanggil saat disentuh/di-hover/difokus, panel ditutup, atau ada chat baru.
  function _fabJadwalkanRedup() {
    clearTimeout(_fabTimerRedup);
    _fabTimerRedup = setTimeout(() => {
      if (_elemFab && !_fabKursorDiAtas && document.activeElement !== _elemFab) _elemFab.classList.add("rfc-fab--redup");
    }, _FAB_REDUP_MS);
  }
  function _fabBangunkan() {
    if (!_elemFab) return;
    _elemFab.classList.remove("rfc-fab--redup");
    _fabJadwalkanRedup();
  }

  function _updateFabBadge(kontakList) {
    if (!_elemFabBadge) return;
    const total = kontakList.reduce((a, k) => a + (k.belum_dibuka || 0), 0);
    if (total > _fabTotalBelumDibuka) _fabBangunkan();   // chat baru masuk -> tombol terang lagi supaya terlihat
    _fabTotalBelumDibuka = total;
    if (total > 0) {
      _elemFabBadge.textContent = total > 99 ? "99+" : String(total);
      _elemFabBadge.style.display = "";
    } else {
      _elemFabBadge.style.display = "none";
    }
  }

  async function _muatKontak() {
    try {
      _kontakList = await MugenApi.get("/api/live-chat/kontak");
    } catch (e) {
      return; // offline/gagal -- diamkan, pola sama booking_notif.js
    }
    _semaiPengingat(_kontakList);
    _pangkasPengingatSesuaiDaftar();   // chat yang sudah tidak punya pesan belum dibaca -> pengingatnya berhenti
    _updateFabBadge(_kontakList);
    _renderChips();
    if (_isOpenPanel && _screen === "list") _renderListScreen();
    else if (_isOpenPanel && _screen === "thread") _perbaruiHeaderThread();
  }

  // ---- Layar thread (satu percakapan) ----

  function _gantiLayar(layar) {
    _screen = layar;
    _elemListWrap.hidden = layar !== "list";
    _elemThreadWrap.hidden = layar !== "thread";
    _elemBtnBack.hidden = layar !== "thread";
    _elemIkonHeader.hidden = layar === "thread";
    _btnHeaderStar.hidden = layar !== "thread";
    _btnHeaderMenu.hidden = layar !== "thread";
    _elemHeaderTitle.textContent = layar === "thread"
      ? (_kontakAktifNama() || _nomorAktif)
      : "Live Chat";
    _elemHeaderSub.textContent = layar === "thread" ? (_nomorAktif || "") : "Chat WhatsApp Customer";
    if (layar === "thread") _perbaruiHeaderThread();
  }

  // RESTYLE: bintang (penting) di header percakapan mengikuti status kontak aktif.
  function _perbaruiHeaderThread() {
    if (!_btnHeaderStar) return;
    const k = _kontakList.find((x) => x.nomor_wa === _nomorAktif);
    const penting = !!(k && k.penting);
    _btnHeaderStar.classList.toggle("aktif", penting);
    _btnHeaderStar.innerHTML = penting ? MugenIcons.bintangIsi : MugenIcons.bintangKosong;
    _btnHeaderStar.setAttribute("aria-label", penting ? "Lepas tandai penting" : "Tandai penting");
  }

  function _kontakAktifNama() {
    const k = _kontakList.find((x) => x.nomor_wa === _nomorAktif);
    return k ? (k.nama_kontak || k.nomor_wa) : null;
  }

  // =========================================================================
  // OPTIMASI Live Chat ala WhatsApp (PERMINTAAN Owner): percakapan yang sudah dibuka TIDAK dimuat ulang. Tiap nomor punya
  // "entri thread" (DOM bubble + baris data) yang disimpan di memori (maks. _MAKS_THREAD_MEM terakhir) DAN di IndexedDB
  // (live_chat_cache.js, bertahan lintas reload). Aturan:
  //   * buka pertama kali  -> GET ?limit=10 (10 pesan terbaru), simpan ke cache
  //   * buka lagi          -> tampil SEGERA dari memori/cache, lalu sinkron latar belakang (?setelah_id=...) yang hanya
  //                           membawa pesan BARU + status terkini (ids_cek) -- tanpa spinner, tanpa muat ulang riwayat lama
  //   * pesan baru (push)  -> sinkron inkremental: hanya bubble baru yang ditambahkan (dedup per id pesan)
  //   * scroll ke atas     -> GET ?sebelum_id=...&limit=20 (kursor id), posisi scroll dipertahankan
  //   * reconnect/online   -> sinkron pesan yang terlewat dengan kursor yang sama (TIDAK ada polling/timer jaringan)
  // Pesan keluar optimistis diadopsi (bukan digandakan) begitu baris aslinya datang dari server.
  // =========================================================================
  const _MAKS_THREAD_MEM = 6;
  const _threadMem = new Map(); // nomor -> entri (urutan sisip = LRU)
  let _th = null;               // entri yang sedang tampil di _elemThread

  function _entriBaru(nomor) {
    return {
      nomor, isi: MugenUI.el("div", { class: "rfc-thread-isi" }), pesan: [], idSet: new Set(), adaLebihLama: false,
      hariTerakhir: null, memuatLama: false, sinkron: false, sinkronUlang: false, maxId: 0, minId: null,
    };
  }

  function _simpanMem(entri) {
    _threadMem.delete(entri.nomor);
    _threadMem.set(entri.nomor, entri);
    for (const k of _threadMem.keys()) {
      if (_threadMem.size <= _MAKS_THREAD_MEM) break;
      if (_th && _th.nomor === k) continue; // jangan buang yang sedang tampil
      _threadMem.delete(k);
    }
  }

  function _urutPesan(a, b) {
    return String(a.waktu || "").localeCompare(String(b.waktu || "")) || (a.id - b.id);
  }

  function _normalisasiHalaman(r) {
    if (Array.isArray(r)) return { pesan: r, ada_lebih_lama: false, ada_lebih_baru: false, status: [], hilang: [] };
    return { pesan: [], ada_lebih_lama: false, ada_lebih_baru: false, status: [], hilang: [], ...(r || {}) };
  }

  function _simpanCache(entri) {
    if (typeof MugenLiveChatCache === "undefined") return;
    MugenLiveChatCache.simpan(entri.nomor, {
      pesan: [...entri.pesan].sort(_urutPesan), adaLebihLama: entri.adaLebihLama,
    });
  }

  function _sisipkanPemisahHari(entri, waktu) {
    const k = _kunciHari(waktu);
    if (!k || k === entri.hariTerakhir) return;
    const pemisah = MugenUI.el("div", { class: "rfc-hari" }, MugenUI.el("span", {}, _labelHari(waktu)));
    pemisah.dataset.hari = k;
    entri.isi.appendChild(pemisah);
    entri.hariTerakhir = k;
  }

  // Samakan bubble yang SUDAH ada dengan baris server (status centang naik, geser-balas terpasang).
  function _selaraskanBubble(bubble, p) {
    if (p.arah === "keluar") {
      const ikon = bubble.querySelector(".live-chat-status");
      const st = p.status_kirim;
      if (ikon && _STATUS_KIRIM[st] && (_URUTAN_STATUS[st] || 0) >= (_URUTAN_STATUS[ikon.dataset.status] || 0)) _isiIkonStatus(ikon, st);
    }
    if (!bubble._swipeTerpasang && p.id != null && !bubble.classList.contains("live-chat-sistem")) {
      _pasangSwipeBalas(bubble, p);
      bubble._swipeTerpasang = true;
    }
  }

  // Bubble keluar OPTIMISTIS (belum punya id) yang cocok dengan baris server -- diadopsi, bukan digandakan.
  function _cariOptimistik(entri, p) {
    for (const b of entri.isi.querySelectorAll(".live-chat-bubble--keluar:not([data-pesan-id])")) {
      const pend = b._pending;
      if (!pend || pend.jenis !== p.jenis) continue;
      if (p.jenis === "teks" && pend.teks !== p.isi_teks) continue;
      return b;
    }
    return null;
  }

  // Tambahkan pesan BARU (akhir thread). Dedup per id; hanya bubble yang belum ada yang dibuat.
  async function _tambahBaru(entri, rows, { awal = false } = {}) {
    for (const p of rows) {
      if (p.id == null || entri.idSet.has(p.id)) continue;
      entri.idSet.add(p.id);
      entri.pesan.push(p);
      if (p.id > entri.maxId) entri.maxId = p.id;
      if (entri.minId == null || p.id < entri.minId) entri.minId = p.id;
      const ada = entri.isi.querySelector(`[data-pesan-id="${p.id}"]`);
      if (ada) { _selaraskanBubble(ada, p); continue; }
      const opt = !awal && p.arah === "keluar" ? _cariOptimistik(entri, p) : null;
      if (opt) { opt.dataset.pesanId = String(p.id); opt._pending = null; _selaraskanBubble(opt, p); continue; }
      const bubble = await _bangunBubble(p);
      if (bubble) bubble._swipeTerpasang = p.id != null && p.jenis !== "sistem";
      _sisipkanPemisahHari(entri, p.waktu);
      entri.isi.appendChild(bubble);
    }
  }

  // Sisipkan pesan LAMA di AWAL thread (scroll ke atas); pemisah hari ganda di sambungan dirapikan.
  async function _awaliLama(entri, rows) {
    const baru = rows.filter((p) => p.id != null && !entri.idSet.has(p.id));
    const frag = document.createDocumentFragment();
    let hari = null;
    for (const p of baru) {
      entri.idSet.add(p.id);
      entri.pesan.push(p);
      if (p.id > entri.maxId) entri.maxId = p.id;
      if (entri.minId == null || p.id < entri.minId) entri.minId = p.id;
      const k = _kunciHari(p.waktu);
      if (k && k !== hari) {
        const pemisah = MugenUI.el("div", { class: "rfc-hari" }, MugenUI.el("span", {}, _labelHari(p.waktu)));
        pemisah.dataset.hari = k;
        frag.appendChild(pemisah);
        hari = k;
      }
      const bubble = await _bangunBubble(p);
      if (bubble) bubble._swipeTerpasang = p.jenis !== "sistem";
      frag.appendChild(bubble);
    }
    const pertama = entri.isi.firstElementChild;
    if (pertama && pertama.classList.contains("rfc-hari") && hari && pertama.dataset.hari === hari) pertama.remove();
    entri.isi.insertBefore(frag, entri.isi.firstChild);
  }

  // Hapus pemisah hari yang tidak lagi diikuti bubble (setelah pesan dihapus server).
  function _rapikanPemisah(entri) {
    for (const pemisah of [...entri.isi.querySelectorAll(":scope > .rfc-hari")]) {
      const berikut = pemisah.nextElementSibling;
      if (!berikut || berikut.classList.contains("rfc-hari")) pemisah.remove();
    }
    const terakhir = [...entri.isi.querySelectorAll(":scope > .rfc-hari")].pop();
    entri.hariTerakhir = terakhir ? terakhir.dataset.hari : null;
  }

  // Terapkan respons sinkron: pesan baru + status terkini + pesan yang sudah dihapus server.
  async function _terapkanRespons(entri, r) {
    await _tambahBaru(entri, r.pesan || []);
    for (const st of r.status || []) {
      const baris = entri.pesan.find((x) => x.id === st.id);
      if (!baris) continue;
      const bubble = entri.isi.querySelector(`[data-pesan-id="${st.id}"]`);
      if (baris.arah === "keluar" && st.status_kirim && (_URUTAN_STATUS[st.status_kirim] || 0) > (_URUTAN_STATUS[baris.status_kirim] || 0)) {
        baris.status_kirim = st.status_kirim;
        if (bubble) _selaraskanBubble(bubble, baris);
      }
      if (st.gambar_dihapus_otomatis && !baris.gambar_dihapus_otomatis) {
        baris.gambar_dihapus_otomatis = 1;
        if (bubble) { const baru = await _bangunBubble(baris); baru._swipeTerpasang = true; bubble.replaceWith(baru); }
      }
    }
    if ((r.hilang || []).length) {
      const hilang = new Set(r.hilang);
      entri.pesan = entri.pesan.filter((x) => !hilang.has(x.id));
      for (const id of hilang) {
        entri.idSet.delete(id);
        const b = entri.isi.querySelector(`[data-pesan-id="${id}"]`);
        if (b) b.remove();
      }
      _rapikanPemisah(entri);
    }
  }

  // Maksimal 100 id untuk disegarkan server: yang mungkin berubah dulu (pesan keluar belum "dibaca", foto belum dihapus),
  // lalu pesan terbaru lainnya.
  function _idsCek(entri) {
    const urut = [...entri.pesan].sort((a, b) => b.id - a.id);
    const penting = [], lain = [];
    for (const p of urut) {
      const berubah = (p.arah === "keluar" && p.status_kirim !== "dibaca") || (p.jenis === "gambar" && !p.gambar_dihapus_otomatis);
      (berubah ? penting : lain).push(p.id);
    }
    return [...penting, ...lain].slice(0, 100).join(",");
  }

  // Halaman penuh Live Chat (#/live-chat) sedang menampilkan thread nomor ini?
  function _threadHalamanSedangTampil(nomor) {
    return typeof PageLiveChat !== "undefined" && typeof PageLiveChat.nomorAktif === "function"
      && location.hash.startsWith("#/live-chat") && PageLiveChat.nomorAktif() === nomor;
  }

  function _threadSedangTampil(nomor) {
    return _isOpenPanel && _screen === "thread" && _nomorAktif === nomor;
  }

  // Thread terlihat (panel terbuka) tapi isinya belum cukup panjang untuk di-scroll -> perlu ambil halaman lama berikutnya.
  function _layarBelumPenuh() {
    return !!_elemThread && _isOpenPanel && _elemThread.clientHeight > 0 && _elemThread.scrollHeight <= _elemThread.clientHeight + 10;
  }

  function _dekatBawah() {
    return !_elemThread || _elemThread.scrollHeight - _elemThread.scrollTop - _elemThread.clientHeight < 140;
  }

  // Sinkron inkremental SATU nomor: hanya pesan setelah id terakhir yang dipegang + status terkini. Panggilan bersamaan
  // digabung (3 pesan beruntun -> paling banyak 2 request), TIDAK pernah memuat ulang riwayat lama.
  async function _sinkronThread(nomor) {
    const entri = _threadMem.get(nomor);
    if (!entri || entri.memuat) return;
    if (entri.sinkron) { entri.sinkronUlang = true; return; }
    entri.sinkron = true;
    let tandai = false;
    try {
      do {
        entri.sinkronUlang = false;
        tandai = _threadSedangTampil(nomor); // hanya thread yang SEDANG dibaca yang ditandai "sudah dibaca"
        let lagi = true;
        while (lagi) {
          const ikutBawah = _th === entri && _dekatBawah();
          const r = _normalisasiHalaman(await MugenApi.get(
            `/api/live-chat/pesan/${encodeURIComponent(nomor)}?setelah_id=${entri.maxId}&limit=50`
            + `&tandai_dibaca=${tandai ? 1 : 0}&ids_cek=${_idsCek(entri)}`));
          await _terapkanRespons(entri, r);
          if (_th === entri && ikutBawah && (r.pesan || []).length) _elemThread.scrollTop = _elemThread.scrollHeight;
          lagi = !!r.ada_lebih_baru && (r.pesan || []).length > 0;
        }
        _simpanCache(entri);
      } while (entri.sinkronUlang);
    } catch (e) {
      return; // offline/gagal -- diamkan; sinkron berikutnya (push/online/buka ulang) menyusul dengan kursor yang sama
    } finally {
      entri.sinkron = false;
    }
    if (tandai) _muatKontak(); // thread ini baru ditandai dibaca di backend -- segarkan badge unread
  }

  // Scroll ke atas: 20 pesan sebelumnya (kursor id), posisi scroll dipertahankan, indikator kecil di atas.
  async function _muatLama(entri) {
    if (entri.memuatLama || !entri.adaLebihLama || entri.minId == null) return;
    entri.memuatLama = true;
    const tampil = () => _th === entri;
    const tinggiAwal = tampil() ? _elemThread.scrollHeight : 0;
    const topAwal = tampil() ? _elemThread.scrollTop : 0;
    const loader = MugenUI.el("div", { class: "rfc-muat-lama", role: "status", "aria-label": "Memuat pesan lama" }, MugenUI.loadingRing(26).el);
    entri.isi.insertBefore(loader, entri.isi.firstChild);
    try {
      const r = _normalisasiHalaman(await MugenApi.get(
        `/api/live-chat/pesan/${encodeURIComponent(entri.nomor)}?sebelum_id=${entri.minId}&limit=20&tandai_dibaca=0`));
      loader.remove();
      await _awaliLama(entri, r.pesan || []);
      entri.adaLebihLama = !!r.ada_lebih_lama && (r.pesan || []).length > 0;
      if (tampil()) _elemThread.scrollTop = topAwal + (_elemThread.scrollHeight - tinggiAwal);
      _simpanCache(entri);
    } catch (e) {
      loader.remove();
    } finally {
      entri.memuatLama = false;
    }
    // Layar belum penuh (tidak bisa di-scroll) -> lanjut ambil halaman berikutnya supaya riwayat bisa dijangkau.
    if (tampil() && entri.adaLebihLama && _layarBelumPenuh()) _muatLama(entri);
  }

  function _pasangEntri(entri) {
    _th = entri;
    _elemThread.replaceChildren(entri.isi);
    _elemThread.scrollTop = _elemThread.scrollHeight;
    if (entri.adaLebihLama && _layarBelumPenuh()) _muatLama(entri);
  }

  // Bubble optimistis (pesan keluar yang baru diketik/dipilih) ke thread yang sedang tampil.
  function _tambahOptimistik(nomor, bubble, pend) {
    bubble._pending = pend;
    if (!_th || _th.nomor !== nomor) return;
    _sisipkanPemisahHari(_th, new Date().toISOString());
    _th.isi.appendChild(bubble);
    _elemThread.scrollTop = _elemThread.scrollHeight;
  }

  async function _bukaThread(nomor) {
    // Reply yang sedang di-stage hanya direset kalau benar-benar PINDAH kontak (lihat riwayat bugfix di _setBalasKe()).
    if (_nomorAktif !== nomor) _setBalasKe(null);
    _nomorAktif = nomor;
    _gantiLayar("thread");
    tandaiDibukaUntukPengingat(nomor); // chat dibuka di Live Chat -> bunyi pengingat untuk chat ini berhenti

    let entri = _threadMem.get(nomor);
    if (!entri) {
      // Belum ada di memori: coba IndexedDB (bertahan lintas reload) -- kalau ada, tampil langsung tanpa spinner.
      const cache = typeof MugenLiveChatCache !== "undefined" ? await MugenLiveChatCache.ambil(nomor) : null;
      if (_nomorAktif !== nomor) return; // user sudah pindah kontak sebelum cache terbaca
      entri = _threadMem.get(nomor) || _entriBaru(nomor);
      if (!_threadMem.has(nomor)) {
        _simpanMem(entri);
        if (cache && cache.pesan.length) {
          await _tambahBaru(entri, [...cache.pesan].sort(_urutPesan), { awal: true });
          entri.adaLebihLama = cache.adaLebihLama;
        }
      }
    }
    if (entri.memuat) { _pasangEntri(entri); return; } // pemuatan pertama masih berjalan -- jangan dobel
    if (entri.pesan.length || entri.cacheDimuat) {
      _pasangEntri(entri);
      _sinkronThread(nomor); // latar belakang: HANYA pesan baru + status terkini; menandai thread dibaca
      return;
    }

    // Percakapan baru dibuka pertama kali: 10 pesan terbaru saja.
    _pasangEntri(entri);
    const spinner = MugenUI.el("div", { style: "display:flex;justify-content:center;padding:28px 0;" }, MugenUI.loadingRing(48).el);
    entri.isi.appendChild(spinner);
    entri.memuat = true;
    let r;
    try {
      r = _normalisasiHalaman(await MugenApi.get(`/api/live-chat/pesan/${encodeURIComponent(nomor)}?limit=10`));
    } catch (e) {
      entri.memuat = false;
      spinner.remove();
      _threadMem.delete(nomor);
      if (_nomorAktif === nomor) {
        entri.isi.appendChild(MugenUI.errorState("Gagal memuat percakapan."));
      }
      return;
    }
    entri.memuat = false;
    spinner.remove();
    await _tambahBaru(entri, r.pesan || [], { awal: true });
    entri.adaLebihLama = !!r.ada_lebih_lama;
    entri.cacheDimuat = true;
    if (_th === entri) _elemThread.scrollTop = _elemThread.scrollHeight;
    _simpanCache(entri);
    if (_th === entri && entri.adaLebihLama && _layarBelumPenuh()) _muatLama(entri);
    if (_nomorAktif === nomor) _muatKontak(); // thread ini baru saja ditandai dibuka di backend -- segarkan badge unread
  }

  // FITUR Jaring Pengaman Live Chat via Push "booking_baru" (GANTI timer
  // polling lama): dipanggil app.js setiap push "booking_baru" diterima (event
  // sudah ada, TIDAK menambah trafik jaringan baru apa pun sendiri). HANYA
  // memicu _muatKontak() kalau panel SEDANG terbuka -- kalau tertutup,
  // no-op total (sama seperti sebelum fitur ini ada).
  function refreshKontakSaatBookingBaru() {
    if (_isOpenPanel && _dom && document.body.contains(_dom)) _muatKontak();
  }

  // Kirim ala WhatsApp: bubble LANGSUNG muncul dengan ikon jam ("menunggu"), kotak
  // ketik langsung dikosongkan; setelah server menerima -> centang 1 ("terkirim"),
  // gagal -> tanda seru merah (ketuk untuk kirim ulang). Tombol kirim tidak lagi
  // berputar. (Tahap 2 -- centang 2/biru -- menunggu kabar dari WhatsApp.)
  async function _kirimBalasan() {
    if (!_nomorAktif) return;
    const teks = _elemInputBalas.value.trim();
    if (!teks) return;
    // FITUR BARU Reply WhatsApp (PERMINTAAN Owner): disimpan di variabel
    // lokal SEBELUM _setBalasKe(null) di bawah -- dipakai dua kali, kirim
    // ke backend DAN menyuntik kutipan ke bubble.
    const balasKeAktif = _balasKe;
    const nomor = _nomorAktif;
    _elemInputBalas.value = "";
    _setBalasKe(null);
    const bubble = await _bangunBubble({
      arah: "keluar", jenis: "teks", isi_teks: teks, waktu: new Date().toISOString(),
      status_kirim: "menunggu",
      balas_ke_pesan_id: balasKeAktif ? balasKeAktif.id : null,
      balas_ke_preview_jenis: balasKeAktif ? "teks" : null,
      balas_ke_preview_teks: balasKeAktif ? balasKeAktif.teks : null,
      balas_ke_gambar_dihapus: false,
    });
    _tambahOptimistik(nomor, bubble, { jenis: "teks", teks });
    await _kirimDanTandai(bubble, nomor, teks, balasKeAktif);
  }

  async function _kirimDanTandai(bubble, nomor, teks, balasKeAktif) {
    const ikon = bubble.querySelector(".live-chat-status");
    if (ikon) { _isiIkonStatus(ikon, "menunggu"); ikon.onclick = null; }
    try {
      const hasil = await MugenApi.post(`/api/live-chat/kirim/${encodeURIComponent(nomor)}`, {
        pesan: teks,
        ...(balasKeAktif ? { balas_ke_pesan_id: balasKeAktif.id } : {}),
      });
      // `id` dari server dipakai mencocokkan kabar status berikutnya (centang 2 / biru);
      // `status_kirim` bisa sudah 'diterima'/'dibaca' kalau ack WhatsApp tiba lebih dulu.
      if (hasil && hasil.id != null) { bubble.dataset.pesanId = String(hasil.id); bubble._pending = null; }
      const status = hasil && _STATUS_KIRIM[hasil.status_kirim] ? hasil.status_kirim : "terkirim";
      if (ikon) _isiIkonStatus(ikon, status);
      _sinkronThread(nomor); // satu request kecil: baris asli pesan ini masuk ke data/cache (bubble TIDAK digandakan)
    } catch (e) {
      if (ikon) {
        _isiIkonStatus(ikon, "gagal");
        ikon.onclick = () => _kirimDanTandai(bubble, nomor, teks, balasKeAktif);
      }
      MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
    }
  }

  // ---- Kirim file (foto / PDF / Excel) ----
  const _EXT_FOTO = ["jpg", "jpeg", "png", "webp"];
  const _EXT_DOKUMEN = ["pdf", "xls", "xlsx"];
  const _MAKS_DOKUMEN_BYTES = 5 * 1024 * 1024;
  const _FOTO_MAKS_SISI_PX = 1280;

  // Pesan batas penggunaan -- ditampilkan sebagai kotak pesan (message box), bukan toast.
  function _tampilkanBatasPenggunaan(pesan) {
    MugenUI.infoModal({
      title: "Batas penggunaan terlampaui",
      body: MugenUI.el("p", { class: "subtitle", style: "margin:8px 0 4px;line-height:1.5;" },
        pesan || "Batas penggunaan layanan melebihi batas. Pengiriman file ditolak, hubungi customer service."),
    });
  }

  // Foto diperkecil DI BROWSER sebelum diunggah (sisi terpanjang <= 1280 px, JPEG ~80%) -- hemat
  // bandwidth dan kuota. Gagal/tidak lebih kecil -> pakai file asli (server tetap memperkecil lagi).
  async function _perkecilFoto(file) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      const skala = Math.min(1, _FOTO_MAKS_SISI_PX / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bmp.width * skala));
      canvas.height = Math.max(1, Math.round(bmp.height * skala));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; // PNG transparan -> latar putih (JPEG tidak punya alfa)
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      if (bmp.close) bmp.close();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
      if (!blob || blob.size >= file.size) return file;
      const nama = (file.name || "foto").replace(/\.[^.]+$/, "") + ".jpg";
      return new File([blob], nama, { type: "image/jpeg" });
    } catch (e) {
      return file;
    }
  }

  async function _kirimFile(file) {
    if (!_nomorAktif || !file) return;
    const nomor = _nomorAktif;
    const nama = file.name || "file";
    const ext = nama.includes(".") ? nama.split(".").pop().toLowerCase() : "";
    const foto = _EXT_FOTO.includes(ext);
    if (!foto && !_EXT_DOKUMEN.includes(ext)) {
      MugenUI.toast("Format file tidak didukung. Gunakan foto, PDF, atau Excel (XLS/XLSX).", "error");
      return;
    }
    if (!foto && file.size > _MAKS_DOKUMEN_BYTES) {
      MugenUI.toast("Ukuran PDF/Excel maksimal 5 MB.", "error");
      return;
    }
    const kirim = foto ? await _perkecilFoto(file) : file;
    // Cek kuota bulanan DI MUKA -- melebihi batas langsung ditolak dengan kotak pesan.
    try {
      const kuota = await MugenApi.get("/api/live-chat/media/kuota");
      if (kuota && kirim.size > kuota.sisa) { _tampilkanBatasPenggunaan(); return; }
    } catch (e) { /* gagal cek -- biarkan server yang memutuskan */ }

    const blobUrl = foto ? URL.createObjectURL(kirim) : null;
    const bubble = await _bangunBubble({
      arah: "keluar", jenis: foto ? "gambar" : "dokumen", waktu: new Date().toISOString(),
      status_kirim: "menunggu", file_nama_asli: nama, file_ukuran: kirim.size,
      _blobUrl: blobUrl, _file: foto ? null : file,
    });
    _tambahOptimistik(nomor, bubble, { jenis: foto ? "gambar" : "dokumen" });
    await _kirimFileDanTandai(bubble, nomor, kirim);
  }

  async function _kirimFileDanTandai(bubble, nomor, berkas) {
    const ikon = bubble.querySelector(".live-chat-status");
    if (ikon) { _isiIkonStatus(ikon, "menunggu"); ikon.onclick = null; }
    try {
      const hasil = await MugenApi.uploadFile(`/api/live-chat/kirim-file/${encodeURIComponent(nomor)}`, berkas, { tandai: false });
      if (hasil && hasil.id != null) { bubble.dataset.pesanId = String(hasil.id); bubble._pending = null; }
      const status = hasil && _STATUS_KIRIM[hasil.status_kirim] ? hasil.status_kirim : "terkirim";
      if (ikon) _isiIkonStatus(ikon, status);
      _sinkronThread(nomor);
    } catch (e) {
      if (e && e.status === 429) { // kuota media bulanan habis -- tolak dengan kotak pesan, bubble dihapus
        bubble.remove();
        _tampilkanBatasPenggunaan(e.message);
        return;
      }
      if (ikon) {
        _isiIkonStatus(ikon, "gagal");
        ikon.onclick = () => _kirimFileDanTandai(bubble, nomor, berkas);
      }
      MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
    }
  }

  function _kembaliKeList() {
    _nomorAktif = null;
    _gantiLayar("list");
    _renderListScreen();
  }

  // ---- Buka/tutup panel ----

  function _bukaPanel() {
    _isOpenPanel = true;
    _elemPanel.hidden = false;
    _dom.classList.add("is-open");
    document.body.classList.add("rfc-panel-open");
    document.documentElement.classList.add("rfc-panel-open");
    // PERMINTAAN Owner: "Ketika chat dibuka kembali, tampilkan percakapan
    // terakhir" -- kalau sebelumnya SEDANG membuka thread tertentu
    // (_nomorAktif masih terisi dari sesi minimize sebelumnya), langsung
    // ke situ lagi; kalau belum pernah/baru di-reset, ke daftar kontak.
    if (_nomorAktif) _gantiLayar("thread");
    else _gantiLayar("list");
    _muatKontak();
    if (_screen === "thread" && _nomorAktif) _bukaThread(_nomorAktif);
  }

  // Dipakai tombol Minimize MAUPUN Close (desktop) serta tombol kembali/
  // tutup di layar daftar kontak (mobile) -- PERMINTAAN Owner: "Hanya
  // minimize jika customer menekan tombol minimize atau close" --
  // scroll/pindah menu TIDAK PERNAH memanggil ini. Riwayat (_nomorAktif/
  // _kontakList) SENGAJA TIDAK direset di sini -- itulah yang membuat
  // "dibuka kembali -> percakapan terakhir" di _bukaPanel() di atas bekerja.
  function _tutupPanel() {
    _isOpenPanel = false;
    _elemPanel.hidden = true;
    if (_dom) _dom.classList.remove("is-open");
    document.body.classList.remove("rfc-panel-open");
    document.documentElement.classList.remove("rfc-panel-open");
    _fabKursorDiAtas = false;   // tombol sempat disembunyikan saat panel terbuka -> pointerleave tidak pernah terpicu
    _fabBangunkan();            // tombol muncul lagi: terang dulu, meredup 2 detik kemudian
  }

  function _togglePanel() {
    if (_isOpenPanel) _tutupPanel();
    else _bukaPanel();
  }

  // ---- Bangun DOM (sekali, lihat docstring modul) ----

  function _bangunDomSekali() {
    if (_dom) return;

    const fab = MugenUI.el("button", { class: "rfc-fab", type: "button", "aria-label": "Buka Live Chat", html: MugenIcons.headset });
    _elemFabBadge = MugenUI.el("span", { class: "rfc-fab-badge", style: "display:none;" });
    fab.appendChild(_elemFabBadge);
    fab.addEventListener("click", _togglePanel);
    _elemFab = fab;
    fab.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") _fabKursorDiAtas = true; _fabBangunkan(); });
    fab.addEventListener("pointerleave", () => { _fabKursorDiAtas = false; _fabJadwalkanRedup(); });
    fab.addEventListener("pointerdown", _fabBangunkan);
    fab.addEventListener("focus", _fabBangunkan);
    fab.addEventListener("blur", _fabJadwalkanRedup);
    _fabJadwalkanRedup();   // sejak muncul: 2 detik tanpa dipakai -> meredup

    _elemBtnBack = MugenUI.el("button", { class: "rfc-icon-btn", type: "button", "aria-label": "Kembali", html: MugenIcons.arrowLeft, hidden: true });
    _elemBtnBack.addEventListener("click", _kembaliKeList);
    _elemIkonHeader = MugenUI.el("span", { class: "rfc-header-ikon", html: MugenIcons.pesanChat });
    _elemHeaderTitle = MugenUI.el("div", { class: "rfc-header-title" }, "Live Chat");
    _elemHeaderSub = MugenUI.el("div", { class: "rfc-header-sub" }, "Chat WhatsApp Customer");
    // Bintang (penting) + menu (Hapus) di header percakapan.
    _btnHeaderStar = MugenUI.el("button", { class: "rfc-icon-btn rfc-header-star", type: "button", "aria-label": "Tandai penting", html: MugenIcons.bintangKosong, hidden: true });
    _btnHeaderStar.addEventListener("click", () => {
      const k = _kontakList.find((x) => x.nomor_wa === _nomorAktif);
      if (_nomorAktif) _tandaiPenting(_nomorAktif, !(k && k.penting));
    });
    _btnHeaderMenu = MugenUI.el("button", { class: "rfc-icon-btn", type: "button", "aria-label": "Aksi", html: MugenIcons.moreVertical, hidden: true });
    _btnHeaderMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      const k = _kontakList.find((x) => x.nomor_wa === _nomorAktif);
      if (!k) return;
      MugenUI.bukaMenuAksi(_btnHeaderMenu, [
        { label: k.penting ? "Lepas Tandai Penting" : "Tandai Penting", onClick: () => _tandaiPenting(k.nomor_wa, !k.penting) },
        { label: "Hapus", danger: true, onClick: () => _hapusKontak(k.nomor_wa, k.nama_kontak) },
      ]);
    });
    const btnMinimize = MugenUI.el("button", { class: "rfc-icon-btn rfc-only-desktop", type: "button", "aria-label": "Minimize", html: MugenIcons.minimize });
    btnMinimize.addEventListener("click", _tutupPanel);
    const btnClose = MugenUI.el("button", { class: "rfc-icon-btn", type: "button", "aria-label": "Tutup", html: MugenIcons.close });
    btnClose.addEventListener("click", _tutupPanel);
    const header = MugenUI.el("div", { class: "rfc-header" }, [
      _elemBtnBack, _elemIkonHeader,
      MugenUI.el("div", { class: "rfc-header-teks" }, [_elemHeaderTitle, _elemHeaderSub]),
      MugenUI.el("div", { class: "rfc-header-actions" }, [_btnHeaderStar, _btnHeaderMenu, btnMinimize, btnClose]),
    ]);

    // RESTYLE: kolom pencarian + chip kategori (Semua/Belum Dibaca/Penting
    // dengan jumlah) menggantikan tab lama -- filter tetap client-side.
    const inputCari = MugenUI.el("input", { type: "text", placeholder: "Cari nama atau nomor…" });
    inputCari.addEventListener("input", () => { _cariQuery = inputCari.value.trim(); _jumlahKontakTampil = _KONTAK_PER_HALAMAN; _renderListScreen(); });
    _elemChips = MugenUI.el("div", { class: "rfc-chips" });
    const barFilter = MugenUI.el("div", { class: "rfc-filter" }, [
      MugenUI.el("div", { class: "rfc-cari" }, [MugenUI.selectIcon(MugenIcons.search, inputCari)]),
      _elemChips,
    ]);
    _renderChips();
    _elemList = MugenUI.el("div", { class: "rfc-list" });
    _elemListWrap = MugenUI.el("div", { class: "rfc-list-wrap" }, [barFilter, _elemList]);

    _elemThread = MugenUI.el("div", { class: "live-chat-thread rfc-thread" });
    // Scroll ke atas mendekati puncak -> muat 20 pesan sebelumnya (kursor id), maksimal satu permintaan sekali waktu.
    _elemThread.addEventListener("scroll", () => {
      if (_th && _th.adaLebihLama && !_th.memuatLama && _elemThread.scrollTop < 80) _muatLama(_th);
    }, { passive: true });
    _elemInputBalas = MugenUI.el("textarea", { rows: "1", placeholder: "Tulis pesan…",
      onkeydown: (e) => {
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); _kirimBalasan(); }
      },
    });
    _elemBtnKirim = MugenUI.el("button", { class: "btn-primary rfc-send-btn", type: "button", "aria-label": "Kirim", html: MugenIcons.send });
    _elemBtnKirim.addEventListener("click", () => _kirimBalasan());
    // FITUR BARU Reply WhatsApp (PERMINTAAN Owner): bar "Membalas: ..."
    // di antara thread & kotak ketik, tersembunyi default -- lihat
    // _renderReplyPreview().
    _elemReplyPreview = MugenUI.el("div", { class: "rfc-reply-preview", hidden: true });
    // FITUR BARU Kirim File (foto / PDF / Excel): tombol lampiran + pemilih file tersembunyi.
    _elemInputFile = MugenUI.el("input", {
      type: "file", hidden: true,
      accept: "image/jpeg,image/png,image/webp,application/pdf,.pdf,.xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    _elemInputFile.addEventListener("change", async () => {
      const berkas = Array.from(_elemInputFile.files || []);
      _elemInputFile.value = ""; // supaya file yang sama bisa dipilih lagi
      for (const f of berkas) await _kirimFile(f);
    });
    const btnLampiran = MugenUI.el("button", { class: "rfc-icon-btn rfc-lampiran-btn", type: "button", "aria-label": "Lampirkan file", title: "Kirim foto, PDF, atau Excel", html: MugenIcons.lampiran });
    btnLampiran.addEventListener("click", () => _elemInputFile.click());
    const pemilihEmoji = _buatPemilihEmoji();
    const formBalas = MugenUI.el("div", { class: "rfc-input-bar" }, [btnLampiran, pemilihEmoji.tombol, _elemInputBalas, _elemBtnKirim, _elemInputFile, pemilihEmoji.panel]);
    _elemThreadWrap = MugenUI.el("div", { class: "rfc-thread-wrap", hidden: true }, [_elemThread, _elemReplyPreview, formBalas]);

    _elemPanel = MugenUI.el("div", { class: "rfc-panel", hidden: true }, [
      header,
      MugenUI.el("div", { class: "rfc-body" }, [_elemListWrap, _elemThreadWrap]),
    ]);

    _dom = MugenUI.el("div", { class: "rfc-root" }, [fab, _elemPanel]);
    document.body.appendChild(_dom);
  }

  // ---- Pemilih emoji (FITUR BARU, PERMINTAAN Owner) ----
  // Murni tampilan: emoji dimasukkan ke kotak ketik sebagai teks Unicode biasa (tidak ada permintaan jaringan).
  const _EMOJI_GRUP = [
    { ikon: "😀", nama: "Wajah", isi: "😀 😃 😄 😁 😆 😅 😂 🤣 🥲 ☺️ 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😜 🤪 😝 🤗 🤭 🤔 🤐 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 😔 😪 😴 😷 🤒 🤕 🤢 🥵 🥶 😵 🤯 🤠 🥳 😎 🤓 😕 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 💀 💩 🤡 👻 🙈 🙉 🙊" },
    { ikon: "👍", nama: "Gestur", isi: "👍 👎 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤝 🙏 👏 🙌 🤲 💪 ✍️ 🙋 🙋‍♂️ 🙋‍♀️ 🤷 🤷‍♂️ 🤷‍♀️ 🙆 🙅 💁 🤦 🤦‍♂️ 🤦‍♀️ 🙇 💇 💅" },
    { ikon: "❤️", nama: "Hati & simbol", isi: "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 ✨ ⭐ 🌟 💫 🔥 💯 ✅ ❌ ❓ ❗ ⚠️ 💬 💭 🎉 🎊 🎁 🏆 🥇 👑 💎 💰 💵 💳 🧾" },
    { ikon: "💈", nama: "Salon & barang", isi: "💈 ✂️ 💇‍♂️ 💇‍♀️ 💆 💅 💄 🧴 🧼 🪒 🪮 🛍️ 🛒 📦 📱 ☎️ 📞 💻 📷 🎧 🎵 ⏰ ⌚ 📅 📍 🗓️ 🏠 🏪 🚗 🛵 🚶 ⏳ 🔔 🔑 🧰 📝 📌" },
    { ikon: "🍔", nama: "Makanan & alam", isi: "☕ 🍵 🥤 🧋 🍺 🍷 🍔 🍟 🍕 🌭 🥪 🍜 🍝 🍛 🍣 🍱 🍚 🍗 🍖 🍞 🥐 🍰 🎂 🍩 🍪 🍫 🍦 🍎 🍌 🍉 🍇 🍓 🥭 🥑 🌸 🌹 🌻 🌴 🌳 🌞 🌙 ⭐ ☁️ 🌧️ ⚡ 🌈 🐶 🐱 🐰 🦁" },
  ];

  function _sisipkanEmoji(emoji) {
    const el = _elemInputBalas;
    if (!el) return;
    const awal = el.selectionStart ?? el.value.length;
    const akhir = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, awal) + emoji + el.value.slice(akhir);
    const pos = awal + emoji.length;
    try { el.setSelectionRange(pos, pos); } catch (e) { /* abaikan */ }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.focus();
  }

  function _buatPemilihEmoji() {
    const panel = MugenUI.el("div", { class: "rfc-emoji-panel", hidden: true, role: "dialog", "aria-label": "Pilih emoji" });
    const barTab = MugenUI.el("div", { class: "rfc-emoji-tab" });
    const grid = MugenUI.el("div", { class: "rfc-emoji-grid" });
    const tombolTab = [];
    const tampilkan = (i) => {
      grid.innerHTML = "";
      grid.scrollTop = 0;
      _EMOJI_GRUP[i].isi.split(" ").forEach((e) => {
        const b = MugenUI.el("button", { type: "button", class: "rfc-emoji-item", "aria-label": e }, e);
        b.addEventListener("click", () => _sisipkanEmoji(e));
        grid.appendChild(b);
      });
      tombolTab.forEach((t, j) => t.classList.toggle("aktif", j === i));
    };
    _EMOJI_GRUP.forEach((g, i) => {
      const t = MugenUI.el("button", { type: "button", class: "rfc-emoji-tab-btn", title: g.nama, "aria-label": g.nama }, g.ikon);
      t.addEventListener("click", () => tampilkan(i));
      tombolTab.push(t);
      barTab.appendChild(t);
    });
    panel.append(barTab, grid);
    const tombol = MugenUI.el("button", { class: "rfc-icon-btn rfc-emoji-btn", type: "button", "aria-label": "Emoji", title: "Emoji", html: MugenIcons.emoji });
    const tutup = () => { panel.hidden = true; };
    tombol.addEventListener("click", (e) => {
      e.stopPropagation();
      if (panel.hidden) { tampilkan(0); panel.hidden = false; } else tutup();
    });
    document.addEventListener("click", (e) => { if (!panel.hidden && !panel.contains(e.target)) tutup(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) tutup(); });
    return { tombol, panel };
  }

  // ---- API publik ----

  // Dipanggil app.js sekali saat boot, router.js tiap pindah menu, dan
  // visibilitychange -- kelayakan tampil (login+role+izin) dicek ULANG
  // setiap panggilan, lihat docstring modul di atas. REVISI (PERMINTAAN
  // Owner TEGAS): fungsi ini SEKARANG HANYA mengatur tampil/sembunyi
  // widget, TIDAK LAGI memanggil _muatKontak() -- pindah menu/halaman
  // berkali-kali TIDAK BOLEH memicu fetch jaringan apa pun (lihat
  // catatan panjang di deklarasi modul di atas untuk 4 titik fetch yang
  // MASIH disengaja: boot sekali lewat init(), buka panel, push pesan
  // masuk, push booking baru).
  async function refreshBadge() {
    if (!_bolehTampil()) {
      // BUGFIX Audio Ducking: belum/tidak lagi login -- pastikan mekanisme
      // suara (listener unlock + pemutaran yang mungkin sedang berjalan)
      // benar-benar nonaktif. Titik ini dipanggil app.js sekali saat boot
      // (termasuk saat masih di halaman Login) dan router.js di SETIAP
      // navigasi SPA, termasuk tepat setelah logout/sesi kedaluwarsa
      // (nav.js/api.js mengubah location.hash ke "#/login", memicu
      // handle() -> refreshBadge() ini).
      _nonaktifkanMekanismeSuara();
      if (_dom) _dom.style.display = "none";
      if (_isOpenPanel) _tutupPanel();
      return;
    }
    // BUGFIX Audio Ducking: login+role terverifikasi -- (re)aktifkan
    // mekanisme suara di sini, BUKAN di init()/module-load, supaya aktif
    // lagi tepat setelah login berhasil tanpa harus membuka halaman Live
    // Chat (login.js memanggil MugenRouter.handle() langsung setelah
    // setSession(), yang memanggil refreshBadge() ini pada navigasi
    // pertama ke Dashboard).
    _aktifkanMekanismeSuara();
    const user = MugenState.getUser();
    if (user.role === "staff") {
      // PENTING: ini MURNI kenyamanan UI (sembunyikan tombol kalau memang
      // tidak relevan) -- perlindungan sebenarnya tetap backend
      // (require_permission di routers/live_chat.py), lihat menu_access.js.
      let boleh;
      try {
        boleh = await MugenMenuAccess.has("izin_live_chat_lihat");
      } catch (e) {
        boleh = true; // fail-open, sama seperti MugenMenuAccess.has() sendiri
      }
      if (!boleh) {
        if (_dom) _dom.style.display = "none";
        if (_isOpenPanel) _tutupPanel();
        return;
      }
    }
    _bangunDomSekali();
    _dom.style.display = "";
  }

  function init() {
    refreshBadge();
    // SATU KALI saat boot/login -- supaya badge unread terisi sejak awal
    // (bukan nol sampai ada push/dibentangkan). SETELAH ini, refreshBadge()
    // (dipanggil router.js tiap pindah menu) TIDAK fetch lagi sama sekali --
    // lihat catatan panjang di deklarasi modul paling atas.
    if (_bolehTampil()) _muatKontak();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") { refreshBadge(); _pulihkanSinkron("tampil"); }
    });
    // Koneksi tersambung lagi: ambil pesan yang terlewat dengan kursor yang sama (BUKAN muat ulang riwayat).
    window.addEventListener("online", () => _pulihkanSinkron("online"));
  }

  // Sinkron setelah kembali online / tab terlihat lagi -- dipicu EVENT (bukan timer/polling), dibatasi 1x per 15 detik
  // untuk "tampil" supaya bolak-balik tab tidak membanjiri server.
  let _terakhirPulih = 0;
  function _pulihkanSinkron(alasan) {
    if (!_bolehTampil()) return;
    const sekarang = Date.now();
    if (alasan !== "online" && sekarang - _terakhirPulih < 15000) return;
    _terakhirPulih = sekarang;
    if (alasan === "online") {
      _muatKontak();
      for (const nomor of [..._threadMem.keys()]) _sinkronThread(nomor);
      return;
    }
    if (!_isOpenPanel) return;
    _muatKontak();
    if (_screen === "thread" && _nomorAktif && _threadMem.has(_nomorAktif)) _sinkronThread(_nomorAktif);
  }

  // Dipanggil app.js saat boot kalau URL membawa parameter `live_chat_nomor`
  // (lihat routers/live_chat_baileys.py -- notifikasi push Live Chat yang
  // diklik saat app TERTUTUP dibuka fresh ke URL ini lewat service-worker.js
  // notificationclick). BEDA dari suntikPesanMasuk() di atas yang menyuntik
  // app yang SUDAH terbuka -- ini membuka widget LANGSUNG ke percakapan yang
  // diklik pada app yang BARU dibuka, bukan cuma ke halaman utama.
  function bukaKontak(nomor) {
    if (!nomor || !_bolehTampil()) return;
    _bangunDomSekali();
    _dom.style.display = "";
    _nomorAktif = nomor;
    tandaiDibukaUntukPengingat(nomor);
    _bukaPanel();
  }

  // Dipanggil app.js saat push "live_chat_masuk" diterima -- TANPA SYARAT
  // hash yang sedang terbuka (BEDA dari PageLiveChat.suntikPesanMasuk() yang
  // lama, itu hanya reaktif kalau #/live-chat sedang terbuka -- widget ini
  // justru POIN UTAMANYA tetap reaktif app-wide, menu apa pun yang sedang
  // dibuka user).
  function suntikPesanMasuk(data) {
    if (!data || !_bolehTampil()) return;
    const nomor = data.nomor_wa;
    // Pesan MASUK yang tidak sedang dibaca (thread di widget / di halaman Live Chat tidak sedang menampilkannya) ->
    // mulai/ulang pengingat bunyi 1 menit.
    if (data.arah === "masuk" && nomor && !_threadSedangTampil(nomor) && !_threadHalamanSedangTampil(nomor)) {
      _catatPengingat(nomor, Date.now());
    }
    if (nomor && _threadSedangTampil(nomor) && _threadMem.has(nomor)) {
      // Thread yang sedang dibaca: tambah HANYA bubble baru (sinkron inkremental), lalu daftar kontak disegarkan
      // setelah thread ditandai dibaca -- TIDAK memuat ulang riwayat lama.
      _sinkronThread(nomor);
      return;
    }
    _muatKontak();
    // Thread lain yang sudah pernah dibuka (ada di memori): cache-nya ikut diperbarui diam-diam (tanpa menandai dibaca)
    // supaya saat dibuka lagi langsung lengkap.
    if (nomor && _threadMem.has(nomor)) _sinkronThread(nomor);
  }

  // Kabar status pesan keluar dari server (aplikasi desktop: lewat SSE, lihat desktop_stream.js --
  // tanpa polling). `daftar` = [{id, nomor_wa, status}]. Hanya menaikkan ikon bubble yang sedang
  // tampil; thread yang belum/ tidak terbuka membaca status terbaru dari server saat dimuat.
  const _URUTAN_STATUS = { menunggu: 0, gagal: 0, terkirim: 1, diterima: 2, dibaca: 3 };
  function perbaruiStatusKirim(daftar) {
    if (!Array.isArray(daftar)) return;
    const diubah = new Set();
    for (const item of daftar) {
      if (!item || item.id == null || !_STATUS_KIRIM[item.status]) continue;
      // Entri thread di memori (yang sedang tampil MAUPUN yang tersimpan di latar belakang) -- data & ikon sama-sama dinaikkan.
      const entri = item.nomor_wa ? _threadMem.get(item.nomor_wa) : _th;
      const kandidat = entri ? [entri] : (_th ? [_th] : []);
      for (const e of kandidat) {
        const baris = e.pesan.find((x) => x.id === item.id);
        if (baris && (_URUTAN_STATUS[item.status] || 0) > (_URUTAN_STATUS[baris.status_kirim] || 0)) { baris.status_kirim = item.status; diubah.add(e); }
        const bubble = e.isi.querySelector(`.live-chat-bubble--keluar[data-pesan-id="${item.id}"]`);
        const ikon = bubble && bubble.querySelector(".live-chat-status");
        if (!ikon) continue;
        const sekarang = ikon.dataset.status;
        if ((_URUTAN_STATUS[item.status] || 0) > (_URUTAN_STATUS[sekarang] || 0)) _isiIkonStatus(ikon, item.status);
      }
    }
    for (const e of diubah) _simpanCache(e);
  }

  return { init, refreshBadge, suntikPesanMasuk, bukaKontak, mainkanSuaraPesanMasuk, refreshKontakSaatBookingBaru, perbaruiStatusKirim, tandaiDibukaUntukPengingat };
})();

// PERBAIKAN PERFORMA: modul ini dimuat NON-lazy lewat <script> biasa di
// index.html (pola SAMA PERSIS booking_notif.js/izin_notif.js) -- HARUS
// aktif app-wide sejak boot, bukan cuma saat menu Live Chat dibuka, jadi
// TIDAK memenuhi syarat untuk page_loader.js (lazy-load per-menu).
window.MugenLiveChatWidget = MugenLiveChatWidget;
