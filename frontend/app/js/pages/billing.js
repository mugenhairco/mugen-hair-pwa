// pages/billing.js — FONDASI Multi-Tenant Phase 4: Billing & Payment Gateway
// =============================================================================
// Halaman BARU, KHUSUS Owner (require_admin, sama seperti Setting > Subscription
// Phase 3 -- staff TIDAK ikut melihat, lihat nav.js) -- TERPISAH TOTAL dari tab
// "Subscription" read-only di pages/pengaturan.js (Phase 3, TIDAK diubah sama
// sekali di sini): paket aktif + periode + status, katalog paket untuk upgrade/
// downgrade/perpanjang, checkout Payment Gateway hosted, riwayat invoice/pembayaran.
//
// PROVIDER RESMI: Faspay SNAP Advance (payment_provider_client.py, seam
// dinamis -- lihat catatan modul itu) -- checkout SEKARANG minta Owner
// memilih channel (VA/QRIS, lihat pilihChannelModal()) lalu menampilkan
// nomor VA/kode QR LANGSUNG di modal (infoModal()), TIDAK ADA halaman
// hosted sama sekali (config.checkout_script_url/client_key SELALU null,
// SNAP tidak punya JS SDK, sama seperti Xpress v4 sebelumnya). Cabang
// window.snap.pay() DIPERTAHANKAN sebagai jalur adapter generik (script
// dimuat DINAMIS, bukan <script> tetap di index.html -- proyek ini sengaja
// tanpa bundler/CDN tetap apa pun, lihat README) kalau kelak provider lain
// yang punya script checkout dipasang -- TIDAK PERNAH dipakai untuk SNAP.

