// pages/superadmin.js — FONDASI Multi-Tenant Phase 2.1: Super Admin Dashboard
// Khusus akun role 'superadmin' (tenant_id=NULL, lihat auth_db.py/auth.py) --
// dirender router.js untuk SEMUA hash begitu login sebagai superadmin (lihat
// router.js, role ini selalu merender PageSuperadmin apa pun hash-nya).
//
// RESTRUKTURISASI TOTAL UI/UX Super Admin (PERMINTAAN Owner, REVISI): 8
// kelompok -- Dashboard, Manajemen Tenant, Paket & Billing, Keuangan,
// Payment Gateway, Website, Sales & Referral, Audit Log -- SEKARANG jadi
// link NYATA di sidebar app-shell biasa (lihat MENU_SUPERADMIN di nav.js),
// menggantikan "Kelola Tenant" (satu link lama) SEKALIGUS menggantikan
// percobaan pertama (sidebar/drawer custom self-contained di file ini,
// buatSaSidebarNav() -- SUDAH DIHAPUS, Owner eksplisit minta navigasi lewat
// sidebar app-shell yang sungguhan, bukan komponen terpisah di dalam
// konten halaman). render() di bawah membaca location.hash langsung untuk
// menentukan kelompok mana yang ditampilkan (lihat _activeKeyDariHash()) --
// SELURUH kartu/isi 8 kelompok TIDAK berubah dari percobaan pertama, murni
// mekanisme navigasinya yang diganti.

