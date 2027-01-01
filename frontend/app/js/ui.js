// ui.js — helper tampilan yang dipakai berulang di banyak halaman, supaya
// setiap halaman tidak menulis ulang logika format angka/tanggal atau
// notifikasi sendiri-sendiri.

const MugenUI = (() => {
  function formatRupiah(angka) {
    const n = Math.round(Number(angka) || 0);
    return "Rp " + n.toLocaleString("id-ID");
  }

  // PERMINTAAN Owner (kolom Tips di tabel: "jika tidak diisi harus tanda
  // -"): sama seperti nilaiTampilAngka() tapi untuk NILAI YANG SUDAH
  // TERSIMPAN ditampilkan di tabel/daftar (BUKAN di dalam form input) --
  // 0/null/undefined ditampilkan "-", nilai lain tetap format Rupiah
  // normal lewat formatRupiah().
  function formatRupiahAtauStrip(angka) {
    const n = Number(angka);
    return (angka === null || angka === undefined || angka === "" || !n) ? "-" : formatRupiah(n);
  }

  // Lawan dari formatRupiah -- ambil angka mentah dari string apapun
  // (termasuk yang sudah berisi "Rp", titik pemisah ribuan, dll).
  function parseAngka(str) {
    const digit = String(str || "").replace(/[^0-9]/g, "");
    return digit ? parseInt(digit, 10) : 0;
  }

  // PERMINTAAN Owner ("semua form input angka tampil kosong secara
  // default, jangan menampilkan angka 0"): dipakai sebagai `value` saat
  // membuat <input type="number"> -- kalau nilainya 0/null/undefined/NaN,
  // kembalikan string kosong (field tampil KOSONG, placeholder "--" yang
  // mengisi visualnya, lihat style.css input[type=number]::placeholder),
  // BUKAN literal "0". Nilai 0 yang SUNGGUHAN tersimpan (mis. Toleransi
  // Menit memang 0) TETAP tidak ditampilkan sebagai "0" -- SENGAJA,
  // permintaan Owner eksplisit mencakup field Setting juga.
  function nilaiTampilAngka(n) {
    const angka = Number(n);
    return (n === null || n === undefined || n === "" || !angka) ? "" : String(angka);
  }

  // Lawan dari nilaiTampilAngka() -- baca <input type="number"> yang
  // dibuat lewatnya. Mengembalikan `null` (BUKAN 0) kalau field
  // dikosongkan/bukan angka, supaya pemanggil WAJIB menangani kasus itu
  // sendiri (tolak submit dgn pesan error, atau pertahankan nilai lama) --
  // TIDAK PERNAH diam-diam memperlakukan kosong sebagai 0 (PERMINTAAN
  // Owner eksplisit: "pastikan nilai kosong tidak otomatis dianggap
  // sebagai angka 0"). Dipakai di titik SUBMIT/SIMPAN, bukan saat
  // mengetik -- kalkulasi live (mis. preview sebelum simpan) boleh
  // tetap pakai `Number(input.value) || 0` seperti biasa.
  function bacaAngkaWajib(inputEl) {
    const teks = (inputEl.value || "").trim();
    if (teks === "") return null;
    const angka = Number(teks);
    return Number.isFinite(angka) ? angka : null;
  }

  // Sama seperti bacaAngkaWajib() di atas (null kalau kosong, TIDAK PERNAH
  // diam-diam jadi 0), tapi untuk field yang sudah diformat Rupiah lewat
  // attachNumericKeypad(input, {rupiah:true}) -- nilainya string "Rp
  // X.XXX", bukan angka murni, jadi dibaca lewat parseAngka() (lucuti
  // "Rp"/titik pemisah ribuan) alih-alih Number() langsung.
  function bacaRupiahWajib(inputEl) {
    const teks = (inputEl.value || "").trim();
    if (teks === "") return null;
    return parseAngka(teks);
  }

  function formatTanggal(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-");
    return `${d}-${m}-${y}`;
  }

  function namaBulan(bulan) {
    const nama = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
      "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    return nama[bulan] || bulan;
  }

  // "21 Juli 2026" dari tanggal ISO -- dipakai membuat nama file PDF
  // otomatis (Perbaikan Alur Cetak PDF) supaya formatnya konsisten dengan
  // formatTanggal()/namaBulan() yang sudah ada, bukan angka bulan mentah.
  function namaTanggalIndo(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-").map(Number);
    return `${d} ${namaBulan(m)} ${y}`;
  }

  // Bersihkan nama file dari karakter yang tidak didukung banyak sistem
  // operasi (Windows paling ketat: \ / : * ? " < > |) -- dipakai nama file
  // PDF yang dibuat otomatis dari filter aktif (Perbaikan Alur Cetak PDF),
  // supaya unduhan tidak pernah gagal gara-gara filter berisi nama
  // karyawan/kategori bebas apa saja.
  function namaFileAman(nama) {
    return String(nama)
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  // FITUR Email, Verifikasi Email, Lupa Kata Sandi: link dari email
  // (#/verify-email?token=..., #/reset-password?token=...) menaruh query
  // string DI DALAM hash (SPA hash-routed, bukan location.search biasa
  // yang cuma baca query SEBELUM tanda "#") -- helper kecil ini mengambil
  // bagian setelah "?" di dalam location.hash saat ini, dipakai
  // pages/verify_email.js & pages/reset_password.js.
  function ambilQueryHash() {
    const idx = location.hash.indexOf("?");
    return new URLSearchParams(idx === -1 ? "" : location.hash.slice(idx + 1));
  }

  // BUGFIX (audit): banyak halaman dulu memakai
  // `new Date().toISOString().slice(0, 10)` untuk tanggal default -- itu
  // mengonversi ke UTC DULU sebelum dipotong, jadi antara jam 00:00-06:59
  // WIB (dan kapan pun untuk pengguna zona waktu lain yang harinya sudah
  // beda dari UTC) tanggal yang ter-prefill di form adalah KEMARIN, bukan
  // hari ini. Pola yang benar ini sudah pernah dipakai khusus di
  // pages/booking.js (FORMAT_TANGGAL_WIB/isoHariIniWib) setelah insiden
  // serupa -- disatukan di sini supaya halaman lain ikut benar tanpa
  // duplikasi, dan supaya tidak ada lagi tempat baru yang mengulangi pola
  // toISOString() yang sama.
  const _FORMAT_TANGGAL_WIB = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });

  function isoHariIniWib() {
    return _FORMAT_TANGGAL_WIB.format(new Date());
  }

  // Tambah/kurang `jumlah` hari dari tanggal ISO (YYYY-MM-DD) -- murni
  // aritmatika kalender lewat konstruksi Date LOKAL jam 12 siang (aman
  // dari pergeseran tanggal akibat DST/zona waktu apa pun) setelah
  // tanggal awalnya sendiri sudah benar (dari isoHariIniWib()).
  function tambahHariWib(iso, jumlah) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d + jumlah, 12);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }

  // Tanggal 1 di bulan yang sama dengan `iso` (YYYY-MM-DD) -- dipakai
  // filter "Bulan Ini" (mis. pages/absensi.js).
  function awalBulanWib(iso) {
    const [y, m] = iso.split("-").map(Number);
    return `${y}-${String(m).padStart(2, "0")}-01`;
  }

  // BOOKING UI/UX #1: Nomor Transaksi -- [SERVICE_INITIAL][DD][MM][HHMM]
  // [TENANT_INITIAL], SATU-SATUNYA implementasi (dipakai layar Appointment
  // Confirmed di book_public.js DAN menu Booking > List/Calendar di
  // booking.js) supaya keduanya selalu menampilkan angka yang sama persis
  // untuk booking yang sama. Murni tampilan, dihitung dari field yang
  // sudah ada di respons booking (daftar_service/tanggal/jam_mulai) --
  // tidak disimpan di database. Aturan inisial: 1 kata = 1 huruf pertama,
  // 2+ kata = huruf pertama dari 2 kata pertama, abaikan &/-/spasi, huruf
  // kapital -- sama untuk service maupun tenant (tenant SELALU 2 huruf,
  // kata tunggal dipotong 2 huruf pertama, supaya berlaku untuk tenant
  // mana pun, bukan daftar hardcode nama toko).
  function _kataInisial(teks) {
    return String(teks || "").replace(/[&/\-]/g, " ").split(/\s+/).filter(Boolean);
  }
  function inisialService(namaService) {
    const kata = _kataInisial(namaService);
    if (kata.length <= 1) return (kata[0] || "").charAt(0).toUpperCase();
    return kata.slice(0, 2).map((k) => k.charAt(0).toUpperCase()).join("");
  }
  function inisialTenant(namaTenant) {
    const kata = _kataInisial(namaTenant);
    if (kata.length >= 2) return kata.slice(0, 2).map((k) => k.charAt(0).toUpperCase()).join("");
    return (kata[0] || "").slice(0, 2).toUpperCase();
  }
  // Format Baru Nomor Transaksi Booking (permintaan Owner): booking BARU
  // sekarang punya `nomor_transaksi` tersimpan dari server (booking_db.py::
  // _buat_nomor_transaksi_booking(), format [JAM KONFIRMASI][MENIT
  // KONFIRMASI][TANGGAL BOOKING][BULAN BOOKING][JAM BOOKING][INISIAL
  // TENANT], TIDAK LAGI dari nama service) -- SELALU dipakai kalau ada.
  // Fungsi di bawah ini (berbasis nama service, dihitung ulang di klien)
  // SEKARANG HANYA fallback tampilan untuk booking LAMA yang kolom itu
  // NULL (dibuat sebelum perubahan ini) -- SENGAJA TIDAK dihapus/diubah
  // supaya nomor yang sudah pernah ditampilkan ke transaksi lama tidak
  // pernah berubah. Lihat pemanggil (booking.js/book_public.js): SELALU
  // `booking.nomor_transaksi || buatNomorTransaksi(booking, namaTenant)`.
  function buatNomorTransaksi(booking, namaTenant) {
    const daftarService = String(booking.daftar_service || "").split(",")[0].trim();
    const tgl = new Date(booking.tanggal + "T00:00:00");
    const dd = String(tgl.getDate()).padStart(2, "0");
    const mm = String(tgl.getMonth() + 1).padStart(2, "0");
    const [jamStr, menitStr] = String(booking.jam_mulai || "00:00").split(":");
    const hhmm = String(jamStr || "00").padStart(2, "0") + String(menitStr || "00").padStart(2, "0");
    return `${inisialService(daftarService)}${dd}${mm}${hhmm}${inisialTenant(namaTenant)}`;
  }

  // REVISI Tombol Simpan/Edit/Hapus/Input: toast SUKSES/INFO diaktifkan
  // KEMBALI untuk SEMUA tombol (BUKAN cuma aksi besar seperti sebelumnya)
  // -- instruksi lama ("Hilangkan seluruh toast/snackbar sukses. Toast
  // hanya muncul jika terjadi error") DIBALIK atas permintaan eksplisit:
  // beberapa Owner melaporkan tombol Simpan/Edit/Input "tidak memberi
  // pemberitahuan apa pun" -- loading spinner + list ter-refresh TERNYATA
  // tidak cukup terasa sebagai konfirmasi, terutama saat server sempat
  // lambat (lihat bugfix connection pool exhausted). `force` di bawah
  // TIDAK PERNAH menyaring apa pun lagi (parameter dibiarkan ada, TIDAK
  // dihapus, supaya SELURUH pemanggilan `toast(..., {force: true})` yang
  // sudah ada di puluhan file TIDAK PERLU diubah satu per satu -- aman
  // kalau ada yang terlewat, persis pola yang sama dipakai saat toast
  // sukses SEBELUMNYA dimatikan lewat SATU tempat ini). Praktis efeknya:
  // seluruh pemanggilan toast(...,"success"/"info") yang SUDAH ADA di
  // puluhan file (ditulis dengan pesan yang sudah rapi, cuma sebelumnya
  // diam) langsung aktif tanpa perlu disentuh satu per satu.
  // REVISI UI/UX Premium (PERMINTAAN Owner -- "Modern Floating Toast"):
  // ikon + judul singkat otomatis per `type`, TANPA mengubah signature
  // toast(message, type, opts) -- seluruh pemanggilan yang SUDAH ADA di
  // puluhan file (toast("...", "success"/"error"/"info"/"warning")) ikut
  // dapat ikon+judul baru otomatis, tidak ada satu pun yang perlu diubah.
  const _TOAST_VARIAN = {
    success: { title: "Berhasil", icon: "checkCircle" },
    error: { title: "Gagal", icon: "xCircle" },
    warning: { title: "Perhatian", icon: "alertTriangle" },
    info: { title: "Info", icon: "infoCircle" },
  };
  // RESTYLE (PERMINTAAN Owner): kartu putih dengan ubin ikon berwarna, judul,
  // tombol tutup (X), dan BAR PROGRES waktu yang menyusut sampai toast hilang.
  // Bar berhenti saat kursor di atas toast (pesan tidak hilang saat dibaca).
  // Durasi: SEMUA jenis 2,3 dtk (PERMINTAAN Owner). Signature toast(message, type, opts) TIDAK berubah.
  const _TOAST_DURASI = { success: 2300, info: 2300, error: 2300, warning: 2300 }; // PERMINTAAN Owner: semua jenis 2,3 detik
  function toast(message, type = "info", { force = false } = {}) {
    const varian = _TOAST_VARIAN[type] || _TOAST_VARIAN.info;
    const durasi = _TOAST_DURASI[type] || 3000;
    const kurangiGerak = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const btnTutup = el("button", { type: "button", class: "toast-tutup", "aria-label": "Tutup notifikasi", html: MugenIcons.close });
    const bar = el("div", { class: "toast-progres-isi", style: `animation-duration:${durasi}ms;` });
    const toastEl = el("div", { class: "toast " + type, role: type === "error" ? "alert" : "status" }, [
      el("span", { class: "toast-icon", html: MugenIcons[varian.icon] }),
      el("div", { class: "toast-body" }, [
        el("div", { class: "toast-title" }, varian.title),
        el("div", { class: "toast-message" }, message),
      ]),
      btnTutup,
      el("div", { class: "toast-progres" }, [bar]),
    ]);
    _tumpukToast.push(toastEl);
    _aturPosisiTumpukanToast();
    document.body.appendChild(toastEl);

    // REVISI UI/UX Premium: animasi KELUAR sungguhan (sebelumnya .remove()
    // instan) -- .toast-out (style.css) memicu mugen-toast-out (200ms),
    // dilepas dari DOM setelah durasinya selesai + sedikit buffer.
    let sudahTutup = false;
    function tutup() {
      if (sudahTutup) return;
      sudahTutup = true;
      toastEl.classList.add("toast-out");
      setTimeout(() => {
        toastEl.remove();
        _tumpukToast = _tumpukToast.filter((t) => t !== toastEl);
        _aturPosisiTumpukanToast();
      }, 300);
    }
    btnTutup.addEventListener("click", tutup);
    // Toast hilang saat bar progres habis (animationend) -- ikut berhenti
    // otomatis saat di-hover (animation-play-state: paused di CSS). Untuk
    // pengguna "kurangi gerakan" (animasi dimatikan) dipakai timer biasa.
    if (kurangiGerak) setTimeout(tutup, durasi);
    else bar.addEventListener("animationend", tutup);
  }

  // Tumpukan toast (BARU -- sebelumnya tidak pernah dibutuhkan karena
  // hanya toast error yang muncul, jarang lebih dari satu bersamaan):
  // sekarang toast sukses/info AKTIF di semua tombol, jadi beberapa toast
  // bisa tampil hampir bersamaan (mis. dua aksi cepat berurutan) --
  // digeser vertikal berurutan ke bawah supaya tidak saling menimpa.
  let _tumpukToast = [];
  function _aturPosisiTumpukanToast() {
    let atas = 20;
    for (const t of _tumpukToast) {
      // PERMINTAAN Owner (safe area HP): calc() + env(safe-area-inset-top)
      // -- bukan px polos -- supaya toast paling atas tidak ketutup
      // notch/status bar, browser yang menghitung nilai env()-nya sendiri.
      t.style.top = `calc(${atas}px + env(safe-area-inset-top))`;
      atas += t.offsetHeight + 12;
    }
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k === "html") node.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const child of [].concat(children)) {
      if (child == null) continue;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  // PERMINTAAN Owner ("semua dropdown pakai ikon sesuai artinya", lanjutan
  // dari redesain pill tanpa panah di style.css::select): bungkus elemen
  // <select> yang SUDAH ADA (dibuat via el("select", ...) seperti biasa,
  // TIDAK berubah) dengan ikon prefix -- dipanggil SETIAP KALI sebuah
  // select dibuat di seluruh halaman, menggantikan `body.appendChild(sel)`
  // polos dengan `body.appendChild(MugenUI.selectIcon(MugenIcons.xxx, sel))`.
  // `selectEl` TETAP elemen yang sama (referensinya tidak berubah) --
  // kode lain yang baca .value/addEventListener ke variabel select aslinya
  // TIDAK perlu diubah sama sekali, hanya elemen yang di-append ke DOM yang
  // beda (wrapper ini, bukan select itu sendiri). Kalau select-nya punya
  // inline style (mis. "max-width:220px"), style itu TETAP di selectnya
  // sendiri -- wrapper otomatis mengikuti lebar select di dalamnya
  // (display:inline-flex, lihat style.css) jadi tidak perlu dipindah.
  function selectIcon(icon, selectEl) {
    const wrap = el("div", { class: "select-icon-wrap" });
    wrap.appendChild(el("span", { class: "select-icon", html: icon }));
    wrap.appendChild(selectEl);
    return wrap;
  }

  // =====================================================================
  // PIL FILTER (PERMINTAAN Owner): semua filter jadi pil kapsul pipih bergradasi ungu + satu tombol panah (gaya sama dengan
  // filter periode Dashboard Owner). Dua varian:
  //   - pilPeriode(selBulan, selTahun): SATU pil "Januari 2027" menggantikan dua <select> Bulan+Tahun, panel 12 bulan.
  //   - pilSelect(ikon, selectEl): pil untuk <select> biasa (Barber/Status/Jenis/...), panel berisi daftar pilihan.
  // Keduanya MEMBUNGKUS <select> yang SUDAH ADA (referensi select tidak berubah): nilai dibaca/ditulis lewat select itu
  // sendiri dan pilihan user memicu event "change" di select -- kode halaman (value, addEventListener, isi option
  // belakangan, set value lewat kode) TIDAK perlu diubah. Select aslinya tidak dipasang ke DOM.
  // =====================================================================
  const _deskValueSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  const _deskIndexSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "selectedIndex");

  // Kerangka pil: tombol (ikon + teks + panah) dan panel; buka/tutup, klik di luar, Escape. Pendengar dokumen dilepas sendiri
  // begitu pil tidak ada lagi di halaman.
  function _pilKerangka(ikonSvg, { rataKanan = false, labelAria = "Pilih" } = {}) {
    const lbl = el("span", { class: "dof-filter-teks" });
    const btn = el("button", { type: "button", class: "dof-filter-panah", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": labelAria, html: MugenIcons.chevronBawah });
    const tombol = el("div", { class: "dof-filter-tombol" }, [
      el("span", { class: "dof-filter-isi" }, [el("span", { class: "dof-filter-ikon", html: ikonSvg }), lbl]),
      btn,
    ]);
    const panel = el("div", { class: "dof-filter-panel", role: "dialog", "aria-label": labelAria });
    panel.hidden = true;
    const wadah = el("div", { class: "dof-filter" + (rataKanan ? " dof-filter--kanan" : "") }, [tombol, panel]);
    const k = { wadah, lbl, btn, panel, saatBuka: null };
    k.tutup = () => {
      panel.hidden = true;
      wadah.removeAttribute("data-buka");
      btn.setAttribute("aria-expanded", "false");
    };
    k.buka = () => {
      if (btn.disabled) return;
      if (k.saatBuka) k.saatBuka();
      panel.hidden = false;
      wadah.setAttribute("data-buka", "1");
      btn.setAttribute("aria-expanded", "true");
    };
    btn.addEventListener("click", () => { if (panel.hidden) k.buka(); else k.tutup(); });
    function lepas() { document.removeEventListener("click", luar); document.removeEventListener("keydown", esc); }
    // composedPath(): isi panel dibangun ulang saat diklik, jadi ev.target bisa sudah terlepas dari DOM -- cek lewat jalur kejadian.
    function luar(ev) {
      if (!document.body.contains(wadah)) { if (wadah.dataset.dipasang) lepas(); return; }
      wadah.dataset.dipasang = "1";
      if (!ev.composedPath().includes(wadah)) k.tutup();
    }
    function esc(ev) {
      if (!document.body.contains(wadah)) { if (wadah.dataset.dipasang) lepas(); return; }
      wadah.dataset.dipasang = "1";
      if (ev.key === "Escape" && !panel.hidden) { k.tutup(); btn.focus(); }
    }
    document.addEventListener("click", luar);
    document.addEventListener("keydown", esc);
    return k;
  }

  // Inti pil periode (tanpa <select>): state bulan/tahun sendiri. `bulan`/`tahun` boleh "" (= "Semua") hanya bila
  // semuaBulan/semuaTahun true. onPilih(bulan, tahun) dipanggil HANYA saat user memilih periode yang berbeda.
  function pilPeriodeDasar({ bulan, tahun, tahunMin, tahunMaks, semuaBulan = false, semuaTahun = false, rataKanan = false, onPilih }) {
    const k = _pilKerangka(MugenIcons.calendar, { rataKanan, labelAria: "Pilih bulan dan tahun" });
    let tahunPanel = tahun === "" ? new Date().getFullYear() : tahun;
    function labelTeks() {
      const b = bulan === "" ? "Semua Bulan" : namaBulan(bulan);
      const t = tahun === "" ? "Semua Tahun" : String(tahun);
      return `${b} ${t}`;
    }
    function segarkanLabel() { k.lbl.textContent = labelTeks(); }
    function pilih(b, t) {
      k.tutup();
      if (b === bulan && t === tahun) return;
      bulan = b; tahun = t;
      segarkanLabel();
      if (onPilih) onPilih(b, t);
    }
    function render() {
      k.panel.innerHTML = "";
      const btnKiri = el("button", { type: "button", class: "dof-filter-thn-nav", "aria-label": "Tahun sebelumnya", html: MugenIcons.chevronKiri });
      const btnKanan = el("button", { type: "button", class: "dof-filter-thn-nav", "aria-label": "Tahun berikutnya", html: MugenIcons.chevronKanan });
      btnKiri.disabled = tahunPanel <= tahunMin;
      btnKanan.disabled = tahunPanel >= tahunMaks;
      btnKiri.addEventListener("click", () => { tahunPanel -= 1; render(); });
      btnKanan.addEventListener("click", () => { tahunPanel += 1; render(); });
      // Tahun yang dilihat = tahun terpilih -> tampil "Januari 2027"; tahun lain -> hanya tahunnya.
      const teksKepala = tahunPanel === tahun && bulan !== "" ? `${namaBulan(bulan)} ${tahun}` : String(tahunPanel);
      k.panel.appendChild(el("div", { class: "dof-filter-thn" }, [btnKiri, el("span", { class: "dof-filter-thn-teks" }, teksKepala), btnKanan]));
      const grid = el("div", { class: "dof-filter-bulan" });
      for (let m = 1; m <= 12; m++) {
        const aktif = m === bulan && tahunPanel === tahun;
        const b = el("button", { type: "button", class: "dof-filter-bln" + (aktif ? " aktif" : ""), "aria-pressed": aktif ? "true" : "false", "aria-label": `${namaBulan(m)} ${tahunPanel}` }, String(namaBulan(m)).slice(0, 3));
        b.addEventListener("click", () => pilih(m, tahunPanel));
        grid.appendChild(b);
      }
      k.panel.appendChild(grid);
      if (semuaBulan || semuaTahun) {
        const baris = el("div", { class: "dof-filter-semua" });
        if (semuaBulan) {
          const bb = el("button", { type: "button", class: "dof-filter-bln dof-filter-semua-btn" + (bulan === "" ? " aktif" : "") }, "Semua Bulan");
          bb.addEventListener("click", () => pilih("", tahun === "" ? tahunPanel : tahun));
          baris.appendChild(bb);
        }
        if (semuaTahun) {
          const bt = el("button", { type: "button", class: "dof-filter-bln dof-filter-semua-btn" + (tahun === "" ? " aktif" : "") }, "Semua Tahun");
          bt.addEventListener("click", () => pilih(bulan, ""));
          baris.appendChild(bt);
        }
        k.panel.appendChild(baris);
      }
    }
    k.saatBuka = () => { tahunPanel = tahun === "" ? tahunPanel : tahun; render(); };
    segarkanLabel();
    return {
      el: k.wadah,
      get: () => ({ bulan, tahun }),
      set(b, t) { bulan = b; tahun = t; if (t !== "") tahunPanel = t; segarkanLabel(); if (!k.panel.hidden) render(); },
      tutup: k.tutup,
    };
  }

  // Bungkus dua <select> Bulan+Tahun yang sudah ada jadi SATU pil. Bila salah satu select punya <option value=""> ("Semua ..."),
  // pilihan "Semua" muncul di panel. Memilih periode: nilai kedua select diset, lalu SATU event "change" (di select tahun bila tahun
  // berubah, selain itu di select bulan) -- jadi handler halaman yang me-load ulang tidak terpanggil dua kali.
  function pilPeriode(selBulan, selTahun, { rataKanan = false } = {}) {
    const angka = (v) => (v === "" ? "" : Number(v));
    const thn = [...selTahun.options].map((o) => o.value).filter((v) => v !== "").map(Number);
    const semuaBulan = [...selBulan.options].some((o) => o.value === "");
    const semuaTahun = [...selTahun.options].some((o) => o.value === "");
    const sekarang = new Date().getFullYear();
    const inti = pilPeriodeDasar({
      bulan: angka(selBulan.value), tahun: angka(selTahun.value),
      tahunMin: thn.length ? Math.min(...thn) : sekarang - 2, tahunMaks: thn.length ? Math.max(...thn) : sekarang + 1,
      semuaBulan, semuaTahun, rataKanan,
      onPilih(b, t) {
        const bBaru = b === "" ? "" : String(b), tBaru = t === "" ? "" : String(t);
        const bUbah = _deskValueSelect.get.call(selBulan) !== bBaru, tUbah = _deskValueSelect.get.call(selTahun) !== tBaru;
        _deskValueSelect.set.call(selBulan, bBaru);
        _deskValueSelect.set.call(selTahun, tBaru);
        if (bUbah || tUbah) (tUbah ? selTahun : selBulan).dispatchEvent(new Event("change", { bubbles: true }));
      },
    });
    // Kode halaman kadang mengubah select lewat `.value = ...` (tanpa event): ikutkan ke pil.
    const sinkron = () => inti.set(angka(_deskValueSelect.get.call(selBulan)), angka(_deskValueSelect.get.call(selTahun)));
    for (const sel of [selBulan, selTahun]) {
      Object.defineProperty(sel, "value", { configurable: true, get() { return _deskValueSelect.get.call(this); }, set(v) { _deskValueSelect.set.call(this, v); sinkron(); } });
    }
    return inti.el;
  }

  // Bungkus <select> biasa jadi pil dengan panel daftar pilihan.
  function pilSelect(ikon, selectEl, { rataKanan = false } = {}) {
    const k = _pilKerangka(ikon, { rataKanan, labelAria: "Pilih" });
    k.panel.classList.add("dof-filter-panel--daftar");
    function segarkanLabel() {
      const o = selectEl.options[_deskIndexSelect.get.call(selectEl)];
      k.lbl.textContent = o ? o.text : "";
      k.btn.disabled = selectEl.disabled;
      k.wadah.classList.toggle("dof-filter--mati", selectEl.disabled);
    }
    function render() {
      k.panel.innerHTML = "";
      const terpilih = _deskIndexSelect.get.call(selectEl);
      [...selectEl.options].forEach((o, i) => {
        const b = el("button", { type: "button", class: "dof-filter-bln dof-filter-opsi" + (i === terpilih ? " aktif" : ""), "aria-pressed": i === terpilih ? "true" : "false" }, o.text);
        b.disabled = o.disabled;
        b.addEventListener("click", () => {
          k.tutup();
          if (i === _deskIndexSelect.get.call(selectEl)) return;
          _deskIndexSelect.set.call(selectEl, i);
          segarkanLabel();
          selectEl.dispatchEvent(new Event("change", { bubbles: true }));
        });
        k.panel.appendChild(b);
      });
    }
    k.saatBuka = render;
    Object.defineProperty(selectEl, "value", { configurable: true, get() { return _deskValueSelect.get.call(this); }, set(v) { _deskValueSelect.set.call(this, v); segarkanLabel(); } });
    Object.defineProperty(selectEl, "selectedIndex", { configurable: true, get() { return _deskIndexSelect.get.call(this); }, set(v) { _deskIndexSelect.set.call(this, v); segarkanLabel(); } });
    // Isi option / atribut disabled sering diubah belakangan oleh kode halaman (daftar barber dimuat async).
    new MutationObserver(() => { segarkanLabel(); if (!k.panel.hidden) render(); }).observe(selectEl, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    segarkanLabel();
    return k.wadah;
  }

  // Kolom "Service" (daftar "Nama xN" dipisah ", ") -- kalau lebih dari
  // satu jenis service, tampilkan tiap jenis di baris/div terpisah (bukan
  // digabung koma dalam satu baris) supaya konsisten dengan tampilan PDF
  // (lihat laporan_pdf.py _sel_service()). Tinggi baris tabel otomatis
  // menyesuaikan sendiri (elemen block <div> normal, TANPA CSS khusus) --
  // TIDAK mengubah data `raw` sama sekali, murni cara menampilkannya.
  // Dipakai di seluruh tampilan Rekap yang punya kolom Service (Rekap
  // Transaksi, Dashboard Barber, dst).
  function serviceCell(raw) {
    if (!raw) return "-";
    const bagian = raw.split(", ").map((b) => b.trim()).filter(Boolean);
    if (bagian.length === 0) return "-";
    const diformat = bagian.map((b) => {
      const idx = b.lastIndexOf(" x");
      return idx > -1 && /^\d+$/.test(b.slice(idx + 2)) ? `${b.slice(0, idx)} ×${b.slice(idx + 2)}` : b;
    });
    if (diformat.length === 1) return diformat[0];
    const wrap = el("div");
    for (const teks of diformat) wrap.appendChild(el("div", {}, teks));
    return wrap;
  }

  // Kolom "Keterangan"/"Ket." (daftar info dipisah "; ", pola yang sama
  // dipakai database.py/reimburse_db.py/kasbon_db.py/data_non_barber_db.py
  // saat membangun field `keterangan`) -- kalau lebih dari satu informasi
  // (Catatan/Kasbon/Reimburse/Libur, dst), tampilkan tiap info di baris/div
  // terpisah (bukan digabung titik-koma dalam satu baris), prinsip sama
  // persis serviceCell() di atas. TIDAK mengubah data `raw` sama sekali,
  // murni cara menampilkannya -- dipakai di seluruh tampilan Rekap yang
  // punya kolom Keterangan (Rekap Transaksi, dst).
  function keteranganCell(raw) {
    if (!raw) return "-";
    const bagian = raw.split("; ").map((b) => b.trim()).filter(Boolean);
    if (bagian.length === 0) return "-";
    if (bagian.length === 1) return bagian[0];
    const wrap = el("div");
    for (const teks of bagian) wrap.appendChild(el("div", {}, teks));
    return wrap;
  }

  // Bangun <table class="data-table"> dari daftar kolom + baris data.
  // columns: [{ key, label, format?: fn }]
  // `rowClass(row) => string`: opsional, dipakai KOREKSI Owner (Kuota
  // Libur/Cuti&Izin habis) untuk menstabilo SATU baris penuh merah --
  // lihat pages/absensi.js (tabel ringkasan kuota Owner). Default
  // undefined (tidak ada perubahan) supaya SELURUH pemanggil buildTable()
  // yang sudah ada tidak terpengaruh sama sekali.
  function buildTable(columns, rows, { emptyText = "Belum ada data.", rowClass, onRowClick } = {}) {
    const wrap = el("div", { class: "table-wrap" });
    const table = el("table", { class: "data-table" });
    const thead = el("thead", {}, el("tr", {}, columns.map((c) => el("th", {}, c.label))));
    const tbody = el("tbody");
    if (!rows || rows.length === 0) {
      tbody.appendChild(el("tr", {}, el("td", { colspan: String(columns.length) }, emptyText)));
    } else {
      for (const row of rows) {
        const kelas = rowClass ? rowClass(row) : "";
        const tr = el("tr", kelas ? { class: kelas } : {});
        for (const c of columns) {
          const raw = row[c.key];
          const val = c.format ? c.format(raw, row) : (raw ?? "-");
          if (val instanceof Node) tr.appendChild(el("td", {}, val));
          else tr.appendChild(el("td", {}, String(val)));
        }
        // FITUR Unread Row Highlight (List Booking, lihat pages/booking.js)
        // -- `onRowClick` opsional, dipanggil dengan (row, elemen <tr> itu
        // sendiri, event) tiap kali baris ini diklik di mana pun (termasuk
        // tombol aksi di dalamnya, event bubbling biasa -- pemanggil yang
        // menentukan apakah itu relevan atau tidak per baris).
        if (onRowClick) tr.addEventListener("click", (e) => onRowClick(row, tr, e));
        tbody.appendChild(tr);
      }
    }
    table.appendChild(thead);
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  // ======================= REVISI UI/UX Premium =======================
  // Fondasi motion terpusat: skeleton loading, refreshInto() (crossfade
  // tanpa "flash" kosong saat rebuild tabel/kartu -- menggantikan pola
  // container.innerHTML="Memuat...";...;container.innerHTML="" yang
  // dipakai puluhan halaman), withButtonLoading() (spinner inline di
  // tombol, TANPA overlay layar penuh -- pengganti withLoading() untuk
  // aksi CRUD/filter harian, lihat catatan withLoading() di bawah), tabs()
  // (SATU implementasi tabs dipakai ulang, menggantikan 3 versi manual di
  // booking.js/rekap.js/pengaturan.js), emptyState()/errorState() (satu
  // pola tampilan, bukan string ad hoc per halaman). ======================

  // PERMINTAAN Owner ("ubah loading yang persentase menjadi spinner"):
  // SEBELUMNYA ring bersegmen + angka persentase estimasi -- SEKARANG
  // spinner bundar berputar polos (busur ungu di atas lingkaran tipis),
  // tanpa angka. Nama fungsi & bentuk objek yang dikembalikan
  // ({el, aturUkuran, selesaikan}) SENGAJA DIPERTAHANKAN supaya seluruh
  // pemanggil (skeleton() di bawah, router.js, booking.js, rekap.js,
  // dashboard_*.js, live_chat*.js dst) TIDAK perlu diubah. Parameter
  // `cap`/`durasiEstimasi` lama diterima tapi diabaikan (tidak ada lagi
  // persentase). Dipakai POLOS (skeleton(), terbuang saat container
  // ditimpa data asli) MAUPUN dikontrol manual (Booking List/Rekap Daftar
  // Transaksi: spinner pindah ke samping lewat pindahkanLoadingKeSamping()
  // lalu selesaikan() melepasnya begitu data bertahap lengkap).
  function loadingRing(ukuran = 72, { hitam = false } = {}) {
    // PERMINTAAN Owner: loading SELURUH aplikasi = TIGA BOLA yang bergantian
    // naik-turun & membesar-mengecil (sebelumnya khusus Web Booking; spinner
    // di dalam TOMBOL tetap spinner, lihat withButtonLoading()). `hitam`
    // memaksa bola hitam pekat (Web Booking, latar putih); tanpa itu bola
    // mengikuti warna teks tema (gelap di mode terang, terang di mode gelap).
    const wrap = el("div", {
      class: "mugen-loading-ring mugen-loading-ring--titik" + (hitam ? " mugen-loading-ring--hitam" : ""),
      role: "status", "aria-label": "Memuat",
    });
    wrap.innerHTML = '<span class="mugen-titik"></span><span class="mugen-titik"></span><span class="mugen-titik"></span>';
    function aturUkuran(u) {
      // lebar kelompok = u, diameter bola ~ u/5, tinggi sedikit lebih besar agar ada ruang lompat
      wrap.style.width = `${u}px`;
      wrap.style.height = `${Math.round(u * 0.5)}px`;
      wrap.style.setProperty("--d", `${Math.max(6, Math.round(u * 0.2))}px`);
    }
    aturUkuran(ukuran);
    return {
      el: wrap,
      aturUkuran,
      // Dipanggil begitu data SUNGGUHAN siap -- `onSelesai` dipanggil
      // sesaat kemudian (spinner sempat memudar dulu, bukan hilang kasar).
      selesaikan(onSelesai) {
        wrap.classList.add("mugen-loading-ring--selesai");
        if (onSelesai) setTimeout(onSelesai, 160);
      },
    };
  }

  // FLIP sederhana (teknik SAMA seperti morphDariTombol() di bawah): ring
  // loading yang SEDANG tampil besar di tengah konten dipindah+diperkecil
  // ke posisi BARU (mis. sebelah kolom pencarian) dengan transisi geser
  // yang mulus, BUKAN loncat tiba-tiba. PERMINTAAN Owner (Booking List/
  // Rekap Daftar Transaksi): dipanggil begitu data bertahap PERTAMA
  // muncul (lihat pages/booking.js & pages/rekap.js) -- ring TIDAK
  // dilepas, tetap instance yang SAMA, cuma pindah induk+ukuran.
  function pindahkanLoadingKeSamping(ring, tujuanParent, ukuranBaru) {
    const kurangiGerak = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rectAwal = ring.el.getBoundingClientRect();
    const ukuranAwal = rectAwal.width || ukuranBaru;
    tujuanParent.appendChild(ring.el);
    ring.aturUkuran(ukuranBaru);
    if (kurangiGerak || !ukuranAwal) return;
    const rectAkhir = ring.el.getBoundingClientRect();
    const dx = (rectAwal.left + rectAwal.width / 2) - (rectAkhir.left + rectAkhir.width / 2);
    const dy = (rectAwal.top + rectAwal.height / 2) - (rectAkhir.top + rectAkhir.height / 2);
    const skala = ukuranAwal / ukuranBaru;
    ring.el.style.transition = "none";
    ring.el.style.transform = `translate(${dx}px, ${dy}px) scale(${skala})`;
    void ring.el.offsetWidth; // paksa reflow -- state AWAL harus ter-apply dulu sebelum transisi di bawah
    requestAnimationFrame(() => {
      ring.el.style.transition = "transform 320ms var(--ease-standard)";
      ring.el.style.transform = "translate(0px, 0px) scale(1)";
    });
    ring.el.addEventListener("transitionend", function bersihkan() {
      ring.el.style.transition = "";
      ring.el.style.transform = "";
    }, { once: true });
  }

  // Placeholder sebelum data asli datang. SEMULA shimmer bar abu-abu
  // (meniru bentuk data asli), lalu diganti spinner bundar polos per
  // laporan Owner sebelumnya ("loading seperti ini saya tidak suka") --
  // SEKARANG diganti lagi jadi loadingRing() (spinner berputar, lihat
  // komentar di atas). Nama fungsi/parameter (`kind`: "table"
  // {cols,rows=4}, "card" {lines=3}, "line" {width}) DIPERTAHANKAN supaya
  // ~90 titik panggilan di seluruh halaman (refreshInto's skeleton:, tab
  // switch, load awal) tidak perlu diubah satu-satu -- cukup isinya diganti
  // jadi ring terpusat, otomatis berlaku di semua jenis loading itu
  // sekaligus. `rows`/`lines` dipakai untuk perkiraan tinggi saja (supaya
  // tidak ada lonjakan layout terlalu jauh saat data asli masuk). Ring di
  // sini TIDAK pernah mencapai 100% betulan (selesaikan() tidak pernah
  // dipanggil) -- begitu data asli datang, pemanggil menimpa container ini
  // seluruhnya (sama seperti skeleton lama), ring ikut terbuang apa
  // adanya, BUKAN cacat -- cap di bawah 100% memang disengaja supaya
  // tidak pernah "berbohong" seolah hampir selesai.
  function skeleton(kind, opts = {}) {
    const spinner = (ukuran) => loadingRing(ukuran).el;
    // PERMINTAAN Owner: loading TANPA KARTU/tabel -- cukup tiga bola di tengah
    // area (tinggi minimum diperkirakan dari rows/lines supaya layout tidak
    // melonjak saat data asli masuk). Bentuk `kind` dipertahankan untuk
    // ~90 pemanggil, hasilnya sama-sama bola polos.
    if (kind === "table") {
      const { rows = 4 } = opts;
      return el("div", { class: "content-spinner-wrap", style: `min-height:${Math.max(rows, 2) * 38}px;` }, spinner(64));
    }
    if (kind === "card") {
      const { lines = 3 } = opts;
      return el("div", { class: "content-spinner-wrap", style: `min-height:${Math.max(lines, 1) * 22 + 20}px;` }, spinner(64));
    }
    return el("div", { class: "content-spinner-wrap content-spinner-wrap-inline" }, spinner(28));
  }

  // Ganti isi `container` dengan hasil `asyncRenderFn()` (harus resolve ke
  // satu Node) lewat crossfade halus, TANPA jeda kosong/"flash" -- dipakai
  // MENGGANTIKAN pola container.innerHTML="Memuat...";...container.innerHTML=""
  // yang sebelumnya tersebar di puluhan halaman (filter berubah, refresh
  // setelah CRUD, dst). Pemuatan PERTAMA kali (container masih kosong)
  // menampilkan skeleton() (kalau `skeleton` diisi) SELAMA menunggu, bukan
  // fade seluruh container yang belum ada isinya. Pemuatan BERIKUTNYA
  // (container sudah ada isi lama) memudarkan isi lama sebentar sebelum
  // ditukar -- fade-out ini berjalan BERSAMAAN dengan fetch data (bukan
  // menunggunya), jadi tidak menambah jeda kalau fetch-nya sendiri sudah
  // lebih lama dari durasi fade.
  //
  // `senyap: true` (opt-in, default TIDAK berubah): untuk refresh SETELAH aksi
  // user (check in/out, setujui koreksi, dst) -- kalau container sudah ada isi,
  // isi lama TETAP tampil apa adanya (tanpa fade-out, tanpa skeleton) sampai
  // data baru tiba, lalu ditukar langsung tanpa fade-in, jadi daftar tidak
  // berkedip. Pemuatan PERTAMA (container kosong) tetap pakai skeleton.
  async function refreshInto(container, asyncRenderFn, { skeleton: bentukSkeleton, senyap = false } = {}) {
    const sudahAdaIsi = container.children.length > 0;
    const diamDiam = senyap && sudahAdaIsi;
    if (diamDiam) {
      // isi lama dibiarkan
    } else if (sudahAdaIsi) {
      container.classList.add("mugen-refresh-fade-out");
    } else if (bentukSkeleton) {
      container.appendChild(skeleton(bentukSkeleton.kind || "table", bentukSkeleton));
    }
    const hasil = await asyncRenderFn();
    container.innerHTML = "";
    container.appendChild(hasil);
    container.classList.remove("mugen-refresh-fade-out");
    if (!diamDiam) {
      container.classList.add("mugen-refresh-fade-in");
      setTimeout(() => container.classList.remove("mugen-refresh-fade-in"), 220);
    }
    return hasil;
  }

  // Bungkus SATU tombol aksi (submit/simpan/hapus/bayar) dengan spinner
  // inline KECIL di dalam tombol itu sendiri -- BUKAN overlay layar penuh
  // (bandingkan withLoading() di bawah, yang SEKARANG khusus proses yang
  // sungguh memblokir SELURUH aplikasi: boot, login, sign out, migrasi/
  // restore/backup besar). Tombol dinonaktifkan selama proses, label asli
  // dikembalikan apa adanya setelah selesai (sukses maupun gagal) --
  // TIDAK ada jeda buatan sama sekali, secepat respons server yang
  // sungguhan (REVISI UI/UX Premium: "Contextual Loading").
  async function withButtonLoading(button, asyncFn) {
    // BUGFIX: restore SEBELUMNYA pakai button.textContent -- tombol yang
    // punya ikon (mis. "Pulihkan Checkout", lihat MugenIcons.refreshCcw di
    // pages/pos.js) kehilangan ikonnya setelah loading selesai (textContent
    // menimpa SELURUH children jadi satu text node polos). Disimpan/
    // dipulihkan lewat innerHTML sekarang supaya ikon ikut utuh kembali.
    const htmlAsli = button.innerHTML;
    const labelAsli = button.textContent;
    const disabledAsli = button.disabled;
    button.disabled = true;
    button.innerHTML = "";
    button.appendChild(el("span", { class: "btn-inline-spinner" }));
    button.appendChild(document.createTextNode(labelAsli));
    try {
      return await asyncFn();
    } finally {
      button.disabled = disabledAsli;
      button.innerHTML = htmlAsli;
    }
  }

  // Tabs dengan indikator aktif yang bergeser halus -- SATU implementasi
  // dipakai ulang (menggantikan tabBar/renderTabs manual yang sebelumnya
  // diduplikasi di booking.js/rekap.js/pengaturan.js). `items`:
  // [{key, label}]. Caller SENDIRI yang merender body tab lewat
  // `onChange(key)` (isi body tiap tab beda-beda per halaman, tidak bisa
  // digeneralisasi di sini) -- helper ini murni tab bar + indikatornya.
  // Caller WAJIB memanggil `moveIndicator()` lewat requestAnimationFrame
  // SETELAH `bar` di-attach ke DOM (offsetWidth/offsetLeft baru benar
  // setelah elemen benar-benar terpasang).
  // RESTYLE tab (PERMINTAAN Owner, SEMUA tab menu): kartu berisi tab berbentuk
  // pil + ikon, bisa digeser horizontal, tombol ">>" untuk menggeser lewat
  // klik, dan bilah progres posisi geser. API (bar/setActive/moveIndicator/
  // active) TIDAK berubah. Ikon otomatis dari label teks (IKON_TAB_LABEL);
  // label berupa node DOM (mis. POS/Absensi yang sudah berikon) dipakai apa adanya.
  const IKON_TAB_LABEL = {
    "Booking List": "daftar", "Booking Mandiri": "kalenderCek", "Calendar": "calendar", "Operating Hours": "clock",
    "Barber Holiday": "gunting", "Closed Slot": "larang", "Booking Settings": "setting", "Website Content": "jendela",
    "Hari Ini": "calendar", "Akan Datang": "clock", "Semua Booking": "daftar",
    "Daftar Produk": "daftar", "Riwayat Mutasi": "layers",
    "Dashboard": "dashboard", "Daftar Absensi": "daftar", "Sisa Limit & Kuota": "statusCheck", "Pengajuan Koreksi": "pensil",
    "Log Audit": "dokumen", "Pengaturan": "setting", "Kuota Cuti & Libur": "calendar",
    "Transaksi": "rekap", "Bulanan": "calendar", "Pengeluaran": "pengeluaran",
    "Branding": "tag", "Komisi": "komisi", "Bonus Service": "service", "Uang Harian": "uangHarian", "Karyawan": "karyawan",
    "Layanan": "service", "User & Hak Akses": "user", "Backup": "layers", "Tampilan & Profil": "setting",
    "Checklist Hari Ini": "statusCheck", "Kelola Pekerjaan": "daftar", "Riwayat Pekerjaan": "clock",
    "Riwayat Langganan Tenant": "daftar", "Settlement Faspay": "kartuBayar",
    "Daftar Kasbon": "daftar", "Notifikasi Booking": "whatsapp", "Reminder Absensi": "clock",
  };

  function tabs(items, { initial, onChange } = {}) {
    let active = initial || (items[0] && items[0].key);
    const bar = el("div", { class: "mugen-tabs mugen-tabs--pil" });
    const scroll = el("div", { class: "mt-scroll" });
    const indicator = el("div", { class: "mugen-tabs-indicator" }); // dipertahankan (API lama), disembunyikan CSS
    const tombol = {};
    for (const item of items) {
      const kids = [];
      const kunciIkon = typeof item.label === "string" ? IKON_TAB_LABEL[item.label] : null;
      if (kunciIkon && MugenIcons[kunciIkon]) kids.push(el("span", { class: "mt-ikon", html: MugenIcons[kunciIkon] }));
      kids.push(item.label);
      const btn = el("button", { type: "button", class: "mt-tab" + (item.key === active ? " active" : "") }, kids);
      btn.addEventListener("click", () => setActive(item.key));
      tombol[item.key] = btn;
      scroll.appendChild(btn);
    }
    const btnNext = el("button", { type: "button", class: "mt-next", "aria-label": "Geser tab", html: MugenIcons.chevronGanda });
    const fill = el("div", { class: "mt-progres-isi" });
    bar.appendChild(el("div", { class: "mt-baris" }, [scroll, btnNext]));
    bar.appendChild(el("div", { class: "mt-progres" }, fill));
    bar.appendChild(indicator);
    function perbarui() {
      const lebar = scroll.clientWidth, total = scroll.scrollWidth;
      const maks = total - lebar;
      const bisa = maks > 2;
      bar.classList.toggle("mt-bisa-gulir", bisa);
      if (!bisa) { fill.style.width = "100%"; fill.style.left = "0"; return; }
      const persen = Math.max((lebar / total) * 100, 12);
      fill.style.width = persen + "%";
      fill.style.left = (scroll.scrollLeft / maks) * (100 - persen) + "%";
      btnNext.classList.toggle("mt-balik", scroll.scrollLeft >= maks - 2);
    }
    btnNext.addEventListener("click", () => {
      const akhir = btnNext.classList.contains("mt-balik");
      scroll.scrollBy({ left: (akhir ? -1 : 1) * scroll.clientWidth * 0.7, behavior: "smooth" });
    });
    scroll.addEventListener("scroll", perbarui, { passive: true });
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(perbarui).observe(scroll);
    function moveIndicator() {
      perbarui();
      const btn = tombol[active];
      if (btn && scroll.scrollWidth > scroll.clientWidth) {
        const kiri = btn.offsetLeft - 8, kanan = btn.offsetLeft + btn.offsetWidth + 8;
        if (kiri < scroll.scrollLeft) scroll.scrollLeft = kiri;
        else if (kanan > scroll.scrollLeft + scroll.clientWidth) scroll.scrollLeft = kanan - scroll.clientWidth;
      }
    }
    function setActive(key) {
      if (key === active || !tombol[key]) return;
      tombol[active].classList.remove("active");
      active = key;
      tombol[active].classList.add("active");
      moveIndicator();
      if (onChange) onChange(active);
    }
    return { bar, setActive, moveIndicator, get active() { return active; } };
  }

  // Satu pola tampilan untuk state kosong/error -- menggantikan string ad
  // hoc ("Belum ada data.", pesan error berbeda-beda) per halaman, supaya
  // SEMUA state kosong/error terlihat & beranimasi sama persis.
  // PERMINTAAN Owner ("desain kurang ikon/ilustrasi"): ikon kotak kosong
  // di atas teks -- supaya "belum ada data" terasa seperti memang belum
  // ada apa-apa, bukan seperti tampilan rusak/error. errorState() di
  // bawah SENGAJA TIDAK ikut diberi ikon (beda sinyal -- teks merahnya
  // sendiri sudah cukup jadi penanda, menambah ikon di situ berisiko
  // terbaca sebagai "data kosong" alih-alih "terjadi masalah").
  function emptyState(text) {
    return el("div", { class: "mugen-state mugen-state-empty" }, [
      el("div", { class: "mugen-state-icon", html: MugenIcons.emptyBox }),
      el("div", {}, text),
    ]);
  }
  function errorState(text) {
    return el("div", { class: "mugen-state mugen-state-error" }, text);
  }

  // PERMINTAAN Owner ("judul menu seharusnya ada ikonnya juga" -- setelah
  // menu dipilih di sidebar): satu pola terpusat untuk <h1> judul halaman
  // dengan ikon chip di depan, menggantikan `MugenUI.el("h1", {}, "Label")`
  // polos yang dipakai tiap halaman sebelumnya. `icon` SENGAJA disamakan
  // persis dengan entri menu terkait di nav.js::MENU (child modul
  // Karyawan/Keuangan pakai ikon GRUP-nya, bukan ikon sendiri -- sama
  // seperti menu sidebar-nya sendiri TIDAK punya ikon per-child). `icon`
  // opsional -- dipanggil tanpa icon (mis. halaman yang bukan menu
  // sidebar) hasilnya identik h1 polos seperti sebelumnya.
  // REVISI ("warna ikon buat satu warna saja, jgn warna-warni"): parameter
  // `warna` DIHAPUS -- chip SELALU "icon-chip--accent" (lihat style.css),
  // tidak lagi bisa dipilih per halaman.
  function pageTitle(text, icon) {
    const children = [];
    if (icon) children.push(el("span", { class: "page-title-icon icon-chip--accent", html: icon }));
    children.push(el("span", {}, text));
    return el("h1", {}, children);
  }

  // REVISI UI/UX Premium (PERMINTAAN Owner -- "Animasi Morphing Form"):
  // shared-element transition sederhana (teknik FLIP -- First/Last/Invert/
  // Play) -- box "tumbuh" dari kotak tombol pemicunya menuju posisi/
  // ukuran akhirnya yang SUDAH ADA (CSS box TIDAK disentuh -- morph murni
  // animasi MENUJU posisi itu, bukan mengubahnya). Primitif INI (dipakai
  // ULANG oleh _pasangMorphModal() di bawah untuk confirmModal()/
  // infoModal(), dan langsung dipanggil pages/pos.js untuk modal Produk
  // POS yang box/overlay-nya PERSISTEN -- dibuat SEKALI, dibuka/ditutup
  // berkala lewat toggle class, BUKAN instance baru tiap kali) -- `buka()`
  // & `tutup()` keduanya mengukur ULANG posisi tombol tiap dipanggil
  // (jaga-jaga halaman sempat di-resize/scroll di antara buka/tutup).
  // Fallback diam-diam (return null) kalau tombol pemicu tidak ada/bukan
  // elemen klik yang wajar/prefers-reduced-motion aktif -- pemanggil
  // lanjut pakai animasi fade+scale yang SUDAH ADA sebagai fallback,
  // tidak ada mode gagal/rusak.
  function morphDariTombol(box, asalEl, { durasiMasuk = 300, durasiKeluar = 250 } = {}) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
    if (!asalEl || !asalEl.isConnected) return null;
    // Hanya morph dari elemen yang WAJAR jadi tombol pemicu (button/link/
    // role=button) -- kalau activeElement kebetulan <body> atau input lain
    // yang tidak sengaja fokus, jangan dipaksakan (rect-nya bisa besar/aneh).
    if (!["BUTTON", "A"].includes(asalEl.tagName) && asalEl.getAttribute("role") !== "button") return null;

    function hitungState() {
      const asalRect = asalEl.getBoundingClientRect();
      if (!asalRect.width || !asalRect.height) return null;
      // BUGFIX (ketemu lewat Playwright mid-transition sampling, modal
      // Produk POS): pemanggil (pos.js::bukaModalProduk()) menambah class
      // "open" (yang punya CSS transform+transition SENDIRI, mis. scale
      // (0.97)->scale(1)) tepat SEBELUM memanggil buka() -- kalau rect box
      // diukur apa adanya di sini, yang terbaca BUKAN posisi/ukuran akhir
      // box yang sesungguhnya (scale 1 identity), melainkan nilai transisi
      // CSS lama yang BELUM sempat berjalan sama sekali (0ms berlalu sejak
      // class ditambah == rect-nya masih persis di titik AWAL transisi lama,
      // mis. scale 0.97) -- box.getBoundingClientRect() ikut terpengaruh
      // transform CSS apa pun yang SEDANG aktif saat itu. Netralkan dulu
      // (transform:none = IDENTITAS, SAMA dengan nilai akhir transform CSS
      // `.open` manapun di app ini) sesaat sebelum mengukur, baru pasang
      // balik (buka()/tutup() akan langsung menimpa dengan transform FLIP
      // yang benar sesaat sesudahnya, jadi "none" ini TIDAK PERNAH sempat
      // ter-cat/terlihat sama sekali).
      const transformSebelum = box.style.transform;
      box.style.transform = "none";
      const akhirRect = box.getBoundingClientRect();
      box.style.transform = transformSebelum;
      if (!akhirRect.width || !akhirRect.height) return null;
      const scaleX = asalRect.width / akhirRect.width;
      const scaleY = asalRect.height / akhirRect.height;
      const dx = (asalRect.left + asalRect.width / 2) - (akhirRect.left + akhirRect.width / 2);
      const dy = (asalRect.top + asalRect.height / 2) - (akhirRect.top + akhirRect.height / 2);
      // BUGFIX (kartu kadang "bulat"): radius AKHIR harus dari CSS kotak itu sendiri. Kalau diambil apa adanya, pada pembukaan
      // KEDUA dan seterusnya yang terbaca adalah radius inline sisa tutup() sebelumnya (= radius tombol, bisa pil/999px) --
      // kotak besar lalu berhenti dengan radius sebesar itu dan tampil seperti lingkaran/oval.
      // Transisi dimatikan sesaat: kalau tidak, mengosongkan radius inline memulai transisi dari nilai lama dan yang terbaca
      // masih nilai lama (radius tombol).
      const radiusInline = box.style.borderRadius, transisiInline = box.style.transition;
      box.style.transition = "none";
      box.style.borderRadius = "";
      const radiusAkhirCss = getComputedStyle(box).borderRadius;
      box.style.borderRadius = radiusInline;
      void box.offsetWidth;   // terapkan nilai balik saat transisi masih mati
      box.style.transition = transisiInline;
      return {
        transform: `translate(${dx}px, ${dy}px) scale(${scaleX}, ${scaleY})`,
        radiusAsal: getComputedStyle(asalEl).borderRadius || "8px",
        radiusAkhir: radiusAkhirCss,
      };
    }

    box.classList.add("js-morph");
    return {
      // Dipanggil saat membuka -- return false (diam-diam, tanpa morph)
      // kalau rect tombol/box tidak valid saat itu.
      buka() {
        const state = hitungState();
        if (!state) return false;
        box.style.transformOrigin = "center center";
        box.style.transition = "none";
        box.style.transform = state.transform;
        box.style.opacity = "0";
        box.style.borderRadius = state.radiusAsal;
        void box.offsetWidth; // paksa reflow -- state AWAL harus benar-benar ter-apply dulu sebelum transisi dipasang di bawah (rAF)
        requestAnimationFrame(() => {
          box.style.transition = `transform ${durasiMasuk}ms var(--ease-standard), opacity ${durasiMasuk}ms var(--ease-standard), border-radius ${durasiMasuk}ms var(--ease-standard)`;
          box.style.transform = "translate(0px, 0px) scale(1, 1)";
          box.style.opacity = "1";
          box.style.borderRadius = state.radiusAkhir;
        });
        return true;
      },
      // Dipanggil saat menutup -- mengembalikan Promise yang selesai begitu
      // box sudah menciut kembali ke kotak tombol asal (dipakai pemanggil
      // untuk menunda overlay.remove()/class toggle sampai animasi usai).
      tutup() {
        return new Promise((resolve) => {
          const state = hitungState();
          box.style.transition = `transform ${durasiKeluar}ms var(--ease-standard), opacity ${durasiKeluar}ms var(--ease-standard), border-radius ${durasiKeluar}ms var(--ease-standard)`;
          box.style.transform = state ? state.transform : "scale(0.85)";
          box.style.opacity = "0";
          if (state) box.style.borderRadius = state.radiusAsal;
          // PENTING: transitionend MEMBUBUNG dari transisi elemen ANAK
          // (mis. tombol Batal/Konfirmasi yang punya transisi background-
          // color sendiri saat :active/:hover) -- tanpa cek
          // `e.target === box`, event yang membubung itu SALAH dianggap
          // "box selesai menciut", membuat overlay/box dilepas/ditutup
          // nyaris instan (bug ini sempat lolos sebelum diuji ulang
          // dengan sampling frame per frame, bukan cuma before/after).
          let selesai = false;
          const beres = (e) => {
            if (e && e.target !== box) return;
            if (selesai) return;
            selesai = true;
            box.removeEventListener("transitionend", beres);
            resolve();
          };
          box.addEventListener("transitionend", beres);
          setTimeout(beres, durasiKeluar + 60); // jaring pengaman kalau transitionend tidak terpicu
        });
      },
    };
  }

  function _pasangMorphModal(overlay, box, asalEl, opts) {
    const morph = morphDariTombol(box, asalEl, opts);
    if (!morph || !morph.buka()) return null;
    overlay.classList.add("morphing");
    return morph.tutup;
  }

  // Dialog konfirmasi modern (menggantikan confirm() bawaan browser yang
  // tidak bisa diberi styling) -- dipakai fitur yang butuh konfirmasi
  // bertingkat lebih jelas dari sekadar ya/tidak polos, mis. Hapus Rekap
  // Transaksi khusus Owner. `message` boleh string atau array string
  // (tiap elemen jadi satu baris paragraf terpisah). Return Promise<bool>
  // -- true kalau tombol konfirmasi diklik, false kalau Batal/klik di luar
  // kotak/tombol X. Dipanggil dengan `await`, TIDAK memblokir thread
  // seperti confirm() bawaan (async, tidak membekukan tab).
  function confirmModal({ title, message, confirmText = "Ya", cancelText = "Batal", danger = false } = {}) {
    return new Promise((resolve) => {
      const asalEl = document.activeElement;
      const overlay = el("div", { class: "modal-overlay" });
      const box = el("div", { class: "modal-box" });
      if (title) box.appendChild(el("h3", {}, title));
      const baris = Array.isArray(message) ? message : [message];
      for (const teks of baris) box.appendChild(el("p", {}, teks));

      const btnBatal = el("button", { type: "button" }, cancelText);
      const btnKonfirmasi = el("button", { type: "button", class: danger ? "btn-danger" : "btn-primary" }, confirmText);
      box.appendChild(el("div", { class: "modal-actions" }, [btnBatal, btnKonfirmasi]));
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      const tutupMorph = _pasangMorphModal(overlay, box, asalEl);

      function tutup(hasil) {
        // REVISI UI/UX Premium: animasi KELUAR sungguhan (sebelumnya
        // .remove() instan) -- .closing (style.css) memicu
        // mugen-overlay-out/mugen-overlay-box-out, var(--dur-fast), KECUALI
        // morph sedang aktif (tutupMorph bukan null) -- box diurus sendiri
        // oleh _pasangMorphModal(), overlay menunggu Promise-nya selesai
        // sebelum benar-benar dilepas dari DOM.
        overlay.classList.add("closing");
        (tutupMorph ? tutupMorph() : new Promise((r) => setTimeout(r, 120))).then(() => {
          overlay.remove();
          resolve(hasil);
        });
      }
      btnBatal.addEventListener("click", () => tutup(false));
      btnKonfirmasi.addEventListener("click", () => tutup(true));
      overlay.addEventListener("click", (e) => { if (e.target === overlay) tutup(false); });
    });
  }

  // Modal INFORMASI (bukan konfirmasi) -- dipakai menampilkan detail
  // (mis. Detail Transaksi Payment Gateway di pages/booking.js/
  // riwayat_transaksi.js/superadmin.js) tanpa perlu halaman terpisah.
  // `body`: node DOM atau array node -- caller yang membangun kontennya
  // sendiri (struktur detail beda-beda per fitur, tidak bisa digeneralisasi
  // di sini). Pola overlay/box SAMA PERSIS confirmModal() di atas supaya
  // konsisten secara visual, HANYA tombolnya beda (satu tombol Tutup).
  // Tombol halaman « ‹ 1 … 4 5 6 … 9 › » (gaya .bk-halaman/.bk-hal-btn, lihat
  // style.css). `onUbah(halamanBaru)` dipanggil saat tombol diklik.
  function buatPaginasi({ halaman, jumlah, onUbah }) {
    const nav = el("div", { class: "bk-halaman", role: "navigation", "aria-label": "Halaman" });
    const tombol = (label, tujuan, { aktif = false, mati = false, aria } = {}) => {
      const b = el("button", {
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
      if (n - sebelumnya > 1) nav.appendChild(el("span", { class: "bk-hal-titik" }, "…"));
      nav.appendChild(tombol(String(n), n, { aktif: n === halaman }));
      sebelumnya = n;
    }
    nav.appendChild(tombol("›", halaman + 1, { mati: halaman === jumlah, aria: "Halaman berikutnya" }));
    nav.appendChild(tombol("»", jumlah, { mati: halaman === jumlah, aria: "Halaman terakhir" }));
    return nav;
  }

  function infoModal({ title, body, onClose, header, className } = {}) {
    const asalEl = document.activeElement;
    const overlay = el("div", { class: "modal-overlay" });
    // `header` (opsional): simpul DOM kepala kustom (mis. ikon + judul + subjudul) menggantikan <h3> `title`;
    // `className` (opsional): kelas tambahan untuk kotak modal.
    const box = el("div", { class: "modal-box modal-box--info" + (className ? " " + className : "") });
    // PERMINTAAN Owner: tombol "Tutup" di bawah diganti ikon X mengambang di
    // sudut kanan-atas kartu (pola umum modal info modern) -- lebih ringkas,
    // tidak makan baris tersendiri di bawah konten yang bisa panjang
    // (mis. Detail Transaksi Hari Ini, lihat pages/pos.js).
    const btnTutup = el("button", { type: "button", class: "modal-close-x", "aria-label": "Tutup" });
    btnTutup.innerHTML = MugenIcons.close;
    box.appendChild(btnTutup);
    if (header) box.appendChild(header);
    else if (title) box.appendChild(el("h3", {}, title));
    (Array.isArray(body) ? body : [body]).forEach((node) => { if (node) box.appendChild(node); });
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    const tutupMorph = _pasangMorphModal(overlay, box, asalEl);

    // `onClose` opsional (PERMINTAAN pemanggil seperti pages/booking.js::
    // Jadwal Ulang -- butuh tahu kapan modal ditutup TANPA lewat aksi
    // utamanya sendiri, supaya Promise terkait tidak menggantung) --
    // dipanggil SEKALI persis sebelum animasi keluar mulai, apa pun jalur
    // penutupannya (klik X, klik di luar kotak, atau close() dipanggil
    // manual dari luar) -- menggantikan pola lama caller men-query DOM
    // internal (".modal-actions button") yang jadi rapuh begitu markup
    // tombolnya berubah.
    let sudahDitutup = false;
    function tutup() {
      if (sudahDitutup) return;
      sudahDitutup = true;
      if (onClose) onClose();
      overlay.classList.add("closing");
      (tutupMorph ? tutupMorph() : new Promise((r) => setTimeout(r, 120))).then(() => overlay.remove());
    }
    btnTutup.addEventListener("click", tutup);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) tutup(); });
    return { close: tutup };
  }

  // PERMINTAAN Owner (Daftar Produk, lanjut dipakai Booking List: "aksi
  // per-baris jadi titik tiga saja"): menu dropdown generik dipicu tombol
  // "⋮" (lihat .aksi-btn/MugenIcons.moreVertical) -- `items`: [{ label,
  // onClick, danger? }]. Dirender ke document.body (BUKAN child di dalam
  // tabel) supaya tidak kepotong overflow-x:auto milik .table-wrap
  // (overflow-x selain "visible" otomatis membuat overflow-y ikut "auto"
  // juga, lihat spesifikasi CSS -- menu yang nempel di dalam tabel akan
  // kepotong/tersembunyi kalau tidak di-"portal"-kan begini). Posisi
  // dihitung dari getBoundingClientRect() tombol pemicu, rata kanan ke
  // tombol, geser ke ATAS kalau mepet tepi bawah layar.
  function bukaMenuAksi(anchorBtn, items) {
    document.querySelectorAll(".aksi-menu").forEach((m) => m.remove());

    // Item boleh punya `icon` (string SVG, mis. MugenIcons.centang): menu memakai tampilan berikon (.aksi-menu--ikon).
    const menu = el("div", { class: "aksi-menu" + (items.some((it) => it.icon) ? " aksi-menu--ikon" : "") });
    for (const item of items) {
      const btnItem = el("button", {
        type: "button", class: "aksi-menu-item" + (item.danger ? " danger" : ""),
      }, item.icon ? [el("span", { class: "aksi-menu-ikon", html: item.icon }), el("span", { class: "aksi-menu-teks" }, item.label)] : item.label);
      btnItem.addEventListener("click", () => {
        tutupMenu();
        item.onClick();
      });
      menu.appendChild(btnItem);
    }
    // Tombol pemicu di DALAM modal (mis. Kasbon > Riwayat Pembayaran): menu harus di atas .modal-overlay (9500),
    // kalau tidak tertutup overlay & tidak bisa diklik. Aman untuk konfirmasi: menu sudah ditutup (tutupMenu) sebelum
    // handler item -- yang bisa membuka confirmModal -- dijalankan.
    if (anchorBtn.closest(".modal-overlay")) menu.style.zIndex = "9600";
    document.body.appendChild(menu);

    const rect = anchorBtn.getBoundingClientRect();
    let left = rect.right - menu.offsetWidth;
    if (left < 8) left = 8;
    let top = rect.bottom + 4;
    if (top + menu.offsetHeight > window.innerHeight - 8) top = rect.top - menu.offsetHeight - 4;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    function tutupMenu() {
      menu.remove();
      document.removeEventListener("click", tutupSaatKlikLuar);
      window.removeEventListener("scroll", tutupMenu, true);
    }
    function tutupSaatKlikLuar(e) {
      if (!menu.contains(e.target)) tutupMenu();
    }
    // setTimeout 0: klik yang MEMBUKA menu ini masih "in-flight" ke
    // document saat baris ini jalan -- kalau listener dipasang langsung,
    // menu ini bisa langsung tertutup oleh klik pembukanya sendiri.
    setTimeout(() => {
      document.addEventListener("click", tutupSaatKlikLuar);
      window.addEventListener("scroll", tutupMenu, true);
    }, 0);
  }

  // PERMINTAAN Owner (seluruh tombol aksi seragam seperti Booking List): SATU fungsi untuk tombol aksi per baris --
  // titik tiga "⋮" polos (.aksi-btn + MugenIcons.moreVertical) yang membuka bukaMenuAksi(). `items` boleh array
  // [{ label, icon, danger, onClick }] ATAU fungsi (btn) => array (supaya handler bisa memakai tombolnya sebagai
  // target spinner withButtonLoading()). Kosong -> "-" (sama seperti Booking List).
  function tombolAksi(items) {
    const btn = el("button", { type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical });
    const daftar = typeof items === "function" ? items(btn) : items;
    if (!daftar || !daftar.length) return el("span", {}, "-");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      bukaMenuAksi(btn, daftar);
    });
    return btn;
  }

  // REDESIGN UI/UX Checklist & Riwayat Pekerjaan (PERMINTAAN Owner): kartu
  // accordion generik (header selalu terlihat + body buka/tutup) -- pola
  // SAMA seperti pages/booking.js::_buatKartuBarberHoliday() (.bh-card dkk),
  // BEDANYA max-height body dihitung dari `scrollHeight` ASLI kontennya
  // setiap dibuka (bukan konstanta 260px seperti punya booking.js, yang
  // pas untuk grid hari libur pendek tapi akan memotong isi yang jauh
  // lebih panjang/variabel di sini) -- pola pengukuran sama seperti
  // pages/pos.js::_animasiAccordionMasuk(). Dipakai pages/pekerjaan.js utk
  // kartu pekerjaan berkala (Checklist) & kartu kru per-tanggal (Riwayat),
  // SATU helper dipakai di beberapa tempat supaya logiknya tidak
  // terduplikasi. `header`/`body` adalah elemen DOM yang SUDAH jadi
  // (caller yang membangun isinya) -- helper ini murni mengurus bungkus
  // kartu + mekanisme buka/tutupnya.
  function accordionCard({ header, body, className = "", startOpen = false } = {}) {
    const card = el("div", { class: "jk-acc" + (className ? " " + className : "") + (startOpen ? " jk-acc--open" : "") });
    const headerEl = el("div", {
      class: "jk-acc-header", role: "button", tabindex: "0",
      "aria-expanded": startOpen ? "true" : "false",
    }, [
      el("div", { class: "jk-acc-headcontent" }, [header]),
      el("div", { class: "jk-acc-chevron" }, "⌄"),
    ]);
    card.appendChild(headerEl);
    const bodyWrap = el("div", { class: "jk-acc-body" }, [body]);
    card.appendChild(bodyWrap);

    function bukaTutup() {
      const akanTerbuka = !card.classList.contains("jk-acc--open");
      // Kunci max-height ke tinggi SEKARANG (dari "none"/"0") dulu sebelum
      // diubah ke target -- transisi CSS tidak akan jalan kalau titik
      // awalnya "none".
      bodyWrap.style.maxHeight = bodyWrap.scrollHeight + "px";
      void bodyWrap.offsetHeight; // paksa reflow supaya nilai di atas ke-apply dulu.
      card.classList.toggle("jk-acc--open", akanTerbuka);
      headerEl.setAttribute("aria-expanded", akanTerbuka ? "true" : "false");
      bodyWrap.style.maxHeight = akanTerbuka ? bodyWrap.scrollHeight + "px" : "0px";
    }
    headerEl.addEventListener("click", bukaTutup);
    headerEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bukaTutup(); }
    });
    // Begitu transisi "membuka" selesai, lepas max-height ke "none" --
    // supaya konten yang berubah tinggi belakangan (mis. checkbox di
    // dalam body berubah status) tidak ikut kepotong oleh angka
    // scrollHeight lama yang sudah basi.
    bodyWrap.addEventListener("transitionend", (e) => {
      if (e.propertyName !== "max-height") return;
      if (card.classList.contains("jk-acc--open")) bodyWrap.style.maxHeight = "none";
    });
    if (startOpen) {
      requestAnimationFrame(() => { bodyWrap.style.maxHeight = "none"; });
    }
    return card;
  }

  function offlineBanner(cachedAt) {
    const waktu = new Date(cachedAt).toLocaleString("id-ID");
    return el("div", { class: "offline-banner" },
      `Sedang offline — menampilkan data tersimpan terakhir (${waktu}).`);
  }

  // Diagram lingkaran (progress ring) SVG, dibuat manual TANPA library
  // eksternal (sengaja begitu supaya PWA tetap bisa dipakai offline) --
  // dipakai kartu
  // "Sisa Limit Bulan Ini" Absensi Barber (pages/absensi.js). `pct` 0-100
  // menentukan seberapa penuh arc-nya, `value`+`unit` ditampilkan di
  // tengah lingkaran dengan animasi hitung naik dari 0 (rAF, ~700ms,
  // ease-out) begitu elemen ini terpasang ke DOM. Arc-nya sendiri
  // "menggambar diri sendiri" lewat transisi CSS stroke-dashoffset
  // (.mugen-ring-arc, style.css) -- warna arc mengikuti `warna` (caller
  // yang menentukan, mis. var(--danger) saat limit hampir/sudah habis).
  function progressRing(pct, { warna = "var(--accent)", ukuran = 96, tebal = 10, value = 0, unit = "" } = {}) {
    const svgNS = "http://www.w3.org/2000/svg";
    const r = (ukuran - tebal) / 2;
    const keliling = 2 * Math.PI * r;
    const persenAman = Math.max(0, Math.min(100, pct));

    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("width", String(ukuran));
    svg.setAttribute("height", String(ukuran));
    svg.setAttribute("viewBox", `0 0 ${ukuran} ${ukuran}`);

    const bg = document.createElementNS(svgNS, "circle");
    bg.setAttribute("cx", String(ukuran / 2));
    bg.setAttribute("cy", String(ukuran / 2));
    bg.setAttribute("r", String(r));
    bg.setAttribute("fill", "none");
    bg.setAttribute("stroke", "var(--border)");
    bg.setAttribute("stroke-width", String(tebal));
    svg.appendChild(bg);

    const arc = document.createElementNS(svgNS, "circle");
    arc.setAttribute("cx", String(ukuran / 2));
    arc.setAttribute("cy", String(ukuran / 2));
    arc.setAttribute("r", String(r));
    arc.setAttribute("fill", "none");
    arc.setAttribute("stroke", warna);
    arc.setAttribute("stroke-width", String(tebal));
    arc.setAttribute("stroke-linecap", "round");
    arc.setAttribute("transform", `rotate(-90 ${ukuran / 2} ${ukuran / 2})`);
    arc.setAttribute("class", "mugen-ring-arc");
    arc.style.strokeDasharray = String(keliling);
    arc.style.strokeDashoffset = String(keliling); // mulai kosong -> animasi ke posisi sungguhan
    svg.appendChild(arc);

    const nilaiEl = el("div", { class: "mugen-ring-value" }, "0" + (unit ? ` ${unit}` : ""));
    const wrap = el("div", { class: "mugen-ring-wrap", style: `width:${ukuran}px;height:${ukuran}px;` }, [
      svg,
      el("div", { class: "mugen-ring-center" }, nilaiEl),
    ]);

    // Animasi arc + angka BARU jalan setelah elemen benar-benar terpasang
    // ke DOM (requestAnimationFrame ganda supaya browser sempat "commit"
    // state awal stroke-dashoffset penuh dulu, baru transisi ke posisi
    // akhir -- kalau langsung diset di sini, browser bisa menganggap itu
    // nilai awal dan animasinya tidak pernah terlihat).
    requestAnimationFrame(() => requestAnimationFrame(() => {
      arc.style.strokeDashoffset = String(keliling - (persenAman / 100) * keliling);
      const durasi = 700, mulai = performance.now(), dari = 0;
      function tick(sekarang) {
        const progres = Math.min(1, (sekarang - mulai) / durasi);
        const ease = 1 - Math.pow(1 - progres, 3); // ease-out cubic
        const angka = Math.round(dari + (value - dari) * ease);
        nilaiEl.textContent = String(angka) + (unit ? ` ${unit}` : "");
        if (progres < 1) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }));

    return wrap;
  }

  // Overlay loading global (spinner melingkar di tengah aplikasi). Pakai
  // hitungan referensi (bukan boolean) supaya kalau beberapa withLoading()
  // kebetulan tumpang tindih, overlay-nya baru hilang setelah SEMUANYA
  // selesai -- tidak berkedip hilang di tengah proses yang lain.
  // REVISI: showLoading(message) sekarang menerima teks OPSIONAL (mis.
  // "Sedang keluar dari aplikasi…" untuk Sign Out) -- kalau tidak diisi,
  // perilaku SAMA PERSIS seperti sebelumnya (spinner polos tanpa teks).
  let _loadingCount = 0;
  let _loadingEl = null;
  let _loadingMsgEl = null;

  function showLoading(message) {
    _loadingCount++;
    if (_loadingEl) {
      if (message) _loadingMsgEl.textContent = message;
      return;
    }
    _loadingMsgEl = el("div", { class: "loading-message" }, message || "");
    _loadingEl = el("div", { class: "loading-overlay" }, [loadingRing(56).el, _loadingMsgEl]);
    document.body.appendChild(_loadingEl);
  }

  function hideLoading() {
    _loadingCount = Math.max(0, _loadingCount - 1);
    if (_loadingCount > 0 || !_loadingEl) return;
    _loadingEl.remove();
    _loadingEl = null;
    _loadingMsgEl = null;
  }

  // Bungkus SATU aksi yang memanggil server (klik tombol submit/simpan/
  // hapus/tambah, atau ganti filter bulan/tahun) supaya menampilkan
  // spinner di tengah aplikasi dengan jeda MINIMAL 1,5 detik -- kalau
  // server-nya kebetulan lebih cepat dari itu, tetap ditahan sampai 1,5
  // detik supaya transisinya terasa "penuh", bukan cuma kedip sekilas.
  // Kalau server lebih lambat dari 1,5 detik, spinner tetap tampil sampai
  // benar-benar selesai (tidak dipotong paksa di 1,5 detik).
  // REVISI: opts opsional -- { message, minMs } -- dipakai Sign Out untuk
  // teks kustom + jeda lebih pendek (800-1200ms, lihat nav.js). Tanpa opts
  // (semua pemanggilan lama), perilaku SAMA PERSIS seperti sebelumnya
  // (tanpa teks, jeda minimal 1500ms).
  async function withLoading(asyncFn, opts) {
    const { message = null, minMs = 1500 } = opts || {};
    showLoading(message);
    try {
      const [hasil] = await Promise.all([
        asyncFn(),
        new Promise((resolve) => setTimeout(resolve, minMs)),
      ]);
      return hasil;
    } finally {
      hideLoading();
    }
  }

  // Fitur multi-bank VA (SNAP Advance): "logo" + nama lengkap bank di
  // pemilihan channel VA (book_public.js/billing.js/superadmin.js). Satu
  // peta terpusat di sini supaya ketiga halaman itu konsisten (bukan tiga
  // peta terpisah yang bisa berbeda-beda).
  //
  // `logo` (path ke berkas PNG asli, lihat img/banks/) HANYA diisi untuk
  // bank yang berkasnya sudah tersedia (BCA/BNI/BRI/Mandiri, diberikan
  // Owner) -- bank lain fallback ke monogram singkatan di atas kotak warna
  // (BUKAN klaim sebagai logo resmi, murni penanda visual) sampai berkas
  // logo aslinya tersedia juga.
  //
  // `nama` = nama bank LENGKAP untuk customer (REVISI diminta Owner:
  // sebelumnya label mentah dari backend berisi istilah teknis provider
  // seperti "BCA VA (Dynamic)" -- TIDAK BOLEH tampil ke customer). Backend
  // TETAP mengirim channelCode + label teknisnya sendiri (snap_advance_db.py
  // VA_CHANNEL_CODE_LABEL, dipakai Super Admin/internal) -- peta di sini
  // MURNI lapisan tampilan frontend, tidak menyentuh apa pun yang dikirim
  // ke Faspay (channelCode yang dikirim tetap `kode`, bukan `nama`).
  const _BANK_BRAND = {
    "402": { singkatan: "PRM", warna: "#0891B2", nama: "Bank Permata" },
    "408": { singkatan: "MAY", warna: "#D97706", nama: "Maybank Indonesia" },
    "702": { singkatan: "BCA", warna: "#2563EB", nama: "Bank Central Asia", logo: "img/banks/bca.png" },
    "706": { singkatan: "IDM", warna: "#DC2626", nama: "Indomaret" },
    "707": { singkatan: "ALF", warna: "#DB2777", nama: "Alfamart" },
    "708": { singkatan: "DAN", warna: "#EA580C", nama: "Bank Danamon" },
    "718": { singkatan: "BNC", warna: "#7C3AED", nama: "Bank Neo Commerce" },
    "800": { singkatan: "BRI", warna: "#0369A1", nama: "Bank Rakyat Indonesia", logo: "img/banks/bri.png" },
    "801": { singkatan: "BNI", warna: "#EA580C", nama: "Bank Negara Indonesia", logo: "img/banks/bni.png" },
    "802": { singkatan: "MDR", warna: "#1D4ED8", nama: "Bank Mandiri", logo: "img/banks/mandiri.png" },
    "818": { singkatan: "SNM", warna: "#16A34A", nama: "Bank Sinarmas" },
    "825": { singkatan: "CIMB", warna: "#DC2626", nama: "CIMB Niaga" },
    "837": { singkatan: "BTN", warna: "#EA580C", nama: "Bank Tabungan Negara" },
  };

  function bankLogoBadge(kode, ukuran) {
    const brand = _BANK_BRAND[kode];
    if (brand && brand.logo) {
      return el("img", {
        src: brand.logo, alt: brand.nama,
        class: "bank-logo-img" + (ukuran === "sm" ? " bank-logo-img-sm" : ""),
      });
    }
    const singkatan = brand ? brand.singkatan : String(kode).slice(0, 4).toUpperCase();
    const warna = brand ? brand.warna : "#475569";
    return el("div", {
      class: "bank-logo-badge" + (ukuran === "sm" ? " bank-logo-badge-sm" : ""),
      style: `background:${warna};`,
    }, singkatan);
  }

  // PERMINTAAN Owner: QRIS Payment Gateway (dibuat dinamis Faspay SNAP,
  // BEDA dari QRIS manual upload Super Admin yang tetap pakai .book-qris-wrap
  // polos + nama merchant di bawahnya) tampil PERSIS seperti foto kartu QRIS
  // fisik asli -- BUKAN desain ulang CSS. img/qris_frame_dasar.webp (revisi
  // ke-2, referensi foto QRIS BCA) adalah SALINAN LANGSUNG foto kartu itu
  // (bukan rekonstruksi -- revisi pertama direkonstruksi dari nol & DITOLAK
  // Owner karena background-nya tidak mirip), dengan nama merchant/NMID
  // ditimpa putih (latar aslinya memang putih di situ), A01 dipindah ke
  // slot NMID (NMID sendiri disembunyikan permanen), "Dicetak oleh"/"Versi
  // cetak" dihapus (pola asli ditempel ulang), dan kotak QR ditimpa putih.
  // Kode QR asli (dinamis Faspay) dan nama toko ditumpuk DI ATAS foto lewat
  // posisi absolute (.book-qris-frame-qr/.book-qris-frame-merchant, lihat
  // style.css) persis di koordinat aslinya. `namaToko` opsional -- baris
  // nama toko dilewati kalau kosong. Satu
  // helper dipakai di pos.js, booking.js, book_public.js supaya desainnya
  // konsisten & cukup diubah di SATU tempat.
  function qrisGatewayFrame(qrUrl, namaToko) {
    const anak = [
      el("img", { src: "img/qris_frame_dasar.webp", class: "book-qris-frame-bg", alt: "" }),
      el("img", { src: qrUrl, class: "book-qris-frame-qr", alt: "QRIS" }),
    ];
    if (namaToko) {
      const merchantEl = el("div", { class: "book-qris-frame-merchant" }, namaToko);
      // Kotak nama toko di foto referensi (revisi ke-2, BCA) pas untuk
      // "MUGEN hair co." (~14 karakter) dengan lebar kotak yang lebih
      // lega dari revisi pertama -- nama tenant asli bisa lebih panjang,
      // jadi diperkecil proporsional kalau panjangnya lewat ambang supaya
      // tidak meluber keluar kotak.
      if (namaToko.length > 35) {
        const skala = Math.max(0.55, 35 / namaToko.length);
        merchantEl.style.fontSize = (10 * skala).toFixed(1) + "px";
      }
      anak.push(merchantEl);
    }
    return el("div", { class: "book-qris-wrap book-qris-frame" }, anak);
  }

  // Blok QRIS: logo + kode QR (nama toko SENGAJA tidak ditampilkan, permintaan Owner). Dipakai layar memuat DAN
  // layar menunggu pembayaran supaya tata letaknya sama persis (tidak melompat saat kode QR muncul).
  function qrisBlok(isiQr) {
    return el("div", { class: "pos-qris-gateway" }, [
      el("div", { class: "pos-qris-blok" }, [
        el("div", { class: "pos-qris-logo", role: "img", "aria-label": "QRIS", html: MugenIcons.logoQris }),
        isiQr,
      ]),
    ]);
  }


  // Tahan blok QRIS (logo + kode QR) tetap tak terlihat -- yang tampil hanya loading standar aplikasi
  // (MugenUI.loadingRing, tiga bola) di tengahnya -- sampai `gambar` (kode QR) benar-benar termuat. Setelah itu
  // logo QRIS dan kode QR muncul SERENTAK (fade-in). `gambar` kosong = tahan terus (layar memuat).
  function qrisTahan(gateway, gambar) {
    gateway.classList.add("pos-qris-tunggu");
    const cincin = loadingRing(72).el;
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

  // Efek sorotan: setelah kode QR benar-benar tampil, layar belakang diredupkan dan blok (logo QRIS +
  // kode QR) membesar 1/4 dengan gerakan cepat berefek. Hanya diketuk di KARTU putih QRIS yang
  // menutupnya (layar kembali terang, kartu mengecil mulus ke tempat semula); otomatis hilang kalau layar diganti.
  function qrisSorot(root, teksTutup) {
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
      const lapis = el("div", { class: "pos-sorot" });
      const salinan = blok.cloneNode(true);
      salinan.style.width = r.width + "px";
      const panel = el("div", { class: "pos-sorot-panel", role: "dialog", "aria-label": "Kode QRIS" }, [salinan]);
      panel.style.cssText = `left:${kiriPanel(r)}px;top:${r.top - PAD}px;width:${lebarPanel}px;height:${tinggiPanel}px;`;
      const petunjuk = el("div", { class: "pos-sorot-petunjuk" }, teksTutup || "Ketuk kartu QRIS untuk menutup");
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

  // Kartu QRIS Payment Gateway DESAIN POS (logo QRIS + kode QR di kartu putih, loading standar sampai kode QR
  // termuat lalu muncul serentak, sorotan zoom otomatis + ketuk dua kali -- bisa dimatikan lewat `zoom: false`). Dipakai POS dan Booking Online supaya
  // tampilannya SAMA di SATU tempat. Mengembalikan { el, sorot }: panggil `sorot()` SETELAH `el` terpasang di
  // dokumen (efek sorotan butuh elemennya sudah ada di halaman). `teksTutup` = petunjuk di bawah kartu saat disorot.
  // Baris "Powered by Payment Gateway | Secure Payment" (versi Inggris dari baris di POS) di bawah kartu QRIS --
  // dipakai Booking Online dan layar Booking Mandiri (kasir) supaya tulisannya SAMA di satu tempat.
  function qrisBarisAman() {
    return el("div", { class: "pos-aman-baris pos-aman-baris--rapat" }, [
      el("span", { class: "pos-aman-kiri" }, ["Powered by ", el("b", {}, "Payment Gateway")]),
      el("span", { class: "pos-aman-kanan" }, [
        el("span", { class: "pos-konfirmasi-ikon", html: MugenIcons.statusCheck }),
        el("span", {}, [el("b", {}, "Secure Payment"), el("small", {}, "Encrypted data (SSL)")]),
      ]),
    ]);
  }

  // `zoom: false` = kartu polos TANPA efek sorotan (tidak ada zoom otomatis maupun ketuk dua kali; kursor biasa) --
  // dipakai Booking Online. Default (zoom) tetap seperti POS.
  function qrisKartuGateway(qrUrl, { teksTutup, zoom = true } = {}) {
    const gambar = el("img", { src: qrUrl, alt: "QRIS" });
    const gateway = qrisBlok(el("div", { class: "pos-qris-gateway-qr" }, gambar));
    qrisTahan(gateway, gambar);
    if (!zoom) gateway.classList.add("pos-qris-tanpa-zoom");
    return { el: gateway, sorot: zoom ? () => qrisSorot(gateway, teksTutup) : () => {} };
  }

  // Nama bank LENGKAP untuk customer (lihat catatan _BANK_BRAND di atas) --
  // `fallbackLabel` (label mentah dari backend) dipakai HANYA kalau kode
  // banknya belum ada di peta (bank baru yang Super Admin aktifkan sebelum
  // peta di sini sempat diperbarui) -- tetap dirapikan (buang "(Dynamic)"/
  // "(Static & Dynamic)") supaya istilah teknis provider tidak pernah
  // lolos ke customer sekalipun lewat jalur fallback ini.
  function bankNamaLengkap(kode, fallbackLabel) {
    const brand = _BANK_BRAND[kode];
    if (brand) return brand.nama;
    return String(fallbackLabel || kode).replace(/\s*\((Dynamic|Static\s*&\s*Dynamic)\)\s*/gi, "").trim();
  }

  // REVISI UI/UX: switch Dark Mode dipakai di DUA tempat (Setting >
  // Tampilan untuk Owner/Admin, dan di atas tombol Keluar untuk user
  // lain -- lihat nav.js/pengaturan.js), satu builder di sini supaya
  // markup & perilakunya SAMA PERSIS di kedua tempat.
  // ============ Custom Numeric Keypad (PERMINTAAN Owner, khusus input
  // Tips & Uang Cash Diterima di POS) ============
  // HANYA aktif di perangkat touch (pointer kasar -- HP/tablet): input
  // dibuat `readonly` (mencegah keyboard virtual bawaan perangkat muncul
  // sama sekali) lalu diisi lewat keypad custom (7 8 9 / 4 5 6 / 1 2 3 /
  // 0 00 ⌫ / ENTER, lihat mockup Owner) yang muncul sebagai overlay fixed
  // di bawah layar begitu input difokus/diklik. Di laptop/desktop (pointer
  // halus, ada mouse) fungsi ini TIDAK melakukan apa pun -- perilaku input
  // native (klik, ketik lewat keyboard fisik) sama sekali tidak disentuh.
  function _keypadPerangkatTouch() {
    return !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  }

  let _keypadAktif = null; // { overlay, input } -- cuma SATU keypad terbuka sekaligus
  let _keypadHashListenerTerpasang = false;

  // PERMINTAAN Owner: keypad custom (fixed di bawah layar) TIDAK BOLEH
  // menutupi input yang sedang diisi -- cari scroll container TERDEKAT
  // (BUKAN selalu <body>/window: shell aplikasi ini scroll lewat
  // `.content`/`.sidebar` masing-masing, lihat style.css, dan suatu saat
  // input bisa juga ada di dalam modal/overlay ber-scroll sendiri) supaya
  // tidak terjadi konflik "scroll yang salah" antara halaman & container.
  function _cariScrollContainer(node) {
    let cur = node.parentElement;
    while (cur && cur !== document.body) {
      const gaya = window.getComputedStyle(cur);
      if (/(auto|scroll)/.test(gaya.overflowY) && cur.scrollHeight > cur.clientHeight + 1) return cur;
      cur = cur.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function _koreksiScrollSekali(input, keypadEl, smooth) {
    if (!_keypadAktif || _keypadAktif.input !== input) return false; // keypad sudah ganti/tertutup duluan
    const tinggiKeypad = keypadEl.getBoundingClientRect().height;
    const container = _cariScrollContainer(input);
    const isViewport = container === document.scrollingElement || container === document.documentElement;
    const containerRect = isViewport ? { top: 0, bottom: window.innerHeight } : container.getBoundingClientRect();
    const margin = 12;
    const batasBawah = containerRect.bottom - tinggiKeypad - margin;
    const rect = input.getBoundingClientRect();
    let delta = 0;
    if (rect.bottom > batasBawah) delta = rect.bottom - batasBawah;
    else if (rect.top < containerRect.top + margin) delta = rect.top - containerRect.top - margin;
    if (Math.abs(delta) > 1) container.scrollBy({ top: delta, behavior: smooth ? "smooth" : "auto" });
    return Math.abs(delta) > 1;
  }

  function _gulungAgarInputTerlihat(input, keypadEl) {
    // PERMINTAAN Owner: "pastikan tidak terjadi konflik antara scrolling
    // halaman dan scrolling modal/container" -- beberapa browser (terutama
    // mobile) MELAKUKAN SENDIRI "scroll elemen fokus ke tampilan" begitu
    // input ini difokus (TIDAK bisa dicegah dari sini, fokusnya berasal
    // dari tap/klik asli pengguna, bukan dari pemanggilan .focus() kita
    // sendiri) -- scroll native itu bisa terjadi di frame MANA PUN selama
    // transisi fokus, membuat koreksi kita basi lagi. Koreksi diulang di
    // SETIAP animation frame selama jendela singkat (~500ms, lebih dari
    // cukup untuk transisi fokus selesai) -- idempotent (delta ~0 begitu
    // sudah pas, tidak ada scroll baru), jadi hasil akhirnya SELALU
    // koreksi KITA yang menang siapa pun yang menggeser duluan. Hanya
    // percobaan PERTAMA pakai animasi halus (behavior:"smooth") --
    // susulan sesudahnya instan (behavior:"auto") supaya tidak membuat
    // banyak animasi scroll saling tumpuk/menyentak.
    const mulai = performance.now();
    function tick(smooth) {
      if (!_keypadAktif || _keypadAktif.input !== input) return;
      _koreksiScrollSekali(input, keypadEl, smooth);
      if (performance.now() - mulai < 500) requestAnimationFrame(() => tick(false));
    }
    requestAnimationFrame(() => tick(true));
  }

  function _tutupKeypad() {
    if (!_keypadAktif) return;
    _keypadAktif.overlay.remove();
    _keypadAktif.input.classList.remove("numkeypad-caret-aktif");
    document.removeEventListener("pointerdown", _keypadAktif.pointerdownLuar, true);
    // PERMINTAAN Owner: "kembalikan posisi scroll secara natural tanpa
    // menyebabkan layout meloncat" -- cukup hapus spacer-nya (overlay yang
    // menutupi juga baru dihapus di baris atas tadi), browser otomatis
    // meng-clamp scroll ke batas baru yang lebih pendek tanpa lompatan
    // yang terlihat karena terjadi bersamaan dengan keypad hilang.
    if (_keypadAktif.spacer) _keypadAktif.spacer.remove();
    _keypadAktif = null;
  }

  // Label yang ditampilkan di kepala keypad: opts.label, kalau tidak ada
  // dicari dari <label> terkait (pembungkus, for=id, atau saudara/orang tua
  // terdekat); fallback "Nominal".
  function _labelKeypad(input, eksplisit) {
    const bersih = (t) => (t || "").replace(/\(.*?\)/g, "").replace(/[*:]/g, "").replace(/\s+/g, " ").trim();
    if (eksplisit) return eksplisit;
    const aria = bersih(input.getAttribute("aria-label"));
    if (aria) return aria;
    const bungkus = input.closest("label");
    if (bungkus) {
      const t = bersih(Array.from(bungkus.childNodes).filter((n) => n !== input && !(n.contains && n.contains(input))).map((n) => n.textContent).join(" "));
      if (t) return t;
    }
    if (input.id) {
      const l = document.querySelector(`label[for="${input.id}"]`);
      if (l && bersih(l.textContent)) return bersih(l.textContent);
    }
    let node = input;
    for (let i = 0; i < 3 && node && node.parentElement; i++) {
      let sib = node.previousElementSibling;
      while (sib) {
        if (sib.tagName === "LABEL" && bersih(sib.textContent)) return bersih(sib.textContent);
        sib = sib.previousElementSibling;
      }
      node = node.parentElement;
      const l = node.querySelector(":scope > label");
      if (l && l !== bungkus && bersih(l.textContent)) return bersih(l.textContent);
    }
    return "Nominal";
  }

  // Layar LEBAR (>= 900px, mis. laptop layar sentuh / tablet landscape): keypad tetap rata di dasar layar, TAPI
  // konten di belakangnya TIDAK didorong (tanpa spacer, tanpa scroll otomatis) -- PERMINTAAN Owner. Layar sempit
  // (HP) memakai ruang tambahan + koreksi scroll supaya kolom yang diisi tidak tertutup keypad.
  const _KEYPAD_LEBAR_MIN_TANPA_DORONG = 900;
  function _keypadTanpaDorong() {
    return !!(window.matchMedia && window.matchMedia(`(min-width: ${_KEYPAD_LEBAR_MIN_TANPA_DORONG}px)`).matches);
  }

  function _bukaKeypad(input, { onEnter, label, rupiah: opts_rupiah } = {}) {
    if (_keypadAktif && _keypadAktif.input === input) return;
    _tutupKeypad();

    function setNilai(baru) {
      input.value = baru;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }

    // REDESAIN (PERMINTAAN Owner, mockup keyboard): bottom sheet dengan
    // pegangan, baris tampilan "<Label>  Rp150.000" + tombol X, grid
    // 1 2 3 / 4 5 6 / 7 8 9 / 00 0 ⌫ dan tombol "Selesai ✓" selebar sheet.
    // Perilaku (isi nilai lewat string-ops pada input.value, tutup saat tap
    // di luar, onEnter) TIDAK berubah.
    const TOMBOL = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫"];
    const tampilNilai = el("span", { class: "numkeypad-nilai" });
    function perbaruiTampilan() {
      const v = input.value || "";
      tampilNilai.textContent = opts_rupiah ? (v ? v.replace(/^Rp\s+/, "Rp") : "Rp0") : (v || "0");
    }
    const grid = el("div", { class: "numkeypad-grid" });
    for (const label of TOMBOL) {
      const kelas = "numkeypad-btn" + (label === "00" || label === "⌫" ? " numkeypad-btn--aksi" : "");
      const btn = el("button", { type: "button", class: kelas, "aria-label": label === "⌫" ? "Hapus" : label });
      if (label === "⌫") btn.innerHTML = MugenIcons.backspace; else btn.textContent = label;
      btn.addEventListener("pointerdown", () => btn.classList.add("pressed"));
      btn.addEventListener("pointerup", () => btn.classList.remove("pressed"));
      btn.addEventListener("pointerleave", () => btn.classList.remove("pressed"));
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        if (label === "⌫") setNilai(input.value.slice(0, -1));
        else setNilai((input.value === "0" ? "" : input.value) + label);
        perbaruiTampilan();
      });
      grid.appendChild(btn);
    }
    const btnEnter = el("button", { type: "button", class: "numkeypad-enter" }, [
      el("span", {}, "Selesai"), el("span", { class: "numkeypad-enter-ikon", html: MugenIcons.centang }),
    ]);
    btnEnter.addEventListener("click", (e) => {
      e.preventDefault();
      _tutupKeypad();
      if (typeof onEnter === "function") onEnter(input.value);
    });
    const btnX = el("button", { type: "button", class: "numkeypad-x", "aria-label": "Tutup", html: MugenIcons.close });
    btnX.addEventListener("click", (e) => { e.preventDefault(); _tutupKeypad(); });
    perbaruiTampilan();

    const overlay = el("div", { class: "numkeypad-overlay" }, [
      el("div", { class: "numkeypad-sheet" }, [
        el("div", { class: "numkeypad-pegangan" }),
        el("div", { class: "numkeypad-kepala" }, [
          el("div", { class: "numkeypad-tampil" }, [el("span", { class: "numkeypad-label" }, _labelKeypad(input, label)), tampilNilai]),
          btnX,
        ]),
        grid,
        btnEnter,
      ]),
    ]);
    document.body.appendChild(overlay);
    input.classList.add("numkeypad-caret-aktif");

    // PERMINTAAN Owner: keypad ini `position:fixed` -- menumpuk DI ATAS
    // konten, tidak pernah menambah tinggi dokumen/container secara
    // alami. Kalau input yang difokus kebetulan dekat BAWAH halaman,
    // scroll tidak punya "ruang" untuk membawa input itu naik sampai
    // benar-benar bebas dari keypad (mentok di scrollHeight-clientHeight
    // milik browser) -- walau logika koreksi scroll di bawah sudah benar.
    // Tambahkan spacer sementara setinggi keypad di akhir container
    // scroll yang relevan supaya ruang itu betul-betul ADA.
    //
    // PERMINTAAN Owner (laptop Windows layar sentuh, aplikasi desktop): di LAYAR LEBAR keypad tetap rata di dasar
    // layar tapi TIDAK mendorong konten ke atas (tanpa spacer & tanpa scroll otomatis) -- nilai yang diketik
    // tetap terlihat di kepala keypad, jadi kolomnya boleh tertutup. Layar sempit (HP): perilaku semula.
    let spacer = null;
    if (_keypadTanpaDorong()) {
      _keypadAktif = { overlay, input, pointerdownLuar: null, spacer: null };
    } else {
      const tinggiKeypad = overlay.getBoundingClientRect().height;
      const container = _cariScrollContainer(input);
      const isViewport = container === document.scrollingElement || container === document.documentElement;
      spacer = el("div", { "aria-hidden": "true", style: `height:${tinggiKeypad}px;flex:none;` });
      (isViewport ? document.body : container).appendChild(spacer);

      _keypadAktif = { overlay, input, pointerdownLuar: null, spacer };
      _gulungAgarInputTerlihat(input, overlay);
    }

    // Klik/tap DI LUAR keypad: tutup TANPA menghapus nilai yang sudah
    // diisi (PERMINTAAN Owner). `capture: true` + ditunda ke microtask
    // berikutnya supaya event pointerdown yang MEMBUKA keypad ini sendiri
    // (dari focus/click di `input`) tidak langsung menutupnya lagi.
    const pointerdownLuar = (e) => {
      if (!overlay.contains(e.target) && e.target !== input) _tutupKeypad();
    };
    setTimeout(() => document.addEventListener("pointerdown", pointerdownLuar, true), 0);
    _keypadAktif.pointerdownLuar = pointerdownLuar;
  }

  function attachNumericKeypad(input, opts = {}) {
    // PERMINTAAN Owner: nominal (Tips, Uang Cash Diterima) tampil berformat
    // Rupiah ("Rp 100.000") -- berlaku di SEMUA device, bukan cuma yang
    // pakai keypad custom, jadi diproses SEBELUM gate touch-only di bawah.
    // type="number" native tidak bisa menampilkan "Rp"/titik, jadi dipaksa
    // jadi text input biasa (logika +/-/backspace keypad TETAP string-ops
    // pada input.value seperti sebelumnya -- itu tetap benar walau sudah
    // berformat, karena digit terakhir string berformat SELALU sama
    // dengan digit terakhir angka aslinya; pemanggil WAJIB membaca
    // nilainya lewat MugenUI.parseAngka(), bukan parseInt() langsung).
    if (opts.rupiah) {
      input.setAttribute("type", "text");
      // PERMINTAAN Owner ("semua form input angka tampil kosong secara
      // default, jangan menampilkan angka 0"): SEBELUMNYA baris ini SELALU
      // memformat ulang jadi "Rp 0" walau field baru dibuat kosong
      // (parseAngka("")=0) -- sekarang dibiarkan kosong (placeholder yang
      // menunjukkan belum diisi), HANYA diformat kalau memang sudah ada
      // isinya. Berlaku juga saat mengetik: kalau user menghapus semua
      // karakter, field dibiarkan kosong lagi (BUKAN dipaksa balik ke "Rp 0").
      if (input.value.trim() !== "") input.value = formatRupiah(parseAngka(input.value));
      if (!input.placeholder) input.placeholder = "Rp —";
      input.addEventListener("input", () => {
        if (input.value.trim() === "") return;
        input.value = formatRupiah(parseAngka(input.value));
        try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) { /* abaikan, cuma kosmetik */ }
      });
    }
    if (!_keypadPerangkatTouch()) {
      if (opts.rupiah) input.setAttribute("inputmode", "numeric"); // laptop/desktop/HP keyboard fisik/OS
      return; // overlay keypad custom: tidak disentuh sama sekali
    }
    input.setAttribute("readonly", "readonly");
    input.setAttribute("inputmode", "none");
    input.addEventListener("focus", () => _bukaKeypad(input, opts));
    input.addEventListener("click", () => _bukaKeypad(input, opts));
    if (!_keypadHashListenerTerpasang) {
      // Navigasi hash-router (ganti halaman) -- keypad HARUS ikut tertutup,
      // overlay-nya nempel di document.body (bukan di bawah #app) supaya
      // position:fixed tidak terpengaruh ancestor mana pun.
      window.addEventListener("hashchange", _tutupKeypad);
      _keypadHashListenerTerpasang = true;
    }
  }

  // ============ Date Range Picker (PERMINTAAN Owner, Redesain Rekap --
  // Modern SaaS Dashboard Card Based Layout) ============ SATU trigger
  // menampilkan "DD/MM/YYYY - DD/MM/YYYY" (format tampilan SAJA), diklik
  // membuka popover kalender (portal ke document.body, pola SAMA seperti
  // bukaMenuAksi() di atas supaya tidak kepotong overflow container
  // manapun) -- pilih tanggal MULAI lewat klik pertama, tanggal AKHIR
  // lewat klik kedua (klik sebelum tanggal mulai menggantikannya, bukan
  // dianggap akhir). Nilai internal TETAP ISO (YYYY-MM-DD) lewat
  // getValue() -- pemanggil mengirim ke backend PERSIS seperti sebelum
  // ada komponen ini (dua <input type=date> terpisah), TIDAK ada
  // perubahan kontrak data sama sekali. Grid kalendernya reuse class
  // .bm-calendar-grid/.bm-calendar-cell/.bm-calendar-nav (sama persis
  // kalender pilih-satu-tanggal Booking Mandiri, lihat pages/booking.js)
  // supaya tidak ada CSS baru yang terduplikasi -- HANYA tambah varian
  // ".in-range" untuk highlight tanggal di antara mulai/akhir.
  function dateRangePicker({ onChange } = {}) {
    let mulai = null, selesai = null; // ISO (YYYY-MM-DD) atau null
    let bulanDitampilkan = new Date();

    // REDESAIN Rekap Transaksi Barber (foto referensi Owner, "1 Des - 31
    // Des 2026"): format tanggal diganti dari numerik (d/m/y) ke nama
    // bulan singkat Indonesia -- tahun HANYA ditulis sekali di akhir kalau
    // kedua tanggal satu tahun yang sama (kasus paling umum), supaya label
    // tidak kepanjangan/berulang. satu-satunya pemakai dateRangePicker()
    // di seluruh app ini rekap.js, jadi perubahan format ini aman.
    function formatTampil(iso) {
      const [y, m, d] = iso.split("-");
      return { d: Number(d), m: namaBulan(Number(m)).slice(0, 3), y };
    }

    const labelEl = el("span", { class: "drp-trigger-label" }, "Pilih periode");
    const trigger = el("button", { type: "button", class: "drp-trigger" }, [
      el("span", { class: "drp-trigger-icon", html: MugenIcons.calendar }),
      labelEl,
    ]);

    function perbaruiLabel() {
      if (mulai && selesai) {
        const a = formatTampil(mulai), b = formatTampil(selesai);
        labelEl.textContent = a.y === b.y
          ? `${a.d} ${a.m} - ${b.d} ${b.m} ${b.y}`
          : `${a.d} ${a.m} ${a.y} - ${b.d} ${b.m} ${b.y}`;
      } else if (mulai) {
        const a = formatTampil(mulai);
        labelEl.textContent = `${a.d} ${a.m} ${a.y} - Pilih tanggal akhir`;
      } else labelEl.textContent = "Pilih periode";
      trigger.classList.toggle("ada-isi", !!(mulai && selesai));
    }

    function tutupPopover() {
      const pop = document.querySelector(".drp-popover");
      if (pop) pop.remove();
      document.removeEventListener("click", klikLuar);
      window.removeEventListener("scroll", tutupPopover, true);
    }
    function klikLuar(e) {
      const pop = document.querySelector(".drp-popover");
      if (!pop) return;
      // BUGFIX: klik pilih tanggal MULAI (belum menutup popover, lihat
      // renderIsiPopover() -- re-render grid di tempat) membuat <button>
      // sel yang diklik DICOPOT dari DOM secara sinkron SEBELUM event click
      // ini selesai bubbling ke document -- pop.contains(e.target) jadi
      // SALAH mengira klik itu "di luar popover" begitu sampai di sini,
      // menutup popover padahal usernya baru pilih tanggal pertama.
      // composedPath() mengambil SNAPSHOT jalur elemen SAAT event dibuat
      // (sebelum re-render), jadi tetap benar walau elemen aslinya sudah
      // tidak ada di DOM lagi saat listener ini jalan.
      const path = e.composedPath ? e.composedPath() : [e.target];
      if (!path.includes(pop) && !path.includes(trigger)) tutupPopover();
    }

    function renderIsiPopover(pop) {
      pop.innerHTML = "";
      const y = bulanDitampilkan.getFullYear(), m = bulanDitampilkan.getMonth();
      const nav = el("div", { class: "bm-calendar-nav" });
      const btnPrev = el("button", { type: "button" }, "‹");
      const btnNext = el("button", { type: "button" }, "›");
      btnPrev.addEventListener("click", () => { bulanDitampilkan = new Date(y, m - 1, 1); renderIsiPopover(pop); });
      btnNext.addEventListener("click", () => { bulanDitampilkan = new Date(y, m + 1, 1); renderIsiPopover(pop); });
      nav.appendChild(btnPrev);
      nav.appendChild(el("div", {}, `${namaBulan(m + 1)} ${y}`));
      nav.appendChild(btnNext);
      pop.appendChild(nav);

      const grid = el("div", { class: "bm-calendar-grid" });
      for (const h of ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"]) grid.appendChild(el("div", { class: "bm-calendar-dow" }, h));
      const firstDay = new Date(y, m, 1);
      const startOffset = firstDay.getDay();
      const jumlahHari = new Date(y, m + 1, 0).getDate();
      for (let i = 0; i < startOffset; i++) grid.appendChild(el("div", { class: "bm-calendar-cell empty" }));
      for (let d = 1; d <= jumlahHari; d++) {
        const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        let kelas = "bm-calendar-cell";
        if (iso === mulai || iso === selesai) kelas += " selected";
        else if (mulai && selesai && iso > mulai && iso < selesai) kelas += " in-range";
        const cell = el("button", { type: "button", class: kelas }, String(d));
        cell.addEventListener("click", () => {
          if (!mulai || (mulai && selesai)) {
            mulai = iso; selesai = null;
          } else if (iso < mulai) {
            mulai = iso;
          } else {
            selesai = iso;
          }
          perbaruiLabel();
          if (mulai && selesai) {
            if (onChange) onChange(mulai, selesai);
            tutupPopover();
          } else {
            renderIsiPopover(pop);
          }
        });
        grid.appendChild(cell);
      }
      pop.appendChild(grid);

      const footer = el("div", { class: "drp-footer" });
      const btnBersihkan = el("button", { type: "button", class: "text-link-aksi" }, "Bersihkan");
      btnBersihkan.addEventListener("click", () => {
        mulai = null; selesai = null;
        perbaruiLabel();
        if (onChange) onChange(null, null);
        tutupPopover();
      });
      footer.appendChild(btnBersihkan);
      pop.appendChild(footer);
    }

    function bukaPopover() {
      tutupPopover();
      const pop = el("div", { class: "drp-popover" });
      renderIsiPopover(pop);
      document.body.appendChild(pop);
      const rect = trigger.getBoundingClientRect();
      let left = rect.left;
      if (left + pop.offsetWidth > window.innerWidth - 8) left = window.innerWidth - pop.offsetWidth - 8;
      if (left < 8) left = 8;
      let top = rect.bottom + 4;
      if (top + pop.offsetHeight > window.innerHeight - 8) top = rect.top - pop.offsetHeight - 4;
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
      // setTimeout 0: klik yang MEMBUKA popover ini masih "in-flight" ke
      // document saat baris ini jalan -- pola sama seperti bukaMenuAksi().
      setTimeout(() => {
        document.addEventListener("click", klikLuar);
        window.addEventListener("scroll", tutupPopover, true);
      }, 0);
    }

    trigger.addEventListener("click", (e) => { e.stopPropagation(); bukaPopover(); });

    return {
      el: trigger,
      getValue() { return { mulai: mulai || "", selesai: selesai || "" }; },
      // REDESAIN Rekap Transaksi Barber: set nilai awal (default periode
      // bulan berjalan) supaya trigger langsung tampil terisi ("1 Des - 31
      // Des 2026") begitu kartu dibuka, bukan "Pilih periode" -- dipakai
      // khusus kartu Barber yang kartu Filter Bulan/Tahun-nya sudah
      // dihapus (lihat rekap.js::renderTransaksi()).
      setValue(mulaiBaru, selesaiBaru) { mulai = mulaiBaru || null; selesai = selesaiBaru || null; perbaruiLabel(); },
      clear() { mulai = null; selesai = null; perbaruiLabel(); },
    };
  }

  // ============ Dropdown Modern (PERMINTAAN Owner, dipakai POS untuk
  // pilih Barber) ============ Single-select, daftar pilihan langsung
  // terlihat begitu dibuka (bukan native <select>), item aktif ditandai
  // highlight + ikon centang, tertutup otomatis setelah satu pilihan
  // diklik (dengan transisi), atau saat klik di luar panel. Posisi/ukuran
  // menyesuaikan sendiri lewat CSS (lihat .mugen-dropdown-* di
  // style.css) -- SAMA PERSIS prinsip layout numkeypad di atas (lebar
  // konsisten, tidak dipaksa breakpoint per perangkat).
  function dropdownSelect(daftarOpsi, { value = null, placeholder = "-- Pilih --", onChange } = {}) {
    let opsi = daftarOpsi;
    let current = value;
    let terbuka = false;
    let pointerdownLuar = null;

    const labelEl = el("span", { class: "mugen-dropdown-trigger-label" }, placeholder);
    const trigger = el("button", { type: "button", class: "mugen-dropdown-trigger" }, [
      labelEl, el("span", { class: "mugen-dropdown-chevron" }, "⌄"),
    ]);
    const panel = el("div", { class: "mugen-dropdown-panel" });
    const wrap = el("div", { class: "mugen-dropdown" }, [trigger, panel]);

    function labelUntuk(v) {
      const found = opsi.find((o) => o.value === v);
      return found ? found.label : placeholder;
    }

    function renderTrigger() {
      labelEl.textContent = current == null ? placeholder : labelUntuk(current);
      trigger.classList.toggle("has-value", current != null);
    }

    function renderPanel() {
      panel.innerHTML = "";
      if (!opsi.length) {
        panel.appendChild(el("div", { class: "mugen-dropdown-empty" }, "Tidak ada pilihan."));
        return;
      }
      for (const o of opsi) {
        const aktif = o.value === current;
        const item = el("button", {
          type: "button", class: "mugen-dropdown-option" + (aktif ? " selected" : ""),
        }, [
          el("span", {}, o.label),
          el("span", { class: "mugen-dropdown-check" }, "✓"),
        ]);
        item.addEventListener("click", () => {
          current = o.value;
          renderTrigger();
          tutup();
          if (typeof onChange === "function") onChange(current);
        });
        panel.appendChild(item);
      }
    }

    function buka() {
      if (terbuka) return;
      terbuka = true;
      renderPanel();
      wrap.classList.add("open");
      pointerdownLuar = (e) => { if (!wrap.contains(e.target)) tutup(); };
      setTimeout(() => document.addEventListener("pointerdown", pointerdownLuar, true), 0);
    }
    function tutup() {
      if (!terbuka) return;
      terbuka = false;
      wrap.classList.remove("open");
      if (pointerdownLuar) document.removeEventListener("pointerdown", pointerdownLuar, true);
      pointerdownLuar = null;
    }
    trigger.addEventListener("click", () => (terbuka ? tutup() : buka()));
    renderTrigger();

    return {
      el: wrap,
      getValue: () => current,
      setValue(v) { current = v; renderTrigger(); if (terbuka) renderPanel(); },
      setOptions(baru) { opsi = baru; renderTrigger(); if (terbuka) renderPanel(); },
    };
  }

  function themeSwitch() {
    const input = el("input", { type: "checkbox" });
    input.checked = MugenTheme.current() === "gelap";
    const label = el("label", { class: "theme-switch" }, [
      input,
      el("span", { class: "theme-switch-track" }),
      el("span", { class: "theme-switch-thumb" }),
    ]);
    input.addEventListener("change", () => {
      MugenTheme.setTema(input.checked ? "gelap" : "terang");
    });
    return label;
  }

  return {
    formatRupiah, formatRupiahAtauStrip, parseAngka, nilaiTampilAngka, bacaAngkaWajib, bacaRupiahWajib, formatTanggal, namaBulan, namaTanggalIndo, namaFileAman, toast, el, buildTable,
    serviceCell, keteranganCell, offlineBanner, progressRing, showLoading, hideLoading, withLoading,
    themeSwitch, confirmModal, infoModal, bukaMenuAksi, tombolAksi, buatNomorTransaksi,
    skeleton, refreshInto, withButtonLoading, tabs, emptyState, errorState, pageTitle, ambilQueryHash, buatPaginasi,
    loadingRing, pindahkanLoadingKeSamping,
    isoHariIniWib, tambahHariWib, awalBulanWib, bankLogoBadge, bankNamaLengkap, qrisGatewayFrame, qrisBlok, qrisTahan, qrisSorot, qrisKartuGateway, qrisBarisAman,
    attachNumericKeypad, dropdownSelect, selectIcon, pilPeriode, pilPeriodeDasar, pilSelect, dateRangePicker, morphDariTombol, accordionCard,
  };
})();
