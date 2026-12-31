// pages/produk.js — ditulis di Tahap 10, dihubungkan ke router/nav di Tahap 11.
// Khusus Owner (admin), sama seperti backend routers/produk.py: data produk
// adalah persediaan barang dagang milik TOKO, bukan milik barber manapun.
//
// Tiga bagian di halaman ini:
// 1. Form Tambah/Ubah Produk + daftar produk (nama, sisa stok, aksi).
// 2. Form Restock / Jual untuk satu produk yang dipilih dari daftar.
// 3. Riwayat Mutasi (restock & jual) dengan filter, serta aksi Koreksi/Hapus
//    (mengikuti pesan error dari backend kalau saldo stok akan jadi negatif).

const PageProduk = (() => {
  // PERMINTAAN OWNER: pola SAMA seperti dashboard_owner.js/rekap.js --
  // simpan hasil fetch TERAKHIR (Daftar Produk & Riwayat Mutasi, key
  // dibedakan lewat `bagian` di bawah) di LUAR render() (modul-level)
  // supaya bertahan lintas navigasi menu. Kalau Produk dibuka lagi TANPA
  // ada simpan/edit/hapus apa pun sejak terakhir kali BAGIAN itu berhasil
  // dimuat (lihat state.js::halamanPerluRefresh("produk")) DAN filter
  // (url) yang aktif sama persis, tampilkan ulang data ini TANPA fetch/skeleton.
  let _cacheTerakhir = {}; // { [bagian]: { userId, url, data } }

  function _ambilDariCache(bagian, userId, url) {
    const c = _cacheTerakhir[bagian];
    if (!c || c.userId !== userId || c.url !== url) return null;
    return c.data;
  }

  function _simpanKeCache(bagian, userId, url, data) {
    _cacheTerakhir[bagian] = { userId, url, data };
  }

  // "2026-12-26" -> "26 Des 2026" (restyle Riwayat Mutasi)
  function tanggalMutasiPendek(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-");
    const bln = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    return `${d} ${bln[Number(m) - 1]} ${y}`;
  }

  function todayIso() {
    // BUGFIX (audit): lihat catatan lengkap di MugenUI.isoHariIniWib().
    return MugenUI.isoHariIniWib();
  }

  // PERMINTAAN OWNER: Tambah/Ubah Produk & Restock/Jual/Tester sama seperti
  // Simpan Transaksi di input_data.js -- jangan tunggu server, supaya tidak
  // "loading" tiap simpan. Jaring pengaman localStorage per-user (satu
  // antrian untuk KEDUA jenis aksi, dibedakan lewat `jenis` tiap entry --
  // lihat kirimProdukPending() di bawah). Koreksi Mutasi & Hapus/Nonaktifkan
  // TIDAK diubah (jarang dipakai, lewat prompt()/confirm() terpisah).
  function kunciPendingProduk(userId) {
    return `mugen_pending_produk_user_${userId}`;
  }
  function bacaPendingProduk(userId) {
    try {
      return JSON.parse(localStorage.getItem(kunciPendingProduk(userId)) || "[]");
    } catch (e) {
      return [];
    }
  }
  function tulisPendingProduk(userId, daftar) {
    try {
      localStorage.setItem(kunciPendingProduk(userId), JSON.stringify(daftar));
    } catch (e) {
      // localStorage penuh/diblokir -- biarkan, jaring pengamannya saja yang tidak aktif.
    }
  }

  // Cetak PDF: PDF ditampilkan dulu lewat MugenPdfPreview (Zoom/Nomor
  // Halaman/Download PDF/Print), TIDAK langsung mengunduh -- pola yang
  // sama dipakai rekap.js (duplikasi kecil per-modul, konsisten dengan
  // gaya codebase). `computeOptions` dipanggil ULANG tiap klik supaya
  // filter yang aktif SAAT diklik yang dipakai.
  function tombolCetakPdf(computeOptions, { iconOnly = false, ikonTeks = false } = {}) {
    // Feature Gating "export_pdf": lihat catatan sama di pages/rekap.js.
    if (typeof MugenFeature !== "undefined" && !MugenFeature.has("export_pdf")) {
      return MugenFeature.upgradeBlock("Export PDF");
    }
    // PERMINTAAN Owner ("tombol Cetak PDF ganti ikon juga", konsisten
    // dengan Rekap): ikon print polos (.aksi-btn/MugenIcons.print)
    // alih-alih tombol teks.
    const btn = ikonTeks
      ? MugenUI.el("button", { type: "button", class: "pr-cetak" }, [MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.print }), "Cetak PDF"])
      : iconOnly
        ? MugenUI.el("button", { type: "button", class: "aksi-btn", title: "Cetak PDF", "aria-label": "Cetak PDF", html: MugenIcons.print })
        : MugenUI.el("button", {}, "Cetak PDF");
    btn.addEventListener("click", () => {
      const { generate, filename } = computeOptions();
      MugenPdfPreview.open({ generate, filename });
    });
    return btn;
  }

  async function render(root) {
    const today = new Date();
    const user = MugenState.getUser();
    root.innerHTML = "";
    const judulProduk = MugenUI.pageTitle("Produk", MugenIcons.produk);
    root.appendChild(judulProduk);
    // FITUR Koreksi Stok Rahasia (PERMINTAAN Owner): klik ikon judul
    // halaman ini -- HANYA kalau role Owner murni ('admin', BUKAN 'staff'
    // walau punya izin_produk_mutasi) -- membuka modal koreksi stok yang
    // TIDAK tercatat di Riwayat Mutasi (lihat bukaModalKoreksiStokRahasia()
    // di bawah + backend routers/produk.py::atur_stok_rahasia(), require_admin).
    // Pola SAMA PERSIS seperti ikon judul "Rekap" (pages/rekap.js, pemicu
    // modal Tambah Transaksi) -- class "page-title-icon--clickable" WAJIB
    // ditambahkan supaya router.js::_sinkronTopbar() ikut mengaitkan klik
    // pada SALINAN ikon di bar judul sticky (ikon ASLI di <h1> ini sendiri
    // disembunyikan CSS begitu discroll, lihat catatan di router.js).
    // Untuk Admin/staff, blok ini dilewati seluruhnya -- ikon tetap polos/
    // dekoratif, tidak ada jejak bahwa fitur ini ada sama sekali.
    if (user.role === "admin") {
      const ikonJudulProduk = judulProduk.querySelector(".page-title-icon");
      if (ikonJudulProduk) {
        ikonJudulProduk.classList.add("page-title-icon--clickable");
        ikonJudulProduk.setAttribute("title", "Koreksi Stok");
        ikonJudulProduk.setAttribute("role", "button");
        ikonJudulProduk.setAttribute("tabindex", "0");
        ikonJudulProduk.addEventListener("click", () => bukaModalKoreksiStokRahasia());
        ikonJudulProduk.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bukaModalKoreksiStokRahasia(); }
        });
      }
    }

    // AUDIT Hak Akses Menu (permintaan Owner): "Tidak Ada Akses" -- HANYA
    // pesan kosong, tanpa form/data apa pun.
    const levelProduk = await MugenMenuAccess.get("produk");
    if (levelProduk === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    // REVISI Hak Akses (sub-item terpisah, lihat permissions.py::
    // PERMISSION_TREE): Tambah/Kelola Produk (izin_produk_kelola) dan
    // Restock/Jual/Tester (izin_produk_mutasi) SEKARANG dua saklar
    // terpisah, BUKAN lagi satu level kasar.
    const bolehKelolaProduk = await MugenMenuAccess.has("izin_produk_kelola");
    const bolehMutasi = await MugenMenuAccess.has("izin_produk_mutasi");
    const bolehHapusProduk = await MugenMenuAccess.has("izin_produk_hapus");

    let produkList = [];

    const produkPendingBanner = MugenUI.el("div", { style: "display:none;" });
    const produkListCard = MugenUI.el("div", { class: "card pr-kartu" });
    const riwayatCard = MugenUI.el("div", { class: "card pr-kartu" });
    const UKURAN_HALAMAN_PRODUK = 10;
    // Kepala kartu bergaya baru (ikon + judul + subjudul + aksi opsional di kanan).
    const kepalaPr = (judul, sub, aksiEl) => MugenUI.el("div", { class: "pr-kepala" }, [
      MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.produk }),
      MugenUI.el("div", { class: "pr-kepala-teks" }, [MugenUI.el("h2", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
      ...(aksiEl ? [aksiEl] : []),
    ]);
    // Footer "Menampilkan X – Y dari N <satuan>" + tombol halaman.
    const footerPr = (total, mulai, jumlahBaris, satuan, halaman, jumlahHalaman, onUbah) => {
      const f = MugenUI.el("div", { class: "bk-footer" }, [
        MugenUI.el("span", { class: "bk-footer-teks" }, `Menampilkan ${mulai + 1} – ${mulai + jumlahBaris} dari ${total} ${satuan}`),
      ]);
      if (jumlahHalaman > 1) f.appendChild(MugenUI.buatPaginasi({ halaman, jumlah: jumlahHalaman, onUbah }));
      return f;
    };
    const ikonProduk = () => MugenUI.el("span", { class: "pr-ikon-chip", html: MugenIcons.produk });
    // Hak Akses: Tambah Produk (izin_produk_kelola) & aksi Mutasi (izin_
    // produk_mutasi) masing-masing punya saklar sendiri; daftar produk &
    // riwayat tetap tampil. PERMINTAAN Owner ("aksi per-baris jadi menu
    // titik tiga, langsung modal di tengah layar -- jangan perlu scroll",
    // lanjut "form Tambah Produk jadi tombol juga, taruh dekat Daftar
    // Produk"): Tambah/Ubah Produk & Restock/Jual/Tester SEKARANG semua
    // modal (bukaModalTambahProduk()/bukaModalUbahProduk()/bukaModalMutasi()
    // di bawah) -- TIDAK ADA LAGI form besar yang selalu terbuka di atas
    // halaman, tombolnya nempel di header card "Daftar Produk".
    if (bolehKelolaProduk) root.appendChild(produkPendingBanner);

    // PERMINTAAN Owner: "Daftar Produk" & "Riwayat Mutasi" sekarang tab
    // terpisah (SEBELUMNYA dua kartu bertumpuk di satu halaman) -- pola
    // SAMA seperti MugenUI.tabs() di pages/booking.js. Data KEDUANYA tetap
    // dimuat seperti biasa (tidak ada perubahan di loadProdukList()/
    // loadRiwayat() di bawah) -- tab hanya mengatur tampil/sembunyi kartu
    // mana yang terlihat, supaya risiko perubahan tetap kecil.
    const produkTabsCtl = MugenUI.tabs(
      [{ key: "produk", label: "Daftar Produk" }, { key: "riwayat", label: "Riwayat Mutasi" }],
      {
        onChange: (key) => {
          produkListCard.style.display = key === "produk" ? "" : "none";
          riwayatCard.style.display = key === "riwayat" ? "" : "none";
        },
      },
    );
    root.appendChild(produkTabsCtl.bar);
    root.appendChild(produkListCard);
    root.appendChild(riwayatCard);
    riwayatCard.style.display = "none"; // tab aktif awal = "Daftar Produk"

    // PERMINTAAN OWNER: lihat catatan lengkap pola ini di
    // input_data.js::pendingList (Simpan Transaksi) -- di sini satu
    // antrian dipakai untuk DUA jenis aksi (produk & mutasi), dibedakan
    // lewat `entry.jenis`.
    let produkPendingList = (bolehKelolaProduk || bolehMutasi) ? bacaPendingProduk(user.id) : [];

    function renderProdukPendingBanner() {
      produkPendingBanner.innerHTML = "";
      if (produkPendingList.length === 0) {
        produkPendingBanner.style.display = "none";
        return;
      }
      produkPendingBanner.style.display = "";
      const box = MugenUI.el("div", { class: "card", style: "border:1px solid var(--danger);" });
      box.appendChild(MugenUI.el("div", { style: "font-weight:600;margin-bottom:6px;" },
        `${produkPendingList.length} perubahan produk belum terkonfirmasi tersimpan di server.`));
      box.appendChild(MugenUI.el("div", { style: "margin-bottom:8px;color:var(--text-muted);" },
        'Cek dulu di "Daftar Produk"/"Riwayat Mutasi" di bawah -- kalau sudah muncul di sana, klik "Sudah Ada, Buang" (jangan Kirim Ulang supaya tidak dobel).'));
      for (const entry of produkPendingList) {
        const row = MugenUI.el("div", { class: "row", style: "align-items:center;margin-bottom:4px;flex-wrap:wrap;gap:8px;" });
        row.appendChild(MugenUI.el("div", { style: "flex:1;" }, entry.label));
        const btnKirim = MugenUI.el("button", {}, "Kirim Ulang");
        btnKirim.addEventListener("click", () => kirimProdukPending(entry, btnKirim));
        const btnBuang = MugenUI.el("button", { class: "btn-danger" }, "Sudah Ada, Buang");
        btnBuang.addEventListener("click", () => {
          produkPendingList = produkPendingList.filter((e) => e.tempId !== entry.tempId);
          tulisPendingProduk(user.id, produkPendingList);
          renderProdukPendingBanner();
        });
        row.appendChild(btnKirim);
        row.appendChild(btnBuang);
        box.appendChild(row);
      }
      produkPendingBanner.appendChild(box);
    }

    function kirimProdukPending(entry, btnEl) {
      const kirim = () => {
        if (entry.jenis === "produk") {
          return entry.editId
            ? MugenApi.put(`/api/produk/${entry.editId}`, entry.body)
            : MugenApi.post("/api/produk", entry.body);
        }
        return MugenApi.post(`/api/produk/${entry.produkId}/${entry.tipe}`, entry.body);
      };
      (btnEl ? MugenUI.withButtonLoading(btnEl, kirim) : kirim())
        .then(() => {
          produkPendingList = produkPendingList.filter((e) => e.tempId !== entry.tempId);
          tulisPendingProduk(user.id, produkPendingList);
          renderProdukPendingBanner();
          loadProdukList({ senyap: true }).then(() => {
            if (entry.jenis === "produk") isiOpsiProdukFilter();
          });
          if (entry.jenis === "mutasi") loadRiwayat({ senyap: true });
          // Data Produk TIDAK PERNAH dibaca Rekap (tab Transaksi maupun
          // Bulanan) sama sekali -- api.js tetap menandai "rekap"/
          // "rekap_transaksi" kotor untuk SETIAP mutasi (blanket default),
          // jadi bersihkan lagi di sini supaya Rekap tidak reload penuh
          // tanpa alasan nanti saat dibuka (lihat bugfix sama untuk
          // Pengeluaran di rekap.js).
          MugenState.tandaiHalamanBersih("rekap");
          MugenState.tandaiHalamanBersih("rekap_transaksi");
        })
        .catch((e) => {
          renderProdukPendingBanner();
          MugenUI.toast(`${entry.label} gagal terkirim: ${e.detail && e.detail.detail ? e.detail.detail : e.message}`, "error", { force: true });
        });
    }

    // ---------------------------------------------------------------
    // 1. TAMBAH PRODUK -- PERMINTAAN Owner: tombol "+ Tambah Produk" di
    //    header card Daftar Produk, klik langsung buka modal (konsisten
    //    dengan bukaModalUbahProduk()/bukaModalMutasi() di bawah -- TIDAK
    //    ADA LAGI form besar yang selalu terbuka di atas halaman).
    // ---------------------------------------------------------------
    // RESTYLE modal Tambah/Ubah Produk (PERMINTAAN Owner, tampilan saja): kepala
    // ikon + judul + subjudul, label bertanda *, kolom harga berikon label,
    // tombol Batal + Simpan Produk.
    function badanFormProduk({ judul, sub, inpNama, inpModal, inpJual, err, btnSimpan, tutup }) {
      const lbl = (t) => MugenUI.el("label", { class: "bm-label" }, [t, MugenUI.el("span", { class: "bm-wajib" }, " *")]);
      const btnBatal = MugenUI.el("button", { type: "button", class: "pr-btn-batal" }, "Batal");
      btnBatal.addEventListener("click", () => tutup());
      return [
        MugenUI.el("div", { class: "pr-modal-kepala" }, [
          MugenUI.el("span", { class: "bm-head-ikon", html: MugenIcons.produk }),
          MugenUI.el("div", {}, [MugenUI.el("h3", {}, judul), MugenUI.el("div", { class: "subtitle" }, sub)]),
        ]),
        MugenUI.el("div", { class: "pr-sekat" }),
        lbl("Nama Produk"), inpNama,
        lbl("Harga Modal (Rp)"), MugenUI.selectIcon(MugenIcons.tag, inpModal),
        lbl("Harga Jual (Rp)"), MugenUI.selectIcon(MugenIcons.tag, inpJual),
        err,
        MugenUI.el("div", { class: "pr-sekat" }),
        MugenUI.el("div", { class: "pr-modal-aksi" }, [btnBatal, btnSimpan]),
      ];
    }
    const tombolSimpanProduk = (teks) => MugenUI.el("button", { class: "btn-primary pr-btn-simpan", type: "button" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), teks,
    ]);

    function bukaModalTambahProduk() {
      const inpNama = MugenUI.el("input", { type: "text", placeholder: "Contoh: Pomade Matte" });
      const inpModal = MugenUI.el("input", { type: "number", min: "0", placeholder: "0" });
      const inpJual = MugenUI.el("input", { type: "number", min: "0", placeholder: "0" });
      const err = MugenUI.el("div", { class: "login-error" });
      const btnSimpan = tombolSimpanProduk("Simpan Produk");
      let modal;
      const modalBody = badanFormProduk({
        judul: "Tambah Produk", sub: "Tambahkan produk baru ke daftar produk.",
        inpNama, inpModal, inpJual, err, btnSimpan, tutup: () => modal.close(),
      });
      modal = MugenUI.infoModal({ body: modalBody });

      btnSimpan.addEventListener("click", () => {
        err.textContent = "";
        const nama = inpNama.value.trim();
        // PERMINTAAN Owner ("nilai kosong tidak otomatis dianggap 0"):
        // bacaAngkaWajib() -> null kalau field dikosongkan, DITOLAK di
        // bawah -- bukan diam-diam tersimpan sebagai 0.
        const hargaModal = MugenUI.bacaAngkaWajib(inpModal);
        const hargaJual = MugenUI.bacaAngkaWajib(inpJual);
        if (!nama) {
          err.textContent = "Nama produk tidak boleh kosong.";
          return;
        }
        if (hargaModal === null || hargaJual === null) {
          err.textContent = "Harga Modal/Harga Jual wajib diisi.";
          return;
        }
        if (hargaModal < 0 || hargaJual < 0) {
          err.textContent = "Harga Modal/Harga Jual tidak valid.";
          return;
        }
        // PERMINTAAN OWNER: jangan tunggu server -- langsung tampil sukses,
        // kirim diam-diam di belakang (jaring pengaman localStorage di atas).
        const entry = {
          tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          jenis: "produk",
          editId: null,
          body: { nama, harga_modal: hargaModal, harga_jual: hargaJual },
          label: `Tambah Produk -- ${nama}`,
        };
        produkPendingList = [...produkPendingList, entry];
        tulisPendingProduk(user.id, produkPendingList);
        MugenUI.toast("Produk ditambahkan.", "success");
        modal.close();
        kirimProdukPending(entry);
      });
    }

    // ---------------------------------------------------------------
    // 2. DAFTAR PRODUK
    // ---------------------------------------------------------------
    let btnTambahProduk = null;
    if (bolehKelolaProduk) {
      btnTambahProduk = MugenUI.el("button", {
        type: "button", class: "btn-primary oh-btn pr-tambah",
      }, [
        MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.plus }),
        "Tambah Produk",
      ]);
      btnTambahProduk.addEventListener("click", () => bukaModalTambahProduk());
    }
    produkListCard.appendChild(kepalaPr("Daftar Produk", "Kelola data produk, harga, dan stok persediaan.", btnTambahProduk));
    produkListCard.appendChild(MugenUI.el("div", { class: "pr-sekat" }));

    // PERMINTAAN Owner ("pencarian untuk produk, tampilannya pakai ikon"):
    // cari NAMA produk, client-side saja (daftar produk sudah penuh di
    // memori lewat produkList, tidak perlu round-trip API baru) -- ikon
    // kaca pembesar lewat MugenUI.selectIcon() (fungsinya generik, bukan
    // cuma untuk <select>, lihat catatan di style.css::.select-icon-wrap).
    let produkSearchQuery = "";
    let halamanProduk = 1;
    const inputCariProduk = MugenUI.el("input", { type: "text", placeholder: "Cari nama produk..." });
    produkListCard.appendChild(MugenUI.el("div", { class: "pr-cari" },
      [MugenUI.selectIcon(MugenIcons.search, inputCariProduk)]));
    inputCariProduk.addEventListener("input", () => {
      produkSearchQuery = inputCariProduk.value;
      halamanProduk = 1;
      renderTabelProduk();
    });

    const produkListBody = MugenUI.el("div");
    produkListCard.appendChild(produkListBody);
    const produkTableBox = MugenUI.el("div");

    function kolomProduk() {
      return [
        {
          key: "nama", label: "Nama Produk",
          format: (v) => MugenUI.el("span", { class: "pr-nama" }, [ikonProduk(), MugenUI.el("span", { class: "bk-tebal" }, v)]),
        },
        { key: "harga_modal", label: "Harga Modal", format: (v) => MugenUI.el("span", { class: "bk-tebal" }, MugenUI.formatRupiah(v)) },
        { key: "harga_jual", label: "Harga Jual", format: (v) => MugenUI.el("span", { class: "bk-tebal" }, MugenUI.formatRupiah(v)) },
        {
          // Pil stok: 0 merah, 1-5 kuning, >5 hijau (tampilan saja).
          key: "stok", label: "Stok",
          format: (v) => {
            const n = Number(v);
            const kelas = n <= 0 ? "bk-pil--merah" : n <= 5 ? "bk-pil--kuning" : "bk-pil--hijau";
            return MugenUI.el("span", { class: "bk-pil pr-pil-stok " + kelas }, `${v} pcs`);
          },
        },
        {
          // PERMINTAAN Owner ("daftar produk banyak, aksi jadi titik
          // tiga saja -- klik langsung modal di tengah, tidak perlu
          // scroll"): Restock/Jual/Tester/Ubah/Nonaktifkan sekarang
          // SATU tombol menu "⋮" per baris (MugenUI.bukaMenuAksi(),
          // helper generik di ui.js -- dipakai juga booking.js), ganti
          // 5 tombol sejajar. Hak akses per aksi (izin_produk_mutasi/
          // kelola/hapus) TETAP sama seperti sebelumnya -- cuma
          // menentukan item mana yang masuk daftar menu.
          key: "aksi", label: "Aksi", format: (_, p) => {
            const items = [];
            if (bolehMutasi) {
              items.push({ label: "Restock", onClick: () => bukaModalMutasi(p, "restock") });
              items.push({ label: "Jual", onClick: () => bukaModalMutasi(p, "jual") });
              items.push({ label: "Tester", onClick: () => bukaModalMutasi(p, "tester") });
            }
            if (bolehKelolaProduk) {
              items.push({ label: "Ubah", onClick: () => bukaModalUbahProduk(p) });
            }
            if (bolehHapusProduk) {
              items.push({ label: "Nonaktifkan", danger: true, onClick: () => nonaktifkanProduk(p) });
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
        },
      ];
    }

    function renderTabelProduk() {
      produkTableBox.innerHTML = "";
      const q = produkSearchQuery.trim().toLowerCase();
      const rows = q ? produkList.filter((p) => p.nama.toLowerCase().includes(q)) : produkList;
      const jumlahHalaman = Math.max(1, Math.ceil(rows.length / UKURAN_HALAMAN_PRODUK));
      halamanProduk = Math.min(Math.max(1, halamanProduk), jumlahHalaman);
      const mulai = (halamanProduk - 1) * UKURAN_HALAMAN_PRODUK;
      const rowsHalaman = rows.slice(mulai, mulai + UKURAN_HALAMAN_PRODUK);
      const tabel = MugenUI.buildTable(kolomProduk(), rowsHalaman, {
        emptyText: q ? "Tidak ada produk yang cocok." : "Belum ada produk.",
      });
      tabel.classList.add("bk-tabel");
      produkTableBox.appendChild(tabel);
      if (rows.length) {
        produkTableBox.appendChild(footerPr(rows.length, mulai, rowsHalaman.length, "produk", halamanProduk, jumlahHalaman,
          (h) => { halamanProduk = h; renderTabelProduk(); }));
      }
    }

    function renderDenganDataProduk(data) {
      produkList = Array.isArray(data) ? data : [];
      produkListBody.innerHTML = "";
      if (data.__offline) produkListBody.appendChild(MugenUI.offlineBanner(data.__cachedAt));
      produkListBody.appendChild(produkTableBox);
      renderTabelProduk();
    }

    async function loadProdukList(opts = {}) {
      const url = "/api/produk?hanya_aktif=true";

      // PERMINTAAN OWNER: pola SAMA seperti Dashboard/Rekap -- begitu menu
      // Produk dibuka lagi (pindah menu lalu balik) TANPA ada simpan/edit/
      // hapus apa pun sejak terakhir kali Daftar Produk berhasil dimuat,
      // tampilkan ulang hasil fetch terakhir PERSIS seperti itu -- instan,
      // tanpa skeleton/fetch sama sekali. Hanya dicek untuk pemuatan AWAL
      // (opts.bisaDariCache, dipanggil SEKALI di akhir render() di bawah)
      // -- refresh setelah simpan/hapus (call site lain di file ini, TANPA
      // opts) SELALU fetch ulang.
      if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("produk")) {
        const cached = _ambilDariCache("daftar", MugenState.getUser().id, url);
        if (cached) {
          renderDenganDataProduk(cached);
          return;
        }
      }

      // BUGFIX (posisi scroll berpindah ke atas setelah Simpan/Hapus/Edit):
      // refreshInto() (lihat ui.js) menggantikan pola innerHTML=""+skeleton
      // manual di atas -- pola lama mengosongkan produkListBody SEBELUM
      // fetch selesai, membuat tinggi kontainer menyusut drastis sesaat
      // (skeleton jauh lebih pendek dari tabel asli) sehingga browser
      // meng-klem scrollTop turun: begitu data asli kembali, posisi scroll
      // TIDAK ikut pulih. refreshInto() menunda pengosongan DOM sampai data
      // baru benar-benar siap, jadi tinggi kontainer tidak pernah menyusut
      // di tengah proses.
      await MugenUI.refreshInto(produkListBody, async () => {
        try {
          const data = await MugenApi.get(url, { useCache: true });
          if (!data.__offline) {
            _simpanKeCache("daftar", MugenState.getUser().id, url, data);
            MugenState.tandaiHalamanBersih("produk");
          }
          produkList = Array.isArray(data) ? data : [];
          renderTabelProduk();
          const wrap = MugenUI.el("div");
          if (data.__offline) wrap.appendChild(MugenUI.offlineBanner(data.__cachedAt));
          wrap.appendChild(produkTableBox);
          return wrap;
        } catch (e) {
          return MugenUI.errorState(e.message);
        }
      }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 5, rows: 4 } });
    }

    // ---------------------------------------------------------------
    // 3. MENU AKSI "⋮" + MODAL Restock/Jual/Tester/Ubah (per produk,
    //    dipicu dari Daftar Produk di atas) -- PERMINTAAN Owner: semua
    //    langsung modal di tengah layar, TIDAK PERNAH scroll ke bagian
    //    lain halaman.
    // ---------------------------------------------------------------
    const MUTASI_TIPE_LABEL = { restock: "Restock", jual: "Jual", tester: "Tester" };

    function bukaModalMutasi(produk, tipe) {
      // PERMINTAAN Owner (tutup celah kasir backdating mutasi Jual ke bulan
      // lalu supaya lolos dari filter default "Riwayat Mutasi" -- lihat
      // batas yang SAMA PERSIS di backend: _validasi_tanggal_mutasi_produk()
      // di database.py): picker tanggal dibatasi maks 2 hari ke belakang,
      // ini cuma UX (pencegahan beneran ada di backend).
      const ini = todayIso();
      const batasMundur = MugenUI.tambahHariWib(ini, -2);
      const inpTanggal = MugenUI.el("input", { type: "date", value: ini, min: batasMundur, max: ini });
      const inpJumlah = MugenUI.el("input", { type: "number", min: "1", value: "1" });
      const inpCatatan = MugenUI.el("input", { type: "text", placeholder: "Opsional" });
      const err = MugenUI.el("div", { class: "login-error" });
      const btnSimpan = MugenUI.el("button", { class: "btn-primary" }, "Simpan");

      const modal = MugenUI.infoModal({
        title: `${MUTASI_TIPE_LABEL[tipe]} — ${produk.nama} (stok saat ini: ${produk.stok})`,
        body: [
          MugenUI.el("label", {}, "Tanggal"), inpTanggal,
          MugenUI.el("label", {}, "Jumlah"), inpJumlah,
          MugenUI.el("label", {}, "Catatan"), inpCatatan,
          err,
          MugenUI.el("div", { style: "margin-top:12px;" }, btnSimpan),
        ],
      });

      btnSimpan.addEventListener("click", () => {
        err.textContent = "";
        const jumlah = Number(inpJumlah.value);
        if (!jumlah || jumlah <= 0) {
          err.textContent = "Jumlah harus lebih dari 0.";
          return;
        }
        const body = { tanggal: inpTanggal.value, jumlah, catatan: inpCatatan.value || null };
        // PERMINTAAN OWNER: jangan tunggu server -- langsung tampil sukses,
        // kirim diam-diam di belakang (jaring pengaman localStorage di atas).
        const entry = {
          tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          jenis: "mutasi",
          produkId: produk.id,
          tipe,
          body,
          label: `${MUTASI_TIPE_LABEL[tipe]} -- ${produk.nama} x${jumlah}`,
        };
        produkPendingList = [...produkPendingList, entry];
        tulisPendingProduk(user.id, produkPendingList);
        MugenUI.toast(`${MUTASI_TIPE_LABEL[tipe]} disimpan.`, "success");
        modal.close();
        kirimProdukPending(entry);
      });
    }

    function bukaModalUbahProduk(produk) {
      const inpNama = MugenUI.el("input", { type: "text", value: produk.nama });
      const inpModal = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: MugenUI.nilaiTampilAngka(produk.harga_modal) });
      const inpJual = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: MugenUI.nilaiTampilAngka(produk.harga_jual) });
      const err = MugenUI.el("div", { class: "login-error" });
      const btnSimpan = tombolSimpanProduk("Simpan Perubahan");
      let modal;
      const modalBody = badanFormProduk({
        judul: "Ubah Produk", sub: produk.nama,
        inpNama, inpModal, inpJual, err, btnSimpan, tutup: () => modal.close(),
      });
      modal = MugenUI.infoModal({ body: modalBody });

      btnSimpan.addEventListener("click", () => {
        err.textContent = "";
        const nama = inpNama.value.trim();
        const hargaModal = MugenUI.bacaAngkaWajib(inpModal);
        const hargaJual = MugenUI.bacaAngkaWajib(inpJual);
        if (!nama) {
          err.textContent = "Nama produk tidak boleh kosong.";
          return;
        }
        if (hargaModal === null || hargaJual === null) {
          err.textContent = "Harga Modal/Harga Jual wajib diisi.";
          return;
        }
        if (hargaModal < 0 || hargaJual < 0) {
          err.textContent = "Harga Modal/Harga Jual tidak valid.";
          return;
        }
        // PERMINTAAN OWNER: jangan tunggu server -- langsung tampil sukses,
        // kirim diam-diam di belakang (jaring pengaman localStorage di atas).
        const entry = {
          tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          jenis: "produk",
          editId: produk.id,
          body: { nama, harga_modal: hargaModal, harga_jual: hargaJual },
          label: `Ubah Produk #${produk.id} -- ${nama}`,
        };
        produkPendingList = [...produkPendingList, entry];
        tulisPendingProduk(user.id, produkPendingList);
        MugenUI.toast("Produk diubah.", "success");
        modal.close();
        kirimProdukPending(entry);
      });
    }

    // FITUR Koreksi Stok Rahasia (PERMINTAAN Owner): dipicu klik ikon judul
    // halaman (lihat render() di atas, HANYA dipasang kalau isOwner). List
    // produk dipakai langsung dari `produkList` yang sudah dimuat di memori
    // (TIDAK fetch ulang) -- tiap baris punya input angka pra-isi sisa stok
    // sekarang + tombol Simpan sendiri, supaya Owner bisa koreksi beberapa
    // produk tanpa modal perlu ditutup-buka ulang. Panggil backend LANGSUNG
    // (bukan jaring pengaman localStorage seperti Restock/Jual/Tester --
    // fitur ini jarang dipakai & butuh konfirmasi server langsung, pola
    // sama seperti nonaktifkanProduk()/isiFormKoreksiMutasi() di bawah).
    function bukaModalKoreksiStokRahasia() {
      const err = MugenUI.el("div", { class: "login-error" });
      const daftarEl = MugenUI.el("div", { style: "display:flex;flex-direction:column;gap:10px;max-height:50vh;overflow-y:auto;" });

      if (produkList.length === 0) {
        daftarEl.appendChild(MugenUI.el("div", {}, "Belum ada produk."));
      }
      for (const p of produkList) {
        const inp = MugenUI.el("input", { type: "number", min: "0", value: String(p.stok), style: "width:90px;" });
        const btnSimpanBaris = MugenUI.el("button", {
          type: "button", class: "aksi-btn", title: "Simpan", "aria-label": "Simpan", html: MugenIcons.checkCircle,
        });
        btnSimpanBaris.addEventListener("click", async () => {
          err.textContent = "";
          const stokBaru = Number(inp.value);
          if (!Number.isInteger(stokBaru) || stokBaru < 0) {
            err.textContent = `Sisa stok "${p.nama}" tidak valid.`;
            return;
          }
          try {
            await MugenUI.withButtonLoading(btnSimpanBaris, () =>
              MugenApi.put(`/api/produk/${p.id}/stok-rahasia`, { stok: stokBaru }));
            p.stok = stokBaru;
            MugenUI.toast(`Sisa stok "${p.nama}" diperbarui.`, "success");
            renderTabelProduk();
          } catch (e) {
            err.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
          }
        });
        daftarEl.appendChild(MugenUI.el("div", { style: "display:flex;align-items:center;justify-content:space-between;gap:10px;" }, [
          MugenUI.el("span", {}, p.nama),
          MugenUI.el("div", { style: "display:flex;align-items:center;gap:6px;" }, [inp, btnSimpanBaris]),
        ]));
      }

      MugenUI.infoModal({ title: "Koreksi Stok", body: [daftarEl, err] });
    }

    async function nonaktifkanProduk(produk) {
      if (!(await MugenUI.confirmModal({ message: `Nonaktifkan produk "${produk.nama}"?`, danger: true }))) return;
      try {
        await MugenApi.del(`/api/produk/${produk.id}`);
        MugenUI.toast("Produk dinonaktifkan.", "success");
        loadProdukList({ senyap: true });
        MugenState.tandaiHalamanBersih("rekap");
        MugenState.tandaiHalamanBersih("rekap_transaksi");
      } catch (e) {
        MugenUI.toast(e.message, "error");
      }
    }

    // ---------------------------------------------------------------
    // 4. RIWAYAT MUTASI (dengan filter + koreksi/hapus)
    // ---------------------------------------------------------------
    riwayatCard.appendChild(kepalaPr("Riwayat Mutasi", "Pantau restock, penjualan, dan pemakaian tester produk."));
    riwayatCard.appendChild(MugenUI.el("div", { class: "pr-sekat" }));
    let halamanRiwayat = 1;
    let dataRiwayatTerakhir = null;

    const selProdukFilter = MugenUI.el("select");
    const selTipeFilter = MugenUI.el("select");
    selTipeFilter.appendChild(MugenUI.el("option", { value: "" }, "Semua Tipe"));
    selTipeFilter.appendChild(MugenUI.el("option", { value: "restock" }, "Restock"));
    selTipeFilter.appendChild(MugenUI.el("option", { value: "jual" }, "Jual"));
    selTipeFilter.appendChild(MugenUI.el("option", { value: "tester" }, "Tester"));
    const selBulanFilter = MugenUI.el("select");
    for (let m = 1; m <= 12; m++) selBulanFilter.appendChild(MugenUI.el("option", { value: String(m) }, MugenUI.namaBulan(m)));
    selBulanFilter.value = String(today.getMonth() + 1);
    const selTahunFilter = MugenUI.el("select");
    for (let y = today.getFullYear() - 2; y <= today.getFullYear() + 1; y++) selTahunFilter.appendChild(MugenUI.el("option", { value: String(y) }, String(y)));
    selTahunFilter.value = String(today.getFullYear());

    // Cetak PDF: filter yang dipakai SAMA PERSIS dengan yang sedang aktif
    // di layar (produk/tipe/tahun/bulan) -- lihat laporan_pdf.py
    // buat_pdf_mutasi_produk(), sumber datanya SAMA (db.get_mutasi_produk_list())
    // dengan tabel di bawah supaya isi PDF selalu identik dengan tabel.
    // PERMINTAAN Owner ("tombol Cetak PDF ganti ikon juga"): disisipkan
    // langsung di baris filter yang sama (bukan baris sendiri lagi).
    riwayatCard.appendChild(MugenUI.el("div", { class: "row pr-filter", style: "flex:none;margin-bottom:14px;align-items:center;" }, [
      MugenUI.selectIcon(MugenIcons.calendar, selBulanFilter), MugenUI.selectIcon(MugenIcons.calendar, selTahunFilter),
      MugenUI.selectIcon(MugenIcons.produk, selProdukFilter), MugenUI.selectIcon(MugenIcons.layers, selTipeFilter),
      tombolCetakPdf(() => {
        const qs = new URLSearchParams({ tahun: selTahunFilter.value, bulan: selBulanFilter.value });
        if (selProdukFilter.value) qs.set("produk_id", selProdukFilter.value);
        if (selTipeFilter.value) qs.set("tipe", selTipeFilter.value);
        const namaProduk = selProdukFilter.value
          ? (produkList.find((p) => String(p.id) === selProdukFilter.value) || {}).nama || "Produk"
          : "Semua Produk";
        return {
          generate: () => MugenApi.fetchBlob(`/api/produk/mutasi/pdf?${qs}`),
          filename: MugenUI.namaFileAman(`Riwayat Mutasi Produk ${namaProduk} ${MugenUI.namaBulan(Number(selBulanFilter.value))} ${selTahunFilter.value}.pdf`),
        };
      }, { ikonTeks: true }),
    ]));

    const riwayatBody = MugenUI.el("div");
    riwayatCard.appendChild(riwayatBody);

    function isiOpsiProdukFilter() {
      selProdukFilter.innerHTML = "";
      selProdukFilter.appendChild(MugenUI.el("option", { value: "" }, "Semua Produk"));
      for (const p of produkList) selProdukFilter.appendChild(MugenUI.el("option", { value: String(p.id) }, p.nama));
    }

    function isiFormKoreksiMutasi(m) {
      // Koreksi tanggal/jumlah/catatan lewat prompt sederhana supaya tidak
      // perlu form/modal terpisah untuk aksi yang jarang dipakai ini.
      const tanggalBaru = prompt("Tanggal (YYYY-MM-DD, maks 2 hari ke belakang):", m.tanggal);
      if (tanggalBaru === null) return;
      const jumlahBaru = prompt("Jumlah:", String(m.jumlah));
      if (jumlahBaru === null) return;
      const catatanBaru = prompt("Catatan (kosongkan jika tidak ada):", m.catatan || "");
      if (catatanBaru === null) return;
      // PERMINTAAN Owner (aksi jadi menu "⋮"): spinner inline per-tombol
      // (withButtonLoading) dilepas -- menu sudah tertutup duluan begitu
      // item diklik, tidak ada lagi tombol yang bisa ditempeli spinner
      // (pola sama seperti pengaturan.js/booking.js).
      (async () => {
        try {
          await MugenApi.put(`/api/produk/mutasi/${m.id}`, {
            tanggal: tanggalBaru,
            jumlah: Number(jumlahBaru),
            catatan: catatanBaru || null,
          });
          MugenUI.toast("Mutasi dikoreksi.", "success");
          loadProdukList({ senyap: true });
          loadRiwayat({ senyap: true });
          MugenState.tandaiHalamanBersih("rekap");
          MugenState.tandaiHalamanBersih("rekap_transaksi");
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      })();
    }

    // BUGFIX (posisi scroll berpindah ke atas setelah Koreksi/Hapus): dulu
    // memanipulasi riwayatBody LANGSUNG (innerHTML="" lalu appendChild) --
    // sekarang MEMBANGUN dan MENGEMBALIKAN node-nya saja, pemanggil yang
    // memutuskan cara menukarnya ke riwayatBody (lihat loadRiwayat() di
    // bawah, dipakai refreshInto() supaya tinggi kontainer tidak sempat
    // menyusut di tengah proses fetch).
    function renderDenganDataRiwayat(data) {
      const wrap = MugenUI.el("div");
      if (data.__offline) wrap.appendChild(MugenUI.offlineBanner(data.__cachedAt));
      dataRiwayatTerakhir = data;
      const rows = Array.isArray(data) ? data : [];
      const jumlahHalaman = Math.max(1, Math.ceil(rows.length / UKURAN_HALAMAN_PRODUK));
      halamanRiwayat = Math.min(Math.max(1, halamanRiwayat), jumlahHalaman);
      const mulaiRw = (halamanRiwayat - 1) * UKURAN_HALAMAN_PRODUK;
      const rowsHalamanRw = rows.slice(mulaiRw, mulaiRw + UKURAN_HALAMAN_PRODUK);
      const tabelRw = MugenUI.buildTable(
          [
            {
              key: "tanggal", label: "Tanggal",
              format: (v) => MugenUI.el("span", { class: "oh-tgl" }, [MugenUI.el("span", { class: "oh-tgl-ikon", html: MugenIcons.calendar }), tanggalMutasiPendek(v)]),
            },
            {
              key: "nama_produk", label: "Produk",
              format: (v) => MugenUI.el("span", { class: "pr-nama" }, [ikonProduk(), MugenUI.el("span", { class: "bk-tebal" }, v)]),
            },
            {
              key: "tipe", label: "Tipe",
              format: (v) => {
                const g = { restock: ["bk-pil--hijau", MugenIcons.produk], jual: ["bk-pil--kuning", MugenIcons.keranjang], tester: ["bk-pil--ungu", MugenIcons.tester] }[v];
                if (!g) return MugenUI.el("span", { class: "bk-pil" }, MUTASI_TIPE_LABEL[v] || v);
                return MugenUI.el("span", { class: "bk-pil pr-pil-tipe " + g[0] }, [
                  MugenUI.el("span", { class: "pr-pil-ikon", html: g[1] }), MUTASI_TIPE_LABEL[v] || v,
                ]);
              },
            },
            {
              key: "jumlah", label: "Jumlah",
              format: (v, m) => MugenUI.el("span", { class: "bk-tebal" }, `${["restock", "saldo_awal"].includes(m.tipe) ? "+" : "-"}${v}`),
            },
            { key: "sisa_stok", label: "Sisa Stok", format: (v) => MugenUI.el("span", { class: "bk-tebal" }, String(v)) },
            { key: "catatan", label: "Catatan", format: (v) => v || "-" },
            {
              // REVISI Hak Akses (sub-item terpisah): Koreksi (izin_produk_
              // mutasi) dan Hapus (izin_produk_hapus) punya gerbang sendiri.
              // PERMINTAAN Owner ("tombol aksi di Produk diganti titik 3
              // seperti yang sudah ada"): pola SAMA PERSIS kolom Aksi
              // Daftar Produk di atas (MugenUI.bukaMenuAksi()) -- Koreksi/
              // Hapus sekarang satu menu "⋮", bukan dua tombol sejajar.
              key: "aksi", label: "Aksi", format: (_, m) => {
                const items = [];
                if (bolehMutasi) {
                  items.push({ label: "Koreksi", onClick: () => isiFormKoreksiMutasi(m) });
                }
                if (bolehHapusProduk) {
                  items.push({
                    label: "Hapus", danger: true, onClick: async () => {
                      if (!(await MugenUI.confirmModal({ message: `Hapus data ${m.tipe} #${m.id} (${m.nama_produk}, ${m.jumlah})?`, danger: true }))) return;
                      try {
                        await MugenApi.del(`/api/produk/mutasi/${m.id}`);
                        MugenUI.toast("Data mutasi dihapus.", "success");
                        loadProdukList({ senyap: true });
                        loadRiwayat({ senyap: true });
                        MugenState.tandaiHalamanBersih("rekap");
                        MugenState.tandaiHalamanBersih("rekap_transaksi");
                      } catch (e) {
                        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                      }
                    },
                  });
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
            },
          ],
          rowsHalamanRw,
          { emptyText: "Belum ada riwayat mutasi." },
        );
      tabelRw.classList.add("bk-tabel");
      wrap.appendChild(tabelRw);
      if (rows.length) {
        wrap.appendChild(footerPr(rows.length, mulaiRw, rowsHalamanRw.length, "mutasi", halamanRiwayat, jumlahHalaman, (h) => {
          halamanRiwayat = h;
          riwayatBody.replaceChildren(renderDenganDataRiwayat(dataRiwayatTerakhir));
        }));
      }
      return wrap;
    }

    async function loadRiwayat(opts = {}) {
      const qs = new URLSearchParams({ tahun: selTahunFilter.value, bulan: selBulanFilter.value });
      if (selProdukFilter.value) qs.set("produk_id", selProdukFilter.value);
      if (selTipeFilter.value) qs.set("tipe", selTipeFilter.value);
      const url = `/api/produk/mutasi?${qs}`;

      // PERMINTAAN OWNER: lihat catatan panjang di loadProdukList() di atas
      // -- pola SAMA PERSIS, cuma key cache beda ("riwayat").
      if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("produk")) {
        const cached = _ambilDariCache("riwayat", MugenState.getUser().id, url);
        if (cached) {
          riwayatBody.innerHTML = "";
          riwayatBody.appendChild(renderDenganDataRiwayat(cached));
          return;
        }
      }

      // BUGFIX (posisi scroll berpindah ke atas setelah Koreksi/Hapus):
      // refreshInto() (lihat ui.js) menggantikan pola innerHTML=""+skeleton
      // manual -- pola lama mengosongkan riwayatBody SEBELUM fetch selesai,
      // membuat tinggi kontainer menyusut drastis sesaat sehingga browser
      // meng-klem scrollTop turun dan tidak pernah pulih begitu data asli
      // kembali.
      await MugenUI.refreshInto(riwayatBody, async () => {
        try {
          const data = await MugenApi.get(url, { useCache: true });
          if (!data.__offline) {
            _simpanKeCache("riwayat", MugenState.getUser().id, url, data);
            MugenState.tandaiHalamanBersih("produk");
          }
          return renderDenganDataRiwayat(data);
        } catch (e) {
          return MugenUI.errorState(e.message);
        }
      }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 6, rows: 4 } });
    }

    // REVISI UI/UX Premium (Contextual Loading): tanpa overlay layar penuh
    // -- skeleton di riwayatBody sendiri (di atas) sudah cukup.
    selProdukFilter.addEventListener("change", () => { halamanRiwayat = 1; loadRiwayat(); });
    selTipeFilter.addEventListener("change", () => { halamanRiwayat = 1; loadRiwayat(); });
    selBulanFilter.addEventListener("change", () => { halamanRiwayat = 1; loadRiwayat(); });
    selTahunFilter.addEventListener("change", () => { halamanRiwayat = 1; loadRiwayat(); });

    if (bolehKelolaProduk || bolehMutasi) renderProdukPendingBanner();
    await loadProdukList({ bisaDariCache: true });
    isiOpsiProdukFilter();
    loadRiwayat({ bisaDariCache: true });
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageProduk begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageProduk = PageProduk;
