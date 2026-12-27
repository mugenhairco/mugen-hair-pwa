// brand.js — FONDASI Multi-Tenant Phase 2.2: Tenant Branding & Platform
// Branding (White Label). Satu-satunya tempat yang tahu cara membaca
// branding dari backend (/api/tenant/branding, endpoint publik -- tidak
// perlu login, karena halaman Login pun perlu menampilkannya) dan
// menerapkannya ke: <title>, elemen ".brand-name"/".brand-logo" di halaman
// manapun, dan favicon (<link rel="icon">/apple-touch-icon).
//
// FONDASI Multi-Tenant Phase 2.2 (Platform Branding): kalau tenant belum
// dikenali sama sekali (browser baru, tidak ada sesi login, tidak ada
// slug yang diingat, tidak ada subdomain/query) backend mengembalikan
// branding PLATFORM ("Rivoir", lihat routers/branding.py) -- BUKAN
// tenant pertama yang kebetulan ada di database. DEFAULT di bawah ini
// (dipakai SEBELUM refresh() pertama selesai) sengaja disamakan supaya
// tidak ada "flash" nama tenant sebelum data platform yang benar termuat.
//
// Dipakai localStorage sebagai cache supaya nama/logo langsung tampil tanpa
// "flash ke default" setiap kali halaman dibuka, lalu di-refresh ke data
// terbaru di background. PERFORMA: refresh() (fetch ke server) HANYA
// dipanggil SEKALI per pemuatan aplikasi (app.js, saat DOMContentLoaded)
// dan SEKALI lagi tepat setelah login berhasil (tenant baru saja
// "diketahui" -- lihat login.js) -- navigasi antar halaman SETELAHNYA
// (router.js/nav.js) hanya memanggil applyToDom() dari cache, TIDAK
// pernah request ulang ke server tiap pindah menu.

