// pages/whatsapp.js — Notifikasi WhatsApp Otomatis
// =============================================================================
// REVISI (feedback Owner): SEBELUMNYA tab "WhatsApp" di dalam Setting --
// dipindah jadi menu utama sidebar sendiri (lihat nav.js/router.js), supaya
// lebih mudah ditemukan. Isi & perilaku PERSIS SAMA (KHUSUS Owner, backend
// require_admin -- token Fonnte adalah kredensial pihak ketiga milik TOKO
// ini sendiri, tidak didelegasikan ke staff lewat Hak Akses Admin, sama
// seperti dulu di dalam Setting), murni dipindah lokasinya.
//
// FITUR Reminder Absensi via WhatsApp: tab KEDUA ditambahkan di sini
// ("Reminder Absensi"), TERPISAH dari tab "Notifikasi Booking" yang sudah
// ada (permintaan Owner eksplisit -- dua hal berbeda sama sekali: satu
// untuk customer, satu untuk barber). Masing-masing tab menggerbang fitur
// paketnya SENDIRI-SENDIRI (whatsapp_reminder vs absensi) -- BUKAN satu
// gerbang untuk seluruh halaman seperti sebelumnya, supaya tenant yang
// cuma punya salah satu fitur tetap bisa memakai tab yang relevan.

