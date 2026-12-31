// pages/pengaturan.js — TAHAP 10: menu Setting. KHUSUS admin (dijaga di
// router.js + backend require_admin di setiap endpoint /api/pengaturan/*).
// Mengikuti pola tab seperti pages/rekap.js.

const PagePengaturan = (() => {
  // PERMINTAAN OWNER: pola SAMA seperti produk.js/whatsapp.js -- simpan
  // hasil fetch TERAKHIR per tab (key = nama tab, atau nama tab + sub-
  // bagian untuk tab yang punya lebih dari satu fetch) di LUAR render()
  // supaya bertahan lintas navigasi menu. Kalau Setting dibuka lagi TANPA
  // ada simpan/tambah/edit/hapus apa pun sejak terakhir kali TAB itu
  // berhasil dimuat (lihat state.js::halamanPerluRefresh("pengaturan")),
  // tampilkan ulang tab itu TANPA fetch ulang. Ganti tab secara manual
  // SELALU fetch ulang (opts.bisaDariCache hanya dipakai pada pemuatan
  // AWAL render(), lihat renderBody() di bawah).
  let _cacheTerakhir = {}; // { [bagian]: { userId, data } }

  function _ambilDariCache(bagian, userId) {
    const c = _cacheTerakhir[bagian];
    if (!c || c.userId !== userId) return null;
    return c.data;
  }

  function _simpanKeCache(bagian, userId, data) {
    _cacheTerakhir[bagian] = { userId, data };
  }

  // REVISI BESAR Hak Akses (hapus Role "Admin" bawaan, lihat backend
  // permissions.py::PERMISSION_TREE): SEMUA tab Setting (KECUALI "Hak
  // Akses User", tetap permanen Owner-only -- lihat docstring
  // renderHakAksesAdmin() di bawah -- dan "Profil", bukan sesuatu yang
  // "diberikan", setiap akun otomatis punya akses ke profilnya sendiri)
  // SEKARANG grantable Owner ke Role manapun. Pemetaan tab -> key izin
  // Setting-nya:
  const TAB_KE_IZIN_SETTING = {
    "Branding": "izin_setting_branding",
    "Bonus Service": "izin_setting_bonus_service",
    "Uang Harian": "izin_setting_uang_harian",
    "Karyawan": "izin_setting_karyawan",
    "Layanan": "izin_setting_layanan",
    "User & Hak Akses": "izin_setting_user",
    "Backup": "izin_setting_backup",
  };
  // REVISI (feedback Owner): form Pengaturan Absensi (Jam Masuk/Pulang,
  // Toleransi, Radius, Limit Keterlambatan/Pulang Lebih Awal, Lokasi Toko)
  // DIPINDAHKAN dari sini ke menu utama Absensi sendiri (lihat
  // pages/absensi.js::renderPengaturanAbsensi()) -- tidak lagi jadi tab di
  // Setting. Permission izin_absensi_pengaturan TETAP ada & tetap diberikan
  // lewat tab Hak Akses Admin di bawah (gate-nya sekarang melindungi kartu
  // itu di halaman Absensi, bukan tab Setting ini).

  async function render(root) {
    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Pengaturan", MugenIcons.setting));
    root.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin:-4px 0 10px 2px;" }, "Kelola pengaturan sistem dan informasi toko."));

    const user = MugenState.getUser();
    const isOwner = user.role === "admin";

    let izinAdmin = {};
    if (!isOwner) {
      try {
        izinAdmin = await MugenApi.get("/api/pengaturan/hak-akses-admin");
      } catch (e) {
        izinAdmin = {};
      }
    }

    // REVISI (permintaan Owner): tab "Subscription" dihapus total (sudah
    // ada menu Billing yang mencakup status subscription -- endpoint
    // /api/subscription/me TETAP ada, dipakai Billing, hanya tab Setting
    // ini yang dihapus). Tab "Tampilan" + "Profil" digabung jadi "Tampilan
    // & Profil", dan "User" + "Hak Akses User" digabung jadi "User & Hak
    // Akses" (lihat renderTampilanProfil()/renderUserHakAkses() di bawah).
    //
    // REVISI Hak Akses (permintaan Owner): "Profil" BUKAN sesuatu yang
    // "diberikan" lewat checklist Role -- setiap akun (Owner MAUPUN
    // Admin/staff) otomatis punya akses ke profilnya sendiri, jadi tab
    // gabungan "Tampilan & Profil" SELALU ditambahkan di luar
    // TAB_KE_IZIN_SETTING/izin apa pun (bagian Tampilan di dalamnya tetap
    // digerbangi izin_setting_tampilan, lihat renderTampilanProfil()).
    // Bagian "Hak Akses" di dalam tab gabungan "User & Hak Akses" TETAP
    // permanen Owner-only (lihat docstring renderHakAksesAdmin() di bawah
    // -- privilege-escalation risk).
    const tabs = isOwner
      ? ["Branding", "Tampilan & Profil", "Bonus Service", "Uang Harian", "Karyawan", "Layanan", "User & Hak Akses", "Backup"]
      : [...Object.keys(TAB_KE_IZIN_SETTING).filter((t) => izinAdmin[TAB_KE_IZIN_SETTING[t]]), "Tampilan & Profil"];

    // REVISI UI/UX Premium: MugenUI.tabs() (indikator geser halus otomatis)
    // menggantikan tabBar/renderTabs manual.
    const tabItems = tabs.map((t) => ({ key: t, label: t }));
    const body = MugenUI.el("div");
    const tabsCtl = MugenUI.tabs(tabItems, { onChange: () => renderBody() });
    root.appendChild(tabsCtl.bar);
    root.appendChild(body);
    requestAnimationFrame(tabsCtl.moveIndicator);

    async function renderBody(opts = {}) {
      body.innerHTML = "";
      const activeTab = tabsCtl.active;
      if (activeTab === "Branding") await renderBranding(opts);
      else if (activeTab === "Tampilan & Profil") await renderTampilanProfil(opts);
      else if (activeTab === "Bonus Service") await renderBonusService(opts);
      else if (activeTab === "Uang Harian") await renderUangHarian(opts);
      else if (activeTab === "Karyawan") await renderBarber(opts);
      else if (activeTab === "Layanan") await renderLayanan(opts);
      else if (activeTab === "User & Hak Akses") await renderUserHakAkses(opts);
      else await renderBackup(opts);
    }

    // PERMINTAAN OWNER: tab "Tampilan" + "Profil" digabung jadi satu --
    // "Profil" TETAP tampil utuh tanpa syarat izin apa pun (lihat komentar
    // di atas tabs[] soal ini), hanya bagian "Tampilan" (Dark Mode) di
    // tab gabungan ini yang digerbangi izin_setting_tampilan untuk staff.
    async function renderTampilanProfil(opts = {}) {
      // RESTYLE (PERMINTAAN Owner, tampilan saja): header + tiga kartu
      // bergaya sama (kotak ikon | isi): Tampilan, Profil Saya, Notifikasi Push.
      const wadah = MugenUI.el("div", { class: "tp-wadah" });
      body.appendChild(wadah);
      wadah.appendChild(MugenUI.el("div", { class: "br-kepala" }, [
        MugenUI.el("span", { class: "br-kepala-ikon", html: MugenIcons.layarBulan }),
        MugenUI.el("div", {}, [
          MugenUI.el("h2", {}, "Tampilan & Profil"),
          MugenUI.el("div", { class: "subtitle" }, "Atur tampilan aplikasi, kelola email akun, dan notifikasi push."),
        ]),
      ]));
      if (isOwner || izinAdmin.izin_setting_tampilan) await renderTampilan(wadah);
      await renderProfil(opts, wadah);
    }

    // PERMINTAAN OWNER: tab "User" + "Hak Akses User" digabung jadi satu
    // -- bagian "Hak Akses" TETAP permanen Owner-only (lihat docstring
    // renderHakAksesAdmin() di bawah -- privilege-escalation risk), staff
    // ber-izin_setting_user HANYA melihat bagian User, sama seperti
    // sebelum digabung.
    async function renderUserHakAkses(opts = {}) {
      // RESTYLE (tampilan): User di kiri, Hak Akses User (khusus Owner) di
      // kanan pada layar lebar; menumpuk di layar sempit.
      const grid = MugenUI.el("div", { class: "uh-grid" + (isOwner ? "" : " uh-grid--satu") });
      const kiri = MugenUI.el("div", { class: "uh-kolom" });
      body.appendChild(grid);
      grid.appendChild(kiri);
      const kait = {};
      await renderUser(opts, kiri, kait);
      if (isOwner) {
        const kanan = MugenUI.el("div", { class: "uh-kolom" });
        grid.appendChild(kanan);
        // Role berubah -> segarkan dropdown Role + daftar User di tempat (tanpa merender ulang seluruh tab).
        await renderHakAksesAdmin(opts, kanan, () => (kait.segarkanRole ? kait.segarkanRole() : renderBody()));
      }
    }

    // ================= TAB: BRANDING (Phase 2.2: Tenant & Platform Branding) =================
    // Satu tempat untuk seluruh identitas visual toko yang dipakai APLIKASI
    // (bukan halaman publik /book, yang tetap dikelola terpisah di Booking >
    // Website Content -- lihat pengaturan_identitas.py/website_content.py
    // untuk kenapa TIDAK diduplikasi). SATU-SATUNYA sumber data untuk Nama
    // Barbershop/Email/Logo (tab "Identitas Barbershop" yang dulu terpisah
    // sudah DIHAPUS -- BOOKING UI/UX #1 -- semua fieldnya adalah subset dari
    // tab ini, tidak ada data yang hilang).
    async function renderBranding(opts = {}) {
      // RESTYLE (PERMINTAAN Owner, tampilan saja): header Branding + kartu
      // "Identitas Visual" (Logo | Favicon) + kartu "Informasi Barbershop"
      // (grid dua kolom, isian berikon) + tombol Simpan. Endpoint, payload,
      // dan aturan upload TIDAK berubah; tombol Upload sekarang membuka
      // pemilih file lalu langsung mengunggah (menggantikan pilih file +
      // klik Upload terpisah).
      const wadah = MugenUI.el("div", { class: "br-wadah" });
      body.appendChild(wadah);
      wadah.appendChild(MugenUI.el("div", { class: "br-kepala" }, [
        MugenUI.el("span", { class: "br-kepala-ikon", html: MugenIcons.toko }),
        MugenUI.el("div", {}, [
          MugenUI.el("h2", {}, "Branding"),
          MugenUI.el("div", { class: "subtitle" },
            "Identitas visual toko Anda -- nama, logo, favicon, dan kontak singkat. Tampil di halaman Login, sidebar, judul tab browser, dan laporan PDF."),
        ]),
      ]));

      let data;
      const cached = opts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")
        ? _ambilDariCache("branding", MugenState.getUser().id)
        : null;
      if (cached) {
        data = cached;
      } else {
        try {
          data = await MugenApi.get("/api/tenant/branding");
          _simpanKeCache("branding", MugenState.getUser().id, data);
          MugenState.tandaiHalamanBersih("pengaturan");
        } catch (e) {
          wadah.appendChild(MugenUI.el("div", { class: "card" }, MugenUI.errorState(e.message)));
          return;
        }
      }

      const lbl = (t, opsional = false, wajib = false) => MugenUI.el("label", { class: "bm-label" }, [
        t,
        ...(wajib ? [MugenUI.el("span", { class: "bm-wajib" }, " *")] : []),
        ...(opsional ? [MugenUI.el("span", { class: "br-opsional" }, " (Opsional)")] : []),
      ]);
      const tombolUnggah = (teks, ikon = MugenIcons.upload) => MugenUI.el("button", { type: "button", class: "br-btn-garis" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: ikon }), teks]);

      // ---- Logo ----
      // PERMINTAAN Owner ("format logo harus PNG supaya tidak ada
      // background"): JPG/WEBP tidak mendukung transparansi, jadi logo
      // format itu tercetak dengan kotak latar solid di tempat yang
      // seharusnya transparan (sidebar gelap, dst) -- HANYA PNG yang
      // diterima sekarang (lihat pengaturan_identitas.py::
      // EXT_KE_CONTENT_TYPE, backend yang benar-benar menegakkan ini).
      const hurufAwal = ((data.nama_barbershop || "R").trim().charAt(0) || "R").toUpperCase();
      const logoPreview = MugenUI.el("img", { class: "br-gambar", style: data.logo_url ? "" : "display:none;", alt: "Logo saat ini" });
      if (data.logo_url) logoPreview.src = MUGEN_API_BASE + data.logo_url;
      const logoHuruf = MugenUI.el("span", { class: "br-huruf", style: data.logo_url ? "display:none;" : "" }, hurufAwal);
      const inputLogo = MugenUI.el("input", { type: "file", accept: "image/png", style: "display:none;" });
      const btnUploadLogo = tombolUnggah("Upload Logo Baru");
      const logoError = MugenUI.el("div", { class: "login-error" });
      btnUploadLogo.addEventListener("click", () => inputLogo.click());
      inputLogo.addEventListener("change", async () => {
        if (!inputLogo.files || !inputLogo.files[0]) return;
        logoError.textContent = "";
        try {
          const hasil = await MugenUI.withButtonLoading(btnUploadLogo, () => MugenApi.uploadFile("/api/pengaturan/logo", inputLogo.files[0]));
          logoPreview.src = MUGEN_API_BASE + hasil.logo_url + "&t=" + Date.now();
          logoPreview.style.display = "";
          logoHuruf.style.display = "none";
          MugenUI.toast("Logo berhasil diganti.", "success");
          MugenBrand.refresh();
        } catch (e) {
          logoError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        } finally {
          inputLogo.value = "";
        }
      });

      // ---- Favicon ----
      const faviconPreview = MugenUI.el("img", { class: "br-gambar", style: data.favicon_url ? "" : "display:none;", alt: "Favicon saat ini" });
      if (data.favicon_url) faviconPreview.src = MUGEN_API_BASE + data.favicon_url;
      const faviconHuruf = MugenUI.el("span", { class: "br-huruf br-huruf--kecil", style: data.favicon_url ? "display:none;" : "" }, hurufAwal);
      const inputFavicon = MugenUI.el("input", { type: "file", accept: "image/png,image/x-icon,.ico", style: "display:none;" });
      const btnUploadFavicon = tombolUnggah("Upload Favicon Baru");
      const btnHapusFavicon = MugenUI.el("button", { type: "button", class: "br-btn-abu" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.refreshCcw }), "Pakai Favicon Platform"]);
      const faviconError = MugenUI.el("div", { class: "login-error" });
      btnUploadFavicon.addEventListener("click", () => inputFavicon.click());
      inputFavicon.addEventListener("change", async () => {
        if (!inputFavicon.files || !inputFavicon.files[0]) return;
        faviconError.textContent = "";
        try {
          const hasil = await MugenUI.withButtonLoading(btnUploadFavicon, () => MugenApi.uploadFile("/api/pengaturan/favicon", inputFavicon.files[0]));
          faviconPreview.src = MUGEN_API_BASE + hasil.favicon_url + "&t=" + Date.now();
          faviconPreview.style.display = "";
          faviconHuruf.style.display = "none";
          MugenUI.toast("Favicon berhasil diganti.", "success");
          MugenBrand.refresh();
        } catch (e) {
          faviconError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        } finally {
          inputFavicon.value = "";
        }
      });
      btnHapusFavicon.addEventListener("click", async () => {
        if (!(await MugenUI.confirmModal({ message: "Kembalikan ke favicon platform (hapus favicon toko ini)?", danger: true }))) return;
        faviconError.textContent = "";
        try {
          await MugenUI.withButtonLoading(btnHapusFavicon, () => MugenApi.del("/api/pengaturan/favicon"));
          faviconPreview.removeAttribute("src");
          faviconPreview.style.display = "none";
          faviconHuruf.style.display = "";
          MugenUI.toast("Favicon dikembalikan ke platform.", "success");
          MugenBrand.refresh();
        } catch (e) {
          faviconError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });

      wadah.appendChild(MugenUI.el("div", { class: "card br-kartu" }, [
        MugenUI.el("h3", { class: "br-judul" }, "Identitas Visual"),
        MugenUI.el("div", { class: "br-visual" }, [
          MugenUI.el("div", { class: "br-blok" }, [
            lbl("Logo Barbershop"),
            MugenUI.el("div", { class: "br-blok-isi" }, [
              MugenUI.el("div", { class: "br-kotak br-kotak--besar" }, [logoPreview, logoHuruf]),
              MugenUI.el("div", { class: "br-aksi" }, [
                btnUploadLogo, inputLogo,
                MugenUI.el("div", { class: "br-format" }, "Format: PNG (transparan)"),
              ]),
            ]),
            logoError,
          ]),
          MugenUI.el("span", { class: "br-sekat" }),
          MugenUI.el("div", { class: "br-blok" }, [
            lbl("Favicon (Ikon Tab Browser)"),
            MugenUI.el("div", { class: "br-blok-isi" }, [
              MugenUI.el("div", { class: "br-kotak br-kotak--kecil" }, [faviconPreview, faviconHuruf]),
              MugenUI.el("div", { class: "br-aksi" }, [
                btnUploadFavicon, inputFavicon,
                MugenUI.el("div", { class: "br-format" }, ["Format: ICO atau PNG", MugenUI.el("br"), "Maksimal: 1 MB"]),
              ]),
              MugenUI.el("div", { class: "br-aksi br-aksi--abu" }, [btnHapusFavicon]),
            ]),
            faviconError,
          ]),
        ]),
      ]));

      // ---- Form utama: nama, tagline, kontak ----
      const inputNama = MugenUI.el("input", { type: "text", value: data.nama_barbershop || "" });
      const inputTagline = MugenUI.el("input", { type: "text", value: data.tagline || "", placeholder: "Opsional -- mis. \"Potong rambut premium sejak 2020\"" });
      const inputAlamat = MugenUI.el("input", { type: "text", value: data.alamat || "" });
      const inputWhatsapp = MugenUI.el("input", { type: "text", value: data.whatsapp || "" });
      const inputEmail = MugenUI.el("input", { type: "text", value: data.email || "" });
      const inputWebsite = MugenUI.el("input", { type: "text", value: data.website_url || "", placeholder: "Opsional -- https://..." });
      const btnSimpan = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan br-btn-simpan" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), "Simpan Branding"]);
      const formError = MugenUI.el("div", { class: "login-error" });

      const kolom = (label, ikon, input) => MugenUI.el("div", { class: "br-kolom" }, [label, MugenUI.selectIcon(ikon, input)]);
      wadah.appendChild(MugenUI.el("div", { class: "card br-kartu" }, [
        MugenUI.el("h3", { class: "br-judul" }, "Informasi Barbershop"),
        MugenUI.el("div", { class: "br-form" }, [
          kolom(lbl("Nama Barbershop", false, true), MugenIcons.toko, inputNama),
          kolom(lbl("Tagline", true), MugenIcons.pensil, inputTagline),
          kolom(lbl("Alamat"), MugenIcons.mapPin, inputAlamat),
          kolom(lbl("Nomor WhatsApp"), MugenIcons.whatsapp, inputWhatsapp),
          kolom(lbl("Email"), MugenIcons.surat, inputEmail),
          kolom(lbl("Website", true), MugenIcons.tautan, inputWebsite),
        ]),
        formError,
      ]));
      wadah.appendChild(btnSimpan);

      btnSimpan.addEventListener("click", async () => {
        formError.textContent = "";
        if (!inputNama.value.trim()) { formError.textContent = "Nama Barbershop tidak boleh kosong."; return; }
        try {
          await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put("/api/pengaturan/branding", {
            nama_barbershop: inputNama.value.trim(),
            email: inputEmail.value.trim(),
            tagline: inputTagline.value.trim(),
            alamat: inputAlamat.value.trim(),
            whatsapp: inputWhatsapp.value.trim(),
            website_url: inputWebsite.value.trim(),
          }));
          MugenUI.toast("Branding disimpan.", "success");
          MugenBrand.refresh();
        } catch (e) {
          formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
    }

    // ================= TAB: TAMPILAN (REVISI UI/UX: Dark Mode) =================
    // Khusus Owner/Admin (lihat spesifikasi) -- user lain (Barber) mengatur
    // tema-nya sendiri lewat switch di sidebar (di atas tombol Keluar,
    // lihat nav.js), bukan lewat menu Setting ini (Barber tidak punya
    // akses ke Setting sama sekali).
    async function renderTampilan(wadah = body) {
      // Preferensi tersimpan untuk akun sendiri (bukan pengaturan toko),
      // tidak berlaku untuk halaman Web Booking (/book) yang selalu terang.
      const saklar = MugenUI.themeSwitch();
      const inputSaklar = saklar.querySelector("input");
      const pil = MugenUI.el("span", { class: "tp-pil" }, "");
      const segarkanPil = () => {
        const aktif = inputSaklar.checked;
        pil.textContent = aktif ? "Aktif" : "Nonaktif";
        pil.classList.toggle("tp-pil--mati", !aktif);
      };
      segarkanPil();
      inputSaklar.addEventListener("change", segarkanPil);
      wadah.appendChild(MugenUI.el("div", { class: "card tp-kartu" }, [
        MugenUI.el("span", { class: "tp-ikon", html: MugenIcons.layarBulan }),
        MugenUI.el("span", { class: "tp-sekat" }),
        MugenUI.el("div", { class: "tp-isi" }, [
          MugenUI.el("h3", {}, "Tampilan"),
          MugenUI.el("div", { class: "subtitle" }, "Atur preferensi tampilan aplikasi."),
          MugenUI.el("div", { class: "tp-baris" }, [
            MugenUI.el("div", {}, [
              MugenUI.el("div", { class: "tp-baris-judul" }, "Dark Mode"),
              MugenUI.el("div", { class: "tp-baris-sub" }, "Mengubah tampilan aplikasi menjadi gelap."),
            ]),
            MugenUI.el("div", { class: "tp-baris-kanan" }, [saklar, pil]),
          ]),
          MugenUI.el("div", { class: "tp-catatan" },
            "Preferensi ini tersimpan untuk akun Anda sendiri (bukan pengaturan toko) dan tidak berlaku untuk halaman Web Booking (/book), yang selalu memakai tampilan terang."),
        ]),
      ]));
    }

    // ================= (TAB KOMISI DIHAPUS) =================
    // FITUR BARU Komisi Per Layanan (PERMINTAAN Owner): Persentase Komisi global TIDAK ada lagi di
    // Pengaturan -- komisi barber sekarang diatur PER LAYANAN (persentase atau nominal Rp) langsung di
    // form Tambah/Edit Layanan (tab Layanan, lihat renderLayanan()).

    // ================= TAB: BONUS SERVICE (pusat seluruh pengaturan bonus) =================
    // REVISI Struktur Setting: sekarang berisi DUA bagian -- checklist acuan
    // service (sudah ada sebelumnya) DAN Target Bonus Service/tier bertingkat
    // (dipindah dari tab Komisi). Teks hardcoded "Dry Cut + Cut & Wash"
    // dihilangkan -- seluruh aturan sudah bisa dikonfigurasi Owner sendiri.
    async function renderBonusService(opts = {}) {
      // RESTYLE (PERMINTAAN Owner, tampilan saja): header + tiga kartu
      // berdampingan -- 1. Service Acuan Bonus, 2. Target Bonus Service
      // (tier), 3. Potongan Bonus Akibat Libur. Endpoint, payload, cache,
      // dan validasi TIDAK berubah.
      const wadah = MugenUI.el("div", { class: "bs3-wadah" });
      body.appendChild(wadah);
      wadah.appendChild(MugenUI.el("div", { class: "br-kepala" }, [
        MugenUI.el("span", { class: "br-kepala-ikon", html: MugenIcons.hadiah }),
        MugenUI.el("div", {}, [
          MugenUI.el("h2", {}, "Bonus Service"),
          MugenUI.el("div", { class: "subtitle" }, "Atur layanan acuan, target bonus bertingkat, dan potongan bonus akibat libur."),
        ]),
      ]));
      const grid = MugenUI.el("div", { class: "bs3-grid" });
      wadah.appendChild(grid);
      const buatKartu = (ikon, judul, deskripsi) => {
        const isi = MugenUI.el("div", { class: "bs3-isi" });
        const kartu = MugenUI.el("div", { class: "card bs3-kartu" }, [
          MugenUI.el("div", { class: "bs3-kepala" }, [
            MugenUI.el("span", { class: "bs3-ikon", html: ikon }),
            MugenUI.el("div", {}, [MugenUI.el("h3", {}, judul), MugenUI.el("div", { class: "subtitle" }, deskripsi)]),
          ]),
          isi,
        ]);
        grid.appendChild(kartu);
        return isi;
      };
      const info = (teks) => MugenUI.el("div", { class: "bs-info pa-info" }, [
        MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }), MugenUI.el("span", {}, teks)]);
      const tombolSimpan = (teks) => MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan bs3-btn" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), teks]);
      const lbl = (t) => MugenUI.el("label", { class: "bm-label" }, t);

      // ---------- 1. Service Acuan Bonus ----------
      const kolAcuan = buatKartu(MugenIcons.layers, "1. Service Acuan Bonus",
        "Pilih layanan yang dihitung untuk pencapaian Target Bonus Service bulanan setiap barber.");
      let services, acuan;
      const cachedAcuan = opts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")
        ? _ambilDariCache("bonus_service_acuan", MugenState.getUser().id)
        : null;
      if (cachedAcuan) {
        [services, acuan] = cachedAcuan;
      } else {
        try {
          [services, acuan] = await Promise.all([
            MugenApi.get("/api/pengaturan/service"),
            MugenApi.get("/api/pengaturan/bonus-service-acuan"),
          ]);
          _simpanKeCache("bonus_service_acuan", MugenState.getUser().id, [services, acuan]);
          MugenState.tandaiHalamanBersih("pengaturan");
        } catch (e) {
          kolAcuan.appendChild(MugenUI.errorState(e.message));
          services = null;
        }
      }
      if (services) {
        const idAktif = new Set(acuan.service_ids || []);
        const checkboxes = {};
        const barisService = {};
        const cari = MugenUI.el("input", { type: "text", placeholder: "Cari layanan..." });
        kolAcuan.appendChild(MugenUI.el("div", { class: "kr-cari bs3-cari" }, [MugenUI.el("span", { html: MugenIcons.search }), cari]));
        const listBox = MugenUI.el("div", { class: "bs3-daftar" });
        for (const sv of services) {
          const cb = MugenUI.el("input", { type: "checkbox" });
          cb.checked = idAktif.has(sv.id);
          checkboxes[sv.id] = cb;
          const baris = MugenUI.el("label", { class: "bs3-service" }, [cb, sv.nama + (sv.aktif ? "" : " (nonaktif)")]);
          barisService[sv.id] = { baris, nama: sv.nama.toLowerCase() };
          listBox.appendChild(baris);
        }
        cari.addEventListener("input", () => {
          const q = cari.value.trim().toLowerCase();
          for (const { baris, nama } of Object.values(barisService)) baris.style.display = !q || nama.includes(q) ? "" : "none";
        });
        kolAcuan.appendChild(listBox);
        kolAcuan.appendChild(info("Hanya layanan yang dicentang yang dihitung dalam pencapaian target bonus."));
        const errorAcuan = MugenUI.el("div", { class: "login-error" });
        const btnAcuan = tombolSimpan("Simpan Layanan Acuan");
        kolAcuan.appendChild(errorAcuan);
        kolAcuan.appendChild(btnAcuan);
        btnAcuan.addEventListener("click", async () => {
          errorAcuan.textContent = "";
          const service_ids = Object.entries(checkboxes).filter(([, cb]) => cb.checked).map(([id]) => Number(id));
          try {
            await MugenUI.withButtonLoading(btnAcuan, () => MugenApi.put("/api/pengaturan/bonus-service-acuan", { service_ids }));
            MugenUI.toast("Pengaturan Bonus Service disimpan.", "success", { force: true });
          } catch (e) {
            errorAcuan.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
          }
        });
      }

      // ---------- 2. Target Bonus Service (tier) ----------
      const kolTier = buatKartu(MugenIcons.target, "2. Target Bonus Service",
        "Atur target jumlah service dan nominal bonus bertingkat. Bonus yang diperoleh adalah nominal dari tier tertinggi yang tercapai dalam 1 bulan.");
      const tierListBody = MugenUI.el("div");
      kolTier.appendChild(tierListBody);

      let editingTarget = null; // null = mode Tambah, angka = mode Edit (target lama)
      const tierFormTitle = MugenUI.el("span", {}, "Tambah Tier Target");
      const inTierTarget = MugenUI.el("input", { type: "number", min: "1", placeholder: "0" });
      const inTierBonus = MugenUI.el("input", { type: "number", min: "0", placeholder: "0" });
      const btnTierSimpan = MugenUI.el("button", { type: "button", class: "bs3-btn-tier" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.plus }), MugenUI.el("span", {}, "Tambah Tier")]);
      const btnTierBatal = MugenUI.el("button", { type: "button", class: "br-btn-abu", style: "display:none;" }, "Batal Edit");
      const tierFormError = MugenUI.el("div", { class: "login-error" });
      kolTier.appendChild(MugenUI.el("hr", { class: "pa-garis" }));
      kolTier.appendChild(MugenUI.el("h4", { class: "bs3-sub" }, [
        MugenUI.el("span", { class: "bs3-sub-ikon", html: MugenIcons.plus }), tierFormTitle]));
      kolTier.appendChild(MugenUI.el("div", { class: "pa-dua" }, [
        MugenUI.el("div", { class: "pa-kolom" }, [lbl("Target (jumlah service)"), inTierTarget]),
        MugenUI.el("div", { class: "pa-kolom" }, [lbl("Nominal Bonus (Rp)"), inTierBonus]),
      ]));
      kolTier.appendChild(tierFormError);
      kolTier.appendChild(MugenUI.el("div", { class: "bs3-tombol-tier" }, [btnTierSimpan, btnTierBatal]));

      function setTombolTier(teks, ikon) {
        btnTierSimpan.innerHTML = "";
        btnTierSimpan.appendChild(MugenUI.el("span", { class: "oh-btn-ikon", html: ikon }));
        btnTierSimpan.appendChild(MugenUI.el("span", {}, teks));
      }
      function resetTierForm() {
        editingTarget = null;
        tierFormTitle.textContent = "Tambah Tier Target";
        setTombolTier("Tambah Tier", MugenIcons.plus);
        btnTierBatal.style.display = "none";
        inTierTarget.value = "";
        inTierBonus.value = "";
        tierFormError.textContent = "";
      }
      btnTierBatal.addEventListener("click", resetTierForm);

      function tabelTiers(tiers) {
        const wrap = MugenUI.el("div", { class: "bs3-tier-tabel" });
        wrap.appendChild(MugenUI.el("div", { class: "bs3-tier bs3-tier--kepala" }, [
          MugenUI.el("div", {}, "Target (Service)"), MugenUI.el("div", {}, "Nominal Bonus"), MugenUI.el("div", {}, "Aksi")]));
        if (!tiers.length) {
          wrap.appendChild(MugenUI.el("div", { class: "lk-kosong" }, "Belum ada target bonus diatur."));
          return wrap;
        }
        for (const tier of tiers) {
          const btnEdit = MugenUI.el("button", { type: "button", class: "bs3-aksi", "aria-label": "Edit", html: MugenIcons.pensil });
          btnEdit.addEventListener("click", () => {
            editingTarget = tier.target;
            tierFormTitle.textContent = `Edit Tier — ${tier.target} service`;
            setTombolTier("Simpan Perubahan", MugenIcons.simpan);
            btnTierBatal.style.display = "";
            inTierTarget.value = MugenUI.nilaiTampilAngka(tier.target);
            inTierBonus.value = MugenUI.nilaiTampilAngka(tier.bonus);
            tierFormError.textContent = "";
            kolTier.scrollIntoView({ behavior: "smooth" });
          });
          const btnHapus = MugenUI.el("button", { type: "button", class: "bs3-aksi bs3-aksi--hapus", "aria-label": "Hapus", html: MugenIcons.tempatSampah });
          btnHapus.addEventListener("click", async () => {
            if (!(await MugenUI.confirmModal({ message: `Hapus tier ${tier.target} service?`, danger: true }))) return;
            try {
              await MugenUI.withButtonLoading(btnHapus, () => MugenApi.del(`/api/pengaturan/bonus-tiers/${tier.target}`));
              MugenUI.toast("Tier dihapus.", "success");
              loadTiers({ senyap: true });
            } catch (e) {
              MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
            }
          });
          wrap.appendChild(MugenUI.el("div", { class: "bs3-tier" }, [
            MugenUI.el("div", { class: "bs3-tier-target" }, `${tier.target} service`),
            MugenUI.el("div", { class: "bs3-tier-bonus" }, MugenUI.formatRupiah(tier.bonus)),
            MugenUI.el("div", { class: "bs3-tier-aksi" }, [btnEdit, btnHapus]),
          ]));
        }
        return wrap;
      }

      async function loadTiers(loadOpts = {}) {
        if (loadOpts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")) {
          const cached = _ambilDariCache("bonus_tiers", MugenState.getUser().id);
          if (cached) {
            tierListBody.innerHTML = "";
            tierListBody.appendChild(tabelTiers(cached));
            return;
          }
        }
        // BUGFIX (posisi scroll berpindah ke atas setelah Simpan/Hapus
        // tier bonus): refreshInto() membiarkan tabel LAMA tetap tampil
        // sampai data baru siap, baru menukarnya sekali jalan (synchronous)
        // -- menggantikan pola innerHTML="" ganda yang sempat membuat
        // kontainer `.content` menyusut sesaat lalu melebar lagi, bikin
        // browser mengklem scrollTop turun tanpa pernah pulih sendiri.
        await MugenUI.refreshInto(tierListBody, async () => {
          try {
            const tiers = await MugenApi.get("/api/pengaturan/bonus-tiers");
            _simpanKeCache("bonus_tiers", MugenState.getUser().id, tiers);
            MugenState.tandaiHalamanBersih("pengaturan");
            return tabelTiers(tiers);
          } catch (e) {
            return MugenUI.errorState(e.message);
          }
        }, { senyap: loadOpts.senyap === true, skeleton: { kind: "table", cols: 3, rows: 3 } });
      }

      btnTierSimpan.addEventListener("click", async () => {
        tierFormError.textContent = "";
        const target = MugenUI.bacaAngkaWajib(inTierTarget);
        const bonusNilai = MugenUI.bacaAngkaWajib(inTierBonus);
        if (target === null || target <= 0) { tierFormError.textContent = "Target service harus lebih dari 0."; return; }
        if (bonusNilai === null || bonusNilai < 0) { tierFormError.textContent = "Nominal bonus wajib diisi dan tidak boleh negatif."; return; }
        try {
          await MugenUI.withButtonLoading(btnTierSimpan, async () => {
            if (editingTarget !== null) {
              await MugenApi.put(`/api/pengaturan/bonus-tiers/${editingTarget}`, { target, bonus: bonusNilai });
              MugenUI.toast("Tier diperbarui.", "success", { force: true });
            } else {
              await MugenApi.post("/api/pengaturan/bonus-tiers", { target, bonus: bonusNilai });
              MugenUI.toast("Tier ditambahkan.", "success", { force: true });
            }
          });
          resetTierForm();
          loadTiers({ senyap: true });
        } catch (e) {
          tierFormError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });

      loadTiers(opts);

      // ---------- 3. Potongan Bonus Akibat Libur ----------
      // PERMINTAAN Owner: "Maksimal Hari Libur (utk Bonus Customer)" +
      // "Potongan Bonus jika Libur Melebihi Batas" DIPINDAH ke sini dari tab
      // Komisi -- endpoint+izinnya juga ikut pindah (izin_setting_bonus_service,
      // lihat routers/pengaturan.py::BONUS_SERVICE_LIBUR_KEYS), konsisten
      // dengan Target Bonus Service/tier di atas yang sebelumnya juga
      // dipindah dari tab Komisi ke sini.
      const kolLibur = buatKartu(MugenIcons.calendar, "3. Potongan Bonus Akibat Libur",
        "Atur batas hari libur dan persentase potongan bonus customer apabila barber melebihi batas tersebut.");
      let sLibur;
      const cachedLibur = opts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")
        ? _ambilDariCache("bonus_service_libur", MugenState.getUser().id)
        : null;
      if (cachedLibur) {
        sLibur = cachedLibur;
      } else {
        try {
          sLibur = await MugenApi.get("/api/pengaturan/bonus-service-libur");
          _simpanKeCache("bonus_service_libur", MugenState.getUser().id, sLibur);
        } catch (e) {
          kolLibur.appendChild(MugenUI.errorState(e.message));
          sLibur = null;
        }
      }
      if (sLibur) {
        const angka = (key) => MugenUI.el("input", { type: "number", min: "0", step: "any", placeholder: "—", value: MugenUI.nilaiTampilAngka(sLibur[key]) });
        const inMaksLiburBonus = angka("maksimal_hari_libur_bonus_customer");
        const inPotonganBonus = angka("potongan_bonus_customer_persen");
        const formErrorLibur = MugenUI.el("div", { class: "login-error" });
        const btnSimpanLibur = tombolSimpan("Simpan Pengaturan");
        kolLibur.appendChild(MugenUI.el("div", { class: "pa-kolom" }, [lbl("Maksimal Hari Libur (hari/bulan)"), inMaksLiburBonus]));
        kolLibur.appendChild(MugenUI.el("div", { class: "pa-kolom", style: "margin-top:12px;" }, [lbl("Potongan Bonus jika Melebihi Batas (%)"), inPotonganBonus]));
        kolLibur.appendChild(info("Jika jumlah hari libur dalam 1 bulan melebihi batas, maka bonus customer akan dikurangi sesuai persentase yang ditetapkan."));
        kolLibur.appendChild(formErrorLibur);
        kolLibur.appendChild(btnSimpanLibur);

        btnSimpanLibur.addEventListener("click", async () => {
          formErrorLibur.textContent = "";
          const bodyLibur = {
            maksimal_hari_libur_bonus_customer: MugenUI.bacaAngkaWajib(inMaksLiburBonus),
            potongan_bonus_customer_persen: MugenUI.bacaAngkaWajib(inPotonganBonus),
          };
          for (const [k, v] of Object.entries(bodyLibur)) {
            if (v === null) { formErrorLibur.textContent = `Nilai untuk "${k}" wajib diisi.`; return; }
            if (v < 0) { formErrorLibur.textContent = `Nilai untuk "${k}" tidak valid (harus angka >= 0).`; return; }
          }
          try {
            await MugenUI.withButtonLoading(btnSimpanLibur, () => MugenApi.put("/api/pengaturan/bonus-service-libur", bodyLibur));
            MugenUI.toast("Pengaturan disimpan.", "success");
          } catch (e) {
            formErrorLibur.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
          }
        });
      }
    }

    // ================= TAB: UANG HARIAN =================
    // REVISI Struktur Setting: ditambah field Target Jumlah Service Harian
    // (dulu hardcode 3, sekarang bebas diatur Owner lewat
    // /api/pengaturan/uang-harian-target -- lihat database.py
    // target_uang_harian_per_hari()), di bawah checklist acuan service yang
    // sudah ada.
    // PERMINTAAN OWNER: saklar utama "Syarat Uang Harian" -- lihat docstring
    // database.py::uang_harian_syarat_aktif() untuk konsep lengkap. Default
    // AKTIF (tidak mengubah tenant lama mana pun). Saat dimatikan, SELURUH
    // pengaturan di bawah (checklist Acuan Service, Target Jumlah Service
    // Harian, kartu Uang Harian Dinamis) disembunyikan TOTAL dari tab ini --
    // bukan cuma disabled -- karena sudah tidak relevan sama sekali (Uang
    // Harian langsung cair penuh berdasar kehadiran/Check-In).
    //
    // RESTYLE (PERMINTAAN Owner, tampilan): empat bagian -- 1 Syarat Uang
    // Harian (saklar, tersimpan langsung seperti sebelumnya), 2 Syarat
    // Berdasarkan Service (Acuan + Target), 3 Uang Harian Dinamis Berdasarkan
    // Absensi, 4 Aturan Tambahan (Kombinasi + Service Rule) -- dan SATU tombol
    // "Simpan Pengaturan" di bawah yang menyimpan Acuan Service, Target, dan
    // konfigurasi Dinamis (tiga endpoint lama, dipanggil berurutan). Nilai
    // Toleransi & Limit TIDAK diubah di sini: tetap diambil dari Absensi >
    // Pengaturan Absensi (satu sumber kebenaran), hanya ditampilkan read-only.
    async function renderUangHarian(opts = {}) {
      const wadah = MugenUI.el("div", { class: "ud-wadah" });
      body.appendChild(wadah);
      wadah.appendChild(MugenUI.el("div", { class: "br-kepala" }, [
        MugenUI.el("span", { class: "br-kepala-ikon", html: MugenIcons.koin }),
        MugenUI.el("div", {}, [
          MugenUI.el("h2", {}, "Uang Harian"),
          MugenUI.el("div", { class: "subtitle" }, "Atur syarat, perhitungan, dan aturan uang harian barber."),
        ]),
      ]));

      const saklar = (checked) => {
        const input = MugenUI.el("input", { type: "checkbox" });
        input.checked = !!checked;
        const label = MugenUI.el("label", { class: "theme-switch" }, [
          input, MugenUI.el("span", { class: "theme-switch-track" }), MugenUI.el("span", { class: "theme-switch-thumb" })]);
        return { label, input };
      };
      const lbl = (t) => MugenUI.el("label", { class: "bm-label" }, t);
      const info = (teks) => MugenUI.el("div", { class: "bs-info pa-info" }, [
        MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }), MugenUI.el("span", {}, teks)]);
      const nomor = (n) => MugenUI.el("span", { class: "ud-nomor" }, String(n));

      // ---------- 1. Syarat Uang Harian ----------
      let syarat;
      const cachedSyarat = opts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")
        ? _ambilDariCache("uang_harian_syarat", MugenState.getUser().id)
        : null;
      if (cachedSyarat) {
        syarat = cachedSyarat;
      } else {
        try {
          syarat = await MugenApi.get("/api/pengaturan/uang-harian-syarat");
          _simpanKeCache("uang_harian_syarat", MugenState.getUser().id, syarat);
          MugenState.tandaiHalamanBersih("pengaturan");
        } catch (e) {
          wadah.appendChild(MugenUI.el("div", { class: "card" }, MugenUI.errorState(e.message)));
          return;
        }
      }
      const sk = saklar(syarat.aktif);
      wadah.appendChild(MugenUI.el("div", { class: "card ud-kartu" }, [
        MugenUI.el("div", { class: "ud-baris-atas" }, [
          MugenUI.el("div", { class: "ud-judul" }, [nomor(1), MugenUI.el("div", {}, [
            MugenUI.el("h3", {}, "Syarat Uang Harian"),
            MugenUI.el("div", { class: "subtitle" },
              "Menentukan apakah uang harian menggunakan persyaratan (service / aturan dinamis) atau dibayarkan penuh saat check in."),
          ])]),
          MugenUI.el("div", { class: "ud-saklar-kotak" }, [
            sk.label,
            MugenUI.el("div", {}, [
              MugenUI.el("div", { class: "ud-saklar-judul" }, "Gunakan Syarat Uang Harian"),
              MugenUI.el("div", { class: "ud-saklar-sub" },
                "Aktif: uang harian mengikuti pengaturan service dan/atau aturan dinamis. Nonaktif: uang harian dibayarkan penuh (nominal per karyawan di Setting > Karyawan) saat barber check in."),
            ]),
          ]),
        ]),
      ]));

      sk.input.addEventListener("change", async () => {
        const aktifBaru = sk.input.checked;
        try {
          const r = await MugenApi.put("/api/pengaturan/uang-harian-syarat", { aktif: aktifBaru });
          _simpanKeCache("uang_harian_syarat", MugenState.getUser().id, r);
          MugenUI.toast(r.aktif
            ? "Syarat Uang Harian diaktifkan."
            : "Syarat Uang Harian dimatikan -- Uang Harian cair penuh berdasar kehadiran.", "success", { force: true });
          body.innerHTML = "";
          await renderUangHarian({ bisaDariCache: true });
        } catch (e) {
          sk.input.checked = !aktifBaru;
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error", { force: true });
        }
      });

      if (!syarat.aktif) return;

      // ---------- Muat data bagian 2-4 ----------
      let services, acuan, targetSaatIni = 3, cfg, attSettings;
      const cAcuan = opts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")
        ? _ambilDariCache("uang_harian_acuan", MugenState.getUser().id) : null;
      const cTarget = opts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")
        ? _ambilDariCache("uang_harian_target", MugenState.getUser().id) : null;
      const cDin = opts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")
        ? _ambilDariCache("uang_harian_dinamis", MugenState.getUser().id) : null;
      try {
        if (cAcuan) { [services, acuan] = cAcuan; } else {
          [services, acuan] = await Promise.all([
            MugenApi.get("/api/pengaturan/service"), MugenApi.get("/api/pengaturan/uang-harian-acuan")]);
          _simpanKeCache("uang_harian_acuan", MugenState.getUser().id, [services, acuan]);
        }
        if (cTarget) { targetSaatIni = cTarget.target; } else {
          const t = await MugenApi.get("/api/pengaturan/uang-harian-target");
          targetSaatIni = t.target;
          _simpanKeCache("uang_harian_target", MugenState.getUser().id, t);
        }
        if (cDin) { [cfg, attSettings] = cDin; } else {
          [cfg, attSettings] = await Promise.all([
            MugenApi.get("/api/uang-harian-dinamis/config"), MugenApi.get("/api/attendance/settings")]);
          _simpanKeCache("uang_harian_dinamis", MugenState.getUser().id, [cfg, attSettings]);
        }
        MugenState.tandaiHalamanBersih("pengaturan");
      } catch (e) {
        wadah.appendChild(MugenUI.el("div", { class: "card" }, MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message)));
        return;
      }

      // ---------- 2. Syarat Berdasarkan Service ----------
      const idAktif = new Set(acuan.service_ids || []);
      const checkboxes = {};
      const listBox = MugenUI.el("div", { class: "bs3-daftar" });
      for (const sv of services) {
        const cb = MugenUI.el("input", { type: "checkbox" });
        cb.checked = idAktif.has(sv.id);
        checkboxes[sv.id] = cb;
        listBox.appendChild(MugenUI.el("label", { class: "bs3-service" }, [cb, sv.nama + (sv.aktif ? "" : " (nonaktif)")]));
      }
      const inTarget = MugenUI.el("input", { type: "number", min: "1", placeholder: "—", value: MugenUI.nilaiTampilAngka(targetSaatIni) });
      const kartuService = MugenUI.el("div", { class: "card ud-kartu" }, [
        MugenUI.el("div", { class: "ud-judul" }, [nomor(2), MugenUI.el("div", {}, [
          MugenUI.el("h3", {}, "Syarat Berdasarkan Service"),
          MugenUI.el("div", { class: "subtitle" }, "Atur layanan acuan dan target minimal service harian."),
        ])]),
        MugenUI.el("div", { class: "ud-dua-kolom" }, [
          MugenUI.el("div", {}, [
            MugenUI.el("h4", { class: "ud-sub" }, "Acuan Service"),
            MugenUI.el("div", { class: "ud-sub-ket" }, "Pilih layanan yang dihitung."),
            listBox,
          ]),
          MugenUI.el("span", { class: "tp-sekat" }),
          MugenUI.el("div", {}, [
            MugenUI.el("h4", { class: "ud-sub" }, "Target Jumlah Service Harian"),
            MugenUI.el("div", { class: "ud-sub-ket" }, "Minimal jumlah service acuan yang harus dicapai per hari."),
            MugenUI.el("div", { class: "kp-input" }, [inTarget, MugenUI.el("span", { class: "kp-satuan ud-satuan" }, "service / hari")]),
            info("Berlaku jika Uang Harian Dinamis belum diaktifkan. Jika dinamis aktif, target ini tidak dipakai sebagai perhitungan utama (daftar Acuan Service tetap dipakai oleh Service Rule)."),
          ]),
        ]),
      ]);

      // ---------- 3. Uang Harian Dinamis Berdasarkan Absensi ----------
      const skDin = saklar(cfg.aktif);
      const pilDin = MugenUI.el("span", { class: "tp-pil" }, "Aktif");
      const segarkanPilDin = () => {
        pilDin.textContent = skDin.input.checked ? "Aktif" : "Nonaktif";
        pilDin.classList.toggle("tp-pil--mati", !skDin.input.checked);
      };
      const nilaiTerbaca = (v, satuan) => MugenUI.el("div", { class: "ud-baca" }, `${v ?? 0} ${satuan}`);
      const persen = (nilai) => {
        const input = MugenUI.el("input", { type: "number", min: "0", max: "100", placeholder: "—", value: MugenUI.nilaiTampilAngka(nilai) });
        return { input, kotak: MugenUI.el("div", { class: "kp-input ud-persen" }, [input, MugenUI.el("span", { class: "kp-satuan" }, "%")]) };
      };
      const baris = (ikon, nama, prefix, toleransi, limit, potongan) => {
        const skT = saklar(cfg[`${prefix}_gunakan_toleransi`]);
        const skL = saklar(cfg[`${prefix}_gunakan_limit`]);
        const pot = persen(potongan);
        const el = MugenUI.el("div", { class: "ud-jenis" }, [
          MugenUI.el("div", { class: "ud-jenis-nama" }, [MugenUI.el("span", { class: "ud-jenis-ikon", html: ikon }), nama]),
          MugenUI.el("div", { class: "ud-jenis-kol" }, [
            lbl("Toleransi Harian"), nilaiTerbaca(toleransi, "menit"),
            MugenUI.el("label", { class: "ud-pakai" }, [skT.label, "Gunakan"]),
          ]),
          MugenUI.el("div", { class: "ud-jenis-kol" }, [
            lbl("Limit Bulanan"), nilaiTerbaca(limit, "menit/bulan"),
            MugenUI.el("label", { class: "ud-pakai" }, [skL.label, "Gunakan"]),
          ]),
          MugenUI.el("div", { class: "ud-jenis-kol" }, [lbl("Potongan"), pot.kotak]),
        ]);
        return { el, skT, skL, pot };
      };
      const jenisTerlambat = baris(MugenIcons.clock, "Keterlambatan", "keterlambatan",
        attSettings.toleransi_menit, attSettings.batas_menit_terlambat, cfg.keterlambatan_potongan_persen);
      const jenisPulang = baris(MugenIcons.logout, "Pulang Lebih Awal", "pulang_awal",
        attSettings.toleransi_pulang_awal_menit ?? 0, attSettings.batas_menit_pulang_awal, cfg.pulang_awal_potongan_persen);
      const isiDinamis = MugenUI.el("div", {}, [
        jenisTerlambat.el, jenisPulang.el,
        MugenUI.el("div", { class: "ud-sub-ket", style: "margin-top:10px;" },
          "Nilai Toleransi dan Limit diatur di menu Absensi > Pengaturan Absensi (satu sumber) dan hanya ditampilkan di sini. Di sini Anda memilih apakah dipakai (Gunakan) dan besar potongannya."),
      ]);
      const kartuDinamis = MugenUI.el("div", { class: "card ud-kartu" }, [
        MugenUI.el("div", { class: "ud-baris-atas" }, [
          MugenUI.el("div", { class: "ud-judul" }, [
            MugenUI.el("span", { class: "ud-judul-ikon", html: MugenIcons.calendar }),
            MugenUI.el("div", {}, [
              MugenUI.el("h3", {}, "Uang Harian Dinamis Berdasarkan Absensi"),
              MugenUI.el("div", { class: "subtitle" }, "Hitung uang harian berdasarkan data absensi (keterlambatan & pulang lebih awal)."),
            ]),
          ]),
          MugenUI.el("div", { class: "ud-saklar-ringkas" }, [skDin.label, pilDin]),
        ]),
        isiDinamis,
      ]);

      // ---------- 4. Aturan Tambahan ----------
      let kombinasi = cfg.kombinasi_metode || "OR";
      let modeService = cfg.service_rule_mode || "TIDAK_DIGUNAKAN";
      const kartuRadio = (nama, nilaiTerpilih, pilihan, onUbah) => {
        const wrap = MugenUI.el("div", { class: "ud-radio-grup" });
        const refresh = () => wrap.querySelectorAll(".ud-radio").forEach((r) => r.classList.toggle("ud-radio--aktif", r.dataset.nilai === nilaiTerpilih()));
        for (const [nilai, judul, ket] of pilihan) {
          const r = MugenUI.el("label", { class: "ud-radio", "data-nilai": nilai }, [
            MugenUI.el("input", { type: "radio", name: nama, value: nilai }),
            MugenUI.el("span", { class: "ud-radio-titik" }),
            MugenUI.el("span", { class: "ud-radio-teks" }, [MugenUI.el("b", {}, judul), ` — ${ket}`]),
          ]);
          r.querySelector("input").checked = nilai === nilaiTerpilih();
          r.querySelector("input").addEventListener("change", () => { onUbah(nilai); refresh(); });
          wrap.appendChild(r);
        }
        refresh();
        return wrap;
      };
      const inServiceMinimal = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: MugenUI.nilaiTampilAngka(cfg.service_rule_minimal) });
      const potService = persen(cfg.service_rule_potongan_persen);
      const kartuAturan = MugenUI.el("div", { class: "card ud-kartu" }, [
        MugenUI.el("div", { class: "ud-judul" }, [nomor(4), MugenUI.el("div", {}, [
          MugenUI.el("h3", {}, "Aturan Tambahan"),
          MugenUI.el("div", { class: "subtitle" }, "Atur kombinasi toleransi & limit, serta aturan service pada sistem dinamis."),
        ])]),
        MugenUI.el("div", { class: "ud-aturan-grid" }, [
          MugenUI.el("div", {}, [
            MugenUI.el("h4", { class: "ud-sub" }, "Kombinasi Toleransi & Limit"),
            MugenUI.el("div", { class: "ud-sub-ket" }, "Menentukan bagaimana toleransi harian dan limit bulanan digunakan dalam pemotongan uang harian."),
            kartuRadio("ud-kombinasi", () => kombinasi, [
              ["OR", "OR", "Salah satu dilanggar sudah memicu potongan"],
              ["AND", "AND", "Keduanya harus dilanggar bersamaan"],
            ], (v) => { kombinasi = v; }),
          ]),
          MugenUI.el("div", {}, [
            MugenUI.el("h4", { class: "ud-sub" }, "Service Rule (pada sistem dinamis)"),
            MugenUI.el("div", { class: "ud-sub-ket" }, "Atur peran service dalam perhitungan uang harian (memakai daftar Acuan Service)."),
            kartuRadio("ud-service", () => modeService, [
              ["TIDAK_DIGUNAKAN", "Tidak Digunakan", "Service tidak memengaruhi uang harian"],
              ["SYARAT", "Sebagai Syarat", "Jika minimal service tidak tercapai, uang harian Rp0"],
              ["POTONGAN", "Sebagai Potongan", "Jika minimal service tidak tercapai, berlaku potongan"],
            ], (v) => { modeService = v; }),
          ]),
          MugenUI.el("div", { class: "ud-service-angka" }, [
            MugenUI.el("div", { class: "pa-kolom" }, [lbl("Minimal Service / Hari"),
              MugenUI.el("div", { class: "kp-input" }, [inServiceMinimal, MugenUI.el("span", { class: "kp-satuan ud-satuan" }, "service")])]),
            MugenUI.el("div", { class: "pa-kolom" }, [lbl("Persentase Potongan"), potService.kotak]),
          ]),
        ]),
      ]);

      // Redupkan bagian dinamis/aturan saat saklar Dinamis mati (tetap bisa diedit).
      const redupkan = () => {
        isiDinamis.classList.toggle("ud-redup", !skDin.input.checked);
        kartuAturan.classList.toggle("ud-redup", !skDin.input.checked);
        segarkanPilDin();
      };
      skDin.input.addEventListener("change", redupkan);
      redupkan();

      const baris12 = MugenUI.el("div", { class: "ud-baris-2" }, [kartuService, kartuDinamis]);
      wadah.appendChild(baris12);
      wadah.appendChild(kartuAturan);

      // ---------- Catatan Penting + Simpan ----------
      const errorBox = MugenUI.el("div", { class: "login-error" });
      const btnSimpan = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan ud-btn-simpan" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), "Simpan Pengaturan"]);
      wadah.appendChild(MugenUI.el("div", { class: "ud-bawah" }, [
        MugenUI.el("div", { class: "bs-info pa-info ud-catatan" }, [
          MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
          MugenUI.el("div", {}, [
            MugenUI.el("b", {}, "Catatan Penting"),
            MugenUI.el("ul", {}, [
              MugenUI.el("li", {}, "Potongan keterlambatan dan pulang lebih awal tidak dijumlahkan; sistem mengambil potongan terbesar."),
              MugenUI.el("li", {}, "Potongan Service Rule dan potongan absensi juga menggunakan persentase terbesar."),
              MugenUI.el("li", {}, "Jika memakai mode \"Sebagai Syarat\" dan target tidak tercapai, uang harian menjadi Rp0."),
              MugenUI.el("li", {}, "Jika dinamis aktif, absensi harus lengkap (check in & check out). Jika tidak lengkap, uang harian Rp0 (kecuali ada koreksi yang disetujui)."),
            ]),
          ]),
        ]),
        MugenUI.el("div", { class: "ud-simpan-kol" }, [errorBox, btnSimpan]),
      ]));

      btnSimpan.addEventListener("click", async () => {
        errorBox.textContent = "";
        const target = MugenUI.bacaAngkaWajib(inTarget);
        if (target === null || target <= 0) { errorBox.textContent = "Target harus lebih dari 0."; return; }
        // PERMINTAAN Owner ("nilai kosong tidak otomatis dianggap 0"):
        // tolak submit kalau salah satu field persen/minimal dikosongkan,
        // bukan diam-diam terkirim sebagai 0.
        const ketPotongan = MugenUI.bacaAngkaWajib(jenisTerlambat.pot.input);
        const paPotongan = MugenUI.bacaAngkaWajib(jenisPulang.pot.input);
        const serviceMinimal = MugenUI.bacaAngkaWajib(inServiceMinimal);
        const servicePotongan = MugenUI.bacaAngkaWajib(potService.input);
        if (ketPotongan === null || paPotongan === null || serviceMinimal === null || servicePotongan === null) {
          errorBox.textContent = "Semua field persen/minimal wajib diisi.";
          return;
        }
        const service_ids = Object.entries(checkboxes).filter(([, cb]) => cb.checked).map(([id]) => Number(id));
        const payloadDinamis = {
          aktif: skDin.input.checked,
          keterlambatan_gunakan_toleransi: jenisTerlambat.skT.input.checked,
          keterlambatan_gunakan_limit: jenisTerlambat.skL.input.checked,
          keterlambatan_potongan_persen: ketPotongan,
          pulang_awal_gunakan_toleransi: jenisPulang.skT.input.checked,
          pulang_awal_gunakan_limit: jenisPulang.skL.input.checked,
          pulang_awal_potongan_persen: paPotongan,
          kombinasi_metode: kombinasi,
          service_rule_mode: modeService,
          service_rule_minimal: serviceMinimal,
          service_rule_potongan_persen: servicePotongan,
        };
        let bagian = "";
        try {
          await MugenUI.withButtonLoading(btnSimpan, async () => {
            bagian = "Acuan Service";
            await MugenApi.put("/api/pengaturan/uang-harian-acuan", { service_ids });
            bagian = "Target Jumlah Service Harian";
            await MugenApi.put("/api/pengaturan/uang-harian-target", { target });
            bagian = "Uang Harian Dinamis";
            await MugenApi.put("/api/uang-harian-dinamis/config", payloadDinamis);
          });
          MugenUI.toast("Pengaturan Uang Harian disimpan.", "success", { force: true });
        } catch (e) {
          errorBox.textContent = `Gagal menyimpan ${bagian}: ${e.detail && e.detail.detail ? e.detail.detail : e.message}`;
        }
      });
    }

    // ================= TAB: BARBER =================
    // RESTYLE (PERMINTAAN Owner, tampilan): header halaman, kartu formulir
    // "Tambah / Edit Karyawan" (foto, nama, jabatan, uang harian / gaji per
    // hari, jam kerja Kru, WhatsApp + kotak Ketentuan) dan kartu "Daftar
    // Karyawan" berbentuk baris (cari, filter jabatan, saklar Status, Status
    // Booking, Urutan, menu aksi). Endpoint & aturan TIDAK berubah.
    async function renderBarber(opts = {}) {
      const wadah = MugenUI.el("div", { class: "kw-wadah" });
      body.appendChild(wadah);
      wadah.appendChild(MugenUI.el("div", { class: "br-kepala" }, [
        MugenUI.el("span", { class: "br-kepala-ikon", html: MugenIcons.karyawan }),
        MugenUI.el("div", {}, [
          MugenUI.el("h2", {}, "Karyawan"),
          MugenUI.el("div", { class: "subtitle" }, "Kelola data karyawan, jabatan, urutan, dan kompensasi."),
        ]),
      ]));
      const formCard = MugenUI.el("div", { class: "card kw-kartu" });
      const listCard = MugenUI.el("div", { class: "card kw-kartu" });
      wadah.appendChild(formCard);
      wadah.appendChild(listCard);

      const LABEL_JABATAN = { barber: "Barber", kasir: "Kasir", ob: "OB", kru: "Kru" };
      const IKON_JABATAN = { barber: MugenIcons.gunting, kasir: MugenIcons.pos, ob: MugenIcons.pekerjaan, kru: MugenIcons.pekerjaan };
      const JABATAN_TETAP = ["barber", "kasir", "ob", "kru"]; // pilihan dropdown baku -- role Non-Barber
      // lain (custom, ditulis Owner sendiri) dipilih lewat opsi "Lainnya" di
      // bawah, TIDAK mengubah/menghapus 3 pilihan Non-Barber baku ini.
      const urlFoto = (r) => MUGEN_API_BASE + `/api/public/booking/barber-foto/${r.id}` + `?v=${r.foto_filename}&tenant=${MugenState.getTenantSlug()}`;
      const lbl = (t, wajib = false) => MugenUI.el("label", { class: "bm-label" }, [t, ...(wajib ? [MugenUI.el("span", { class: "bm-wajib" }, " *")] : [])]);
      const kolom = (label, isi, ekstra = "") => MugenUI.el("div", { class: "pa-kolom " + ekstra }, [label, isi]);

      let editingId = null;
      let fotoPending = null; // File yang dipilih lewat "Ganti Foto", diunggah setelah Simpan
      let rowsSemua = [];

      // ---------- Formulir ----------
      const formTitle = MugenUI.el("h3", {}, "Tambah / Edit Karyawan");
      const inputNama = MugenUI.el("input", { type: "text", placeholder: "Masukkan nama karyawan" });
      const selJabatan = MugenUI.el("select", {}, [
        MugenUI.el("option", { value: "barber" }, "Barber"),
        MugenUI.el("option", { value: "kasir" }, "Kasir"),
        MugenUI.el("option", { value: "ob" }, "OB"),
        MugenUI.el("option", { value: "kru" }, "Kru"),
        MugenUI.el("option", { value: "__lainnya__" }, "Lainnya (Role Kustom)"),
      ]);
      // Role Non-Barber kustom (mis. "Security", "Barista") -- HANYA muncul
      // saat "Lainnya" dipilih di atas, teksnya sendiri yang dikirim sebagai
      // jabatan (bukan "__lainnya__", itu murni penanda internal form ini).
      const inputJabatanKustom = MugenUI.el("input", { type: "text", placeholder: "Tulis nama role, mis. Security" });
      const wrapJabatanKustom = kolom(lbl("Nama Role"), inputJabatanKustom);
      wrapJabatanKustom.style.display = "none";
      // REVISI: Uang Harian sekarang per-barber -- HANYA relevan jabatan
      // Barber. Karyawan Non-Barber (Kasir/OB/Kru): pakai Gaji per Hari
      // (dikalikan Jumlah Hari Masuk saat Generate Slip Gaji). Field yang
      // tidak berlaku ditampilkan abu-abu & dinonaktifkan (tidak pernah
      // keduanya aktif bersamaan).
      const inputUangHarian = MugenUI.el("input", { type: "number", min: "0", placeholder: "0" });
      const inputGajiPerHari = MugenUI.el("input", { type: "number", min: "0", placeholder: "0" });
      // FITUR Reminder Absensi via WhatsApp: nomor WhatsApp PRIBADI karyawan
      // (beda dari nomor WhatsApp TOKO di menu WhatsApp) -- opsional.
      const inputNomorWhatsapp = MugenUI.el("input", { type: "text", placeholder: "Contoh: 0812-3456-7890" });
      // FITUR Kru (OB): jam kerja PER-INDIVIDU -- HANYA aktif untuk jabatan
      // 'kru' SAAT EDIT (karyawan baru belum punya barber_id): simpan dulu,
      // atur jam kerja lewat Edit sesudahnya.
      const inputJamMulai = MugenUI.el("input", { type: "time" });
      const inputJamSelesai = MugenUI.el("input", { type: "time" });
      const inputFoto = MugenUI.el("input", { type: "file", accept: "image/jpeg,image/png,image/webp", style: "display:none;" });
      const avatarGambar = MugenUI.el("img", { class: "kw-avatar-img", alt: "Foto", style: "display:none;" });
      const avatarIkon = MugenUI.el("span", { class: "kw-avatar-ikon", html: MugenIcons.user });
      const btnFoto = MugenUI.el("button", { type: "button", class: "br-btn-garis" }, "Ganti Foto");
      btnFoto.addEventListener("click", () => inputFoto.click());
      inputFoto.addEventListener("change", () => {
        fotoPending = inputFoto.files && inputFoto.files[0] ? inputFoto.files[0] : null;
        if (fotoPending) {
          avatarGambar.src = URL.createObjectURL(fotoPending);
          avatarGambar.style.display = "";
          avatarIkon.style.display = "none";
        }
      });
      const hintJam = MugenUI.el("div", { class: "kw-hint" }, "");

      const btnSubmit = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan kw-btn-simpan" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), MugenUI.el("span", {}, "Simpan")]);
      const btnBatal = MugenUI.el("button", { type: "button", class: "br-btn-abu kw-btn-batal" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.close }), "Batal"]);
      const formError = MugenUI.el("div", { class: "login-error" });

      const kotakKetentuan = MugenUI.el("div", { class: "bs-info pa-info kw-ketentuan" }, [
        MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
        MugenUI.el("div", {}, [
          MugenUI.el("b", {}, "Ketentuan:"),
          MugenUI.el("ul", {}, [
            MugenUI.el("li", {}, [MugenUI.el("b", {}, "Uang Harian"), " hanya untuk jabatan Barber."]),
            MugenUI.el("li", {}, [MugenUI.el("b", {}, "Gaji per Hari"), " untuk Kasir, OB, Kru, atau jabatan lainnya."]),
            MugenUI.el("li", {}, [MugenUI.el("b", {}, "Jam Kerja"), " hanya untuk jabatan Kru (dapat diatur setelah disimpan)."]),
            MugenUI.el("li", {}, [MugenUI.el("b", {}, "Nomor WhatsApp"), " bersifat opsional (nomor pribadi karyawan)."]),
          ]),
        ]),
      ]);

      formCard.appendChild(MugenUI.el("div", { class: "kw-form-judul" }, [
        MugenUI.el("span", { class: "lk-ikon", html: MugenIcons.user }),
        MugenUI.el("div", {}, [formTitle, MugenUI.el("div", { class: "subtitle" }, "Kelola data karyawan, jabatan, dan kompensasi.")]),
      ]));
      formCard.appendChild(MugenUI.el("div", { class: "kw-form" }, [
        MugenUI.el("div", { class: "kw-foto" }, [
          MugenUI.el("div", { class: "kw-avatar" }, [avatarGambar, avatarIkon]),
          btnFoto, inputFoto,
          MugenUI.el("div", { class: "kw-hint", style: "text-align:center;" }, "Disarankan 1448 × 1086 px (rasio 4:3) -- tampil penuh di halaman booking."),
        ]),
        MugenUI.el("div", { class: "kw-isian" }, [
          kolom(lbl("Nama Karyawan", true), inputNama),
          kolom(lbl("Jabatan", true), MugenUI.selectIcon(MugenIcons.karyawan, selJabatan)),
          wrapJabatanKustom,
          kolom(lbl("Uang Harian (Barber)"), MugenUI.el("div", { class: "kw-rp" }, [MugenUI.el("span", {}, "Rp"), inputUangHarian])),
          kolom(lbl("Gaji per Hari (Non-Barber)"), MugenUI.el("div", { class: "kw-rp" }, [MugenUI.el("span", {}, "Rp"), inputGajiPerHari])),
          kolom(lbl("Jam Kerja (Kru)"), MugenUI.el("div", { class: "kw-jam" }, [
            MugenUI.selectIcon(MugenIcons.clock, inputJamMulai), MugenUI.el("span", {}, "—"), MugenUI.selectIcon(MugenIcons.clock, inputJamSelesai)]), "kw-kolom-jam"),
          kolom(lbl("Nomor WhatsApp (Opsional)"), MugenUI.selectIcon(MugenIcons.whatsapp, inputNomorWhatsapp)),
          hintJam,
        ]),
        MugenUI.el("span", { class: "tp-sekat" }),
        MugenUI.el("div", { class: "kw-samping" }, [kotakKetentuan, MugenUI.el("div", { class: "kw-tombol" }, [btnBatal, btnSubmit])]),
      ]));
      formCard.appendChild(formError);

      function terapkanTampilanJabatan() {
        const barber = selJabatan.value === "barber";
        const kru = selJabatan.value === "kru";
        inputUangHarian.disabled = !barber;
        inputGajiPerHari.disabled = barber;
        inputUangHarian.closest(".pa-kolom").classList.toggle("kw-mati", !barber);
        inputGajiPerHari.closest(".pa-kolom").classList.toggle("kw-mati", barber);
        wrapJabatanKustom.style.display = selJabatan.value === "__lainnya__" ? "" : "none";
        const jamAktif = kru && !!editingId;
        inputJamMulai.disabled = !jamAktif;
        inputJamSelesai.disabled = !jamAktif;
        inputJamMulai.closest(".pa-kolom").classList.toggle("kw-mati", !jamAktif);
        hintJam.textContent = !kru ? "" : (editingId ? "" : "Simpan dulu karyawan ini, lalu atur jam kerja lewat tombol Edit.");
      }
      selJabatan.addEventListener("change", terapkanTampilanJabatan);

      function setAvatar(r) {
        fotoPending = null;
        inputFoto.value = "";
        if (r && r.foto_filename) {
          avatarGambar.src = urlFoto(r);
          avatarGambar.style.display = "";
          avatarIkon.style.display = "none";
        } else {
          avatarGambar.removeAttribute("src");
          avatarGambar.style.display = "none";
          avatarIkon.style.display = "";
        }
      }

      function resetForm() {
        editingId = null;
        formTitle.textContent = "Tambah / Edit Karyawan";
        btnSubmit.lastChild.textContent = "Simpan";
        inputNama.value = "";
        selJabatan.value = "barber";
        inputJabatanKustom.value = "";
        inputUangHarian.value = "";
        inputGajiPerHari.value = "";
        inputJamMulai.value = "";
        inputJamSelesai.value = "";
        inputNomorWhatsapp.value = "";
        setAvatar(null);
        terapkanTampilanJabatan();
        formError.textContent = "";
      }
      terapkanTampilanJabatan();
      btnBatal.addEventListener("click", resetForm);

      btnSubmit.addEventListener("click", async () => {
        formError.textContent = "";
        if (!inputNama.value.trim()) { formError.textContent = "Nama karyawan tidak boleh kosong."; return; }
        let jabatanDikirim = selJabatan.value;
        if (jabatanDikirim === "__lainnya__") {
          jabatanDikirim = inputJabatanKustom.value.trim();
          if (!jabatanDikirim) { formError.textContent = "Nama role kustom tidak boleh kosong."; return; }
        }
        // PERMINTAAN Owner ("nilai kosong tidak otomatis dianggap 0"):
        // hanya field yang SEDANG AKTIF (sesuai Jabatan) yang wajib diisi
        // -- field yang dinonaktifkan dibiarkan 0 apa adanya (backend tetap
        // menerima keduanya SELALU terkirim bersamaan).
        const barberMode = selJabatan.value === "barber";
        const uangHarianMentah = MugenUI.bacaAngkaWajib(inputUangHarian);
        if (barberMode && (uangHarianMentah === null || uangHarianMentah < 0)) { formError.textContent = "Uang harian wajib diisi dan tidak boleh negatif."; return; }
        const gajiPerHariMentah = MugenUI.bacaAngkaWajib(inputGajiPerHari);
        if (!barberMode && (gajiPerHariMentah === null || gajiPerHariMentah < 0)) { formError.textContent = "Gaji per hari wajib diisi dan tidak boleh negatif."; return; }
        const uangHarian = uangHarianMentah ?? 0;
        const gajiPerHari = gajiPerHariMentah ?? 0;
        try {
          // REVISI UI/UX: field is_rafiq SENGAJA tidak dikirim lagi dari form
          // ini -- backend tetap menyimpan nilai is_rafiq yang sudah ada.
          const body2 = {
            nama: inputNama.value.trim(), uang_harian: uangHarian,
            jabatan: jabatanDikirim, gaji_per_hari: gajiPerHari,
            nomor_whatsapp: inputNomorWhatsapp.value.trim(),
          };
          // FITUR Kru (OB): jam kerja HANYA dikirim saat Edit jabatan 'kru'
          // -- kosongkan KEDUA field = lepas jadwal (hapus_jadwal_kerja).
          if (editingId && jabatanDikirim === "kru") {
            if (!inputJamMulai.value && !inputJamSelesai.value) {
              body2.hapus_jadwal_kerja = true;
            } else {
              body2.jam_kerja_mulai = inputJamMulai.value;
              body2.jam_kerja_selesai = inputJamSelesai.value;
            }
          }
          await MugenUI.withButtonLoading(btnSubmit, async () => {
            let idSimpan = editingId;
            if (editingId) {
              await MugenApi.put(`/api/pengaturan/barber/${editingId}`, body2);
              MugenUI.toast("Karyawan diperbarui.", "success");
            } else {
              const baru = await MugenApi.post("/api/pengaturan/barber", body2);
              idSimpan = baru.id;
              MugenUI.toast("Karyawan ditambahkan.", "success");
            }
            if (fotoPending && idSimpan) {
              try {
                await MugenApi.uploadFile(`/api/booking/barber/${idSimpan}/foto`, fotoPending);
              } catch (e) {
                MugenUI.toast("Data tersimpan, tetapi foto gagal diunggah: " + (e.detail && e.detail.detail ? e.detail.detail : e.message), "error");
              }
            }
          });
          resetForm();
          loadList();
        } catch (e) {
          formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });

      // ---------- Daftar ----------
      const cari = MugenUI.el("input", { type: "text", placeholder: "Cari nama karyawan..." });
      const selFilter = MugenUI.el("select", {}, [MugenUI.el("option", { value: "" }, "Semua Jabatan")]);
      for (const j of JABATAN_TETAP) selFilter.appendChild(MugenUI.el("option", { value: j }, LABEL_JABATAN[j]));
      const listBody = MugenUI.el("div", { class: "kw-daftar" });
      listCard.appendChild(MugenUI.el("div", { class: "kw-daftar-kepala" }, [
        MugenUI.el("div", { class: "kw-form-judul" }, [
          MugenUI.el("span", { class: "lk-ikon", html: MugenIcons.karyawan }),
          MugenUI.el("div", {}, [MugenUI.el("h3", {}, "Daftar Karyawan"), MugenUI.el("div", { class: "subtitle" }, "Kelola, ubah, urutkan, dan atur status karyawan.")]),
        ]),
        MugenUI.el("div", { class: "kw-saring" }, [
          MugenUI.el("div", { class: "kr-cari" }, [MugenUI.el("span", { html: MugenIcons.search }), cari]),
          MugenUI.selectIcon(MugenIcons.filter, selFilter),
        ]),
      ]));
      listCard.appendChild(listBody);

      const gantiAktif = async (r, aktifBaru, saklarInput) => {
        try {
          await MugenApi.put(`/api/pengaturan/barber/${r.id}`, { aktif: aktifBaru });
          MugenUI.toast(aktifBaru ? "Karyawan diaktifkan." : "Karyawan dinonaktifkan.", "success");
          loadList();
        } catch (e) {
          saklarInput.checked = !aktifBaru;
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      };

      function barisKaryawan(r, rows) {
        const idxInList = rows.findIndex((x) => x.id === r.id);
        const jabatan = r.jabatan || "barber";
        const inFotoBaris = MugenUI.el("input", { type: "file", accept: "image/jpeg,image/png,image/webp", style: "display:none;" });
        inFotoBaris.addEventListener("change", async () => {
          if (!inFotoBaris.files || !inFotoBaris.files[0]) return;
          try {
            await MugenApi.uploadFile(`/api/booking/barber/${r.id}/foto`, inFotoBaris.files[0]);
            MugenUI.toast("Foto barber disimpan.", "success");
            loadList();
          } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
        });
        const avatar = r.foto_filename
          ? MugenUI.el("img", { src: urlFoto(r), class: "kw-baris-foto", alt: r.nama })
          : MugenUI.el("span", { class: "kw-baris-huruf" }, r.nama.charAt(0).toUpperCase());

        // Status Booking hanya relevan untuk jabatan Barber (Kasir/OB/Kru tidak
        // tampil di halaman booking publik).
        let statusBooking = MugenUI.el("span", { class: "kw-strip" }, "-");
        if (r.aktif && jabatan === "barber") {
          const sel = MugenUI.el("select", {}, [
            MugenUI.el("option", { value: "aktif" }, "Aktif"),
            MugenUI.el("option", { value: "cuti" }, "On Vacation"),
          ]);
          sel.value = r.status_booking || "aktif";
          sel.className = "kw-status-booking" + (sel.value === "cuti" ? " kw-status-booking--cuti" : "");
          sel.addEventListener("change", async () => {
            sel.disabled = true;
            try {
              await MugenApi.put(`/api/booking/barber/${r.id}/status`, { status_booking: sel.value });
              MugenUI.toast("Status booking diperbarui.", "success");
              loadList();
            } catch (e) {
              MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
              sel.value = r.status_booking || "aktif";
              sel.disabled = false;
            }
          });
          statusBooking = sel;
        }

        const saklarInput = MugenUI.el("input", { type: "checkbox" });
        saklarInput.checked = !!r.aktif;
        saklarInput.addEventListener("change", () => gantiAktif(r, saklarInput.checked, saklarInput));
        const saklarLabel = MugenUI.el("label", { class: "theme-switch" }, [
          saklarInput, MugenUI.el("span", { class: "theme-switch-track" }), MugenUI.el("span", { class: "theme-switch-thumb" })]);

        const items = [];
        items.push({
          label: "Edit", onClick: () => {
            editingId = r.id;
            formTitle.textContent = `Edit Karyawan #${r.id}`;
            btnSubmit.lastChild.textContent = "Simpan Perubahan";
            inputNama.value = r.nama;
            if (JABATAN_TETAP.includes(jabatan)) {
              selJabatan.value = jabatan;
              inputJabatanKustom.value = "";
            } else {
              selJabatan.value = "__lainnya__";
              inputJabatanKustom.value = jabatan;
            }
            inputUangHarian.value = MugenUI.nilaiTampilAngka(r.uang_harian);
            inputGajiPerHari.value = MugenUI.nilaiTampilAngka(r.gaji_per_hari);
            inputJamMulai.value = r.jam_kerja_mulai || "";
            inputJamSelesai.value = r.jam_kerja_selesai || "";
            inputNomorWhatsapp.value = r.nomor_whatsapp || "";
            setAvatar(r);
            terapkanTampilanJabatan();
            formError.textContent = "";
            formCard.scrollIntoView({ behavior: "smooth" });
          },
        });
        items.push({ label: "Ganti Foto", onClick: () => inFotoBaris.click() });
        if (idxInList > 0) {
          items.push({
            label: "Naikkan Urutan", onClick: async () => {
              const other = rows[idxInList - 1];
              try {
                await MugenApi.put(`/api/booking/barber/${r.id}/urutan`, { urutan: other.urutan || 0 });
                await MugenApi.put(`/api/booking/barber/${other.id}/urutan`, { urutan: r.urutan || 0 });
                loadList();
              } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
            },
          });
        }
        if (idxInList < rows.length - 1) {
          items.push({
            label: "Turunkan Urutan", onClick: async () => {
              const other = rows[idxInList + 1];
              try {
                await MugenApi.put(`/api/booking/barber/${r.id}/urutan`, { urutan: other.urutan || 0 });
                await MugenApi.put(`/api/booking/barber/${other.id}/urutan`, { urutan: r.urutan || 0 });
                loadList();
              } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
            },
          });
        }
        items.push({
          label: "Hapus", danger: true, onClick: async () => {
            if (!(await MugenUI.confirmModal({ message: `Hapus karyawan "${r.nama}"? Hanya bisa dihapus kalau belum ada transaksi.`, danger: true }))) return;
            try {
              await MugenApi.del(`/api/pengaturan/barber/${r.id}`);
              MugenUI.toast("Karyawan dihapus.", "success");
              loadList();
            } catch (e) {
              MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
            }
          },
        });
        const btnAksi = MugenUI.el("button", { type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical });
        btnAksi.addEventListener("click", (e) => { e.stopPropagation(); MugenUI.bukaMenuAksi(btnAksi, items); });

        const nominal = jabatan === "barber" ? r.uang_harian : r.gaji_per_hari;
        const sel = (label, isi) => MugenUI.el("div", { class: "kw-sel" }, [MugenUI.el("div", { class: "kw-sel-label" }, label), isi]);
        const kids = [
          MugenUI.el("div", { class: "kw-orang" }, [avatar, MugenUI.el("div", { class: "kw-nama" }, r.nama)]),
          MugenUI.el("div", { class: "kw-kolom-pil" }, [
            MugenUI.el("span", { class: `kw-pil-jabatan kw-pil-jabatan--${jabatan === "barber" ? "barber" : "lain"}` }, [
              MugenUI.el("span", { class: "kw-pil-ikon", html: IKON_JABATAN[jabatan] || MugenIcons.karyawan }),
              LABEL_JABATAN[jabatan] || jabatan,
            ]),
          ]),
          sel(jabatan === "barber" ? "Uang Harian" : "Gaji per Hari", MugenUI.el("div", { class: "kw-nilai" }, MugenUI.formatRupiah(nominal))),
        ];
        if (jabatan === "kru" && r.jam_kerja_mulai) {
          kids.push(sel("Jam Kerja", MugenUI.el("div", { class: "kw-nilai kw-nilai--jam" }, [
            MugenUI.el("span", { html: MugenIcons.clock }), `${r.jam_kerja_mulai} – ${r.jam_kerja_selesai || ""}`])));
        }
        kids.push(
          sel("Status", MugenUI.el("div", { class: "kw-status" }, [
            MugenUI.el("span", { class: r.aktif ? "kw-status-aktif" : "kw-status-mati" }, r.aktif ? "Aktif" : "Nonaktif"), saklarLabel])),
          sel("Status Booking", statusBooking),
          sel("Urutan", MugenUI.el("span", { class: "kw-urutan" }, String(r.urutan ?? ""))),
          MugenUI.el("div", { class: "kw-menu" }, [btnAksi, inFotoBaris]),
        );
        return MugenUI.el("div", { class: "kw-baris" }, kids);
      }

      function tampilkanDaftar() {
        const q = cari.value.trim().toLowerCase();
        const saring = selFilter.value;
        const tampil = rowsSemua.filter((r) => (!q || r.nama.toLowerCase().includes(q))
          && (!saring || (r.jabatan || "barber") === saring));
        listBody.innerHTML = "";
        if (!tampil.length) {
          listBody.appendChild(MugenUI.emptyState(rowsSemua.length ? "Tidak ada karyawan yang cocok." : "Belum ada karyawan."));
          return;
        }
        for (const r of tampil) listBody.appendChild(barisKaryawan(r, rowsSemua));
      }
      cari.addEventListener("input", tampilkanDaftar);
      selFilter.addEventListener("change", tampilkanDaftar);

      async function loadList(loadOpts = {}) {
        if (loadOpts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")) {
          const cached = _ambilDariCache("barber", MugenState.getUser().id);
          if (cached) {
            rowsSemua = cached;
            tampilkanDaftar();
            return;
          }
        }
        // BUGFIX (posisi scroll berpindah ke atas setelah Simpan/Hapus/Ubah
        // Urutan karyawan): daftar LAMA tetap tampil sampai data baru siap
        // (lihat catatan di loadTiers() -- pola SAMA).
        if (!listBody.children.length) listBody.appendChild(MugenUI.skeleton("table", { cols: 6, rows: 4 }));
        try {
          const rows = await MugenApi.get("/api/pengaturan/barber");
          rows.sort((a, b) => (a.urutan || 0) - (b.urutan || 0) || a.nama.localeCompare(b.nama));
          _simpanKeCache("barber", MugenState.getUser().id, rows);
          MugenState.tandaiHalamanBersih("pengaturan");
          rowsSemua = rows;
          tampilkanDaftar();
        } catch (e) {
          listBody.innerHTML = "";
          listBody.appendChild(MugenUI.errorState(e.message));
        }
      }
      loadList(opts);
    }

    // ================= TAB: LAYANAN =================
    // REVISI Struktur Setting: "Potongan Modal Chemical" (select per-service)
    // dihapus dari sini -- digantikan "Harga Modal" (field `modal` yang sudah
    // ada, sekarang benar-benar dipakai hitung_komisi_service di backend,
    // lihat revisi_setting_migrasi.py/database.py). Ditambah kolom "Nilai
    // Komisi Barber" (READ-ONLY, dihitung (Harga - Harga Modal) x Persentase
    // Komisi) supaya Owner bisa langsung lihat komisi tiap layanan tanpa
    // hitung manual -- murni tampilan, tidak mengubah data apa pun.
    async function renderLayanan(opts = {}) {
      // RESTYLE (PERMINTAAN Owner, tampilan): dua kartu berdampingan --
      // "Tambah Layanan" (isian berikon + kotak Estimasi Komisi Barber
      // langsung) dan "Daftar Layanan" berbentuk baris (grip seret urutan,
      // saklar Status, menu aksi). Endpoint & aturan TIDAK berubah.
      const wadah = MugenUI.el("div", { class: "ly-grid" });
      const formCard = MugenUI.el("div", { class: "card ly-kartu" });
      const listCard = MugenUI.el("div", { class: "card ly-kartu" });
      wadah.appendChild(formCard);
      wadah.appendChild(listCard);
      body.appendChild(wadah);

      // FITUR BARU Komisi Per Layanan: tiap layanan punya komisi sendiri.
      //   persen  -> (Harga - Modal) x nilai%   |   nominal -> Rp tetap per layanan (modal tidak dikurangkan)
      const KOMISI_PERSEN_DEFAULT = 40;
      function hitungKomisi(harga, modal, tipe, nilai) {
        const n = Number(nilai);
        if (tipe === "nominal") return Math.max(0, Math.round(Number.isFinite(n) ? n : 0));
        const persen = Number.isFinite(n) && nilai !== "" && nilai !== null && nilai !== undefined ? n : KOMISI_PERSEN_DEFAULT;
        const dasar = Math.max(0, Number(harga || 0) - Number(modal || 0));
        return Math.round(dasar * (persen / 100));
      }

      // PERMINTAAN Owner (dropdown Durasi Layanan): durasi WAJIB kelipatan
      // Interval Slot tenant ini (Setting > Booking, lihat
      // pengaturan_service._validasi_durasi_kelipatan_interval()) -- ambil
      // interval aktif dulu supaya pilihan dropdown-nya mengikuti, default
      // 60 menit kalau gagal (tidak menghalangi CRUD layanan).
      let intervalSlot = 60;
      try {
        const bp = await MugenApi.get("/api/booking/pengaturan");
        intervalSlot = Number(bp.interval_menit) || 60;
      } catch (e) { /* default 60 menit */ }
      const DURASI_MAKS_MENIT = 240; // 4 jam

      function opsiDurasiList() {
        const list = [];
        for (let m = intervalSlot; m <= DURASI_MAKS_MENIT; m += intervalSlot) list.push(m);
        return list;
      }
      function labelDurasi(m) {
        if (m < 60) return `${m} menit`;
        const jam = m / 60;
        const jamStr = Number.isInteger(jam) ? String(jam) : jam.toFixed(1);
        return `${m} menit (${jamStr} jam)`;
      }
      // Dipakai saat render awal (resetForm) MAUPUN saat buka Edit -- layanan
      // LAMA yang durasinya sudah tidak kelipatan interval sekarang tetap
      // tampil apa adanya lewat opsi tambahan, TIDAK dipaksa berubah diam-diam.
      function setOpsiDurasi(select, nilaiTerpilih) {
        select.innerHTML = "";
        const standar = opsiDurasiList();
        for (const m of standar) {
          select.appendChild(MugenUI.el("option", { value: String(m) }, labelDurasi(m)));
        }
        if (nilaiTerpilih && !standar.includes(nilaiTerpilih)) {
          select.appendChild(MugenUI.el("option", { value: String(nilaiTerpilih) },
            `${nilaiTerpilih} menit (nilai lama)`));
        }
        select.value = String(nilaiTerpilih || intervalSlot);
      }

      const lbl = (t, wajib = true) => MugenUI.el("label", { class: "bm-label" }, [t, ...(wajib ? [MugenUI.el("span", { class: "bm-wajib" }, " *")] : [])]);
      const kolom = (label, isi, ekstra) => MugenUI.el("div", { class: "pa-kolom" }, [label, isi, ...(ekstra ? [ekstra] : [])]);
      const kepala = (ikon, judul, sub) => MugenUI.el("div", { class: "kw-form-judul" }, [
        MugenUI.el("span", { class: "lk-ikon", html: ikon }),
        MugenUI.el("div", {}, [judul, MugenUI.el("div", { class: "subtitle" }, sub)]),
      ]);

      let editingId = null;
      const formTitle = MugenUI.el("h3", {}, "Tambah Layanan");
      const inputNama = MugenUI.el("input", { type: "text", placeholder: "Contoh: Dry Cut" });
      const inputHarga = MugenUI.el("input", { type: "number", min: "0", placeholder: "0" });
      const inputModal = MugenUI.el("input", { type: "number", min: "0", placeholder: "0" });
      const inputDurasi = MugenUI.el("select", {});
      setOpsiDurasi(inputDurasi, intervalSlot);
      // Komisi Barber per layanan: dua pilihan (Persentase % / Nominal Rp) + satu isian angka.
      let komisiTipe = "persen";
      const btnTipePersen = MugenUI.el("button", { type: "button", class: "ly-segmen-btn aktif", "aria-pressed": "true" }, "Persentase (%)");
      const btnTipeNominal = MugenUI.el("button", { type: "button", class: "ly-segmen-btn", "aria-pressed": "false" }, "Nominal (Rp)");
      const inputKomisi = MugenUI.el("input", { type: "number", min: "0", step: "any", placeholder: "40", value: String(KOMISI_PERSEN_DEFAULT) });
      const komisiAwalan = MugenUI.el("span", { style: "display:none;" }, "Rp");
      const komisiAkhiran = MugenUI.el("span", {}, "%");
      const komisiPetunjuk = MugenUI.el("div", { class: "ly-petunjuk" });
      function setKomisiTipe(tipe) {
        komisiTipe = tipe === "nominal" ? "nominal" : "persen";
        const nominal = komisiTipe === "nominal";
        btnTipePersen.classList.toggle("aktif", !nominal);
        btnTipeNominal.classList.toggle("aktif", nominal);
        btnTipePersen.setAttribute("aria-pressed", String(!nominal));
        btnTipeNominal.setAttribute("aria-pressed", String(nominal));
        komisiAwalan.style.display = nominal ? "" : "none";
        komisiAkhiran.style.display = nominal ? "none" : "";
        inputKomisi.placeholder = nominal ? "0" : String(KOMISI_PERSEN_DEFAULT);
        komisiPetunjuk.innerHTML = "";
        komisiPetunjuk.appendChild(MugenUI.el("span", { html: MugenIcons.infoCircle }));
        komisiPetunjuk.appendChild(document.createTextNode(nominal
          ? "Komisi tetap (Rp) per layanan yang dikerjakan, tidak dikurangi Harga Modal. Tidak boleh melebihi (Harga − Modal)."
          : "Persentase dari (Harga − Harga Modal). Contoh: 40 berarti barber mendapat 40%."));
      }
      btnTipePersen.addEventListener("click", () => { setKomisiTipe("persen"); perbaruiEstimasi(); });
      btnTipeNominal.addEventListener("click", () => { setKomisiTipe("nominal"); perbaruiEstimasi(); });
      setKomisiTipe("persen");
      const btnSubmit = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan kw-btn-simpan" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), MugenUI.el("span", {}, "Simpan Layanan")]);
      const btnBatal = MugenUI.el("button", { type: "button", class: "br-btn-abu kw-btn-batal" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.close }), "Batal"]);
      const formError = MugenUI.el("div", { class: "login-error" });
      const rp = (input) => MugenUI.el("div", { class: "kw-rp" }, [MugenUI.el("span", {}, "Rp"), input]);

      // Estimasi Komisi Barber -- murni tampilan, rumus SAMA dgn kolom daftar:
      // (Harga - Modal) x Persentase Komisi (Setting > Komisi).
      const estimasiNilai = MugenUI.el("div", { class: "ly-estimasi-nilai" }, "Rp 0");
      const estimasiKet = MugenUI.el("div", { class: "ly-estimasi-ket" });
      function perbaruiEstimasi() {
        estimasiNilai.textContent = MugenUI.formatRupiah(hitungKomisi(inputHarga.value, inputModal.value, komisiTipe, inputKomisi.value));
        estimasiKet.textContent = komisiTipe === "nominal"
          ? "Komisi nominal tetap per layanan (tidak dikurangi Harga Modal)."
          : `Dihitung otomatis dari (Harga - Modal) × ${inputKomisi.value === "" ? KOMISI_PERSEN_DEFAULT : inputKomisi.value}%.`;
      }
      inputHarga.addEventListener("input", perbaruiEstimasi);
      inputModal.addEventListener("input", perbaruiEstimasi);
      inputKomisi.addEventListener("input", perbaruiEstimasi);

      formCard.appendChild(kepala(MugenIcons.plusLingkaran, formTitle, "Buat layanan baru atau tambahkan ke daftar."));
      formCard.appendChild(MugenUI.el("div", { class: "ly-form" }, [
        kolom(lbl("Nama Layanan"), inputNama),
        kolom(lbl("Komisi Barber"), MugenUI.el("div", { class: "ly-komisi" }, [
          MugenUI.el("div", { class: "ly-segmen", role: "group", "aria-label": "Jenis komisi" }, [btnTipePersen, btnTipeNominal]),
          MugenUI.el("div", { class: "ly-komisi-kotak" }, [komisiAwalan, inputKomisi, komisiAkhiran]),
        ]), komisiPetunjuk),
        kolom(lbl("Harga (Rp)"), rp(inputHarga)),
        kolom(lbl("Harga Modal (Rp)"), rp(inputModal), MugenUI.el("div", { class: "ly-petunjuk" }, [
          MugenUI.el("span", { html: MugenIcons.infoCircle }),
          "Isi 0 jika tidak ada biaya modal. Pada komisi Persentase, modal dikurangkan dari Harga sebelum dikali persentase."])),
        kolom(lbl("Durasi"), MugenUI.selectIcon(MugenIcons.clock, inputDurasi), MugenUI.el("div", { class: "ly-petunjuk" }, [
          MugenUI.el("span", { html: MugenIcons.infoCircle }),
          `Harus kelipatan Interval Slot (${intervalSlot} menit, diatur di Setting > Booking), maks 4 jam.`])),
        MugenUI.el("div", { class: "ly-estimasi" }, [
          MugenUI.el("span", { class: "ly-estimasi-ikon", html: MugenIcons.kalkulator }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "ly-estimasi-judul" }, "Estimasi Komisi Barber"),
            estimasiNilai,
          ]),
          estimasiKet,
        ]),
      ]));
      formCard.appendChild(formError);
      formCard.appendChild(MugenUI.el("div", { class: "ly-tombol" }, [btnBatal, btnSubmit]));

      function resetForm() {
        editingId = null;
        formTitle.textContent = "Tambah Layanan";
        btnSubmit.lastChild.textContent = "Simpan Layanan";
        inputNama.value = "";
        inputHarga.value = "";
        inputModal.value = "";
        setKomisiTipe("persen");
        inputKomisi.value = String(KOMISI_PERSEN_DEFAULT);
        setOpsiDurasi(inputDurasi, intervalSlot);
        formError.textContent = "";
        perbaruiEstimasi();
      }
      btnBatal.addEventListener("click", resetForm);

      btnSubmit.addEventListener("click", async () => {
        formError.textContent = "";
        if (!inputNama.value.trim()) { formError.textContent = "Nama layanan tidak boleh kosong."; return; }
        const harga = MugenUI.bacaAngkaWajib(inputHarga);
        const modal = MugenUI.bacaAngkaWajib(inputModal);
        const durasi_menit = Number(inputDurasi.value);
        if (harga === null || harga < 0) { formError.textContent = "Harga wajib diisi dan tidak boleh negatif."; return; }
        if (modal === null || modal < 0) { formError.textContent = "Harga Modal wajib diisi dan tidak boleh negatif."; return; }
        if (Number.isNaN(durasi_menit) || durasi_menit <= 0) { formError.textContent = "Durasi tidak valid."; return; }
        const komisi_nilai = MugenUI.bacaAngkaWajib(inputKomisi);
        if (komisi_nilai === null || komisi_nilai < 0) { formError.textContent = "Komisi wajib diisi dan tidak boleh negatif."; return; }
        if (komisiTipe === "persen" && komisi_nilai > 100) { formError.textContent = "Komisi persentase maksimal 100%."; return; }
        if (komisiTipe === "nominal" && komisi_nilai > Math.max(0, harga - modal)) {
          formError.textContent = `Komisi nominal tidak boleh lebih besar dari Harga - Modal (maksimal ${MugenUI.formatRupiah(Math.max(0, harga - modal))}).`;
          return;
        }
        // Validasi kelipatan interval SENDIRI tetap di backend (sumber
        // kebenaran) -- pesan errornya tampil lewat catch di bawah.
        try {
          const body2 = { nama: inputNama.value.trim(), harga, modal, durasi_menit, komisi_tipe: komisiTipe, komisi_nilai };
          await MugenUI.withButtonLoading(btnSubmit, async () => {
            if (editingId) {
              await MugenApi.put(`/api/pengaturan/service/${editingId}`, body2);
              MugenUI.toast("Layanan diperbarui.", "success");
            } else {
              await MugenApi.post("/api/pengaturan/service", body2);
              MugenUI.toast("Layanan ditambahkan.", "success");
            }
          });
          resetForm();
          loadList({ senyap: true });
        } catch (e) {
          formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });

      const listBody = MugenUI.el("div", { class: "ly-daftar" });
      listCard.appendChild(MugenUI.el("div", { class: "ly-daftar-kepala" }, [
        kepala(MugenIcons.gunting, MugenUI.el("h3", {}, "Daftar Layanan"), "Kelola, ubah, urutkan, dan atur status layanan."),
        MugenUI.el("div", { class: "bs-info ly-info" }, [
          MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
          MugenUI.el("div", {}, "Komisi barber diatur per layanan (persentase atau nominal) lewat form Tambah/Edit Layanan."),
        ]),
      ]));
      listCard.appendChild(listBody);

      // Simpan urutan baru ke backend: tiap layanan diberi urutan 1..N sesuai
      // posisi barunya (hanya yang nilainya berubah yang dikirim), memakai
      // endpoint yang SAMA dengan menu Naikkan/Turunkan Urutan.
      async function simpanUrutanBaru(rowsBaru) {
        try {
          for (let i = 0; i < rowsBaru.length; i++) {
            const r = rowsBaru[i];
            if ((r.urutan || 0) !== i + 1) {
              await MugenApi.put(`/api/booking/service/${r.id}/urutan`, { urutan: i + 1 });
            }
          }
          MugenUI.toast("Urutan layanan diperbarui.", "success");
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
        loadList({ senyap: true });
      }

      function barisLayanan(r, rows) {
        const idxInList = rows.findIndex((x) => x.id === r.id);
        const items = [];
        items.push({
          label: "Edit", onClick: () => {
            editingId = r.id;
            formTitle.textContent = `Edit Layanan #${r.id}`;
            btnSubmit.lastChild.textContent = "Simpan Perubahan";
            inputNama.value = r.nama;
            inputHarga.value = MugenUI.nilaiTampilAngka(r.harga);
            inputModal.value = MugenUI.nilaiTampilAngka(r.modal);
            setKomisiTipe(r.komisi_tipe);
            inputKomisi.value = MugenUI.nilaiTampilAngka(r.komisi_nilai ?? KOMISI_PERSEN_DEFAULT);
            setOpsiDurasi(inputDurasi, r.durasi_menit || intervalSlot);
            formError.textContent = "";
            perbaruiEstimasi();
            formCard.scrollIntoView({ behavior: "smooth" });
          },
        });
        if (idxInList > 0) {
          items.push({
            label: "Naikkan Urutan", onClick: async () => {
              const other = rows[idxInList - 1];
              try {
                await MugenApi.put(`/api/booking/service/${r.id}/urutan`, { urutan: other.urutan || 0 });
                await MugenApi.put(`/api/booking/service/${other.id}/urutan`, { urutan: r.urutan || 0 });
                loadList({ senyap: true });
              } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
            },
          });
        }
        if (idxInList < rows.length - 1) {
          items.push({
            label: "Turunkan Urutan", onClick: async () => {
              const other = rows[idxInList + 1];
              try {
                await MugenApi.put(`/api/booking/service/${r.id}/urutan`, { urutan: other.urutan || 0 });
                await MugenApi.put(`/api/booking/service/${other.id}/urutan`, { urutan: r.urutan || 0 });
                loadList({ senyap: true });
              } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
            },
          });
        }
        items.push({
          label: "Hapus", danger: true, onClick: async () => {
            if (!(await MugenUI.confirmModal({ message: `Hapus layanan "${r.nama}"? Hanya bisa dihapus kalau belum pernah dipakai transaksi.`, danger: true }))) return;
            try {
              await MugenApi.del(`/api/pengaturan/service/${r.id}`);
              MugenUI.toast("Layanan dihapus.", "success");
              loadList({ senyap: true });
            } catch (e) {
              MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
            }
          },
        });
        const btnAksi = MugenUI.el("button", { type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical });
        btnAksi.addEventListener("click", (e) => { e.stopPropagation(); MugenUI.bukaMenuAksi(btnAksi, items); });

        const saklarInput = MugenUI.el("input", { type: "checkbox" });
        saklarInput.checked = !!r.aktif;
        saklarInput.addEventListener("change", async () => {
          const aktifBaru = saklarInput.checked;
          try {
            await MugenApi.put(`/api/pengaturan/service/${r.id}`, { aktif: aktifBaru });
            MugenUI.toast(aktifBaru ? "Layanan diaktifkan." : "Layanan dinonaktifkan.", "success");
            loadList({ senyap: true });
          } catch (e) {
            saklarInput.checked = !aktifBaru;
            MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
          }
        });
        const saklar = MugenUI.el("label", { class: "theme-switch" }, [
          saklarInput, MugenUI.el("span", { class: "theme-switch-track" }), MugenUI.el("span", { class: "theme-switch-thumb" })]);

        const sel = (label, isi) => MugenUI.el("div", { class: "kw-sel" }, [MugenUI.el("div", { class: "kw-sel-label" }, label), isi]);
        const grip = MugenUI.el("span", { class: "ly-grip", title: "Seret untuk mengubah urutan", html: MugenIcons.gripTitik });
        const baris = MugenUI.el("div", { class: "kw-baris ly-baris" + (r.aktif ? "" : " ly-baris--mati") }, [
          grip,
          MugenUI.el("div", { class: "ly-nama" }, [
            MugenUI.el("div", { class: "kw-nama" }, r.nama),
            MugenUI.el("span", { class: "ly-urutan" }, `Urutan ${r.urutan ?? ""}`),
          ]),
          sel("Harga", MugenUI.el("div", { class: "kw-nilai" }, MugenUI.formatRupiah(r.harga))),
          sel("Modal", MugenUI.el("div", { class: "kw-nilai" }, MugenUI.formatRupiah(r.modal || 0))),
          MugenUI.el("span", { class: "ly-durasi" }, [
            MugenUI.el("span", { html: MugenIcons.clock }), `${r.durasi_menit || 60} menit`]),
          sel("Komisi Barber", MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "kw-nilai" }, MugenUI.formatRupiah(hitungKomisi(r.harga, r.modal, r.komisi_tipe, r.komisi_nilai))),
            MugenUI.el("div", { class: "ly-komisi-ket" }, r.komisi_tipe === "nominal" ? "Nominal tetap" : `${r.komisi_nilai ?? KOMISI_PERSEN_DEFAULT}%`),
          ])),
          MugenUI.el("div", { class: "kw-status ly-status" }, [
            MugenUI.el("span", { class: "ly-pil-status" + (r.aktif ? "" : " ly-pil-status--mati") }, r.aktif ? "Aktif" : "Nonaktif"), saklar]),
          MugenUI.el("div", { class: "kw-menu" }, [btnAksi]),
        ]);

        // Seret & lepas (desktop): grip = satu-satunya pegangan seret supaya
        // klik tombol/saklar di baris tidak memicu seret tak sengaja. Di
        // layar sentuh urutan tetap bisa diubah lewat menu Naikkan/Turunkan.
        grip.addEventListener("mousedown", () => { baris.draggable = true; });
        grip.addEventListener("mouseup", () => { baris.draggable = false; });
        baris.addEventListener("dragstart", (e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", String(r.id));
          baris.classList.add("ly-baris--seret");
        });
        baris.addEventListener("dragend", () => {
          baris.draggable = false;
          baris.classList.remove("ly-baris--seret");
          listBody.querySelectorAll(".ly-baris--target").forEach((n) => n.classList.remove("ly-baris--target"));
        });
        baris.addEventListener("dragover", (e) => { e.preventDefault(); baris.classList.add("ly-baris--target"); });
        baris.addEventListener("dragleave", () => baris.classList.remove("ly-baris--target"));
        baris.addEventListener("drop", (e) => {
          e.preventDefault();
          baris.classList.remove("ly-baris--target");
          const asalId = Number(e.dataTransfer.getData("text/plain"));
          if (!asalId || asalId === r.id) return;
          const dari = rows.findIndex((x) => x.id === asalId);
          const ke = rows.findIndex((x) => x.id === r.id);
          if (dari < 0 || ke < 0) return;
          const baru = rows.slice();
          const [dipindah] = baru.splice(dari, 1);
          baru.splice(ke, 0, dipindah);
          simpanUrutanBaru(baru);
        });
        return baris;
      }

      function daftarLayanan(rows) {
        const wrap = MugenUI.el("div", { class: "ly-daftar" });
        if (!rows.length) { wrap.appendChild(MugenUI.emptyState("Belum ada layanan.")); return wrap; }
        for (const r of rows) wrap.appendChild(barisLayanan(r, rows));
        return wrap;
      }

      async function loadList(loadOpts = {}) {
        if (loadOpts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")) {
          const cached = _ambilDariCache("layanan", MugenState.getUser().id);
          if (cached) {
            listBody.innerHTML = "";
            listBody.appendChild(daftarLayanan(cached));
            return;
          }
        }
        // BUGFIX (posisi scroll berpindah ke atas setelah Simpan/Hapus/
        // Ubah Urutan layanan): refreshInto() -- lihat catatan panjang
        // di loadTiers() di atas, pola SAMA PERSIS.
        await MugenUI.refreshInto(listBody, async () => {
          try {
            const rows = await MugenApi.get("/api/pengaturan/service");
            rows.sort((a, b) => (a.urutan || 0) - (b.urutan || 0) || a.nama.localeCompare(b.nama));
            _simpanKeCache("layanan", MugenState.getUser().id, rows);
            MugenState.tandaiHalamanBersih("pengaturan");
            return daftarLayanan(rows);
          } catch (e) {
            return MugenUI.errorState(e.message);
          }
        }, { senyap: loadOpts.senyap === true, skeleton: { kind: "table", cols: 7, rows: 4 } });
      }
      loadList(opts);
    }

    // ================= TAB: USER =================
    async function renderUser(opts = {}, wadah = body, kait = null) {
      // REVISI Hak Akses Admin: role 'admin' (Owner) dan 'staff' (Admin,
      // BARU) sekarang dua peran berbeda -- lihat backend/permissions.py.
      // Akun ber-role 'staff' HANYA boleh mengelola user ber-role 'barber'
      // (ditegakkan di backend, lihat routers/pengaturan.py -- form/tombol
      // di sini disesuaikan supaya tidak menampilkan aksi yang pasti
      // ditolak backend).
      const LABEL_ROLE = { admin: "Owner", staff: "Admin", barber: "Barber" };
      const isStaffActor = user.role === "staff";

      const formCard = MugenUI.el("div", { class: "card uh-kartu" });
      const listCard = MugenUI.el("div", { class: "card uh-kartu" });
      wadah.appendChild(formCard);
      wadah.appendChild(listCard);

      let barbers = [];
      try { barbers = await MugenApi.get("/api/input-data/barbers", { useCache: true }); } catch (e) { /* opsional */ }
      // FITUR Kru (OB): daftar karyawan jabatan 'kru' untuk dikaitkan ke
      // akun login role='staff' (Role "Kru (OB)", lihat selRole di bawah) --
      // endpoint SENDIRI (bukan /api/input-data/karyawan, yang perlu
      // izin_input_data_lihat) supaya Owner (SATU-SATUNYA yang bisa sampai
      // ke cabang ini, lihat guard isStaffActor) selalu bisa memilihnya.
      let kruList = [];
      if (!isStaffActor) {
        try { kruList = await MugenApi.get("/api/jobdesk/daftar-kru", { useCache: true }); } catch (e) { /* opsional */ }
      }

      // REVISI Struktur Role: USER -> ROLE -> HAK AKSES. Role custom BUKAN
      // lagi "ditempelkan ke Admin" -- role custom adalah Role sungguhan,
      // dipilih LANGSUNG lewat dropdown Role yang sama dengan Owner/Admin/
      // Barber (lihat opsiRole di bawah). Diambil untuk SEMUA aktor
      // (termasuk staff, backend GET-nya read-only require_owner_or_staff)
      // -- staff perlu ini supaya kolom "Role" akun staff LAIN yang
      // Role-nya salah satu Role Custom tampil dengan nama sebenarnya
      // (mis. "Kasir"), bukan fallback "Role #3". Dropdown PEMBUATAN user
      // di bawah TETAP Owner-murni (staff tidak pernah membuat akun
      // ber-role Admin, lihat guard selRole) -- daftar ini di sini HANYA
      // dipakai staff untuk lookup nama, bukan untuk memilih Role.
      let roles = [];
      const cachedRoles = opts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")
        ? _ambilDariCache("user_roles", MugenState.getUser().id)
        : null;
      if (cachedRoles) {
        roles = cachedRoles;
      } else {
        try {
          roles = await MugenApi.get("/api/pengaturan/user-roles");
          _simpanKeCache("user_roles", MugenState.getUser().id, roles);
        } catch (e) { /* opsional */ }
      }
      const NAMA_ROLE = Object.fromEntries(roles.map((r) => [r.id, r.nama]));

      // Decode/encode nilai <option> tunggal <-> {role, custom_role_id} --
      // "admin"/"barber" = role sistem apa adanya, "staff:<id>" = akun
      // Admin ber-Role tertentu. REVISI Hak Akses (hapus Role "Admin"
      // bawaan): TIDAK ADA LAGI opsi "staff" polos (custom_role_id null)
      // -- setiap akun Admin WAJIB punya Role.
      function decodeRoleOption(v) {
        if (v.startsWith("staff:")) return { role: "staff", custom_role_id: Number(v.slice(6)) };
        return { role: v, custom_role_id: null };
      }

      const lblU = (t, wajib = false) => MugenUI.el("label", { class: "bm-label" }, [t, ...(wajib ? [MugenUI.el("span", { class: "bm-wajib" }, " *")] : [])]);
      const kolomU = (label, isi) => MugenUI.el("div", { class: "pa-kolom" }, [label, isi]);
      const kepalaU = (ikon, judul, sub, aksi) => MugenUI.el("div", { class: "uh-kepala" }, [
        MugenUI.el("span", { class: "lk-ikon", html: ikon }),
        MugenUI.el("div", { class: "uh-kepala-teks" }, [MugenUI.el("h3", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
        ...(aksi ? [aksi] : []),
      ]);

      const inputUsername = MugenUI.el("input", { type: "text", placeholder: "Masukkan username", autocomplete: "off" });
      const inputPassword = MugenUI.el("input", { type: "password", placeholder: "Minimal 4 karakter", autocomplete: "new-password" });
      // FITUR Undangan User Tenant: OPSIONAL -- kosongkan kalau user ini
      // tidak punya/belum perlu email (perilaku SAMA PERSIS seperti
      // sebelumnya). Diisi -> email undangan verifikasi terkirim otomatis
      // (backend, lihat routers/pengaturan.py::tambah_user()), password
      // yang diketik di atas TETAP langsung berlaku, TIDAK menunggu
      // verifikasi apa pun.
      const inputEmail = MugenUI.el("input", { type: "email", placeholder: "you@email.com" });
      // SATU dropdown Role berisi Role sistem (Owner/Barber) DAN seluruh
      // Role Custom yang sudah dibuat Owner (lihat Hak Akses User) -- TIDAK
      // ADA lagi dropdown kedua "Role Custom" terpisah. Untuk Owner ada
      // opsi awal "Pilih Role" (kosong, wajib dipilih) supaya akun tidak
      // terbuat dengan role bawaan secara tidak sengaja.
      const selRole = MugenUI.el("select");
      // Opsi dibangun lewat fungsi supaya bisa disegarkan DI TEMPAT saat Role ditambah/diganti nama/dihapus
      // (kait.segarkanRole di bawah) tanpa merender ulang seluruh tab.
      function isiOpsiRole() {
        selRole.innerHTML = "";
        if (!isStaffActor) {
          selRole.appendChild(MugenUI.el("option", { value: "" }, "Pilih Role"));
          selRole.appendChild(MugenUI.el("option", { value: "admin" }, "Owner"));
          // REVISI Hak Akses (hapus Role "Admin" bawaan): TIDAK ADA LAGI opsi
          // "Admin" polos -- setiap akun Admin WAJIB langsung dikaitkan ke
          // salah satu Role yang sudah dibuat Owner (Hak Akses User).
          for (const r of roles) selRole.appendChild(MugenUI.el("option", { value: `staff:${r.id}` }, r.nama));
        }
        selRole.appendChild(MugenUI.el("option", { value: "barber" }, "Barber"));
      }
      isiOpsiRole();
      if (isStaffActor) selRole.value = "barber"; else selRole.value = "";
      const selBarberAkun = MugenUI.el("select");
      selBarberAkun.appendChild(MugenUI.el("option", { value: "" }, "Pilih Barber"));
      for (const b of barbers) selBarberAkun.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));

      // FITUR Kru (OB): kalau Role yang dipilih adalah Role ber-staff
      // (mis. "Kru (OB)"), picker karyawan Kru bisa dipakai -- selain itu
      // dinonaktifkan (akun staff BIASA tidak perlu/tidak boleh dikaitkan ke
      // barber_id apapun).
      const selKruAkun = MugenUI.el("select");
      selKruAkun.appendChild(MugenUI.el("option", { value: "" }, "Pilih Kru"));
      for (const k of kruList) selKruAkun.appendChild(MugenUI.el("option", { value: String(k.id) }, k.nama));
      const kolomBarber = kolomU(lblU("Terhubung ke Barber"), MugenUI.selectIcon(MugenIcons.karyawan, selBarberAkun));
      const kolomKru = kolomU(lblU("Terhubung ke Kru"), MugenUI.selectIcon(MugenIcons.karyawan, selKruAkun));

      // Kolom yang tidak berlaku untuk Role terpilih tampil abu-abu &
      // dinonaktifkan (bukan disembunyikan), nilainya dikosongkan.
      function _terapkanTampilanRole() {
        const barber = selRole.value === "barber";
        const staff = selRole.value.startsWith("staff:");
        selBarberAkun.disabled = !barber;
        selKruAkun.disabled = !staff;
        if (!barber) selBarberAkun.value = "";
        if (!staff) selKruAkun.value = "";
        kolomBarber.classList.toggle("kw-mati", !barber);
        kolomKru.classList.toggle("kw-mati", !staff);
      }
      selRole.addEventListener("change", _terapkanTampilanRole);
      _terapkanTampilanRole();

      const btnSubmit = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan kw-btn-simpan" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), MugenUI.el("span", {}, "Simpan")]);
      const btnReset = MugenUI.el("button", { type: "button", class: "br-btn-abu kw-btn-batal" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.refreshCcw }), "Reset"]);
      const formError = MugenUI.el("div", { class: "login-error" });

      selRole.addEventListener("change", () => { formError.textContent = ""; });

      function resetFormUser() {
        inputUsername.value = ""; inputPassword.value = ""; inputEmail.value = "";
        selRole.value = isStaffActor ? "barber" : "";
        selBarberAkun.value = ""; selKruAkun.value = "";
        _terapkanTampilanRole();
        formError.textContent = "";
      }
      btnReset.addEventListener("click", resetFormUser);

      // Form Tambah User SELALU terbuka (tanpa tombol pembuka).
      const panelForm = MugenUI.el("div", { class: "uh-panel" });

      formCard.appendChild(kepalaU(MugenIcons.penggunaGanda, "User", "Kelola akun login untuk mengakses sistem."));
      // REVISI Hak Akses (hapus Role "Admin" bawaan): kalau belum ada Role
      // SAMA SEKALI, Owner belum bisa membuat akun Admin baru -- arahkan ke
      // Hak Akses User dulu.
      panelForm.appendChild(MugenUI.el("h4", { class: "uh-panel-judul" }, "Form Tambah User"));
      panelForm.appendChild(MugenUI.el("div", { class: "uh-form-grid" }, [
        kolomU(lblU("Username", true), inputUsername),
        kolomU(lblU("Password", true), inputPassword),
        kolomU(lblU("Email (opsional)"), inputEmail),
        kolomU(lblU("Role", true), MugenUI.selectIcon(MugenIcons.tag, selRole)),
        kolomBarber,
        kolomKru,
      ]));
      if (!isStaffActor && !roles.length) {
        panelForm.appendChild(MugenUI.el("div", { class: "subtitle", style: "color:var(--warning,#b8860b);margin-top:8px;" },
          "Belum ada Role Admin. Buat Role dulu di Hak Akses User sebelum membuat akun Admin baru."));
      }
      panelForm.appendChild(formError);
      panelForm.appendChild(MugenUI.el("div", { class: "uh-tombol" }, [btnReset, btnSubmit]));
      formCard.appendChild(panelForm);

      btnSubmit.addEventListener("click", async () => {
        formError.textContent = "";
        if (!inputUsername.value.trim()) { formError.textContent = "Username tidak boleh kosong."; return; }
        if (!inputPassword.value || inputPassword.value.length < 4) { formError.textContent = "Password minimal 4 karakter."; return; }
        if (!selRole.value) { formError.textContent = "Pilih Role terlebih dahulu."; return; }
        const dipilih = decodeRoleOption(selRole.value);
        if (dipilih.role === "barber" && !selBarberAkun.value) { formError.textContent = "Pilih barber untuk dikaitkan ke akun ini."; return; }
        try {
          await MugenUI.withButtonLoading(btnSubmit, () => MugenApi.post("/api/pengaturan/user", {
            username: inputUsername.value.trim(),
            password: inputPassword.value,
            role: dipilih.role,
            barber_id: dipilih.role === "barber" ? Number(selBarberAkun.value)
              : (dipilih.role === "staff" && selKruAkun.value ? Number(selKruAkun.value) : null),
            email: inputEmail.value.trim(),
            custom_role_id: dipilih.custom_role_id,
          }));
          MugenUI.toast(inputEmail.value.trim() ? "User ditambahkan, email undangan terkirim." : "User ditambahkan.", "success");
          resetFormUser();
          loadList({ senyap: true });
        } catch (e) {
          formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });

      const cariUser = MugenUI.el("input", { type: "text", placeholder: "Cari username..." });
      listCard.appendChild(kepalaU(MugenIcons.karyawan, "Daftar User", "Daftar akun yang terdaftar di sistem.",
        MugenUI.el("div", { class: "kr-cari uh-cari" }, [MugenUI.el("span", { html: MugenIcons.search }), cariUser])));
      const listBody = MugenUI.el("div");
      listCard.appendChild(listBody);
      let semuaUser = [];
      let halamanUser = 1;
      const UKURAN_HALAMAN_USER = 10;
      const IKON_ROLE = { admin: MugenIcons.mahkota, barber: MugenIcons.gunting };

      function tabelUser(rows) {
          return MugenUI.buildTable(
            [
              {
                key: "foto", label: "Foto", format: (_, r) => MugenUI.el("span", { class: "uh-avatar" }, (r.username || "?").charAt(0).toUpperCase()),
              },
              { key: "username", label: "Username" },
              {
                // Role EFEKTIF akun ini -- REVISI Hak Akses (hapus Role
                // "Admin" bawaan): akun ber-role 'staff' SEKARANG SELALU
                // tampil dengan nama Role-nya langsung (mis. "Kasir") --
                // TIDAK ADA LAGI fallback "Admin" (custom_role_id null
                // seharusnya tidak terjadi lagi setelah migrasi; kalau
                // tetap terjadi, tampilkan peringatan eksplisit alih-alih
                // diam-diam menyamarkannya sebagai Role "Admin" yang
                // sudah tidak ada).
                key: "role", label: "Role", format: (v, r) => {
                  if (v === "staff" && !r.custom_role_id) return MugenUI.el("span", { class: "badge badge-libur" }, "Role belum diatur");
                  const teks = v === "staff" ? (NAMA_ROLE[r.custom_role_id] || `Role #${r.custom_role_id}`) : (LABEL_ROLE[v] || v);
                  return MugenUI.el("span", { class: `uh-pil uh-pil--${v === "admin" ? "owner" : (v === "barber" ? "barber" : "staff")}` }, [
                    MugenUI.el("span", { class: "uh-pil-ikon", html: IKON_ROLE[v] || MugenIcons.perisai }), teks]);
                },
              },
              { key: "aktif", label: "Status", format: (v) => MugenUI.el("span", { class: "ly-pil-status" + (v ? "" : " ly-pil-status--mati") }, v ? "Aktif" : "Nonaktif") },
              {
                // PERMINTAAN Owner ("tab User & Hak Akses, aksi jadi titik
                // tiga juga"): lihat catatan lengkap di tabelKaryawan() di
                // atas -- pola SAMA PERSIS. Seluruh kondisi visibilitas per
                // role (superadmin/staff-actor) & isi tiap aksi (Ganti
                // Username/Role/Password, Toggle, Hapus) TIDAK berubah --
                // hanya dikumpulkan jadi array `items` utk satu menu "⋮".
                key: "aksi", label: "Aksi", format: (_, r) => {
                  // Akun Super Admin (role="superadmin") TIDAK PERNAH ikut
                  // terkirim ke tenant mana pun (backend memfilter list ini
                  // per tenant_id, dan Super Admin tidak terkait tenant
                  // mana pun -- lihat routers/pengaturan.py::list_user()),
                  // jadi baris ini seharusnya tidak pernah dirender sama
                  // sekali. Guard ini murni lapis pertahanan tambahan (defense
                  // in depth) supaya Edit/Hapus/Reset Password TIDAK PERNAH
                  // tampil untuk akun yang dilindungi kalau asumsi itu
                  // ternyata berubah -- backend juga menolak lewat 403
                  // (lihat _pastikan_bukan_akun_dilindungi()) apa pun yang
                  // ditampilkan di sini.
                  if (r.role === "superadmin") return MugenUI.el("span", { style: "color:var(--text-dim);" }, "-");
                  // REVISI Hak Akses Admin: 'staff' (Admin) hanya boleh
                  // menyasar user ber-role 'barber' -- menu aksi untuk
                  // baris Owner/Admin lain disembunyikan sama sekali di sini
                  // (bukan hanya ditolak backend) supaya tidak ada aksi yang
                  // pasti berujung error 403.
                  if (isStaffActor && r.role !== "barber") return MugenUI.el("span", { style: "color:var(--text-dim);" }, "-");

                  const items = [];
                  if (!isStaffActor) {
                    items.push({
                      label: "Ganti Username", onClick: async () => {
                        const baru = prompt(`Username baru untuk "${r.username}":`, r.username);
                        if (!baru || !baru.trim() || baru.trim() === r.username) return;
                        try {
                          await MugenApi.put(`/api/pengaturan/user/${r.id}/username`, { username: baru.trim() });
                          MugenUI.toast("Username diperbarui.", "success");
                          loadList({ senyap: true });
                        } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
                      },
                    });
                  }
                  // HANYA relevan untuk row ber-role 'staff' -- Owner bisa
                  // mengganti Role akun ini (Admin atau Role Custom mana
                  // pun) kapan pun tanpa harus hapus-buat ulang akun.
                  // REVISI Hak Akses (hapus Role "Admin" bawaan): dropdown
                  // ini SEKARANG WAJIB memilih salah satu Role sungguhan --
                  // TIDAK ADA LAGI opsi "Admin (Default)" untuk balik ke
                  // custom_role_id null.
                  if (!isStaffActor && r.role === "staff") {
                    items.push({
                      label: "Ganti Role", onClick: () => {
                        if (!roles.length) {
                          MugenUI.toast("Belum ada Role. Buat Role dulu di tab \"Hak Akses User\".", "error");
                          return;
                        }
                        const sel = MugenUI.el("select");
                        for (const rr of roles) sel.appendChild(MugenUI.el("option", { value: String(rr.id) }, rr.nama));
                        if (r.custom_role_id) sel.value = String(r.custom_role_id);
                        const err = MugenUI.el("div", { class: "login-error" });
                        const btnSimpanRole = MugenUI.el("button", { class: "btn-primary" }, "Simpan Role");
                        btnSimpanRole.addEventListener("click", async () => {
                          err.textContent = "";
                          try {
                            await MugenUI.withButtonLoading(btnSimpanRole, () => MugenApi.put(`/api/pengaturan/user/${r.id}/role`,
                              { custom_role_id: Number(sel.value) }));
                            MugenUI.toast(`Role "${r.username}" diperbarui.`, "success");
                            modal.close();
                            loadList({ senyap: true });
                          } catch (e) { err.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
                        });
                        const modal = MugenUI.infoModal({
                          title: `Ganti Role -- ${r.username}`,
                          body: [MugenUI.el("label", {}, "Role"), MugenUI.selectIcon(MugenIcons.tag, sel), err, MugenUI.el("div", { style: "margin-top:12px;" }, btnSimpanRole)],
                        });
                      },
                    });
                  }
                  items.push({
                    label: "Ganti Password", onClick: async () => {
                      const baru = prompt(`Password baru untuk "${r.username}" (min. 4 karakter):`);
                      if (!baru) return;
                      try {
                        await MugenApi.put(`/api/pengaturan/user/${r.id}/password`, { password: baru });
                        // Password TIDAK ditampilkan di tabel manapun (beda
                        // dari Ganti Username, yang reaksinya kelihatan lewat
                        // loadList()) -- tanpa force:true di sini, klik yang
                        // berhasil terlihat identik dengan tidak terjadi apa-apa.
                        MugenUI.toast("Password diperbarui.", "success", { force: true });
                      } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
                    },
                  });
                  items.push({
                    label: r.aktif ? "Nonaktifkan" : "Aktifkan",
                    onClick: async () => {
                      try {
                        await MugenApi.put(`/api/pengaturan/user/${r.id}/${r.aktif ? "nonaktifkan" : "aktifkan"}`, {});
                        MugenUI.toast(r.aktif ? "User dinonaktifkan." : "User diaktifkan.", "success");
                        loadList({ senyap: true });
                      } catch (e) { MugenUI.toast(e.message, "error"); }
                    },
                  });
                  // Hapus PERMANEN -- beda dari Nonaktifkan di atas (yang
                  // cuma menonaktifkan status login, datanya tetap ada).
                  // Tidak ditampilkan untuk akun sendiri (backend juga
                  // menolak, tapi disembunyikan lebih dulu di sini supaya
                  // tidak ada aksi yang pasti error).
                  if (r.id !== user.id) {
                    items.push({
                      label: "Hapus", danger: true, onClick: async () => {
                        if (!(await MugenUI.confirmModal({ message: `Hapus PERMANEN user "${r.username}"? Tindakan ini tidak bisa dibatalkan.`, danger: true }))) return;
                        try {
                          await MugenApi.del(`/api/pengaturan/user/${r.id}`);
                          MugenUI.toast("User dihapus.", "success");
                          loadList({ senyap: true });
                        } catch (e) {
                          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                        }
                      },
                    });
                  }

                  const btnAksi = MugenUI.el("button", { type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical });
                  btnAksi.addEventListener("click", (e) => {
                    e.stopPropagation();
                    MugenUI.bukaMenuAksi(btnAksi, items);
                  });
                  return btnAksi;
                },
              },
            ],
            rows,
          );
      }

      // Isi daftar: pencarian username (sisi klien) + paginasi + teks ringkas
      // "Menampilkan a–b dari n user". Data & endpoint SAMA seperti sebelumnya.
      function isiDaftarUser() {
        const q = cariUser.value.trim().toLowerCase();
        const saring = semuaUser.filter((u) => !q || String(u.username || "").toLowerCase().includes(q));
        const jumlahHal = Math.max(1, Math.ceil(saring.length / UKURAN_HALAMAN_USER));
        if (halamanUser > jumlahHal) halamanUser = jumlahHal;
        const awal = (halamanUser - 1) * UKURAN_HALAMAN_USER;
        const irisan = saring.slice(awal, awal + UKURAN_HALAMAN_USER);
        const wrap = MugenUI.el("div", { class: "uh-tabel" });
        if (!saring.length) {
          wrap.appendChild(MugenUI.emptyState(semuaUser.length ? "Tidak ada user yang cocok." : "Belum ada user."));
          return wrap;
        }
        wrap.appendChild(tabelUser(irisan));
        wrap.appendChild(MugenUI.el("div", { class: "uh-kaki" }, [
          MugenUI.el("span", {}, `Menampilkan ${awal + 1}–${awal + irisan.length} dari ${saring.length} user`),
          ...(jumlahHal > 1 ? [MugenUI.buatPaginasi({ halaman: halamanUser, jumlah: jumlahHal, onUbah: (h) => { halamanUser = h; tampilUlang(); } })] : []),
        ]));
        return wrap;
      }
      function tampilUlang() {
        listBody.innerHTML = "";
        listBody.appendChild(isiDaftarUser());
      }
      cariUser.addEventListener("input", () => { halamanUser = 1; tampilUlang(); });

      async function loadList(loadOpts = {}) {
        if (loadOpts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")) {
          const cached = _ambilDariCache("user_list", MugenState.getUser().id);
          if (cached) {
            semuaUser = cached;
            tampilUlang();
            return;
          }
        }
        // BUGFIX (posisi scroll berpindah ke atas setelah Simpan/Hapus
        // user): refreshInto() -- lihat catatan panjang di loadTiers()
        // di atas, pola SAMA PERSIS.
        await MugenUI.refreshInto(listBody, async () => {
          try {
            const rows = await MugenApi.get("/api/pengaturan/user");
            _simpanKeCache("user_list", MugenState.getUser().id, rows);
            MugenState.tandaiHalamanBersih("pengaturan");
            semuaUser = rows;
            return isiDaftarUser();
          } catch (e) {
            return MugenUI.errorState(e.message);
          }
        }, { senyap: loadOpts.senyap === true, skeleton: { kind: "table", cols: 4, rows: 4 } });
      }
      // PERBAIKAN (kedipan tab Hak Akses): sebelumnya setiap Role ditambah/diganti nama/dihapus, SELURUH tab
      // (form User + daftar User + tab Role) dikosongkan lalu dirender ulang. Sekarang hanya dropdown Role di
      // form ini disegarkan di tempat (pilihan & isian form tetap), dan daftar User dimuat ulang senyap
      // (nama Role di kolom Role ikut segar).
      if (kait) {
        kait.segarkanRole = async () => {
          try {
            roles = await MugenApi.get("/api/pengaturan/user-roles");
            _simpanKeCache("user_roles", MugenState.getUser().id, roles);
          } catch (e) { return; }
          for (const k of Object.keys(NAMA_ROLE)) delete NAMA_ROLE[k];
          Object.assign(NAMA_ROLE, Object.fromEntries(roles.map((r) => [r.id, r.nama])));
          const terpilih = selRole.value;
          isiOpsiRole();
          selRole.value = [...selRole.options].some((o) => o.value === terpilih) ? terpilih : (isStaffActor ? "barber" : "");
          _terapkanTampilanRole();
          loadList({ senyap: true });
        };
      }
      loadList(opts);
    }

    // ================= TAB: BACKUP =================
    async function renderBackup() {
      // REVISI Hak Akses Admin: Export/Import masing-masing permission
      // TERPISAH (bukan hanya izin_setting_backup, yang cuma mengatur akses
      // ke TAB-nya) -- Owner selalu boleh semuanya.
      //
      // Revisi Sistem Laporan & PDF: menu Backup ini SEKARANG HANYA untuk
      // backup/restore database -- kartu "Download Laporan PDF" yang dulu
      // ada di sini SUDAH DIPINDAH jadi tombol "Download PDF" langsung di
      // setiap halaman laporan masing-masing (Rekap, Slip Gaji, Kasbon,
      // Komisi, Reimburse, Izin & Cuti, Pemasukan, Pengeluaran, Transfer),
      // supaya PDF-nya mengikuti PERSIS filter yang sedang aktif di halaman
      // itu, bukan filter generik tanggal/bulan-tahun di sini. Endpoint
      // generik GET /api/pengaturan/laporan/pdf (laporan_pdf.buat_laporan())
      // dan izin `izin_laporan_pdf` sengaja TIDAK dihapus dari backend --
      // dibiarkan ada tanpa konsumen UI supaya tidak ada risiko regresi,
      // tapi tidak dipakai halaman manapun lagi.
      const bolehExport = isOwner || !!izinAdmin.izin_backup_export;
      const bolehImport = isOwner || !!izinAdmin.izin_backup_import;

      const card = MugenUI.el("div", { class: "card" });
      body.appendChild(card);
      card.appendChild(MugenUI.el("h2", {}, "Export Database"));
      card.appendChild(MugenUI.el("div", { class: "subtitle" }, "Unduh salinan file database saat ini (.db)."));
      const btnExport = MugenUI.el("button", { class: "btn-primary" }, "Export Database");
      btnExport.disabled = !bolehExport;
      if (!bolehExport) card.appendChild(MugenUI.el("div", { class: "subtitle" }, "Admin tidak punya izin untuk Export Database. Hubungi Owner."));
      card.appendChild(MugenUI.el("div", { style: "margin:12px 0 24px;" }, btnExport));

      btnExport.addEventListener("click", async () => {
        try {
          await MugenUI.withButtonLoading(btnExport, async () => {
            const token = MugenState.getToken();
            const res = await fetch(MUGEN_API_BASE + "/api/pengaturan/backup/export", {
              headers: token ? { Authorization: `Bearer ${token}` } : {},
            });
            if (!res.ok) throw new Error("Gagal mengunduh backup.");
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `mugen_hair_backup_${new Date().toISOString().slice(0, 10)}.db`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
          });
          // Aksi besar/konfirmasi penting (export database) -- toast sukses
          // SENGAJA ditampilkan (force:true), lihat whitelist di ui.js.
          MugenUI.toast("Backup berhasil diunduh.", "success", { force: true });
        } catch (e) {
          MugenUI.toast(e.message, "error");
        }
      });

      card.appendChild(MugenUI.el("h2", {}, "Import Database"));
      card.appendChild(MugenUI.el("div", { class: "subtitle" },
        "PERHATIAN: ini akan MENGGANTI seluruh data yang sedang berjalan dengan isi file yang diupload. Database yang sedang aktif otomatis di-backup dulu sebelum diganti, tapi tetap lakukan ini dengan hati-hati."));
      const inputImport = MugenUI.el("input", { type: "file", accept: ".db" });
      const btnImport = MugenUI.el("button", { class: "btn-danger" }, "Import & Ganti Database");
      btnImport.disabled = !bolehImport;
      const importError = MugenUI.el("div", { class: "login-error" });
      card.appendChild(MugenUI.el("div", { class: "row", style: "flex:none;margin:12px 0;" }, [inputImport, btnImport]));
      card.appendChild(importError);

      btnImport.addEventListener("click", async () => {
        importError.textContent = "";
        if (!inputImport.files || !inputImport.files[0]) { importError.textContent = "Pilih file .db dulu."; return; }
        if (!(await MugenUI.confirmModal({ message: "Yakin ingin mengganti seluruh database yang sedang berjalan dengan file ini? Tindakan ini tidak mudah dibatalkan.", danger: true }))) return;
        btnImport.disabled = true;
        try {
          // REVISI UI/UX Premium: withLoading() (overlay layar penuh) SENGAJA
          // dipertahankan di sini -- restore/migrasi seluruh database yang
          // sedang berjalan adalah salah satu pengecualian eksplisit "proses
          // besar yang tidak memungkinkan pengguna berinteraksi" (halaman
          // reload otomatis setelahnya), BUKAN CRUD harian biasa.
          await MugenUI.withLoading(() => MugenApi.uploadFile("/api/pengaturan/backup/import", inputImport.files[0]), { message: "Memulihkan backup…" });
          MugenUI.toast("Database berhasil diganti. Memuat ulang halaman...", "success", { force: true });
          setTimeout(() => location.reload(), 1500);
        } catch (e) {
          importError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        } finally {
          btnImport.disabled = false;
        }
      });

    }

    // ================= TAB: HAK AKSES USER (Owner-only) =================
    // REVISI BESAR (permintaan Owner, lihat backend permissions.py::
    // PERMISSION_TREE): sistem Baca/Baca & Edit/Tidak Ada Akses 3-level
    // DIHAPUS TOTAL -- diganti SATU checklist pohon dropdown/expand (SATU
    // boolean "boleh akses atau tidak" per menu/tab/sub-item). Role "Admin"
    // BAWAAN JUGA DIHAPUS -- TIDAK ADA LAGI baris sistem yang tidak bisa
    // diganti nama/dihapus; SEMUA Role (termasuk "Staff" hasil migrasi
    // otomatis) adalah Role Custom sederajat, dikelola lewat user_roles_db.py.
    // Struktur pohonnya sendiri (label + hubungan induk/anak) dibaca SEKALI
    // dari backend (GET /permission-tree, satu sumber kebenaran SAMA PERSIS
    // dengan permissions.py::PERMISSION_TREE) -- bukan diduplikasi manual di
    // sini, supaya tidak pernah ada drift antara frontend & backend.

    let _permissionTreeCache = null;
    async function _muatPermissionTree() {
      if (_permissionTreeCache) return _permissionTreeCache;
      _permissionTreeCache = await MugenApi.get("/api/pengaturan/permission-tree");
      return _permissionTreeCache;
    }

    // Bangun checklist pohon dropdown/expand ke dalam `container` -- dipakai
    // modal "Kelola Izin" per Role. Pola dropdown (PERMINTAAN OWNER): node
    // yang TIDAK dicentang -- anak-anaknya SEPENUHNYA TIDAK DITAMPILKAN
    // (bukan cuma dinonaktifkan/digrayout). Mencentang node induk membuka
    // (reveal) anak-anaknya; MELEPAS centang induk menutup DAN membuang
    // (uncheck) state SELURUH keturunannya -- supaya tidak mungkin ada
    // kombinasi "anak aktif tapi induknya tidak" yang tidak bisa
    // direpresentasikan di form ini (konsisten dengan backend
    // permissions.py::set_bulk(), yang menerapkan cascade yang sama).
    // Return {key: <input checkbox>} supaya pemanggil bisa membaca nilai
    // akhirnya sendiri saat disimpan.
    function buildPermissionTreeUI(container, tree, izinData) {
      const checkboxes = {};
      const childrenOf = {};
      for (const node of tree.nodes) {
        const p = node.parent;
        if (!childrenOf[p]) childrenOf[p] = [];
        childrenOf[p].push(node);
      }
      const crossCutting = new Set(tree.cross_cutting || []);

      function semuaKeturunan(key) {
        const hasil = [];
        for (const anak of (childrenOf[key] || [])) {
          hasil.push(anak.key);
          hasil.push(...semuaKeturunan(anak.key));
        }
        return hasil;
      }

      // RESTYLE (tampilan): tiap baris = [panah buka/tutup][checkbox + label].
      // Aturan IZIN TIDAK berubah: induk tak tercentang -> anaknya tidak
      // tampil; melepas centang induk membuang centang seluruh keturunan.
      // Panah hanya melipat/membuka anak secara visual (induk tercentang).
      function buildNode(node, target) {
        const anakList = childrenOf[node.key] || [];
        const adaAnak = anakList.length > 0;
        const row = MugenUI.el("div", { class: "perm-tree-row perm-tree-row--v2" + (adaAnak ? " perm-tree-row--induk" : "") });
        const cb = MugenUI.el("input", { type: "checkbox" });
        cb.checked = !!izinData[node.key];
        checkboxes[node.key] = cb;
        const chevron = adaAnak
          ? MugenUI.el("button", { type: "button", class: "perm-chevron", "aria-label": "Buka/tutup", html: MugenIcons.chevronBawah })
          : MugenUI.el("span", { class: "perm-chevron perm-chevron--kosong" });
        const label = MugenUI.el("label", { class: "perm-tree-label" }, [cb, MugenUI.el("span", {}, node.label)]);
        row.appendChild(chevron);
        row.appendChild(label);
        target.appendChild(row);
        if (!adaAnak) return;

        const anakBox = MugenUI.el("div", { class: "perm-tree-children perm-tree-children--v2" });
        target.appendChild(anakBox);
        for (const anak of anakList) buildNode(anak, anakBox);
        let terbuka = true;
        const terapkan = () => {
          anakBox.style.display = cb.checked && terbuka ? "" : "none";
          chevron.style.visibility = cb.checked ? "visible" : "hidden";
          chevron.classList.toggle("perm-chevron--tutup", !terbuka);
        };
        chevron.addEventListener("click", () => { terbuka = !terbuka; terapkan(); });
        cb.addEventListener("change", () => {
          if (cb.checked) {
            terbuka = true;
          } else {
            for (const keyKeturunan of semuaKeturunan(node.key)) {
              if (checkboxes[keyKeturunan]) checkboxes[keyKeturunan].checked = false;
            }
          }
          terapkan();
        });
        terapkan();
      }

      const roots = (childrenOf[null] || []).filter((n) => !crossCutting.has(n.key));
      for (const root of roots) buildNode(root, container);

      const sejajar = (childrenOf[null] || []).filter((n) => crossCutting.has(n.key));
      if (sejajar.length) {
        container.appendChild(MugenUI.el("h3", { style: "margin-top:20px;" }, "Lintas Menu"));
        for (const node of sejajar) buildNode(node, container);
      }
      return checkboxes;
    }

    // Struktur Role: USER -> ROLE -> HAK AKSES. Tab ini SATU tempat untuk
    // mengatur izin SEMUA Role (TIDAK ADA LAGI Role "Admin" bawaan) --
    // Owner (akses penuh tanpa syarat) dan Barber (model self-service
    // sendiri, tidak memakai katalog izin_* ini sama sekali) SENGAJA tidak
    // muncul di tabel Role ini. Role baru mulai KOSONG (fail-closed) --
    // Owner men-checklist sendiri dari nol.
    async function renderHakAksesAdmin(opts = {}, wadah = body, onRoleBerubah = null) {
      // Daftar Role dipakai juga oleh dropdown Role di form User (kolom
      // sebelah) -- setelah Role ditambah/diganti nama/dihapus, tab dimuat
      // ulang supaya dropdown itu ikut segar.
      // Daftar Role di tab ini disegarkan senyap (tanpa fade); sisanya (dropdown Role + daftar User di kolom
      // sebelah) disegarkan di tempat oleh pemanggil lewat onRoleBerubah.
      const segarkanSemua = () => { loadRoles({ senyap: true }); if (onRoleBerubah) onRoleBerubah(); };
      const card = MugenUI.el("div", { class: "card uh-kartu" });
      const izinCard = MugenUI.el("div", { class: "card uh-kartu", style: "display:none;" });
      wadah.appendChild(card);
      wadah.appendChild(izinCard);

      card.appendChild(MugenUI.el("div", { class: "uh-kepala" }, [
        MugenUI.el("span", { class: "lk-ikon", html: MugenIcons.perisai }),
        MugenUI.el("div", { class: "uh-kepala-teks" }, [
          MugenUI.el("h3", {}, "Hak Akses User"),
          MugenUI.el("div", { class: "subtitle" }, "Atur role dan hak akses untuk setiap role."),
        ]),
      ]));
      card.appendChild(MugenUI.el("div", { class: "bs-info pa-info uh-info" }, [
        MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
        MugenUI.el("div", {}, "Buat Role (mis. \"Staff\", \"Kasir\"), atur izinnya lewat menu ⋮ > Kelola Izin, lalu pilih Role itu saat membuat/mengedit User. " +
          "Owner selalu memiliki akses penuh, dan Barber memakai akses self-service sendiri -- keduanya tidak perlu diatur di sini."),
      ]));

      // Form "Tambah Role" -- SELALU terbuka (tanpa tombol pembuka).
      const inputNama = MugenUI.el("input", { type: "text", placeholder: "Nama Role (mis. Staff, Kasir)" });
      const btnTambah = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan kw-btn-simpan" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), MugenUI.el("span", {}, "Simpan")]);
      const errTambah = MugenUI.el("div", { class: "login-error" });
      const panelTambah = MugenUI.el("div", { class: "uh-panel" }, [
        MugenUI.el("h4", { class: "uh-panel-judul" }, "Form Tambah Role"),
        MugenUI.el("div", { class: "uh-baris-input" }, [inputNama, btnTambah]),
        errTambah,
      ]);
      card.appendChild(panelTambah);

      const listBody = MugenUI.el("div");
      card.appendChild(listBody);

      // Panel "Kelola Izin" inline (menggantikan modal): pohon izin yang
      // sama, tombol Batal / Simpan Izin, endpoint TIDAK berubah.
      function tutupPanelIzin() { izinCard.style.display = "none"; izinCard.innerHTML = ""; }
      function bukaModalIzinRole(role) {
        const endpoint = `/api/pengaturan/user-roles/${role.id}/permissions`;
        Promise.all([MugenApi.get(endpoint), _muatPermissionTree()]).then(([izinRole, tree]) => {
          const container = MugenUI.el("div", { class: "perm-tree" });
          const checkboxes = buildPermissionTreeUI(container, tree, izinRole);
          const errorBox = MugenUI.el("div", { class: "login-error" });
          const btnSimpan = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan kw-btn-simpan" }, [
            MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), MugenUI.el("span", {}, "Simpan Izin")]);
          const btnBatal = MugenUI.el("button", { type: "button", class: "br-btn-abu kw-btn-batal" }, [
            MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.close }), "Batal"]);
          const btnX = MugenUI.el("button", { type: "button", class: "modal-close-x uh-tutup", "aria-label": "Tutup", html: MugenIcons.close });
          btnBatal.addEventListener("click", tutupPanelIzin);
          btnX.addEventListener("click", tutupPanelIzin);
          btnSimpan.addEventListener("click", async () => {
            errorBox.textContent = "";
            const bodyIzin = {};
            for (const [key, cb] of Object.entries(checkboxes)) bodyIzin[key] = cb.checked;
            try {
              await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put(endpoint, { izin: bodyIzin }));
              MugenUI.toast(`Izin Role "${role.nama}" disimpan.`, "success", { force: true });
            } catch (e) {
              errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
            }
          });
          izinCard.innerHTML = "";
          izinCard.appendChild(MugenUI.el("div", { class: "uh-kepala" }, [
            MugenUI.el("span", { class: "lk-ikon", html: MugenIcons.perisai }),
            MugenUI.el("div", { class: "uh-kepala-teks" }, [
              MugenUI.el("h3", {}, `Kelola Izin - Role ${role.nama}`),
              MugenUI.el("div", { class: "subtitle" }, "Pilih menu dan fitur yang dapat diakses oleh role ini."),
            ]),
            btnX,
          ]));
          izinCard.appendChild(MugenUI.el("div", { class: "uh-pohon" }, [container]));
          izinCard.appendChild(errorBox);
          izinCard.appendChild(MugenUI.el("div", { class: "uh-tombol" }, [btnBatal, btnSimpan]));
          izinCard.style.display = "";
          izinCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }).catch((e) => MugenUI.toast(e.message, "error"));
      }

      function tabelRoles(roles) {
        if (!roles.length) return MugenUI.emptyState("Belum ada Role. Tambahkan Role pertama lewat tombol \"Tambah Role\".");
        return MugenUI.el("div", { class: "uh-tabel" }, [MugenUI.buildTable(
          [
            {
              key: "nama", label: "Nama Role", format: (v) => MugenUI.el("span", { class: "uh-pil uh-pil--staff" }, [
                MugenUI.el("span", { class: "uh-pil-ikon", html: MugenIcons.perisai }), v]),
            },
            {
              // PERMINTAAN Owner ("tab User & Hak Akses, aksi jadi titik
              // tiga juga"): lihat catatan lengkap di tabelKaryawan() di atas.
              key: "aksi", label: "Aksi", format: (_, r) => {
                const items = [
                  { label: "Kelola Izin", onClick: () => bukaModalIzinRole(r) },
                  {
                    label: "Ganti Nama", onClick: async () => {
                      const baru = prompt(`Nama baru untuk role "${r.nama}":`, r.nama);
                      if (!baru || !baru.trim() || baru.trim() === r.nama) return;
                      try {
                        await MugenApi.put(`/api/pengaturan/user-roles/${r.id}`, { nama: baru.trim() });
                        MugenUI.toast("Nama role diperbarui.", "success");
                        segarkanSemua();
                      } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
                    },
                  },
                  {
                    label: "Hapus", danger: true, onClick: async () => {
                      if (!(await MugenUI.confirmModal({ message: `Hapus role "${r.nama}"? Hanya bisa dihapus kalau sudah tidak ada akun yang memakainya.`, danger: true }))) return;
                      try {
                        await MugenApi.del(`/api/pengaturan/user-roles/${r.id}`);
                        MugenUI.toast("Role dihapus.", "success");
                        segarkanSemua();
                      } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
                    },
                  },
                ];
                const btnAksi = MugenUI.el("button", { type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical });
                btnAksi.addEventListener("click", (e) => {
                  e.stopPropagation();
                  MugenUI.bukaMenuAksi(btnAksi, items);
                });
                return btnAksi;
              },
            },
          ],
          roles,
        )]);
      }

      async function loadRoles(loadOpts = {}) {
        if (loadOpts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")) {
          const cached = _ambilDariCache("hak_akses_roles", MugenState.getUser().id);
          if (cached) {
            listBody.innerHTML = "";
            listBody.appendChild(tabelRoles(cached));
            return;
          }
        }
        // BUGFIX (posisi scroll berpindah ke atas setelah Simpan/Hapus
        // role): refreshInto() -- lihat catatan panjang di loadTiers()
        // di atas, pola SAMA PERSIS.
        await MugenUI.refreshInto(listBody, async () => {
          let roles;
          try {
            roles = await MugenApi.get("/api/pengaturan/user-roles");
          } catch (e) {
            return MugenUI.errorState(e.message);
          }
          _simpanKeCache("hak_akses_roles", MugenState.getUser().id, roles);
          MugenState.tandaiHalamanBersih("pengaturan");
          return tabelRoles(roles);
        }, { senyap: loadOpts.senyap === true, skeleton: { kind: "table", cols: 2, rows: 2 } });
      }

      btnTambah.addEventListener("click", async () => {
        errTambah.textContent = "";
        if (!inputNama.value.trim()) { errTambah.textContent = "Nama role tidak boleh kosong."; return; }
        try {
          await MugenUI.withButtonLoading(btnTambah, () => MugenApi.post("/api/pengaturan/user-roles", { nama: inputNama.value.trim() }));
          MugenUI.toast("Role ditambahkan.", "success");
          inputNama.value = "";
          segarkanSemua();
        } catch (e) {
          errTambah.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });

      await loadRoles(opts);
    }

    // ================= TAB: PROFIL (email akun Owner sendiri) =================
    // FITUR Email, Verifikasi Email, Lupa Kata Sandi -- item 5: tenant LAMA
    // (belum tentu punya email tersimpan sama sekali) menambahkan/mengubah
    // email di sini, TIDAK PERNAH memblokir login Owner-nya sendiri
    // (routers/pengaturan.py::ubah_email_profil() TIDAK PERNAH menyetel
    // blokir_sampai_verifikasi -- itu murni milik alur Registrasi mandiri).
    async function renderProfil(opts = {}, wadah = body) {
      const statusBox = MugenUI.el("div", { class: "tp-status" });
      const inputEmail = MugenUI.el("input", { type: "email", placeholder: "Email" });
      const errorBox = MugenUI.el("div", { class: "login-error" });
      const btnSimpan = MugenUI.el("button", { type: "button", class: "br-btn-garis" }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.pensil }), "Ubah Email"]);
      wadah.appendChild(MugenUI.el("div", { class: "card tp-kartu" }, [
        MugenUI.el("span", { class: "tp-ikon", html: MugenIcons.user }),
        MugenUI.el("span", { class: "tp-sekat" }),
        MugenUI.el("div", { class: "tp-isi" }, [
          MugenUI.el("h3", {}, "Profil Saya"),
          MugenUI.el("div", { class: "subtitle" }, "Kelola email akun untuk kebutuhan verifikasi dan lupa kata sandi."),
          MugenUI.el("label", { class: "bm-label", style: "margin-top:10px;" }, "Email Akun"),
          MugenUI.el("div", { class: "tp-email" }, [
            MugenUI.el("div", { class: "tp-email-input" }, MugenUI.selectIcon(MugenIcons.surat, inputEmail)),
            statusBox,
            MugenUI.el("span", { class: "tp-sekat tp-sekat--tipis" }),
            btnSimpan,
          ]),
          errorBox,
          MugenUI.el("div", { class: "bs-info pa-info" }, [
            MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
            MugenUI.el("span", {}, "Email digunakan untuk verifikasi akun dan proses lupa kata sandi. Akun tanpa email tersimpan tidak bisa memakai fitur Lupa Kata Sandi."),
          ]),
        ]),
      ]));

      async function muatUlang(loadOpts = {}) {
        let akun;
        const cached = loadOpts.bisaDariCache && !MugenState.halamanPerluRefresh("pengaturan")
          ? _ambilDariCache("profil", MugenState.getUser().id)
          : null;
        if (cached) {
          akun = cached;
        } else {
          try {
            akun = await MugenApi.get("/api/auth/me");
            _simpanKeCache("profil", MugenState.getUser().id, akun);
            MugenState.tandaiHalamanBersih("pengaturan");
          } catch (e) {
            statusBox.innerHTML = "";
            statusBox.appendChild(MugenUI.errorState(e.message));
            return;
          }
        }
        statusBox.innerHTML = "";
        inputEmail.value = akun.email || "";
        if (!akun.email) {
          statusBox.appendChild(MugenUI.el("span", { class: "tp-pil tp-pil--mati" }, "Belum ada email"));
          return;
        }
        statusBox.appendChild(MugenUI.el("span", { class: "tp-pil" + (akun.email_verified ? "" : " tp-pil--kuning") }, [
          MugenUI.el("span", { class: "tp-pil-ikon", html: akun.email_verified ? MugenIcons.checkCircle : MugenIcons.infoCircle }),
          akun.email_verified ? "Terverifikasi" : "Belum Terverifikasi",
        ]));
        if (!akun.email_verified) {
          const btnKirimUlang = MugenUI.el("button", { type: "button", class: "br-btn-abu" }, "Kirim Ulang Verifikasi");
          btnKirimUlang.addEventListener("click", async () => {
            try {
              const res = await MugenUI.withButtonLoading(btnKirimUlang,
                () => MugenApi.post("/api/pengaturan/profil/kirim-ulang-verifikasi", {}));
              MugenUI.toast(res.message || "Email verifikasi telah dikirim ulang.", "success", { force: true });
            } catch (e) {
              MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
            }
          });
          statusBox.appendChild(btnKirimUlang);
        }
      }

      btnSimpan.addEventListener("click", async () => {
        errorBox.textContent = "";
        const email = inputEmail.value.trim();
        if (!email) {
          errorBox.textContent = "Email tidak boleh kosong.";
          return;
        }
        try {
          await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put("/api/pengaturan/profil/email", { email }));
          MugenUI.toast("Email disimpan. Link verifikasi telah dikirim.", "success", { force: true });
          await muatUlang();
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });

      await muatUlang(opts);

      // FITUR Notifikasi Push: kartu terpisah, gagal diam-diam/tidak
      // ditampilkan sama sekali kalau backend belum enabled (VAPID_*
      // belum diisi Owner) atau browser tidak mendukung -- lihat
      // push_notif.js::renderCard().
      if (typeof MugenPushNotif !== "undefined") await MugenPushNotif.renderCard(wadah);
    }

    renderBody({ bisaDariCache: true });
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PagePengaturan begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PagePengaturan = PagePengaturan;
