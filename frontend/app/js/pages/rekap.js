// pages/rekap.js

const PageRekap = (() => {
  // PERMINTAAN OWNER: pola SAMA seperti dashboard_owner.js::_cacheTerakhir
  // -- simpan hasil fetch TERAKHIR tiap tab (Transaksi/Bulanan/Pengeluaran,
  // key dibedakan lewat `tab` di bawah) di LUAR render() (modul-level) supaya
  // bertahan lintas navigasi menu. Kalau Rekap dibuka lagi TANPA ada
  // simpan/edit/hapus apa pun sejak terakhir kali TAB itu berhasil dimuat
  // (lihat state.js::halamanPerluRefresh("rekap")) DAN filter (url) yang
  // aktif sama persis, tampilkan ulang data ini TANPA fetch/skeleton.
  let _cacheTerakhir = {}; // { [tab]: { userId, url, data } }

  function _ambilDariCache(tab, userId, url) {
    const c = _cacheTerakhir[tab];
    if (!c || c.userId !== userId || c.url !== url) return null;
    return c.data;
  }

  function _simpanKeCache(tab, userId, url, data) {
    _cacheTerakhir[tab] = { userId, url, data };
  }

  // FITUR "Rekap tidak refresh, cuma tambah baris diam-diam" (PERMINTAAN
  // Owner, pola sama Transaksi Hari Ini POS/Booking Mandiri): dipanggil
  // pages/input_data.js SETELAH simpan transaksi sukses. HANYA mengubah
  // cache tab "Transaksi" (kalau PERNAH dimuat sesi ini & filter tahun/
  // bulan/barber yang di-cache cocok dengan baris baru ini) -- TIDAK PERNAH
  // memicu fetch/re-render DOM apa pun di sini. Ini SENGAJA cukup: SPA satu-
  // halaman-aktif-sekaligus (hash router), jadi kalau Rekap sedang tidak
  // dilihat (yang hampir selalu benar -- pemicu datang dari menu Input Data
  // yang berbeda), baris baru ini otomatis "sudah ada" begitu user pindah
  // ke Rekap berikutnya (cache hit, TANPA skeleton/fetch) -- tujuan "tidak
  // refresh sama sekali" tercapai tanpa perlu menyentuh DOM yang sedang
  // tidak tampil.
  function suntikBarisTransaksi(baris) {
    const c = _cacheTerakhir["transaksi"];
    if (!c || !baris || !Array.isArray(c.data)) return;
    if (c.userId !== MugenState.getUser().id) return;
    const params = new URLSearchParams((c.url.split("?")[1] || ""));
    const tahunCache = Number(params.get("tahun"));
    const bulanCache = Number(params.get("bulan"));
    const barberCache = params.get("barber_id");
    const [tahunBaris, bulanBaris] = String(baris.tanggal || "").split("-").map(Number);
    if (tahunBaris !== tahunCache || bulanBaris !== bulanCache) return; // filter bulan/tahun tidak cocok
    if (barberCache && String(baris.barber_id) !== barberCache) return; // filter barber tidak cocok
    // Upsert (bukan skip-kalau-sudah-ada) -- "Koreksi" transaksi yang SUDAH
    // tampil di cache juga lewat jalur ini (id-nya sama, nilainya beda),
    // baris lama WAJIB diganti, bukan dibiarkan basi sampai refresh manual.
    //
    // Baris sumber="pos_booking" (gabungan POS+Booking, PERMINTAAN Owner)/
    // "manual_customer" dibangun ULANG (hapus baris lama + tambah baris
    // baru) setiap kali sinkronisasi jalan --
    // id-nya TIDAK stabil antar rebuild, beda dengan Koreksi manual (PUT
    // in-place, id tetap). Untuk sumber otomatis itu, cocokkan upsert lewat
    // (barber_id, tanggal, sumber) -- SELALU maksimal 1 baris per kombinasi
    // itu (invarian rebuild-nya), bukan lewat id yang bisa berubah-ubah.
    const idxLama = baris.sumber
      ? c.data.findIndex((r) => r.tipe === "transaksi" && r.barber_id === baris.barber_id
          && r.tanggal === baris.tanggal && r.sumber === baris.sumber)
      : c.data.findIndex((r) => r.tipe === "transaksi" && r.id === baris.id);
    if (idxLama >= 0) c.data[idxLama] = baris;
    else c.data.push(baris);
    // Urutan SAMA PERSIS get_rekap_transaksi_list() (database.py): nama_barber
    // ASC dulu (sort stabil), baru tanggal DESC -- hasil akhirnya "tanggal
    // terbaru dulu, nama_barber A-Z per tanggal yang sama".
    c.data.sort((a, b) => (a.nama_barber < b.nama_barber ? -1 : a.nama_barber > b.nama_barber ? 1 : 0));
    c.data.sort((a, b) => (a.tanggal < b.tanggal ? 1 : a.tanggal > b.tanggal ? -1 : 0));
    // BUGFIX "Rekap masih loading walau sudah disuntik" (PERMINTAAN Owner):
    // api.js menandai flag "rekap_transaksi" KOTOR untuk SETIAP mutasi di
    // seluruh aplikasi (termasuk mutasi POS/Booking yang BARUSAN memicu
    // suntik ini) -- tanpa baris ini, cache SUDAH akurat tapi flag-nya
    // tetap kotor, jadi load() di renderTransaksi() tetap fetch ulang +
    // skeleton begitu tab ini dibuka lagi. Dibersihkan HANYA di sini
    // (bukan "rekap" -- itu tetap punya Bulanan/Pengeluaran, keduanya
    // belum punya suntik jadi memang harus tetap fetch ulang).
    MugenState.tandaiHalamanBersih("rekap_transaksi");
  }

  // FITUR "+ Tambah Transaksi" REPLACE TOTAL (PERMINTAAN Owner): BEDA dari
  // suntikBarisTransaksi() di atas (upsert SATU baris per sumber) -- submit
  // "Tambah Transaksi" menghapus SELURUH baris transaksi barber+tanggal
  // ini di server APA PUN sumbernya (lihat database.py::
  // ganti_transaksi_barber_hari()), jadi cache di sini juga harus
  // membuang SEMUA baris lama untuk barber+tanggal itu (bukan cuma yang
  // sumbernya sama) sebelum memasukkan baris penggantinya -- supaya
  // tidak ada baris basi (mis. bekas sumber="pos") yang tertinggal di
  // cache padahal sudah tidak ada lagi di server. Return array data baru
  // (untuk dirender ULANG instan oleh pemanggil, lihat renderTransaksi())
  // kalau berhasil disuntik, atau null kalau tidak berlaku (filter tidak
  // cocok/cache belum ada) -- pemanggil fallback ke load() biasa.
  function gantiBarisTransaksi(baris) {
    const c = _cacheTerakhir["transaksi"];
    if (!c || !baris || !Array.isArray(c.data)) return null;
    if (c.userId !== MugenState.getUser().id) return null;
    const params = new URLSearchParams((c.url.split("?")[1] || ""));
    const tahunCache = Number(params.get("tahun"));
    const bulanCache = Number(params.get("bulan"));
    const barberCache = params.get("barber_id");
    const [tahunBaris, bulanBaris] = String(baris.tanggal || "").split("-").map(Number);
    if (tahunBaris !== tahunCache || bulanBaris !== bulanCache) return null;
    if (barberCache && String(baris.barber_id) !== barberCache) return null;
    c.data = c.data.filter((r) => !(r.tipe === "transaksi" && r.barber_id === baris.barber_id && r.tanggal === baris.tanggal));
    c.data.push(baris);
    c.data.sort((a, b) => (a.nama_barber < b.nama_barber ? -1 : a.nama_barber > b.nama_barber ? 1 : 0));
    c.data.sort((a, b) => (a.tanggal < b.tanggal ? 1 : a.tanggal > b.tanggal ? -1 : 0));
    MugenState.tandaiHalamanBersih("rekap_transaksi");
    return c.data;
  }

  // BUGFIX "Rekap tetap fetch ulang sekali di kunjungan BERIKUTNYA setelah
  // Hapus Transaksi" (PERMINTAAN Owner): SEBELUMNYA tombol "🗑 Hapus" cuma
  // menghapus <tr> dari DOM (tampilan yang SEDANG terbuka langsung benar),
  // TANPA menyentuh cache `_cacheTerakhir["transaksi"].data` maupun flag
  // "rekap_transaksi" -- hook mutasi generik di api.js tetap menandainya
  // kotor, jadi kunjungan Rekap BERIKUTNYA tetap fetch+skeleton sekali
  // untuk "memperbaiki" cache yang sebenarnya sudah benar di layar (cuma
  // belum di array-nya). BEDA dari "🗑 Hapus" POS (produk/stok, butuh
  // angka server yang tidak bisa dihitung ulang di frontend), baris
  // Transaksi di sini TIDAK melibatkan stok apa pun -- total/pengelompokan
  // per tanggal SELALU dihitung ULANG dari `c.data` di setiap render
  // (lihat tanggalUnik/baganTanggal di renderTransaksi()), jadi cukup
  // dibuang dari array ini, 100% aman dihitung sendiri di frontend TANPA
  // perlu fetch ulang sama sekali.
  function hapusBarisTransaksi(id) {
    const c = _cacheTerakhir["transaksi"];
    if (!c || !Array.isArray(c.data)) return null;
    if (c.userId !== MugenState.getUser().id) return null;
    const idx = c.data.findIndex((r) => r.tipe === "transaksi" && r.id === id);
    if (idx < 0) return null;
    c.data.splice(idx, 1);
    MugenState.tandaiHalamanBersih("rekap_transaksi");
    return c.data;
  }

  // BUGFIX "Rekap masih loading walau cuma input Pengeluaran" (PERMINTAAN
  // Owner): tab Pengeluaran di Rekap SEBELUMNYA memang belum punya suntik
  // (lihat catatan di suntikBarisTransaksi() di atas: "Bulanan/Pengeluaran,
  // keduanya belum punya suntik jadi memang harus tetap fetch ulang") --
  // api.js menandai flag "rekap" KOTOR untuk SETIAP mutasi di aplikasi
  // (termasuk Tambah/Koreksi Pengeluaran yang BARUSAN memicu ini), jadi tab
  // ini SELALU fetch ulang (skeleton ~beberapa detik) begitu Rekap dibuka
  // lagi. Dipanggil pages/pengeluaran.js SETELAH simpan (Tambah/Koreksi)
  // sukses dengan baris HASIL simpan (response POST/PUT, sudah termasuk
  // nama_barber) -- upsert by id ke cache tab "Pengeluaran" (kalau PERNAH
  // dimuat sesi ini & filter tahun/bulan yang di-cache cocok dengan baris
  // ini), lalu bersihkan flag "rekap" supaya tab ini TIDAK fetch ulang.
  // AMAN membersihkan "rekap" (bukan cuma bagian "pengeluaran") karena tab
  // Bulanan tidak memuat data Pengeluaran sama sekali (murni rekap per-
  // barber: komisi/tips/uang harian/dst, lihat renderBulanan() di bawah).
  //
  // BUGFIX LANJUTAN (dibuktikan lewat reproduksi langsung, laporan Owner
  // "Rekap tetap loading penuh saat input pengeluaran" SETELAH fix di atas
  // sempat dikira sudah cukup): fix di atas HANYA membersihkan flag
  // "rekap" (Bulanan+Pengeluaran) -- api.js TETAP menandai flag
  // "rekap_transaksi" (tab Transaksi) KOTOR juga untuk mutasi Pengeluaran
  // ini (pola blanket yang sama, lihat suntikBarisTransaksi() di atas).
  // Tab Transaksi SELALU tab yang tampil PERTAMA setiap Rekap dibuka
  // (lihat tabItems di bawah, "Transaksi" selalu index 0) -- jadi
  // walaupun tab Pengeluaran-nya sendiri sudah benar tanpa reload, user
  // yang baru saja Input Pengeluaran lalu membuka Rekap TETAP melihat
  // skeleton loading di tab Transaksi yang tampil duluan, dan menyimpulkan
  // "Rekap belum diperbaiki" -- padahal tab Pengeluaran-nya sendiri sudah
  // benar. Pengeluaran sumber_dana="kas" TIDAK PERNAH muncul di tab
  // Transaksi sama sekali (dicek database.py::get_rekap_transaksi_list() --
  // hanya baris tipe transaksi/libur, kasbon/reimburse via
  // gabung_ke_rekap_transaksi() terpisah) -- AMAN membersihkan
  // "rekap_transaksi" juga di sini UNTUK KASUS ITU.
  //
  // BUGFIX KRITIS (ditemukan sendiri lewat riset menyeluruh, BUKAN laporan
  // Owner -- SEBELUM sempat terlihat sebagai bug nyata di produksi):
  // pengeluaran_db.py::tambah_pengeluaran()/edit_pengeluaran()/
  // hapus_pengeluaran() untuk sumber_dana="karyawan" justru membuat/ubah/
  // hapus baris Reimburse OTOMATIS (status 'disetujui' langsung, lihat
  // reimburse_db.py::buat_reimburse_sistem()) -- baris Reimburse ITU
  // MUNCUL di tab Transaksi lewat reimburse_db.py::gabung_ke_rekap_
  // transaksi(). Kalau "rekap_transaksi" tetap dibersihkan buta untuk
  // kasus sumber_dana="karyawan", tab Transaksi yang sedang di-cache akan
  // ditandai bersih padahal sebenarnya KEHILANGAN/basi baris Reimburse
  // otomatis itu -- data uang yang salah tampil tanpa tanda apa pun.
  // Fix: HANYA bersihkan "rekap_transaksi" untuk sumber_dana="kas" (default
  // kalau field ini kosong, pola lama sebelum field ini ada) -- untuk
  // sumber_dana="karyawan", BIARKAN flag itu tetap kotor supaya tab
  // Transaksi fetch ulang biasa (yang akan membawa baris Reimburse
  // otomatis itu dengan benar).
  //
  // BUGFIX KRITIS #2 (ditemukan lewat code review PR #305, BUKAN laporan
  // Owner): fix di atas HANYA melihat sumber_dana BARU -- tidak cukup
  // untuk kasus KOREKSI yang MENGUBAH sumber dana. Kalau Pengeluaran
  // dikoreksi dari sumber_dana="karyawan" MENJADI "kas",
  // pengeluaran_db.py::koreksi_pengeluaran() (cabang "sumber dana
  // berubah") MENGHAPUS baris Reimburse otomatis yang lama
  // (reimburse_db.py::hapus_reimburse_sistem()) -- padahal baris
  // Reimburse itu MASIH nyangkut di cache tab Transaksi. Kalau kita cuma
  // lihat sumber_dana BARU ("kas") lalu membersihkan "rekap_transaksi",
  // tab itu ditandai bersih padahal sebenarnya basi (masih menampilkan
  // baris Reimburse yang sudah terhapus) -- persis jenis bug yang fix di
  // atas coba cegah, cuma arahnya kebalik.
  // Fix: pemanggil (pages/pengeluaran.js) sekarang meneruskan
  // `sumberDanaLama` (sumber_dana baris SEBELUM diedit, undefined untuk
  // baris baru/Tambah) -- HANYA aman membersihkan "rekap_transaksi" kalau
  // sumber_dana BARU "kas" DAN TIDAK ADA transisi dari "karyawan" (baris
  // baru, atau sumber_dana lama juga sudah "kas").
  function suntikBarisPengeluaran(p, sumberDanaLama) {
    const c = _cacheTerakhir["pengeluaran"];
    if (!c || !p || !c.data || !Array.isArray(c.data.daftar)) return;
    if (c.userId !== MugenState.getUser().id) return;
    const params = new URLSearchParams((c.url.split("?")[1] || ""));
    const tahunCache = Number(params.get("tahun"));
    const bulanCache = Number(params.get("bulan"));
    const [tahunBaris, bulanBaris] = String(p.tanggal || "").split("-").map(Number);
    if (tahunBaris !== tahunCache || bulanBaris !== bulanCache) return; // filter bulan/tahun tidak cocok (mis. Koreksi pindah bulan) -- biarkan flag tetap kotor, fetch ulang biasa yang akan memperbaikinya
    const idx = c.data.daftar.findIndex((r) => r.id === p.id);
    if (idx >= 0) {
      c.data.total += p.jumlah - c.data.daftar[idx].jumlah;
      c.data.daftar[idx] = p;
    } else {
      c.data.daftar.push(p);
      c.data.total += p.jumlah;
    }
    // Urutan SAMA PERSIS get_pengeluaran_list() (pengeluaran_db.py): tanggal DESC, id DESC.
    c.data.daftar.sort((a, b) => (a.tanggal < b.tanggal ? 1 : a.tanggal > b.tanggal ? -1 : b.id - a.id));
    MugenState.tandaiHalamanBersih("rekap");
    const sumberDanaBaru = p.sumber_dana || "kas";
    const transisiDariKaryawan = sumberDanaLama === "karyawan" && sumberDanaBaru !== "karyawan";
    if (sumberDanaBaru === "kas" && !transisiDariKaryawan) MugenState.tandaiHalamanBersih("rekap_transaksi");
  }

  // Pasangan suntikBarisPengeluaran() di atas untuk Hapus -- dipanggil
  // pages/pengeluaran.js SETELAH hapus sukses dengan id, tanggal, DAN
  // sumber_dana baris yang baru dihapus (tanggal dipakai utk cocokkan
  // filter bulan/tahun cache, sumber_dana dipakai utk keputusan bersihkan
  // "rekap_transaksi" atau tidak -- SAMA PERSIS alasan di
  // suntikBarisPengeluaran() di atas, termasuk BUGFIX KRITIS-nya).
  function hapusBarisPengeluaran(id, tanggal, sumberDana) {
    const c = _cacheTerakhir["pengeluaran"];
    if (!c || !c.data || !Array.isArray(c.data.daftar)) return;
    if (c.userId !== MugenState.getUser().id) return;
    const params = new URLSearchParams((c.url.split("?")[1] || ""));
    const tahunCache = Number(params.get("tahun"));
    const bulanCache = Number(params.get("bulan"));
    const [tahunBaris, bulanBaris] = String(tanggal || "").split("-").map(Number);
    if (tahunBaris !== tahunCache || bulanBaris !== bulanCache) return;
    const idx = c.data.daftar.findIndex((r) => r.id === id);
    if (idx < 0) return;
    c.data.total -= c.data.daftar[idx].jumlah;
    c.data.daftar.splice(idx, 1);
    MugenState.tandaiHalamanBersih("rekap");
    if ((sumberDana || "kas") === "kas") MugenState.tandaiHalamanBersih("rekap_transaksi");
  }

  // Upsert generik satu baris ke cache tab "Transaksi" by (tipe, id) --
  // dipakai suntikBarisKasbon()/suntikBarisReimburse() di bawah (BEDA dari
  // suntikBarisTransaksi() di atas, yang upsert-nya khusus baris
  // sumber=pos_booking/manual_customer lewat kombinasi barber_id+tanggal+
  // sumber, bukan id). Return `c` (cache tab "Transaksi") kalau filter
  // bulan/tahun/barber cocok dan baris berhasil di-upsert, null kalau
  // tidak berlaku (cache belum ada/filter tidak cocok -- pemanggil
  // cukup diam, fetch ulang biasa yang akan memperbaikinya).
  function _upsertBarisTransaksiById(tipe, baris) {
    const c = _cacheTerakhir["transaksi"];
    if (!c || !baris || !Array.isArray(c.data)) return null;
    if (c.userId !== MugenState.getUser().id) return null;
    const params = new URLSearchParams((c.url.split("?")[1] || ""));
    const tahunCache = Number(params.get("tahun"));
    const bulanCache = Number(params.get("bulan"));
    const barberCache = params.get("barber_id");
    const [tahunBaris, bulanBaris] = String(baris.tanggal || "").split("-").map(Number);
    if (tahunBaris !== tahunCache || bulanBaris !== bulanCache) return null;
    if (barberCache && String(baris.barber_id) !== barberCache) return null;
    const idx = c.data.findIndex((r) => r.tipe === tipe && r.id === baris.id);
    if (idx >= 0) c.data[idx] = baris;
    else c.data.push(baris);
    c.data.sort((a, b) => (a.nama_barber < b.nama_barber ? -1 : a.nama_barber > b.nama_barber ? 1 : 0));
    c.data.sort((a, b) => (a.tanggal < b.tanggal ? 1 : a.tanggal > b.tanggal ? -1 : 0));
    return c;
  }

  // FITUR "Rekap tidak reload penuh saat Bayar Kasbon" (PERMINTAAN Owner,
  // keluhan: "menu rekap masih loading penuh ketika input data dilakukan
  // (kasbon) bayar"): dipanggil pages/kasbon.js SETELAH bayar sukses,
  // dengan `baris` = field `pembayaran` dari response (shape SAMA PERSIS
  // satu item kasbon_db.py::gabung_ke_rekap_transaksi(), lihat
  // kasbon_db.py::bayar_kasbon()). HANYA membersihkan flag
  // "rekap_transaksi" (BEDA dari suntikBarisPengeluaran() yang
  // membersihkan "rekap" -- tab Bulanan IKUT menghitung kasbon_dibayar ke
  // Total Pendapatan per barber, lihat routers/rekap.py, jadi kalau tab
  // itu sendiri dibuka setelah ini TETAP harus fetch ulang sekali supaya
  // totalnya benar; HANYA tab Transaksi yang aman disuntik diam-diam di
  // sini karena isinya murni daftar baris, dihitung ulang dari `c.data`
  // sendiri tiap render, tidak ada agregat server yang perlu disegarkan).
  function suntikBarisKasbon(baris) {
    if (_upsertBarisTransaksiById("kasbon", baris)) MugenState.tandaiHalamanBersih("rekap_transaksi");
  }

  // Pasangan suntikBarisKasbon() di atas, untuk pembatalan -- dipakai
  // pages/slip_gaji.js SETELAH "Batalkan Status" (sudah_dibayar ->
  // belum_dibayar) sukses, yang lewat kasbon_db.py::
  // batalkan_potongan_slip_gaji() menghapus balik baris "Kasbon Dibayar"
  // (sumber='potong_gaji') yang sempat dibuat otomatis. `ids` = field
  // `kasbon_dihapus_ids` dari response PUT /api/slip-gaji/{id}/status
  // (BISA LEBIH DARI SATU id -- distribusi FIFO bisa menyentuh beberapa
  // kasbon). Sama seperti hapusBarisPengeluaran(): HANYA membersihkan
  // "rekap_transaksi" (BUKAN "rekap" -- kasbon_dibayar ikut Total
  // Pendapatan Bulanan, tab itu tetap fetch ulang sekali).
  function hapusBarisKasbon(ids) {
    const c = _cacheTerakhir["transaksi"];
    if (!c || !Array.isArray(c.data) || !Array.isArray(ids) || !ids.length) return;
    if (c.userId !== MugenState.getUser().id) return;
    const idSet = new Set(ids);
    const panjangSebelum = c.data.length;
    c.data = c.data.filter((r) => !(r.tipe === "kasbon" && idSet.has(r.id)));
    if (c.data.length !== panjangSebelum) MugenState.tandaiHalamanBersih("rekap_transaksi");
  }

  // Pasangan suntikBarisKasbon() di atas, untuk klaim Reimburse yang BARU
  // disetujui (PERMINTAAN Owner, sama sifatnya: "Setujui" klaim Reimburse
  // adalah aksi dari menu LAIN -- pages/reimburse.js -- yang sebelumnya
  // juga memaksa Rekap Transaksi fetch ulang begitu dibuka lagi). `k` =
  // response PUT /api/reimburse/{id}/status (SUDAH berisi seluruh field
  // yang dibutuhkan -- tanggal_approval/nominal/kategori/nama_barber/
  // barber_id -- TIDAK perlu perubahan backend, lihat reimburse_db.py::
  // get_reimburse()/gabung_ke_rekap_transaksi() untuk shape baris yang
  // sama). "Tolak" TIDAK perlu suntik apa pun -- klaim pending yang
  // ditolak tidak pernah tampil di Rekap Transaksi sama sekali.
  function suntikBarisReimburse(k) {
    if (!k) return;
    const baris = {
      tipe: "reimburse",
      id: k.id,
      tanggal: k.tanggal_approval,
      barber_id: k.barber_id,
      nama_barber: k.nama_barber,
      daftar_service: "",
      jumlah_service: 0,
      tips: 0,
      uang_harian: 0,
      pendapatan: k.nominal,
      keterangan: `Reimburse (${k.kategori})`,
      kategori: k.kategori,
    };
    if (_upsertBarisTransaksiById("reimburse", baris)) MugenState.tandaiHalamanBersih("rekap_transaksi");
  }

  // Perbaikan Alur Cetak PDF: tombol "Cetak PDF" TIDAK lagi langsung
  // mengunduh -- PDF dibuat lalu ditampilkan dulu lewat MugenPdfPreview
  // (Preview PDF di dalam aplikasi, dengan Zoom/Nomor Halaman/Download
  // PDF/Print/Kembali), unduhan sungguhan hanya terjadi kalau tombol
  // "Download PDF" DI DALAM preview itu yang ditekan. `computeOptions`
  // dipanggil ULANG setiap kali tombol diklik (bukan sekali di awal),
  // supaya filter yang aktif SAAT diklik yang dipakai -- return
  // { generate: () => Promise<Blob>, filename: string }.
  function tombolCetakPdf(computeOptions, { iconOnly = false } = {}) {
    // Feature Gating "export_pdf": tanpa fitur ini di paket, tombolnya
    // diganti blok upgrade -- SATU titik keputusan untuk seluruh pemanggil
    // tombolCetakPdf() di file ini (Rekap Detail/Ringkasan, Bulanan, Pengeluaran).
    if (typeof MugenFeature !== "undefined" && !MugenFeature.has("export_pdf")) {
      return MugenFeature.upgradeBlock("Export PDF");
    }
    // PERMINTAAN Owner (tab Bulanan/Pengeluaran: "tidak perlu kartu
    // Laporan PDF, ganti ikon print saja"): `iconOnly` -- tombol ikon
    // print polos (pola SAMA seperti tombol menu "⋮" -- .aksi-btn),
    // dipakai di header kartu Filter alih-alih kartu PDF sendiri. Tab
    // Transaksi (Periode/Jenis Laporan lebih kompleks) TETAP pakai
    // tombol teks penuh seperti semula (iconOnly default false).
    const btn = iconOnly
      ? MugenUI.el("button", { type: "button", class: "aksi-btn", title: "Cetak PDF", "aria-label": "Cetak PDF", html: MugenIcons.print })
      // PERMINTAAN Owner ("tombol Cetak PDF ikutin warna yang sudah ada di
      // pengaturan aplikasi" + REVISI "samakan seperti contoh foto, beserta
      // warna dan icon"): TETAP class "btn-primary" -- warna aksen (var
      // --accent) yang SAMA dipakai tombol utama lain di seluruh app DAN
      // ikut warna brand tiap tenant (brand.js) -- itulah warna ungu yang
      // terlihat di foto (foto dari tenant Owner yang brand aksen-nya ungu),
      // JADI bukan di-hardcode ungu (akan merusak tenant lain). Yang
      // ditambahkan sesuai foto: ikon print di sebelah teks "Cetak PDF"
      // (sebelumnya teks saja). `.rekap-cetak-pdf-btn` cuma untuk menata
      // ikon+teks sejajar + pill, warna tetap dari .btn-primary.
      : MugenUI.el("button", { class: "btn-primary rekap-cetak-pdf-btn" }, [
          MugenUI.el("span", { class: "rekap-cetak-pdf-ikon", html: MugenIcons.print }),
          MugenUI.el("span", {}, "Cetak PDF"),
        ]);
    btn.addEventListener("click", () => {
      const { generate, filename } = computeOptions();
      MugenPdfPreview.open({ generate, filename });
    });
    return btn;
  }

  // REDESAIN Cetak PDF tab Transaksi (PERMINTAAN Owner, foto referensi):
  // kartu "Pengaturan Laporan PDF" DIHAPUS -- diganti SATU tombol "Cetak PDF"
  // (pill, ikon print + teks) di header "Daftar Transaksi" (menggantikan
  // badge "X Data"). Ditekan -> bottom sheet "Cetak Laporan PDF" naik dari
  // bawah (Rentang Tanggal, Jenis Laporan, + Karyawan khusus Owner/Admin/
  // Staff) dengan tombol besar "Cetak PDF" di dasarnya. Kontrol-kontrolnya
  // (rangePicker/selJenis/selKaryawan) dibuat SEKALI oleh pemanggil dan
  // dipindah-pasang ke sheet tiap kali dibuka, jadi pilihan user tetap
  // tersimpan antar pembukaan sheet. Alur PDF-nya sendiri TIDAK berubah:
  // computeOptions() -> MugenPdfPreview.open() seperti tombolCetakPdf().
  function bukaSheetCetakPdf({ computeOptions, rangePicker, selJenis, selKaryawan }) {
    const overlay = MugenUI.el("div", { class: "rekap-sheet-overlay" });
    const sheet = MugenUI.el("div", { class: "rekap-sheet", role: "dialog", "aria-modal": "true", "aria-label": "Cetak Laporan PDF" });

    const btnTutup = MugenUI.el("button", { type: "button", class: "rekap-sheet-close", "aria-label": "Tutup", html: MugenIcons.close });
    const zonaTarik = MugenUI.el("div", { class: "rekap-sheet-drag" }, [
      MugenUI.el("div", { class: "rekap-sheet-handle" }),
      MugenUI.el("div", { class: "rekap-sheet-head" }, [
        MugenUI.el("span", { class: "rekap-sheet-head-icon icon-chip--rivoir", html: MugenIcons.pdfBadge }),
        MugenUI.el("div", { class: "rekap-sheet-head-text" }, [
          MugenUI.el("div", { class: "rekap-sheet-title" }, "Cetak Laporan PDF"),
          MugenUI.el("div", { class: "rekap-sheet-sub" }, selKaryawan
            ? "Atur periode, jenis laporan, dan karyawan yang akan dicetak."
            : "Atur periode dan jenis laporan yang akan dicetak."),
        ]),
      ]),
    ]);
    sheet.appendChild(zonaTarik);
    sheet.appendChild(btnTutup);

    const field = (label, kontrol) => MugenUI.el("div", { class: "rekap-sheet-field" }, [
      MugenUI.el("div", { class: "rekap-sheet-label" }, label),
      kontrol,
    ]);
    const pilihan = (ikon, selectEl) => {
      const w = MugenUI.selectIcon(ikon, selectEl);
      w.classList.add("rekap-sheet-select");
      return w;
    };
    sheet.appendChild(field("Rentang Tanggal", rangePicker.el));
    sheet.appendChild(field("Jenis Laporan", pilihan(MugenIcons.filter, selJenis)));
    if (selKaryawan) sheet.appendChild(field("Karyawan", pilihan(MugenIcons.karyawan, selKaryawan)));

    const btnCetak = MugenUI.el("button", { type: "button", class: "btn-primary rekap-sheet-submit" }, [
      MugenUI.el("span", { class: "rekap-sheet-submit-ikon", html: MugenIcons.print }),
      MugenUI.el("span", {}, "Cetak PDF"),
    ]);
    sheet.appendChild(MugenUI.el("div", { class: "rekap-sheet-actions" }, [btnCetak]));
    overlay.appendChild(sheet);
    document.body.appendChild(overlay);

    let tertutup = false;
    function tutup() {
      if (tertutup) return;
      tertutup = true;
      document.removeEventListener("keydown", onKey);
      // popover kalender portal ke <body> -- jangan sampai tertinggal.
      document.querySelectorAll(".drp-popover").forEach((pop) => pop.remove());
      overlay.classList.add("closing");
      setTimeout(() => overlay.remove(), 260);
    }
    function onKey(e) { if (e.key === "Escape") tutup(); }
    document.addEventListener("keydown", onKey);
    btnTutup.addEventListener("click", tutup);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) tutup(); });
    btnCetak.addEventListener("click", () => {
      const { generate, filename } = computeOptions();
      tutup();
      MugenPdfPreview.open({ generate, filename });
    });

    // Tarik ke bawah (pada handle/header) untuk menutup -- sheet mengikuti
    // jari lewat variabel CSS --drag, lewat ambang 90px = tutup, kurang dari
    // itu = kembali ke posisi semula.
    let mulaiY = null;
    zonaTarik.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".rekap-sheet-close")) return;
      mulaiY = e.clientY;
      sheet.classList.add("dragging");
      try { zonaTarik.setPointerCapture(e.pointerId); } catch (_) { /* abaikan */ }
    });
    zonaTarik.addEventListener("pointermove", (e) => {
      if (mulaiY === null) return;
      sheet.style.setProperty("--drag", `${Math.max(0, e.clientY - mulaiY)}px`);
    });
    function lepas(e) {
      if (mulaiY === null) return;
      const dy = Math.max(0, e.clientY - mulaiY);
      mulaiY = null;
      sheet.classList.remove("dragging");
      if (dy > 90) tutup();
      else sheet.style.setProperty("--drag", "0px");
    }
    zonaTarik.addEventListener("pointerup", lepas);
    zonaTarik.addEventListener("pointercancel", lepas);
    return { close: tutup };
  }

  function tombolBukaSheetCetakPdf(opsi) {
    // Feature Gating "export_pdf": sama seperti tombolCetakPdf() -- tanpa
    // fitur di paket, tombol diganti blok upgrade.
    if (typeof MugenFeature !== "undefined" && !MugenFeature.has("export_pdf")) {
      return MugenFeature.upgradeBlock("Export PDF");
    }
    const btn = MugenUI.el("button", { type: "button", class: "btn-primary rekap-cetak-trigger" }, [
      MugenUI.el("span", { class: "rekap-cetak-pdf-ikon", html: MugenIcons.print }),
      MugenUI.el("span", {}, "Cetak PDF"),
    ]);
    btn.addEventListener("click", () => bukaSheetCetakPdf(opsi));
    return btn;
  }

  // Tombol aksi generik dipakai kolom "Aksi" Rekap Transaksi (Owner) --
  // satu pola untuk hapus transaksi/reimburse/Keterangan Libur dan
  // batalkan pembayaran kasbon, supaya konfirmasi/loading/toast/refresh-nya
  // konsisten. `onSelesai` (opsional) dipanggil setelah sukses menghapus/
  // membatalkan -- kalau TIDAK diisi (default, dipakai renderTransaksi()),
  // baris tabel ini sendiri yang dihapus dari DOM (btn.closest("tr")),
  // baris di bawahnya otomatis naik -- TIDAK memuat ulang seluruh tabel
  // (permintaan Owner: loading cukup di tombolnya sendiri, bukan reset
  // semua baris + skeleton lagi).
  // `hapusBody` (opsional): baris "libur" TIDAK punya `id` (dihapus lewat
  // kombinasi barber_id+tanggal di body, bukan lewat path param seperti
  // transaksi/reimburse/kasbon/non_barber -- lihat DELETE /api/input-data/libur,
  // pola SAMA seperti tombol "Batalkan Libur" yang sudah ada di Input Data).
  // PERMINTAAN Owner (seluruh tombol aksi seragam seperti Booking List): tampilannya kini ⋮ (.aksi-btn) yang
  // membuka menu ber-ikon (MugenUI.tombolAksi), bukan lagi link teks. `itemAwal` (opsional) = item menu tambahan
  // yang ditaruh SEBELUM item Hapus/Batalkan (mis. "Koreksi" pada baris transaksi).
  function tombolAksi({ label, title, confirmTitle, confirmMessage, hapusUrl, hapusBody, pesanSukses, onSelesai }, itemAwal = []) {
    return MugenUI.tombolAksi((btn) => [
      ...itemAwal,
      {
        label,
        icon: label === "Batalkan" ? MugenIcons.xCircle : MugenIcons.tempatSampah,
        danger: true,
        onClick: async () => {
          const ok = await MugenUI.confirmModal({
            title: confirmTitle,
            message: confirmMessage,
            confirmText: "Ya, Lanjutkan",
            cancelText: "Batal",
            danger: true,
          });
          if (!ok) return;
          try {
            // REVISI UI/UX Premium: spinner inline di tombol sendiri, bukan overlay layar penuh
            await MugenUI.withButtonLoading(btn, () => MugenApi.del(hapusUrl, hapusBody));
            MugenUI.toast(pesanSukses, "success", { force: true });
            if (onSelesai) {
              onSelesai();
            } else {
              // Baris tabel (<tr>) ATAU kartu accordion (.jk-acc, tampilan Owner/Admin) dibuang dari DOM.
              const baris = btn.closest("tr, .jk-acc");
              if (baris) baris.remove();
            }
          } catch (e) {
            MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
          }
        },
      },
    ]);
  }

  // PENGHAPUSAN Input Data Barber: `services` dulu selalu ikut dimuat di
  // pages/input_data.js (form Tambah/Koreksi Transaksi) -- di sini HANYA
  // dibutuhkan kalau tombol "✏ Koreksi" (lihat bukaModalKoreksi() di bawah)
  // benar-benar diklik, jadi fetch-nya lazy (sekali saja, di-cache module-
  // level) alih-alih ikut membebani pemuatan awal Rekap yang jauh lebih
  // sering dibuka.
  let _servicesPromise = null;
  function _ambilServices() {
    if (!_servicesPromise) _servicesPromise = MugenApi.get("/api/input-data/services", { useCache: true });
    return _servicesPromise;
  }

  // PENGHAPUSAN Input Data Barber: modal Koreksi Transaksi -- pola overlay/
  // box/modal-actions SAMA PERSIS MugenUI.confirmModal()/infoModal() (lihat
  // ui.js), dibuat lokal di sini (bukan di ui.js) karena isinya FORM
  // (tanggal/barber/qty per service/tips/catatan), bukan cuma teks/tombol.
  // Field & alur SAMA PERSIS form Koreksi lama di input_data.js -- endpoint
  // backend (GET/PUT /api/input-data/transaksi/{id}) TIDAK berubah.
  async function bukaModalKoreksi(transaksiId, { karyawanPromise, onSelesai }) {
    const overlay = MugenUI.el("div", { class: "modal-overlay" });
    const box = MugenUI.el("div", { class: "modal-box" });
    box.appendChild(MugenUI.el("h3", {}, `Koreksi Transaksi #${transaksiId}`));
    const body = MugenUI.el("div", { style: "text-align:left;" }, MugenUI.skeleton("card", { lines: 4 }));
    box.appendChild(body);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    function tutup() {
      overlay.classList.add("closing");
      setTimeout(() => overlay.remove(), 120);
    }
    overlay.addEventListener("click", (e) => { if (e.target === overlay) tutup(); });

    let transaksi, services, barbersOnly;
    try {
      [transaksi, services, { barbersOnly }] = await Promise.all([
        MugenApi.get(`/api/input-data/transaksi/${transaksiId}`),
        _ambilServices(),
        karyawanPromise,
      ]);
    } catch (e) {
      body.innerHTML = "";
      body.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
      body.appendChild(MugenUI.el("div", { class: "modal-actions" },
        MugenUI.el("button", { type: "button", onclick: tutup }, "Tutup")));
      return;
    }

    body.innerHTML = "";
    const inputTanggal = MugenUI.el("input", { type: "date", value: transaksi.tanggal });
    const selBarber = MugenUI.el("select");
    for (const b of barbersOnly) selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
    selBarber.value = String(transaksi.barber_id);
    const itemInputs = {}; // service_id -> input jumlah
    const itemsAwal = {};
    for (const it of transaksi.items) itemsAwal[it.service_id] = it.jumlah;
    const serviceRows = services.map((s) => {
      const inp = MugenUI.el("input", {
        type: "number", min: "0", placeholder: "—", style: "max-width:90px;",
        value: itemsAwal[s.id] ? MugenUI.nilaiTampilAngka(itemsAwal[s.id]) : "",
      });
      // PERMINTAAN Owner: pakai keypad angka custom yang sudah ada
      // (MugenUI.attachNumericKeypad(), dipakai POS untuk Tips/Uang
      // Cash) -- di HP (touch) keyboard OS diganti keypad angka custom
      // milik aplikasi sendiri, konsisten dengan form lain. Jumlah per-
      // service BUKAN nominal Rupiah, jadi TANPA opts.rupiah (angka
      // polos, bukan "Rp ...").
      MugenUI.attachNumericKeypad(inp);
      itemInputs[s.id] = inp;
      // BUGFIX "form goyang-goyang/overflow horizontal di HP" (PERMINTAAN
      // Owner): `.row > * { min-width: 140px }` (style.css, dipakai filter
      // bar lain) ikut membebani KEDUA div ini (flex:2 & flex:0 0 100px
      // TIDAK cukup, min-width menang di atas flex-basis) -- baris 2
      // kolom (nama service panjang + input qty sempit) jadi butuh ruang
      // lebih lebar dari layar HP sempit. min-width:0 eksplisit di sini
      // (inline style menang atas class) mengembalikan lebar sesuai
      // flex-basis yang dimaksud.
      return MugenUI.el("div", { class: "row", style: "align-items:center;" }, [
        MugenUI.el("div", { style: "flex:2;min-width:0;" }, `${s.nama} (${MugenUI.formatRupiah(s.harga)})`),
        MugenUI.el("div", { style: "flex:0 0 90px;min-width:0;" }, inp),
      ]);
    });
    const inputTips = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: MugenUI.nilaiTampilAngka(transaksi.tips) });
    MugenUI.attachNumericKeypad(inputTips, { rupiah: true });
    const inputCatatan = MugenUI.el("input", { type: "text", placeholder: "Opsional", value: transaksi.catatan || "" });
    const formError = MugenUI.el("div", { class: "login-error" });
    const btnSimpan = MugenUI.el("button", { type: "button", class: "btn-primary" }, "Simpan Koreksi");
    const btnBatal = MugenUI.el("button", { type: "button" }, "Batal");

    body.appendChild(MugenUI.el("label", {}, "Tanggal"));
    body.appendChild(inputTanggal);
    body.appendChild(MugenUI.el("label", {}, "Barber"));
    body.appendChild(MugenUI.selectIcon(MugenIcons.karyawan, selBarber));
    body.appendChild(MugenUI.el("label", {}, "Service & Jumlah"));
    for (const row of serviceRows) body.appendChild(row);
    body.appendChild(MugenUI.el("label", {}, "Tips (Rp)"));
    body.appendChild(inputTips);
    body.appendChild(MugenUI.el("label", {}, "Catatan"));
    body.appendChild(inputCatatan);
    body.appendChild(formError);
    box.appendChild(MugenUI.el("div", { class: "modal-actions" }, [btnBatal, btnSimpan]));

    btnBatal.addEventListener("click", tutup);
    btnSimpan.addEventListener("click", async () => {
      formError.textContent = "";
      const items = Object.entries(itemInputs)
        .map(([service_id, inp]) => ({ service_id: Number(service_id), jumlah: Number(inp.value) || 0 }))
        .filter((it) => it.jumlah > 0);
      if (items.length === 0) { formError.textContent = "Minimal satu service harus diisi jumlahnya."; return; }
      try {
        const hasil = await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put(`/api/input-data/transaksi/${transaksiId}`, {
          tanggal: inputTanggal.value, barber_id: Number(selBarber.value), items,
          // PERMINTAAN Owner (keypad angka custom): inputTips.value SEKARANG
          // berformat "Rp ..." (attachNumericKeypad({rupiah:true})) -- WAJIB
          // dibaca lewat MugenUI.parseAngka(), bukan Number() (akan selalu
          // NaN/0 kalau langsung Number() dipanggil pada string berformat).
          tips: MugenUI.parseAngka(inputTips.value) || 0, catatan: inputCatatan.value || null,
        }));
        MugenUI.toast("Transaksi dikoreksi.", "success");
        tutup();
        // BUGFIX "Rekap masih refresh penuh saat Koreksi" (PERMINTAAN Owner):
        // SEBELUMNYA onSelesai(hasil) langsung diserahkan baris transaksi
        // MENTAH (database.get_transaksi(), bukan bentuk baris Rekap yang
        // sudah dihitung komisi/pendapatan/uang-harian), jadi pemanggil
        // (renderTransaksi()) tidak bisa menyuntik apa pun -- cuma bisa
        // load() ulang (fetch+skeleton penuh). Pola SAMA PERSIS
        // bukaModalTambah() di atas: ambil dulu bentuk baris Rekap siap-
        // pakai lewat endpoint yang sama dipakai suntik POS, baru serahkan
        // ke onSelesai.
        if (onSelesai) {
          MugenApi.get(`/api/rekap/transaksi/baris/${transaksiId}`).then(onSelesai).catch(() => onSelesai(null));
        }
      } catch (e) {
        formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });
  }

  // FITUR "+ Tambah Transaksi" (PERMINTAAN Owner): untuk transaksi walk-in
  // yang beneran kelewat tidak diinput sama sekali di hari itu (BEDA dari
  // Koreksi di atas yang mengedit baris yang SUDAH ADA) -- bentuknya
  // SENGAJA dibuat mirip bukaModalKoreksi() di atas (field yang sama).
  // Dikirim dengan `susulan: true` supaya backend (routers/input_data.py::
  // tambah_transaksi()) tidak menolak walau tanggalnya sudah terpakai
  // mode POS/Manual Customer hari itu -- TAPI (REVISI PERMINTAAN Owner)
  // submit ini MENGGANTI TOTAL seluruh baris transaksi barber+tanggal
  // itu (apa pun sumbernya), BUKAN menambah di samping yang sudah ada --
  // lihat db.ganti_transaksi_barber_hari(). Supaya admin tidak tidak
  // sengaja menghapus data yang sudah benar, begitu Barber & Tanggal
  // SAMA-SAMA terisi, form ini PRE-FILL otomatis dari GET
  // /transaksi-gabungan (gabungan SEMUA baris yang sudah ada untuk
  // kombinasi itu) -- admin tinggal MENAMBAHKAN yang kelewat di form
  // yang SAMA, baris hasilnya ditandai sumber="manual_susulan", tetap
  // boleh di-Koreksi/Hapus seperti baris manual biasa (TIDAK masuk
  // SUMBER_TERKELOLA_OTOMATIS di bawah).
  async function bukaModalTambah({ karyawanPromise, onSelesai }) {
    const overlay = MugenUI.el("div", { class: "modal-overlay" });
    const box = MugenUI.el("div", { class: "modal-box" });
    box.appendChild(MugenUI.el("h3", {}, "Tambah Transaksi Susulan"));
    const body = MugenUI.el("div", { style: "text-align:left;" }, MugenUI.skeleton("card", { lines: 4 }));
    box.appendChild(body);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    function tutup() {
      overlay.classList.add("closing");
      setTimeout(() => overlay.remove(), 120);
    }
    overlay.addEventListener("click", (e) => { if (e.target === overlay) tutup(); });

    let services, barbersOnly;
    try {
      [services, { barbersOnly }] = await Promise.all([_ambilServices(), karyawanPromise]);
    } catch (e) {
      body.innerHTML = "";
      body.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
      body.appendChild(MugenUI.el("div", { class: "modal-actions" },
        MugenUI.el("button", { type: "button", onclick: tutup }, "Tutup")));
      return;
    }

    body.innerHTML = "";
    body.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-top:-4px;" },
      "Untuk transaksi walk-in yang kelewat tidak diinput sama sekali di hari itu. Simpan akan MENGGANTI TOTAL seluruh transaksi barber ini pada tanggal yang dipilih (bukan menambah di samping yang sudah ada) -- data yang sudah tercatat otomatis dimuat di bawah begitu Barber & Tanggal dipilih."));
    const inputTanggal = MugenUI.el("input", { type: "date", value: MugenUI.isoHariIniWib() });
    const selBarber = MugenUI.el("select", {}, MugenUI.el("option", { value: "" }, "-- Pilih Barber --"));
    for (const b of barbersOnly) selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
    const itemInputs = {}; // service_id -> input jumlah
    const serviceRows = services.map((s) => {
      const inp = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", style: "max-width:90px;" });
      // PERMINTAAN Owner: pakai keypad angka custom yang sudah ada -- lihat
      // catatan lengkap di bukaModalKoreksi() (pola sama persis di sini).
      MugenUI.attachNumericKeypad(inp);
      itemInputs[s.id] = inp;
      // BUGFIX "form goyang-goyang/overflow horizontal di HP" -- lihat
      // catatan lengkap di bukaModalKoreksi() (pola sama persis di sini).
      return MugenUI.el("div", { class: "row", style: "align-items:center;" }, [
        MugenUI.el("div", { style: "flex:2;min-width:0;" }, `${s.nama} (${MugenUI.formatRupiah(s.harga)})`),
        MugenUI.el("div", { style: "flex:0 0 90px;min-width:0;" }, inp),
      ]);
    });
    const inputTips = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
    MugenUI.attachNumericKeypad(inputTips, { rupiah: true });
    const inputCatatan = MugenUI.el("input", { type: "text", placeholder: "Opsional, mis. \"Susulan lupa input\"" });
    const statusPrefill = MugenUI.el("div", { class: "subtitle", style: "margin:4px 0 0;" });
    const formError = MugenUI.el("div", { class: "login-error" });
    const btnSimpan = MugenUI.el("button", { type: "button", class: "btn-primary" }, "Simpan");
    const btnBatal = MugenUI.el("button", { type: "button" }, "Batal");

    body.appendChild(MugenUI.el("label", {}, "Tanggal"));
    body.appendChild(inputTanggal);
    body.appendChild(MugenUI.el("label", {}, "Barber"));
    body.appendChild(MugenUI.selectIcon(MugenIcons.karyawan, selBarber));
    body.appendChild(statusPrefill);
    body.appendChild(MugenUI.el("label", {}, "Service & Jumlah"));
    for (const row of serviceRows) body.appendChild(row);
    body.appendChild(MugenUI.el("label", {}, "Tips (Rp)"));
    body.appendChild(inputTips);
    body.appendChild(MugenUI.el("label", {}, "Catatan"));
    body.appendChild(inputCatatan);
    body.appendChild(formError);
    box.appendChild(MugenUI.el("div", { class: "modal-actions" }, [btnBatal, btnSimpan]));

    // FITUR Pre-fill (PERMINTAAN Owner, "biar lebih aman" -- supaya admin
    // tidak tidak sengaja menghapus data yang sudah benar, karena Simpan
    // MENGGANTI TOTAL): begitu Barber & Tanggal SAMA-SAMA terisi, ambil
    // gabungan baris yang sudah ada untuk kombinasi itu lewat
    // GET /transaksi-gabungan, isi ulang form ini dengan hasilnya.
    // `prefillToken` menghindari race kalau barber/tanggal diganti lagi
    // SEBELUM fetch sebelumnya selesai (hasil fetch basi diabaikan).
    let prefillToken = 0;
    async function muatPrefill() {
      for (const inp of Object.values(itemInputs)) inp.value = "";
      inputTips.value = "";
      inputCatatan.value = "";
      statusPrefill.textContent = "";
      if (!selBarber.value || !inputTanggal.value) return;
      const token = ++prefillToken;
      statusPrefill.textContent = "Memuat data yang sudah ada...";
      try {
        const qs = new URLSearchParams({ barber_id: selBarber.value, tanggal: inputTanggal.value });
        const hasil = await MugenApi.get(`/api/input-data/transaksi-gabungan?${qs}`);
        if (token !== prefillToken) return;
        for (const it of hasil.items) {
          if (itemInputs[it.service_id]) itemInputs[it.service_id].value = MugenUI.nilaiTampilAngka(it.jumlah);
        }
        // PERMINTAAN Owner (keypad angka custom): inputTips SEKARANG
        // berformat "Rp ..." (attachNumericKeypad({rupiah:true})) --
        // set .value langsung TIDAK memicu listener "input" milik
        // keypad itu, jadi format Rupiah-nya diterapkan manual di sini.
        if (hasil.tips) inputTips.value = MugenUI.formatRupiah(hasil.tips);
        if (hasil.catatan) inputCatatan.value = hasil.catatan;
        statusPrefill.textContent = hasil.ada_data
          ? "Data yang sudah tercatat untuk Barber & Tanggal ini sudah dimuat di atas -- tambahkan yang kelewat, lalu Simpan."
          : "Belum ada transaksi tercatat untuk Barber & Tanggal ini.";
      } catch (e) {
        if (token !== prefillToken) return;
        statusPrefill.textContent = "";
        formError.textContent = "Gagal memuat data yang sudah ada: " + (e.detail && e.detail.detail ? e.detail.detail : e.message);
      }
    }
    selBarber.addEventListener("change", muatPrefill);
    inputTanggal.addEventListener("change", muatPrefill);

    btnBatal.addEventListener("click", tutup);
    btnSimpan.addEventListener("click", async () => {
      formError.textContent = "";
      if (!selBarber.value) { formError.textContent = "Barber wajib dipilih."; return; }
      const items = Object.entries(itemInputs)
        .map(([service_id, inp]) => ({ service_id: Number(service_id), jumlah: Number(inp.value) || 0 }))
        .filter((it) => it.jumlah > 0);
      if (items.length === 0) { formError.textContent = "Minimal satu service harus diisi jumlahnya."; return; }
      try {
        const hasil = await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.post("/api/input-data/transaksi", {
          tanggal: inputTanggal.value, barber_id: Number(selBarber.value), items,
          // PERMINTAAN Owner (keypad angka custom): lihat catatan di
          // bukaModalKoreksi() -- inputTips.value berformat "Rp ...",
          // WAJIB dibaca lewat MugenUI.parseAngka().
          tips: MugenUI.parseAngka(inputTips.value) || 0, catatan: inputCatatan.value || null, susulan: true,
        }));
        MugenUI.toast("Transaksi barber ini pada tanggal tersebut diperbarui.", "success");
        tutup();
        // FITUR "Rekap tidak refresh, cuma diam-diam diperbarui" (PERMINTAAN
        // Owner, pola SAMA pos.js::suntikKeRekap()): `hasil` di atas baris
        // transaksi MENTAH (database.get_transaksi()), BUKAN bentuk baris
        // Rekap yang sudah dihitung (komisi/pendapatan/uang harian/dst) --
        // ambil dulu bentuk yang benar lewat endpoint yang sama dipakai
        // suntik POS, baru serahkan ke onSelesai (pemanggil di
        // renderTransaksi() yang tahu cara menyuntik+render ulang instan).
        if (onSelesai) {
          MugenApi.get(`/api/rekap/transaksi/baris/${hasil.id}`).then(onSelesai).catch(() => onSelesai(null));
        }
      } catch (e) {
        formError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });
  }

  async function render(root) {
    const user = MugenState.getUser();
    const isAdmin = user.role === "admin" || user.role === "staff";
    const today = new Date();

    // REVISI Hak Akses Granular: kolom "Aksi" (Hapus Transaksi/Reimburse/
    // Keterangan Libur/Gaji Non-Barber, Batalkan Kasbon) di tab Rekap >
    // Transaksi DULU hanya tampil untuk Owner -- sekarang Staff yang
    // Role-nya diberi izin terkait JUGA bisa melihat tombolnya,
    // masing-masing jenis baris dicek lewat key izin yang SAMA PERSIS
    // dipakai endpoint backend-nya (lihat routers/input_data.py::
    // hapus_transaksi()/batalkan_libur() -- "izin_input_data_hapus",
    // routers/reimburse.py::hapus_reimburse_dari_rekap() -- "izin_reimburse_
    // hapus", routers/kasbon.py::batalkan_pembayaran() -- "izin_kasbon",
    // routers/data_non_barber.py::hapus_data_non_barber() -- "izin_data_
    // non_barber_hapus"). Kolom
    // itu sendiri TETAP tidak pernah tampil untuk Barber (!isAdmin) --
    // konsep "Aksi" administratif ini tidak relevan untuk mereka.
    const bolehHapusTransaksi = isAdmin && (await MugenMenuAccess.has("izin_input_data_hapus"));
    // PENGHAPUSAN Input Data Barber: tombol "✏ Koreksi" (dulu di menu Input
    // Data, mode "Input Data Barber", sekarang dihapus) dipindah ke sini --
    // izin SAMA PERSIS dipakai endpoint backend-nya (routers/input_data.py::
    // koreksi_transaksi(), "izin_input_data_kelola"), TERPISAH dari izin
    // Hapus di atas (kelola != hapus).
    const bolehKoreksiTransaksi = isAdmin && (await MugenMenuAccess.has("izin_input_data_kelola"));
    const bolehHapusReimburse = isAdmin && (await MugenMenuAccess.has("izin_reimburse_hapus"));
    const bolehBatalKasbon = isAdmin && (await MugenMenuAccess.has("izin_kasbon"));
    const bolehHapusNonBarber = isAdmin && (await MugenMenuAccess.has("izin_data_non_barber_hapus"));
    const bolehLihatKolomAksi = isAdmin;

    root.innerHTML = "";
    const judulRekap = MugenUI.pageTitle("Rekap", MugenIcons.rekap);
    root.appendChild(judulRekap);
    // PERMINTAAN Owner ("tombol Tambah Transaksi dipindahkan & disembunyikan
    // di balik ikon judul Rekap -- klik ikon itu fungsinya sama seperti
    // tombol Tambah Transaksi"): ikon di sebelah judul "Rekap" (dekoratif
    // sebelumnya) SEKARANG jadi pemicu modal Tambah Transaksi untuk user
    // yang punya izin (bolehKoreksiTransaksi, SAMA PERSIS gerbang link
    // "Tambah Transaksi" lama) -- berfungsi dari tab mana pun (bukan cuma
    // tab Transaksi), karena bukaModalTambah()/karyawanPromise/
    // gantiBarisTransaksi() semuanya sudah di scope render() ini (bukan
    // renderTransaksi()). Kalau tab Transaksi sedang aktif, tabel-nya ikut
    // diperbarui lewat renderBody() (re-render ulang tab aktif, membaca
    // cache yang sudah disuntik gantiBarisTransaksi() kalau cocok filter,
    // atau fresh-fetch kalau tidak -- lihat load() masing-masing tab).
    if (bolehKoreksiTransaksi) {
      const ikonJudul = judulRekap.querySelector(".page-title-icon");
      if (ikonJudul) {
        ikonJudul.classList.add("page-title-icon--clickable");
        ikonJudul.setAttribute("title", "Tambah Transaksi");
        ikonJudul.setAttribute("role", "button");
        ikonJudul.setAttribute("tabindex", "0");
        const bukaTambah = () => bukaModalTambah({
          karyawanPromise,
          onSelesai: (barisRekap) => {
            if (barisRekap) gantiBarisTransaksi(barisRekap);
            renderBody();
          },
        });
        ikonJudul.addEventListener("click", bukaTambah);
        ikonJudul.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bukaTambah(); }
        });
      }
    }

    // AUDIT Hak Akses Menu (permintaan Owner): "Tidak Ada Akses" -- HANYA
    // pesan kosong, tanpa tab/data apa pun (MugenMenuAccess.get() selalu
    // balas "write" untuk Owner & Barber, jadi gate ini efektifnya HANYA
    // berlaku untuk 'staff').
    if ((await MugenMenuAccess.get("rekap")) === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }

    // REVISI UI/UX Premium: MugenUI.tabs() (indikator geser halus otomatis)
    // menggantikan tabBar/renderTabs manual.
    // PERMINTAAN Owner (Rekap khusus akun Barber -- foto referensi "1 layar
    // sederhana"): tab "Bulanan" DIHAPUS total untuk Barber (bukan
    // disembunyikan) -- karena Barber sebelumnya HANYA punya tab Transaksi+
    // Bulanan (Pengeluaran sudah admin-only), hasil akhirnya Barber jadi
    // TIDAK ADA tab bar sama sekali (cuma satu halaman, Transaksi). tabsCtl
    // sendiri jadi murni admin-only (tab "Bulanan" TETAP ada untuk Owner/
    // Admin/Staff, tidak disentuh).
    const tabItems = isAdmin ? [
      { key: "Transaksi", label: "Transaksi" },
      { key: "Bulanan", label: "Bulanan" },
      { key: "Pengeluaran", label: "Pengeluaran" },
    ] : [];
    const body = MugenUI.el("div");
    const tabsCtl = isAdmin ? MugenUI.tabs(tabItems, { onChange: renderBody }) : null;
    if (tabsCtl) root.appendChild(tabsCtl.bar);
    root.appendChild(body);
    if (tabsCtl) requestAnimationFrame(tabsCtl.moveIndicator);

    // Rekap Bulanan murni perhitungan komisi/tips/uang harian jasa potong
    // rambut -- TETAP khusus Barber (barbersOnly). Rekap Transaksi
    // menampilkan/memfilter SELURUH karyawan (barbersOnly + Kasir/OB/Kru,
    // lewat karyawanAll) sesuai permintaan revisi Karyawan Non-Barber --
    // barber non-barber otomatis tidak akan pernah punya baris transaksi
    // (Input Data tidak pernah membiarkan itu dibuat untuk non-barber),
    // jadi filter itu valid, hanya hasilnya kosong.
    let barbersOnly = [];
    let karyawanAll = [];
    // PERBAIKAN PERFORMA (keluhan Owner: menu Rekap terasa ada jeda):
    // SEBELUMNYA fetch Barber+Karyawan ini di-await DULU di sini, SEBELUM
    // renderBody() (akhir fungsi ini) sempat dipanggil sama sekali --
    // artinya WALAU data tabel Transaksi/Bulanan/Pengeluaran-nya sendiri
    // sudah bisa tampil INSTAN dari cache (_cacheTerakhir/
    // halamanPerluRefresh di atas), halaman tetap menunggu SATU round-trip
    // jaringan tambahan (fetch dropdown filter ini) lebih dulu -- BERURUTAN
    // (serial) dengan fetch data tabel, padahal daftar ini TIDAK PERNAH jadi
    // prasyarat data tabel (filter default "Semua Barber/Karyawan" tidak
    // butuh daftar namanya sudah siap). Sekarang fetch-nya TIDAK di-await di
    // sini -- dibiarkan jalan di belakang layar (Promise disimpan di
    // `karyawanPromise`), renderBody() langsung dipanggil tanpa menunggu
    // (lihat akhir fungsi ini) -- begitu Promise ini selesai, opsi dropdown
    // yang SUDAH terlanjur dirender (lihat filterBar() di bawah) disisipi
    // opsi barunya DI TEMPAT (select yang sudah ada, tanpa render ulang).
    const karyawanPromise = isAdmin
      ? Promise.all([
          MugenApi.get("/api/input-data/barbers", { useCache: true }),
          MugenApi.get("/api/input-data/karyawan", { useCache: true }),
        ])
          .then(([b, k]) => {
            barbersOnly = b;
            karyawanAll = k;
            return { barbersOnly: b, karyawanAll: k };
          })
          .catch(() => ({ barbersOnly: [], karyawanAll: [] })) // filter tetap opsional kalau gagal dimuat
      : Promise.resolve({ barbersOnly: [], karyawanAll: [] });

    // PERMINTAAN Owner (Redesain Rekap, "CARD FILTER TRANSAKSI"): dibungkus
    // satu kartu ("Filter") dengan grid responsif (3 kolom desktop, 2
    // tablet, 1 kolom HP -- lihat .rekap-filter-grid di style.css), BUKAN
    // lagi .row flex datar seperti sebelumnya. selBulan/selTahun/selBarber
    // & seluruh logikanya (termasuk opsi karyawan yang disisipi async)
    // TIDAK berubah sama sekali -- murni pembungkus tampilannya.
    function filterBar({ withBarber = true, ambilDaftarDari = (hasil) => hasil.barbersOnly, labelSemua = "Semua Barber" } = {}) {
      const selBulan = MugenUI.el("select");
      for (let m = 1; m <= 12; m++) selBulan.appendChild(MugenUI.el("option", { value: String(m) }, MugenUI.namaBulan(m)));
      selBulan.value = String(today.getMonth() + 1);
      const selTahun = MugenUI.el("select");
      for (let y = today.getFullYear() - 2; y <= today.getFullYear() + 1; y++) selTahun.appendChild(MugenUI.el("option", { value: String(y) }, String(y)));
      selTahun.value = String(today.getFullYear());
      const selBarber = withBarber && isAdmin ? MugenUI.el("select") : null;
      if (selBarber) {
        selBarber.appendChild(MugenUI.el("option", { value: "" }, labelSemua));
        // Opsi barber/karyawan disisipi ASINKRON begitu karyawanPromise
        // selesai -- tabel di atas TIDAK PERNAH menunggu ini.
        karyawanPromise.then((hasil) => {
          for (const b of ambilDaftarDari(hasil)) {
            selBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
          }
        });
      }
      // PERMINTAAN Owner ("hilangkan tulisan Bulan/Tahun/Karyawan di atas
      // dropdown, biar kartu bisa kecil lagi"): label teks eksplisit yang
      // sempat ditambahkan di Redesain sebelumnya DIHAPUS -- ikon di
      // selectIcon() sudah cukup jadi penanda, sama seperti sebelum
      // Redesain Card Based Layout.
      const grid = MugenUI.el("div", { class: "rekap-filter-grid" }, [
        MugenUI.selectIcon(MugenIcons.calendar, selBulan),
        MugenUI.selectIcon(MugenIcons.calendar, selTahun),
        ...(selBarber ? [MugenUI.selectIcon(MugenIcons.karyawan, selBarber)] : []),
      ]);
      // PERMINTAAN Owner (tab Bulanan/Pengeluaran: "tidak perlu kartu
      // Laporan PDF, ganti ikon print saja"): header kartu Filter dibuat
      // satu baris (h2 + slot kosong di kanan) supaya pemanggil yang
      // perlu (renderBulanan/renderPengeluaran) bisa menyisipkan tombol
      // ikon print langsung di sini, TANPA kartu terpisah lagi. Tab
      // Transaksi tidak menambahkan apa pun ke `filterHeaderRow` --
      // tampilannya identik seperti sebelumnya (h2 "Filter" sendirian).
      const filterHeaderRow = MugenUI.el("div", { class: "rekap-card-header" }, [
        MugenUI.el("h2", {}, "Filter"),
      ]);
      const filterCard = MugenUI.el("div", { class: "card rekap-card" }, [
        filterHeaderRow,
        grid,
      ]);
      return { filterCard, filterHeaderRow, selBulan, selTahun, selBarber };
    }

    // FITUR "Muat Bertahap" (PERMINTAAN Owner -- tab Bulanan/Pengeluaran
    // jangan rebutan jalur ke server bersamaan dengan tab Transaksi yang
    // masih memuat sisa satu bulan di belakang layar): dipegang di scope
    // render() ini (bukan modul-level) supaya reset bersih setiap kali
    // halaman Rekap dibuka ulang. renderTransaksi()::load() membuat Promise
    // BARU di awal SETIAP pemanggilannya (termasuk jalur cache-instan) dan
    // menyelesaikannya begitu tab itu selesai (apa pun hasilnya) --
    // renderBulanan()/renderPengeluaran()::load() menunggu Promise ini
    // SEBELUM memulai fetch jaringannya sendiri (bukan sebelum cek cache
    // sendiri -- kalau tab itu sudah punya cache instan, tidak perlu
    // menunggu apa pun). Kalau tab Transaksi belum pernah disentuh sama
    // sekali, Promise ini tetap ter-resolve dari awal (lihat nilai awal di
    // bawah) -- Bulanan/Pengeluaran TIDAK menunggu sesuatu yang tidak
    // pernah akan terjadi.
    let _transaksiLoadSelesai = Promise.resolve();

    // PERMINTAAN Owner (pemuatan tab Transaksi harus DILANJUTKAN, bukan diulang dari awal): kalau user pindah ke
    // tab lain saat tab Transaksi masih memuat lalu kembali, tampilan Transaksi yang baru "menumpang" pada sesi
    // muat yang SAMA (data bertahap yang sudah terkumpul ditampilkan langsung, hasil berikutnya diarahkan ke
    // tampilan baru) -- TIDAK ada fetch baru. Dipegang di scope render() (hidup selama halaman Rekap terbuka).
    // { url, berjalan, batal, fullSelesai, akumulasi, cepatTampil, selesaiPromise, pemirsa:{tampil,selesaikanRing,galat} }
    let _sesiMuatTransaksi = null;

    async function renderBody() {
      body.innerHTML = "";
      if (!isAdmin) { await renderTransaksi(); return; }
      if (tabsCtl.active === "Transaksi") await renderTransaksi();
      else if (tabsCtl.active === "Bulanan") await renderBulanan();
      else await renderPengeluaran();
    }

    async function renderTransaksi() {
      // REDESAIN Cetak PDF (PERMINTAAN Owner, pilihan "A"): dropdown Karyawan
      // SEKARANG HANYA untuk PDF (dipindah ke dalam bottom sheet Cetak PDF),
      // TIDAK lagi memfilter daftar transaksi di layar -- daftar selalu
      // menampilkan semua karyawan. Karena itu variabelnya diganti nama
      // jadi `selBarberPdf` dan TIDAK dipakai load()/Koreksi di bawah.
      const { filterCard, selBulan, selTahun, selBarber: selBarberPdf } = filterBar({ ambilDaftarDari: (hasil) => hasil.karyawanAll, labelSemua: "Semua Karyawan" });

      // Periode tanggal TAMBAHAN khusus untuk cetak PDF (filter Bulan+Tahun
      // di atas untuk tampilan layar TIDAK berubah) -- kalau diisi,
      // menggantikan Bulan+Tahun sebagai periode PDF supaya bisa cetak
      // rentang custom (mis. per 2 minggu), default kosong (pakai Bulan+
      // Tahun seperti biasa). REDESAIN (PERMINTAAN Owner): SATU Date Range
      // Picker (MugenUI.dateRangePicker(), satu komponen kalender pilih
      // mulai+akhir) menggantikan dua <input type=date> terpisah --
      // getValue() mengembalikan ISO (YYYY-MM-DD) PERSIS seperti
      // inputDariTanggal.value/inputSampaiTanggal.value sebelumnya, jadi
      // qs yang dikirim ke backend di bawah TIDAK berubah sama sekali.
      const rangePdf = MugenUI.dateRangePicker();
      // Jenis Laporan (Perbaikan Alur Cetak PDF): "Rekap Detail" = format
      // lama (satu baris per transaksi/hari, TIDAK berubah), "Rekap
      // Periode (Ringkasan)" = BARU, satu baris per karyawan untuk seluruh
      // periode -- lihat laporan_pdf.buat_pdf_rekap_transaksi_ringkasan().
      const selJenisLaporan = MugenUI.el("select", {}, [
        MugenUI.el("option", { value: "detail" }, "Rekap Detail"),
        MugenUI.el("option", { value: "ringkasan" }, "Rekap Periode (Ringkasan)"),
      ]);
      // Periode efektif yang dipakai NAMA FILE (murni tampilan nama file --
      // parameter yang DIKIRIM ke server tetap lewat qs di bawah, TIDAK
      // berubah): kalau Periode PDF custom diisi, pakai apa adanya; kalau
      // tidak, diturunkan dari Bulan+Tahun yang aktif (tanggal 1 s.d. hari
      // terakhir bulan itu).
      function periodeUntukNamaFile() {
        const { mulai: m, selesai: s } = rangePdf.getValue();
        if (m && s) return { mulai: m, selesai: s };
        const tahun = Number(selTahun.value), bulan = Number(selBulan.value);
        const hariTerakhir = new Date(tahun, bulan, 0).getDate();
        const dua = (n) => String(n).padStart(2, "0");
        return {
          mulai: `${tahun}-${dua(bulan)}-01`,
          selesai: `${tahun}-${dua(bulan)}-${dua(hariTerakhir)}`,
        };
      }

      function namaFilePdf() {
        const jenisLabel = selJenisLaporan.value === "ringkasan" ? "Rekap Periode" : "Rekap Harian";
        const karyawan = selBarberPdf && selBarberPdf.value
          ? (karyawanAll.find((k) => String(k.id) === selBarberPdf.value) || {}).nama || "Karyawan"
          : "Semua Karyawan";
        const { mulai, selesai } = periodeUntukNamaFile();
        const tanggalLabel = mulai === selesai
          ? MugenUI.namaTanggalIndo(mulai)
          : `${MugenUI.namaTanggalIndo(mulai)} - ${MugenUI.namaTanggalIndo(selesai)}`;
        return MugenUI.namaFileAman(`${jenisLabel} ${karyawan} ${tanggalLabel}.pdf`);
      }

      // REDESAIN Cetak PDF (PERMINTAAN Owner, foto referensi): kartu
      // "Pengaturan Laporan PDF" DIHAPUS total (semua role). Periode default
      // = bulan berjalan (langsung terisi "1 Des - 31 Des 2026" di sheet).
      // periodeUntukNamaFile() (function declaration, ter-hoist) otomatis
      // fallback ke selBulan/selTahun karena rangePdf masih kosong di sini.
      {
        const { mulai: dm, selesai: ds } = periodeUntukNamaFile();
        rangePdf.setValue(dm, ds);
      }

      // Tombol "Cetak PDF" di header "Daftar Transaksi" -> bottom sheet.
      // computeOptions dipanggil SAAT tombol di dalam sheet ditekan, supaya
      // nilai kontrol terkini yang dipakai (sama seperti pola sebelumnya).
      const btnCetakPdf = tombolBukaSheetCetakPdf({
        rangePicker: rangePdf,
        selJenis: selJenisLaporan,
        selKaryawan: selBarberPdf, // null untuk Barber (tidak ada filter karyawan)
        computeOptions: () => {
          const qs = new URLSearchParams();
          const { mulai: m, selesai: s } = rangePdf.getValue();
          if (m && s) {
            qs.set("tanggal_mulai", m);
            qs.set("tanggal_selesai", s);
          } else {
            qs.set("tahun", selTahun.value);
            qs.set("bulan", selBulan.value);
          }
          if (selBarberPdf && selBarberPdf.value) qs.set("barber_id", selBarberPdf.value);
          qs.set("jenis", selJenisLaporan.value);
          return {
            generate: () => MugenApi.fetchBlob(`/api/rekap/transaksi/pdf?${qs}`),
            filename: namaFilePdf(),
          };
        },
      });

      const tableWrap = MugenUI.el("div");
      // PERMINTAAN Owner ("hilangkan kartu filter pada rekap", "hilangkan
      // filter bulan tahun"): filterCard TIDAK PERNAH di-append ke body
      // untuk SEMUA role (Barber & Owner/Admin/Staff) -- bukan di-hide lewat
      // CSS, elemen itu memang tidak pernah masuk DOM. selBulan/selTahun di
      // dalamnya TETAP dibangun (dipakai internal untuk query tabel + nama
      // file PDF, nilainya tetap default bulan berjalan). selBarber
      // (Karyawan) -- SATU-SATUNYA filter yang dipertahankan Owner -- sudah
      // DIPINDAH ke kartu Pengaturan Laporan PDF (lihat pdfCard di atas),
      // jadi dropdown-nya tetap tampil & berfungsi, hanya wadahnya pindah.
      body.appendChild(tableWrap);

      // REVISI UI/UX (PERMINTAAN Owner, Pola B): loading ring besar di
      // tengah tableWrap begitu load() mulai -> pindah+mengecil ke
      // SEBELAH TEKS "Daftar Transaksi" (BUKAN rata kanan kartu -- lihat
      // `judulKiri` di renderDenganData() di bawah, sub-row flex khusus
      // berisi h2+ring supaya keduanya menempel, terpisah dari badge
      // "X Data" yang tetap rata kanan lewat cardHeader) begitu data
      // bertahap PERTAMA muncul (FITUR "Muat Satu-Satu" ATAU fetch satu-
      // bulan-penuh, mana pun duluan) -> capai 100% lalu dilepas begitu
      // fetch satu-bulan-penuh (otoritatif) selesai. `judulKiri` dibangun
      // ULANG dari nol SETIAP kali renderDenganData() dipanggil (termasuk
      // tiap probe tanggal yang menyusul) -- ring yang SAMA di-reparent ke
      // judulKiri BARU tiap kali (instan, TANPA animasi ulang -- posisi
      // visualnya selalu sama persis, cuma identitas DOM-nya yang
      // berubah), animasi FLIP hanya terjadi SEKALI (perpindahan pertama
      // dari tengah).
      let _ringLoadingTransaksi = null;
      let _ringTransaksiSudahPindah = false;
      // BUGFIX (PERMINTAAN Owner, "data belum full tapi user berpindah
      // tanggal, saat data full user dipaksa pindah ke tanggal terakhir"):
      // SEBELUMNYA slideIndex (tanggal pagination yang sedang aktif) murni
      // variabel LOKAL di dalam renderDenganData(), dihitung ULANG dari nol
      // (default ke hari ini/terakhir sebelum hari ini) SETIAP kali fungsi
      // itu dipanggil -- termasuk tiap probe "Muat Satu-Satu" yang menyusul,
      // DAN setelah Hapus/Koreksi berhasil. Akibatnya navigasi manual user
      // ke tanggal lain selalu tertimpa begitu renderDenganData() dipanggil
      // ulang. Dipindah jadi variabel di level renderTransaksi() ini (hidup
      // lintas pemanggilan renderDenganData()) -- null berarti "belum pernah
      // dinavigasi manual, pakai default", diisi begitu user navigasi lewat
      // panah/nomor pagination, dan DIRESET ke null cuma saat filter Bulan/
      // Tahun benar-benar diganti (lihat listener di bawah) -- konteks
      // tanggal yang lama memang sudah tidak relevan untuk bulan yang baru
      // dipilih (jumlah hari beda, "hari ini" jadi acuan beda). Ganti
      // filter Karyawan SENGAJA TIDAK ikut mereset -- himpunan tanggal
      // (1..akhir bulan) sama persis terlepas karyawan mana yang dipilih,
      // jadi tanggal yang sedang dilihat tetap valid & lebih enak
      // dipertahankan (user cuma ganti "siapa", bukan "tanggal berapa").
      let _tanggalDipilihUser = null;
      // true HANYA setelah user menavigasi tanggal sendiri (panah/nomor halaman). Selama false, tanggal default
      // dihitung ulang setiap data bertambah (mis. data hari ini baru tiba di tengah pemuatan bertahap).
      let _tanggalManual = false;
      function _taruhRingTransaksiDiHeader(headerRow) {
        if (!_ringLoadingTransaksi) return;
        if (!_ringTransaksiSudahPindah) {
          _ringTransaksiSudahPindah = true;
          MugenUI.pindahkanLoadingKeSamping(_ringLoadingTransaksi, headerRow, 24);
        } else {
          headerRow.appendChild(_ringLoadingTransaksi.el);
        }
      }
      function _selesaikanRingTransaksi() {
        if (!_ringLoadingTransaksi) return;
        const ring = _ringLoadingTransaksi;
        _ringLoadingTransaksi = null;
        ring.selesaikan(() => ring.el.remove());
      }
      // FITUR "+ Tambah Transaksi" (PERMINTAAN Owner): link teks yang
      // SEBELUMNYA ada di sini (sejajar baris pagination) sudah DIPINDAH
      // ke ikon judul "Rekap" (lihat render() -- klik ikon di sebelah
      // judul halaman sekarang fungsinya sama persis) -- disembunyikan
      // dari sini supaya tidak menonjol/dobel.

      function renderDenganData(data) {
        // BUGFIX Scroll Jump (laporan Owner): bangun seluruh isi baru DULU
        // (TANPA menyentuh tableWrap), baru pasang SEKALI lewat
        // replaceChildren() di titik keluar fungsi ini -- innerHTML=""+
        // appendChild lama mengosongkan tableWrap sesaat, memicu browser
        // meng-clamp scrollTop .content turun/ke atas saat tinggi
        // kontainer sempat menyusut (akar masalah SAMA dengan Booking
        // List, lihat tampilkanRows() di booking.js).
        const elemenBaru = [];
        if (data.__offline) elemenBaru.push(MugenUI.offlineBanner(data.__cachedAt));
        const rows = Array.isArray(data) ? data : [];
          // Ket.: baris "libur" MURNI tetap badge pil (persis seperti
          // sebelumnya, tidak berubah). Jenis lain (catatan Input Data,
          // Reimburse/Kasbon/Gaji Non-Barber) bisa berisi lebih dari satu
          // informasi sekaligus (dipisah "; ") -- ditampilkan satu baris per
          // informasi (MugenUI.keteranganCell()), bukan digabung jadi satu
          // baris. Dipakai KEDUA susunan kolom (Owner/Admin & Barber) di
          // bawah, jadi diekstrak supaya tidak dobel.
          const kolomKet = {
            key: "keterangan", label: "Ket.", format: (v, r) => {
              if (!v) return "-";
              if (r.tipe === "libur") {
                // PERMINTAAN OWNER: "Libur ⚠️" (diambil dari kuota Cuti/Izin
                // karena kuota Libur bulanan habis) / "Libur 🔴" (kuota
                // Libur DAN Izin/Cuti gabungan sama-sama habis) -- lihat
                // kuota_libur_db.py::tandai_rekap_transaksi_kuota().
                const title = v.includes("⚠️")
                  ? "Libur ini diambil dari kuota Cuti/Izin karena kuota Libur bulanan sudah habis -- BUKAN pengajuan Cuti/Izin asli dari barber."
                  : v.includes("🔴")
                    ? "Kuota Libur DAN kuota gabungan Izin/Cuti bulan ini sama-sama sudah habis."
                    : null;
                return MugenUI.el("span", { class: "badge badge-libur", ...(title ? { title } : {}) }, v);
              }
              return MugenUI.keteranganCell(v);
            },
          };
          // REVISI Rekap Transaksi (KHUSUS Barber, lihat !isAdmin di bawah):
          // susunan kolom Owner/Admin (isAdmin true, termasuk Staff)
          // DIBIARKAN PERSIS seperti sebelumnya, TIDAK disentuh sama sekali
          // -- permintaan eksplisit supaya perbaikan ini hanya berlaku untuk
          // akun ber-role Barber, bukan Tenant (Owner/Admin).
          const kolomAdmin = [
            { key: "tanggal", label: "Tanggal", format: MugenUI.formatTanggal },
            { key: "nama_barber", label: "Nama" },
            { key: "daftar_service", label: "Service", format: MugenUI.serviceCell },
            { key: "jumlah_service", label: "Jml Service" },
            { key: "uang_harian", label: "Uang Harian", format: MugenUI.formatRupiah },
            { key: "tips", label: "Tips", format: MugenUI.formatRupiahAtauStrip },
            { key: "pendapatan", label: "Pendapatan", format: MugenUI.formatRupiah },
            kolomKet,
          ];
          // REDESAIN (PERMINTAAN Owner, contoh foto baru, KHUSUS Barber --
          // Owner/Admin/Staff TETAP tabel seperti biasa lewat kolomAdmin di
          // bawah, TIDAK disentuh): baris Rekap Transaksi akun Barber
          // sekarang kartu accordion SENDIRI-SENDIRI (reuse
          // MugenUI.accordionCard(), pola SAMA PERSIS seperti "Service
          // Bulan Ini"/"Rekap Transaksi Bulanan" di Dashboard Barber) --
          // bukan tabel kolom lagi. Nilai yang ditampilkan SAMA PERSIS
          // dengan susunan kolomBarber versi tabel lama (field yang sama:
          // komisi/uang_harian/tips untuk tipe "transaksi", reimburse/
          // kasbon dibayar untuk tipe lain, total selalu komisi+uang
          // harian+tips untuk transaksi atau `pendapatan` apa adanya untuk
          // tipe lain) -- murni cara menampilkannya yang beda, TIDAK ada
          // perhitungan baru.
          function formatServiceSatuBaris(raw) {
            if (!raw) return "-";
            const bagian = raw.split(", ").map((b) => b.trim()).filter(Boolean);
            if (bagian.length === 0) return "-";
            return bagian.map((b) => {
              const idx = b.lastIndexOf(" x");
              return idx > -1 && /^\d+$/.test(b.slice(idx + 2)) ? `${b.slice(0, idx)} ×${b.slice(idx + 2)}` : b;
            }).join(" · ");
          }
          function kartuTransaksiBarber(row) {
            const [, m, d] = row.tanggal.split("-");
            const header = MugenUI.el("div", { class: "rk-tx-card-header" }, [
              MugenUI.el("div", { class: "rk-tx-date-chip" }, [
                MugenUI.el("div", { class: "rk-tx-date-day" }, d),
                MugenUI.el("div", { class: "rk-tx-date-month" }, MugenUI.namaBulan(Number(m)).slice(0, 3)),
              ]),
              MugenUI.el("div", { class: "rk-tx-mid" }),
              MugenUI.el("div", { class: "rk-tx-header-total" }),
            ]);
            const mid = header.children[1];
            const headerTotal = header.children[2];
            const bodyInner = MugenUI.el("div", { class: "jk-acc-body-inner" });

            if (row.tipe === "transaksi") {
              const komisi = row.komisi || 0, uangHarian = row.uang_harian || 0, tips = row.tips || 0;
              const total = komisi + uangHarian + tips;
              mid.appendChild(MugenUI.el("div", { class: "rk-tx-mid-service" }, formatServiceSatuBaris(row.daftar_service)));
              mid.appendChild(MugenUI.el("div", { class: "rk-tx-mid-sub" }, `${row.jumlah_service} service`));
              // Total diulang di body (".rk-tx-val-item--total" di bawah)
              // begitu kartu dibuka -- versi ringkas di header disembunyikan
              // lewat CSS (".jk-acc--open .rk-tx-header-total--hide-when-open").
              headerTotal.classList.add("rk-tx-header-total--hide-when-open");
              headerTotal.appendChild(MugenUI.el("div", { class: "rk-tx-header-total-label" }, "Total"));
              headerTotal.appendChild(MugenUI.el("div", { class: "rk-tx-header-total-value" }, MugenUI.formatRupiah(total)));
              bodyInner.appendChild(MugenUI.el("div", { class: "rk-tx-divider" }));
              bodyInner.appendChild(MugenUI.el("div", { class: "rk-tx-values4" }, [
                MugenUI.el("div", { class: "rk-tx-val-item" }, [
                  MugenUI.el("div", { class: "rk-tx-val-label" }, "Uang Harian"),
                  MugenUI.el("div", { class: "rk-tx-val-amount" }, MugenUI.formatRupiah(uangHarian)),
                ]),
                MugenUI.el("div", { class: "rk-tx-val-item" }, [
                  MugenUI.el("div", { class: "rk-tx-val-label" }, "Komisi"),
                  MugenUI.el("div", { class: "rk-tx-val-amount" }, MugenUI.formatRupiah(komisi)),
                ]),
                MugenUI.el("div", { class: "rk-tx-val-item" }, [
                  MugenUI.el("div", { class: "rk-tx-val-label" }, "Tips"),
                  MugenUI.el("div", { class: "rk-tx-val-amount" }, MugenUI.formatRupiah(tips)),
                ]),
                MugenUI.el("div", { class: "rk-tx-val-item rk-tx-val-item--total" }, [
                  MugenUI.el("div", { class: "rk-tx-val-label" }, "Total"),
                  MugenUI.el("div", { class: "rk-tx-val-amount" }, MugenUI.formatRupiah(total)),
                ]),
              ]));
            } else {
              const labelTipe = row.tipe === "reimburse" ? "Reimburse"
                : row.tipe === "kasbon" ? "Kasbon Dibayar"
                  : row.tipe === "non_barber" ? "Gaji Non-Barber"
                    : "Libur";
              const nilai = row.tipe === "kasbon" ? -row.pendapatan : row.pendapatan;
              mid.appendChild(MugenUI.el("div", { class: "rk-tx-mid-service" }, labelTipe));
              headerTotal.appendChild(MugenUI.el("div", { class: "rk-tx-header-total-label" }, "Total"));
              headerTotal.appendChild(MugenUI.el("div", { class: "rk-tx-header-total-value" }, MugenUI.formatRupiah(nilai)));
            }

            const ket = kolomKet.format(row.keterangan, row);
            if (ket !== "-") {
              bodyInner.appendChild(MugenUI.el("div", { class: "rk-tx-ket" }, [
                MugenUI.el("span", { html: MugenIcons.liveChat }),
                MugenUI.el("div", {}, [
                  MugenUI.el("span", { class: "rk-tx-ket-label" }, "Keterangan: "),
                  MugenUI.el("span", { class: "rk-tx-ket-text" }, ket),
                ]),
              ]));
            }

            return MugenUI.accordionCard({ header, body: bodyInner });
          }
          // Kolom Hapus -- Owner selalu lihat semua, Staff dicek per
          // jenis baris lewat bolehHapusTransaksi/bolehHapusReimburse/
          // bolehBatalKasbon/bolehHapusNonBarber (lihat deklarasinya di
          // atas). Lima jenis baris punya aksi berbeda: "transaksi"
          // (hapus transaksi asli), "reimburse" (hapus klaim yang sudah
          // disetujui, dengan peringatan lebih kuat karena ini uang yang
          // sudah cair), "kasbon" (batalkan SATU pembayaran manual saja
          // -- pembayaran hasil potong otomatis Slip Gaji, sumber=
          // "potong_gaji", sengaja TIDAK bisa dihapus dari sini supaya
          // tidak bentrok dengan status Slip Gaji terkait, harus lewat
          // pembatalan status Slip Gaji itu sendiri), "non_barber"
          // (hapus entri Gaji Non-Barber, Input Data Non-Barber),
          // "libur" (hapus Keterangan Libur -- REVISI: sebelumnya
          // SELALU dash karena baris ini tidak punya "id" sama sekali,
          // dicek TERPISAH dari baris lain SEBELUM gerbang `r.id == null`
          // di bawah supaya tidak ikut ke-skip; dihapus lewat kombinasi
          // barber_id+tanggal, bukan id, lihat tombolAksi()/DELETE
          // /api/input-data/libur).
          const kolomAksi = bolehLihatKolomAksi ? [{
                key: "aksi", label: "Aksi", format: (_, r) => {
                  if (r.tipe === "libur") {
                    if (!bolehHapusTransaksi) return "-";
                    // PERMINTAAN OWNER: baris "Libur ⚠️" (lihat kolomKet di
                    // atas) tidak punya apa pun di absensi_libur untuk
                    // dihapus (tersimpan di izin_cuti) -- tombol Hapus
                    // Keterangan Libur di sini TIDAK berlaku untuk baris ini.
                    if (r.dari_kuota_cuti_izin) return "-";
                    return tombolAksi({
                      label: "Hapus", title: "Hapus Keterangan Libur",
                      confirmTitle: "Hapus Keterangan Libur",
                      confirmMessage: [
                        `Apakah Anda yakin ingin menghapus keterangan libur ${r.nama_barber} pada ${MugenUI.formatTanggal(r.tanggal)}?`,
                        "Barber ini akan dianggap masuk kerja seperti biasa pada tanggal tersebut setelah dihapus.",
                      ],
                      hapusUrl: "/api/input-data/libur",
                      hapusBody: { barber_id: r.barber_id, tanggal: r.tanggal },
                      pesanSukses: "Keterangan libur berhasil dihapus.",
                    });
                  }
                  if (r.id == null) return "-";
                  if (r.tipe === "transaksi") {
                    // PENGHAPUSAN Input Data Barber: tombol "✏ Koreksi" HANYA
                    // untuk baris yang TIDAK dikelola jalur lain -- baris
                    // sumber="pos_booking" (gabungan POS+Booking Online/
                    // Mandiri, PERMINTAAN Owner)/"manual_customer" dibangun
                    // ULANG otomatis oleh jalur masing-masing
                    // (reset_hari_pos()/_sinkronkan_transaksi_hari()/
                    // rekap_gabungan_db.rebuild_transaksi_pos_booking_
                    // barber_hari()) begitu ada perubahan di sana, mengedit
                    // baris gabungannya langsung di sini berisiko tertimpa/
                    // hilang pada sinkronisasi berikutnya -- koreksi yang
                    // benar untuk baris itu lewat Point of Sale/Manual
                    // Customer/Booking sendiri. Baris lama (sumber kosong) &
                    // hasil WA Bot (sumber="wa_bot") TETAP boleh dikoreksi di
                    // sini, sama seperti sebelumnya.
                    //
                    // BUGFIX (ditemukan Owner setelah penggabungan POS+Booking):
                    // "pos"/"booking" TETAP disertakan di sini WALAUPUN kode
                    // backend TIDAK PERNAH menulis sumber itu lagi (sudah
                    // digantikan "pos_booking") -- baris LAMA yang sumbernya
                    // masih "pos"/"booking" (dibuat SEBELUM penggabungan
                    // dideploy, belum sempat ter-rebuild ulang ke format baru
                    // karena belum ada kejadian baru utk barber+tanggal itu)
                    // TETAP berisiko dibangun-ulang/tertimpa otomatis kapan
                    // saja -- Koreksi manual atas baris itu TIDAK aman.
                    const SUMBER_TERKELOLA_OTOMATIS = ["pos_booking", "manual_customer", "pos", "booking"];
                    const bolehKoreksi = bolehKoreksiTransaksi && !SUMBER_TERKELOLA_OTOMATIS.includes(r.sumber);
                    if (!bolehHapusTransaksi && !bolehKoreksi) return "-";
                    const itemKoreksi = {
                      label: "Koreksi", icon: MugenIcons.pensil,
                      onClick: () => bukaModalKoreksi(r.id, {
                        karyawanPromise,
                        // PERMINTAAN Owner: tabel yang SEDANG terbuka ikut
                        // diperbarui diam-diam (suntikBarisTransaksi() --
                        // upsert by id, pas untuk Koreksi yang mengedit
                        // SATU baris yang sudah ada -- + render ULANG dari
                        // cache, TANPA fetch/skeleton), fallback ke load()
                        // biasa kalau baris hasilnya tidak cocok filter
                        // Bulan/Tahun/Barber yang sedang aktif (mis.
                        // tanggalnya dikoreksi pindah ke bulan lain).
                        //
                        // BUGFIX "user dialihkan ke tanggal/bulan terbaru
                        // (filter lama) sehabis Koreksi, bukan ke tanggal
                        // yang baru dikoreksi" (keluhan Owner): sebelum ini,
                        // fallback ke load() memakai selBulan/selTahun/
                        // selBarber APA ADANYA (filter lama yang sedang
                        // dilihat) -- kalau tanggal dikoreksi pindah ke
                        // bulan/tahun lain (atau barber-nya ikut diganti di
                        // modal), baris hasil koreksi jadi tidak kelihatan
                        // sama sekali di filter lama itu, padahal baru saja
                        // disimpan. Sekarang filter diikutkan ke baris hasil
                        // Koreksi DULU (kalau tahun targetnya memang ada di
                        // opsi dropdown -- lihat batas filterBar(): tahun ini
                        // -2 s.d. +1) sebelum load() dipanggil, supaya baris
                        // yang baru dikoreksi itu yang langsung terlihat.
                        onSelesai: (barisRekap) => {
                          if (barisRekap) {
                            suntikBarisTransaksi(barisRekap);
                            if (!MugenState.halamanPerluRefresh("rekap_transaksi")) {
                              renderDenganData(_cacheTerakhir["transaksi"].data);
                              return;
                            }
                            const [tahunBaris, bulanBaris] = String(barisRekap.tanggal || "").split("-").map(Number);
                            if (tahunBaris && [...selTahun.options].some((o) => Number(o.value) === tahunBaris)) {
                              selTahun.value = String(tahunBaris);
                            }
                            if (bulanBaris) selBulan.value = String(bulanBaris);
                          }
                          load();
                        },
                      }),
                    };
                    return bolehHapusTransaksi
                      ? tombolAksi({
                          label: "Hapus", title: "Hapus Transaksi",
                          confirmTitle: "Hapus Transaksi",
                          confirmMessage: [
                            "Apakah Anda yakin ingin menghapus transaksi ini?",
                            "Data yang dihapus tidak dapat dikembalikan.",
                          ],
                          hapusUrl: `/api/input-data/transaksi/${r.id}`,
                          pesanSukses: "Transaksi berhasil dihapus.",
                          // PERMINTAAN Owner: lihat catatan lengkap di
                          // hapusBarisTransaksi() -- buang baris ini dari
                          // cache + render ulang dari situ, TANPA fetch
                          // ulang sama sekali (beda dari default tombolAksi()
                          // yang cuma membuang <tr> dari DOM, cache-nya
                          // tetap basi sampai kunjungan berikutnya).
                          onSelesai: () => {
                            const dataBaru = hapusBarisTransaksi(r.id);
                            if (dataBaru) renderDenganData(dataBaru);
                            else load();
                          },
                        }, bolehKoreksi ? [itemKoreksi] : [])
                      : MugenUI.tombolAksi([itemKoreksi]);
                  }
                  if (r.tipe === "reimburse") {
                    if (!bolehHapusReimburse) return "-";
                    return tombolAksi({
                      label: "Hapus", title: "Hapus Klaim Reimburse",
                      confirmTitle: "Hapus Klaim Reimburse",
                      confirmMessage: [
                        "Apakah Anda yakin ingin menghapus klaim reimburse yang sudah disetujui ini?",
                        "Klaim ini sudah cair/tercatat sebagai pendapatan -- menghapusnya akan mengurangi Total Pendapatan pada rekap ini.",
                        "Data yang dihapus tidak dapat dikembalikan.",
                      ],
                      hapusUrl: `/api/reimburse/${r.id}/rekap`,
                      pesanSukses: "Klaim reimburse berhasil dihapus.",
                    });
                  }
                  if (r.tipe === "kasbon") {
                    if (r.sumber !== "manual") return "-"; // potong_gaji: lewat Slip Gaji
                    if (!bolehBatalKasbon) return "-";
                    return tombolAksi({
                      label: "Batalkan", title: "Batalkan Pembayaran Kasbon",
                      confirmTitle: "Batalkan Pembayaran Kasbon",
                      confirmMessage: [
                        "Apakah Anda yakin ingin membatalkan pembayaran kasbon ini?",
                        "Sisa kasbon karyawan ini akan dikembalikan sejumlah pembayaran yang dibatalkan.",
                        "Data yang dihapus tidak dapat dikembalikan.",
                      ],
                      hapusUrl: `/api/kasbon/pembayaran/${r.id}`,
                      pesanSukses: "Pembayaran kasbon berhasil dibatalkan.",
                    });
                  }
                  if (r.tipe === "non_barber") {
                    if (!bolehHapusNonBarber) return "-";
                    return tombolAksi({
                      label: "Hapus", title: "Hapus Data Gaji Non-Barber",
                      confirmTitle: "Hapus Data Gaji Non-Barber",
                      confirmMessage: [
                        "Apakah Anda yakin ingin menghapus data gaji ini?",
                        "Data yang dihapus tidak dapat dikembalikan.",
                      ],
                      hapusUrl: `/api/data-non-barber/${r.id}`,
                      pesanSukses: "Data gaji Non-Barber berhasil dihapus.",
                    });
                  }
                  return "-";
                },
          }] : [];

          // REDESAIN (PERMINTAAN Owner: "baris rekap user owner/admin
          // disamakan tampilannya seperti rekap user barber, tapi fungsi
          // dan kodenya tetap dipertahankan 100%, HANYA tampilan") -- kartu
          // accordion POLA SAMA PERSIS kartuTransaksiBarber() di atas
          // (reuse MugenUI.accordionCard(), class ".rk-tx-*" yang sama),
          // HANYA beda: (1) tambah baris "Nama" (Owner/Admin perlu tahu
          // baris milik siapa -- field `nama_barber` SUDAH ada di kolomAdmin,
          // cuma dulu jadi kolom tabel, sekarang baris di kartu), (2) TIDAK
          // ada percabangan per-tipe (row.tipe) seperti kartuTransaksiBarber()
          // -- kolomAdmin SEBELUMNYA memang tidak pernah punya logika/
          // formula berbeda per tipe untuk uang_harian/tips/pendapatan
          // (selalu baca field itu apa adanya utk SEMUA tipe baris), jadi di
          // sini juga TIDAK ditambah supaya nilai yang tampil 100% sama
          // dengan tabel lama -- bukan disederhanakan ke 4 nilai seperti
          // kartu Barber. (3) tombol Aksi (Koreksi/Hapus/Batalkan) dari
          // `kolomAksi` di atas ditaruh di footer kartu -- format()-nya
          // DIPANGGIL LANGSUNG apa adanya (permission gate/konfirmasi/
          // panggilan API SAMA PERSIS, TIDAK disalin ulang/ditulis ulang).
          // `kolomAdmin`/`columns` di atas SENGAJA TIDAK dihapus/diubah
          // (permintaan Owner "kodenya tetap dipertahankan") walau kartu
          // ini tidak mengiterasinya lagi -- hanya titik render slideTableBox
          // di bawah yang berpindah dari MugenUI.buildTable(columns, rows)
          // ke renderBarisAdmin(rows).
          function kartuTransaksiAdmin(row) {
            const [, m, d] = row.tanggal.split("-");
            const header = MugenUI.el("div", { class: "rk-tx-card-header" }, [
              MugenUI.el("div", { class: "rk-tx-date-chip" }, [
                MugenUI.el("div", { class: "rk-tx-date-day" }, d),
                MugenUI.el("div", { class: "rk-tx-date-month" }, MugenUI.namaBulan(Number(m)).slice(0, 3)),
              ]),
              MugenUI.el("div", { class: "rk-tx-mid" }),
              MugenUI.el("div", { class: "rk-tx-header-total rk-tx-header-total--hide-when-open" }),
            ]);
            const mid = header.children[1];
            const headerTotal = header.children[2];
            const bodyInner = MugenUI.el("div", { class: "jk-acc-body-inner" });

            mid.appendChild(MugenUI.el("div", { class: "rk-tx-mid-service" }, row.nama_barber || "-"));
            mid.appendChild(MugenUI.el("div", { class: "rk-tx-mid-sub" },
              `${formatServiceSatuBaris(row.daftar_service)} · ${row.jumlah_service ?? 0} service`));
            headerTotal.appendChild(MugenUI.el("div", { class: "rk-tx-header-total-label" }, "Pendapatan"));
            headerTotal.appendChild(MugenUI.el("div", { class: "rk-tx-header-total-value" }, MugenUI.formatRupiah(row.pendapatan)));

            bodyInner.appendChild(MugenUI.el("div", { class: "rk-tx-divider" }));
            bodyInner.appendChild(MugenUI.el("div", { class: "rk-tx-values4" }, [
              MugenUI.el("div", { class: "rk-tx-val-item" }, [
                MugenUI.el("div", { class: "rk-tx-val-label" }, "Uang Harian"),
                MugenUI.el("div", { class: "rk-tx-val-amount" }, MugenUI.formatRupiah(row.uang_harian)),
              ]),
              MugenUI.el("div", { class: "rk-tx-val-item" }, [
                MugenUI.el("div", { class: "rk-tx-val-label" }, "Tips"),
                MugenUI.el("div", { class: "rk-tx-val-amount" }, MugenUI.formatRupiahAtauStrip(row.tips)),
              ]),
              MugenUI.el("div", { class: "rk-tx-val-item rk-tx-val-item--total" }, [
                MugenUI.el("div", { class: "rk-tx-val-label" }, "Pendapatan"),
                MugenUI.el("div", { class: "rk-tx-val-amount" }, MugenUI.formatRupiah(row.pendapatan)),
              ]),
            ]));

            const ket = kolomKet.format(row.keterangan, row);
            if (ket !== "-") {
              bodyInner.appendChild(MugenUI.el("div", { class: "rk-tx-ket" }, [
                MugenUI.el("span", { html: MugenIcons.liveChat }),
                MugenUI.el("div", {}, [
                  MugenUI.el("span", { class: "rk-tx-ket-label" }, "Keterangan: "),
                  MugenUI.el("span", { class: "rk-tx-ket-text" }, ket),
                ]),
              ]));
            }

            if (kolomAksi.length > 0) {
              const aksi = kolomAksi[0].format(undefined, row);
              if (aksi instanceof Node) {
                bodyInner.appendChild(MugenUI.el("div", { class: "rk-tx-aksi-footer" }, [aksi]));
              }
            }

            return MugenUI.accordionCard({ header, body: bodyInner });
          }
          function renderBarisAdmin(rows) {
            return MugenUI.el("div", {}, (rows && rows.length)
              ? rows.map(kartuTransaksiAdmin)
              : [MugenUI.emptyState("Belum ada data.")]);
          }

          if (!isAdmin) {
            // REDESAIN Cetak PDF (PERMINTAAN Owner): Barber juga mendapat
            // header "Daftar Transaksi" + tombol Cetak PDF (sheet) -- tanpa
            // filter Karyawan di sheet-nya (barber hanya melihat datanya
            // sendiri). Pola header SAMA dengan cabang Owner/Admin di bawah.
            const judulKiriBarber = MugenUI.el("div", { style: "display:flex;align-items:center;gap:10px;" }, [
              MugenUI.el("h2", { style: "margin:0;" }, "Daftar Transaksi"),
            ]);
            elemenBaru.push(MugenUI.el("div", { class: "card-header-row" }, [judulKiriBarber, btnCetakPdf]));
            _taruhRingTransaksiDiHeader(judulKiriBarber);
            elemenBaru.push(MugenUI.el("div", {}, rows.length === 0
              ? [MugenUI.emptyState("Belum ada data.")]
              : rows.map(kartuTransaksiBarber)));
            tableWrap.replaceChildren(...elemenBaru);
            return;
          }
          const columns = [...kolomAdmin, ...kolomAksi];

          // PERMINTAAN Owner (referensi gambar "Daftar Transaksi"): tampilan
          // LAYAR Rekap Transaksi (KHUSUS Owner/Admin -- Barber di atas TETAP
          // tabel polos seperti sebelumnya, tidak berubah) sekarang dikelompokkan
          // PER TANGGAL -- satu "slide" cuma baris-baris SATU tanggal, navigasi
          // pindah ke tanggal lain. Dropdown Bulan/Tahun/Karyawan, Periode PDF,
          // Jenis Laporan TETAP persis seperti sebelumnya (TIDAK diubah) --
          // cuma cara tabelnya ditampilkan di layar yang berubah.
          //
          // REVISI (PERMINTAAN Owner, "Penyesuaian Pagination Berdasarkan
          // Tanggal"): angka pagination SEKARANG merepresentasikan tanggal
          // KALENDER langsung (1..jumlah hari di bulan yang difilter -- 28,
          // 29, 30, atau 31 dinamis mengikuti bulan/tahun), BUKAN lagi cuma
          // nomor urut tanggal yang KEBETULAN punya transaksi -- tanggal
          // tanpa data sama sekali TETAP jadi slide sendiri (tabelnya kosong
          // apa adanya), supaya "klik nomor 30" SELALU berarti tanggal 30,
          // bukan "transaksi ke-30 yang ada datanya". baganTanggal (Map
          // tanggal -> baris) tetap dipakai untuk pengelompokan isi tiap
          // slide, HANYA tanggalUnik (daftar SLIDE itu sendiri) yang berubah
          // jadi daftar hari kalender penuh.
          const baganTanggal = new Map();
          for (const r of rows) {
            if (!baganTanggal.has(r.tanggal)) baganTanggal.set(r.tanggal, []);
            baganTanggal.get(r.tanggal).push(r);
          }
          const _tahunF = Number(selTahun.value), _bulanF = Number(selBulan.value);
          const _dua = (n) => String(n).padStart(2, "0");
          const _hariDalamBulan = new Date(_tahunF, _bulanF, 0).getDate();
          const tanggalUnik = Array.from(
            { length: _hariDalamBulan },
            (_, i) => `${_tahunF}-${_dua(_bulanF)}-${_dua(i + 1)}`,
          );

          // REVISI (PERMINTAAN Owner, "posisi loading yg kecil harusnya di
          // sebelah kanan Daftar Transaksi, bukan rata kanan"): h2+ring
          // dibungkus SATU sub-row flex tersendiri (judulKiri) supaya ring
          // nempel PERSIS di sebelah teks "Daftar Transaksi" -- cardHeader
          // sendiri TETAP space-between (badge "X Data" tetap rata kanan
          // seperti semula), bedanya ring BUKAN lagi anak ke-3 cardHeader
          // (yang akan ikut terdorong ke ujung kanan oleh space-between).
          const judulKiri = MugenUI.el("div", { style: "display:flex;align-items:center;gap:10px;" }, [
            MugenUI.el("h2", { style: "margin:0;" }, "Daftar Transaksi"),
          ]);
          const cardHeader = MugenUI.el("div", { class: "card-header-row" }, [
            judulKiri,
            // PERMINTAAN Owner: badge "X Data" DIGANTI tombol Cetak PDF (sheet).
            btnCetakPdf,
          ]);
          _taruhRingTransaksiDiHeader(judulKiri);
          const navRow = MugenUI.el("div", { class: "rekap-slide-nav" });
          // PERMINTAAN Owner ("posisi pagination jangan berpindah-pindah
          // naik turun kalau data 4 baris vs 5 baris"): min-height di
          // sini (lihat style.css::.rekap-slide-table) supaya tabel
          // dengan sedikit baris tetap menyisakan ruang kosong di bawahnya
          // -- pagination tetap di posisi yang sama -- baru ikut turun
          // kalau datanya benar-benar lebih banyak dari itu.
          const slideTableBox = MugenUI.el("div", { class: "rekap-slide-table" });
          // BUGFIX Scroll Jump: pasang SEKALI secara atomic (lihat komentar
          // di awal renderDenganData()) -- urutan cardHeader/slideTableBox/
          // navRow TETAP SAMA seperti sebelumnya (slideTableBox di atas
          // tabel, navRow di BAWAH tabel rata kanan -- PERMINTAAN Owner,
          // lihat .rekap-slide-nav -- urutan ini TIDAK diubah).
          elemenBaru.push(cardHeader, slideTableBox, navRow);
          tableWrap.replaceChildren(...elemenBaru);

          // BUGFIX (PERMINTAAN Owner, "data belum full tapi user berpindah
          // tanggal, saat data full user dipaksa pindah ke tanggal
          // terakhir"): kalau user SUDAH PERNAH navigasi manual (lihat
          // _tanggalDipilihUser di atas, diisi oleh handler klik di bawah),
          // pertahankan tanggal itu APA ADANYA, tidak peduli renderDenganData()
          // dipanggil ulang karena probe "Muat Satu-Satu" lanjut, fetch
          // satu-bulan-penuh selesai, atau sesudah Hapus/Koreksi -- SELAMA
          // tanggal itu masih termasuk bulan yang sedang difilter (selalu
          // benar kecuali Bulan/Tahun baru saja diganti, yang me-reset
          // variabel ini ke null lewat listener di bawah).
          let slideIndex;
          if (_tanggalManual && _tanggalDipilihUser && tanggalUnik.includes(_tanggalDipilihUser)) {
            slideIndex = tanggalUnik.indexOf(_tanggalDipilihUser);
          } else {
            // PERMINTAAN Owner ("default-nya harusnya tampilkan halaman
            // pagination yang TERAKHIR, bukan yang pertama"): tanggalUnik
            // terurut ASC (lama -> baru, lihat komentar di atas).
            //
            // BUGFIX (PERMINTAAN Owner, ditemukan setelah fitur Booking
            // advance ada): "index TERAKHIR" dulu SELALU sama dengan "hari
            // ini" karena transaksi tidak pernah bertanggal MASA DEPAN --
            // sekarang booking yang dibayar hari ini untuk layanan tanggal
            // NANTI bisa membuat baris transaksi bertanggal depan, jadi
            // "terakhir" bisa jadi tanggal depan itu, BUKAN hari ini. Cari
            // dulu index hari ini SECARA EKSPLISIT (WIB) -- kalau hari ini
            // belum ada di bulan yang difilter (bulan lain sedang dilihat),
            // mundur ke tanggal TERAKHIR SEBELUM hari ini (BUKAN tanggal
            // depan manapun) supaya tidak "melompat" ke booking advance.
            //
            // PERMINTAAN Owner (default H-1): saat Rekap dibuka, tanggal yang tampil adalah KEMARIN (mis. hari ini
            // tanggal 27 -> tampil tanggal 26), KECUALI data hari ini sudah ada di Rekap (user sudah mengupload
            // transaksi POS hari ini) -- maka yang tampil hari ini. Kalau bulan yang dilihat tidak memuat tanggal
            // itu (mis. hari ini tanggal 1, atau bulan lain), jatuh ke aturan lama di bawah.
            const _hariIni = MugenUI.isoHariIniWib();
            const _kemarin = (() => {
              const [yy, mm, dd] = _hariIni.split("-").map(Number);
              const d = new Date(Date.UTC(yy, mm - 1, dd - 1));
              return `${d.getUTCFullYear()}-${_dua(d.getUTCMonth() + 1)}-${_dua(d.getUTCDate())}`;
            })();
            const _hariIniAdaData = rows.some((r) => r.tanggal === _hariIni);
            slideIndex = tanggalUnik.indexOf(_hariIniAdaData ? _hariIni : _kemarin);
            if (slideIndex === -1) slideIndex = tanggalUnik.indexOf(_hariIni);
            if (slideIndex === -1) {
              slideIndex = tanggalUnik.length - 1;
              while (slideIndex >= 0 && tanggalUnik[slideIndex] > _hariIni) slideIndex -= 1;
            }
            slideIndex = Math.max(slideIndex, 0);
          }
          // Simpan posisi yang SEDANG ditampilkan (baik dari navigasi lama
          // maupun hasil default barusan) supaya pemanggilan renderDenganData()
          // BERIKUTNYA (probe lanjutan/Hapus/Koreksi) tahu harus mempertahankan
          // tanggal ini, bukan menghitung ulang default dari nol.
          _tanggalDipilihUser = tanggalUnik[slideIndex];

          // PERMINTAAN Owner ("tombol sebelumnya/berikutnya jadi komponen
          // pagination, ada nomor 1 2 3 4 5 ... sampai nomor terakhir"):
          // daftar nomor halaman yang ditampilkan -- selalu halaman
          // pertama+terakhir, halaman aktif +/-1 tetangganya, sisanya
          // dipadatkan jadi "..." kalau jumlah tanggal terlalu banyak
          // (pola pagination standar, bukan menampilkan SEMUA nomor kalau
          // tanggalnya puluhan dalam satu bulan).
          function _daftarHalamanPaginasi(aktif, total) {
            // BUGFIX (PERMINTAAN Owner "jangan terpotong, hilangkan 1 angka"):
            // di layar sempit (<=480px, mis. iPhone) link "Tambah Transaksi" +
            // SEMUA tombol pagination tidak muat satu baris -- Owner TIDAK
            // suka solusi sebelumnya (pagination pindah ke baris sendiri di
            // bawah link). Sekarang satu nomor tengah dikurangi khusus di
            // layar sempit (jendela 2 nomor tengah, bukan 3) supaya totalnya
            // lebih ringkas dan tetap satu baris -- dibarengi tombol yang
            // diperkecil lewat CSS (lihat style.css, media <=480px).
            const layarSempit = window.innerWidth <= 480;
            const AMBANG = layarSempit ? 6 : 7; // total tanggal <= ini -> tampilkan semua, tanpa "..."
            if (total <= AMBANG) return Array.from({ length: total }, (_, i) => i);
            // BUGFIX (PERMINTAAN Owner "selalu tampilkan 5 angka"): jendela
            // SEBELUMNYA (kiri/kanan di-clamp independen ke [1, total-2])
            // menciut jadi cuma 2-3 angka begitu halaman aktif dekat ujung
            // (mis. halaman 1 atau 2) karena satu sisi mentok tanpa
            // menggeser sisi lain untuk menutupinya. UKURAN_JENDELA (3
            // nomor tengah) sekarang digeser utuh saat mentok, supaya
            // total nomor yang tampil (1 awal + 3 tengah + 1 akhir) SELALU
            // 5, di posisi mana pun (4 di layar sempit, lihat atas).
            const UKURAN_JENDELA = layarSempit ? 2 : 3;
            let kiri = aktif - 1;
            let kanan = aktif + 1;
            if (kiri < 1) { kiri = 1; kanan = kiri + UKURAN_JENDELA - 1; }
            if (kanan > total - 2) { kanan = total - 2; kiri = kanan - UKURAN_JENDELA + 1; }
            kiri = Math.max(kiri, 1);
            kanan = Math.min(kanan, total - 2);
            const hasil = [0];
            if (kiri > 1) hasil.push("...");
            for (let i = kiri; i <= kanan; i++) hasil.push(i);
            if (kanan < total - 2) hasil.push("...");
            hasil.push(total - 1);
            return hasil;
          }

          function renderSlide() {
            navRow.innerHTML = "";
            slideTableBox.innerHTML = "";

            if (tanggalUnik.length === 0) {
              slideTableBox.appendChild(renderBarisAdmin([]));
              return;
            }

            const totalHalaman = tanggalUnik.length;
            const tanggalAktif = tanggalUnik[slideIndex];

            const labelBox = MugenUI.el("div", { class: "rekap-slide-label" }, [
              MugenUI.el("strong", {}, MugenUI.namaTanggalIndo(tanggalAktif)),
              MugenUI.el("span", {}, `Tanggal ${slideIndex + 1} dari ${totalHalaman}`),
            ]);

            const pager = MugenUI.el("div", { class: "rekap-pagination" });

            const btnSebelumnya = MugenUI.el("button", { type: "button", class: "rekap-page-arrow", "aria-label": "Tanggal sebelumnya" }, "‹");
            btnSebelumnya.disabled = slideIndex <= 0;
            btnSebelumnya.addEventListener("click", () => { slideIndex -= 1; _tanggalDipilihUser = tanggalUnik[slideIndex]; _tanggalManual = true; renderSlide(); });
            pager.appendChild(btnSebelumnya);

            for (const p of _daftarHalamanPaginasi(slideIndex, totalHalaman)) {
              if (p === "...") {
                pager.appendChild(MugenUI.el("span", { class: "rekap-page-ellipsis" }, "…"));
                continue;
              }
              const btnNomor = MugenUI.el("button", {
                type: "button",
                class: "rekap-page-num" + (p === slideIndex ? " active" : ""),
                "aria-label": `Tanggal ${MugenUI.namaTanggalIndo(tanggalUnik[p])}`,
                ...(p === slideIndex ? { "aria-current": "page" } : {}),
              }, String(p + 1));
              btnNomor.addEventListener("click", () => { slideIndex = p; _tanggalDipilihUser = tanggalUnik[slideIndex]; _tanggalManual = true; renderSlide(); });
              pager.appendChild(btnNomor);
            }

            const btnBerikutnya = MugenUI.el("button", { type: "button", class: "rekap-page-arrow", "aria-label": "Tanggal berikutnya" }, "›");
            btnBerikutnya.disabled = slideIndex >= totalHalaman - 1;
            btnBerikutnya.addEventListener("click", () => { slideIndex += 1; _tanggalDipilihUser = tanggalUnik[slideIndex]; _tanggalManual = true; renderSlide(); });
            pager.appendChild(btnBerikutnya);

            navRow.appendChild(labelBox);
            // PERMINTAAN Owner ("tulisan tanggal di atas Tambah Transaksi
            // turunkan agar sejajar"): sekarang link "Tambah Transaksi"
            // sudah pindah ke ikon judul Rekap (bukan di sini lagi),
            // labelBox & pager sejajar satu baris lewat justify-content:
            // space-between milik navRow (lihat .rekap-slide-nav) --
            // barisBawah TETAP dipertahankan sebagai pembungkus pager
            // (bukan dihapus) murni supaya overflow-x:auto-nya tetap ada
            // sebagai jaring pengaman kalau pager sendiri kepanjangan.
            const barisBawah = MugenUI.el("div", { class: "rekap-slide-nav-bawah" });
            barisBawah.appendChild(pager);
            navRow.appendChild(barisBawah);

            // Tanggal yang tidak punya transaksi sama sekali TIDAK ADA di
            // baganTanggal (Map) -- fallback array kosong (tabel kosong
            // apa adanya, BUKAN error) supaya pagination tetap bisa
            // berhenti di tanggal mana pun dalam bulan ini.
            slideTableBox.appendChild(renderBarisAdmin(baganTanggal.get(tanggalAktif) || []));
          }
          renderSlide();
      }

      // Token pembanding "load() mana yang paling baru" -- lihat pemakaiannya
      // di load() tepat di bawah (FITUR Muat Bertahap).

      async function load(opts = {}) {
        const qs = new URLSearchParams({ tahun: selTahun.value, bulan: selBulan.value });
        const url = `/api/rekap/transaksi?${qs}`;

        // PERMINTAAN OWNER: pola SAMA seperti Dashboard (lihat
        // dashboard_owner.js) -- begitu tab Transaksi dibuka lagi (pindah
        // menu lalu balik) TANPA ada simpan/edit/hapus apa pun sejak
        // terakhir kali tab INI berhasil dimuat, DAN filter (url) yang
        // aktif sama persis, tampilkan ulang hasil fetch terakhir PERSIS
        // seperti itu -- instan, tanpa skeleton/fetch sama sekali. Hanya
        // dicek untuk pemuatan AWAL (opts.bisaDariCache, dipanggil SEKALI
        // di akhir renderTransaksi() di bawah) -- ganti filter manual oleh
        // user (event listener di bawah, TANPA opts) SELALU fetch ulang.
        //
        // BUGFIX "Rekap masih loading walau ada suntik diam-diam dari POS/
        // Booking/Tambah Transaksi" (PERMINTAAN Owner): flag ini SENGAJA
        // "rekap_transaksi" -- TERPISAH dari "rekap" yang dipakai tab
        // Bulanan/Pengeluaran di bawah. api.js menandai KEDUA flag ini
        // kotor untuk SETIAP mutasi di seluruh aplikasi (default aman,
        // tidak berubah) -- TAPI suntikBarisTransaksi()/gantiBarisTransaksi()
        // di atas membersihkan HANYA "rekap_transaksi" setelah berhasil
        // menyuntik satu baris, supaya tab INI tidak ikut fetch ulang
        // (sebelumnya: suntik berhasil mengubah cache, tapi flag "rekap"
        // bersama Bulanan/Pengeluaran tetap kotor dari mutasi POS itu
        // sendiri, jadi tab ini tetap fetch ulang + skeleton walau
        // datanya sudah akurat). Bulanan/Pengeluaran TIDAK disentuh --
        // keduanya memang belum punya suntik, tetap fetch ulang seperti
        // biasa (benar, karena totalnya memang perlu dihitung ulang server).
        // Promise BARU setiap load() dipanggil (termasuk jalur cache-instan
        // di bawah) -- lihat deklarasi _transaksiLoadSelesai di render()
        // untuk kenapa (gerbang Bulanan/Pengeluaran supaya tidak rebutan
        // jalur server dengan tab ini). _selesai() dipanggil di SEMUA jalur
        // keluar fungsi ini (cache-instan, sukses, maupun gagal).
        // Tampilan ini sendiri (dipakai sesi muat untuk menampilkan hasil ke tab yang SEDANG tampil).
        const pemirsaIni = {
          tampil: (d) => renderDenganData(d),
          selesaikanRing: () => _selesaikanRingTransaksi(),
          galat: (e) => tableWrap.replaceChildren(MugenUI.errorState(e.message)),
        };
        // LANJUTKAN sesi yang masih berjalan untuk filter yang sama (user pindah tab lalu kembali) -- tanpa fetch baru.
        if (opts.bisaDariCache && _sesiMuatTransaksi && _sesiMuatTransaksi.berjalan && !_sesiMuatTransaksi.batal
            && _sesiMuatTransaksi.url === url) {
          const sesiLama = _sesiMuatTransaksi;
          sesiLama.pemirsa = pemirsaIni;
          _transaksiLoadSelesai = sesiLama.selesaiPromise;
          if (sesiLama.akumulasi.length) {
            // data bertahap yang sudah terkumpul langsung tampil; ring kecil di samping judul sampai sesi selesai
            _ringLoadingTransaksi = MugenUI.loadingRing(24);
            _ringTransaksiSudahPindah = true;
            renderDenganData(sesiLama.akumulasi);
          } else {
            _ringLoadingTransaksi = MugenUI.loadingRing(80);
            tableWrap.appendChild(MugenUI.el("div", { style: "display:flex;justify-content:center;padding:40px 0;" }, _ringLoadingTransaksi.el));
          }
          return;
        }

        let _selesai;
        _transaksiLoadSelesai = new Promise((resolve) => { _selesai = resolve; });

        if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("rekap_transaksi")) {
          const cached = _ambilDariCache("transaksi", MugenState.getUser().id, url);
          if (cached) {
            renderDenganData(cached);
            _selesai();
            return;
          }
        }

        // FITUR "Muat Satu-Satu" (PERMINTAAN Owner, DIBATASI 5 hari --
        // versi tanpa batas sebelumnya ternyata membebani server terlalu
        // berat: fungsi tandai_rekap_transaksi_kuota() dkk berbiaya
        // HAMPIR SAMA besar apa pun panjang rentang tanggalnya sejak
        // dioptimasi batch, jadi N request satu-hari costnya ~N kali
        // request satu-bulan-penuh, bukan lebih murah): coba tampilkan
        // MAKSIMAL 5 tanggal kalender terakhir SATU PER SATU secepat
        // mungkin, mundur dari hari ini, lewat endpoint `tanggal` satu
        // hari yang sudah lama ada -- percobaan fetch itu SENDIRI
        // sekaligus jadi pengecekannya (tanggal yang ternyata kosong
        // cuma dilewati, TETAP mengurangi jatah 5 hari, langsung lanjut
        // ke hari sebelumnya, TANPA query "cek dulu" terpisah). Begitu
        // jatah 5 hari habis (ada datanya atau tidak), probe INI berhenti
        // -- sisa bulan SEPENUHNYA diserahkan ke fetch satu-bulan-penuh
        // di bawah yang berjalan BERSAMAAN sejak awal (bukan menunggu
        // probe ini selesai dulu). Token (_tokenMuat) memastikan begitu
        // salah satu dari KEDUANYA selesai duluan, yang satunya berhenti
        // menimpa (full-month SELALU menang kalau sempat lebih dulu,
        // karena itu satu-satunya yang representasi "benar" utk disimpan
        // ke cache -- probe satu-satu TIDAK pernah disimpan ke cache).
        // Sesi muat baru: sesi lama (kalau masih berjalan) dibatalkan -- filter diganti / muat ulang.
        if (_sesiMuatTransaksi) _sesiMuatTransaksi.batal = true;
        const sesi = _sesiMuatTransaksi = {
          url, berjalan: true, batal: false, fullSelesai: false, akumulasi: [], cepatTampil: false,
          selesaiPromise: _transaksiLoadSelesai, pemirsa: pemirsaIni,
        };
        const tahunF = Number(selTahun.value), bulanF = Number(selBulan.value);
        const barberIdF = null; // daftar selalu semua karyawan (filter Karyawan hanya untuk PDF)

        // Buang ring loading LAMA kalau masih ada (mis. filter diganti
        // lagi sebelum load() sebelumnya sempat selesai) -- jangan sampai
        // nyangkut selamanya di samping "Daftar Transaksi".
        if (_ringLoadingTransaksi) { _ringLoadingTransaksi.el.remove(); _ringLoadingTransaksi = null; }
        _ringTransaksiSudahPindah = false;
        // BUGFIX Scroll Jump (laporan Owner): ring loading besar (Pola B)
        // HANYA ditampilkan kalau tableWrap memang belum ada isinya sama
        // sekali (pemuatan awal tab ini) -- kalau sudah ada tabel lama
        // (ganti filter Bulan/Tahun/Karyawan, atau reload), PERTAHANKAN
        // tabel lama itu apa adanya selama fetch berjalan, jangan
        // dikosongkan dulu; renderDenganData() yang menggantikannya SEKALI
        // secara atomic begitu data baru siap (replaceChildren(), lihat di atas).
        if (tableWrap.children.length === 0) {
          _ringLoadingTransaksi = MugenUI.loadingRing(80);
          tableWrap.appendChild(MugenUI.el("div", { style: "display:flex;justify-content:center;padding:40px 0;" }, _ringLoadingTransaksi.el));
        }

        (async () => {
          const JATAH_HARI = 5;
          const dua = (n) => String(n).padStart(2, "0");
          const fmt = (d) => `${d.getFullYear()}-${dua(d.getMonth() + 1)}-${dua(d.getDate())}`;
          const awalBulanDipilih = new Date(tahunF, bulanF - 1, 1);
          const akhirBulanDipilih = new Date(tahunF, bulanF, 0);
          // BUGFIX (ditemukan Owner): cursor mulai dari MIN(akhir bulan yang
          // difilter, hari ini) -- "hari ini" di sini SELALU diturunkan dari
          // MugenUI.isoHariIniWib() (zona waktu toko, WIB tetap) dan
          // dibandingkan sebagai Date OBJECT penuh terhadap akhirBulanDipilih
          // (BUKAN membandingkan komponen tahun/bulan `new Date()` browser-
          // local dengan komponen WIB secara terpisah seperti sebelumnya --
          // itu bisa meleset ke tanggal BESOK kalau zona waktu/jam perangkat
          // browser beda dari WIB, device lagi lewat tengah malam WIB tapi
          // browser-local masih hari sebelumnya, dst).
          const [thnIni, blnIni, tglIni] = MugenUI.isoHariIniWib().split("-").map(Number);
          const hariIniDate = new Date(thnIni, blnIni - 1, tglIni);
          const cursor = hariIniDate < akhirBulanDipilih ? hariIniDate : akhirBulanDipilih;

          let sisaJatah = JATAH_HARI;
          while (sisaJatah > 0 && cursor >= awalBulanDipilih) {
            if (sesi.batal || sesi.fullSelesai) return; // full-month sudah menang duluan / sesi digantikan
            const qsHari = new URLSearchParams({ tanggal: fmt(cursor) });
            if (barberIdF) qsHari.set("barber_id", barberIdF);
            try {
              const dataHari = await MugenApi.get(`/api/rekap/transaksi?${qsHari}`);
              if (sesi.batal || sesi.fullSelesai) return;
              if (!dataHari.__offline && Array.isArray(dataHari) && dataHari.length) {
                sesi.akumulasi = sesi.akumulasi.concat(dataHari);
                sesi.pemirsa.tampil(sesi.akumulasi);
                sesi.cepatTampil = true;
              }
            } catch (e) {
              // Satu hari gagal -- lewati saja, tetap hitung jatah, lanjut ke hari sebelumnya.
            }
            sisaJatah -= 1;
            cursor.setDate(cursor.getDate() - 1);
          }
        })();

        try {
          const data = await MugenApi.get(url, { useCache: true });
          if (sesi.batal) return;
          sesi.fullSelesai = true; // hentikan probe satu-satu di atas kalau masih berjalan
          if (!data.__offline) {
            // Cache offline (data.__offline) SENGAJA tidak disimpan ke sini --
            // bukan representasi data yang sebenarnya berhasil dimuat barusan.
            _simpanKeCache("transaksi", MugenState.getUser().id, url, data);
            MugenState.tandaiHalamanBersih("rekap_transaksi");
          }
          sesi.pemirsa.tampil(data);
          // Fetch satu-bulan-penuh (otoritatif) selesai -- ring loading
          // (kalau masih ada) capai 100% lalu dilepas (PERMINTAAN Owner,
          // Pola B).
          sesi.pemirsa.selesaikanRing();
        } catch (e) {
          if (sesi.batal) return;
          // Jangan biarkan ring nyangkut selamanya kalau fetch satu-bulan-
          // penuh gagal (baik probe satu-satu sempat menampilkan sesuatu
          // atau tidak).
          sesi.pemirsa.selesaikanRing();
          // Kalau probe satu-satu SUDAH menampilkan data yang valid, biarkan
          // apa adanya (jangan ditimpa pesan error) -- user tetap lihat
          // data yang benar, cuma belum lengkap satu bulan penuh.
          if (!sesi.cepatTampil) {
            // BUGFIX Scroll Jump: replaceChildren() atomic, pola sama di atas.
            sesi.pemirsa.galat(e);
          }
        } finally {
          sesi.berjalan = false;
          _selesai();
        }
      }
      // REVISI UI/UX Premium (Contextual Loading): tanpa overlay layar penuh
      // -- skeleton di dalam tableWrap sendiri (di atas) sudah jadi feedback yang cukup.
      selBulan.addEventListener("change", () => { _tanggalDipilihUser = null; _tanggalManual = false; load(); });
      selTahun.addEventListener("change", () => { _tanggalDipilihUser = null; _tanggalManual = false; load(); });
      load({ bisaDariCache: true });
    }

    async function renderBulanan() {
      const { filterCard, filterHeaderRow, selBulan, selTahun, selBarber } = filterBar();
      // PERMINTAAN Owner ("tidak perlu kartu Laporan PDF, ganti ikon print
      // saja"): tombol ikon print disisipkan di header kartu Filter --
      // kartu PDF terpisah yang sebelumnya ada di sini DIHAPUS.
      filterHeaderRow.appendChild(tombolCetakPdf(() => {
        const qs = new URLSearchParams({ tahun: selTahun.value, bulan: selBulan.value });
        if (selBarber && selBarber.value) qs.set("barber_id", selBarber.value);
        const barberNama = selBarber && selBarber.value
          ? (barbersOnly.find((b) => String(b.id) === selBarber.value) || {}).nama || "Barber"
          : "Semua Barber";
        return {
          generate: () => MugenApi.fetchBlob(`/api/rekap/bulanan/pdf?${qs}`),
          filename: MugenUI.namaFileAman(`Rekap Bulanan ${barberNama} ${MugenUI.namaBulan(Number(selBulan.value))} ${selTahun.value}.pdf`),
        };
      }, { iconOnly: true }));
      const tableWrap = MugenUI.el("div");
      body.appendChild(filterCard);
      body.appendChild(tableWrap);

      // BUGFIX (posisi scroll reset ke atas setelah refresh): dulu fungsi
      // ini langsung memutasi tableWrap yang SUDAH ada (dipanggil setelah
      // tableWrap sempat dikosongkan+diisi skeleton SEBELUM await fetch --
      // konten menyusut drastis saat skeleton tampil, browser mengklem
      // scrollTop turun, lalu tidak pernah pulih walau data asli yang
      // lebih tinggi sudah kembali). Sekarang MEMBANGUN node baru lalu
      // di-return (BUKAN memutasi tableWrap langsung) -- load() di bawah
      // yang memutuskan kapan node ini dipasang (lewat MugenUI.refreshInto()
      // untuk jalur network, atau langsung untuk jalur cache instan).
      function bangunKontenBulanan(data) {
        const wrap = MugenUI.el("div");
        if (data.__offline) wrap.appendChild(MugenUI.offlineBanner(data.__cachedAt));
        const rows = Array.isArray(data) ? data : [];
        wrap.appendChild(MugenUI.buildTable(
          [
            { key: "nama_barber", label: "Barber" },
            { key: "jumlah_service", label: "Jml Service" },
            { key: "total_komisi", label: "Komisi", format: MugenUI.formatRupiah },
            { key: "tips", label: "Tips", format: MugenUI.formatRupiahAtauStrip },
            { key: "uang_harian", label: "Uang Harian", format: MugenUI.formatRupiah },
            // PERMINTAAN OWNER: stabilo merah kalau bulan ini ADA tanggal
            // yang Kuota Libur DAN kuota Izin&Cuti-nya sama-sama sudah
            // habis -- lihat routers/rekap.py (field `kuota_habis`).
            { key: "hari_libur", label: "Hari Libur", format: (v, row) => row.kuota_habis
              ? MugenUI.el("span", { class: "badge badge-danger",
                  title: "Kuota Libur & Izin/Cuti bulan ini sudah habis" }, String(v ?? "-"))
              : String(v ?? "-") },
            { key: "target_tercapai", label: "Target Bonus", format: (v) => v ? "Tercapai" : "Belum" },
            { key: "bonus_customer", label: "Bonus Cust.", format: MugenUI.formatRupiah },
            { key: "reimburse", label: "Reimburse", format: MugenUI.formatRupiah },
            { key: "kasbon_dibayar", label: "Kasbon Dibayar", format: MugenUI.formatRupiah },
            { key: "total_pendapatan", label: "Total", format: MugenUI.formatRupiah },
          ],
          rows,
        ));
        return wrap;
      }

      async function load(opts = {}) {
        const qs = new URLSearchParams({ tahun: selTahun.value, bulan: selBulan.value });
        if (selBarber && selBarber.value) qs.set("barber_id", selBarber.value);
        const url = `/api/rekap/bulanan?${qs}`;

        // PERMINTAAN OWNER: lihat catatan panjang di load() renderTransaksi()
        // di atas -- pola SAMA PERSIS, cuma key cache beda ("bulanan").
        if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("rekap")) {
          const cached = _ambilDariCache("bulanan", MugenState.getUser().id, url);
          if (cached) {
            tableWrap.innerHTML = "";
            tableWrap.appendChild(bangunKontenBulanan(cached));
            return;
          }
        }

        // FITUR "Muat Bertahap" (PERMINTAAN Owner): tunggu tab Transaksi
        // selesai TOTAL (jendela cepat + satu bulan penuh) dulu sebelum
        // tab ini mulai fetch sendiri -- supaya tidak rebutan jalur ke
        // server bersamaan. Kalau tab Transaksi tidak pernah disentuh sama
        // sekali sesi ini, Promise ini sudah ter-resolve dari awal (lihat
        // deklarasinya di render()) -- tidak ada penundaan sama sekali.
        // PERMINTAAN Owner: selama menunggu tab Transaksi selesai, tab ini TIDAK boleh kosong -- tampilkan penanda
        // loading (skeleton) seperti tab lain, lalu dilepas tepat sebelum refreshInto() memasang skeleton/hasilnya.
        let _skeletonTunggu = null;
        if (tableWrap.children.length === 0) {
          _skeletonTunggu = MugenUI.skeleton("table", { cols: 11, rows: 4 });
          tableWrap.appendChild(_skeletonTunggu);
        }
        await _transaksiLoadSelesai;
        if (_skeletonTunggu && _skeletonTunggu.parentNode === tableWrap) tableWrap.innerHTML = "";

        // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade,
        // TANPA mengosongkan tableWrap sebelum fetch selesai -- lihat
        // catatan bangunKontenBulanan() di atas) menggantikan pola lama
        // innerHTML=""+skeleton manual SEBELUM await.
        await MugenUI.refreshInto(tableWrap, async () => {
          try {
            const data = await MugenApi.get(url, { useCache: true });
            if (!data.__offline) {
              _simpanKeCache("bulanan", MugenState.getUser().id, url, data);
              MugenState.tandaiHalamanBersih("rekap");
            }
            return bangunKontenBulanan(data);
          } catch (e) {
            return MugenUI.errorState(e.message);
          }
        }, { skeleton: { kind: "table", cols: 11, rows: 4 } });
      }
      // REVISI UI/UX Premium (Contextual Loading): tanpa overlay layar penuh
      // -- skeleton di dalam tableWrap sendiri (di atas) sudah jadi feedback yang cukup.
      selBulan.addEventListener("change", () => load());
      selTahun.addEventListener("change", () => load());
      if (selBarber) selBarber.addEventListener("change", () => load());
      load({ bisaDariCache: true });
    }

    async function renderPengeluaran() {
      const { filterCard, filterHeaderRow, selBulan, selTahun } = filterBar({ withBarber: false });
      // PERMINTAAN Owner ("tidak perlu kartu Laporan PDF, ganti ikon print
      // saja"): lihat catatan lengkap di renderBulanan() di atas.
      filterHeaderRow.appendChild(tombolCetakPdf(() => {
        const qs = new URLSearchParams({ tahun: selTahun.value, bulan: selBulan.value });
        return {
          generate: () => MugenApi.fetchBlob(`/api/rekap/pengeluaran/pdf?${qs}`),
          filename: MugenUI.namaFileAman(`Rekap Pengeluaran ${MugenUI.namaBulan(Number(selBulan.value))} ${selTahun.value}.pdf`),
        };
      }, { iconOnly: true }));
      // BUGFIX (posisi scroll reset ke atas setelah refresh): totalBox +
      // tableWrap DIGABUNG jadi satu listWrap tunggal -- supaya satu-
      // satunya kontainer ini bisa dipasangkan ke MugenUI.refreshInto()
      // (butuh SATU container, bukan dua terpisah). bangunKontenPengeluaran()
      // MEMBANGUN node baru lalu di-return (BUKAN memutasi totalBox/
      // tableWrap lama langsung) -- lihat catatan sama persis di
      // bangunKontenBulanan() (renderBulanan() di atas) untuk alasan
      // lengkapnya (konten yang menyusut drastis sebelum fetch selesai
      // bikin browser mengklem scrollTop turun dan tidak pernah pulih).
      const listWrap = MugenUI.el("div");
      body.appendChild(filterCard);
      body.appendChild(listWrap);

      function bangunKontenPengeluaran(data) {
        const wrap = MugenUI.el("div");
        if (data.__offline) wrap.appendChild(MugenUI.offlineBanner(data.__cachedAt));
        const totalBox = MugenUI.el("div", { class: "card" });
        totalBox.appendChild(MugenUI.el("h2", {}, "Total Pengeluaran Bulan Ini"));
        totalBox.appendChild(MugenUI.el("div", { class: "big-number" }, MugenUI.formatRupiah(data.total)));
        wrap.appendChild(totalBox);
        wrap.appendChild(MugenUI.buildTable(
          [
            { key: "tanggal", label: "Tanggal", format: MugenUI.formatTanggal },
            { key: "kategori", label: "Kategori", format: (v) => v || "-" },
            { key: "keterangan", label: "Keterangan" },
            { key: "nama_barber", label: "Barber", format: (v) => v || "-" },
            { key: "jumlah", label: "Jumlah", format: MugenUI.formatRupiah },
          ],
          data.daftar,
        ));
        return wrap;
      }

      async function load(opts = {}) {
        const qs = new URLSearchParams({ tahun: selTahun.value, bulan: selBulan.value });
        const url = `/api/rekap/pengeluaran?${qs}`;

        // PERMINTAAN OWNER: lihat catatan panjang di load() renderTransaksi()
        // di atas -- pola SAMA PERSIS, cuma key cache beda ("pengeluaran").
        if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("rekap")) {
          const cached = _ambilDariCache("pengeluaran", MugenState.getUser().id, url);
          if (cached) {
            listWrap.innerHTML = "";
            listWrap.appendChild(bangunKontenPengeluaran(cached));
            return;
          }
        }

        // FITUR "Muat Bertahap" (PERMINTAAN Owner): lihat catatan panjang
        // di load() renderBulanan() di atas -- pola SAMA PERSIS.
        // PERMINTAAN Owner: selama menunggu tab Transaksi selesai, tab ini TIDAK boleh kosong -- tampilkan penanda
        // loading (skeleton) seperti tab lain, lalu dilepas tepat sebelum refreshInto() memasang skeleton/hasilnya.
        let _skeletonTunggu = null;
        if (listWrap.children.length === 0) {
          _skeletonTunggu = MugenUI.skeleton("table", { cols: 5, rows: 4 });
          listWrap.appendChild(_skeletonTunggu);
        }
        await _transaksiLoadSelesai;
        if (_skeletonTunggu && _skeletonTunggu.parentNode === listWrap) listWrap.innerHTML = "";

        // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade,
        // TANPA mengosongkan listWrap sebelum fetch selesai) menggantikan
        // pola lama innerHTML=""+skeleton manual SEBELUM await.
        await MugenUI.refreshInto(listWrap, async () => {
          try {
            const data = await MugenApi.get(url, { useCache: true });
            if (!data.__offline) {
              _simpanKeCache("pengeluaran", MugenState.getUser().id, url, data);
              MugenState.tandaiHalamanBersih("rekap");
            }
            return bangunKontenPengeluaran(data);
          } catch (e) {
            return MugenUI.errorState(e.message);
          }
        }, { skeleton: { kind: "table", cols: 5, rows: 4 } });
      }
      // REVISI UI/UX Premium (Contextual Loading): tanpa overlay layar penuh
      // -- skeleton di dalam tableWrap sendiri (di atas) sudah jadi feedback yang cukup.
      selBulan.addEventListener("change", () => load());
      selTahun.addEventListener("change", () => load());
      load({ bisaDariCache: true });
    }

    renderBody();
  }

  return {
    render, suntikBarisTransaksi, suntikBarisPengeluaran, hapusBarisPengeluaran,
    suntikBarisKasbon, hapusBarisKasbon, suntikBarisReimburse,
  };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageRekap begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageRekap = PageRekap;
