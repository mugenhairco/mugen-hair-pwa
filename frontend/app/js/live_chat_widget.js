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
// Pola permission & refresh SAMA PERSIS booking_notif.js/izin_notif.js:
// TIDAK ADA setInterval ke jaringan sama sekali -- refreshBadge() dipanggil
// murni event-driven (boot, tiap pindah menu lewat router.js, tab kembali
// terlihat, push "live_chat_masuk" lewat app.js). Kelayakan tampil (login +
// role + izin) dicek ULANG di SETIAP pemanggilan refreshBadge() (bukan
// sekali saat init()) -- supaya widget otomatis muncul begitu user login
// (router.js memanggil refreshBadge() di navigasi PERTAMA setelah login,
// tanpa perlu init() ulang) dan otomatis hilang+reset begitu logout.

const MugenLiveChatWidget = (() => {
  // Perbedaan tampilan mobile (full screen) vs desktop (panel mengambang)
  // MURNI CSS (media query 820px, SAMA PERSIS breakpoint sidebar/topbar --
  // lihat router.js::_posisikanTopbar() -- di style.css ".rfc-panel") --
  // JS di bawah ini TIDAK bercabang berdasar ukuran layar sama sekali,
  // satu alur DOM/logika yang sama untuk kedua bentuk tampilan.

  let _dom = null; // root element, dibangun SEKALI (lihat _bangunDomSekali())
  let _elemFabBadge = null;
  let _elemPanel = null;
  let _elemHeaderTitle = null;
  let _elemBtnBack = null;
  let _elemListWrap = null;
  let _elemList = null;
  let _elemThreadWrap = null;
  let _elemThread = null;
  let _elemInputBalas = null;
  let _elemBtnKirim = null;
  let _tabsCtl = null;

  let _isOpenPanel = false;
  let _screen = "list"; // "list" | "thread"
  let _nomorAktif = null;
  let _kontakList = [];
  // FITUR BARU (PERMINTAAN Owner, SAMA PERSIS pages/live_chat.js): filter
  // tab "Semua"/"Belum Dibaca"/"Penting" -- MURNI client-side.
  let _filterAktif = "semua";
  // FITUR BARU Real-Time Update Live Chat (PERMINTAAN Owner, SAMA PERSIS
  // pages/live_chat.js): jaring pengaman push -- polling ringan HANYA
  // selagi layar thread ini sedang terlihat (panel terbuka & _screen ===
  // "thread"), berhenti sendiri begitu pindah layar/tutup panel.
  let _pollTimer = null;
  let _idPesanTerakhir = null;

  // FITUR BARU Suara Notifikasi Pesan Masuk (PERMINTAAN Owner, file nada
  // disediakan sendiri -- BEDA dari booking_notif.js yang mensintesis nada
  // via Web Audio karena tidak ada aset berlisensi, di sini sudah ada file
  // MP3 asli): dipakai app.js SETIAP kali push "live_chat_masuk" berarah
  // "masuk" (pesan customer BARU, BUKAN pesan yang dikirim manual dari HP
  // toko sendiri -- lihat routers/live_chat_baileys.py, field `arah` di
  // payload `data`) -- jalan SELAMA app ini punya minimal satu tab/instance
  // terbuka (foreground ATAU background), TIDAK terikat sama sekali ke
  // widget/halaman Live Chat sedang dibuka atau tidak (lihat app.js, listener
  // push "live_chat_masuk"). KETERBATASAN PLATFORM (tidak bisa diakali dari
  // kode PWA): kalau app BENAR-BENAR tertutup total (tidak ada tab/instance
  // sama sekali), suara kustom ini TIDAK bisa diputar -- hanya nada default
  // sistem HP yang berbunyi (Web Push API tidak punya opsi "sound" sama
  // sekali, baik iOS maupun Android/Chrome, beda dari aplikasi native).
  let _audioPesanMasuk = null;

  function _audioPesanMasukEl() {
    if (!_audioPesanMasuk) {
      _audioPesanMasuk = new Audio("sounds/live_chat_masuk.mp3");
      _audioPesanMasuk.preload = "auto";
    }
    return _audioPesanMasuk;
  }

  // Kebijakan autoplay browser modern (termasuk Safari iOS) memblokir audio
  // SEBELUM ada interaksi user sama sekali -- "pemanasan" sekali di sini
  // (play+pause instan) melepas kuncinya untuk pemutaran berikutnya yang
  // dipicu non-interaktif (push masuk saat user sedang di menu lain), pola
  // SAMA PERSIS booking_notif.js::_unlockAudio().
  function _unlockAudioPesanMasuk() {
    const el = _audioPesanMasukEl();
    el.play().then(() => { el.pause(); el.currentTime = 0; }).catch(() => {});
  }
  ["pointerdown", "keydown"].forEach((ev) =>
    document.addEventListener(ev, _unlockAudioPesanMasuk, { once: true, passive: true }));

  function mainkanSuaraPesanMasuk() {
    try {
      const el = _audioPesanMasukEl();
      el.currentTime = 0;
      el.play().catch(() => {}); // diam-diam kalau autoplay masih terblokir
    } catch (e) {
      // aset tidak termuat/format tidak didukung -- jangan sampai mengganggu alur push lain
    }
  }

  function _bolehTampil() {
    if (typeof MugenState === "undefined" || !MugenState.isLoggedIn()) return false;
    const user = MugenState.getUser();
    return !!user && (user.role === "admin" || user.role === "staff");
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
    const wrap = MugenUI.el("div", { class: "live-chat-bubble-img-wrap" },
      MugenUI.el("div", { class: "subtitle" }, "Memuat..."));

    const btnDownload = MugenUI.el("button", {
      type: "button", class: "aksi-btn live-chat-img-download-btn",
      "aria-label": "Unduh gambar", title: "Unduh gambar resolusi penuh",
      html: MugenIcons.download,
    });
    btnDownload.addEventListener("click", async () => {
      try {
        const blob = await MugenUI.withButtonLoading(btnDownload, () => MugenApi.fetchBlob(`/api/live-chat/gambar/${p.id}`));
        const url = URL.createObjectURL(blob);
        wrap.innerHTML = "";
        wrap.appendChild(MugenUI.el("img", { src: url, class: "live-chat-bubble-img", alt: "Gambar" }));
      } catch (e) {
        MugenUI.toast("Gagal memuat gambar.", "error");
      }
    });

    try {
      const blob = await MugenApi.fetchBlob(`/api/live-chat/gambar/${p.id}/thumbnail`);
      const url = URL.createObjectURL(blob);
      wrap.innerHTML = "";
      wrap.appendChild(MugenUI.el("img", { src: url, class: "live-chat-bubble-img-thumb", alt: "Pratinjau gambar" }));
    } catch (e) {
      wrap.innerHTML = "";
    }
    wrap.appendChild(btnDownload);
    return wrap;
  }

  async function _bangunBubble(p) {
    const bubble = MugenUI.el("div", {
      class: "live-chat-bubble live-chat-bubble--" + (p.arah === "keluar" ? "keluar" : "masuk"),
    });
    if (p.jenis === "gambar") bubble.appendChild(await _bungkusGambar(p));
    else bubble.appendChild(MugenUI.el("div", { class: "live-chat-bubble-teks" }, p.isi_teks || ""));
    bubble.appendChild(MugenUI.el("div", { class: "live-chat-bubble-waktu" }, _formatWaktu(p.waktu)));
    return bubble;
  }

  // ---- Layar daftar kontak ----

  // Satu kontak lolos filter tab yang sedang aktif -- SAMA PERSIS
  // pages/live_chat.js::_lolosFilter().
  function _lolosFilter(k) {
    if (_filterAktif === "belum_dibaca") return k.belum_dibuka > 0;
    if (_filterAktif === "penting") return !!k.penting;
    return true;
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
    if (_nomorAktif === nomor) _kembaliKeList();
    await _muatKontak();
  }

  function _renderListScreen() {
    if (!_elemList) return;
    // Posisi scroll disimpan & dipulihkan -- daftar ini ikut disegarkan
    // tiap tick polling (lihat _pollTick()), tanpa ini admin yang sedang
    // scroll akan "dilempar" balik ke atas tiap 3 detik.
    const scrollSebelum = _elemList.scrollTop;
    _elemList.innerHTML = "";
    const terfilter = _kontakList.filter(_lolosFilter);
    if (!terfilter.length) {
      _elemList.appendChild(MugenUI.el("div", { class: "subtitle", style: "padding:20px;text-align:center;" },
        _kontakList.length ? "Tidak ada percakapan di kategori ini." : "Belum ada pesan masuk."));
      _elemList.scrollTop = scrollSebelum;
      return;
    }
    for (const k of terfilter) {
      const namaChildren = [k.nama_kontak || k.nomor_wa];
      if (k.penting) namaChildren.push(MugenUI.el("span", { class: "live-chat-penting-dot", title: "Penting" }));
      const btnAksi = MugenUI.el("button", {
        type: "button", class: "aksi-btn live-chat-kontak-aksi", "aria-label": "Aksi", html: MugenIcons.moreVertical,
      });
      btnAksi.addEventListener("click", (e) => {
        e.stopPropagation();
        MugenUI.bukaMenuAksi(btnAksi, [
          { label: k.penting ? "Lepas Tandai Penting" : "Tandai Penting", onClick: () => _tandaiPenting(k.nomor_wa, !k.penting) },
          { label: "Hapus", danger: true, onClick: () => _hapusKontak(k.nomor_wa, k.nama_kontak) },
        ]);
      });
      const item = MugenUI.el("div", {
        class: "live-chat-kontak-item",
        onclick: () => _bukaThread(k.nomor_wa),
      }, [
        MugenUI.el("div", { class: "live-chat-kontak-top" }, [
          MugenUI.el("span", { class: "live-chat-kontak-nama" }, namaChildren),
          MugenUI.el("span", { class: "live-chat-kontak-waktu" }, _formatWaktu(k.waktu_terakhir)),
        ]),
        MugenUI.el("div", { class: "live-chat-kontak-preview" }, k.preview || ""),
        btnAksi,
      ]);
      if (k.belum_dibuka > 0) {
        item.appendChild(MugenUI.el("span", { class: "badge badge-success live-chat-kontak-badge" }, String(k.belum_dibuka)));
      }
      _elemList.appendChild(item);
    }
    _elemList.scrollTop = scrollSebelum;
  }

  function _updateFabBadge(kontakList) {
    if (!_elemFabBadge) return;
    const total = kontakList.reduce((a, k) => a + (k.belum_dibuka || 0), 0);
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
    _updateFabBadge(_kontakList);
    if (_isOpenPanel && _screen === "list") _renderListScreen();
  }

  // ---- Layar thread (satu percakapan) ----

  function _gantiLayar(layar) {
    _screen = layar;
    _elemListWrap.hidden = layar !== "list";
    _elemThreadWrap.hidden = layar !== "thread";
    _elemBtnBack.hidden = layar !== "thread";
    _elemHeaderTitle.textContent = layar === "thread"
      ? (_kontakAktifNama() || _nomorAktif)
      : "Live Chat";
    if (layar === "list" && _tabsCtl) requestAnimationFrame(_tabsCtl.moveIndicator);
  }

  function _kontakAktifNama() {
    const k = _kontakList.find((x) => x.nomor_wa === _nomorAktif);
    return k ? (k.nama_kontak || k.nomor_wa) : null;
  }

  async function _renderThread(pesanList) {
    _elemThread.innerHTML = "";
    for (const p of pesanList) {
      _elemThread.appendChild(await _bangunBubble(p));
    }
    _elemThread.scrollTop = _elemThread.scrollHeight;
    _idPesanTerakhir = pesanList.length ? pesanList[pesanList.length - 1].id : null;
  }

  function _hentikanPolling() {
    if (_pollTimer) { clearInterval(_pollTimer); _pollTimer = null; }
  }

  // Jaring pengaman real-time -- jalan TERUS selagi panel ini terbuka
  // (bukan cuma selagi layar thread terlihat, lihat PERMINTAAN Owner
  // "Sinkronisasi Status Pesan Belum Dibaca": status harus tersinkron
  // real-time walau admin cuma sedang melihat daftar kontak) -- berhenti
  // sendiri begitu panel ditutup/diminimize atau widget hilang dari DOM.
  // BUGFIX PEMAKAIAN BANDWIDTH (laporan Owner, konfirmasi langsung lewat log
  // Render -- GET /api/live-chat/kontak terus terpanggil walau tab TIDAK
  // sedang dilihat): interval diperpanjang 3s -> 6s, DAN _pollTick() skip
  // fetch-nya sendiri (timer tetap hidup) selama document.visibilityState
  // bukan "visible". Pola SAMA PERSIS pages/live_chat.js.
  function _mulaiPolling() {
    _hentikanPolling();
    _pollTimer = setInterval(_pollTick, 6000);
  }

  async function _pollTick() {
    if (!_isOpenPanel || !_dom || !document.body.contains(_dom)) {
      _hentikanPolling();
      return;
    }
    if (document.visibilityState !== "visible") return;
    // Selalu segarkan daftar kontak -- inilah yang membuat status "Belum
    // Dibaca" ikut tersinkron real-time (dibalas via Rivoir/WA asli ATAU
    // dibaca lewat WA asli, lihat live_chat_db.py::tandai_dibaca_wa_asli())
    // tanpa perlu pesan baru sama sekali.
    await _muatKontak();
    if (_screen === "thread" && _nomorAktif) await _pollThreadBaru(_nomorAktif);
  }

  // HANYA menambah pesan BARU (id > _idPesanTerakhir) ke bawah thread yang
  // sedang terbuka, TIDAK render ulang semuanya (gambar yang sudah tampil
  // tidak diunduh ulang tiap tick, posisi scroll tidak lompat kalau tidak
  // ada yang baru).
  async function _pollThreadBaru(nomor) {
    let pesan;
    try {
      pesan = await MugenApi.get(`/api/live-chat/pesan/${encodeURIComponent(nomor)}`);
    } catch (e) {
      return; // diam -- koneksi sempat gagal, dicoba lagi tick berikutnya
    }
    if (_nomorAktif !== nomor) return; // user sudah pindah kontak selagi fetch berjalan
    const baruSaja = pesan.filter((p) => _idPesanTerakhir === null || p.id > _idPesanTerakhir);
    if (!baruSaja.length) return;
    for (const p of baruSaja) {
      _elemThread.appendChild(await _bangunBubble(p));
    }
    _idPesanTerakhir = pesan[pesan.length - 1].id;
    _elemThread.scrollTop = _elemThread.scrollHeight;
  }

  // Dipanggil setelah _kirimBalasan() menyuntik bubble optimis -- supaya
  // _idPesanTerakhir ikut maju ke id ASLI dari server, poll berikutnya
  // TIDAK menyuntik pesan yang sama itu dobel (bubble optimis tidak
  // membawa id sungguhan dari database).
  async function _sinkronIdTerakhir(nomor) {
    try {
      const pesan = await MugenApi.get(`/api/live-chat/pesan/${encodeURIComponent(nomor)}`);
      if (_nomorAktif === nomor && pesan.length) _idPesanTerakhir = pesan[pesan.length - 1].id;
    } catch (e) {
      // diamkan -- poll berikutnya tetap jalan normal
    }
  }

  async function _bukaThread(nomor) {
    _nomorAktif = nomor;
    _gantiLayar("thread");
    _elemThread.innerHTML = "";
    _elemThread.appendChild(MugenUI.el("div", { style: "display:flex;justify-content:center;padding:28px 0;" },
      MugenUI.loadingRing(48).el));
    let pesan;
    try {
      pesan = await MugenApi.get(`/api/live-chat/pesan/${encodeURIComponent(nomor)}`);
    } catch (e) {
      _elemThread.innerHTML = "";
      _elemThread.appendChild(MugenUI.errorState("Gagal memuat percakapan."));
      return;
    }
    if (_nomorAktif !== nomor) return; // user sudah pindah kontak sebelum fetch ini selesai
    await _renderThread(pesan);
    _muatKontak(); // thread ini baru saja ditandai dibuka di backend -- segarkan badge unread
  }

  async function _kirimBalasan() {
    if (!_nomorAktif) return;
    const teks = _elemInputBalas.value.trim();
    if (!teks) return;
    try {
      await MugenUI.withButtonLoading(_elemBtnKirim, () =>
        MugenApi.post(`/api/live-chat/kirim/${encodeURIComponent(_nomorAktif)}`, { pesan: teks }));
      _elemInputBalas.value = "";
      _elemThread.appendChild(await _bangunBubble({
        arah: "keluar", jenis: "teks", isi_teks: teks, waktu: new Date().toISOString(),
      }));
      _elemThread.scrollTop = _elemThread.scrollHeight;
      _sinkronIdTerakhir(_nomorAktif);
    } catch (e) {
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
    _mulaiPolling();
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
    _hentikanPolling();
  }

  function _togglePanel() {
    if (_isOpenPanel) _tutupPanel();
    else _bukaPanel();
  }

  // ---- Bangun DOM (sekali, lihat docstring modul) ----

  function _bangunDomSekali() {
    if (_dom) return;

    const fab = MugenUI.el("button", { class: "rfc-fab", type: "button", "aria-label": "Buka Live Chat", html: MugenIcons.whatsapp });
    _elemFabBadge = MugenUI.el("span", { class: "rfc-fab-badge", style: "display:none;" });
    fab.appendChild(_elemFabBadge);
    fab.addEventListener("click", _togglePanel);

    _elemBtnBack = MugenUI.el("button", { class: "rfc-icon-btn", type: "button", "aria-label": "Kembali", html: MugenIcons.arrowLeft, hidden: true });
    _elemBtnBack.addEventListener("click", _kembaliKeList);
    _elemHeaderTitle = MugenUI.el("div", { class: "rfc-header-title" }, "Live Chat");
    const btnMinimize = MugenUI.el("button", { class: "rfc-icon-btn rfc-only-desktop", type: "button", "aria-label": "Minimize", html: MugenIcons.minimize });
    btnMinimize.addEventListener("click", _tutupPanel);
    const btnClose = MugenUI.el("button", { class: "rfc-icon-btn", type: "button", "aria-label": "Tutup", html: MugenIcons.close });
    btnClose.addEventListener("click", _tutupPanel);
    const header = MugenUI.el("div", { class: "rfc-header" }, [
      _elemBtnBack, _elemHeaderTitle,
      MugenUI.el("div", { class: "rfc-header-actions" }, [btnMinimize, btnClose]),
    ]);

    // FITUR BARU Border Penanda Kategori Chat (PERMINTAAN Owner, SAMA
    // PERSIS pages/live_chat.js): tab "Semua"/"Belum Dibaca"/"Penting" di
    // atas daftar kontak -- filter MURNI client-side (_lolosFilter()).
    _tabsCtl = MugenUI.tabs(
      [{ key: "semua", label: "Semua" }, { key: "belum_dibaca", label: "Belum Dibaca" }, { key: "penting", label: "Penting" }],
      { initial: _filterAktif, onChange: (key) => { _filterAktif = key; _renderListScreen(); } },
    );
    _tabsCtl.bar.classList.add("live-chat-tabs-bar");
    _elemList = MugenUI.el("div", { class: "rfc-list" });
    _elemListWrap = MugenUI.el("div", { class: "rfc-list-wrap" }, [_tabsCtl.bar, _elemList]);

    _elemThread = MugenUI.el("div", { class: "live-chat-thread rfc-thread" });
    _elemInputBalas = MugenUI.el("textarea", { rows: "1", placeholder: "Tulis balasan...",
      onkeydown: (e) => {
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); _kirimBalasan(); }
      },
    });
    _elemBtnKirim = MugenUI.el("button", { class: "btn-primary rfc-send-btn", type: "button", "aria-label": "Kirim", html: MugenIcons.send });
    _elemBtnKirim.addEventListener("click", () => _kirimBalasan());
    const formBalas = MugenUI.el("div", { class: "rfc-input-bar" }, [_elemInputBalas, _elemBtnKirim]);
    _elemThreadWrap = MugenUI.el("div", { class: "rfc-thread-wrap", hidden: true }, [_elemThread, formBalas]);

    _elemPanel = MugenUI.el("div", { class: "rfc-panel", hidden: true }, [
      header,
      MugenUI.el("div", { class: "rfc-body" }, [_elemListWrap, _elemThreadWrap]),
    ]);

    _dom = MugenUI.el("div", { class: "rfc-root" }, [fab, _elemPanel]);
    document.body.appendChild(_dom);
  }

  // ---- API publik ----

  // Dipanggil app.js sekali saat boot, router.js tiap pindah menu (via
  // refreshBadge langsung, lihat di bawah), dan visibilitychange --
  // kelayakan tampil (login+role+izin) dicek ULANG setiap panggilan, lihat
  // docstring modul di atas.
  async function refreshBadge() {
    if (!_bolehTampil()) {
      if (_dom) _dom.style.display = "none";
      if (_isOpenPanel) _tutupPanel();
      return;
    }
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
    _muatKontak();
  }

  function init() {
    refreshBadge();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") refreshBadge();
    });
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
    _bukaPanel();
  }

  // Dipanggil app.js saat push "live_chat_masuk" diterima -- TANPA SYARAT
  // hash yang sedang terbuka (BEDA dari PageLiveChat.suntikPesanMasuk() yang
  // lama, itu hanya reaktif kalau #/live-chat sedang terbuka -- widget ini
  // justru POIN UTAMANYA tetap reaktif app-wide, menu apa pun yang sedang
  // dibuka user).
  function suntikPesanMasuk(data) {
    if (!data || !_bolehTampil()) return;
    if (_isOpenPanel && _screen === "thread" && data.nomor_wa === _nomorAktif) {
      _bukaThread(_nomorAktif);
    } else {
      _muatKontak();
    }
  }

  return { init, refreshBadge, suntikPesanMasuk, bukaKontak, mainkanSuaraPesanMasuk };
})();

// PERBAIKAN PERFORMA: modul ini dimuat NON-lazy lewat <script> biasa di
// index.html (pola SAMA PERSIS booking_notif.js/izin_notif.js) -- HARUS
// aktif app-wide sejak boot, bukan cuma saat menu Live Chat dibuka, jadi
// TIDAK memenuhi syarat untuk page_loader.js (lazy-load per-menu).
window.MugenLiveChatWidget = MugenLiveChatWidget;