const PageSuperadmin = (() => {
  let _permissionTreeCache = null;
  async function _muatPermissionTreeSuperadmin() {
    if (_permissionTreeCache) return _permissionTreeCache;
    _permissionTreeCache = await MugenApi.get("/api/superadmin/billing/permission-tree");
    return _permissionTreeCache;
  }

  // FITUR Package Permission Tree (Work #2, diminta Owner): pola dropdown/
  // expand SAMA PERSIS pages/pengaturan.js::buildPermissionTreeUI() (Role
  // Owner tenant) -- diduplikasi di sini (bukan diimpor lintas modul,
  // konsisten dengan konvensi file ini) karena dipakai menggerbang PAKET,
  // bukan Role. Lihat docstring lengkap di pengaturan.js untuk perilaku
  // dropdown/cascade-uncheck-nya.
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

    function buildNode(node, target) {
      const row = MugenUI.el("label", { class: "perm-tree-row" });
      const cb = MugenUI.el("input", { type: "checkbox" });
      cb.checked = !!izinData[node.key];
      checkboxes[node.key] = cb;
      row.appendChild(cb);
      row.appendChild(MugenUI.el("span", {}, node.label));
      target.appendChild(row);

      const anakList = childrenOf[node.key] || [];
      if (!anakList.length) return;
      const anakBox = MugenUI.el("div", { class: "perm-tree-children",
        style: `margin-left:22px;${cb.checked ? "" : "display:none;"}` });
      target.appendChild(anakBox);
      for (const anak of anakList) buildNode(anak, anakBox);
      cb.addEventListener("change", () => {
        anakBox.style.display = cb.checked ? "" : "none";
        if (!cb.checked) {
          for (const keyKeturunan of semuaKeturunan(node.key)) {
            if (checkboxes[keyKeturunan]) checkboxes[keyKeturunan].checked = false;
          }
        }
      });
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

  // waktu audit log disimpan sebagai ISO "YYYY-MM-DDTHH:MM:SS" (lihat
  // superadmin_audit_db.py) -- formatTanggal() di ui.js hanya untuk tanggal
  // tanpa jam (split "-" saja), jadi dipakai formatter lokal kecil di sini.
  function formatWaktu(iso) {
    if (!iso) return "-";
    const [tanggal, jam] = iso.split("T");
    return `${MugenUI.formatTanggal(tanggal)} ${jam || ""}`.trim();
  }

  const AKSI_LABEL = {
    buat_tenant: "Buat Toko",
    aktifkan_tenant: "Aktifkan Toko",
    nonaktifkan_tenant: "Nonaktifkan Toko",
    hapus_tenant: "Hapus Toko",
    ubah_slug_tenant: "Ubah Slug Toko",
    // FONDASI Multi-Tenant Phase 3 (Subscription & Tenant Lifecycle).
    ubah_package_subscription: "Ubah Package Subscription",
    ubah_status_subscription: "Ubah Status Subscription",
    ubah_trial_subscription: "Ubah Trial Subscription",
    ubah_grace_subscription: "Ubah Grace Period Subscription",
    ubah_config_subscription: "Ubah Konfigurasi Subscription",
    buat_pembayaran_subscription: "Catat Pembayaran Subscription",
    ubah_status_pembayaran_subscription: "Ubah Status Pembayaran Subscription",
    // FONDASI Multi-Tenant Phase 4 (Billing & Payment Gateway).
    ubah_paket_billing: "Ubah Paket Billing",
    ubah_fitur_billing: "Ubah Fitur Billing",
    hapus_fitur_billing: "Hapus Fitur Billing",
    ubah_fitur_paket_billing: "Ubah Fitur Paket Billing",
    // Payment Gateway (booking publik, platform-wide).
    ubah_config_payment_gateway: "Ubah Konfigurasi Payment Gateway",
    // Payment Gateway Billing SaaS (platform-wide, TERPISAH dari Payment
    // Gateway booking di atas -- lihat catatan arsitektur di gateway_client_base.py).
    ubah_config_billing_gateway: "Ubah Konfigurasi Payment Gateway Billing SaaS",
    // FITUR WA Bot (Input Data & Rekap via WhatsApp, Fonnte).
    ubah_config_whatsapp_bot: "Ubah Konfigurasi WA Bot",
    ubah_status_whatsapp_bot: "Ubah Status WA Bot",
    ubah_tampilkan_potongan_keterlambatan_whatsapp_bot: "Ubah Tampilan Potongan Keterlambatan WA Bot",
    hapus_config_whatsapp_bot: "Hapus Konfigurasi WA Bot",
    // FITUR Program Afiliasi Sales/Marketing (sales_db.py, routers/sales.py).
    buat_akun_sales: "Buat Akun Sales",
    ubah_password_sales: "Ubah Password Sales",
    ubah_kode_referral: "Ubah Kode Referral",
    tempel_referral_tenant: "Tempel Kode Referral ke Tenant",
    ubah_status_komisi: "Ubah Status Komisi",
    buat_transaksi_lifetime: "Buat Transaksi Lifetime",
    ubah_status_lifetime: "Ubah Status Lifetime",
  };

  const LABEL_STATUS_INVOICE = {
    pending: "Menunggu Pembayaran", paid: "Berhasil", denied: "Ditolak",
    cancelled: "Dibatalkan", expired: "Kedaluwarsa",
  };
  const BADGE_STATUS_INVOICE = {
    pending: "badge-warning", paid: "badge-success", denied: "badge-danger",
    cancelled: "badge-danger", expired: "badge-danger",
  };

  const LABEL_PACKAGE_SUBS = { free: "Free", basic: "Basic", pro: "Pro", enterprise: "Enterprise" };
  const LABEL_STATUS_SUBS = {
    trial: "Trial", active: "Active",
    expired: "Expired", suspended: "Suspended", cancelled: "Cancelled",
  };
  const BADGE_STATUS_SUBS = {
    trial: "badge-libur", active: "badge-success",
    expired: "badge-danger", suspended: "badge-danger", cancelled: "badge-danger",
  };
  const LABEL_PAYMENT_STATUS = { pending: "Pending", paid: "Lunas", expired: "Kedaluwarsa", failed: "Gagal" };

  // RESTRUKTURISASI TOTAL UI/UX Super Admin (REVISI, PERMINTAAN Owner):
  // 8 kelompok sekarang jadi link NYATA di sidebar app-shell (lihat
  // MENU_SUPERADMIN di nav.js) -- hash-nya (#/dashboard, #/tenant, dst)
  // SENGAJA sama persis dengan `key` di SA_GROUP_KEYS/panelByKey di bawah,
  // supaya _activeKeyDariHash() bisa langsung memetakannya 1:1. Percobaan
  // PERTAMA (sidebar/drawer custom self-contained di file ini lewat
  // buatSaSidebarNav()) SUDAH DIHAPUS -- Owner eksplisit minta navigasi
  // lewat sidebar app-shell yang sungguhan, "Kelola Tenant" (satu link
  // lama) dihapus total dari nav.js, bukan sekadar disembunyikan.
  const SA_GROUP_KEYS = ["dashboard", "tenant", "paket", "keuangan", "pgw", "website", "sales", "audit"];

  // Hash SELAIN 8 di atas (mis. kalau user baru login & hash masih kosong/
  // "#/login") jatuh ke "dashboard" sebagai default -- SAMA seperti
  // router.js::shell() yang sudah memakai fallback "#/dashboard" yang sama
  // untuk MugenNav.render() (lihat activeHash di sana).
  function _activeKeyDariHash() {
    const seg = String(location.hash || "").replace(/^#\/?/, "");
    return SA_GROUP_KEYS.includes(seg) ? seg : "dashboard";
  }

  async function render(root) {
    root.innerHTML = "";
    root.appendChild(MugenUI.el("h1", {}, "Super Admin"));

    let tenantList = [];

    // RESTRUKTURISASI TOTAL UI/UX Super Admin: 8 kelompok (Dashboard/
    // Manajemen Tenant/Paket & Billing/Keuangan/Payment Gateway/Website/
    // Sales & Referral/Audit Log), navigasinya SEKARANG link sidebar
    // app-shell biasa (MENU_SUPERADMIN di nav.js) -- kelompok mana yang
    // ditampilkan ditentukan dari location.hash (lihat _activeKeyDariHash()
    // di atas dan pemanggilannya di bawah), BUKAN lagi toggle dari komponen
    // nav custom di file ini.
    const dashboardSummaryCard = MugenUI.el("div", { class: "card" });
    const formCard = MugenUI.el("div", { class: "card" });
    const listCard = MugenUI.el("div", { class: "card" });
    const subsConfigCard = MugenUI.el("div", { class: "card" });
    const subsManagerCard = MugenUI.el("div", { class: "card" });
    // FONDASI Multi-Tenant Phase 4: tiga kartu baru, TIDAK mengubah kartu
    // Phase 3 di atas sama sekali -- lihat billing_db.py/routers/billing.py.
    const billingPackagesCard = MugenUI.el("div", { class: "card" });
    const billingFeaturesCard = MugenUI.el("div", { class: "card" });
    const billingInvoicesCard = MugenUI.el("div", { class: "card" });
    // Payment Gateway Billing SaaS (platform-wide) -- TERPISAH TOTAL dari
    // kartu "Payment Gateway" (booking customer) di bawah: kredensial di
    // sini untuk Owner tenant membayar LANGGANAN platform, BUKAN untuk
    // customer membayar booking -- lihat billing_gateway_db.py.
    const billingGatewayCard = MugenUI.el("div", { class: "card" });
    // FONDASI Multi-Tenant Phase 5 (Landing Page SaaS) -- REVISI
    // Restrukturisasi Super Admin & Landing Page: fitur Testimonial DIHAPUS
    // TOTAL (lihat riwayat commit), landingFooterCard BARU (tagline footer).
    const landingFaqCard = MugenUI.el("div", { class: "card" });
    const landingContactCard = MugenUI.el("div", { class: "card" });
    const landingFooterCard = MugenUI.el("div", { class: "card" });
    // Payment Gateway (booking publik, platform-wide) -- TIDAK mengubah
    // kartu Billing SaaS (subsConfigCard/billing*Card) di atas sama sekali,
    // integrasi terpisah total (lihat payment_gateway_db.py).
    const paymentGatewayCard = MugenUI.el("div", { class: "card" });
    // Migrasi Faspay SNAP Advance: provider BARU, TERPISAH TOTAL dari kartu
    // "Payment Gateway" (Xpress v4) di atas -- lihat snap_advance_db.py.
    // Xpress v4 TETAP berjalan penuh selama masa transisi (kartu di atas
    // TIDAK disentuh), kartu ini murni TAMBAHAN untuk mengisi kredensial
    // SNAP Advance begitu tersedia dari Faspay.
    const snapAdvanceCard = MugenUI.el("div", { class: "card" });
    const auditCard = MugenUI.el("div", { class: "card" });
    // Implementasi Payment Gateway & Riwayat Transaksi Multi-Tenant: pusat
    // monitoring SELURUH transaksi platform (booking customer + langganan
    // SaaS), murni MEMBACA lewat transaction_report_db.py (lihat modul
    // itu), TIDAK menambah business logic baru sama sekali.
    //
    // RESTRUKTURISASI TOTAL UI/UX Super Admin: kelompok "Keuangan" PARENT
    // dengan 3 sub-tab yang TIDAK PERNAH tercampur -- "Riwayat Langganan
    // Tenant" (pembayaran tenant KE Rivoir, jenis=langganan), "Riwayat
    // Booking Tenant" (pembayaran customer KE tenant, jenis=booking), dan
    // "Settlement Faspay" (closing harian per tenant, digabung ke sini
    // dari tab "Settlement Faspay" yang sebelumnya terpisah). Dua yang
    // pertama MEMANGGIL endpoint yang sama (/api/superadmin/transactions,
    // sudah mendukung filter `jenis` sejak awal, lihat
    // transaction_report_db.py) tapi dengan `jenis` DIKUNCI per sub-tab
    // (bukan dropdown yang bisa diubah pengguna) -- supaya dua daftar ini
    // SECARA STRUKTUR tidak mungkin tercampur sama sekali, bukan cuma
    // kebetulan tidak dicampur di UI.
    const langgananSummaryCard = MugenUI.el("div", { class: "card" });
    const langgananCard = MugenUI.el("div", { class: "card" });
    // Settlement Faspay per Terminal (Tenant): monitoring closing SELURUH
    // tenant ("terminal" = tenant, keputusan eksplisit Owner) -- murni
    // MEMBACA lewat faspay_settlement_db.py (require_superadmin, lihat
    // routers/faspay_settlement_superadmin.py). SATU-SATUNYA aksi TULIS
    // Super Admin di sini: memicu rekonsiliasi H+1 (TIDAK PERNAH mengubah
    // data pengajuan awal terminal). Sub-tab ke-3 kelompok "Keuangan".
    const settlementCard = MugenUI.el("div", { class: "card" });
    const transferCard = MugenUI.el("div", { class: "card" });
    // FITUR Program Afiliasi Sales/Marketing (sales_db.py, routers/sales.py):
    // tiga kartu -- rekrut akun sales + daftar kode referral (persentase
    // komisi fleksibel, diedit lewat prompt() pola sama seperti "Ubah Slug"
    // di atas), transaksi Lisensi Lifetime (dicatat manual, lihat
    // docstring sales_db.py), dan daftar komisi lintas sales (toggle
    // status bayar).
    const salesCard = MugenUI.el("div", { class: "card" });
    const salesLifetimeCard = MugenUI.el("div", { class: "card" });
    const salesKomisiCard = MugenUI.el("div", { class: "card" });
    const salesKodeCard = MugenUI.el("div", { class: "card" });
    const salesLifetimeListCard = MugenUI.el("div", { class: "card" });

    const tabDashboard = MugenUI.el("div");
    const tabTenant = MugenUI.el("div", { style: "display:none;" });
    const tabPaket = MugenUI.el("div", { style: "display:none;" });
    const tabKeuangan = MugenUI.el("div", { style: "display:none;" });
    const tabPgw = MugenUI.el("div", { style: "display:none;" });
    const tabWebsite = MugenUI.el("div", { style: "display:none;" });
    const tabSales = MugenUI.el("div", { style: "display:none;" });
    const tabAudit = MugenUI.el("div", { style: "display:none;" });
    const panelByKey = { dashboard: tabDashboard, tenant: tabTenant, paket: tabPaket, keuangan: tabKeuangan, pgw: tabPgw, website: tabWebsite, sales: tabSales, audit: tabAudit };

    // RESTRUKTURISASI Super Admin (PERMINTAAN Owner): "Riwayat Transaksi"
    // (2 sub-tab lama) + "Settlement Faspay" (tab lama terpisah) DIGABUNG
    // jadi SATU kelompok "Keuangan" (3 sub-tab). "Riwayat Aksi"/Audit Log
    // (dulu numpang di tab Dashboard) SEKARANG kelompok sendiri. Isi/logic
    // tiap kartu TIDAK berubah -- murni dipindah wadahnya (navigasinya
    // sekarang sidebar app-shell, lihat MENU_SUPERADMIN di nav.js).

    // BUGFIX PERFORMA (LAZY LOADING, bagian 2/3 restrukturisasi Super
    // Admin -- PERMINTAAN Owner): SEBELUMNYA 19 loadXxx() dipanggil
    // berurutan (await satu-satu) di akhir render() ini, SEMUANYA fetch
    // sebelum kelompok mana pun sempat dibuka Super Admin. Sekarang data
    // HANYA kelompok yang sedang aktif (dari hash, lihat _activeKeyDariHash())
    // yang diambil (lihat pemanggilan muatKelompok(activeKey) paling bawah)
    // -- 7 kelompok lain TIDAK fetch sama sekali sampai Super Admin benar-
    // benar membuka link sidebar-nya (hashchange -> router.js merender
    // ulang PageSuperadmin dari nol dengan activeKey baru, lihat docstring
    // module-level di atas).
    //
    // _kelompokDimuat di sini HANYA berguna sebagai guard idempoten DALAM
    // satu render() (mis. kalau muatKelompok() dipanggil dobel) -- karena
    // setiap navigasi antar-kelompok SEKARANG selalu memicu render() baru
    // dari nol (closure/Set ini TIDAK bertahan lintas navigasi lagi, beda
    // dari percobaan pertama yang murni toggle display dalam satu render()
    // yang sama). Ini BUKAN regresi: switch kelompok tetap hanya fetch
    // data kelompok tujuan (bukan fetch ulang SEMUA kelompok), hanya saja
    // sekarang konsisten dengan cara navigasi halaman lain di app ini
    // (re-render penuh tiap pindah hash, lihat router.js::shell()).
    //
    // Banyak tempat lain di file ini (di luar fungsi ini) memanggil
    // loadXxx() LANGSUNG setelah sebuah aksi (mis. buat tenant baru -> ikut
    // memanggil loadAuditLog() supaya baris baru langsung kelihatan) --
    // panggilan LANGSUNG itu SENGAJA TIDAK diubah (tetap selalu fetch
    // ulang, itu memang tujuannya -- refresh setelah mutasi) dan TIDAK
    // ikut menandai _kelompokDimuat di sini.
    const _kelompokDimuat = new Set();
    // loadTenantList() dipakai DUA kelompok sekaligus (Dashboard -- lewat
    // renderDashboardSummary() yang dipanggilnya sendiri -- dan Manajemen
    // Tenant -- tabel lengkap) -- dibungkus idempoten di sini supaya kalau
    // salah satu kelompok sudah memicunya, kelompok satunya tidak fetch
    // ulang. (Pemanggilan LANGSUNG loadTenantList() di tempat lain, SETELAH
    // mutasi, TETAP tidak lewat sini -- sama seperti catatan di atas.)
    let _tenantListPromise = null;
    function _pastikanTenantListDimuat() {
      if (!_tenantListPromise) _tenantListPromise = loadTenantList();
      return _tenantListPromise;
    }

    async function muatKelompok(key) {
      if (_kelompokDimuat.has(key)) return;
      _kelompokDimuat.add(key);
      if (key === "dashboard") {
        await _pastikanTenantListDimuat();
      } else if (key === "tenant") {
        await _pastikanTenantListDimuat();
        await loadSubsConfig();
      } else if (key === "paket") {
        await loadBillingPackages();
        await loadBillingFeatures();
        await loadBillingInvoices();
      } else if (key === "keuangan") {
        await loadTransaksi();
        await muatSettlement();
        await muatTransfer();
      } else if (key === "pgw") {
        await loadBillingGatewayConfig();
        await loadPaymentGatewayConfig();
        await loadSnapAdvanceConfig();
      } else if (key === "website") {
        await loadLandingFaq();
        await loadLandingContact();
        await loadLandingFooter();
      } else if (key === "sales") {
        await loadKodeReferral();
        await loadTenantOptionsLifetime();
        await loadLifetimePaketOptions();
        await loadLifetimeChannelOptions();
        await loadLifetimeList();
        await loadSalesKomisi();
      } else if (key === "audit") {
        await loadAuditLog();
      }
    }

    // Kelompok aktif ditentukan dari hash URL (link sidebar app-shell,
    // lihat MENU_SUPERADMIN di nav.js) -- hanya panel ini yang ditampilkan
    // & dimuat datanya, 7 panel lain TETAP dibangun (murni DOM, tanpa
    // fetch) supaya switch Keuangan<->sub-tab/konten kartu lain TIDAK perlu
    // ditulis ulang dari percobaan pertama, hanya visibility-nya yang beda.
    const activeKey = _activeKeyDariHash();
    for (const k in panelByKey) panelByKey[k].style.display = k === activeKey ? "" : "none";
    root.appendChild(tabDashboard);
    root.appendChild(tabTenant);
    root.appendChild(tabPaket);
    root.appendChild(tabKeuangan);
    root.appendChild(tabPgw);
    root.appendChild(tabWebsite);
    root.appendChild(tabSales);
    root.appendChild(tabAudit);

    tabDashboard.appendChild(dashboardSummaryCard);
    tabTenant.appendChild(MugenUI.el("div", { class: "rf-judul-halaman" }, [
      MugenUI.el("span", { class: "rf-judul-ikon", html: MugenIcons.toko || "" }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Manajemen Tenant"),
        MugenUI.el("div", { class: "subtitle" }, "Kelola semua toko (tenant) yang menggunakan Rivoir, termasuk data akses, langganan, dan pengaturan pembayaran."),
      ]),
    ]));
    tabTenant.appendChild(subsConfigCard);
    tabTenant.appendChild(listCard);
    tabTenant.appendChild(formCard);
    tabTenant.appendChild(subsManagerCard);
    tabPaket.appendChild(MugenUI.el("div", { class: "rf-judul-halaman" }, [
      MugenUI.el("span", { class: "rf-judul-ikon", html: MugenIcons.calendar || "" }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Paket & Billing"),
        MugenUI.el("div", { class: "subtitle" }, "Kelola paket langganan Rivoir, katalog fitur, serta monitoring pembayaran seluruh toko (tenant)."),
      ]),
    ]));
    const billingEditCard = MugenUI.el("div", { class: "card rf-pk-edit-kartu" });
    tabPaket.appendChild(MugenUI.el("div", { class: "rf-pk-grid" }, [
      MugenUI.el("div", { class: "rf-pk-kiri" }, [billingPackagesCard, billingFeaturesCard]),
      billingEditCard,
    ]));
    tabPaket.appendChild(billingInvoicesCard);
    tabWebsite.appendChild(MugenUI.el("div", { class: "rf-judul-halaman" }, [
      MugenUI.el("span", { class: "rf-judul-ikon", html: MugenIcons.monitor || "" }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Pengaturan Website"),
        MugenUI.el("div", { class: "subtitle" }, "Kelola konten website Rivoir (landing page), termasuk FAQ, kontak, dan footer."),
      ]),
    ]));
    tabWebsite.appendChild(landingFaqCard);
    tabWebsite.appendChild(MugenUI.el("div", { class: "rf-web-grid2" }, [landingContactCard, landingFooterCard]));
    tabPgw.appendChild(billingGatewayCard);
    tabPgw.appendChild(paymentGatewayCard);
    tabPgw.appendChild(snapAdvanceCard);
    tabAudit.appendChild(auditCard);

    const trxSubLangganan = MugenUI.el("div");
    const trxSubSettlement = MugenUI.el("div", { style: "display:none;" });
    const trxSubTransfer = MugenUI.el("div", { style: "display:none;" });
    const trxSubPanelByKey = { langganan: trxSubLangganan, settlement: trxSubSettlement, transfer: trxSubTransfer };
    const trxSubTabsCtl = MugenUI.tabs(
      [
        { key: "langganan", label: "Riwayat Langganan Tenant" },
        { key: "settlement", label: "Rekap Payment Gateway" },
        { key: "transfer", label: "Transfer ke Tenant" },
      ],
      { onChange: (key) => { for (const k in trxSubPanelByKey) trxSubPanelByKey[k].style.display = k === key ? "" : "none"; } },
    );
    tabKeuangan.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-bottom:8px;" },
      "Langganan SaaS tenant KE Rivoir, rekap pembayaran online customer (booking dan kasir) per hari, dan transfer ke tenant. Masing-masing terpisah."));
    tabKeuangan.appendChild(trxSubTabsCtl.bar);
    tabKeuangan.appendChild(trxSubLangganan);
    tabKeuangan.appendChild(trxSubSettlement);
    tabKeuangan.appendChild(trxSubTransfer);
    // Indikator sub-tab "Keuangan" dihitung dari offsetWidth/offsetLeft --
    // 0 kalau parent-nya (tabKeuangan) masih display:none saat pertama
    // dirender (lihat MugenUI.tabs()), jadi WAJIB dihitung ulang tepat saat
    // panel ini baru terlihat (activeKey === "keuangan").
    if (activeKey === "keuangan") requestAnimationFrame(trxSubTabsCtl.moveIndicator);
    trxSubLangganan.appendChild(langgananSummaryCard);
    trxSubLangganan.appendChild(langgananCard);
    trxSubSettlement.appendChild(settlementCard);
    trxSubTransfer.appendChild(transferCard);

    tabSales.appendChild(MugenUI.el("div", { class: "rf-judul-halaman" }, [
      MugenUI.el("span", { class: "rf-judul-ikon", html: MugenIcons.penggunaGanda || "" }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Sales & Referral"),
        MugenUI.el("div", { class: "subtitle" }, "Kelola akun sales, kode referral, pembelian lifetime license, dan komisi penjualan."),
      ]),
    ]));
    tabSales.appendChild(MugenUI.el("div", { class: "rf-banner-info" }, [
      MugenUI.el("span", { class: "rf-banner-ikon", html: MugenIcons.infoCircle || "" }),
      MugenUI.el("div", {}, [
        MugenUI.el("div", {}, "Fitur ini digunakan untuk mengelola tim sales, referral, transaksi pembelian lifetime, dan komisi."),
        MugenUI.el("div", {}, "Komisi diberikan berdasarkan jenis transaksi: Pendaftaran Baru, Perpanjangan, dan Lifetime License."),
      ]),
    ]));
    // Baris 1: Sales (buat akun + daftar kode referral).
    tabSales.appendChild(MugenUI.el("div", { class: "rf-sales-grid" }, [salesCard, salesKodeCard]));
    // Baris 2: bagian "Lifetime License" (pembelian + riwayat), diberi judul sendiri
    // supaya jelas terlihat walau digabung di halaman Sales & Referral.
    tabSales.appendChild(MugenUI.el("div", { class: "rf-judul-halaman rf-judul-seksi" }, [
      MugenUI.el("span", { class: "rf-judul-ikon", html: MugenIcons.mahkota || "" }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Lifetime License"),
        MugenUI.el("div", { class: "subtitle" }, "Penjualan lisensi permanen (beli putus) ke tenant, beserta riwayat transaksinya."),
      ]),
    ]));
    tabSales.appendChild(MugenUI.el("div", { class: "rf-sales-grid" }, [salesLifetimeCard, salesLifetimeListCard]));
    // Baris 3: komisi sales (lebar penuh).
    tabSales.appendChild(MugenUI.el("div", { class: "rf-sales-grid rf-sales-grid--penuh" }, [salesKomisiCard]));

    // ---------------------------------------------------------------
    // 0. DASHBOARD -- Ringkasan Sistem (murni dihitung dari data yang SUDAH
    // dimuat tab Tenant di bawah/loadTenantList() -- TIDAK ada endpoint
    // baru sama sekali, lihat catatan restrukturisasi di atas).
    // ---------------------------------------------------------------
    dashboardSummaryCard.appendChild(MugenUI.el("h2", {}, "Ringkasan Sistem"));
    // POLISH VISUAL (bagian 3/3 restrukturisasi Super Admin): pola
    // ".sp-stats"/".sp-stat-tile" yang sudah dipakai dashboard Owner
    // (dashboard_owner.js) -- REUSE CSS yang sudah ada (style.css:
    // ~1100-1133), bukan grid flex polos "row" lama.
    const dashboardSummaryBody = MugenUI.el("div", { class: "sp-stats", style: "margin-top:12px;" });
    dashboardSummaryCard.appendChild(dashboardSummaryBody);

    function statTile(label, value, sub, warna) {
      return MugenUI.el("div", { class: `sp-stat-tile card--${warna}` }, [
        MugenUI.el("div", { class: "sp-stat-label" }, label),
        MugenUI.el("div", { class: "sp-stat-value" }, String(value)),
        ...(sub ? [MugenUI.el("div", { class: "sp-stat-sub" }, sub)] : []),
      ]);
    }

    function renderDashboardSummary() {
      dashboardSummaryBody.innerHTML = "";
      const totalToko = tenantList.length;
      const tokoAktif = tenantList.filter((t) => t.status === "aktif").length;
      const totalOwner = tenantList.reduce((n, t) => n + (t.jumlah_owner || 0), 0);
      const totalUser = tenantList.reduce((n, t) => n + (t.jumlah_user || 0), 0);
      dashboardSummaryBody.appendChild(statTile("Total Toko", totalToko, null, "blue"));
      dashboardSummaryBody.appendChild(statTile("Toko Aktif", tokoAktif,
        totalToko ? `${Math.round((tokoAktif / totalToko) * 100)}% dari total` : null, "green"));
      dashboardSummaryBody.appendChild(statTile("Total Owner", totalOwner, null, "orange"));
      dashboardSummaryBody.appendChild(statTile("Total User", totalUser, null, "purple"));
    }

    // ---------------------------------------------------------------
    // 1. DAFTAR TENANT
    // ---------------------------------------------------------------
    const btnBukaFormToko = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks" },
      [MugenUI.el("span", { class: "rf-btn-ikon", html: MugenIcons.plus || "+" }), "Buat Toko Baru"]);
    listCard.appendChild(MugenUI.el("div", { class: "rf-riwayat-kepala" }, [MugenUI.el("h2", {}, "Daftar Toko"), btnBukaFormToko]));
    const listBody = MugenUI.el("div");
    listCard.appendChild(listBody);
    formCard.style.display = "none";
    btnBukaFormToko.addEventListener("click", () => {
      formCard.style.display = formCard.style.display === "none" ? "" : "none";
      if (formCard.style.display !== "none") formCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    let tenantAktifId = null;

    const PILL_STATUS_SUBS = {
      trial: "rf-pill--kuning", active: "rf-pill--hijau",
      expired: "rf-pill--merah", suspended: "rf-pill--merah", cancelled: "rf-pill--abu",
    };

    // Tautan (tampil tanpa https://) + tombol salin.
    function tenantLinkSalin(url, pesan) {
      if (!url) return MugenUI.el("span", { class: "subtitle" }, "Belum dibuat");
      const btn = MugenUI.el("button", { type: "button", class: "rf-ikon-btn", title: "Salin", "aria-label": "Salin", html: MugenIcons.salin || "⧉" });
      btn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(url); MugenUI.toast(pesan, "success"); }
        catch (e) { MugenUI.toast("Gagal menyalin otomatis -- salin manual dari tautan.", "error"); }
      });
      return MugenUI.el("div", { class: "rf-link-salin" }, [
        MugenUI.el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, url.replace(/^https?:\/\//, "")), btn,
      ]);
    }

    async function ubahStatusTenant(t, menujuAktif) {
      const statusBaru = menujuAktif ? "aktif" : "nonaktif";
      if (!(await MugenUI.confirmModal({ message: `${menujuAktif ? "Aktifkan" : "Nonaktifkan"} toko "${t.nama_barbershop}"?`, danger: !menujuAktif }))) return false;
      try {
        await MugenApi.put(`/api/superadmin/tenants/${t.id}/status`, { status: statusBaru });
        MugenUI.toast("Status toko diperbarui.", "success");
        loadTenantList();
        loadAuditLog();
        return true;
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        return false;
      }
    }

    // Saklar Aktif/Nonaktif: kembali ke posisi semula kalau dibatalkan/gagal.
    function tenantSwitchStatus(t) {
      const cb = MugenUI.el("input", { type: "checkbox", role: "switch", "aria-label": `Status toko ${t.nama_barbershop}` });
      cb.checked = t.status === "aktif";
      cb.addEventListener("change", async () => {
        const diminta = cb.checked;
        cb.disabled = true;
        const ok = await ubahStatusTenant(t, diminta);
        if (!ok) cb.checked = !diminta;
        cb.disabled = false;
      });
      return MugenUI.el("label", { class: "rf-switch-baris" }, [
        MugenUI.el("span", { class: "rf-switch" }, [cb, MugenUI.el("span", { class: "rf-switch-geser" })]),
        MugenUI.el("span", {}, t.status === "aktif" ? "Aktif" : "Nonaktif"),
      ]);
    }

    // Ubah slug (subdomain dashboard/login/booking utama). Perubahan langsung
    // berdampak (URL lama berhenti berfungsi), jadi minta konfirmasi jelas.
    async function ubahSlugTenant(t, tombol) {
      const slugBaru = prompt(
        `Ganti subdomain toko "${t.nama_barbershop}" -- URL lama (${t.slug}.rivoirsett.com) akan BERHENTI berfungsi begitu disimpan. Masukkan slug baru:`,
        t.slug,
      );
      if (slugBaru === null) return;
      if (!slugBaru.trim() || slugBaru.trim().toLowerCase() === t.slug.trim().toLowerCase()) return;
      try {
        await MugenUI.withButtonLoading(tombol,
          () => MugenApi.put(`/api/superadmin/tenants/${t.id}/slug`, { slug: slugBaru.trim() }));
        MugenUI.toast("Slug toko diperbarui.", "success", { force: true });
        loadTenantList();
        loadAuditLog();
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error", { force: true });
      }
    }

    // Hapus tenant: PERMANEN. Konfirmasi dua lapis (ketik ulang slug).
    async function hapusTenant(t, tombol) {
      const ketik = prompt(
        `PERMANEN, TIDAK BISA DIBATALKAN. Ini akan menghapus toko "${t.nama_barbershop}" beserta SELURUH datanya (user, barber, booking, transaksi, dst).\n\nKetik ulang slug toko ini untuk konfirmasi: ${t.slug}`,
      );
      if (ketik === null) return;
      if (ketik.trim().toLowerCase() !== t.slug.trim().toLowerCase()) {
        MugenUI.toast("Slug tidak cocok -- penghapusan dibatalkan.", "error", { force: true });
        return;
      }
      try {
        await MugenUI.withButtonLoading(tombol,
          () => MugenApi.del(`/api/superadmin/tenants/${t.id}`, { konfirmasi_slug: ketik.trim() }));
        MugenUI.toast(`Toko "${t.nama_barbershop}" dihapus permanen.`, "success", { force: true });
        if (tenantAktifId === t.id) { tenantAktifId = null; subsManagerBody.innerHTML = ""; }
        loadTenantList();
        loadAuditLog();
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error", { force: true });
      }
    }

    function pilihTenant(t) {
      tenantAktifId = t.id;
      subsManagerBody.innerHTML = "";
      renderSubscriptionManager(t);
      loadTenantList();
      subsManagerCard.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    // Menu "..." per baris: Ubah Slug, Kelola Langganan, Hapus.
    function tenantMenuAksi(t) {
      const tombol = MugenUI.el("button", { type: "button", class: "rf-ikon-btn rf-ikon-btn--kotak", "aria-label": `Aksi ${t.nama_barbershop}`, "aria-haspopup": "menu" }, "⋯");
      const menu = MugenUI.el("div", { class: "rf-menu", role: "menu" });
      const item = (ikon, teks, aksi, bahaya) => {
        const b = MugenUI.el("button", { type: "button", role: "menuitem", class: "rf-menu-item" + (bahaya ? " rf-menu-item--bahaya" : "") },
          [MugenUI.el("span", { class: "rf-btn-ikon", html: MugenIcons[ikon] || "" }), teks]);
        b.addEventListener("click", () => { tutup(); aksi(b); });
        return b;
      };
      menu.appendChild(item("pensil", "Ubah Slug", (b) => ubahSlugTenant(t, b)));
      menu.appendChild(item("calendar", "Kelola Langganan", () => pilihTenant(t)));
      menu.appendChild(item("sampah", "Hapus", (b) => hapusTenant(t, b), true));
      const tutupLuar = (e) => { if (!menu.contains(e.target) && e.target !== tombol) tutup(); };
      function tutup() { menu.classList.remove("buka"); menu.remove(); document.removeEventListener("click", tutupLuar, true); }
      tombol.addEventListener("click", () => {
        if (menu.classList.contains("buka")) return tutup();
        document.querySelectorAll(".rf-menu.buka").forEach((m) => m.remove());
        document.body.appendChild(menu);   // dipasang di body: tidak terpengaruh transform/overflow induk
        const r = tombol.getBoundingClientRect();   // posisi tetap: tidak terpotong gulir tabel
        menu.style.top = `${Math.min(r.bottom + 4, window.innerHeight - 150)}px`;
        menu.style.left = `${Math.max(8, r.right - 190)}px`;
        menu.classList.add("buka");
        document.addEventListener("click", tutupLuar, true);
        window.addEventListener("scroll", tutup, { once: true, capture: true });
      });
      return MugenUI.el("div", { class: "rf-menu-aksi" }, [tombol]);
    }

    // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade,
    // TIDAK menghapus baris lama sebelum data baru siap -- mencegah posisi
    // scroll melompat ke atas saat refresh dipicu aksi seperti Aktifkan/
    // Nonaktifkan/Ubah Slug/Hapus) menggantikan pola innerHTML="" manual.
    async function loadTenantList() {
      await MugenUI.refreshInto(listBody, async () => {
        try {
          const [tenants, subs, potonganMap] = await Promise.all([
            MugenApi.get("/api/superadmin/tenants"),
            MugenApi.get("/api/superadmin/subscriptions"),
            MugenApi.get("/api/superadmin/transfer-tenant/potongan").catch(() => ({})),
          ]);
          const subsByTenantId = {};
          for (const s of subs) subsByTenantId[s.tenant_id] = s;
          tenantList = tenants.map((t) => ({
            ...t, subscription: subsByTenantId[t.id] || null, potongan_transfer_persen: potonganMap[String(t.id)] || 0,
          }));
          renderDashboardSummary();
          return MugenUI.buildTable(
          [
            {
              key: "nama_barbershop", label: "Toko (Barbershop)", format: (v, t) => MugenUI.el("div", { class: "rf-toko" }, [
                MugenUI.el("span", { class: "rf-toko-ikon", html: MugenIcons.toko || "" }),
                MugenUI.el("div", {}, [
                  MugenUI.el("div", { class: "rf-sel-utama" }, v || "-"),
                  MugenUI.el("div", { class: "rf-sel-kecil" }, `Owner: ${t.owner_username || "-"}`),
                ]),
              ]),
            },
            { key: "slug", label: "Slug", format: (v) => MugenUI.el("span", { class: "rf-slug" }, v) },
            { key: "website_url", label: "Alamat Website", format: (v) => tenantLinkSalin(v, "Alamat website disalin.") },
            { key: "booking_url", label: "URL Booking", format: (v) => tenantLinkSalin(v, "Booking URL disalin.") },
            {
              key: "subscription", label: "Paket / Status", format: (v) => {
                if (!v) return MugenUI.el("span", { class: "subtitle" }, "belum ada");
                return MugenUI.el("div", {}, [
                  MugenUI.el("div", { class: "rf-pill-baris" }, [
                    MugenUI.el("span", { class: "rf-pill rf-pill--ungu" }, LABEL_PACKAGE_SUBS[v.package] || v.package),
                    MugenUI.el("span", { class: "rf-pill " + (PILL_STATUS_SUBS[v.status] || "rf-pill--abu") }, LABEL_STATUS_SUBS[v.status] || v.status),
                  ]),
                  ...(v.periode_selesai ? [MugenUI.el("div", { class: "rf-sel-kecil" }, `s/d ${MugenRekapFaspay.tanggalSingkat(v.periode_selesai.split("T")[0])}`)] : []),
                ]);
              },
            },
            { key: "potongan_transfer_persen", label: "Potongan Transfer", format: (v) => `${v || 0}%` },
            {
              key: "jumlah_owner", label: "User", format: (_, t) => MugenUI.el("div", { class: "rf-user-sel" }, [
                MugenUI.el("span", { class: "rf-user-ikon", html: MugenIcons.user || "" }),
                MugenUI.el("div", {}, [MugenUI.el("div", {}, `Owner: ${t.jumlah_owner ?? 0}`), MugenUI.el("div", {}, `User: ${t.jumlah_user ?? 0}`)]),
              ]),
            },
            { key: "status", label: "Status", format: (v, t) => tenantSwitchStatus(t) },
            { key: "aksi", label: "Aksi", format: (_, t) => tenantMenuAksi(t) },
          ],
          tenantList,
          {
            emptyText: "Belum ada toko.",
            rowClass: (t) => (t.id === tenantAktifId ? "rf-baris-aktif" : ""),
            onRowClick: (t, tr, e) => {
              if (e.target.closest("button, a, input, label, .rf-menu-aksi, .rf-menu")) return;
              pilihTenant(t);
            },
          },
          );
        } catch (e) {
          return MugenUI.errorState(e.message);
        }
      }, { skeleton: { kind: "table", cols: 7, rows: 4 } });
    }

    // ---------------------------------------------------------------
    // 2. BUAT TOKO BARU (+ akun Owner pertamanya)
    // ---------------------------------------------------------------
    formCard.appendChild(MugenUI.el("h2", {}, "Buat Toko Baru"));
    const inputSlug = MugenUI.el("input", { type: "text", placeholder: "slug-toko (huruf kecil, tanpa spasi)" });
    const inputNama = MugenUI.el("input", { type: "text", placeholder: "Nama Barbershop" });
    const inputOwnerUsername = MugenUI.el("input", { type: "text", placeholder: "Username Owner", autocomplete: "off" });
    const inputOwnerPassword = MugenUI.el("input", { type: "password", placeholder: "Password Owner (min. 4 karakter)", autocomplete: "new-password" });
    const btnBuatTenant = MugenUI.el("button", { class: "btn-primary" }, "Buat Toko");
    const formError = MugenUI.el("div", { class: "login-error" });

    formCard.appendChild(MugenUI.el("label", {}, "Slug"));
    formCard.appendChild(inputSlug);
    formCard.appendChild(MugenUI.el("label", {}, "Nama Barbershop"));
    formCard.appendChild(inputNama);
    formCard.appendChild(MugenUI.el("label", {}, "Username Owner"));
    formCard.appendChild(inputOwnerUsername);
    formCard.appendChild(MugenUI.el("label", {}, "Password Owner"));
    formCard.appendChild(inputOwnerPassword);
    formCard.appendChild(formError);
    formCard.appendChild(MugenUI.el("div", { class: "row", style: "flex:none;margin-top:12px;" }, [btnBuatTenant]));

    btnBuatTenant.addEventListener("click", async () => {
      formError.textContent = "";
      const slug = inputSlug.value.trim().toLowerCase();
      const nama = inputNama.value.trim();
      const ownerUsername = inputOwnerUsername.value.trim();
      const ownerPassword = inputOwnerPassword.value;
      if (!slug || !nama || !ownerUsername || !ownerPassword) {
        formError.textContent = "Semua field wajib diisi.";
        return;
      }
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnBuatTenant, () => MugenApi.post("/api/superadmin/tenants", {
          slug, nama_barbershop: nama,
          owner_username: ownerUsername, owner_password: ownerPassword,
        }));
        // Aksi besar/konfirmasi penting (pembuatan tenant baru) -- toast
        // sukses SENGAJA ditampilkan (force:true), lihat whitelist di ui.js.
        MugenUI.toast("Toko baru dibuat.", "success", { force: true });
        inputSlug.value = "";
        inputNama.value = "";
        inputOwnerUsername.value = "";
        inputOwnerPassword.value = "";
        loadTenantList();
        loadAuditLog();
      } catch (e) {
        formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // ---------------------------------------------------------------
    // 3. KONFIGURASI SUBSCRIPTION (platform-wide, FONDASI Multi-Tenant Phase 3)
    // ---------------------------------------------------------------
    subsConfigCard.className = "rf-bar-global";
    const inputTrialHari = MugenUI.el("input", { type: "number", min: "1", "aria-label": "Durasi trial default (hari)" });
    const btnSimpanConfig = MugenUI.el("button", { type: "button", class: "rf-btn-utama" }, "Simpan");
    const configError = MugenUI.el("div", { class: "login-error" });
    subsConfigCard.appendChild(MugenUI.el("span", { class: "rf-judul-ikon rf-judul-ikon--kecil", html: MugenIcons.setting || "" }));
    subsConfigCard.appendChild(MugenUI.el("div", {}, [
      MugenUI.el("div", { class: "rf-sel-utama" }, "Pengaturan Global"),
      MugenUI.el("div", { class: "rf-sel-kecil" }, "Berlaku untuk semua toko baru."),
    ]));
    subsConfigCard.appendChild(MugenUI.el("div", { class: "rf-bar-global-isi" }, [
      MugenUI.el("strong", {}, "Durasi Trial Default"), inputTrialHari, MugenUI.el("span", {}, "hari"), btnSimpanConfig,
    ]));
    subsConfigCard.appendChild(configError);

    async function loadSubsConfig() {
      try {
        const cfg = await MugenApi.get("/api/superadmin/subscriptions/config");
        inputTrialHari.value = cfg.trial_hari;
      } catch (e) { configError.textContent = e.message; }
    }
    btnSimpanConfig.addEventListener("click", async () => {
      configError.textContent = "";
      try {
        // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading().
        await MugenUI.withButtonLoading(btnSimpanConfig, () => MugenApi.put("/api/superadmin/subscriptions/config", {
          trial_hari: parseInt(inputTrialHari.value, 10) || null,
        }));
        MugenUI.toast("Konfigurasi Subscription disimpan.", "success");
        loadAuditLog();
      } catch (e) {
        configError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // ---------------------------------------------------------------
    // 4. KELOLA SUBSCRIPTION PER TOKO (FONDASI Multi-Tenant Phase 3)
    // ---------------------------------------------------------------
    subsManagerCard.appendChild(MugenUI.el("h2", {}, "Detail Toko"));
    const subsManagerBody = MugenUI.el("div", {}, "Klik salah satu toko di Daftar Toko di atas untuk melihat detail dan mengelola langganannya.");
    subsManagerCard.appendChild(subsManagerBody);

    // REVISI UI/UX Premium: skeleton menggantikan teks "Memuat...".
    // BUGFIX (scroll melompat ke atas setelah aksi Simpan Package/Status/
    // Trial/Reset Subscription -- fungsi ini memanggil dirinya sendiri
    // lagi di akhir tiap aksi itu): skeleton HANYA dipasang kalau panel
    // ini BENAR-BENAR masih kosong (pemuatan pertama/ganti tenant) --
    // pemanggilan ulang (recursive call setelah aksi berhasil) membiarkan
    // konten LAMA tetap tampil penuh sampai data baru siap, baru ditukar
    // sekaligus (synchronous) di bawah -- mencegah tinggi panel menyusut
    // sesaat lalu browser mengklem scroll turun, pola sama persis
    // refreshInto() di ui.js.
    async function renderSubscriptionManager(tenant) {
      const sudahAdaIsi = subsManagerBody.children.length > 0;
      if (!sudahAdaIsi) {
        subsManagerBody.innerHTML = "";
        subsManagerBody.appendChild(MugenUI.skeleton("card", { lines: 3 }));
      }
      let sub;
      try {
        sub = await MugenApi.get(`/api/superadmin/subscriptions/${tenant.id}`);
      } catch (e) {
        subsManagerBody.innerHTML = "";
        subsManagerBody.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
        return;
      }
      // ===== Tata letak: kartu toko di kiri, tab pengelolaan di kanan =====
      const _ik = (n, k = "rf-btn-ikon") => MugenUI.el("span", { class: k, html: MugenIcons[n] || "" });
      const dataToko = tenantList.find((x) => x.id === tenant.id) || tenant;
      const panelKelola = MugenUI.el("div");
      const panelVA = MugenUI.el("div", { style: "display:none;" });
      const panelBayar = MugenUI.el("div", { style: "display:none;" });
      const panelPerKunci = { kelola: panelKelola, va: panelVA, bayar: panelBayar };
      const barTabToko = MugenUI.el("div", { class: "rf-tab-bar", role: "tablist" });
      const tombolTabToko = {};
      for (const [kunci, label] of [["kelola", "Kelola Langganan"], ["va", "Pembayaran Manual (VA)"], ["bayar", "Pengaturan Pembayaran"]]) {
        const b = MugenUI.el("button", { type: "button", class: "rf-tab" + (kunci === "kelola" ? " aktif" : ""), role: "tab" }, label);
        b.addEventListener("click", () => {
          for (const k of Object.keys(panelPerKunci)) { panelPerKunci[k].style.display = k === kunci ? "" : "none"; tombolTabToko[k].classList.toggle("aktif", k === kunci); }
        });
        tombolTabToko[kunci] = b;
        barTabToko.appendChild(b);
      }

      const barisInfo = (ikon, label, isi) => MugenUI.el("div", { class: "rf-toko-info-baris" }, [
        _ik(ikon, "rf-toko-info-ikon"), MugenUI.el("div", {}, [MugenUI.el("div", { class: "rf-kecil" }, label), isi]),
      ]);
      const linkBuka = (url, pesan) => {
        if (!url) return MugenUI.el("span", { class: "subtitle" }, "Belum dibuat");
        const buka = MugenUI.el("a", { href: url, target: "_blank", rel: "noopener noreferrer", class: "rf-ikon-btn", title: "Buka", "aria-label": "Buka", html: MugenIcons.tautanLuar || "↗" });
        const wrap = tenantLinkSalin(url, pesan);
        wrap.appendChild(buka);
        return wrap;
      };
      const kartuKiri = MugenUI.el("div", { class: "rf-toko-kiri" }, [
        MugenUI.el("div", { class: "rf-toko-kepala" }, [
          _ik("toko", "rf-judul-ikon"),
          MugenUI.el("div", {}, [
            MugenUI.el("h3", {}, tenant.nama_barbershop),
            MugenUI.el("span", { class: "rf-pill " + (dataToko.status === "aktif" ? "rf-pill--hijau" : "rf-pill--abu") }, dataToko.status === "aktif" ? "Aktif" : "Nonaktif"),
          ]),
        ]),
        barisInfo("website", "Alamat Website", linkBuka(dataToko.website_url, "Alamat website disalin.")),
        barisInfo("tag", "URL Booking", linkBuka(dataToko.booking_url, "Booking URL disalin.")),
        barisInfo("user", "Owner", MugenUI.el("div", { class: "rf-sel-utama" }, dataToko.owner_username || "-")),
        barisInfo("persen", "Potongan Transfer", trfKolomPotongan(dataToko.potongan_transfer_persen || 0, dataToko)),
        MugenUI.el("div", { class: "rf-ringkas-langganan" }, [
          MugenUI.el("div", {}, [MugenUI.el("span", {}, "Paket"), MugenUI.el("span", { class: "rf-pill rf-pill--ungu" }, LABEL_PACKAGE_SUBS[sub.package] || sub.package)]),
          MugenUI.el("div", {}, [MugenUI.el("span", {}, "Status"), MugenUI.el("span", { class: "rf-pill " + (PILL_STATUS_SUBS[sub.status] || "rf-pill--abu") }, LABEL_STATUS_SUBS[sub.status] || sub.status)]),
          MugenUI.el("div", {}, [MugenUI.el("span", {}, "Periode"), MugenUI.el("strong", {}, sub.periode_mulai || sub.periode_selesai
            ? `${sub.periode_mulai ? MugenRekapFaspay.tanggalSingkat(sub.periode_mulai.split("T")[0]) : "-"} – ${sub.periode_selesai ? MugenRekapFaspay.tanggalSingkat(sub.periode_selesai.split("T")[0]) : "-"}` : "-")]),
        ]),
      ]);
      const btnUbahSlugKiri = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder rf-btn-ikon-teks rf-lebar-penuh" }, [_ik("pensil"), "Ubah Slug"]);
      btnUbahSlugKiri.addEventListener("click", () => ubahSlugTenant(dataToko, btnUbahSlugKiri));
      kartuKiri.appendChild(btnUbahSlugKiri);

      subsManagerBody.innerHTML = "";
      subsManagerBody.appendChild(MugenUI.el("div", { class: "rf-toko-grid" }, [
        kartuKiri,
        MugenUI.el("div", { class: "rf-toko-kanan" }, [barTabToko, panelKelola, panelVA, panelBayar]),
      ]));

      // --- Konfigurasi Langganan Toko (tab Kelola Langganan) ---
      const selPackage = MugenUI.el("select");
      for (const k of Object.keys(LABEL_PACKAGE_SUBS)) selPackage.appendChild(MugenUI.el("option", { value: k }, LABEL_PACKAGE_SUBS[k]));
      selPackage.value = sub.package;
      const selStatus = MugenUI.el("select");
      for (const k of Object.keys(LABEL_STATUS_SUBS)) selStatus.appendChild(MugenUI.el("option", { value: k }, LABEL_STATUS_SUBS[k]));
      selStatus.value = sub.status;
      const _tglBaca = (iso) => MugenUI.el("input", { type: "text", readonly: "readonly", value: iso ? MugenRekapFaspay.tanggalSingkat(iso.split("T")[0]) : "-", "aria-readonly": "true" });
      const btnSimpanPerubahan = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks" }, [_ik("refreshCcw"), "Simpan Perubahan"]);
      const btnResetSubs = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder rf-btn-ikon-teks" }, [_ik("refreshCcw"), "Reset Langganan"]);
      const errPackageStatus = MugenUI.el("div", { class: "login-error" });

      // Simpan Perubahan: menyimpan Paket dan/atau Status yang berubah (endpoint lama,
      // satu per satu). Tanggal diubah lewat "Reset Langganan".
      btnSimpanPerubahan.addEventListener("click", async () => {
        errPackageStatus.textContent = "";
        const berubahPaket = selPackage.value !== sub.package;
        const berubahStatus = selStatus.value !== sub.status;
        if (!berubahPaket && !berubahStatus) { MugenUI.toast("Tidak ada perubahan.", "info"); return; }
        try {
          await MugenUI.withButtonLoading(btnSimpanPerubahan, async () => {
            if (berubahPaket) await MugenApi.put(`/api/superadmin/subscriptions/${tenant.id}/package`, { package: selPackage.value });
            if (berubahStatus) await MugenApi.put(`/api/superadmin/subscriptions/${tenant.id}/status`, { status: selStatus.value });
          });
          MugenUI.toast("Perubahan langganan disimpan.", "success", { force: true });
          loadTenantList(); loadAuditLog(); renderSubscriptionManager(tenant);
        } catch (e) { errPackageStatus.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
      });
      btnResetSubs.addEventListener("click", () => bukaModalResetSubscription(tenant, sub));

      // --- Trial per toko ---
      const infoTrial = sub.trial_start ? `${formatWaktu(sub.trial_start)} s/d ${formatWaktu(sub.trial_end)}` : "belum diatur";
      const inputTrialHariTenant = MugenUI.el("input", { type: "number", min: "1", placeholder: "hari" });
      const btnSetTrial = MugenUI.el("button", { type: "button", class: "rf-btn-pekat" }, "Simpan");
      const errTrial = MugenUI.el("div", { class: "login-error" });
      btnSetTrial.addEventListener("click", async () => {
        errTrial.textContent = "";
        try {
          await MugenUI.withButtonLoading(btnSetTrial, () => MugenApi.put(`/api/superadmin/subscriptions/${tenant.id}/trial`,
            { hari: inputTrialHariTenant.value ? parseInt(inputTrialHariTenant.value, 10) : null }));
          MugenUI.toast("Trial disimpan.", "success", { force: true });
          loadAuditLog(); renderSubscriptionManager(tenant);
        } catch (e) { errTrial.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
      });

      panelKelola.appendChild(MugenUI.el("div", { class: "rf-konfig" }, [
        MugenUI.el("h3", {}, "Konfigurasi Langganan Toko"),
        MugenUI.el("div", { class: "rf-konfig-isi" }, [
          MugenUI.el("div", { class: "rf-konfig-kotak" }, [
            MugenUI.el("div", { class: "rf-konfig-grid" }, [
              MugenUI.el("div", {}, [MugenUI.el("label", {}, "Paket Langganan"), MugenUI.selectIcon(MugenIcons.tag, selPackage)]),
              MugenUI.el("div", {}, [MugenUI.el("label", {}, "Status Langganan"), MugenUI.selectIcon(MugenIcons.statusCheck, selStatus)]),
              MugenUI.el("div", {}, [MugenUI.el("label", {}, "Tanggal Mulai"), _tglBaca(sub.periode_mulai)]),
              MugenUI.el("div", {}, [MugenUI.el("label", {}, "Tanggal Berakhir"), _tglBaca(sub.periode_selesai)]),
            ]),
            MugenUI.el("div", { class: "rf-konfig-aksi" }, [btnSimpanPerubahan, btnResetSubs]),
            errPackageStatus,
          ]),
          MugenUI.el("div", { class: "rf-konfig-kotak" }, [
            MugenUI.el("div", { class: "rf-ket-judul" }, [_ik("infoCircle", "rf-banner-ikon"), "Durasi Trial untuk Toko Ini"]),
            MugenUI.el("div", { class: "rf-sel-kecil" }, `Masa trial saat ini: ${infoTrial}. Atur durasi trial khusus untuk toko ini (opsional).`),
            MugenUI.el("div", { class: "rf-trial-baris" }, [inputTrialHariTenant, MugenUI.el("span", {}, "hari"), btnSetTrial]),
            errTrial,
          ]),
        ]),
        MugenUI.el("div", { class: "rf-peringatan" }, [
          _ik("alertTriangle", "rf-peringatan-ikon"),
          MugenUI.el("div", {}, [
            MugenUI.el("div", {}, "Reset Langganan akan mengatur ulang paket, periode, dan status langganan toko ini."),
            MugenUI.el("div", {}, "Data invoice dan riwayat pembayaran tidak akan dihapus."),
          ]),
        ]),
      ]));

      // --- Pembayaran (VA) -- struktur saja, TANPA payment gateway (tab Pembayaran Manual) ---
      const paymentListBody = MugenUI.el("div");
      panelVA.appendChild(paymentListBody);

      // REVISI UI/UX: refreshInto() (cegah lompat scroll saat Tandai Lunas/
      // Catat Pembayaran Baru memicu refresh daftar ini) menggantikan
      // innerHTML="" manual.
      async function loadPayments() {
        await MugenUI.refreshInto(paymentListBody, async () => {
        try {
          const payments = await MugenApi.get(`/api/superadmin/subscriptions/${tenant.id}/payments`);
          return MugenUI.buildTable(
            [
              { key: "provider", label: "Provider" },
              { key: "virtual_account_number", label: "No. VA" },
              { key: "amount", label: "Jumlah", format: (v) => MugenUI.formatRupiah(v) },
              { key: "payment_status", label: "Status", format: (v) => LABEL_PAYMENT_STATUS[v] || v },
              { key: "paid_at", label: "Dibayar", format: formatWaktu },
              {
                key: "aksi", label: "Aksi", format: (_, p) => {
                  if (p.payment_status !== "pending") return "";
                  const btn = MugenUI.el("button", {}, "Tandai Lunas");
                  btn.addEventListener("click", async () => {
                    if (!(await MugenUI.confirmModal({ message: "Tandai pembayaran ini sebagai Lunas?" }))) return;
                    try {
                      await MugenUI.withButtonLoading(btn, () => MugenApi.put(`/api/superadmin/subscriptions/payments/${p.id}/status`,
                        { payment_status: "paid" }));
                      MugenUI.toast("Pembayaran ditandai Lunas.", "success");
                      loadAuditLog(); loadPayments();
                    } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
                  });
                  return btn;
                },
              },
            ],
            payments,
            { emptyText: "Belum ada catatan pembayaran." },
          );
        } catch (e) {
          return MugenUI.errorState(e.message);
        }
        }, { skeleton: { kind: "table", cols: 5, rows: 3 } });
      }

      const inputProvider = MugenUI.el("input", { type: "text", placeholder: "Provider (mis. BCA, Mandiri)" });
      const inputVaNumber = MugenUI.el("input", { type: "text", placeholder: "Nomor Virtual Account" });
      const inputAmount = MugenUI.el("input", { type: "number", min: "1", placeholder: "Jumlah (Rp)" });
      const btnCatatPembayaran = MugenUI.el("button", {}, "Catat Pembayaran Baru");
      const errPembayaran = MugenUI.el("div", { class: "login-error" });
      panelVA.appendChild(MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:8px;align-items:flex-end;margin-top:12px;" }, [
        inputProvider, inputVaNumber, inputAmount, btnCatatPembayaran,
      ]));
      panelVA.appendChild(errPembayaran);

      btnCatatPembayaran.addEventListener("click", async () => {
        errPembayaran.textContent = "";
        try {
          await MugenUI.withButtonLoading(btnCatatPembayaran, () => MugenApi.post(`/api/superadmin/subscriptions/${tenant.id}/payments`, {
            provider: inputProvider.value.trim(),
            virtual_account_number: inputVaNumber.value.trim(),
            amount: parseInt(inputAmount.value, 10) || 0,
          }));
          MugenUI.toast("Pembayaran dicatat.", "success");
          inputProvider.value = ""; inputVaNumber.value = ""; inputAmount.value = "";
          loadAuditLog(); loadPayments();
        } catch (e) { errPembayaran.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
      });

      await loadPayments();

      // --- Payment Settings (PENGECUALIAN SENGAJA -- lihat komentar
      // "PENGECUALIAN SENGAJA" di routers/superadmin.py: SATU-SATUNYA
      // endpoint di modul Super Admin yang membaca/mengubah data bisnis
      // tenant, karena PERMINTAAN OWNER seluruh konfigurasi metode
      // pembayaran (termasuk upload foto QRIS) sekarang dikelola PENUH
      // oleh Super Admin per tenant, bukan lagi Owner sendiri.) ---
      const paymentSettingsBody = MugenUI.el("div");
      panelBayar.appendChild(paymentSettingsBody);

      const METODE_LABEL_PS = { qris: "QRIS (Foto Manual)", gateway: "Payment Gateway", cash: "Cash (Bayar di Toko)" };

      // REVISI UI/UX: refreshInto() (cegah lompat scroll saat Simpan Payment
      // Settings/Upload-Hapus Foto QRIS memicu refresh panel ini) --
      // seluruh konten dibangun ke `wrapper` (bukan langsung ke
      // paymentSettingsBody) supaya baris lama tetap tampil sampai data
      // baru SIAP, konsisten pola refreshInto() di ui.js.
      async function loadPaymentSettings() {
        await MugenUI.refreshInto(paymentSettingsBody, async () => {
        let ps;
        try {
          ps = await MugenApi.get(`/api/superadmin/tenants/${tenant.id}/payment-settings`);
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const wrapper = MugenUI.el("div");

        const checkboxes = {};
        const metodeBox = MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:16px;" });
        for (const m of Object.keys(METODE_LABEL_PS)) {
          const cb = MugenUI.el("input", { type: "checkbox" });
          cb.checked = ps.metode_aktif.includes(m);
          checkboxes[m] = cb;
          metodeBox.appendChild(MugenUI.el("label", { style: "display:flex;align-items:center;gap:6px;" }, [cb, METODE_LABEL_PS[m]]));
        }
        wrapper.appendChild(MugenUI.el("div", {}, [MugenUI.el("label", {}, "Metode Aktif"), metodeBox]));

        // PERMINTAAN Owner: Cash untuk Point of Sale (kasir walk-in) adalah
        // toggle TERPISAH dari "Cash (Bayar di Toko)" milik Booking publik
        // di atas -- mengaktifkan salah satu TIDAK PERNAH otomatis
        // mengaktifkan yang lain (lihat routers/pos.py::ambil_pengaturan()/
        // pos_db.get_pos_cash_aktif()). Label di POS sendiri cukup "Cash"
        // (backend yang menyederhanakannya, bukan field label booking di
        // atas).
        const cbPosCash = MugenUI.el("input", { type: "checkbox" });
        cbPosCash.checked = !!ps.pos_cash_aktif;
        wrapper.appendChild(MugenUI.el("div", { style: "margin-top:10px;" }, [
          MugenUI.el("label", { style: "display:flex;align-items:center;gap:6px;" }, [cbPosCash, "Cash untuk Point of Sale (terpisah dari Booking di atas)"]),
        ]));

        const inputMerchantNama = MugenUI.el("input", { type: "text", value: ps.qris_merchant_nama || "", placeholder: "Nama merchant di QRIS" });
        wrapper.appendChild(MugenUI.el("div", { style: "margin-top:12px;" }, [
          MugenUI.el("label", {}, "Nama Merchant QRIS"), inputMerchantNama,
        ]));

        const labelInputs = {}, instruksiInputs = {};
        for (const m of Object.keys(METODE_LABEL_PS)) {
          const inpLabel = MugenUI.el("input", { type: "text", value: ps.metode_nama[m] || "" });
          const inpInstruksi = MugenUI.el("textarea", { rows: "2" }, ps.metode_instruksi[m] || "");
          labelInputs[m] = inpLabel; instruksiInputs[m] = inpInstruksi;
          wrapper.appendChild(MugenUI.el("div", { style: "margin-top:12px;" }, [
            MugenUI.el("label", {}, `Label "${METODE_LABEL_PS[m]}"`), inpLabel,
            MugenUI.el("label", { style: "margin-top:6px;" }, "Instruksi"), inpInstruksi,
          ]));
        }

        const errSimpanPs = MugenUI.el("div", { class: "login-error" });
        wrapper.appendChild(errSimpanPs);
        const btnSimpanPs = MugenUI.el("button", { type: "button", class: "btn-primary", style: "margin-top:12px;" }, "Simpan Payment Settings");
        wrapper.appendChild(btnSimpanPs);
        btnSimpanPs.addEventListener("click", async () => {
          errSimpanPs.textContent = "";
          try {
            await MugenUI.withButtonLoading(btnSimpanPs, () => MugenApi.put(`/api/superadmin/tenants/${tenant.id}/payment-settings`, {
              metode_aktif: Object.keys(checkboxes).filter((m) => checkboxes[m].checked),
              qris_merchant_nama: inputMerchantNama.value.trim(),
              metode_nama: Object.fromEntries(Object.keys(labelInputs).map((m) => [m, labelInputs[m].value])),
              metode_instruksi: Object.fromEntries(Object.keys(instruksiInputs).map((m) => [m, instruksiInputs[m].value])),
              pos_cash_aktif: cbPosCash.checked,
            }));
            MugenUI.toast("Payment Settings disimpan.", "success", { force: true });
            loadAuditLog(); loadPaymentSettings();
          } catch (e) { errSimpanPs.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
        });

        // --- Foto QRIS (slot tunggal per tenant, pola sama seperti logo) ---
        wrapper.appendChild(MugenUI.el("div", { style: "margin-top:20px;padding-top:12px;border-top:1px solid var(--border);" }, [
          MugenUI.el("label", {}, "Foto QRIS"),
        ]));
        if (ps.qris_url) {
          wrapper.appendChild(MugenUI.el("img", {
            src: MUGEN_API_BASE + ps.qris_url, style: "max-width:220px;display:block;margin-top:8px;border-radius:8px;",
          }));
          const btnHapusQris = MugenUI.el("button", { type: "button", style: "margin-top:8px;" }, "Hapus Foto QRIS");
          wrapper.appendChild(btnHapusQris);
          btnHapusQris.addEventListener("click", async () => {
            if (!(await MugenUI.confirmModal({ message: "Hapus foto QRIS tenant ini?", danger: true }))) return;
            try {
              await MugenUI.withButtonLoading(btnHapusQris, () => MugenApi.del(`/api/superadmin/tenants/${tenant.id}/qris-foto`));
              MugenUI.toast("Foto QRIS dihapus.", "success");
              loadAuditLog(); loadPaymentSettings();
            } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
          });
        } else {
          wrapper.appendChild(MugenUI.el("div", { class: "subtitle" }, "Belum ada foto QRIS untuk tenant ini."));
        }
        const inputFileQris = MugenUI.el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", style: "margin-top:10px;display:block;" });
        const btnUploadQris = MugenUI.el("button", { type: "button", style: "margin-top:8px;" }, "Upload Foto QRIS");
        const errQris = MugenUI.el("div", { class: "login-error" });
        wrapper.appendChild(inputFileQris);
        wrapper.appendChild(btnUploadQris);
        wrapper.appendChild(errQris);
        btnUploadQris.addEventListener("click", async () => {
          errQris.textContent = "";
          if (!inputFileQris.files[0]) { errQris.textContent = "Pilih file foto QRIS terlebih dahulu."; return; }
          try {
            await MugenUI.withButtonLoading(btnUploadQris,
              () => MugenApi.uploadFile(`/api/superadmin/tenants/${tenant.id}/qris-foto`, inputFileQris.files[0]));
            MugenUI.toast("Foto QRIS diunggah.", "success", { force: true });
            loadAuditLog(); loadPaymentSettings();
          } catch (e) { errQris.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message; }
        });
        return wrapper;
        }, { skeleton: { kind: "card", lines: 3 } });
      }

      await loadPaymentSettings();
    }

    // Perbaikan Billing/Subscription (requirement Owner poin 3-6, 15): modal
    // custom (pola SAMA PERSIS pages/billing.js::pilihChannelModal(), BUKAN
    // MugenUI.confirmModal() -- modal itu cuma satu tombol ya/tidak, di sini
    // butuh 4 field yang bisa diedit) untuk field Paket/Tanggal Mulai/
    // Tanggal Aktif Sampai/Status, LALU MugenUI.confirmModal() sebagai
    // langkah konfirmasi kedua yang menampilkan before->after (requirement
    // poin 4) sebelum benar-benar memanggil endpoint reset.
    function bukaModalResetSubscription(tenant, sub) {
      const overlay = MugenUI.el("div", { class: "modal-overlay" });
      const box = MugenUI.el("div", { class: "modal-box" });
      box.appendChild(MugenUI.el("h3", {}, "Reset Subscription"));
      box.appendChild(MugenUI.el("div", { class: "subtitle" }, tenant.nama_barbershop));

      const selPackage = MugenUI.el("select");
      for (const k of Object.keys(LABEL_PACKAGE_SUBS)) selPackage.appendChild(MugenUI.el("option", { value: k }, LABEL_PACKAGE_SUBS[k]));
      selPackage.value = sub.package;

      const inputMulai = MugenUI.el("input", { type: "date" });
      inputMulai.value = sub.periode_mulai ? sub.periode_mulai.split("T")[0] : "";
      const inputSelesai = MugenUI.el("input", { type: "date" });
      inputSelesai.value = sub.periode_selesai ? sub.periode_selesai.split("T")[0] : "";

      const selStatus = MugenUI.el("select");
      for (const k of Object.keys(LABEL_STATUS_SUBS)) selStatus.appendChild(MugenUI.el("option", { value: k }, LABEL_STATUS_SUBS[k]));
      selStatus.value = sub.status;

      box.appendChild(MugenUI.el("div", { style: "text-align:left;margin-top:12px;display:flex;flex-direction:column;gap:10px;" }, [
        MugenUI.el("div", {}, [MugenUI.el("label", {}, "Paket"), MugenUI.selectIcon(MugenIcons.tag, selPackage)]),
        MugenUI.el("div", {}, [MugenUI.el("label", {}, "Tanggal Mulai"), inputMulai]),
        MugenUI.el("div", {}, [MugenUI.el("label", {}, "Tanggal Aktif Sampai"), inputSelesai]),
        MugenUI.el("div", {}, [MugenUI.el("label", {}, "Status"), MugenUI.selectIcon(MugenIcons.statusCheck, selStatus)]),
      ]));

      const errReset = MugenUI.el("div", { class: "login-error" });
      box.appendChild(errReset);

      const btnBatal = MugenUI.el("button", { type: "button" }, "Batal");
      const btnLanjut = MugenUI.el("button", { type: "button", class: "btn-primary" }, "Reset Subscription");
      box.appendChild(MugenUI.el("div", { class: "modal-actions", style: "margin-top:14px;" }, [btnBatal, btnLanjut]));
      overlay.appendChild(box);

      function tutup() {
        overlay.classList.add("closing");
        setTimeout(() => overlay.remove(), 120);
      }
      btnBatal.addEventListener("click", tutup);
      overlay.addEventListener("click", (e) => { if (e.target === overlay) tutup(); });

      btnLanjut.addEventListener("click", async () => {
        errReset.textContent = "";
        if (!inputMulai.value || !inputSelesai.value) {
          errReset.textContent = "Tanggal Mulai dan Tanggal Aktif Sampai wajib diisi.";
          return;
        }
        const labelSebelum = {
          package: LABEL_PACKAGE_SUBS[sub.package] || sub.package,
          periode: sub.periode_selesai ? formatWaktu(sub.periode_selesai) : "-",
          status: LABEL_STATUS_SUBS[sub.status] || sub.status,
        };
        const labelSesudah = {
          package: LABEL_PACKAGE_SUBS[selPackage.value] || selPackage.value,
          periode: formatWaktu(`${inputSelesai.value}T23:59:59`),
          status: LABEL_STATUS_SUBS[selStatus.value] || selStatus.value,
        };
        tutup();
        const ok = await MugenUI.confirmModal({
          title: "Konfirmasi Reset Subscription",
          message: [
            `Paket: ${labelSebelum.package} -> ${labelSesudah.package}`,
            `Tanggal Aktif Sampai: ${labelSebelum.periode} -> ${labelSesudah.periode}`,
            `Status: ${labelSebelum.status} -> ${labelSesudah.status}`,
            "Riwayat pembayaran & invoice TIDAK akan terhapus.",
          ],
          confirmText: "Reset Subscription",
          danger: true,
        });
        if (!ok) return;
        try {
          await MugenApi.put(`/api/superadmin/subscriptions/${tenant.id}/reset`, {
            package: selPackage.value,
            tanggal_mulai: inputMulai.value,
            tanggal_selesai: inputSelesai.value,
            status: selStatus.value,
          });
          MugenUI.toast("Subscription berhasil direset.", "success", { force: true });
          loadTenantList(); loadAuditLog(); renderSubscriptionManager(tenant);
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });

      document.body.appendChild(overlay);
    }

    // ---------------------------------------------------------------
    // 5. PAKET BILLING (FONDASI Multi-Tenant Phase 4) -- konfigurasi
    // nama/harga/durasi/status/urutan/deskripsi/limit pemakaian + fitur
    // checkbox untuk EMPAT kode paket yang SAMA dengan Kelola Subscription
    // Toko di atas (free/basic/pro/enterprise, lihat billing_db.py) --
    // BUKAN sistem paket baru.
    // ---------------------------------------------------------------
    const _pIk = (n, k = "rf-btn-ikon") => MugenUI.el("span", { class: k, html: MugenIcons[n] || "" });
    const _pKepala = (kartu, ikon, judul, sub) => kartu.appendChild(MugenUI.el("div", { class: "rf-judul-halaman rf-judul-kartu" }, [
      _pIk(ikon, "rf-judul-ikon rf-judul-ikon--kecil"),
      MugenUI.el("div", {}, [MugenUI.el("h2", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
    ]));
    const _pErr = (e) => (e.detail && e.detail.detail ? e.detail.detail : e.message);
    const _pPillStatus = (aktif) => MugenUI.el("span", { class: "rf-pill " + (aktif ? "rf-pill--hijau" : "rf-pill--abu") }, [
      MugenUI.el("span", { class: "rf-pill-ikon", html: (aktif ? MugenIcons.centang : MugenIcons.xCircle) || "" }), aktif ? "Aktif" : "Nonaktif",
    ]);
    const IKON_PAKET = { free: "hadiah", basic: "produk", pro: "bintangIsi", enterprise: "mahkota" };
    const _paketSel = { id: null };

    billingPackagesCard.classList.add("rf-web-kartu");
    _pKepala(billingPackagesCard, "layers", "Paket Billing", "Daftar paket langganan yang tersedia di Rivoir.");
    const billingPackagesListBody = MugenUI.el("div", { class: "rf-tabel rf-tabel-padat" });
    billingPackagesCard.appendChild(billingPackagesListBody);

    // Panel edit (kanan) -- kosong sampai salah satu paket dipilih lewat "Edit".
    const billingPackageEditBody = MugenUI.el("div");
    billingEditCard.appendChild(billingPackageEditBody);
    function tampilkanPlaceholderEditPaket() {
      _paketSel.id = null;
      billingPackageEditBody.innerHTML = "";
      billingPackageEditBody.appendChild(MugenUI.el("div", { class: "rf-pk-kosong" }, [
        _pIk("pensil", "rf-judul-ikon"),
        MugenUI.el("div", { class: "rf-sel-utama" }, "Belum ada paket dipilih"),
        MugenUI.el("div", { class: "subtitle" }, "Klik \"Edit\" pada salah satu paket untuk mengubah harga, batas penggunaan, fitur, dan akses menu."),
      ]));
    }
    tampilkanPlaceholderEditPaket();

    let _katalogFiturCache = [];

    async function loadBillingPackages() {
      await MugenUI.refreshInto(billingPackagesListBody, async () => {
      try {
        const paket = await MugenApi.get("/api/superadmin/billing/packages");
        return MugenUI.buildTable(
          [
            {
              key: "nama", label: "Nama Paket", format: (v, p) => MugenUI.el("span", { class: "rf-pk-nama" }, [
                _pIk(IKON_PAKET[(p.kode || "").toLowerCase()] || "layers", "rf-pk-nama-ikon"), v,
              ]),
            },
            { key: "kode", label: "Kode" },
            { key: "harga", label: "Harga/Bulan", format: (v) => MugenUI.formatRupiah(v) },
            { key: "durasi_hari", label: "Durasi (Hari)" },
            { key: "urutan", label: "Urutan" },
            { key: "aktif", label: "Status", format: (v) => _pPillStatus(v) },
            {
              key: "aksi", label: "Aksi", format: (_, p) => {
                const btn = MugenUI.el("button", { type: "button", class: (_paketSel.id === p.id ? "rf-btn-pekat" : "rf-btn-sekunder") + " rf-btn-ikon-teks rf-btn-kecil" }, [_pIk("pensil"), "Edit"]);
                btn.addEventListener("click", () => renderBillingPackageEdit(p));
                return btn;
              },
            },
          ],
          paket,
          { emptyText: "Belum ada paket.", rowClass: (p) => (_paketSel.id === p.id ? "rf-baris-aktif" : "") },
        );
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      }, { skeleton: { kind: "table", cols: 6, rows: 3 } });
    }

    // REVISI UI/UX: refreshInto() (cegah lompat scroll saat Simpan Paket
    // memicu refresh panel ini) -- seluruh konten dibangun ke `wrapper`
    // (bukan langsung ke billingPackageEditBody) supaya form lama tetap
    // tampil sampai data baru SIAP.
    async function renderBillingPackageEdit(paket) {
      _paketSel.id = paket.id;
      loadBillingPackages();
      await MugenUI.refreshInto(billingPackageEditBody, async () => {
      let fiturTertandai, permissionTree, paketPermissions;
      try {
        [_katalogFiturCache, fiturTertandai, permissionTree, paketPermissions] = await Promise.all([
          MugenApi.get("/api/superadmin/billing/features"),
          MugenApi.get(`/api/superadmin/billing/packages/${paket.id}/features`),
          _muatPermissionTreeSuperadmin(),
          MugenApi.get(`/api/superadmin/billing/packages/${paket.id}/permissions`),
        ]);
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      const idFiturTertandai = new Set(fiturTertandai.map((f) => f.id));

      const wrapper = MugenUI.el("div");
      const btnTutup = MugenUI.el("button", { type: "button", class: "rf-ikon-btn rf-pk-tutup", title: "Tutup", "aria-label": "Tutup", html: MugenIcons.close || "" });
      btnTutup.addEventListener("click", () => { tampilkanPlaceholderEditPaket(); loadBillingPackages(); });
      wrapper.appendChild(MugenUI.el("div", { class: "rf-judul-halaman rf-judul-kartu" }, [
        _pIk("pensil", "rf-judul-ikon rf-judul-ikon--kecil"),
        MugenUI.el("div", { style: "flex:1;" }, [
          MugenUI.el("h2", {}, `Edit Paket: ${paket.nama}`),
          MugenUI.el("div", { class: "subtitle" }, "Ubah detail paket, batas penggunaan, fitur, dan akses menu."),
        ]),
        btnTutup,
      ]));

      const inputNama = MugenUI.el("input", { type: "text", value: paket.nama });
      // Harga 0 (paket Free) harus tampil "0", bukan kosong -- kosong ditolak saat simpan.
      const inputHarga = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: paket.harga === null || paket.harga === undefined ? "" : String(Number(paket.harga) || 0) });
      const inputDurasi = MugenUI.el("input", { type: "number", min: "1", placeholder: "—", value: MugenUI.nilaiTampilAngka(paket.durasi_hari) });
      const inputUrutan = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: MugenUI.nilaiTampilAngka(paket.urutan) });
      const inputAktif = MugenUI.el("input", { type: "checkbox", role: "switch", "aria-label": "Status paket" });
      inputAktif.checked = !!paket.aktif;
      const labelAktif = MugenUI.el("span", { class: "rf-pk-aktif-teks" }, inputAktif.checked ? "Aktif" : "Nonaktif");
      inputAktif.addEventListener("change", () => { labelAktif.textContent = inputAktif.checked ? "Aktif" : "Nonaktif"; });
      const inputDeskripsi = MugenUI.el("textarea", { rows: "2" }, paket.deskripsi || "");
      // FITUR Program Afiliasi Sales/Marketing -- Lisensi Lifetime (Beli
      // Putus): nominal katalog per paket, diisi otomatis ke form "Buat
      // Transaksi Lifetime" di tab Sales & Referral (lihat salesLifetimeCard
      // di bawah) -- kosongkan kalau paket ini tidak dijual Lifetime.
      const inputHargaLifetime = MugenUI.el("input", {
        type: "number", min: "0", placeholder: "Rp0 (tidak dijual Lifetime)",
        value: paket.harga_lifetime !== null && paket.harga_lifetime !== undefined ? String(paket.harga_lifetime) : "",
      });
      const _fk = (label, isi) => MugenUI.el("div", { class: "rf-fk" }, [MugenUI.el("label", {}, label), isi]);

      wrapper.appendChild(MugenUI.el("div", { class: "rf-pk-baris4" }, [
        _fk("Nama Paket", inputNama), _fk("Harga / Bulan", inputHarga), _fk("Durasi (Hari)", inputDurasi), _fk("Urutan", inputUrutan),
      ]));
      wrapper.appendChild(MugenUI.el("div", { class: "rf-pk-baris2" }, [
        _fk("Harga Lifetime (Opsional)", inputHargaLifetime),
        _fk("Status Paket", MugenUI.el("div", { class: "rf-pk-aktif" }, [
          MugenUI.el("span", { class: "rf-switch" }, [inputAktif, MugenUI.el("span", { class: "rf-switch-geser" })]), labelAktif,
        ])),
      ]));
      wrapper.appendChild(_fk("Deskripsi Paket", inputDeskripsi));

      // --- Limit pemakaian ---
      wrapper.appendChild(MugenUI.el("div", { class: "rf-pk-judul-kecil" }, [
        "Batas Penggunaan ", MugenUI.el("span", { class: "rf-pk-redup" }, "(Kosongkan untuk tanpa batas)"),
        _pIk("infoCircle", "rf-pk-info"),
      ]));
      const LIMIT_FIELDS = [
        ["max_barber", "Maks. Barber"], ["max_user", "Maks. User"], ["max_layanan", "Maks. Layanan"],
        ["max_booking", "Booking / Bulan"], ["max_cabang", "Maks. Cabang"],
      ];
      const inputLimit = {};
      const limitRow = MugenUI.el("div", { class: "rf-pk-limit" });
      for (const [key, label] of LIMIT_FIELDS) {
        const input = MugenUI.el("input", { type: "number", min: "0", placeholder: "(tanpa batas)" });
        input.value = MugenUI.nilaiTampilAngka(paket[key]);
        inputLimit[key] = input;
        limitRow.appendChild(_fk(label, input));
      }
      wrapper.appendChild(limitRow);

      // --- Fitur checkbox ---
      const fiturWrap = MugenUI.el("div", { class: "rf-pk-fitur-grid" });
      const checkboxFitur = [];
      if (!_katalogFiturCache.length) {
        fiturWrap.appendChild(MugenUI.el("div", { class: "subtitle" }, "Belum ada fitur di katalog."));
      }
      for (const f of _katalogFiturCache) {
        const cb = MugenUI.el("input", { type: "checkbox" });
        cb.checked = idFiturTertandai.has(f.id);
        cb.dataset.featureId = String(f.id);
        checkboxFitur.push(cb);
        fiturWrap.appendChild(MugenUI.el("label", { class: "rf-pk-cek" }, [cb, f.nama]));
      }

      // --- Package Permission Tree (Work #2, diminta Owner): POHON MENU
      // YANG SAMA PERSIS dipakai Role Owner tenant, menentukan menu/tab/
      // sub-item APA SAJA yang tersedia SAMA SEKALI untuk tenant paket ini
      // -- BATAS LUAR, di LUAR (sebelum) checklist Role di dalam tenant. ---
      const permTreeContainer = MugenUI.el("div", { class: "perm-tree rf-pk-pohon" });
      const permCheckboxes = buildPermissionTreeUI(permTreeContainer, permissionTree, paketPermissions);
      wrapper.appendChild(MugenUI.el("div", { class: "rf-pk-dua-kotak" }, [
        MugenUI.el("div", { class: "rf-web-kotak" }, [MugenUI.el("h3", {}, "Fitur Paket"), fiturWrap]),
        MugenUI.el("div", { class: "rf-web-kotak" }, [
          MugenUI.el("h3", { class: "rf-pk-h3-ikon" }, [_pIk("daftar"), "Akses Menu & Hak Akses (Package Permission)"]),
          permTreeContainer,
        ]),
      ]));

      const errEdit = MugenUI.el("div", { class: "login-error" });
      const btnBatal = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder" }, "Batal");
      btnBatal.addEventListener("click", () => { tampilkanPlaceholderEditPaket(); loadBillingPackages(); });
      const btnSimpan = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks" }, [_pIk("simpan"), "Simpan Perubahan"]);
      wrapper.appendChild(errEdit);
      wrapper.appendChild(MugenUI.el("div", { class: "rf-pk-aksi" }, [btnBatal, btnSimpan]));

      btnSimpan.addEventListener("click", async () => {
        errEdit.textContent = "";
        // PERMINTAAN Owner ("nilai kosong tidak otomatis dianggap 0"):
        // Harga/Durasi wajib diisi -- Urutan TETAP lenient (0 posisi
        // pertama memang nilai sah, bukan "belum diisi").
        const harga = MugenUI.bacaAngkaWajib(inputHarga);
        const durasi = MugenUI.bacaAngkaWajib(inputDurasi);
        if (harga === null || harga < 0) { errEdit.textContent = "Harga wajib diisi dan tidak boleh negatif."; return; }
        if (durasi === null || durasi < 1) { errEdit.textContent = "Durasi wajib diisi, minimal 1 hari."; return; }
        const body = {
          nama: inputNama.value.trim(),
          harga,
          durasi_hari: durasi,
          urutan: parseInt(inputUrutan.value, 10) || 0,
          aktif: inputAktif.checked,
          deskripsi: inputDeskripsi.value,
          harga_lifetime: inputHargaLifetime.value === "" ? null : parseInt(inputHargaLifetime.value, 10),
        };
        for (const [key] of LIMIT_FIELDS) {
          const v = inputLimit[key].value;
          body[key] = v === "" ? null : parseInt(v, 10);
        }
        const featureIds = checkboxFitur.filter((cb) => cb.checked).map((cb) => parseInt(cb.dataset.featureId, 10));
        const izinPaket = {};
        for (const [key, cb] of Object.entries(permCheckboxes)) izinPaket[key] = cb.checked;
        try {
          await MugenUI.withButtonLoading(btnSimpan, async () => {
            await MugenApi.put(`/api/superadmin/billing/packages/${paket.id}`, body);
            await MugenApi.put(`/api/superadmin/billing/packages/${paket.id}/features`, { feature_ids: featureIds });
            await MugenApi.put(`/api/superadmin/billing/packages/${paket.id}/permissions`, { izin: izinPaket });
          });
          MugenUI.toast("Paket billing disimpan.", "success");
          loadAuditLog();
          tampilkanPlaceholderEditPaket();
          await loadBillingPackages();
        } catch (e) {
          errEdit.textContent = _pErr(e);
        }
      });
      return wrapper;
      }, { skeleton: { kind: "card", lines: 3 } });
    }

    // ---------------------------------------------------------------
    // 6. KATALOG FITUR (FONDASI Multi-Tenant Phase 4) -- REVISI (audit
    // "fitur hardcode di Superadmin"): daftar SEKARANG TETAP (hanya kode
    // yang sungguhan menggerbang sesuatu, lihat billing_db.py), Super Admin
    // hanya bisa mencentang/hapus-centang penugasan ke paket + aktifkan/
    // nonaktifkan/hapus dari katalog -- TIDAK BISA lagi menambah fitur baru
    // sembarang nama (tombol "Tambah Fitur Baru" & endpoint POST /features
    // dihapus total).
    // ---------------------------------------------------------------
    billingFeaturesCard.classList.add("rf-web-kartu");
    _pKepala(billingFeaturesCard, "dashboard", "Katalog Fitur", "Daftar fitur sistem yang dapat diaktifkan, dinonaktifkan, atau dihapus.");
    const billingFeaturesListBody = MugenUI.el("div", { class: "rf-tabel rf-tabel-padat" });
    billingFeaturesCard.appendChild(billingFeaturesListBody);

    function _ikonFitur(f) {
      const t = `${f.kode || ""} ${f.nama || ""}`.toLowerCase();
      if (t.includes("booking")) return "booking";
      if (t.includes("pos") || t.includes("penjualan")) return "pos";
      if (t.includes("tim") || t.includes("karyawan") || t.includes("kru")) return "karyawan";
      if (t.includes("stok") || t.includes("produk")) return "produk";
      if (t.includes("laporan") || t.includes("rekap")) return "rekap";
      return "tag";
    }

    async function loadBillingFeatures() {
      await MugenUI.refreshInto(billingFeaturesListBody, async () => {
      try {
        const fitur = await MugenApi.get("/api/superadmin/billing/features");
        return MugenUI.buildTable(
          [
            {
              key: "nama", label: "Nama Fitur", format: (v, f) => MugenUI.el("span", { class: "rf-pk-nama" }, [
                _pIk(_ikonFitur(f), "rf-pk-nama-ikon"), v,
              ]),
            },
            { key: "deskripsi", label: "Keterangan Singkat", format: (v) => v || "-" },
            { key: "aktif", label: "Status", format: (v) => _pPillStatus(v) },
            {
              key: "aksi", label: "Aksi", format: (_, f) => {
                const wrap = MugenUI.el("div", { class: "rf-aksi-ikon rf-web-aksi" });
                // Saklar aktif/nonaktif (kembali ke posisi semula kalau gagal).
                const cb = MugenUI.el("input", { type: "checkbox", role: "switch", "aria-label": `Status fitur ${f.nama}` });
                cb.checked = !!f.aktif;
                cb.addEventListener("change", async () => {
                  const menujuAktif = cb.checked;
                  cb.disabled = true;
                  try {
                    await MugenApi.put(`/api/superadmin/billing/features/${f.id}`, { aktif: menujuAktif });
                    MugenUI.toast("Fitur diperbarui.", "success");
                    loadAuditLog(); loadBillingFeatures();
                  } catch (e) {
                    cb.checked = !menujuAktif;
                    cb.disabled = false;
                    MugenUI.toast(_pErr(e), "error");
                  }
                });
                wrap.appendChild(MugenUI.el("span", { class: "rf-switch rf-switch--ungu" }, [cb, MugenUI.el("span", { class: "rf-switch-geser" })]));
                const btnHapus = MugenUI.el("button", { type: "button", class: "rf-ikon-btn rf-web-hapus", title: "Hapus fitur", "aria-label": "Hapus fitur", html: MugenIcons.sampah || "" });
                btnHapus.addEventListener("click", async () => {
                  if (!(await MugenUI.confirmModal({ message: `Hapus fitur "${f.nama}" dari katalog? Fitur ini otomatis lepas dari SEMUA paket yang sudah mencentangnya.`, danger: true }))) return;
                  try {
                    await MugenUI.withButtonLoading(btnHapus, () => MugenApi.del(`/api/superadmin/billing/features/${f.id}`));
                    MugenUI.toast("Fitur dihapus.", "success");
                    loadAuditLog(); loadBillingFeatures();
                  } catch (e) { MugenUI.toast(_pErr(e), "error"); }
                });
                wrap.appendChild(btnHapus);
                return wrap;
              },
            },
          ],
          fitur,
          { emptyText: "Belum ada fitur di katalog." },
        );
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      }, { skeleton: { kind: "table", cols: 4, rows: 3 } });
    }

    // ---------------------------------------------------------------
    // 7. MONITORING PEMBAYARAN SEMUA TOKO (FONDASI Multi-Tenant Phase 4)
    // ---------------------------------------------------------------
    billingInvoicesCard.classList.add("rf-web-kartu", "rf-billing-invoices");
    _pKepala(billingInvoicesCard, "dokumen", "Monitoring Pembayaran Semua Toko", "Daftar transaksi pembayaran langganan (SaaS) dari seluruh tenant.");
    let _invoiceCache = [];
    const selInvPeriode = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "semua" }, "Semua Periode"),
      MugenUI.el("option", { value: "7" }, "7 Hari Terakhir"),
      MugenUI.el("option", { value: "30" }, "30 Hari Terakhir"),
      MugenUI.el("option", { value: "bulan" }, "Bulan Ini"),
    ]);
    const selInvStatus = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "Semua Status"),
      ...Object.entries(LABEL_STATUS_INVOICE).map(([k, v]) => MugenUI.el("option", { value: k }, v)),
    ]);
    const inInvCari = MugenUI.el("input", { type: "search", placeholder: "Cari no. invoice, nama toko, atau paket..." });
    billingInvoicesCard.appendChild(MugenUI.el("div", { class: "rf-pk-filter" }, [
      MugenUI.el("div", { class: "rf-input-ikon" }, [_pIk("calendar", "rf-input-ikon-svg"), selInvPeriode]),
      MugenUI.el("div", { class: "rf-input-ikon" }, [_pIk("layers", "rf-input-ikon-svg"), selInvStatus]),
      MugenUI.el("div", { class: "rf-input-ikon" }, [_pIk("search", "rf-input-ikon-svg"), inInvCari]),
    ]));
    const billingInvoicesBody = MugenUI.el("div", { class: "rf-tabel rf-tabel-padat" });
    billingInvoicesCard.appendChild(billingInvoicesBody);

    const INV_PILL_STATUS = {
      paid: ["rf-pill--hijau", "centang"], pending: ["rf-pill--kuning", "clock"], denied: ["rf-pill--merah", "xCircle"],
      cancelled: ["rf-pill--abu", "xCircle"], expired: ["rf-pill--abu", "xCircle"],
    };
    const INV_PILL_PAKET = { free: "rf-pill--abu", basic: "rf-pill--biru", pro: "rf-pill--ungu", enterprise: "rf-pill--ungu" };
    function _invMetode(v) {
      const t = String(v || "").toLowerCase();
      if (!t) return "-";
      let label = v, ikon = "wallet";
      if (t.includes("qris")) { label = "QRIS"; ikon = "qris"; }
      else if (t === "va" || t.includes("virtual") || t.includes("bank") || t.includes("transfer")) { label = "Virtual Account"; ikon = "bank"; }
      return MugenUI.el("span", { class: "rf-metode" }, [MugenUI.el("span", { class: "rf-metode-ikon", html: MugenIcons[ikon] || "" }), label]);
    }
    function _invTanggal(iso) {
      if (!iso) return "-";
      const [tgl, jam] = iso.split("T");
      return `${MugenRekapFaspay.tanggalSingkat(tgl)}, ${(jam || "").slice(0, 5)}`;
    }
    function _invTersaring() {
      const q = inInvCari.value.trim().toLowerCase();
      const per = selInvPeriode.value;
      const now = new Date();
      return _invoiceCache.filter((i) => {
        if (selInvStatus.value && i.status !== selInvStatus.value) return false;
        if (q && !`${i.nomor_invoice || ""} ${i.nama_barbershop || ""} ${i.tenant_slug || ""} ${i.package_nama || ""}`.toLowerCase().includes(q)) return false;
        if (per !== "semua") {
          const d = new Date(i.created_at);
          if (isNaN(d)) return false;
          if (per === "bulan") { if (d.getFullYear() !== now.getFullYear() || d.getMonth() !== now.getMonth()) return false; }
          else if ((now - d) / 86400000 > parseInt(per, 10)) return false;
        }
        return true;
      });
    }
    function _invTabel() {
      return MugenUI.buildTable(
        [
          { key: "nomor_invoice", label: "No. Invoice" },
          {
            key: "nama_barbershop", label: "Toko (Tenant)", format: (v, i) => MugenUI.el("span", { class: "rf-pk-nama" }, [
              _pIk("toko", "rf-pk-nama-ikon"), v || i.tenant_slug || "-",
            ]),
          },
          {
            key: "package_nama", label: "Paket", format: (v) => (v ? MugenUI.el("span", { class: "rf-pill " + (INV_PILL_PAKET[String(v).toLowerCase()] || "rf-pill--abu") }, v) : "-"),
          },
          { key: "jumlah", label: "Nominal", format: (v) => MugenUI.formatRupiah(v) },
          { key: "metode_pembayaran", label: "Metode Pembayaran", format: (v) => _invMetode(v) },
          {
            key: "status", label: "Status", format: (v) => {
              const [kelas, ikon] = INV_PILL_STATUS[v] || ["rf-pill--abu", "infoCircle"];
              return MugenUI.el("span", { class: "rf-pill " + kelas }, [
                MugenUI.el("span", { class: "rf-pill-ikon", html: MugenIcons[ikon] || "" }),
                v === "pending" ? "Pending" : (LABEL_STATUS_INVOICE[v] || v),
              ]);
            },
          },
          { key: "created_at", label: "Tanggal", format: (v) => _invTanggal(v) },
        ],
        _invTersaring(),
        { emptyText: _invoiceCache.length ? "Tidak ada invoice yang cocok dengan filter." : "Belum ada invoice." },
      );
    }
    function renderBillingInvoices() {
      billingInvoicesBody.innerHTML = "";
      billingInvoicesBody.appendChild(_invTabel());
    }
    selInvPeriode.addEventListener("change", renderBillingInvoices);
    selInvStatus.addEventListener("change", renderBillingInvoices);
    inInvCari.addEventListener("input", renderBillingInvoices);

    async function loadBillingInvoices() {
      await MugenUI.refreshInto(billingInvoicesBody, async () => {
      try {
        _invoiceCache = await MugenApi.get("/api/superadmin/billing/invoices");
        return _invTabel();
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      }, { skeleton: { kind: "table", cols: 7, rows: 4 } });
    }

    // ---------------------------------------------------------------
    // 8. PAYMENT GATEWAY BILLING SAAS (platform-wide, provider-agnostic --
    // Owner tenant membayar LANGGANAN platform lewat menu Billing >
    // Perpanjang Paket, TERPISAH TOTAL dari kartu "Payment Gateway" booking
    // customer di bawah, lihat billing_gateway_db.py/routers/billing.py).
    // Kredensial di sini sebelumnya HANYA lewat environment variable
    // MIDTRANS_* -- sekarang tersimpan di database, berlaku langsung tanpa
    // deploy ulang. Field SENGAJA generik (BUKAN spesifik satu provider --
    // TIDAK ADA dropdown Provider) supaya form yang sama tetap terpakai
    // kalau kelak platform pindah provider PGW; TIDAK semua field wajib
    // diisi, tiap provider butuh kombinasi kredensial berbeda.
    // ---------------------------------------------------------------
    billingGatewayCard.appendChild(MugenUI.el("h2", {}, "Billing SaaS – Payment Gateway"));
    billingGatewayCard.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Kredensial Payment Gateway milik PLATFORM (Rivoir) -- dipakai SELURUH tenant saat Owner membayar/memperpanjang paket langganan lewat menu Billing. Terpisah total dari Payment Gateway booking customer di bawah. Isi hanya field yang dibutuhkan provider yang dipakai."));

    const inBillingEnv = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "sandbox" }, "Sandbox"),
      MugenUI.el("option", { value: "production" }, "Production"),
    ]);
    const inBillingApiKey = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inBillingServerKey = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inBillingClientKey = MugenUI.el("input", { type: "text", autocomplete: "off" });
    const inBillingMerchantId = MugenUI.el("input", { type: "text" });
    const inBillingSecretKey = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inBillingWebhookUrl = MugenUI.el("input", { type: "text", placeholder: "https://api.rivoirsett.com/api/..." });

    billingGatewayCard.appendChild(MugenUI.el("label", {}, "Environment"));
    billingGatewayCard.appendChild(MugenUI.selectIcon(MugenIcons.filter, inBillingEnv));
    billingGatewayCard.appendChild(MugenUI.el("label", {}, "API Key (tidak dipakai Faspay)"));
    billingGatewayCard.appendChild(inBillingApiKey);
    billingGatewayCard.appendChild(MugenUI.el("label", {}, "Server Key (Faspay: User ID)"));
    billingGatewayCard.appendChild(inBillingServerKey);
    billingGatewayCard.appendChild(MugenUI.el("label", {}, "Client Key (tidak dipakai Faspay)"));
    billingGatewayCard.appendChild(inBillingClientKey);
    billingGatewayCard.appendChild(MugenUI.el("label", {}, "Merchant ID (Faspay: Merchant ID)"));
    billingGatewayCard.appendChild(inBillingMerchantId);
    billingGatewayCard.appendChild(MugenUI.el("label", {}, "Secret Key (Faspay: Password)"));
    billingGatewayCard.appendChild(inBillingSecretKey);
    billingGatewayCard.appendChild(MugenUI.el("label", {}, "Webhook / Callback URL"));
    billingGatewayCard.appendChild(inBillingWebhookUrl);
    // URL webhook SUNGGUHAN endpoint ini (SENGAJA TIDAK diganti namanya --
    // lihat routers/billing_webhook.py -- risiko operasional memutus
    // webhook yang mungkin sudah terdaftar di dashboard provider produksi)
    // -- daftarkan URL ini PERSIS di dashboard provider, field di atas
    // murni catatan Super Admin sendiri.
    billingGatewayCard.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:4px;" },
      `URL webhook aktif: ${MUGEN_API_BASE}/api/public/billing/midtrans-webhook`));
    // Provider RESMI: Faspay Xpress v4 -- satu akun Faspay HANYA bisa
    // mendaftarkan SATU Payment Notification URL & SATU Return URL untuk
    // KEDUA modul (Billing SaaS ini & Payment Gateway booking di bawah),
    // lihat gateway_notification_dispatch.py -- URL di atas TETAP aktif
    // (dipanggil secara internal), tapi yang benar-benar didaftarkan ke
    // Faspay adalah dispatcher tunggal di bawah ini.
    billingGatewayCard.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:4px;" },
      `Faspay Xpress v4: URL Payment Notification & Return URL yang SUNGGUHAN didaftarkan ke Faspay untuk SATU akun ini (dipakai bersama Payment Gateway booking di bawah) -- Payment Notification: ${MUGEN_API_BASE}/api/public/gateway/faspay-notification, Return URL: ${MUGEN_API_BASE}/api/public/gateway/faspay-return`));

    const errorBillingGateway = MugenUI.el("div", { class: "login-error" });
    const btnSimpanBillingGateway = MugenUI.el("button", { class: "btn-primary" }, "Simpan Payment Gateway Billing SaaS");
    billingGatewayCard.appendChild(errorBillingGateway);
    billingGatewayCard.appendChild(MugenUI.el("div", { style: "margin-top:12px;" }, btnSimpanBillingGateway));

    async function loadBillingGatewayConfig() {
      try {
        const cfg = await MugenApi.get("/api/superadmin/billing/gateway-config");
        inBillingEnv.value = cfg.environment || "sandbox";
        inBillingApiKey.value = cfg.api_key || "";
        inBillingServerKey.value = cfg.server_key || "";
        inBillingClientKey.value = cfg.client_key || "";
        inBillingMerchantId.value = cfg.merchant_id || "";
        inBillingSecretKey.value = cfg.secret_key || "";
        inBillingWebhookUrl.value = cfg.webhook_url || "";
      } catch (e) { errorBillingGateway.textContent = e.message; }
    }
    btnSimpanBillingGateway.addEventListener("click", async () => {
      errorBillingGateway.textContent = "";
      try {
        await MugenUI.withButtonLoading(btnSimpanBillingGateway, () => MugenApi.put("/api/superadmin/billing/gateway-config", {
          environment: inBillingEnv.value, api_key: inBillingApiKey.value, server_key: inBillingServerKey.value,
          client_key: inBillingClientKey.value, merchant_id: inBillingMerchantId.value,
          secret_key: inBillingSecretKey.value, webhook_url: inBillingWebhookUrl.value,
        }));
        MugenUI.toast("Konfigurasi Payment Gateway Billing SaaS disimpan.", "success");
        loadAuditLog();
      } catch (e) {
        errorBillingGateway.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // ---------------------------------------------------------------
    // 9. LANDING PAGE -- FAQ (FONDASI Multi-Tenant Phase 5)
    // ---------------------------------------------------------------
    const _wIk = (n, k = "rf-btn-ikon") => MugenUI.el("span", { class: k, html: MugenIcons[n] || "" });
    const _wKepala = (kartu, ikon, judul, sub) => kartu.appendChild(MugenUI.el("div", { class: "rf-judul-halaman rf-judul-kartu" }, [
      _wIk(ikon, "rf-judul-ikon rf-judul-ikon--kecil"),
      MugenUI.el("div", {}, [MugenUI.el("h2", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
    ]));
    const _wPesan = (teks) => MugenUI.el("div", { class: "rf-web-petunjuk" }, [_wIk("infoCircle", "rf-web-petunjuk-ikon"), MugenUI.el("span", {}, teks)]);
    const _wInputIkon = (ikon, input) => MugenUI.el("div", { class: "rf-input-ikon" }, [_wIk(ikon, "rf-input-ikon-svg"), input]);
    const _wErrDetail = (e) => (e.detail && e.detail.detail ? e.detail.detail : e.message);

    landingFaqCard.classList.add("rf-web-kartu");
    _wKepala(landingFaqCard, "tanya", "FAQ Landing Page", "Kelola daftar pertanyaan yang sering ditanyakan (FAQ) pada landing page Rivoir.");
    const landingFaqListBody = MugenUI.el("div", { class: "rf-web-kotak rf-web-kotak--tabel" });

    async function loadLandingFaq() {
      await MugenUI.refreshInto(landingFaqListBody, async () => {
      try {
        const list = (await MugenApi.get("/api/superadmin/landing/faq")).map((f, i) => ({ ...f, no: i + 1 }));
        return MugenUI.buildTable(
          [
            { key: "no", label: "No" },
            { key: "pertanyaan", label: "Pertanyaan", format: (v, f) => MugenUI.el("span", { title: f.jawaban || "" }, v) },
            {
              key: "aktif", label: "Status", format: (v) => MugenUI.el("span", { class: "rf-pill " + (v ? "rf-pill--hijau" : "rf-pill--abu") }, [
                MugenUI.el("span", { class: "rf-pill-ikon", html: (v ? MugenIcons.centang : MugenIcons.xCircle) || "" }), v ? "Aktif" : "Nonaktif",
              ]),
            },
            {
              key: "aksi", label: "Aksi", format: (_, f) => {
                const wrap = MugenUI.el("div", { class: "rf-aksi-ikon rf-web-aksi" });
                // Saklar aktif/nonaktif (kembali ke posisi semula kalau gagal).
                const cb = MugenUI.el("input", { type: "checkbox", role: "switch", "aria-label": `Status FAQ ${f.no}` });
                cb.checked = !!f.aktif;
                cb.addEventListener("change", async () => {
                  const menujuAktif = cb.checked;
                  cb.disabled = true;
                  try {
                    await MugenApi.put(`/api/superadmin/landing/faq/${f.id}`, { aktif: menujuAktif });
                    MugenUI.toast("FAQ diperbarui.", "success");
                    loadLandingFaq();
                  } catch (e) {
                    cb.checked = !menujuAktif;
                    cb.disabled = false;
                    MugenUI.toast(_wErrDetail(e), "error");
                  }
                });
                wrap.appendChild(MugenUI.el("span", { class: "rf-switch rf-switch--ungu" }, [cb, MugenUI.el("span", { class: "rf-switch-geser" })]));
                const btnHapus = MugenUI.el("button", { type: "button", class: "rf-ikon-btn rf-web-hapus", title: "Hapus FAQ", "aria-label": "Hapus FAQ", html: MugenIcons.sampah || "" });
                btnHapus.addEventListener("click", async () => {
                  if (!(await MugenUI.confirmModal({ message: "Hapus FAQ ini?", danger: true }))) return;
                  try {
                    await MugenUI.withButtonLoading(btnHapus, () => MugenApi.del(`/api/superadmin/landing/faq/${f.id}`));
                    MugenUI.toast("FAQ dihapus.", "success");
                    loadLandingFaq();
                  } catch (e) { MugenUI.toast(_wErrDetail(e), "error"); }
                });
                wrap.appendChild(btnHapus);
                return wrap;
              },
            },
          ],
          list,
          { emptyText: "Belum ada FAQ." },
        );
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      }, { skeleton: { kind: "table", cols: 3, rows: 3 } });
    }

    const inputFaqPertanyaan = MugenUI.el("input", { type: "text", placeholder: "Masukkan pertanyaan..." });
    const inputFaqJawaban = MugenUI.el("textarea", { rows: "4", placeholder: "Masukkan jawaban..." });
    const btnTambahFaq = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks rf-lebar-penuh" }, [_wIk("plus"), "Tambah FAQ"]);
    const errFaq = MugenUI.el("div", { class: "login-error" });
    landingFaqCard.appendChild(MugenUI.el("div", { class: "rf-web-faq-grid" }, [
      MugenUI.el("div", { class: "rf-web-kotak" }, [
        MugenUI.el("h3", {}, "Tambah FAQ Baru"),
        MugenUI.el("label", {}, "Pertanyaan"), inputFaqPertanyaan,
        MugenUI.el("label", {}, "Jawaban"), inputFaqJawaban,
        errFaq,
        btnTambahFaq,
      ]),
      landingFaqListBody,
    ]));

    btnTambahFaq.addEventListener("click", async () => {
      errFaq.textContent = "";
      try {
        await MugenUI.withButtonLoading(btnTambahFaq, () => MugenApi.post("/api/superadmin/landing/faq", {
          pertanyaan: inputFaqPertanyaan.value.trim(), jawaban: inputFaqJawaban.value.trim(),
        }));
        MugenUI.toast("FAQ ditambahkan.", "success");
        inputFaqPertanyaan.value = ""; inputFaqJawaban.value = "";
        loadLandingFaq();
      } catch (e) {
        errFaq.textContent = _wErrDetail(e);
      }
    });

    // ---------------------------------------------------------------
    // 10. LANDING PAGE -- KONTAK
    // ---------------------------------------------------------------
    // REVISI Hubungi Kami Dinamis: HANYA Email & WhatsApp -- masing-masing
    // dirender publik sebagai link mailto:/wa.me (lihat landing.js), field
    // yang kosong tidak ditampilkan. Alamat/Maps/Social media (dulu ada di
    // sini tapi TIDAK PERNAH dipakai frontend) dihapus sebagai pembersihan
    // kode mati -- lihat landing_db.py::_CONTACT_KEYS.
    landingContactCard.classList.add("rf-web-kartu");
    _wKepala(landingContactCard, "surat", "Kontak Landing Page", "Atur informasi kontak yang ditampilkan di landing page Rivoir.");

    const inputContactEmail = MugenUI.el("input", { type: "text", placeholder: "contoh@rivoir.com" });
    const inputContactWhatsapp = MugenUI.el("input", { type: "text", placeholder: "6281234567890" });
    const btnSimpanContact = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks rf-lebar-penuh" }, [_wIk("simpan"), "Simpan Kontak"]);
    const errContact = MugenUI.el("div", { class: "login-error" });

    landingContactCard.appendChild(MugenUI.el("div", { class: "rf-web-baris" }, [
      MugenUI.el("label", {}, "Email Platform"),
      MugenUI.el("div", {}, [
        _wInputIkon("surat", inputContactEmail),
        _wPesan("Akan ditampilkan sebagai tautan klik untuk mengirim email. Kosongkan jika tidak ingin menampilkan email."),
      ]),
    ]));
    landingContactCard.appendChild(MugenUI.el("div", { class: "rf-web-baris" }, [
      MugenUI.el("label", {}, "Nomor WhatsApp"),
      MugenUI.el("div", {}, [
        _wInputIkon("whatsapp", inputContactWhatsapp),
        _wPesan("Akan ditampilkan sebagai tautan klik untuk chat WhatsApp. Kosongkan jika tidak ingin menampilkan WhatsApp."),
      ]),
    ]));
    landingContactCard.appendChild(errContact);
    landingContactCard.appendChild(btnSimpanContact);

    async function loadLandingContact() {
      try {
        const contact = await MugenApi.get("/api/superadmin/landing/contact");
        inputContactEmail.value = contact.platform_contact_email || "";
        inputContactWhatsapp.value = contact.platform_contact_whatsapp || "";
      } catch (e) {
        errContact.textContent = e.message;
      }
    }

    btnSimpanContact.addEventListener("click", async () => {
      errContact.textContent = "";
      try {
        await MugenUI.withButtonLoading(btnSimpanContact, () => MugenApi.put("/api/superadmin/landing/contact", {
          platform_contact_email: inputContactEmail.value.trim(),
          platform_contact_whatsapp: inputContactWhatsapp.value.trim(),
        }));
        MugenUI.toast("Kontak disimpan.", "success");
      } catch (e) {
        errContact.textContent = _wErrDetail(e);
      }
    });

    // ---------------------------------------------------------------
    // 11. LANDING PAGE -- FOOTER
    // ---------------------------------------------------------------
    // HANYA tagline singkat yang dinamis -- kolom link navigasi & teks
    // copyright footer TETAP hardcode di index.html (lihat landing_db.py::
    // _FOOTER_KEYS).
    landingFooterCard.classList.add("rf-web-kartu");
    _wKepala(landingFooterCard, "kutip", "Footer Landing Page", "Atur tagline (deskripsi singkat) yang ditampilkan di bagian footer landing page Rivoir.");

    const inputFooterTagline = MugenUI.el("textarea", { rows: "4" });
    const btnSimpanFooter = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks rf-lebar-penuh" }, [_wIk("simpan"), "Simpan Footer"]);
    const errFooter = MugenUI.el("div", { class: "login-error" });

    landingFooterCard.appendChild(MugenUI.el("label", {}, "Tagline Footer"));
    landingFooterCard.appendChild(inputFooterTagline);
    landingFooterCard.appendChild(_wPesan("Kosongkan jika ingin menggunakan tagline default dari sistem."));
    landingFooterCard.appendChild(errFooter);
    landingFooterCard.appendChild(btnSimpanFooter);

    async function loadLandingFooter() {
      try {
        const footer = await MugenApi.get("/api/superadmin/landing/footer");
        inputFooterTagline.value = footer.platform_footer_tagline || "";
      } catch (e) {
        errFooter.textContent = e.message;
      }
    }

    btnSimpanFooter.addEventListener("click", async () => {
      errFooter.textContent = "";
      try {
        await MugenUI.withButtonLoading(btnSimpanFooter, () => MugenApi.put("/api/superadmin/landing/footer", {
          platform_footer_tagline: inputFooterTagline.value.trim(),
        }));
        MugenUI.toast("Footer disimpan.", "success");
      } catch (e) {
        errFooter.textContent = _wErrDetail(e);
      }
    });

    // ---------------------------------------------------------------
    // 12. PAYMENT GATEWAY (booking publik, platform-wide -- SATU merchant
    // account dipakai bersama SELURUH tenant, lihat payment_gateway_db.py.
    // Kredensial di sini TERPISAH TOTAL dari "Konfigurasi Subscription"/
    // "Paket Billing"/"Billing SaaS – Payment Gateway" di atas -- itu untuk
    // Owner membayar LANGGANAN platform ini, ini untuk CUSTOMER membayar
    // booking.)
    // ---------------------------------------------------------------
    paymentGatewayCard.appendChild(MugenUI.el("h2", {}, "Payment Gateway"));
    paymentGatewayCard.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Kredensial provider PGW (dipakai SELURUH toko lewat metode \"Payment Gateway\" di halaman booking publik) + channel pembayaran yang aktif & urutan tampilnya. Tersimpan di database, berlaku langsung tanpa perlu deploy ulang."));

    const inPgwProvider = MugenUI.el("input", { type: "text", placeholder: "Nama provider Payment Gateway" });
    const selPgwEnv = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "sandbox" }, "Sandbox"),
      MugenUI.el("option", { value: "production" }, "Production"),
    ]);
    const inPgwApiKey = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inPgwServerKey = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inPgwClientKey = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inPgwMerchantId = MugenUI.el("input", { type: "text" });
    const inPgwSecretKey = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inPgwWebhookUrl = MugenUI.el("input", { type: "text", placeholder: "https://api.rivoirsett.com/api/..." });

    paymentGatewayCard.appendChild(MugenUI.el("label", {}, "Provider"));
    paymentGatewayCard.appendChild(inPgwProvider);
    paymentGatewayCard.appendChild(MugenUI.el("label", {}, "Environment"));
    paymentGatewayCard.appendChild(MugenUI.selectIcon(MugenIcons.filter, selPgwEnv));
    paymentGatewayCard.appendChild(MugenUI.el("label", {}, "API Key (tidak dipakai Faspay)"));
    paymentGatewayCard.appendChild(inPgwApiKey);
    paymentGatewayCard.appendChild(MugenUI.el("label", {}, "Server Key (Faspay: User ID)"));
    paymentGatewayCard.appendChild(inPgwServerKey);
    paymentGatewayCard.appendChild(MugenUI.el("label", {}, "Client Key (tidak dipakai Faspay)"));
    paymentGatewayCard.appendChild(inPgwClientKey);
    paymentGatewayCard.appendChild(MugenUI.el("label", {}, "Merchant ID (Faspay: Merchant ID)"));
    paymentGatewayCard.appendChild(inPgwMerchantId);
    paymentGatewayCard.appendChild(MugenUI.el("label", {}, "Secret Key (Faspay: Password)"));
    paymentGatewayCard.appendChild(inPgwSecretKey);
    paymentGatewayCard.appendChild(MugenUI.el("label", {}, "Webhook / Callback URL"));
    paymentGatewayCard.appendChild(inPgwWebhookUrl);
    // URL webhook SUNGGUHAN endpoint ini (booking_gateway_webhook.py) --
    // daftarkan URL ini PERSIS di dashboard provider, field di atas murni
    // catatan Super Admin sendiri.
    paymentGatewayCard.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:4px;" },
      `URL webhook aktif: ${MUGEN_API_BASE}/api/public/booking/gateway-webhook`));
    // Provider RESMI: Faspay Xpress v4 -- lihat catatan identik di kartu
    // "Billing SaaS – Payment Gateway" di atas (satu akun Faspay dipakai
    // bersama, HANYA satu Payment Notification URL & satu Return URL yang
    // bisa didaftarkan).
    paymentGatewayCard.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:4px;" },
      `Faspay Xpress v4: URL Payment Notification & Return URL yang SUNGGUHAN didaftarkan ke Faspay untuk SATU akun ini (dipakai bersama Billing SaaS di atas) -- Payment Notification: ${MUGEN_API_BASE}/api/public/gateway/faspay-notification, Return URL: ${MUGEN_API_BASE}/api/public/gateway/faspay-return`));

    paymentGatewayCard.appendChild(MugenUI.el("label", { style: "margin-top:8px;" }, "Channel Pembayaran (aktif & urutan tampil)"));
    // AUDIT (pre-merge): SESUAI keputusan eksplisit soal payment_channel --
    // daftar/urutan di bawah ini BELUM benar-benar mengontrol apa pun untuk
    // Faspay saat ini (payment_gateway_client.py SENGAJA TIDAK mengirim
    // payment_channel di buat_transaksi() -- Faspay menampilkan SEMUA
    // channel aktif di Merchant ID apa adanya, terlepas pengaturan ini).
    // Tersimpan supaya siap dipakai begitu Faspay menyediakan daftar kode
    // channel resmi -- TIDAK dihapus dari UI, hanya belum berefek.
    paymentGatewayCard.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:2px;margin-bottom:6px;" },
      "Belum berefek ke halaman pembayaran Faspay saat ini -- Faspay menampilkan semua channel aktif di Merchant ID apa adanya. Pengaturan ini tersimpan untuk diaktifkan begitu Faspay menyediakan daftar kode channel resmi."));
    const pgwChannelList = MugenUI.el("div", { style: "display:flex;flex-direction:column;gap:6px;margin:8px 0;" });
    paymentGatewayCard.appendChild(pgwChannelList);

    const errorPgw = MugenUI.el("div", { class: "login-error" });
    const btnSimpanPgw = MugenUI.el("button", { class: "btn-primary" }, "Simpan Payment Gateway");
    paymentGatewayCard.appendChild(errorPgw);
    paymentGatewayCard.appendChild(MugenUI.el("div", { style: "margin-top:12px;" }, btnSimpanPgw));

    // channelOrder: SEMUA channel yang didukung (lihat channel_label dari
    // backend), disusun [aktif dulu sesuai urutan tersimpan] lalu [sisanya
    // yang belum aktif] -- checkbox menentukan aktif/tidak, tombol ↑/↓
    // menggeser posisi (URUTAN array = urutan tampil di wizard booking
    // publik begitu disimpan), pola SAMA seperti reorder Gallery di
    // pages/booking.js (drag dianggap kurang andal di layar sentuh, ↑/↓
    // lebih pasti).
    let channelOrder = [];
    let channelLabel = {};
    const channelCheckbox = {};

    function renderPgwChannelList() {
      pgwChannelList.innerHTML = "";
      channelOrder.forEach((key, idx) => {
        const sudahAda = channelCheckbox[key]; // preserve toggle state milik key ini lintas re-render (reorder)
        const cb = MugenUI.el("input", { type: "checkbox" });
        cb.checked = sudahAda ? sudahAda.checked : false;
        channelCheckbox[key] = cb;
        const btnNaik = MugenUI.el("button", { type: "button", title: "Naikkan urutan" }, "↑");
        btnNaik.disabled = idx === 0;
        btnNaik.addEventListener("click", () => {
          [channelOrder[idx - 1], channelOrder[idx]] = [channelOrder[idx], channelOrder[idx - 1]];
          renderPgwChannelList();
        });
        const btnTurun = MugenUI.el("button", { type: "button", title: "Turunkan urutan" }, "↓");
        btnTurun.disabled = idx === channelOrder.length - 1;
        btnTurun.addEventListener("click", () => {
          [channelOrder[idx], channelOrder[idx + 1]] = [channelOrder[idx + 1], channelOrder[idx]];
          renderPgwChannelList();
        });
        pgwChannelList.appendChild(MugenUI.el("div", { style: "display:flex;align-items:center;gap:8px;" }, [
          cb, MugenUI.el("span", { style: "flex:1;" }, channelLabel[key] || key), btnNaik, btnTurun,
        ]));
      });
    }

    async function loadPaymentGatewayConfig() {
      try {
        const cfg = await MugenApi.get("/api/superadmin/payment-gateway/config");
        inPgwProvider.value = cfg.pgw_provider || "";
        selPgwEnv.value = cfg.pgw_environment || "sandbox";
        inPgwApiKey.value = cfg.pgw_api_key || "";
        inPgwServerKey.value = cfg.pgw_server_key || "";
        inPgwClientKey.value = cfg.pgw_client_key || "";
        inPgwMerchantId.value = cfg.pgw_merchant_id || "";
        inPgwSecretKey.value = cfg.pgw_secret_key || "";
        inPgwWebhookUrl.value = cfg.pgw_webhook_url || "";
        channelLabel = cfg.channel_label || {};
        const aktif = cfg.metode_aktif || [];
        const belumAktif = Object.keys(channelLabel).filter((k) => !aktif.includes(k));
        channelOrder = [...aktif, ...belumAktif];
        renderPgwChannelList();
        for (const key of aktif) if (channelCheckbox[key]) channelCheckbox[key].checked = true;
      } catch (e) { errorPgw.textContent = e.message; }
    }
    btnSimpanPgw.addEventListener("click", async () => {
      errorPgw.textContent = "";
      const metode_aktif = channelOrder.filter((key) => channelCheckbox[key] && channelCheckbox[key].checked);
      try {
        await MugenUI.withButtonLoading(btnSimpanPgw, () => MugenApi.put("/api/superadmin/payment-gateway/config", {
          provider: inPgwProvider.value, environment: selPgwEnv.value, api_key: inPgwApiKey.value,
          server_key: inPgwServerKey.value, client_key: inPgwClientKey.value, merchant_id: inPgwMerchantId.value,
          secret_key: inPgwSecretKey.value, webhook_url: inPgwWebhookUrl.value, metode_aktif,
        }));
        MugenUI.toast("Konfigurasi Payment Gateway disimpan.", "success");
        loadAuditLog();
      } catch (e) {
        errorPgw.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // ---------------------------------------------------------------
    // Migrasi Faspay SNAP Advance -- kartu konfigurasi TERPISAH dari kartu
    // "Payment Gateway" (Xpress v4) di atas, lihat snap_advance_db.py.
    // SNAP SEKARANG SUDAH di-wire lewat payment_provider_client.py (seam
    // dinamis) ke checkout booking (metode "gateway", channel VA/QRIS) DAN
    // billing SaaS -- mengisi/mengubah kredensial di sini LANGSUNG
    // memengaruhi checkout yang sedang berjalan (bukan lagi sekadar
    // persiapan), lihat routers/booking.py::public_buat_booking()/
    // routers/billing.py::checkout(). Xpress v4 TETAP ada, tidak dipanggil
    // lagi dari checkout mana pun, hanya untuk transaksi lama yang masih
    // berjalan lewatnya.
    // ---------------------------------------------------------------
    snapAdvanceCard.appendChild(MugenUI.el("h2", {}, "Faspay SNAP Advance"));
    snapAdvanceCard.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Provider AKTIF untuk checkout booking (metode Payment Gateway) & billing SaaS -- MENGGANTIKAN Payment Gateway (Xpress v4) di atas. VA & QRIS sudah diimplementasikan sesuai dokumen resmi Faspay & LANGSUNG dipakai customer/Owner begitu channel-nya dicentang aktif di bawah. Direct Debit & Registrasi/Account Binding-nya MASIH PENDING FASPAY -- belum bisa dipilih customer sama sekali sampai dikonfirmasi."));

    const inSnapEnv = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "sandbox" }, "Sandbox"),
      MugenUI.el("option", { value: "production" }, "Production"),
    ]);
    const inSnapSandboxUrl = MugenUI.el("input", { type: "text", placeholder: "mis. https://debit-sandbox.faspay.co.id" });
    const inSnapProductionUrl = MugenUI.el("input", { type: "text", placeholder: "PENDING FASPAY -- domain production belum dikonfirmasi" });
    const inSnapMerchantId = MugenUI.el("input", { type: "text" });
    const inSnapPartnerId = MugenUI.el("input", { type: "text" });
    const inSnapClientId = MugenUI.el("input", { type: "text" });
    // Kredensial di bawah SENGAJA terpisah sandbox/production (Faspay
    // menerbitkan keypair BERBEDA per environment) -- Merchant/Partner/
    // Channel ID di atas TETAP satu field (Faspay mengonfirmasi ID yang
    // sama dipakai kedua environment, cuma domain yang beda).
    const inSnapSandboxClientSecret = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inSnapSandboxPrivateKey = MugenUI.el("textarea", { rows: "4", placeholder: "-----BEGIN PRIVATE KEY-----" });
    const inSnapSandboxPublicKey = MugenUI.el("textarea", { rows: "4", placeholder: "-----BEGIN PUBLIC KEY----- (public key Faspay sandbox, untuk verifikasi webhook)" });
    const inSnapSandboxWebhookSecret = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inSnapProductionClientSecret = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inSnapProductionPrivateKey = MugenUI.el("textarea", { rows: "4", placeholder: "-----BEGIN PRIVATE KEY-----" });
    const inSnapProductionPublicKey = MugenUI.el("textarea", { rows: "4", placeholder: "-----BEGIN PUBLIC KEY----- (public key Faspay production, untuk verifikasi webhook)" });
    const inSnapProductionWebhookSecret = MugenUI.el("input", { type: "password", autocomplete: "off" });
    const inSnapChannelId = MugenUI.el("input", { type: "text", placeholder: "mis. 77001" });
    const inSnapTimeout = MugenUI.el("input", { type: "number", min: "1" });
    const inSnapRetryMax = MugenUI.el("input", { type: "number", min: "0" });
    // Masa berlaku pembayaran (menit) yang dikirim ke Faspay sebagai expiredDate (VA) / validityPeriod (QRIS).
    const inSnapMasaBooking = MugenUI.el("input", { type: "number", min: "5", max: "1440", placeholder: "15" });
    const inSnapMasaPos = MugenUI.el("input", { type: "number", min: "5", max: "1440", placeholder: "15" });
    const inSnapMasaBilling = MugenUI.el("input", { type: "number", min: "0", max: "1440", placeholder: "0" });

    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Environment"));
    snapAdvanceCard.appendChild(MugenUI.selectIcon(MugenIcons.filter, inSnapEnv));
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Sandbox Base URL"));
    snapAdvanceCard.appendChild(inSnapSandboxUrl);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Production Base URL"));
    snapAdvanceCard.appendChild(inSnapProductionUrl);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Merchant ID"));
    snapAdvanceCard.appendChild(inSnapMerchantId);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Partner ID"));
    snapAdvanceCard.appendChild(inSnapPartnerId);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Client ID (opsional -- TIDAK dipakai signature Create VA/QRIS/Direct Debit, klarifikasi resmi Faspay)"));
    snapAdvanceCard.appendChild(inSnapClientId);
    snapAdvanceCard.appendChild(MugenUI.el("h3", { style: "margin-top:16px;" }, "Kredensial Sandbox"));
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Client Secret (opsional -- TIDAK dipakai signature Create VA/QRIS/Direct Debit, klarifikasi resmi Faspay)"));
    snapAdvanceCard.appendChild(inSnapSandboxClientSecret);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Private Key (RSA, milik merchant -- untuk menandatangani permintaan)"));
    snapAdvanceCard.appendChild(inSnapSandboxPrivateKey);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Public Key Faspay (untuk memverifikasi webhook masuk)"));
    snapAdvanceCard.appendChild(inSnapSandboxPublicKey);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Webhook Secret (kalau ada)"));
    snapAdvanceCard.appendChild(inSnapSandboxWebhookSecret);

    snapAdvanceCard.appendChild(MugenUI.el("h3", { style: "margin-top:16px;" }, "Kredensial Production"));
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Client Secret (opsional -- TIDAK dipakai signature Create VA/QRIS/Direct Debit, klarifikasi resmi Faspay)"));
    snapAdvanceCard.appendChild(inSnapProductionClientSecret);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Private Key (RSA, milik merchant -- untuk menandatangani permintaan)"));
    snapAdvanceCard.appendChild(inSnapProductionPrivateKey);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Public Key Faspay (untuk memverifikasi webhook masuk)"));
    snapAdvanceCard.appendChild(inSnapProductionPublicKey);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Webhook Secret (kalau ada)"));
    snapAdvanceCard.appendChild(inSnapProductionWebhookSecret);

    snapAdvanceCard.appendChild(MugenUI.el("label", { style: "margin-top:16px;" }, "CHANNEL-ID (identifier layanan API Faspay, BUKAN kode bank -- diberikan Faspay, mis. 77001)"));
    snapAdvanceCard.appendChild(inSnapChannelId);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Bank VA Aktif (customer memilih salah satu saat checkout)"));
    const snapQrisList = MugenUI.el("div", { style: "display:flex;flex-direction:column;gap:6px;margin:8px 0;" });
    const snapQrisCheckbox = {};
    const snapVaBankList = MugenUI.el("div", { style: "display:flex;flex-direction:column;gap:6px;margin:8px 0;" });
    snapAdvanceCard.appendChild(snapVaBankList);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Penyedia QRIS Aktif"));
    snapAdvanceCard.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Centang penyedia QRIS yang boleh dipakai. Customer tidak memilih penyedia: sistem memakai yang dicentang secara berurutan, dan kalau satu gangguan (QR tidak terbit) langsung mencoba yang lain."));
    snapAdvanceCard.appendChild(snapQrisList);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Timeout (detik)"));
    snapAdvanceCard.appendChild(inSnapTimeout);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Retry Max"));
    snapAdvanceCard.appendChild(inSnapRetryMax);
    snapAdvanceCard.appendChild(MugenUI.el("h3", { style: "margin-top:16px;" }, "Masa Berlaku Pembayaran"));
    snapAdvanceCard.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Berapa lama QR/Virtual Account bisa dibayar, dalam menit (5-1440). Dikirim ke Faspay sebagai expiredDate (VA) dan validityPeriod (QRIS), jadi QR/VA ikut mati di Faspay. Untuk Booking dan POS, angka yang sama juga jadi batas pembatalan otomatis di aplikasi. Hanya berlaku untuk transaksi BARU."));
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Booking (menit)"));
    snapAdvanceCard.appendChild(inSnapMasaBooking);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "POS / Kasir (menit)"));
    snapAdvanceCard.appendChild(inSnapMasaPos);
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "Billing langganan & lisensi (menit, 0 = sampai akhir hari)"));
    snapAdvanceCard.appendChild(inSnapMasaBilling);
    snapAdvanceCard.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:4px;" },
      `URL Payment Notification SNAP Advance (TIGA path terpisah, satu per produk -- sesuai klarifikasi resmi Faspay, BUKAN lagi satu URL gabungan): VA ${MUGEN_API_BASE}/v1.0/transfer-va/payment -- QRIS ${MUGEN_API_BASE}/v1.0/qr/qr-mpm-notify -- Direct Debit ${MUGEN_API_BASE}/v1.0/debit/notify`));

    snapAdvanceCard.appendChild(MugenUI.el("label", { style: "margin-top:8px;" }, "Channel Aktif"));
    snapAdvanceCard.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:2px;margin-bottom:6px;" },
      "QRIS sekarang sudah diimplementasikan sesuai dokumen resmi Faspay -- centang untuk mengaktifkan. Dynamic E-Wallet (di luar QRIS) BELUM tersedia -- dokumen resmi belum diberikan, sengaja tidak ditebak. \"E-Wallet: ShopeePay/DANA/OVO\" (Direct Debit) SUDAH BISA diaktifkan (PERMINTAAN Owner), TAPI BELUM PERNAH divalidasi transaksi nyata ke Faspay -- coba transaksi kecil dulu sebelum diumumkan ke customer. Centang channel-nya di sini, LALU pilih provider spesifik mana saja yang aktif di daftar \"E-Wallet Direct Debit Aktif\" di bawah."));
    const snapChannelList = MugenUI.el("div", { style: "display:flex;flex-direction:column;gap:6px;margin:8px 0;" });
    snapAdvanceCard.appendChild(snapChannelList);

    // FITUR BARU E-Wallet via Direct Debit (PERMINTAAN Owner, BELUM TERUJI
    // ke Faspay -- lihat snap_advance_db.py): pola SAMA PERSIS "Bank VA
    // Aktif" di atas (renderSnapVaBankList()), daftar provider spesifik
    // (ShopeePay/DANA/OVO) yang customer bisa pilih saat checkout.
    snapAdvanceCard.appendChild(MugenUI.el("label", {}, "E-Wallet Direct Debit Aktif (BELUM TERUJI -- coba transaksi kecil dulu)"));
    const snapDirectDebitEwalletList = MugenUI.el("div", { style: "display:flex;flex-direction:column;gap:6px;margin:8px 0;" });
    snapAdvanceCard.appendChild(snapDirectDebitEwalletList);

    const errorSnap = MugenUI.el("div", { class: "login-error" });
    const btnSimpanSnap = MugenUI.el("button", { class: "btn-primary" }, "Simpan SNAP Advance");
    snapAdvanceCard.appendChild(errorSnap);
    snapAdvanceCard.appendChild(MugenUI.el("div", { style: "margin-top:12px;" }, btnSimpanSnap));

    let snapChannelLabel = {};
    const snapChannelCheckbox = {};

    function renderSnapChannelList() {
      snapChannelList.innerHTML = "";
      for (const key of Object.keys(snapChannelLabel)) {
        const sudahAda = snapChannelCheckbox[key];
        const cb = MugenUI.el("input", { type: "checkbox" });
        cb.checked = sudahAda ? sudahAda.checked : false;
        snapChannelCheckbox[key] = cb;
        snapChannelList.appendChild(MugenUI.el("div", { style: "display:flex;align-items:center;gap:8px;" }, [
          cb, MugenUI.el("span", {}, snapChannelLabel[key] || key),
        ]));
      }
    }

    // Fitur multi-bank VA: GANTI dropdown single-select "Bank VA Default"
    // lama -- customer sekarang bisa pilih bank APA PUN yang dicentang aktif
    // di sini (lihat payment_provider_client.py::va_bank_aktif()), bukan
    // cuma satu default platform-wide. Pola render SAMA PERSIS
    // renderSnapChannelList() di atas.
    let snapVaBankLabel = {};
    const snapVaBankCheckbox = {};

    function renderSnapQrisList(label) {
      snapQrisList.innerHTML = "";
      for (const [kode, nama] of Object.entries(label)) {
        const cb = MugenUI.el("input", { type: "checkbox" });
        cb.checked = snapQrisCheckbox[kode] ? snapQrisCheckbox[kode].checked : false;
        snapQrisCheckbox[kode] = cb;
        snapQrisList.appendChild(MugenUI.el("div", { style: "display:flex;align-items:center;gap:10px;" }, [
          cb, MugenUI.el("span", {}, nama),
        ]));
      }
    }

    function renderSnapVaBankList() {
      snapVaBankList.innerHTML = "";
      for (const key of Object.keys(snapVaBankLabel)) {
        const sudahAda = snapVaBankCheckbox[key];
        const cb = MugenUI.el("input", { type: "checkbox" });
        cb.checked = sudahAda ? sudahAda.checked : false;
        snapVaBankCheckbox[key] = cb;
        snapVaBankList.appendChild(MugenUI.el("div", { style: "display:flex;align-items:center;gap:10px;" }, [
          cb, MugenUI.bankLogoBadge(key, "sm"), MugenUI.el("span", {}, MugenUI.bankNamaLengkap(key, snapVaBankLabel[key])),
        ]));
      }
    }

    // FITUR BARU E-Wallet via Direct Debit: pola SAMA PERSIS
    // renderSnapVaBankList() di atas.
    let snapDirectDebitEwalletLabel = {};
    const snapDirectDebitEwalletCheckbox = {};

    function renderSnapDirectDebitEwalletList() {
      snapDirectDebitEwalletList.innerHTML = "";
      for (const key of Object.keys(snapDirectDebitEwalletLabel)) {
        const sudahAda = snapDirectDebitEwalletCheckbox[key];
        const cb = MugenUI.el("input", { type: "checkbox" });
        cb.checked = sudahAda ? sudahAda.checked : false;
        snapDirectDebitEwalletCheckbox[key] = cb;
        snapDirectDebitEwalletList.appendChild(MugenUI.el("div", { style: "display:flex;align-items:center;gap:10px;" }, [
          cb, MugenUI.el("span", {}, `${key} -- ${snapDirectDebitEwalletLabel[key]}`),
        ]));
      }
    }

    async function loadSnapAdvanceConfig() {
      try {
        const cfg = await MugenApi.get("/api/superadmin/snap-advance/config");
        inSnapEnv.value = cfg.snap_environment || "sandbox";
        inSnapSandboxUrl.value = cfg.snap_sandbox_base_url || "";
        inSnapProductionUrl.value = cfg.snap_production_base_url || "";
        inSnapMerchantId.value = cfg.snap_merchant_id || "";
        inSnapPartnerId.value = cfg.snap_partner_id || "";
        inSnapClientId.value = cfg.snap_client_id || "";
        // BUGFIX keamanan: get_config() TIDAK PERNAH lagi mengirim nilai asli
        // untuk field rahasia (private key/client secret/webhook secret) --
        // lihat snap_advance_db.py::get_config(). Input dikosongkan (BUKAN
        // diisi ulang) dan diberi placeholder dari penanda `_terisi`, supaya
        // private key RSA tidak lagi ikut mendarat di browser tiap halaman
        // dibuka. Mengirim field ini KOSONG saat Simpan berarti "tidak
        // diubah" (lihat snap_advance_db.py::update_config()) -- isi ulang
        // HANYA kalau memang mau mengganti nilainya.
        inSnapSandboxClientSecret.value = "";
        inSnapSandboxClientSecret.placeholder = cfg.snap_sandbox_client_secret_terisi ? "(sudah diisi -- kosongkan supaya tidak berubah)" : "";
        inSnapSandboxPrivateKey.value = "";
        inSnapSandboxPrivateKey.placeholder = cfg.snap_sandbox_private_key_terisi
          ? "(sudah diisi -- kosongkan supaya tidak berubah)" : "-----BEGIN PRIVATE KEY-----";
        inSnapSandboxPublicKey.value = cfg.snap_sandbox_faspay_public_key || "";
        inSnapSandboxWebhookSecret.value = "";
        inSnapSandboxWebhookSecret.placeholder = cfg.snap_sandbox_webhook_secret_terisi ? "(sudah diisi -- kosongkan supaya tidak berubah)" : "";
        inSnapProductionClientSecret.value = "";
        inSnapProductionClientSecret.placeholder = cfg.snap_production_client_secret_terisi ? "(sudah diisi -- kosongkan supaya tidak berubah)" : "";
        inSnapProductionPrivateKey.value = "";
        inSnapProductionPrivateKey.placeholder = cfg.snap_production_private_key_terisi
          ? "(sudah diisi -- kosongkan supaya tidak berubah)" : "-----BEGIN PRIVATE KEY-----";
        inSnapProductionPublicKey.value = cfg.snap_production_faspay_public_key || "";
        inSnapProductionWebhookSecret.value = "";
        inSnapProductionWebhookSecret.placeholder = cfg.snap_production_webhook_secret_terisi ? "(sudah diisi -- kosongkan supaya tidak berubah)" : "";
        inSnapChannelId.value = cfg.snap_channel_id || "";
        inSnapTimeout.value = cfg.snap_timeout_detik || 30;
        inSnapRetryMax.value = cfg.snap_retry_max || 3;
        inSnapMasaBooking.value = cfg.snap_masa_berlaku_booking_menit ?? 15;
        inSnapMasaPos.value = cfg.snap_masa_berlaku_pos_menit ?? 15;
        inSnapMasaBilling.value = cfg.snap_masa_berlaku_billing_menit ?? 0;
        snapChannelLabel = cfg.channel_label || {};
        renderSnapChannelList();
        snapVaBankLabel = cfg.va_channel_code_label || {};
        renderSnapVaBankList();
        renderSnapQrisList(cfg.qris_channel_code_label || {});
        for (const kode of (cfg.snap_qris_channel_aktif || [])) if (snapQrisCheckbox[kode]) snapQrisCheckbox[kode].checked = true;
        for (const key of (cfg.snap_va_bank_aktif || [])) if (snapVaBankCheckbox[key]) snapVaBankCheckbox[key].checked = true;
        snapDirectDebitEwalletLabel = cfg.direct_debit_ewallet_label || {};
        renderSnapDirectDebitEwalletList();
        for (const key of (cfg.snap_direct_debit_ewallet_aktif || []))
          if (snapDirectDebitEwalletCheckbox[key]) snapDirectDebitEwalletCheckbox[key].checked = true;
        for (const key of (cfg.snap_channel_aktif || [])) if (snapChannelCheckbox[key]) snapChannelCheckbox[key].checked = true;
      } catch (e) { errorSnap.textContent = e.message; }
    }
    btnSimpanSnap.addEventListener("click", async () => {
      errorSnap.textContent = "";
      const channel_aktif = Object.keys(snapChannelCheckbox).filter((key) => snapChannelCheckbox[key].checked);
      const va_bank_aktif = Object.keys(snapVaBankCheckbox).filter((key) => snapVaBankCheckbox[key].checked);
      const qris_channel_aktif = Object.keys(snapQrisCheckbox).filter((key) => snapQrisCheckbox[key].checked);
      const direct_debit_ewallet_aktif = Object.keys(snapDirectDebitEwalletCheckbox).filter((key) => snapDirectDebitEwalletCheckbox[key].checked);
      try {
        await MugenUI.withButtonLoading(btnSimpanSnap, () => MugenApi.put("/api/superadmin/snap-advance/config", {
          environment: inSnapEnv.value, sandbox_base_url: inSnapSandboxUrl.value,
          production_base_url: inSnapProductionUrl.value, merchant_id: inSnapMerchantId.value,
          partner_id: inSnapPartnerId.value, client_id: inSnapClientId.value,
          sandbox_client_secret: inSnapSandboxClientSecret.value, production_client_secret: inSnapProductionClientSecret.value,
          sandbox_private_key: inSnapSandboxPrivateKey.value, production_private_key: inSnapProductionPrivateKey.value,
          sandbox_faspay_public_key: inSnapSandboxPublicKey.value, production_faspay_public_key: inSnapProductionPublicKey.value,
          sandbox_webhook_secret: inSnapSandboxWebhookSecret.value, production_webhook_secret: inSnapProductionWebhookSecret.value,
          timeout_detik: Number(inSnapTimeout.value) || 30,
          retry_max: Number(inSnapRetryMax.value) || 0, channel_aktif,
          channel_id: inSnapChannelId.value, va_bank_aktif, qris_channel_aktif,
          direct_debit_ewallet_aktif,
          masa_berlaku_booking_menit: Number(inSnapMasaBooking.value) || 15,
          masa_berlaku_pos_menit: Number(inSnapMasaPos.value) || 15,
          masa_berlaku_billing_menit: Number(inSnapMasaBilling.value) || 0,
        }));
        MugenUI.toast("Konfigurasi SNAP Advance disimpan.", "success");
        loadAuditLog();
      } catch (e) {
        errorSnap.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });

    // ---------------------------------------------------------------
    // 13. RIWAYAT TRANSAKSI (Implementasi Payment Gateway & Riwayat
    // Transaksi Multi-Tenant, restrukturisasi ledger Agustus 2026) -- pusat
    // monitoring transaksi pembayaran platform, murni MEMBACA lewat
    // transaction_report_db.py (require_superadmin, lihat routers/
    // transaction_report.py). Status pembayaran yang tampil di sini TIDAK
    // PERNAH bisa diubah dari layar ini -- HANYA berubah lewat webhook
    // resmi provider (billing_webhook.py/booking_gateway_webhook.py).
    //
    // DUA LEDGER TERPISAH, `jenis` DIKUNCI per bagian (bukan dropdown) --
    // bikinBagianRiwayat() di bawah dipanggil DUA KALI dengan jenisTetap
    // berbeda, masing-masing punya filter/summary/tabel/export SENDIRI,
    // TIDAK PERNAH memanggil endpoint tanpa `jenis` (yang akan
    // menggabungkan keduanya).
    // ---------------------------------------------------------------
    const TRX_STATUS_LABEL = {
      menunggu_pembayaran: "Menunggu Pembayaran",
      diproses: "Sedang Diproses",
      berhasil: "Berhasil",
      gagal: "Gagal",
      kedaluwarsa: "Kedaluwarsa",
      dibatalkan: "Dibatalkan",
      refund: "Refund",
    };
    const TRX_STATUS_BADGE = {
      menunggu_pembayaran: "badge-libur",
      diproses: "badge-libur",
      berhasil: "badge-success",
      gagal: "badge-danger",
      kedaluwarsa: "badge-danger",
      dibatalkan: "badge-danger",
      refund: "badge-warning",
    };

    function trxStatusBadge(status) {
      return MugenUI.el("span", { class: "badge" + (TRX_STATUS_BADGE[status] ? " " + TRX_STATUS_BADGE[status] : "") },
        TRX_STATUS_LABEL[status] || status);
    }

    function trxWaktuLengkap(iso) {
      if (!iso) return "-";
      const [tanggal, jam] = iso.split("T");
      return `${MugenUI.formatTanggal(tanggal)} ${(jam || "").slice(0, 8)}`.trim();
    }

    function trxPeriodeLengkap(mulai, selesai) {
      // periode_mulai/periode_selesai tersimpan sebagai ISO datetime PENUH
      // (lihat billing_webhook.py) -- MugenUI.formatTanggal() cuma pecah
      // "-" (untuk "YYYY-MM-DD" polos), jadi WAJIB buang bagian jam dulu
      // (pola sama seperti formatWaktu() di atas), atau hasilnya kacau.
      if (!mulai && !selesai) return "-";
      const tglSaja = (iso) => (iso ? MugenUI.formatTanggal(iso.split("T")[0]) : "-");
      return `${tglSaja(mulai)} s/d ${tglSaja(selesai)}`;
    }

    // ---------------------------------------------------------------
    // Riwayat Langganan Tenant: ringkasan (kotak statistik + per toko),
    // filter, tabel berhalaman, dan panel detail di sisi kanan.
    // ---------------------------------------------------------------
    const TRX_STATUS_LOG_LABEL = {
      pending: "Pending", paid: "Berhasil", denied: "Gagal", cancelled: "Dibatalkan", expired: "Kedaluwarsa",
    };
    const TRX_PILL_STATUS = {
      berhasil: ["rf-pill--hijau", "checkCircle"], menunggu_pembayaran: ["rf-pill--kuning", "clock"],
      diproses: ["rf-pill--kuning", "clock"], gagal: ["rf-pill--merah", "xCircle"],
      kedaluwarsa: ["rf-pill--abu", "xCircle"], dibatalkan: ["rf-pill--abu", "xCircle"], refund: ["rf-pill--kuning", "alertTriangle"],
    };
    const TRX_LABEL_STATUS_RINGKAS = { menunggu_pembayaran: "Pending", diproses: "Diproses" };
    function trxStatusPill(status) {
      const [kelas, ikon] = TRX_PILL_STATUS[status] || ["rf-pill--abu", "infoCircle"];
      return MugenUI.el("span", { class: "rf-pill " + kelas }, [
        MugenUI.el("span", { class: "rf-pill-ikon", html: MugenIcons[ikon] || "" }),
        TRX_LABEL_STATUS_RINGKAS[status] || TRX_STATUS_LABEL[status] || status,
      ]);
    }
    const TRX_PILL_JENIS = { "Langganan Baru": "rf-pill--hijau", "Perpanjangan Langganan": "rf-pill--ungu", "Upgrade Paket": "rf-pill--biru" };
    function trxJenisPill(jenis) {
      if (!jenis) return "-";
      return MugenUI.el("span", { class: "rf-pill " + (TRX_PILL_JENIS[jenis] || "rf-pill--abu") },
        jenis === "Perpanjangan Langganan" ? "Perpanjangan" : jenis);
    }
    const TRX_METODE_LABEL = { va: "Virtual Account", qris: "QRIS", direct_debit: "E-Wallet", ewallet: "E-Wallet", gateway: "Payment Gateway" };
    function trxMetode(r) {
      const kode = r.channel_pembayaran || r.metode_pembayaran;
      const label = TRX_METODE_LABEL[kode] || kode || "-";
      const ikon = kode === "qris" ? "qris" : (kode === "va" ? "bank" : "wallet");
      return MugenUI.el("span", { class: "rf-metode" }, [MugenUI.el("span", { class: "rf-metode-ikon", html: MugenIcons[ikon] || "" }), label]);
    }
    function trxTglJam(iso) {
      if (!iso) return "-";
      const [tgl, jam] = iso.split("T");
      return `${MugenRekapFaspay.tanggalSingkat(tgl)}, ${(jam || "").slice(0, 5)}`;
    }
    function trxTglJamWib(iso) { return iso ? `${trxTglJam(iso)} WIB` : "-"; }
    function trxPeriodeDuaBaris(mulai, selesai) {
      if (!mulai && !selesai) return "-";
      const t = (iso) => (iso ? MugenRekapFaspay.tanggalSingkat(iso.split("T")[0]) : "-");
      return MugenUI.el("div", { class: "rf-periode" }, [MugenUI.el("div", {}, `${t(mulai)} –`), MugenUI.el("div", {}, t(selesai))]);
    }

    function trxTutupPanel() {
      const lama = document.querySelector(".rf-drawer-overlay");
      if (lama) lama._tutup();
    }

    async function trxLihatDetail(ringkas) {
      try {
        const d = await MugenApi.get(`/api/superadmin/transactions/${ringkas.jenis}/${ringkas.id}`);
        trxTutupPanel();
        const overlay = MugenUI.el("div", { class: "rf-drawer-overlay" });
        const tutup = () => { document.removeEventListener("keydown", onKey); overlay.remove(); };
        const onKey = (e) => { if (e.key === "Escape") tutup(); };
        overlay._tutup = tutup;
        const baris = (label, nilai) => MugenUI.el("div", { class: "rf-drawer-baris" }, [
          MugenUI.el("span", { class: "rf-drawer-label" }, label), MugenUI.el("span", { class: "rf-modal-titik" }, ":"),
          MugenUI.el("span", { class: "rf-drawer-nilai" }, nilai),
        ]);
        const metode = TRX_METODE_LABEL[d.metode_pembayaran] || d.metode_pembayaran || "-";
        const channel = TRX_METODE_LABEL[d.channel_pembayaran] || d.channel_pembayaran || "-";
        // Riwayat status: terbaru di atas; entri terakhir = transaksi dibuat.
        const log = [...(d.status_log || [])].reverse().map((l) => ({
          status: TRX_STATUS_LOG_LABEL[l.status_baru] || TRX_STATUS_LABEL[l.status_baru] || l.status_baru,
          waktu: l.waktu,
          ket: l.sumber === "webhook" ? "Dikonfirmasi oleh payment gateway." : (l.sumber ? `Sumber: ${l.sumber}.` : ""),
          ok: l.status_baru === "paid" || l.status_baru === "berhasil",
        }));
        log.push({ status: "Pending", waktu: d.created_at, ket: "Transaksi dibuat, menunggu pembayaran.", ok: false });
        const timeline = MugenUI.el("div", { class: "rf-timeline" }, log.map((l) => MugenUI.el("div", { class: "rf-timeline-item" }, [
          MugenUI.el("span", { class: "rf-timeline-titik" + (l.ok ? " rf-timeline-titik--ok" : "") }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "rf-sel-utama" }, l.status),
            MugenUI.el("div", { class: "rf-sel-kecil" }, trxTglJamWib(l.waktu)),
            ...(l.ket ? [MugenUI.el("div", { class: "rf-timeline-ket" }, l.ket)] : []),
          ]),
        ])));
        const x = MugenUI.el("button", { type: "button", class: "rf-tutup", "aria-label": "Tutup", html: MugenIcons.close });
        x.addEventListener("click", tutup);
        const raw = MugenUI.el("details", { class: "rf-raw" }, [
          MugenUI.el("summary", {}, "Raw Webhook Payload"),
          MugenUI.el("pre", {}, d.raw_notification || "Belum ada notifikasi webhook diterima."),
        ]);
        const panel = MugenUI.el("aside", { class: "rf-drawer", role: "dialog", "aria-label": "Detail Transaksi Langganan" }, [
          MugenUI.el("div", { class: "rf-drawer-kepala" }, [
            MugenUI.el("span", { class: "rf-judul-ikon", html: MugenIcons.layers || "" }),
            MugenUI.el("h3", {}, "Detail Transaksi Langganan"), x,
          ]),
          MugenUI.el("div", { class: "rf-drawer-id" }, [
            MugenUI.el("div", {}, [MugenUI.el("div", { class: "rf-kecil" }, "ID Transaksi"), MugenUI.el("div", { class: "rf-besar" }, d.nomor_transaksi || "-")]),
            trxStatusPill(d.status_unified),
          ]),
          MugenUI.el("div", { class: "rf-drawer-daftar" }, [
            baris("Jenis Transaksi", d.jenis_transaksi || "-"),
            baris("Nominal", MugenUI.formatRupiah(d.nominal)),
            baris("Toko (Tenant)", d.tenant_nama || "-"),
            baris("Customer", d.customer_nama || "Owner Tenant"),
            baris("Layanan / Paket", (d.layanan || "").replace(/^Paket /, "") || "-"),
            baris("Periode Langganan", trxPeriodeLengkap(d.periode_mulai, d.periode_selesai)),
            baris("Metode Pembayaran", metode),
            baris("Channel / Bank", channel),
            baris("Dibuat", trxTglJamWib(d.created_at)),
            baris("Dibayar", trxTglJamWib(d.paid_at)),
            baris("Webhook Terakhir Diterima", trxTglJamWib(d.updated_at)),
            baris("Transaction ID Provider", d.transaction_id_provider || "-"),
            baris("Reference ID Provider", d.reference_id_provider || "-"),
          ]),
          MugenUI.el("div", { class: "rf-drawer-bagian" }, [MugenUI.el("h4", {}, "Riwayat Perubahan Status"), timeline]),
          raw,
        ]);
        overlay.addEventListener("click", (e) => { if (e.target === overlay) tutup(); });
        document.addEventListener("keydown", onKey);
        overlay.appendChild(panel);
        document.body.appendChild(overlay);
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    }

    const TRX_HALAMAN = 10;

    function bikinBagianRiwayat({ jenisTetap, judul, deskripsi, summaryCard, listCard, kolomTabel, namaFileCsv, idKolomLabel }) {
      const _ik = (nama, kelas = "rf-btn-ikon") => MugenUI.el("span", { class: kelas, html: MugenIcons[nama] || "" });
      summaryCard.className = "";   // bukan kartu: judul, banner, dan kotak statistik berdiri sendiri
      summaryCard.appendChild(MugenUI.el("div", { class: "rf-judul-halaman" }, [
        _ik("layers", "rf-judul-ikon"),
        MugenUI.el("div", {}, [MugenUI.el("h2", {}, judul), MugenUI.el("div", { class: "subtitle" }, deskripsi)]),
      ]));
      summaryCard.appendChild(MugenUI.el("div", { class: "rf-banner-info" }, [
        _ik("infoCircle", "rf-banner-ikon"),
        MugenUI.el("div", {}, "Halaman ini khusus untuk pembayaran langganan tenant ke Rivoir (SaaS), bukan pembayaran booking customer."),
      ]));
      const summaryBody = MugenUI.el("div");
      summaryCard.appendChild(summaryBody);
      const perTenantCard = MugenUI.el("div", { class: "card" });
      const perTenantBody = MugenUI.el("div");
      perTenantCard.appendChild(MugenUI.el("h2", {}, "Per Toko (Sesuai Filter)"));
      perTenantCard.appendChild(perTenantBody);
      summaryCard.appendChild(perTenantCard);

      listCard.appendChild(MugenUI.el("h2", {}, `Riwayat Transaksi ${judul.replace(/^Riwayat /, "").replace(/ Tenant$/, "")}`));

      const selTenant = MugenUI.el("select");
      selTenant.appendChild(MugenUI.el("option", { value: "" }, "Semua Toko"));
      const inputMulai = MugenUI.el("input", { type: "date" });
      const inputSelesai = MugenUI.el("input", { type: "date" });
      const selStatus = MugenUI.el("select");
      selStatus.appendChild(MugenUI.el("option", { value: "" }, "Semua Status"));
      for (const [k, label] of Object.entries(TRX_STATUS_LABEL)) selStatus.appendChild(MugenUI.el("option", { value: k }, label));
      const selMetode = MugenUI.el("select", {}, [
        MugenUI.el("option", { value: "" }, "Semua Metode"),
        MugenUI.el("option", { value: "va" }, "Virtual Account"),
        MugenUI.el("option", { value: "qris" }, "QRIS"),
        MugenUI.el("option", { value: "direct_debit" }, "E-Wallet"),
      ]);
      const inputCari = MugenUI.el("input", { type: "text", placeholder: `Cari ${idKolomLabel}, nama toko, atau nomor transaksi...` });
      const btnFilter = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks" }, [_ik("filter"), "Terapkan Filter"]);
      const btnExport = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder rf-btn-ikon-teks" }, [_ik("download"), "Export CSV"]);
      const _tgl = (input) => MugenUI.el("div", { class: "rf-input-tanggal" }, [_ik("calendar", "rf-input-tanggal-ikon"), input]);

      listCard.appendChild(MugenUI.el("div", { class: "rf-filter-bar rf-filter-bar--datar" }, [
        MugenUI.el("div", {}, [MugenUI.el("label", {}, "Toko"), MugenUI.selectIcon(MugenIcons.toko, selTenant)]),
        MugenUI.el("div", {}, [MugenUI.el("label", {}, "Dari Tanggal"), _tgl(inputMulai)]),
        MugenUI.el("div", {}, [MugenUI.el("label", {}, "Sampai Tanggal"), _tgl(inputSelesai)]),
        MugenUI.el("div", {}, [MugenUI.el("label", {}, "Status"), MugenUI.selectIcon(MugenIcons.statusCheck, selStatus)]),
        MugenUI.el("div", {}, [MugenUI.el("label", {}, "Metode Pembayaran"), MugenUI.selectIcon(MugenIcons.wallet, selMetode)]),
        MugenUI.el("div", { class: "rf-cari" }, [MugenUI.el("label", {}, "Cari"), MugenUI.el("div", { class: "rf-input-tanggal" }, [_ik("search", "rf-input-tanggal-ikon"), inputCari])]),
        btnFilter,
        btnExport,
      ]));

      const listBody = MugenUI.el("div", { style: "margin-top:12px;" });
      listCard.appendChild(listBody);
      let semua = [];
      let halaman = 1;

      function queryString() {
        const params = new URLSearchParams();
        params.set("jenis", jenisTetap);
        if (selTenant.value) params.set("tenant_id", selTenant.value);
        if (inputMulai.value) params.set("tanggal_mulai", inputMulai.value);
        if (inputSelesai.value) params.set("tanggal_selesai", inputSelesai.value + "T23:59:59");
        if (selStatus.value) params.set("status", selStatus.value);
        if (selMetode.value) params.set("metode_pembayaran", selMetode.value);
        if (inputCari.value.trim()) params.set("cari", inputCari.value.trim());
        return params.toString();
      }

      function statTile(ikon, kelasIkon, label, nilai, sorot) {
        return MugenUI.el("div", { class: "rf-tile rf-tile--transfer rf-stat" + (sorot ? " rf-tile--sorot" : "") }, [
          MugenUI.el("span", { class: "rf-tile-ikon " + kelasIkon, html: MugenIcons[ikon] || "" }),
          MugenUI.el("div", {}, [MugenUI.el("div", { class: "rf-tile-label" }, label), MugenUI.el("div", { class: "rf-tile-angka" }, String(nilai))]),
        ]);
      }

      function nomorHalaman(total) {
        const ada = new Set([1, total, halaman - 1, halaman, halaman + 1].filter((n) => n >= 1 && n <= total));
        const urut = [...ada].sort((a, b) => a - b);
        const hasil = [];
        urut.forEach((n, i) => { if (i && n - urut[i - 1] > 1) hasil.push("…"); hasil.push(n); });
        return hasil;
      }

      function gambarTabel() {
        listBody.innerHTML = "";
        const total = semua.length;
        const jumlahHalaman = Math.max(1, Math.ceil(total / TRX_HALAMAN));
        if (halaman > jumlahHalaman) halaman = jumlahHalaman;
        const awal = (halaman - 1) * TRX_HALAMAN;
        const potong = semua.slice(awal, awal + TRX_HALAMAN);
        listBody.appendChild(MugenUI.el("div", { class: "rf-tabel rf-tabel-transfer rf-tabel-padat" }, [
          MugenUI.buildTable(kolomTabel(trxLihatDetail), potong, { emptyText: "Belum ada transaksi sesuai filter." }),
        ]));
        const nav = MugenUI.el("div", { class: "rf-paging" }, [
          MugenUI.el("div", { class: "rf-paging-info" }, total ? `Menampilkan ${awal + 1} – ${awal + potong.length} dari ${total} transaksi` : "Tidak ada transaksi"),
        ]);
        const tombol = MugenUI.el("div", { class: "rf-paging-tombol" });
        const btn = (isi, ke, aktif, mati) => {
          const b = MugenUI.el("button", { type: "button", class: "rf-paging-btn" + (aktif ? " aktif" : "") }, isi);
          b.disabled = !!mati;
          if (!mati && !aktif) b.addEventListener("click", () => { halaman = ke; gambarTabel(); });
          return b;
        };
        tombol.appendChild(btn("‹", halaman - 1, false, halaman === 1));
        for (const n of nomorHalaman(jumlahHalaman)) {
          tombol.appendChild(n === "…" ? MugenUI.el("span", { class: "rf-paging-titik" }, "…") : btn(String(n), n, n === halaman, false));
        }
        tombol.appendChild(btn("›", halaman + 1, false, halaman === jumlahHalaman));
        nav.appendChild(tombol);
        listBody.appendChild(nav);
      }

      // summaryBody/perTenantBody/listBody disegarkan dari SATU fetch yang sama.
      async function load() {
        selTenant.innerHTML = "";
        selTenant.appendChild(MugenUI.el("option", { value: "" }, "Semua Toko"));
        for (const t of tenantList) selTenant.appendChild(MugenUI.el("option", { value: String(t.id) }, t.nama_barbershop));

        const sudahAdaIsi = listBody.children.length > 0;
        if (!sudahAdaIsi) {
          summaryBody.innerHTML = "";
          summaryBody.appendChild(MugenUI.skeleton("card", { lines: 2 }));
          listBody.innerHTML = "";
          listBody.appendChild(MugenUI.skeleton("table", { cols: 8, rows: 4 }));
        }
        try {
          const hasil = await MugenApi.get(`/api/superadmin/transactions?${queryString()}`);
          const { transactions, summary } = hasil;
          semua = transactions;
          halaman = 1;

          summaryBody.innerHTML = "";
          summaryBody.appendChild(MugenUI.el("div", { class: "rf-tiles rf-tiles--stat" }, [
            statTile("layers", "rf-ikon-ungu", "Total Transaksi", summary.total_transaksi),
            statTile("checkCircle", "rf-ikon-hijau", "Berhasil", summary.total_berhasil),
            statTile("clock", "rf-ikon-oranye", "Pending", summary.total_pending),
            statTile("xCircle", "rf-ikon-merah", "Gagal", summary.total_gagal),
            statTile("close", "rf-ikon-abu", "Dibatalkan", summary.total_dibatalkan),
            statTile("wallet", "", "Total Nominal (Berhasil)", MugenUI.formatRupiah(summary.total_nilai), true),
          ]));

          // Per toko: 4 teratas + "Lainnya (N toko)" (jumlah dan nominal digabung).
          const urut = [...(summary.per_tenant || [])].sort((a, b) => (b.omzet - a.omzet) || (b.jumlah_transaksi - a.jumlah_transaksi));
          let tampil = urut;
          if (urut.length > 5) {
            const sisa = urut.slice(4);
            tampil = [...urut.slice(0, 4), {
              tenant_nama: `Lainnya (${sisa.length} toko)`, lainnya: true,
              jumlah_transaksi: sisa.reduce((n, x) => n + x.jumlah_transaksi, 0), omzet: sisa.reduce((n, x) => n + x.omzet, 0),
            }];
          }
          perTenantBody.innerHTML = "";
          perTenantBody.appendChild(MugenUI.el("div", { class: "rf-tabel rf-tabel-transfer" }, [MugenUI.buildTable(
            [
              { key: "tenant_nama", label: "Toko (Tenant)", format: (v, r) => (r.lainnya ? v : MugenUI.el("span", { class: "rf-toko" }, [MugenUI.el("span", { class: "rf-toko-ikon", html: MugenIcons.toko || "" }), v || "-"])) },
              { key: "jumlah_transaksi", label: "Jumlah Transaksi" },
              { key: "omzet", label: "Total Nominal (Berhasil)", format: MugenUI.formatRupiah },
            ],
            tampil,
            { emptyText: "Belum ada transaksi sesuai filter." },
          )]));
          gambarTabel();
        } catch (e) {
          summaryBody.innerHTML = "";
          summaryBody.appendChild(MugenUI.errorState(e.message));
          listBody.innerHTML = "";
          listBody.appendChild(MugenUI.errorState(e.message));
        }
      }
      btnFilter.addEventListener("click", load);
      btnExport.addEventListener("click", async () => {
        try {
          await MugenUI.withButtonLoading(btnExport, () => MugenApi.downloadFile(`/api/superadmin/transactions/export?${queryString()}`, namaFileCsv));
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });
      return { load };
    }

    function kolomAksiDetail(lihatDetail) {
      return {
        key: "aksi", label: "Aksi", format: (_, r) => {
          const btn = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder rf-btn-detail" }, "Detail");
          btn.addEventListener("click", () => lihatDetail(r));
          return btn;
        },
      };
    }

    const bagianLangganan = bikinBagianRiwayat({
      jenisTetap: "langganan",
      judul: "Riwayat Langganan Tenant",
      deskripsi: "Riwayat pembayaran langganan SaaS tenant ke Rivoir, meliputi Langganan Baru, Perpanjangan, dan Upgrade Paket.",
      summaryCard: langgananSummaryCard,
      listCard: langgananCard,
      namaFileCsv: "riwayat-langganan-tenant.csv",
      idKolomLabel: "ID transaksi",
      kolomTabel: (lihatDetail) => [
        { key: "tanggal", label: "Tanggal & Waktu", format: (v) => trxTglJam(v) },
        { key: "tenant_nama", label: "Tenant (Toko)", format: (v) => v || "-" },
        { key: "jenis_transaksi", label: "Jenis Transaksi", format: trxJenisPill },
        { key: "layanan", label: "Paket", format: (v) => (v || "").replace(/^Paket /, "") || "-" },
        { key: "periode_mulai", label: "Periode", format: (_, r) => trxPeriodeDuaBaris(r.periode_mulai, r.periode_selesai) },
        { key: "nominal", label: "Nominal", format: (v) => MugenUI.el("strong", { class: "rf-nominal" }, MugenUI.formatRupiah(v)) },
        { key: "metode_pembayaran", label: "Metode", format: (_, r) => trxMetode(r) },
        { key: "status_unified", label: "Status", format: trxStatusPill },
        { key: "nomor_transaksi", label: "ID Transaksi" },
        kolomAksiDetail(lihatDetail),
      ],
    });

    async function loadTransaksi() {
      await bagianLangganan.load();
    }

    // ---------------------------------------------------------------
    // 13b. SETTLEMENT FASPAY per Terminal (Tenant) -- "terminal" = tenant
    // (keputusan eksplisit Owner), fokus HANYA transaksi Faspay SNAP
    // Advance. Murni MEMBACA (routers/faspay_settlement_superadmin.py) +
    // SATU aksi tulis: memicu rekonsiliasi H+1 (TIDAK PERNAH mengubah data
    // pengajuan awal terminal, lihat faspay_settlement_db.py).
    // ---------------------------------------------------------------
    settlementCard.appendChild(MugenUI.el("h2", {}, "Rekap Payment Gateway"));
    settlementCard.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Rekap harian pembayaran online (QRIS, Virtual Account, Direct Debit) semua toko. Dibuat otomatis setiap hari pukul 00.05 WIB untuk transaksi hari sebelumnya, lalu diperiksa ke Payment Gateway secara otomatis; yang belum final diperiksa ulang tiap malam."));

    const stlSelTenant = MugenUI.el("select");
    stlSelTenant.appendChild(MugenUI.el("option", { value: "" }, "Semua Toko"));
    const stlSelStatus = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "Semua Status"),
      MugenUI.el("option", { value: "menunggu_pemeriksaan" }, "Menunggu Pemeriksaan"),
      MugenUI.el("option", { value: "perlu_tindakan" }, "Perlu Tindakan"),
      MugenUI.el("option", { value: "sesuai" }, "Sesuai"),
      MugenUI.el("option", { value: "ada_perbedaan" }, "Ada Perbedaan"),
    ]);
    // Tampil PER HARI saja: awalnya tanggal terbaru yang punya rekap.
    const stlInputTanggal = MugenUI.el("input", { type: "date" });
    const stlBtnTerbaru = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder" }, "Tanggal Terbaru");
    let stlPakaiTerbaru = true;
    const _isiBtn = (ikon, teks) => [MugenUI.el("span", { class: "rf-btn-ikon", html: MugenIcons[ikon] || "" }), teks];
    const stlBtnFilter = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks" }, _isiBtn("search", "Tampilkan"));
    const stlBtnSusulan = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder rf-btn-ikon-teks" }, _isiBtn("refreshCcw", "Periksa Semua yang Belum Diperiksa"));
    settlementCard.appendChild(MugenUI.el("div", { class: "rf-filter-bar" }, [
      MugenUI.el("div", {}, [MugenUI.el("label", {}, "Toko"), MugenUI.selectIcon(MugenIcons.toko, stlSelTenant)]),
      MugenUI.el("div", {}, [MugenUI.el("label", {}, "Status"), MugenUI.selectIcon(MugenIcons.statusCheck, stlSelStatus)]),
      MugenUI.el("div", {}, [MugenUI.el("label", {}, "Tanggal"), MugenUI.el("div", { class: "rf-input-tanggal" }, [
        MugenUI.el("span", { class: "rf-input-tanggal-ikon", html: MugenIcons.calendar }), stlInputTanggal,
      ])]),
      stlBtnFilter,
      stlBtnTerbaru,
      stlBtnSusulan,
    ]));

    const stlListBody = MugenUI.el("div", { style: "margin-top:12px;" });
    const stlRincianBody = MugenUI.el("div");
    settlementCard.appendChild(stlListBody);
    settlementCard.appendChild(stlRincianBody);
    let stlIdAktif = null;

    async function stlBukaDetail(ringkas, tombol) {
      try {
        const s = await MugenUI.withButtonLoading(tombol,
          () => MugenApi.get(`/api/superadmin/settlement-faspay/${ringkas.id}`));
        stlIdAktif = s.id;
        renderStlRincian(s);
        await muatSettlement();
        stlRincianBody.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    }

    function renderStlRincian(s) {
      // Pemeriksaan ke Payment Gateway (rekonsiliasi H+1). WAJIB samakan PERSIS dengan
      // guard backend (faspay_settlement_db.py::_bisa_h1(): hari ini WIB >
      // tanggal SUBMITTED_AT). MugenUI.isoHariIniWib() dipakai (bukan Date()
      // browser) supaya patokan "hari ini" SAMA dengan server (WIB).
      const bisaPeriksa = MugenUI.isoHariIniWib() > s.submitted_at.split("T")[0];
      const sudah = !!s.h1_dijalankan_at;
      const btn = MugenUI.el("button", { class: "rf-btn-utama", type: "button" },
        sudah ? "Periksa Ulang ke Payment Gateway" : "Periksa ke Payment Gateway Sekarang");
      const catatan = [];
      if (sudah) {
        catatan.push(MugenUI.el("div", { class: "subtitle" },
          `Sudah diperiksa ke Payment Gateway pada ${trxWaktuLengkap(s.h1_dijalankan_at)} oleh ${s.h1_dijalankan_oleh}.`));
      } else if (!bisaPeriksa) {
        btn.disabled = true;
        catatan.push(MugenUI.el("div", { class: "subtitle" },
          "Belum bisa diperiksa: data Payment Gateway baru dianggap siap mulai hari berikutnya."));
      } else {
        catatan.push(MugenUI.el("div", { class: "subtitle" },
          "Belum diperiksa ke Payment Gateway (biasanya otomatis setelah tengah malam). Tekan tombol di samping untuk memeriksa sekarang."));
      }
      btn.addEventListener("click", async () => {
        try {
          const updated = await MugenUI.withButtonLoading(btn,
            () => MugenApi.post(`/api/superadmin/settlement-faspay/${s.id}/rekonsiliasi-h1`));
          MugenUI.toast("Pemeriksaan ke Payment Gateway selesai.", "success", { force: true });
          renderStlRincian(updated);
          await muatSettlement();
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });
      btn.classList.add("rf-btn-ikon-teks");
      btn.prepend(MugenUI.el("span", { class: "rf-btn-ikon", html: MugenIcons.refreshCcw }));
      const aksi = MugenUI.el("div", { class: "rf-aksi-periksa" }, [
        btn,
        MugenUI.el("div", { class: "rf-aksi-periksa-teks" }, [
          MugenUI.el("div", { class: "rf-ket-judul" }, "Pemeriksaan Manual (H+1)"),
          MugenUI.el("div", {}, "Tombol ini dapat digunakan mulai H+1 (hari setelah tanggal transaksi) untuk mencocokkan data dengan Payment Gateway. Ini hanya untuk pemeriksaan data, bukan proses settlement atau pencairan dana."),
          ...catatan,
        ]),
      ]);
      stlRincianBody.innerHTML = "";
      stlRincianBody.appendChild(MugenUI.el("div", { class: "card", style: "margin-top:16px;" }, [
        MugenRekapFaspay.rincian(s, {
          tampilkanToko: true,
          gaya: "lengkap",
          aksiTambahan: aksi,
          onTutup: () => { stlIdAktif = null; stlRincianBody.innerHTML = ""; muatSettlement(); },
        }),
      ]));
    }

    async function muatSettlement() {
      stlSelTenant.innerHTML = "";
      stlSelTenant.appendChild(MugenUI.el("option", { value: "" }, "Semua Toko"));
      for (const t of tenantList) stlSelTenant.appendChild(MugenUI.el("option", { value: String(t.id) }, t.nama_barbershop));

      await MugenUI.refreshInto(stlListBody, async () => {
      try {
        const params = new URLSearchParams();
        if (stlSelTenant.value) params.set("tenant_id", stlSelTenant.value);
        params.set("tanggal", stlPakaiTerbaru || !stlInputTanggal.value ? "terbaru" : stlInputTanggal.value);
        let data = await MugenApi.get(`/api/superadmin/settlement-faspay?${params.toString()}`);
        if (data[0] && data[0].tanggal) stlInputTanggal.value = data[0].tanggal;
        stlPakaiTerbaru = false;
        if (stlSelStatus.value) data = data.filter((x) => x.status_tampil === stlSelStatus.value);
        return MugenRekapFaspay.tabelRiwayat(data, {
          tampilkanToko: true,
          idAktif: stlIdAktif,
          onDetail: stlBukaDetail,
          emptyText: "Belum ada rekap pembayaran. Rekap dibuat otomatis tiap pukul 00.05 WIB.",
        });
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      }, { skeleton: { kind: "table", cols: 8, rows: 4 } });
    }
    stlBtnFilter.addEventListener("click", muatSettlement);
    stlBtnTerbaru.addEventListener("click", () => { stlPakaiTerbaru = true; muatSettlement(); });

    // ---------------------------------------------------------------
    // 13c. TRANSFER KE TENANT -- uang yang masuk lewat Payment Gateway
    // (booking + kasir POS, status PAID) per toko, dikurangi potongan
    // persen yang bisa diatur berbeda per toko. Lihat
    // transfer_tenant_db.py / routers/transfer_tenant_superadmin.py.
    // ---------------------------------------------------------------
    const _ikonSpan = (nama, kelas = "rf-btn-ikon") => MugenUI.el("span", { class: kelas, html: (MugenIcons && MugenIcons[nama]) || "" });
    const _tgl = (iso) => MugenRekapFaspay.tanggalSingkat(iso);
    const _banner = (teks) => MugenUI.el("div", { class: "rf-banner-info" }, [_ikonSpan("infoCircle", "rf-banner-ikon"), MugenUI.el("div", {}, teks)]);
    const _tokoSel = (nama) => MugenUI.el("span", { class: "rf-toko" }, [_ikonSpan("toko", "rf-toko-ikon"), nama || "-"]);

    // Tabel dengan kepala bertingkat (kelompok kolom). `kepala`: [[{t, rs, cs, kelas}...], [...]]
    function trfTabel(kepala, baris, kolomKosong, teksKosong) {
      const thead = MugenUI.el("thead", {}, kepala.map((tr) => MugenUI.el("tr", {}, tr.map((h) => {
        const th = MugenUI.el("th", { class: h.kelas || "" }, h.t);
        if (h.rs) th.rowSpan = h.rs;
        if (h.cs) th.colSpan = h.cs;
        return th;
      }))));
      const tbody = MugenUI.el("tbody", {}, baris.length
        ? baris.map((sel) => MugenUI.el("tr", {}, sel.map((c) => MugenUI.el("td", {}, c))))
        : [MugenUI.el("tr", {}, [Object.assign(MugenUI.el("td", { class: "rf-kosong" }, teksKosong), { colSpan: kolomKosong })])]);
      return MugenUI.el("div", { class: "table-wrap rf-tabel rf-tabel-transfer" }, [MugenUI.el("table", { class: "data-table" }, [thead, tbody])]);
    }

    transferCard.appendChild(MugenUI.el("div", { class: "rf-judul-halaman" }, [
      _ikonSpan("tukar", "rf-judul-ikon"),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Transfer ke Tenant"),
        MugenUI.el("div", { class: "subtitle" }, "Daftar uang yang sudah masuk, namun belum ditransfer ke masing-masing tenant, dikelompokkan per tanggal transaksi."),
      ]),
    ]));
    transferCard.appendChild(_banner(
      "Hanya mencakup pembayaran online (Payment Gateway) yang berhasil dari Booking dan Kasir (POS). Pembayaran langganan tenant ke Rivoir (SaaS) tidak termasuk di halaman ini. Persen potongan diatur per toko di Manajemen Tenant."));
    const trfInputMulai = MugenUI.el("input", { type: "date" });
    const trfInputSelesai = MugenUI.el("input", { type: "date" });
    const _inputTgl = (input) => MugenUI.el("div", { class: "rf-input-tanggal" }, [_ikonSpan("calendar", "rf-input-tanggal-ikon"), input]);
    const trfBtnFilter = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks" }, [_ikonSpan("search"), "Tampilkan"]);
    transferCard.appendChild(MugenUI.el("div", { class: "rf-filter-bar" }, [
      MugenUI.el("div", {}, [MugenUI.el("label", {}, "Dari Tanggal"), _inputTgl(trfInputMulai)]),
      MugenUI.el("div", {}, [MugenUI.el("label", {}, "Sampai Tanggal"), _inputTgl(trfInputSelesai)]),
      trfBtnFilter,
    ]));
    const trfBody = MugenUI.el("div");
    transferCard.appendChild(trfBody);
    const riwayatTransferCard = MugenUI.el("div", { class: "card" });
    riwayatTransferCard.appendChild(MugenUI.el("h2", {}, "Riwayat Transfer ke Tenant"));
    riwayatTransferCard.appendChild(_banner("Nominal transfer yang sudah dicatat akan tetap, meskipun persentase potongan tenant berubah di kemudian hari."));
    const trfRiwayatBody = MugenUI.el("div", { style: "margin-top:8px;" });
    riwayatTransferCard.appendChild(trfRiwayatBody);
    trxSubTransfer.appendChild(riwayatTransferCard);

    // Editor persen potongan (dipakai kolom di Manajemen Tenant). `row` bisa
    // baris tenant (id) -- tampilkan input + Simpan.
    function trfKolomPotongan(persen, row) {
      const input = MugenUI.el("input", { type: "number", min: "0", max: "100", step: "0.01", value: String(persen || 0),
        style: "width:90px;", "aria-label": `Potongan transfer ${row.nama_barbershop}` });
      const btn = MugenUI.el("button", { type: "button" }, "Simpan");
      const err = MugenUI.el("div", { class: "error-text" });
      btn.addEventListener("click", async () => {
        err.textContent = "";
        try {
          await MugenUI.withButtonLoading(btn, () => MugenApi.put(`/api/superadmin/transfer-tenant/${row.id}/potongan`, { persen: Number(input.value) }));
          MugenUI.toast(`Potongan ${row.nama_barbershop} disimpan.`, "success");
          loadTenantList();
          if (_kelompokDimuat.has("keuangan")) await muatTransfer();
        } catch (e) { err.textContent = e.message; }
      });
      return MugenUI.el("div", {}, [
        MugenUI.el("div", { style: "display:flex;align-items:center;gap:6px;" }, [input, MugenUI.el("span", {}, "%"), btn]), err,
      ]);
    }

    // Jendela konfirmasi sebelum menandai sudah ditransfer (Promise<boolean>).
    function trfKonfirmasi(row) {
      return new Promise((resolve) => {
        const overlay = MugenUI.el("div", { class: "modal-overlay" });
        const baris = (k, v) => MugenUI.el("div", { class: "rf-modal-baris" }, [MugenUI.el("span", {}, k), MugenUI.el("span", { class: "rf-modal-titik" }, ":"), MugenUI.el("strong", {}, v)]);
        const btnBatal = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder" }, "Batal");
        const btnOk = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks" }, "Konfirmasi Transfer");
        const tutup = (hasil) => { document.removeEventListener("keydown", onKey); overlay.remove(); resolve(hasil); };
        const onKey = (e) => { if (e.key === "Escape") tutup(false); };
        const x = MugenUI.el("button", { type: "button", class: "rf-tutup", "aria-label": "Tutup", html: MugenIcons.close });
        x.addEventListener("click", () => tutup(false));
        btnBatal.addEventListener("click", () => tutup(false));
        btnOk.addEventListener("click", () => tutup(true));
        overlay.addEventListener("click", (e) => { if (e.target === overlay) tutup(false); });
        document.addEventListener("keydown", onKey);
        overlay.appendChild(MugenUI.el("div", { class: "modal-box rf-modal" }, [
          MugenUI.el("div", { class: "rf-modal-kepala" }, [
            _ikonSpan("tukar", "rf-judul-ikon"),
            MugenUI.el("div", {}, [
              MugenUI.el("h3", {}, "Konfirmasi Transfer ke Tenant"),
              MugenUI.el("div", { class: "subtitle" }, "Anda akan menandai uang berikut sebagai sudah ditransfer ke tenant."),
            ]),
            x,
          ]),
          MugenUI.el("div", { class: "rf-modal-detail" }, [
            baris("Toko", row.nama_barbershop || "-"),
            baris("Tanggal Transaksi", _tgl(row.tanggal)),
            baris("Jumlah Transaksi", `${row.jumlah_transaksi} transaksi`),
            MugenUI.el("hr"),
            baris("Uang Masuk", MugenUI.formatRupiah(row.uang_masuk)),
            baris(`Potongan (${row.potongan_persen}%)`, MugenUI.formatRupiah(row.nominal_potongan)),
            MugenUI.el("div", { class: "rf-modal-total" }, [
              MugenUI.el("span", {}, "Harus Ditransfer"), MugenUI.el("span", { class: "rf-modal-titik" }, ":"),
              MugenUI.el("strong", {}, MugenUI.formatRupiah(row.harus_ditransfer)),
            ]),
          ]),
          MugenUI.el("div", { class: "subtitle", style: "margin-top:10px;" },
            "Setelah ditandai, angka ini tersimpan dan tidak berubah walau persen potongan toko diubah lagi."),
          MugenUI.el("div", { class: "rf-modal-aksi" }, [btnBatal, btnOk]),
        ]));
        document.body.appendChild(overlay);
        btnOk.focus();
      });
    }

    async function tandaiDitransfer(row, tombol) {
      if (!(await trfKonfirmasi(row))) return;
      try {
        await MugenUI.withButtonLoading(tombol, () => MugenApi.post(`/api/superadmin/transfer-tenant/${row.tenant_id}/tandai-ditransfer`, {
          // satu hari transaksi per baris: ditandai hanya untuk tanggal itu
          tanggal_mulai: row.tanggal, tanggal_selesai: row.tanggal,
          uang_masuk_diharapkan: row.uang_masuk, potongan_persen_diharapkan: row.potongan_persen,
        }));
        MugenUI.toast(`Transfer ke ${row.nama_barbershop} dicatat.`, "success");
      } catch (e) {
        MugenUI.toast(e.message, "error");
      }
      await muatTransfer();
    }

    function trfTile(ikon, label, nilai, sorot) {
      return MugenUI.el("div", { class: "rf-tile rf-tile--transfer" + (sorot ? " rf-tile--sorot" : "") }, [
        _ikonSpan(ikon, "rf-tile-ikon"),
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "rf-tile-label" }, label), MugenUI.el("div", { class: "rf-tile-angka" }, MugenUI.formatRupiah(nilai))]),
      ]);
    }

    async function muatTransfer() {
      await MugenUI.refreshInto(trfBody, async () => {
        try {
          const params = new URLSearchParams();
          if (trfInputMulai.value) params.set("tanggal_mulai", trfInputMulai.value);
          if (trfInputSelesai.value) params.set("tanggal_selesai", trfInputSelesai.value);
          const data = await MugenApi.get(`/api/superadmin/transfer-tenant?${params.toString()}`);
          const t = data.total;
          const wrap = MugenUI.el("div");
          wrap.appendChild(MugenUI.el("div", { class: "rf-tiles rf-tiles--transfer" }, [
            trfTile("layers", "Uang Masuk", t.uang_masuk),
            trfTile("persen", "Potongan", t.nominal_potongan),
            trfTile("bank", "Harus Ditransfer ke Tenant", t.harus_ditransfer, true),
          ]));
          const kartu = MugenUI.el("div", { class: "rf-kartu-transfer" });
          kartu.appendChild(MugenUI.el("h2", {}, "Daftar Transfer ke Tenant (Belum Ditransfer)"));
          const baris = data.items.map((r) => {
            const btn = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder rf-btn-detail rf-btn-ikon-teks" }, [_ikonSpan("tukar"), "Tandai Sudah Ditransfer"]);
            btn.addEventListener("click", () => tandaiDitransfer(r, btn));
            return [
              _tgl(r.tanggal), _tokoSel(r.nama_barbershop), String(r.jumlah_transaksi),
              MugenUI.formatRupiah(r.uang_masuk_booking), MugenUI.formatRupiah(r.uang_masuk_pos),
              `${r.potongan_persen}%`, MugenUI.formatRupiah(r.nominal_potongan),
              MugenUI.el("strong", { class: "rf-ungu" }, MugenUI.formatRupiah(r.harus_ditransfer)), btn,
            ];
          });
          kartu.appendChild(trfTabel([
            [{ t: "Tanggal Transaksi", rs: 2 }, { t: "Toko", rs: 2 }, { t: "Transaksi", rs: 2 }, { t: "Uang Masuk", cs: 2, kelas: "rf-th-grup" },
             { t: "Potongan (%)", rs: 2 }, { t: "Nominal Potongan", rs: 2 }, { t: "Harus Ditransfer", rs: 2 }, { t: "Aksi", rs: 2 }],
            [{ t: "Booking" }, { t: "Kasir" }],
          ], baris, 9, "Tidak ada uang masuk yang belum ditransfer."));
          wrap.appendChild(kartu);
          return wrap;
        } catch (e) {
          return MugenUI.errorState(e.message);
        }
      }, { skeleton: { kind: "table", cols: 6, rows: 4 } });
      await muatRiwayatTransfer();
    }
    async function muatRiwayatTransfer() {
      await MugenUI.refreshInto(trfRiwayatBody, async () => {
        try {
          const data = await MugenApi.get("/api/superadmin/transfer-tenant/riwayat");
          const baris = data.map((r) => [
            MugenUI.el("div", {}, [
              MugenUI.el("div", {}, `${_tgl(String(r.ditandai_at).slice(0, 10))}, ${String(r.ditandai_at).slice(11, 16)}`),
              MugenUI.el("div", { class: "rf-sel-kecil" }, `(oleh ${r.ditandai_oleh})`),
            ]),
            r.transaksi_pertama ? (r.transaksi_pertama === r.transaksi_terakhir ? _tgl(r.transaksi_pertama) : `${_tgl(r.transaksi_pertama)} s/d ${_tgl(r.transaksi_terakhir)}`) : "-",
            _tokoSel(r.tenant_nama), String(r.jumlah_transaksi), MugenUI.formatRupiah(r.uang_masuk),
            `${r.potongan_persen}%`, MugenUI.formatRupiah(r.nominal_potongan),
            MugenUI.el("strong", {}, MugenUI.formatRupiah(r.jumlah_transfer)),
          ]);
          return trfTabel([
            [{ t: "Tanggal Transfer (Oleh)", rs: 2 }, { t: "Tanggal Transaksi", rs: 2 }, { t: "Toko", rs: 2 }, { t: "Transaksi", rs: 2 },
             { t: "Uang Masuk", rs: 2 }, { t: "Potongan", cs: 2, kelas: "rf-th-grup" }, { t: "Ditransfer", rs: 2 }],
            [{ t: "(%)" }, { t: "Nominal" }],
          ], baris, 8, "Belum ada transfer yang ditandai.");
        } catch (e) {
          return MugenUI.errorState(e.message);
        }
      }, { skeleton: { kind: "table", cols: 8, rows: 3 } });
    }
    trfBtnFilter.addEventListener("click", muatTransfer);

    // Susulan: periksa ke Payment Gateway SEMUA rekap (seluruh toko, tidak mengikuti
    // filter di atas) yang belum pernah diperiksa dan sudah boleh diperiksa
    // (hari ini WIB > tanggal rekap dibuat). Memakai endpoint per-rekap yang
    // SAMA dengan tombol di rincian, berurutan -- tiap transaksi memanggil
    // Payment Gateway satu kali.
    stlBtnSusulan.addEventListener("click", async () => {
      let target;
      try {
        const semua = await MugenApi.get("/api/superadmin/settlement-faspay");
        const hariIni = MugenUI.isoHariIniWib();
        target = semua.filter((x) => !x.h1_dijalankan_at && hariIni > x.submitted_at.split("T")[0]);
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        return;
      }
      if (!target.length) {
        MugenUI.toast("Semua rekap yang sudah boleh diperiksa sudah diperiksa ke Payment Gateway.", "info", { force: true });
        return;
      }
      const totalTrx = target.reduce((n, x) => n + (x.jumlah_transaksi || 0), 0);
      const ok = await MugenUI.confirmModal({
        title: "Periksa Semua yang Belum Diperiksa",
        message: `Periksa ${target.length} rekap (${totalTrx} transaksi) ke Payment Gateway sekarang? Tiap transaksi dicocokkan satu per satu dengan catatan Payment Gateway, jadi bisa memakan waktu.`,
        confirmText: "Ya, Periksa",
      });
      if (!ok) return;
      let berhasil = 0;
      let gagal = 0;
      await MugenUI.withButtonLoading(stlBtnSusulan, async () => {
        for (const x of target) {
          try {
            await MugenApi.post(`/api/superadmin/settlement-faspay/${x.id}/rekonsiliasi-h1`);
            berhasil += 1;
          } catch (e) {
            gagal += 1;
          }
        }
      });
      MugenUI.toast(
        gagal ? `Pemeriksaan susulan: ${berhasil} rekap selesai, ${gagal} gagal (coba lagi dengan tombol yang sama).`
              : `Pemeriksaan susulan selesai untuk ${berhasil} rekap.`,
        gagal ? "error" : "success", { force: true });
      stlRincianBody.innerHTML = "";
      stlIdAktif = null;
      await muatSettlement();
    });

    // REVISI (fitur WA Bot DIHAPUS TOTAL per permintaan Owner -- "tidak
    // terlalu berguna"): tab "WA Bot" (daftar tenant + form "Atur" nomor
    // device/token Fonnte) dan seluruh logiknya yang dulu ada di sini
    // DIHAPUS. Lihat superadmin_audit_db.py (AKSI_VALID) untuk catatan
    // kenapa label aksi auditnya TETAP dipertahankan di aksi_label di atas.

    // ---------------------------------------------------------------
    // 14. RIWAYAT AKSI (Audit Log)
    // ---------------------------------------------------------------
    auditCard.appendChild(MugenUI.el("h2", {}, "Riwayat Aksi"));
    const auditBody = MugenUI.el("div");
    auditCard.appendChild(auditBody);

    async function loadAuditLog() {
      await MugenUI.refreshInto(auditBody, async () => {
      try {
        const log = await MugenApi.get("/api/superadmin/audit-log");
        return MugenUI.buildTable(
          [
            { key: "waktu", label: "Waktu", format: formatWaktu },
            { key: "superadmin_username", label: "Super Admin" },
            { key: "aksi", label: "Aksi", format: (v) => AKSI_LABEL[v] || v },
            { key: "tenant_slug", label: "Toko" },
            { key: "detail", label: "Detail" },
          ],
          log,
          { emptyText: "Belum ada aksi tercatat." },
        );
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      }, { skeleton: { kind: "table", cols: 5, rows: 4 } });
    }

    // ---------------------------------------------------------------
    // FITUR Program Afiliasi Sales/Marketing (sales_db.py, routers/sales.py)
    // ---------------------------------------------------------------
    const LABEL_PACKAGE_SALES = { basic: "Basic", pro: "Pro", enterprise: "Enterprise" };
    const LABEL_JENIS_KOMISI = { baru: "Pendaftaran Baru", repeat: "Perpanjangan", lifetime: "Lisensi Lifetime" };

    const _ikS = (n, k = "rf-btn-ikon") => MugenUI.el("span", { class: k, html: MugenIcons[n] || "" });
    const _kepalaKartu = (kartu, ikon, judul, sub) => kartu.appendChild(MugenUI.el("div", { class: "rf-judul-halaman rf-judul-kartu" }, [
      _ikS(ikon, "rf-judul-ikon rf-judul-ikon--kecil"),
      MugenUI.el("div", {}, [MugenUI.el("h2", {}, judul), ...(sub ? [MugenUI.el("div", { class: "subtitle" }, sub)] : [])]),
    ]));
    const _baris = (label, isi) => MugenUI.el("div", { class: "rf-form-baris" }, [MugenUI.el("label", {}, label), isi]);
    _kepalaKartu(salesCard, "penggunaGanda", "Buat Akun Sales", "Tambahkan akun sales baru beserta kode referral dan skema komisinya.");
    const fUsername = MugenUI.el("input", { type: "text", placeholder: "Masukkan username", autocomplete: "off" });
    const fPassword = MugenUI.el("input", { type: "password", placeholder: "Masukkan password (min. 4 karakter)", autocomplete: "new-password" });
    const btnMataPassword = MugenUI.el("button", { type: "button", class: "rf-ikon-btn rf-mata", "aria-label": "Tampilkan password", html: MugenIcons.mata || "" });
    btnMataPassword.addEventListener("click", () => {
      const tampil = fPassword.type === "password";
      fPassword.type = tampil ? "text" : "password";
      btnMataPassword.innerHTML = (tampil ? MugenIcons.mataCoret : MugenIcons.mata) || "";
    });
    const fNamaSales = MugenUI.el("input", { type: "text", placeholder: "Masukkan nama sales" });
    const fKode = MugenUI.el("input", { type: "text", placeholder: "Masukkan kode referral, mis. BUDI10" });
    const fPersenBaru = MugenUI.el("input", { type: "number", value: "50", min: "0", max: "100" });
    const fPersenRepeat = MugenUI.el("input", { type: "number", value: "20", min: "0", max: "100" });
    const fPersenLifetime = MugenUI.el("input", { type: "number", value: "30", min: "0", max: "100" });
    const _persen = (input) => MugenUI.el("div", { class: "rf-persen" }, [input, MugenUI.el("span", {}, "%")]);
    salesCard.appendChild(_baris("Username", fUsername));
    salesCard.appendChild(_baris("Password", MugenUI.el("div", { class: "rf-input-mata" }, [fPassword, btnMataPassword])));
    salesCard.appendChild(_baris("Nama Sales", fNamaSales));
    salesCard.appendChild(_baris("Kode Referral", fKode));
    salesCard.appendChild(MugenUI.el("div", { class: "rf-form-judul" }, "Komisi Sales"));
    salesCard.appendChild(_baris("Pendaftaran Baru", _persen(fPersenBaru)));
    salesCard.appendChild(_baris("Perpanjangan", _persen(fPersenRepeat)));
    salesCard.appendChild(_baris("Lifetime License", _persen(fPersenLifetime)));
    const btnBuatSales = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks rf-lebar-penuh" }, [_ikS("penggunaGanda"), "Buat Akun Sales"]);
    salesCard.appendChild(btnBuatSales);
    btnBuatSales.addEventListener("click", async () => {
      try {
        await MugenUI.withButtonLoading(btnBuatSales, () => MugenApi.post("/api/superadmin/sales/akun", {
          username: fUsername.value.trim(), password: fPassword.value, nama_sales: fNamaSales.value.trim(),
          kode: fKode.value.trim(), komisi_persen_baru: Number(fPersenBaru.value),
          komisi_persen_repeat: Number(fPersenRepeat.value), komisi_persen_lifetime: Number(fPersenLifetime.value),
        }));
        MugenUI.toast("Akun sales dibuat.", "success");
        fUsername.value = ""; fPassword.value = ""; fNamaSales.value = ""; fKode.value = "";
        loadKodeReferral();
        loadAuditLog();
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    });

    const kodeReferralBody = MugenUI.el("div");
    _kepalaKartu(salesKodeCard, "penggunaGanda", "Daftar Sales & Kode Referral", "Daftar akun sales, kode referral, dan pengaturan komisi.");
    salesKodeCard.appendChild(kodeReferralBody);

    async function loadKodeReferral() {
      await MugenUI.refreshInto(kodeReferralBody, async () => {
      try {
        const daftar = await MugenApi.get("/api/superadmin/sales/kode-referral");
        return MugenUI.el("div", { class: "rf-tabel rf-tabel-transfer rf-tabel-padat" }, [MugenUI.buildTable(
          [
            { key: "kode", label: "Kode Referral", format: (v) => MugenUI.el("strong", {}, v) },
            {
              key: "nama_sales", label: "Nama Sales / Username", format: (v, k) => MugenUI.el("div", {}, [
                MugenUI.el("div", { class: "rf-sel-utama" }, v || "-"), MugenUI.el("div", { class: "subtitle" }, k.username || ""),
              ]),
            },
            { key: "komisi_persen_baru", label: "Komisi Baru", format: (v) => `${v}%` },
            { key: "komisi_persen_repeat", label: "Komisi Perpanjangan", format: (v) => `${v}%` },
            { key: "komisi_persen_lifetime", label: "Komisi Lifetime", format: (v) => `${v}%` },
            {
              key: "aktif", label: "Status",
              format: (v) => MugenUI.el("span", { class: "rf-pill " + (v ? "rf-pill--hijau" : "rf-pill--abu") }, [
                MugenUI.el("span", { class: "rf-pill-ikon", html: (v ? MugenIcons.checkCircle : MugenIcons.xCircle) || "" }), v ? "Aktif" : "Nonaktif",
              ]),
            },
            {
              key: "aksi", label: "Aksi", format: (_, k) => {
                const wrap = MugenUI.el("div", { class: "rf-aksi-ikon" });
                const btnUbah = MugenUI.el("button", { type: "button", class: "rf-ikon-btn", title: "Ubah Komisi", "aria-label": "Ubah Komisi", html: MugenIcons.pensil || "" });
                btnUbah.addEventListener("click", async () => {
                  const baru = prompt("Persen komisi Pendaftaran Baru (0-100):", k.komisi_persen_baru);
                  if (baru === null) return;
                  const repeat = prompt("Persen komisi Perpanjangan (0-100):", k.komisi_persen_repeat);
                  if (repeat === null) return;
                  const lifetime = prompt("Persen komisi Lisensi Lifetime (0-100):", k.komisi_persen_lifetime);
                  if (lifetime === null) return;
                  try {
                    await MugenApi.put(`/api/superadmin/sales/kode-referral/${k.id}`, {
                      komisi_persen_baru: Number(baru), komisi_persen_repeat: Number(repeat),
                      komisi_persen_lifetime: Number(lifetime),
                    });
                    MugenUI.toast("Komisi diperbarui.", "success");
                    loadKodeReferral();
                    loadAuditLog();
                  } catch (e) {
                    MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                  }
                });
                wrap.appendChild(btnUbah);
                // Password akun sales TIDAK BISA dilihat (hash satu arah) --
                // tombol kunci ini satu-satunya cara mengubahnya.
                const btnGantiPassword = MugenUI.el("button", { type: "button", class: "rf-ikon-btn", title: "Ganti Password", "aria-label": "Ganti Password", html: MugenIcons.kunci || MugenIcons.mata || "" });
                btnGantiPassword.addEventListener("click", async () => {
                  const passwordBaru = prompt(`Password baru untuk akun "${k.username}" (minimal 4 karakter):`);
                  if (passwordBaru === null) return;
                  try {
                    await MugenApi.put(`/api/superadmin/sales/akun/${k.user_id}/password`, { password: passwordBaru });
                    MugenUI.toast("Password akun sales diperbarui.", "success");
                    loadAuditLog();
                  } catch (e) {
                    MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                  }
                });
                wrap.appendChild(btnGantiPassword);
                // Saklar aktif/nonaktif (konfirmasi dulu; kembali ke posisi semula kalau batal/gagal).
                const cb = MugenUI.el("input", { type: "checkbox", role: "switch", "aria-label": `Status kode ${k.kode}` });
                cb.checked = !!k.aktif;
                cb.addEventListener("change", async () => {
                  const menujuAktif = cb.checked;
                  cb.disabled = true;
                  let ok = false;
                  if (await MugenUI.confirmModal({ message: `${menujuAktif ? "Aktifkan" : "Nonaktifkan"} kode "${k.kode}"?`, danger: !menujuAktif })) {
                    try {
                      await MugenApi.put(`/api/superadmin/sales/kode-referral/${k.id}`, { aktif: menujuAktif });
                      MugenUI.toast("Status kode diperbarui.", "success");
                      ok = true;
                      loadKodeReferral();
                      loadAuditLog();
                    } catch (e) {
                      MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                    }
                  }
                  if (!ok) cb.checked = !menujuAktif;
                  cb.disabled = false;
                });
                wrap.appendChild(MugenUI.el("span", { class: "rf-switch" }, [cb, MugenUI.el("span", { class: "rf-switch-geser" })]));
                return wrap;
              },
            },
          ],
          daftar,
          { emptyText: "Belum ada sales yang direkrut." },
        )]);
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      }, { skeleton: { kind: "table", cols: 6, rows: 3 } });
    }

    // --- Transaksi Lisensi Lifetime (Beli Putus) ---
    // REVISI (desain awal keliru -- Faspay tidak punya dashboard manusia
    // untuk membuat VA, VA hanya bisa dibuat lewat API): Super Admin
    // SEKARANG hanya memilih tenant + paket + metode pembayaran, nominal
    // & VA/QR dibuat OTOMATIS lewat gateway SNAP Advance yang SAMA dipakai
    // checkout langganan biasa (lihat routers/sales.py::buat_lifetime()).
    // Begitu tenant membayar (otomatis terdeteksi webhook, lihat
    // snap_webhook.py::_cascade_lifetime_license()), tenant otomatis
    // mendapat akses permanen (status 'Lifetime') di paket yang dipilih,
    // dan komisi (kalau kode referral dipasang) tercatat otomatis.
    _kepalaKartu(salesLifetimeCard, "koin", "Pembelian Lifetime License", "Buat transaksi pembelian lifetime untuk tenant.");
    // REVISI (bugfix UX, laporan Superadmin): SEBELUMNYA input angka "ID
    // Tenant" polos -- tabel daftar Tenant di tab sebelah TIDAK PERNAH
    // menampilkan ID mentahnya sama sekali, jadi tidak ada cara normal
    // untuk tahu angka yang harus diketik di sini. Diganti dropdown nama
    // toko (opsinya dimuat dari endpoint yang SAMA dipakai loadTenantList(),
    // lihat loadTenantOptionsLifetime() di bawah), Superadmin tinggal
    // pilih nama, tidak perlu tahu ID sama sekali. Tenant itu sendiri HARUS
    // SUDAH terdaftar lebih dulu (daftar mandiri lewat halaman Daftar, atau
    // Superadmin buat manual lewat tab Tenant) -- dropdown ini murni
    // memilih dari yang sudah ada, bukan alur pendaftaran baru.
    const ltTenantSelect = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "Memuat daftar tenant..."),
    ]);
    const ltPackage = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "Memuat daftar paket..."),
    ]);
    const ltAmount = MugenUI.el("input", { type: "number", placeholder: "Nominal (Rp) -- otomatis dari katalog" });
    const ltChannel = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "Memuat metode pembayaran..."),
    ]);
    const ltBankCode = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "-- pilih bank VA --"),
    ]);
    const ltBankCodeWrap = _baris("Bank Virtual Account", MugenUI.selectIcon(MugenIcons.bank, ltBankCode));
    const ltKodeReferral = MugenUI.el("input", { type: "text", placeholder: "Masukkan kode referral" });
    // Metode pembayaran ditampilkan sebagai pilihan radio; <select> aslinya disembunyikan
    // (tetap jadi sumber nilai untuk logika di bawah).
    ltChannel.style.display = "none";
    const ltChannelRadio = MugenUI.el("div", { class: "rf-radio-grup" });
    salesLifetimeCard.appendChild(_baris("Tenant", MugenUI.selectIcon(MugenIcons.toko, ltTenantSelect)));
    salesLifetimeCard.appendChild(_baris("Paket Lifetime", MugenUI.selectIcon(MugenIcons.tag, ltPackage)));
    salesLifetimeCard.appendChild(_baris("Nominal", ltAmount));
    salesLifetimeCard.appendChild(_baris("Metode Pembayaran", MugenUI.el("div", {}, [ltChannel, ltChannelRadio])));
    salesLifetimeCard.appendChild(ltBankCodeWrap);
    salesLifetimeCard.appendChild(_baris("Kode Referral (Opsional)", ltKodeReferral));

    async function loadTenantOptionsLifetime() {
      try {
        const tenants = await MugenApi.get("/api/superadmin/tenants");
        ltTenantSelect.innerHTML = "";
        ltTenantSelect.appendChild(MugenUI.el("option", { value: "" }, "Pilih Tenant..."));
        for (const t of tenants) {
          ltTenantSelect.appendChild(MugenUI.el("option", { value: String(t.id) }, `${t.nama_barbershop} (${t.slug})`));
        }
      } catch (e) {
        ltTenantSelect.innerHTML = "";
        ltTenantSelect.appendChild(MugenUI.el("option", { value: "" }, "Gagal memuat daftar tenant."));
      }
    }

    // {kode: harga_lifetime} -- diisi loadLifetimePaketOptions(), dipakai
    // auto-fill ltAmount begitu Superadmin mengganti pilihan paket.
    let _hargaLifetimePerPaket = {};
    async function loadLifetimePaketOptions() {
      try {
        const paket = await MugenApi.get("/api/superadmin/billing/packages");
        ltPackage.innerHTML = "";
        _hargaLifetimePerPaket = {};
        for (const p of paket) {
          _hargaLifetimePerPaket[p.kode] = p.harga_lifetime || null;
          const label = p.harga_lifetime ? `${p.nama} (${MugenUI.formatRupiah(p.harga_lifetime)})` : `${p.nama} (belum diatur)`;
          ltPackage.appendChild(MugenUI.el("option", { value: p.kode }, label));
        }
        if (ltPackage.options.length) ltAmount.value = _hargaLifetimePerPaket[ltPackage.value] || "";
      } catch (e) {
        ltPackage.innerHTML = "";
        ltPackage.appendChild(MugenUI.el("option", { value: "" }, "Gagal memuat daftar paket."));
      }
    }
    ltPackage.addEventListener("change", () => {
      const harga = _hargaLifetimePerPaket[ltPackage.value];
      if (harga) ltAmount.value = harga;
    });

    // Metode pembayaran & bank VA aktif -- SAMA PERSIS konfigurasi SNAP
    // Advance yang Super Admin atur di tab "Payment Gateway SNAP Advance"
    // (lihat loadSnapAdvanceConfig() di atas) -- form Lifetime di sini
    // TIDAK boleh menawarkan channel/bank yang belum/tidak diaktifkan.
    const LABEL_CHANNEL_LIFETIME = { va: "Virtual Account", qris: "QRIS" };
    async function loadLifetimeChannelOptions() {
      try {
        const cfg = await MugenApi.get("/api/superadmin/snap-advance/config");
        const channelAktif = cfg.snap_channel_aktif || [];
        ltChannel.innerHTML = "";
        if (!channelAktif.length) {
          ltChannel.appendChild(MugenUI.el("option", { value: "" }, "Belum ada metode pembayaran aktif."));
        }
        for (const kode of channelAktif) {
          ltChannel.appendChild(MugenUI.el("option", { value: kode }, LABEL_CHANNEL_LIFETIME[kode] || kode));
        }
        const vaBankLabel = cfg.va_channel_code_label || {};
        ltBankCode.innerHTML = "";
        for (const kode of (cfg.snap_va_bank_aktif || [])) {
          ltBankCode.appendChild(MugenUI.el("option", { value: kode }, MugenUI.bankNamaLengkap(kode, vaBankLabel[kode])));
        }
        gambarRadioChannel();
        ltBankCodeWrap.style.display = ltChannel.value === "va" ? "" : "none";
      } catch (e) {
        ltChannel.innerHTML = "";
        ltChannel.appendChild(MugenUI.el("option", { value: "" }, "Gagal memuat metode pembayaran."));
      }
    }
    function gambarRadioChannel() {
      ltChannelRadio.innerHTML = "";
      for (const opt of Array.from(ltChannel.options)) {
        if (!opt.value) continue;
        const r = MugenUI.el("input", { type: "radio", name: "lt-channel", value: opt.value });
        r.checked = ltChannel.value === opt.value;
        r.addEventListener("change", () => { ltChannel.value = opt.value; ltChannel.dispatchEvent(new Event("change")); });
        ltChannelRadio.appendChild(MugenUI.el("label", { class: "rf-radio" }, [r, MugenUI.el("span", {}, opt.textContent)]));
      }
      if (!ltChannelRadio.children.length) {
        ltChannelRadio.appendChild(MugenUI.el("span", { class: "subtitle" }, (ltChannel.options[0] && ltChannel.options[0].textContent) || "Belum ada metode pembayaran aktif."));
      }
    }
    ltChannel.addEventListener("change", () => {
      ltBankCodeWrap.style.display = ltChannel.value === "va" ? "" : "none";
    });

    const btnBuatLifetime = MugenUI.el("button", { type: "button", class: "rf-btn-pekat rf-btn-ikon-teks rf-lebar-penuh" }, [_ikS("keranjang"), "Buat Transaksi Lifetime"]);
    salesLifetimeCard.appendChild(btnBuatLifetime);
    const lifetimeListBody = MugenUI.el("div");
    _kepalaKartu(salesLifetimeListCard, "layers", "Riwayat Transaksi Lifetime", "Daftar transaksi pembelian Lifetime License oleh tenant.");
    salesLifetimeListCard.appendChild(lifetimeListBody);

    btnBuatLifetime.addEventListener("click", async () => {
      if (!ltTenantSelect.value) {
        MugenUI.toast("Pilih tenant dulu -- kalau tenantnya belum ada di daftar, minta dia daftar sendiri lewat halaman Daftar, atau buat toko barunya lewat tab Tenant.", "error");
        return;
      }
      if (!ltChannel.value) {
        MugenUI.toast("Pilih metode pembayaran dulu.", "error");
        return;
      }
      if (ltChannel.value === "va" && !ltBankCode.value) {
        MugenUI.toast("Pilih bank VA dulu.", "error");
        return;
      }
      try {
        let referral_code_id = null;
        const kodeDiketik = ltKodeReferral.value.trim();
        if (kodeDiketik) {
          const semuaKode = await MugenApi.get("/api/superadmin/sales/kode-referral");
          const cocok = semuaKode.find((k) => k.kode.toUpperCase() === kodeDiketik.toUpperCase());
          if (!cocok) { MugenUI.toast(`Kode referral "${kodeDiketik}" tidak ditemukan.`, "error"); return; }
          referral_code_id = cocok.id;
        }
        await MugenUI.withButtonLoading(btnBuatLifetime, () => MugenApi.post("/api/superadmin/sales/lifetime", {
          tenant_id: Number(ltTenantSelect.value), package_kode: ltPackage.value,
          amount: ltAmount.value === "" ? null : Number(ltAmount.value),
          channel: ltChannel.value, bank_code: ltChannel.value === "va" ? ltBankCode.value : null,
          referral_code_id,
        }));
        MugenUI.toast("Transaksi Lifetime dibuat -- VA/QR siap ditagihkan ke tenant.", "success");
        ltTenantSelect.value = ""; ltKodeReferral.value = "";
        loadLifetimeList();
        loadAuditLog();
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    });

    async function loadLifetimeList() {
      await MugenUI.refreshInto(lifetimeListBody, async () => {
      try {
        const daftar = await MugenApi.get("/api/superadmin/sales/lifetime");
        return MugenUI.el("div", { class: "rf-tabel rf-tabel-transfer rf-tabel-padat" }, [MugenUI.buildTable(
          [
            {
              key: "created_at", label: "Waktu Transaksi", format: (v) => {
                if (!v) return "-";
                const [tgl, jam] = v.split("T");
                return MugenUI.el("div", {}, [MugenUI.el("div", {}, MugenRekapFaspay.tanggalSingkat(tgl)), MugenUI.el("div", { class: "subtitle" }, (jam || "").slice(0, 5))]);
              },
            },
            {
              key: "nama_tenant", label: "Tenant / Kode Referral", format: (v, p) => MugenUI.el("div", {}, [
                MugenUI.el("div", { class: "rf-sel-utama" }, v || "-"), MugenUI.el("div", { class: "subtitle" }, p.kode_referral ? `Ref: ${p.kode_referral}` : "Tanpa referral"),
              ]),
            },
            { key: "package_kode", label: "Paket", format: (v) => LABEL_PACKAGE_SALES[v] || v },
            { key: "amount", label: "Nominal", format: (v) => MugenUI.formatRupiah(v) },
            {
              key: "instrumen", label: "VA / QR", format: (_, p) => {
                if (p.channel === "va" && p.va_number) {
                  const b = MugenUI.el("button", { type: "button", class: "rf-tautan-btn" }, [_ikS("tautan"), "Lihat VA"]);
                  b.addEventListener("click", () => MugenUI.infoModal({ title: "Virtual Account", body: [
                    MugenUI.el("div", { class: "subtitle" }, MugenUI.bankNamaLengkap(p.channel_code, p.va_bank_label)),
                    MugenUI.el("div", { style: "font-weight:800;font-size:20px;margin-top:4px;" }, p.va_number),
                  ] }));
                  return b;
                }
                // PERBAIKAN BUG: akun Faspay SNAP Advance non-"direct merchant"
                // TIDAK PERNAH mengisi qrUrl (lihat snap_advance_client.py::
                // buat_transaksi_qris()) -- qrImageUrl (qr_content, link ke
                // halaman Faspay yang menampilkan QR) SELALU ada sebagai
                // gantinya, dulu TIDAK PERNAH dipakai sama sekali di sini.
                if (p.channel === "qris" && (p.qr_url || p.qr_content)) {
                  return MugenUI.el("a", { href: p.qr_url || p.qr_content, target: "_blank", class: "rf-tautan-btn" }, [_ikS("qris"), "Lihat QR"]);
                }
                return "-";
              },
            },
            {
              key: "payment_status", label: "Status",
              format: (v) => {
                const kelas = v === "paid" ? "rf-pill--hijau" : v === "pending" ? "rf-pill--kuning" : v === "failed" ? "rf-pill--merah" : "rf-pill--abu";
                const ikon = v === "paid" ? "checkCircle" : v === "pending" ? "clock" : "xCircle";
                const label = { pending: "Pending", paid: "Berhasil", expired: "Kedaluwarsa", failed: "Gagal", cancelled: "Dibatalkan" }[v] || v;
                return MugenUI.el("span", { class: `rf-pill ${kelas}` }, [MugenUI.el("span", { class: "rf-pill-ikon", html: MugenIcons[ikon] || "" }), label]);
              },
            },
            {
              key: "aksi", label: "Aksi", format: (_, p) => {
                if (p.payment_status !== "pending") return "-";
                const btnLunas = MugenUI.el("button", { type: "button", class: "rf-btn-sekunder rf-btn-detail" }, "Tandai Lunas");
                btnLunas.addEventListener("click", async () => {
                  if (!(await MugenUI.confirmModal({ message: `Tandai transaksi Lifetime "${p.nama_tenant}" LUNAS secara manual? Normalnya ini otomatis begitu pembayaran dikonfirmasi gateway -- hanya pakai ini kalau tenant membayar lewat jalur lain di luar aplikasi. Tenant akan langsung mendapat akses permanen.` }))) return;
                  try {
                    await MugenUI.withButtonLoading(btnLunas,
                      () => MugenApi.put(`/api/superadmin/sales/lifetime/${p.id}/status`, { payment_status: "paid" }));
                    MugenUI.toast("Transaksi Lifetime ditandai lunas, tenant sudah di-upgrade.", "success");
                    loadLifetimeList();
                    loadSalesKomisi();
                    loadAuditLog();
                  } catch (e) {
                    MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                  }
                });
                // FITUR: tombol Batalkan -- VA/QR yang sudah terlanjur
                // dibuat & tampil di halaman Billing tenant (lihat
                // routers/billing.py::lifetime_pending_saya()) perlu bisa
                // dihentikan kalau transaksinya batal (salah paket, test,
                // dll). Begitu dibatalkan, baris ini berhenti muncul di
                // Billing tenant -- TAPI TIDAK bisa membatalkan transfer
                // bank yang SUDAH terlanjur dilakukan (lihat peringatan
                // confirm() di bawah).
                const btnBatal = MugenUI.el("button", { type: "button", class: "rf-btn-bahaya rf-btn-detail" }, "Batalkan");
                btnBatal.addEventListener("click", async () => {
                  if (!(await MugenUI.confirmModal({ message: `Batalkan transaksi Lifetime "${p.nama_tenant}"? VA/QR-nya akan berhenti ditampilkan di halaman Billing tenant. PERHATIAN: ini TIDAK membatalkan transfer bank yang mungkin SUDAH terlanjur dilakukan tenant ke VA tersebut -- pastikan dulu belum ada pembayaran masuk sebelum membatalkan.`, danger: true }))) return;
                  try {
                    await MugenUI.withButtonLoading(btnBatal,
                      () => MugenApi.put(`/api/superadmin/sales/lifetime/${p.id}/status`, { payment_status: "cancelled" }));
                    MugenUI.toast("Transaksi Lifetime dibatalkan.", "success");
                    loadLifetimeList();
                    loadAuditLog();
                  } catch (e) {
                    MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                  }
                });
                return MugenUI.el("div", { class: "actions-cell" }, [btnLunas, btnBatal]);
              },
            },
          ],
          daftar,
          { emptyText: "Belum ada transaksi Lifetime." },
        )]);
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      }, { skeleton: { kind: "table", cols: 7, rows: 3 } });
    }

    // --- Komisi lintas sales ---
    _kepalaKartu(salesKomisiCard, "koin", "Komisi Sales", "Daftar komisi penjualan dari setiap sales.");
    const salesKomisiBody = MugenUI.el("div");
    salesKomisiCard.appendChild(salesKomisiBody);

    async function loadSalesKomisi() {
      await MugenUI.refreshInto(salesKomisiBody, async () => {
      try {
        const daftar = await MugenApi.get("/api/superadmin/sales/komisi");
        const PILL_JENIS = { baru: "rf-pill--hijau", repeat: "rf-pill--biru", lifetime: "rf-pill--ungu" };
        return MugenUI.el("div", { class: "rf-tabel rf-tabel-transfer rf-tabel-padat" }, [MugenUI.buildTable(
          [
            { key: "dibuat_at", label: "Tanggal", format: (v) => (v ? MugenRekapFaspay.tanggalSingkat(v.split("T")[0]) : "-") },
            { key: "nama_sales", label: "Sales" },
            { key: "nama_tenant", label: "Tenant" },
            { key: "jenis", label: "Jenis Transaksi", format: (v) => MugenUI.el("span", { class: "rf-pill " + (PILL_JENIS[v] || "rf-pill--abu") }, LABEL_JENIS_KOMISI[v] || v) },
            { key: "nominal_dibayar", label: "Nominal Tenant", format: (v) => MugenUI.formatRupiah(v) },
            { key: "nominal_komisi", label: "Komisi Sales", format: (v) => MugenUI.el("strong", {}, MugenUI.formatRupiah(v)) },
            {
              // Status "dibatalkan" ditambahkan backend untuk komisi yang sumber pembayarannya
              // dikoreksi Super Admin dari 'paid' ke status lain SEBELUM dicairkan.
              key: "status", label: "Status",
              format: (v) => {
                const [kelas, ikon, label] = v === "sudah_dibayar" ? ["rf-pill--hijau", "checkCircle", "Sudah Dibayar"]
                  : v === "dibatalkan" ? ["rf-pill--merah", "xCircle", "Dibatalkan"] : ["rf-pill--kuning", "clock", "Belum Dibayar"];
                return MugenUI.el("span", { class: "rf-pill " + kelas }, [MugenUI.el("span", { class: "rf-pill-ikon", html: MugenIcons[ikon] || "" }), label]);
              },
            },
            {
              key: "aksi", label: "Aksi", format: (_, k) => {
                if (k.status === "dibatalkan") {
                  return MugenUI.el("span", { class: "subtitle" }, "-");
                }
                // Saklar: nyala = Sudah Dibayar. Kembali ke posisi semula kalau gagal.
                const cb = MugenUI.el("input", { type: "checkbox", role: "switch", "aria-label": `Komisi ${k.nama_sales} sudah dibayar` });
                cb.checked = k.status === "sudah_dibayar";
                cb.addEventListener("change", async () => {
                  const menujuStatus = cb.checked ? "sudah_dibayar" : "belum_dibayar";
                  cb.disabled = true;
                  try {
                    await MugenApi.put(`/api/superadmin/sales/komisi/${k.id}/status`, { status: menujuStatus });
                    MugenUI.toast("Status komisi diperbarui.", "success");
                    loadSalesKomisi();
                    loadAuditLog();
                  } catch (e) {
                    cb.checked = !cb.checked;
                    cb.disabled = false;
                    MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                  }
                });
                return MugenUI.el("span", { class: "rf-switch", title: "Tandai sudah dibayar" }, [cb, MugenUI.el("span", { class: "rf-switch-geser" })]);
              },
            },
          ],
          daftar,
          { emptyText: "Belum ada komisi tercatat." },
        )]);
      } catch (e) {
        return MugenUI.errorState(e.message);
      }
      }, { skeleton: { kind: "table", cols: 7, rows: 3 } });
    }

    // BUGFIX PERFORMA (LAZY LOADING): HANYA kelompok yang sedang aktif
    // (dari hash URL, lihat activeKey di atas) yang dimuat di sini -- 7
    // kelompok lain TIDAK fetch sama sekali sampai Super Admin membuka
    // link sidebar-nya (lihat docstring module-level di atas).
    await muatKelompok(activeKey);
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageSuperadmin begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageSuperadmin = PageSuperadmin;
