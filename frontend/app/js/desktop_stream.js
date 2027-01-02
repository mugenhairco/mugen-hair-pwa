// desktop_stream.js — Kabar real-time untuk APLIKASI DESKTOP Rivoir (Electron,
// folder desktop-app/) lewat SSE (Server-Sent Events).
//
// Electron TIDAK punya Web Push (FCM), jadi push "booking_baru" /
// "live_chat_masuk" dst. tidak pernah sampai. Polling berkala ditolak (tiap
// polling lewat login menjalankan query ke Neon dan menahan database gratis
// tetap "hidup"). Di sini aplikasi membuka SATU sambungan ke
// GET /api/desktop/stream dan backend mengabari HANYA saat ada kejadian --
// lihat backend/app/desktop_stream.py.
//
// Kejadian yang tiba diteruskan ke handler push yang SUDAH ada di app.js
// dengan menyiarkan MessageEvent tiruan di navigator.serviceWorker (bentuk
// payload SAMA PERSIS pesan relay service-worker.js) -- jadi badge, suara,
// suntik diam-diam daftar booking, Live Chat dst. memakai jalur yang sama
// seperti di browser; tidak ada logika baru yang diduplikasi.
//
// Aktif untuk (1) aplikasi desktop (userAgent memuat "Electron/") dan (2) PWA yang dipasang di layar depan (Android/iOS,
// display-mode standalone) -- PERMINTAAN Owner: melengkapi Web Push saat aplikasi SEDANG terbuka (centang pesan & pesan masuk
// realtime). Di PWA sambungan HANYA dibuka saat aplikasi terlihat dan diputus saat tersembunyi (OS memutus sambungan di
// background, dan server tidak perlu menahannya); backend membatasi PWA ke Owner + akun Role "Admin" dan bisa dimatikan lewat
// env SSE_PWA_AKTIF (lihat routers/desktop_stream.py) -- ditolak 403 = berhenti mencoba. Web Push TETAP jalur utama saat aplikasi
// tertutup; kabar yang sama yang tiba dari dua jalur sekaligus diproses SEKALI (event_id, lihat app.js).
const MugenDesktopStream = (() => {
  const CEK_LOGIN_MS = 10000;   // murni cek lokal (tanpa jaringan): sudah login / sudah logout?
  const JEDA_MIN_MS = 3000;
  const JEDA_MAKS_MS = 60000;
  const TANPA_KABAR_MAKS_MS = 90000; // server kirim ping tiap ~25 dtk; sepi selama ini = sambungan mati

  function _adalahElectron() {
    try { return /Electron\//.test(navigator.userAgent || ""); } catch (e) { return false; }
  }

  // PWA di layar depan: Android/Chrome (display-mode: standalone) atau iOS Safari (navigator.standalone).
  function _adalahPwa() {
    if (_adalahElectron()) return false;
    try {
      return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
    } catch (e) { return false; }
  }

  function aktif() {
    return _adalahElectron() || _adalahPwa();
  }

  let _dilarangUntukUser = null; // PWA: server menjawab 403 untuk akun ini -> berhenti mencoba (sampai ganti akun/muat ulang)
  // BUGFIX (temuan hemat jam Neon): token yang ditolak server dengan 401 (sesi dicabut karena akun login di perangkat lain,
  // akun nonaktif, dst.) TIDAK BOLEH dicoba lagi -- dulu hanya ditunda ~60 dtk lalu diulang tanpa henti, dan SETIAP percobaan
  // membuat backend mencocokkan akun ke database (Neon) sehingga database gratis tetap terbangun selama aplikasi desktop
  // dibiarkan terbuka. Sekarang berhenti sampai token berganti (login ulang).
  let _tokenDitolak = null;

  function _boleh() {
    if (typeof MugenState === "undefined" || !MugenState.isLoggedIn()) return false;
    const u = MugenState.getUser();
    if (!u || (u.role !== "admin" && u.role !== "staff")) return false;
    if (_tokenDitolak !== null && MugenState.getToken() === _tokenDitolak) return false;
    if (_adalahPwa()) {
      if (_dilarangUntukUser === u.id) return false;
      return document.visibilityState === "visible"; // PWA: hanya saat aplikasi terlihat
    }
    return true;
  }

  let _abort = null;
  let _jeda = JEDA_MIN_MS;
  let _tundaHingga = 0;
  let _sedangJalan = false;

  function _siarkan(event) {
    // Status kirim pesan Live Chat (centang 2 / biru) -- kabar langsung, tanpa polling.
    if (event && event.type === "live-chat-status") {
      try {
        if (typeof MugenLiveChatWidget !== "undefined" && MugenLiveChatWidget.perbaruiStatusKirim) {
          MugenLiveChatWidget.perbaruiStatusKirim(event.pesan || []);
        }
      } catch (e) { /* tambahan saja */ }
      return;
    }
    if (!event || event.type !== "push-notifikasi") return;
    try {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: event }));
      }
    } catch (e) { /* abaikan */ }
    // Notifikasi sistem dari halaman HANYA untuk aplikasi desktop (tanpa service worker/Web Push); di PWA notifikasi
    // sistem sudah ditampilkan service worker lewat Web Push.
    if (_adalahElectron()) _pemberitahuanChat(event);
  }

  // Booking baru sudah ditangani booking_notif.js (badge, suara, pemberitahuan
  // sistem) lewat refreshNow() yang dipicu handler app.js -- di sini hanya
  // pesan Live Chat MASUK yang butuh pemberitahuan sistem.
  async function _pemberitahuanChat(event) {
    try {
      // "ringkasan" = notifikasi "N pesan baru semalam" dari jendela malam (backend: ringkasan_tertunda()) -- ikut ditampilkan.
      if (event.jenis !== "live_chat_masuk" || !event.data || (event.data.arah !== "masuk" && event.data.arah !== "ringkasan")) return;
      if (!("Notification" in window)) return;
      if (Notification.permission === "default") await Notification.requestPermission();
      if (Notification.permission !== "granted") return;
      const n = new Notification(event.title || "Pesan baru", {
        silent: true, // bunyi sudah dimainkan chime Live Chat Rivoir; jangan tumpuk dengan nada bawaan Windows
        body: event.body || "",
        icon: "../icons/icon-192.png",
      });
      const nomor = event.data.nomor_wa;
      n.onclick = () => {
        try {
          // jendela mungkin disembunyikan di tray (aplikasi desktop) -> munculkan dulu
          if (window.rivoirDesktop && window.rivoirDesktop.tampilkan) window.rivoirDesktop.tampilkan();
          window.focus();
          if (nomor && typeof MugenLiveChatWidget !== "undefined") MugenLiveChatWidget.bukaKontak(nomor);
        } catch (e) { /* abaikan */ }
      };
    } catch (e) { /* tambahan saja */ }
  }

  function _proses(blok) {
    let jenis = "message";
    const data = [];
    for (const baris of blok.split("\n")) {
      if (baris.startsWith("event:")) jenis = baris.slice(6).trim();
      else if (baris.startsWith("data:")) data.push(baris.slice(5).replace(/^ /, ""));
    }
    if (jenis !== "push" || !data.length) return;
    try { _siarkan(JSON.parse(data.join("\n"))); } catch (e) { /* payload rusak: abaikan */ }
  }

  async function _sambung() {
    if (_sedangJalan) return;
    _sedangJalan = true;
    const ac = new AbortController();
    _abort = ac;
    let terakhirAda = Date.now();
    const pengawas = setInterval(() => {
      if (Date.now() - terakhirAda > TANPA_KABAR_MAKS_MS) ac.abort();
    }, 15000);
    try {
      const pwa = _adalahPwa();
      const res = await fetch(MugenApi.baseUrl + "/api/desktop/stream" + (pwa ? "?klien=pwa" : ""), {
        headers: { Authorization: `Bearer ${MugenState.getToken()}`, Accept: "text/event-stream" },
        signal: ac.signal,
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        _tundaHingga = Date.now() + JEDA_MAKS_MS; // sesi/izin bermasalah: jangan menggempur server
        if (res.status === 401) _tokenDitolak = MugenState.getToken(); // jangan ulangi dengan token yang sama (lihat catatan di atas)
        if (pwa && res.status === 403) {
          // Akun ini tidak berhak SSE PWA (bukan Owner/Admin) atau fitur dimatikan server: berhenti, tidak mengulang.
          const u = MugenState.getUser();
          _dilarangUntukUser = u ? u.id : null;
        }
        return;
      }
      if (!res.ok || !res.body) throw new Error("HTTP " + res.status);
      _jeda = JEDA_MIN_MS; // tersambung
      const baca = res.body.getReader();
      const dekode = new TextDecoder();
      let sisa = "";
      for (;;) {
        const { done, value } = await baca.read();
        if (done) break;
        terakhirAda = Date.now();
        sisa += dekode.decode(value, { stream: true });
        let i;
        while ((i = sisa.indexOf("\n\n")) >= 0) {
          _proses(sisa.slice(0, i));
          sisa = sisa.slice(i + 2);
        }
      }
      // ditutup server (umur maksimal 1 jam / deploy ulang) -> sambung ulang segera
    } catch (e) {
      _tundaHingga = Date.now() + _jeda;
      _jeda = Math.min(_jeda * 2, JEDA_MAKS_MS);
    } finally {
      clearInterval(pengawas);
      _abort = null;
      _sedangJalan = false;
    }
  }

  function _putus() {
    if (_abort) { try { _abort.abort(); } catch (e) { /* abaikan */ } }
  }

  function _siklus() {
    if (!_boleh()) { _putus(); return; }
    if (_sedangJalan || Date.now() < _tundaHingga) return;
    _sambung();
  }

  function init() {
    if (!aktif()) return;
    setInterval(_siklus, CEK_LOGIN_MS);
    setTimeout(_siklus, 1500);
    if (_adalahPwa()) {
      // Terlihat -> sambung SEGERA; tersembunyi -> putus (hemat server & baterai, OS toh memutusnya di background).
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") { _tundaHingga = 0; _jeda = JEDA_MIN_MS; _siklus(); } else _putus();
      });
    }
  }

  return { init, aktif, _proses };
})();

MugenDesktopStream.init();