const MugenBrand = (() => {
  const KEY = "mugen_identitas_cache";
  const DEFAULT = {
    nama_barbershop: "Rivoir",
    logo_url: null,
    favicon_url: null,
    is_platform_default: true,
  };

  // PERMINTAAN Owner: nama tenant (.brand-name) dihapus dari beberapa
  // halaman (sidebar, Login/Register/dst) -- logo jadi SATU-SATUNYA
  // identitas visual di sana, jadi TIDAK BOLEH lagi dibiarkan kosong kalau
  // tenant belum sempat upload logo sendiri. Jatuh ke logo bawaan Rivoir
  // (aset statis PWA yang sudah ada, "../icons/icon-512.png" relatif dari
  // app/index.html -- BUKAN lewat API/MUGEN_API_BASE, aset frontend murni).
  const LOGO_FALLBACK_RIVOIR = "../icons/icon-512.png";

  // Lockup "R Rivoir" (logo R + tulisan Rivoir) -- dipakai halaman Login
  // sebagai pengganti logo besar bawaan. Aset: "../icons/icon-192.png".
  function buatLockupRivoir() {
    const box = document.createElement("div");
    box.className = "login-lockup";
    const img = document.createElement("img");
    img.src = "../icons/icon-192.png";
    img.alt = "";
    const teks = document.createElement("span");
    teks.textContent = "Rivoir";
    box.append(img, teks);
    return box;
  }

  // Untuk <img data-lockup="1"> (login tenant): kalau tenant TIDAK punya logo
  // (atau gagal dimuat) sembunyikan <img> dan tampilkan lockup "R Rivoir";
  // kalau ada logo, lockup disembunyikan.
  function _pakaiFallback(el) {
    if (el.dataset && el.dataset.lockup) {
      el.style.display = "none";
      let lk = el.nextElementSibling;
      if (!lk || !lk.classList.contains("login-lockup")) {
        lk = buatLockupRivoir();
        el.insertAdjacentElement("afterend", lk);
      }
      lk.style.display = "";
      return;
    }
    el.style.display = "";
    el.src = LOGO_FALLBACK_RIVOIR;
  }
  function _sembunyikanLockup(el) {
    const lk = el.nextElementSibling;
    if (lk && lk.classList && lk.classList.contains("login-lockup")) lk.style.display = "none";
  }

  // BUGFIX KRITIS (Branding Super Admin & Sales): akun 'superadmin' MAUPUN
  // 'sales' TIDAK PERNAH terikat tenant mana pun (tenant_id selalu None,
  // lihat auth_db.tambah_user()/auth.get_current_tenant_id() yang menolak
  // keduanya), jadi TIDAK BOLEH pernah menampilkan nama/logo/favicon/warna
  // tenant apa pun -- backend (resolve_tenant_untuk_branding()) SUDAH benar
  // memprioritaskan tenant_id dari sesi login (None utk kedua role ini) di
  // atas parameter `tenant` apa pun, TAPI dua hal di sisi FRONTEND ini
  // sebelumnya membuat branding tenant TERAKHIR yang login di perangkat
  // itu tetap "bocor" tampil ke Super Admin/Sales (laporan: Portal Sales
  // menampilkan nama+logo tenant yang terakhir login di perangkat itu,
  // bukan "Rivoir"):
  // 1. Cache localStorage (KEY di bawah) TIDAK PERNAH dihapus saat logout
  //    (by design, untuk UX tenant yang login lagi) -- dibaca & diterapkan
  //    INSTAN begitu modul ini dimuat, SEBELUM refresh() sempat selesai.
  // 2. refresh() (di bawah) mengirim slug tenant "diingat"
  //    (state.js::getTenantSlug(), JUGA sengaja tidak dihapus saat logout)
  //    -- aman di backend (diabaikan kalau ada sesi login valid), tapi
  //    fetch-nya tetap makan waktu jaringan, jadi ADA JEDA sebelum branding
  //    platform yang benar diterapkan (flash branding tenant lama sekejap).
  // Diperbaiki dengan mengecek sesi SEKARANG di DUA titik: sinkron di sini
  // (module load -- menangani hard refresh SAAT sudah login Super Admin/
  // Sales) dan sinkron di AWAL refresh() SEBELUM baris `await` mana pun
  // (menangani login BARU sebagai Super Admin/Sales dalam sesi SPA yang
  // sama, lihat pages/login.js) -- keduanya memaksa branding platform +
  // hapus cache SEKETIKA, TANPA menunggu jaringan sama sekali.
  //
  // INVARIAN dipakai (BUKAN daftar nama role, pola SAMA PERSIS
  // auth.py::get_current_user() di backend "berlaku untuk role APA PUN
  // selama tenant_id is None"): `user.tenant_id` null/undefined berarti
  // akun ini TIDAK PERNAH terikat tenant mana pun -- otomatis benar untuk
  // 'superadmin' DAN 'sales' sekarang, dan untuk role baru serupa di masa
  // depan TANPA perlu menambah nama role lagi di sini.
  function _isTenantlessSession() {
    try {
      if (typeof MugenState === "undefined" || !MugenState.isLoggedIn()) return false;
      const user = MugenState.getUser();
      return !!user && (user.tenant_id === null || user.tenant_id === undefined);
    } catch (e) {
      return false;
    }
  }

  function _hapusCacheTenant() {
    try { localStorage.removeItem(KEY); } catch (e) { /* abaikan (mis. private mode) */ }
  }

  let current = DEFAULT;
  if (_isTenantlessSession()) {
    // Super Admin/Sales: JANGAN PERNAH baca cache branding tenant apa pun --
    // paksa platform branding sejak baris pertama, sekaligus bersihkan
    // sisa cache tenant lama supaya tidak nyangkut di localStorage selama
    // sesi role ini aktif.
    _hapusCacheTenant();
  } else {
    try {
      const cached = JSON.parse(localStorage.getItem(KEY));
      if (cached) current = cached;
    } catch (e) { /* cache rusak/tidak ada, pakai default */ }
  }

  // REVISI: logo/banner sempat "tidak muncul/rusak" saat aplikasi pertama
  // dibuka -- warm up cache gambar milik browser sedini mungkin (begitu modul
  // ini dimuat, memakai data cache localStorage yang sudah ada) supaya saat
  // <img class="brand-logo"> nanti benar-benar butuh src ini, gambarnya
  // kemungkinan besar sudah ada di cache HTTP browser, bukan baru mulai
  // diunduh dari nol.
  function preload(url) {
    if (!url) return;
    const img = new Image();
    img.src = MUGEN_API_BASE + url;
  }
  preload(current.logo_url);

  function get() {
    return current;
  }

  // FONDASI Multi-Tenant Phase 2.2: favicon mengikuti tenant, fallback ke
  // favicon platform (file statis, sudah dipasang di index.html) kalau
  // tenant belum upload sendiri -- href ASLI (platform) direkam SEKALI di
  // sini saat modul ini pertama dimuat (sebelum override apa pun terjadi)
  // supaya bisa dikembalikan kalau tenant lain (di perangkat/tab yang
  // sama) TIDAK punya favicon custom.
  const FAVICON_LINKS = Array.from(document.querySelectorAll(
    'link[rel="icon"], link[rel="apple-touch-icon"]'
  )).map((el) => ({ el, hrefPlatform: el.getAttribute("href") }));

  function applyFavicon(url) {
    const href = url ? MUGEN_API_BASE + url : null;
    FAVICON_LINKS.forEach(({ el, hrefPlatform }) => {
      // BUGFIX kompatibilitas browser: mengganti `href` atribut yang SAMA
      // tidak selalu memicu browser membaca ulang favicon (banyak browser
      // meng-cache berdasar URL persis) -- me-remove lalu menambahkan
      // ULANG elemen <link> memaksa browser memperlakukannya sebagai
      // favicon BARU, jadi berubah tanpa perlu hard refresh manual.
      const baru = el.cloneNode(true);
      baru.setAttribute("href", href || hrefPlatform);
      el.replaceWith(baru);
      // Perbarui referensi elemen di array supaya panggilan applyFavicon()
      // BERIKUTNYA (mis. ganti tenant lain di tab yang sama) tetap bekerja.
      const idx = FAVICON_LINKS.findIndex((f) => f.el === el);
      if (idx !== -1) FAVICON_LINKS[idx].el = baru;
    });
  }

  // REVISI Register (Landing Page SaaS): diekstrak dari applyToDom() supaya
  // bisa dipakai ULANG oleh refreshPlatformOnly() di bawah TANPA menyentuh
  // `current`/cache localStorage sama sekali -- lihat catatan lengkap di
  // refreshPlatformOnly().
  function _terapkanKeDom(data) {
    document.title = data.nama_barbershop || DEFAULT.nama_barbershop;
    document.querySelectorAll(".brand-name").forEach((el) => {
      el.textContent = data.nama_barbershop || DEFAULT.nama_barbershop;
    });
    document.querySelectorAll(".brand-logo").forEach((el) => {
      if (data.logo_url) {
        // REVISI: sembunyikan dulu elemen sampai gambar TERBUKTI berhasil
        // dimuat (onload), dan jatuh ke logo bawaan Rivoir (BUKAN lagi
        // disembunyikan kosong -- lihat LOGO_FALLBACK_RIVOIR di atas) kalau
        // ternyata gagal dimuat (onerror) -- sebelumnya display langsung
        // diset "tampil" bersamaan dengan src diisi, jadi kalau gambar
        // gagal/lambat dimuat yang terlihat pengguna adalah ikon gambar
        // rusak, bukan placeholder.
        el.style.display = "none";
        el.onload = () => { el.style.display = ""; _sembunyikanLockup(el); };
        el.onerror = () => { el.onload = null; el.onerror = null; _pakaiFallback(el); };
        el.src = MUGEN_API_BASE + data.logo_url;
      } else {
        // PERMINTAAN Owner: tenant yang BELUM upload logo sendiri jatuh ke
        // logo bawaan Rivoir -- logo SEKARANG satu-satunya identitas visual
        // di beberapa halaman (nama tenant yang dulu jadi "cadangan" kalau
        // tidak ada logo sudah dihapus dari halaman itu), jadi TIDAK BOLEH
        // dibiarkan kosong lagi seperti sebelumnya.
        el.onload = null;
        el.onerror = null;
        _pakaiFallback(el);
      }
    });
    applyFavicon(data.favicon_url);
  }

  function applyToDom() {
    _terapkanKeDom(current);
  }

  // BUGFIX Register (Landing Page SaaS): halaman Register adalah PINTU
  // MASUK PLATFORM (calon Owner belum pernah "dikenal" tenant apa pun),
  // BUKAN halaman tenant mana pun seperti Login -- sebelumnya memakai
  // MugenBrand.get()/refresh() apa adanya (pola sama seperti Login), yang
  // BENAR untuk Login (menampilkan branding toko yang "diingat" di
  // perangkat itu, by design) tapi SALAH untuk Register: kalau perangkat
  // itu PERNAH dipakai login/lihat toko tertentu, cache localStorage &
  // slug "diingat" (state.js::getTenantSlug(), SENGAJA tidak dihapus saat
  // logout) membuat Register ikut menampilkan nama/logo toko itu, bukan
  // platform Rivoir.
  //
  // BEDA dari refresh() di atas: (1) TIDAK mengirim slug apa pun ke
  // /api/tenant/branding -- backend SUDAH otomatis mengembalikan branding
  // PLATFORM kalau tidak ada slug/sesi login sama sekali (lihat docstring
  // modul ini), (2) TIDAK menulis ke cache localStorage & TIDAK mengubah
  // `current` module-level sama sekali (memakai _terapkanKeDom() langsung
  // dengan data platform, bukan applyToDom() yang membaca `current`) --
  // supaya halaman LAIN yang tenant-aware (Login, dst) yang dibuka
  // berikutnya dalam sesi SPA yang sama TETAP melihat cache tenant
  // miliknya sendiri apa adanya, tidak ikut "tertimpa" jadi platform.
  async function refreshPlatformOnly() {
    _terapkanKeDom(DEFAULT);
    try {
      const data = await MugenApi.get("/api/tenant/branding");
      _terapkanKeDom(data);
    } catch (e) {
      // offline/gagal -> tetap platform default yang sudah diterapkan di atas
    }
  }

  async function refresh() {
    // BUGFIX KRITIS (Branding Super Admin/Sales): dicek SINKRON di baris
    // PALING AWAL, SEBELUM `await` apa pun -- javascript menjalankan bagian
    // sinkron sebuah fungsi async SEKETIKA saat dipanggil (baru berhenti
    // di `await` pertama), jadi `current`/DOM sudah dipaksa ke platform
    // branding + cache tenant sudah bersih SEBELUM baris kode APA PUN
    // setelah pemanggilan refresh() ini sempat jalan -- termasuk
    // MugenRouter.handle() yang dipanggil TANPA await refresh() di
    // pages/login.js begitu Super Admin/Sales BARU SAJA login (fetch di
    // bawah TETAP dilakukan sesudahnya, murni konfirmasi/jaga-jaga kalau
    // branding platform suatu saat jadi bisa dikonfigurasi, TIDAK ADA jeda
    // tampilan menunggu hasilnya lebih dulu).
    if (_isTenantlessSession()) {
      current = DEFAULT;
      _hapusCacheTenant();
      applyToDom();
      try {
        const data = await MugenApi.get("/api/tenant/branding");
        current = data;
      } catch (e) {
        // offline/gagal -> tetap platform default yang sudah diterapkan di atas
      }
      _hapusCacheTenant(); // jangan simpan branding platform di bawah kunci cache tenant
      applyToDom();
      return current;
    }

    try {
      // FONDASI Multi-Tenant Phase 2.2: dua sumber "tenant yang diketahui"
      // untuk TAMPILAN branding SAJA (bukan otorisasi apa pun, endpoint ini
      // publik) -- backend TETAP memprioritaskan tenant sesi login yang
      // valid di atas keduanya (lihat auth.resolve_tenant_untuk_branding()):
      // 1. `?tenant=<slug>` di URL saat ini -- mekanisme tenant discovery
      //    yang SUDAH ADA sejak Phase 1 (dipakai /book dkk), dipakai di sini
      //    supaya link khusus per-toko (mis. dibagikan admin ke staf toko
      //    itu) langsung menampilkan branding tokonya sebelum sempat login.
      // 2. Slug yang "diingat" dari login sebelumnya (state.js, Phase 2.0)
      //    -- fallback kalau URL saat ini TIDAK membawa parameter tenant
      //    sama sekali, supaya pengguna yang belum login di perangkat yang
      //    sudah pernah dipakai tokonya sendiri tidak melihat branding
      //    platform dulu sesaat.
      const slugUrl = new URLSearchParams(location.search).get("tenant");
      const slugDiingat = typeof MugenState !== "undefined" ? MugenState.getTenantSlug() : "";
      const slug = slugUrl || slugDiingat;
      const path = "/api/tenant/branding" + (slug ? `?tenant=${encodeURIComponent(slug)}` : "");
      const data = await MugenApi.get(path);
      current = data;
      localStorage.setItem(KEY, JSON.stringify(data));
      preload(current.logo_url);
    } catch (e) {
      // offline / gagal -> tetap pakai cache/default yang sudah ada, jangan error-kan halaman
    }
    applyToDom();
    return current;
  }

  return { get, refresh, applyToDom, refreshPlatformOnly, buatLockupRivoir };
})();
