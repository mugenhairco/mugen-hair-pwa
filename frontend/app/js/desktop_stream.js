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
// HANYA aktif kalau userAgent memuat "Electron/". Browser/HP tidak
// tersentuh sama sekali (mereka memakai Web Push).
const MugenDesktopStream = (() => {
  const CEK_LOGIN_MS = 10000;   // murni cek lokal (tanpa jaringan): sudah login / sudah logout?
  const JEDA_MIN_MS = 3000;
  const JEDA_MAKS_MS = 60000;
  const TANPA_KABAR_MAKS_MS = 90000; // server kirim ping tiap ~25 dtk; sepi selama ini = sambungan mati

  function aktif() {
    try { return /Electron\//.test(navigator.userAgent || ""); } catch (e) { return false; }
  }

  function _boleh() {
    if (typeof MugenState === "undefined" || !MugenState.isLoggedIn()) return false;
    const u = MugenState.getUser();
    return !!u && (u.role === "admin" || u.role === "staff");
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
    _pemberitahuanChat(event);
  }

  // Booking baru sudah ditangani booking_notif.js (badge, suara, pemberitahuan
  // sistem) lewat refreshNow() yang dipicu handler app.js -- di sini hanya
  // pesan Live Chat MASUK yang butuh pemberitahuan sistem.
  async function _pemberitahuanChat(event) {
    try {
      if (event.jenis !== "live_chat_masuk" || !event.data || event.data.arah !== "masuk") return;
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
      const res = await fetch(MugenApi.baseUrl + "/api/desktop/stream", {
        headers: { Authorization: `Bearer ${MugenState.getToken()}`, Accept: "text/event-stream" },
        signal: ac.signal,
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        _tundaHingga = Date.now() + JEDA_MAKS_MS; // sesi/izin bermasalah: jangan menggempur server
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
  }

  return { init, aktif, _proses };
})();

MugenDesktopStream.init();
