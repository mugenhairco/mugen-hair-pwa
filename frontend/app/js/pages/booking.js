// pages/booking.js — Menu "Booking" internal (BUKAN halaman publik /book,
// lihat book_public.js untuk itu). Owner/Admin: full access lewat tab
// (Booking List, Calendar, Operating Hours, Barber Holiday, Closed Slot,
// Booking Settings). Payment Settings DIHAPUS dari sini -- pindah penuh ke
// Superadmin, lihat superadmin.js. Barber: HANYA daftar booking
// miliknya sendiri (tanpa tab, backend /api/booking/mine sudah membatasi
// lewat barber_id dari akun login -- bukan dari parameter apa pun yang
// dikirim, jadi frontend TIDAK BISA membocorkan booking barber lain
// meskipun dimodifikasi).
//
// Barber Holiday SENGAJA memakai endpoint /api/input-data/libur yang
// SUDAH ADA (lihat booking_db.py) -- bukan endpoint baru -- supaya "barber
// libur" tetap SATU sumber kebenaran yang sama dengan yang dipakai
// perhitungan Bonus Customer di Dashboard.

const PageBooking = (() => {
  const STATUS_BAYAR_LABEL = { menunggu_verifikasi: "Menunggu Verifikasi", terverifikasi: "Terverifikasi" };
  const STATUS_BOOKING_LABEL = { aktif: "Aktif", dibatalkan: "Dibatalkan" };

  // FITUR Booking Mandiri (PERMINTAAN Owner): shell form (barber/service/
  // metode aktif/jam operasional) cache "sekali per sesi" -- pola SAMA
  // PERSIS pos.js::_cachePengaturan (TIDAK didaftarkan ke hook dirty-
  // marking generik apa pun, TIDAK PERNAH kotor lagi sampai SPA reload
  // total). Ketersediaan slot jam (beda cache, lihat renderBookingMandiri())
  // SENGAJA TIDAK ikut cache ini -- SELALU fetch fresh tiap kasir ganti
  // Barber/tanggal/service.
  let _cacheMandiriPengaturan = null; // { userId, data }

  // PERMINTAAN OWNER: pola SAMA PERSIS komisi.js/rekap.js -- tab Barber
  // ("Hari Ini"/"Akan Datang"/"Semua Booking") TIDAK pernah instan
  // (skeleton+fetch tiap kali dibuka), beda dari halaman lain yang sudah
  // dapat pola "cache tanpa jeda" di sesi sebelumnya. Barber TIDAK pernah
  // mengubah data booking sendiri (buat/batal/verifikasi hanya lewat
  // Owner/Admin/kasir) -- registrasi "booking" di hook dirty-marking
  // generik (api.js) sudah cukup: begitu akun ini melakukan AKSI APA PUN
  // (Check-In, Ajukan Reimburse, dst), cache 3 tab ini ditandai kotor,
  // tab berikutnya fetch ulang seperti biasa -- trade-off blunt-instrument
  // yang SAMA dipakai semua halaman lain yang sudah pakai pola ini.
  let _cacheBarberTab = {}; // { [bagian]: { userId, url, data } }

  function _ambilDariCacheBarberTab(bagian, userId, url) {
    const c = _cacheBarberTab[bagian];
    if (!c || c.userId !== userId || c.url !== url) return null;
    return c.data;
  }

  function _simpanKeCacheBarberTab(bagian, userId, url, data) {
    _cacheBarberTab[bagian] = { userId, url, data };
  }

  // PERMINTAAN Owner ("hilangkan loading penuh Booking List"): cache
  // tab "Booking List" Owner/Admin/Staff -- BEDA dari _cacheBarberTab di
  // atas (satu slot per `bagian`), ini SATU ENTRY PER KOMBINASI FILTER
  // (tahun+bulan+barber_id, dikunci lewat query string `qs.toString()`
  // yang SAMA dipakai load() untuk fetch -- pola sama persis
  // renderBarberSemuaBooking() di bawah). Module-level (BUKAN di dalam
  // renderBookingList()) supaya BERTAHAN lintas navigasi SPA -- booking.js
  // cuma dimuat SEKALI lewat <script>, router.js::shell() HANYA
  // membongkar <main>, bukan modul JS ini (lihat catatan panjang di
  // app.js/router.js soal pola ini). Diisi oleh load() (lihat
  // renderBookingList() di bawah) setiap jalur PENUH (otoritatif) sukses,
  // diupdate oleh terapkanPushBookingList() (lihat di bawah, dipanggil
  // app.js utk push "booking_baru"/"booking_berubah") WALAU tab ini
  // sedang TIDAK terbuka sama sekali -- itulah yang membuat cache ini
  // tetap akurat begitu Owner balik ke Booking List dari menu lain.
  let _cacheBookingList = {}; // { [queryString]: { tahun, bulan, barberId, rows } }
  // Kunci kombinasi filter yang SEDANG tampil di tab ini, null kalau tab
  // ini TIDAK mounted (reset di renderBody() -- lihat dekat
  // _bookingQuietReload = null/_bookingSuntikBaris = null di bawah) --
  // dipakai terapkanPushBookingList() memutuskan perlu re-render DOM atau
  // cukup update cache diam-diam (tab lain yang sedang dibuka, atau tidak
  // ada tab Booking yang mounted sama sekali).
  let _currentBookingListKey = null;

  // Dipanggil app.js TANPA syarat hash (lihat catatan panjang di sana) --
  // upsert/buang baris ke SEMUA entry _cacheBookingList yang cocok filter
  // (tahun/bulan/barber), baik tab ini sedang mounted MAUPUN TIDAK. Kalau
  // entry yang SEDANG tampil (_currentBookingListKey) ikut tersentuh, re-
  // render DOM-nya langsung (tampilkanRowsBookingList, lihat
  // renderBookingList() -- null kalau tab ini tidak mounted sama sekali).
  function _perbaruiSemuaCacheBookingList(baris) {
    const [tahunBaris, bulanBaris] = String(baris.tanggal || "").split("-").map(Number);
    const entriTersentuh = [];
    for (const key of Object.keys(_cacheBookingList)) {
      const entry = _cacheBookingList[key];
      const idx = entry.rows.findIndex((r) => r.id === baris.id);
      // BUGFIX Anti Stale-Push (PERMINTAAN Owner: push "booking_berubah"
      // dikirim lewat thread terpisah per aksi di backend -- URUTAN
      // KEDATANGAN di browser TIDAK terjamin sama dengan urutan mutasi
      // SEBENARNYA di database, push utk aksi yang SEBENARNYA lebih lama
      // bisa tiba LEBIH BELAKANGAN). Kalau baris yang SUDAH ada di cache
      // ini punya `versi` (lihat booking_versi_migrasi.py -- dinaikkan
      // backend SETIAP transisi nyata, dalam _kunci_booking() jadi
      // SELALU serial) >= `versi` payload yang baru masuk, payload ini
      // STALE atau tidak punya info versi yang bisa dipercaya -- lewati
      // entry ini SAMA SEKALI (baik upsert maupun "buang karena pindah
      // filter"), JANGAN pernah menimpa data yang sudah lebih baru.
      // created_at/waktu kedatangan SENGAJA TIDAK dipakai sebagai acuan
      // urutan (jam device/jaringan tidak bisa dipercaya sinkron).
      if (idx >= 0) {
        const versiLama = Number(entry.rows[idx].versi);
        const versiBaru = Number(baris.versi);
        if (Number.isFinite(versiLama) && (!Number.isFinite(versiBaru) || versiBaru <= versiLama)) {
          continue;
        }
      }
      const cocok = tahunBaris === entry.tahun && bulanBaris === entry.bulan &&
        (!entry.barberId || Number(baris.barber_id) === entry.barberId);
      if (cocok) {
        if (idx >= 0) entry.rows[idx] = baris;
        else entry.rows.push(baris);
        entry.rows = _urutkanTerbaruDiAtas(entry.rows);
        entriTersentuh.push(key);
      } else if (idx >= 0) {
        // Reschedule memindahkan booking ini KELUAR dari filter entry
        // ini (bulan/tahun/barber berubah) -- buang dari cache lama
        // supaya tidak nyangkut salah tampil kalau Owner balik ke
        // kombinasi filter itu lagi.
        entry.rows.splice(idx, 1);
        entriTersentuh.push(key);
      }
    }
    return entriTersentuh;
  }

  let _tampilkanRowsBookingListAktif = null; // diisi/null-kan oleh renderBookingList() -- re-render DOM tab ini kalau sedang mounted

  // PERMINTAAN Owner (push lintas-device utk Verifikasi/Batalkan/
  // Reschedule, BUKAN cuma booking_baru lagi -- lihat booking_db.py::
  // _kirim_notifikasi_push_booking_berubah()): dipanggil app.js untuk
  // KEDUA jenis push ("booking_baru" DAN "booking_berubah") TANPA syarat
  // hash sama sekali -- fungsi ini sendiri yang memutuskan cache-saja
  // atau cache+render DOM.
  function terapkanPushBookingList(baris) {
    if (!baris) return;
    const entriTersentuh = _perbaruiSemuaCacheBookingList(baris);
    if (_currentBookingListKey && entriTersentuh.includes(_currentBookingListKey)
        && typeof _tampilkanRowsBookingListAktif === "function") {
      _tampilkanRowsBookingListAktif(_cacheBookingList[_currentBookingListKey].rows);
    }
  }

  // PERMINTAAN Owner: "bookingan terbaru selalu di atas" + "hilangkan tombol
  // Muat Ulang, ganti diam-diam kalau ada booking baru masuk, tanpa refresh
  // 1 halaman". Dipakai BERSAMA oleh tab "Booking List" (Owner/Admin/Staff)
  // DAN tab "Hari Ini"/"Akan Datang"/"Semua Booking" (Barber) -- hanya SATU
  // dari keduanya pernah aktif per sesi (render() di bawah cabang isAdmin vs
  // renderBarberTabs() di awal, tidak pernah dua-duanya), jadi aman berbagi
  // satu referensi. Diisi fungsi "muat ulang diam-diam" (TANPA skeleton,
  // baris lama tetap tampil sampai data baru siap) oleh tab booking yang
  // SEDANG terbuka, null kalau tab aktif sekarang bukan salah satu dari tab
  // di atas (mis. Calendar/Operating Hours). app.js memanggil
  // PageBooking.refreshDiamDiam() ini setiap kali push "booking_baru" masuk
  // SAAT #/booking sedang terbuka -- menggantikan MugenRouter.handle() (yang
  // me-render ulang SELURUH halaman, flash skeleton + reset filter/tab).
  let _bookingQuietReload = null;

  // PERMINTAAN Owner (suntik diam-diam, BUKAN cuma "muat ulang diam-diam"
  // di atas): payload push "booking_baru" SEKARANG membawa baris booking
  // lengkap (lihat backend push_service.py/booking_db.py dan app.js), jadi
  // refreshDiamDiam() bisa langsung MENYUNTIK baris itu ke tabel/kartu yang
  // sedang tampil TANPA fetch ulang ke server sama sekali -- diisi oleh tab
  // booking yang SEDANG terbuka (pola sama seperti _bookingQuietReload di
  // atas, satu referensi dipakai bersama), null kalau tab aktif bukan salah
  // satu tab booking. Fungsi ini WAJIB mengembalikan true/false:
  // - true  = sudah ditangani (baris disuntik KE tabel ini, ATAU baris itu
  //   memang bukan untuk filter/rentang tanggal yang sedang ditampilkan
  //   tab ini -- kedua kasus ini TIDAK perlu fetch ulang apa pun).
  // - false = tab ini belum siap (data awal belum termuat) -- refreshDiamDiam()
  //   di bawah akan JATUH KEMBALI ke _bookingQuietReload({silent:true})
  //   (fetch ulang diam-diam seperti sebelumnya) supaya tidak ada skenario
  //   baris baru hilang begitu saja kalau suntik gagal/tidak yakin.
  let _bookingSuntikBaris = null;

  function refreshDiamDiam(baris) {
    // `baris` opsional -- hanya dikirim app.js saat push "booking_baru"
    // membawa data booking lengkap (lihat catatan _bookingSuntikBaris di
    // atas). Coba suntik dulu (TANPA fetch ulang); kalau tab aktif belum
    // siap/tidak punya fungsi suntik, jatuh kembali ke fetch diam-diam
    // seperti sebelumnya.
    if (baris && typeof _bookingSuntikBaris === "function" && _bookingSuntikBaris(baris)) {
      return;
    }
    if (_bookingQuietReload) _bookingQuietReload({ silent: true });
  }

  // PERMINTAAN Owner: "bookingan terbaru itu selalu di atas" -- backend
  // (booking_db.py::get_booking_list()) mengurutkan berdasarkan JADWAL
  // booking (tanggal+jam_mulai kunjungan), BUKAN kapan booking itu DIBUAT,
  // jadi booking yang baru saja masuk untuk jadwal besok bisa tenggelam di
  // bawah booking lama yang jadwalnya minggu depan. Diurutkan ULANG di sini
  // (hanya untuk tab Booking List Owner/Admin + Semua Booking Barber --
  // DUA-DUANYA tabel riwayat datar; tab Hari Ini/Akan Datang Barber SENGAJA
  // TIDAK ikut, urutan jam kunjungan di situ justru yang benar supaya
  // Barber tahu urutan kerja hari ini) berdasarkan created_at (kapan baris
  // itu masuk ke sistem), terbaru paling atas. id dipakai fallback kalau
  // created_at kosong/sama (data lama sebelum kolom ini ada).
  function _urutkanTerbaruDiAtas(rows) {
    return rows.slice().sort((a, b) => {
      const ca = a.created_at || "", cb = b.created_at || "";
      if (ca !== cb) return cb < ca ? -1 : 1;
      return (b.id || 0) - (a.id || 0);
    });
  }

  // PERMINTAAN OWNER: "transfer" dihapus total dari sistem (Payment Settings
  // SEKALIGUS pindah penuh ke Superadmin, lihat superadmin.js -- tab ini
  // tidak ada lagi di Setting Owor). "cash" (Bayar di Toko) DITAMBAHKAN
  // kembali sebagai metode nyata (bukan cuma label historis seperti
  // sebelumnya) -- label "transfer" TETAP dipertahankan di bawah murni
  // untuk booking LAMA yang metode_pembayaran-nya masih "transfer" (data
  // historis, tidak diubah retroaktif) supaya tetap tampil benar di kolom
  // "Metode" Booking List, bukan string mentah.
  const METODE_LABEL = { cash: "Cash (Bayar di Toko)", transfer: "Transfer Bank", qris: "QRIS", gateway: "Payment Gateway" };

  // Vocabulary status Payment Gateway (7 state) -- HANYA dipakai untuk booking
  // dengan metode_pembayaran === "gateway". Status ini SELALU berasal dari
  // gateway_status yang diperkaya backend (booking_db.py::_perkaya_status_gateway
  // / get_booking_list()) dari booking_payment_transactions, TIDAK PERNAH dari
  // status_pembayaran 2-state lama -- konsisten dengan riwayat_transaksi.js.
  const STATUS_GATEWAY_LABEL = {
    menunggu_pembayaran: "Menunggu Pembayaran",
    diproses: "Sedang Diproses",
    berhasil: "Berhasil",
    gagal: "Gagal",
    kedaluwarsa: "Kedaluwarsa",
    dibatalkan: "Dibatalkan",
    refund: "Refund",
  };
  const STATUS_GATEWAY_BADGE = {
    menunggu_pembayaran: "badge-libur",
    diproses: "badge-libur",
    berhasil: "badge-success",
    gagal: "badge-danger",
    kedaluwarsa: "badge-danger",
    dibatalkan: "badge-danger",
    refund: "badge-warning",
  };

  function waktuLengkapGateway(iso) {
    if (!iso) return "-";
    const [tanggal, jam] = iso.split("T");
    return `${MugenUI.formatTanggal(tanggal)} ${(jam || "").slice(0, 8)}`.trim();
  }

  // AUDIT (Implementasi Payment Gateway & Riwayat Transaksi Multi-Tenant --
  // perbaikan pasca-audit kesiapan): sama seperti riwayat_transaksi.js --
  // status YANG BELUM FINAL saja boleh dicek ulang manual ke provider,
  // KHUSUS untuk transaksi yang macet karena webhook TIDAK PERNAH sampai
  // sama sekali (server yang memanggil ulang provider, staff TIDAK PERNAH
  // bisa mengklaim status sendiri -- lihat routers/booking.py::
  // cek_ulang_transaksi_gateway()).
  const STATUS_GATEWAY_BOLEH_CEK_ULANG = new Set(["menunggu_pembayaran", "diproses"]);

  function bukaDetailGateway(transaksi, provider = "xpress") {
    const body = [
      MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:16px;margin-bottom:10px;" }, [
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Status"),
          MugenUI.el("span", { class: "badge" + (STATUS_GATEWAY_BADGE[transaksi.status_pembayaran] ? " " + STATUS_GATEWAY_BADGE[transaksi.status_pembayaran] : "") },
            STATUS_GATEWAY_LABEL[transaksi.status_pembayaran] || transaksi.status_pembayaran)]),
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Nominal"), MugenUI.el("div", {}, MugenUI.formatRupiah(transaksi.nominal))]),
      ]),
      MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:16px;margin-bottom:10px;" }, [
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Metode"), MugenUI.el("div", {}, transaksi.metode_pembayaran || "-")]),
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Channel"), MugenUI.el("div", {}, transaksi.channel_pembayaran || "-")]),
      ]),
      MugenUI.el("div", { style: "margin-bottom:10px;" }, [
        MugenUI.el("div", { class: "subtitle" }, "Waktu Dibuat"), MugenUI.el("div", {}, waktuLengkapGateway(transaksi.created_at)),
      ]),
      MugenUI.el("div", { style: "margin-bottom:10px;" }, [
        MugenUI.el("div", { class: "subtitle" }, "Waktu Dibayar"), MugenUI.el("div", {}, waktuLengkapGateway(transaksi.paid_at)),
      ]),
      MugenUI.el("div", { style: "margin-bottom:10px;" }, [
        MugenUI.el("div", { class: "subtitle" }, "Transaction ID (Provider)"), MugenUI.el("div", {}, transaksi.transaction_id_provider || "-"),
      ]),
      MugenUI.el("div", { style: "margin-bottom:10px;" }, [
        MugenUI.el("div", { class: "subtitle" }, "Reference ID (Provider)"), MugenUI.el("div", {}, transaksi.reference_id_provider || "-"),
      ]),
      MugenUI.el("h3", { style: "margin-top:16px;" }, "Riwayat Perubahan Status"),
      MugenUI.buildTable(
        [
          { key: "waktu", label: "Waktu", format: waktuLengkapGateway },
          { key: "status_lama", label: "Dari", format: (v) => STATUS_GATEWAY_LABEL[v] || v || "-" },
          { key: "status_baru", label: "Ke", format: (v) => STATUS_GATEWAY_LABEL[v] || v },
        ],
        transaksi.status_log || [],
        { emptyText: "Belum ada perubahan status." },
      ),
    ];

    let modal;
    // Migrasi Faspay SNAP Advance: dua tabel/endpoint TERPISAH -- `provider`
    // dioper eksplisit dari pemanggil (lihat komentar kolom "aksi" di bawah).
    const urlCekUlang = provider === "snap_advance"
      ? `/api/booking/transactions/snap/${transaksi.id}/cek-ulang`
      : `/api/booking/transactions/${transaksi.id}/cek-ulang`;
    if (STATUS_GATEWAY_BOLEH_CEK_ULANG.has(transaksi.status_pembayaran)) {
      const btnCekUlang = MugenUI.el("button", { class: "btn-primary", type: "button", style: "width:100%;margin-top:16px;" },
        "Cek Ulang ke Provider");
      btnCekUlang.addEventListener("click", async () => {
        try {
          const updated = await MugenUI.withButtonLoading(btnCekUlang, () => MugenApi.post(urlCekUlang));
          modal.close();
          MugenUI.toast("Status berhasil diperbarui dari provider.", "success", { force: true });
          bukaDetailGateway(updated, provider);
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });
      body.push(btnCekUlang);
      body.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:6px;" },
        "Pakai ini HANYA kalau status di sini tidak kunjung berubah walau customer sudah membayar -- server akan menanyakan ulang status LANGSUNG ke provider."));
    }
    // snap_payment_transactions TIDAK punya kolom nomor_transaksi (SATU-
    // SATUNYA sumber kebenaran TETAP bookings.nomor_transaksi, lihat
    // booking_db.py::_perkaya_status_gateway()) -- reference_id_provider
    // (payment_reference) dipakai sebagai fallback judul modal.
    modal = MugenUI.infoModal({ title: `Detail Transaksi — ${transaksi.nomor_transaksi || transaksi.reference_id_provider || transaksi.payment_reference}`, body });
  }

  // REVISI: nomor WhatsApp customer di Menu Booking ditampilkan sebagai link
  // wa.me yang bisa langsung diklik admin (buka chat, tanpa pesan otomatis),
  // supaya admin tidak perlu copy-paste nomor manual. wa.me mewajibkan format
  // internasional tanpa "+"/spasi/tanda baca, jadi nomor lokal (awalan 0)
  // dikonversi ke 62 dulu di sini sebelum dipakai sebagai href.
  function nomorKeFormatInternasional(nomorMentah) {
    const digits = String(nomorMentah).replace(/[^\d+]/g, "");
    if (digits.startsWith("+62")) return digits.slice(1);
    if (digits.startsWith("62")) return digits;
    if (digits.startsWith("0")) return "62" + digits.slice(1);
    return digits.replace(/^\+/, "");
  }

  function waLinkCell(nomorMentah) {
    if (!nomorMentah) return "-";
    const intl = nomorKeFormatInternasional(nomorMentah);
    if (!intl) return String(nomorMentah);
    return MugenUI.el("a", {
      href: `https://wa.me/${intl}`,
      target: "_blank",
      rel: "noopener noreferrer",
    }, "+" + intl);
  }

  async function render(root) {
    const user = MugenState.getUser();
    const isAdmin = user.role === "admin" || user.role === "staff";
    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Booking", MugenIcons.booking));

    if (!isAdmin) {
      await renderBarberTabs(root);
      return;
    }

    // AUDIT Hak Akses Menu (permintaan Owner): "Tidak Ada Akses" -- HANYA
    // pesan kosong, tanpa tab/data apa pun.
    const levelBooking = await MugenMenuAccess.get("booking");
    if (levelBooking === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    // REVISI Hak Akses (sub-item per tab terpisah, lihat permissions.py::
    // PERMISSION_TREE): tombol Verifikasi/Batalkan/Reschedule di tab
    // Booking List SEKARANG digerbang izin_booking_list spesifik (BUKAN
    // lagi level kasar root menu Booking).
    const bolehEditBooking = await MugenMenuAccess.has("izin_booking_list");

    // REVISI Hak Akses (hapus tab Owner-only hardcoded -- TERMASUK
    // "Website Content", SEKARANG grantable lewat izin_booking_website_
    // content, BUKAN lagi role==='admin' murni): setiap tab SEKARANG
    // tampil/tidak berdasarkan sub-item masing-masing di PERMISSION_TREE,
    // dropdown/expand yang Owner atur di Setting > Hak Akses User.
    const isOwner = user.role === "admin";
    const TAB_IZIN = {
      "Booking List": "izin_booking_list",
      "Booking Mandiri": "izin_booking_mandiri",
      "Calendar": "izin_booking_calendar",
      "Operating Hours": "izin_booking_operating_hours",
      "Barber Holiday": "izin_booking_barber_holiday",
      "Closed Slot": "izin_booking_closed_slot",
      "Booking Settings": "izin_booking_settings",
      "Website Content": "izin_booking_website_content",
    };
    const ALL_TABS = Object.keys(TAB_IZIN);
    let tabsLolos = ALL_TABS;
    if (!isOwner) {
      const hasilIzin = await Promise.all(ALL_TABS.map((t) => MugenMenuAccess.has(TAB_IZIN[t])));
      tabsLolos = ALL_TABS.filter((_, i) => hasilIzin[i]);
    }
    if (!tabsLolos.length) {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    const tabItems = tabsLolos.map((t) => ({ key: t, label: t }));
    const body = MugenUI.el("div");

    let barbers = [];
    try { barbers = await MugenApi.get("/api/input-data/barbers", { useCache: true }); } catch (e) { /* opsional */ }
    // Item #3 spek Booking (Reschedule): daftar service untuk form-nya --
    // dimuat sekali di sini (pola SAMA seperti `barbers` di atas), HANYA
    // dipakai renderBookingList().
    let services = [];
    try { services = await MugenApi.get("/api/input-data/services", { useCache: true }); } catch (e) { /* opsional */ }

    async function renderBody(activeTab) {
      body.innerHTML = "";
      _bookingQuietReload = null; // reset -- tab lama (kalau ada) tidak lagi aktif
      _bookingSuntikBaris = null;
      // Tab Booking List (kalau sebelumnya aktif) dibongkar -- cache
      // _cacheBookingList TETAP hidup (module-level), tapi tidak ada DOM
      // lagi untuk di-render ulang sampai tab ini mounted lagi.
      _currentBookingListKey = null;
      _tampilkanRowsBookingListAktif = null;
      if (activeTab === "Booking List") await renderBookingList(body, barbers, services, bolehEditBooking);
      else if (activeTab === "Booking Mandiri") await renderBookingMandiri(body);
      else if (activeTab === "Calendar") await renderCalendar(body, barbers);
      else if (activeTab === "Operating Hours") await renderOperatingHours(body);
      else if (activeTab === "Barber Holiday") await renderBarberHoliday(body, barbers);
      else if (activeTab === "Closed Slot") await renderClosedSlot(body, barbers);
      else if (activeTab === "Booking Settings") await renderBookingSettings(body);
      else if (activeTab === "Website Content") await renderWebsiteContent(body);
    }

    // REVISI UI/UX Premium: MugenUI.tabs() (indikator geser halus otomatis)
    // menggantikan tabBar/renderTabs manual.
    const tabsCtl = MugenUI.tabs(tabItems, { onChange: renderBody });
    tabsCtl.bar.classList.add("bk-tabs-pipih");   // pil tab Booking lebih pipih (ukuran font tetap)
    root.appendChild(tabsCtl.bar);
    root.appendChild(body);
    requestAnimationFrame(tabsCtl.moveIndicator);

    renderBody(tabsCtl.active);
  }

  // ================= Barber: hanya milik sendiri =================
  // REVISI Tampilan Operasional Harian (feedback Owner): Barber sekarang
  // punya 3 tab -- "Hari Ini" (kartu, HANYA booking hari ini, diurut jam
  // paling awal->akhir, booking yang sudah lewat diredupkan + badge
  // "Selesai", booking berikutnya ditandai badge "Berikutnya"), "Akan
  // Datang" (kartu, dikelompokkan per tanggal, seluruh booking aktif
  // SETELAH hari ini, tanpa batas atas), dan "Semua Booking" (TABEL LAMA,
  // TIDAK diubah sama sekali -- filter bulan/tahun persis seperti
  // sebelumnya, lihat renderBarberSemuaBooking()). Tab baru murni
  // tampilan (read-only) -- backend /api/booking/mine SUDAH membatasi
  // lewat barber_id dari akun login (bukan parameter apa pun yang
  // dikirim), jadi Barber tetap TIDAK BISA melihat booking Barber lain.
  const HARI_LENGKAP = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

  // BUGFIX: "hari ini" tab Hari Ini/Akan Datang WAJIB dihitung pakai WIB
  // (Asia/Jakarta), BUKAN zona waktu device/browser -- persis alasan yang
  // sama dengan booking_db.py::WIB (backend SUDAH lebih dulu menghindari
  // date.today()/datetime.now() polos karena diam-diam mengikuti TZ
  // server/perangkat, lihat komentarnya). SEBELUMNYA fungsi ini memakai
  // `new Date()` + getter lokal (getFullYear/getMonth/getDate) -- kalau
  // device/browser diatur ke TZ selain WIB (APK di HP dengan TZ salah,
  // atau server/CI yang defaultnya UTC), "hari ini" versi frontend bisa
  // BEDA dari WIB, sehingga booking dari tanggal lain ikut tercampur atau
  // sebaliknya booking hari ini tidak muncul -- ditemukan lewat suite E2E
  // (frontend/e2e/booking-barber.spec.js, jalan di sandbox ber-TZ UTC).
  const FORMAT_TANGGAL_WIB = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });
  const FORMAT_JAM_WIB = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false,
  });

  function isoHariIniWib() {
    return FORMAT_TANGGAL_WIB.format(new Date());
  }

  function jamSekarangWib() {
    return FORMAT_JAM_WIB.format(new Date());
  }

  // Nama hari dari STRING tanggal yang SUDAH benar (WIB) -- di-parse
  // sebagai tengah hari LOKAL (bukan UTC/new Date(iso) polos) supaya
  // aman dari pergeseran tanggal lintas timezone; di titik ini kita HANYA
  // butuh hari-dalam-seminggu dari kalender yang sudah benar, bukan
  // menentukan "hari ini" lagi.
  function namaHariDariIso(iso) {
    return HARI_LENGKAP[new Date(iso + "T12:00:00").getDay()];
  }

  function tambahHari(iso, jumlah) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d + jumlah, 12);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }

  // Satu kartu booking (dipakai tab "Hari Ini" & "Akan Datang") -- `status`:
  // null (normal), "lewat" (redup + badge "Selesai"), "berlangsung" (badge
  // "Berlangsung", sedang dikerjakan SEKARANG), "berikutnya" (badge biru +
  // ditonjolkan, booking PERTAMA yang belum mulai).
  const STATUS_KARTU_BADGE = {
    lewat: { label: "Selesai", kelas: "badge-libur" },
    berlangsung: { label: "Berlangsung", kelas: "badge-warning" },
    berikutnya: { label: "Berikutnya", kelas: "badge-success" },
  };

  function bookingCard(r, status) {
    const kelas = "booking-card" + (status === "lewat" ? " booking-card-lewat" : "")
      + (status === "berikutnya" ? " booking-card-berikutnya" : "");
    const badge = STATUS_KARTU_BADGE[status];
    const baris1 = MugenUI.el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:10px;" }, [
      MugenUI.el("span", { class: "booking-card-jam" }, `${r.jam_mulai}–${r.jam_selesai}`),
      badge ? MugenUI.el("span", { class: "badge " + badge.kelas }, badge.label) : "",
    ]);
    // PERMINTAAN Owner: nomor WhatsApp customer TIDAK ditampilkan ke akun
    // Barber -- kartu ini (tab "Hari Ini"/"Akan Datang") EKSKLUSIF untuk
    // Barber, jadi baris WhatsApp yang sebelumnya ada di sini dihapus
    // total (backend /api/booking/mine juga sudah tidak mengirim field
    // ini sama sekali, lihat routers/booking.py::booking_saya()).
    const card = MugenUI.el("div", { class: kelas }, [
      baris1,
      MugenUI.el("div", { class: "booking-card-nama" }, r.customer_nama),
      MugenUI.el("div", { class: "booking-card-service" }, r.daftar_service || "-"),
    ]);
    return card;
  }

  // ================= Tab "Hari Ini" =================
  // PERMINTAAN OWNER ("menu Barber dibuat sama -- tanpa loading, data baru
  // masuk diam-diam, tidak perlu refresh"): pola stale-while-revalidate,
  // BUKAN pola _cacheTerakhir+hook dirty-marking generik yang dipakai
  // halaman lain (komisi.js dkk) -- SENGAJA beda, lihat catatan panjang di
  // api.js kenapa "booking" TIDAK didaftarkan ke hook itu (booking baru
  // bisa masuk dari pelanggan langsung di halaman publik, ATAU dari Owner/
  // kasir di perangkat LAIN -- hook dirty-marking di sini HANYA tahu aksi
  // akun Barber ini sendiri, jadi kalau dipakai, barber bisa saja melihat
  // jadwal yang sudah basi tanpa tanda apa pun). Stale-while-revalidate
  // dapat KEDUANYA: cache ditampilkan INSTAN (tidak ada skeleton kalau
  // sudah pernah dimuat sesi ini) DAN tiap kali tab ini dibuka tetap fetch
  // ulang diam-diam di belakang layar lalu menimpa tampilan kalau datanya
  // berubah -- tidak pernah berisiko basi seperti pola hook di atas.
  async function renderBarberHariIni(body) {
    const card = MugenUI.el("div", { class: "card" });
    body.appendChild(card);
    const todayIso = isoHariIniWib();
    const url = `/api/booking/mine?tanggal=${todayIso}`;
    const userId = MugenState.getUser().id;

    function renderData(data) {
      card.innerHTML = "";
      // AUDIT SINKRONISASI: lihat catatan __offline di renderBarberSemuaBooking().
      if (data.__offline) card.appendChild(MugenUI.offlineBanner(data.__cachedAt));
      // BUGFIX (laporan Owner): filter `tanggal` DIULANG di frontend juga --
      // pertahanan lapis kedua kalau backend yang dipanggil ternyata versi
      // LAMA (belum sempat deploy ulang, mengabaikan parameter `tanggal`
      // yang tidak dikenalnya lalu balas SELURUH riwayat booking barber ini)
      // -- tanpa filter ini, booking dari tanggal LAIN ikut tercampur (dan
      // urutan .sort() di bawah cuma berdasarkan jam, bukan tanggal, jadi
      // salah tanggal jadi tidak kelihatan sama sekali di UI).
      const rows = (Array.isArray(data) ? data : [])
        .filter((r) => r.tanggal === todayIso && r.status_booking !== "dibatalkan")
        .sort((a, b) => a.jam_mulai.localeCompare(b.jam_mulai));
      card.appendChild(MugenUI.el("h2", {}, `${namaHariDariIso(todayIso)}, ${MugenUI.namaTanggalIndo(todayIso)}`));
      card.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-bottom:14px;" }, `${rows.length} Booking Hari Ini`));
      if (!rows.length) {
        card.appendChild(MugenUI.emptyState("Belum ada booking hari ini."));
        return;
      }
      const jamSekarang = jamSekarangWib();
      const idxBerikutnya = rows.findIndex((r) => r.jam_mulai > jamSekarang);
      const list = MugenUI.el("div", { class: "booking-card-list" });
      rows.forEach((r, i) => {
        let status = null;
        if (r.jam_selesai <= jamSekarang) status = "lewat";
        else if (r.jam_mulai <= jamSekarang) status = "berlangsung";
        else if (i === idxBerikutnya) status = "berikutnya";
        list.appendChild(bookingCard(r, status));
      });
      card.appendChild(list);
    }

    const cached = _ambilDariCacheBarberTab("hari_ini", userId, url);
    if (cached) renderData(cached);

    // PERMINTAAN Owner (suntik diam-diam push "booking_baru" -- lihat
    // catatan panjang _bookingSuntikBaris di atas): simpan data MENTAH
    // (sebelum filter tanggal/status di renderData()) supaya bisa
    // di-upsert langsung TANPA fetch ulang. `baris` dari push ini akun
    // barber sendiri -- backend /api/booking/mine sudah membatasi per
    // barber_id akun login, jadi TIDAK perlu cek kepemilikan lagi di sini.
    let _dataMentahSaatIni = null;
    function suntikBarisHariIni(baris) {
      if (!Array.isArray(_dataMentahSaatIni)) return false; // belum termuat -- minta fallback fetch ulang
      if (baris.tanggal !== todayIso) return true; // bukan hari ini -- tidak usah apa-apa di tab ini
      const idx = _dataMentahSaatIni.findIndex((r) => r.id === baris.id);
      if (idx >= 0) _dataMentahSaatIni[idx] = baris;
      else _dataMentahSaatIni.push(baris);
      _simpanKeCacheBarberTab("hari_ini", userId, url, _dataMentahSaatIni);
      renderData(_dataMentahSaatIni);
      return true;
    }

    // PERMINTAAN Owner ("diam-diam kalau ada booking baru masuk, tanpa
    // refresh 1 halaman"): muatUlang() dipakai untuk load pertama (skeleton
    // HANYA kalau card masih kosong/belum ada cache) MAUPUN dipanggil ulang
    // oleh refreshDiamDiam() (lihat _bookingQuietReload di atas) saat push
    // "booking_baru" masuk SELAGI tab ini terbuka -- {silent:true} berarti
    // TIDAK PERNAH menampilkan skeleton, baris lama tetap tampil sampai
    // data baru siap (konsisten dengan load({silent}) di renderBookingList()
    // Owner/Admin di bawah).
    async function muatUlang({ silent = false } = {}) {
      if (!silent && !card.children.length) card.appendChild(MugenUI.skeleton("card", { lines: 4 }));
      try {
        const data = await MugenApi.get(url, { useCache: true });
        if (!data.__offline) {
          _simpanKeCacheBarberTab("hari_ini", userId, url, data);
          _dataMentahSaatIni = data;
        }
        renderData(data);
      } catch (e) {
        if (!card.children.length) { card.innerHTML = ""; card.appendChild(MugenUI.errorState(e.message)); }
      }
    }
    _bookingQuietReload = muatUlang;
    _bookingSuntikBaris = suntikBarisHariIni;
    muatUlang({ silent: !!cached });
  }

  // ================= Tab "Akan Datang" =================
  // Seluruh booking aktif MULAI BESOK, tanpa batas atas (dikelompokkan per
  // tanggal) -- "Hari Ini" sudah punya tab sendiri, jadi tab ini SENGAJA
  // tidak mengulang tanggal hari ini supaya tidak duplikat antar tab.
  // Pola stale-while-revalidate -- lihat catatan panjang di renderBarberHariIni().
  async function renderBarberAkanDatang(body) {
    const card = MugenUI.el("div", { class: "card" });
    body.appendChild(card);
    const besokIso = tambahHari(isoHariIniWib(), 1);
    const url = `/api/booking/mine?dari_tanggal=${besokIso}`;
    const userId = MugenState.getUser().id;

    function renderData(data) {
      card.innerHTML = "";
      if (data.__offline) card.appendChild(MugenUI.offlineBanner(data.__cachedAt));
      // BUGFIX (laporan Owner): sama seperti renderBarberHariIni() di atas --
      // filter `dari_tanggal` DIULANG di frontend supaya booking yang SUDAH
      // LEWAT tidak pernah muncul di "Akan Datang" walau backend yang
      // dipanggil kebetulan versi lama yang mengabaikan parameter ini.
      const rows = (Array.isArray(data) ? data : [])
        .filter((r) => r.tanggal >= besokIso && r.status_booking !== "dibatalkan")
        .sort((a, b) => (a.tanggal + a.jam_mulai).localeCompare(b.tanggal + b.jam_mulai));
      if (!rows.length) {
        card.appendChild(MugenUI.el("h2", {}, "Akan Datang"));
        card.appendChild(MugenUI.emptyState("Belum ada booking yang akan datang."));
        return;
      }
      let tanggalTerakhir = null;
      rows.forEach((r) => {
        if (r.tanggal !== tanggalTerakhir) {
          tanggalTerakhir = r.tanggal;
          card.appendChild(MugenUI.el("div", { class: "booking-day-header" },
            `${namaHariDariIso(r.tanggal)}, ${MugenUI.namaTanggalIndo(r.tanggal)}`));
        }
        card.appendChild(bookingCard(r, null));
      });
    }

    const cached = _ambilDariCacheBarberTab("akan_datang", userId, url);
    if (cached) renderData(cached);

    // Pola sama persis suntikBarisHariIni() di atas -- "Akan Datang"
    // meliputi RENTANG tanggal (bukan satu hari), jadi filternya tanggal
    // >= besok (bukan tanggal === hari ini).
    let _dataMentahSaatIni = null;
    function suntikBarisAkanDatang(baris) {
      if (!Array.isArray(_dataMentahSaatIni)) return false;
      if (baris.tanggal < besokIso) return true; // sudah lewat/hari ini -- bukan rentang tab ini
      const idx = _dataMentahSaatIni.findIndex((r) => r.id === baris.id);
      if (idx >= 0) _dataMentahSaatIni[idx] = baris;
      else _dataMentahSaatIni.push(baris);
      _simpanKeCacheBarberTab("akan_datang", userId, url, _dataMentahSaatIni);
      renderData(_dataMentahSaatIni);
      return true;
    }

    // Pola sama persis renderBarberHariIni() di atas.
    async function muatUlang({ silent = false } = {}) {
      if (!silent && !card.children.length) card.appendChild(MugenUI.skeleton("card", { lines: 4 }));
      try {
        const data = await MugenApi.get(url, { useCache: true });
        if (!data.__offline) {
          _simpanKeCacheBarberTab("akan_datang", userId, url, data);
          _dataMentahSaatIni = data;
        }
        renderData(data);
      } catch (e) {
        if (!card.children.length) { card.innerHTML = ""; card.appendChild(MugenUI.errorState(e.message)); }
      }
    }
    _bookingQuietReload = muatUlang;
    _bookingSuntikBaris = suntikBarisAkanDatang;
    muatUlang({ silent: !!cached });
  }

  // ================= Tab "Semua Booking" =================
  async function renderBarberSemuaBooking(root) {
    const card = MugenUI.el("div", { class: "card" });
    root.appendChild(card);
    const today = new Date();
    const selBulan = MugenUI.el("select");
    for (let m = 1; m <= 12; m++) selBulan.appendChild(MugenUI.el("option", { value: String(m) }, MugenUI.namaBulan(m)));
    selBulan.value = String(today.getMonth() + 1);
    const selTahun = MugenUI.el("select");
    for (let y = today.getFullYear() - 1; y <= today.getFullYear() + 1; y++) selTahun.appendChild(MugenUI.el("option", { value: String(y) }, String(y)));
    selTahun.value = String(today.getFullYear());
    root.insertBefore(MugenUI.el("div", { class: "row", style: "flex:none;margin-bottom:14px;" }, [MugenUI.pilPeriode(selBulan, selTahun)]), card);
    const userId = MugenState.getUser().id;

    function renderData(data) {
      card.innerHTML = "";
      // AUDIT SINKRONISASI: sebelumnya __offline TIDAK pernah dicek di
      // seluruh halaman ini walau semua fetch memakai useCache:true --
      // kalau jaringan sempat putus sesaat, halaman diam-diam menampilkan
      // data cache lokal LAMA tanpa tanda apa pun, persis gejala "kadang
      // sinkron kadang tidak" yang dilaporkan. Sekarang tiap fetch di
      // halaman ini menampilkan offlineBanner kalau datanya bukan dari
      // server yang baru saja dipanggil.
      if (data.__offline) card.appendChild(MugenUI.offlineBanner(data.__cachedAt));
      // PERMINTAAN Owner: nomor WhatsApp customer TIDAK ditampilkan ke
      // akun Barber -- tab ini ("Semua Booking") satu-satunya pemakai
      // bookingTable() yang EKSKLUSIF Barber, jadi withWhatsapp:false
      // HANYA di sini (Booking List/Calendar milik Owner/Admin di bawah
      // tetap default true). Backend /api/booking/mine juga sudah tidak
      // mengirim field ini sama sekali (lihat routers/booking.py::
      // booking_saya()) -- ini lapis tampilan kedua.
      card.appendChild(bookingTable(_urutkanTerbaruDiAtas(Array.isArray(data) ? data : []), { withBarber: false, withWhatsapp: false }));
    }

    // PERMINTAAN Owner (suntik diam-diam push "booking_baru" -- lihat
    // catatan panjang _bookingSuntikBaris di atas): BEDA dari 2 tab di
    // atas, cache tab ini dikunci per kombinasi bulan/tahun lewat `url`
    // (dihitung ulang tiap panggil, SAMA seperti load() di bawah) --
    // bukan satu closure cache tunggal, jadi suntik di sini bekerja
    // LANGSUNG terhadap cache kombinasi bulan/tahun yang SEDANG tampil.
    function suntikBarisSemuaBooking(baris) {
      const [tahunBaris, bulanBaris] = String(baris.tanggal || "").split("-").map(Number);
      if (tahunBaris !== Number(selTahun.value) || bulanBaris !== Number(selBulan.value)) return true; // bukan bulan/tahun yang sedang dilihat -- tidak usah apa-apa
      const url = `/api/booking/mine?tahun=${selTahun.value}&bulan=${selBulan.value}`;
      const cached = _ambilDariCacheBarberTab("semua_booking", userId, url);
      if (!Array.isArray(cached)) return false; // belum ada cache utk kombinasi ini -- minta fallback fetch ulang
      const idx = cached.findIndex((r) => r.id === baris.id);
      if (idx >= 0) cached[idx] = baris;
      else cached.push(baris);
      _simpanKeCacheBarberTab("semua_booking", userId, url, cached);
      renderData(cached);
      return true;
    }

    // Pola stale-while-revalidate -- lihat catatan panjang di
    // renderBarberHariIni(). Cache dikunci per kombinasi bulan/tahun lewat
    // `url` (ganti filter = cache miss = skeleton SEKALI untuk kombinasi
    // itu, balik ke kombinasi yang sudah pernah dibuka = instan lagi).
    // {silent:true} (dipanggil refreshDiamDiam() saat push "booking_baru"
    // masuk) TIDAK PERNAH menampilkan skeleton -- lihat _bookingQuietReload.
    async function load({ silent = false } = {}) {
      const url = `/api/booking/mine?tahun=${selTahun.value}&bulan=${selBulan.value}`;
      const cached = _ambilDariCacheBarberTab("semua_booking", userId, url);
      if (cached) renderData(cached);
      else if (!silent) { card.innerHTML = ""; card.appendChild(MugenUI.skeleton("table", { cols: 9, rows: 4 })); }
      try {
        const data = await MugenApi.get(url, { useCache: true });
        if (!data.__offline) _simpanKeCacheBarberTab("semua_booking", userId, url, data);
        renderData(data);
      } catch (e) {
        if (!cached && !silent) { card.innerHTML = ""; card.appendChild(MugenUI.errorState(e.message)); }
      }
    }
    selBulan.addEventListener("change", () => load());
    selTahun.addEventListener("change", () => load());
    _bookingQuietReload = load;
    _bookingSuntikBaris = suntikBarisSemuaBooking;
    load();
  }

  async function renderBarberTabs(root) {
    const tabItems = [
      { key: "Hari Ini", label: "Hari Ini" },
      { key: "Akan Datang", label: "Akan Datang" },
      { key: "Semua Booking", label: "Semua Booking" },
    ];
    const body = MugenUI.el("div");

    async function renderBody(activeTab) {
      body.innerHTML = "";
      _bookingQuietReload = null; // reset -- tab lama (kalau ada) tidak lagi aktif
      if (activeTab === "Hari Ini") await renderBarberHariIni(body);
      else if (activeTab === "Akan Datang") await renderBarberAkanDatang(body);
      else if (activeTab === "Semua Booking") await renderBarberSemuaBooking(body);
    }

    const tabsCtl = MugenUI.tabs(tabItems, { onChange: renderBody });
    tabsCtl.bar.classList.add("bk-tabs-pipih");   // pil tab Booking lebih pipih (ukuran font tetap)
    root.appendChild(tabsCtl.bar);
    root.appendChild(body);
    requestAnimationFrame(tabsCtl.moveIndicator);

    renderBody(tabsCtl.active);
  }

  // PERMINTAAN Owner: begitu booking (sumber apa pun -- Booking Mandiri
  // ATAU Booking List yang sudah ada) jadi LUNAS:
  // 1. Tab "Transaksi Hari Ini" POS disuntik SATU baris baru diam-diam
  //    (TANPA refresh/skeleton) KALAU sedang/sudah pernah dimuat sesi ini.
  // 2. Dashboard (Owner & Barber) disegarkan di LATAR BELAKANG (bukan
  //    suntik satu baris -- Dashboard isinya angka AGREGAT/komisi yang
  //    HARUS dihitung backend, bukan dijumlah sendiri di JS) supaya begitu
  //    nanti BENAR-BENAR dibuka, angkanya sudah mutakhir TANPA skeleton.
  // Rekap > Transaksi SENGAJA TIDAK ikut di sini -- tabel itu murni dari
  // Input Data (lihat input_data.js), SAMA SEKALI tidak terkait booking/POS
  // (lihat database.py::tambah_transaksi(), satu-satunya penulis tabel
  // `transaksi`), jadi tidak ada apa pun untuk disuntik/disegarkan.
  // Module page lain (PagePos/PageDashboardOwner/PageDashboardBarber)
  // lazy-loaded (lihat page_loader.js), jadi guard `typeof X !== "undefined"`
  // WAJIB (pola SAMA seperti app.js memanggil MugenBookingNotif) -- no-op
  // aman kalau modul itu belum pernah dibuka sesi ini.
  function _suntikBookingLunasKeHalamanLain(booking) {
    if (!booking || booking.status_pembayaran !== "terverifikasi") return;
    if (typeof PagePos !== "undefined" && typeof PagePos.suntikBookingLunas === "function") {
      PagePos.suntikBookingLunas(booking);
    }
    if (typeof PageDashboardOwner !== "undefined") PageDashboardOwner.refreshDiamDiam();
    if (typeof PageDashboardBarber !== "undefined") PageDashboardBarber.refreshDiamDiam();
  }

  // ================= TAB: Booking Mandiri (PERMINTAAN Owner -- kasir
  // mencatat customer WALK-IN langsung, bukan lewat wizard publik) =================
  async function renderBookingMandiri(body) {
    const userId = MugenState.getUser().id;
    let pengaturan;
    if (_cacheMandiriPengaturan && _cacheMandiriPengaturan.userId === userId) {
      pengaturan = _cacheMandiriPengaturan.data;
    } else {
      body.appendChild(MugenUI.skeleton("card", { lines: 6 }));
      try {
        pengaturan = await MugenApi.get("/api/booking/mandiri/pengaturan");
      } catch (e) {
        body.innerHTML = "";
        body.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
        return;
      }
      body.innerHTML = "";
      _cacheMandiriPengaturan = { userId, data: pengaturan };
    }
    _jalankanFormMandiri(body, pengaturan);
  }

  const _HARI_KEY_MANDIRI = ["minggu", "senin", "selasa", "rabu", "kamis", "jumat", "sabtu"]; // index = Date.getDay()
  const _HARI_LABEL_MANDIRI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

  function _jalankanFormMandiri(bodyAsli, pengaturan) {
    // RESTYLE Booking Mandiri (PERMINTAAN Owner, tampilan saja): seluruh form
    // dibungkus satu kartu .bm-form; tidak ada logika/API yang berubah.
    // PERBAIKAN Booking Mandiri (PERMINTAAN Owner, sesuai gambar referensi; tanpa nomor langkah): kiri = form per bagian
    // (Data Customer / Pilih Barber / Pilih Layanan / Pilih Jadwal / Metode Pembayaran), kanan = kartu "Ringkasan Booking"
    // yang terisi langsung saat user memilih (customer, barber, layanan+harga, tanggal, jam, metode, total) + tombol Buat Booking.
    // Logika/API (state, slot, libur barber, kirim booking) TIDAK berubah -- hanya tampilan dan ringkasan.
    const layout = MugenUI.el("div", { class: "bm-layout" });
    bodyAsli.appendChild(layout);
    // PERMINTAAN Owner: di layar lebar (tablet/desktop) halaman ini muat SATU layar seperti POS -- tingginya dipatok sisa
    // tinggi jendela; hanya daftar Layanan (dan isi ringkasan bila panjang) yang digulir. Di layar sempit/pendek: gulir biasa.
    let _pengamatLayout = null;
    function aturTinggiLayout() {
      if (!layout.isConnected) {
        window.removeEventListener("resize", aturTinggiLayout);
        if (_pengamatLayout) { _pengamatLayout.disconnect(); _pengamatLayout = null; }
        return;
      }
      // Tinggi = sisa tinggi area konten (penggulir) di bawah posisi layout, dikurangi padding bawah penggulir dan margin
      // kotak hasil (16px). Memakai tinggi area konten (bukan tinggi jendela) supaya tetap pas walau ada elemen lain
      // (pita/banner) di luar area konten.
      const penggulir = layout.closest(".content") || document.querySelector(".content");
      let sisa;
      if (penggulir) {
        const atas = layout.getBoundingClientRect().top - penggulir.getBoundingClientRect().top + penggulir.scrollTop;
        sisa = penggulir.clientHeight - atas - (parseFloat(getComputedStyle(penggulir).paddingBottom) || 0) - 16;
      } else {
        sisa = window.innerHeight - layout.getBoundingClientRect().top - 32;
      }
      layout.style.setProperty("--bm-tinggi", Math.max(480, Math.round(sisa)) + "px");
    }
    window.addEventListener("resize", aturTinggiLayout);
    requestAnimationFrame(() => {
      aturTinggiLayout();
      // Hitung ulang kalau tinggi elemen DI ATAS layout (judul, tab bar, banner) atau area konten berubah belakangan.
      const penggulir = layout.closest(".content") || document.querySelector(".content");
      if (typeof ResizeObserver === "undefined" || !penggulir || !layout.isConnected) return;
      _pengamatLayout = new ResizeObserver(() => aturTinggiLayout());
      _pengamatLayout.observe(penggulir);
      for (let node = layout; node && node !== penggulir; node = node.parentElement) {
        for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) _pengamatLayout.observe(sib);
      }
    });
    setTimeout(aturTinggiLayout, 350);
    const body = MugenUI.el("div", { class: "card bm-form" });
    layout.appendChild(body);
    const seksi = (judul, ket = "") => MugenUI.el("div", { class: "bm-seksi" }, [
      MugenUI.el("h3", {}, judul), ...(ket ? [MugenUI.el("span", { class: "bm-ket" }, ket)] : []),
    ]);
    const lbl = (teks, { wajib = false, ket = "" } = {}) => MugenUI.el("label", { class: "bm-label" }, [
      teks,
      ...(wajib ? [MugenUI.el("span", { class: "bm-wajib" }, " *")] : []),
      ...(ket ? [MugenUI.el("span", { class: "bm-ket" }, " " + ket)] : []),
    ]);
    const metodeAktif = pengaturan.metode_aktif || [];
    const metodeNama = pengaturan.metode_nama || {};
    const hariOperasional = pengaturan.hari_operasional || _HARI_KEY_MANDIRI;
    const minDate = MugenUI.isoHariIniWib();
    const maxDate = MugenUI.tambahHariWib(minDate, pengaturan.maksimal_hari_kedepan || 30);
    const tokoLiburSet = new Set(pengaturan.toko_libur_tanggal || []);

    const state = {
      barberId: null, serviceIds: new Set(), tanggal: null, jam: null,
      metode: null, channel: null, bankCode: null,
    };
    // PERMINTAAN Owner (laporan device tablet): tanggal Barber Holiday
    // TIDAK boleh bisa dipilih di kalender (bukan cuma pesan belakangan
    // di langkah jam) -- di-fetch ulang tiap kali Barber/bulan ganti.
    let liburBarber = { cuti: false, tanggal_libur: [] };
    let liburFetchKey = null;
    async function muatLiburBarber(y, m) {
      if (!state.barberId) { liburBarber = { cuti: false, tanggal_libur: [] }; liburFetchKey = null; return; }
      const key = `${state.barberId}|${y}-${m}`;
      if (key === liburFetchKey) return;
      liburFetchKey = key;
      try {
        liburBarber = await MugenApi.get(`/api/booking/mandiri/libur?barber_id=${state.barberId}&tahun=${y}&bulan=${m + 1}`);
      } catch (e) {
        liburBarber = { cuti: false, tanggal_libur: [] };
      }
    }

    body.appendChild(MugenUI.el("div", { class: "bm-head" }, [
      MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.calendar }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Booking Mandiri"),
        MugenUI.el("div", { class: "subtitle" }, "Catat customer walk-in langsung -- slot otomatis tertutup begitu booking ini dibuat."),
      ]),
    ]));

    const errorBox = MugenUI.el("div", { class: "login-error" });

    const inputNama = MugenUI.el("input", { type: "text", placeholder: "Nama customer" });
    const inputWa = MugenUI.el("input", { type: "text", placeholder: "08xxxxxxxxxx (boleh kosong)" });
    body.appendChild(seksi("Data Customer"));
    body.appendChild(MugenUI.el("div", { class: "bm-grid2" }, [
      MugenUI.el("div", {}, [lbl("Nama Customer", { wajib: true }), MugenUI.selectIcon(MugenIcons.user, inputNama)]),
      MugenUI.el("div", {}, [lbl("No. WhatsApp", { ket: "(Opsional)" }), MugenUI.selectIcon(MugenIcons.whatsapp, inputWa)]),
    ]));

    // Label/ikon/keterangan kartu metode (tampilan saja -- nilai `metode` yang dikirim ke server TIDAK berubah).
    const TAMPIL_METODE = {
      bayar_nanti: { label: "Bayar Nanti", ket: "Pembayaran dilakukan di kasir", ikon: MugenIcons.bayarNanti },
      gateway: { label: "Payment Gateway", ket: "Bayar online (QRIS / VA)", ikon: MugenIcons.kartuBayar },
      qris: { label: "QRIS Manual", ket: "Scan QR di kasir", ikon: MugenIcons.qris },
      cash: { label: "Cash", ket: "Bayar tunai di kasir", ikon: MugenIcons.cash },
    };

    // ---- Kartu "Ringkasan Booking" (kanan): diperbarui lewat renderRingkasan() tiap pilihan berubah ----
    const HARI_PANJANG = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
    function tanggalPanjang(iso) {
      if (!iso) return "-";
      const [y, m, d] = iso.split("-").map(Number);
      return `${HARI_PANJANG[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${d} ${MugenUI.namaBulan(m)} ${y}`;
    }
    const barisRingkasan = (ikon, judul) => {
      const nilai = MugenUI.el("div", { class: "bm-ring-nilai" });
      return { nilai, el: MugenUI.el("div", { class: "bm-ring-baris" }, [
        MugenUI.el("span", { class: "bm-ring-ikon", html: ikon }),
        MugenUI.el("div", { class: "bm-ring-isi" }, [MugenUI.el("small", {}, judul), nilai]),
      ]) };
    };
    const rCustomer = barisRingkasan(MugenIcons.user, "Customer");
    const rBarber = barisRingkasan(MugenIcons.gunting, "Barber");
    const rLayanan = barisRingkasan(MugenIcons.layers, "Layanan");
    const rTanggal = barisRingkasan(MugenIcons.calendar, "Tanggal");
    const rJam = barisRingkasan(MugenIcons.clock, "Jam");
    const rMetode = barisRingkasan(MugenIcons.kartuBayar, "Metode Pembayaran");
    const totalNilai = MugenUI.el("strong", {}, "Rp 0");
    const btnSubmit = MugenUI.el("button", { class: "btn-primary bm-submit", type: "button" }, [
      MugenUI.el("span", { class: "bm-submit-ikon", html: MugenIcons.calendar }), "Buat Booking",
    ]);
    layout.appendChild(MugenUI.el("div", { class: "card bm-ringkasan" }, [
      MugenUI.el("div", { class: "bm-ring-kepala" }, [
        MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.calendar }), MugenUI.el("h3", {}, "Ringkasan Booking"),
      ]),
      MugenUI.el("div", { class: "bm-ring-badan" }, [rCustomer.el, rBarber.el, rLayanan.el, rTanggal.el, rJam.el, rMetode.el]),
      MugenUI.el("div", { class: "bm-ring-total" }, [MugenUI.el("span", {}, "Total Harga"), totalNilai]),
      MugenUI.el("div", { class: "bm-ring-aksi" }, [errorBox, btnSubmit]),
    ]));
    function renderRingkasan() {
      const nama = (inputNama.value || "").trim();
      rCustomer.nilai.textContent = nama || "-";
      const barber = (pengaturan.barbers || []).find((b) => b.id === state.barberId);
      rBarber.nilai.textContent = barber ? barber.nama : "-";
      const dipilih = (pengaturan.services || []).filter((sv) => state.serviceIds.has(sv.id));
      rLayanan.nilai.innerHTML = "";
      if (!dipilih.length) rLayanan.nilai.textContent = "-";
      for (const sv of dipilih) {
        rLayanan.nilai.appendChild(MugenUI.el("div", { class: "bm-ring-layanan" }, [
          MugenUI.el("span", {}, sv.nama), MugenUI.el("span", {}, MugenUI.formatRupiah(sv.harga)),
        ]));
      }
      rTanggal.nilai.textContent = state.tanggal ? tanggalPanjang(state.tanggal) : "-";
      rJam.nilai.textContent = state.jam || "-";
      let teksMetode = "-";
      if (state.metode) {
        const t = TAMPIL_METODE[state.metode];
        teksMetode = t ? t.label : (metodeNama[state.metode] || state.metode);
        if (state.metode === "gateway" && state.channel === "va") {
          const bankAktif = pengaturan.snap_va_bank_aktif || {};
          teksMetode += " – VA" + (state.bankCode ? " " + MugenUI.bankNamaLengkap(state.bankCode, bankAktif[state.bankCode]) : "");
        } else if (state.metode === "gateway" && state.channel) {
          teksMetode += " – QRIS";
        }
      }
      rMetode.nilai.textContent = teksMetode;
      totalNilai.textContent = MugenUI.formatRupiah(dipilih.reduce((a, sv) => a + Number(sv.harga || 0), 0));
    }
    inputNama.addEventListener("input", renderRingkasan);

    body.appendChild(seksi("Pilih Barber"));
    // Barber = deretan tombol pilihan (bukan dropdown); pilihan tunggal, yang terpilih bertanda centang.
    const barberBox = MugenUI.el("div", { class: "bm-chip-baris" });
    const chipBarber = new Map();
    function tandaiBarber(id) {
      for (const [bid, chip] of chipBarber) chip.classList.toggle("selected", bid === id);
    }
    async function pilihBarber(id) {
      state.barberId = id; state.tanggal = null; state.jam = null;
      tandaiBarber(id);
      renderRingkasan();
      await muatLiburBarber(calendarShown.getFullYear(), calendarShown.getMonth());
      renderKalender(); renderSlotBox();
    }
    for (const b of (pengaturan.barbers || [])) {
      const chip = MugenUI.el("button", { type: "button", class: "bm-chip" }, [
        MugenUI.el("span", { class: "bm-chip-cek", html: MugenIcons.check || "✓" }), MugenUI.el("span", {}, b.nama),
      ]);
      chip.addEventListener("click", () => pilihBarber(b.id));
      chipBarber.set(b.id, chip);
      barberBox.appendChild(chip);
    }
    body.appendChild(barberBox);
    if (!(pengaturan.barbers || []).length) body.appendChild(MugenUI.el("div", { class: "subtitle" }, "Belum ada barber aktif."));

    // Daftar layanan = SATU-SATUNYA bagian yang bisa digulir di layar lebar (halaman tetap muat satu layar, seperti POS).
    const blokLayanan = MugenUI.el("div", { class: "bm-blok-layanan" });
    blokLayanan.appendChild(seksi("Pilih Layanan", "(pilih satu atau lebih)"));
    const serviceGrid = MugenUI.el("div", { class: "bm-svc-grid" });
    for (const s of (pengaturan.services || [])) {
      const card = MugenUI.el("button", { type: "button", class: "bm-svc" }, [
        MugenUI.el("span", { class: "bm-cek", html: MugenIcons.check || "✓" }),
        MugenUI.el("span", { class: "bm-svc-teks" }, [
          MugenUI.el("strong", {}, s.nama),   // PERMINTAAN Owner: kartu layanan TANPA harga (harga tetap di Ringkasan Booking)
        ]),
      ]);
      card.addEventListener("click", () => {
        if (state.serviceIds.has(s.id)) state.serviceIds.delete(s.id); else state.serviceIds.add(s.id);
        card.classList.toggle("selected");
        renderRingkasan();
        renderSlotBox();
      });
      serviceGrid.appendChild(card);
    }
    blokLayanan.appendChild(serviceGrid);
    if (!(pengaturan.services || []).length) blokLayanan.appendChild(MugenUI.el("div", { class: "subtitle" }, "Belum ada service aktif."));
    body.appendChild(blokLayanan);

    const calCard = MugenUI.el("div", { class: "bm-calendar" });
    const slotBox = MugenUI.el("div");
    slotBox.className = "bm-slotbox";
    body.appendChild(seksi("Pilih Jadwal"));
    body.appendChild(MugenUI.el("div", { class: "bm-grid-tj" }, [
      MugenUI.el("div", {}, [calCard]),
      MugenUI.el("div", {}, [slotBox]),
    ]));
    let calendarShown = new Date();
    function renderKalender() {
      calCard.innerHTML = "";
      const y = calendarShown.getFullYear(), m = calendarShown.getMonth();
      const nav = MugenUI.el("div", { class: "bm-calendar-nav" });
      const btnPrev = MugenUI.el("button", { type: "button" }, "‹");
      const btnNext = MugenUI.el("button", { type: "button" }, "›");
      btnPrev.addEventListener("click", async () => {
        calendarShown = new Date(y, m - 1, 1);
        await muatLiburBarber(calendarShown.getFullYear(), calendarShown.getMonth());
        renderKalender();
      });
      btnNext.addEventListener("click", async () => {
        calendarShown = new Date(y, m + 1, 1);
        await muatLiburBarber(calendarShown.getFullYear(), calendarShown.getMonth());
        renderKalender();
      });
      nav.appendChild(btnPrev);
      nav.appendChild(MugenUI.el("div", {}, `${MugenUI.namaBulan(m + 1)} ${y}`));
      nav.appendChild(btnNext);
      calCard.appendChild(nav);
      if (state.barberId && liburBarber.cuti) {
        calCard.appendChild(MugenUI.el("div", { class: "subtitle" }, "Barber ini sedang Cuti -- pilih Barber lain."));
        return;
      }
      const tanggalLiburSet = new Set(liburBarber.tanggal_libur || []);
      const grid = MugenUI.el("div", { class: "bm-calendar-grid" });
      for (const h of ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"]) grid.appendChild(MugenUI.el("div", { class: "bm-calendar-dow" }, h));
      const firstDay = new Date(y, m, 1);
      const startOffset = (firstDay.getDay() + 6) % 7; // minggu mulai Senin
      const jumlahHari = new Date(y, m + 1, 0).getDate();
      for (let i = 0; i < startOffset; i++) grid.appendChild(MugenUI.el("div", { class: "bm-calendar-cell empty" }));
      for (let d = 1; d <= jumlahHari; d++) {
        const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        const diluarRentang = iso < minDate || iso > maxDate;
        const hariIni = _HARI_KEY_MANDIRI[new Date(y, m, d).getDay()];
        const bukanHariOperasional = !hariOperasional.includes(hariIni);
        const tokoLibur = tokoLiburSet.has(iso);
        const barberLibur = tanggalLiburSet.has(iso);
        const nonaktif = diluarRentang || bukanHariOperasional || tokoLibur || barberLibur;
        const cell = MugenUI.el("button", {
          type: "button", class: "bm-calendar-cell" + (nonaktif ? " disabled" : "") + (iso === state.tanggal ? " selected" : ""),
        }, String(d));
        if (nonaktif) cell.disabled = true;
        else cell.addEventListener("click", () => { state.tanggal = iso; state.jam = null; renderKalender(); renderSlotBox(); });
        grid.appendChild(cell);
      }
      calCard.appendChild(grid);
    }
    renderKalender();

    // PERMINTAAN Owner: ketersediaan slot jam SELALU fetch fresh (TIDAK
    // di-cache) tiap kali Barber/tanggal/Service berubah -- beda dari
    // shell form (_cacheMandiriPengaturan) di atas.
    // PERMINTAAN Owner: kotak "Pilih Waktu" SELALU tampil (tidak menunggu tanggal dipilih) -- sebelum Barber/Service/tanggal
    // lengkap, jam-jamnya tampil redup (dibuat dari jam buka/tutup + interval di pengaturan); begitu lengkap, diganti
    // ketersediaan nyata dari server.
    function jamJamBawaan() {
      const mnt = (hhmm) => { const [h, m] = String(hhmm || "").split(":").map(Number); return h * 60 + (m || 0); };
      const buka = mnt(pengaturan.jam_buka || "10:00"), tutup = mnt(pengaturan.jam_tutup || "20:00");
      const langkah = Math.max(5, Number(pengaturan.interval_menit) || 60);
      const hasil = [];
      for (let t = buka; t < tutup && hasil.length < 48; t += langkah) {
        hasil.push(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
      }
      return hasil;
    }
    let urutanSlot = 0;
    function isiSlotBox(isiEl) {
      slotBox.innerHTML = "";
      slotBox.appendChild(MugenUI.el("div", { class: "bm-slot-judul" }, "Pilih Waktu"));
      slotBox.appendChild(isiEl);
      slotBox.appendChild(MugenUI.el("div", { class: "bm-slot-legenda" }, [
        MugenUI.el("span", { class: "bm-legenda-tersedia" }), "Tersedia", MugenUI.el("span", { class: "bm-legenda-terisi" }), "Terisi",
      ]));
    }
    async function renderSlotBox() {
      state.jam = null;
      renderRingkasan();
      const urutan = ++urutanSlot;
      if (!state.barberId || !state.tanggal || !state.serviceIds.size) {
        const grid = MugenUI.el("div", { class: "book-slot-grid" });
        for (const jam of jamJamBawaan()) {
          grid.appendChild(MugenUI.el("button", { type: "button", class: "book-slot-btn book-slot-closed bm-slot-tunggu", disabled: "disabled" }, jam));
        }
        isiSlotBox(grid);   // PERMINTAAN Owner: tanpa tulisan petunjuk -- jam redup saja sampai pilihan lengkap
        return;
      }
      isiSlotBox(MugenUI.skeleton("line", { width: "60%" }));
      let data;
      try {
        data = await MugenApi.get(
          `/api/booking/mandiri/slot?barber_id=${state.barberId}&tanggal=${state.tanggal}&service_ids=${Array.from(state.serviceIds).join(",")}`,
        );
      } catch (e) {
        if (urutan !== urutanSlot) return;
        isiSlotBox(MugenUI.el("div", { class: "login-error" }, e.detail && e.detail.detail ? e.detail.detail : e.message));
        return;
      }
      if (urutan !== urutanSlot) return;   // pilihan berubah lagi selagi menunggu -- abaikan jawaban lama
      if (data.barber_libur) {
        isiSlotBox(MugenUI.el("div", { class: "subtitle" }, "Barber libur di tanggal ini -- pilih tanggal/barber lain."));
        return;
      }
      const daftarJam = data.slots || [];
      if (!daftarJam.length) {
        isiSlotBox(MugenUI.el("div", { class: "subtitle" }, "Tidak ada jam tersedia di tanggal ini."));
        return;
      }
      const jamGrid = MugenUI.el("div", { class: "book-slot-grid" });
      for (const sl of daftarJam) {
        const tersedia = sl.status === "available";
        // BUGFIX (laporan Owner, device tablet, tenant mugen -- jam tidak bisa dipilih SAMA SEKALI): MugenUI.el() memanggil
        // node.setAttribute(k, v) TANPA PANDANG BULU -- `disabled: undefined` tetap memasang atribut disabled dan SEMUA
        // tombol jam ikut ter-disable. Attrs di bawah TIDAK PERNAH menyertakan key "disabled" kalau tersedia (pola SAMA
        // PERSIS book_public.js).
        const attrs = { type: "button", class: "book-slot-btn book-slot-" + sl.status + (sl.jam === state.jam ? " selected" : "") };
        if (!tersedia) attrs.disabled = "disabled";
        const btn = MugenUI.el("button", attrs, sl.jam);
        if (tersedia) {
          btn.addEventListener("click", () => {
            state.jam = sl.jam;
            for (const el of jamGrid.children) el.classList.remove("selected");
            btn.classList.add("selected");
            renderRingkasan();
          });
        }
        jamGrid.appendChild(btn);
      }
      isiSlotBox(jamGrid);
    }
    renderSlotBox();

    body.appendChild(seksi("Metode Pembayaran"));
    const metodeBox = MugenUI.el("div", { class: "bm-opsi-grid" });
    const labelChannel = lbl("Pilih Channel Pembayaran", { wajib: true });
    const channelBox = MugenUI.el("div", { class: "bm-opsi-grid bm-opsi-grid--2" });
    const labelBank = lbl("Pilih Bank Virtual Account", { wajib: true });
    const bankBox = MugenUI.el("div", { class: "bm-opsi-grid bm-bank-grid" });
    labelChannel.style.display = "none"; labelBank.style.display = "none";
    body.appendChild(metodeBox);
    body.appendChild(labelChannel);
    body.appendChild(channelBox);
    body.appendChild(labelBank);
    body.appendChild(bankBox);
    // Kartu pilihan radio (tampilan): titik radio + ikon + judul/keterangan.
    const kartuOpsi = (ikon, judul, ket, extraClass = "") => MugenUI.el("button", { type: "button", class: "bm-opsi " + extraClass }, [
      MugenUI.el("span", { class: "bm-radio" }),
      ...(ikon instanceof Node ? [ikon] : ikon ? [MugenUI.el("span", { class: "bm-opsi-ikon", html: ikon })] : []),
      MugenUI.el("span", { class: "bm-opsi-teks" }, [MugenUI.el("strong", {}, judul), ...(ket ? [MugenUI.el("small", {}, ket)] : [])]),
    ]);

    function renderChannelBox() {
      channelBox.innerHTML = ""; bankBox.innerHTML = "";
      labelChannel.style.display = state.metode === "gateway" ? "" : "none";
      labelBank.style.display = state.metode === "gateway" && state.channel === "va" ? "" : "none";
      if (state.metode !== "gateway") return;
      for (const c of (pengaturan.snap_channel_aktif || [])) {
        const btn = kartuOpsi(c === "va" ? MugenIcons.bank : MugenIcons.qris, c === "va" ? "Virtual Account" : "QRIS", "");
        if (c === state.channel) btn.classList.add("selected");
        btn.addEventListener("click", () => { state.channel = c; state.bankCode = null; renderChannelBox(); renderRingkasan(); });
        channelBox.appendChild(btn);
      }
      if (state.channel !== "va") return;
      const bankAktif = pengaturan.snap_va_bank_aktif || {};
      for (const kode of Object.keys(bankAktif)) {
        const card = kartuOpsi(MugenUI.bankLogoBadge(kode), MugenUI.bankNamaLengkap(kode, bankAktif[kode]), "", "bm-bank" + (state.bankCode === kode ? " selected" : ""));
        card.addEventListener("click", () => {
          state.bankCode = kode;
          for (const el of bankBox.children) el.classList.remove("selected");
          card.classList.add("selected");
          renderRingkasan();
        });
        bankBox.appendChild(card);
      }
    }

    const opsiMetode = [{ metode: "bayar_nanti" }];
    for (const m of metodeAktif) opsiMetode.push({ metode: m });
    for (const opsi of opsiMetode) {
      const t = TAMPIL_METODE[opsi.metode] || { label: metodeNama[opsi.metode] || opsi.metode, ket: "", ikon: MugenIcons.kartuBayar };
      const btn = kartuOpsi(t.ikon, t.label, t.ket);
      btn.addEventListener("click", () => {
        state.metode = opsi.metode; state.channel = null; state.bankCode = null;
        for (const el of metodeBox.children) el.classList.remove("selected");
        btn.classList.add("selected");
        renderChannelBox();
        renderRingkasan();
      });
      metodeBox.appendChild(btn);
    }

    const hasilBox = MugenUI.el("div", { style: "margin-top:16px;" });
    bodyAsli.appendChild(hasilBox);
    renderRingkasan();

    btnSubmit.addEventListener("click", async () => {
      errorBox.textContent = "";
      if (!(inputNama.value || "").trim()) { errorBox.textContent = "Nama customer wajib diisi."; return; }
      if (!state.barberId) { errorBox.textContent = "Pilih Barber terlebih dahulu."; return; }
      if (!state.serviceIds.size) { errorBox.textContent = "Pilih minimal satu Service."; return; }
      if (!state.tanggal || !state.jam) { errorBox.textContent = "Pilih tanggal & jam booking."; return; }
      if (!state.metode) { errorBox.textContent = "Pilih metode pembayaran."; return; }
      if (state.metode === "gateway" && !state.channel) { errorBox.textContent = "Pilih channel pembayaran (QRIS/VA)."; return; }
      if (state.metode === "gateway" && state.channel === "va" && !state.bankCode) { errorBox.textContent = "Pilih bank VA."; return; }
      try {
        const hasil = await MugenUI.withButtonLoading(btnSubmit, () => MugenApi.post("/api/booking/mandiri", {
          barber_id: state.barberId, tanggal: state.tanggal, jam_mulai: state.jam,
          service_ids: Array.from(state.serviceIds), customer_nama: inputNama.value.trim(),
          customer_whatsapp: (inputWa.value || "").trim(), metode_pembayaran: state.metode,
          channel: state.channel, bank_code: state.bankCode,
        }));
        MugenUI.toast("Booking Mandiri dibuat.", "success", { force: true });
        _suntikBookingLunasKeHalamanLain(hasil);
        _tampilkanHasilMandiri(hasilBox, hasil);
        hasilBox.scrollIntoView({ behavior: "smooth", block: "start" });   // hasil ada di bawah layar penuh -- bawa ke tampilan
        resetFormMandiri();
      } catch (e) {
        errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // BUGFIX (laporan Owner: "halaman cuma memberikan keterangan di bawah
    // tanpa reaksi atau kembali default"): setelah booking berhasil dibuat,
    // seluruh form (nama/WA/Barber/Service/tanggal/jam/metode/channel/bank)
    // SEBELUMNYA dibiarkan apa adanya -- staff harus manual mengosongkan
    // tiap field sebelum mencatat customer walk-in berikutnya. Kartu hasil
    // (_tampilkanHasilMandiri() di atas) TETAP ditampilkan sebagai bukti
    // konfirmasi (TIDAK dihapus) -- hanya form input yang kembali ke
    // kondisi awal, siap dipakai lagi.
    function resetFormMandiri() {
      inputNama.value = "";
      inputWa.value = "";
      tandaiBarber(null);
      state.barberId = null;
      state.serviceIds = new Set();
      state.tanggal = null;
      state.jam = null;
      state.metode = null;
      state.channel = null;
      state.bankCode = null;
      liburBarber = { cuti: false, tanggal_libur: [] };
      liburFetchKey = null;
      for (const card of serviceGrid.children) card.classList.remove("selected");
      calendarShown = new Date();
      renderKalender();
      renderSlotBox();
      for (const el of metodeBox.children) el.classList.remove("selected");
      renderChannelBox();
      renderRingkasan();
    }
  }

  // Hasil "Buat Booking" -- metode cash/bayar_nanti/qris cukup ringkasan,
  // metode gateway tampilkan QR/VA + poll status sampai lunas (PERMINTAAN
  // Owner: "perlu generate" QR/VA SAAT ITU JUGA, kasir tunjukkan ke
  // customer di tempat).
  function _tampilkanHasilMandiri(hasilBox, booking) {
    hasilBox.innerHTML = "";
    const nomor = booking.nomor_transaksi || "-";
    const kolom = (judul, isi) => MugenUI.el("div", { class: "bm-sukses-kolom" }, [MugenUI.el("small", {}, judul), isi]);
    hasilBox.appendChild(MugenUI.el("div", { class: "bm-sukses" }, [
      MugenUI.el("div", { class: "bm-sukses-atas" }, [
        MugenUI.el("span", { class: "bm-sukses-ikon", html: MugenIcons.checkCircle }),
        MugenUI.el("div", {}, [
          MugenUI.el("strong", {}, "Booking Berhasil Dibuat"),
          MugenUI.el("div", { class: "subtitle" },
            `Booking walk-in telah dicatat dan slot ${tanggalSingkatBooking(booking.tanggal).replace(/^[^,]+, /, "")}, ${booking.jam_mulai}${booking.nama_barber ? ` untuk barber ${booking.nama_barber}` : ""} sudah tertutup.`),
        ]),
      ]),
      MugenUI.el("div", { class: "bm-sukses-info" }, [
        kolom("No. Transaksi", MugenUI.el("span", { class: "bk-no-pill" }, nomor)),
        kolom("Customer", MugenUI.el("span", {}, booking.customer_nama || "-")),
        kolom("Service", MugenUI.el("span", {}, booking.daftar_service || "-")),
        kolom("Tanggal & Jam", MugenUI.el("span", {}, `${tanggalSingkatBooking(booking.tanggal).replace(/^[^,]+, /, "")}, ${booking.jam_mulai}`)),
      ]),
    ]));
    if (booking.metode_pembayaran !== "gateway") return;
    const qrisBox = MugenUI.el("div", { class: "card", style: "margin-top:10px;text-align:center;" });
    hasilBox.appendChild(qrisBox);
    // Dideklarasikan di scope luar (BUKAN const di dalam renderQris())
    // supaya pollTimer di bawah bisa menampilkan tombol ini begitu 10x
    // percobaan habis -- lihat PERBAIKAN Tombol "Saya Sudah Bayar" di bawah.
    let btnCekStatus;
    function renderQris() {
      qrisBox.innerHTML = "";
      if (booking.channel === "va") {
        qrisBox.appendChild(MugenUI.el("div", { class: "subtitle" }, booking.va_bank_label || "Virtual Account"));
        qrisBox.appendChild(MugenUI.el("div", { style: "font-size:22px;font-weight:700;letter-spacing:1px;" }, booking.va_number || "-"));
      } else if (booking.qr_url) {
        // Desain QRIS Payment Gateway SAMA dengan POS/Booking Online (tanpa efek zoom, teks Inggris) -- lihat MugenUI.qrisKartuGateway().
        qrisBox.appendChild(MugenUI.qrisKartuGateway(booking.qr_url, { zoom: false }).el);
        qrisBox.appendChild(MugenUI.qrisBarisAman());
      } else if (booking.qr_content) {
        const btnBuka = MugenUI.el("button", { type: "button", class: "book-download-qris-btn" }, "Buka Halaman QRIS");
        btnBuka.addEventListener("click", () => window.open(booking.qr_content, "_blank"));
        qrisBox.appendChild(btnBuka);
      }
      qrisBox.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" }, "Tunjukkan ke customer untuk scan/transfer -- status diperbarui otomatis."));
      // PERMINTAAN Owner (audit polling, batasi semua jadi 10 kali
      // percobaan -- ~40 detik, lihat MAKS_PERCOBAAN_POLL di bawah): beda
      // dari booking publik/POS, jalur ini SEBELUMNYA TIDAK PUNYA tombol
      // cek manual sama sekali -- begitu auto-poll berhenti, Kasir tidak
      // punya cara lain selain tutup-buka ulang kartu ini. Tombol ini
      // memanggil ULANG endpoint yang SAMA dipakai auto-poll (GET booking),
      // bukan endpoint baru.
      // PERBAIKAN Tombol "Saya Sudah Bayar" (konsisten di seluruh alur
      // pembayaran): disembunyikan DEFAULT -- selama auto-poll di bawah
      // masih berjalan, tombol manual tidak perlu tampil. Baru ditampilkan
      // (lihat pollTimer di bawah) kalau 10x percobaan habis DAN status
      // terbaru dicek ULANG masih belum terverifikasi/aktif.
      btnCekStatus = MugenUI.el("button", { type: "button", style: "margin-top:8px;display:none;" }, "Cek Status");
      btnCekStatus.addEventListener("click", async () => {
        try {
          const terbaru = await MugenUI.withButtonLoading(btnCekStatus, () => MugenApi.get(`/api/booking/${booking.id}`));
          if (!terapkanStatus(terbaru)) {
            MugenUI.toast("Pembayaran belum terdeteksi.", "error");
          }
        } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
      });
      qrisBox.appendChild(btnCekStatus);
    }
    // Satu titik penerap status SATU-SATUNYA -- dipakai auto-poll DAN
    // tombol "Cek Status" manual, supaya transisi PAID/dibatalkan PERSIS
    // sama dari kedua jalur (pola SAMA PERSIS book_public.js/pos.js).
    // Return true kalau statusnya sudah final (booking tidak lagi aktif
    // menunggu) -- pemanggil TIDAK perlu berbuat apa-apa lagi setelah ini.
    function terapkanStatus(terbaru) {
      if (terbaru.status_pembayaran === "terverifikasi") {
        clearInterval(pollTimer);
        qrisBox.innerHTML = "";
        qrisBox.appendChild(MugenUI.el("div", { style: "font-weight:700;color:var(--accent);" }, "Pembayaran diterima."));
        _suntikBookingLunasKeHalamanLain(terbaru);
        return true;
      }
      if (terbaru.status_booking !== "aktif") {
        clearInterval(pollTimer);
        qrisBox.innerHTML = "";
        qrisBox.appendChild(MugenUI.el("div", { class: "login-error" }, "Booking ini dibatalkan (kedaluwarsa/dibatalkan)."));
        return true;
      }
      return false;
    }
    renderQris();
    // BUGFIX (ditemukan saat audit "apa saja yang memanggil server terus
    // menerus"): sebelumnya TIDAK ADA pengecekan "elemen masih di layar
    // atau tidak" di sini (beda dari SEMUA polling sejenis lain di
    // codebase ini -- book_public.js/pos.js/billing_checkout_shared.js) --
    // begitu kasir membuat Booking Mandiri gateway LAIN sebelum transaksi
    // ini lunas/batal (hasilBox, induk qrisBox, dirender ulang dari nol
    // oleh _tampilkanHasilMandiri()), qrisBox lepas dari DOM tapi interval
    // ini TETAP jalan tiap 4 detik SELAMANYA karena tidak ada yang
    // menghentikannya.
    // BUGFIX PERFORMA (audit "susuri menyeluruh" -- "tambah max-attempts di
    // polling frontend"): guard DOM di atas sudah mencegah polling jalan
    // selamanya kalau kartunya hilang dari layar, TAPI kalau Kasir benar2
    // membiarkan kartu ini terbuka terus (mis. lupa menutup tab), interval
    // ini tetap jalan selamanya setiap 4 detik TANPA batas -- booking
    // gateway kedaluwarsa 15 menit (GATEWAY_EXPIRE_MENIT) setelahnya pun
    // tidak otomatis menghentikan polling kalau tidak ada aksi lain yang
    // memicu batalkan_booking_gateway_kedaluwarsa() di server.
    // REVISI (PERMINTAAN Owner, audit polling lanjutan): batas percobaan
    // diturunkan dari 300 (~20 menit) jadi 10 (~40 detik) SAMA SEPERTI
    // jalur polling lain (POS/billing) -- tombol "Cek Status" manual di
    // atas (baru ditambahkan) jadi fallback begitu auto-poll berhenti,
    // BUKAN mengubah kapan booking dianggap kedaluwarsa (itu tetap murni
    // keputusan server).
    let percobaanPoll = 0;
    const MAKS_PERCOBAAN_POLL = 10;
    // PERBAIKAN (anti request bertumpuk): isPolling mencegah tick ini
    // jalan dobel kalau fetch tick sebelumnya belum selesai. Tombol "Cek
    // Status" HANYA ditampilkan setelah cek status TERBARU (bukan asumsi)
    // tepat di tick ke-11 (sudah habis) masih menunggu/aktif.
    let isPolling = false;
    const pollTimer = setInterval(async () => {
      if (!document.body.contains(qrisBox)) { clearInterval(pollTimer); return; }
      if (isPolling) return;
      isPolling = true;
      try {
        const sudahHabis = ++percobaanPoll > MAKS_PERCOBAAN_POLL;
        if (sudahHabis) clearInterval(pollTimer);
        let terbaru;
        try {
          terbaru = await MugenApi.get(`/api/booking/${booking.id}`);
        } catch (e) {
          if (sudahHabis && btnCekStatus) btnCekStatus.style.display = "";
          return; // abaikan, coba lagi di polling berikutnya (atau sudah berhenti kalau habis)
        }
        if (terapkanStatus(terbaru)) return; // sudah final -- qrisBox sudah diganti, tombol otomatis ikut hilang
        if (sudahHabis && btnCekStatus) btnCekStatus.style.display = "";
      } finally {
        isPolling = false;
      }
    }, 4000);
  }

  // ================= Helper: tabel booking (dipakai List & Calendar) =================
  function bookingTable(rows, {
    withBarber = true, withWhatsapp = true, onVerifikasi = null, onBatalkan = null,
    onReschedule = null, onHapus = null, onTandaiDilihat = null, onMatikanNotifikasi = null,
    withFooter = false, paging = null, modeKalender = false,
  } = {}) {
    // Format Baru Nomor Transaksi Booking: booking BARU sudah punya
    // r.nomor_transaksi tersimpan dari server (booking_db.py::
    // _buat_nomor_transaksi_booking(), format [JAM KONFIRMASI][MENIT
    // KONFIRMASI][TANGGAL BOOKING][BULAN BOOKING][JAM BOOKING][INISIAL
    // TENANT]) -- dipakai APA ADANYA di sini DAN di layar Appointment
    // Confirmed (book_public.js) supaya angkanya selalu sama persis untuk
    // booking yang sama. MugenUI.buatNomorTransaksi() (ui.js, berbasis
    // nama service) HANYA fallback untuk booking LAMA yang kolom itu NULL.
    const namaBarbershop = MugenBrand.get().nama_barbershop;
    const columns = [
      {
        // Item #4 spek Booking: highlight kuning kalau booking dibuat lebih
        // awal dari tanggal appointment-nya (booking_db.py::_is_advance_booking()
        // yang menghitung, sudah memperhitungkan konversi WIB -- frontend
        // TINGGAL baca flag-nya, tidak menghitung ulang tanggal sendiri).
        key: "no_transaksi", label: "No. Transaksi",
        format: (_, r) => {
          const nomor = r.nomor_transaksi || MugenUI.buatNomorTransaksi(r, namaBarbershop);
          // PERMINTAAN Owner (restyle tampilan Booking List): nomor tampil
          // sebagai pil ungu (.bk-no-pill); booking advance TETAP kuning
          // (.bk-no-pill--advance) seperti sebelumnya.
          const nomorEl = !r.is_advance_booking ? MugenUI.el("span", { class: "bk-no-pill" }, nomor) : MugenUI.el("span", {
            class: "bk-no-pill bk-no-pill--advance",
            title: "Booking dibuat lebih awal dari tanggal appointment (booking advance)",
          }, nomor);
          // PERMINTAAN Owner (hentikan notifikasi suara booking ini SAJA,
          // walau belum diverifikasi): HANYA relevan selama booking masih
          // "menunggu_verifikasi" & "aktif" -- begitu lunas/dibatalkan,
          // booking itu sudah TIDAK ikut dihitung booking_notif.js sama
          // sekali (lihat hitung_booking_belum_dikonfirmasi()), jadi cukup
          // tampil polos seperti biasa.
          if (r.status_pembayaran !== "menunggu_verifikasi" || r.status_booking !== "aktif") return nomorEl;
          if (r.notif_suara_dimatikan) {
            return MugenUI.el("span", { style: "display:inline-flex;align-items:center;gap:4px;color:var(--text-dim);" }, [
              nomorEl,
              MugenUI.el("span", { class: "booking-notif-off-icon", title: "Notifikasi suara dimatikan", html: MugenIcons.bellOff }),
            ]);
          }
          if (!onMatikanNotifikasi) return nomorEl;
          const btn = MugenUI.el("button", {
            type: "button", class: "text-link-aksi", style: "font:inherit;color:inherit;text-decoration:none;",
            title: "Klik untuk mematikan notifikasi suara booking ini",
          }, nomorEl);
          btn.addEventListener("click", (e) => { e.stopPropagation(); onMatikanNotifikasi(r); });
          return btn;
        },
      },
      {
        // PERMINTAAN Owner (restyle tampilan Booking List): Tanggal & Jam
        // satu kolom dua baris ("Jum, 26 Des 2026" / "10:00-11:00"), badge
        // "Baru" untuk baris yang belum dilihat (kondisi SAMA dengan
        // highlight row-unread di bawah -- hanya tampilan).
        key: "tanggal", label: "Tanggal & Jam",
        format: (_, r) => {
          const belumDilihat = !!onTandaiDilihat && !r.dilihat && r.sumber !== "kasir_mandiri";
          return MugenUI.el("div", { class: "bk-tgl" }, [
            MugenUI.el("div", { class: "bk-tgl-atas" }, tanggalSingkatBooking(r.tanggal)),
            MugenUI.el("div", { class: "bk-tgl-bawah" }, [
              MugenUI.el("span", {}, `${r.jam_mulai}-${r.jam_selesai}`),
              ...(belumDilihat ? [MugenUI.el("span", { class: "bk-baru" }, "Baru")] : []),
            ]),
          ]);
        },
      },
      { key: "customer_nama", label: "Customer", format: (v) => MugenUI.el("span", { class: "bk-tebal bk-potong", title: v || "" }, v || "-") },
      // PERMINTAAN Owner: nomor WhatsApp customer TIDAK ditampilkan ke akun
      // Barber -- withWhatsapp:false dikirim KHUSUS oleh renderBarberSemuaBooking()
      // (satu-satunya pemakai bookingTable() ini yang EKSKLUSIF Barber).
      ...(withWhatsapp ? [{ key: "customer_whatsapp", label: "No. WhatsApp", format: (v) => waLinkCell(v) }] : []),
      ...(withBarber ? [{ key: "nama_barber", label: "Barber", format: (v) => MugenUI.el("span", { class: "bk-tebal" }, v || "-") }] : []),
      { key: "daftar_service", label: "Service", format: (v) => MugenUI.el("span", { class: "bk-service" }, v || "-") },
      { key: "total_harga", label: "Total", format: (v) => MugenUI.el("span", { class: "bk-tebal" }, MugenUI.formatRupiah(v)) },
      {
        // PERMINTAAN Owner ("desain kurang ikon"): ikon kecil pembeda per
        // metode -- "transfer" (data historis lama, lihat METODE_LABEL di
        // atas) SENGAJA tidak diberi ikon, sudah jarang muncul.
        key: "metode_pembayaran", label: "Metode", format: (v, r) => {
          // Restyle: pil dengan ikon. Gateway QRIS -> ikon+"QRIS", gateway
          // channel lain (VA) -> ikon bank+"VA". Hanya tampilan.
          let ikon = { cash: MugenIcons.cash, qris: MugenIcons.qris, gateway: MugenIcons.gateway, bayar_nanti: MugenIcons.bayarNanti }[v];
          let teks = { cash: "Cash", qris: "QRIS", gateway: "Gateway", bayar_nanti: "Bayar Nanti" }[v] || METODE_LABEL[v] || v;
          if (v === "gateway" && r.gateway_channel) {
            if (String(r.gateway_channel).toLowerCase() === "qris") { ikon = MugenIcons.qris; teks = "QRIS"; }
            else { ikon = MugenIcons.bank; teks = "VA"; }
          }
          if (!ikon) return teks;
          return MugenUI.el("span", { class: "bk-metode" }, [
            MugenUI.el("span", { class: "bk-metode-ikon", html: ikon }),
            teks,
          ]);
        },
      },
      {
        // Booking metode "gateway": status pembayaran HANYA boleh berubah lewat
        // webhook resmi provider (lihat routers/booking.py::verifikasi_booking()),
        // jadi tampilkan vocabulary 7-state gateway_status (diperkaya backend)
        // -- bukan status_pembayaran 2-state lama yang berhenti di "menunggu_verifikasi"
        // sampai webhook benar-benar mengonfirmasi.
        key: "status_pembayaran", label: "Status Bayar",
        format: (v, r) => {
          if (r.metode_pembayaran === "gateway") {
            const gs = r.gateway_status || "menunggu_pembayaran";
            const kelas = { "badge-success": "bk-pil--hijau", "badge-danger": "bk-pil--merah", "badge-warning": "bk-pil--kuning" }[STATUS_GATEWAY_BADGE[gs]] || "bk-pil--kuning";
            return MugenUI.el("span", { class: "bk-pil " + kelas }, STATUS_GATEWAY_LABEL[gs] || gs);
          }
          return MugenUI.el("span", { class: "bk-pil " + (v === "terverifikasi" ? "bk-pil--hijau" : "bk-pil--merah") },
            v === "terverifikasi" ? "Sudah Bayar" : "Belum Bayar");
        },
      },
      {
        key: "status_booking", label: "Status Booking",
        format: (v, r) => {
          if (v !== "aktif") return MugenUI.el("span", { class: "bk-pil bk-pil--merah" }, STATUS_BOOKING_LABEL[v] || v);
          const lunas = r.metode_pembayaran === "gateway" ? r.gateway_status === "berhasil" : r.status_pembayaran === "terverifikasi";
          return MugenUI.el("span", { class: "bk-pil " + (lunas ? "bk-pil--biru" : "bk-pil--kuning") }, lunas ? "Terverifikasi" : "Menunggu");
        },
      },
    ];
    if (onVerifikasi || onBatalkan || onReschedule || onHapus) {
      columns.push({
        // PERMINTAAN Owner ("Booking List, aksi jadi titik tiga juga" --
        // lanjutan dari Daftar Produk): sampai 4 tombol sejajar
        // (Verifikasi/Detail/Jadwal Ulang-Batalkan/Hapus) sekarang satu
        // tombol menu "⋮" (MugenUI.bukaMenuAksi(), helper sama dipakai
        // produk.js). Kondisi tiap item TETAP PERSIS seperti tombol lama
        // di bawah -- cuma bentuk tampilannya yang berubah. Jadwal Ulang
        // sudah modal (bukaRescheduleModal(), tidak berubah); Verifikasi/
        // Batalkan/Hapus tetap toast/confirmModal seperti sebelumnya,
        // HANYA spinner inline per-tombol (withButtonLoading) dilepas --
        // menu sudah tertutup duluan begitu item diklik, tidak ada lagi
        // tombol yang bisa ditempeli spinner (pola sama seperti
        // produk.js::nonaktifkanProduk()).
        key: "aksi", label: "Aksi", format: (_, r) => {
          const items = [];
          // AUDIT tombol Verifikasi (permintaan Owner): tombol "Verifikasi
          // Booking" (kirim ulang WA "silakan bayar" -- Fonnte SUDAH
          // mengirimnya sekali otomatis saat booking dibuat, lihat
          // buat_booking()) DIHAPUS dari sini. "Payment Diterima" di-relabel
          // "Verifikasi" -- HANYA mengubah status_pembayaran jadi
          // terverifikasi + kirim WA konfirmasi (beda pesan, BUKAN resend),
          // TIDAK PERNAH membuat invoice/booking baru. Booking gateway TIDAK
          // PERNAH bisa diverifikasi manual (backend menolak 422 -- lihat
          // routers/booking.py::verifikasi_booking()), jadi tombol ini
          // disembunyikan untuk metode itu.
          if (onVerifikasi && r.metode_pembayaran !== "gateway" && r.status_pembayaran !== "terverifikasi" && r.status_booking === "aktif") {
            // FITUR Booking Mandiri: metode "bayar_nanti" (kasir pilih
            // "Bayar Nanti" saat input walk-in) & "cash" (REVISI PERMINTAAN
            // Owner: sebelumnya langsung lunas begitu dibuat, sekarang
            // SAMA seperti metode lain -- Kasir wajib konfirmasi begitu
            // customer BENAR-BENAR bayar fisik, supaya booking yang
            // ternyata batal/tidak datang tidak salah tercatat lunas)
            // dilabel "Sudah Bayar" -- FUNGSI yang dipanggil klik TETAP
            // SAMA (onVerifikasi -> verifikasi_pembayaran()), hanya
            // labelnya beda biar jelas maksudnya buat kasir.
            items.push({
              label: (r.metode_pembayaran === "bayar_nanti" || r.metode_pembayaran === "cash") ? "Sudah Bayar" : "Verifikasi Booking",
              icon: MugenIcons.centang, onClick: () => onVerifikasi(r),
            });
          }
          if (r.metode_pembayaran === "gateway" && r.gateway_transaksi_id) {
            items.push({
              label: "Detail", icon: MugenIcons.infoCircle,
              onClick: async () => {
                try {
                  // Migrasi Faspay SNAP Advance: dua tabel/endpoint TERPISAH
                  // -- `r.gateway_provider` sudah diperkaya backend (lihat
                  // booking_db.py::_perkaya_status_gateway()).
                  const url = r.gateway_provider === "snap_advance"
                    ? `/api/booking/transactions/snap/${r.gateway_transaksi_id}` : `/api/booking/transactions/${r.gateway_transaksi_id}`;
                  const detail = await MugenApi.get(url);
                  bukaDetailGateway(detail, r.gateway_provider);
                } catch (e) {
                  MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                }
              },
            });
          }
          // Item #2 spek Booking: begitu pembayaran terverifikasi (dan
          // metode BUKAN gateway -- payment gateway tidak boleh disentuh),
          // "Batalkan" diganti "Reschedule". Flow Batalkan Booking untuk
          // booking yang BELUM terverifikasi TETAP PERSIS seperti semula
          // (cabang else di bawah, tidak diubah sama sekali).
          if (r.status_booking === "aktif" && r.status_pembayaran === "terverifikasi"
              && r.metode_pembayaran !== "gateway" && onReschedule) {
            items.push({ label: "Jadwal Ulang", icon: MugenIcons.calendar, onClick: () => onReschedule(r) });
          } else if (onBatalkan && r.status_booking === "aktif") {
            items.push({ label: "Batalkan Booking", icon: MugenIcons.xCircle, danger: true, onClick: () => onBatalkan(r) });
          }
          // Requirement Owner: tombol Hapus PERMANEN -- SELALU muncul,
          // TERLEPAS dari status_booking/status_pembayaran apa pun
          // (termasuk booking yang sudah "Terverifikasi" -- SENGAJA
          // terpisah dari logika Verifikasi/Reschedule/Batalkan di atas,
          // BUKAN pengganti tombol-tombol itu).
          if (onHapus) {
            items.push({ label: "Hapus Booking", icon: MugenIcons.tempatSampah, danger: true, onClick: () => onHapus(r) });
          }
          if (items.length === 0) return MugenUI.el("span", {}, "-");
          const btnAksi = MugenUI.el("button", {
            type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical,
          });
          btnAksi.addEventListener("click", (e) => {
            e.stopPropagation();
            MugenUI.bukaMenuAksi(btnAksi, items);
          });
          return btnAksi;
        },
      });
    }
    // FITUR Unread Row Highlight (PERMINTAAN Owner, HANYA tab Booking List
    // Owner/Admin -- onTandaiDilihat null untuk pemakai lain bookingTable()
    // seperti renderBarberSemuaBooking(), jadi baris "row-unread"/klik tidak
    // pernah aktif di sana): baris dengan `dilihat=0` (lihat
    // booking_dilihat_migrasi.py) DAN BUKAN sumber kasir_mandiri (staff
    // sendiri yang input, tidak perlu ditandai) diberi latar lembut.
    // Tombol aksi (Verifikasi/Batalkan/Reschedule, lihat
    // renderBookingList()) sudah menandai dilihat sendiri begitu diklik --
    // di sini HANYA menangani klik baris langsung, KHUSUS metode "gateway"
    // (tidak punya tombol Verifikasi sama sekali, lihat kondisi di atas).
    // classList dilepas OPTIMISTIK di sini (tanpa menunggu respons server)
    // supaya highlight hilang seketika saat diklik.
    // RESTYLE tab Calendar (PERMINTAAN Owner, tampilan saja): tabel detail
    // per tanggal = Jam | No. Transaksi | Customer(+WA) | Barber | Service |
    // Total | Status Bayar | Status Booking, TANPA Aksi. Kolom dipakai ulang
    // dari daftar `columns` di atas (formatter sama persis).
    let kolomTabel = columns;
    if (modeKalender) {
      const per = Object.fromEntries(columns.map((c) => [c.key, c]));
      kolomTabel = [
        { key: "jam_mulai", label: "Jam", format: (v) => MugenUI.el("span", { class: "bk-no-pill" }, v || "-") },
        per.no_transaksi,
        {
          key: "customer_nama", label: "Customer",
          format: (v, r) => MugenUI.el("div", { class: "cal-cust" }, [
            MugenUI.el("span", { class: "bk-tebal bk-potong", title: v || "" }, v || "-"),
            MugenUI.el("small", {}, waLinkCell(r.customer_whatsapp)),
          ]),
        },
        per.nama_barber, per.daftar_service, per.total_harga, per.status_pembayaran, per.status_booking,
      ].filter(Boolean);
    }
    const tabelEl = MugenUI.buildTable(kolomTabel, rows, {
      emptyText: "Belum ada booking.",
      rowClass: (r) => {
        const belumDilihat = !!onTandaiDilihat && !r.dilihat && r.sumber !== "kasir_mandiri";
        if (!belumDilihat) return "";
        return r.metode_pembayaran === "gateway" ? "row-unread row-clickable" : "row-unread";
      },
      onRowClick: onTandaiDilihat ? (r, tr) => {
        if (r.metode_pembayaran === "gateway" && !r.dilihat && r.sumber !== "kasir_mandiri") {
          tr.classList.remove("row-unread", "row-clickable");
          onTandaiDilihat(r);
        }
      } : undefined,
    });
    tabelEl.classList.add("bk-tabel");
    if (!withFooter || !rows || rows.length === 0) return tabelEl;
    // Footer "Menampilkan X – Y dari N booking" + tombol halaman
    // (« ‹ 1 2 3 › »). `paging` = { total, mulai, halaman, jumlah, onUbah }
    // dari renderBookingList() (rows yang masuk sudah potongan halaman
    // aktif). Fragment: .table-wrap TETAP anak langsung tableWrap
    // (dibutuhkan _jagaScrollSaatUbahTabel()/_pulihkanScrollLeft()).
    const frag = document.createDocumentFragment();
    frag.appendChild(tabelEl);
    const total = paging ? paging.total : rows.length;
    const mulai = paging ? paging.mulai : 0;
    const footer = MugenUI.el("div", { class: "bk-footer" }, [
      MugenUI.el("span", { class: "bk-footer-teks" }, `Menampilkan ${mulai + 1} – ${mulai + rows.length} dari ${total} booking`),
    ]);
    if (paging && paging.jumlah > 1) footer.appendChild(buatTombolHalamanBooking(paging));
    frag.appendChild(footer);
    return frag;
  }

  // Tombol halaman: « ‹ 1 … 4 5 6 … 9 › »
  function buatTombolHalamanBooking({ halaman, jumlah, onUbah }) {
    const nav = MugenUI.el("div", { class: "bk-halaman", role: "navigation", "aria-label": "Halaman" });
    const tombol = (label, tujuan, { aktif = false, mati = false, aria } = {}) => {
      const b = MugenUI.el("button", {
        type: "button", class: "bk-hal-btn" + (aktif ? " bk-hal-btn--aktif" : ""), "aria-label": aria || `Halaman ${label}`,
        ...(aktif ? { "aria-current": "page" } : {}),
      }, label);
      if (mati) b.disabled = true;
      else b.addEventListener("click", () => onUbah(tujuan));
      return b;
    };
    nav.appendChild(tombol("«", 1, { mati: halaman === 1, aria: "Halaman pertama" }));
    nav.appendChild(tombol("‹", halaman - 1, { mati: halaman === 1, aria: "Halaman sebelumnya" }));
    const nomor = new Set([1, jumlah]);
    for (let i = halaman - 1; i <= halaman + 1; i++) if (i >= 1 && i <= jumlah) nomor.add(i);
    let sebelumnya = 0;
    for (const n of [...nomor].sort((x, y) => x - y)) {
      if (n - sebelumnya > 1) nav.appendChild(MugenUI.el("span", { class: "bk-hal-titik" }, "…"));
      nav.appendChild(tombol(String(n), n, { aktif: n === halaman }));
      sebelumnya = n;
    }
    nav.appendChild(tombol("›", halaman + 1, { mati: halaman === jumlah, aria: "Halaman berikutnya" }));
    nav.appendChild(tombol("»", jumlah, { mati: halaman === jumlah, aria: "Halaman terakhir" }));
    return nav;
  }

  // "Jum, 26 Des 2026" dari "2026-12-26" (restyle Booking List).
  function tanggalSingkatBooking(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-").map(Number);
    const hari = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
    const bln = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    const dt = new Date(Date.UTC(y, m - 1, d));
    return `${hari[dt.getUTCDay()]}, ${d} ${bln[m - 1]} ${y}`;
  }

  function barberFilterRow(barbers, today, { withStatus = true } = {}) {
    const selBulan = MugenUI.el("select");
    for (let m = 1; m <= 12; m++) selBulan.appendChild(MugenUI.el("option", { value: String(m) }, MugenUI.namaBulan(m)));
    selBulan.value = String(today.getMonth() + 1);
    const selTahun = MugenUI.el("select");
    for (let y = today.getFullYear() - 1; y <= today.getFullYear() + 1; y++) selTahun.appendChild(MugenUI.el("option", { value: String(y) }, String(y)));
    selTahun.value = String(today.getFullYear());
    const selBarber = MugenUI.el("select");
    selBarber.appendChild(MugenUI.el("option", { value: "" }, "Semua Barber"));
    for (const b of barbers) selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
    const selStatus = withStatus ? MugenUI.el("select") : null;
    if (selStatus) {
      selStatus.appendChild(MugenUI.el("option", { value: "" }, "Semua Status"));
      selStatus.appendChild(MugenUI.el("option", { value: "aktif" }, "Aktif"));
      selStatus.appendChild(MugenUI.el("option", { value: "dibatalkan" }, "Dibatalkan"));
    }
    const row = MugenUI.el("div", { class: "row", style: "flex:none;margin-bottom:14px;flex-wrap:wrap;" },
      [MugenUI.pilPeriode(selBulan, selTahun), MugenUI.pilSelect(MugenIcons.karyawan, selBarber), ...(selStatus ? [MugenUI.pilSelect(MugenIcons.statusCheck, selStatus)] : [])]);
    return { row, selBulan, selTahun, selBarber, selStatus };
  }

  // Item #3 spek Booking: form Reschedule (ubah tanggal/jam/barber/service
  // booking yang sudah terverifikasi) -- dipakai HANYA dari tombol
  // "Reschedule" di renderBookingList() di bawah. Return Promise<bool>
  // (true = berhasil disimpan, false = dibatalkan/ditutup) supaya
  // pemanggil tahu kapan perlu refresh tabel.
  function bukaRescheduleModal(booking, barbers, services) {
    return new Promise((resolve) => {
      const selBarber = MugenUI.el("select");
      for (const b of barbers) selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
      selBarber.value = String(booking.barber_id);

      const inpTanggal = MugenUI.el("input", { type: "date", value: booking.tanggal });
      const inpJam = MugenUI.el("input", { type: "time", value: booking.jam_mulai });
      const kolomIkon = (ikon, input) => MugenUI.el("div", { class: "rs-input-ikon" }, [
        MugenUI.el("span", { class: "rs-ikon", html: MugenIcons[ikon] || "" }), input,
      ]);

      // Service: kartu berbingkai, baris = kotak centang + nama + harga (seluruh baris bisa diketuk).
      const serviceIdAktif = new Set((booking.items || []).map((it) => it.service_id));
      const checkboxes = [];
      const serviceBox = MugenUI.el("div", { class: "rs-service" });
      const ringkasJumlah = MugenUI.el("div", { class: "rs-ringkas-judul" }, "");
      const ringkasNama = MugenUI.el("div", { class: "rs-ringkas-sub" }, "");
      const ringkasTotal = MugenUI.el("div", { class: "rs-total-nilai" }, "");
      const daftarService = services.filter((s) => s.aktif);
      function segarkanRingkasan() {
        const dipilih = checkboxes.filter((c) => c.cb.checked).map((c) => daftarService.find((s) => s.id === c.id)).filter(Boolean);
        ringkasJumlah.textContent = `${dipilih.length} Service Dipilih`;
        ringkasNama.textContent = dipilih.length ? dipilih.map((s) => s.nama).join(", ") : "Belum ada service dipilih";
        ringkasTotal.textContent = MugenUI.formatRupiah(dipilih.reduce((jml, s) => jml + (s.harga || 0), 0));
      }
      for (const s of daftarService) {
        const cb = MugenUI.el("input", { type: "checkbox" });
        cb.checked = serviceIdAktif.has(s.id);
        cb.addEventListener("change", segarkanRingkasan);
        checkboxes.push({ cb, id: s.id });
        serviceBox.appendChild(MugenUI.el("label", { class: "rs-service-baris" }, [
          cb, MugenUI.el("span", { class: "rs-service-nama" }, s.nama), MugenUI.el("span", { class: "rs-service-harga" }, MugenUI.formatRupiah(s.harga)),
        ]));
      }
      segarkanRingkasan();

      const errorBox = MugenUI.el("div", { class: "login-error" });
      const btnBatal = MugenUI.el("button", { type: "button", class: "rs-btn rs-btn-batal" }, "Batal");
      const btnSimpan = MugenUI.el("button", { type: "button", class: "rs-btn rs-btn-simpan" }, [
        MugenUI.el("span", { class: "rs-btn-ikon", html: MugenIcons.calendar }), "Simpan Jadwal Ulang",
      ]);

      const form = MugenUI.el("div", { class: "rs-form" }, [
        MugenUI.el("label", {}, "Barber"), MugenUI.selectIcon(MugenIcons.karyawan, selBarber),
        MugenUI.el("div", { class: "rs-dua" }, [
          MugenUI.el("div", {}, [MugenUI.el("label", {}, "Tanggal"), kolomIkon("calendar", inpTanggal)]),
          MugenUI.el("div", {}, [MugenUI.el("label", {}, "Jam Mulai"), kolomIkon("clock", inpJam)]),
        ]),
        MugenUI.el("label", {}, "Service"), serviceBox,
        MugenUI.el("div", { class: "rs-ringkas" }, [
          MugenUI.el("span", { class: "rs-ringkas-ikon", html: MugenIcons.gunting || "" }),
          MugenUI.el("div", { class: "rs-ringkas-teks" }, [ringkasJumlah, ringkasNama]),
          MugenUI.el("span", { class: "rs-ringkas-sekat" }),
          MugenUI.el("div", { class: "rs-total" }, [MugenUI.el("div", { class: "rs-total-label" }, "Total Layanan"), ringkasTotal]),
        ]),
        errorBox,
        MugenUI.el("div", { class: "rs-tombol" }, [btnBatal, btnSimpan]),
      ]);

      let selesai = false;
      // infoModal() sendiri sudah punya ikon X + klik-di-luar-kotak untuk
      // menutup overlay-nya (lihat ui.js) -- `onClose` dipanggil PERSIS
      // sekali apa pun jalur penutupannya, dipakai di sini supaya Promise
      // ini tidak menggantung kalau modal ditutup TANPA lewat btnSimpan.
      const modal = MugenUI.infoModal({
        className: "modal-box--jadwal",
        header: MugenUI.el("div", { class: "rs-kepala" }, [
          MugenUI.el("span", { class: "rs-kepala-ikon", html: MugenIcons.calendar }),
          MugenUI.el("div", {}, [
            MugenUI.el("h3", {}, `Jadwal Ulang – ${booking.customer_nama}`),
            MugenUI.el("div", { class: "rs-kepala-sub" }, "Ubah jadwal, barber, dan layanan booking."),
          ]),
        ]),
        body: form,
        onClose: () => { if (!selesai) resolve(false); },
      });
      btnBatal.addEventListener("click", () => modal.close());

      btnSimpan.addEventListener("click", async () => {
        errorBox.textContent = "";
        const serviceIdsBaru = checkboxes.filter((c) => c.cb.checked).map((c) => c.id);
        if (!serviceIdsBaru.length) { errorBox.textContent = "Pilih minimal satu service."; return; }
        if (!inpTanggal.value || !inpJam.value) { errorBox.textContent = "Tanggal dan Jam Mulai wajib diisi."; return; }
        try {
          await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.post(`/api/booking/${booking.id}/reschedule`, {
            barber_id: Number(selBarber.value), tanggal: inpTanggal.value, jam_mulai: inpJam.value,
            service_ids: serviceIdsBaru,
          }));
          selesai = true;
          modal.close();
          resolve(true);
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
    });
  }

  // ================= TAB: BOOKING LIST =================
  async function renderBookingList(body, barbers, services, bolehEdit = true) {
    const today = new Date();
    // PERMINTAAN Owner ("dropdown filter Semua Status tidak dibutuhkan,
    // dihapus total, bukan disembunyikan"): withStatus:false -- selStatus
    // dihapus dari destructure, barberFilterRow() sendiri (dipakai
    // bersama tab Calendar) TIDAK perlu diubah, withStatus memang sudah
    // jadi opsi sejak awal (lihat definisinya di atas).
    // PERMINTAAN Owner: banner peringatan kuota booking online bulanan,
    // PALING ATAS halaman Booking List (sebelum baris filter) -- dibaca
    // dari cache MugenSubscription yang SUDAH tersedia app-wide (lihat
    // nav.js::render() yang memakai pola identik untuk peringatan
    // kadaluarsa langganan), TIDAK fetch terpisah. "--habis" (sisa 0)
    // SELALU menang kalau keduanya mungkin true sekaligus secara teori
    // (sisa<=10 DAN sisa<=0) -- dicek "habis" lebih dulu. Paket TANPA
    // batas (booking_limit null) -- tidak ada banner sama sekali.
    const _subBooking = typeof MugenSubscription !== "undefined" ? MugenSubscription.get() : null;
    if (_subBooking && _subBooking.booking_limit != null) {
      if (_subBooking.booking_sisa <= 0) {
        body.appendChild(MugenUI.el("div", { class: "kuota-booking-banner kuota-booking-banner--habis" },
          `Kuota booking online bulan ini sudah habis (${_subBooking.booking_terpakai}/${_subBooking.booking_limit}). Upgrade paket untuk menerima booking lebih banyak bulan ini.`));
      } else if (_subBooking.booking_sisa <= 10) {
        body.appendChild(MugenUI.el("div", { class: "kuota-booking-banner kuota-booking-banner--rendah" },
          `Sisa kuota booking online bulan ini: ${_subBooking.booking_sisa} dari ${_subBooking.booking_limit}.`));
      }
    }

    const { row, selBulan, selTahun, selBarber } = barberFilterRow(barbers, today, { withStatus: false });
    // REVISI (PERMINTAAN Owner -- "hilangkan tombol Muat Ulang, ganti diam-
    // diam kalau ada booking baru masuk, tanpa refresh 1 halaman"): tombol
    // "↻ Muat Ulang" manual DIHAPUS -- SEBELUMNYA perlu karena booking baru
    // dari customer/webhook tidak pernah muncul sampai direfresh manual.
    // Sekarang load({silent:true}) (lihat di bawah) didaftarkan ke
    // _bookingQuietReload, dipanggil refreshDiamDiam() dari app.js setiap
    // kali push "booking_baru" masuk SELAGI tab ini terbuka -- tabel
    // diperbarui di latar belakang TANPA skeleton/flash, menggantikan
    // MugenRouter.handle() (render ulang SELURUH halaman) yang dipakai
    // sebelumnya. Badge MugenBookingNotif TETAP diperbarui oleh listener
    // push itu sendiri di app.js, tidak lagi lewat klik tombol ini.
    const tableWrap = MugenUI.el("div");
    body.appendChild(row);
    // PERMINTAAN Owner: form pencarian Nama Customer ATAU Nomor WhatsApp --
    // murni client-side di atas baris yang SUDAH termuat untuk Bulan/Tahun
    // (dan Barber, kalau dipilih) yang sedang ditampilkan (dikonfirmasi
    // Owner: "cukup di dalam bulan/tahun yang sedang ditampilkan") -- TIDAK
    // fetch ulang ke server, pola sama persis pencarian produk di
    // pages/produk.js (filter di memori atas list yang sudah ada).
    const inputCariBooking = MugenUI.el("input", { type: "text", placeholder: "Cari nama atau nomor WhatsApp…" });
    // REVISI UI/UX (PERMINTAAN Owner): baris flex ini jadi TUJUAN pindah
    // loading ring kecil (lihat _pindahkanRingBookingJikaPerlu() di
    // bawah) -- SEBELUMNYA cuma wrapper polos kolom pencarian, sekarang
    // sengaja flex row supaya ring bisa muncul rapi di sebelahnya.
    // PERMINTAAN Owner: Bulan, Tahun, Barber, dan pencarian dalam SATU baris
    // (di layar sempit tetap membungkus). Kolom pencarian dipindah ke dalam
    // baris filter `row`; baris itu juga jadi tujuan loading ring kecil.
    const cariWrapBaris = row;
    row.classList.add("bk-filter-baris");
    row.appendChild(MugenUI.el("div", { class: "bk-cari" }, [MugenUI.selectIcon(MugenIcons.search, inputCariBooking)]));
    inputCariBooking.addEventListener("input", () => {
      _searchQueryBookingList = inputCariBooking.value.trim();
      _halamanBooking = 1;
      if (_bookingListRowsSaatIni) tampilkanRows(_bookingListRowsSaatIni);
    });
    body.appendChild(tableWrap);

    // REVISI UI/UX Premium: skeleton menggantikan teks "Memuat...", filter
    // tanpa overlay layar penuh, verifikasi/batalkan booking (bookingTable
    // sudah menonaktifkan tombolnya sendiri selama proses berjalan, lihat
    // bookingTable() di atas) TANPA overlay layar penuh -- lihat catatan
    // withLoading() di ui.js.
    // REVISI UI/UX (permintaan Owner): tombol Verifikasi/Batalkan/Reschedule/
    // Hapus sekarang HANYA menampilkan loading di tombolnya sendiri (lihat
    // bookingTable() di atas) -- load({silent:true}) dipanggil dari
    // callback-callback itu supaya tabel TIDAK diganti skeleton/"direset"
    // lagi, baris lama tetap tampil sampai data baru siap (pola sama
    // seperti loadList({silent}) di pages/input_data.js). Filter
    // (bulan/tahun/barber/status) TETAP pakai skeleton penuh (silent=false,
    // default) -- itu memang pergantian konten besar, bukan aksi satu
    // baris; auto-refresh dari push "booking_baru" (_bookingQuietReload,
    // lihat di bawah) SELALU silent:true.
    // FITUR "Muat Bertahap" Booking List (PERMINTAAN Owner -- "jangan
    // langsung memuat full semua saat refresh/awal login, cukup 10 teratas
    // termasuk booking yang baru masuk, sisanya diam-diam disuntikkan
    // sekaligus (BUKAN satu-satu seperti Rekap)"): tabel + seluruh
    // callback aksi (Verifikasi/Batalkan/Reschedule/Hapus/TandaiDilihat)
    // ditarik jadi satu fungsi dipakai ULANG oleh jalur cepat (10 teratas)
    // maupun jalur penuh (lihat load() di bawah) -- supaya tidak ada
    // logika yang dobel/berbeda antara keduanya.
    // PERMINTAAN Owner: state pencarian + helper render yang menyaringnya --
    // dipakai GANTI 3 titik lama yang langsung tableWrap.innerHTML=""/
    // appendChild(renderRows(...)) (jalur cepat 10 teratas, jalur penuh,
    // suntik diam-diam), supaya pencarian ikut berlaku di KETIGA jalur itu
    // tanpa fetch ulang apa pun.
    let _searchQueryBookingList = "";
    // Pagination Booking List (tampilan): 10 baris per halaman, filter/
    // pencarian ditaruh SEBELUM dipotong halaman. _jagaScrollSaatUbahTabel()
    // menerima potongan halaman (urutan baris = urutan <tr>).
    const UKURAN_HALAMAN_BOOKING = 10;
    let _halamanBooking = 1;
    let _bookingListRowsSaatIni = null; // rows mentah terakhir (sebelum saring/halaman)
    function potongHalamanBooking(rowsTerfilter) {
      const jumlah = Math.max(1, Math.ceil(rowsTerfilter.length / UKURAN_HALAMAN_BOOKING));
      _halamanBooking = Math.min(Math.max(1, _halamanBooking), jumlah);
      const mulai = (_halamanBooking - 1) * UKURAN_HALAMAN_BOOKING;
      return {
        rowsHalaman: rowsTerfilter.slice(mulai, mulai + UKURAN_HALAMAN_BOOKING),
        paging: {
          total: rowsTerfilter.length, mulai, halaman: _halamanBooking, jumlah,
          onUbah: (h) => { _halamanBooking = h; if (_bookingListRowsSaatIni) tampilkanRows(_bookingListRowsSaatIni); },
        },
      };
    }
    function saringPencarianBooking(rows) {
      const q = _searchQueryBookingList.toLowerCase();
      if (!q) return rows;
      return rows.filter((r) =>
        (r.customer_nama || "").toLowerCase().includes(q) || (r.customer_whatsapp || "").toLowerCase().includes(q));
    }
    // BUGFIX Scroll Jump LANJUTAN (laporan Owner: batal/hapus booking
    // MASIH "geser" walau scrollTop sudah dipertahankan apa adanya) --
    // mempertahankan scrollTop NUMERIK saja (fix sebelumnya) tidak cukup
    // kalau baris yang hilang/berpindah urutan ada DI ATAS area yang
    // sedang dilihat: tinggi konten di atas viewport berubah, scrollTop
    // yang SAMA jadi menunjuk ke baris yang BERBEDA (pandangan user
    // "geser" walau angka scrollTop-nya sendiri tidak berubah). Solusi:
    // "scroll anchoring" manual berbasis id booking -- SEBELUM tabel
    // diganti, cari <tr> yang sedang tepat di tepi atas viewport, catat
    // id booking baris itu + jarak pikselnya dari tepi atas viewport.
    // SETELAH tabel baru terpasang, cari baris dengan id YANG SAMA dan
    // geser scrollTop supaya baris itu kembali tepat di jarak yang sama
    // -- hasilnya user TETAP melihat baris yang sama di posisi layar yang
    // sama, walau baris lain di atas/bawahnya bertambah/berkurang. Kalau
    // baris acuan itu SENDIRI yang hilang (baru dibatalkan/dihapus), cari
    // tetangganya (selang-seling maju/mundur dari posisi acuan) sampai
    // ketemu id yang masih ada di data baru -- itulah "area terdekat yang
    // masih tersedia" yang diminta Owner. rowsBaru HARUS array hasil
    // saringPencarianBooking() -- urutannya PERSIS sama dengan urutan
    // <tr> yang akan terpasang (satu-satu, baris ke-i array = <tr> ke-i).
    let _rowsTerakhirDirender = [];
    function _jagaScrollSaatUbahTabel(fnUbah, rowsBaru) {
      // BUGFIX Scroll Jump HORIZONTAL (laporan Owner: layar Booking List
      // "bergeser ke kiri" setelah Verifikasi/Hapus/Batalkan berhasil) --
      // diverifikasi lewat pengujian runtime (scrollLeft turun dari ~500px
      // ke 0 persis setelah fnUbah() di bawah, scrollWidth/clientWidth
      // TIDAK menyusut jadi bukan sekadar ter-clamp browser): scrollTop
      // .content SUDAH dijaga (lihat di bawah), tapi scrollLeft elemen
      // SCROLLABLE-nya sendiri belum pernah disimpan/dikembalikan sama
      // sekali. PENTING -- elemen yang overflow-x:auto BUKAN `tableWrap`
      // (variabel ini cuma <div> polos tanpa class, lihat deklarasinya di
      // atas) MELAINKAN <div class="table-wrap"> yang dibuat ULANG dari
      // NOL oleh MugenUI.buildTable() SETIAP render (lihat ui.js) -- jadi
      // scrollLeft HARUS diambil dari elemen `.table-wrap` yang LAMA
      // (anak tableWrap, sebelum diganti) lalu diterapkan ke elemen
      // `.table-wrap` yang BARU (anak tableWrap, setelah fnUbah()
      // membuatnya) -- bukan pada tableWrap itu sendiri yang scrollLeft-
      // nya memang selalu 0 (tidak pernah overflow, tidak perlu dijaga).
      const tableWrapLama = tableWrap.querySelector(".table-wrap");
      const scrollLeftLama = tableWrapLama ? tableWrapLama.scrollLeft : 0;
      function _pulihkanScrollLeft() {
        const tableWrapBaru = tableWrap.querySelector(".table-wrap");
        if (tableWrapBaru) tableWrapBaru.scrollLeft = scrollLeftLama;
      }
      const scrollEl = tableWrap.closest(".content");
      if (!scrollEl) { fnUbah(); _pulihkanScrollLeft(); _rowsTerakhirDirender = rowsBaru; return; }
      const rowsLama = _rowsTerakhirDirender;
      const scrollTopLama = scrollEl.scrollTop;
      let idAcuan = null;
      let jarakDariViewport = 0;
      if (rowsLama.length > 0) {
        const trsLama = tableWrap.querySelectorAll("tbody tr");
        const containerTop = scrollEl.getBoundingClientRect().top;
        for (let i = 0; i < trsLama.length && i < rowsLama.length; i++) {
          const rect = trsLama[i].getBoundingClientRect();
          if (rect.bottom > containerTop) {
            idAcuan = rowsLama[i].id;
            jarakDariViewport = rect.top - containerTop;
            break;
          }
        }
        // Baris acuan sendiri mungkin hilang di data baru -- cari
        // tetangga terdekat (selang-seling maju/mundur dari posisi
        // acuan) yang id-nya MASIH ADA di rowsBaru.
        if (idAcuan != null && !rowsBaru.some((r) => r.id === idAcuan)) {
          const idxAcuan = rowsLama.findIndex((r) => r.id === idAcuan);
          let idBaru = null;

          for (let jarak = 1; jarak <= rowsLama.length && idBaru == null; jarak++) {
            const kandidatMaju = rowsLama[idxAcuan + jarak];
            const kandidatMundur = rowsLama[idxAcuan - jarak];

            if (kandidatMaju && rowsBaru.some((r) => r.id === kandidatMaju.id)) {
              idBaru = kandidatMaju.id;
              const rectTetangga = trsLama[idxAcuan + jarak]?.getBoundingClientRect();
              if (rectTetangga) {
                jarakDariViewport = rectTetangga.top - containerTop;
              }
            } else if (kandidatMundur && rowsBaru.some((r) => r.id === kandidatMundur.id)) {
              idBaru = kandidatMundur.id;
              const rectTetangga = trsLama[idxAcuan - jarak]?.getBoundingClientRect();
              if (rectTetangga) {
                jarakDariViewport = rectTetangga.top - containerTop;
              }
            }
          }

          idAcuan = idBaru;
        }
      }

      fnUbah();
      _rowsTerakhirDirender = rowsBaru;
      _pulihkanScrollLeft();

      if (idAcuan != null) {
        const idxBaru = rowsBaru.findIndex((r) => r.id === idAcuan);
        const trBaru = idxBaru >= 0 ? tableWrap.querySelectorAll("tbody tr")[idxBaru] : null;
        if (trBaru) {
          const containerTopBaru = scrollEl.getBoundingClientRect().top;
          const rectBaru = trBaru.getBoundingClientRect();
          scrollEl.scrollTop += (rectBaru.top - containerTopBaru) - jarakDariViewport;
          return;
        }
      }
      // Fallback (tabel kosong/baru pertama kali dimuat -- tidak ada
      // baris acuan apa pun): pertahankan scrollTop apa adanya, browser
      // otomatis mengclamp ke posisi maksimum yang masih valid.
      scrollEl.scrollTop = scrollTopLama;
    }

    // Dipakai jalur cepat (10 teratas) & suntik diam-diam -- keduanya TIDAK
    // butuh offline banner (lihat load() di bawah utk jalur penuh, yang
    // menanganinya sendiri karena ada elemen TAMBAHAN sebelum tabelnya).
    function tampilkanRows(rows) {
      _pindahkanRingBookingJikaPerlu();
      // BUGFIX Scroll Jump: bangun tabel baru DULU, baru pasang lewat
      // replaceChildren() -- innerHTML=""+appendChild lama mengosongkan
      // tableWrap sesaat. Dibungkus _jagaScrollSaatUbahTabel() (lihat di
      // atas) supaya baris yang sedang dilihat user tetap di posisi
      // layar yang sama di SEMUA jalur yang lewat sini (pencarian, suntik
      // diam-diam, jalur cepat 10 teratas).
      _bookingListRowsSaatIni = rows;
      const rowsTerfilter = saringPencarianBooking(rows);
      const { rowsHalaman, paging } = potongHalamanBooking(rowsTerfilter);
      _jagaScrollSaatUbahTabel(() => {
        tableWrap.replaceChildren(renderRows(rowsHalaman, paging));
      }, rowsHalaman);
    }

    function renderRows(rows, paging) {
      // Hak Akses Menu: level "Baca" (bolehEdit=false) -- tombol
      // Verifikasi/Batalkan/Reschedule TIDAK dikirim ke bookingTable()
      // sama sekali (null = disembunyikan, lihat bookingTable() di atas),
      // data booking TETAP tampil apa adanya.
      return bookingTable(rows, {
        withFooter: true, paging,
        // PERMINTAAN Owner (hentikan notifikasi suara booking ini SAJA,
        // walau belum diverifikasi): lihat bookingTable()::no_transaksi
        // utk kapan kolom ini bisa diklik. refreshNow() di sini langsung
        // meng-update badge/chime di DEVICE INI seketika -- device/staff
        // lain ikut ter-update lewat trigger refreshNow() yang SUDAH ada
        // di banyak tempat lain (navigasi, login, visibilitychange, dst),
        // TIDAK ada push baru ditambahkan khusus utk ini (sengaja sederhana).
        onMatikanNotifikasi: !bolehEdit ? null : async (r) => {
          try {
            await MugenApi.post(`/api/booking/${r.id}/matikan-notifikasi-suara`);
            load({ silent: true });
            MugenBookingNotif.refreshNow();
          } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
        },
        // PERMINTAAN Owner (Unread Row Highlight): dipanggil onVerifikasi/
        // onBatalkan/onReschedule di bawah (fire-and-forget, TIDAK
        // menunggu/menggagalkan aksi utamanya kalau ini gagal) begitu
        // tombol aksi diklik, DAN oleh bookingTable() sendiri saat baris
        // metode "gateway" diklik langsung (lihat onRowClick di
        // bookingTable()). load({silent:true}) yang sudah dipanggil tiap
        // handler akan membawa dilihat=1 terbaru dari server, highlight
        // hilang otomatis tanpa kode tambahan di sini.
        onTandaiDilihat: !bolehEdit ? null : (r) => {
          MugenApi.post(`/api/booking/${r.id}/tandai-dilihat`).catch(() => {});
        },
        onVerifikasi: !bolehEdit ? null : async (r) => {
          MugenApi.post(`/api/booking/${r.id}/tandai-dilihat`).catch(() => {});
          try {
            const hasil = await MugenApi.post(`/api/booking/${r.id}/verifikasi`);
            // REVISI UI/UX Premium: aksi besar/konfirmasi penting (verifikasi
            // pembayaran booking) SENGAJA memakai force:true -- satu dari
            // sedikit titik toast sukses yang tetap ditampilkan di seluruh
            // aplikasi (lihat daftar whitelist di ui.js::toast()).
            MugenUI.toast("Pembayaran diterima, booking dikonfirmasi.", "success", { force: true });
            // FITUR Booking Mandiri: "sudah lunas, baik dari Booking Mandiri
            // MAUPUN dari List Booking" -- suntik diam-diam ke Transaksi
            // Hari Ini POS/Rekap/Dashboard KALAU sedang terbuka sesi ini.
            _suntikBookingLunasKeHalamanLain(hasil);
            load({ silent: true });
            MugenBookingNotif.refreshNow(); // REVISI: badge langsung update, tidak menunggu poll berikutnya
          } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
        },
        onBatalkan: !bolehEdit ? null : async (r) => {
          if (!(await MugenUI.confirmModal({ message: `Batalkan booking ${r.customer_nama} (${r.tanggal} ${r.jam_mulai})?`, danger: true }))) return;
          MugenApi.post(`/api/booking/${r.id}/tandai-dilihat`).catch(() => {});
          try {
            await MugenApi.post(`/api/booking/${r.id}/batalkan`);
            MugenUI.toast("Booking dibatalkan.", "success");
            load({ silent: true });
            MugenBookingNotif.refreshNow(); // REVISI: badge langsung update, tidak menunggu poll berikutnya
          } catch (e) { MugenUI.toast(e.message, "error"); }
        },
        onReschedule: !bolehEdit ? null : async (r) => {
          MugenApi.post(`/api/booking/${r.id}/tandai-dilihat`).catch(() => {});
          const berhasil = await bukaRescheduleModal(r, barbers, services || []);
          if (berhasil) {
            MugenUI.toast("Booking berhasil dijadwal ulang.", "success", { force: true });
            load({ silent: true });
          }
        },
        onHapus: !bolehEdit ? null : async (r) => {
          const ok = await MugenUI.confirmModal({
            title: "Hapus Booking?",
            message: `Booking ${r.customer_nama} (${r.tanggal} ${r.jam_mulai}) akan dihapus permanen dan seluruh slot waktu yang digunakan akan dibuka kembali untuk booking lainnya. Tindakan ini tidak bisa dibatalkan.`,
            confirmText: "Hapus Booking", cancelText: "Batal", danger: true,
          });
          if (!ok) return;
          try {
            await MugenApi.del(`/api/booking/${r.id}`);
            MugenUI.toast("Booking dihapus.", "success");
            // BUGFIX "Transaksi Hari Ini POS tidak langsung update saat
            // booking lunas dihapus" (PERMINTAAN Owner): lihat catatan
            // lengkap di pages/pos.js::hapusBookingDariPos(). `r` (baris
            // tabel SEBELUM dihapus) sudah lengkap -- status_pembayaran/
            // metode_pembayaran/total_harga/tanggal/daftar_service.
            if (typeof PagePos !== "undefined" && typeof PagePos.hapusBookingDariPos === "function") {
              PagePos.hapusBookingDariPos(r);
            }
            load({ silent: true });
            MugenBookingNotif.refreshNow();
          } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
        },
      });
    }

    // Token pembanding "load() mana yang paling baru" -- mencegah jalur
    // cepat (10 teratas) yang telat menimpa hasil jalur penuh yang sudah
    // lebih dulu selesai & tampil (pola sama seperti rekap.js).
    let _tokenMuatBookingTerakhir = Symbol();

    // REVISI UI/UX (PERMINTAAN Owner, Pola B): loading ring besar di
    // tengah tableWrap begitu load() mulai -> pindah+mengecil ke samping
    // kolom pencarian (cariWrapBaris, lihat di bawah) begitu data
    // bertahap PERTAMA muncul (jalur cepat ATAU jalur penuh, mana pun
    // duluan) -> capai 100% lalu dilepas begitu jalur PENUH (otoritatif)
    // selesai. `_ringLoadingBooking` = null berarti TIDAK ada loading
    // aktif saat ini (load({silent:true}) tidak pernah membuat ring sama
    // sekali -- lihat pengecekan `!silent` di load() di bawah).
    let _ringLoadingBooking = null;
    let _ringBookingSudahPindah = false;
    function _pindahkanRingBookingJikaPerlu() {
      if (_ringLoadingBooking && !_ringBookingSudahPindah) {
        _ringBookingSudahPindah = true;
        MugenUI.pindahkanLoadingKeSamping(_ringLoadingBooking, cariWrapBaris, 26);
      }
    }
    function _selesaikanRingBooking() {
      if (!_ringLoadingBooking) return;
      const ring = _ringLoadingBooking;
      _ringLoadingBooking = null;
      ring.selesaikan(() => ring.el.remove());
    }

    // PERMINTAAN Owner ("hilangkan loading penuh Booking List"): kunci
    // kombinasi filter (tahun/bulan/barber) yang SEDANG dipilih -- SAMA
    // string yang dipakai load() untuk fetch, dipakai juga sebagai key
    // _cacheBookingList (module-level, lihat definisinya di atas).
    function _kunciFilterSaatIni() {
      const qs = new URLSearchParams({ tahun: selTahun.value, bulan: selBulan.value });
      if (selBarber.value) qs.set("barber_id", selBarber.value);
      return qs.toString();
    }

    // BUGFIX (ditemukan lewat code review PR #305, BUKAN laporan Owner):
    // kalau push masuk PERSIS saat load() lain sedang berjalan (mis. user
    // baru saja ganti filter), jangan ikut memicu load() KEDUA yang
    // mubazir -- load() PERTAMA yang sudah berjalan itu sendiri akan
    // segera menentukan tampilan akhir (lihat suntikBarisBookingList()).
    let _bookingListSedangMuat = false;

    function suntikBarisBookingList(baris) {
      // Update cache (+ render DOM kalau key ini yang SEDANG tampil) --
      // SELALU dipanggil, murah (tidak pernah fetch jaringan), aman walau
      // load() lain untuk tab ini sedang berjalan (hasil load() tetap
      // menang/menimpa begitu selesai, server adalah sumber kebenaran).
      terapkanPushBookingList(baris);
      if (_bookingListSedangMuat) return true; // load() lain (tab ini) sedang berjalan, biarkan itu yang menentukan tampilan akhir
      if (!_cacheBookingList[_kunciFilterSaatIni()]) return false; // belum PERNAH ada cache utk kombinasi filter ini -- minta fallback fetch
      return true;
    }

    async function load({ silent = false } = {}) {
      _bookingListSedangMuat = true;
      const key = _kunciFilterSaatIni();
      _currentBookingListKey = key;
      const cached = _cacheBookingList[key];
      if (cached) {
        // PERMINTAAN Owner ("hilangkan loading penuh Booking List"): sudah
        // ada cache utk kombinasi filter ini (dari load() sebelumnya, ATAU
        // dari push yang masuk walau tab ini sedang tidak terbuka -- lihat
        // terapkanPushBookingList()) -- tampilkan LANGSUNG, TIDAK kosongkan
        // tabel, TIDAK ring besar. Jalur cepat 10-item dilewati (tidak
        // perlu, sudah ada yang ditampilkan) -- fetch jalur PENUH TETAP
        // SELALU jalan di bawah (jaring pengaman: push bisa gagal/
        // terlewat, fetch server inilah yang memperbaiki cache kalau
        // ternyata basi).
        tampilkanRows(cached.rows);
        if (!silent) {
          if (_ringLoadingBooking) { _ringLoadingBooking.el.remove(); _ringLoadingBooking = null; }
          _ringLoadingBooking = MugenUI.loadingRing(26);
          _ringBookingSudahPindah = true; // sudah di ukuran/posisi "pindah", tidak perlu animasi pindah lagi
          cariWrapBaris.appendChild(_ringLoadingBooking.el);
        }
      } else if (!silent) {
        // Belum PERNAH ada cache utk kombinasi filter ini (pertama kali
        // dilihat sesi ini) -- perilaku LAMA tidak berubah: ring besar +
        // jalur cepat 10 teratas.
        if (_ringLoadingBooking) { _ringLoadingBooking.el.remove(); _ringLoadingBooking = null; }
        _ringBookingSudahPindah = false;
        tableWrap.innerHTML = "";
        _ringLoadingBooking = MugenUI.loadingRing(80);
        tableWrap.appendChild(MugenUI.el("div", { style: "display:flex;justify-content:center;padding:40px 0;" }, _ringLoadingBooking.el));
      }
      const qs = new URLSearchParams({ tahun: selTahun.value, bulan: selBulan.value });
      if (selBarber.value) qs.set("barber_id", selBarber.value);

      const tokenMuat = (_tokenMuatBookingTerakhir = Symbol());
      let dataCepatTampil = false;
      // BUGFIX (ditemukan sendiri lewat verifikasi manual, BUKAN laporan
      // Owner): token di atas HANYA mencegah load() yang SUDAH USANG
      // (ganti filter/tab baru) menimpa -- TIDAK mencegah jalur cepat ini
      // menimpa jalur penuh kalau jalur PENUH kebetulan selesai LEBIH DULU
      // (urutan selesai dua fetch paralel tidak terjamin, terutama di
      // database kecil/lokal) -- tabel yang sudah benar (lengkap) sempat
      // balik jadi cuma 10 baris quick-path yang sudah usang. Flag ini
      // ditandai jalur penuh di bawah SEBELUM render-nya, dicek di sini
      // supaya jalur cepat yang telat tidak lagi menimpa jalur penuh yang
      // sudah tampil.
      let dataPenuhTampil = false;

      // FITUR "Muat Bertahap": jalur cepat (10 booking TERBARU MASUK,
      // lihat booking_db.py::get_booking_list() param `limit`) berjalan
      // BERSAMAAN (bukan menunggu) dengan jalur penuh di bawah -- yang
      // mana pun selesai duluan yang tampil, token mencegah yang telat
      // menimpa. HANYA dijalankan untuk pemuatan awal TANPA cache sama
      // sekali (!silent && !cached) -- kalau sudah ada cache utk tampilkan
      // instan (di atas), ATAU ini refresh diam-diam (silent, dari aksi
      // baris/push), "kilatan" 10 data dulu tidak perlu lagi.
      if (!silent && !cached) {
        (async () => {
          try {
            const qsCepat = new URLSearchParams(qs);
            qsCepat.set("limit", "10");
            const dataCepat = await MugenApi.get(`/api/booking?${qsCepat}`);
            if (tokenMuat !== _tokenMuatBookingTerakhir || dataPenuhTampil) return;
            if (!dataCepat.__offline && Array.isArray(dataCepat) && dataCepat.length) {
              tampilkanRows(_urutkanTerbaruDiAtas(dataCepat));
              dataCepatTampil = true;
            }
          } catch (e) { /* lewati -- jalur penuh di bawah yang menentukan tampilan akhir */ }
        })();
      }

      try {
        const data = await MugenApi.get(`/api/booking?${qs}`, { useCache: true });
        if (tokenMuat !== _tokenMuatBookingTerakhir) return;
        dataPenuhTampil = true;
        _bookingListSedangMuat = false;
        _pindahkanRingBookingJikaPerlu();
        // BUGFIX Scroll Jump (laporan Owner, mis. setelah Hapus booking lalu
        // load({silent:true}) di sini): innerHTML="" lalu appendChild
        // bertahap mengosongkan tableWrap SESAAT sebelum tabel baru
        // terpasang -- tinggi kontainer sempat menyusut drastis, memicu
        // browser meng-clamp scrollTop .content turun/ke atas. Bangun SEMUA
        // elemen baru dulu (banner offline + tabel), baru pasang SEKALIGUS
        // lewat replaceChildren() -- tidak pernah ada keadaan "kosong" di
        // antaranya.
        // PERMINTAAN Owner: "bookingan terbaru itu selalu di atas" -- lihat
        // _urutkanTerbaruDiAtas() di atas.
        const rowsTerurut = _urutkanTerbaruDiAtas(Array.isArray(data) ? data : []);
        // Dibungkus _jagaScrollSaatUbahTabel() (lihat definisinya di atas,
        // dekat tampilkanRows()) supaya baris yang sedang dilihat user
        // tetap di posisi layar yang sama walau baris yang baru saja
        // dibatalkan/dihapus ikut hilang dari tabel -- bukan cuma
        // scrollTop numerik, tapi baris ACUAN-nya sendiri yang dilacak.
        _bookingListRowsSaatIni = rowsTerurut;
        const rowsTerfilterBaru0 = saringPencarianBooking(rowsTerurut);
        const { rowsHalaman: rowsTerfilterBaru, paging: pagingBaru } = potongHalamanBooking(rowsTerfilterBaru0);
        _jagaScrollSaatUbahTabel(() => {
          const elemenBaru = [];
          // AUDIT SINKRONISASI: lihat komentar di renderBarberList() di atas.
          if (data.__offline) elemenBaru.push(MugenUI.offlineBanner(data.__cachedAt));
          elemenBaru.push(renderRows(rowsTerfilterBaru, pagingBaru));
          tableWrap.replaceChildren(...elemenBaru);
        }, rowsTerfilterBaru);
        // Jalur PENUH (otoritatif) selesai -- ring loading (kalau masih
        // ada, besar ATAU kecil) capai 100% lalu dilepas (PERMINTAAN
        // Owner, Pola B).
        _selesaikanRingBooking();
        // Simpan/timpa cache _cacheBookingList HANYA kalau ini data
        // SERVER sungguhan (bukan fallback offline) -- data offline tidak
        // boleh dianggap "terbaru" (lihat catatan panjang di definisi
        // _cacheBookingList di atas file ini).
        if (!data.__offline) {
          _cacheBookingList[key] = {
            tahun: Number(selTahun.value), bulan: Number(selBulan.value),
            barberId: selBarber.value ? Number(selBarber.value) : null,
            rows: rowsTerurut,
          };
        }
      } catch (e) {
        if (tokenMuat !== _tokenMuatBookingTerakhir) return;
        _bookingListSedangMuat = false;
        // Jalur PENUH gagal -- jangan biarkan ring nyangkut selamanya di
        // samping kolom pencarian (atau di tengah kalau belum sempat
        // pindah sama sekali).
        _selesaikanRingBooking();
        // REVISI: refresh diam-diam (silent, lihat atas) ATAU yang punya
        // cache utk ditampilkan yang gagal karena jaringan sesaat TIDAK
        // BOLEH menghapus tabel yang sedang tampil -- baris lama/cache
        // tetap ditampilkan, gagalnya cukup diam-diam diabaikan (konsisten
        // dengan muatUlang() tab Barber di atas).
        if (!silent && !dataCepatTampil && !cached) {
          tableWrap.innerHTML = "";
          tableWrap.appendChild(MugenUI.errorState(e.message));
        }
      }
    }
    const muatUlangFilter = () => { _halamanBooking = 1; load(); };
    selBulan.addEventListener("change", muatUlangFilter);
    selTahun.addEventListener("change", muatUlangFilter);
    selBarber.addEventListener("change", muatUlangFilter);
    _bookingQuietReload = load;
    _bookingSuntikBaris = suntikBarisBookingList;
    _tampilkanRowsBookingListAktif = tampilkanRows;
    load();
  }

  // ================= TAB: CALENDAR =================
  async function renderCalendar(body, barbers) {
    const today = new Date();
    let shown = new Date(today.getFullYear(), today.getMonth(), 1);
    // Filter bulan/tahun TIDAK dipakai di sini (navigasi bulan sudah lewat
    // tombol ‹/› kalender sendiri) -- hanya filter barber yang relevan.
    const selBarber = MugenUI.el("select");
    selBarber.appendChild(MugenUI.el("option", { value: "" }, "Semua Barber"));
    for (const b of barbers) selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));

    const calOfflineBox = MugenUI.el("div"); // AUDIT SINKRONISASI: lihat komentar renderBarberList()
    // RESTYLE (PERMINTAAN Owner, tampilan saja): kartu kalender + kartu detail
    // memakai class .cal-* (BUKAN .book-calendar yang juga dipakai Web
    // Booking publik, supaya halaman publik tidak terpengaruh).
    const calBox = MugenUI.el("div", { class: "cal-box" });
    const detailBox = MugenUI.el("div", { class: "card cal-detail" });
    body.appendChild(MugenUI.el("div", { class: "card cal-admin" }, [
      MugenUI.el("div", { class: "cal-head" }, [
        MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.calendar }),
        MugenUI.el("div", { class: "cal-head-teks" }, [
          MugenUI.el("h2", {}, "Calendar Booking"),
          MugenUI.el("div", { class: "subtitle" }, "Lihat dan kelola jadwal booking dalam tampilan kalender."),
        ]),
        MugenUI.el("div", { class: "cal-head-filter" }, [MugenUI.pilSelect(MugenIcons.karyawan, selBarber)]),
      ]),
      calOfflineBox,
      calBox,
    ]));
    body.appendChild(detailBox);

    const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
    const isoLokal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    let bookingPerTanggal = {};
    let selectedTanggal = isoLokal(today); // default: hari ini

    // REVISI UI/UX Premium: skeleton menggantikan teks "Memuat...".
    // BUGFIX (posisi scroll berpindah ke atas saat ganti filter Barber):
    // skeleton HANYA ditampilkan pemuatan PERTAMA kali (calBox masih
    // kosong) -- reload berikutnya (ganti filter Barber, navigasi bulan)
    // membiarkan grid LAMA tetap tampil sampai data baru siap, baru
    // diganti sekali jalan lewat renderGrid() (synchronous, tidak pernah
    // ada momen calBox kosong/menyusut di antaranya yang bisa membuat
    // browser mengklem scrollTop kontainer `.content` turun).
    async function load() {
      const sudahAdaIsi = calBox.children.length > 0;
      if (!sudahAdaIsi) calBox.appendChild(MugenUI.skeleton("card", { lines: 4 }));
      try {
        const qs = new URLSearchParams({ tahun: String(shown.getFullYear()), bulan: String(shown.getMonth() + 1) });
        if (selBarber.value) qs.set("barber_id", selBarber.value);
        const data = await MugenApi.get(`/api/booking?${qs}`, { useCache: true });
        calOfflineBox.innerHTML = "";
        if (data.__offline) calOfflineBox.appendChild(MugenUI.offlineBanner(data.__cachedAt));
        bookingPerTanggal = {};
        for (const b of Array.isArray(data) ? data : []) {
          if (b.status_booking !== "aktif") continue;
          (bookingPerTanggal[b.tanggal] = bookingPerTanggal[b.tanggal] || []).push(b);
        }
        renderGrid();
      } catch (e) {
        calBox.innerHTML = "";
        calBox.appendChild(MugenUI.errorState(e.message));
      }
    }

    function renderGrid() {
      calBox.innerHTML = "";
      const y = shown.getFullYear(), m = shown.getMonth();
      const nav = MugenUI.el("div", { class: "cal-nav" });
      const btnPrev = MugenUI.el("button", { type: "button", class: "cal-nav-btn", "aria-label": "Bulan sebelumnya", html: MugenIcons.chevronKiri });
      const btnNext = MugenUI.el("button", { type: "button", class: "cal-nav-btn", "aria-label": "Bulan berikutnya", html: MugenIcons.chevronKanan });
      btnPrev.addEventListener("click", () => { shown = new Date(y, m - 1, 1); load(); });
      btnNext.addEventListener("click", () => { shown = new Date(y, m + 1, 1); load(); });
      nav.appendChild(btnPrev);
      nav.appendChild(MugenUI.el("div", { class: "cal-bulan" }, [
        MugenUI.el("span", { class: "cal-bulan-ikon", html: MugenIcons.calendar }), `${MugenUI.namaBulan(m + 1)} ${y}`,
      ]));
      nav.appendChild(btnNext);
      calBox.appendChild(nav);

      const grid = MugenUI.el("div", { class: "cal-grid" });
      for (const h of HARI) grid.appendChild(MugenUI.el("div", { class: "cal-dow" }, h));
      const firstDay = new Date(y, m, 1);
      const jumlahHari = new Date(y, m + 1, 0).getDate();
      const awal = firstDay.getDay();
      const hariBulanLalu = new Date(y, m, 0).getDate();
      // Hari bulan sebelumnya/berikutnya hanya pengisi (samar, tidak bisa diklik).
      for (let i = awal - 1; i >= 0; i--) grid.appendChild(MugenUI.el("div", { class: "cal-cell cal-cell--luar" }, String(hariBulanLalu - i)));
      for (let d = 1; d <= jumlahHari; d++) {
        const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        const jumlah = (bookingPerTanggal[iso] || []).length;
        const cell = MugenUI.el("button", {
          type: "button",
          class: "cal-cell" + (iso === selectedTanggal ? " selected" : ""),
        }, [MugenUI.el("span", { class: "cal-angka" }, String(d)), ...(jumlah ? [MugenUI.el("span", { class: "cal-jumlah" }, String(jumlah))] : [])]);
        cell.addEventListener("click", () => { selectedTanggal = iso; renderGrid(); });
        grid.appendChild(cell);
      }
      const sisa = (7 - ((awal + jumlahHari) % 7)) % 7;
      for (let d = 1; d <= sisa; d++) grid.appendChild(MugenUI.el("div", { class: "cal-cell cal-cell--luar" }, String(d)));
      calBox.appendChild(grid);
      renderDetail();
    }

    function renderDetail() {
      detailBox.innerHTML = "";
      const y = shown.getFullYear(), m = shown.getMonth();
      // Detail hanya untuk tanggal pada bulan yang sedang ditampilkan.
      if (!selectedTanggal || selectedTanggal.slice(0, 7) !== `${y}-${String(m + 1).padStart(2, "0")}`) {
        detailBox.style.display = "none";
        return;
      }
      detailBox.style.display = "";
      const rows = bookingPerTanggal[selectedTanggal] || [];
      const [, , dd] = selectedTanggal.split("-");
      detailBox.appendChild(MugenUI.el("div", { class: "cal-detail-head" }, [
        MugenUI.el("span", { class: "cal-detail-ikon", html: MugenIcons.calendar }),
        MugenUI.el("h2", {}, `Booking: ${Number(dd)} ${MugenUI.namaBulan(m + 1)} ${y}`),
        MugenUI.el("span", { class: "bk-no-pill cal-detail-jumlah" }, `${rows.length} Booking`),
      ]));
      detailBox.appendChild(bookingTable(rows, { withBarber: true, modeKalender: true }));
    }

    selBarber.addEventListener("change", load);
    load();
  }

  // ================= TAB: OPERATING HOURS =================
  const HARI_OPERASIONAL_LABEL = {
    senin: "Senin", selasa: "Selasa", rabu: "Rabu", kamis: "Kamis", jumat: "Jumat", sabtu: "Sabtu", minggu: "Minggu",
  };

  // "2027-01-01" -> "01 Jan 2027" (restyle Operating Hours)
  function tanggalLiburPanjang(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-");
    const bln = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    return `${d} ${bln[Number(m) - 1]} ${y}`;
  }

  async function renderOperatingHours(body) {
    // RESTYLE Operating Hours (PERMINTAAN Owner, tampilan saja).
    const kepalaKartu = (ikon, judul, sub) => MugenUI.el("div", { class: "oh-head" }, [
      MugenUI.el("span", { class: "bm-head-ikon", html: ikon }),
      MugenUI.el("div", {}, [MugenUI.el("h2", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
    ]);
    const card = MugenUI.el("div", { class: "card oh-card" });
    body.appendChild(card);
    card.appendChild(kepalaKartu(MugenIcons.clock, "Jam Operasional", "Atur jam buka, jam tutup, dan hari operasional toko untuk sistem booking. Semua slot booking mengikuti jam & hari ini."));

    let s;
    try { s = await MugenApi.get("/api/booking/pengaturan"); } catch (e) { card.appendChild(MugenUI.el("div", {}, e.message)); return; }

    const inBuka = MugenUI.el("input", { type: "time", value: s.jam_buka });
    const inTutup = MugenUI.el("input", { type: "time", value: s.jam_tutup });
    const hariAktif = new Set(s.hari_operasional || Object.keys(HARI_OPERASIONAL_LABEL));
    const hariChecks = {};
    const hariBox = MugenUI.el("div", { class: "oh-hari" });
    for (const [key, label] of Object.entries(HARI_OPERASIONAL_LABEL)) {
      const cb = MugenUI.el("input", { type: "checkbox" });
      cb.checked = hariAktif.has(key);
      hariChecks[key] = cb;
      const chip = MugenUI.el("label", { class: "oh-hari-chip" + (cb.checked ? " aktif" : "") }, [cb, label]);
      cb.addEventListener("change", () => chip.classList.toggle("aktif", cb.checked));
      hariBox.appendChild(chip);
    }
    const btnSimpan = MugenUI.el("button", { class: "btn-primary oh-btn", type: "button" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), "Simpan",
    ]);
    const errorBox = MugenUI.el("div", { class: "login-error" });

    card.appendChild(MugenUI.el("div", { class: "oh-baris" }, [
      MugenUI.el("div", { class: "oh-jam" }, [MugenUI.el("label", { class: "bm-label" }, "Jam Buka"), MugenUI.selectIcon(MugenIcons.clock, inBuka)]),
      MugenUI.el("div", { class: "oh-jam" }, [MugenUI.el("label", { class: "bm-label" }, "Jam Tutup"), MugenUI.selectIcon(MugenIcons.clock, inTutup)]),
      MugenUI.el("div", { class: "oh-sekat" }),
      MugenUI.el("div", { class: "oh-hari-kol" }, [MugenUI.el("label", { class: "bm-label" }, "Hari Operasional"), hariBox]),
      MugenUI.el("div", { class: "oh-simpan" }, btnSimpan),
    ]));
    card.appendChild(errorBox);

    btnSimpan.addEventListener("click", async () => {
      errorBox.textContent = "";
      const hari_operasional = Object.entries(hariChecks).filter(([, cb]) => cb.checked).map(([k]) => k);
      if (!hari_operasional.length) { errorBox.textContent = "Pilih minimal satu hari operasional."; return; }
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnSimpan,
          () => MugenApi.put("/api/booking/pengaturan", { jam_buka: inBuka.value, jam_tutup: inTutup.value, hari_operasional }));
        MugenUI.toast("Jam operasional disimpan.", "success");
      } catch (e) {
        errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // --- Hari Libur Toko (kalender libur seluruh toko, semua barber sekaligus) ---
    const liburFormCard = MugenUI.el("div", { class: "card oh-card" });
    const liburListCard = MugenUI.el("div", { class: "card oh-card" });
    body.appendChild(MugenUI.el("div", { class: "oh-grid" }, [liburFormCard, liburListCard]));

    liburFormCard.appendChild(kepalaKartu(MugenIcons.calendarTambah, "Hari Libur Toko",
      "Tambahkan tanggal libur toko, misalnya hari besar atau libur khusus. Berlaku untuk SELURUH barber sekaligus (beda dengan Barber Holiday)."));
    const inLiburTanggal = MugenUI.el("input", { type: "date", value: isoHariIniWib() });
    const inLiburKeterangan = MugenUI.el("input", { type: "text", placeholder: "mis. Libur Lebaran, Tahun Baru" });
    const btnTambahLibur = MugenUI.el("button", { class: "btn-primary oh-btn oh-btn--penuh", type: "button" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.plus }), "Tambah Libur Toko",
    ]);
    const liburError = MugenUI.el("div", { class: "login-error" });

    liburFormCard.appendChild(MugenUI.el("label", { class: "bm-label" }, "Tanggal Libur"));
    liburFormCard.appendChild(MugenUI.selectIcon(MugenIcons.calendar, inLiburTanggal));
    liburFormCard.appendChild(MugenUI.el("label", { class: "bm-label" }, [
      "Keterangan ", MugenUI.el("span", { class: "bm-ket" }, "(opsional)"),
    ]));
    liburFormCard.appendChild(inLiburKeterangan);
    liburFormCard.appendChild(liburError);
    liburFormCard.appendChild(MugenUI.el("div", { style: "margin-top:14px;" }, btnTambahLibur));

    liburListCard.appendChild(kepalaKartu(MugenIcons.calendarTambah, "Daftar Libur Toko", "Daftar tanggal libur toko yang telah ditambahkan."));
    const liburListBody = MugenUI.el("div");
    liburListCard.appendChild(liburListBody);

    // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade)
    // menggantikan pola innerHTML="";...innerHTML="" manual -- lihat
    // catatan di ui.js. BUGFIX (posisi scroll berpindah ke atas setelah
    // Hapus libur toko): pola lama membersihkan liburListBody ke KOSONG
    // sebelum fetch selesai, bikin tinggi kontainer `.content` menyusut
    // sesaat lalu melebar lagi -- browser mengklem scrollTop turun di
    // momen menyusut itu dan tidak pernah memulihkannya sendiri.
    // refreshInto() membiarkan baris lama tetap tampil sampai data baru
    // benar-benar siap, baru menukarnya sekali jalan (synchronous).
    async function loadLiburToko(opts = {}) {
      await MugenUI.refreshInto(liburListBody, async () => {
        try {
          const data = await MugenApi.get("/api/booking/toko-libur", { useCache: true });
          const tabel = MugenUI.buildTable(
            [
              {
                key: "tanggal", label: "Tanggal",
                format: (v) => MugenUI.el("span", { class: "oh-tgl" }, [
                  MugenUI.el("span", { class: "oh-tgl-ikon", html: MugenIcons.calendar }), tanggalLiburPanjang(v),
                ]),
              },
              { key: "keterangan", label: "Keterangan", format: (v) => v || "-" },
              {
                key: "aksi", label: "Aksi", format: (_, r) => {
                  // PERMINTAAN Owner (seluruh tombol aksi seragam seperti Booking List): ⋮ + menu ber-ikon.
                  return MugenUI.tombolAksi((btn) => [{
                    label: "Hapus", icon: MugenIcons.tempatSampah, danger: true, onClick: async () => {
                      if (!(await MugenUI.confirmModal({ message: `Hapus libur toko ${r.tanggal}?`, danger: true }))) return;
                      try {
                        await MugenUI.withButtonLoading(btn, () => MugenApi.del(`/api/booking/toko-libur/${r.id}`));
                        MugenUI.toast("Libur toko dihapus.", "success");
                        loadLiburToko({ senyap: true });
                      } catch (e) { MugenUI.toast(e.message, "error"); }
                    },
                  }]);
                },
              },
            ],
            Array.isArray(data) ? data : [],
            { emptyText: "Belum ada libur toko yang dijadwalkan." },
          );
          tabel.classList.add("bk-tabel");
          return data.__offline
            ? MugenUI.el("div", {}, [MugenUI.offlineBanner(data.__cachedAt), tabel])
            : tabel;
        } catch (e) {
          return MugenUI.errorState(e.message);
        }
      }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 3, rows: 3 } });
    }

    btnTambahLibur.addEventListener("click", async () => {
      liburError.textContent = "";
      if (!inLiburTanggal.value) { liburError.textContent = "Pilih tanggal dulu."; return; }
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnTambahLibur, () => MugenApi.post("/api/booking/toko-libur", {
          tanggal: inLiburTanggal.value, keterangan: inLiburKeterangan.value.trim() || null,
        }));
        MugenUI.toast("Libur toko ditambahkan.", "success");
        inLiburKeterangan.value = "";
        loadLiburToko({ senyap: true });
      } catch (e) { liburError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    loadLiburToko();
  }

  // ================= TAB: BARBER HOLIDAY (pakai endpoint libur yg SUDAH ADA) =================
  // Requirement Owner: Barber Holiday diganti dari input tanggal manual jadi
  // jadwal libur MINGGUAN rutin per barber -- barber tidak perlu ditandai
  // libur satu tanggal per satu tanggal lagi, cukup centang hari apa saja
  // yang rutin libur, langsung berlaku otomatis setiap minggu (dicek
  // booking_db.py::is_barber_libur(), dikalahkan otomatis kalau barber
  // ternyata Check In di hari itu -- lihat catatan di sana). Libur dadakan
  // satu hari (barber sakit mendadak dst) TIDAK ditangani di tab ini --
  // input tanggal manual TIDAK ada di sini, tapi TETAP tersedia di menu
  // Input Data > Tandai Libur untuk keperluan Cuti & Izin/payroll.
  const HARI_LIBUR_MINGGUAN = [
    { value: "senin", label: "Senin", pendek: "Sen" },
    { value: "selasa", label: "Selasa", pendek: "Sel" },
    { value: "rabu", label: "Rabu", pendek: "Rab" },
    { value: "kamis", label: "Kamis", pendek: "Kam" },
    { value: "jumat", label: "Jumat", pendek: "Jum" },
    { value: "sabtu", label: "Sabtu", pendek: "Sab" },
    { value: "minggu", label: "Minggu", pendek: "Min" },
  ];

  function _ringkasanLiburBarber(hariSet) {
    if (!hariSet.size) return "Tidak ada libur rutin";
    const terpilih = HARI_LIBUR_MINGGUAN.filter((h) => hariSet.has(h.value)).map((h) => h.label);
    return `Libur: ${terpilih.join(", ")}`;
  }

  // REDESIGN UI/UX "Compact Barber Cards" (permintaan Owner): tiap barber
  // kartu sendiri + accordion (independen, BUKAN exclusive satu-buka-
  // tutup-semua) -- checkbox diganti "day chips" selectable. Tombol Simpan
  // HANYA muncul kalau pilihan chip BEDA dari hari libur TERSIMPAN terakhir
  // (dibandingkan Set snapshot, lihat _adaPerubahan() di bawah) supaya
  // tombol tidak nempel terus mengisi layar kecil.
  function _buatKartuBarberHoliday(b) {
    const hariTersimpan = new Set(b.hari_libur_mingguan || []);
    const hariPilihan = new Set(hariTersimpan);

    const card = MugenUI.el("div", { class: "bh-card" });
    const header = MugenUI.el("div", {
      class: "bh-card-header", role: "button", tabindex: "0", "aria-expanded": "false",
    });
    // RESTYLE (PERMINTAAN Owner, tampilan saja): nama | pil ringkasan ungu | chevron.
    const ringkasanEl = MugenUI.el("span", { class: "bh-pil" }, _ringkasanLiburBarber(hariPilihan));
    const setRingkasan = () => {
      ringkasanEl.textContent = _ringkasanLiburBarber(hariPilihan);
      ringkasanEl.classList.toggle("bh-pil--kosong", !hariPilihan.size);
    };
    ringkasanEl.classList.toggle("bh-pil--kosong", !hariPilihan.size);
    header.appendChild(MugenUI.el("div", { class: "bh-card-headtext" }, [
      MugenUI.el("span", { class: "bh-card-nama" }, b.nama),
      MugenUI.el("span", { class: "bh-sekat-v" }),
      ringkasanEl,
    ]));
    header.appendChild(MugenUI.el("div", { class: "bh-card-chevron", html: MugenIcons.chevronBawah }));
    card.appendChild(header);

    const bodyWrap = MugenUI.el("div", { class: "bh-card-body" });
    const chipGrid = MugenUI.el("div", { class: "bh-chip-grid" });
    const errorBox = MugenUI.el("div", { class: "login-error" });
    const btnSimpan = MugenUI.el("button", { class: "btn-primary bh-save-btn", type: "button" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), "Simpan",
    ]);
    btnSimpan.disabled = true; // aktif hanya kalau ada perubahan

    function adaPerubahan() {
      if (hariPilihan.size !== hariTersimpan.size) return true;
      for (const h of hariPilihan) if (!hariTersimpan.has(h)) return true;
      return false;
    }
    function perbaruiTombolSimpan() {
      btnSimpan.disabled = !adaPerubahan();
    }

    for (const h of HARI_LIBUR_MINGGUAN) {
      const chip = MugenUI.el("button", {
        type: "button", class: "bh-chip" + (hariPilihan.has(h.value) ? " bh-chip--active" : ""),
      }, [MugenUI.el("span", { class: "bh-cek" }), h.pendek]);
      chip.addEventListener("click", () => {
        if (hariPilihan.has(h.value)) hariPilihan.delete(h.value); else hariPilihan.add(h.value);
        chip.classList.toggle("bh-chip--active", hariPilihan.has(h.value));
        setRingkasan();
        perbaruiTombolSimpan();
      });
      chipGrid.appendChild(chip);
    }
    bodyWrap.appendChild(MugenUI.el("div", { class: "bh-body-isi" }, [
      MugenUI.el("div", { class: "bm-label bh-label" }, "Pilih Hari Libur Mingguan"),
      MugenUI.el("div", { class: "bh-baris" }, [chipGrid, MugenUI.el("span", { class: "bh-sekat-v bh-sekat-baris" }), btnSimpan]),
      errorBox,
    ]));
    card.appendChild(bodyWrap);

    function bukaTutup() {
      const terbuka = card.classList.toggle("bh-card--open");
      header.setAttribute("aria-expanded", terbuka ? "true" : "false");
    }
    header.addEventListener("click", bukaTutup);
    header.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bukaTutup(); }
    });

    btnSimpan.addEventListener("click", async () => {
      errorBox.textContent = "";
      const hari_list = HARI_LIBUR_MINGGUAN.filter((h) => hariPilihan.has(h.value)).map((h) => h.value);
      try {
        await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put(`/api/booking/barber/${b.id}/hari-libur`, { hari_list }));
        hariTersimpan.clear();
        hari_list.forEach((h) => hariTersimpan.add(h));
        perbaruiTombolSimpan();
        MugenUI.toast(`Jadwal libur ${b.nama} disimpan.`, "success");
      } catch (e) { errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    return card;
  }

  async function renderBarberHoliday(body, barbers) {
    // RESTYLE (PERMINTAAN Owner, tampilan saja): satu kartu besar berisi header
    // + daftar kartu barber (accordion).
    const wrap = MugenUI.el("div", { class: "card bh-wrap" });
    body.appendChild(wrap);
    wrap.appendChild(MugenUI.el("div", { class: "oh-head bh-head" }, [
      MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.gunting }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Barber Holiday"),
        MugenUI.el("div", { class: "subtitle" },
          "Atur hari libur rutin mingguan untuk setiap barber. Hari libur akan berlaku otomatis setiap minggu, barber tidak bisa dibooking pada hari itu. " +
          "Kalau barber ternyata Check In di hari libur rutinnya sendiri (shift tukar dadakan), hari itu otomatis dianggap tidak libur lagi."),
      ]),
    ]));

    if (!barbers.length) {
      wrap.appendChild(MugenUI.emptyState("Belum ada barber."));
      return;
    }

    const list = MugenUI.el("div", { class: "bh-list" });
    for (const b of barbers) list.appendChild(_buatKartuBarberHoliday(b));
    wrap.appendChild(list);
  }

  // ================= TAB: CLOSED SLOT =================
  async function renderClosedSlot(body, barbers) {
    // RESTYLE Closed Slot (PERMINTAAN Owner, tampilan saja): kartu besar berisi
    // header + dua kartu (form & daftar) berdampingan.
    const kepala = (ikon, judul, sub, extra) => MugenUI.el("div", { class: "oh-head" }, [
      MugenUI.el("span", { class: "bm-head-ikon", html: ikon }),
      MugenUI.el("div", { style: "flex:1;min-width:0;" }, [MugenUI.el("h2", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
      ...(extra ? [extra] : []),
    ]);
    const formCard = MugenUI.el("div", { class: "card oh-card" });
    const listCard = MugenUI.el("div", { class: "card oh-card" });
    const csWrap = MugenUI.el("div", { class: "card bh-wrap" });
    body.appendChild(csWrap);
    csWrap.appendChild(MugenUI.el("div", { class: "oh-head bh-head" }, [
      MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.larang }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Closed Slot"),
        MugenUI.el("div", { class: "subtitle" },
          "Tutup sementara slot waktu tertentu agar tidak bisa dibooking oleh customer -- untuk meeting, training, reservasi offline, istirahat, atau keperluan lain, walau barber sedang masuk kerja."),
      ]),
    ]));
    csWrap.appendChild(MugenUI.el("div", { class: "oh-grid cs-grid" }, [formCard, listCard]));

    formCard.appendChild(kepala(MugenIcons.calendarTambah, "Tambah Closed Slot", "Tutup slot booking pada tanggal dan waktu tertentu."));
    const selBarber = MugenUI.el("select");
    for (const b of barbers) selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
    const inputTanggal = MugenUI.el("input", { type: "date", value: isoHariIniWib() });
    const inputJamMulai = MugenUI.el("input", { type: "time" });
    const inputJamSelesai = MugenUI.el("input", { type: "time" });
    const inputKeterangan = MugenUI.el("input", { type: "text", placeholder: "mis. Meeting, Training, Istirahat" });
    inputKeterangan.placeholder = "Contoh: Maintenance, Meeting, dll.";
    const btnSimpan = MugenUI.el("button", { class: "btn-primary oh-btn oh-btn--penuh", type: "button" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.plus }), "Tambah Closed Slot",
    ]);
    const errorBox = MugenUI.el("div", { class: "login-error" });
    const lblCs = (t, ket) => MugenUI.el("label", { class: "bm-label" }, ket ? [t + " ", MugenUI.el("span", { class: "bm-ket" }, ket)] : t);

    formCard.appendChild(lblCs("Tanggal"));
    formCard.appendChild(MugenUI.selectIcon(MugenIcons.calendar, inputTanggal));
    formCard.appendChild(lblCs("Barber"));
    formCard.appendChild(MugenUI.selectIcon(MugenIcons.karyawan, selBarber));
    formCard.appendChild(lblCs("Waktu"));
    formCard.appendChild(MugenUI.el("div", { class: "cs-waktu" }, [
      MugenUI.selectIcon(MugenIcons.clock, inputJamMulai),
      MugenUI.el("span", { class: "cs-sampai" }, "sampai"),
      MugenUI.selectIcon(MugenIcons.clock, inputJamSelesai),
    ]));
    formCard.appendChild(lblCs("Keterangan", "(opsional)"));
    formCard.appendChild(inputKeterangan);
    formCard.appendChild(errorBox);
    formCard.appendChild(MugenUI.el("div", { style: "margin-top:14px;" }, btnSimpan));

    const btnHapusSemua = MugenUI.el("button", { class: "btn-danger oh-hapus", type: "button" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.tempatSampah }), "Hapus Semua",
    ]);
    listCard.appendChild(kepala(MugenIcons.calendarTambah, "Daftar Closed Slot", "Daftar slot waktu yang telah ditutup bulan ini.", btnHapusSemua));
    const listBody = MugenUI.el("div");
    listCard.appendChild(listBody);
    btnHapusSemua.style.display = "none";

    // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade)
    // menggantikan pola innerHTML="";...innerHTML="" manual -- lihat
    // catatan di ui.js. BUGFIX (posisi scroll berpindah ke atas setelah
    // Hapus/Hapus Semua slot ditutup): lihat catatan panjang di
    // loadLiburToko() di atas -- pola SAMA PERSIS.
    async function loadList(opts = {}) {
      const today = new Date();
      await MugenUI.refreshInto(listBody, async () => {
        try {
          const data = await MugenApi.get(`/api/booking/closed-slot?tahun=${today.getFullYear()}&bulan=${today.getMonth() + 1}`, { useCache: true });
          btnHapusSemua.style.display = Array.isArray(data) && data.length ? "" : "none";
          const tabel = MugenUI.buildTable(
            [
              {
                key: "tanggal", label: "Tanggal",
                format: (v) => MugenUI.el("span", { class: "oh-tgl" }, [MugenUI.el("span", { class: "oh-tgl-ikon", html: MugenIcons.calendar }), tanggalLiburPanjang(v)]),
              },
              {
                key: "nama_barber", label: "Barber",
                format: (v) => MugenUI.el("span", { class: "oh-tgl" }, [MugenUI.el("span", { class: "oh-tgl-ikon", html: MugenIcons.karyawan }), v || "-"]),
              },
              {
                key: "jam_mulai", label: "Waktu",
                format: (_, r) => MugenUI.el("span", { class: "oh-tgl" }, [MugenUI.el("span", { class: "oh-tgl-ikon", html: MugenIcons.clock }), `${r.jam_mulai} – ${r.jam_selesai}`]),
              },
              { key: "keterangan", label: "Keterangan", format: (v) => v || "-" },
              {
                key: "aksi", label: "Aksi", format: (_, r) => {
                  // PERMINTAAN Owner (seluruh tombol aksi seragam seperti Booking List): ⋮ + menu ber-ikon.
                  return MugenUI.tombolAksi((btn) => [{
                    label: "Hapus", icon: MugenIcons.tempatSampah, danger: true, onClick: async () => {
                      if (!(await MugenUI.confirmModal({ message: `Hapus tutup slot ${r.tanggal} ${r.jam_mulai}-${r.jam_selesai}?`, danger: true }))) return;
                      try {
                        await MugenUI.withButtonLoading(btn, () => MugenApi.del(`/api/booking/closed-slot/${r.id}`));
                        MugenUI.toast("Slot dibuka kembali.", "success");
                        loadList({ senyap: true });
                      } catch (e) { MugenUI.toast(e.message, "error"); }
                    },
                  }]);
                },
              },
            ],
            Array.isArray(data) ? data : [],
            { emptyText: "Belum ada slot yang ditutup bulan ini." },
          );
          tabel.classList.add("bk-tabel");
          return data.__offline
            ? MugenUI.el("div", {}, [MugenUI.offlineBanner(data.__cachedAt), tabel])
            : tabel;
        } catch (e) {
          btnHapusSemua.style.display = "none";
          return MugenUI.errorState(e.message);
        }
      }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 5, rows: 3 } });
    }

    btnHapusSemua.addEventListener("click", async () => {
      const today = new Date();
      if (!(await MugenUI.confirmModal({ message: "Hapus SEMUA slot ditutup bulan ini? Tindakan ini tidak bisa dibatalkan.", danger: true }))) return;
      try {
        const hasil = await MugenUI.withButtonLoading(btnHapusSemua, () => MugenApi.del(
          `/api/booking/closed-slot?tahun=${today.getFullYear()}&bulan=${today.getMonth() + 1}`));
        MugenUI.toast(`${hasil.jumlah_terhapus} slot ditutup dihapus.`, "success");
        loadList({ senyap: true });
      } catch (e) { MugenUI.toast(e.message, "error"); }
    });

    // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
    btnSimpan.addEventListener("click", async () => {
      errorBox.textContent = "";
      if (!inputJamMulai.value || !inputJamSelesai.value) { errorBox.textContent = "Isi jam mulai dan jam selesai."; return; }
      try {
        await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.post("/api/booking/closed-slot", {
          barber_id: Number(selBarber.value), tanggal: inputTanggal.value,
          jam_mulai: inputJamMulai.value, jam_selesai: inputJamSelesai.value,
          keterangan: inputKeterangan.value || null,
        }));
        MugenUI.toast("Slot ditutup.", "success");
        inputJamMulai.value = ""; inputJamSelesai.value = ""; inputKeterangan.value = "";
        loadList({ senyap: true });
      } catch (e) { errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    loadList();
  }

  // ================= TAB: BOOKING SETTINGS =================
  async function renderBookingSettings(body) {
    // AUDIT (enforcement paket/subscription -- REVISI feedback Owner):
    // SEBELUMNYA kartu "Link Booking" di bawah tampil & berfungsi PENUH
    // terlepas fitur "booking_online" aktif atau tidak -- Owner paket yang
    // tidak menyertakan fitur ini tetap melihat link yang kelihatannya
    // siap-pakai (walau halaman /book tujuannya sendiri sudah menolak
    // customer, lihat routers/booking.py::_pastikan_booking_online_aktif()).
    // Sekarang diberi catatan jelas di atas kartu -- link & pengaturan slug
    // TETAP ditampilkan (Owner boleh menyiapkannya lebih dulu sebelum
    // upgrade), TAPI Owner diberi tahu link itu belum bisa diakses customer.
    if (typeof MugenFeature !== "undefined" && !MugenFeature.has("booking_online")) {
      body.appendChild(MugenFeature.upgradeBlock("Booking Online"));
    }
    // RESTYLE Booking Settings (PERMINTAAN Owner, tampilan saja): kartu Link
    // Booking + Pengaturan Booking berdampingan, lalu Pesan Booking, lalu
    // Reset Riwayat Booking (merah).
    const kepalaBs = (ikon, judul, sub, kelas = "") => MugenUI.el("div", { class: "oh-head " + kelas }, [
      MugenUI.el("span", { class: "bm-head-ikon", html: ikon }),
      MugenUI.el("div", {}, [MugenUI.el("h2", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
    ]);
    const lblBs = (t) => MugenUI.el("label", { class: "bm-label" }, t);
    const btnIkon = (ikon, teks, kelas = "btn-primary oh-btn") => MugenUI.el("button", { class: kelas, type: "button" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: ikon }), teks,
    ]);
    const barisAtas = MugenUI.el("div", { class: "oh-grid bs-atas" });
    body.appendChild(barisAtas);
    const linkCard = MugenUI.el("div", { class: "card oh-card" });
    barisAtas.appendChild(linkCard);
    linkCard.appendChild(kepalaBs(MugenIcons.tautan, "Link Booking",
      "Atur alamat publik untuk halaman booking customer. Setiap toko punya alamat booking sendiri (subdomain) -- bagikan ke customer, atau ubah bagian depannya di bawah."));

    // FITUR URL Booking Publik per Tenant: Link Booking SEKARANG dibentuk
    // backend dari booking_slug tenant (subdomain <booking_slug>.<domain>/
    // app/#/book, lihat routers/booking.py::ambil_booking_slug()/
    // tenant_db.py::get_booking_url()) -- BUKAN lagi window.location.origin
    // polos (link lama itu TETAP berfungsi apa adanya sebagai jalur akses
    // internal, tidak dihapus/diubah -- ini murni link yang DITAMPILKAN &
    // disalin di sini, supaya benar dari device MANA PUN, bukan cuma dari
    // domain yang kebetulan sedang dibuka Owner saat itu). Selalu ikut
    // booking_slug TERKINI (dibaca ulang dari server, tidak ada state lokal
    // yang bisa basi) -- begitu diubah lewat form di bawah, link ini ikut
    // berubah otomatis tanpa reload halaman.
    const inLink = MugenUI.el("input", { type: "text", value: "", readOnly: true });
    const btnSalinLink = btnIkon(MugenIcons.salin, "Salin Link", "bs-btn-lembut");
    const btnBukaLink = MugenUI.el(
      "a", { href: "#", target: "_blank", rel: "noopener noreferrer", class: "bs-btn-lembut" },
      [MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.bukaLuar }), "Buka"],
    );
    linkCard.appendChild(lblBs("Link Booking (Publik)"));
    linkCard.appendChild(MugenUI.el("div", { class: "bs-baris" }, [MugenUI.selectIcon(MugenIcons.tautan, inLink), btnSalinLink, btnBukaLink]));
    btnSalinLink.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(inLink.value);
        MugenUI.toast("Link booking disalin.", "success");
      } catch (e) {
        inLink.select();
        MugenUI.toast("Gagal menyalin otomatis -- link sudah disorot, salin manual (Ctrl+C).", "error");
      }
    });

    const inSlug = MugenUI.el("input", { type: "text", placeholder: "mis. mugenhairco" });
    const errorBoxSlug = MugenUI.el("div", { class: "login-error" });
    const btnSimpanSlug = btnIkon(MugenIcons.simpan, "Simpan Alamat Booking");
    linkCard.appendChild(MugenUI.el("div", { class: "bs-sekat-h" }));
    linkCard.appendChild(lblBs("Ubah Alamat Booking"));
    linkCard.appendChild(MugenUI.el("div", { class: "bs-baris" }, [MugenUI.selectIcon(MugenIcons.tautan, inSlug), btnSimpanSlug]));
    linkCard.appendChild(MugenUI.el("div", { class: "bs-hint" }, "huruf kecil & angka saja, tanpa spasi/karakter khusus"));
    linkCard.appendChild(errorBoxSlug);

    function terapkanBookingSlug(hasil) {
      inLink.value = hasil.booking_url || "";
      btnBukaLink.href = hasil.booking_url || "#";
      inSlug.value = hasil.booking_slug || "";
    }

    try {
      terapkanBookingSlug(await MugenApi.get("/api/booking/booking-slug"));
    } catch (e) {
      errorBoxSlug.textContent = e.message;
    }

    btnSimpanSlug.addEventListener("click", async () => {
      errorBoxSlug.textContent = "";
      try {
        const hasil = await MugenUI.withButtonLoading(btnSimpanSlug, () => MugenApi.put(
          "/api/booking/booking-slug", { booking_slug: inSlug.value.trim().toLowerCase() },
        ));
        terapkanBookingSlug(hasil);
        MugenUI.toast("Alamat booking disimpan.", "success");
      } catch (e) { errorBoxSlug.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    const card = MugenUI.el("div", { class: "card oh-card" });
    barisAtas.appendChild(card);
    card.appendChild(kepalaBs(MugenIcons.setting, "Pengaturan Booking",
      "Pengaturan umum untuk sistem booking. Durasi per service diatur di menu Setting > Layanan (bukan di sini)."));

    let s;
    try { s = await MugenApi.get("/api/booking/pengaturan"); } catch (e) { card.appendChild(MugenUI.el("div", {}, e.message)); return; }

    // PERMINTAAN Owner: Interval Slot dropdown 30/60 menit saja (bukan input
    // bebas lagi) -- supaya Durasi Layanan (Setting > Layanan, dropdown
    // kelipatan interval ini) SELALU pas dengan kandidat jam booking, tidak
    // pernah menyisakan sisa menit "ganjil" antar-booking.
    const inInterval = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "30" }, "30 menit"),
      MugenUI.el("option", { value: "60" }, "60 menit"),
    ]);
    if (s.interval_menit !== 30 && s.interval_menit !== 60) {
      // Nilai lama dari sebelum dropdown ini ada (bebas >=5 menit) --
      // ditampilkan apa adanya supaya tidak hilang diam-diam, sampai Owner
      // memilih salah satu dari 30/60 secara eksplisit.
      inInterval.appendChild(MugenUI.el("option", { value: String(s.interval_menit) },
        `${s.interval_menit} menit (nilai lama)`));
    }
    inInterval.value = String(s.interval_menit);
    const inMaksHari = MugenUI.el("input", { type: "number", min: "1", placeholder: "—", value: MugenUI.nilaiTampilAngka(s.maksimal_hari_kedepan) });
    const errorBox = MugenUI.el("div", { class: "login-error" });
    const btnSimpan = btnIkon(MugenIcons.simpan, "Simpan");

    card.appendChild(lblBs("Interval Slot (menit)"));
    card.appendChild(MugenUI.selectIcon(MugenIcons.clock, inInterval));
    card.appendChild(MugenUI.el("div", { class: "bs-info" }, [
      MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
      MugenUI.el("span", {}, "Durasi layanan di Setting > Layanan harus merupakan kelipatan dari interval ini. " +
        "Perubahan interval akan ditolak jika masih ada durasi layanan yang tidak sesuai."),
    ]));
    card.appendChild(lblBs("Maksimal Booking ke Depan (hari)"));
    card.appendChild(MugenUI.el("div", { class: "bs-baris" }, [MugenUI.selectIcon(MugenIcons.calendar, inMaksHari), btnSimpan]));
    card.appendChild(errorBox);

    btnSimpan.addEventListener("click", async () => {
      errorBox.textContent = "";
      // PERMINTAAN Owner ("nilai kosong tidak otomatis dianggap 0"):
      // Maksimal Booking ke Depan wajib diisi -- Interval Slot sekarang
      // dropdown (selalu ada nilai terpilih, tidak perlu divalidasi lagi
      // di sini, cukup validasi 30/60 di backend).
      const interval = Number(inInterval.value);
      const maksHari = MugenUI.bacaAngkaWajib(inMaksHari);
      if (maksHari === null || maksHari < 1) { errorBox.textContent = "Maksimal Booking ke Depan wajib diisi, minimal 1 hari."; return; }
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put("/api/booking/pengaturan", {
          interval_menit: interval, maksimal_hari_kedepan: maksHari,
        }));
        MugenUI.toast("Pengaturan booking disimpan.", "success");
      } catch (e) { errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    // --- Pesan Booking (transaksional -- BUKAN konten tampilan website,
    // lihat komentar di booking_db.py: Header/Footer/Pesan Pembuka
    // DIPINDAHKAN ke Booking > Website Content, field di bawah ini tetap
    // di sini karena murni pesan konfirmasi & validasi form) ---
    const pesanCard = MugenUI.el("div", { class: "card oh-card" });
    body.appendChild(pesanCard);
    pesanCard.appendChild(kepalaBs(MugenIcons.pesanChat, "Pesan Booking",
      "Atur pesan yang ditampilkan pada proses booking. Tampilan Hero/Footer halaman Website diatur di Booking → Website Content."));

    const inPenutup = MugenUI.el("textarea", {}, s.pesan_penutup || "");
    const inNamaKosong = MugenUI.el("input", { type: "text", value: s.pesan_nama_kosong || "" });
    const inWaInvalid = MugenUI.el("input", { type: "text", value: s.pesan_whatsapp_invalid || "" });
    const errorBoxPesan = MugenUI.el("div", { class: "login-error" });
    const btnSimpanPesan = btnIkon(MugenIcons.simpan, "Simpan");

    pesanCard.appendChild(MugenUI.el("div", { class: "bs-pesan-grid" }, [
      MugenUI.el("div", {}, [lblBs("Pesan Penutup (tampil setelah booking berhasil)"), inPenutup]),
      MugenUI.el("div", { class: "bs-pesan-kanan" }, [
        lblBs("Pesan Validasi: Nama Kosong"), inNamaKosong,
        lblBs("Pesan Validasi: WhatsApp Tidak Valid"), inWaInvalid,
        errorBoxPesan,
        MugenUI.el("div", { class: "bs-simpan-kanan" }, btnSimpanPesan),
      ]),
    ]));

    btnSimpanPesan.addEventListener("click", async () => {
      errorBoxPesan.textContent = "";
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnSimpanPesan, () => MugenApi.put("/api/booking/pengaturan", {
          pesan_penutup: inPenutup.value.trim(),
          pesan_nama_kosong: inNamaKosong.value.trim(),
          pesan_whatsapp_invalid: inWaInvalid.value.trim(),
        }));
        MugenUI.toast("Pesan booking disimpan.", "success");
      } catch (e) { errorBoxPesan.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    // --- Reset Riwayat Booking (mengantisipasi data menumpuk) -- pola
    // SAMA PERSIS seperti "Reset Riwayat Absensi Karyawan" di
    // pages/absensi.js: Owner ATAU Admin (staff) SAMA-SAMA boleh (backend
    // require_owner_or_staff, TANPA delegasi permission terpisah). ---
    const resetCard = MugenUI.el("div", { class: "card oh-card bs-reset" });
    body.appendChild(resetCard);
    const inResetSebelum = MugenUI.el("input", { type: "date" });
    const btnResetRiwayat = btnIkon(MugenIcons.tempatSampah, "Hapus Riwayat Booking", "bs-btn-bahaya");
    resetCard.appendChild(MugenUI.el("div", { class: "bs-reset-grid" }, [
      kepalaBs(MugenIcons.tempatSampah, "Reset Riwayat Booking",
        "Hapus seluruh riwayat booking secara permanen, termasuk riwayat pembayaran dari payment gateway. Tindakan ini TIDAK BISA dibatalkan.", "bs-reset-kepala"),
      MugenUI.el("div", {}, [
        lblBs("Hapus booking sebelum tanggal"),
        MugenUI.el("div", { class: "bs-baris" }, [MugenUI.selectIcon(MugenIcons.calendar, inResetSebelum), btnResetRiwayat]),
        MugenUI.el("div", { class: "bs-hint" }, "Kosongkan tanggal untuk menghapus SEMUA booking. Jika diisi, booking hari ini/mendatang tetap aman."),
      ]),
    ]));

    btnResetRiwayat.addEventListener("click", async () => {
      const cakupan = inResetSebelum.value
        ? `SEBELUM ${MugenUI.namaTanggalIndo(inResetSebelum.value)}`
        : "SEMUA (tanpa batas tanggal)";
      if (!(await MugenUI.confirmModal({ message: `Hapus PERMANEN riwayat Booking ${cakupan}? Tindakan ini TIDAK BISA dibatalkan (data terhapus sampai ke database, termasuk riwayat transaksi Payment Gateway terkait).`, danger: true }))) return;
      try {
        const qs = inResetSebelum.value ? `?sebelum_tanggal=${inResetSebelum.value}` : "";
        const hasil = await MugenUI.withButtonLoading(btnResetRiwayat, () => MugenApi.del(`/api/booking/riwayat${qs}`));
        MugenUI.toast(`${hasil.jumlah_dihapus} booking dihapus.`, "success", { force: true });
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    });
  }

  // ================= TAB: WEBSITE CONTENT (Owner-only) =================
  // REVISI STRUKTUR WEBSITE CONTENT: SATU-SATUNYA tempat pengaturan
  // tampilan halaman publik /book -- Tagline, Deskripsi, Alamat, Nomor
  // WhatsApp, Instagram, dan Hero Image genuinely DIKELOLA DI SINI sekarang
  // (dipindah dari Identitas Barbershop, BUKAN dibaca read-only lagi).
  // Field yang TETAP di tab lain (Nama Barbershop/Email/Logo di Identitas;
  // jam & hari libur di Operating Hours; pesan konfirmasi/validasi di
  // Booking Settings) tetap hanya ditampilkan sebagai ringkasan + arahan.
  // SEO/Branding warna/Favicon/Splash Screen/link CTA eksternal/Footer
  // legal SUDAH DIHAPUS TOTAL -- tidak ada pengaturan untuk itu lagi.
  async function renderWebsiteContent(body) {
    let content;
    try {
      content = await MugenApi.get("/api/website/content");
    } catch (e) {
      body.appendChild(MugenUI.el("div", {}, e.message));
      return;
    }

    // PERMINTAAN OWNER (simplifikasi admin Website Content): Hero Video,
    // Choose Barber, Foto About, Gallery, Opening Hours, dan Contact
    // dihapus dari tab ini (masing-masing sudah diatur/dikelola dari
    // tab/menu lain, atau memang dianggap tidak perlu) -- TAMPILAN halaman
    // publik /book TIDAK berubah, ini murni simplifikasi UI admin. Field
    // hero_tipe SELALU dikirim "image" (pilihan video sudah dihapus dari
    // sini) dan telepon tetap dikirim apa adanya (dibekukan di nilai
    // terakhirnya, tidak lagi ada field untuk mengubahnya).
    async function simpanContent(patch) {
      Object.assign(content, patch);
      await MugenApi.put("/api/website/content", {
        hero_tipe: "image", tagline: content.tagline,
        about_judul: content.about_judul, about_deskripsi: content.about_deskripsi,
        alamat: content.alamat, visit_maps_embed_url: content.visit_maps_embed_url, visit_maps_link: content.visit_maps_link,
        instagram: content.instagram, tiktok: content.tiktok, whatsapp: content.whatsapp,
        telepon: content.telepon,
        booking_cta_judul: content.booking_cta_judul, booking_cta_subjudul: content.booking_cta_subjudul,
        booking_cta_tombol_teks: content.booking_cta_tombol_teks,
        syarat_ketentuan_booking: content.syarat_ketentuan_booking,
      });
    }

    // RESTYLE Website Content (PERMINTAAN Owner, tampilan saja): satu kartu
    // besar berisi kartu Hero (lebar penuh), About + Visit Us, Social Media +
    // Book Appointment, lalu Syarat & Ketentuan.
    const kepalaWc = (ikon, judul, sub) => MugenUI.el("div", { class: "oh-head wc-head" }, [
      MugenUI.el("span", { class: "bm-head-ikon", html: ikon }),
      MugenUI.el("div", {}, [MugenUI.el("h2", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
    ]);
    const barisWc = (label, input, ikon) => MugenUI.el("div", { class: "wc-baris" }, [
      MugenUI.el("label", { class: "bm-label" }, ikon ? [MugenUI.el("span", { class: "wc-ikon-label", html: ikon }), label] : label),
      input,
    ]);
    const btnWc = (teks) => MugenUI.el("button", { class: "btn-primary oh-btn wc-simpan", type: "button" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), teks,
    ]);
    const wcWrap = MugenUI.el("div", { class: "card bh-wrap wc-wrap" });
    body.appendChild(wcWrap);
    wcWrap.appendChild(MugenUI.el("div", { class: "oh-head bh-head" }, [
      MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.jendela }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Website Content"),
        MugenUI.el("div", { class: "subtitle" },
          "Kelola konten yang ditampilkan pada website booking publik. Seluruh konten di sini tampil di halaman Website publik (/book), langsung tanpa perlu deploy ulang. Field yang bertanda \"dikelola di ...\" diedit dari tab/menu lain supaya tidak ada dua tempat berbeda untuk data yang sama."),
      ]),
    ]));
    const wcGrid1 = MugenUI.el("div", { class: "wc-grid" });
    const wcGrid2 = MugenUI.el("div", { class: "wc-grid" });

    // --- Hero ---
    const heroCard = MugenUI.el("div", { class: "card oh-card wc-kartu" });
    wcWrap.appendChild(heroCard);
    heroCard.appendChild(kepalaWc(MugenIcons.gambar, "Hero", "Atur gambar utama dan tagline pada halaman booking. Nama Brand & Logo dikelola di Setting → Identitas Barbershop."));

    // Hero Image: pratinjau + tombol pensil (ganti) & tempat sampah (hapus) di atas gambar.
    const heroImagePreview = MugenUI.el("img", { class: "wc-hero-img", style: content.hero_image_url ? "" : "display:none;", alt: "Hero Image" });
    if (content.hero_image_url) heroImagePreview.src = MUGEN_API_BASE + content.hero_image_url;
    const inHeroImageFile = MugenUI.el("input", { type: "file", accept: "image/jpeg,image/png,image/webp", style: "display:none;" });
    const btnUploadHeroImage = MugenUI.el("button", { type: "button", class: "wc-hero-btn", title: "Upload / Ganti Hero Image", "aria-label": "Upload / Ganti Hero Image", html: MugenIcons.pensil });
    const btnHapusHeroImage = MugenUI.el("button", { type: "button", class: "wc-hero-btn wc-hero-btn--hapus", title: "Hapus Hero Image", "aria-label": "Hapus Hero Image", html: MugenIcons.tempatSampah });
    const errorHeroImage = MugenUI.el("div", { class: "login-error" });
    const heroKosong = MugenUI.el("div", { class: "wc-hero-kosong", style: content.hero_image_url ? "display:none;" : "" }, "Belum ada Hero Image");
    const heroBox = MugenUI.el("div", { class: "wc-hero-box" }, [heroImagePreview, heroKosong, inHeroImageFile, MugenUI.el("div", { class: "wc-hero-aksi" }, [btnUploadHeroImage, btnHapusHeroImage])]);

    // Pensil membuka pemilih file lalu langsung mengunggah (alur unggah/hapus di bawah tidak berubah).
    btnUploadHeroImage.addEventListener("click", () => { errorHeroImage.textContent = ""; inHeroImageFile.click(); });
    inHeroImageFile.addEventListener("change", async () => {
      errorHeroImage.textContent = "";
      if (!inHeroImageFile.files || !inHeroImageFile.files[0]) return;
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        const hasil = await MugenUI.withButtonLoading(btnUploadHeroImage,
          () => MugenApi.uploadFile("/api/website/hero-image", inHeroImageFile.files[0]));
        content.hero_image_url = hasil.hero_image_url;
        heroImagePreview.src = MUGEN_API_BASE + hasil.hero_image_url + "&t=" + Date.now();
        heroImagePreview.style.display = "";
        heroKosong.style.display = "none";
        MugenUI.toast("Hero Image disimpan.", "success");
      } catch (e) { errorHeroImage.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
      inHeroImageFile.value = "";
    });
    btnHapusHeroImage.addEventListener("click", async () => {
      if (!(await MugenUI.confirmModal({ message: "Hapus Hero Image yang sedang aktif?", danger: true }))) return;
      try {
        await MugenUI.withButtonLoading(btnHapusHeroImage, () => MugenApi.del("/api/website/hero-image"));
        content.hero_image_url = null;
        heroImagePreview.style.display = "none";
        heroKosong.style.display = "";
        MugenUI.toast("Hero Image dihapus.", "success");
      } catch (e) { MugenUI.toast(e.message, "error"); }
    });

    const inTagline = MugenUI.el("input", { type: "text", value: content.tagline || "", placeholder: "mis. We don't fix hair. We fix egos." });

    const errorHero = MugenUI.el("div", { class: "login-error" });
    const btnSimpanHero = btnWc("Simpan Hero");
    heroCard.appendChild(MugenUI.el("div", { class: "wc-hero" }, [
      heroBox,
      MugenUI.el("div", { class: "wc-hero-tengah" }, [MugenUI.el("label", { class: "bm-label" }, "Tagline / Headline"), inTagline]),
      MugenUI.el("div", { class: "bs-info wc-hero-info" }, [
        MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
        MugenUI.el("span", {}, "Format gambar: JPG, PNG, WebP. Rasio rekomendasi: 16:9. Maksimal ukuran: 10 MB."),
      ]),
      MugenUI.el("div", { class: "wc-hero-simpan" }, btnSimpanHero),
    ]));
    heroCard.appendChild(errorHeroImage);
    heroCard.appendChild(errorHero);
    btnSimpanHero.addEventListener("click", async () => {
      errorHero.textContent = "";
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnSimpanHero, () => simpanContent({
          hero_tipe: "image", tagline: inTagline.value.trim(),
        }));
        MugenUI.toast("Hero disimpan.", "success");
      } catch (e) { errorHero.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    // --- About ---
    const aboutCard = MugenUI.el("div", { class: "card oh-card wc-kartu" });
    wcGrid1.appendChild(aboutCard);
    aboutCard.appendChild(kepalaWc(MugenIcons.karyawan, "About", "Atur judul dan deskripsi tentang barbershop kamu."));
    const inAboutJudul = MugenUI.el("input", { type: "text", value: content.about_judul || "" });
    const inAboutDeskripsi = MugenUI.el("textarea", {}, content.about_deskripsi || "");
    aboutCard.appendChild(barisWc("Judul", inAboutJudul));
    aboutCard.appendChild(barisWc("Deskripsi", inAboutDeskripsi));

    const errorAbout = MugenUI.el("div", { class: "login-error" });
    const btnSimpanAbout = btnWc("Simpan About");
    aboutCard.appendChild(errorAbout);
    aboutCard.appendChild(MugenUI.el("div", { class: "wc-simpan-baris" }, btnSimpanAbout));
    btnSimpanAbout.addEventListener("click", async () => {
      errorAbout.textContent = "";
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnSimpanAbout,
          () => simpanContent({ about_judul: inAboutJudul.value.trim(), about_deskripsi: inAboutDeskripsi.value.trim() }));
        MugenUI.toast("About disimpan.", "success");
      } catch (e) { errorAbout.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    // --- Visit Us ---
    const visitCard = MugenUI.el("div", { class: "card oh-card wc-kartu" });
    wcGrid1.appendChild(visitCard);
    visitCard.appendChild(kepalaWc(MugenIcons.mapPin, "Visit Us", "Atur informasi alamat dan tautan lokasi toko."));
    const inAlamat = MugenUI.el("textarea", {}, content.alamat || "");
    const inMapsEmbed = MugenUI.el("input", { type: "text", value: content.visit_maps_embed_url || "", placeholder: "URL src iframe Google Maps Embed" });
    const inMapsLink = MugenUI.el("input", { type: "text", value: content.visit_maps_link || "", placeholder: "Link “Buka di Google Maps”" });
    visitCard.appendChild(barisWc("Alamat", inAlamat));
    visitCard.appendChild(barisWc("Google Maps Embed URL", inMapsEmbed));
    visitCard.appendChild(barisWc("Link Google Maps", inMapsLink));
    const errorVisit = MugenUI.el("div", { class: "login-error" });
    const btnSimpanVisit = btnWc("Simpan Visit Us");
    visitCard.appendChild(errorVisit);
    visitCard.appendChild(MugenUI.el("div", { class: "wc-simpan-baris" }, btnSimpanVisit));
    btnSimpanVisit.addEventListener("click", async () => {
      errorVisit.textContent = "";
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnSimpanVisit, () => simpanContent({
          alamat: inAlamat.value.trim(), visit_maps_embed_url: inMapsEmbed.value.trim(), visit_maps_link: inMapsLink.value.trim(),
        }));
        MugenUI.toast("Visit Us disimpan.", "success");
      } catch (e) { errorVisit.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    // --- Social Media ---
    wcWrap.appendChild(wcGrid1);
    const socialCard = MugenUI.el("div", { class: "card oh-card wc-kartu" });
    wcGrid2.appendChild(socialCard);
    socialCard.appendChild(kepalaWc(MugenIcons.bagikan, "Social Media", "Atur tautan media sosial dan WhatsApp. Ikon hanya tampil di Website kalau link-nya diisi."));
    const inInstagram = MugenUI.el("input", { type: "text", value: content.instagram || "", placeholder: "https://instagram.com/..." });
    const inTiktok = MugenUI.el("input", { type: "text", value: content.tiktok || "", placeholder: "https://tiktok.com/@..." });
    const inWhatsapp = MugenUI.el("input", { type: "text", value: content.whatsapp || "", placeholder: "08xxxxxxxxxx" });
    socialCard.appendChild(barisWc("Instagram", inInstagram, MugenIcons.instagram));
    socialCard.appendChild(barisWc("TikTok", inTiktok, MugenIcons.tiktok));
    socialCard.appendChild(barisWc("WhatsApp", inWhatsapp, MugenIcons.whatsapp));
    const errorSocial = MugenUI.el("div", { class: "login-error" });
    const btnSimpanSocial = btnWc("Simpan Social Media");
    socialCard.appendChild(errorSocial);
    socialCard.appendChild(MugenUI.el("div", { class: "wc-simpan-baris" }, btnSimpanSocial));
    btnSimpanSocial.addEventListener("click", async () => {
      errorSocial.textContent = "";
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnSimpanSocial, () => simpanContent({
          instagram: inInstagram.value.trim(), tiktok: inTiktok.value.trim(), whatsapp: inWhatsapp.value.trim(),
        }));
        MugenUI.toast("Social Media disimpan.", "success");
      } catch (e) { errorSocial.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    // --- Book Appointment (satu-satunya tombol CTA di halaman, SELALU
    // mengarah ke form booking -- tidak ada pengaturan link, lihat
    // instruksi #7) ---
    const ctaCard = MugenUI.el("div", { class: "card oh-card wc-kartu" });
    wcGrid2.appendChild(ctaCard);
    ctaCard.appendChild(kepalaWc(MugenIcons.kalenderCek, "Book Appointment", "Atur judul, subjudul, dan teks tombol ajakan booking. Tombol ini selalu membuka form booking (posisinya di bawah Opening Hours, di atas Connect With Us)."));
    const inCtaJudul = MugenUI.el("input", { type: "text", value: content.booking_cta_judul || "", placeholder: "mis. Ready for your next cut?" });
    const inCtaSubjudul = MugenUI.el("input", { type: "text", value: content.booking_cta_subjudul || "" });
    const inCtaTombolTeks = MugenUI.el("input", { type: "text", value: content.booking_cta_tombol_teks || "", placeholder: "Book Appointment" });
    ctaCard.appendChild(barisWc("Heading", inCtaJudul));
    ctaCard.appendChild(barisWc("Subheading (opsional)", inCtaSubjudul));
    ctaCard.appendChild(barisWc("Tulisan Tombol", inCtaTombolTeks));
    const errorCta = MugenUI.el("div", { class: "login-error" });
    const btnSimpanCta = btnWc("Simpan CTA");
    ctaCard.appendChild(errorCta);
    ctaCard.appendChild(MugenUI.el("div", { class: "wc-simpan-baris" }, btnSimpanCta));
    btnSimpanCta.addEventListener("click", async () => {
      errorCta.textContent = "";
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnSimpanCta, () => simpanContent({
          booking_cta_judul: inCtaJudul.value.trim(), booking_cta_subjudul: inCtaSubjudul.value.trim(),
          booking_cta_tombol_teks: inCtaTombolTeks.value.trim(),
        }));
        MugenUI.toast("Book Appointment disimpan.", "success");
      } catch (e) { errorCta.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });

    // --- Syarat & Ketentuan Booking Online (PERMINTAAN Owner): link kecil
    // di fase Pembayaran Booking Online, muncul sebagai kartu saat diklik
    // -- lihat renderFaseMetode() di book_public.js. Kosong = link
    // disembunyikan total (pola sama seperti nomor WA bantuan di atas).
    wcWrap.appendChild(wcGrid2);
    const syaratCard = MugenUI.el("div", { class: "card oh-card wc-kartu" });
    wcWrap.appendChild(syaratCard);
    const inSyarat = MugenUI.el("textarea", { rows: 8, placeholder: "mis. 1. Booking yang sudah dikonfirmasi tidak dapat dibatalkan sepihak..." }, content.syarat_ketentuan_booking || "");
    const errorSyarat = MugenUI.el("div", { class: "login-error" });
    const btnSimpanSyarat = btnWc("Simpan Syarat & Ketentuan");
    syaratCard.appendChild(MugenUI.el("div", { class: "wc-syarat" }, [
      kepalaWc(MugenIcons.dokumen, "Syarat & Ketentuan Booking Online",
        "Tampil sebagai link di halaman Booking Online, pada tahap pemilihan metode pembayaran. Kosongkan untuk menyembunyikan link ini sama sekali."),
      MugenUI.el("div", {}, [MugenUI.el("label", { class: "bm-label" }, "Isi Syarat & Ketentuan"), inSyarat, errorSyarat]),
      MugenUI.el("div", { class: "wc-syarat-simpan" }, btnSimpanSyarat),
    ]));
    btnSimpanSyarat.addEventListener("click", async () => {
      errorSyarat.textContent = "";
      try {
        await MugenUI.withButtonLoading(btnSimpanSyarat,
          () => simpanContent({ syarat_ketentuan_booking: inSyarat.value.trim() }));
        MugenUI.toast("Syarat & Ketentuan disimpan.", "success");
      } catch (e) { errorSyarat.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
    });
  }

  // BUGFIX (laporan Owner: badge+suara booking baru muncul normal, TAPI
  // baris baru TIDAK muncul di tabel Booking List kalau halaman ditinggal
  // beberapa menit tanpa disentuh -- harus pindah menu dulu baru
  // kelihatan): pola SAMA PERSIS pages/live_chat.js -- PWA (terutama iOS)
  // SECARA AGRESIF membekukan JavaScript halaman begitu tidak di depan
  // mata (layar terkunci/app dipindah ke background/minimize). Push-nya
  // SENDIRI terkirim normal (service worker TETAP jalan, showNotification()
  // tetap bunyi) -- tapi listener "message" di app.js yang biasanya
  // memicu refreshDiamDiam() tidak sempat berjalan karena halamannya
  // sedang "dibekukan" saat push itu tiba. SATU listener document-level
  // ini didaftarkan SEKALI untuk sisa umur SPA (bukan tiap render()),
  // menyegarkan diam-diam begitu halaman terlihat lagi -- HANYA kalau
  // menu Booking yang sedang aktif DAN salah satu tab booking (Hari Ini/
  // Akan Datang/Semua Booking/Booking List) yang sedang terbuka
  // (_bookingQuietReload null kalau tab aktif Calendar/Operating Hours
  // atau menu lain sama sekali).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (!location.hash.startsWith("#/booking")) return;
    if (_bookingQuietReload) _bookingQuietReload({ silent: true });
  });

  return { render, refreshDiamDiam, terapkanPushBookingList };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageBooking begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageBooking = PageBooking;