const PageBilling = (() => {
  const LABEL_PACKAGE = { free: "Free", basic: "Basic", pro: "Pro", enterprise: "Enterprise" };
  const LABEL_STATUS_SUB = {
    trial: "Trial", active: "Aktif",
    expired: "Kedaluwarsa", suspended: "Ditangguhkan", cancelled: "Dibatalkan",
    // FITUR Program Afiliasi Sales/Marketing -- Lisensi Lifetime (Beli
    // Putus): status permanen, akses TIDAK PERNAH diblokir lagi (lihat
    // subscription_db.STATUS_AKSES_DIBLOKIR).
    lifetime: "Lifetime",
  };
  const BADGE_STATUS_SUB = {
    trial: "badge-libur", active: "badge-success",
    expired: "badge-danger", suspended: "badge-danger", cancelled: "badge-danger",
    lifetime: "badge-success",
  };
  // REVISI: "Periode Aktif Berakhir" cukup tanggal, tanpa jam (sebelumnya
  // ikut menampilkan jam mentah dari periode_selesai).
  function formatTanggalSaja(iso) {
    if (!iso) return "-";
    return MugenUI.formatTanggal(iso.split("T")[0]);
  }

  function pesanError(e) {
    return (e && e.detail && e.detail.detail) ? e.detail.detail : (e.message || "Terjadi kesalahan.");
  }

  const BLN_PENDEK = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  // "26 Des 2026" dari ISO (RESTYLE tampilan Billing).
  function tglPendek(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("T")[0].split("-").map(Number);
    return `${String(d).padStart(2, "0")} ${BLN_PENDEK[m - 1]} ${y}`;
  }
  function sisaHari(iso) {
    if (!iso) return null;
    const selesai = new Date(iso.length <= 10 ? `${iso}T23:59:59` : iso);
    if (Number.isNaN(selesai.getTime())) return null;
    return Math.max(0, Math.ceil((selesai.getTime() - Date.now()) / 86400000));
  }

  // RESTYLE (PERMINTAAN Owner, tampilan saja): kartu "Paket Saat Ini" -- ikon
  // mahkota, nama paket + pil status, periode aktif, "Sisa Masa Aktif", dan
  // daftar fitur paket (4 pertama + "dan N fitur lainnya"). Data/aturan TIDAK
  // berubah (sub, packages dari endpoint yang sama).
  function renderStatusCard(root, sub, packages, config) {
    if (sub.akses_diblokir) {
      root.appendChild(MugenUI.el("div", { class: "login-error", style: "margin-bottom:12px;" },
        `Akses toko ini sedang dibatasi karena status subscription "${LABEL_STATUS_SUB[sub.status] || sub.status}". ` +
        "Selesaikan pembayaran di bawah untuk mengaktifkan kembali."));
    }
    // REVISI (diminta Owner, hapus toleransi grace): auto-suspend SEKARANG
    // langsung begitu periode_selesai lewat (TIDAK ADA LAGI jeda 7 hari,
    // lihat subscription_db.py::_auto_suspend_jika_lewat()) -- kondisi
    // "periode sudah lewat TAPI akses_diblokir masih false" di bawah ini
    // jadi jendela SANGAT SEMPIT, tapi tetap dipertahankan sebagai jaring
    // pengaman tampilan, bukan dihapus.
    const now = new Date().toISOString();
    if (!sub.akses_diblokir && sub.periode_selesai && sub.periode_selesai < now) {
      root.appendChild(MugenUI.el("div", { class: "login-error", style: "margin-bottom:12px;" },
        "Periode langganan toko ini sudah berakhir. Selesaikan pembayaran di bawah untuk memperpanjang sebelum akses dibatasi."));
    }
    if (!config.enabled) {
      root.appendChild(MugenUI.el("div", { class: "login-error", style: "margin-bottom:12px;" },
        "Pembayaran online belum aktif untuk toko ini -- hubungi penyedia layanan."));
    }

    const card = MugenUI.el("div", { class: "card bl-status" });
    root.appendChild(card);
    // BUGFIX (dilaporkan Owner): tenant BARU mendaftar (status 'trial')
    // belum pernah punya periode_selesai (kolom itu KHUSUS periode BERBAYAR,
    // ditulis set_periode() setelah pembayaran pertama sukses) -- pakai
    // periode_selesai kalau ada, fallback ke trial_end selama masih 'trial',
    // label menyesuaikan supaya tidak disangka periode berbayar.
    const lifetime = sub.status === "lifetime";
    const tanggalBerakhir = sub.periode_selesai || (sub.status === "trial" ? sub.trial_end : null);
    const adaPeriode = !!sub.periode_selesai;
    const sisa = sisaHari(tanggalBerakhir);
    const paketSaatIni = packages.find((pk) => pk.kode === sub.package) || null;
    const namaPaket = LABEL_PACKAGE[sub.package] || sub.package;

    let teksPeriode;
    if (lifetime) teksPeriode = "Lisensi Lifetime (permanen)";
    else if (adaPeriode) teksPeriode = sub.periode_mulai ? `${tglPendek(sub.periode_mulai)} – ${tglPendek(sub.periode_selesai)}` : `Berakhir ${tglPendek(sub.periode_selesai)}`;
    else if (tanggalBerakhir) teksPeriode = `Berakhir ${tglPendek(tanggalBerakhir)}`;
    else teksPeriode = "-";

    const pilStatus = MugenUI.el("span", { class: "bl-pil bl-pil--" + ((sub.status === "active" || lifetime) ? "hijau" : sub.status === "trial" ? "kuning" : "merah") }, [
      MugenUI.el("span", { class: "bl-pil-ikon", html: (sub.status === "active" || lifetime) ? MugenIcons.statusCheck : MugenIcons.xCircle }),
      LABEL_STATUS_SUB[sub.status] || sub.status,
    ]);

    const kolomPaket = MugenUI.el("div", { class: "bl-status-paket" }, [
      MugenUI.el("span", { class: "bl-status-ikon", html: MugenIcons.mahkota }),
      MugenUI.el("div", {}, [
        MugenUI.el("div", { class: "bl-kecil" }, "Paket Saat Ini"),
        MugenUI.el("div", { class: "bl-nama-baris" }, [MugenUI.el("span", { class: "bl-nama-paket" }, namaPaket), pilStatus]),
        MugenUI.el("div", { class: "bl-kecil", style: "margin-top:10px;" }, adaPeriode || lifetime ? "Periode Aktif" : (sub.status === "trial" ? "Masa Trial" : "Periode")),
        MugenUI.el("div", { class: "bl-tebal" }, teksPeriode),
      ]),
    ]);
    const kolomSisa = MugenUI.el("div", { class: "bl-status-sisa" }, [
      MugenUI.el("span", { class: "bl-status-ikon-kecil", html: MugenIcons.calendar }),
      MugenUI.el("div", {}, [
        MugenUI.el("div", { class: "bl-kecil" }, adaPeriode || lifetime ? "Sisa Masa Aktif" : (sub.status === "trial" ? "Sisa Masa Trial" : "Sisa Masa Aktif")),
        MugenUI.el("div", { class: "bl-sisa-angka" }, lifetime ? "Permanen" : (sisa === null ? "-" : `${sisa} Hari`)),
      ]),
    ]);
    card.appendChild(kolomPaket);
    card.appendChild(MugenUI.el("span", { class: "bl-sekat" }));
    card.appendChild(kolomSisa);

    const fitur = (paketSaatIni && paketSaatIni.fitur) || [];
    if (fitur.length) {
      const tampil = fitur.slice(0, 4);
      const sisaFitur = fitur.length - tampil.length;
      card.appendChild(MugenUI.el("span", { class: "bl-sekat" }));
      card.appendChild(MugenUI.el("ul", { class: "bl-centang bl-status-fitur" }, [
        ...tampil.map((f) => MugenUI.el("li", {}, [MugenUI.el("span", { html: MugenIcons.centang }), f.nama])),
        ...(sisaFitur > 0 ? [MugenUI.el("li", {}, [MugenUI.el("span", { html: MugenIcons.centang }), `dan ${sisaFitur} fitur ${namaPaket} lainnya`])] : []),
      ]));
    }
  }

  // FITUR Program Afiliasi Sales/Marketing -- Lisensi Lifetime (Beli Putus):
  // transaksi dibuat Super Admin lewat Dashboard Sales & Referral (routers/
  // sales.py::buat_lifetime()), VA/QR-nya ditampilkan supaya Owner bisa
  // langsung membayar dari halaman Billing miliknya sendiri -- begitu webhook
  // SNAP Advance menandainya lunas, status subscription otomatis berubah
  // 'lifetime' (lihat snap_webhook.py::_cascade_lifetime_license()), kartu
  // ini otomatis tidak tampil lagi di reload berikutnya.
  // RESTYLE: ringkasan satu baris (nominal + metode) + tombol "Lihat
  // Pembayaran" yang membuka modal berisi VA/QR (isi SAMA seperti kartu lama).
  function isiPembayaranLifetime(pending) {
    const konten = [];
    konten.push(MugenUI.el("div", { class: "subtitle" },
      `Transaksi Lisensi Lifetime paket ${LABEL_PACKAGE[pending.package_kode] || pending.package_kode} senilai ${MugenUI.formatRupiah(pending.amount)}. Status langganan akan otomatis berubah permanen (Lifetime) begitu pembayaran dikonfirmasi.`));
    if (pending.channel === "va" && pending.va_number) {
      konten.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:12px;" },
        pending.channel_code ? `Virtual Account ${MugenUI.bankNamaLengkap(pending.channel_code, pending.va_bank_label)}` : "Virtual Account"));
      konten.push(MugenUI.el("div", { style: "font-size:22px;font-weight:700;letter-spacing:1px;margin-top:4px;" }, pending.va_number));
      konten.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
        "Transfer PERSIS sejumlah tagihan di atas ke nomor Virtual Account ini lewat m-banking/ATM."));
    } else if (pending.channel === "qris" && pending.qr_url) {
      konten.push(MugenUI.el("img", { src: pending.qr_url, alt: "QRIS", style: "max-width:240px;width:100%;margin-top:12px;" }));
      konten.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
        "Scan kode QR di atas lewat app e-wallet/m-banking mana pun yang mendukung QRIS."));
    } else if (pending.channel === "qris" && pending.qr_content) {
      // PERBAIKAN BUG: akun Faspay SNAP Advance non-"direct merchant" TIDAK
      // PERNAH mengisi qrUrl -- qrImageUrl (qr_content, link ke halaman
      // Faspay yang menampilkan QR) SELALU ada sebagai gantinya.
      const btnBukaQris = MugenUI.el("button", { type: "button", style: "margin-top:12px;" }, "Buka Halaman QRIS");
      btnBukaQris.addEventListener("click", () => window.open(pending.qr_content, "_blank"));
      konten.push(btnBukaQris);
      konten.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:8px;" },
        "Klik tombol di atas untuk membuka halaman pembayaran QRIS dari provider, lalu scan kode QR-nya lewat app e-wallet/m-banking mana pun yang mendukung QRIS."));
    } else {
      konten.push(MugenUI.el("div", { class: "subtitle", style: "margin-top:12px;" }, "Instrumen pembayaran belum tersedia -- hubungi penyedia layanan."));
    }
    return MugenUI.el("div", { style: "text-align:center;" }, konten);
  }

  function renderLifetimePendingCard(root, pending) {
    if (!pending) return;
    const card = MugenUI.el("div", { class: "card bl-lifetime" });
    root.appendChild(card);
    let metode = "Instrumen pembayaran belum tersedia";
    if (pending.channel === "va") {
      metode = "Virtual Account" + (pending.channel_code ? ` (${MugenUI.bankNamaLengkap(pending.channel_code, pending.va_bank_label)})` : "");
    } else if (pending.channel === "qris") {
      metode = "QRIS";
    }
    const btn = MugenUI.el("button", { type: "button", class: "br-btn-garis" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.tautan }), "Lihat Pembayaran"]);
    btn.addEventListener("click", () => MugenUI.infoModal({ title: "Pembayaran Lisensi Lifetime", body: isiPembayaranLifetime(pending) }));
    card.appendChild(MugenUI.el("span", { class: "bl-lifetime-ikon", html: MugenIcons.layers }));
    card.appendChild(MugenUI.el("div", { class: "bl-lifetime-teks" }, [
      MugenUI.el("div", { class: "bl-lifetime-judul" }, "Pembayaran Lisensi Lifetime"),
      MugenUI.el("div", {}, "Terdapat transaksi lisensi Lifetime yang belum dibayar."),
    ]));
    card.appendChild(MugenUI.el("span", { class: "bl-sekat" }));
    card.appendChild(MugenUI.el("div", { class: "bl-lifetime-kol" }, [
      MugenUI.el("div", { class: "bl-kecil" }, "Nominal Pembayaran"),
      MugenUI.el("div", { class: "bl-lifetime-nominal" }, MugenUI.formatRupiah(pending.amount)),
    ]));
    card.appendChild(MugenUI.el("span", { class: "bl-sekat" }));
    card.appendChild(MugenUI.el("div", { class: "bl-lifetime-kol" }, [
      MugenUI.el("div", { class: "bl-kecil" }, "Metode Pembayaran"),
      MugenUI.el("div", { class: "bl-tebal bl-metode" }, [MugenUI.el("span", { html: MugenIcons.bank }), metode]),
    ]));
    card.appendChild(btn);
  }

  function _bersihkanPendingKode() {
    try {
      sessionStorage.removeItem("mugen_pending_package_kode");
      sessionStorage.removeItem("mugen_pending_package_siklus");
    } catch (e) { /* abaikan */ }
  }

  // REVISI (FITUR Notifikasi H-7 & Perpanjangan Cepat): alur checkout
  // SNAP Advance (pilih channel -> POST checkout -> modal VA/QR + countdown
  // + polling) DIPINDAH ke js/billing_checkout_shared.js (dipakai bersama
  // pages/perpanjangan.js yang baru) -- TIDAK ADA perubahan logika sama
  // sekali, murni dipanggil lewat modul itu sekarang.
  function mulaiCheckout(packageId, siklus, config, onSelesai, btnPemicu) {
    _bersihkanPendingKode();
    return MugenBillingCheckout.jalankanCheckout({ packageId, siklus, config, onSelesai, btnPemicu });
  }

  // REVISI (FITUR Peringatan Downgrade, diminta Owner): popup konfirmasi
  // SEKARANG menyebutkan fitur/menu spesifik apa saja yang akan hilang
  // (GET /api/billing/downgrade-preview/{id}, lihat billing_db.
  // fitur_hilang_saat_downgrade()) -- SEBELUMNYA cuma teks generik. Kalau
  // preview gagal dimuat (jaringan dsb), popup TETAP tampil dengan pesan
  // generik lama (fail-open informatif, BUKAN memblokir downgrade yang
  // sah hanya karena satu panggilan GET gagal).
  async function mulaiDowngrade(btn, paket, onSelesai) {
    let fiturHilang = [];
    try {
      const preview = await MugenApi.get(`/api/billing/downgrade-preview/${paket.id}`);
      fiturHilang = preview.fitur_hilang || [];
    } catch (e) { /* lanjut dengan pesan generik, lihat catatan di atas */ }

    const pesan = [`Pindah ke paket "${paket.nama}" sekarang? Perubahan berlaku langsung tanpa pembayaran.`];
    if (fiturHilang.length) {
      pesan.push("Menu/fitur berikut akan TERKUNCI (tidak bisa diakses) setelah downgrade:");
      for (const f of fiturHilang) pesan.push(`• ${f}`);
      // Diminta Owner: tegaskan data TIDAK dihapus -- biar tidak disalah-
      // artikan sebagai "data hilang". Lihat subscription_db.update_package()
      // (hanya ganti kolom package, tidak ada DELETE apa pun terhadap data
      // tenant) -- menu/fitur cuma dikunci akses (403), data lama tetap
      // tersimpan dan akan muncul lagi kalau upgrade balik nanti.
      pesan.push("Data yang sudah ada (riwayat, dst) TIDAK akan dihapus -- hanya akses menunya yang dikunci selama paket ini aktif.");
    }
    const ok = await MugenUI.confirmModal({
      title: "Downgrade Paket",
      message: pesan,
      confirmText: "Ya, Downgrade",
      danger: fiturHilang.length > 0,
    });
    if (!ok) return;
    _bersihkanPendingKode();
    try {
      // REVISI UI/UX Premium: withButtonLoading() menggantikan withLoading()
      // -- downgrade berlaku instan tanpa gateway pembayaran eksternal,
      // beda dari mulaiCheckout() di atas yang TETAP withLoading() (transisi
      // ke checkout hosted Payment Gateway, genuinely memblokir sampai modal
      // pembayaran siap).
      await MugenUI.withButtonLoading(btn, () => MugenApi.post("/api/billing/downgrade", { package_id: paket.id }));
      // Aksi besar/konfirmasi penting (perubahan paket langganan) -- toast
      // sukses SENGAJA ditampilkan (force:true), lihat whitelist di ui.js.
      MugenUI.toast(`Paket berhasil diubah ke "${paket.nama}".`, "success", { force: true });
    } catch (e) {
      MugenUI.toast(pesanError(e), "error");
      return;
    }
    onSelesai();
  }

  // RESTYLE: daftar fitur paket berupa checklist (maks 5 terlihat, sisanya
  // bisa dibuka dengan "Lihat N fitur lainnya").
  function kartuFitur(fitur) {
    if (!fitur || !fitur.length) return MugenUI.el("div", { class: "subtitle" }, "Tidak ada fitur tercatat.");
    const MAKS = 5;
    const ul = MugenUI.el("ul", { class: "bl-centang" });
    const item = (f) => MugenUI.el("li", {}, [MugenUI.el("span", { html: MugenIcons.centang }), f.nama]);
    fitur.slice(0, MAKS).forEach((f) => ul.appendChild(item(f)));
    const wrap = MugenUI.el("div", {}, [ul]);
    if (fitur.length > MAKS) {
      const sisa = fitur.slice(MAKS);
      const tombol = MugenUI.el("button", { type: "button", class: "bl-lihat-semua" }, `Lihat ${sisa.length} fitur lainnya`);
      let terbuka = false;
      const ekstra = [];
      tombol.addEventListener("click", () => {
        terbuka = !terbuka;
        if (terbuka) {
          sisa.forEach((f) => { const li = item(f); ekstra.push(li); ul.appendChild(li); });
          tombol.textContent = "Sembunyikan";
        } else {
          ekstra.splice(0).forEach((li) => li.remove());
          tombol.textContent = `Lihat ${sisa.length} fitur lainnya`;
        }
      });
      wrap.appendChild(tombol);
    }
    return wrap;
  }

  // FITUR Landing Page & Pricing (Enterprise Exclusive): benefit "Custom
  // Feature Request" HANYA untuk paket kode "enterprise" -- murni tampilan,
  // pola SAMA PERSIS dengan frontend/js/landing.js::benefitEnterprise()
  // (versi Landing Page publik).
  function benefitEnterprise() {
    return MugenUI.el("div", { class: "bl-enterprise" }, [
      MugenUI.el("span", { class: "bl-enterprise-badge" }, "Enterprise Exclusive"),
      MugenUI.el("div", {}, [
        MugenUI.el("strong", {}, "Custom Feature Request — "),
        "ajukan pengembangan fitur khusus sesuai kebutuhan bisnis Anda. Setiap permintaan melalui proses evaluasi (tidak otomatis disetujui), dan permintaan yang disetujui diprioritaskan untuk pelanggan Enterprise.",
      ]),
    ]);
  }

  // Persentase hemat TERBESAR di antara paket berbayar (dihitung dari harga
  // nyata: 6 bulan vs 6x bulanan, tahunan vs 12x bulanan) untuk badge toggle.
  function hematMaks(packages, kunciHarga, kali) {
    let maks = 0;
    for (const pk of packages) {
      if (pk.harga > 0 && pk[kunciHarga]) {
        maks = Math.max(maks, Math.round((1 - pk[kunciHarga] / (pk.harga * kali)) * 100));
      }
    }
    return maks;
  }

  // FITUR Landing Page & Pricing (paket 6 bulan): toggle Bulanan/6 Bulan/Tahunan.
  function toggleSiklus(siklusAktif, packages, onChange) {
    const wrap = MugenUI.el("div", { class: "bl-toggle" });
    wrap.appendChild(MugenUI.el("span", { class: "bl-toggle-label" }, "Pilih Periode :"));
    const hemat6 = hematMaks(packages, "harga_6bulan", 6);
    const hematTahun = hematMaks(packages, "harga_tahunan", 12);
    [["bulanan", "Bulanan", 0], ["6bulan", "6 Bulan", hemat6], ["tahunan", "Tahunan", hematTahun]].forEach(([nilai, label, hemat]) => {
      const btn = MugenUI.el("button", { type: "button", class: "bl-toggle-btn" + (nilai === siklusAktif ? " bl-toggle-btn--aktif" : "") }, [
        label, ...(hemat > 0 ? [MugenUI.el("span", { class: "bl-hemat" }, `Hemat ${hemat}%`)] : []),
      ]);
      btn.addEventListener("click", () => { if (nilai !== siklusAktif) onChange(nilai); });
      wrap.appendChild(btn);
    });
    return wrap;
  }

  function renderPaketCard(root, sub, config, packages, onSelesai) {
    const card = MugenUI.el("div", { class: "card bl-paket-kartu" });
    root.appendChild(card);

    const current = packages.find((p) => p.kode === sub.package) || null;

    // FONDASI Multi-Tenant Phase 5 (Landing Page SaaS): `pendingKode` (paket
    // yang diklik Owner di Landing Page, sessionStorage, lihat landing.js)
    // disorot/dipilih di sini supaya pilihannya tidak hilang begitu saja
    // setelah harus Register dulu. BUGFIX: SENGAJA TIDAK dihapus di sini
    // begitu dibaca -- halaman ini ter-render DUA KALI setelah register/login
    // (pemanggilan eksplisit + event "hashchange"), kalau dihapus pada render
    // PERTAMA, render KEDUA (yang terlihat user) tidak menemukan apa pun.
    // Dibersihkan begitu Owner benar-benar menekan tombol paket (lihat
    // mulaiCheckout()/mulaiDowngrade() di atas).
    let pendingKode = null;
    try {
      pendingKode = sessionStorage.getItem("mugen_pending_package_kode");
    } catch (e) { /* abaikan (mis. private mode) */ }

    // REVISI (diminta Owner): halaman Billing SELALU terbuka di tab Tahunan
    // sebagai tampilan awal -- TIDAK mengikuti siklus dari Landing Page.
    // Owner tetap bebas pindah ke Bulanan/6 Bulan lewat toggle.
    let siklusAktif = "tahunan";
    const toggleWrap = MugenUI.el("div", { class: "bl-toggle-wadah" });
    const grid = MugenUI.el("div", { class: "bl-paket-grid" });
    card.appendChild(MugenUI.el("div", { class: "bl-paket-kepala" }, [
      MugenUI.el("span", { class: "lk-ikon", html: MugenIcons.layers }),
      MugenUI.el("div", { class: "bl-paket-judul" }, [
        MugenUI.el("h3", {}, "Pilih Paket Langganan"),
        MugenUI.el("div", { class: "subtitle" }, "Tingkatkan atau sesuaikan paket sesuai kebutuhan toko Anda."),
      ]),
      toggleWrap,
    ]));
    card.appendChild(MugenUI.el("div", { class: "subtitle bl-catatan" },
      "Upgrade langsung dibayar lewat Payment Gateway (VA/QRIS/kartu). Downgrade & Perpanjang paket yang sama TIDAK memerlukan pembayaran baru di sini kecuali memang paket berbayar."));
    card.appendChild(grid);

    function gambarUlangToggle() {
      toggleWrap.innerHTML = "";
      toggleWrap.appendChild(toggleSiklus(siklusAktif, packages, (nilai) => {
        siklusAktif = nilai;
        gambarUlangToggle();
        gambarUlangGrid();
      }));
    }

    function gambarUlangGrid() {
      grid.innerHTML = "";
      let boxDirekomendasikan = null;
      for (const paket of packages) {
        const isCurrent = paket.kode === sub.package;
        const isRekomendasi = !isCurrent && pendingKode && paket.kode === pendingKode;
        const box = MugenUI.el("div", { class: "bl-paket" + (isCurrent ? " bl-paket--aktif" : "") + (isRekomendasi ? " bl-paket--rekomendasi" : "") });
        if (isCurrent) box.appendChild(MugenUI.el("span", { class: "bl-paket-tab" }, "Paket Saat Ini"));
        if (isRekomendasi) box.appendChild(MugenUI.el("span", { class: "bl-paket-tab bl-paket-tab--pilihan" }, "Pilihan Anda"));

        // pakai6: paket ini BENAR-BENAR menampilkan harga 6 bulan sekarang --
        // hanya kalau toggle aktif "6bulan" DAN paket ini punya harga_6bulan
        // (paket Free/harga 0, atau belum diisi Super Admin, tetap
        // menampilkan harga bulanan apa adanya).
        const pakai6 = siklusAktif === "6bulan" && paket.harga > 0 && paket.harga_6bulan;
        // pakai6/pakaiTahunan SALING EKSKLUSIF (siklusAktif hanya satu nilai).
        const pakaiTahunan = siklusAktif === "tahunan" && paket.harga > 0 && paket.harga_tahunan;
        const hargaTampil = pakai6 ? paket.harga_6bulan : pakaiTahunan ? paket.harga_tahunan : paket.harga;
        const hematRupiah = pakai6 ? (paket.harga * 6 - paket.harga_6bulan) : 0;
        // "Setara Rp X/bulan" -- dihitung langsung dari harga_tahunan/12,
        // ANGKA YANG SAMA PERSIS dikirim ke checkout (routers/billing.py),
        // tidak ada penyimpangan antara tampilan & harga yang dibayar.
        const efektifBulananTahunan = pakaiTahunan ? Math.round(paket.harga_tahunan / 12) : 0;
        const satuan = pakai6 ? "/ 6 bulan" : pakaiTahunan ? "/ tahun" : (paket.durasi_hari === 30 ? "/ bulan" : `/ ${paket.durasi_hari} hari`);

        box.appendChild(MugenUI.el("div", { class: "bl-paket-kepala-kartu" }, [
          MugenUI.el("h4", {}, paket.nama),
          ...(paket.deskripsi ? [MugenUI.el("div", { class: "bl-paket-desk" }, paket.deskripsi)] : []),
        ]));
        const badan = MugenUI.el("div", { class: "bl-paket-badan" });
        box.appendChild(badan);
        badan.appendChild(MugenUI.el("div", { class: "bl-harga" }, [
          MugenUI.el("span", { class: "bl-harga-angka" }, MugenUI.formatRupiah(hargaTampil)),
          MugenUI.el("span", { class: "bl-harga-satuan" }, satuan),
        ]));
        // Badge: "⭐ Paling Hemat" KHUSUS mode Tahunan, mode 6 Bulan
        // "Paling Hemat" (seperti sebelumnya).
        if (pakaiTahunan) {
          badan.appendChild(MugenUI.el("div", { class: "bl-hemat-info" }, [
            MugenUI.el("span", { class: "bl-pil bl-pil--hijau" }, "⭐ Paling Hemat"),
            `Setara ${MugenUI.formatRupiah(efektifBulananTahunan)}/bulan`,
          ]));
        } else if (pakai6 && hematRupiah > 0) {
          badan.appendChild(MugenUI.el("div", { class: "bl-hemat-info" }, [
            MugenUI.el("span", { class: "bl-pil bl-pil--hijau" }, "Paling Hemat"),
            `Hemat ${MugenUI.formatRupiah(hematRupiah)} dibanding bulanan`,
          ]));
        }
        badan.appendChild(MugenUI.el("div", { class: "bl-garis" }));
        if (paket.kode === "enterprise") badan.appendChild(benefitEnterprise());
        badan.appendChild(kartuFitur(paket.fitur));

        let btn;
        if (isCurrent) {
          if (paket.harga > 0) {
            btn = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan bl-btn" }, [
              MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.refreshCcw }), "Perpanjang"]);
            btn.addEventListener("click", () => mulaiCheckout(paket.id, siklusAktif, config, onSelesai, btn));
          }
        } else if (current && paket.urutan > current.urutan) {
          btn = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan bl-btn" }, [
            MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.panahNaik }), "Upgrade"]);
          btn.addEventListener("click", () => mulaiCheckout(paket.id, siklusAktif, config, onSelesai, btn));
        } else if (current && paket.urutan < current.urutan) {
          btn = MugenUI.el("button", { type: "button", class: "br-btn-garis bl-btn" }, "Downgrade");
          btn.addEventListener("click", () => mulaiDowngrade(btn, paket, onSelesai));
        } else {
          btn = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan bl-btn" }, "Pilih Paket");
          btn.addEventListener("click", () => mulaiCheckout(paket.id, siklusAktif, config, onSelesai, btn));
        }
        if (btn) box.appendChild(MugenUI.el("div", { class: "bl-paket-aksi" }, btn));
        grid.appendChild(box);
        if (isRekomendasi) boxDirekomendasikan = box;
      }
      if (boxDirekomendasikan) {
        boxDirekomendasikan.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }

    gambarUlangToggle();
    gambarUlangGrid();
  }

  // PERMINTAAN OWNER (menu tanpa jeda loading): halaman ini SENGAJA TIDAK
  // diikutkan ke pola cache halamanKotor (lihat produk.js/input_data.js,
  // dst) -- status subscription (`sub`) & pembayaran Lifetime pending
  // (`lifetimePending`) berubah lewat WEBHOOK payment gateway (lihat
  // snap_webhook.py::_cascade_lifetime_license()/_auto_suspend_jika_
  // lewat()), bukan dari aksi akun yang sedang login ini secara langsung
  // -- hook dirty-marking generik di api.js tidak bisa diandalkan di sini,
  // dan menampilkan status pembayaran/akses yang basi berisiko salah
  // mengarahkan Owner (mis. terlihat "akses dibatasi" padahal pembayaran
  // sudah dikonfirmasi, atau sebaliknya). Fetch ulang setiap dibuka tetap
  // jalan seperti biasa.
  async function render(root) {
    root.innerHTML = "";
    root.appendChild(MugenUI.el("div", { class: "lk-halaman-kepala" }, [
      MugenUI.el("span", { class: "lk-halaman-ikon", html: MugenIcons.billing }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Billing"),
        MugenUI.el("div", { class: "subtitle" }, "Kelola langganan paket Rivoir untuk toko Anda."),
      ]),
    ]));

    // REVISI UI/UX Premium: skeleton menggantikan teks "Memuat data billing…".
    const loadingCard = MugenUI.skeleton("card", { lines: 3 });
    root.appendChild(loadingCard);

    // Perbaikan Billing/Subscription (requirement Owner poin 11, dikonfirmasi
    // via klarifikasi): riwayat pembayaran/invoice DISEMBUNYIKAN TOTAL dari
    // halaman Billing tenant -- Owner hanya melihat status paket/periode &
    // tombol bayar. /api/billing/invoices (list) TIDAK dihapus/dibatasi di
    // backend (tetap dipakai monitoring Super Admin) -- halaman ini murni
    // berhenti memanggilnya. Status "Periode Aktif Berakhir" sekarang dibaca
    // langsung dari sub.periode_selesai (tenant_subscriptions), TIDAK LAGI
    // scan invoices (lihat subscription_db.py::set_periode()).
    let sub, config, packages, lifetimePending;
    try {
      [sub, config, packages, lifetimePending] = await Promise.all([
        MugenApi.get("/api/subscription/me"),
        MugenApi.get("/api/billing/config"),
        MugenApi.get("/api/billing/packages"),
        MugenApi.get("/api/billing/lifetime-pending"),
      ]);
    } catch (e) {
      loadingCard.innerHTML = "";
      loadingCard.appendChild(MugenUI.errorState(pesanError(e)));
      return;
    }
    loadingCard.remove();

    renderStatusCard(root, sub, packages, config);
    renderLifetimePendingCard(root, lifetimePending);
    renderPaketCard(root, sub, config, packages, () => render(root));
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageBilling begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageBilling = PageBilling;
