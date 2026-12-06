// pages/live_chat.js — FITUR BARU Live Chat: Inbox WhatsApp customer
// terintegrasi, dua arah (lihat docstring backend live_chat_db.py untuk
// arsitektur lengkap -- PERMINTAAN Owner: HANYA lewat koneksi WhatsApp Web
// sendiri/Baileys, jalur webhook Fonnte sudah dihapus total).
//
// Layout: 2 kolom -- daftar kontak (kiri, dengan tab kategori Semua/Belum
// Dibaca/Penting + menu aksi "⋮" per baris) + thread chat kontak yang sedang
// dibuka (kanan). Kartu "Hubungkan WhatsApp" (status/QR Baileys) yang
// SEBELUMNYA ada di atas halaman ini sudah DIPINDAH ke menu WhatsApp (lihat
// catatan di dekat render() di bawah). Retensi otomatis SEKARANG bulanan,
// tanggal 10 setiap bulan, cutoff seragam seperti data_purge_db.py (lihat
// live_chat_db.py::hapus_kedaluwarsa()) -- TIDAK lagi dihitung sejak thread
// dibuka di Rivoir.
//
// REVISI (Persistent Floating Live Chat, PERMINTAAN Owner): halaman penuh
// ini TETAP ada (berguna untuk triase banyak percakapan sekaligus di layar
// lebar) -- percakapan yang SAMA juga tersedia lewat widget mengambang di
// SEMUA halaman (lihat live_chat_widget.js), dua-duanya memakai endpoint
// backend yang SAMA, state/cache TIDAK dibagi di antara keduanya (tiap
// buka salah satunya fetch sendiri -- konsekuensinya ringan, data percakapan
// bukan sesuatu yang mahal untuk di-fetch ulang).