const PageWhatsapp = (() => {
  // PERMINTAAN OWNER: pola SAMA seperti produk.js/pengaturan lain -- simpan
  // hasil fetch TERAKHIR (setting per tab) di LUAR render() supaya
  // bertahan lintas navigasi menu. Kalau WhatsApp dibuka lagi (bukan ganti
  // tab manual) TANPA ada simpan apa pun sejak terakhir kali TAB itu
  // berhasil dimuat (lihat state.js::halamanPerluRefresh("whatsapp")),
  // tampilkan ulang setting ini TANPA fetch. Tidak ada log/riwayat kirim
  // real-time di halaman ini -- murni form setting, aman untuk cache.
  let _cacheTerakhir = {}; // { [bagian]: { userId, data } }

  function _ambilDariCache(bagian, userId) {
    const c = _cacheTerakhir[bagian];
    if (!c || c.userId !== userId) return null;
    return c.data;
  }

  function _simpanKeCache(bagian, userId, data) {
    _cacheTerakhir[bagian] = { userId, data };
  }

  // Salin teks ke clipboard (dengan cadangan untuk konteks tanpa Clipboard API).
  async function _salinTeks(teks) {
    try {
      await navigator.clipboard.writeText(teks);
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = teks;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } finally { ta.remove(); }
    }
  }

  const IKON_JENIS_PESAN = {
    reminder_qris: () => MugenIcons.qris,
    reminder_gateway: () => MugenIcons.kartuBayar,
    konfirmasi_pembayaran: () => MugenIcons.checkCircle,
    pembatalan: () => MugenIcons.xCircle,
    booking_luar_jam_operasional: () => MugenIcons.clock,
  };

  // RESTYLE (PERMINTAAN Owner, tampilan): dua kolom -- kiri: Provider
  // Pengiriman (kartu pilihan Fonnte/Baileys + token), Tes Kirim Pesan, Daftar
  // Placeholder; kanan: Isi Pesan Notifikasi Booking (satu baris per jenis
  // pesan, "Edit Pesan" membuka editor, "Kembalikan Bawaan" langsung
  // menyimpan kalimat bawaan). Endpoint & payload TIDAK berubah.
  async function renderNotifikasiBooking(body, opts = {}) {
    body.innerHTML = ""; // aman dipanggil ulang (mis. setelah Simpan) tanpa menggandakan kartu
    const grid = MugenUI.el("div", { class: "wa-grid" });
    body.appendChild(grid);
    const kiri = MugenUI.el("div", { class: "wa-kolom" });
    const kanan = MugenUI.el("div", { class: "wa-kolom" });
    grid.appendChild(kiri);
    grid.appendChild(kanan);

    // REVISI Work #2 (Superadmin Package Permission Tree): kode fitur
    // "whatsapp_reminder" tersendiri DIHAPUS -- gate paket SEKARANG murni
    // di backend (izin_whatsapp_notifikasi_booking, lewat require_permission()),
    // BUKAN lagi dicek/ditampilkan sebagai kartu upgrade terpisah di sini.
    let s;
    const cached = opts.bisaDariCache && !MugenState.halamanPerluRefresh("whatsapp")
      ? _ambilDariCache("notifikasi_booking", MugenState.getUser().id)
      : null;
    if (cached) {
      s = cached;
    } else {
      try {
        s = await MugenApi.get("/api/pengaturan/whatsapp");
        _simpanKeCache("notifikasi_booking", MugenState.getUser().id, s);
        MugenState.tandaiHalamanBersih("whatsapp");
      } catch (e) {
        kiri.appendChild(MugenUI.el("div", { class: "card" }, MugenUI.errorState(e.message)));
        return;
      }
    }
    const pesanError = (e) => (e.detail && e.detail.detail ? e.detail.detail : e.message);
    const kepala = (ikon, judul, sub, kanan2) => MugenUI.el("div", { class: "wa-kepala" }, [
      MugenUI.el("span", { class: "lk-ikon", html: ikon }),
      MugenUI.el("div", { class: "wa-kepala-teks" }, [MugenUI.el("h3", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
      ...(kanan2 ? [kanan2] : []),
    ]);

    // ================= Kartu Provider Pengiriman =================
    // FITUR BARU Provider Alternatif Baileys (PERMINTAAN Owner): pilih
    // provider pengiriman -- "fonnte" (API pihak ketiga, default) atau
    // "baileys" (WhatsApp Web toko sendiri, SESI SAMA dengan tab "Hubungkan
    // Live Chat" -- tidak ada QR/connect terpisah di sini). Field Token API
    // TETAP tampil apa pun provider yang dipilih -- dia dobel fungsi sebagai
    // token cadangan (fallback) kalau Baileys dipilih tapi sesinya belum
    // tersambung/pengiriman gagal.
    const providerCard = MugenUI.el("div", { class: "card wa-kartu" });
    kiri.appendChild(providerCard);
    providerCard.appendChild(kepala(MugenIcons.basisData, "Provider Pengiriman",
      "Pilih provider untuk mengirim notifikasi booking ke customer.",
      MugenUI.el("span", { class: "wa-pil " + (s.aktif ? "wa-pil--hijau" : "wa-pil--abu") }, s.aktif ? "Aktif" : "Belum Diaktifkan")));

    const namaRadio = "wa_provider_" + Date.now();
    const attrsFonnte = { type: "radio", name: namaRadio, value: "fonnte" };
    const attrsBaileys = { type: "radio", name: namaRadio, value: "baileys" };
    if (s.provider !== "baileys") attrsFonnte.checked = true;
    else attrsBaileys.checked = true;
    const radioFonnte = MugenUI.el("input", attrsFonnte);
    const radioBaileys = MugenUI.el("input", attrsBaileys);
    const stBaileys = s.baileys_status || {};
    const baileysTerhubung = stBaileys.status === "tersambung";

    const opsiFonnte = MugenUI.el("label", { class: "wa-opsi" }, [
      radioFonnte, MugenUI.el("span", { class: "wa-radio-titik" }),
      MugenUI.el("span", { class: "wa-opsi-ikon", html: MugenIcons.basisData }),
      MugenUI.el("span", { class: "wa-opsi-teks" }, [
        MugenUI.el("span", { class: "wa-opsi-nama" }, "Fonnte"),
        MugenUI.el("span", { class: "wa-opsi-desk" }, "Kirim pesan melalui API Fonnte (pihak ketiga)."),
      ]),
    ]);
    const opsiBaileys = MugenUI.el("label", { class: "wa-opsi" }, [
      radioBaileys, MugenUI.el("span", { class: "wa-radio-titik" }),
      MugenUI.el("span", { class: "wa-opsi-ikon", html: MugenIcons.whatsapp }),
      MugenUI.el("span", { class: "wa-opsi-teks" }, [
        MugenUI.el("span", { class: "wa-opsi-nama" }, [
          "Baileys",
          MugenUI.el("span", { class: "wa-pil " + (baileysTerhubung ? "wa-pil--hijau" : "wa-pil--abu") }, baileysTerhubung ? "Terhubung" : "Belum terhubung"),
        ]),
        MugenUI.el("span", { class: "wa-opsi-desk" }, "Kirim pesan melalui sesi WhatsApp toko (Live Chat)."),
      ]),
    ]);
    const tandaiPilihan = () => {
      opsiFonnte.classList.toggle("wa-opsi--aktif", radioFonnte.checked);
      opsiBaileys.classList.toggle("wa-opsi--aktif", radioBaileys.checked);
    };
    providerCard.appendChild(MugenUI.el("div", { class: "wa-opsi-grup" }, [opsiFonnte, opsiBaileys]));

    const baileysInfo = MugenUI.el("div", { class: "subtitle wa-info" });
    function _segarkanBaileysInfo() {
      tandaiPilihan();
      if (!radioBaileys.checked) { baileysInfo.style.display = "none"; return; }
      baileysInfo.style.display = "";
      baileysInfo.textContent = baileysTerhubung
        ? `Tersambung sebagai ${stBaileys.nomor_tersambung || "-"}. Token Fonnte di bawah (kalau diisi) tetap dipakai otomatis sebagai cadangan kalau pengiriman Baileys gagal.`
        : "Belum terhubung -- buka tab \"Hubungkan Live Chat\" untuk menyambungkan WhatsApp toko lewat scan QR. Selama belum tersambung, pesan dikirim lewat Fonnte (kalau token di bawah diisi).";
    }
    _segarkanBaileysInfo();
    radioFonnte.addEventListener("change", _segarkanBaileysInfo);
    radioBaileys.addEventListener("change", _segarkanBaileysInfo);
    providerCard.appendChild(baileysInfo);

    const inputToken = MugenUI.el("input", { type: "password", value: s.fonnte_token || "", autocomplete: "off",
      placeholder: "Tempel token dari dashboard Fonnte Anda" });
    const btnMata = MugenUI.el("button", { type: "button", class: "wa-mata", "aria-label": "Tampilkan token", html: MugenIcons.mata });
    btnMata.addEventListener("click", () => {
      const tampil = inputToken.type === "password";
      inputToken.type = tampil ? "text" : "password";
      btnMata.innerHTML = tampil ? MugenIcons.mataCoret : MugenIcons.mata;
      btnMata.setAttribute("aria-label", tampil ? "Sembunyikan token" : "Tampilkan token");
    });
    providerCard.appendChild(MugenUI.el("div", { class: "wa-garis" }));
    providerCard.appendChild(MugenUI.el("label", { class: "bm-label" }, "Token API Fonnte"));
    providerCard.appendChild(MugenUI.el("div", { class: "wa-token" }, [inputToken, btnMata]));
    providerCard.appendChild(MugenUI.el("div", { class: "wa-catatan" },
      "Token digunakan jika memilih provider Fonnte, atau sebagai cadangan kalau pengiriman Baileys gagal."));

    const errorBox = MugenUI.el("div", { class: "login-error" });
    const btnSimpan = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan wa-btn" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), MugenUI.el("span", {}, "Simpan Token")]);
    providerCard.appendChild(errorBox);
    providerCard.appendChild(MugenUI.el("div", { class: "wa-aksi" }, btnSimpan));

    btnSimpan.addEventListener("click", async () => {
      errorBox.textContent = "";
      try {
        await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put("/api/pengaturan/whatsapp", {
          provider: radioBaileys.checked ? "baileys" : "fonnte",
          fonnte_token: inputToken.value.trim(),
        }));
        MugenUI.toast("Token WhatsApp disimpan.", "success");
        renderNotifikasiBooking(body);
        // Pengaturan WhatsApp murni config notifikasi keluar, TIDAK PERNAH
        // dibaca Rekap -- bersihkan lagi di sini supaya Rekap tidak reload
        // penuh tanpa alasan (bugfix sama seperti Pengeluaran di rekap.js).
        MugenState.tandaiHalamanBersih("rekap");
        MugenState.tandaiHalamanBersih("rekap_transaksi");
      } catch (e) {
        errorBox.textContent = pesanError(e);
      }
    });

    // ================= Kartu Tes Kirim Pesan =================
    const tesCard = MugenUI.el("div", { class: "card wa-kartu" });
    kiri.appendChild(tesCard);
    tesCard.appendChild(kepala(MugenIcons.send, "Tes Kirim Pesan",
      "Kirim pesan uji untuk memastikan provider berfungsi dengan baik."));
    const inputNomorTes = MugenUI.el("input", { type: "text", placeholder: "Contoh: 081234567890" });
    const btnTes = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan wa-btn" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.send }), MugenUI.el("span", {}, "Kirim Pesan Tes")]);
    tesCard.appendChild(MugenUI.el("label", { class: "bm-label" }, ["Nomor WhatsApp", MugenUI.el("span", { class: "bm-wajib" }, " *")]));
    tesCard.appendChild(MugenUI.el("div", { class: "wa-tes-baris" }, [MugenUI.selectIcon(MugenIcons.whatsapp, inputNomorTes), btnTes]));
    const hasilTes = MugenUI.el("div", { class: "wa-hasil", style: "display:none;" });
    tesCard.appendChild(hasilTes);
    function tampilHasilTes(ok, judul, rincian) {
      const waktu = new Date().toLocaleString("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta" });
      hasilTes.className = "wa-hasil " + (ok ? "wa-hasil--ok" : "wa-hasil--gagal");
      hasilTes.style.display = "";
      hasilTes.innerHTML = "";
      hasilTes.appendChild(MugenUI.el("span", { class: "wa-hasil-ikon", html: ok ? MugenIcons.checkCircle : MugenIcons.xCircle }));
      hasilTes.appendChild(MugenUI.el("div", { class: "wa-hasil-teks" }, [
        MugenUI.el("div", { class: "wa-hasil-judul" }, judul), MugenUI.el("div", {}, rincian)]));
      hasilTes.appendChild(MugenUI.el("span", { class: "wa-hasil-waktu" }, waktu));
    }
    btnTes.addEventListener("click", async () => {
      hasilTes.style.display = "none";
      const nomor = inputNomorTes.value.trim();
      if (!nomor) { tampilHasilTes(false, "Nomor belum diisi", "Isi nomor tujuan dulu."); return; }
      try {
        await MugenUI.withButtonLoading(btnTes, () => MugenApi.post("/api/pengaturan/whatsapp/tes", { nomor_tujuan: nomor }));
        tampilHasilTes(true, "Tes berhasil dikirim!", `Pesan telah terkirim ke ${nomor} melalui ${s.provider === "baileys" ? "Baileys" : "Fonnte"} (provider yang tersimpan).`);
        MugenState.tandaiHalamanBersih("rekap");
        MugenState.tandaiHalamanBersih("rekap_transaksi");
      } catch (e) {
        tampilHasilTes(false, "Tes gagal dikirim", pesanError(e));
      }
    });

    // ================= Kartu Daftar Placeholder =================
    const phCard = MugenUI.el("div", { class: "card wa-kartu" });
    kiri.appendChild(phCard);
    const btnSalinSemua = MugenUI.el("button", { type: "button", class: "br-btn-garis wa-btn-kecil" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.salin }), "Salin Semua"]);
    btnSalinSemua.addEventListener("click", async () => {
      await _salinTeks(s.placeholder_info.map((p) => p.placeholder).join(" "));
      MugenUI.toast("Semua placeholder disalin.", "success", { force: true });
    });
    phCard.appendChild(kepala(MugenIcons.kurungKurawal, "Daftar Placeholder", "Gunakan placeholder berikut pada isi pesan.", btnSalinSemua));
    const chips = MugenUI.el("div", { class: "wa-chips" });
    for (const p of s.placeholder_info) {
      const chip = MugenUI.el("button", { type: "button", class: "wa-chip", title: `${p.keterangan} -- klik untuk menyalin` }, p.placeholder);
      chip.addEventListener("click", async () => {
        await _salinTeks(p.placeholder);
        MugenUI.toast(`${p.placeholder} disalin.`, "success", { force: true });
      });
      chips.appendChild(chip);
    }
    phCard.appendChild(chips);
    // Keterangan tiap placeholder (otomatis diisi sistem) -- bisa dibuka/tutup.
    const daftarKet = MugenUI.el("ul", { class: "wa-ket", style: "display:none;" },
      s.placeholder_info.map((p) => MugenUI.el("li", {}, [MugenUI.el("b", {}, p.placeholder), ` -- ${p.keterangan}`])));
    const btnKet = MugenUI.el("button", { type: "button", class: "wa-tautan" }, "Lihat keterangan placeholder");
    btnKet.addEventListener("click", () => {
      const buka = daftarKet.style.display === "none";
      daftarKet.style.display = buka ? "" : "none";
      btnKet.textContent = buka ? "Sembunyikan keterangan" : "Lihat keterangan placeholder";
    });
    phCard.appendChild(btnKet);
    phCard.appendChild(daftarKet);

    // ================= Kartu Isi Pesan =================
    const templateCard = MugenUI.el("div", { class: "card wa-kartu" });
    kanan.appendChild(templateCard);
    templateCard.appendChild(kepala(MugenIcons.pesanChat, "Isi Pesan Notifikasi Booking",
      "Atur isi pesan yang akan dikirim otomatis ke customer. Kosongkan isi pesan untuk menggunakan kalimat bawaan sistem."));

    // Simpan SEMUA template sekaligus (payload sama seperti sebelumnya),
    // dengan `perubahan` menimpa jenis tertentu.
    async function simpanTemplates(perubahan) {
      const templates = {};
      for (const jp of s.jenis_pesan) {
        templates[jp.jenis] = jp.jenis in perubahan ? perubahan[jp.jenis] : ((s.templates && s.templates[jp.jenis]) || "");
      }
      await MugenApi.put("/api/pengaturan/whatsapp", { templates });
      s.templates = templates;
      MugenState.tandaiHalamanBersih("rekap");
      MugenState.tandaiHalamanBersih("rekap_transaksi");
    }

    function bukaEditor(jp, onSelesai) {
      const textarea = MugenUI.el("textarea", { rows: "10", placeholder: s.defaults[jp.jenis] }, (s.templates && s.templates[jp.jenis]) || "");
      const err = MugenUI.el("div", { class: "login-error" });
      const btnSimpanPesan = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan wa-btn" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), MugenUI.el("span", {}, "Simpan Pesan")]);
      const btnIsiBawaan = MugenUI.el("button", { type: "button", class: "br-btn-abu wa-btn" }, "Isi dengan kalimat bawaan");
      btnIsiBawaan.addEventListener("click", () => { textarea.value = s.defaults[jp.jenis] || ""; });
      const modal = MugenUI.infoModal({
        title: `Edit Pesan -- ${jp.label}`,
        body: [
          MugenUI.el("div", { class: "subtitle", style: "margin-bottom:8px;" }, jp.deskripsi),
          textarea,
          MugenUI.el("div", { class: "wa-catatan" }, "Placeholder bisa dipakai, mis. " + s.placeholder_info.slice(0, 4).map((p) => p.placeholder).join(" ") + ". Kosongkan untuk memakai kalimat bawaan."),
          err,
          MugenUI.el("div", { class: "wa-aksi wa-aksi--dua" }, [btnIsiBawaan, btnSimpanPesan]),
        ],
      });
      btnSimpanPesan.addEventListener("click", async () => {
        err.textContent = "";
        try {
          await MugenUI.withButtonLoading(btnSimpanPesan, () => simpanTemplates({ [jp.jenis]: textarea.value.trim() }));
          MugenUI.toast("Isi pesan disimpan.", "success");
          modal.close();
          onSelesai();
        } catch (e) { err.textContent = pesanError(e); }
      });
    }

    const daftarPesan = MugenUI.el("div", { class: "wa-daftar" });
    templateCard.appendChild(daftarPesan);
    function gambarDaftarPesan() {
      daftarPesan.innerHTML = "";
      for (const jp of s.jenis_pesan) {
        const kustom = !!((s.templates && s.templates[jp.jenis]) || "").trim();
        const btnBawaan = MugenUI.el("button", { type: "button", class: "br-btn-abu wa-btn-kecil" }, [
          MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.refreshCcw }), "Kembalikan Bawaan"]);
        btnBawaan.disabled = !kustom; // hanya aktif kalau isi pesan sudah disesuaikan
        btnBawaan.addEventListener("click", async () => {
          if (!(await MugenUI.confirmModal({ message: `Kembalikan "${jp.label}" ke kalimat bawaan sistem? Isi pesan yang Anda tulis akan dihapus.` }))) return;
          try {
            await MugenUI.withButtonLoading(btnBawaan, () => simpanTemplates({ [jp.jenis]: "" }));
            MugenUI.toast("Dikembalikan ke kalimat bawaan.", "success");
            gambarDaftarPesan();
          } catch (e) { MugenUI.toast(pesanError(e), "error"); }
        });
        const btnEdit = MugenUI.el("button", { type: "button", class: "br-btn-garis wa-btn-kecil" }, [
          MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.pensil }), "Edit Pesan"]);
        btnEdit.addEventListener("click", () => bukaEditor(jp, gambarDaftarPesan));
        const ikon = (IKON_JENIS_PESAN[jp.jenis] || (() => MugenIcons.pesanChat))();
        daftarPesan.appendChild(MugenUI.el("div", { class: "wa-pesan" }, [
          MugenUI.el("span", { class: "wa-pesan-ikon", html: ikon }),
          MugenUI.el("div", { class: "wa-pesan-teks" }, [
            MugenUI.el("div", { class: "wa-pesan-judul" }, [jp.label,
              ...(kustom ? [MugenUI.el("span", { class: "wa-pil wa-pil--ungu" }, "Disesuaikan")] : [])]),
            MugenUI.el("div", { class: "wa-pesan-desk" }, jp.deskripsi),
          ]),
          MugenUI.el("div", { class: "wa-pesan-aksi" }, [btnBawaan, btnEdit]),
        ]));
      }
    }
    gambarDaftarPesan();
  }

  // FITUR Reminder Absensi via WhatsApp: tab KEDUA, berdiri sendiri total
  // dari tab Notifikasi Booking di atas -- endpoint backend terpisah
  // (/api/pengaturan/absensi-reminder, gerbang fitur "absensi" BUKAN
  // "whatsapp_reminder"), lihat absensi_reminder_db.py. Pengiriman
  // sungguhannya dipicu endpoint cron TERPISAH dari luar aplikasi (lihat
  // routers/cron_reminder.py) -- tab ini HANYA mengatur aktif/nonaktif +
  // isi pesan, TIDAK ada tombol "kirim sekarang" di sini.
  async function renderReminderAbsensi(body, opts = {}) {
    // RESTYLE (PERMINTAAN Owner, tampilan): kartu "Reminder Absensi" (ikon
    // lonceng + saklar aktif) dan kartu "Isi Pesan" (banner placeholder, satu
    // baris per jenis pengingat: ikon + judul + deskripsi di kiri, textarea +
    // tombol kalimat bawaan di kanan). Endpoint & payload TIDAK berubah.
    body.innerHTML = "";
    const kepala = (ikon, judul, sub) => MugenUI.el("div", { class: "wa-kepala" }, [
      MugenUI.el("span", { class: "lk-ikon", html: ikon }),
      MugenUI.el("div", { class: "wa-kepala-teks" }, [MugenUI.el("h3", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
    ]);
    const card = MugenUI.el("div", { class: "card wa-kartu" });
    body.appendChild(card);
    card.appendChild(kepala(MugenIcons.lonceng, "Reminder Absensi",
      "Kirim pengingat WhatsApp otomatis ke barber yang belum Check In begitu jam operasional toko dimulai, "
      + "dan ke barber yang belum Check Out begitu jam tutup toko lewat. Barber yang sedang Libur/Cuti/Izin "
      + "pada hari itu tidak dikirimi apa pun. Nomor WhatsApp tiap barber diatur di Pengaturan > Karyawan."));

    // REVISI Work #2: kode fitur "absensi" tersendiri DIHAPUS -- gate
    // paket SEKARANG murni di backend (izin_absensi_lihat/izin_whatsapp_
    // reminder_absensi), BUKAN lagi kartu upgrade terpisah di sini.

    let s;
    const cached = opts.bisaDariCache && !MugenState.halamanPerluRefresh("whatsapp")
      ? _ambilDariCache("reminder_absensi", MugenState.getUser().id)
      : null;
    if (cached) {
      s = cached;
    } else {
      try {
        s = await MugenApi.get("/api/pengaturan/absensi-reminder");
        _simpanKeCache("reminder_absensi", MugenState.getUser().id, s);
        MugenState.tandaiHalamanBersih("whatsapp");
      } catch (e) {
        card.appendChild(MugenUI.errorState(e.message));
        return;
      }
    }

    const chkAktif = MugenUI.el("input", { type: "checkbox" });
    chkAktif.checked = !!s.aktif;
    card.appendChild(MugenUI.el("label", { class: "wa-centang" }, [chkAktif, MugenUI.el("span", {}, "Aktifkan Reminder Absensi")]));

    const errorAktif = MugenUI.el("div", { class: "login-error" });
    card.appendChild(errorAktif);
    chkAktif.addEventListener("change", async () => {
      errorAktif.textContent = "";
      try {
        await MugenApi.put("/api/pengaturan/absensi-reminder", { aktif: chkAktif.checked });
        MugenUI.toast(chkAktif.checked ? "Reminder Absensi diaktifkan." : "Reminder Absensi dinonaktifkan.", "success");
        MugenState.tandaiHalamanBersih("rekap");
        MugenState.tandaiHalamanBersih("rekap_transaksi");
      } catch (e) {
        chkAktif.checked = !chkAktif.checked;
        errorAktif.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // ---- Kartu kedua: isi pesan (Check In/Check Out) ----
    const templateCard = MugenUI.el("div", { class: "card wa-kartu" });
    body.appendChild(templateCard);
    templateCard.appendChild(kepala(MugenIcons.pesanChat, "Isi Pesan",
      "Atur sendiri kalimat yang dikirim ke barber untuk tiap jenis pengingat. Kosongkan untuk memakai kalimat bawaan."));

    const infoPlaceholder = MugenUI.el("div", { class: "bs-info wa-banner" }, [
      MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
      MugenUI.el("div", {}, ["Placeholder yang bisa dipakai — otomatis diisi sistem: ",
        ...s.placeholder_info.flatMap((p, i) => [
          ...(i ? [", "] : []), MugenUI.el("b", {}, p.placeholder), ` (${p.keterangan})`]),
        "."]),
    ]);
    templateCard.appendChild(infoPlaceholder);

    const IKON_REMINDER = { checkin: MugenIcons.login, checkout: MugenIcons.logout };
    const daftar = MugenUI.el("div", { class: "wa-daftar wa-daftar--polos" });
    templateCard.appendChild(daftar);
    for (const jp of s.jenis_pesan) {
      const textarea = MugenUI.el("textarea", {
        rows: "3", placeholder: s.defaults[jp.jenis],
      }, s.templates[jp.jenis] || "");
      const btnReset = MugenUI.el("button", { type: "button", class: "br-btn-abu wa-btn-kecil" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.refreshCcw }), "Kembalikan ke Kalimat Bawaan"]);
      btnReset.addEventListener("click", () => { textarea.value = ""; });
      daftar.appendChild(MugenUI.el("div", { class: "wa-rem" }, [
        MugenUI.el("div", { class: "wa-rem-kiri" }, [
          MugenUI.el("span", { class: "wa-pesan-ikon", html: IKON_REMINDER[jp.jenis] || MugenIcons.pesanChat }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "wa-pesan-judul" }, jp.label),
            MugenUI.el("div", { class: "wa-pesan-desk" }, jp.deskripsi),
          ]),
        ]),
        MugenUI.el("div", { class: "wa-rem-kanan" }, [textarea, btnReset]),
      ]));
      jp._textarea = textarea;
    }

    const errorTemplate = MugenUI.el("div", { class: "login-error" });
    const btnSimpanTemplate = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan wa-btn" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), MugenUI.el("span", {}, "Simpan Isi Pesan")]);
    templateCard.appendChild(errorTemplate);
    templateCard.appendChild(MugenUI.el("div", { class: "wa-garis" }));
    templateCard.appendChild(btnSimpanTemplate);

    btnSimpanTemplate.addEventListener("click", async () => {
      errorTemplate.textContent = "";
      const templates = {};
      for (const jp of s.jenis_pesan) templates[jp.jenis] = jp._textarea.value.trim();
      try {
        await MugenUI.withButtonLoading(btnSimpanTemplate, () => MugenApi.put("/api/pengaturan/absensi-reminder", { templates }));
        MugenUI.toast("Isi pesan disimpan.", "success");
        MugenState.tandaiHalamanBersih("rekap");
        MugenState.tandaiHalamanBersih("rekap_transaksi");
      } catch (e) {
        errorTemplate.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });
  }

  // FITUR BARU Persistent Floating Live Chat (PERMINTAAN Owner): tab
  // "Hubungkan Live Chat" DIPINDAH ke sini dari pages/live_chat.js (kartu
  // "Hubungkan WhatsApp"/status+QR Baileys) -- kredensial sensitif (nomor
  // WA toko yang dipakai kirim/terima SEMUA pesan Live Chat) ditempatkan
  // bersama pengaturan WhatsApp lain, TERPISAH dari percakapan sehari-hari
  // (yang sekarang ada di widget mengambang, lihat live_chat_widget.js).
  // Isi & endpoint backend SAMA PERSIS (tidak ada perubahan API apa pun),
  // murni dipindah lokasinya + nama fungsi disesuaikan konteks file ini.
  // PERBAIKAN BEBAN SERVER (Neon/Render): SEBELUMNYA status dipolling tiap 3 detik SELAMA kartu ini ada di layar, tanpa
  // batas -- tab yang dibiarkan terbuka semalaman = ±28.800 panggilan/hari yang membuat database tidak pernah tidur.
  // SEKARANG polling 3 detik HANYA saat status "menunggu_scan" (menunggu QR dipindai, QR perlu disegarkan), berhenti
  // begitu tersambung / belum terhubung, melewati batas POLL_MAKS_MS, atau kartu sudah tidak ada di DOM; tab yang sedang
  // tidak terlihat tidak memanggil server. Setelah berhenti karena batas waktu, tombol "Perbarui status" memulainya lagi.
  const POLL_MS = 3000;
  const POLL_MAKS_MS = 5 * 60 * 1000;
  async function renderHubungkanLiveChat(body) {
    const card = MugenUI.el("div", { class: "card" }, [
      MugenUI.el("h2", {}, "Hubungkan WhatsApp"),
    ]);
    body.appendChild(card);
    const statusBody = MugenUI.el("div");
    card.appendChild(statusBody);

    let timer = null;
    let mulaiPoll = 0;
    let sedangMuat = false;
    let dihentikanBatas = false;   // polling dihentikan karena melewati POLL_MAKS_MS (bukan karena status berubah)
    let berhentiEl = null;
    function hentikanPolling() {
      if (timer) { clearInterval(timer); timer = null; }
    }
    function mulaiPolling() {
      if (timer || dihentikanBatas) return;
      mulaiPoll = Date.now();
      timer = setInterval(() => {
        if (!document.body.contains(card)) { hentikanPolling(); return; }
        if (Date.now() - mulaiPoll >= POLL_MAKS_MS) { dihentikanBatas = true; hentikanPolling(); tampilkanBerhenti(); return; }
        if (document.hidden) return; // tab tidak terlihat: jangan membebani server
        muatUlang();
      }, POLL_MS);
    }
    function tampilkanBerhenti() {
      if (berhentiEl && berhentiEl.isConnected) return;
      const btn = MugenUI.el("button", { class: "btn-primary", style: "margin-top:8px;" }, "Perbarui status");
      btn.addEventListener("click", () => { dihentikanBatas = false; muatUlang(); });
      berhentiEl = MugenUI.el("div", { class: "wa-poll-berhenti" }, [
        MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" }, "Pembaruan otomatis dihentikan untuk menghemat server."),
        btn,
      ]);
      statusBody.appendChild(berhentiEl);
    }

    async function muatUlang() {
      if (sedangMuat) return; // jangan menumpuk permintaan kalau respons sebelumnya belum selesai
      sedangMuat = true;
      try {
        await _muatUlangSekali();
      } finally {
        sedangMuat = false;
      }
      // Respons yang baru selesai setelah batas waktu tercapai menimpa isi kartu -- pesan berhenti dipasang lagi.
      if (dihentikanBatas) tampilkanBerhenti();
    }

    async function _muatUlangSekali() {
      let status;
      try {
        status = await MugenApi.get("/api/live-chat/baileys/status");
      } catch (e) {
        return; // gagal diam-diam; kalau sedang polling, tick berikutnya mencoba lagi (dibatasi POLL_MAKS_MS)
      }
      statusBody.innerHTML = "";
      // Polling hanya selama menunggu QR dipindai; status lain tidak berubah sendiri dari sisi layar ini.
      if (status.status === "menunggu_scan") mulaiPolling();
      else { hentikanPolling(); dihentikanBatas = false; }

      if (status.status === "tersambung") {
        statusBody.appendChild(MugenUI.el("div", { style: "font-weight:700;color:var(--accent);margin-bottom:8px;" },
          `Tersambung sebagai ${status.nomor_tersambung || "-"}`));
        const btnPutus = MugenUI.el("button", { class: "btn-danger" }, "Putuskan");
        btnPutus.addEventListener("click", async () => {
          if (!(await MugenUI.confirmModal({
            message: "WhatsApp toko akan diputus dari Rivoir -- Live Chat tidak bisa kirim/terima pesan sampai dihubungkan lagi. Lanjutkan?",
            danger: true,
          }))) return;
          await MugenUI.withButtonLoading(btnPutus, () => MugenApi.post("/api/live-chat/baileys/putuskan", {}));
          await muatUlang();
        });
        statusBody.appendChild(btnPutus);
        return;
      }

      if (status.status === "menunggu_scan") {
        statusBody.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-bottom:8px;" },
          "Buka WhatsApp di HP toko -> Pengaturan -> Perangkat Tertaut -> Tautkan Perangkat, lalu arahkan kamera ke kode ini."));
        try {
          const blob = await MugenApi.fetchBlob("/api/live-chat/baileys/qr.png");
          const url = URL.createObjectURL(blob);
          statusBody.appendChild(MugenUI.el("img", { src: url, alt: "Kode QR WhatsApp", style: "width:220px;height:220px;" }));
        } catch (e) {
          statusBody.appendChild(MugenUI.el("div", { class: "subtitle" }, "Kode QR belum siap, menunggu..."));
        }
        return;
      }

      // belum_terhubung / terputus
      statusBody.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-bottom:8px;" },
        "Hubungkan WhatsApp toko dulu sebelum bisa kirim/terima pesan di Live Chat -- termasuk pesan " +
        "yang diketik manual dari HP toko (bukan lewat kotak balas Live Chat)."));
      const btnHubung = MugenUI.el("button", { class: "btn-primary" }, "Hubungkan WhatsApp Toko");
      btnHubung.addEventListener("click", async () => {
        try {
          await MugenUI.withButtonLoading(btnHubung, () => MugenApi.post("/api/live-chat/baileys/connect", {}));
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
          return;
        }
        await muatUlang();
      });
      statusBody.appendChild(btnHubung);
    }

    await muatUlang();
  }

  async function render(root) {
    root.innerHTML = "";
    root.appendChild(MugenUI.el("div", { class: "lk-halaman-kepala" }, [
      MugenUI.el("span", { class: "lk-halaman-ikon", html: MugenIcons.whatsapp }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "WhatsApp"),
        MugenUI.el("div", { class: "subtitle" }, "Integrasi dan pengaturan notifikasi WhatsApp untuk toko Anda."),
      ]),
    ]));

    // REVISI Hak Akses (sub-item per tab terpisah, lihat permissions.py::
    // PERMISSION_TREE): dulu DUA tab ini Owner-only murni -- SEKARANG
    // masing-masing punya saklar sendiri (izin_whatsapp_notifikasi_booking/
    // izin_whatsapp_reminder_absensi), Owner tetap lihat semua. Tab ketiga
    // "Hubungkan Live Chat" (BARU) pakai izin_live_chat_lihat -- key yang
    // SAMA dipakai menu Live Chat sendiri (nav.js/router.js), supaya siapa
    // pun yang boleh membalas percakapan juga boleh mengelola koneksinya.
    const ALL_TABS = {
      "Notifikasi Booking": "izin_whatsapp_notifikasi_booking",
      "Reminder Absensi": "izin_whatsapp_reminder_absensi",
      "Hubungkan Live Chat": "izin_live_chat_lihat",
    };
    const user = MugenState.getUser();
    let tabsLolos = Object.keys(ALL_TABS);
    if (user.role !== "admin") {
      const hasilIzin = await Promise.all(tabsLolos.map((t) => MugenMenuAccess.has(ALL_TABS[t])));
      tabsLolos = tabsLolos.filter((_, i) => hasilIzin[i]);
    }
    if (!tabsLolos.length) {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    const tabItems = tabsLolos.map((t) => ({ key: t, label: t }));
    const body = MugenUI.el("div");

    async function renderBody(activeTab, opts = {}) {
      body.innerHTML = "";
      if (activeTab === "Notifikasi Booking") await renderNotifikasiBooking(body, opts);
      else if (activeTab === "Reminder Absensi") await renderReminderAbsensi(body, opts);
      else if (activeTab === "Hubungkan Live Chat") await renderHubungkanLiveChat(body);
    }

    const tabsCtl = MugenUI.tabs(tabItems, { onChange: (tab) => renderBody(tab) });
    root.appendChild(tabsCtl.bar);
    root.appendChild(body);
    requestAnimationFrame(tabsCtl.moveIndicator);

    renderBody(tabsCtl.active, { bisaDariCache: true });
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js (pola
// sama seperti pages/absensi.js dst) -- ekspos eksplisit ke window supaya
// page_loader.js bisa memverifikasi modul benar-benar berhasil dimuat.
window.PageWhatsapp = PageWhatsapp;
