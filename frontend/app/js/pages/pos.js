// pages/pos.js — Menu BARU "Point of Sale" (Kasir walk-in).
// Dua tab: "Kasir" (alur Barber/Produk -> Service -> Payment -> Pembayaran
// Berhasil, pilihan Barber/Service/Produk INSTAN tanpa loading -- seluruh
// data pengaturan di-fetch SEKALI di awal, pola SAMA PERSIS wizard booking
// publik di book_public.js) dan "Transaksi Hari Ini" (gabungan booking
// online yang sudah lunas + transaksi Kasir hari itu, lihat routers/pos.py::
// transaksi_hari_ini()). Metode pembayaran (QRIS manual/Payment Gateway/
// Cash) reuse TOTAL konfigurasi yang sama dipakai booking publik (lihat
// booking_db.get_payment_settings()) -- SATU toggle metode_aktif dibagi
// bersama Booking & POS, lihat routers/pos.py::METODE_POS_VALID. Kalau
// cuma SATU metode yang aktif, Kasir TIDAK dipaksa memilih (langsung
// dipakai, lihat renderPayment()).
//
// PERMINTAAN Owner: KEDUA tab TIDAK PERNAH loading lagi setelah pemuatan
// PERTAMA di satu sesi -- lihat cache module-level (_cachePengaturan/
// _cacheTransaksiHariIni) & _suntikTransaksiBaru() di bawah ini untuk
// arsitektur lengkapnya (Transaksi Hari Ini diupdate LANGSUNG begitu satu
// transaksi POS lunas, TANPA fetch ulang ke server sama sekali).

