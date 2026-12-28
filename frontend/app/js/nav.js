// nav.js — sidebar. Menu Pengeluaran (Tahap 9), Setting (Tahap 10), Produk
// (Tahap 11), dan Sinkronisasi (Tahap 12) sudah aktif, KHUSUS admin —
// backend juga menolak barber lewat require_admin, ini bukan satu-satunya
// lapis perlindungan.
// Nama & logo barbershop (TAHAP 10) TIDAK hardcode di sini — dibaca lewat
// brand.js (MugenBrand) dari /api/pengaturan/identitas.

const MugenNav = (() => {
  // REVISI UI/UX Premium: Sidebar Collapse (desktop) -- BARU TOTAL,
  // sebelumnya sidebar hanya punya mode buka/tutup mobile (hamburger,
  // TIDAK disentuh di sini). Preferensi murni per-perangkat (localStorage,
  // BUKAN disinkronkan ke server seperti Dark Mode di theme.js -- collapse
  // sidebar cuma masuk akal untuk layar lebar tempat sidebar ada, tidak
  // ada alasan menyamakannya lintas perangkat).
  const COLLAPSE_KEY = "mugen_sidebar_collapsed";

  function _collapsedTersimpan() {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  }

  // Inisial 2 huruf dari label menu -- dipakai lingkaran kecil saat
  // sidebar collapsed (BUKAN ikon custom baru, codebase ini tidak punya
  // aset ikon per menu sama sekali; menambah SVG/gambar untuk tiap item
  // di luar cakupan revisi motion/animasi murni).
  function _inisialLabel(label) {
    const kata = String(label || "").trim().split(/\s+/).filter(Boolean);
    if (kata.length >= 2) return (kata[0][0] + kata[1][0]).toUpperCase();
    return (kata[0] || "?").slice(0, 2).toUpperCase();
  }


  // REVISI BESAR Hak Akses (hapus Role "Admin" bawaan, lihat backend
  // permissions.py::PERMISSION_TREE): SEMUA menu (KECUALI Billing & Hak
  // Akses User, lihat renderHakAksesAdmin() di pengaturan.js) SEKARANG
  // grantable Owner ke Role manapun -- `roles` di bawah TETAP dipakai
  // sebagai gerbang PERTAMA (tipe akun: admin/staff/barber, TIDAK PERNAH
  // disentuh untuk Owner/Barber), field BARU `izin` (opsional) adalah
  // gerbang KEDUA KHUSUS untuk 'staff' -- root key izin_* menu ini (dari
  // PERMISSION_TREE) yang dicek lewat MugenMenuAccess.has() di
  // _bangunItemNav()/_lolosIzin() di bawah SEBELUM menu ditampilkan. Menu
  // TANPA field `izin` (Dashboard/Karyawan/Absensi dst -- granularitasnya
  // sendiri sudah diatur DI DALAM halamannya masing-masing, lihat
  // menu_access.js) tetap tampil untuk SEMUA role di `roles`.
  // PERMINTAAN Owner (urutan sidebar): Point of Sale & Input Data dipindah
  // lebih atas (dipakai tiap hari -- checkout kasir & input transaksi),
  // Karyawan (pengelolaan staf, dipakai lebih jarang) dipindah lebih
  // bawah. Isi tiap entri/grup TIDAK berubah sama sekali, murni urutannya.
  const MENU = [
    { hash: "#/dashboard", label: "Dashboard", roles: ["admin", "staff", "barber"], icon: MugenIcons.dashboard },
    // FITUR BARU Point of Sale (Kasir walk-in): dua tab (Kasir/Transaksi
    // Hari Ini), hak akses sendiri (izin_pos_lihat/izin_pos_kelola).
    { hash: "#/pos", label: "Point of Sale", roles: ["admin", "staff"], izin: "izin_pos_lihat", icon: MugenIcons.pos },
    { hash: "#/rekap", label: "Rekap", roles: ["admin", "staff", "barber"], izin: "izin_rekap_lihat", icon: MugenIcons.rekap },
    // REVISI: Input Data sekarang khusus admin -- Barber hanya Dashboard + Rekap.
    { hash: "#/input-data", label: "Input Data", roles: ["admin", "staff"], izin: "izin_input_data_lihat", icon: MugenIcons.inputData },
    // Modul BARU Absensi (GPS Check In/Out Geofencing) -- berdiri sendiri,
    // TIDAK terhubung ke Izin & Cuti/Barber Holiday (keputusan eksplisit
    // Owner). Barber: self-service Check In/Out + riwayat sendiri. Owner/
    // Admin: dashboard + daftar semua barber + Pengaturan Absensi (lihat
    // routers/attendance.py untuk detail hak akses -- REVISI feedback
    // Owner: Pengaturan Absensi sebelumnya tab terpisah di menu Setting,
    // sekarang dipindahkan ke SINI, jadi satu tempat dengan menu Absensi
    // itu sendiri, lihat pages/absensi.js::renderPengaturanAbsensi()).
    // AUDIT (enforcement paket/subscription): backend menggerbang SELURUH
    // /api/attendance dengan fitur "absensi" (routers/attendance.py, lihat
    // feature_access.py) -- `feature` di sini SEKARANG ikut menyembunyikan
    // menunya kalau tenant tidak punya fitur itu (sebelumnya menu tetap
    // tampil, tenant baru tahu lewat 403 di dalam halaman). Lihat
    // _lolosFitur() di bawah untuk cara field `feature` ini dipakai.
    // REVISI Work #2 (Superadmin Package Permission Tree): kode fitur
    // "absensi" tersendiri DIHAPUS -- ikon gembok 🔒 paket (field `feature`)
    // TIDAK LAGI dipakai di sini (akan selalu "terkunci" keliru kalau
    // dipertahankan, karena kodenya sudah tidak ada di katalog manapun) --
    // gerbang package-level SEKARANG lewat izin_absensi_lihat, ditegakkan
    // backend (auth.py::require_menu_feature()), BUKAN ditampilkan sebagai
    // gembok di sini.
    // `izinPaket` (BEDA dari `izin`): root Absensi TIDAK punya field `izin`
    // biasa (Role-nya has_any beberapa key -- izin_absensi_lihat/
    // _pengaturan/_koreksi, lihat routers/attendance.py::_cek_akses_lihat()
    // -- field `izin` tunggal di sini akan KELIRU menyembunyikan menu untuk
    // staff yang HANYA punya salah satu dari ketiganya), tapi batas PAKET
    // (Package Permission Tree) tetap satu root tunggal -- `izinPaket`
    // dicek TERPISAH khusus untuk itu (lihat _terkunciPaket()/
    // cariIzinUntukHash() di bawah, fallback ke `izin` kalau tidak diisi).
    { hash: "#/absensi", label: "Absensi", roles: ["admin", "staff", "barber"], izinPaket: "izin_absensi_lihat", icon: MugenIcons.absensi },
    // FITUR Kru (OB): checklist Pekerjaan -- Owner/Admin (izin_pekerjaan_kelola)
    // kelola daftar jobdesk + pantau semua Kru, Kru sendiri (izin_pekerjaan_
    // lihat saja) checklist/riwayat miliknya sendiri (lihat pages/pekerjaan.js,
    // role dibedakan DI DALAM file itu sendiri). PERMINTAAN Owner: label menu
    // ini "Operasional Kru" (bukan "Pekerjaan") -- hash/key/izin TIDAK berubah.
    { hash: "#/pekerjaan", label: "Operasional Kru", roles: ["admin", "staff"], izin: "izin_pekerjaan_lihat", icon: MugenIcons.pekerjaan },
    // BOOKING: Owner/Admin full access; Barber hanya lihat booking
    // miliknya sendiri (dibedakan DI DALAM booking.js sendiri lewat user.role).
    { hash: "#/booking", label: "Booking", roles: ["admin", "staff", "barber"], izin: "izin_booking_lihat",
      badgeId: "booking-badge", badgeRoles: ["admin", "staff"], icon: MugenIcons.booking },
    // Modul Keuangan -- Fase 1: Pemasukan, Fase 2 (semula Transfer Kas/Bank,
    // dihapus & diganti Uang Kas -- lihat uang_kas_db.py): Uang Kas.
    // Pengeluaran (Tahap 9, sudah ada sejak lama) DIPINDAH ke sini sebagai
    // child -- hash/route/halaman-nya TIDAK berubah sama sekali (tetap
    // #/pengeluaran, tetap PagePengeluaran), murni penataan ulang lokasi di
    // sidebar sesuai pengelompokan modul di spesifikasi, BUKAN perubahan
    // fitur.
    { label: "Keuangan", roles: ["admin", "staff"], icon: MugenIcons.keuangan, children: [
      { hash: "#/keuangan/pemasukan", label: "Pemasukan", roles: ["admin", "staff"], izin: "izin_pemasukan_lihat" },
      // Menu GABUNGAN (permintaan Owner): Uang Kas + Pengeluaran menampilkan
      // riwayat hampir sama -> satu halaman. `izinAlt` = izin KEDUA: menu
      // tampil kalau salah satu dari `izin`/`izinAlt` dimiliki.
      { hash: "#/keuangan/kas-pengeluaran", label: "Kas & Pengeluaran", roles: ["admin", "staff"],
        izin: "izin_uang_kas_lihat", izinAlt: "izin_pengeluaran_lihat" },
      // Implementasi Payment Gateway & Riwayat Transaksi Multi-Tenant:
      // riwayat transaksi Payment Gateway booking milik toko ini sendiri
      // (lihat pages/riwayat_transaksi.js). Label diperjelas (PERMINTAAN
      // OWNER) supaya tidak tertukar dengan tab "Transaksi" di menu Rekap.
      { hash: "#/keuangan/riwayat-transaksi", label: "Riwayat Transaksi (Payment Gateway)", roles: ["admin", "staff"],
        izin: "izin_riwayat_transaksi_lihat" },
      // Settlement Faspay per Terminal (Tenant): closing harian transaksi
      // Faspay SNAP Advance toko ini sendiri (lihat pages/settlement_faspay.js).
      { hash: "#/settlement-faspay", label: "Rekap Pembayaran Faspay", roles: ["admin", "staff"], izin: "izin_settlement_faspay_lihat" },
    ]},
    // Modul Karyawan -- Fase 1: Slip Gaji, Fase 2: Kasbon, Fase 3: Komisi,
    // Fase 4: Reimburse, Fase 5: Izin & Cuti. `children` dirender sebagai
    // grup expand/collapse KALAU child yang lolos filter role >= 2 (kondisi
    // ini sejak Kasbon); kalau cuma 1, otomatis dirender sebagai link flat
    // biasa (lihat _bangunItemNav()) -- supaya tidak ada dropdown kosong-
    // satu-item yang janggal. `badgeId`/`badgeRoles` (Izin & Cuti) dipakai
    // izin_notif.js untuk badge jumlah pengajuan pending, pola sama seperti
    // badge Booking di bawah (lihat _bangunItemNav()).
    { label: "Karyawan", roles: ["admin", "staff", "barber"], icon: MugenIcons.karyawan, children: [
      { hash: "#/karyawan/slip-gaji", label: "Slip Gaji", roles: ["admin", "staff", "barber"] },
      { hash: "#/karyawan/kasbon", label: "Kasbon", roles: ["admin", "staff", "barber"] },
      { hash: "#/karyawan/komisi", label: "Komisi", roles: ["admin", "staff", "barber"] },
      { hash: "#/karyawan/reimburse", label: "Reimburse", roles: ["admin", "staff", "barber"] },
      { hash: "#/karyawan/izin-cuti", label: "Izin & Cuti", roles: ["admin", "staff", "barber"],
        badgeId: "izin-badge", badgeRoles: ["admin", "staff"] },
    ]},
    { hash: "#/produk", label: "Produk", roles: ["admin", "staff"], izin: "izin_produk_lihat", icon: MugenIcons.produk },
    // REVISI Hak Akses (hapus menu Owner-only hardcoded -- lihat
    // permissions.py): WhatsApp SEKARANG grantable Owner ke Role manapun
    // (dulu KHUSUS Owner murni, token Fonnte kredensial pihak ketiga,
    // TIDAK didelegasikan) -- `roles` dibuka untuk 'staff' juga, gerbang
    // SEBENARNYA sekarang lewat `izin` (root izin_whatsapp_lihat). `feature`
    // -- lihat catatan _terkunciFitur() di atas -- menu tetap tampil
    // (redup+gembok) kalau paket tenant belum menyertakan "whatsapp_reminder".
    // `feature: "whatsapp_reminder"` DIHAPUS (lihat catatan Absensi di
    // atas, alasan sama persis).
    { hash: "#/whatsapp", label: "WhatsApp", roles: ["admin", "staff"], izin: "izin_whatsapp_lihat", icon: MugenIcons.whatsapp },
    // FITUR Live Chat: Inbox WhatsApp customer dua arah (lihat pages/
    // live_chat.js/permissions.py izin_live_chat_lihat).
    // PERMINTAAN Owner: entri sidebar ini DISEMBUNYIKAN -- widget
    // mengambang pojok kanan bawah (live_chat_widget.js, aktif app-wide
    // sejak boot) sudah mencakup fungsi yang sama, menu sidebar jadi
    // berlebihan. Route #/live-chat SENDIRI TIDAK dihapus (router.js tidak
    // bergantung pada MENU ini) -- halaman penuh tetap bisa diakses kalau
    // suatu saat dibutuhkan lagi (mis. triase banyak percakapan di layar
    // lebar, lihat docstring pages/live_chat.js), cukup aktifkan lagi baris
    // di bawah ini.
    // { hash: "#/live-chat", label: "Live Chat", roles: ["admin", "staff"], izin: "izin_live_chat_lihat", icon: MugenIcons.liveChat },
    // FONDASI Multi-Tenant Phase 4: KHUSUS Owner (backend require_admin di
    // routers/billing.py) -- 'staff' TIDAK ikut, sama seperti tab
    // Subscription Phase 3 (pages/pengaturan.js), yang TIDAK diubah/
    // digabung ke sini sama sekali.
    { hash: "#/billing", label: "Billing", roles: ["admin"], icon: MugenIcons.billing },
    { hash: "#/pengaturan", label: "Setting", roles: ["admin", "staff"], icon: MugenIcons.setting },
  ];
  const MENU_SEGERA = [];
  // Pengelompokan sidebar (RESTYLE): label -> [bagian, urutan dalam bagian].
  const JUDUL_BAGIAN = ["MENU UTAMA", "OPERASIONAL", "KEUANGAN", "INTEGRASI & AKUN"];
  const BAGIAN_MENU = {
    "Dashboard": [0, 0], "Point of Sale": [0, 1], "Booking": [0, 2], "Rekap": [0, 3], "Input Data": [0, 4],
    "Karyawan": [1, 0], "Absensi": [1, 1], "Operasional Kru": [1, 2], "Produk": [1, 3],
    "Keuangan": [2, 0],
    "WhatsApp": [3, 0], "Billing": [3, 1], "Setting": [3, 2],
  };

  // RESTRUKTURISASI TOTAL UI/UX Super Admin (PERMINTAAN Owner): 8 kelompok
  // sekarang jadi link NYATA di sidebar app-shell ini (menggantikan satu
  // link "Kelola Tenant" + navigasi custom yang sebelumnya dibangun sendiri
  // di dalam superadmin.js lewat buatSaSidebarNav(), sudah dihapus di sana).
  // Tiap `hash` di sini SENGAJA sama persis dengan `key` kelompok internal
  // superadmin.js (lihat SA_GROUP_KEYS/muatKelompok() di file itu) --
  // PageSuperadmin.render() membaca location.hash langsung untuk menentukan
  // kelompok mana yang ditampilkan. router.js SENDIRI tidak perlu tahu
  // hash-hash ini satu per satu -- untuk role "superadmin", router.js tetap
  // selalu merender PageSuperadmin apa pun hash-nya (lihat router.js::
  // shell(), pola ini TIDAK diubah), jadi menambah hash di sini 100% aman
  // tanpa menyentuh router.js.
  const MENU_SUPERADMIN = [
    { hash: "#/dashboard", label: "Dashboard", roles: ["superadmin"], icon: MugenIcons.dashboard },
    { hash: "#/tenant", label: "Manajemen Tenant", roles: ["superadmin"], icon: MugenIcons.user },
    { hash: "#/paket", label: "Paket & Billing", roles: ["superadmin"], icon: MugenIcons.billing },
    { hash: "#/keuangan", label: "Keuangan", roles: ["superadmin"], icon: MugenIcons.keuangan },
    { hash: "#/pgw", label: "Payment Gateway", roles: ["superadmin"], icon: MugenIcons.gateway },
    { hash: "#/website", label: "Website", roles: ["superadmin"], icon: MugenIcons.website },
    { hash: "#/sales", label: "Sales & Referral", roles: ["superadmin"], icon: MugenIcons.tag },
    { hash: "#/audit", label: "Audit Log", roles: ["superadmin"], icon: MugenIcons.pekerjaan },
  ];

  // Elemen <a> satu item flat (dipakai untuk item MENU biasa maupun child
  // di dalam grup, dan untuk grup yang cuma 1 child lolos filter role).
  // `badge` (opsional): {id, roles} -- span kosong id="{id}" ditambahkan
  // KALAU role user ada di `roles`, dicari & di-update oleh modul notif
  // terkait (booking_notif.js/izin_notif.js) tiap polling -- sengaja
  // dibuat ulang di sini (bukan disimpan sekali) karena seluruh sidebar
  // di-render ULANG tiap pindah menu.
  function _elLink(hash, label, activeHash, user, badge, locked, icon) {
    // .nav-initial (span lingkaran 2 huruf) HANYA terlihat saat
    // .sidebar.collapsed (lihat style.css) -- selalu dibuat supaya tidak
    // perlu render ulang saat collapse/expand, murni ditampilkan/
    // disembunyikan lewat CSS.
    // PERMINTAAN Owner ("desain kurang ikon"): `icon` (opsional, SVG dari
    // icons.js) ditaruh PALING DEPAN -- hanya tampil saat sidebar TIDAK
    // collapsed (span biasa, otomatis ikut tersembunyi lewat aturan CSS
    // yang sudah ada untuk span selain .nav-badge/.nav-initial), mode
    // collapsed TETAP pakai lingkaran inisial seperti sebelumnya (TIDAK
    // diubah) supaya tidak ada risiko merusak perilaku yang sudah teruji.
    const linkChildren = [];
    if (icon) linkChildren.push(MugenUI.el("span", { class: "nav-icon icon-chip--accent", html: icon }));
    linkChildren.push(
      MugenUI.el("span", { class: "nav-initial" }, _inisialLabel(label)),
      MugenUI.el("span", {}, label),
    );
    // AUDIT (enforcement paket/subscription -- REVISI feedback Owner): menu
    // yang fiturnya TIDAK termasuk paket tenant TETAP tampil (BUKAN
    // disembunyikan seperti sebelumnya) -- ikon gembok kecil + gaya redup
    // supaya Owner tahu fiturnya ADA tapi belum termasuk paketnya, bukan
    // mengira fiturnya tidak pernah ada sama sekali. Link TETAP bisa diklik
    // (href tidak diubah) -- halaman tujuannya sendiri yang menampilkan
    // blok "Upgrade Paket" (lihat router.js), BUKAN dicegah di sini.
    if (locked) {
      linkChildren.push(MugenUI.el("span", { class: "nav-lock-icon", "aria-label": "Belum termasuk paket" }, "🔒"));
    } else if (badge && badge.roles.includes(user.role)) {
      linkChildren.push(MugenUI.el("span", { class: "nav-badge", id: badge.id, style: "display:none;" }));
    }
    return MugenUI.el("a", {
      href: hash,
      // REVISI UI/UX Premium: tooltip kustom (data-tooltip, lihat style.css
      // ".sidebar.collapsed [data-tooltip]") menggantikan title -- HANYA
      // tampak saat sidebar collapsed (satu-satunya kondisi label ini
      // benar-benar tidak terlihat di layar). aria-label dipertahankan
      // untuk screen reader terlepas dari state collapsed/expanded.
      "data-tooltip": locked ? `${label} (belum termasuk paket)` : label,
      "aria-label": label,
      class: (activeHash.startsWith(hash) ? "active" : "") + (locked ? " nav-locked" : ""),
    }, linkChildren);
  }

  // AUDIT (enforcement paket/subscription): field opsional `feature` pada
  // entri MENU_LIST -- kalau diisi DAN tenant TIDAK punya kode fitur itu
  // (sumber sama dengan backend, lihat feature_access.js::MugenFeature.has()),
  // menu tetap tampil TAPI ditandai terkunci (lihat _elLink() di atas).
  // Generik untuk kode fitur APA PUN (bukan hardcode nama paket) -- menu
  // lain tinggal tambah field ini kalau nanti perlu digerbang juga.
  function _terkunciFitur(item) {
    if (!item.feature) return false;
    return !(typeof MugenFeature !== "undefined" && MugenFeature.has(item.feature));
  }

  // REVISI Work #2 (Superadmin Package Permission Tree): versi _terkunciFitur()
  // di atas untuk 4 kode "sejajar" lama -- ini untuk root key izin_* (field
  // `izin`, SUDAH ADA di MENU untuk gerbang Role lewat _lolosIzin()) yang
  // TIDAK termasuk Package Permission Tree paket tenant. Dicek TERPISAH
  // dari _lolosIzin() (Role, MugenMenuAccess -- kalau GAGAL menu
  // disembunyikan total) -- paket yang gagal di sini menu TETAP tampil,
  // cuma dikunci (pola SAMA PERSIS _terkunciFitur(), digabung lewat || di
  // _elLink()).
  function _terkunciPaket(item) {
    const key = item.izinPaket || item.izin;
    if (!key) return false;
    if (typeof MugenFeature === "undefined") return true;
    return !(MugenFeature.hasIzin(key) || (!!item.izinAlt && MugenFeature.hasIzin(item.izinAlt)));
  }

  // REVISI Hak Akses: gerbang KEDUA khusus 'staff' -- item TANPA field
  // `izin` (granularitasnya sendiri sudah diatur DI DALAM halamannya,
  // lihat menu_access.js) selalu lolos di sini. MugenMenuAccess.hasSync()
  // fail-open ke true kalau cache belum terisi (lihat docstringnya) --
  // backend TETAP lapis pertahanan sebenarnya.
  function _lolosIzin(item) {
    if (!item.izin) return true;
    return MugenMenuAccess.hasSync(item.izin) || (!!item.izinAlt && MugenMenuAccess.hasSync(item.izinAlt));
  }

  // Bangun satu entri MENU (item flat ATAU grup) jadi elemen nav, atau null
  // kalau tidak ada apa pun yang boleh dilihat role user ini.
  function _bangunItemNav(item, user, activeHash) {
    if (!item.children) {
      if (!item.roles.includes(user.role) || !_lolosIzin(item)) return null;
      const badge = item.badgeId ? { id: item.badgeId, roles: item.badgeRoles || [] } : null;
      return _elLink(item.hash, item.label, activeHash, user, badge, _terkunciFitur(item) || _terkunciPaket(item), item.icon);
    }

    const childrenLolos = item.children.filter((c) => c.roles.includes(user.role) && _lolosIzin(c));
    if (!childrenLolos.length) return null;
    if (childrenLolos.length === 1) {
      const only = childrenLolos[0];
      const badge = only.badgeId ? { id: only.badgeId, roles: only.badgeRoles || [] } : null;
      // `item.icon` (ikon GRUP, mis. Karyawan/Keuangan) dipakai di sini,
      // BUKAN `only.icon` (child tidak punya ikon sendiri) -- grup yang
      // cuma py 1 child lolos filter tetap dirender flat (lihat komentar
      // di atas fungsi ini), jadi ikon grupnya yang paling masuk akal.
      return _elLink(only.hash, only.label, activeHash, user, badge, _terkunciFitur(only) || _terkunciPaket(only), item.icon);
    }

    const grupAktif = childrenLolos.some((c) => activeHash.startsWith(c.hash));
    const wrap = MugenUI.el("div", { class: "nav-group" + (grupAktif ? " open" : "") });
    // Sidebar collapsed: submenu grup ini ikut tersembunyi (lihat CSS
    // .sidebar.collapsed .nav-submenu) -- toggle di sini murni jadi
    // penanda visual (inisial) saat collapsed, Owner perlu expand sidebar
    // dulu untuk membuka grup Karyawan/Keuangan.
    const toggleChildren = [];
    if (item.icon) toggleChildren.push(MugenUI.el("span", { class: "nav-icon icon-chip--accent", html: item.icon }));
    toggleChildren.push(
      MugenUI.el("span", { class: "nav-initial" }, _inisialLabel(item.label)),
      MugenUI.el("span", {}, item.label),
      MugenUI.el("span", { class: "nav-group-chevron", html: MugenIcons.chevronBawah }),
    );
    const toggle = MugenUI.el("button", {
      type: "button", class: "nav-group-toggle", "data-tooltip": item.label, "aria-label": item.label,
    }, toggleChildren);
    const submenu = MugenUI.el("div", { class: "nav-submenu" });
    for (const child of childrenLolos) {
      const badge = child.badgeId ? { id: child.badgeId, roles: child.badgeRoles || [] } : null;
      submenu.appendChild(_elLink(child.hash, child.label, activeHash, user, badge, _terkunciFitur(child) || _terkunciPaket(child)));
    }
    toggle.addEventListener("click", () => wrap.classList.toggle("open"));
    wrap.appendChild(toggle);
    wrap.appendChild(submenu);
    return wrap;
  }

  // REVISI Work #2 (Superadmin Package Permission Tree): dipakai router.js
  // SEBELUM memuat halaman tujuan -- kalau hash ini (match PERSIS pola
  // `hash.startsWith(item.hash)` yang sama dipakai handle()) punya field
  // `izin` DAN package tenant tidak menyertakannya, router.js menampilkan
  // blok "Upgrade Paket" (MugenFeature.upgradeBlock()) di tempat halaman
  // sungguhan -- SATU titik keputusan ini menggantikan perlunya menyentuh
  // render() tiap halaman satu per satu (pola lama #/absensi/#/whatsapp,
  // lihat catatan router.js). Return null kalau hash ini TIDAK ada di
  // MENU sama sekali, ATAU tidak punya field `izin` (menu itu tidak
  // digerbang Package Permission Tree -- Dashboard/Karyawan/Billing/
  // Setting dst, granularitasnya sendiri sudah diatur di dalam
  // halamannya, lihat catatan atas MENU).
  function cariIzinUntukHash(hash) {
    for (const item of MENU) {
      if (item.children) {
        for (const child of item.children) {
          const key = child.izinPaket || child.izin;
          if (key && hash.startsWith(child.hash)) return { izin: key, izinAlt: child.izinAlt, label: child.label };
        }
        continue;
      }
      const key = item.izinPaket || item.izin;
      if (key && hash.startsWith(item.hash)) return { izin: key, label: item.label };
    }
    return null;
  }

  function render(activeHash) {
    const user = MugenState.getUser();
    // REVISI Hak Akses: picu pengisian cache izin (non-blocking, lihat
    // menu_access.js::preload()) -- dipindah ke DEKAT pembangunan `nav`
    // di bawah (BUGFIX sidebar fail-open, lihat _isiNav()/komentarnya)
    // supaya begitu cache ini terisi, `nav` yang SAMA bisa langsung
    // di-render ulang dengan gating yang benar, bukan menunggu navigasi
    // berikutnya.
    const sidebar = MugenUI.el("aside", {
      class: "sidebar" + (_collapsedTersimpan() ? " collapsed" : ""),
    });
    // KOREKSI (Owner: logo+nama tenant TIDAK ikut tertahan/sticky di
    // perangkat asli, walau sudah benar secara kode): ".sidebar" sendiri
    // punya transform (animasi slide buka/tutup) SEKALIGUS jadi kontainer
    // scroll (overflow-y:auto) -- kombinasi position:sticky DI DALAM
    // elemen yang JUGA punya transform pada DIRINYA SENDIRI adalah kuirk
    // WebKit dikenal lain (beda dari sebelumnya, ini soal sticky bukan
    // fixed) yang membuat sticky gagal berfungsi sama sekali. ".sidebar"
    // TETAP pegang transform+posisi (SEMUA selector ".sidebar.open ~ ...",
    // "body:has(.sidebar.open)" dkk di style.css TIDAK berubah/TIDAK
    // tersentuh) -- overflow-y:auto (scroll sungguhan) dipindah ke
    // wrapper BARU ".sidebar-scroll" di dalamnya, elemen POLOS TANPA
    // transform apa pun miliknya sendiri.
    //
    // KOREKSI KEDUA (Owner: setelah menu di-scroll pakai dropdown/submenu
    // sampai overflow, brand+user-box ikut TERSERET gerakan pantulan
    // elastis -- padahal harus tetap diam): position:sticky TERNYATA masih
    // bisa ikut "ketarik" WebKit selama fase pantulan beneran (rubber-band,
    // beda dari scroll biasa) karena batas "mengunci"-nya dihitung relatif
    // viewport scroll container yang SEDANG meregang sementara itu -- bukan
    // bug CSS yang bisa diperbaiki dengan properti lain, sticky memang
    // tidak menjamin imun 100% dari rubber-band di WebKit. brandBox/userBox
    // SEKARANG diekstrak total JADI SAUDARA ".sidebar-scroll" (position:
    // absolute relatif ".sidebar", BUKAN lagi anak di dalamnya) -- pola
    // SAMA PERSIS ".page-topbar" (fixed, di luar "#content") yang terbukti
    // reliable sepanjang sesi ini: elemen yang sungguhan di LUAR kontainer
    // scroll TIDAK MUNGKIN ikut ter-scroll/memantul apa pun yang terjadi DI
    // DALAM kontainer itu, apa pun kuirk WebKit-nya -- bukan lagi soal
    // "sticky berhasil mengunci", tapi "tidak pernah jadi bagian scrollport
    // itu sama sekali". ".sidebar-scroll" diberi padding-top/bottom
    // (var(--sidebar-brand-h)/var(--sidebar-userbox-h), lihat _ukurUlang
    // Overlay() di bawah + style.css) supaya nav item TIDAK tertutup
    // brandBox/userBox yang sekarang melayang di atasnya.
    const sidebarScroll = MugenUI.el("div", { class: "sidebar-scroll" });

    // PERMINTAAN Owner: nama tenant (.brand-name) dihapus dari sidebar --
    // HANYA logo yang tersisa di sini, diperbesar (lihat ".brand-logo" di
    // style.css) supaya mengisi kotak brand secara profesional, tidak lagi
    // menggantung kecil di tengah ruang kosong. Class ".brand-name" TETAP
    // dipakai halaman lain (Login/Register/dst, lihat brand.js::
    // applyToDom()) -- TIDAK disentuh, cuma elemen di SIDEBAR ini yang
    // dihapus.
    // RESTYLE sidebar (PERMINTAAN Owner, tampilan saja): logo dalam kotak
    // putih + "Rivoir / POS · Point of Sale", tombol collapse bulat di kanan.
    const brandTeks = MugenUI.el("div", { class: "brand-teks" }, [
      MugenUI.el("div", { class: "brand-judul" }, "Rivoir"),
      MugenUI.el("div", { class: "brand-sub" }, "POS · Point of Sale"),
    ]);
    const brandBox = MugenUI.el("div", { class: "brand" }, [
      MugenUI.el("img", { class: "brand-logo", style: "display:none;", alt: "Logo" }),
      brandTeks,
    ]);
    sidebar.appendChild(brandBox);
    sidebar.appendChild(sidebarScroll);
    MugenBrand.applyToDom();

    // FITUR Notifikasi H-7 & Perpanjangan Cepat (diminta Owner): tulisan
    // merah di bawah nama tenant, persisten di SEMUA halaman (render() ini
    // dipanggil ulang tiap pindah menu, lihat router.js::shell()) --
    // dibaca dari cache MugenSubscription (GET /api/subscription/status,
    // SELALU tersedia untuk SEMUA role tenant, lihat routers/subscription.py)
    // SINKRON, TANPA fetch di sini (render() ini harus tetap sinkron, pola
    // sama seperti seluruh file ini). HANYA role 'barber' yang TIDAK lihat
    // ini (dikonfirmasi eksplisit Owner) -- Owner/Staff/role custom apa pun
    // (SEMUANYA kolom role='staff', lihat auth_db.py::custom_role_id) tetap
    // melihatnya. Diklik -> #/perpanjangan (BUKAN #/billing, Owner-only --
    // lihat router.js untuk alasan lengkap).
    if (user.role !== "superadmin" && user.role !== "sales" && user.role !== "barber") {
      const sub = typeof MugenSubscription !== "undefined" ? MugenSubscription.get() : null;
      if (sub && sub.peringatan_kadaluarsa) {
        // REVISI (diminta Owner, "perluas juga ke masa trial"): teks
        // menyesuaikan status -- 'trial' (tenant baru mendaftar) pakai
        // "Masa trial", selain itu (periode berbayar, status 'active')
        // tetap "Langganan" seperti sebelumnya.
        const subjek = sub.status === "trial" ? "Masa trial" : "Langganan";
        const teks = sub.hari_tersisa <= 0
          ? `${subjek} berakhir hari ini -- segera perpanjang`
          : `${subjek} berakhir ${sub.hari_tersisa} hari lagi -- segera perpanjang`;
        const peringatan = MugenUI.el("a", {
          href: "#/perpanjangan",
          class: "brand-peringatan-kadaluarsa",
          style: "display:block;color:#FCA5A5;font-size:12px;font-weight:600;margin-top:2px;cursor:pointer;",
        }, teks);
        brandTeks.appendChild(peringatan);
      }
    }

    // REVISI UI/UX Premium: tombol collapse/expand sidebar (desktop) --
    // disembunyikan lewat CSS di layar sempit (lihat @media 860px di
    // style.css, mekanisme mobile TETAP hamburger seperti sebelumnya).
    // Superadmin TIDAK ikut (menunya cuma satu link, collapse tidak
    // berguna) -- dicek di bawah sebelum ditambahkan.
    if (user.role !== "superadmin" && user.role !== "sales") {
      const btnCollapse = MugenUI.el("button", {
        type: "button", class: "sidebar-collapse-btn", title: "Collapse/Expand Menu", "aria-label": "Collapse/Expand Menu",
        html: MugenIcons.chevronKiri,
      });
      btnCollapse.addEventListener("click", () => {
        const collapsed = sidebar.classList.toggle("collapsed");
        localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
      });
      brandBox.appendChild(btnCollapse);
    }

    // BUGFIX (laporan Owner: sidebar sempat menampilkan SEMUA menu --
    // termasuk yang tidak dipunyai Role staff ini -- selama beberapa detik
    // sebelum menghilang): isi `nav` diekstrak ke fungsi sendiri supaya
    // bisa dipanggil ULANG pada `nav` yang SAMA begitu cache izin
    // (MugenMenuAccess) benar-benar terisi, bukan menunggu navigasi
    // berikutnya (shell() rerender) seperti sebelumnya -- _lolosIzin()
    // (hasSync()) TETAP fail-open sesaat di render PERTAMA ini, tapi
    // sekarang terkoreksi sendiri begitu fetch-nya selesai (lihat
    // pemanggilan preload().then() di bawah), tanpa harus pindah halaman.
    function _isiNav(navEl) {
      navEl.innerHTML = "";
      // FONDASI Multi-Tenant Phase 2.1: 'superadmin' TIDAK ikut menu MENU
      // biasa sama sekali (semuanya milik wilayah tenant, yang memang ditolak
      // backend untuk akun ini, lihat auth.get_current_tenant_id()) -- render
      // MENU_SUPERADMIN (lihat definisinya di atas) sebagai gantinya.
      if (user.role === "superadmin") {
        for (const item of MENU_SUPERADMIN) {
          const el = _bangunItemNav(item, user, activeHash);
          if (el) navEl.appendChild(el);
        }
      } else if (user.role === "sales") {
        // FITUR Program Afiliasi Sales/Marketing: pola identik superadmin di
        // atas -- satu-satunya halaman milik akun ini (Portal Sales).
        navEl.appendChild(_elLink("#/dashboard", "Portal Sales", activeHash, user, null));
      } else {
        // RESTYLE: menu dikelompokkan ke 4 bagian berjudul (MENU UTAMA /
        // OPERASIONAL / KEUANGAN / INTEGRASI & AKUN). Isi, hak akses, dan
        // tujuan tiap menu TIDAK berubah -- hanya urutan/pengelompokannya.
        const urutan = MENU
          .map((item, idx) => ({ item, idx, bag: BAGIAN_MENU[item.label] || [0, 99] }))
          .sort((a, b) => (a.bag[0] - b.bag[0]) || (a.bag[1] - b.bag[1]) || (a.idx - b.idx));
        let bagianTerakhir = null;
        for (const { item, bag } of urutan) {
          const el = _bangunItemNav(item, user, activeHash);
          if (!el) continue;
          if (bag[0] !== bagianTerakhir) {
            bagianTerakhir = bag[0];
            navEl.appendChild(MugenUI.el("div", { class: "nav-bagian" + (navEl.children.length ? " nav-bagian--sekat" : "") }, JUDUL_BAGIAN[bag[0]] || ""));
          }
          navEl.appendChild(el);
        }
        for (const label of MENU_SEGERA) {
          navEl.appendChild(MugenUI.el("a", { href: "#", class: "disabled",
            style: "opacity:.4;pointer-events:none;" }, `${label} (segera)`));
        }
      }
    }

    const nav = MugenUI.el("nav");
    _isiNav(nav);
    sidebarScroll.appendChild(nav);
    if (user.role === "staff" && typeof MugenMenuAccess !== "undefined") {
      MugenMenuAccess.preload().then(() => {
        // `nav` bisa saja sudah lepas dari dokumen (user sudah pindah
        // halaman lagi, shell() sudah membangun sidebar BARU) -- re-isi
        // elemen lama yang sudah tidak terpasang TIDAK berefek apa pun,
        // jadi aman TANPA guard tambahan, tapi dicek saja supaya tidak
        // membuang kerja sia-sia.
        if (nav.isConnected) _isiNav(nav);
      });
    }

    const LABEL_ROLE = { admin: "Owner", staff: "Admin", barber: "Barber", superadmin: "Super Admin", sales: "Sales" };
    // FITUR Kru (OB): staff+barber_id SEBELUMNYA ikut berlabel "Admin"
    // (sama seperti akun staff lain) -- BUGFIX (laporan Owner: "keterangan
    // di bawah kaila masih admin"), label generik ini jelas menyesatkan
    // untuk akun Kru (yang sesungguhnya sangat terbatas dibanding Admin
    // biasa) -- SEKARANG berlabel "Kru" kalau staff ini punya barber_id,
    // TIDAK mengubah label role lain mana pun.
    const labelRole = (user.role === "staff" && user.barber_id != null) ? "Kru" : (LABEL_ROLE[user.role] || user.role);
    // PERMINTAAN Owner: tombol "Keluar" dipindah ke SAMPING KANAN nama
    // user/role (sebelumnya baris terpisah di bawah) -- dibungkus bersama
    // dalam ".user-box-top" (satu baris flex, lihat style.css) supaya
    // kotak footer sidebar lebih ringkas, tidak menyisakan ruang kosong.
    const userInfo = MugenUI.el("div", { class: "user-box-info" }, [
      MugenUI.el("div", {}, user.username),
      MugenUI.el("div", {}, labelRole),
    ]);

    // PERMINTAAN Owner: tombol "Keluar" sekarang ikon pintu+panah keluar
    // polos (tanpa border/latar kotak) -- TIDAK ADA teks "Keluar" yang
    // tampil sama sekali, baik diam maupun saat hover (tanpa tooltip).
    // aria-label TETAP ada (hanya untuk pembaca layar/aksesibilitas, tidak
    // pernah tampil visual) supaya tombol tetap bermakna tanpa teks.
    const btnLogout = MugenUI.el("button", { class: "btn-logout", "aria-label": "Keluar" },
      MugenUI.el("span", { class: "nav-icon", html: MugenIcons.logout }));

    const userBox = MugenUI.el("div", { class: "user-box" }, [
      MugenUI.el("div", { class: "user-box-top" }, [userInfo, btnLogout]),
    ]);

    // REVISI UI/UX: switch Dark Mode di sidebar HANYA untuk Barber -- Owner
    // mengatur tema lewat Setting > Tampilan (lihat pengaturan.js). REVISI
    // Hak Akses Admin: 'staff' (Admin) JUGA lewat Setting > Tampilan (bukan
    // sidebar) -- supaya tab ini benar-benar bisa dibatasi Owner lewat
    // izin_setting_tampilan (kalau sidebar selalu tampil, izin ini jadi
    // tidak berarti apa-apa karena staff tetap selalu bisa ganti tema).
    if (user.role === "barber") {
      userBox.appendChild(MugenUI.el("div", { class: "theme-switch-row", style: "margin-top:10px;" }, [
        MugenUI.el("span", {}, "Dark Mode"),
        MugenUI.themeSwitch(),
      ]));
    }

    btnLogout.addEventListener("click", async () => {
      if (!(await MugenUI.confirmModal({ message: "Yakin ingin keluar?" }))) return;
      // REVISI: setelah konfirmasi, tampilkan loading animation + teks
      // "Sedang keluar dari aplikasi…" (jeda ~1 detik, dalam rentang
      // 800-1200ms yang diminta -- LEBIH PENDEK dari jeda minimal 1,5 detik
      // default withLoading(), lihat opts.minMs di ui.js) supaya proses
      // sign out terasa nyata, bukan langsung lompat ke halaman Login.
      btnLogout.disabled = true;
      try {
        // Kontrol Sesi Login Satu-Device per Akun: mencabut sesi di
        // BACKEND (requirement "sesi lama harus benar-benar tidak valid
        // di backend, bukan hanya dihapus dari frontend") -- best-effort,
        // gagal jaringan TIDAK PERNAH menghalangi logout lokal di bawah.
        await MugenUI.withLoading(() => MugenApi.post("/api/auth/logout", {}).catch(() => {}), {
          message: "Sedang keluar dari aplikasi…",
          minMs: 1000,
        });
      } finally {
        MugenState.clearSession();
        // REVISI UI/UX: tandai supaya halaman Login yang muncul SETELAH
        // Logout ini memutar animasi Slide+Fade (lihat state.js/login.js) --
        // trigger yang SAH selain "aplikasi pertama dibuka".
        MugenState.markLoginEntrance();
        location.hash = "#/login";
      }
    });
    // Lihat komentar "KOREKSI KEDUA" di dekat pembuatan sidebarScroll di
    // atas -- userBox SEKARANG saudara ".sidebar-scroll" (bukan anak di
    // dalamnya), supaya tidak mungkin ikut tertarik pantulan elastis
    // apa pun yang terjadi di dalam scrollport itu.
    sidebar.appendChild(userBox);
    _ukurUlangOverlaySidebar(sidebar, brandBox, userBox);

    return sidebar;
  }

  // Lihat komentar "KOREKSI KEDUA" di atas (dekat pembuatan sidebarScroll
  // dalam render()): brandBox/userBox sekarang position:absolute MELAYANG
  // DI ATAS ".sidebar-scroll" (bukan anak di dalamnya) -- supaya nav item
  // di baliknya tidak tertutup, ".sidebar-scroll" butuh padding-top/bottom
  // setinggi brandBox/userBox SUNGGUHAN (tinggi keduanya TIDAK tetap --
  // tergantung isi: nama tenant panjang bisa 2 baris, peringatan
  // kadaluarsa langganan nambah baris di brand, "Dark Mode" row nambah
  // tinggi userBox khusus Barber). ResizeObserver (bukan sekali ukur saat
  // render()) -- elemen BARU dibuat tiap render() jadi belum attached ke
  // DOM sama sekali saat fungsi ini dipanggil (getBoundingClientRect()
  // akan 0), ResizeObserver callback-nya SENDIRI terpicu otomatis begitu
  // elemen attached & punya ukuran nyata (dan tiap kali ukurannya berubah
  // sesudahnya) -- tidak perlu event listener terpisah apa pun (resize,
  // dst). CSS var ditaruh di `sidebar` sendiri (bukan :root) -- "diri
  // sendiri" tiap render() baru, tidak bentrok antar render() yang tumpang
  // tindih sesaat (transisi slide out/in).
  function _ukurUlangOverlaySidebar(sidebar, brandBox, userBox) {
    const ro = new ResizeObserver(() => {
      sidebar.style.setProperty("--sidebar-brand-h", `${brandBox.getBoundingClientRect().height}px`);
      sidebar.style.setProperty("--sidebar-userbox-h", `${userBox.getBoundingClientRect().height}px`);
    });
    ro.observe(brandBox);
    ro.observe(userBox);
  }

  return { render, cariIzinUntukHash };
})();
