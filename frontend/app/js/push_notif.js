// push_notif.js — FITUR Notifikasi Push (Web Push/VAPID, termasuk iPhone
// lewat PWA "Add to Home Screen" sejak iOS 16.4 -- Safari browser biasa
// TIDAK mendukung Web Push sama sekali, HANYA versi yang sudah di-install
// ke Home Screen).
//
// SENGAJA opt-in lewat tombol eksplisit (pages/pengaturan.js untuk admin/
// staff, pages/izin_cuti.js untuk barber) -- TIDAK PERNAH auto-prompt izin
// notifikasi begitu app dibuka (browser membatasi berapa kali Notification.
// requestPermission() boleh diminta sebelum permanen "Denied", jadi diminta
// SEKALI saat pengguna benar-benar menekan tombol "Aktifkan").
//
// Dukungan (isSupported()) sengaja dicek TERPISAH dari status enabled
// backend (GET /api/push/vapid-public-key) -- keduanya independen: browser
// bisa mendukung Push API tapi Owner belum isi VAPID_*, atau sebaliknya
// (browser lama/Safari tab biasa) tidak mendukung sama sekali.
const MugenPushNotif = (() => {
  function isSupported() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }

  // Aplikasi desktop Rivoir (Electron, folder desktop-app/): Electron TIDAK
  // punya layanan Web Push (FCM) sehingga pushManager.subscribe() selalu
  // gagal ("push service not available"). Di sana kartu ini hanya memberi
  // penjelasan; pemberitahuan booking baru memakai Notification API lokal
  // saat aplikasi terbuka (lihat booking_notif.js).
  function isDesktopApp() {
    return /Electron\//.test(navigator.userAgent || "");
  }

  // Web Push API butuh applicationServerKey dalam bentuk Uint8Array (bukan
  // string base64 polos dari backend) -- konversi standar base64url ->
  // Uint8Array, lihat dokumentasi MDN Push API.
  function _urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  }

  async function getStatusBackend() {
    // Gagal diam-diam (fitur opsional, TIDAK boleh mengganggu halaman
    // manapun yang memanggilnya) -- pola sama seperti pengecekan Uang
    // Harian Dinamis aktif di absensi.js.
    try {
      return await MugenApi.get("/api/push/vapid-public-key");
    } catch (e) {
      return { enabled: false, public_key: null };
    }
  }

  // BUGFIX (laporan Owner: habis Logout lalu Login lagi, tombol sudah
  // tertulis "Nonaktifkan Notifikasi" -- kelihatan sudah aktif -- padahal
  // TIDAK ADA baris push_subscriptions tersimpan buat akun ini, push diam-
  // diam gagal terus): Logout memang SENGAJA menghapus baris subscription
  // di backend (routers/auth_router.py::logout() -> push_db.hapus_semua_
  // subscription_milik_user(), KEAMANAN supaya device yang sudah logout
  // tidak terus kebagian push), TAPI objek PushSubscription di SISI
  // BROWSER tidak pernah ikut di-unsubscribe (logout TIDAK memanggil
  // nonaktifkan() di sini) -- getSubscription() di browser yang sama
  // tetap mengembalikan subscription LAMA itu, membuat tombol salah kira
  // sudah aktif walau baris backend-nya sudah kosong.
  //
  // TAPI (PERMINTAAN Owner, "1 device dipakai banyak akun" -- device
  // kasir/bersama dipakai gantian beberapa staff login/logout): sinkron
  // ulang itu TIDAK BOLEH otomatis mengklaim notifikasi untuk akun BARU
  // yang kebetulan login di device yang sama, kalau akun itu sendiri
  // BELUM PERNAH klik "Aktifkan" (melanggar "SENGAJA opt-in" di atas --
  // staff lain bisa diam-diam mulai dapat notifikasi tanpa pernah minta).
  // Dibedakan lewat KUNCI LOCALSTORAGE TERPISAH dari sesi login (lihat
  // state.js::clearSession() -- hanya menghapus token+data user, kunci di
  // bawah ini SENGAJA tidak disentuh supaya tetap bisa dibandingkan lagi
  // setelah Logout/Login akun yang SAMA): simpan user_id yang TERAKHIR
  // benar-benar klik Aktifkan di PERANGKAT ini. Sinkron diam-diam di
  // subscriptionAktif() HANYA jalan kalau user yang SEDANG login SAMA
  // dengan itu (kasus Owner di atas) -- kalau beda akun (device
  // bersama), dianggap BELUM aktif buat akun ini, tombol tampil
  // "Aktifkan" normal, user baru itu harus klik sendiri dulu (match pola
  // aktifkan() yang SELALU mengirim subscribe ulang walau objek
  // PushSubscription browser-nya kebetulan sudah ada dari akun lain).
  const _KUNCI_USER_TERAKHIR = "mugen_push_terakhir_user_id";

  function _userSaatIni() {
    const u = typeof MugenState !== "undefined" ? MugenState.getUser() : null;
    return u && u.id != null ? String(u.id) : null;
  }

  async function _sinkronDiamDiam(sub) {
    try {
      const json = sub.toJSON();
      await MugenApi.post("/api/push/subscribe", {
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      });
    } catch (e) {
      // Best-effort -- gagal (mis. offline) bukan masalah, dicoba lagi
      // lain kali kartu ini dirender.
    }
  }

  async function subscriptionAktif() {
    if (!isSupported()) return false;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return false;
    const userIni = _userSaatIni();
    const userTerakhir = localStorage.getItem(_KUNCI_USER_TERAKHIR);
    if (userIni && userIni === userTerakhir) {
      // Akun yang SAMA dengan yang terakhir aktifkan di device ini (mis.
      // Owner Logout lalu Login lagi) -- aman disinkron ulang diam-diam.
      _sinkronDiamDiam(sub);
      return true;
    }
    // Device bersama, akun BERBEDA dari yang terakhir aktifkan (atau
    // belum pernah ada yang aktifkan) -- JANGAN klaim otomatis. Tombol
    // tampil "Aktifkan", backend TIDAK disentuh sampai user ini klik
    // sendiri.
    return false;
  }

  async function aktifkan() {
    if (isDesktopApp()) {
      throw new Error("Aplikasi desktop tidak memakai notifikasi push. Pemberitahuan tampil otomatis saat aplikasi terbuka.");
    }
    if (!isSupported()) {
      throw new Error(
        "Perangkat/browser ini tidak mendukung Notifikasi Push. Khusus iPhone: harus lewat aplikasi " +
          '"Add to Home Screen" (bukan tab Safari biasa), minimal iOS 16.4.'
      );
    }
    const status = await getStatusBackend();
    if (!status.enabled || !status.public_key) {
      throw new Error("Notifikasi Push belum diaktifkan Owner untuk toko ini.");
    }
    const izin = await Notification.requestPermission();
    if (izin !== "granted") {
      throw new Error("Izin notifikasi ditolak. Aktifkan lewat pengaturan browser/HP kalau ingin mencoba lagi.");
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: _urlBase64ToUint8Array(status.public_key),
      });
    }
    const json = sub.toJSON();
    await MugenApi.post("/api/push/subscribe", {
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    });
    // Tandai akun ini sebagai "terakhir aktifkan di device ini" (lihat
    // catatan panjang di _sinkronDiamDiam()/subscriptionAktif() di atas)
    // -- klik eksplisit SELALU boleh mengklaim ulang, device bersama
    // ATAU bukan, sesuai desain "opt-in" semula.
    const userIni = _userSaatIni();
    if (userIni) localStorage.setItem(_KUNCI_USER_TERAKHIR, userIni);
    return true;
  }

  async function nonaktifkan() {
    localStorage.removeItem(_KUNCI_USER_TERAKHIR);
    if (!isSupported()) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    try {
      await MugenApi.post("/api/push/unsubscribe", { endpoint });
    } catch (e) {
      // Endpoint sudah dicabut di sisi browser -- gagal memberi tahu
      // backend (mis. offline) bukan masalah besar, baris lama di
      // push_subscriptions otomatis dibersihkan sendiri oleh
      // push_service.py begitu provider push membalas 410/404 saat
      // dipakai lain kali.
    }
  }

  // Kartu UI siap pakai (dipanggil pages/pengaturan.js tab Profil untuk
  // admin/staff, dan pages/izin_cuti.js renderBarberView untuk barber) --
  // SATU tempat supaya teks/perilaku toggle konsisten di kedua halaman,
  // tidak perlu duplikasi. Gagal diam-diam & kartu tidak ditampilkan sama
  // sekali kalau backend belum enabled (VAPID_* belum diisi Owner) --
  // fitur opsional, TIDAK boleh mengganggu halaman manapun.
  async function renderCard(container) {
    const status = await getStatusBackend();
    if (!status.enabled) return;

    // RESTYLE (PERMINTAAN Owner, tampilan saja): kartu bergaya "kotak ikon |
    // isi" (kelas .tp-*, lihat style.css) -- logika aktifkan/nonaktifkan
    // TIDAK berubah.
    const isi = MugenUI.el("div", { class: "tp-isi" });
    const card = MugenUI.el("div", { class: "card tp-kartu" }, [
      MugenUI.el("span", { class: "tp-ikon", html: MugenIcons.lonceng }),
      MugenUI.el("span", { class: "tp-sekat" }),
      isi,
    ]);
    container.appendChild(card);
    isi.appendChild(MugenUI.el("h3", {}, "Notifikasi Push"));
    isi.appendChild(MugenUI.el("div", { class: "subtitle" },
      isDesktopApp()
        ? "Pemberitahuan penting (booking, pembayaran, dll) di aplikasi komputer."
        : "Dapatkan notifikasi penting (booking, pembayaran, dll) langsung di perangkat Anda, meskipun aplikasi tidak sedang dibuka."));

    const catatan = MugenUI.el("div", { class: "bs-info pa-info" }, [
      MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
      MugenUI.el("span", {}, [
        MugenUI.el("b", {}, "Catatan: "),
        "Di iPhone, pastikan Rivoir sudah ditambahkan ke Home Screen (PWA) agar notifikasi dapat berfungsi dengan baik: buka lewat Safari > tombol Share > Add to Home Screen, lalu buka aplikasinya dari ikon di layar utama. Notifikasi tidak bisa diaktifkan lewat tab Safari biasa.",
      ]),
    ]);

    if (isDesktopApp()) {
      isi.appendChild(MugenUI.el("div", { class: "bs-info pa-info" }, [
        MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
        MugenUI.el("span", {}, [
          MugenUI.el("b", {}, "Aplikasi desktop: "),
          "notifikasi push tidak tersedia di aplikasi komputer. Selama aplikasi terbuka, booking baru ditandai dengan badge dan suara, serta muncul pemberitahuan di komputer. Untuk notifikasi saat aplikasi ditutup, gunakan Rivoir di HP.",
        ]),
      ]));
      return;
    }
    if (!isSupported()) {
      isi.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:10px;" },
        "Perangkat/browser ini belum mendukung Notifikasi Push."));
      isi.appendChild(catatan);
      return;
    }

    const errorBox = MugenUI.el("div", { class: "login-error" });
    const btnToggle = MugenUI.el("button", { type: "button", class: "btn-primary tp-btn-notif" }, "Memeriksa…");
    const statusJudul = MugenUI.el("div", { class: "tp-notif-judul" }, "Memeriksa…");
    const statusSub = MugenUI.el("div", { class: "tp-notif-sub" }, "");
    const statusIkon = MugenUI.el("span", { class: "tp-notif-ikon", html: MugenIcons.checkCircle });
    isi.appendChild(MugenUI.el("div", { class: "tp-notif" }, [
      MugenUI.el("div", { class: "tp-notif-status" }, [statusIkon, MugenUI.el("div", {}, [statusJudul, statusSub])]),
      btnToggle,
    ]));
    isi.appendChild(errorBox);
    isi.appendChild(catatan);

    async function segarkanTombol() {
      const aktif = await subscriptionAktif();
      btnToggle.dataset.aktif = aktif ? "1" : "0";
      btnToggle.innerHTML = "";
      btnToggle.appendChild(MugenUI.el("span", { class: "oh-btn-ikon", html: aktif ? MugenIcons.bellOff : MugenIcons.lonceng }));
      btnToggle.appendChild(document.createTextNode(aktif ? "Nonaktifkan Notifikasi" : "Aktifkan Notifikasi"));
      btnToggle.classList.toggle("tp-btn-notif--garis", aktif);
      statusJudul.textContent = aktif ? "Notifikasi Aktif" : "Notifikasi Nonaktif";
      statusSub.textContent = aktif
        ? "Perangkat ini sudah terdaftar untuk menerima notifikasi push."
        : "Aktifkan untuk menerima notifikasi push di perangkat ini.";
      statusIkon.classList.toggle("tp-notif-ikon--mati", !aktif);
    }

    btnToggle.addEventListener("click", async () => {
      errorBox.textContent = "";
      try {
        await MugenUI.withButtonLoading(btnToggle, async () => {
          if (btnToggle.dataset.aktif === "1") {
            await nonaktifkan();
          } else {
            await aktifkan();
          }
        });
        await segarkanTombol();
        MugenUI.toast("Pengaturan notifikasi disimpan.", "success");
      } catch (e) {
        errorBox.textContent = e.message || "Gagal mengatur notifikasi.";
      }
    });

    await segarkanTombol();
  }

  return { isSupported, isDesktopApp, getStatusBackend, subscriptionAktif, aktifkan, nonaktifkan, renderCard };
})();