const PagePos = (() => {
  // PERMINTAAN Owner: tab "Kasir" & "Transaksi Hari Ini" TIDAK boleh
  // menunggu loading tiap dibuka/pindah tab -- cache di LUAR render()
  // (module-level, bertahan lintas pindah tab/menu SELAMA SPA tidak
  // reload, pola SAMA seperti produk.js/rekap.js::_cacheTerakhir).
  //
  // "pos_kasir" (pengaturan: barber/service/produk/payment settings) pakai
  // flag "halamanKotor" (lihat state.js) HANYA secara LOKAL di sini --
  // SENGAJA TIDAK didaftarkan di hook mutasi generik api.js (endpoint POS
  // sendiri -- buat transaksi/bayar/batalkan -- JUGA mutasi; kalau ikut
  // terdaftar di sana, SATU checkout akan langsung menandai cache ini
  // kotor lagi & memaksa loading di checkout berikutnya, menggagalkan
  // tujuan "tidak ada loading" untuk pemakaian paling umum). Praktisnya:
  // dimuat SEKALI per sesi (default "kotor" sebelum pernah dimuat, lalu
  // ditandai "bersih" & TIDAK PERNAH kotor lagi sampai SPA reload total).
  //
  // "pos_transaksi" (Transaksi Hari Ini): checkout/verifikasi/hapus booking
  // SESI INI SENDIRI tetap TIDAK pernah memicu loading ulang -- begitu
  // lunas, barisnya langsung DISUNTIKKAN ke cache ini (_suntikTransaksiBaru()/
  // suntikBookingLunas()/hapusBookingDariPos(), optimistic update, TANPA
  // fetch ulang), SEGERA diikuti tandaiHalamanBersih("pos_transaksi") supaya
  // flag kotor yang otomatis ditulis mutasi POS/Booking (default konservatif
  // di api.js, SEKARANG mendaftarkan "pos_transaksi") langsung dinetralkan
  // lagi. BUGFIX (dilaporkan Owner, "tidak menyuntik data diam-diam kalau
  // ada user LAIN yang input"): yang BENAR-BENAR berubah di sini -- "pos_
  // transaksi" SEKARANG ikut didaftarkan di FLAG_HALAMAN_SEMUA (api.js),
  // jadi mutasi dari mana pun SELAIN jalur suntik di atas (termasuk dari
  // device/sesi LAIN yang backend-nya sudah tahu, tapi dirty-flag di
  // localStorage sendiri cuma per-BROWSER, tidak lintas device real-time)
  // membuat render() berikutnya di DEVICE INI fetch ulang, bukan cache
  // selamanya seperti sebelumnya. Hapus baris (kolomAksi()) TETAP fetch
  // ulang penuh (butuh angka stok/Rekap yang benar-benar baru dari server,
  // tidak bisa dihitung sendiri di frontend).
  let _cachePengaturan = null; // { userId, data }
  let _cacheTransaksiHariIni = null; // { userId, tanggal, data }
  let _posFitHandler = null; // handler resize layar Kasir 1-layar (lihat renderPilih::fitScreen)

  // BUGFIX (audit lanjutan -- gate overdue hanya dicek SEKALI saat render()
  // pertama, tidak lagi kalau POS dibiarkan terbuka tanpa pindah menu
  // melewati pergantian tanggal WIB) -- lihat _cekUlangOverdueKalauPerlu()
  // di bawah untuk mekanisme lengkapnya.
  //
  // REVISI (PERMINTAAN Owner TEGAS -- hapus timer setInterval 60 detik):
  // SEBELUMNYA ada timer lokal (setInterval, TANPA jaringan sendiri)
  // untuk mendeteksi pergantian tanggal WIB selagi tab dibiarkan terbuka.
  // SEKARANG dihapus total -- pengecekan ulang HANYA terjadi lewat (1)
  // render() pertama kali POS dibuka (gate normal, TIDAK berubah), dan
  // (2) visibilitychange (tab kembali aktif). Server boleh "tidur"/gagal
  // merespons semalaman -- begitu admin membuka tab ini lagi besok pagi
  // (visibilitychange MAUPUN render() baru), request GET BARU otomatis
  // dicoba lagi, lihat _cekUlangOverdueKalauPerlu() di bawah.
  let _overdueRootAktif = null; // root dari render() TERAKHIR yang SEDANG menampilkan tab biasa (gate overdue sudah lolos) -- null kalau belum render/gate masih terkunci/sudah pindah menu.
  // Tanggal WIB TERAKHIR yang BERHASIL diperiksa & BERSIH (null = belum
  // pernah/percobaan terakhir GAGAL) -- dipakai _cekUlangOverdueKalauPerlu()
  // SATU-SATUNYA tujuan: menghindari GET berulang tanpa alasan kalau
  // visibilitychange terpicu berkali-kali PADAHAL tanggal WIB-nya belum
  // berganti sejak terakhir kali SUKSES diperiksa (booking yang dibuat
  // HARI INI tidak mungkin overdue -- lihat booking_db.py::
  // get_booking_overdue_verifikasi() -- jadi tidak ada yang bisa berubah
  // lagi sebelum tanggal WIB berganti). KEGAGALAN (network/timeout/server
  // tidur) TIDAK PERNAH memperbarui nilai ini (lihat catch di
  // _cekUlangOverdueKalauPerlu()) -- supaya percobaan BERIKUTNYA (mis.
  // visibilitychange besok paginya) tetap mengirim GET baru, TIDAK PERNAH
  // "dianggap sudah diperiksa" gara-gara kegagalan sebelumnya.
  let _tanggalWibSaatGateLolos = null;
  let _sedangMemeriksaUlangOverdue = false; // guard anti-tumpang-tindih kalau visibilitychange terpicu dobel hampir bersamaan.

  // FITUR BARU Draft POS (PERMINTAAN Owner): kasir siapkan Barber+Nama
  // Customer LEBIH AWAL, sebelum customer-nya benar-benar siap bayar --
  // lihat pos_draft_db.py untuk arsitektur backend lengkap. Cache array
  // draft, TERSENDIRI dari _cachePengaturan (yang SENGAJA tidak pernah
  // ditandai kotor, lihat catatan di atas) -- "pos_draft" didaftarkan di
  // FLAG_HALAMAN_SEMUA (api.js) persis seperti "pos_transaksi", supaya
  // draft yang dibuat/dihapus dari DEVICE LAIN saat tab Kasir di device
  // ini SEDANG TIDAK terbuka tetap ter-refresh begitu tab Kasir dibuka
  // lagi (push diam-diam HANYA sampai kalau #/pos sedang terbuka, lihat
  // app.js) -- bukan cuma mengandalkan push real-time semata.
  let _cacheDraftList = null; // array baris draft

  // Pointer suntik-diam-diam utk seksi Draft, pola SAMA PERSIS
  // _transaksiHariIniTampilUlang -- diisi saat seksi Draft tab Kasir
  // dirender, direset null di renderBody() begitu pindah tab/menu.
  let _draftTampilUlang = null;

  // Dipanggil app.js begitu push "pos_draft_berubah" masuk -- `daftarBaru`
  // SELALU full list draft terbaru tenant ini (lihat pos_draft_db.py::
  // _kirim_notifikasi_push_draft_berubah()), method PUBLIC (page lain
  // lazy-loaded, lihat page_loader.js).
  function suntikDraftBerubah(daftarBaru) {
    if (!daftarBaru) return;
    _cacheDraftList = daftarBaru;
    MugenState.tandaiHalamanBersih("pos_draft");
    if (typeof _draftTampilUlang === "function") _draftTampilUlang();
  }

  // FITUR Notifikasi Push "Transaksi POS Baru" -> suntik diam-diam REAL-
  // TIME (PERMINTAAN Owner, "kerjakan dengan teliti" -- lanjutan BUGFIX
  // "pos_transaksi" di atas, yang HANYA menjamin tab ini fetch ulang
  // begitu dibuka/dipindah-balik lagi, bukan real-time selama tab SEDANG
  // dilihat). Pola SAMA PERSIS pages/booking.js::_bookingSuntikBaris --
  // diisi renderTransaksiHariIniTab() HANYA saat tab itu yang sedang aktif
  // (null kalau tab aktif sekarang "Kasir"), dipanggil suntikTransaksiLunas()
  // di bawah supaya baris baru dari CHECKOUT DEVICE LAIN langsung tampil
  // di DOM yang SEDANG terlihat, bukan cuma diam-diam masuk ke cache untuk
  // ditampilkan "nanti" begitu tab-nya dibuka lagi.
  let _transaksiHariIniTampilUlang = null;

  // BUGFIX (dilaporkan Owner: booking yang sudah dihapus masih muncul di
  // kartu "Detail Transaksi" walau baris di tabel Service sudah hilang):
  // hapusBookingDariPos() di bawah HANYA menghapus baris dari data.service
  // (benar untuk tabel Service) -- rincian_service/rincian_per_barber
  // (dipakai bukaDetailTransaksi()) TIDAK PERNAH ikut dibersihkan, karena
  // baris Booking List yang dioper ke hapusBookingDariPos() TIDAK punya
  // rincian harga per-service (cuma string gabungan daftar_service, lihat
  // booking_db.get_booking_list()) -- tidak mungkin dikurangi dengan
  // benar dari sini. Satu-satunya cara yang BENAR: muat ulang paksa dari
  // server (diisi renderTransaksiHariIniTab() HANYA saat tab itu sedang
  // aktif, SAMA POLA _transaksiHariIniTampilUlang di atas) -- best-effort,
  // tidak masalah kalau null (tab "Transaksi Hari Ini" belum pernah
  // dibuka sesi ini, nanti fetch fresh sendiri begitu dibuka).
  let _transaksiHariIniMuatUlangPaksa = null;

  // PERBAIKAN Tombol "Saya Sudah Bayar" (konsisten di seluruh alur
  // pembayaran): layar "Menunggu Pembayaran" (renderWaitingGateway()/variant
  // draft di bawah) mendaftarkan callback-nya sendiri di sini SELAMA layar
  // itu masih terbuka -- supaya begitu webhook Faspay mengonfirmasi lunas
  // (push "pos_transaksi_lunas" di bawah) SEMENTARA Kasir masih menatap
  // layar menunggu ini, transaksinya langsung dianggap lunas (sama seperti
  // auto-poll mendeteksinya sendiri) TANPA menunggu tick poll berikutnya
  // atau klik manual -- tombol otomatis TIDAK PERNAH sempat muncul kalau
  // webhook sempat lebih dulu. null kalau tidak ada layar menunggu terbuka.
  let _transaksiMenungguPushCb = null;

  // Dipanggil app.js begitu push "pos_transaksi_lunas" masuk (lihat
  // catatan push_service.py/pos_db.py::_kirim_notifikasi_push_pos_lunas())
  // -- `pos` baris POS lengkap (SAMA PERSIS bentuk yang sudah dipakai
  // _suntikTransaksiBaru() untuk checkout sesi sendiri), method PUBLIC
  // (page lain lazy-loaded, lihat page_loader.js).
  function suntikTransaksiLunas(pos) {
    _suntikTransaksiBaru(pos);
    if (typeof _transaksiHariIniTampilUlang === "function") _transaksiHariIniTampilUlang();
    if (typeof _transaksiMenungguPushCb === "function") _transaksiMenungguPushCb(pos);
  }

  // BUGFIX (dilaporkan Owner: "Rincian Service kosong padahal ada
  // transaksi baru"): rincian_service/total_tips/total_produk (dipakai
  // bukaDetailTransaksi()) HARUS ikut dipelihara di sini juga -- dulu
  // hanya service/produk/rincian_metode/total_keseluruhan yang disuntik,
  // jadi transaksi yang baru checkout (belum sempat fetch ulang penuh)
  // tampil benar di tabel Service tapi KOSONG di modal Detail Transaksi.
  function _tambahRincianService(data, nama, harga) {
    data.rincian_service = data.rincian_service || [];
    const existing = data.rincian_service.find((r) => r.nama === nama);
    if (existing) { existing.jumlah += 1; existing.nominal += harga; }
    else data.rincian_service.push({ nama, jumlah: 1, nominal: harga });
  }

  // FITUR BARU Rincian Per Barber (PERMINTAAN Owner, kartu "Detail
  // Transaksi" -- lihat bukaDetailTransaksi() di bawah): pola SAMA PERSIS
  // _tambahRincianService() di atas (dan alasan yang SAMA -- jaga supaya
  // transaksi yang baru checkout SESI INI langsung benar di modal Detail,
  // tidak perlu tunggu fetch ulang penuh), hanya dikelompokkan per barber
  // dulu sebelum per nama service.
  function _tambahRincianPerBarber(data, barberId, namaBarber, nama, harga) {
    data.rincian_per_barber = data.rincian_per_barber || [];
    let entriBarber = data.rincian_per_barber.find((b) => b.barber_id === barberId);
    if (!entriBarber) {
      entriBarber = { barber_id: barberId, nama_barber: namaBarber || "(barber terhapus)", layanan: [], total_nominal: 0 };
      data.rincian_per_barber.push(entriBarber);
    }
    const existing = entriBarber.layanan.find((r) => r.nama === nama);
    if (existing) { existing.jumlah += 1; existing.nominal += harga; }
    else entriBarber.layanan.push({ nama, jumlah: 1, nominal: harga });
    entriBarber.total_nominal += harga;
  }

  // Simpan sebelum mengirim: respons hilang, reload, dan error gateway 422
  // semuanya dapat terjadi setelah transaksi tersimpan di server.
  const _checkoutSending = new Set();
  function _checkoutKey(scope) {
    const user = MugenState.getUser();
    if (!user || user.id == null || user.tenant_id == null) throw new Error("Identitas akun tidak lengkap; checkout dibatalkan demi keamanan.");
    return `pos_checkout_v1:${user.tenant_id}:${user.id}:${scope}`;
  }
  function _bacaCheckout(scope) {
    try {
      const raw = localStorage.getItem(_checkoutKey(scope));
      if (!raw) return null;
      const pending = JSON.parse(raw);
      if (!pending || !pending.payload || typeof pending.payload.idempotency_key !== "string") throw new Error();
      return pending;
    } catch (_) {
      throw new Error("Penyimpanan checkout tidak dapat dibaca. Jangan buat transaksi baru; periksa transaksi sebelumnya.");
    }
  }
  function _simpanCheckout(scope, pending) {
    try {
      const key = _checkoutKey(scope);
      const raw = JSON.stringify(pending);
      localStorage.setItem(key, raw);
      if (localStorage.getItem(key) !== raw) throw new Error();
    } catch (_) {
      throw new Error("Penyimpanan checkout tidak tersedia. Transaksi tidak dikirim; periksa pengaturan browser.");
    }
  }
  function _hapusCheckout(scope) {
    localStorage.removeItem(_checkoutKey(scope));
  }
  async function _buatTransaksiAman(scope, payload) {
    const serialized = JSON.stringify(payload);
    let pending = _bacaCheckout(scope);
    if (pending && pending.serialized !== serialized) {
      throw new Error("Ada checkout sebelumnya yang belum diselesaikan. Gunakan Pulihkan Checkout atau periksa transaksi sebelum memulai yang baru.");
    }
    if (_checkoutSending.has(scope)) throw new Error("Transaksi sedang diproses.");
    if (!pending) {
      if (!globalThis.crypto || !crypto.randomUUID) throw new Error("Browser tidak mendukung kunci checkout aman.");
      pending = { serialized, payload: { ...payload, idempotency_key: crypto.randomUUID() } };
      _simpanCheckout(scope, pending);
    }
    _checkoutSending.add(scope);
    try {
      const hasil = await MugenApi.post("/api/pos/transaksi", pending.payload);
      if (hasil && hasil.id != null) {
        pending.transaksi_id = hasil.id;
        _simpanCheckout(scope, pending);
      }
      return hasil;
    } catch (e) {
      // BUGFIX (laporan Owner, POS #161/#163 macet 'menunggu' selamanya --
      // lihat catatan panjang di pos_db.py::buat_transaksi() soal ValueError
      // vs IdempotencyNotReady): backend SEKARANG membedakan tegas dua jenis
      // kegagalan gateway lewat status code -- 422 SELALU berarti gagal
      // DEFINITIF (validasi lokal gagal SEBELUM request terkirim ke provider,
      // ATAU provider sendiri menolak jelas -- pos_transaksi sudah ditandai
      // 'batal' di server, AMAN dibersihkan di sini terlepas metode
      // pembayarannya), SEDANGKAN 409 (IdempotencyConflict/IdempotencyNotReady)
      // berarti genuinely tidak pasti (request MUNGKIN sudah diterima
      // provider) -- checkout_key yang sama WAJIB dipertahankan untuk kasus
      // itu saja, bukan untuk SEMUA kegagalan gateway seperti sebelumnya.
      if (e.status === 422) _hapusCheckout(scope);
      else e.message = `${e.message} Hasil checkout belum pasti. Pulihkan checkout yang sama dan periksa transaksi/pembayaran sebelum membuat yang baru.`;
      throw e;
    } finally {
      _checkoutSending.delete(scope);
    }
  }
  function _selesaikanCheckout(id) {
    try {
      const pending = _bacaCheckout("pos");
      if (pending && pending.transaksi_id != null && String(pending.transaksi_id) === String(id)) _hapusCheckout("pos");
    } catch (_) {
      MugenUI.toast("Pembayaran selesai, tetapi data pemulihan belum dapat dihapus. Periksa checkout sebelumnya sebelum transaksi baru.", "error", { force: true });
    }
  }
  function _opsiPemulihanCheckout(container, onPulih, errorBox) {
    let pending;
    try { pending = _bacaCheckout("pos"); } catch (e) { errorBox.textContent = e.message; return; }
    if (!pending) return;
    const info = MugenUI.el("div", { class: "card", style: "margin-top:12px;" },
      "Checkout sebelumnya masih tersimpan. Pulihkan untuk melanjutkan dengan kunci yang sama. Periksa pembayaran sebelum memulai checkout lain.");
    // PERMINTAAN Owner: tombol "Pulihkan Checkout" jadi tulisan+ikon saja
    // (link, pola sama persis tombol "Saya sudah memeriksa..." di bawahnya)
    // -- bukan tombol solid lagi, lebih ringan secara visual untuk kartu
    // yang jarang muncul ini.
    const pulih = MugenUI.el("button", { type: "button", class: "text-link-aksi pos-pulihkan-link", style: "display:inline-flex;align-items:center;gap:6px;margin-top:10px;" },
      [MugenUI.el("span", { html: MugenIcons.refreshCcw }), "Pulihkan Checkout"]);
    pulih.addEventListener("click", async () => {
      try {
        const payload = JSON.parse(pending.serialized);
        const hasil = await MugenUI.withButtonLoading(pulih, () => _buatTransaksiAman("pos", payload));
        onPulih(hasil, payload);
      } catch (e) { errorBox.textContent = e.message; }
    });
    const selesai = MugenUI.el("button", { type: "button", class: "text-link-aksi", style: "display:block;margin-top:10px;" }, "Saya sudah memeriksa checkout sebelumnya");
    selesai.addEventListener("click", async () => {
      // BUGFIX (laporan Owner: popup konfirmasi bawaan browser terlihat
      // kasar/tidak terpercaya, "gentlemen.rivoirsett.com says") -- diganti
      // modal kustom (MugenUI.confirmModal, pola sama di seluruh app ini),
      // pesan juga disederhanakan supaya mudah dipahami kasir.
      if (!(await MugenUI.confirmModal({
        title: "Hapus Data Pemulihan?",
        message: "Pastikan transaksi sebelumnya sudah selesai.",
        confirmText: "Hapus", danger: true,
      }))) return;
      try { _hapusCheckout("pos"); info.remove(); } catch (_) { errorBox.textContent = "Data pemulihan tidak dapat dihapus."; }
    });
    info.appendChild(pulih);
    info.appendChild(selesai);
    container.appendChild(info);
  }

  function _suntikTransaksiBaru(pos) {
    if (!_cacheTransaksiHariIni || !pos) return;
    if (pos.tanggal !== _cacheTransaksiHariIni.tanggal) return; // beda tanggal (jaga2 lewat tengah malam) -- biarkan, nanti fetch fresh saat tab dibuka utk tanggal itu
    // BUGFIX (lihat catatan "pos_transaksi" di api.js): checkout SESI INI
    // SENDIRI -- tandai "bersih" lagi SEGERA setelah suntik, supaya flag
    // kotor otomatis dari mutasi POST /api/pos/transaksi (default
    // konservatif, lihat api.js) tidak memicu loading ulang yang tidak
    // perlu untuk aksinya sendiri.
    MugenState.tandaiHalamanBersih("pos_transaksi");
    const data = _cacheTransaksiHariIni.data;
    // Satu transaksi dapat menghasilkan beberapa baris barber dan produk.
    // Periksa identitas transaksi sebelum menambahkan seluruh kelompok baris.
    if (pos.id != null && [...data.service, ...data.produk].some(
      (row) => row.sumber === "pos" && String(row.pos_id) === String(pos.id)
    )) return;
    // BUGFIX (laporan Owner: ikon "Sudah diupload" tampil di modal Detail
    // Transaksi padahal transaksi ini BELUM PERNAH diupload -- dikonfirmasi
    // lewat data produksi, diupload_ke_rekap masih 0): `data.ada_belum_
    // diupload` SEBELUMNYA HANYA diperbarui (ke `false`) tepat setelah klik
    // Upload berhasil (lihat _tombolUploadRekap() di bawah) -- TIDAK PERNAH
    // di-set ULANG ke `true` di sini saat transaksi BARU (checkout sesi ini
    // SENDIRI maupun push "pos_transaksi_lunas" dari device lain) disuntik
    // ke cache. Kalau cache ini terakhir kali dihitung backend SAAT tidak
    // ada yang pending (mis. baru saja selesai Upload, atau awalnya memang
    // kosong), flag basi `false` itu nyangkut terus walau transaksi BARU
    // (yang pasti belum diupload -- lihat pos_db.py::buat_transaksi(),
    // diupload_ke_rekap SELALU 0 di awal) terus masuk -- modal Detail
    // Transaksi salah menampilkan centang "Sudah diupload" dan Kasir tidak
    // sadar transaksi ini sebenarnya belum masuk Rekap sama sekali. SEKARANG
    // transaksi yang BENAR-BENAR baru disuntik (lolos guard duplikat di
    // atas) SELALU menandai ada_belum_diupload = true.
    data.ada_belum_diupload = true;
    for (const b of pos.daftar_barber || []) {
      if (!b.daftar_service || !b.daftar_service.length) continue;
      data.service.push({
        sumber: "pos", pos_id: pos.id, jam: pos.jam, barber_id: b.barber_id, nama_barber: b.nama,
        daftar_service: b.daftar_service.map((s) => s.nama).join(", "),
        nominal: b.daftar_service.reduce((sum, s) => sum + s.harga, 0),
        tips: b.tips,
      });
      for (const s of b.daftar_service) {
        _tambahRincianService(data, s.nama, s.harga);
        _tambahRincianPerBarber(data, b.barber_id, b.nama, s.nama, s.harga);
      }
      data.total_tips = (data.total_tips || 0) + (b.tips || 0);
    }
    for (const p of pos.daftar_produk || []) {
      data.produk.push({
        sumber: "pos", pos_id: pos.id, jam: pos.jam, nama_produk: p.nama,
        jumlah: p.jumlah, nominal: p.harga_satuan * p.jumlah,
      });
      data.total_produk = (data.total_produk || 0) + p.harga_satuan * p.jumlah;
    }
    data.service.sort((a, c) => (a.jam < c.jam ? -1 : a.jam > c.jam ? 1 : 0));
    data.produk.sort((a, c) => (a.jam < c.jam ? -1 : a.jam > c.jam ? 1 : 0));
    data.rincian_metode = data.rincian_metode || {};
    data.rincian_metode[pos.metode_pembayaran] = (data.rincian_metode[pos.metode_pembayaran] || 0) + pos.total_harga;
    data.total_keseluruhan = (data.total_keseluruhan || 0) + pos.total_harga;
  }

  // FITUR Booking Mandiri (PERMINTAAN Owner): booking (sumber apa pun --
  // Booking Mandiri MAUPUN List Booking yang sudah ada) yang baru jadi
  // LUNAS ikut disuntik ke cache ini, bentuk baris SAMA PERSIS yang
  // dihasilkan backend (pos_db.get_transaksi_hari_ini() -- UNION booking
  // "terverifikasi" + pos_transaksi "lunas", lihat catatan modul), supaya
  // tidak ada cabang render terpisah di tampilan untuk baris "sumber:
  // booking" yang disuntik vs yang datang dari fetch biasa. Dipanggil
  // pages/booking.js (BUKAN dari sini -- method PUBLIC, page lain lazy-
  // loaded lihat page_loader.js) begitu booking jadi lunas.
  function suntikBookingLunas(booking) {
    if (!_cacheTransaksiHariIni || !booking) return;
    if (booking.status_pembayaran !== "terverifikasi") return;
    // BUGFIX (lihat catatan "pos_transaksi" di api.js) -- sama seperti
    // _suntikTransaksiBaru() di atas.
    MugenState.tandaiHalamanBersih("pos_transaksi");
    const data = _cacheTransaksiHariIni.data;
    data.rincian_metode = data.rincian_metode || {};
    // FITUR Rekonsiliasi Pembayaran Booking (PERMINTAAN Owner): uang yang
    // diterima HARI INI (saat verifikasi/"Sudah Bayar" ini terjadi) SELALU
    // masuk Total Keseluruhan/Rincian Pembayaran hari ini, APA PUN tanggal
    // LAYANAN booking-nya (lihat catatan panjang di pos_db.
    // get_transaksi_hari_ini()) -- beda dari daftar Service (appointment
    // list) di bawah yang TETAP cuma tampil kalau tanggal layanannya
    // PERSIS hari ini.
    data.rincian_metode[booking.metode_pembayaran] = (data.rincian_metode[booking.metode_pembayaran] || 0) + booking.total_harga;
    data.total_keseluruhan = (data.total_keseluruhan || 0) + booking.total_harga;
    if (booking.tanggal !== _cacheTransaksiHariIni.tanggal) {
      // Dibayar hari ini, TAPI layanannya bukan hari ini -- tidak masuk
      // daftar Service (appointment list hari ini tetap murni tanggal
      // layanan), cukup baris penyesuaian "+" merah yang menjelaskan
      // kenapa Total Keseluruhan bertambah.
      data.penyesuaian = data.penyesuaian || [];
      data.penyesuaian.push({
        arah: "tambah", nominal: booking.total_harga, booking_id: booking.id,
        label: `${booking.customer_nama || booking.nama_barber} -- booking tanggal ${booking.tanggal}`,
      });
      // BUKAN disentuh di sini -- status upload booking ini dilacak
      // backend terhadap tanggal LAYANANnya sendiri (booking.tanggal, beda
      // dari hari ini), lihat pos_db.py::ada_transaksi_belum_diupload().
      return;
    }
    // BUGFIX (lihat catatan panjang ada_belum_diupload di _suntikTransaksiBaru()
    // di atas -- gap yang SAMA PERSIS berlaku di sini): booking yang baru
    // terverifikasi/"Sudah Bayar" dengan tanggal LAYANAN hari ini SELALU
    // diupload_ke_rekap=0 di awal (lihat booking_db.py::verifikasi_
    // pembayaran()) -- backend menghitungnya sebagai "belum diupload" untuk
    // hari ini (pos_db.py::ada_transaksi_belum_diupload()), jadi cache lokal
    // ini WAJIB ikut menandainya, bukan membiarkan flag basi dari
    // perhitungan backend SEBELUM booking ini ada.
    data.ada_belum_diupload = true;
    // Guard idempoten -- hindari baris dobel kalau (jarang) dipanggil 2x
    // untuk booking yang sama (mis. klik dobel tombol Verifikasi/Sudah Bayar).
    if (data.service.some((s) => s.sumber === "booking" && s.booking_id === booking.id)) return;
    data.service.push({
      sumber: "booking", booking_id: booking.id, jam: booking.jam_mulai,
      barber_id: booking.barber_id, nama_barber: booking.nama_barber,
      daftar_service: booking.daftar_service, nominal: booking.total_harga,
      nama_customer: booking.customer_nama,
    });
    data.service.sort((a, c) => (a.jam < c.jam ? -1 : a.jam > c.jam ? 1 : 0));
    // BUGFIX (lihat catatan _tambahRincianService di atas): `booking.items`
    // (array {nama_service, harga}, lihat booking_db.get_booking()) dipakai
    // kalau ada -- caller yang memanggil method ini dengan objek booking
    // PENUH (hasil POST /api/booking/mandiri atau GET /api/booking/{id}
    // setelah verifikasi) selalu punya field ini.
    for (const it of booking.items || []) {
      _tambahRincianService(data, it.nama_service, it.harga);
      _tambahRincianPerBarber(data, booking.barber_id, booking.nama_barber, it.nama_service, it.harga);
    }
  }

  // BUGFIX "Transaksi Hari Ini POS tidak langsung update saat booking yang
  // SUDAH LUNAS dihapus dari List Booking" (PERMINTAAN Owner): kebalikan
  // suntikBookingLunas() di atas -- backend (booking_db.hapus_booking())
  // SUDAH benar membangun ulang baris transaksi barber+tanggal itu begitu
  // booking terverifikasi dihapus, tapi cache module-level ini (kalau tab
  // "Transaksi Hari Ini" sedang/pernah dibuka sesi ini) tidak pernah
  // diberitahu, jadi baris lama nyangkut sampai F5. Dipanggil
  // pages/booking.js SETELAH hapus booking sukses, dengan data booking
  // (baris tabel `r`, SUDAH berisi metode_pembayaran/total_harga/tanggal/
  // daftar_service -- lihat booking_db.get_booking_list()) SEBELUM baris
  // itu benar-benar dihapus dari server.
  function hapusBookingDariPos(booking) {
    if (!_cacheTransaksiHariIni || !booking) return;
    if (booking.status_pembayaran !== "terverifikasi") return; // belum lunas -- tidak pernah ikut disuntik, tidak ada yang perlu dibersihkan
    // BUGFIX (lihat catatan "pos_transaksi" di api.js) -- sama seperti
    // _suntikTransaksiBaru() di atas.
    MugenState.tandaiHalamanBersih("pos_transaksi");
    const data = _cacheTransaksiHariIni.data;
    data.rincian_metode = data.rincian_metode || {};
    data.rincian_metode[booking.metode_pembayaran] = (data.rincian_metode[booking.metode_pembayaran] || 0) - booking.total_harga;
    data.total_keseluruhan = (data.total_keseluruhan || 0) - booking.total_harga;
    // BUGFIX (dilaporkan Owner: booking yang sudah dihapus masih muncul di
    // kartu "Detail Transaksi"): rincian_service/rincian_per_barber TIDAK
    // dikurangi di sini (lihat catatan panjang di deklarasi
    // _transaksiHariIniMuatUlangPaksa di atas -- `booking` di sini tidak
    // punya harga per-service, tidak mungkin dikurangi dengan benar) --
    // muat ulang paksa dari server di latar belakang supaya KEDUA field
    // itu (dan field lain yang mungkin ikut meleset) benar lagi, best-
    // effort/diam-diam, tidak menunda baris service/penyesuaian di bawah
    // yang SUDAH benar dihapus secara instan.
    if (typeof _transaksiHariIniMuatUlangPaksa === "function") _transaksiHariIniMuatUlangPaksa();
    if (booking.tanggal !== _cacheTransaksiHariIni.tanggal) {
      if (data.penyesuaian) {
        const idxPenyesuaian = data.penyesuaian.findIndex((p) => p.booking_id === booking.id);
        if (idxPenyesuaian >= 0) data.penyesuaian.splice(idxPenyesuaian, 1);
      }
      return;
    }
    const idxService = data.service.findIndex((s) => s.sumber === "booking" && s.booking_id === booking.id);
    if (idxService >= 0) data.service.splice(idxService, 1);
  }

  // FITUR "Rekap tidak refresh, cuma tambah baris diam-diam" (PERMINTAAN
  // Owner): dulu HANYA pernah disambungkan ke Input Data (lihat komentar
  // lama di routers/rekap.py::rekap_transaksi_baris(), yang bahkan
  // menyebut "pola sama Transaksi Hari Ini POS" padahal belum pernah
  // benar-benar dipakai POS) -- akibatnya menu Rekap SELALU skeleton
  // loading begitu dibuka setelah ada transaksi POS baru, walau sudah
  // terbuka sesi ini. `ids`: hasil.rekap_transaksi_ids dari respons
  // bayar-cash/verifikasi/status (PAID) -- lihat pos_db.py::
  // get_rekap_transaksi_ids(). Best-effort, gagal diam-diam (baris baru
  // TETAP kelihatan begitu Rekap dibuka/di-refresh biasa).
  function suntikKeRekap(ids) {
    if (!ids || !ids.length) return;
    if (typeof PageRekap === "undefined" || typeof PageRekap.suntikBarisTransaksi !== "function") return;
    for (const id of ids) {
      MugenApi.get(`/api/rekap/transaksi/baris/${id}`)
        .then((baris) => PageRekap.suntikBarisTransaksi(baris))
        .catch(() => {});
    }
  }

  // FITUR BARU Penguncian Upload Rekap (PERMINTAAN Owner): format tanggal+
  // jam WIB dari `created_at` booking -- disimpan naive TANPA offset tapi
  // selalu waktu server (UTC, lihat booking_db.py::tanggal_wib_dari_
  // timestamp()), jadi "+Z" dulu supaya Date() tahu ini UTC, BARU
  // diformat ulang ke Asia/Jakarta (pola SAMA alasannya dengan
  // pages/booking.js::FORMAT_TANGGAL_WIB -- jangan pernah pakai TZ
  // device/browser untuk ini).
  const _FORMAT_TGL_OVERDUE_WIB = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });
  const _FORMAT_JAM_OVERDUE_WIB = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  function _tanggalJamWibDariCreatedAt(createdAtNaive) {
    if (!createdAtNaive) return { tanggal: null, jam: "-" };
    const d = new Date(`${createdAtNaive}Z`);
    // BUGFIX (audit lanjutan -- Invalid Date melempar RangeError tak
    // tertangkap): Intl.DateTimeFormat.format() MELEMPAR RangeError (bukan
    // diam-diam mengembalikan string kosong) kalau argumennya Invalid Date
    // -- _bookingOverdueValid() di bawah SUDAH divalidasi supaya ini tidak
    // ter-trigger dari jalur overdue, TAPI fungsi ini sendiri tetap dijaga
    // di sini (defense in depth, berdiri sendiri apa pun pemanggilnya).
    if (isNaN(d.getTime())) return { tanggal: null, jam: "-" };
    return { tanggal: _FORMAT_TGL_OVERDUE_WIB.format(d), jam: _FORMAT_JAM_OVERDUE_WIB.format(d) };
  }

  // Dialog konfirmasi Ya/Tidak untuk SATU booking overdue (PERMINTAAN
  // Owner, lihat catatan panjang di _pastikanBookingOverdueTuntas()) --
  // SENGAJA TIDAK pakai MugenUI.confirmModal() (klik di luar kotak/overlay
  // di sana resolve(false), yang di sini berarti "Tidak" = BATALKAN booking
  // customer, terlalu berbahaya untuk aksi tidak sengaja) -- modal INI
  // HANYA bisa ditutup lewat salah satu tombol, tidak ada cara lain.
  function _dialogKonfirmasiOverdue(booking) {
    return new Promise((resolve) => {
      const { tanggal, jam } = _tanggalJamWibDariCreatedAt(booking.created_at);
      const pesan = `Booking ${booking.customer_nama} dibuat tanggal `
        + `${tanggal ? MugenUI.namaTanggalIndo(tanggal) : "-"} jam ${jam}, belum diverifikasi. `
        + "Apakah customer ini sudah membayar?";
      const overlay = MugenUI.el("div", { class: "modal-overlay" });
      const box = MugenUI.el("div", { class: "modal-box" });
      box.appendChild(MugenUI.el("h3", {}, "Verifikasi Booking Tertunda"));
      box.appendChild(MugenUI.el("p", {}, pesan));
      const btnTidak = MugenUI.el("button", { type: "button", class: "btn-danger" }, "Tidak");
      const btnYa = MugenUI.el("button", { type: "button", class: "btn-primary" }, "Ya");
      box.appendChild(MugenUI.el("div", { class: "modal-actions" }, [btnTidak, btnYa]));
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      function tutup(hasil) { overlay.remove(); resolve(hasil); }
      btnTidak.addEventListener("click", () => tutup(false));
      btnYa.addEventListener("click", () => tutup(true));
    });
  }

  // BUGFIX (audit lanjutan -- celah fail-open): tombol "Coba Lagi" yang
  // ditampilkan `_pastikanBookingOverdueTuntas()` di bawah SAAT GET
  // /api/pos/booking-overdue gagal (network/server bermasalah) -- SATU
  // kali klik = SATU kali percobaan ulang, `{ once: true }` + `disabled`
  // SEKETIKA dipasang supaya klik ganda/cepat tidak memicu lebih dari satu
  // permintaan (PERMINTAAN Owner poin 8). TIDAK ADA retry otomatis/
  // interval sama sekali -- murni menunggu klik, sama seperti loop Ya/Tidak
  // di bawahnya yang juga murni reaktif.
  function _tungguKlikCobaLagiOverdue(gateBox, pesanError) {
    return new Promise((resolve) => {
      gateBox.innerHTML = "";
      gateBox.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-bottom:10px;" }, pesanError));
      const btn = MugenUI.el("button", { type: "button", class: "btn-primary" }, "Coba Lagi");
      gateBox.appendChild(btn);
      btn.addEventListener("click", () => {
        btn.disabled = true;
        btn.textContent = "Memeriksa...";
        resolve();
      }, { once: true });
    });
  }

  // FITUR BARU Penguncian Upload Rekap (PERMINTAAN Owner): "POS tidak bisa
  // digunakan sampai admin konfirmasi dulu bookingannya" -- dipanggil dari
  // render() SEBELUM tab apa pun ditampilkan. Loop MURNI reaktif (TIDAK
  // ada polling/interval -- lihat diskusi panjang soal ini): tiap kali
  // satu booking diputuskan, langsung fetch ulang daftar (server sudah
  // tuntas memproses Ya/Tidak secara síncron, termasuk rebuild Rekap untuk
  // "Ya" -- lihat booking_db.resolve_booking_overdue()), sampai server
  // bilang kosong. Return true = boleh lanjut render tab biasa, false =
  // gateBox SUDAH diisi pesan terkunci, caller WAJIB berhenti (jangan
  // render tab apa pun lagi).
  //
  // BUGFIX (audit lanjutan -- celah fail-open "GET gagal -> dianggap tidak
  // ada overdue"): SEBELUM perbaikan ini, `catch` di bawah langsung
  // `return true` begitu GET /api/pos/booking-overdue gagal (network/
  // server bermasalah) -- POS langsung terbuka SEOLAH sudah dipastikan
  // tidak ada booking overdue, padahal pemeriksaannya sendiri belum
  // pernah benar-benar berhasil (fail-OPEN, menyalahi tujuan fitur ini).
  // SEKARANG fail-CLOSED: gagal fetch TIDAK PERNAH membuka POS -- pesan
  // jelas + tombol "Coba Lagi" ditampilkan (_tungguKlikCobaLagiOverdue()
  // di atas), loop menunggu klik lalu mengulang GET dari awal. Berhasil &
  // kosong -> lanjut normal. Berhasil & masih ada isi -> lanjut ke dialog
  // Ya/Tidak yang SUDAH ADA di bawah (TIDAK diubah). Gagal lagi -> pesan +
  // tombol yang SAMA ditampilkan ulang, POS tetap terkunci.
  //
  // BUGFIX (audit lanjutan -- elemen array bisa `null`/objek tanpa field
  // wajib): Array.isArray(daftar) SAJA tidak cukup -- array itu sendiri
  // BISA valid tapi isinya `null` (bikin _dialogKonfirmasiOverdue() melempar
  // TypeError TAK TERTANGKAP saat mengakses `booking.created_at`, merambat
  // keluar dari _pastikanBookingOverdueTuntas() tanpa pernah tertangkap
  // try/catch mana pun, merusak render() sepenuhnya) ATAU objek tanpa `id`
  // (lolos sampai ke endpoint resolve dengan URL ".../undefined/resolve").
  // Setiap elemen WAJIB berupa objek dengan `id` (angka/string) DAN
  // `created_at`/`customer_nama` berupa string -- field minimum yang
  // dipakai _dialogKonfirmasiOverdue()/endpoint resolve di bawah.
  // BUGFIX (audit lanjutan -- validasi id/created_at terlalu longgar):
  // SEBELUMNYA `typeof b.id === "number"` meloloskan 0/negatif/BAHKAN NaN
  // (typeof NaN tetap "number"), dan `typeof b.id === "string"` meloloskan
  // string kosong/non-numerik -- id semacam itu LOLOS validasi di sini,
  // baru gagal belakangan di endpoint resolve (404/422), berakhir di
  // "Gagal memproses booking tertunda" yang JALAN BUNTU (return false,
  // POS tetap terkunci, tidak ada mekanisme Coba Lagi lagi -- beda dari
  // celah GET yang sudah bisa retry). created_at pun SEBELUMNYA cuma
  // dicek typeof === "string" -- string APA PUN lolos, termasuk yang
  // BUKAN tanggal valid, baru meledak belakangan (lihat BUGFIX RangeError
  // di _tanggalJamWibDariCreatedAt() di atas). SEKARANG id WAJIB bilangan
  // bulat positif (angka ATAU string digit tanpa nol di depan), DAN
  // created_at WAJIB benar-benar bisa di-parse jadi tanggal valid --
  // keduanya divalidasi DI SINI, di gerbang yang sama (lihat
  // _pastikanBookingOverdueTuntas() di bawah), supaya data tak valid masuk
  // ke jalur error+Coba Lagi yang SAMA seperti respons gagal/bukan-array,
  // bukan lolos sampai menyebabkan dialog/endpoint gagal di jalur buntu.
  function _bookingOverdueValid(b) {
    if (!b || typeof b !== "object") return false;
    const idValid = (typeof b.id === "number" && Number.isInteger(b.id) && b.id > 0)
      || (typeof b.id === "string" && /^[1-9][0-9]*$/.test(b.id));
    if (!idValid) return false;
    if (typeof b.created_at !== "string" || !b.created_at.trim()) return false;
    if (isNaN(new Date(`${b.created_at}Z`).getTime())) return false;
    return typeof b.customer_nama === "string";
  }

  // BUGFIX (audit lanjutan -- celah bentuk respons tidak valid): GET yang
  // "berhasil" (HTTP 2xx, tidak masuk `catch` di bawah) TAPI isinya BUKAN
  // array (mis. `{}`/`null`/format rusak lain -- respons tak terduga dari
  // proxy/CDN/middleware, bukan dari endpoint ini sendiri yang SELALU
  // balas array) TIDAK BOLEH diperlakukan sama dengan "daftar kosong".
  // `!daftar.length` pada `{}`/`null` bisa SALAH mengembalikan `true`
  // (mis. `{}.length` adalah `undefined`, `!undefined` adalah `true`),
  // yang berarti POS SALAH dianggap aman dibuka padahal pemeriksaannya
  // tidak benar-benar memberi jawaban valid. SEKARANG divalidasi eksplisit
  // lewat `Array.isArray()` DAN `_bookingOverdueValid()` di SETIAP elemen
  // (lihat catatan di atas) -- bentuk tak valid (array bukan array, ATAU
  // array berisi elemen cacat) diperlakukan PERSIS seperti gagal fetch
  // (pesan + tombol Coba Lagi, POS tetap terkunci), BUKAN jalur baru --
  // reuse `_tungguKlikCobaLagiOverdue()` yang sama.
  // BUGFIX (audit lanjutan -- gate overdue hanya dicek SEKALI saat render()
  // pertama kali): kalau admin membuka POS SEBELUM tengah malam WIB, lolos
  // gate (tidak ada overdue), lalu MEMBIARKAN tab itu terbuka tanpa pindah
  // menu sampai lewat tengah malam -- booking yang dibuat "kemarin"
  // (relatif tanggal WIB BARU) baru akan ketahuan overdue kalau admin
  // pindah menu lalu kembali (render() dipanggil ulang) atau reload manual.
  // SEKARANG dicek ulang lewat endpoint GET /api/pos/booking-overdue YANG
  // SAMA (BUKAN endpoint baru) SATU-SATUNYA pemicu tambahan: tab kembali
  // terlihat (visibilitychange) selagi masih di menu POS -- REVISI
  // (PERMINTAAN Owner TEGAS): timer setInterval lokal yang SEBELUMNYA ada
  // di sini (mendeteksi pergantian tanggal WIB sendiri) DIHAPUS TOTAL --
  // BUKAN diganti polling jaringan apa pun, visibilitychange SAJA yang
  // memicu pengecekan ulang. Ada overdue baru -> root di-render ULANG dari
  // awal (render() lagi), gate yang SAMA (_pastikanBookingOverdueTuntas()
  // di bawah) menangani sisanya (termasuk dialog Ya/Tidak) -- reuse TOTAL
  // alur yang sudah ada, bukan UI baru.
  //
  // BUGFIX lanjutan (PERMINTAAN Owner TEGAS -- kegagalan GET tidak boleh
  // membuat tanggal "dianggap sudah diperiksa"): server boleh TIDUR/gagal
  // merespons (timeout/gangguan jaringan) semalaman -- SEBELUM perbaikan
  // ini pun sudah TIDAK PERNAH menandai _tanggalWibSaatGateLolos saat GET
  // gagal (lihat `catch` di bawah, `return` lebih dulu), jadi perilaku ini
  // DIPERTAHANKAN secara eksplisit: kegagalan apa pun (server tidur,
  // timeout, jaringan terputus) membuat _tanggalWibSaatGateLolos TETAP
  // bernilai LAMA (tanggal sebelumnya, atau tetap `null` kalau belum
  // pernah sukses) -- begitu admin membuka tab ini lagi besok pagi
  // (visibilitychange), `tanggalSekarang !== _tanggalWibSaatGateLolos`
  // PASTI benar (tanggal sudah berganti, ATAU memang belum pernah sukses
  // sama sekali), jadi GET BARU otomatis dicoba lagi -- TIDAK PERNAH
  // "terlewat" gara-gara kegagalan semalam.
  async function _cekUlangOverdueKalauPerlu() {
    if (_sedangMemeriksaUlangOverdue || !_overdueRootAktif) return;
    if (!location.hash.startsWith("#/pos")) return;
    // Sudah BERHASIL diperiksa & bersih untuk tanggal WIB SEKARANG --
    // tidak perlu GET lagi (lihat catatan _tanggalWibSaatGateLolos di
    // deklarasinya). Kalau nilainya `null` (belum pernah sukses) ATAU
    // tanggal LAMA (percobaan terakhir gagal, ATAU tanggal memang sudah
    // berganti) -- TIDAK sama dengan sekarang, lanjut GET.
    if (_tanggalWibSaatGateLolos === MugenUI.isoHariIniWib()) return;
    _sedangMemeriksaUlangOverdue = true;
    try {
      let daftar;
      try {
        daftar = await MugenApi.get("/api/pos/booking-overdue");
      } catch (e) {
        // Server tidur/timeout/gangguan jaringan -- JANGAN perbarui
        // _tanggalWibSaatGateLolos (lihat catatan panjang di atas fungsi
        // ini) supaya pemicu BERIKUTNYA (visibilitychange lagi) tetap
        // mencoba GET baru, bukan diam-diam dianggap "sudah diperiksa".
        return;
      }
      // user sudah pindah menu/render() lain sudah jalan selagi GET di atas
      // berlangsung -- jangan render ulang root yang sudah tidak terlihat.
      if (!_overdueRootAktif || !location.hash.startsWith("#/pos")) return;
      if (!Array.isArray(daftar) || !daftar.every(_bookingOverdueValid) || daftar.length) {
        // Ada overdue baru (ATAU respons tak terduga -- perlakukan sama
        // amannya, biar render() dari awal yang menentukan via gate yang
        // sudah ada).
        const root = _overdueRootAktif;
        _overdueRootAktif = null;
        await render(root);
      } else {
        _tanggalWibSaatGateLolos = MugenUI.isoHariIniWib(); // berhasil & bersih -- cegah GET berulang tanpa alasan sampai tanggal WIB benar-benar berganti lagi.
      }
    } finally {
      _sedangMemeriksaUlangOverdue = false;
    }
  }

  async function _pastikanBookingOverdueTuntas(root, izinKelola) {
    const gateBox = MugenUI.el("div");
    root.appendChild(gateBox);
    for (;;) {
      let daftar;
      try {
        daftar = await MugenApi.get("/api/pos/booking-overdue");
      } catch (e) {
        await _tungguKlikCobaLagiOverdue(
          gateBox,
          "Gagal memeriksa booking yang masih menunggu konfirmasi -- periksa koneksi internet Anda atau coba lagi "
          + "sesaat lagi kalau server sedang bermasalah. POS belum bisa dibuka sampai pemeriksaan ini berhasil.",
        );
        continue; // SATU percobaan ulang per klik tombol, bukan otomatis/interval -- lihat catatan di atas.
      }
      if (!Array.isArray(daftar) || !daftar.every(_bookingOverdueValid)) {
        await _tungguKlikCobaLagiOverdue(
          gateBox,
          "Respons pemeriksaan booking tidak valid -- coba lagi sesaat lagi. "
          + "POS belum bisa dibuka sampai pemeriksaan ini berhasil.",
        );
        continue; // SAMA PERSIS alur gagal fetch di atas -- bentuk tak valid BUKAN "daftar kosong".
      }
      gateBox.innerHTML = ""; // fetch berhasil & bentuknya valid -- bersihkan pesan error/tombol Coba Lagi kalau ada dari percobaan sebelumnya.
      if (!daftar.length) {
        gateBox.remove();
        return true;
      }
      if (!izinKelola) {
        gateBox.appendChild(MugenUI.emptyState(
          `Masih ada ${daftar.length} booking yang belum diverifikasi/dibatalkan. `
          + "POS terkunci sampai Admin/Owner menyelesaikannya."
        ));
        return false;
      }
      const booking = daftar[0];
      const sudahBayar = await _dialogKonfirmasiOverdue(booking);
      try {
        await MugenApi.post(`/api/pos/booking-overdue/${booking.id}/resolve`, { sudah_bayar: sudahBayar });
        MugenUI.toast(
          sudahBayar ? "Booking diverifikasi & sudah masuk Rekap." : "Booking dibatalkan, notifikasi terkirim.",
          "success", { force: true },
        );
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        gateBox.appendChild(MugenUI.emptyState("Gagal memproses booking tertunda. Coba buka ulang menu POS."));
        return false;
      }
    }
  }

  // REDESIGN POS (ikuti gambar referensi, PERMINTAAN Owner): header
  // ikon+label tebal menggantikan <label> polos di atas tiap bagian form
  // (Barber/Service/Tips/Produk, baik wizard biasa maupun Draft POS) --
  // MURNI dekorasi (bukan elemen <label> sungguhan, section-section ini
  // tidak pernah terikat ke satu <input> tunggal lewat `for=`), teks label
  // TIDAK berubah sama sekali dari sebelumnya. Warna chip reuse
  // `icon-chip--purple2` yang SUDAH ADA (dipakai kartu statistik Dashboard),
  // TAPI ukurannya pakai `.pos-chip-sm` (20px) -- diukur presisi dari piksel
  // foto referensi (chip di foto HANYA ~20px, BUKAN 30px seperti
  // `.card-collapse-icon` dasar yang dipakai Dashboard) -- lihat style.css.
  // Kartu pilihan metode pembayaran (REDESAIN layar Pembayaran, foto
  // referensi): ikon + nama metode + radio bulat. Dipakai layar Pembayaran
  // Kasir DAN pembayaran draft.
  function kartuMetodePos(o, dipilih) {
    return MugenUI.el("button", { type: "button", class: "pos-metode-kartu" + (dipilih ? " selected" : "") }, [
      MugenUI.el("span", { class: "pos-metode-ikon", html: o.icon || MugenIcons.gateway }),
      MugenUI.el("span", { class: "pos-metode-nama" }, o.label),
      MugenUI.el("span", { class: "pos-metode-radio" }),
    ]);
  }

  // ======= KOMPONEN BERSAMA LAYAR PEMBAYARAN (REDESAIN, foto referensi) =======
  // Dipakai layar Pembayaran + lanjutannya (Tunai, QRIS Manual, Payment
  // Gateway QRIS/VA) baik di tab Kasir maupun alur Draft -- HANYA tampilan;
  // seluruh logika (polling, cek ulang, batalkan, bayar cash) tetap di
  // fungsi render masing-masing.
  function hitungRingkasanPos(pengaturan, jasaItems, produkMap) {
    let service = 0, tips = 0, produk = 0, nBarber = 0, nProduk = 0;
    for (const it of (jasaItems || [])) {
      if (!it.serviceIds || !it.serviceIds.length) continue;
      nBarber++;
      tips += it.tips || 0;
      for (const sid of it.serviceIds) { const s = pengaturan.services.find((x) => x.id === sid); if (s) service += s.harga; }
    }
    for (const pid of Object.keys(produkMap || {})) {
      const qty = produkMap[pid];
      if (qty > 0) { nProduk++; const p = pengaturan.produk.find((x) => x.id === Number(pid)); if (p) produk += p.harga_jual * qty; }
    }
    return { nBarber, service, nProduk, produk, tips, total: service + produk + tips };
  }

  function kepalaPembayaranPos(onKembali) {
    const btn = MugenUI.el("button", { type: "button", class: "pos-icon-btn", "aria-label": "Kembali", title: "Kembali", html: MugenIcons.chevronKiri });
    btn.addEventListener("click", onKembali);
    return MugenUI.el("div", { class: "pos-pay-head" }, [btn, MugenUI.el("h2", {}, "Pembayaran")]);
  }

  // Kartu atas: kotak ungu "Metode Pembayaran: <nama>" (+ chip opsional di
  // kanan) dan "Ringkasan Transaksi".
  function kartuMetodeRingkasanPos({ nama, ikon, chip, ringkasan }) {
    const rp = (n) => MugenUI.formatRupiah(n);
    const baris = (label, nominal) => MugenUI.el("div", { class: "pos-ring-row" }, [
      MugenUI.el("span", {}, label), MugenUI.el("span", { class: "pos-ring-nilai" }, rp(nominal)),
    ]);
    const kartu = MugenUI.el("div", { class: "pos-box pos-pay-box" }, [
      MugenUI.el("div", { class: "pos-total-banner pos-metode-banner" }, [
        MugenUI.el("span", { class: "pos-total-banner-ikon", html: ikon }),
        MugenUI.el("div", { class: "pos-metode-banner-teks" }, [
          MugenUI.el("div", { class: "pos-total-banner-label" }, "Metode Pembayaran"),
          MugenUI.el("div", { class: "pos-metode-banner-nama" }, nama),
        ]),
        ...(chip ? [chip] : []),
      ]),
      MugenUI.el("div", { class: "pos-ring-judul pos-ring-judul--garis" }, "Ringkasan Transaksi"),
    ]);
    if (ringkasan.nBarber) kartu.appendChild(baris(`Service (${ringkasan.nBarber} barber)`, ringkasan.service));
    if (ringkasan.nProduk) kartu.appendChild(baris(`Produk (${ringkasan.nProduk} item)`, ringkasan.produk));
    if (ringkasan.tips) kartu.appendChild(baris("Tips", ringkasan.tips));
    kartu.appendChild(MugenUI.el("div", { class: "pos-total-bar" }, [
      MugenUI.el("span", {}, "Total Pembayaran"), MugenUI.el("span", { class: "pos-total-nilai" }, rp(ringkasan.total)),
    ]));
    return kartu;
  }

  function chipMetodePos(teks, ikon, info) {
    const chip = MugenUI.el("span", { class: "pos-chip-metode", title: info || "" }, [
      ...(ikon ? [MugenUI.el("span", { class: "pos-btn-ikon", html: ikon })] : []),
      MugenUI.el("span", {}, teks),
      ...(info ? [MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.infoCircle })] : []),
    ]);
    return chip;
  }

  function judulKartuPos(ikon, judul, sub) {
    return MugenUI.el("div", { class: "pos-kartu-judul" }, [
      MugenUI.el("span", { class: "pos-kartu-judul-ikon", html: ikon }),
      MugenUI.el("div", {}, [
        MugenUI.el("div", { class: "pos-kartu-judul-teks" }, judul),
        ...(sub ? [MugenUI.el("div", { class: "pos-kartu-judul-sub" }, sub)] : []),
      ]),
    ]);
  }

  function tombolAksiPos(kelas, ikon, teks) {
    return MugenUI.el("button", { type: "button", class: kelas }, [
      ...(ikon ? [MugenUI.el("span", { class: "pos-btn-ikon", html: ikon })] : []),
      MugenUI.el("span", {}, teks),
    ]);
  }

  // Kartu "Pembayaran Tunai": Uang Diterima + pilihan nominal cepat +
  // Kembalian + tombol Selesaikan/Batalkan.
  function kartuTunaiPos(total) {
    const rp = (n) => MugenUI.formatRupiah(n);
    const inputUang = MugenUI.el("input", { type: "text", class: "pos-uang-input", placeholder: "Kosongkan jika uang pas" });
    MugenUI.attachNumericKeypad(inputUang, { rupiah: true, label: "Uang Diterima" });
    const btnHapusUang = MugenUI.el("button", { type: "button", class: "pos-uang-hapus", "aria-label": "Hapus", html: MugenIcons.xCircle });
    btnHapusUang.addEventListener("click", () => { inputUang.value = ""; inputUang.dispatchEvent(new Event("input")); });
    // Nominal cepat: uang pas lalu kelipatan di atasnya (langkah mengikuti besar total).
    const langkah = total < 50000 ? 5000 : (total < 200000 ? 10000 : 50000);
    const opsi = [total];
    let n = Math.ceil(total / langkah) * langkah;
    if (n === total) n += langkah;
    while (opsi.length < 4) { opsi.push(n); n += langkah; }
    const barisChip = MugenUI.el("div", { class: "pos-uang-chip-baris" });
    function tandaiChip() {
      const v = MugenUI.parseAngka(inputUang.value);
      for (const c of barisChip.children) c.classList.toggle("selected", inputUang.value.trim() !== "" && Number(c.dataset.nominal) === v);
    }
    for (const nominal of opsi) {
      const c = MugenUI.el("button", { type: "button", class: "pos-uang-chip", "data-nominal": String(nominal) }, rp(nominal));
      c.addEventListener("click", () => { inputUang.value = MugenUI.nilaiTampilAngka(nominal); inputUang.dispatchEvent(new Event("input")); });
      barisChip.appendChild(c);
    }
    inputUang.addEventListener("input", tandaiChip);

    const labelKembalian = MugenUI.el("span", { class: "pos-kembalian-label" }, "Kembalian");
    const nilaiKembalian = MugenUI.el("span", { class: "pos-kembalian-nilai" });
    const kembalianBox = MugenUI.el("div", { class: "pos-kembalian" }, [
      MugenUI.el("span", { class: "pos-kembalian-ikon", html: MugenIcons.cash }), labelKembalian, nilaiKembalian,
    ]);
    function setKembalian(sisa) {
      const kurang = sisa < 0;
      kembalianBox.classList.toggle("kurang", kurang);
      labelKembalian.textContent = kurang ? "Kurang" : "Kembalian";
      nilaiKembalian.textContent = rp(Math.abs(sisa));
    }

    const errorBox = MugenUI.el("div", { class: "login-error pos-error" });
    const btnSelesai = tombolAksiPos("pos-btn-ungu pos-btn-penuh", MugenIcons.checkCircle, "Selesaikan Pembayaran");
    const btnBatal = tombolAksiPos("pos-btn-hapus pos-btn-penuh", MugenIcons.close, "Batalkan Transaksi");
    const el = MugenUI.el("div", { class: "pos-box pos-pay-box" }, [
      judulKartuPos(MugenIcons.cash, "Pembayaran Tunai"),
      MugenUI.el("div", { class: "pos-uang-label" }, "Uang Diterima"),
      MugenUI.el("div", { class: "pos-uang-wrap" }, [inputUang, btnHapusUang]),
      barisChip, kembalianBox, errorBox,
    ]);
    return { el, inputUang, setKembalian, errorBox, btnSelesai, btnBatal };
  }

  // Kartu "QRIS Merchant" (QRIS manual: foto QRIS toko yang di-upload Superadmin).
  function kartuQrisManualPos(pengaturan, instruksi) {
    const isi = [];
    if (pengaturan.qris_url) {
      isi.push(MugenUI.el("div", { class: "book-qris-wrap" },
        MugenUI.el("img", { src: MUGEN_API_BASE + pengaturan.qris_url, class: "book-qris-img", alt: "QRIS" })));
    } else {
      isi.push(MugenUI.el("div", { class: "pos-kosong" }, "Foto QRIS belum diunggah Superadmin."));
    }
    if (pengaturan.qris_merchant_nama) isi.push(MugenUI.el("div", { class: "pos-qris-merchant" }, pengaturan.qris_merchant_nama));
    if (instruksi) isi.push(MugenUI.el("div", { class: "pos-kartu-judul-sub", style: "text-align:center;" }, instruksi));
    const errorBox = MugenUI.el("div", { class: "login-error pos-error" });
    const btnTerima = tombolAksiPos("pos-btn-ungu pos-btn-penuh", MugenIcons.checkCircle, "Pembayaran Diterima");
    const btnBatal = tombolAksiPos("pos-btn-hapus pos-btn-penuh", MugenIcons.close, "Batalkan Transaksi");
    const el = MugenUI.el("div", { class: "pos-box pos-pay-box" }, [
      judulKartuPos(MugenIcons.qris, "QRIS Merchant", "Tampilkan QRIS toko Anda untuk dipindai pelanggan."),
      MugenUI.el("div", { class: "pos-qris-isi" }, isi),
      MugenUI.el("div", { class: "pos-konfirmasi-box" }, [
        MugenUI.el("span", { class: "pos-konfirmasi-ikon", html: MugenIcons.clock }),
        MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "pos-konfirmasi-judul" }, "Konfirmasi Pembayaran"),
          MugenUI.el("div", { class: "pos-konfirmasi-sub" }, "Setelah pelanggan melakukan pembayaran, tekan tombol “Pembayaran Diterima” untuk menyelesaikan transaksi."),
        ]),
      ]),
      errorBox,
    ]);
    return { el, errorBox, btnTerima, btnBatal };
  }

  // Kartu Payment Gateway (QRIS atau Virtual Account) + kotak "Menunggu
  // Pembayaran" dengan Sisa Waktu + tombol Cek Status/Batalkan. Mengembalikan
  // elemen-elemen yang dipakai logika polling/cek/batalkan di pemanggil.
  // Blok QRIS: logo + kode QR (nama toko SENGAJA tidak ditampilkan, permintaan Owner). Dipakai layar memuat DAN
  // layar menunggu pembayaran supaya tata letaknya sama persis (tidak melompat saat kode QR muncul).
  function blokQrisPos(isiQr) {
    return MugenUI.el("div", { class: "pos-qris-gateway" }, [
      MugenUI.el("div", { class: "pos-qris-blok" }, [
        MugenUI.el("div", { class: "pos-qris-logo", role: "img", "aria-label": "QRIS", html: MugenIcons.logoQris }),
        isiQr,
      ]),
    ]);
  }

  // Tahan blok QRIS (logo + kode QR) tetap tak terlihat -- yang tampil hanya loading standar aplikasi
  // (MugenUI.loadingRing, tiga bola) di tengahnya -- sampai `gambar` (kode QR) benar-benar termuat. Setelah itu
  // logo QRIS dan kode QR muncul SERENTAK (fade-in). `gambar` kosong = tahan terus (layar memuat).
  function tahanBlokQrisPos(gateway, gambar) {
    gateway.classList.add("pos-qris-tunggu");
    const cincin = MugenUI.loadingRing(72).el;
    cincin.classList.add("pos-qris-tunggu-cincin");
    gateway.appendChild(cincin);
    if (!gambar) return;
    let selesai = false;
    const tampil = () => {
      if (selesai) return; selesai = true;
      gateway.classList.remove("pos-qris-tunggu"); cincin.remove();
    };
    if (gambar.complete && gambar.naturalWidth > 0) tampil();
    else {
      gambar.addEventListener("load", tampil, { once: true });
      gambar.addEventListener("error", tampil, { once: true });
      setTimeout(tampil, 10000);   // jaring pengaman kalau gambar tak kunjung selesai
    }
  }

  // Kartu "sedang membuat kode QR": hanya loading standar aplikasi; tulisan QRIS BELUM tampil
  // (ruangnya sudah disisakan supaya tata letak tidak melompat saat logo + kode QR muncul serentak).
  function kartuMemuatQrisPos() {
    const gateway = blokQrisPos(MugenUI.el("div", { class: "pos-qris-gateway-qr pos-qris-memuat" }));
    tahanBlokQrisPos(gateway, null);
    return MugenUI.el("div", { class: "pos-box pos-pay-box pos-gateway-box" }, [gateway]);
  }

  // Efek sorotan: setelah kode QR benar-benar tampil, layar belakang diredupkan dan blok (logo QRIS +
  // kode QR) membesar 1/4 dengan gerakan cepat berefek. Hanya diketuk di KARTU putih QRIS yang
  // menutupnya (layar kembali terang, kartu mengecil mulus ke tempat semula); otomatis hilang kalau layar diganti.
  function sorotKodeQrisPos(root) {
    const blok = root.querySelector(".pos-qris-blok");
    const img = blok && blok.querySelector(".pos-qris-gateway-qr img");
    if (!blok || !img) return;
    const kurangiGerak = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let aktif = false, bukaPada = 0;   // aktif: sorotan sedang tampil (atau sedang menutup)
    function mulai() {
      if (aktif || !document.body.contains(blok)) return;
      aktif = true; bukaPada = Date.now();
      blok.scrollIntoView({ block: "center" });
      const r = blok.getBoundingClientRect();
      // sama dengan padding .pos-sorot-panel di CSS: atas/bawah 10px; kiri/kanan 6,2px (dikurangi 38%). Kotak QR selebar
      // 92,4% blok (gambar QR tetap 80% lebar blok), jadi kartu putih lebih sempit daripada blok tetapi QR & logo tidak berubah.
      const PAD = 10, PAD_X = 6.2, LEBAR_KOTAK = 0.924;
      const lebarPanel = r.width * LEBAR_KOTAK + 2 * PAD_X, tinggiPanel = r.height + 2 * PAD;
      const kiriPanel = (b) => b.left + (b.width - lebarPanel) / 2;   // panel berada di tengah blok
      const skala = Math.max(1, Math.min(1.25, (window.innerHeight - 2 * PAD - 48) / tinggiPanel, (window.innerWidth - 24) / lebarPanel));
      const lapis = MugenUI.el("div", { class: "pos-sorot" });
      const salinan = blok.cloneNode(true);
      salinan.style.width = r.width + "px";
      const panel = MugenUI.el("div", { class: "pos-sorot-panel", role: "dialog", "aria-label": "Kode QRIS" }, [salinan]);
      panel.style.cssText = `left:${kiriPanel(r)}px;top:${r.top - PAD}px;width:${lebarPanel}px;height:${tinggiPanel}px;`;
      const petunjuk = MugenUI.el("div", { class: "pos-sorot-petunjuk" }, "Ketuk kartu QRIS untuk menutup");
      // tulisan petunjuk persis di bawah kartu yang sudah membesar (tengah kartu, 12px di bawah tepi bawahnya)
      const bawahKartu = (r.top - PAD) + tinggiPanel / 2 + (tinggiPanel * skala) / 2;
      petunjuk.style.left = (r.left + r.width / 2) + "px";
      petunjuk.style.top = (bawahKartu + 12) + "px";
      document.body.append(lapis, panel, petunjuk);
      blok.style.visibility = "hidden";
      let tertutup = false;
      function bersihkan() {
        if (tertutup) return; tertutup = true;
        clearInterval(pantau); document.removeEventListener("keydown", tombol);
        lapis.remove(); panel.remove(); petunjuk.remove(); blok.style.visibility = "";
        aktif = false;
      }
      let menutup = false;
      function tutup() {
        if (tertutup || menutup) return;
        if (kurangiGerak) { bersihkan(); return; }
        menutup = true;
        // kartu kembali ke posisi & ukuran semula (posisi dihitung ulang kalau halaman sempat bergeser), layar kembali terang
        const r2 = blok.getBoundingClientRect();
        panel.classList.add("menutup");
        panel.style.left = kiriPanel(r2) + "px"; panel.style.top = (r2.top - PAD) + "px";
        panel.style.transform = "scale(1)";
        lapis.classList.add("menutup"); lapis.classList.remove("tampil"); petunjuk.classList.remove("tampil");
        setTimeout(bersihkan, 680);
      }
      function tombol(e) { if (e.key === "Escape") tutup(); }
      // hanya kartu putih QRIS yang menutup (ketukan susulan dari ketuk-dua-kali yang membuka diabaikan sebentar)
      panel.addEventListener("click", () => { if (Date.now() - bukaPada > 400) tutup(); });
      // halaman di belakang tidak ikut bergulir selama sorotan aktif (supaya kartu kembali tepat ke tempat semula)
      const cegahGulir = (e) => e.preventDefault();
      lapis.addEventListener("wheel", cegahGulir, { passive: false }); lapis.addEventListener("touchmove", cegahGulir, { passive: false });
      panel.addEventListener("wheel", cegahGulir, { passive: false }); panel.addEventListener("touchmove", cegahGulir, { passive: false });
      document.addEventListener("keydown", tombol);
      const pantau = setInterval(() => { if (!document.body.contains(blok)) bersihkan(); }, 300);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        lapis.classList.add("tampil"); petunjuk.classList.add("tampil");
        if (!kurangiGerak) panel.classList.add("zoom");
        panel.style.transform = `scale(${skala})`;
      }));
    }
    // setelah sorotan tertutup: klik 2 kali / ketuk 2 kali kartu QRIS di halaman menyorotnya lagi (ketuk 1 kali menutup)
    blok.style.touchAction = "manipulation";   // ketuk dua kali tidak memicu zoom halaman bawaan browser
    let klikAkhir = { t: 0, x: 0, y: 0 };
    blok.addEventListener("click", (e) => {
      const t = Date.now();
      const dekat = Math.abs(e.clientX - klikAkhir.x) < 30 && Math.abs(e.clientY - klikAkhir.y) < 30;
      if (t - klikAkhir.t < 400 && dekat) {
        klikAkhir = { t: 0, x: 0, y: 0 };
        if (img.complete && img.naturalWidth > 0) mulai();
      } else {
        klikAkhir = { t, x: e.clientX, y: e.clientY };
      }
    });
    // tunggu gambar QR benar-benar termuat, lalu jeda singkat supaya tampil dulu baru disorot
    const jalankan = () => setTimeout(mulai, 480);   // beri waktu logo + QR selesai fade-in dulu
    if (img.complete && img.naturalWidth > 0) jalankan();
    else img.addEventListener("load", jalankan, { once: true });
  }

  function kartuGatewayPos(r, channelVa, namaToko, total) {
    const rp = (n) => MugenUI.formatRupiah(n);
    const isi = [];
    if (channelVa) {
      const kode = r.channel_code;
      const namaBank = kode ? MugenUI.bankNamaLengkap(kode, null) : "Virtual Account";
      const btnSalin = tombolAksiPos("pos-btn-lembut pos-btn-salin", MugenIcons.pdf, "Salin");
      btnSalin.addEventListener("click", async () => {
        const nomor = String(r.va_number || "").replace(/\s/g, "");
        try { await navigator.clipboard.writeText(nomor); MugenUI.toast("Nomor Virtual Account disalin.", "success"); }
        catch (e) { MugenUI.toast("Gagal menyalin -- salin manual.", "error"); }
      });
      isi.push(MugenUI.el("div", { class: "pos-va-bank" }, [
        kode ? MugenUI.bankLogoBadge(kode) : MugenUI.el("span", { class: "pos-kartu-judul-ikon", html: MugenIcons.bank }),
        MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "pos-kartu-judul-teks" }, namaBank),
          MugenUI.el("div", { class: "pos-kartu-judul-sub" }, "Virtual Account"),
        ]),
      ]));
      const nomorTampil = String(r.va_number || "-").replace(/(\d{4})(?=\d)/g, "$1 ");
      isi.push(MugenUI.el("div", { class: "pos-va-nomor-baris" }, [
        MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "pos-va-nomor-label" }, "Nomor Virtual Account"),
          MugenUI.el("div", { class: "pos-va-nomor" }, nomorTampil),
        ]),
        btnSalin,
      ]));
      const langkah = [
        "Buka aplikasi m-banking / e-banking Anda.",
        "Pilih menu Transfer → Virtual Account.",
        `Pilih ${namaBank}.`,
        "Masukkan nomor Virtual Account di atas.",
      ];
      const daftar = MugenUI.el("ol", { class: "pos-cara-list" }, langkah.map((t) => MugenUI.el("li", {}, t)));
      const liNominal = MugenUI.el("li", {});
      liNominal.append("Pastikan nominal ", MugenUI.el("b", {}, rp(total || 0)), " lalu selesaikan pembayaran.");
      daftar.appendChild(liNominal);
      isi.push(MugenUI.el("div", { class: "pos-konfirmasi-box pos-cara-box" }, [
        MugenUI.el("span", { class: "pos-konfirmasi-ikon", html: MugenIcons.infoCircle }),
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "pos-konfirmasi-judul" }, "Cara Pembayaran"), daftar]),
      ]));
    } else if (r.qr_url) {
      const gambarQr = MugenUI.el("img", { src: r.qr_url, alt: "QRIS" });
      const gatewayQris = blokQrisPos(MugenUI.el("div", { class: "pos-qris-gateway-qr" }, gambarQr));
      tahanBlokQrisPos(gatewayQris, gambarQr);   // logo + QR baru muncul serentak setelah gambar QR termuat
      isi.push(gatewayQris);
      isi.push(MugenUI.el("div", { class: "pos-aman-baris" }, [
        MugenUI.el("span", { class: "pos-aman-kiri" }, ["Powered by ", MugenUI.el("b", {}, "Payment Gateway")]),
        MugenUI.el("span", { class: "pos-aman-kanan" }, [
          MugenUI.el("span", { class: "pos-konfirmasi-ikon", html: MugenIcons.statusCheck }),
          MugenUI.el("span", {}, [MugenUI.el("b", {}, "Pembayaran Aman"), MugenUI.el("small", {}, "Data terenkripsi (SSL)")]),
        ]),
      ]));
    } else if (r.qr_content) {
      const btnBuka = MugenUI.el("button", { type: "button", class: "pos-btn-ungu" }, "Buka Halaman QRIS");
      btnBuka.addEventListener("click", () => window.open(r.qr_content, "_blank"));
      isi.push(MugenUI.el("div", { style: "text-align:center;" }, btnBuka));
    }

    // Kotak Menunggu Pembayaran + Sisa Waktu.
    const statusLabelEl = MugenUI.el("div", { class: "pos-konfirmasi-sub" },
      channelVa ? "Selesaikan pembayaran melalui m-banking/e-banking Anda." : "Selesaikan pembayaran melalui aplikasi e-wallet/bank Anda.");
    const nilaiSisa = MugenUI.el("div", { class: "pos-sisa-nilai" }, "--:--");
    const kotakSisa = MugenUI.el("div", { class: "pos-sisa-kotak" }, [MugenUI.el("div", { class: "pos-sisa-label" }, "Sisa Waktu"), nilaiSisa]);
    const menunggu = MugenUI.el("div", { class: "pos-konfirmasi-box pos-menunggu-box" }, [
      MugenUI.el("span", { class: "pos-konfirmasi-ikon", html: MugenIcons.clock }),
      MugenUI.el("div", { class: "pos-menunggu-teks" }, [MugenUI.el("div", { class: "pos-konfirmasi-judul" }, "Menunggu Pembayaran"), statusLabelEl]),
      kotakSisa,
    ]);
    isi.push(menunggu);

    const btnSudahBayar = tombolAksiPos("pos-btn-netral", MugenIcons.refreshCcw, "Cek Status Pembayaran");
    const btnBatalkan = tombolAksiPos("pos-btn-hapus", MugenIcons.close, "Batalkan Pembayaran");
    btnBatalkan.disabled = true; // dikunci sampai Kasir cek status minimal sekali (lihat pemanggil)
    isi.push(MugenUI.el("div", { class: "pos-aksi-ganda" }, [btnSudahBayar, btnBatalkan]));
    const el = MugenUI.el("div", { class: "pos-box pos-pay-box pos-gateway-box" }, isi);

    // Hitung mundur dari sisa detik jam server (r.sisa_detik); berhenti sendiri
    // kalau layar sudah ditinggalkan.
    function mulaiHitungMundur() {
      if (typeof r.sisa_detik !== "number") { kotakSisa.style.display = "none"; return; }
      let sisa = r.sisa_detik;
      const tampil = () => {
        const m = String(Math.floor(sisa / 60)).padStart(2, "0"), d = String(sisa % 60).padStart(2, "0");
        nilaiSisa.textContent = `${m}:${d}`;
      };
      tampil();
      if (channelVa) {
        const batas = new Date(Date.now() + sisa * 1000);
        const f = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(batas).replace(/\./g, ":");
        statusLabelEl.textContent = `Selesaikan pembayaran sebelum ${f} WIB`;
      }
      const t = setInterval(() => {
        if (!document.body.contains(nilaiSisa)) { clearInterval(t); return; }
        sisa = Math.max(0, sisa - 1);
        tampil();
        if (sisa === 0) clearInterval(t);
      }, 1000);
    }
    return { el, statusLabelEl, btnSudahBayar, btnBatalkan, mulaiHitungMundur, sorot: () => sorotKodeQrisPos(el) };
  }

  function posLabelIkon(icon, text, marginTop) {
    return MugenUI.el("div", { style: `display:flex;align-items:center;gap:8px;margin:${marginTop || 16}px 0 6px;` }, [
      MugenUI.el("span", { class: "card-collapse-icon icon-chip--purple2 pos-chip-sm", html: icon }),
      MugenUI.el("span", { style: "font-weight:700;font-size:13px;" }, text),
    ]);
  }

  async function render(root) {
    // Render ULANG apa pun pemicunya (navigasi biasa MAUPUN
    // _cekUlangOverdueKalauPerlu() di atas) berarti gate overdue perlu
    // dievaluasi dari awal lagi -- root LAMA (kalau ada) tidak lagi relevan
    // sampai gate kali ini benar-benar lolos lagi (lihat bawah).
    _overdueRootAktif = null;
    root.innerHTML = "";
    // REDESAIN POS (PERMINTAAN Owner, foto referensi): judul = logo + nama toko
    // dengan subjudul "POS · Point of Sale" (salinan <h1> ini yang tampil di
    // bar judul atas, lihat router.js::_sinkronTopbar()).
    {
      const brand = (typeof MugenBrand !== "undefined" && MugenBrand.get && MugenBrand.get()) || {};
      const logoSrc = brand.logo_url ? MUGEN_API_BASE + brand.logo_url : "../icons/icon-512.png";
      root.appendChild(MugenUI.el("h1", { class: "pos-title" }, [
        MugenUI.el("span", { class: "page-title-icon pos-title-logo" }, MugenUI.el("img", { src: logoSrc, alt: "" })),
        MugenUI.el("span", { class: "pos-title-text" }, [
          MugenUI.el("span", { class: "pos-title-name" }, brand.nama_barbershop || "Rivoir"),
          MugenUI.el("span", { class: "pos-title-sub" }, "POS · Point of Sale"),
        ]),
      ]));
    }

    const levelPos = await MugenMenuAccess.get("pos");
    if (levelPos === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }
    const user = MugenState.getUser();
    const isOwner = user.role === "admin";
    const TAB_IZIN = { "Kasir": "izin_pos_kelola", "Draft": "izin_pos_kelola", "Transaksi Hari Ini": "izin_pos_lihat" };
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

    // FITUR BARU Penguncian Upload Rekap (PERMINTAAN Owner): "POS tidak
    // bisa digunakan sampai admin konfirmasi dulu bookingannya" -- SELAMA
    // masih ada booking "overdue" (menunggu_verifikasi, dibuat sebelum hari
    // ini, metode manual, lihat routers/pos.py::booking_overdue_list()),
    // layar POS (KEDUA tab) diganti dialog Ya/Tidak satu per satu (lihat
    // _pastikanBookingOverdueTuntas() di bawah) SEBELUM lanjut ke tab biasa.
    // Berlaku untuk SEMUA role yang bisa buka menu ini -- "izinKelola" cuma
    // menentukan APAKAH akun ini yang bisa menjawab dialognya (tab "Kasir"
    // perlu izin_pos_kelola) atau cuma melihat pesan terkunci menunggu
    // Admin/Owner (view-only -- tetap TIDAK BISA skip, sesuai permintaan).
    const izinKelola = tabsLolos.includes("Kasir");
    const overdueTuntas = await _pastikanBookingOverdueTuntas(root, izinKelola);
    if (!overdueTuntas) return;
    // Gate lolos -- tandai aktif & tanggal ini sudah berhasil diperiksa
    // untuk _cekUlangOverdueKalauPerlu() (lihat di atas, dipicu
    // visibilitychange).
    _overdueRootAktif = root;
    _tanggalWibSaatGateLolos = MugenUI.isoHariIniWib();

    // REDESIGN POS (ikuti foto referensi, PERMINTAAN Owner): tab ikon+label
    // (bukan teks polos) -- `label` MugenUI.tabs() menerima NODE DOM apa pun
    // (lihat ui.js::el(), children boleh Node), jadi fungsi tabs() itu
    // SENDIRI TIDAK diubah sama sekali, cukup kirim node ikon+teks di sini.
    // Teks tab ITU SENDIRI ("Kasir"/"Transaksi Hari Ini") TETAP sama persis.
    const IKON_TAB_POS = { "Kasir": MugenIcons.keranjang, "Draft": MugenIcons.inputData, "Transaksi Hari Ini": MugenIcons.daftar };
    const tabItems = tabsLolos.map((t) => ({
      key: t,
      label: MugenUI.el("span", { style: "display:flex;align-items:center;gap:8px;" }, [
        MugenUI.el("span", { class: "pos-tab-icon", html: IKON_TAB_POS[t] || "" }),
        MugenUI.el("span", {}, t),
      ]),
    }));
    const body = MugenUI.el("div");

    async function renderBody(activeTab) {
      body.innerHTML = "";
      // Reset diawal -- tab lama (kalau ada) tidak lagi aktif, lihat
      // catatan _transaksiHariIniTampilUlang di atas (pola sama
      // pages/booking.js::_bookingSuntikBaris).
      _transaksiHariIniTampilUlang = null;
      _draftTampilUlang = null;
      if (activeTab === "Kasir") await renderKasirTab(body);
      else if (activeTab === "Draft") await renderDraftTab(body);
      else await renderTransaksiHariIniTab(body);
    }

    const tabsCtl = MugenUI.tabs(tabItems, { onChange: renderBody });
    const tabsWrap = MugenUI.el("div", { class: "pos-tabs-wrap" }, [tabsCtl.bar]);
    root.appendChild(tabsWrap);
    root.appendChild(body);
    requestAnimationFrame(tabsCtl.moveIndicator);
    await renderBody(tabsCtl.active);
  }

  // ================= TAB: KASIR =================
  // Ambil pengaturan POS (cache per user, dipakai bersama tab Kasir & Draft).
  async function _ambilPengaturanPos(body) {
    const userId = MugenState.getUser().id;
    if (_cachePengaturan && _cachePengaturan.userId === userId && !MugenState.halamanPerluRefresh("pos_kasir")) {
      return _cachePengaturan.data;
    }
    body.appendChild(MugenUI.skeleton("card", { lines: 4 }));
    let pengaturan;
    try {
      pengaturan = await MugenApi.get("/api/pos/pengaturan");
    } catch (e) {
      body.innerHTML = "";
      body.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
      return null;
    }
    body.innerHTML = "";
    _cachePengaturan = { userId, data: pengaturan };
    MugenState.tandaiHalamanBersih("pos_kasir");
    return pengaturan;
  }

  async function renderKasirTab(body) {
    const pengaturan = await _ambilPengaturanPos(body);
    if (pengaturan) jalankanWizardKasir(body, pengaturan);
  }

  async function renderDraftTab(body) {
    const pengaturan = await _ambilPengaturanPos(body);
    if (pengaturan) await renderDraftSection(body, pengaturan);
  }

  // Wizard Kasir -- SELURUH data (barber/service/produk/payment settings)
  // SUDAH ada di `pengaturan` sejak awal (satu fetch di renderKasirTab() di
  // atas) -- pindah antar fase di bawah ini TIDAK PERNAH menunggu network
  // lagi KECUALI saat benar-benar submit pembayaran (tombol "Buat
  // Transaksi"/"Payment Diterima"), pola SAMA PERSIS wizard booking publik.
  function jalankanWizardKasir(bodyOuter, pengaturan) {
    // FITUR BARU Draft POS: seksi "Draft" dibangun TERPISAH dari wizardBox
    // (wadah sendiri, TIDAK ikut terhapus setiap gantiFase() yang hanya
    // membersihkan wizardBox) -- REVISI (PERMINTAAN Owner, ikuti foto
    // referensi: "tombol draft cuma muncul di depan"): draftBox DULU
    // sengaja dibuat tampil terus di semua fase, SEKARANG disembunyikan
    // (display:none) begitu fase bukan "pilih" lagi -- lihat toggle-nya di
    // gantiFase() di bawah. `body` di-shadow ke wizardBox di bawah --
    // SELURUH renderPilih()/renderPayment()/dst TETAP memakai
    // `body.appendChild` apa adanya, tidak perlu disentuh satu per satu.
    // (Seksi Draft SUDAH dipindah jadi tab sendiri -- lihat renderDraftTab().)
    const wizardBox = MugenUI.el("div");
    bodyOuter.appendChild(wizardBox);
    const body = wizardBox;

    const metodeAktif = pengaturan.metode_aktif || [];
    const metodeNama = pengaturan.metode_nama || {};
    const metodeInstruksi = pengaturan.metode_instruksi || {};
    // FITUR Keranjang Multi-Barber (PERMINTAAN Owner -- "anak cukur Barber
    // A, bapak cukur Barber B, mau 1 kali scan" & "tips manual per
    // barber"): `keranjang` = baris yang SUDAH ditambahkan lewat "+ Tambah
    // ke Keranjang" ({barberId, serviceIds: Set, tips}), `form*` = entri
    // yang SEDANG diisi tapi BELUM ditambahkan -- supaya kasus paling
    // umum (1 customer saja) tetap secepat alur lama: langsung "Lanjut ke
    // Payment" TANPA klik "Tambah ke Keranjang" dulu (form yang masih
    // terisi otomatis dianggap baris terakhir, lihat kumpulkanJasaItems()).
    const state = {
      keranjang: [], formBarberId: null, formServiceIds: new Set(), formTips: 0,
      produk: {},
      metode: null, channel: null, bankCode: null, transaksi: null,
    };
    let fase = "pilih";
    let pesanErrorPembayaran = "";   // error pembuatan QRIS yang perlu ditampilkan di layar pembayaran setelah layar memuat ditutup

    function formTerisi() {
      return state.formBarberId !== null && state.formServiceIds.size > 0;
    }

    // Keranjang + (form yang masih terisi, kalau ada) -- INI yang akan
    // benar-benar dikirim/ditagihkan kalau "Lanjut ke Payment" diklik
    // sekarang.
    function kumpulkanJasaItems() {
      const items = state.keranjang.map((k) => ({
        barberId: k.barberId, serviceIds: Array.from(k.serviceIds), tips: k.tips,
      }));
      if (formTerisi()) {
        items.push({ barberId: state.formBarberId, serviceIds: Array.from(state.formServiceIds), tips: state.formTips });
      }
      return items;
    }

    function totalHarga() {
      let total = 0;
      for (const item of kumpulkanJasaItems()) {
        for (const sid of item.serviceIds) {
          const s = pengaturan.services.find((x) => x.id === sid);
          if (s) total += s.harga;
        }
        total += item.tips || 0;
      }
      for (const pid of Object.keys(state.produk)) {
        const qty = state.produk[pid];
        if (qty > 0) {
          const p = pengaturan.produk.find((x) => x.id === Number(pid));
          if (p) total += p.harga_jual * qty;
        }
      }
      return total;
    }

    // REDESIGN POS (ikuti foto referensi, PERMINTAAN Owner "pastikan nominal
    // pembayaran mudah terlihat"): label kecil di atas, nominal besar tebal
    // di bawah (sebelumnya satu baris sejajar sama-sama tebal) -- TEKS
    // "Total Payment" TIDAK berubah, murni restyle markup/CSS (lihat
    // .pos-total-row/.pos-total-value di style.css). Dipakai di 3 tempat
    // (sticky bar tab Kasir, kartu nota Payment, kartu QRIS/cash menunggu) --
    // restyle di sini otomatis berlaku konsisten di ketiganya.
    function barisTotal() {
      return MugenUI.el("div", { class: "pos-total-row" }, [
        MugenUI.el("span", { class: "subtitle" }, "Total Payment"),
        MugenUI.el("span", { class: "pos-total-value" }, MugenUI.formatRupiah(totalHarga())),
      ]);
    }

    // PERMINTAAN Owner: begitu "Lanjut ke Payment" diklik, tampilkan
    // rincian lengkap ala nota/struk -- per barber (nama + tiap service +
    // harganya + tips-nya), lalu produk -- TETAP lengkap walau barber
    // atau service-nya lebih dari 2 (tidak diringkas/dipotong).
    // REDESIGN POS (ikuti foto referensi): tiap bagian (Barber/Service/
    // Tips/Produk) dapat ikon chip berwarna di kiri (".pos-nota-section",
    // reuse .card-collapse-icon + .icon-chip--xxx2 yang sudah ada, SAMA
    // dipakai kartu statistik Dashboard) -- rincian PER SERVICE/PRODUK di
    // bawah label tetap lengkap (".pos-nota-row" lama, TIDAK dipotong/
    // diringkas) walau barber/service/produk-nya lebih dari satu, SAMA
    // seperti sebelumnya -- murni restyle, isi datanya tidak berubah.
    function buatRincianNota() {
      const baris = [];
      for (const item of (state.jasaItemsFinal || [])) {
        const barber = pengaturan.barbers.find((b) => b.id === item.barberId);
        const namaBarber = barber ? barber.nama : "(barber terhapus)";
        baris.push(MugenUI.el("div", { class: "pos-nota-section" }, [
          MugenUI.el("span", { class: "card-collapse-icon icon-chip--blue2 pos-chip-sm", html: MugenIcons.karyawan }),
          MugenUI.el("div", { class: "pos-nota-section-body" }, [
            MugenUI.el("div", { class: "pos-nota-section-label" }, "Barber"),
            MugenUI.el("div", { style: "font-weight:700;" }, namaBarber),
          ]),
        ]));
        const barisService = [];
        for (const sid of item.serviceIds) {
          const s = pengaturan.services.find((x) => x.id === sid);
          if (!s) continue;
          barisService.push(MugenUI.el("div", { class: "pos-nota-row" }, [
            MugenUI.el("span", {}, s.nama), MugenUI.el("span", {}, MugenUI.formatRupiah(s.harga)),
          ]));
        }
        if (barisService.length) {
          baris.push(MugenUI.el("div", { class: "pos-nota-section" }, [
            MugenUI.el("span", { class: "card-collapse-icon icon-chip--purple2 pos-chip-sm", html: MugenIcons.service }),
            MugenUI.el("div", { class: "pos-nota-section-body" }, [
              MugenUI.el("div", { class: "pos-nota-section-label" }, `Service (${barisService.length})`),
              ...barisService,
            ]),
          ]));
        }
        if (item.tips > 0) {
          baris.push(MugenUI.el("div", { class: "pos-nota-section" }, [
            MugenUI.el("span", { class: "card-collapse-icon icon-chip--red2 pos-chip-sm", html: MugenIcons.tips }),
            MugenUI.el("div", { class: "pos-nota-section-body" }, [
              MugenUI.el("div", { class: "pos-nota-section-label" }, `Tips untuk ${namaBarber}`),
              MugenUI.el("div", { style: "font-weight:700;" }, MugenUI.formatRupiah(item.tips)),
            ]),
          ]));
        }
      }
      const idsProduk = Object.keys(state.produk).map(Number).filter((id) => state.produk[id] > 0);
      if (idsProduk.length) {
        const barisProduk = [];
        for (const pid of idsProduk) {
          const p = pengaturan.produk.find((x) => x.id === pid);
          if (!p) continue;
          const qty = state.produk[pid];
          barisProduk.push(MugenUI.el("div", { class: "pos-nota-row" }, [
            MugenUI.el("span", {}, `${p.nama} ×${qty}`), MugenUI.el("span", {}, MugenUI.formatRupiah(p.harga_jual * qty)),
          ]));
        }
        baris.push(MugenUI.el("div", { class: "pos-nota-section" }, [
          MugenUI.el("span", { class: "card-collapse-icon icon-chip--green2 pos-chip-sm", html: MugenIcons.produk }),
          MugenUI.el("div", { class: "pos-nota-section-body" }, [
            MugenUI.el("div", { class: "pos-nota-section-label" }, `Produk (${barisProduk.length})`),
            ...barisProduk,
          ]),
        ]));
      }
      if (!baris.length) return null;
      return MugenUI.el("div", { class: "pos-nota card pos-card-tight" }, [
        MugenUI.el("div", { class: "pos-nota-judul" }, [posLabelIkon(MugenIcons.inputData, "Rincian Pesanan", 0)]),
        ...baris,
      ]);
    }

    function resetState() {
      state.keranjang = []; state.formBarberId = null; state.formServiceIds = new Set(); state.formTips = 0;
      state.produk = {};
      state.metode = null; state.channel = null; state.bankCode = null; state.transaksi = null;
      fase = "pilih";
    }

    function gantiFase() {
      body.innerHTML = "";
      // REDESIGN POS (PERMINTAAN Owner: "tombol draft cuma muncul di depan,
      // tidak perlu ditampilkan di step selanjutnya") -- REVISI dari
      // perilaku lama (lihat komentar `draftBox` di jalankanWizardKasir()
      // di atas, dulu sengaja PERSISTEN di semua fase): sekarang draftBox
      // disembunyikan begitu Kasir lanjut dari fase "pilih" ke
      // fase mana pun berikutnya (Payment/menunggu/dst), muncul lagi kalau
      // kembali ke "pilih" (tombol "< Back"/checkout selesai & reset).
      if (fase === "pilih") renderPilih();
      else if (fase === "payment") renderPayment();
      else if (fase === "menunggu_manual") renderMenungguManual();
      else if (fase === "waiting") renderWaitingGateway();
      else if (fase === "bayar_cash") renderBayarCash();
      else renderSelesai();
    }

    function ringkasanKasir() {
      return hitungRingkasanPos(pengaturan, state.jasaItemsFinal || [], state.produk);
    }

    // Batalkan transaksi yang masih 'menunggu' (QRIS manual/Tunai) -- endpoint
    // /batalkan SAMA dengan Payment Gateway (no-op kalau ternyata sudah lunas).
    async function batalkanTransaksiMenunggu(btn) {
      if (!(await MugenUI.confirmModal({ message: "Batalkan transaksi ini?", danger: true }))) return;
      try {
        const hasil = await MugenUI.withButtonLoading(btn,
          () => MugenApi.post(`/api/pos/transaksi/${state.transaksi.id}/batalkan`));
        if (hasil.status === "lunas") {
          MugenUI.toast("Pembayaran ternyata sudah diterima -- transaksi TIDAK dibatalkan.", "error", { force: true });
          state.transaksi = hasil;
          _suntikTransaksiBaru(hasil);
          suntikKeRekap(hasil.rekap_transaksi_ids);
          _selesaikanCheckout(hasil.id);
          fase = "selesai"; gantiFase();
          return;
        }
        _selesaikanCheckout(hasil.id);
        MugenUI.toast("Transaksi dibatalkan.", "success", { force: true });
        // Keranjang/Produk SENGAJA tidak direset -- kasir biasanya langsung memperbaiki lalu bayar ulang.
        state.transaksi = null; state.metode = null; state.channel = null; state.bankCode = null;
        fase = "pilih"; gantiFase();
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    }

    // ---- fase "pilih" (REDESAIN POS MUAT 1 LAYAR, PERMINTAAN Owner, foto
    // referensi): Barber, Service (daftar centang + cari), Tips + "Tambah ke
    // Keranjang", Keranjang multi-barber, Produk, Ringkasan, dan tombol
    // "Lanjut ke Pembayaran" -- semua dalam SATU layar (tinggi disesuaikan
    // viewport, lihat fitScreen(); daftar Service/Keranjang/Produk scroll di
    // dalam kotaknya sendiri bila isinya banyak). LOGIKA state/keranjang/
    // total/produk TIDAK berubah dari versi sebelumnya -- hanya tampilan. ----
    function renderPilih() {
      const errorBox = MugenUI.el("div", { class: "login-error pos-error" });
      const rp = (n) => MugenUI.formatRupiah(n);
      const namaBarber = (id) => { const b = pengaturan.barbers.find((x) => x.id === id); return b ? b.nama : "(barber terhapus)"; };

      // --- Barber ---
      const barberOpsi = pengaturan.barbers.map((b) => ({ value: b.id, label: b.nama }));
      const dropdownBarber = MugenUI.dropdownSelect(barberOpsi, {
        value: state.formBarberId, placeholder: "Pilih Barber",
        onChange: (v) => { state.formBarberId = v; renderTotal(); },
      });
      dropdownBarber.el.classList.add("pos-compact-dropdown");
      const barberBox = MugenUI.el("div", { class: "pos-box pos-barber-box" }, [
        MugenUI.el("span", { class: "pos-box-title" }, "Barber"),
        dropdownBarber.el,
      ]);

      // --- Service: daftar centang + kolom cari ---
      const inputCari = MugenUI.el("input", { type: "text", class: "pos-search-input", placeholder: "Cari service…" });
      const cariWrap = MugenUI.el("div", { class: "pos-search" }, [
        MugenUI.el("span", { class: "pos-search-ikon", html: MugenIcons.search }), inputCari,
      ]);
      const serviceList = MugenUI.el("div", { class: "pos-svc-list pos-scroll" });
      const kosongCari = MugenUI.el("div", { class: "pos-kosong", style: "display:none;" }, "Service tidak ditemukan.");
      const barisService = [];
      for (const s of pengaturan.services) {
        const row = MugenUI.el("button", {
          type: "button", class: "pos-svc-row" + (state.formServiceIds.has(s.id) ? " selected" : ""),
        }, [
          MugenUI.el("span", { class: "pos-svc-check", html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>' }),
          MugenUI.el("span", { class: "pos-svc-nama" }, s.nama),
          MugenUI.el("span", { class: "pos-svc-harga" }, rp(s.harga)),
        ]);
        row.addEventListener("click", () => {
          if (state.formServiceIds.has(s.id)) state.formServiceIds.delete(s.id);
          else state.formServiceIds.add(s.id);
          row.classList.toggle("selected");
          renderTotal();
        });
        serviceList.appendChild(row);
        barisService.push({ row, nama: s.nama.toLowerCase() });
      }
      serviceList.appendChild(kosongCari);
      if (!pengaturan.services.length) serviceList.appendChild(MugenUI.el("div", { class: "pos-kosong" }, "Belum ada service aktif."));
      inputCari.addEventListener("input", () => {
        const q = inputCari.value.trim().toLowerCase();
        let ada = 0;
        for (const b of barisService) {
          const cocok = !q || b.nama.includes(q);
          b.row.style.display = cocok ? "" : "none";
          if (cocok) ada++;
        }
        kosongCari.style.display = ada || !barisService.length ? "none" : "";
      });

      // Tips: manual oleh kasir, PER BARBER (kasir yang isi sendiri).
      const inputTips = MugenUI.el("input", {
        type: "text", class: "pos-tips-input", placeholder: "Rp 0", value: MugenUI.nilaiTampilAngka(state.formTips),
      });
      inputTips.addEventListener("input", () => {
        state.formTips = Math.max(0, MugenUI.parseAngka(inputTips.value));
        renderTotal();
      });
      MugenUI.attachNumericKeypad(inputTips, { rupiah: true, label: "Tips" });
      const btnTambah = MugenUI.el("button", { type: "button", class: "pos-btn-ungu pos-btn-tambah" }, [
        MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.keranjang }),
        MugenUI.el("span", {}, "Tambah ke Keranjang"),
      ]);
      btnTambah.addEventListener("click", () => {
        errorBox.textContent = "";
        if (!state.formBarberId) { errorBox.textContent = "Pilih Barber terlebih dahulu."; return; }
        if (!state.formServiceIds.size) { errorBox.textContent = "Pilih minimal satu Service terlebih dahulu."; return; }
        state.keranjang.push({ barberId: state.formBarberId, serviceIds: new Set(state.formServiceIds), tips: state.formTips });
        state.formBarberId = null; state.formServiceIds = new Set(); state.formTips = 0;
        fase = "pilih"; gantiFase(); // render ulang penuh -- form & dropdown perlu kembali kosong
      });
      const serviceBox = MugenUI.el("div", { class: "pos-box pos-service-box" }, [
        MugenUI.el("div", { class: "pos-box-head" }, [MugenUI.el("span", { class: "pos-box-title" }, "Service"), cariWrap]),
        serviceList,
        MugenUI.el("div", { class: "pos-tips-row" }, [
          MugenUI.el("span", { class: "pos-tips-label" }, [MugenUI.el("b", {}, "Tips"), " (Opsional)"]),
          inputTips, btnTambah,
        ]),
      ]);

      // --- Keranjang (baris yang sudah ditambahkan) ---
      const keranjangBox = MugenUI.el("div", { class: "pos-box pos-keranjang-box" });
      function renderKeranjang() {
        keranjangBox.innerHTML = "";
        if (!state.keranjang.length) { keranjangBox.style.display = "none"; return; }
        keranjangBox.style.display = "";
        const btnKosongkan = MugenUI.el("button", { type: "button", class: "pos-btn-lembut" }, [
          MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.tempatSampah }), MugenUI.el("span", {}, "Kosongkan"),
        ]);
        btnKosongkan.addEventListener("click", async () => {
          if (!(await MugenUI.confirmModal({ message: "Kosongkan seluruh keranjang?", danger: true }))) return;
          state.keranjang = [];
          renderKeranjang(); renderTotal();
        });
        keranjangBox.appendChild(MugenUI.el("div", { class: "pos-box-head" }, [
          MugenUI.el("span", { class: "pos-box-title" }, `Keranjang (${state.keranjang.length} Barber)`), btnKosongkan,
        ]));
        const list = MugenUI.el("div", { class: "pos-scroll pos-item-list" });
        state.keranjang.forEach((k, i) => {
          const namaService = Array.from(k.serviceIds)
            .map((sid) => pengaturan.services.find((s) => s.id === sid))
            .filter(Boolean).map((s) => s.nama).join(", ");
          let total = k.tips || 0;
          for (const sid of k.serviceIds) { const s = pengaturan.services.find((x) => x.id === sid); if (s) total += s.harga; }
          const btnEdit = MugenUI.el("button", { type: "button", class: "pos-icon-btn", title: "Ubah", "aria-label": "Ubah", html: MugenIcons.pensil });
          btnEdit.addEventListener("click", () => {
            // Form yang sedang terisi lengkap diamankan dulu ke keranjang supaya tidak hilang.
            if (formTerisi()) {
              state.keranjang.push({ barberId: state.formBarberId, serviceIds: new Set(state.formServiceIds), tips: state.formTips });
            }
            const [item] = state.keranjang.splice(i, 1);
            state.formBarberId = item.barberId; state.formServiceIds = new Set(item.serviceIds); state.formTips = item.tips || 0;
            fase = "pilih"; gantiFase();
          });
          const btnHapus = MugenUI.el("button", { type: "button", class: "pos-icon-btn pos-icon-btn--hapus", title: "Hapus", "aria-label": "Hapus", html: MugenIcons.tempatSampah });
          btnHapus.addEventListener("click", () => {
            state.keranjang.splice(i, 1);
            renderKeranjang(); renderTotal();
          });
          list.appendChild(MugenUI.el("div", { class: "pos-item-row" }, [
            MugenUI.el("span", { class: "pos-avatar", html: MugenIcons.karyawan }),
            MugenUI.el("div", { class: "pos-item-info" }, [
              MugenUI.el("div", { class: "pos-item-nama" }, namaBarber(k.barberId)),
              MugenUI.el("div", { class: "pos-item-sub" }, namaService),
              ...(k.tips > 0 ? [MugenUI.el("span", { class: "pos-tips-badge" }, `Tips: ${rp(k.tips)}`)] : []),
            ]),
            MugenUI.el("div", { class: "pos-item-total" }, rp(total)),
            btnEdit, btnHapus,
          ]));
        });
        keranjangBox.appendChild(list);
      }

      // --- Produk (terpisah, tenant-wide, TIDAK terikat barber manapun) ---
      const produkBox = MugenUI.el("div", { class: "pos-box pos-produk-box" });
      const produkJudul = MugenUI.el("span", { class: "pos-box-title" }, "Produk");
      const produkHead = MugenUI.el("div", { class: "pos-box-head" }, [produkJudul]);
      produkBox.appendChild(produkHead);

      function buatQtyStepper(p) {
        const qty = state.produk[p.id] || 0;
        const btnMinus = MugenUI.el("button", { type: "button", class: "pos-qty-btn" }, "−");
        const nilai = MugenUI.el("span", { class: "pos-qty-value" }, String(qty));
        const btnPlus = MugenUI.el("button", { type: "button", class: "pos-qty-btn" }, "+");
        btnMinus.disabled = qty <= 0;
        btnPlus.disabled = qty >= p.stok;
        btnMinus.addEventListener("click", (e) => { e.stopPropagation(); ubahQtyProduk(p, -1); });
        btnPlus.addEventListener("click", (e) => { e.stopPropagation(); ubahQtyProduk(p, 1); });
        return MugenUI.el("div", { class: "pos-qty-stepper" }, [btnMinus, nilai, btnPlus]);
      }

      const produkTerpilihBox = MugenUI.el("div", { class: "pos-scroll pos-item-list" });
      function renderProdukTerpilih() {
        produkTerpilihBox.innerHTML = "";
        const idsTerpilih = Object.keys(state.produk).map(Number).filter((id) => state.produk[id] > 0);
        produkJudul.textContent = idsTerpilih.length ? `Produk (${idsTerpilih.length})` : "Produk";
        produkTerpilihBox.style.display = idsTerpilih.length ? "" : "none";
        for (const pid of idsTerpilih) {
          const p = pengaturan.produk.find((x) => x.id === pid);
          if (!p) continue;
          const btnHapusProduk = MugenUI.el("button", { type: "button", class: "pos-icon-btn pos-icon-btn--hapus", title: "Hapus", "aria-label": "Hapus", html: MugenIcons.tempatSampah });
          btnHapusProduk.addEventListener("click", () => {
            delete state.produk[pid];
            renderProdukTerpilih();
            if (modalOverlayProduk.classList.contains("open")) renderDaftarProdukDropdown(searchProdukInput.value);
            renderTotal();
          });
          produkTerpilihBox.appendChild(MugenUI.el("div", { class: "pos-item-row" }, [
            MugenUI.el("span", { class: "pos-avatar pos-avatar--produk", html: MugenIcons.produk }),
            MugenUI.el("div", { class: "pos-item-info" }, [
              MugenUI.el("div", { class: "pos-item-nama" }, p.nama),
              MugenUI.el("div", { class: "pos-item-sub" }, `${rp(p.harga_jual)}/pcs`),
            ]),
            buatQtyStepper(p),
            MugenUI.el("div", { class: "pos-item-total" }, rp(p.harga_jual * state.produk[pid])),
            btnHapusProduk,
          ]));
        }
      }

      // ===== Modal "Pilih Produk" =====
      // Pilihan di dalam modal berupa DRAFT (draftProduk): jumlah baru berlaku setelah "Tambahkan ke Transaksi";
      // "Batal" / tombol X / klik di luar kotak membuang perubahan. Tidak ada filter kategori (tidak diperlukan).
      let draftProduk = {};
      const produkListEl = MugenUI.el("div", { class: "ppm-daftar" });
      const ppmJumlahProduk = MugenUI.el("span", { class: "ppm-jumlah" }, "");
      const ppmJenisPcs = MugenUI.el("div", { class: "ppm-ringkas-nilai" }, "");
      const ppmTotalProduk = MugenUI.el("div", { class: "ppm-total-nilai" }, "");

      function renderRingkasanDraft() {
        const ids = Object.keys(draftProduk).map(Number).filter((id) => draftProduk[id] > 0);
        let pcs = 0, total = 0;
        for (const id of ids) {
          const p = pengaturan.produk.find((x) => x.id === id);
          if (!p) continue;
          pcs += draftProduk[id]; total += p.harga_jual * draftProduk[id];
        }
        ppmJenisPcs.textContent = `${ids.length} jenis · ${pcs} pcs`;
        ppmTotalProduk.textContent = rp(total);
      }

      function ubahDraftProduk(p, delta) {
        const qtyBaru = Math.max(0, Math.min(p.stok, (draftProduk[p.id] || 0) + delta));
        if (qtyBaru > 0) draftProduk[p.id] = qtyBaru; else delete draftProduk[p.id];
      }

      function buatBarisProduk(p) {
        const qty = draftProduk[p.id] || 0;
        const habis = p.stok <= 0;
        const baris = MugenUI.el("div", { class: "ppm-baris" + (qty > 0 ? " terpilih" : "") + (habis ? " habis" : "") });
        const segarkan = () => { baris.replaceWith(buatBarisProduk(p)); renderRingkasanDraft(); };
        let aksi;
        if (habis) {
          aksi = MugenUI.el("span", { class: "ppm-habis" }, "Stok Habis");
        } else {
          const btnMinus = MugenUI.el("button", { type: "button", class: "ppm-qty-btn", "aria-label": `Kurangi ${p.nama}` }, "−");
          const btnPlus = MugenUI.el("button", { type: "button", class: "ppm-qty-btn ppm-qty-plus" + (qty > 0 ? " aktif" : ""), "aria-label": `Tambah ${p.nama}` }, "+");
          btnMinus.disabled = qty <= 0;
          btnPlus.disabled = qty >= p.stok;
          btnMinus.addEventListener("click", (e) => { e.stopPropagation(); ubahDraftProduk(p, -1); segarkan(); });
          btnPlus.addEventListener("click", (e) => { e.stopPropagation(); ubahDraftProduk(p, 1); segarkan(); });
          aksi = MugenUI.el("div", { class: "ppm-stepper" }, [btnMinus, MugenUI.el("span", { class: "ppm-qty" }, String(qty)), btnPlus]);
        }
        baris.append(
          MugenUI.el("span", { class: "ppm-avatar", html: MugenIcons.produk }),
          MugenUI.el("div", { class: "ppm-info" }, [
            MugenUI.el("div", { class: "ppm-nama" }, p.nama),
            MugenUI.el("div", { class: "ppm-meta" }, [
              MugenUI.el("span", { class: "ppm-harga" }, rp(p.harga_jual)),
              MugenUI.el("span", { class: "ppm-sekat" }),
              MugenUI.el("span", { class: "ppm-stok" + (habis ? " habis" : "") }, `Stok: ${p.stok}`),
            ]),
          ]),
          aksi,
          MugenUI.el("span", { class: "ppm-centang" + (qty > 0 ? " aktif" : ""), html: MugenIcons.centang || "✓" }),
        );
        return baris;
      }

      function renderDaftarProdukDropdown(query) {
        produkListEl.innerHTML = "";
        const q = (query || "").trim().toLowerCase();
        // Pencarian substring fleksibel -- cocok di MANA PUN dalam nama, tidak peka huruf besar/kecil.
        const hasil = pengaturan.produk.filter((p) => !q || p.nama.toLowerCase().includes(q));
        ppmJumlahProduk.textContent = `${hasil.length} produk`;
        renderRingkasanDraft();
        if (!hasil.length) {
          produkListEl.appendChild(MugenUI.el("div", { class: "mugen-dropdown-empty" }, "Produk tidak ditemukan."));
          return;
        }
        for (const p of hasil) produkListEl.appendChild(buatBarisProduk(p));
      }

      function ubahQtyProduk(p, delta) {
        const qtyBaru = Math.max(0, Math.min(p.stok, (state.produk[p.id] || 0) + delta));
        if (qtyBaru > 0) state.produk[p.id] = qtyBaru; else delete state.produk[p.id];
        renderProdukTerpilih();
        if (modalOverlayProduk.classList.contains("open")) renderDaftarProdukDropdown(searchProdukInput.value);
        renderTotal();
      }

      const searchProdukInput = MugenUI.el("input", {
        type: "text", class: "ppm-cari-input", placeholder: "Cari nama produk...", "aria-label": "Cari nama produk",
      });
      searchProdukInput.addEventListener("input", () => renderDaftarProdukDropdown(searchProdukInput.value));
      const triggerProduk = MugenUI.el("button", { type: "button", class: "pos-btn-lembut pos-btn-tambah-produk" }, [
        MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.plus }),
        MugenUI.el("span", {}, "Tambah Produk"),
      ]);

      // Modal pilih produk (floating di tengah layar, nempel ke document.body
      // supaya position:fixed tidak terpengaruh ancestor) -- render ulang
      // "pilih" membuat instance BARU, bersihkan yang lama dulu.
      document.querySelectorAll(".pos-produk-modal-overlay").forEach((n) => n.remove());
      const btnTutupModalProduk = MugenUI.el("button", {
        type: "button", class: "pos-produk-modal-close", "aria-label": "Tutup", html: MugenIcons.close,
      });
      const btnBatalProduk = MugenUI.el("button", { type: "button", class: "ppm-btn ppm-btn-batal" }, "Batal");
      const btnTambahProduk = MugenUI.el("button", { type: "button", class: "ppm-btn ppm-btn-tambah" }, [
        MugenUI.el("span", { class: "ppm-btn-ikon", html: MugenIcons.plusLingkaran }), "Tambahkan ke Transaksi",
      ]);
      const modalBoxProduk = MugenUI.el("div", { class: "pos-produk-modal", role: "dialog", "aria-label": "Pilih Produk" }, [
        MugenUI.el("div", { class: "pos-produk-modal-header" }, [
          MugenUI.el("span", { class: "ppm-kepala-ikon", html: MugenIcons.produk }),
          MugenUI.el("div", { class: "ppm-kepala-teks" }, [
            MugenUI.el("h3", {}, "Pilih Produk"),
            MugenUI.el("div", { class: "ppm-kepala-sub" }, "Tambahkan produk ke transaksi."),
          ]),
          btnTutupModalProduk,
        ]),
        MugenUI.el("div", { class: "pos-produk-modal-search-wrap" }, [
          MugenUI.el("div", { class: "ppm-cari" }, [MugenUI.el("span", { class: "ppm-cari-ikon", html: MugenIcons.search }), searchProdukInput]),
        ]),
        MugenUI.el("div", { class: "ppm-judul-daftar" }, [MugenUI.el("h4", {}, "Daftar Produk"), ppmJumlahProduk]),
        MugenUI.el("div", { class: "pos-produk-modal-list" }, [produkListEl]),
        MugenUI.el("div", { class: "ppm-bawah" }, [
          MugenUI.el("div", { class: "ppm-ringkas" }, [
            MugenUI.el("span", { class: "ppm-ringkas-ikon", html: MugenIcons.keranjang }),
            MugenUI.el("div", {}, [MugenUI.el("div", { class: "ppm-ringkas-label" }, "Produk Dipilih"), ppmJenisPcs]),
            MugenUI.el("span", { class: "ppm-ringkas-sekat" }),
            MugenUI.el("div", {}, [MugenUI.el("div", { class: "ppm-ringkas-label" }, "Total Produk"), ppmTotalProduk]),
          ]),
          MugenUI.el("div", { class: "ppm-tombol" }, [btnBatalProduk, btnTambahProduk]),
        ]),
      ]);
      const modalOverlayProduk = MugenUI.el("div", { class: "pos-produk-modal-overlay" }, [modalBoxProduk]);
      document.body.appendChild(modalOverlayProduk);

      // Morph dari tombol pemicu: diinisialisasi LAZY di buka() pertama
      // (saat tombol sudah pasti attached ke DOM, morphDariTombol()
      // mensyaratkan asalEl.isConnected).
      let morphProduk;
      function bukaModalProduk() {
        modalOverlayProduk.classList.add("open");
        draftProduk = { ...state.produk };   // mulai dari pilihan yang sudah ada di transaksi
        searchProdukInput.value = "";
        renderDaftarProdukDropdown("");
        if (morphProduk === undefined) morphProduk = MugenUI.morphDariTombol(modalBoxProduk, triggerProduk);
        if (morphProduk) morphProduk.buka();
      }
      function tutupModalProduk() {
        modalOverlayProduk.classList.remove("open");
        if (morphProduk) morphProduk.tutup();
      }
      triggerProduk.addEventListener("click", bukaModalProduk);
      btnTutupModalProduk.addEventListener("click", tutupModalProduk);
      btnBatalProduk.addEventListener("click", tutupModalProduk);   // Batal: pilihan di modal dibuang
      // Tambahkan ke Transaksi: pilihan modal menggantikan isi produk transaksi (qty 0 tidak ikut).
      btnTambahProduk.addEventListener("click", () => {
        for (const k of Object.keys(state.produk)) delete state.produk[k];
        for (const [id, q] of Object.entries(draftProduk)) if (q > 0) state.produk[id] = q;
        renderProdukTerpilih();
        renderTotal();
        tutupModalProduk();
      });
      // Klik di overlay gelap (BUKAN di kotak modal-nya) = tutup juga.
      modalOverlayProduk.addEventListener("pointerdown", (e) => {
        if (e.target === modalOverlayProduk) tutupModalProduk();
      });
      // Navigasi hash-router (ganti halaman) -- modal HARUS ikut hilang walau nempel di body.
      window.addEventListener("hashchange", () => modalOverlayProduk.remove(), { once: true });

      if (pengaturan.produk.length) {
        produkHead.appendChild(triggerProduk);
        produkBox.appendChild(produkTerpilihBox);
        renderProdukTerpilih();
      } else {
        produkBox.appendChild(MugenUI.el("div", { class: "pos-kosong" }, "Belum ada produk aktif."));
      }

      // --- Ringkasan + Total (MURNI tampilan; angka dihitung dari state yang
      // SAMA dengan totalHarga(), jadi baris-barisnya selalu berjumlah sama) ---
      const ringkasanBox = MugenUI.el("div", { class: "pos-box pos-ringkasan-box" });
      function _barisRingkasan(label, nominal) {
        return MugenUI.el("div", { class: "pos-ring-row" }, [
          MugenUI.el("span", {}, label), MugenUI.el("span", { class: "pos-ring-nilai" }, rp(nominal)),
        ]);
      }
      function renderTotal() {
        ringkasanBox.innerHTML = "";
        ringkasanBox.appendChild(MugenUI.el("div", { class: "pos-ring-judul" }, [
          MugenUI.el("span", { class: "pos-ring-ikon", html: MugenIcons.inputData }),
          MugenUI.el("span", {}, "Ringkasan"),
        ]));
        const items = kumpulkanJasaItems();
        let totalService = 0, totalTips = 0;
        for (const it of items) {
          totalTips += it.tips || 0;
          for (const sid of it.serviceIds) {
            const s = pengaturan.services.find((x) => x.id === sid);
            if (s) totalService += s.harga;
          }
        }
        const idsProdukRingkasan = Object.keys(state.produk).map(Number).filter((id) => state.produk[id] > 0);
        let totalProduk = 0;
        for (const pid of idsProdukRingkasan) {
          const p = pengaturan.produk.find((x) => x.id === pid);
          if (p) totalProduk += p.harga_jual * state.produk[pid];
        }
        const adaService = items.some((it) => it.serviceIds.length);
        if (adaService) ringkasanBox.appendChild(_barisRingkasan(`Service (${items.length} barber)`, totalService));
        if (idsProdukRingkasan.length) ringkasanBox.appendChild(_barisRingkasan(`Produk (${idsProdukRingkasan.length} item)`, totalProduk));
        if (totalTips) ringkasanBox.appendChild(_barisRingkasan("Tips", totalTips));
        if (!adaService && !idsProdukRingkasan.length) {
          ringkasanBox.appendChild(MugenUI.el("div", { class: "pos-kosong pos-kosong--kiri" }, "Belum ada yang dipilih."));
        }
        ringkasanBox.appendChild(MugenUI.el("div", { class: "pos-total-bar" }, [
          MugenUI.el("span", {}, "Total Pembayaran"),
          MugenUI.el("span", { class: "pos-total-nilai" }, rp(totalHarga())),
        ]));
      }

      const btnLanjut = MugenUI.el("button", { class: "pos-btn-ungu pos-btn-lanjut", type: "button" }, [
        MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.kartuBayar }),
        MugenUI.el("span", { class: "pos-btn-lanjut-teks" }, "Lanjut ke Pembayaran"),
        MugenUI.el("span", { class: "pos-btn-ikon pos-btn-chevron", html: MugenIcons.chevronKanan }),
      ]);
      btnLanjut.addEventListener("click", () => {
        errorBox.textContent = "";
        const jasaItems = kumpulkanJasaItems();
        if (!jasaItems.length && !Object.keys(state.produk).length) {
          errorBox.textContent = "Pilih minimal satu Service atau Produk."; return;
        }
        // Form terisi SEBAGIAN (barber tanpa service, atau sebaliknya) --
        // minta kasir selesaikan/hapus dulu supaya tidak diam-diam terlewat.
        if ((state.formBarberId && !state.formServiceIds.size) || (!state.formBarberId && state.formServiceIds.size)) {
          errorBox.textContent = "Lengkapi dulu Barber & Service yang sedang diisi (atau kosongkan keduanya)."; return;
        }
        state.jasaItemsFinal = jasaItems;
        fase = "payment"; gantiFase();
      });

      renderKeranjang();
      renderTotal();

      // --- Rakit layar: kolom kiri (input) + kolom kanan (keranjang/ringkasan) ---
      const screen = MugenUI.el("div", { class: "pos-kasir" }, [
        MugenUI.el("div", { class: "pos-col pos-col-kiri" }, [barberBox, serviceBox]),
        MugenUI.el("div", { class: "pos-col pos-col-kanan" }, [keranjangBox, produkBox, ringkasanBox, errorBox, btnLanjut]),
      ]);
      body.appendChild(screen);

      // Muat 1 layar: tinggi = sisa viewport di bawah posisi layar ini.
      function fitScreen() {
        if (!screen.isConnected) { window.removeEventListener("resize", fitScreen); return; }
        const content = document.getElementById("content");
        const top = screen.getBoundingClientRect().top + (content ? content.scrollTop : 0);
        const padBawah = content ? (parseFloat(getComputedStyle(content).paddingBottom) || 0) : 0;
        screen.style.height = Math.max(0, window.innerHeight - top - padBawah) + "px";
      }
      if (_posFitHandler) window.removeEventListener("resize", _posFitHandler);
      _posFitHandler = fitScreen;
      window.addEventListener("resize", fitScreen);
      requestAnimationFrame(fitScreen);
    }

    // Layar sementara selama kode QRIS gateway dibuat (kepala + ringkasan sama dengan layar menunggu pembayaran).
    function renderMemuatQris() {
      const kepala = kepalaPembayaranPos(() => {});
      const btnKembaliMemuat = kepala.querySelector("button");
      if (btnKembaliMemuat) btnKembaliMemuat.disabled = true;
      body.appendChild(kepala);
      body.appendChild(kartuMetodeRingkasanPos({
        nama: "Payment Gateway", ikon: MugenIcons.layers, ringkasan: ringkasanKasir(),
        chip: chipMetodePos("QRIS", MugenIcons.qris),
      }));
      body.appendChild(kartuMemuatQrisPos());
    }

    // ---- fase "payment": pilih metode (QRIS manual/Payment Gateway) ----
    function renderPayment() {
      // REDESAIN layar Pembayaran (PERMINTAAN Owner, foto referensi): panah
      // kembali + judul "Pembayaran", kotak total ungu, kartu pilihan metode
      // (QRIS/Virtual Account/Tunai), kartu "Ringkasan Transaksi" dan tombol
      // "Buat Pembayaran". LOGIKA (metode, bank, pemulihan checkout, payload
      // _buatTransaksiAman) TIDAK berubah dari versi sebelumnya.
      const rp = (n) => MugenUI.formatRupiah(n);
      const btnKembali = MugenUI.el("button", { type: "button", class: "pos-icon-btn", "aria-label": "Kembali", title: "Kembali", html: MugenIcons.chevronKiri });
      btnKembali.addEventListener("click", () => { fase = "pilih"; gantiFase(); });
      body.appendChild(MugenUI.el("div", { class: "pos-pay-head" }, [btnKembali, MugenUI.el("h2", {}, "Pembayaran")]));

      const errorBox = MugenUI.el("div", { class: "login-error pos-error" });
      if (pesanErrorPembayaran) { errorBox.textContent = pesanErrorPembayaran; pesanErrorPembayaran = ""; }
      const metodeBox = MugenUI.el("div", { class: "pos-metode-list" });
      const bankBox = MugenUI.el("div", { class: "bank-grid" });

      function renderBankBox() {
        bankBox.innerHTML = "";
        if (state.metode !== "gateway" || state.channel !== "va") return;
        const bankAktif = pengaturan.snap_va_bank_aktif || {};
        const kodeList = Object.keys(bankAktif);
        for (const kode of kodeList) {
          const card = MugenUI.el("button", {
            type: "button", class: "bank-card" + (state.bankCode === kode ? " selected" : ""),
          }, [MugenUI.bankLogoBadge(kode), MugenUI.el("span", {}, MugenUI.bankNamaLengkap(kode, bankAktif[kode]))]);
          card.addEventListener("click", () => {
            state.bankCode = kode;
            for (const el of bankBox.children) el.classList.remove("selected");
            card.classList.add("selected");
          });
          bankBox.appendChild(card);
        }
        if (kodeList.length === 1) state.bankCode = kodeList[0];
      }

      const IKON_METODE_POS = { qris: MugenIcons.qris, cash: MugenIcons.cash };
      const IKON_CHANNEL_POS = { va: MugenIcons.bank, qris: MugenIcons.qris };

      const opsi = [];
      for (const m of metodeAktif) {
        if (m === "gateway") {
          for (const c of (pengaturan.snap_channel_aktif || [])) {
            opsi.push({
              metode: "gateway", channel: c, label: c === "va" ? "Virtual Account" : "QRIS",
              icon: IKON_CHANNEL_POS[c],
            });
          }
        } else {
          opsi.push({
            metode: m, channel: null, label: metodeNama[m] || m,
            icon: IKON_METODE_POS[m],
          });
        }
      }
      // Kalau cuma SATU opsi pembayaran tersedia, langsung dipakai (tidak
      // memaksa Kasir memilih) -- tetap tampil sebagai kartu terpilih.
      const satuOpsi = opsi.length === 1;
      if (satuOpsi) { state.metode = opsi[0].metode; state.channel = opsi[0].channel; }

      // Tombol bayar: ikon mengikuti metode terpilih.
      const ikonTombol = MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.qris });
      function perbaruiIkonTombol() {
        const o = opsi.find((x) => x.metode === state.metode && x.channel === state.channel);
        ikonTombol.innerHTML = (o && o.icon) || MugenIcons.qris;
      }

      const kartuMetode = MugenUI.el("div", { class: "pos-box pos-pay-box" });
      kartuMetode.appendChild(MugenUI.el("div", { class: "pos-total-banner" }, [
        MugenUI.el("span", { class: "pos-total-banner-ikon", html: MugenIcons.inputData }),
        MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "pos-total-banner-label" }, "Total Pembayaran"),
          MugenUI.el("div", { class: "pos-total-banner-nilai" }, rp(totalHarga())),
        ]),
      ]));
      if (!opsi.length) {
        kartuMetode.appendChild(MugenUI.el("div", { class: "pos-kosong" },
          "Belum ada metode pembayaran aktif untuk Point of Sale. Hubungi Superadmin."));
      } else {
        kartuMetode.appendChild(MugenUI.el("div", { class: "pos-metode-judul" }, "Pilih Metode Pembayaran"));
        for (const o of opsi) {
          const dipilih = state.metode === o.metode && state.channel === o.channel;
          const btn = kartuMetodePos(o, dipilih);
          btn.addEventListener("click", () => {
            state.metode = o.metode; state.channel = o.channel; state.bankCode = null;
            for (const el of metodeBox.children) el.classList.remove("selected");
            btn.classList.add("selected");
            renderBankBox(); perbaruiIkonTombol();
          });
          metodeBox.appendChild(btn);
        }
        kartuMetode.appendChild(metodeBox);
        renderBankBox();
      }
      kartuMetode.appendChild(bankBox);
      body.appendChild(kartuMetode);

      // Ringkasan Transaksi (dari state yang sama dengan totalHarga()).
      const itemsFinal = state.jasaItemsFinal || [];
      let totalService = 0, totalTips = 0;
      for (const it of itemsFinal) {
        totalTips += it.tips || 0;
        for (const sid of it.serviceIds) { const s = pengaturan.services.find((x) => x.id === sid); if (s) totalService += s.harga; }
      }
      const idsProduk = Object.keys(state.produk).map(Number).filter((id) => state.produk[id] > 0);
      let totalProduk = 0;
      for (const pid of idsProduk) { const p = pengaturan.produk.find((x) => x.id === pid); if (p) totalProduk += p.harga_jual * state.produk[pid]; }
      const kartuRingkasan = MugenUI.el("div", { class: "pos-box pos-ringkasan-box pos-ringkasan-bayar" }, [
        MugenUI.el("div", { class: "pos-ring-judul" }, "Ringkasan Transaksi"),
      ]);
      const barisRing = (label, nominal) => MugenUI.el("div", { class: "pos-ring-row" }, [
        MugenUI.el("span", {}, label), MugenUI.el("span", { class: "pos-ring-nilai" }, rp(nominal)),
      ]);
      if (itemsFinal.some((it) => it.serviceIds.length)) kartuRingkasan.appendChild(barisRing(`Service (${itemsFinal.length} barber)`, totalService));
      if (idsProduk.length) kartuRingkasan.appendChild(barisRing(`Produk (${idsProduk.length} item)`, totalProduk));
      if (totalTips) kartuRingkasan.appendChild(barisRing("Tips", totalTips));
      kartuRingkasan.appendChild(MugenUI.el("div", { class: "pos-total-bar" }, [
        MugenUI.el("span", {}, "Total Pembayaran"), MugenUI.el("span", { class: "pos-total-nilai" }, rp(totalHarga())),
      ]));
      body.appendChild(kartuRingkasan);
      body.appendChild(errorBox);

      _opsiPemulihanCheckout(body, (hasil, payload) => {
        state.metode = payload.metode_pembayaran;
        state.transaksi = hasil;
        if (hasil.status === "lunas") {
          _suntikTransaksiBaru(hasil);
          suntikKeRekap(hasil.rekap_transaksi_ids);
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Pembayaran sudah selesai.", "success", { force: true });
          fase = "selesai";
        } else if (hasil.status === "batal") {
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Transaksi sebelumnya sudah dibatalkan.", "error", { force: true });
          fase = "pilih";
        } else {
          fase = state.metode === "gateway" ? "waiting" : (state.metode === "cash" ? "bayar_cash" : "menunggu_manual");
        }
        gantiFase();
      }, errorBox);

      const btnBuat = MugenUI.el("button", { class: "pos-btn-ungu pos-btn-lanjut", type: "button" }, [
        ikonTombol,
        MugenUI.el("span", { class: "pos-btn-lanjut-teks" }, "Buat Pembayaran"),
        MugenUI.el("span"),
      ]);
      perbaruiIkonTombol();
      btnBuat.addEventListener("click", async () => {
        errorBox.textContent = "";
        if (!state.metode) { errorBox.textContent = "Pilih metode pembayaran terlebih dahulu."; return; }
        if (state.metode === "gateway" && !state.channel) { errorBox.textContent = "Pilih VA/QRIS terlebih dahulu."; return; }
        if (state.metode === "gateway" && state.channel === "va" && !state.bankCode) {
          errorBox.textContent = "Pilih bank terlebih dahulu."; return;
        }
        try {
          const payload = {
            jasa_items: (state.jasaItemsFinal || []).map((it) => ({
              barber_id: it.barberId, service_ids: it.serviceIds, tips: it.tips || 0,
            })),
            produk_items: Object.keys(state.produk).map((pid) => ({ produk_id: Number(pid), jumlah: state.produk[pid] })),
            metode_pembayaran: state.metode,
            channel: state.metode === "gateway" ? state.channel : undefined,
            bank_code: state.metode === "gateway" && state.channel === "va" ? state.bankCode : undefined,
          };
          const gwQris = state.metode === "gateway" && state.channel === "qris";
          let hasil;
          if (gwQris) {
            // selama kode QR dibuat hanya loading standar aplikasi yang tampil
            body.innerHTML = "";
            renderMemuatQris();
            try {
              hasil = await _buatTransaksiAman("pos", payload);
            } catch (e) {
              pesanErrorPembayaran = e.detail && e.detail.detail ? e.detail.detail : e.message;
              gantiFase();   // kembali ke layar pembayaran (state metode/channel tetap), membawa pesan error
              return;
            }
          } else {
            hasil = await MugenUI.withButtonLoading(btnBuat, () => _buatTransaksiAman("pos", payload));
          }
          state.transaksi = hasil;
          fase = state.metode === "gateway" ? "waiting" : (state.metode === "cash" ? "bayar_cash" : "menunggu_manual");
          gantiFase();
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
      body.appendChild(btnBuat);
    }

    // ---- fase "menunggu_manual": QRIS foto (yang di-upload Superadmin) +
    // tombol "Payment Diterima" -- Kasir sendiri yang melihat notifikasi
    // pembayaran masuk ke rekening/HP toko, TIDAK ada verifikasi otomatis
    // untuk metode ini. ----
    function renderMenungguManual() {
      // REDESAIN layar QRIS Manual (foto referensi) -- logika verifikasi tetap.
      const kartu = kartuQrisManualPos(pengaturan, metodeInstruksi.qris);
      body.appendChild(kepalaPembayaranPos(() => kartu.btnBatal.click()));
      body.appendChild(kartuMetodeRingkasanPos({
        nama: "QRIS (Manual)", ikon: MugenIcons.qris, ringkasan: ringkasanKasir(),
        chip: chipMetodePos("QRIS Manual", null, "QRIS manual: kasir mengonfirmasi sendiri setelah pelanggan membayar."),
      }));
      const errorBox = kartu.errorBox, btnTerima = kartu.btnTerima, btnBatal = kartu.btnBatal;
      kartu.el.appendChild(MugenUI.el("div", { class: "pos-aksi-kolom" }, [btnTerima, btnBatal]));
      body.appendChild(kartu.el);
      btnTerima.addEventListener("click", async () => {
        errorBox.textContent = "";
        try {
          const hasil = await MugenUI.withButtonLoading(btnTerima, () => MugenApi.post(`/api/pos/transaksi/${state.transaksi.id}/verifikasi`));
          state.transaksi = hasil;
          _suntikTransaksiBaru(hasil);
          suntikKeRekap(hasil.rekap_transaksi_ids);
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Pembayaran dikonfirmasi.", "success", { force: true });
          fase = "selesai"; gantiFase();
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
      btnBatal.addEventListener("click", () => batalkanTransaksiMenunggu(btnBatal));
    }

    // ---- fase "waiting": Payment Gateway (QR/VA ditampilkan di layar
    // Kasir, customer scan di tempat) -- poll status + tombol "Saya Sudah
    // Bayar", TANPA countdown 15 menit (konsep itu khusus booking publik
    // yang bisa ditinggal customer; di Kasir, Kasir berdiri menyelesaikan
    // transaksi SAAT ITU JUGA). ----
    function renderWaitingGateway() {
      const r = state.transaksi;
      // REDESAIN layar Payment Gateway (foto referensi) -- logika polling/cek ulang/batalkan di bawah TETAP.
      const adaVa = r.channel === "va" || state.channel === "va";
      const kartuGw = kartuGatewayPos(r, adaVa, MugenBrand.get().nama_barbershop, totalHarga());
      const statusLabelEl = kartuGw.statusLabelEl;
      const btnSudahBayar = kartuGw.btnSudahBayar, btnBatalkan = kartuGw.btnBatalkan;
      body.appendChild(kepalaPembayaranPos(() => {
        if (btnBatalkan.disabled) { MugenUI.toast("Cek status pembayaran dulu sebelum membatalkan.", "warning"); return; }
        btnBatalkan.click();
      }));
      body.appendChild(kartuMetodeRingkasanPos({
        nama: "Payment Gateway", ikon: MugenIcons.layers, ringkasan: ringkasanKasir(),
        chip: chipMetodePos(adaVa ? "Virtual Account" : "QRIS", adaVa ? MugenIcons.bank : MugenIcons.qris),
      }));
      body.appendChild(kartuGw.el);
      kartuGw.mulaiHitungMundur();
      kartuGw.sorot();

      function terapkanStatus(status) {
        if (status.status === "PAID") {
          clearInterval(pollTimer);
          _transaksiMenungguPushCb = null;
          _suntikTransaksiBaru(r);
          suntikKeRekap(status.rekap_transaksi_ids);
          _selesaikanCheckout(r.id);
          MugenUI.toast("Pembayaran berhasil.", "success", { force: true });
          fase = "selesai"; gantiFase();
          return true;
        }
        if (["FAILED", "CANCELLED", "EXPIRED"].includes(status.status)) {
          clearInterval(pollTimer);
          _transaksiMenungguPushCb = null;
          _selesaikanCheckout(r.id);
          MugenUI.toast("Pembayaran gagal/dibatalkan.", "error", { force: true });
          fase = "pilih"; gantiFase();
          return true;
        }
        return false;
      }

      // PERBAIKAN Tombol "Saya Sudah Bayar": kalau webhook Faspay (push
      // "pos_transaksi_lunas", lihat suntikTransaksiLunas() di atas)
      // mengonfirmasi transaksi INI lunas SELAGI layar menunggu ini masih
      // terbuka, terapkan langsung -- sama seperti auto-poll mendeteksinya
      // sendiri, TANPA menunggu tick berikutnya. Mencegah tombol manual
      // sempat muncul kalau webhook sudah lebih dulu mengonfirmasi.
      _transaksiMenungguPushCb = (pos) => {
        if (!document.body.contains(statusLabelEl)) { _transaksiMenungguPushCb = null; return; }
        if (pos && String(pos.id) === String(r.id)) {
          terapkanStatus({ status: "PAID", rekap_transaksi_ids: pos.rekap_transaksi_ids });
        }
      };

      // PERMINTAAN Owner (audit polling POS boros resource -- loop ini
      // SEBELUMNYA jalan tiap 3 detik SELAMANYA tanpa batas percobaan,
      // beda dari polling booking publik/admin yang sudah dibatasi,
      // lihat MAKS_PERCOBAAN_POLL di booking.js/book_public.js): Kasir
      // berdiri menunggu SAAT ITU JUGA (beda dari booking publik yang
      // bisa ditinggal customer 15 menit) -- auto-poll cukup 10 kali
      // (~40 detik) untuk kasus umum (customer langsung scan & bayar),
      // sesudahnya Kasir pakai tombol "Konfirmasi Pembayaran" (sudah ada,
      // endpoint /cek-ulang) secara manual kalau memang belum terdeteksi.
      // PERBAIKAN (konsistensi tombol manual + anti request bertumpuk):
      // isPolling mencegah tick INI jalan lagi kalau fetch tick SEBELUMNYA
      // belum selesai (mis. jaringan lambat) -- fetch status TIDAK pernah
      // dobel. Pada tick ke-11 (sudah habis), tombol HANYA ditampilkan
      // kalau cek status TERBARU (bukan asumsi/cache lama) masih PENDING.
      let percobaanPoll = 0;
      const MAKS_PERCOBAAN_POLL = 10;
      let isPolling = false;
      const pollTimer = setInterval(async () => {
        if (!document.body.contains(statusLabelEl)) { clearInterval(pollTimer); return; }
        if (isPolling) return;
        isPolling = true;
        try {
          const sudahHabis = ++percobaanPoll > MAKS_PERCOBAAN_POLL;
          if (sudahHabis) clearInterval(pollTimer);
          let status;
          try {
            status = await MugenApi.get(`/api/pos/transaksi/${r.id}/status`);
          } catch (e) {
            if (sudahHabis) {
              statusLabelEl.textContent = "Belum terdeteksi otomatis -- tekan \"Cek Status Pembayaran\" di bawah setelah customer selesai bayar.";
              btnSudahBayar.style.display = "";
            }
            return; // hiccup jaringan sesaat -- coba lagi di tick berikutnya (atau sudah berhenti kalau habis)
          }
          if (terapkanStatus(status)) return; // PAID/terminal -- fase sudah pindah, tombol otomatis ikut hilang
          if (sudahHabis) {
            statusLabelEl.textContent = "Belum terdeteksi otomatis -- tekan \"Cek Status Pembayaran\" di bawah setelah customer selesai bayar.";
            btnSudahBayar.style.display = "";
          } else if (status.status === "PENDING") {
            statusLabelEl.textContent = "Pembayaran sedang diproses provider…";
          }
        } finally {
          isPolling = false;
        }
      }, 4000);

      btnSudahBayar.addEventListener("click", async () => {
        if (!document.body.contains(statusLabelEl)) return;
        try {
          const status = await MugenUI.withButtonLoading(btnSudahBayar,
            () => MugenApi.post(`/api/pos/transaksi/${r.id}/cek-ulang`));
          if (!terapkanStatus(status)) {
            statusLabelEl.textContent = "Pembayaran belum terdeteksi -- coba lagi setelah selesai bayar.";
            btnBatalkan.disabled = false;
          }
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });

      btnBatalkan.addEventListener("click", async () => {
        if (!document.body.contains(statusLabelEl)) return;
        if (!(await MugenUI.confirmModal({ message: "Batalkan transaksi ini? Jika customer sudah membayar, pembayaran mungkin belum terdeteksi. Periksa status pembayaran di gateway sebelum membatalkan atau membuat transaksi baru.", danger: true }))) return;
        try {
          const hasil = await MugenUI.withButtonLoading(btnBatalkan,
            () => MugenApi.post(`/api/pos/transaksi/${r.id}/batalkan`));
          clearInterval(pollTimer);
          _transaksiMenungguPushCb = null;
          if (hasil.status === "lunas") {
            // Race jarang: customer sempat bayar tepat sebelum Kasir klik
            // Batalkan -- pembayaran TETAP sah, TIDAK dibatalkan.
            MugenUI.toast("Pembayaran ternyata sudah diterima -- transaksi TIDAK dibatalkan.", "error", { force: true });
            state.transaksi = hasil;
            _suntikTransaksiBaru(hasil);
            suntikKeRekap(hasil.rekap_transaksi_ids);
            _selesaikanCheckout(hasil.id);
            fase = "selesai"; gantiFase();
            return;
          }
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Transaksi dibatalkan.", "success", { force: true });
          // Keranjang/Produk SENGAJA TIDAK direset (BUKAN resetState()) --
          // kasir biasanya mau LANGSUNG memperbaiki input yang salah lalu
          // coba bayar lagi, bukan mengetik ulang semuanya dari awal.
          state.transaksi = null; state.metode = null; state.channel = null; state.bankCode = null;
          fase = "pilih"; gantiFase();
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });
    }

    // ---- fase "bayar_cash": Kasir input nominal uang diterima dari
    // customer, sistem hitung kembalian LIVE sambil mengetik -- transaksi
    // LANGSUNG lunas begitu "Selesaikan Transaksi" diklik (uang tunai
    // diterima di tempat SAAT itu juga, TIDAK ada status menunggu). ----
    function renderBayarCash() {
      const r = state.transaksi;
      // REDESAIN layar Tunai (foto referensi) -- logika bayar-cash TETAP.
      const kartu = kartuTunaiPos(totalHarga());
      const inputUang = kartu.inputUang, errorBox = kartu.errorBox, btnSelesai = kartu.btnSelesai, btnBatal = kartu.btnBatal;
      body.appendChild(kepalaPembayaranPos(() => btnBatal.click()));
      body.appendChild(kartuMetodeRingkasanPos({ nama: "Tunai", ikon: MugenIcons.wallet, ringkasan: ringkasanKasir() }));
      kartu.el.appendChild(MugenUI.el("div", { class: "pos-aksi-kolom" }, [btnSelesai, btnBatal]));
      body.appendChild(kartu.el);
      // PERMINTAAN Owner: Kasir TIDAK wajib isi "Uang Diterima" -- dikosongkan
      // berarti uang pas (sejumlah total), transaksi tetap bisa diselesaikan.
      function _diterima() {
        return inputUang.value.trim() === "" ? totalHarga() : MugenUI.parseAngka(inputUang.value);
      }
      function renderKembalian() { kartu.setKembalian(_diterima() - totalHarga()); }
      inputUang.addEventListener("input", renderKembalian);
      renderKembalian();

      btnSelesai.addEventListener("click", async () => {
        errorBox.textContent = "";
        const diterima = _diterima();
        if (diterima < totalHarga()) { errorBox.textContent = "Uang diterima kurang dari total pembayaran."; return; }
        try {
          const hasil = await MugenUI.withButtonLoading(btnSelesai,
            () => MugenApi.post(`/api/pos/transaksi/${r.id}/bayar-cash`, { uang_diterima: diterima }));
          state.transaksi = hasil;
          _suntikTransaksiBaru(hasil);
          suntikKeRekap(hasil.rekap_transaksi_ids);
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Pembayaran Cash diterima.", "success", { force: true });
          fase = "selesai"; gantiFase();
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
      btnBatal.addEventListener("click", () => batalkanTransaksiMenunggu(btnBatal));
    }

    // ---- fase "selesai" ----
    // PERMINTAAN Owner (animasi lagi di app ini -- "checkout POS selesai"):
    // tambahan confetti/partikel di sekitar centang sukses, KHUSUS POS
    // (class .pos-selesai-icon baru, TERPISAH dari .book-selesai-icon
    // polos yang dipakai bersama di wizard booking publik -- supaya
    // perubahan ini tidak ikut memengaruhi layar sukses booking customer).
    function renderSelesai() {
      const r = state.transaksi;
      // REDESAIN layar Selesai (foto referensi): banner hijau, kotak Total
      // Transaksi, kartu rincian (Metode, Barber, Tanggal & Waktu, No.
      // Transaksi), tombol "+ Transaksi Baru". Tanpa konfeti.
      const namaMetode = !r ? "-" : (r.metode_pembayaran === "cash" ? "Tunai"
        : (r.metode_pembayaran === "qris" ? "QRIS (Manual)"
          : `Payment Gateway (${(r.channel || state.channel) === "va" ? "Virtual Account" : "QRIS"})`));
      const namaBarber = Array.from(new Set((state.jasaItemsFinal || []).map((it) => {
        const b = pengaturan.barbers.find((x) => x.id === it.barberId);
        return b ? b.nama : null;
      }).filter(Boolean))).join(", ") || "-";
      const sekarang = new Date();
      const tglWaktu = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
        .format(sekarang).replace(/\./g, ":");
      const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(sekarang).replace(/-/g, "");
      const noTransaksi = r && r.id ? `POS-${ymd}-${String(r.id).padStart(4, "0")}` : "-";
      const barisRinci = (ikon, label, nilai) => MugenUI.el("div", { class: "pos-selesai-baris" }, [
        MugenUI.el("span", { class: "pos-selesai-ikon", html: ikon }),
        MugenUI.el("span", { class: "pos-selesai-label" }, label),
        MugenUI.el("span", { class: "pos-selesai-nilai" }, nilai),
      ]);
      const rinci = [
        barisRinci(MugenIcons.kartuBayar, "Metode Pembayaran", namaMetode),
        barisRinci(MugenIcons.user, "Barber", namaBarber),
        barisRinci(MugenIcons.calendar, "Tanggal & Waktu", tglWaktu),
        barisRinci(MugenIcons.inputData, "No. Transaksi", noTransaksi),
      ];
      if (r && r.metode_pembayaran === "cash") {
        rinci.push(barisRinci(MugenIcons.cash, "Uang Diterima", MugenUI.formatRupiah(r.uang_diterima || 0)));
        rinci.push(barisRinci(MugenIcons.wallet, "Kembalian", MugenUI.formatRupiah(r.kembalian || 0)));
      }
      const btnBaru = MugenUI.el("button", { class: "pos-btn-ungu pos-btn-lanjut", type: "button" }, [
        MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.plus }),
        MugenUI.el("span", { class: "pos-btn-lanjut-teks" }, "Transaksi Baru"),
        MugenUI.el("span"),
      ]);
      btnBaru.addEventListener("click", () => { resetState(); gantiFase(); });
      body.appendChild(kepalaPembayaranPos(() => { resetState(); gantiFase(); }));
      body.appendChild(MugenUI.el("div", { class: "pos-box pos-pay-box" }, [
        MugenUI.el("div", { class: "pos-selesai-banner" }, [
          MugenUI.el("span", { class: "pos-selesai-centang", html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "pos-selesai-judul" }, "Pembayaran Berhasil"),
            MugenUI.el("div", { class: "pos-selesai-sub" }, "Transaksi telah diselesaikan."),
          ]),
        ]),
        MugenUI.el("div", { class: "pos-total-banner", style: "margin-top:8px;" }, [
          MugenUI.el("span", { class: "pos-total-banner-ikon", html: MugenIcons.inputData }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "pos-total-banner-label" }, "Total Transaksi"),
            MugenUI.el("div", { class: "pos-total-banner-nilai" }, MugenUI.formatRupiah(totalHarga())),
          ]),
        ]),
        MugenUI.el("div", { class: "pos-selesai-rinci" }, rinci),
      ]));
      body.appendChild(btnBaru);
    }

    gantiFase();
  }

  // TAB DRAFT POS (REDESAIN, PERMINTAAN Owner, foto referensi): Draft kini
  // TAB sendiri (Kasir | Draft | Transaksi Hari Ini), bukan lagi seksi di atas
  // tab Kasir. Isinya: judul "Draft POS" + tombol "+ Draft Baru", kolom cari,
  // daftar draft, dan rincian draft terpilih (Barber, Customer + pensil,
  // Service, Produk, Tips, Total) dengan tombol "Hapus Draft" dan "Lanjutkan
  // Transaksi". Draft di server TETAP hanya Barber + Nama Customer (lihat
  // pos_draft_db.py); Service/Produk/Tips diisi lewat alur bayar draft yang
  // SUDAH ADA (jalankanDraftPembayaran()) dan rinciannya menampilkan pilihan
  // di perangkat ini (`_draftState`, tersimpan selama aplikasi terbuka).
  const _draftState = {}; // draftId -> `persisted` milik jalankanDraftPembayaran()
  const _draftUi = { terpilihId: null, mode: "detail", cari: "" };

  function _kodeDraft(d) {
    const yy = String(d.created_at || "").slice(2, 4) || "00";
    return `D${yy}${String(d.id).padStart(4, "0")}`;
  }
  function _waktuDraft(d) {
    const iso = String(d.created_at || "");
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
    if (!m) return "";
    return `${Number(m[3])} ${MugenUI.namaBulan(Number(m[2])).slice(0, 3)} ${m[1]} · ${m[4]}`;
  }
  // Rincian pilihan draft ini di perangkat ini (dari `_draftState`).
  function _rincianDraft(d, pengaturan) {
    const st = (_draftState[d.id] || {}).state;
    const out = { service: [], produk: [], tips: 0, total: 0 };
    if (!st) return out;
    for (const sid of st.serviceIds) {
      const s = pengaturan.services.find((x) => x.id === sid);
      if (s) { out.service.push(s.nama); out.total += s.harga; }
    }
    for (const pid of Object.keys(st.produk || {})) {
      const qty = st.produk[pid];
      const p = pengaturan.produk.find((x) => x.id === Number(pid));
      if (p && qty > 0) { out.produk.push(`${p.nama} (${qty})`); out.total += p.harga_jual * qty; }
    }
    out.tips = st.tips || 0;
    out.total += out.tips;
    return out;
  }

  async function renderDraftSection(root, pengaturan) {
    root.innerHTML = "";
    const rp = (n) => MugenUI.formatRupiah(n);

    const btnBaru = MugenUI.el("button", { type: "button", class: "pos-btn-ungu pos-btn-draft-baru" }, [
      MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.plus }), MugenUI.el("span", {}, "Draft Baru"),
    ]);
    const formBox = MugenUI.el("div", { style: "display:none;" });
    const inputCari = MugenUI.el("input", { type: "text", class: "pos-search-input", placeholder: "Cari draft…", value: _draftUi.cari });
    const listBox = MugenUI.el("div", { class: "pos-draft-list" });
    const detailBox = MugenUI.el("div", { class: "pos-draft-detail-wrap" });
    root.appendChild(MugenUI.el("div", { class: "pos-draft-head" }, [MugenUI.el("h2", {}, "Draft POS"), btnBaru]));
    root.appendChild(formBox);
    root.appendChild(MugenUI.el("div", { class: "pos-search pos-search--penuh" }, [
      MugenUI.el("span", { class: "pos-search-ikon", html: MugenIcons.search }), inputCari,
    ]));
    root.appendChild(listBox);
    root.appendChild(detailBox);

    function tutupForm() { formBox.style.display = "none"; formBox.innerHTML = ""; }

    function bukaForm() {
      formBox.innerHTML = "";
      formBox.style.display = "";
      const errorBox = MugenUI.el("div", { class: "login-error" });
      let barberIdForm = null;
      const barberOpsi = pengaturan.barbers.map((b) => ({ value: b.id, label: b.nama }));
      const dropdownBarber = MugenUI.dropdownSelect(barberOpsi, {
        placeholder: "-- Pilih Barber --",
        onChange: (v) => { barberIdForm = v; },
      });
      const inputNama = MugenUI.el("input", { type: "text", placeholder: "Nama Customer" });
      const btnSimpan = MugenUI.el("button", { class: "pos-btn-ungu", type: "button" }, "Simpan Draft");
      const btnBatalForm = MugenUI.el("button", { type: "button" }, "Batal");
      btnSimpan.addEventListener("click", async () => {
        errorBox.textContent = "";
        const nama = inputNama.value.trim();
        if (!barberIdForm) { errorBox.textContent = "Pilih Barber terlebih dahulu."; return; }
        if (!nama) { errorBox.textContent = "Nama Customer tidak boleh kosong."; return; }
        try {
          const draft = await MugenUI.withButtonLoading(btnSimpan, () =>
            MugenApi.post("/api/pos/draft", { barber_id: barberIdForm, customer_nama: nama }));
          _cacheDraftList = _cacheDraftList || [];
          _cacheDraftList.push(draft);
          MugenState.tandaiHalamanBersih("pos_draft");
          _draftUi.terpilihId = draft.id; _draftUi.mode = "detail";
          tutupForm();
          renderSemua();
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
      btnBatalForm.addEventListener("click", tutupForm);
      formBox.appendChild(MugenUI.el("div", { class: "pos-box pos-draft-form" }, [
        MugenUI.el("label", {}, "Barber"),
        dropdownBarber.el,
        MugenUI.el("label", {}, "Nama Customer"),
        inputNama,
        errorBox,
        MugenUI.el("div", { style: "margin-top:8px;display:flex;gap:8px;" }, [btnSimpan, btnBatalForm]),
      ]));
    }
    btnBaru.addEventListener("click", () => { if (formBox.style.display === "none") bukaForm(); else tutupForm(); });

    function renderList() {
      listBox.innerHTML = "";
      const q = (_draftUi.cari || "").trim().toLowerCase();
      const semua = _cacheDraftList || [];
      const tampil = semua.filter((d) => !q || `${_kodeDraft(d)} ${d.customer_nama} ${d.nama_barber || ""}`.toLowerCase().includes(q));
      if (!semua.length) {
        listBox.appendChild(MugenUI.el("div", { class: "pos-kosong" }, "Belum ada draft. Tekan \"Draft Baru\" untuk membuat."));
        return;
      }
      if (!tampil.length) {
        listBox.appendChild(MugenUI.el("div", { class: "pos-kosong" }, "Draft tidak ditemukan."));
        return;
      }
      for (const d of tampil) {
        const r = _rincianDraft(d, pengaturan);
        const item = MugenUI.el("button", {
          type: "button", class: "pos-draft-item" + (_draftUi.terpilihId === d.id ? " selected" : ""),
        }, [
          MugenUI.el("span", { class: "pos-draft-item-ikon", html: MugenIcons.inputData }),
          MugenUI.el("div", { class: "pos-draft-item-info" }, [
            MugenUI.el("div", { class: "pos-draft-item-id" }, `Draft #${_kodeDraft(d)}`),
            MugenUI.el("div", { class: "pos-draft-item-meta" }, [
              MugenUI.el("span", { class: "pos-draft-meta-ikon", html: MugenIcons.calendar }), _waktuDraft(d),
            ]),
            MugenUI.el("div", { class: "pos-draft-item-meta" }, [
              MugenUI.el("span", { class: "pos-draft-meta-ikon", html: MugenIcons.user }),
              `${d.nama_barber || "(barber terhapus)"} · Customer: ${d.customer_nama}`,
            ]),
          ]),
          MugenUI.el("span", { class: "pos-draft-item-total" }, rp(r.total)),
          MugenUI.el("span", { class: "pos-draft-chevron", html: MugenIcons.chevronKanan }),
        ]);
        item.addEventListener("click", () => {
          _draftUi.terpilihId = _draftUi.terpilihId === d.id ? null : d.id;
          _draftUi.mode = "detail";
          renderSemua();
        });
        listBox.appendChild(item);
      }
    }

    function renderDetail() {
      detailBox.innerHTML = "";
      const d = (_cacheDraftList || []).find((x) => x.id === _draftUi.terpilihId);
      if (!d) { _draftUi.terpilihId = null; return; }
      const panel = MugenUI.el("div", { class: "pos-box pos-draft-detail" });
      detailBox.appendChild(panel);

      const btnKembali = MugenUI.el("button", { type: "button", class: "pos-icon-btn", "aria-label": "Tutup rincian", title: "Tutup rincian", html: MugenIcons.chevronKiri });
      btnKembali.addEventListener("click", () => { _draftUi.terpilihId = null; _draftUi.mode = "detail"; renderSemua(); });
      // Saat mode bayar, judul "Pembayaran" milik layar pembayaran sudah cukup (panah kembali-nya sendiri).
      if (_draftUi.mode !== "bayar") {
        panel.appendChild(MugenUI.el("div", { class: "pos-draft-detail-head" }, [
          btnKembali,
          MugenUI.el("span", { class: "pos-draft-detail-judul" }, `Draft #${_kodeDraft(d)}`),
          MugenUI.el("span", { class: "pos-draft-pill" }, "Draft"),
        ]));
      }

      if (_draftUi.mode === "bayar") {
        const slot = MugenUI.el("div", { class: "pos-draft-bayar" });
        panel.appendChild(slot);
        jalankanDraftPembayaran(slot, d, pengaturan, {
          persisted: _draftState[d.id] || (_draftState[d.id] = {}),
          onBatal: () => { _draftUi.mode = "detail"; renderSemua(); },
          onSelesai: async () => {
            try {
              await MugenApi.del(`/api/pos/draft/${d.id}`);
            } catch (e3) {
              // Draft sudah terhapus/basi -- tidak fatal, transaksinya SENDIRI sudah berhasil dibuat.
            }
            _cacheDraftList = (_cacheDraftList || []).filter((x) => x.id !== d.id);
            MugenState.tandaiHalamanBersih("pos_draft");
            delete _draftState[d.id];
            _draftUi.terpilihId = null; _draftUi.mode = "detail";
            renderSemua();
          },
        });
        return;
      }

      const r = _rincianDraft(d, pengaturan);
      const baris = (ikon, label, nilai, extra) => MugenUI.el("div", { class: "pos-draft-row" }, [
        MugenUI.el("span", { class: "pos-draft-row-ikon", html: ikon }),
        MugenUI.el("span", { class: "pos-draft-row-label" }, label),
        MugenUI.el("span", { class: "pos-draft-row-nilai" }, nilai),
        ...(extra ? [extra] : []),
      ]);

      // Customer + tombol pensil (ubah nama lewat PUT /api/pos/draft/{id}).
      const nilaiCustomer = MugenUI.el("span", { class: "pos-draft-row-nilai pos-draft-row-nilai--tebal" }, d.customer_nama);
      const btnPensil = MugenUI.el("button", { type: "button", class: "pos-icon-btn", title: "Ubah nama customer", "aria-label": "Ubah nama customer", html: MugenIcons.pensil });
      const barisCustomer = MugenUI.el("div", { class: "pos-draft-row" }, [
        MugenUI.el("span", { class: "pos-draft-row-ikon", html: MugenIcons.user }),
        MugenUI.el("span", { class: "pos-draft-row-label" }, "Customer"),
        nilaiCustomer, btnPensil,
      ]);
      btnPensil.addEventListener("click", () => {
        const input = MugenUI.el("input", { type: "text", value: d.customer_nama, class: "pos-draft-edit-input" });
        const btnOk = MugenUI.el("button", { type: "button", class: "pos-btn-ungu pos-btn-kecil" }, "Simpan");
        const btnBatal = MugenUI.el("button", { type: "button", class: "pos-btn-lembut pos-btn-kecil" }, "Batal");
        nilaiCustomer.replaceWith(input);
        btnPensil.replaceWith(MugenUI.el("span", { class: "pos-draft-edit-aksi" }, [btnOk, btnBatal]));
        input.focus();
        btnBatal.addEventListener("click", () => renderDetail());
        btnOk.addEventListener("click", async () => {
          const nama = input.value.trim();
          if (!nama) { MugenUI.toast("Nama Customer tidak boleh kosong.", "error"); return; }
          try {
            const baru = await MugenUI.withButtonLoading(btnOk, () =>
              MugenApi.put(`/api/pos/draft/${d.id}`, { customer_nama: nama }));
            const idx = (_cacheDraftList || []).findIndex((x) => x.id === d.id);
            if (idx >= 0) _cacheDraftList[idx] = { ..._cacheDraftList[idx], ...baru };
            MugenState.tandaiHalamanBersih("pos_draft");
            renderSemua();
          } catch (e) {
            MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
          }
        });
      });

      panel.appendChild(MugenUI.el("div", { class: "pos-draft-rows" }, [
        baris(MugenIcons.karyawan, "Barber", d.nama_barber || "(barber terhapus)"),
        barisCustomer,
        baris(MugenIcons.service, "Service", r.service.length ? r.service.join(", ") : "-"),
        baris(MugenIcons.produk, "Produk", r.produk.length ? r.produk.join(", ") : "-"),
        baris(MugenIcons.tips, "Tips", r.tips ? rp(r.tips) : "-"),
        MugenUI.el("div", { class: "pos-draft-row pos-draft-row--total" }, [
          MugenUI.el("span", { class: "pos-draft-row-ikon", html: MugenIcons.cash }),
          MugenUI.el("span", { class: "pos-draft-row-label" }, "Total"),
          MugenUI.el("span", { class: "pos-draft-total-nilai" }, rp(r.total)),
        ]),
      ]));

      const btnHapus = MugenUI.el("button", { type: "button", class: "pos-btn-hapus" }, [
        MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.tempatSampah }), MugenUI.el("span", {}, "Hapus Draft"),
      ]);
      btnHapus.addEventListener("click", async () => {
        if (!(await MugenUI.confirmModal({ message: `Hapus draft ${d.customer_nama}?`, danger: true }))) return;
        try {
          await MugenUI.withButtonLoading(btnHapus, () => MugenApi.del(`/api/pos/draft/${d.id}`));
          _cacheDraftList = (_cacheDraftList || []).filter((x) => x.id !== d.id);
          MugenState.tandaiHalamanBersih("pos_draft");
          delete _draftState[d.id];
          _draftUi.terpilihId = null; _draftUi.mode = "detail";
          renderSemua();
        } catch (e2) {
          MugenUI.toast(e2.detail && e2.detail.detail ? e2.detail.detail : e2.message, "error");
        }
      });
      const btnLanjut = MugenUI.el("button", { type: "button", class: "pos-btn-ungu" }, [
        MugenUI.el("span", { class: "pos-btn-ikon", html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5Z"/></svg>' }),
        MugenUI.el("span", {}, "Lanjutkan Transaksi"),
      ]);
      btnLanjut.addEventListener("click", () => { _draftUi.mode = "bayar"; renderDetail(); });
      panel.appendChild(MugenUI.el("div", { class: "pos-draft-aksi" }, [btnHapus, btnLanjut]));
    }

    function renderSemua() { renderList(); renderDetail(); }

    inputCari.addEventListener("input", () => { _draftUi.cari = inputCari.value; renderList(); });

    // Sinkron real-time lintas device (push "pos_draft_berubah") -- pola SAMA
    // _transaksiHariIniTampilUlang.
    _draftTampilUlang = renderSemua;

    if (_cacheDraftList === null || MugenState.halamanPerluRefresh("pos_draft")) {
      try {
        _cacheDraftList = await MugenApi.get("/api/pos/draft");
        MugenState.tandaiHalamanBersih("pos_draft");
      } catch (e) {
        _cacheDraftList = _cacheDraftList || [];
      }
    }
    renderSemua();
  }

  // Mini-wizard INLINE (Tips -> Service -> Metode Bayar -> Submit) utk
  // satu kartu Draft -- Barber+Nama Customer SUDAH terisi dari draft-nya
  // (`draft.barber_id`, dikunci, TIDAK bisa diubah di sini), TIDAK ada
  // Keranjang multi-barber/Produk sama sekali (draft SENGAJA 1 barber 1
  // customer, lihat spesifikasi Owner). Submit memakai endpoint checkout
  // SAMA PERSIS alur biasa (POST /api/pos/transaksi) -- fase pasca-submit
  // (QRIS manual/Payment Gateway/Cash) SENGAJA kode TERSENDIRI (bukan
  // reuse renderMenungguManual/renderWaitingGateway/renderBayarCash milik
  // jalankanWizardKasir() di atas) supaya alur checkout utama yang sudah
  // teruji TIDAK ikut tersentuh/berisiko regresi oleh perubahan ini --
  // logikanya sengaja dijaga identik (endpoint, validasi, polling
  // gateway, hitung kembalian cash).
  function jalankanDraftPembayaran(container, draft, pengaturan, { onBatal, onSelesai, persisted }) {
    const metodeAktif = pengaturan.metode_aktif || [];
    const metodeNama = pengaturan.metode_nama || {};
    const metodeInstruksi = pengaturan.metode_instruksi || {};
    // BUGFIX (lihat catatan _draftState di renderDraftSection()): `state`
    // dan `fase` di bawah DIAMBIL dari `persisted` (objek yang sama,
    // dipertahankan pemanggil lintas collapse/expand), BUKAN dibuat baru
    // tiap kartu ini di-render ulang -- supaya Service/Tips/Metode Bayar
    // yang sudah dipilih kasir TIDAK hilang kalau kartu di-collapse dulu
    // (mis. untuk lihat/expand draft lain) lalu dibuka lagi.
    if (!persisted.state) {
      persisted.state = { serviceIds: new Set(), tips: 0, produk: {}, metode: null, channel: null, bankCode: null, transaksi: null };
    }
    const state = persisted.state;
    let fase = persisted.fase || "isi";

    // PERMINTAAN Owner ("siapa tahu customer mau beli produk juga"):
    // totalHarga() ikut menjumlahkan Produk (state.produk, map produk_id
    // -> qty -- pola SAMA PERSIS wizard Kasir biasa), dipakai baik di
    // layar "isi" (renderTotal()) maupun ketiga layar pasca-submit
    // (barisTotalDraft() di bawah).
    function totalHarga() {
      let total = state.tips || 0;
      for (const sid of state.serviceIds) {
        const s = pengaturan.services.find((x) => x.id === sid);
        if (s) total += s.harga;
      }
      for (const pid of Object.keys(state.produk)) {
        const qty = state.produk[pid];
        if (qty > 0) {
          const p = pengaturan.produk.find((x) => x.id === Number(pid));
          if (p) total += p.harga_jual * qty;
        }
      }
      return total;
    }

    // PERMINTAAN Owner ("tampilkan total payment yg harus dibayarkan,
    // sama seperti Menunggu Pembayaran (QRIS) di POS bukan draft"):
    // baris Total Payment yang dipakai di KETIGA layar pasca-submit
    // (QRIS manual/Payment Gateway/Cash) -- pola SAMA PERSIS barisTotal()
    // milik jalankanWizardKasir() di atas.
    function barisTotalDraft() {
      return MugenUI.el("div", { style: "display:flex;justify-content:space-between;font-weight:700;" }, [
        MugenUI.el("span", {}, "Total Payment"), MugenUI.el("span", {}, MugenUI.formatRupiah(totalHarga())),
      ]);
    }

    function gantiFase() {
      persisted.fase = fase; // sinkron tiap kali fase berubah -- lihat catatan di atas
      container.innerHTML = "";
      if (fase === "menunggu_manual") renderMenungguManual();
      else if (fase === "waiting") renderWaitingGateway();
      else if (fase === "bayar_cash") renderBayarCash();
      else renderIsi();
    }

    function renderIsi() {
      const errorBox = MugenUI.el("div", { class: "login-error" });

      container.appendChild(posLabelIkon(MugenIcons.service, "Service", 0));
      const serviceGrid = MugenUI.el("div", { class: "pos-svc-list pos-svc-list--draft" });
      for (const s of pengaturan.services) {
        const card = MugenUI.el("button", {
          type: "button", class: "pos-svc-row" + (state.serviceIds.has(s.id) ? " selected" : ""),
        }, [
          MugenUI.el("span", { class: "pos-svc-check", html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>' }),
          MugenUI.el("span", { class: "pos-svc-nama" }, s.nama),
          MugenUI.el("span", { class: "pos-svc-harga" }, MugenUI.formatRupiah(s.harga)),
        ]);
        card.addEventListener("click", () => {
          if (state.serviceIds.has(s.id)) state.serviceIds.delete(s.id); else state.serviceIds.add(s.id);
          card.classList.toggle("selected");
          renderTotal();
        });
        serviceGrid.appendChild(card);
      }
      container.appendChild(serviceGrid);
      if (!pengaturan.services.length) container.appendChild(MugenUI.el("div", { class: "subtitle" }, "Belum ada service aktif."));

      // PERMINTAAN Owner ("draft harusnya juga bisa menampilkan produk,
      // siapa tahu customer mau beli produk juga"): SENGAJA bukan modal
      // layar-penuh seperti renderPilih() milik jalankanWizardKasir() di
      // atas (yang nempel ke document.body -- draft bisa expand
      // BERSAMAAN dengan wizard Kasir biasa yang sedang dibuka di tab
      // yang sama, modal document.body akan BENTROK satu sama lain) --
      // daftar produk + qty stepper di sini murni INLINE di dalam kartu
      // draft itu sendiri, cukup ditoggle tampil/sembunyi oleh link
      // "+ Tambah Produk". Produk opsional -- boleh pilih Service saja,
      // Produk saja, atau keduanya (lihat validasi submit di bawah).
      container.appendChild(posLabelIkon(MugenIcons.produk, "Produk (opsional)", 12));

      function buatQtyStepperDraft(p) {
        const qty = state.produk[p.id] || 0;
        const btnMinus = MugenUI.el("button", { type: "button", class: "pos-qty-btn" }, "−");
        const nilai = MugenUI.el("span", { class: "pos-qty-value" }, String(qty));
        const btnPlus = MugenUI.el("button", { type: "button", class: "pos-qty-btn" }, "+");
        btnMinus.disabled = qty <= 0;
        btnPlus.disabled = qty >= p.stok;
        btnMinus.addEventListener("click", (e) => { e.stopPropagation(); ubahQtyProdukDraft(p, -1); });
        btnPlus.addEventListener("click", (e) => { e.stopPropagation(); ubahQtyProdukDraft(p, 1); });
        return MugenUI.el("div", { class: "pos-qty-stepper" }, [btnMinus, nilai, btnPlus]);
      }

      const produkTerpilihBoxDraft = MugenUI.el("div", { class: "pos-produk-terpilih" });
      function renderProdukTerpilihDraft() {
        produkTerpilihBoxDraft.innerHTML = "";
        const idsTerpilih = Object.keys(state.produk).map(Number).filter((id) => state.produk[id] > 0);
        for (const pid of idsTerpilih) {
          const p = pengaturan.produk.find((x) => x.id === pid);
          if (!p) continue;
          produkTerpilihBoxDraft.appendChild(MugenUI.el("div", { class: "pos-produk-terpilih-row" }, [
            MugenUI.el("div", {}, [
              MugenUI.el("div", { class: "pos-produk-terpilih-nama" }, p.nama),
              MugenUI.el("div", { class: "pos-produk-terpilih-harga" }, `${MugenUI.formatRupiah(p.harga_jual)}/pcs`),
            ]),
            buatQtyStepperDraft(p),
          ]));
        }
      }

      const daftarProdukBoxDraft = MugenUI.el("div", {
        style: "display:none;max-height:220px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;margin-top:8px;",
      });
      function renderDaftarProdukDraft(query) {
        daftarProdukBoxDraft.innerHTML = "";
        const q = (query || "").trim().toLowerCase();
        const hasil = pengaturan.produk.filter((p) => !q || p.nama.toLowerCase().includes(q));
        if (!hasil.length) {
          daftarProdukBoxDraft.appendChild(MugenUI.el("div", { class: "mugen-dropdown-empty" }, "Produk tidak ditemukan."));
          return;
        }
        for (const p of hasil) {
          const terpilih = (state.produk[p.id] || 0) > 0;
          const row = MugenUI.el("div", { class: "pos-produk-option" + (terpilih ? " selected" : "") }, [
            MugenUI.el("div", { class: "pos-produk-option-check" }, "✓"),
            MugenUI.el("div", { class: "pos-produk-option-info" }, [
              MugenUI.el("div", { class: "pos-produk-option-nama" }, p.nama),
              MugenUI.el("div", { class: "pos-produk-option-meta" }, `${MugenUI.formatRupiah(p.harga_jual)}/pcs · stok ${p.stok}`),
            ]),
            buatQtyStepperDraft(p),
          ]);
          row.addEventListener("click", (e) => {
            if (e.target.closest(".pos-qty-btn")) return;
            if (p.stok <= 0) return;
            ubahQtyProdukDraft(p, 1);
            renderDaftarProdukDraft(searchProdukInputDraft.value);
          });
          daftarProdukBoxDraft.appendChild(row);
        }
      }

      function ubahQtyProdukDraft(p, delta) {
        const qtyBaru = Math.max(0, Math.min(p.stok, (state.produk[p.id] || 0) + delta));
        if (qtyBaru > 0) state.produk[p.id] = qtyBaru; else delete state.produk[p.id];
        renderProdukTerpilihDraft();
        if (daftarProdukBoxDraft.style.display !== "none") renderDaftarProdukDraft(searchProdukInputDraft.value);
        renderTotal();
      }

      const searchProdukInputDraft = MugenUI.el("input", { type: "text", placeholder: "Cari produk…", style: "margin-top:8px;" });
      searchProdukInputDraft.addEventListener("input", () => renderDaftarProdukDraft(searchProdukInputDraft.value));

      const triggerProdukDraft = MugenUI.el("button", { type: "button", class: "text-link-aksi" }, "+ Tambah Produk");
      triggerProdukDraft.addEventListener("click", () => {
        const sedangTerbuka = daftarProdukBoxDraft.style.display !== "none";
        daftarProdukBoxDraft.style.display = sedangTerbuka ? "none" : "";
        if (!sedangTerbuka) { searchProdukInputDraft.value = ""; renderDaftarProdukDraft(""); }
      });

      if (pengaturan.produk.length) {
        container.appendChild(produkTerpilihBoxDraft);
        renderProdukTerpilihDraft();
        container.appendChild(triggerProdukDraft);
        container.appendChild(searchProdukInputDraft);
        container.appendChild(daftarProdukBoxDraft);
      } else {
        container.appendChild(MugenUI.el("div", { class: "subtitle" }, "Belum ada produk aktif."));
      }

      container.appendChild(posLabelIkon(MugenIcons.tips, "Tips (opsional)", 12));
      const inputTips = MugenUI.el("input", { type: "text", value: MugenUI.nilaiTampilAngka(state.tips), style: "max-width:160px;" });
      inputTips.addEventListener("input", () => {
        state.tips = Math.max(0, MugenUI.parseAngka(inputTips.value));
        renderTotal();
      });
      MugenUI.attachNumericKeypad(inputTips, { rupiah: true, label: "Tips" });
      container.appendChild(inputTips);

      const metodeBox = MugenUI.el("div", { class: "pos-metode-list" });
      const bankBox = MugenUI.el("div", { class: "bank-grid" });

      function renderBankBox() {
        bankBox.innerHTML = "";
        if (state.metode !== "gateway" || state.channel !== "va") return;
        const bankAktif = pengaturan.snap_va_bank_aktif || {};
        const kodeList = Object.keys(bankAktif);
        for (const kode of kodeList) {
          const card = MugenUI.el("button", {
            type: "button", class: "bank-card" + (state.bankCode === kode ? " selected" : ""),
          }, [MugenUI.bankLogoBadge(kode), MugenUI.el("span", {}, MugenUI.bankNamaLengkap(kode, bankAktif[kode]))]);
          card.addEventListener("click", () => {
            state.bankCode = kode;
            for (const el of bankBox.children) el.classList.remove("selected");
            card.classList.add("selected");
          });
          bankBox.appendChild(card);
        }
        if (kodeList.length === 1) state.bankCode = kodeList[0];
      }

      // REDESIGN POS (konsisten dgn alur checkout biasa, lihat
      // kontenOpsiMetodePos() di renderPayment()): ikon + radio bulat,
      // reuse `.book-metode-list`/`.book-metode-btn` dkk. REVISI
      // (PERMINTAAN Owner: "keterangan di bawah metode pembayaran
      // dihilangkan saja") -- tanpa baris deskripsi di bawah judul.
      const IKON_METODE_POS_DRAFT = { qris: MugenIcons.qris, cash: MugenIcons.cash };
      const IKON_CHANNEL_POS_DRAFT = { va: MugenIcons.bank, qris: MugenIcons.qris };
      function kontenOpsiMetodePosDraft(o) {
        return [
          MugenUI.el("span", { class: "book-dlx-icon-badge", html: o.icon || MugenIcons.gateway }),
          MugenUI.el("div", { class: "book-metode-info" }, [MugenUI.el("div", { class: "book-metode-title" }, o.label)]),
          MugenUI.el("span", { class: "book-metode-radio" }),
        ];
      }

      const opsi = [];
      for (const m of metodeAktif) {
        if (m === "gateway") {
          for (const c of (pengaturan.snap_channel_aktif || [])) {
            opsi.push({
              metode: "gateway", channel: c, label: c === "va" ? "Virtual Account" : "QRIS",
              icon: IKON_CHANNEL_POS_DRAFT[c],
            });
          }
        } else {
          opsi.push({
            metode: m, channel: null, label: metodeNama[m] || m,
            icon: IKON_METODE_POS_DRAFT[m],
          });
        }
      }
      container.appendChild(MugenUI.el("div", { class: "pos-metode-judul" }, "Pilih Metode Pembayaran"));
      const satuOpsi = opsi.length === 1;
      if (!opsi.length) {
        container.appendChild(MugenUI.el("div", { class: "subtitle" }, "Belum ada metode pembayaran aktif."));
      } else {
        if (satuOpsi) { state.metode = opsi[0].metode; state.channel = opsi[0].channel; }
        for (const o of opsi) {
          const dipilih = state.metode === o.metode && state.channel === o.channel;
          const btn = kartuMetodePos(o, dipilih);
          btn.addEventListener("click", () => {
            state.metode = o.metode; state.channel = o.channel; state.bankCode = null;
            for (const el of metodeBox.children) el.classList.remove("selected");
            btn.classList.add("selected");
            renderBankBox();
          });
          metodeBox.appendChild(btn);
        }
        renderBankBox();
      }
      container.appendChild(metodeBox);
      container.appendChild(bankBox);

      const totalBox = MugenUI.el("div", { class: "pos-total-banner", style: "margin-top:10px;" });
      container.appendChild(totalBox);
      function renderTotal() {
        totalBox.innerHTML = "";
        totalBox.appendChild(MugenUI.el("span", { class: "pos-total-banner-ikon", html: MugenIcons.inputData }));
        totalBox.appendChild(MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "pos-total-banner-label" }, "Total Pembayaran"),
          MugenUI.el("div", { class: "pos-total-banner-nilai" }, MugenUI.formatRupiah(totalHarga())),
        ]));
      }
      renderTotal();

      container.appendChild(errorBox);
      _opsiPemulihanCheckout(container, (hasil, payload) => {
        state.metode = payload.metode_pembayaran;
        state.transaksi = hasil;
        if (hasil.status === "lunas") {
          _suntikTransaksiBaru(hasil);
          suntikKeRekap(hasil.rekap_transaksi_ids);
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Pembayaran sudah selesai.", "success", { force: true });
          onSelesai();
          return;
        }
        if (hasil.status === "batal") {
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Transaksi sebelumnya sudah dibatalkan.", "error", { force: true });
          fase = "isi";
        } else {
          fase = state.metode === "gateway" ? "waiting" : (state.metode === "cash" ? "bayar_cash" : "menunggu_manual");
        }
        gantiFase();
      }, errorBox);

      const btnTutup = MugenUI.el("button", { type: "button" }, "Tutup");
      btnTutup.addEventListener("click", () => onBatal());

      const btnBuat = MugenUI.el("button", { class: "pos-btn-ungu pos-btn-draft-buat", type: "button" }, [
        MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.qris }),
        MugenUI.el("span", {}, "Buat Pembayaran"),
      ]);
      btnBuat.addEventListener("click", async () => {
        errorBox.textContent = "";
        if (!state.serviceIds.size && !Object.keys(state.produk).length) {
          errorBox.textContent = "Pilih minimal satu Service atau Produk."; return;
        }
        if (!state.metode) { errorBox.textContent = "Pilih metode pembayaran terlebih dahulu."; return; }
        if (state.metode === "gateway" && !state.channel) { errorBox.textContent = "Pilih VA/QRIS terlebih dahulu."; return; }
        if (state.metode === "gateway" && state.channel === "va" && !state.bankCode) {
          errorBox.textContent = "Pilih bank terlebih dahulu."; return;
        }
        try {
          const payload = {
            jasa_items: state.serviceIds.size
              ? [{ barber_id: draft.barber_id, service_ids: Array.from(state.serviceIds), tips: state.tips || 0 }]
              : [],
            produk_items: Object.keys(state.produk).map((pid) => ({ produk_id: Number(pid), jumlah: state.produk[pid] })),
            metode_pembayaran: state.metode,
            channel: state.metode === "gateway" ? state.channel : undefined,
            bank_code: state.metode === "gateway" && state.channel === "va" ? state.bankCode : undefined,
          };
          const hasil = await MugenUI.withButtonLoading(btnBuat, () => _buatTransaksiAman("pos", payload));
          state.transaksi = hasil;
          fase = state.metode === "gateway" ? "waiting" : (state.metode === "cash" ? "bayar_cash" : "menunggu_manual");
          gantiFase();
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
      container.appendChild(MugenUI.el("div", { style: "display:flex;gap:8px;margin-top:12px;" }, [btnBuat, btnTutup]));
    }

    function ringkasanDraft() {
      const items = state.serviceIds.size ? [{ serviceIds: Array.from(state.serviceIds), tips: state.tips || 0 }] : [];
      const rg = hitungRingkasanPos(pengaturan, items, state.produk);
      if (!state.serviceIds.size) rg.tips = 0; // tips hanya ikut kalau ada service (sama seperti payload)
      return rg;
    }

    async function batalkanTransaksiDraft(btn) {
      if (!(await MugenUI.confirmModal({ message: "Batalkan transaksi ini?", danger: true }))) return;
      try {
        const hasil = await MugenUI.withButtonLoading(btn,
          () => MugenApi.post(`/api/pos/transaksi/${state.transaksi.id}/batalkan`));
        if (hasil.status === "lunas") {
          MugenUI.toast("Pembayaran ternyata sudah diterima -- transaksi TIDAK dibatalkan.", "error", { force: true });
          state.transaksi = hasil;
          _suntikTransaksiBaru(hasil);
          suntikKeRekap(hasil.rekap_transaksi_ids);
          _selesaikanCheckout(hasil.id);
          onSelesai();
          return;
        }
        _selesaikanCheckout(hasil.id);
        MugenUI.toast("Transaksi dibatalkan.", "success", { force: true });
        state.transaksi = null; state.metode = null; state.channel = null; state.bankCode = null;
        fase = "isi"; gantiFase();
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    }

    function renderMenungguManual() {
      const kartu = kartuQrisManualPos(pengaturan, metodeInstruksi.qris);
      container.appendChild(kepalaPembayaranPos(() => kartu.btnBatal.click()));
      container.appendChild(kartuMetodeRingkasanPos({
        nama: "QRIS (Manual)", ikon: MugenIcons.qris, ringkasan: ringkasanDraft(),
        chip: chipMetodePos("QRIS Manual", null, "QRIS manual: kasir mengonfirmasi sendiri setelah pelanggan membayar."),
      }));
      const errorBox = kartu.errorBox, btnTerima = kartu.btnTerima, btnBatal = kartu.btnBatal;
      kartu.el.appendChild(MugenUI.el("div", { class: "pos-aksi-kolom" }, [btnTerima, btnBatal]));
      container.appendChild(kartu.el);
      btnTerima.addEventListener("click", async () => {
        errorBox.textContent = "";
        try {
          const hasil = await MugenUI.withButtonLoading(btnTerima, () => MugenApi.post(`/api/pos/transaksi/${state.transaksi.id}/verifikasi`));
          _suntikTransaksiBaru(hasil);
          suntikKeRekap(hasil.rekap_transaksi_ids);
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Pembayaran dikonfirmasi.", "success", { force: true });
          onSelesai();
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
      btnBatal.addEventListener("click", () => batalkanTransaksiDraft(btnBatal));
    }

    function renderWaitingGateway() {
      const r = state.transaksi;
      const adaVa = r.channel === "va" || state.channel === "va";
      const kartuGw = kartuGatewayPos(r, adaVa, MugenBrand.get().nama_barbershop, totalHarga());
      const statusLabelEl = kartuGw.statusLabelEl;
      const btnSudahBayar = kartuGw.btnSudahBayar, btnBatalkanTx = kartuGw.btnBatalkan;
      container.appendChild(kepalaPembayaranPos(() => {
        if (btnBatalkanTx.disabled) { MugenUI.toast("Cek status pembayaran dulu sebelum membatalkan.", "warning"); return; }
        btnBatalkanTx.click();
      }));
      container.appendChild(kartuMetodeRingkasanPos({
        nama: "Payment Gateway", ikon: MugenIcons.layers, ringkasan: ringkasanDraft(),
        chip: chipMetodePos(adaVa ? "Virtual Account" : "QRIS", adaVa ? MugenIcons.bank : MugenIcons.qris),
      }));
      container.appendChild(kartuGw.el);
      kartuGw.mulaiHitungMundur();
      kartuGw.sorot();

      function terapkanStatus(status) {
        if (status.status === "PAID") {
          clearInterval(pollTimer);
          _transaksiMenungguPushCb = null;
          _suntikTransaksiBaru(r);
          suntikKeRekap(status.rekap_transaksi_ids);
          _selesaikanCheckout(r.id);
          MugenUI.toast("Pembayaran berhasil.", "success", { force: true });
          onSelesai();
          return true;
        }
        if (["FAILED", "CANCELLED", "EXPIRED"].includes(status.status)) {
          clearInterval(pollTimer);
          _transaksiMenungguPushCb = null;
          _selesaikanCheckout(r.id);
          MugenUI.toast("Pembayaran gagal/dibatalkan.", "error", { force: true });
          fase = "isi"; gantiFase();
          return true;
        }
        return false;
      }

      // PERBAIKAN Tombol "Saya Sudah Bayar" -- lihat komentar lengkap di
      // renderWaitingGateway() non-draft di atas: terapkan langsung kalau
      // webhook Faspay (push "pos_transaksi_lunas") mengonfirmasi lunas
      // SELAGI layar draft ini masih terbuka.
      _transaksiMenungguPushCb = (pos) => {
        if (!document.body.contains(statusLabelEl)) { _transaksiMenungguPushCb = null; return; }
        if (pos && String(pos.id) === String(r.id)) {
          terapkanStatus({ status: "PAID", rekap_transaksi_ids: pos.rekap_transaksi_ids });
        }
      };

      // PERMINTAAN Owner (audit polling POS boros resource -- loop ini
      // SEBELUMNYA jalan tiap 3 detik SELAMANYA tanpa batas percobaan,
      // beda dari polling booking publik/admin yang sudah dibatasi,
      // lihat MAKS_PERCOBAAN_POLL di booking.js/book_public.js): Kasir
      // berdiri menunggu SAAT ITU JUGA (beda dari booking publik yang
      // bisa ditinggal customer 15 menit) -- auto-poll cukup 10 kali
      // (~40 detik) untuk kasus umum (customer langsung scan & bayar),
      // sesudahnya Kasir pakai tombol "Konfirmasi Pembayaran" (sudah ada,
      // endpoint /cek-ulang) secara manual kalau memang belum terdeteksi.
      // PERBAIKAN (konsistensi tombol manual + anti request bertumpuk):
      // isPolling mencegah tick ini tumpang tindih kalau fetch sebelumnya
      // belum selesai. Tombol HANYA ditampilkan setelah cek status TERBARU
      // (bukan asumsi) masih PENDING, tepat di tick ke-11 (sudah habis).
      let percobaanPoll = 0;
      const MAKS_PERCOBAAN_POLL = 10;
      let isPolling = false;
      const pollTimer = setInterval(async () => {
        if (!document.body.contains(statusLabelEl)) { clearInterval(pollTimer); return; }
        if (isPolling) return;
        isPolling = true;
        try {
          const sudahHabis = ++percobaanPoll > MAKS_PERCOBAAN_POLL;
          if (sudahHabis) clearInterval(pollTimer);
          let status;
          try {
            status = await MugenApi.get(`/api/pos/transaksi/${r.id}/status`);
          } catch (e) {
            if (sudahHabis) {
              statusLabelEl.textContent = "Belum terdeteksi otomatis -- tekan \"Cek Status Pembayaran\" di bawah setelah customer selesai bayar.";
              btnSudahBayar.style.display = "";
            }
            return; // hiccup jaringan sesaat -- coba lagi di tick berikutnya (atau sudah berhenti kalau habis)
          }
          if (terapkanStatus(status)) return; // PAID/terminal -- fase sudah pindah, tombol otomatis ikut hilang
          if (sudahHabis) {
            statusLabelEl.textContent = "Belum terdeteksi otomatis -- tekan \"Cek Status Pembayaran\" di bawah setelah customer selesai bayar.";
            btnSudahBayar.style.display = "";
          } else if (status.status === "PENDING") {
            statusLabelEl.textContent = "Pembayaran sedang diproses provider…";
          }
        } finally {
          isPolling = false;
        }
      }, 4000);

      btnSudahBayar.addEventListener("click", async () => {
        if (!document.body.contains(statusLabelEl)) return;
        try {
          const status = await MugenUI.withButtonLoading(btnSudahBayar,
            () => MugenApi.post(`/api/pos/transaksi/${r.id}/cek-ulang`));
          if (!terapkanStatus(status)) {
            statusLabelEl.textContent = "Pembayaran belum terdeteksi -- coba lagi setelah selesai bayar.";
            btnBatalkanTx.disabled = false;
          }
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });

      btnBatalkanTx.addEventListener("click", async () => {
        if (!document.body.contains(statusLabelEl)) return;
        if (!(await MugenUI.confirmModal({ message: "Batalkan transaksi ini? Jika customer sudah membayar, pembayaran mungkin belum terdeteksi. Periksa status pembayaran di gateway sebelum membatalkan atau membuat transaksi baru.", danger: true }))) return;
        try {
          const hasil = await MugenUI.withButtonLoading(btnBatalkanTx,
            () => MugenApi.post(`/api/pos/transaksi/${r.id}/batalkan`));
          clearInterval(pollTimer);
          _transaksiMenungguPushCb = null;
          if (hasil.status === "lunas") {
            MugenUI.toast("Pembayaran ternyata sudah diterima -- transaksi TIDAK dibatalkan.", "error", { force: true });
            state.transaksi = hasil;
            _suntikTransaksiBaru(hasil);
            suntikKeRekap(hasil.rekap_transaksi_ids);
            _selesaikanCheckout(hasil.id);
            onSelesai();
            return;
          }
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Transaksi dibatalkan.", "success", { force: true });
          state.transaksi = null; state.metode = null; state.channel = null; state.bankCode = null;
          fase = "isi"; gantiFase();
        } catch (e) {
          MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
        }
      });
    }

    function renderBayarCash() {
      const r = state.transaksi;
      const kartu = kartuTunaiPos(totalHarga());
      const inputUang = kartu.inputUang, errorBox = kartu.errorBox, btnSelesai = kartu.btnSelesai, btnBatal = kartu.btnBatal;
      container.appendChild(kepalaPembayaranPos(() => btnBatal.click()));
      container.appendChild(kartuMetodeRingkasanPos({ nama: "Tunai", ikon: MugenIcons.wallet, ringkasan: ringkasanDraft() }));
      kartu.el.appendChild(MugenUI.el("div", { class: "pos-aksi-kolom" }, [btnSelesai, btnBatal]));
      container.appendChild(kartu.el);
      // Uang Diterima kosong = uang pas (sama seperti alur Kasir biasa).
      function _diterima() {
        return inputUang.value.trim() === "" ? totalHarga() : MugenUI.parseAngka(inputUang.value);
      }
      function renderKembalian() { kartu.setKembalian(_diterima() - totalHarga()); }
      inputUang.addEventListener("input", renderKembalian);
      renderKembalian();
      btnSelesai.addEventListener("click", async () => {
        errorBox.textContent = "";
        const diterima = _diterima();
        if (diterima < totalHarga()) { errorBox.textContent = "Uang diterima kurang dari total pembayaran."; return; }
        try {
          const hasil = await MugenUI.withButtonLoading(btnSelesai,
            () => MugenApi.post(`/api/pos/transaksi/${r.id}/bayar-cash`, { uang_diterima: diterima }));
          _suntikTransaksiBaru(hasil);
          suntikKeRekap(hasil.rekap_transaksi_ids);
          _selesaikanCheckout(hasil.id);
          MugenUI.toast("Pembayaran Cash diterima.", "success", { force: true });
          onSelesai();
        } catch (e) {
          errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });
      btnBatal.addEventListener("click", () => batalkanTransaksiDraft(btnBatal));
    }

    gantiFase();
  }

  // ================= TAB: TRANSAKSI HARI INI =================
  // Gabungan booking online (sudah terverifikasi/lunas) + transaksi Kasir
  // (lunas) hari ini -- field ringkas saja (nama barber/service/produk,
  // nominal, jam), TANPA komisi/tips (PERMINTAAN Owner).
  async function renderTransaksiHariIniTab(body) {
    const userId = MugenState.getUser().id;
    const tanggalHariIni = MugenUI.isoHariIniWib();

    // Tombol Hapus (PERMINTAAN Owner: baris yang terlanjur salah input di
    // POS bisa langsung dihapus dari sini) -- HANYA untuk baris sumber
    // "pos" (booking online TIDAK dihapus dari sini sama sekali). Spinner
    // di tombolnya sendiri (MugenUI.withButtonLoading(), pola SAMA PERSIS
    // halaman lain), lalu muat ulang PAKSA (fetch fresh -- butuh angka
    // stok/Rekap yang benar-benar baru dari server, TIDAK bisa dihitung
    // sendiri di frontend seperti _suntikTransaksiBaru()).
    function kolomAksi(posId) {
      // REDESAIN (foto referensi): ikon titik tiga (⋮) membuka menu aksi.
      // Baris sumber "pos" -> menu "Hapus"; Booking Online (tanpa posId)
      // TIDAK bisa dihapus dari sini -- menunya hanya penjelasan.
      const btn = MugenUI.el("button", {
        type: "button", class: "pos-aksi-titik", title: "Aksi", "aria-label": "Aksi", html: MugenIcons.moreVertical,
      });
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!posId) {
          MugenUI.bukaMenuAksi(btn, [{ label: "Booking Online tidak dapat dihapus", onClick: () => {} }]);
          return;
        }
        MugenUI.bukaMenuAksi(btn, [{
          label: "Hapus", danger: true,
          onClick: async () => {
            if (!(await MugenUI.confirmModal({ message: "Hapus transaksi POS ini? Stok produk (kalau ada) dikembalikan & Rekap barber terkait dihitung ulang.", danger: true }))) return;
            try {
              await MugenUI.withButtonLoading(btn, () => MugenApi.del(`/api/pos/transaksi/${posId}`));
              MugenUI.toast("Transaksi dihapus.", "success", { force: true });
              await muatUlangPaksa();
            } catch (e2) {
              MugenUI.toast(e2.detail && e2.detail.detail ? e2.detail.detail : e2.message, "error");
            }
          },
        }]);
      });
      return btn;
    }

    function tampilkanData(hasil) {
      body.innerHTML = "";

      // Rincian total per metode pembayaran (PERMINTAAN Owner) --
      // termasuk tips & produk (dihitung dari total mentah tiap
      // transaksi di backend, lihat pos_db.get_transaksi_hari_ini()).
      const rincian = hasil.rincian_metode || {};
      function barisRincian(label, nominal, tebal) {
        return MugenUI.el("div", {
          style: `display:flex;justify-content:space-between;${tebal ? "font-weight:700;" : ""}`,
        }, [MugenUI.el("span", {}, label), MugenUI.el("span", {}, MugenUI.formatRupiah(nominal || 0))]);
      }
      // FITUR Rekonsiliasi Pembayaran Booking (PERMINTAAN Owner): "Total
      // Keseluruhan"/rincian metode di atas SEKARANG berdasarkan tanggal
      // PEMBAYARAN diterima (bukan tanggal layanan, lihat catatan
      // panjang di pos_db.get_transaksi_hari_ini()) -- baris "penyesuaian"
      // di bawah ini (warna merah) menjelaskan SECARA TRANSPARAN kenapa
      // totalnya segitu: "+" = booking yang dibayar HARI INI untuk
      // layanan di tanggal lain (uangnya ikut masuk total hari ini),
      // "-" = booking untuk LAYANAN hari ini yang sudah dibayar di
      // tanggal lain (uangnya TIDAK ikut dihitung di total hari ini,
      // sudah benar -- baris ini murni penjelasan, bukan pengurang
      // ulang).
      const barisPenyesuaian = (hasil.penyesuaian || []).map((p) => MugenUI.el("div", {
        style: "display:flex;justify-content:space-between;color:#dc2626;font-size:12.5px;margin-top:4px;",
      }, [
        MugenUI.el("span", {}, `${p.arah === "tambah" ? "+" : "-"} ${p.label}`),
        MugenUI.el("span", {}, `${p.arah === "tambah" ? "+" : "-"} ${MugenUI.formatRupiah(p.nominal)}`),
      ]));

      // FITUR "Detail Transaksi Hari Ini" (PERMINTAAN Owner): kartu
      // "Rincian Pembayaran Hari Ini" yang DULU tampil permanen di atas
      // halaman sekarang DIHAPUS -- isinya (Payment Gateway/QRIS/Cash/
      // Total/penyesuaian) pindah ke modal ini, DIGABUNG dengan rincian
      // service per-nama (dijumlahkan satu hari, lintas Kasir+Booking
      // Online -- lihat pos_db.get_transaksi_hari_ini()) + Total Tips +
      // Total Produk. Dipicu tombol link "Detail" di bawah tabel Service.
      // FITUR BARU Upload Manual Transaksi Hari Ini -> Rekap (PERMINTAAN
      // Owner): tombol icon-only pojok kanan BAWAH kartu Detail (mirror
      // .modal-close-x yang sudah ada di pojok kanan ATAS, lihat style.css)
      // -- ikon upload selama MASIH ADA transaksi belum diupload (`hasil.
      // ada_belum_diupload`), berubah jadi centang non-aktif begitu semua
      // sudah diupload. `hasil` di sini SAMA referensinya dengan objek yang
      // tersimpan di _cacheTransaksiHariIni.data (lihat tampilkanData()) --
      // memutakhirkan hasil.ada_belum_diupload langsung di sini otomatis
      // ikut tersimpan di cache, modal berikutnya konsisten tanpa fetch ulang.
      async function _ambilRingkasanUpload() {
        try {
          const segar = await MugenApi.get("/api/pos/transaksi-hari-ini");
          if (segar && segar.belum_diupload) return segar.belum_diupload;
        } catch (_) { /* pakai data modal di bawah */ }
        return hasil.belum_diupload || null;
      }

      // Dialog "Konfirmasi Upload Rekap": Promise<bool> (true = lanjut upload).
      function _konfirmasiUploadRekap(ringkasan) {
        return new Promise((resolve) => {
          let selesai = false;
          const akhiri = (nilai) => { if (selesai) return; selesai = true; resolve(nilai); };
          const baris = (ikon, label, nilai) => MugenUI.el("div", { class: "pu-baris" }, [
            MugenUI.el("span", { class: "pu-baris-ikon", html: ikon }),
            MugenUI.el("span", { class: "pu-baris-label" }, label),
            MugenUI.el("span", { class: "pu-baris-nilai" }, String(nilai)),
          ]);
          const btnUpload = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan pu-btn-upload" }, [
            MugenUI.el("span", { class: "pu-btn-ikon", html: MugenIcons.cloudUpload }),
            MugenUI.el("span", {}, "Upload ke Rekap"),
          ]);
          const btnBatal = MugenUI.el("button", { type: "button", class: "br-btn-garis pu-btn-batal" }, "Batal");
          const ringkasanEl = ringkasan ? MugenUI.el("div", { class: "pu-ringkasan" }, [
            baris(MugenIcons.pos, "Transaksi POS", ringkasan.transaksi_pos),
            baris(MugenIcons.kalenderCek, "Booking Terverifikasi", ringkasan.booking_terverifikasi),
            baris(MugenIcons.karyawan, "Barber Terkait", ringkasan.barber_terkait),
            MugenUI.el("div", { class: "pu-garis" }),
            MugenUI.el("div", { class: "pu-total" }, [
              MugenUI.el("span", {}, "Total Transaksi"),
              MugenUI.el("span", {}, MugenUI.formatRupiah(ringkasan.total_nominal)),
            ]),
          ]) : null;
          const modal = MugenUI.infoModal({
            body: MugenUI.el("div", { class: "pu-wrap" }, [
              MugenUI.el("div", { class: "pu-ikon", html: MugenIcons.cloudUpload }),
              MugenUI.el("h3", { class: "pu-judul" }, "Konfirmasi Upload Rekap"),
              MugenUI.el("p", { class: "pu-deskripsi" }, "Seluruh transaksi hari ini yang memenuhi syarat akan diupload ke Rekap dan dibagikan ke akun barber terkait."),
              ringkasanEl,
              MugenUI.el("div", { class: "pu-aksi" }, [btnUpload, btnBatal]),
            ]),
            onClose: () => akhiri(false),
          });
          btnUpload.addEventListener("click", () => { akhiri(true); modal.close(); });
          btnBatal.addEventListener("click", () => modal.close());
        });
      }

      function _tombolUploadRekap() {
        const belumDiupload = !!hasil.ada_belum_diupload;
        const btn = MugenUI.el("button", {
          type: "button", class: "pos-btn-upload", title: belumDiupload ? "Upload transaksi hari ini ke Rekap" : "Semua transaksi hari ini sudah diupload",
        }, [
          MugenUI.el("span", { class: "pos-btn-ikon", html: belumDiupload ? MugenIcons.upload : MugenIcons.checkCircle }),
          MugenUI.el("span", {}, belumDiupload ? "Upload ke Rekap" : "Sudah diupload"),
        ]);
        if (!belumDiupload) btn.disabled = true; // JANGAN pernah kirim disabled:false (lihat catatan atribut boolean el())
        if (belumDiupload) {
          btn.addEventListener("click", async () => {
            // Dialog konfirmasi baru (PERMINTAAN Owner): ringkasan apa yang
            // AKAN diupload (jumlah Transaksi POS, Booking Terverifikasi,
            // Barber Terkait, Total) -- angka diambil segar dari server
            // (hanya baris yang belum diupload), fallback ke data modal.
            const ringkasan = await _ambilRingkasanUpload();
            if (!(await _konfirmasiUploadRekap(ringkasan))) return;
            try {
              const hasilUpload = await MugenUI.withButtonLoading(btn, () => MugenApi.post("/api/pos/transaksi-hari-ini/upload", {}));
              MugenUI.toast("Transaksi berhasil diupload ke Rekap.", "success", { force: true });
              hasil.ada_belum_diupload = false;
              btn.innerHTML = "";
              btn.append(MugenUI.el("span", { class: "pos-btn-ikon", html: MugenIcons.checkCircle }), MugenUI.el("span", {}, "Sudah diupload"));
              btn.title = "Semua transaksi hari ini sudah diupload";
              btn.disabled = true;
              suntikKeRekap(hasilUpload.rekap_transaksi_ids);
            } catch (e) {
              MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
            }
          });
        }
        return MugenUI.el("div", { class: "pos-detail-aksi" }, btn);
      }

      function bukaDetailTransaksi() {
        const rincianService = hasil.rincian_service || [];
        // Rincian Per Barber (data sama persis pos_db.get_transaksi_hari_ini()::rincian_per_barber).
        const rincianPerBarber = hasil.rincian_per_barber || [];
        // REDESAIN kartu Detail (foto referensi): judul + tanggal, bagian
        // Rincian Service / Rincian Per Barber / Metode Pembayaran memakai
        // bilah ungu, baris tiga kolom (nama | jumlah × | nominal).
        const barisItem = (s, menjorok) => MugenUI.el("div", { class: "pos-det-baris" + (menjorok ? " pos-det-baris--masuk" : "") }, [
          MugenUI.el("span", { class: "pos-det-nama" }, s.nama),
          MugenUI.el("span", { class: "pos-det-qty" }, `${s.jumlah} ×`),
          MugenUI.el("span", { class: "pos-det-nilai" }, MugenUI.formatRupiah(s.nominal)),
        ]);
        const kosong = () => MugenUI.el("div", { class: "pos-kosong pos-kosong--kiri" }, "Belum ada service hari ini.");
        const bilah = (ikon, teks) => MugenUI.el("div", { class: "pos-det-bilah" }, [
          MugenUI.el("span", { class: "pos-det-bilah-ikon", html: ikon }), MugenUI.el("span", {}, teks),
        ]);
        const baris2 = (ikon, label, nominal) => MugenUI.el("div", { class: "pos-det-total-baris" }, [
          ...(ikon ? [MugenUI.el("span", { class: "pos-det-total-ikon", html: ikon })] : []),
          MugenUI.el("span", { class: "pos-det-nama" }, label),
          MugenUI.el("span", { class: "pos-det-nilai" }, MugenUI.formatRupiah(nominal || 0)),
        ]);
        MugenUI.infoModal({
          body: [
            MugenUI.el("div", { class: "pos-det-kepala" }, [
              MugenUI.el("span", { class: "pos-kartu-judul-ikon pos-det-kepala-ikon", html: MugenIcons.inputData }),
              MugenUI.el("div", {}, [
                MugenUI.el("div", { class: "pos-det-judul" }, "Detail Transaksi"),
                MugenUI.el("div", { class: "pos-det-tanggal" }, new Date(`${tanggalHariIni}T00:00:00`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })),
              ]),
            ]),
            bilah(MugenIcons.service, "Rincian Service"),
            ...(rincianService.length ? rincianService.map((x) => barisItem(x, false)) : [kosong()]),
            MugenUI.el("div", { class: "pos-det-garis" }),
            bilah(MugenIcons.karyawan, "Rincian Per Barber"),
            ...(rincianPerBarber.length
              ? rincianPerBarber.flatMap((b) => [
                  MugenUI.el("div", {}, MugenUI.el("span", { class: "pos-det-barber-pil" }, b.nama_barber)),
                  ...b.layanan.map((x) => barisItem(x, true)),
                ])
              : [kosong()]),
            MugenUI.el("div", { class: "pos-det-garis" }),
            baris2(MugenIcons.tips, "Total Tips", hasil.total_tips),
            baris2(MugenIcons.produk, "Total Produk", hasil.total_produk),
            MugenUI.el("div", { class: "pos-det-garis" }),
            bilah(MugenIcons.wallet, "Metode Pembayaran"),
            baris2(null, "Payment Gateway", rincian.gateway),
            baris2(null, "QRIS Manual", rincian.qris),
            baris2(null, "Cash", rincian.cash),
            MugenUI.el("div", { class: "pos-det-garis" }),
            MugenUI.el("div", { class: "pos-total-bar" }, [
              MugenUI.el("span", {}, "Total Transaksi"),
              MugenUI.el("span", { class: "pos-total-nilai" }, MugenUI.formatRupiah(hasil.total_keseluruhan || 0)),
            ]),
            ...barisPenyesuaian,
            _tombolUploadRekap(),
          ],
        });
      }

      // Kolom "No" (PERMINTAAN Owner) -- nomor urut tampilan, dihitung ULANG
      // tiap render dari urutan baris SAAT INI (bukan disimpan permanen di
      // cache), supaya tetap benar walau baris baru masuk lewat suntik
      // diam-diam (_suntikTransaksiBaru/suntikBookingLunas) yang menyortir
      // ulang array-nya.
      const produkRows = (hasil.produk || []).map((r, i) => ({ ...r, no: i + 1 }));

      // REDESIGN POS (ikuti gambar referensi, PERMINTAAN Owner): kartu
      // "Service" tersendiri -- header ikon+judul di kiri, dropdown filter
      // barber (SUDAH ADA, murni tampilan client-side) di KANAN baris yang
      // SAMA (sebelumnya baris sendiri di bawah judul). Isi/fungsi tabel
      // di bawahnya TIDAK berubah sama sekali, murni dibungkus kartu.
      body.appendChild(MugenUI.el("h2", { class: "pos-halaman-judul" }, "Transaksi Hari Ini"));
      const serviceCard = MugenUI.el("div", { class: "pos-box pos-tabel-kartu" });
      body.appendChild(serviceCard);

      // FITUR Filter Barber (PERMINTAAN Owner) -- daftar opsi diambil dari
      // barber yang BENAR-BENAR punya transaksi hari ini (bukan semua
      // barber aktif), supaya tidak ada opsi kosong di dropdown. Filter
      // ini MURNI tampilan (client-side, data hari ini sudah lengkap di
      // memori) -- kartu "Detail Transaksi Hari Ini" (lihat bukaDetailTransaksi()
      // di atas) TETAP untuk SELURUH hari (tidak ikut terpotong oleh filter ini).
      const daftarBarberHariIni = [];
      const idBarberSudahAda = new Set();
      for (const r of hasil.service || []) {
        if (r.barber_id == null || idBarberSudahAda.has(r.barber_id)) continue;
        idBarberSudahAda.add(r.barber_id);
        daftarBarberHariIni.push({ id: r.barber_id, nama: r.nama_barber });
      }
      daftarBarberHariIni.sort((a, c) => a.nama.localeCompare(c.nama));

      const selFilterBarber = MugenUI.el("select", {}, [
        MugenUI.el("option", { value: "" }, "Semua Barber"),
        ...daftarBarberHariIni.map((b) => MugenUI.el("option", { value: String(b.id) }, b.nama)),
      ]);
      // BUGFIX (lebar dropdown di baris flex header): `.select-icon-wrap`
      // width:100% (lihat ui.js::selectIcon()) -- sebagai anak langsung
      // baris header flex, width:100% itu jadi flex-basis dan melebar
      // mengisi baris. Dibungkus div lebar tetap (pola sama dashboard_
      // owner.js/kasir di atas) supaya width:100%-nya mengacu ke
      // pembungkus ini, bukan ke lebar baris header.
      const selFilterBarberWrap = MugenUI.el("div", { class: "pos-compact-dropdown", style: "flex:0 0 auto;width:170px;" },
        MugenUI.selectIcon(MugenIcons.karyawan, selFilterBarber));
      serviceCard.appendChild(MugenUI.el("div", { class: "pos-tabel-kepala" }, [
        judulKartuPos(MugenIcons.service, "Service"), selFilterBarberWrap,
      ]));

      const tabelServiceWrap = MugenUI.el("div");
      serviceCard.appendChild(tabelServiceWrap);

      function gambarTabelService() {
        tabelServiceWrap.innerHTML = "";
        const dipilih = selFilterBarber.value;
        const serviceTersaring = dipilih
          ? (hasil.service || []).filter((r) => String(r.barber_id) === dipilih)
          : (hasil.service || []);
        const serviceRows = serviceTersaring.map((r, i) => ({ ...r, no: i + 1 }));
        tabelServiceWrap.classList.add("pos-tabel-wrap");
        tabelServiceWrap.appendChild(MugenUI.buildTable(
          [
            { key: "no", label: "No" },
            { key: "jam", label: "Jam" },
            // PERMINTAAN Owner: nama customer -- HANYA terisi untuk baris
            // sumber="booking" (online maupun Booking Mandiri, lihat catatan
            // pos_db.py::get_transaksi_hari_ini()). Baris sumber="pos" (Kasir
            // walk-in) TIDAK PERNAH punya field ini (form checkout Kasir
            // tidak menanyakan nama customer sama sekali) -- tampil strip.
            { key: "nama_customer", label: "Nama Customer", format: (v) => v || "-" },
            { key: "nama_barber", label: "Barber" },
            { key: "daftar_service", label: "Service" },
            { key: "nominal", label: "Nominal", format: (v) => MugenUI.formatRupiah(v) },
            // FITUR Tampilkan Tips (PERMINTAAN Owner): HANYA terisi untuk
            // baris sumber="pos" -- Booking Online/Mandiri tidak punya
            // konsep tips sama sekali (lihat pos_db.get_transaksi_hari_ini()).
            { key: "tips", label: "Tips", format: (v) => (v ? MugenUI.formatRupiah(v) : "-") },
            {
              key: "sumber", label: "Sumber",
              // FITUR Rekonsiliasi Pembayaran Booking (PERMINTAAN Owner):
              // baris booking yang pembayarannya sudah diterima di
              // tanggal LAIN (dibayar di muka) ikut ditandai di sini,
              // supaya kasir langsung tahu "customer ini sudah bayar"
              // tanpa perlu buka Rincian Pembayaran di atas.
              format: (v, r) => MugenUI.el("span", {
                class: "pos-sumber-pil" + (v === "pos" ? " pos-sumber-pil--kasir" : ""),
                title: r.dibayar_tanggal_lain ? `Dibayar ${r.dibayar_tanggal_lain}` : "",
              }, (v === "pos" ? "Kasir" : "Booking") + (r.dibayar_tanggal_lain ? ` · ${r.dibayar_tanggal_lain}` : "")),
            },
            { key: "pos_id", label: "Aksi", format: (v) => kolomAksi(v) },
          ],
          serviceRows,
          {
            emptyText: dipilih ? "Belum ada transaksi service hari ini untuk barber ini." : "Belum ada transaksi service hari ini.",
            // PERMINTAAN Owner: baris customer yang SUDAH BAYAR (booking
            // dibayar di muka untuk layanan hari ini) font-nya merah,
            // supaya kasir gampang tahu customer mana yang tidak perlu
            // ditagih lagi.
            rowClass: (r) => (r.dibayar_tanggal_lain ? "pos-baris-sudah-bayar" : ""),
          },
        ));
      }
      selFilterBarber.addEventListener("change", gambarTabelService);
      gambarTabelService();

      // REDESIGN POS (ikuti foto referensi): baris footer kartu Service --
      // teks info "Transaksi Booking Online tidak dapat dihapus" (TEKS
      // BARU, murni penjelasan non-fungsional, bukan rename apa pun yang
      // sudah ada) di kiri, tombol "Detail" jadi pill terisi
      // (".pos-detail-pill-btn", BUKAN ".text-link-aksi" lagi -- class lama
      // itu sendiri TIDAK disentuh, baris "Hapus" di kolom Aksi tabel tetap
      // memakainya) di kanan, posisi klik/fungsi Detail TIDAK berubah.
      const btnDetail = MugenUI.el("button", { type: "button", class: "pos-detail-pill-btn" }, [
        MugenUI.el("span", { html: MugenIcons.infoCircle }),
        MugenUI.el("span", {}, "Detail"),
      ]);
      btnDetail.addEventListener("click", bukaDetailTransaksi);
      const infoBookingTidakHapus = MugenUI.el("div", {
        class: "subtitle", style: "display:flex;align-items:center;gap:6px;",
      }, [
        MugenUI.el("span", { style: "display:inline-flex;flex-shrink:0;", html: MugenIcons.infoCircle }),
        "Transaksi Booking Online tidak dapat dihapus",
      ]);
      serviceCard.appendChild(MugenUI.el("div", {
        style: "display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:10px 0 4px;",
      }, [infoBookingTidakHapus, btnDetail]));

      // REDESIGN POS: kartu "Produk" terpisah (ikuti gambar referensi),
      // judul+ikon seperti kartu Service di atas. Isi tabel TIDAK berubah.
      const produkCard = MugenUI.el("div", { class: "pos-box pos-tabel-kartu", style: "margin-top:10px;" });
      produkCard.appendChild(MugenUI.el("div", { class: "pos-tabel-kepala" }, [judulKartuPos(MugenIcons.produk, "Produk")]));
      body.appendChild(produkCard);
      const produkTabelWrap = MugenUI.el("div", { class: "pos-tabel-wrap" });
      produkCard.appendChild(produkTabelWrap);
      produkTabelWrap.appendChild(MugenUI.buildTable(
        [
          { key: "no", label: "No" },
          { key: "jam", label: "Jam" },
          { key: "nama_produk", label: "Produk" },
          { key: "jumlah", label: "Jumlah" },
          { key: "nominal", label: "Nominal", format: (v) => MugenUI.formatRupiah(v) },
          { key: "pos_id", label: "Aksi", format: (v) => kolomAksi(v) },
        ],
        produkRows,
        { emptyText: "Belum ada transaksi produk hari ini." },
      ));
    }

    async function muatUlangPaksa() {
      let hasil;
      try {
        hasil = await MugenApi.get("/api/pos/transaksi-hari-ini");
      } catch (e) {
        body.innerHTML = "";
        body.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
        return;
      }
      _cacheTransaksiHariIni = { userId, tanggal: tanggalHariIni, data: hasil };
      MugenState.tandaiHalamanBersih("pos_transaksi");
      tampilkanData(hasil);
    }

    // PERMINTAAN Owner: tab ini TIDAK PERNAH loading kalau sudah pernah
    // dibuka sesi ini untuk tanggal yang sama -- baris baru masuk lewat
    // _suntikTransaksiBaru() (dipanggil begitu SATU transaksi POS lunas,
    // lihat jalankanWizardKasir()), BUKAN fetch ulang di sini.
    //
    // BUGFIX (dilaporkan Owner: "tidak menyuntik data diam-diam kalau ada
    // user LAIN yang input"): syarat TAMBAHAN di atas supaya tab ini TETAP
    // dianggap "bersih" HANYA kalau tidak ada mutasi yang relevan (termasuk
    // dari SESI/DEVICE LAIN -- tidak bisa dideteksi real-time, tapi paling
    // tidak fetch ulang penuh terjadi begitu Owner/Kasir di device INI
    // sendiri melakukan APA PUN yang lain lalu kembali ke tab ini, bukan
    // menunggu F5 selamanya) -- lihat catatan "pos_transaksi" di api.js.
    //
    // FITUR Notifikasi Push "Transaksi POS Baru" (PERMINTAAN Owner,
    // "kerjakan dengan teliti"): tab ini SELALU jadi target "tampil ulang"
    // live kalau tab ini yang sedang aktif -- diisi DI SINI (bukan di
    // dalam cabang if/muatUlangPaksa di bawah) supaya berlaku utk KEDUA
    // jalur (cache hit MAUPUN fetch fresh), persis seperti pola
    // pages/booking.js::_bookingSuntikBaris. suntikTransaksiLunas() (lihat
    // atas) memanggil ini setelah _suntikTransaksiBaru() menyisipkan baris
    // dari checkout DEVICE LAIN ke cache, supaya DOM yang SEDANG terlihat
    // ikut ter-update SEKETIKA, bukan cuma cache-nya saja (yang baru
    // kelihatan "nanti" begitu tab ini dibuka lagi).
    _transaksiHariIniTampilUlang = () => { if (_cacheTransaksiHariIni) tampilkanData(_cacheTransaksiHariIni.data); };
    _transaksiHariIniMuatUlangPaksa = muatUlangPaksa;
    if (_cacheTransaksiHariIni && _cacheTransaksiHariIni.userId === userId && _cacheTransaksiHariIni.tanggal === tanggalHariIni
        && !MugenState.halamanPerluRefresh("pos_transaksi")) {
      tampilkanData(_cacheTransaksiHariIni.data);
      return;
    }
    body.appendChild(MugenUI.skeleton("table", { cols: 4, rows: 3 }));
    await muatUlangPaksa();
  }

  // BUGFIX (audit lanjutan -- gate overdue saat pergantian tanggal, lihat
  // _cekUlangOverdueKalauPerlu() di atas): pola SAMA PERSIS
  // pages/booking.js -- SATU listener document-level didaftarkan SEKALI
  // untuk sisa umur SPA (bukan tiap render()), menyegarkan pemeriksaan
  // overdue begitu tab ini kembali terlihat, HANYA kalau menu POS yang
  // sedang aktif DAN gate overdue-nya SUDAH lolos sebelumnya (dicek di
  // dalam _cekUlangOverdueKalauPerlu() sendiri).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    _cekUlangOverdueKalauPerlu();
  });

  return { render, suntikBookingLunas, hapusBookingDariPos, suntikTransaksiLunas, suntikDraftBerubah };
})();

window.PagePos = PagePos;