const PageLiveChat = (() => {
  let _kontakList = [];
  let _nomorAktif = null;
  let _elemKontakList = null;
  let _elemThread = null;
  let _elemInputBalas = null;
  // FITUR BARU (PERMINTAAN Owner): filter tab "Semua"/"Belum Dibaca"/
  // "Penting" -- MURNI client-side (daftar kontak sudah lengkap di memori
  // lewat _muatKontak(), filter ulang di sini TIDAK perlu fetch lagi).
  let _filterAktif = "semua";
  // FITUR BARU Real-Time Update Live Chat (PERMINTAAN Owner: pesan masuk
  // MAUPUN balasan dari WhatsApp asli toko harus langsung muncul di thread
  // yang sedang terbuka, TANPA pindah halaman/refresh/minimize). Push
  // ("live_chat_masuk", lihat suntikPesanMasuk() di bawah) sudah menyuntik
  // INSTAN begitu diterima -- polling ringan ini SEKADAR jaring pengaman,
  // karena pengiriman Web Push TIDAK selalu instan/terjamin di semua
  // perangkat (throttle baterai, dsb). HANYA aktif selagi ADA thread
  // terbuka (bukan app-wide) -- berhenti sendiri begitu halaman ini
  // ditinggalkan (dicek tiap tick, pola SAMA PERSIS listener
  // visibilitychange di bawah) atau thread ditutup.
  let _pollTimer = null;
  let _idPesanTerakhir = null;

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

  async function _muatKontak() {
    _kontakList = await MugenApi.get("/api/live-chat/kontak");
    _renderKontakList();
  }

  // FITUR BARU Menu Aksi per percakapan (PERMINTAAN Owner): "Tandai
  // Penting" (toggle, tersimpan di backend -- lihat live_chat_db.py::
  // set_penting()) dan "Hapus" (permanen, konfirmasi dulu). Dipanggil
  // tombol "⋮" (MugenUI.bukaMenuAksi(), pola SAMA PERSIS pages/produk.js).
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
    if (_nomorAktif === nomor) {
      _nomorAktif = null;
      _elemThread.innerHTML = "";
      _elemThread.appendChild(MugenUI.el("div", { class: "subtitle", style: "padding:32px;text-align:center;" }, "Pilih kontak di sebelah kiri."));
    }
    await _muatKontak();
  }

  // Satu kontak lolos filter tab yang sedang aktif -- lihat docstring
  // belum_dibuka di live_chat_db.py::list_kontak() (sudah mencerminkan
  // "belum dibalas lewat WhatsApp asli", BUKAN lagi "belum dibuka di
  // Rivoir").
  function _lolosFilter(k) {
    if (_filterAktif === "belum_dibaca") return k.belum_dibuka > 0;
    if (_filterAktif === "penting") return !!k.penting;
    return true;
  }

  function _renderKontakList() {
    // Posisi scroll disimpan & dipulihkan -- sejak daftar ini ikut
    // disegarkan tiap tick polling (lihat _pollTick()), tanpa ini admin
    // yang sedang scroll ke bawah daftar panjang akan "dilempar" balik ke
    // atas tiap 3 detik.
    const scrollSebelum = _elemKontakList.scrollTop;
    _elemKontakList.innerHTML = "";
    const terfilter = _kontakList.filter(_lolosFilter);
    if (!terfilter.length) {
      _elemKontakList.appendChild(MugenUI.el("div", { class: "subtitle", style: "padding:16px;" },
        _kontakList.length ? "Tidak ada percakapan di kategori ini." : "Belum ada pesan masuk."));
      _elemKontakList.scrollTop = scrollSebelum;
      return;
    }
    for (const k of terfilter) {
      const aktif = k.nomor_wa === _nomorAktif;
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
        class: "live-chat-kontak-item" + (aktif ? " active" : ""),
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
      _elemKontakList.appendChild(item);
    }
    _elemKontakList.scrollTop = scrollSebelum;
  }

  // FITUR BARU Dukungan Gambar Masuk -- Lazy-Load Download (PERMINTAAN
  // Owner): JANGAN auto-tampilkan gambar resolusi penuh begitu pesan
  // masuk -- tampilkan thumbnail kecil (dibuat server, lihat live_chat_db.py
  // ::_buat_thumbnail_gambar()) dengan ikon download di tengahnya. Gambar
  // PENUH (endpoint lama, TIDAK diubah) baru diunduh saat ikon itu diklik
  // -- SEBELUM diklik, TIDAK ADA permintaan jaringan untuk gambar penuh
  // sama sekali. Klik mengganti thumbnail DI TEMPAT YANG SAMA (bukan
  // lightbox/modal baru, sesuai jawaban Owner).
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
      // Thumbnail tidak ada -- gambar lama dari sebelum fitur ini, atau
      // gagal dibuat saat masuk (lihat _buat_thumbnail_gambar()). Fallback
      // aman: kotak placeholder polos, tombol download tetap berfungsi.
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

  // Jaring pengaman real-time -- jalan TERUS selagi halaman Live Chat ini
  // terbuka (bukan cuma saat ada thread aktif, lihat PERMINTAAN Owner
  // "Sinkronisasi Status Pesan Belum Dibaca": status harus tersinkron
  // real-time walau admin cuma sedang melihat daftar kontak, belum tentu
  // membuka thread mana pun) -- berhenti sendiri begitu halaman ditinggalkan
  // (dicek tiap tick, pola SAMA PERSIS listener visibilitychange di bawah).
  // BUGFIX PEMAKAIAN BANDWIDTH (laporan Owner, konfirmasi langsung lewat log
  // Render -- GET /api/live-chat/kontak terus terpanggil walau tab TIDAK
  // sedang dilihat, mis. tertinggal terbuka di tab/monitor lain): interval
  // diperpanjang 3s -> 6s, DAN _pollTick() sekarang skip fetch-nya sendiri
  // (BUKAN berhenti total -- timer tetap hidup) selama
  // document.visibilityState bukan "visible". Begitu tab dilihat lagi,
  // listener visibilitychange di bawah SUDAH ADA dan langsung memicu
  // _muatKontak() -- jadi tidak ada delay tambahan yang terasa, cuma tidak
  // lagi boros saat memang tidak dilihat sama sekali.
  function _mulaiPolling() {
    _hentikanPolling();
    _pollTimer = setInterval(_pollTick, 6000);
  }

  async function _pollTick() {
    if (!_elemKontakList || !document.body.contains(_elemKontakList)) {
      _hentikanPolling();
      return;
    }
    if (document.visibilityState !== "visible") return;
    // Selalu segarkan daftar kontak -- inilah yang membuat status "Belum
    // Dibaca" ikut tersinkron real-time (dibalas via Rivoir/WA asli ATAU
    // dibaca lewat WA asli, lihat live_chat_db.py::tandai_dibaca_wa_asli())
    // tanpa perlu pesan baru sama sekali.
    await _muatKontak();
    if (_nomorAktif) await _pollThreadBaru(_nomorAktif);
  }

  // HANYA menambah pesan BARU (id > _idPesanTerakhir) ke bawah thread yang
  // sedang terbuka, TIDAK render ulang semuanya (supaya gambar yang sudah
  // tampil tidak diunduh ulang tiap tick & posisi scroll tidak lompat kalau
  // tidak ada yang baru).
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
      // diamkan -- poll berikutnya tetap jalan normal, paling buruk satu
      // pesan ini sempat dobel sekali lalu benar lagi di tick sesudahnya
    }
  }

  async function _bukaThread(nomor) {
    _nomorAktif = nomor;
    _renderKontakList();
    _elemThread.innerHTML = "";
    _elemThread.appendChild(MugenUI.el("div", { style: "display:flex;justify-content:center;padding:32px 0;" },
      MugenUI.loadingRing(56).el));
    const pesan = await MugenApi.get(`/api/live-chat/pesan/${encodeURIComponent(nomor)}`);
    if (_nomorAktif !== nomor) return; // user sudah pindah ke kontak lain sebelum fetch ini selesai
    await _renderThread(pesan);
    _muatKontak(); // thread ini baru saja ditandai dibuka di backend -- segarkan badge unread
  }

  async function _kirimBalasan(btnKirim) {
    if (!_nomorAktif) return;
    const teks = _elemInputBalas.value.trim();
    if (!teks) return;
    try {
      await MugenUI.withButtonLoading(btnKirim, () =>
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

  // Dipanggil app.js saat push "live_chat_masuk" diterima SEMENTARA halaman
  // ini sedang terbuka (lihat catatan panjang pola sama di app.js dekat
  // "pos_draft_berubah") -- kalau thread kontak ini SEDANG dibuka, muat
  // ulang thread itu (sekaligus memicu tandai_dibuka() backend supaya
  // retensi tetap berjalan untuk pesan yang baru masuk ini); kalau tidak,
  // cukup segarkan daftar kontak (preview+badge unread).
  function suntikPesanMasuk(data) {
    if (!data || !_elemKontakList) return;
    if (_nomorAktif && data.nomor_wa === _nomorAktif) {
      _bukaThread(_nomorAktif);
    } else {
      _muatKontak();
    }
  }

  // REVISI (PERMINTAAN Owner, Persistent Floating Live Chat): kartu
  // "Hubungkan WhatsApp" (status/QR Baileys) DIPINDAH ke menu WhatsApp
  // (pages/whatsapp.js::renderHubungkanLiveChat(), tab "Hubungkan Live
  // Chat") -- kredensial sensitif ditempatkan terpisah dari percakapan
  // sehari-hari. Halaman ini sekarang murni Inbox (daftar kontak + thread);
  // percakapan yang sama juga tersedia lewat widget mengambang di semua
  // halaman (lihat live_chat_widget.js) -- keduanya memakai endpoint
  // backend yang SAMA, tidak ada API baru.
  async function render(root) {
    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Live Chat", MugenIcons.liveChat));

    const layout = MugenUI.el("div", { class: "card live-chat-layout" });
    const kiriCol = MugenUI.el("div", { class: "live-chat-kiri" });
    // FITUR BARU Border Penanda Kategori Chat (PERMINTAAN Owner): tab
    // "Semua"/"Belum Dibaca"/"Penting" di atas daftar kontak -- filter
    // MURNI client-side (lihat _lolosFilter()), tidak fetch ulang.
    _filterAktif = "semua";
    const tabsCtl = MugenUI.tabs(
      [{ key: "semua", label: "Semua" }, { key: "belum_dibaca", label: "Belum Dibaca" }, { key: "penting", label: "Penting" }],
      { initial: _filterAktif, onChange: (key) => { _filterAktif = key; _renderKontakList(); } },
    );
    tabsCtl.bar.classList.add("live-chat-tabs-bar");
    kiriCol.appendChild(tabsCtl.bar);
    _elemKontakList = MugenUI.el("div", { class: "live-chat-kontak-list" });
    kiriCol.appendChild(_elemKontakList);
    const kananCol = MugenUI.el("div", { class: "live-chat-kanan" });
    _elemThread = MugenUI.el("div", { class: "live-chat-thread" },
      MugenUI.el("div", { class: "subtitle", style: "padding:32px;text-align:center;" }, "Pilih kontak di sebelah kiri."));
    _elemInputBalas = MugenUI.el("textarea", { rows: "2", placeholder: "Tulis balasan..." });
    const btnKirim = MugenUI.el("button", { class: "btn-primary" }, "Kirim");
    btnKirim.addEventListener("click", () => _kirimBalasan(btnKirim));
    const formBalas = MugenUI.el("div", { class: "live-chat-form-balas" }, [_elemInputBalas, btnKirim]);
    kananCol.appendChild(_elemThread);
    kananCol.appendChild(formBalas);
    layout.appendChild(kiriCol);
    layout.appendChild(kananCol);
    root.appendChild(layout);
    requestAnimationFrame(tabsCtl.moveIndicator);

    _nomorAktif = null;
    await _muatKontak();
    _mulaiPolling();
  }

  // BUGFIX (laporan Owner: pesan baru tidak langsung muncul walau halaman
  // Live Chat SUDAH terbuka -- harus pindah menu dulu baru kelihatan):
  // dipastikan perangkat Owner PWA iOS ("Add to Home Screen") -- iOS
  // SECARA AGRESIF membekukan JavaScript halaman begitu PWA tidak di
  // depan mata (layar terkunci/app dipindah ke background). Push
  // notifikasinya SENDIRI terkirim normal (dipastikan lewat log server --
  // tidak ada error), tapi listener "message" di app.js (yang biasanya
  // menyuntik pesan baru lewat suntikPesanMasuk()) tidak sempat berjalan
  // karena halamannya sedang "dibekukan" saat itu. SATU listener
  // document-level ini didaftarkan SEKALI untuk sisa umur SPA (bukan tiap
  // render() -- supaya tidak menumpuk listener kalau Owner bolak-balik ke
  // menu ini), menyegarkan diam-diam begitu halaman terlihat lagi (dicek
  // _elemKontakList masih di DOM -- no-op kalau bukan Live Chat yang lagi
  // aktif) -- Owner TIDAK perlu pindah menu lagi, cukup membuka kembali
  // layar HP/PWA-nya.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (!_elemKontakList || !document.body.contains(_elemKontakList)) return;
    _muatKontak();
    if (_nomorAktif) _bukaThread(_nomorAktif);
  });

  return { render, suntikPesanMasuk };
})();
window.PageLiveChat = PageLiveChat;
