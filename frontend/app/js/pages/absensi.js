// pages/absensi.js — Modul BARU: Absensi (GPS Check In/Out Geofencing).
// Berdiri sendiri -- TIDAK terhubung ke Izin & Cuti/Barber Holiday sama
// sekali (keputusan eksplisit Owner). Barber: self-service Check In/Out +
// riwayat sendiri (lihat renderBarberView). Owner/Admin: daftar
// semua barber + Laporan (Export PDF/Excel) + Log Audit (investigasi Fake
// GPS) -- lihat renderAdminView. Perlindungan sebenarnya tetap di backend
// (routers/attendance.py) -- "Semua validasi dilakukan di backend. Frontend
// hanya menampilkan hasil validasi."

const PageAbsensi = (() => {
  const LABEL_STATUS = {
    belum_check_in: "Belum Check In", sedang_bekerja: "Sedang Bekerja",
    sudah_check_out: "Sudah Check Out", tidak_check_in: "Tidak Check In",
    tidak_check_out: "Tidak Check Out",
  };
  const LABEL_KETEPATAN = { tepat_waktu: "Tepat Waktu", terlambat: "Terlambat" };

  // BUGFIX PERFORMA (diminta Owner): pindah ke menu lain lalu kembali ke
  // Absensi TIDAK PERLU loading ulang -- DOM admin view yang sudah
  // dibangun (termasuk seluruh data yang sudah dimuat) disimpan di sini
  // dan dipasang ulang apa adanya, BUKAN dibangun dari nol lagi. Modul ini
  // (seperti modul halaman lain) hanya dimuat SEKALI oleh page_loader.js
  // seumur hidup tab browser (lihat ensure() di sana -- window[globalName]
  // dicek lebih dulu), jadi variabel di sini otomatis bertahan selintas
  // navigasi apa pun SELAMA tab browser ini belum ditutup/di-refresh (F5).
  // _cacheUserId dicek supaya kalau user LAIN login di tab yang sama
  // setelah logout (logout TIDAK me-reload halaman, lihat nav.js --
  // hanya location.hash = "#/login"), cache otomatis dianggap basi dan
  // dibangun ulang -- TIDAK butuh nav.js/state.js tahu soal modul ini
  // sama sekali.
  let _cacheAdminDom = null;
  let _cacheUserId = null;
  // BUGFIX (dilaporkan Owner: "Dashboard Absensi tidak menyuntikkan data
  // diam-diam, Hadir masih 0 walau sudah ada yang Check In, harus refresh
  // penuh baru muncul"): cache DOM di atas membuat render() TIDAK PERNAH
  // memanggil ulang loadList() begitu adminRoot sudah
  // pernah dibangun sekali -- cocok untuk tab Pengaturan/Kuota Cuti/Log
  // Audit (jarang berubah), TAPI salah untuk kartu "Hadir/Belum Hadir/dst"
  // (dashboard) dan tabel "Daftar Absensi" -- keduanya agregat lintas
  // SEMUA barber, berubah tiap kali ada yang Check In/Out dari device lain
  // (BUKAN cuma reaksi atas aksi akun yang login sendiri, beda dari kasus
  // _cacheBarberDom di bawah yang memang cuma data MILIK SATU barber).
  // Disimpan di sini oleh renderAdminView() (closure atas loadList()
  // miliknya) supaya render() bisa memanggilnya ulang SETIAP
  // kali cache dipakai ulang, tanpa membangun ulang seluruh DOM.
  let _cacheAdminRefresh = null;

  // PERMINTAAN OWNER (REVISI): pola SAMA PERSIS seperti _cacheAdminDom di
  // atas, tapi untuk role barber -- status Check In/Out hari ini, riwayat,
  // ringkasan bulan, dkk (lihat renderBarberView()) TIDAK dibangun ulang
  // tiap pindah menu lalu kembali ke Absensi. Data terbaru (mis. status
  // Check In barber ITU SENDIRI setelah benar-benar Check In) tetap
  // langsung ter-update SAAT aksinya sendiri (lihat renderBarberView() --
  // tombol Check In/Out memanggil load() ulang secara eksplisit setelah
  // sukses, memperbarui _cacheBarberDom yang SAMA di tempat karena itu
  // elemen DOM live yang sama, bukan salinan) -- yang TIDAK lagi otomatis
  // ter-update HANYA perubahan dari LUAR aksi barber ini sendiri (jarang
  // terjadi untuk data milik satu barber), sampai halaman di-refresh (F5).
  let _cacheBarberDom = null;
  let _cacheBarberUserId = null;

  function badgeStatus(row) {
    const status = row.status;
    let cls = "badge";
    // BUGFIX (ditemukan saat uji Playwright redesign ini -- bukan regresi
    // dari redesign, PRE-EXISTING): "sudah_check_out" sebelumnya TIDAK
    // dapat class warna apa pun (badge polos abu-abu), padahal secara
    // semantik statusnya SAMA (berhasil/hijau) dengan "sedang_bekerja" --
    // ditambahkan di sini supaya konsisten dengan badgeStatusRiwayat() di
    // bawah (sudah lebih dulu benar) dan dengan standar warna "hijau utk
    // status berhasil" yang diminta. Tidak mengubah baris/warna status lain.
    if (status === "sedang_bekerja" || status === "sudah_check_out") cls += " badge-success";
    else if (status === "tidak_check_in" || status === "tidak_check_out") cls += " badge-danger";
    else if (status === "belum_check_in") cls += " badge-libur";
    let label = LABEL_STATUS[status] || status || "-";
    if (status === "sedang_bekerja" && row.check_in_status) label += ` (${LABEL_KETEPATAN[row.check_in_status] || row.check_in_status})`;
    return MugenUI.el("span", { class: cls }, label);
  }

  // REDESIGN UI/UX Absensi Barber (PERMINTAAN Owner, ikuti foto referensi
  // "Riwayat Absensi Saya" -- "Terlambat: kuning/oranye jika status atau
  // keterangan tersebut memang tersedia"): KLON badgeStatus() di atas
  // (BUKAN mengubah badgeStatus() itu sendiri -- fungsi itu SHARED dengan
  // tabel Owner/Admin di renderAdminView(), "tampilan role lain SAMA
  // SEKALI tidak disentuh") -- dipakai HANYA di kartu riwayat milik
  // Barber sendiri (loadHistory() di bawah). row.check_in_status
  // ("terlambat"/"tepat_waktu") SUDAH ada di data API (SELECT l.* --
  // kolom asli attendance_logs, bukan field baru) untuk SEMUA baris
  // (bukan cuma "sedang_bekerja"), jadi anotasi+warna oranye di sini murni
  // memanfaatkan data yang sudah difetch, bukan data/logika baru.
  function badgeStatusRiwayat(row) {
    const status = row.status;
    const terlambat = row.check_in_status === "terlambat" && (status === "sedang_bekerja" || status === "sudah_check_out");
    let cls = "badge";
    if (terlambat) cls += " badge-warning";
    else if (status === "sedang_bekerja" || status === "sudah_check_out") cls += " badge-success";
    else if (status === "tidak_check_in" || status === "tidak_check_out") cls += " badge-danger";
    else if (status === "belum_check_in") cls += " badge-libur";
    let label = LABEL_STATUS[status] || status || "-";
    if (terlambat) label += " (Terlambat)";
    return MugenUI.el("span", { class: cls }, label);
  }

  function jamDariIso(v) {
    if (!v) return "-";
    return v.length >= 16 ? v.slice(11, 16) : v;
  }

  // REDESIGN UI/UX Absensi Barber (ikuti foto referensi): "Rabu, 24
  // Desember 2026" -- MugenUI.namaTanggalIndo() yang sudah ada TIDAK
  // menyertakan nama hari, jadi ditambah di sini. Dibuat dari Date LOKAL
  // jam 12 siang (pola SAMA PERSIS MugenUI.tambahHariWib()) supaya nama
  // hari yang dihasilkan konsisten dengan tanggal aslinya, aman dari
  // pergeseran akibat DST/zona waktu apa pun.
  function _namaHariTanggal(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-").map(Number);
    const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
    const dt = new Date(y, m - 1, d, 12);
    return `${HARI[dt.getDay()]}, ${MugenUI.namaTanggalIndo(iso)}`;
  }

  // REDESIGN UI/UX Absensi Barber (ikuti foto referensi "Riwayat Absensi
  // Saya"): chip tanggal kiri kartu ("Rab 24 Des") -- singkatan hari 3
  // huruf + tanggal + singkatan bulan 3 huruf, dari Date LOKAL jam 12
  // siang (pola sama _namaHariTanggal() di atas).
  function _tglChipParts(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const HARI3 = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
    const dt = new Date(y, m - 1, d, 12);
    return { hari: HARI3[dt.getDay()], tanggal: d, bulan: MugenUI.namaBulan(m).slice(0, 3) };
  }

  function durasiText(menit) {
    if (menit === null || menit === undefined) return "-";
    const jam = Math.floor(menit / 60), sisa = menit % 60;
    return `${jam}j ${sisa}m`;
  }

  // RESTYLE tabel Daftar Absensi Owner/Admin: "Sel, 26 Des 2026" dan
  // "9 jam 59 menit" (helper TERPISAH -- durasiText()/formatTanggal() di atas
  // dipakai juga oleh tampilan lain dan TIDAK diubah).
  function _tglSingkatHari(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-").map(Number);
    const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
    const BLN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    const dt = new Date(y, m - 1, d, 12);
    return `${HARI[dt.getDay()]}, ${String(d).padStart(2, "0")} ${BLN[m - 1]} ${y}`;
  }
  function durasiPanjang(menit) {
    if (menit === null || menit === undefined) return "-";
    const jam = Math.floor(menit / 60), sisa = menit % 60;
    return jam ? `${jam} jam ${sisa} menit` : `${sisa} menit`;
  }
  function pilStatusAbsensi(row) {
    const status = row.status;
    let tingkat = "abu";
    let ikon = MugenIcons.clock;
    if (status === "sedang_bekerja") { tingkat = "hijau"; ikon = MugenIcons.putarLingkaran; }
    else if (status === "sudah_check_out") { tingkat = "hijau"; ikon = MugenIcons.statusCheck; }
    else if (status === "tidak_check_in" || status === "tidak_check_out") { tingkat = "merah"; ikon = MugenIcons.xCircle; }
    let label = LABEL_STATUS[status] || status || "-";
    if (status === "sedang_bekerja" && row.check_in_status) label += ` (${LABEL_KETEPATAN[row.check_in_status] || row.check_in_status})`;
    return MugenUI.el("span", { class: `ab-pil ab-pil--${tingkat}` }, [
      MugenUI.el("span", { class: "ab-pil-ikon", html: ikon }), label]);
  }

  // FITUR Limit Keterlambatan & Pulang Lebih Awal (120 menit/bulan,
  // masing-masing) -- sisa limit <= ambang_peringatan_menit (dari API,
  // default 40) ditampilkan ikon warning + teks merah (badge-danger,
  // konsisten dengan status "Tidak Check In/Out").
  function formatSisaLimit(menit, ambang) {
    const teks = `${menit} menit`;
    if (menit <= (ambang ?? 40)) {
      return MugenUI.el("span", { class: "badge badge-danger" }, `⚠️ ${teks}`);
    }
    return MugenUI.el("span", {}, teks);
  }

  // Keterangan yang terjadi SAAT limit bulanan sudah habis (teks dari
  // backend memuat suffix "... sudah habis", lihat hitung_ringkasan_bulan())
  // ditandai ikon warning + teks merah -- konsisten dengan formatSisaLimit().
  function keteranganText(list) {
    if (!list || !list.length) return "-";
    return MugenUI.el("div", {}, list.map((teks) => {
      const habis = teks.includes("sudah habis");
      return MugenUI.el("div", {
        class: habis ? "mugen-keterangan-alert" : "", style: habis ? "color:var(--danger);" : "",
      }, habis ? `⚠️ ${teks}` : teks);
    }));
  }

  const LABEL_JENIS_KOREKSI = { check_in: "Check In", check_out: "Check Out" };
  function badgeStatusKoreksi(status) {
    const label = status === "disetujui" ? "Disetujui" : status === "ditolak" ? "Ditolak" : "Pending";
    return MugenUI.el("span", { class: "badge" + (status === "disetujui" ? " badge-success" : status === "ditolak" ? " badge-danger" : " badge-warning") }, label);
  }

  // PERMINTAAN OWNER: Ajukan Koreksi Absensi (sisi barber) sama seperti
  // Simpan Transaksi (input_data.js) -- jangan tunggu server, supaya tidak
  // "loading" tiap kirim. Jaring pengaman localStorage per-user yang sama
  // persis (lihat catatan lengkap di input_data.js::bacaPendingTransaksi()).
  function kunciPendingKoreksiAbsensi(userId) {
    return `mugen_pending_koreksi_absensi_user_${userId}`;
  }
  function bacaPendingKoreksiAbsensi(userId) {
    try {
      return JSON.parse(localStorage.getItem(kunciPendingKoreksiAbsensi(userId)) || "[]");
    } catch (e) {
      return [];
    }
  }
  function tulisPendingKoreksiAbsensi(userId, daftar) {
    try {
      localStorage.setItem(kunciPendingKoreksiAbsensi(userId), JSON.stringify(daftar));
    } catch (e) {
      // localStorage penuh/diblokir -- biarkan, jaring pengamannya saja yang tidak aktif.
    }
  }

  // Geolocation Promise-based, enableHighAccuracy + maximumAge:0 (ANTI FAKE
  // GPS: selalu ambil lokasi TERBARU dari perangkat, TIDAK PERNAH menerima
  // koordinat cache) -- backend TETAP memvalidasi ulang semuanya, ini murni
  // supaya frontend mengambil sinyal GPS sebaik mungkin sebelum dikirim.
  function ambilLokasi() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("Perangkat/browser ini tidak mendukung Geolocation."));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(pos.coords),
        (err) => {
          let pesan = "Gagal mengambil lokasi.";
          if (err.code === err.PERMISSION_DENIED) pesan = "Izin lokasi ditolak. Aktifkan izin lokasi untuk Check In/Check Out.";
          else if (err.code === err.POSITION_UNAVAILABLE) pesan = "Lokasi tidak tersedia. Pastikan GPS aktif.";
          else if (err.code === err.TIMEOUT) pesan = "Waktu pengambilan lokasi habis. Coba lagi.";
          reject(new Error(pesan));
        },
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
      );
    });
  }

  // REDESIGN UI/UX (PERMINTAAN Owner: "harus 1 layar full seperti gambar
  // contoh") -- SEBELUMNYA kartu "Sisa Limit Bulan Ini" pakai progress ring
  // besar (150px) berdampingan, memakan ruang vertikal sangat banyak
  // sehingga tab "Absensi" tidak muat satu layar. Diganti baris ringkas
  // (ikon+label kiri, pill angka menit kanan) sesuai foto referensi --
  // nilai/ambang peringatan (habis <= ambang) SAMA PERSIS logika lama,
  // murni tampilan yang jauh lebih pendek.
  function limitRow(ikon, label, sisa, batas, ambang) {
    const habis = sisa <= (ambang ?? 40);
    return MugenUI.el("div", { class: "absensi-limit-row" }, [
      MugenUI.el("div", { class: "absensi-limit-row-left" }, [
        MugenUI.el("span", { class: "absensi-limit-row-icon icon-chip--rivoir", html: ikon }),
        MugenUI.el("span", { class: "absensi-limit-row-label" }, label),
      ]),
      MugenUI.el("span", { class: "absensi-limit-pill " + (habis ? "habis" : "ok") }, `${sisa} menit`),
    ]);
  }

  // FITUR Uang Harian Dinamis Berdasarkan Absensi: render breakdown transparan
  // (respons GET /api/uang-harian-dinamis/breakdown) jadi daftar baris
  // label-nilai, dipakai lewat MugenUI.infoModal() -- format mengikuti contoh
  // "Uang Harian Dasar / Toleransi / Limit bulanan / Mode / Potongan / Uang
  // Harian Final" yang diminta Owner.
  function _barisBreakdown(label, value) {
    return MugenUI.el("div", { style: "display:flex;justify-content:space-between;gap:16px;padding:4px 0;" }, [
      MugenUI.el("span", { class: "subtitle" }, label),
      MugenUI.el("span", { style: "font-weight:600;" }, value),
    ]);
  }

  function tampilkanBreakdown(b) {
    const baris = [_barisBreakdown("Uang Harian Dasar", MugenUI.formatRupiah(b.uang_harian_dasar))];

    // PERMINTAAN OWNER: Tenant yang sudah opt-in Uang Harian Dinamis, tapi
    // tanggal ini TIDAK punya Absensi check-in+check-out LENGKAP (tidak
    // ada baris sama sekali, ATAU cuma salah satu) -- Uang Harian MUTLAK
    // Rp0 (backend: uang_harian_dinamis_db.py::_hasil_absensi_tidak_lengkap()),
    // TIDAK lagi fallback ke sistem lama berbasis jumlah service.
    if (b.absensi_tidak_lengkap) {
      baris.push(MugenUI.el("div", { class: "subtitle", style: "padding:6px 0;" },
        b.sumber === "tidak_ada_absensi"
          ? "Tidak ada catatan Check In maupun Check Out untuk tanggal ini -- Uang Harian Rp0 sampai barber mengajukan Koreksi Absensi dan disetujui."
          : "Catatan Absensi tanggal ini tidak lengkap (cuma Check In atau cuma Check Out saja) -- Uang Harian Rp0 sampai Koreksi Absensi diajukan dan disetujui."));
      baris.push(_barisBreakdown("Potongan Final", `${b.potongan_persen}%`));
      baris.push(MugenUI.el("div", { style: "border-top:1px solid var(--border);margin:8px 0;" }));
      baris.push(_barisBreakdown("Uang Harian Final", MugenUI.formatRupiah(b.uang_harian_final)));
      return MugenUI.el("div", { style: "min-width:280px;" }, baris);
    }

    // PERBAIKAN (feedback Owner): Tenant yang BELUM opt-in Uang Harian
    // Dinamis sama sekali tetap memakai sistem lama (murni jumlah
    // service) -- dikenali di sini dari TIDAK adanya `b.keterlambatan`.
    const pakaiSistemLama = !b.keterlambatan;
    if (pakaiSistemLama) {
      baris.push(_barisBreakdown("Service (sistem lama)", `${b.service.jumlah} / ${b.service.minimal}`));
      baris.push(_barisBreakdown("Syarat Service", b.service.terpenuhi ? "✓ Terpenuhi" : "✕ Tidak Terpenuhi"));
    } else {
      const jenis = [["Keterlambatan", b.keterlambatan], ["Pulang Lebih Awal", b.pulang_awal]];
      for (const [label, j] of jenis) {
        if (!j.gunakan_toleransi && !j.gunakan_limit) continue;
        baris.push(_barisBreakdown(label, `${j.menit} menit`));
        if (j.gunakan_toleransi) {
          baris.push(_barisBreakdown("Toleransi", `${j.toleransi_menit} menit`));
          baris.push(_barisBreakdown("Toleransi", j.toleransi_dilanggar ? "✕ Dilanggar" : "✓ Tidak Dilanggar"));
        }
        if (j.gunakan_limit) {
          baris.push(_barisBreakdown("Limit Bulanan", j.limit_lampaui ? "✕ Sudah Habis" : "✓ Masih Tersedia"));
        }
        baris.push(_barisBreakdown(`Potongan (${label})`, `${j.potongan_persen}%`));
      }
      if (b.service.mode !== "TIDAK_DIGUNAKAN") {
        baris.push(_barisBreakdown("Service", `${b.service.jumlah} / ${b.service.minimal}`));
        baris.push(_barisBreakdown("Service", b.service.terpenuhi ? "✓ Terpenuhi" : "✕ Tidak Terpenuhi"));
        if (!b.service.terpenuhi) {
          baris.push(_barisBreakdown("Mode Service", b.service.mode === "SYARAT" ? "Syarat (mutlak)" : "Potongan"));
        }
      }
    }

    baris.push(_barisBreakdown("Potongan Final", `${b.potongan_persen}%`));
    baris.push(MugenUI.el("div", { style: "border-top:1px solid var(--border);margin:8px 0;" }));
    baris.push(_barisBreakdown("Uang Harian Final", MugenUI.formatRupiah(b.uang_harian_final)));
    return MugenUI.el("div", { style: "min-width:280px;" }, baris);
  }

  // ================= FITUR Running Text Info Cuti (User Barber) =================
  // Diambil dari data izin_cuti SUNGGUHAN (GET /api/izin-cuti/marquee, lihat
  // izin_cuti_db.py::get_info_cuti_marquee() -- endpoint & logika BARU,
  // TIDAK mengubah endpoint/logika izin_cuti yang sudah ada) -- BUKAN
  // dummy/hardcode. Kosong = elemen ini TIDAK PERNAH ditambahkan ke DOM
  // sama sekali (bukan disembunyikan lewat CSS). Auto-refresh: fetch ulang
  // SETIAP kali halaman Absensi dirender (navigasi SPA) -- SENGAJA TIDAK
  // pakai setInterval polling (lihat izin_notif.js: Owner sudah eksplisit
  // menolak polling periodik untuk domain izin_cuti demi hemat request
  // backend), konsisten dengan trade-off yang sama yang sudah diterima
  // Owner di seluruh fitur Izin & Cuti.
  function _formatRentangCuti(mulaiIso, selesaiIso) {
    const [ym, mm, dm] = mulaiIso.split("-").map(Number);
    const [ys, ms, ds] = selesaiIso.split("-").map(Number);
    if (mulaiIso === selesaiIso) return MugenUI.namaTanggalIndo(mulaiIso);
    if (ym === ys && mm === ms) return `${dm}–${ds} ${MugenUI.namaBulan(mm)} ${ym}`;
    if (ym === ys) return `${dm} ${MugenUI.namaBulan(mm)} – ${ds} ${MugenUI.namaBulan(ms)} ${ym}`;
    return `${MugenUI.namaTanggalIndo(mulaiIso)} – ${MugenUI.namaTanggalIndo(selesaiIso)}`;
  }

  function _teksInfoCuti(item) {
    const rentang = _formatRentangCuti(item.tanggal_mulai, item.tanggal_selesai);
    if (item.status === "sedang_cuti") return `Sedang Cuti: ${item.nama_barber} sedang cuti ${rentang}`;
    return `Pengajuan Cuti: ${item.nama_barber} mengajukan cuti ${rentang}`;
  }

  function _buatSalinanMarquee(items, ariaHidden) {
    const copy = MugenUI.el("div", { class: "mugen-cuti-marquee-copy" });
    if (ariaHidden) copy.setAttribute("aria-hidden", "true");
    items.forEach((item, i) => {
      const seg = MugenUI.el("span", { class: "mugen-cuti-marquee-seg" }, _teksInfoCuti(item));
      copy.appendChild(seg);
      if (i < items.length - 1) copy.appendChild(MugenUI.el("span", { class: "mugen-cuti-marquee-sep" }, "•"));
    });
    return copy;
  }

  async function renderCutiMarquee(root) {
    let items;
    try {
      items = await MugenApi.get("/api/izin-cuti/marquee");
    } catch (e) {
      return; // gagal diam-diam -- info tambahan, tidak boleh menghalangi halaman Absensi utama
    }
    if (!items || !items.length) return; // tidak ada cuti/pengajuan -- komponen TIDAK dirender sama sekali

    const wrap = MugenUI.el("div", { class: "mugen-cuti-marquee", role: "status", "aria-label": "Info cuti barber" });
    // Separator antar-item DI DALAM satu salinan (bukan di antara dua
    // salinan) -- kalau tidak, dua salinan berdempetan tanpa jarak visual
    // tepat di titik sambungan loop.
    const sepAkhir = MugenUI.el("span", { class: "mugen-cuti-marquee-sep" }, "•");
    const salinan1 = _buatSalinanMarquee(items, false);
    salinan1.appendChild(sepAkhir);
    const salinan2 = _buatSalinanMarquee(items, true);
    const track = MugenUI.el("div", { class: "mugen-cuti-marquee-track" }, [salinan1, salinan2]);
    wrap.appendChild(track);
    root.appendChild(wrap);

    // Kecepatan konstan (~55px/detik) berapa pun jumlah/panjang teksnya --
    // durasi dihitung dari lebar SATU salinan (scrollWidth track / 2)
    // supaya animasi tidak terasa "buru-buru" saat teks sedikit atau
    // "lambat sekali" saat teks banyak. Diukur SETELAH elemen benar-benar
    // ada di DOM (perlu layout nyata untuk scrollWidth yang akurat).
    requestAnimationFrame(() => {
      const lebarSatuSalinan = track.scrollWidth / 2;
      const px_per_detik = 55;
      const durasi = Math.max(8, lebarSatuSalinan / px_per_detik);
      track.style.setProperty("--mugen-marquee-duration", `${durasi}s`);
    });
  }

  // KOREKSI Owner: kartu "Sisa Kuota" DIPINDAH dari halaman Izin & Cuti ke
  // sini (Absensi, khusus barber sendiri) -- sekarang DUA kartu: Izin+Cuti
  // (gabungan, izin_cuti_db.py, periode Owner-editable) dan Libur (reset
  // per BULAN KALENDER, kuota_libur_db.py, TIDAK ikut periode Izin&Cuti).
  // Kartu berubah merah (class "card-danger") begitu kuotanya sendiri
  // habis -- kalau KEDUA kuota itu sama-sama habis, KEDUA kartu otomatis
  // merah bersamaan (masing-masing dicek independen, tidak perlu logika
  // gabungan tambahan). Kartu Libur menampilkan keterangan tambahan saat
  // habis (kelebihan otomatis diambil dari kuota Izin & Cuti berikutnya).
  async function renderSaldoKuota(root) {
    let saldo;
    try {
      saldo = await MugenApi.get("/api/izin-cuti/saldo");
    } catch (e) {
      return; // gagal diam-diam -- kartu ini murni informasi tambahan, bukan penghalang
    }
    if (!saldo) return;
    const gabunganAktif = saldo.aktif && saldo.kuota_gabungan != null;
    const liburAktif = saldo.libur && saldo.libur.aktif;
    if (!gabunganAktif && !liburAktif) return;

    // REDESIGN UI/UX (PERMINTAAN Owner: "harus 1 layar full seperti gambar
    // contoh") -- SEBELUMNYA dibungkus kartu "Sisa Kuota" tersendiri + tiap
    // tile punya header ikon+judul (30px) + baris "Periode: ..." sendiri,
    // cukup tinggi. Foto referensi menampilkan 2 tile ringkas berdampingan
    // TANPA kartu pembungkus luar (ikon+label kecil jadi satu baris, angka
    // besar, subjudul singkat "Hari terpakai") -- grid 2 kolom TETAP (bukan
    // auto-fit) supaya selalu berdampingan walau di layar HP sempit. Field/
    // perhitungan (terpakai/kuota_gabungan, dst) SAMA PERSIS, murni tampilan.
    const grid = MugenUI.el("div", { class: "grid-cards absensi-kuota-grid", style: "grid-template-columns:1fr 1fr;" });
    grid.style.order = "3"; // lihat catatan urutan CSS flex di awal render()

    if (gabunganAktif) {
      const habis = saldo.sisa_gabungan <= 0;
      // PERMINTAAN OWNER: tampilkan TERPAKAI/kuota (bukan sisa/kuota) --
      // konsisten dengan kartu Libur di bawah (0/5 makin naik ke 5/5 saat
      // habis), bukan makin turun ke 0.
      const terpakai = saldo.kuota_gabungan - saldo.sisa_gabungan;
      const anak = [
        MugenUI.el("div", { class: "absensi-kuota-head" }, [
          MugenUI.el("span", { class: "absensi-limit-row-icon icon-chip--rivoir", html: MugenIcons.calendar }),
          MugenUI.el("span", { class: "absensi-kuota-label" }, "Izin + Cuti"),
        ]),
        MugenUI.el("div", { class: "big-number" }, `${terpakai} / ${saldo.kuota_gabungan} hari`),
        MugenUI.el("div", { class: "subtitle" }, "Hari terpakai"),
      ];
      grid.appendChild(MugenUI.el("div", { class: "card absensi-kuota-tile" + (habis ? " card-danger" : " absensi-kuota-card") }, anak));
    }
    if (liburAktif) {
      const habis = saldo.libur.sisa <= 0;
      const anak = [
        MugenUI.el("div", { class: "absensi-kuota-head" }, [
          MugenUI.el("span", { class: "absensi-limit-row-icon icon-chip--green2", html: MugenIcons.sun }),
          MugenUI.el("span", { class: "absensi-kuota-label" }, "Libur"),
        ]),
        MugenUI.el("div", { class: "big-number" }, `${saldo.libur.terpakai} / ${saldo.libur.kuota} hari`),
        MugenUI.el("div", { class: "subtitle" }, "Hari terpakai"),
      ];
      if (habis) {
        anak.push(MugenUI.el("div", { class: "subtitle" },
          "Kuota Libur bulan ini sudah habis -- Tandai Libur berikutnya otomatis dicatat sebagai Cuti."));
      }
      grid.appendChild(MugenUI.el("div", { class: "card absensi-kuota-tile" + (habis ? " card-danger" : " absensi-kuota-card libur") }, anak));
    }
    root.appendChild(grid);

    // Snapshot HISTORIS (mis. migrasi Agustus 2026) -- murni catatan, HANYA
    // tampil kalau ada baris (kebanyakan tenant TIDAK akan punya apa pun
    // di sini, lihat izin_cuti_migrasi.py).
    try {
      const saldoAwal = await MugenApi.get("/api/izin-cuti/saldo-awal");
      if (saldoAwal && saldoAwal.length > 0) {
        const cardAwal = MugenUI.el("div", { class: "card" });
        cardAwal.appendChild(MugenUI.el("h2", {}, "Riwayat Saldo Sebelumnya"));
        for (const s of saldoAwal) {
          cardAwal.appendChild(MugenUI.el("div", { class: "subtitle" },
            `${s.jenis === "cuti" ? "Cuti" : "Izin"}: ${s.saldo_hari} hari (per ${s.berlaku_sampai}, sebelum sistem kuota periode aktif)`));
        }
        root.appendChild(cardAwal);
      }
    } catch (e) { /* murni informasi tambahan -- gagal diam-diam */ }
  }

  // ================= BARBER: Check In/Out + Riwayat milik sendiri =================
  // REVISI UI/UX (PERMINTAAN Owner): tampilan Barber sebelumnya SATU
  // halaman panjang (semua kartu ditumpuk) -- sekarang dipecah jadi 3 tab
  // ("Absensi", "Riwayat Koreksi Saya", "Riwayat Absensi Saya"), pola tab
  // SAMA PERSIS renderAdminView() di bawah (lihat tabItems/tabsWidget di
  // sana): murni perubahan TATA LETAK, SEMUA data tetap dimuat SEKALI di
  // awal seperti sebelumnya (tab tinggal menyembunyikan/menampilkan panel
  // via display:none), TIDAK ADA fetch ulang saat pindah tab, dan TIDAK
  // ADA perubahan ke endpoint/aturan absensi apa pun. Tampilan role lain
  // (renderAdminView()) SAMA SEKALI tidak disentuh.
  async function renderBarberView(root) {
    // REDESIGN UI/UX Absensi Barber (PERMINTAAN Owner, ikuti 3 foto
    // referensi): tab ikon+label dengan pill aktif ungu, pola SAMA PERSIS
    // ".pos-tabs-wrap" (redesign POS, sesi sebelumnya) -- MugenUI.tabs()
    // SENDIRI TIDAK diubah, `key` tetap string biasa, logika switch-panel
    // di bawah TIDAK berubah sama sekali. Label PILL tab di sini sengaja
    // dipersingkat ("Riwayat Koreksi"/"Riwayat Absensi", TANPA akhiran
    // "Saya") mengikuti foto referensi persis -- supaya 3 tab + ikon tetap
    // muat satu baris di layar HP sempit tanpa terpotong/scroll. Judul
    // LENGKAP "Riwayat Koreksi Saya"/"Riwayat Absensi Saya" (dengan "Saya")
    // TETAP dipakai di judul kartu/section masing-masing tab (lihat
    // koreksiHistCard/historyCard di bawah) -- hanya label pill ini yang
    // dipersingkat, bukan judul halamannya.
    const _IKON_TAB_BARBER = { absensi: MugenIcons.clock, "riwayat-koreksi": MugenIcons.inputData, "riwayat-absensi": MugenIcons.calendar };
    const tabItemsBarberData = [
      { key: "absensi", label: "Absensi" },
      { key: "riwayat-koreksi", label: "Riwayat Koreksi" },
      { key: "riwayat-absensi", label: "Riwayat Absensi" },
    ];
    const tabItemsBarber = tabItemsBarberData.map((item) => ({
      key: item.key,
      label: MugenUI.el("span", { style: "display:flex;align-items:center;gap:4px;min-width:0;" }, [
        MugenUI.el("span", { class: "absensi-tab-icon", html: _IKON_TAB_BARBER[item.key] }),
        MugenUI.el("span", { style: "overflow:hidden;text-overflow:ellipsis;" }, item.label),
      ]),
    }));
    const panelsBarber = {};
    for (const item of tabItemsBarber) {
      panelsBarber[item.key] = MugenUI.el("div", { style: item.key === tabItemsBarber[0].key ? "" : "display:none;" });
    }
    const tabsWidgetBarber = MugenUI.tabs(tabItemsBarber, {
      onChange: (key) => {
        for (const k in panelsBarber) panelsBarber[k].style.display = k === key ? "" : "none";
      },
    });
    root.appendChild(MugenUI.el("div", { class: "absensi-tabs-wrap" }, [tabsWidgetBarber.bar]));
    for (const item of tabItemsBarber) root.appendChild(panelsBarber[item.key]);
    tabsWidgetBarber.moveIndicator();

    // Tab "Absensi": Check In/Out hari ini + Ajukan Koreksi (digabung satu
    // tab, PERMINTAAN Owner) -- plus kartu pendukung yang sudah ada
    // sebelumnya (Sisa Kuota Cuti/Izin, Sisa Limit Bulan Ini, Rincian Uang
    // Harian kalau tenant opt-in), semuanya tetap tentang status/aksi HARI
    // INI, bukan riwayat.
    const panelAbsensi = panelsBarber.absensi;
    const panelRiwayatKoreksi = panelsBarber["riwayat-koreksi"];
    const panelRiwayatAbsensi = panelsBarber["riwayat-absensi"];

    // BUGFIX (ditemukan saat uji Playwright redesign ini -- bukan regresi
    // dari redesign, PRE-EXISTING): `loadLimitSaya()` dipanggil dari
    // lakukanAksi()/checkIn() di bawah SETELAH Check In/Out sukses, tapi
    // sebelumnya fungsi itu HANYA dideklarasikan sebagai named function
    // expression di dalam IIFE lokal (`(async function loadLimitSaya(){...})()`)
    // milik blok `if (!_isKruAbsensiBarberView)` di bawah -- nama fungsi
    // seperti itu TIDAK bocor ke scope luar (aturan standar JS), jadi
    // pemanggilan di lakukanAksi()/checkIn() SELALU `ReferenceError:
    // loadLimitSaya is not defined` (gagal diam² lewat catch -> toast
    // "Gagal"), bukan cuma utk Kru. Dideklarasikan di scope luar di sini
    // (no-op default utk Kru, yang memang tidak punya kartu Limit sama
    // sekali) lalu DIISI oleh blok kondisional di bawah -- SATU-SATUNYA
    // perubahan: scoping variabel, isi/logika loadLimitSaya() sendiri
    // tidak diubah sama sekali.
    let loadLimitSaya = async () => {};

    // Cache data yang SUDAH di-fetch (hari ini + riwayat) -- dipakai field
    // "Waktu Aktual (Sistem)" di modal "Ajukan Koreksi Absensi" (lihat
    // bukaModalKoreksi() di bawah) supaya TIDAK perlu endpoint/fetch baru:
    // tanggal hari ini baca _todayLogCache (diisi load() di bawah), tanggal
    // lain baca _historyRowsCache (diisi loadHistory() di bawah).
    let _todayLogCache = null;
    let _historyRowsCache = [];

    // REDESIGN UI/UX Absensi Barber (ikuti foto referensi): urutan visual
    // kartu dalam tab ini HARUS "Absensi Hari Ini" (paling dominan) ->
    // "Ajukan Koreksi" -> "Sisa Kuota" -> "Sisa Limit" -> "Rincian Uang
    // Harian", TAPI urutan *appendChild* di kode ini historis beda (Kuota
    // di-fetch & di-append PALING AWAL, lihat renderSaldoKuota() di atas,
    // dan Koreksi di-append PALING AKHIR setelah semua kartu lain karena
    // deklarasi variabelnya/listener-nya panjang). DARIPADA memindah
    // ratusan baris closure yang saling bergantung (risiko tinggi), urutan
    // VISUAL diatur murni lewat CSS flex "order" di sini -- setiap kartu
    // set properti .order sendiri persis di titik ia dibuat, TANPA
    // mengubah urutan/logika kode maupun fungsi loadXxx() satu pun.
    //
    // BUGFIX (ditemukan saat uji Playwright redesign ini): awalnya flex
    // container di-set LANGSUNG di `panelAbsensi` (`panelAbsensi.style.
    // display = "flex"`) -- tapi `panelsBarber[k].style.display = k===key
    // ? "" : "none"` di onChange tab (atas) ikut MENIMPA properti
    // `display` yang SAMA pada elemen yang SAMA setiap kali tab di-switch
    // (balik ke "", bukan "flex" lagi), sehingga urutan .order kembali
    // berantakan setelah pindah tab lalu kembali. Dipindah ke WRAPPER BARU
    // (`panelAbsensiFlex`, SATU-SATUNYA child langsung `panelAbsensi`) --
    // wrapper ini tidak pernah disentuh oleh logika show/hide tab (yang
    // hanya mengubah `panelAbsensi` sendiri), jadi `display:flex`-nya
    // permanen. SEMUA kartu tab ini (termasuk renderSaldoKuota()) di-append
    // ke wrapper ini, bukan ke `panelAbsensi` langsung lagi.
    const panelAbsensiFlex = MugenUI.el("div", { style: "display:flex;flex-direction:column;" });
    panelAbsensi.appendChild(panelAbsensiFlex);

    await renderSaldoKuota(panelAbsensiFlex);
    const card = MugenUI.el("div", { class: "card absensi-card-tight" });
    card.style.order = "1";
    panelAbsensiFlex.appendChild(card);
    const body = MugenUI.el("div");
    card.appendChild(body);

    async function load() {
      // REVISI UI/UX Premium (fix posisi scroll): refreshInto() (skeleton +
      // crossfade, TANPA mengosongkan container SEBELUM fetch selesai)
      // menggantikan pola innerHTML="";...skeleton manual -- pola lama itu
      // membuat tinggi halaman sempat menyusut drastis selagi menunggu
      // respons /api/attendance/today (dipanggil ulang tiap Check In/Out),
      // yang membuat browser mengklem posisi scroll ke atas dan tidak
      // pernah pulih walau konten penuh kembali. Lihat catatan di
      // ui.js::refreshInto().
      await MugenUI.refreshInto(body, async () => {
      let data;
      try {
        data = await MugenApi.get("/api/attendance/today");
      } catch (e) {
        return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
      }
      const hasil = MugenUI.el("div");
      const log = data.log, status = data.status;
      _todayLogCache = log;

      // REDESIGN UI/UX Absensi Barber (PERMINTAAN Owner, ikuti foto
      // referensi): header ikon+judul+tanggal hari ini (kiri) + badge
      // status (kanan) -- badgeStatus() SAMA PERSIS fungsi lama (warna/
      // label TIDAK diubah di sini), tanggal dari MugenUI.isoHariIniWib()
      // (SUDAH dipakai file ini di tempat lain, bukan Date() browser biasa
      // yang bisa salah zona waktu).
      hasil.appendChild(MugenUI.el("div", { class: "absensi-hero-head" }, [
        MugenUI.el("div", { class: "absensi-hero-head-left" }, [
          MugenUI.el("span", { class: "card-collapse-icon icon-chip--rivoir", html: MugenIcons.calendar }),
          MugenUI.el("div", { class: "absensi-hero-head-left-text" }, [
            MugenUI.el("div", { class: "absensi-hero-title" }, "Absensi Hari Ini"),
            MugenUI.el("div", { class: "absensi-hero-date" }, _namaHariTanggal(MugenUI.isoHariIniWib())),
          ]),
        ]),
        badgeStatus({ status, check_in_status: log && log.check_in_status }),
      ]));

      // Ikon jam + waktu besar -- menampilkan jam Check In sebagai waktu
      // utama hari ini (konsisten alur Check In -> Check Out), "--:--"
      // kalau belum/tidak Check In sama sekali (TIDAK ADA angka contoh).
      // Durasi kerja HANYA ditampilkan kalau durasi_kerja_menit memang ada
      // di respons API (diisi backend SETELAH Check Out) -- PERMINTAAN
      // Owner eksplisit "jangan menampilkan jam contoh/angka statis",
      // sengaja TIDAK menghitung durasi berjalan di sisi klien selama
      // status masih "sedang_bekerja" (durasi_kerja_menit backend masih
      // null sampai Check Out beneran terjadi).
      const toneHero = (status === "sedang_bekerja" || status === "sudah_check_out") ? "tone-success"
        : (status === "tidak_check_in" || status === "tidak_check_out") ? "tone-danger" : "tone-neutral";
      // PERTAHANKAN animasi ".mugen-pulse-ring" yang sudah ada (cincin
      // berdenyut lembut status "Sedang Bekerja", SAMA PERSIS dipakai
      // statusIlustrasi() versi lama) -- dukungan prefers-reduced-motion
      // juga ikut (aturan CSS-nya sendiri TIDAK disentuh).
      // REDESIGN (koreksi Owner: "posisi jam dan icon itu sebelahan, bukan
      // atas dan bawah") -- SEBELUMNYA ikon jam (lingkaran besar) di ATAS
      // angka jam (dua elemen bertumpuk vertikal) -- sekarang SATU baris
      // flex, ikon kecil SEBELAH angka jam (sejajar horizontal, SAMA
      // PERSIS posisi di foto referensi), keduanya di-center sebagai satu
      // unit. Data/tone warna/animasi pulse TIDAK berubah.
      const heroClockWrap = MugenUI.el("div", { class: `absensi-hero-clock-wrap ${toneHero}`, html: MugenIcons.clock });
      if (status === "sedang_bekerja") heroClockWrap.appendChild(MugenUI.el("div", { class: "mugen-pulse-ring" }));
      const jamUtama = (log && log.check_in_at) ? jamDariIso(log.check_in_at) : "--:--";
      hasil.appendChild(MugenUI.el("div", { class: "absensi-hero-time-row" }, [
        heroClockWrap,
        MugenUI.el("div", { class: `absensi-hero-time ${toneHero}` }, jamUtama),
      ]));
      if (log && log.durasi_kerja_menit != null) {
        hasil.appendChild(MugenUI.el("div", { class: "absensi-hero-durasi" }, `Durasi kerja: ${durasiText(log.durasi_kerja_menit)}`));
      }

      // Baris 2 kolom Check In/Check Out (ikon login/logout) -- data SAMA
      // PERSIS yang sebelumnya ditampilkan via infoItem(), murni restyle.
      hasil.appendChild(MugenUI.el("div", { class: "absensi-hero-inout" }, [
        MugenUI.el("div", { class: "absensi-hero-inout-item" }, [
          MugenUI.el("span", { class: "absensi-hero-inout-icon", html: MugenIcons.login }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "absensi-hero-inout-label" }, "Check In"),
            MugenUI.el("div", { class: "absensi-hero-inout-value" }, jamDariIso(log && log.check_in_at)),
          ]),
        ]),
        MugenUI.el("div", { class: "absensi-hero-inout-item" }, [
          MugenUI.el("span", { class: "absensi-hero-inout-icon", html: MugenIcons.logout }),
          MugenUI.el("div", {}, [
            MugenUI.el("div", { class: "absensi-hero-inout-label" }, "Check Out"),
            MugenUI.el("div", { class: "absensi-hero-inout-value" }, jamDariIso(log && log.check_out_at)),
          ]),
        ]),
      ]));

      if (status === "tidak_check_in") {
        hasil.appendChild(MugenUI.el("div", { class: "login-error", style: "margin-bottom:10px;" },
          "Anda tidak Check In hari ini."));
      } else if (status === "tidak_check_out") {
        hasil.appendChild(MugenUI.el("div", { class: "login-error", style: "margin-bottom:10px;" },
          "Anda tidak Check Out hari ini."));
      }

      // REDESIGN UI/UX (PERMINTAAN Owner, foto referensi): Check In dan
      // Check Out SEBELUMNYA dua tombol berdampingan (satu selalu abu-abu
      // nonaktif) -- sekarang SATU tombol saja yang otomatis berganti jadi
      // "Check Out" begitu sudah Check In (sesuai alur: tidak mungkin dua
      // aksi itu relevan di waktu yang sama). Kondisi aktif/nonaktifnya
      // SAMA PERSIS logika lama (btnCheckIn.disabled/btnCheckOut.disabled
      // sebelumnya) -- murni dikonsolidasi jadi satu elemen tombol.
      const btnAksi = MugenUI.el("button", { class: "absensi-btn-aksi" });
      const sudahCheckIn = !!(log && log.check_in_at);
      const sudahCheckOut = !!(log && log.check_out_at);
      if (!sudahCheckIn) {
        btnAksi.appendChild(MugenUI.el("span", { html: MugenIcons.login }));
        btnAksi.appendChild(MugenUI.el("span", {}, "Check In"));
      } else if (!sudahCheckOut) {
        btnAksi.appendChild(MugenUI.el("span", { html: MugenIcons.logout }));
        btnAksi.appendChild(MugenUI.el("span", {}, "Check Out"));
      } else {
        btnAksi.appendChild(MugenUI.el("span", { html: MugenIcons.logout }));
        btnAksi.appendChild(MugenUI.el("span", {}, "Sudah Check Out"));
        btnAksi.disabled = true;
      }
      hasil.appendChild(btnAksi);

      // REDESIGN UI/UX (PERMINTAAN Owner, foto referensi): baris info
      // lokasi jadi badge pill (pola SAMA PERSIS ".absensi-limit-pill.ok"
      // yang sudah ada) -- HANYA restyle visual, teks TETAP informatif umum
      // ("akan dicek otomatis saat Check In/Check Out"), lokasi GPS TETAP
      // cuma diminta saat tombol ditekan (TIDAK ada permintaan izin lokasi
      // otomatis saat tab dibuka -- keputusan eksplisit Owner, tidak diubah
      // jadi live-check).
      const lokasiInfo = MugenUI.el("div", { class: "absensi-lokasi-row" }, [
        MugenUI.el("span", { html: MugenIcons.mapPin }),
        MugenUI.el("span", {}, "Lokasi & jarak dari toko akan dicek otomatis saat Check In/Check Out."),
      ]);
      hasil.appendChild(lokasiInfo);

      // REVISI UI/UX Absensi Barber (feedback Owner): modal konfirmasi
      // (box tengah layar, MugenUI.confirmModal() -- SUDAH ADA & dipakai
      // di banyak halaman lain, bukan komponen baru) SEBELUM lokasi
      // GPS diminta/dikirim, DAN modal (bukan lagi teks kecil merah)
      // untuk error apa pun (izin lokasi ditolak, validasi backend, dst).
      async function lakukanAksi(btn, endpoint, labelSukses, konfirmasi) {
        const ok = await MugenUI.confirmModal(konfirmasi);
        if (!ok) return;
        try {
          await MugenUI.withButtonLoading(btn, async () => {
            const coords = await ambilLokasi();
            await MugenApi.post(endpoint, {
              latitude: coords.latitude, longitude: coords.longitude,
              accuracy: coords.accuracy, speed: coords.speed, heading: coords.heading,
            });
          });
          MugenUI.toast(labelSukses, "success");
          load();
          // BUGFIX (laporan Owner: Check Out tidak otomatis menambah baris di
          // tab "Riwayat Absensi Saya" dan ring "Sisa Limit Bulan Ini" tidak
          // ikut update) -- load() di atas hanya me-refresh tab "Absensi"
          // (status hari ini) sendiri; loadHistory()/loadLimitSaya()
          // SEBELUMNYA cuma dipanggil SEKALI saat halaman pertama dibuka
          // (lihat komentar renderBarberView() di atas: "data dimuat SEKALI
          // di awal" itu soal PINDAH TAB, bukan soal aksi Check In/Out yang
          // mengubah datanya) -- dipanggil ulang juga di sini.
          loadHistory();
          loadLimitSaya();
        } catch (e) {
          MugenUI.infoModal({ title: "Gagal", body: MugenUI.el("p", {}, (e.detail && e.detail.detail) ? e.detail.detail : e.message) });
        }
      }
      // PERMINTAAN OWNER: Check In yang ternyata jatuh di tengah rentang
      // Cuti/Izin yang sudah disetujui butuh alur KHUSUS (konfirmasi
      // TAMBAHAN + kirim ulang dengan flag konfirmasi_cuti_izin) -- tidak
      // bisa dipakaikan lakukanAksi() generik di atas (dipakai Check Out
      // apa adanya). Backend membalas 409 dengan detail.sedang_cuti_izin
      // (lihat routers/attendance.py::check_in()) SEBELUM check-in benar-
      // benar diproses kalau flag itu belum dikirim.
      async function checkIn() {
        const ok = await MugenUI.confirmModal({
          title: "Konfirmasi Check In",
          message: "Anda akan Check In sekarang menggunakan lokasi perangkat ini. Lanjutkan?",
          confirmText: "Check In",
        });
        if (!ok) return;
        try {
          const hasil = await MugenUI.withButtonLoading(btnAksi, async () => {
            const coords = await ambilLokasi();
            const payloadDasar = {
              latitude: coords.latitude, longitude: coords.longitude,
              accuracy: coords.accuracy, speed: coords.speed, heading: coords.heading,
            };
            try {
              return await MugenApi.post("/api/attendance/check-in", payloadDasar);
            } catch (e) {
              const info = e.status === 409 && e.detail && e.detail.detail && e.detail.detail.sedang_cuti_izin;
              if (!info) throw e;
              const jenisLabel = info.jenis === "izin" ? "Izin" : "Cuti";
              const lanjut = await MugenUI.confirmModal({
                title: `Sedang Tercatat ${jenisLabel}`,
                message: `Anda tercatat sedang ${jenisLabel} hari ini (${info.tanggal_mulai} s/d ${info.tanggal_selesai}). ` +
                  "Lanjutkan Check In? Sisa hari yang belum dijalani akan disesuaikan dan kuotanya dikembalikan.",
                confirmText: "Ya, Check In",
              });
              if (!lanjut) return null;
              return await MugenApi.post("/api/attendance/check-in", { ...payloadDasar, konfirmasi_cuti_izin: true });
            }
          });
          if (hasil === null) return; // membatalkan konfirmasi Cuti/Izin
          const disesuaikan = hasil && hasil.cuti_izin_disesuaikan;
          MugenUI.toast("Check In berhasil." + (disesuaikan ? " Cuti/Izin hari ini disesuaikan, kuota dikembalikan." : ""), "success");
          load();
          // BUGFIX: lihat catatan panjang di lakukanAksi() di atas -- berlaku
          // sama untuk Check In (jalur terpisah karena alur khusus Cuti/Izin).
          loadHistory();
          loadLimitSaya();
        } catch (e) {
          MugenUI.infoModal({ title: "Gagal", body: MugenUI.el("p", {}, (e.detail && e.detail.detail) ? e.detail.detail : e.message) });
        }
      }
      if (!sudahCheckIn) {
        btnAksi.addEventListener("click", checkIn);
      } else if (!sudahCheckOut) {
        btnAksi.addEventListener("click", () => lakukanAksi(btnAksi, "/api/attendance/check-out", "Check Out berhasil.", {
          title: "Konfirmasi Check Out", message: "Anda akan Check Out sekarang menggunakan lokasi perangkat ini. Lanjutkan?", confirmText: "Check Out",
        }));
      }
      return hasil;
      }, { senyap: true, skeleton: { kind: "card", lines: 4 } });
    }
    load();

    const historyCard = MugenUI.el("div", { class: "card" });
    panelRiwayatAbsensi.appendChild(historyCard);
    historyCard.appendChild(MugenUI.el("div", { class: "absensi-card-head" }, [
      MugenUI.el("span", { class: "card-collapse-icon icon-chip--rivoir", html: MugenIcons.calendar }),
      MugenUI.el("div", {}, [
        MugenUI.el("div", { class: "absensi-card-head-title" }, "Riwayat Absensi Saya"),
        MugenUI.el("div", { class: "subtitle" }, "Riwayat kehadiran dan durasi kerja kamu."),
      ]),
    ]));
    const historyBody = MugenUI.el("div", { style: "margin-top:12px;" });
    historyCard.appendChild(historyBody);

    // REDESIGN UI/UX Absensi Barber (ikuti foto referensi "Riwayat Absensi
    // Saya"): kartu per hari (ganti dari tabel) -- chip tanggal kiri +
    // Check In/Check Out 2 kolom + badge status (badgeStatusRiwayat(),
    // lihat catatan di atas) + Durasi/Keterangan di footer. SELURUH data
    // SAMA PERSIS (tanggal/check_in_at/check_out_at/status/
    // durasi_kerja_menit/keterangan dari /api/attendance/history, TIDAK
    // ADA field baru) -- murni tata letak.
    function buatKartuRiwayat(r, i) {
      const chip = _tglChipParts(r.tanggal);
      const kartu = MugenUI.el("div", { class: "absensi-riwayat-card mugen-row-in" });
      kartu.style.animationDelay = `${Math.min(i, 8) * 40}ms`;
      kartu.appendChild(MugenUI.el("div", { class: "absensi-riwayat-tgl-chip" }, [
        MugenUI.el("div", { class: "absensi-riwayat-tgl-hari" }, chip.hari),
        MugenUI.el("div", { class: "absensi-riwayat-tgl-tanggal" }, String(chip.tanggal)),
        MugenUI.el("div", { class: "absensi-riwayat-tgl-bulan" }, chip.bulan),
      ]));
      const isi = MugenUI.el("div", { class: "absensi-riwayat-body" });
      isi.appendChild(MugenUI.el("div", { class: "absensi-riwayat-top" }, [
        MugenUI.el("div", { class: "absensi-riwayat-inout" }, [
          MugenUI.el("div", { class: "absensi-riwayat-inout-item" }, [
            MugenUI.el("span", { html: MugenIcons.login }),
            MugenUI.el("div", {}, [
              MugenUI.el("div", { class: "absensi-riwayat-inout-label" }, "Check In"),
              MugenUI.el("div", { class: "absensi-riwayat-inout-value" }, jamDariIso(r.check_in_at)),
            ]),
          ]),
          MugenUI.el("div", { class: "absensi-riwayat-inout-item" }, [
            MugenUI.el("span", { html: MugenIcons.logout }),
            MugenUI.el("div", {}, [
              MugenUI.el("div", { class: "absensi-riwayat-inout-label" }, "Check Out"),
              MugenUI.el("div", { class: "absensi-riwayat-inout-value" }, jamDariIso(r.check_out_at)),
            ]),
          ]),
        ]),
        badgeStatusRiwayat(r),
      ]));
      const meta = MugenUI.el("div", { class: "absensi-riwayat-meta" });
      meta.appendChild(MugenUI.el("div", {}, ["Durasi: ", MugenUI.el("b", {}, durasiText(r.durasi_kerja_menit))]));
      meta.appendChild(MugenUI.el("div", {}, ["Keterangan: ", keteranganText(r.keterangan)]));
      isi.appendChild(meta);
      kartu.appendChild(isi);
      return kartu;
    }

    async function loadHistory() {
      await MugenUI.refreshInto(historyBody, async () => {
        let rows;
        try {
          rows = await MugenApi.get("/api/attendance/history");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        _historyRowsCache = rows || [];
        if (!rows || !rows.length) return MugenUI.emptyState("Belum ada riwayat absensi.");
        return MugenUI.el("div", {}, rows.map((r, i) => buatKartuRiwayat(r, i)));
      }, { senyap: true, skeleton: { kind: "card", lines: 6 } });
    }
    loadHistory();

    // PERMINTAAN Owner: akun Kru (staff+barber_id) TIDAK PUNYA konsep
    // limit/kuota bulanan keterlambatan & pulang lebih awal SAMA SEKALI
    // (beda dari Barber) -- dipakai di bawah untuk kartu "Sisa Limit Bulan
    // Ini" (dihapus TOTAL, bukan disembunyikan) dan "Rincian Uang Harian"
    // (Kru dibayar gaji_per_hari, bukan Uang Harian Dinamis).
    const _userAbsensiBarberView = MugenState.getUser();
    const _isKruAbsensiBarberView = _userAbsensiBarberView.role === "staff" && _userAbsensiBarberView.barber_id != null;

    // ---- Sisa Limit Keterlambatan & Pulang Lebih Awal (bulan berjalan) --
    // TIDAK PERNAH untuk Kru (lihat komentar di atas) -- panggilan API-nya
    // pun tidak dijalankan.
    if (!_isKruAbsensiBarberView) {
      const limitCard = MugenUI.el("div", { class: "card absensi-card-tight" });
      limitCard.style.order = "4"; // lihat catatan urutan CSS flex di awal render()
      panelAbsensiFlex.appendChild(limitCard);
      limitCard.appendChild(MugenUI.el("div", { class: "absensi-card-head" }, [
        MugenUI.el("span", { class: "card-collapse-icon icon-chip--rivoir", html: MugenIcons.layers }),
        MugenUI.el("span", { class: "absensi-card-head-title" }, "Sisa Limit Bulan Ini"),
      ]));
      const limitSubtitle = MugenUI.el("div", { class: "subtitle", style: "margin-bottom:4px;" },
        "Reset otomatis setiap tanggal 1");
      limitCard.appendChild(limitSubtitle);
      const limitBody = MugenUI.el("div");
      limitCard.appendChild(limitBody);
      loadLimitSaya = async function () {
        await MugenUI.refreshInto(limitBody, async () => {
          let r;
          try {
            r = await MugenApi.get("/api/attendance/ringkasan-bulan");
          } catch (e) {
            return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
          }
          // REDESIGN (PERMINTAAN Owner, foto referensi): label dipersingkat
          // ("Keterlambatan"/"Pulang lebih awal", sama seperti foto) --
          // field/nilai yang dipakai (sisa_limit_terlambat/batas_menit_
          // terlambat/dst) SAMA PERSIS, murni teks label yang berubah.
          return MugenUI.el("div", { class: "absensi-limit-list" }, [
            limitRow(MugenIcons.clock, "Keterlambatan", r.sisa_limit_terlambat, r.batas_menit_terlambat, r.ambang_peringatan_menit),
            limitRow(MugenIcons.logout, "Pulang lebih awal", r.sisa_limit_pulang_awal, r.batas_menit_pulang_awal, r.ambang_peringatan_menit),
          ]);
        }, { senyap: true, skeleton: { kind: "card", lines: 1 } });
      };
      loadLimitSaya();
    }

    // FITUR Uang Harian Dinamis Berdasarkan Absensi: kartu HANYA tampil kalau
    // Tenant sudah opt-in (aktif=True) -- tenant yang belum mengaktifkan
    // (mayoritas) tidak melihat kartu ini sama sekali, supaya halaman
    // Absensi tetap seperti sebelumnya untuk mereka.
    //
    // PERMINTAAN Owner: Kru TIDAK PERNAH melihat kartu ini SAMA SEKALI
    // (bukan disembunyikan -- panggilan API-nya pun tidak dijalankan) --
    // Kru dibayar lewat gaji_per_hari (Data Non-Barber), bukan Uang Harian
    // Dinamis (fitur itu murni untuk Barber).
    if (!_isKruAbsensiBarberView) (async () => {
      let cfg;
      try {
        cfg = await MugenApi.get("/api/uang-harian-dinamis/config", { useCache: true });
      } catch (e) {
        return; // gagal diam-diam -- fitur opsional, tidak boleh mengganggu halaman Absensi utama
      }
      if (!cfg.aktif) return;

      const rincianCard = MugenUI.el("div", { class: "card" });
      rincianCard.style.order = "5"; // lihat catatan urutan CSS flex di awal render()
      panelAbsensiFlex.appendChild(rincianCard);
      rincianCard.appendChild(MugenUI.el("div", { class: "absensi-card-head" }, [
        MugenUI.el("span", { class: "card-collapse-icon icon-chip--rivoir", html: MugenIcons.uangHarian }),
        MugenUI.el("span", { class: "absensi-card-head-title" }, "Rincian Uang Harian"),
      ]));
      rincianCard.appendChild(MugenUI.el("div", { class: "subtitle", style: "margin-bottom:10px;" },
        "Toko ini memakai Uang Harian Dinamis (mengikuti Absensi) -- cek rincian perhitungan Uang Harian " +
        "untuk tanggal tertentu di sini."));
      const inputTanggal = MugenUI.el("input", { type: "date", value: MugenUI.isoHariIniWib() });
      const btnCek = MugenUI.el("button", {}, "Cek Rincian");
      rincianCard.appendChild(MugenUI.el("label", {}, "Tanggal"));
      rincianCard.appendChild(inputTanggal);
      rincianCard.appendChild(MugenUI.el("div", { style: "margin-top:12px;" }, btnCek));

      btnCek.addEventListener("click", async () => {
        if (!inputTanggal.value) return;
        let b;
        try {
          b = await MugenUI.withButtonLoading(btnCek, () =>
            MugenApi.get(`/api/uang-harian-dinamis/breakdown?tanggal=${inputTanggal.value}`));
        } catch (e) {
          MugenUI.infoModal({ title: "Gagal", body: MugenUI.el("p", {}, e.detail && e.detail.detail ? e.detail.detail : e.message) });
          return;
        }
        MugenUI.infoModal({ title: `Rincian Uang Harian — ${inputTanggal.value}`, body: tampilkanBreakdown(b) });
      });
    })();

    // ---- Ajukan Koreksi (lupa Check In/Check Out) -- SATU TAB dengan
    // Absensi Hari Ini di atas (PERMINTAAN Owner, lihat catatan tab di
    // awal fungsi ini). Riwayat pengajuannya SENDIRI sekarang kartu
    // terpisah di tab "Riwayat Koreksi Saya" (lihat koreksiHistCard di
    // bawah) -- SEBELUMNYA nested di dalam kartu ini juga. ----
    const koreksiCard = MugenUI.el("div", { class: "card absensi-card-tight" });
    koreksiCard.style.order = "2"; // lihat catatan urutan CSS flex di awal render()
    panelAbsensiFlex.appendChild(koreksiCard);
    // REDESIGN UI/UX Absensi Barber (PERMINTAAN Owner, foto referensi BARU):
    // nav-row (ikon+judul+desc+chevron) SEKARANG navigasi BENERAN -- diklik
    // membuka modal "Ajukan Koreksi Absensi" (bukaModalKoreksi() di bawah,
    // dibangun ulang dari nol setiap dibuka). SEBELUMNYA form (Tanggal/
    // Jenis/Jam/Alasan/tombol) langsung terlihat inline di kartu yang sama
    // -- field & logika submit-nya SAMA PERSIS (lihat bukaModalKoreksi()),
    // HANYA dipindah dari inline ke modal + Jenis jadi 2 kartu pilihan
    // (bukan <select>) + Alasan jadi textarea+counter + field baru "Waktu
    // Aktual (Sistem)" (baca-saja, dari data yang SUDAH di-fetch --
    // _todayLogCache/_historyRowsCache, TIDAK ada endpoint baru).
    const koreksiNavRow = MugenUI.el("div", { class: "absensi-nav-row", role: "button", tabindex: "0" }, [
      MugenUI.el("span", { class: "card-collapse-icon icon-chip--rivoir", html: MugenIcons.calendarEdit }),
      MugenUI.el("div", { class: "absensi-nav-row-body" }, [
        MugenUI.el("div", { class: "absensi-nav-row-title" }, "Ajukan Koreksi Absensi"),
        MugenUI.el("div", { class: "absensi-nav-row-desc" },
          "Lupa Check In atau Check Out? Ajukan koreksi jam yang seharusnya di sini -- akan diproses (disetujui/ditolak) oleh Admin/Owner."),
      ]),
      MugenUI.el("span", { class: "absensi-nav-row-chevron", html: MugenIcons.arrowLeft, style: "transform:rotate(180deg);" }),
    ]);
    koreksiNavRow.addEventListener("click", () => bukaModalKoreksi());
    koreksiNavRow.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bukaModalKoreksi(); }
    });
    koreksiCard.appendChild(koreksiNavRow);
    // Banner pengajuan yang belum terkonfirmasi sukses (lihat catatan
    // bacaPendingKoreksiAbsensi() di atas) -- biasanya kosong/tersembunyi.
    // TETAP di kartu ini (BUKAN di dalam modal) -- peringatan ini harus
    // terlihat tanpa perlu membuka modal dulu.
    const koreksiPendingBanner = MugenUI.el("div", { style: "display:none;" });
    koreksiCard.appendChild(koreksiPendingBanner);

    // Modal "Ajukan Koreksi Absensi" (PERMINTAAN Owner, foto referensi):
    // dibangun ulang dari nol setiap dibuka (field selalu kembali ke
    // default -- tanggal hari ini, jenis Check In, jam & alasan kosong),
    // JADI referensi `koreksiPendingList`/`userIni`/`kirimKoreksiPending`/
    // `tulisPendingKoreksiAbsensi` di bawah ini AMAN dipakai walau
    // dideklarasikan lebih jauh di bawah fungsi ini secara tekstual --
    // fungsi ini (function declaration, bukan arrow/const) HANYA benar-
    // benar dipanggil lewat klik nav-row di atas, yaitu SETELAH seluruh
    // isi renderBarberView() ini (termasuk deklarasi-deklarasi itu) selesai
    // dieksekusi satu kali secara sinkron.
    function bukaModalKoreksi() {
      const kTanggal = MugenUI.el("input", { type: "date", value: MugenUI.isoHariIniWib() });
      const kJam = MugenUI.el("input", { type: "time" });
      const kAlasan = MugenUI.el("textarea", {
        class: "absensi-koreksi-alasan", maxlength: "200",
        placeholder: "Tulis alasan pengajuan koreksi...",
      });
      const counterEl = MugenUI.el("div", { class: "absensi-koreksi-alasan-counter" }, "0 / 200");
      kAlasan.addEventListener("input", () => { counterEl.textContent = `${kAlasan.value.length} / 200`; });

      // "Waktu Aktual (Sistem)" -- apa yang SUDAH tercatat sistem untuk
      // jenis+tanggal yang dipilih (baca-saja, murni informasi pembanding
      // sebelum mengisi "Waktu Seharusnya"). Dibaca dari data yang SUDAH
      // ada di memori (hari ini -> _todayLogCache, tanggal lain ->
      // _historyRowsCache dari loadHistory()) -- TIDAK ada fetch baru,
      // jadi kalau tanggal yang dipilih belum pernah termuat di riwayat
      // (mis. riwayat belum selesai fetch), tampil "-" apa adanya.
      let jenisTerpilih = "check_in";
      const waktuAktualBox = MugenUI.el("div", { class: "absensi-koreksi-waktu-aktual" }, "-");
      function refreshWaktuAktual() {
        const tanggal = kTanggal.value;
        const rec = tanggal === MugenUI.isoHariIniWib()
          ? _todayLogCache
          : (_historyRowsCache || []).find((r) => r.tanggal === tanggal) || null;
        waktuAktualBox.textContent = rec ? jamDariIso(jenisTerpilih === "check_in" ? rec.check_in_at : rec.check_out_at) : "-";
      }
      kTanggal.addEventListener("change", refreshWaktuAktual);

      const jenisRow = MugenUI.el("div", { class: "absensi-koreksi-jenis-row" });
      function buatKartuJenis(value, icon, label) {
        const aktif = jenisTerpilih === value;
        const kartu = MugenUI.el("div", {
          class: "absensi-koreksi-jenis-card" + (aktif ? " absensi-koreksi-jenis-card--active" : ""),
          role: "radio", "aria-checked": String(aktif), tabindex: "0",
        }, [
          MugenUI.el("span", { class: "absensi-koreksi-jenis-radio" }),
          MugenUI.el("span", { html: icon }),
          MugenUI.el("span", {}, label),
        ]);
        function pilih() { jenisTerpilih = value; renderJenisRow(); refreshWaktuAktual(); }
        kartu.addEventListener("click", pilih);
        kartu.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pilih(); } });
        return kartu;
      }
      function renderJenisRow() {
        jenisRow.innerHTML = "";
        jenisRow.appendChild(buatKartuJenis("check_in", MugenIcons.login, "Koreksi Check In"));
        jenisRow.appendChild(buatKartuJenis("check_out", MugenIcons.logout, "Koreksi Check Out"));
      }
      renderJenisRow();
      refreshWaktuAktual();

      const btnBatal = MugenUI.el("button", { type: "button" }, "Batal");
      const kBtn = MugenUI.el("button", { class: "btn-primary" }, "Ajukan Koreksi");

      const overlay = MugenUI.el("div", { class: "modal-overlay" });
      const box = MugenUI.el("div", { class: "modal-box absensi-koreksi-modal" });
      const btnTutup = MugenUI.el("button", { type: "button", class: "modal-close-x", "aria-label": "Tutup" });
      btnTutup.innerHTML = MugenIcons.close;
      box.appendChild(btnTutup);
      box.appendChild(MugenUI.el("div", { class: "absensi-koreksi-modal-head" }, [
        MugenUI.el("span", { class: "card-collapse-icon icon-chip--rivoir", html: MugenIcons.calendarEdit }),
        MugenUI.el("div", {}, [
          MugenUI.el("div", { class: "absensi-koreksi-modal-title" }, "Ajukan Koreksi Absensi"),
          MugenUI.el("div", { class: "absensi-koreksi-modal-sub" }, "Untuk memperbaiki data Check In atau Check Out"),
        ]),
      ]));
      box.appendChild(MugenUI.el("label", { class: "absensi-koreksi-field-label" }, "Tanggal"));
      box.appendChild(kTanggal);
      box.appendChild(MugenUI.el("label", { class: "absensi-koreksi-field-label" }, "Jenis Koreksi"));
      box.appendChild(jenisRow);
      box.appendChild(MugenUI.el("div", { class: "absensi-koreksi-waktu-row" }, [
        MugenUI.el("div", { class: "absensi-koreksi-waktu-col" }, [
          MugenUI.el("label", { class: "absensi-koreksi-field-label" }, "Waktu Seharusnya"),
          kJam,
        ]),
        MugenUI.el("div", { class: "absensi-koreksi-waktu-col" }, [
          MugenUI.el("label", { class: "absensi-koreksi-field-label" }, "Waktu Aktual (Sistem)"),
          waktuAktualBox,
        ]),
      ]));
      box.appendChild(MugenUI.el("label", { class: "absensi-koreksi-field-label" }, "Alasan Koreksi"));
      box.appendChild(kAlasan);
      box.appendChild(counterEl);
      box.appendChild(MugenUI.el("div", { class: "absensi-koreksi-modal-actions" }, [btnBatal, kBtn]));
      overlay.appendChild(box);
      document.body.appendChild(overlay);

      // PERMINTAAN OWNER: modal ini HANYA boleh ditutup lewat ikon X (atau
      // tombol Batal) -- TIDAK lewat klik di luar kotak, beda dari
      // confirmModal()/infoModal() yang ada (keduanya menutup juga saat
      // overlay diklik) -- makanya dibangun manual di sini (TIDAK pakai
      // infoModal()), overlay SENGAJA tidak dipasangi listener klik.
      function tutup() {
        overlay.classList.add("closing");
        setTimeout(() => overlay.remove(), 120);
      }
      btnTutup.addEventListener("click", tutup);
      btnBatal.addEventListener("click", tutup);

      kBtn.addEventListener("click", async () => {
        if (!kJam.value) {
          MugenUI.infoModal({ title: "Belum Lengkap", body: MugenUI.el("p", {}, "Jam yang seharusnya wajib diisi.") });
          return;
        }
        if (!kAlasan.value.trim()) {
          MugenUI.infoModal({ title: "Belum Lengkap", body: MugenUI.el("p", {}, "Alasan wajib diisi.") });
          return;
        }
        // REVISI UI/UX Absensi Barber (feedback Owner): modal konfirmasi
        // (box tengah layar) menampilkan RINGKASAN yang akan diajukan,
        // supaya barber sempat memeriksa ulang sebelum benar-benar
        // terkirim ke Admin/Owner.
        const ok = await MugenUI.confirmModal({
          title: "Konfirmasi Pengajuan Koreksi",
          message: [
            `Jenis: ${LABEL_JENIS_KOREKSI[jenisTerpilih] || jenisTerpilih}`,
            `Tanggal: ${MugenUI.formatTanggal(kTanggal.value)}`,
            `Jam yang Seharusnya: ${kJam.value}`,
            `Alasan: ${kAlasan.value.trim()}`,
            "Ajukan koreksi ini ke Admin/Owner?",
          ],
          confirmText: "Ajukan",
        });
        if (!ok) return;

        // PERMINTAAN OWNER: jangan tunggu server -- langsung tampil sukses,
        // kirim diam-diam di belakang (jaring pengaman localStorage di atas).
        const body = { tanggal: kTanggal.value, jenis: jenisTerpilih, waktu_diajukan: kJam.value, alasan: kAlasan.value.trim() };
        const entry = {
          tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          body,
          label: `${MugenUI.formatTanggal(body.tanggal)} -- ${LABEL_JENIS_KOREKSI[body.jenis] || body.jenis} ${body.waktu_diajukan}`,
        };
        koreksiPendingList = [...koreksiPendingList, entry];
        tulisPendingKoreksiAbsensi(userIni.id, koreksiPendingList);
        MugenUI.toast("Pengajuan koreksi berhasil dikirim.", "success");
        tutup();
        kirimKoreksiPending(entry);
      });
    }

    // Tab "Riwayat Koreksi Saya" (PERMINTAAN Owner): SEBELUMNYA nested di
    // dalam kartu "Ajukan Koreksi Absensi" di atas -- sekarang kartu
    // terpisah di tabnya sendiri, data/logika pemuatan (loadKoreksiSaya()
    // di bawah) SAMA SEKALI TIDAK diubah, hanya dipindah ke panel lain.
    const koreksiHistCard = MugenUI.el("div", { class: "card" });
    panelRiwayatKoreksi.appendChild(koreksiHistCard);
    // REDESIGN UI/UX Absensi Barber (ikuti foto referensi "Riwayat Koreksi
    // Saya"): header jadi ikon+judul + filter status di kanan (dropdown,
    // MURNI client-side -- rows SUDAH di-fetch sekali lewat loadKoreksiSaya(),
    // filter tidak memicu request baru, lihat renderKoreksiList() di bawah).
    const koreksiFilterSelect = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "Semua Status"),
      MugenUI.el("option", { value: "pending" }, "Pending"),
      MugenUI.el("option", { value: "disetujui" }, "Disetujui"),
      MugenUI.el("option", { value: "ditolak" }, "Ditolak"),
    ]);
    koreksiHistCard.appendChild(MugenUI.el("div", { style: "display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:4px;" }, [
      MugenUI.el("div", { class: "absensi-card-head", style: "margin-bottom:0;" }, [
        MugenUI.el("span", { class: "card-collapse-icon icon-chip--rivoir", html: MugenIcons.inputData }),
        MugenUI.el("div", { class: "absensi-card-head-title" }, "Riwayat Koreksi Saya"),
      ]),
      MugenUI.el("div", { class: "absensi-filter-wrap" }, [MugenUI.selectIcon(MugenIcons.filter, koreksiFilterSelect)]),
    ]));
    const koreksiListBody = MugenUI.el("div", { style: "margin-top:12px;" });
    koreksiHistCard.appendChild(koreksiListBody);

    function buatKartuKoreksi(r) {
      const kartu = MugenUI.el("div", { class: "absensi-koreksi-card" });
      kartu.appendChild(MugenUI.el("div", { class: "absensi-koreksi-top" }, [
        MugenUI.el("div", { class: "absensi-koreksi-tanggal" }, MugenUI.formatTanggal(r.tanggal)),
        badgeStatusKoreksi(r.status),
      ]));
      kartu.appendChild(MugenUI.el("div", { class: "absensi-koreksi-row" }, [
        MugenUI.el("span", { html: MugenIcons.tag }),
        MugenUI.el("span", {}, ["Jenis: ", MugenUI.el("b", {}, LABEL_JENIS_KOREKSI[r.jenis] || r.jenis)]),
      ]));
      kartu.appendChild(MugenUI.el("div", { class: "absensi-koreksi-row" }, [
        MugenUI.el("span", { html: MugenIcons.clock }),
        MugenUI.el("span", {}, ["Jam diajukan: ", MugenUI.el("b", {}, r.waktu_diajukan || "-")]),
      ]));
      kartu.appendChild(MugenUI.el("div", { class: "absensi-koreksi-row" }, [
        MugenUI.el("span", { html: MugenIcons.inputData }),
        MugenUI.el("span", {}, ["Alasan: ", r.alasan || "-"]),
      ]));
      if (r.catatan_approval) {
        kartu.appendChild(MugenUI.el("div", { class: "absensi-koreksi-row" }, [
          MugenUI.el("span", { html: MugenIcons.infoCircle }),
          MugenUI.el("span", {}, ["Catatan Admin/Owner: ", r.catatan_approval]),
        ]));
      }
      if (r.status === "pending") {
        const btnHapus = MugenUI.el("button", { class: "btn-danger" }, "Batalkan");
        btnHapus.addEventListener("click", async () => {
          if (!(await MugenUI.confirmModal({ message: `Batalkan pengajuan koreksi ${LABEL_JENIS_KOREKSI[r.jenis] || r.jenis} tanggal ${r.tanggal}?`, danger: true }))) return;
          try {
            await MugenUI.withButtonLoading(btnHapus, () => MugenApi.del(`/api/attendance/koreksi/${r.id}`));
            MugenUI.toast("Pengajuan koreksi dibatalkan.", "success");
            // PERMINTAAN OWNER: cukup kartu ini yang hilang dari daftar --
            // TIDAK memuat ulang seluruh "Riwayat Koreksi Saya".
            _koreksiRowsCache = _koreksiRowsCache.filter((x) => x.id !== r.id);
            kartu.remove();
          } catch (e) {
            MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
          }
        });
        kartu.appendChild(MugenUI.el("div", { class: "absensi-koreksi-footer" }, [btnHapus]));
      }
      return kartu;
    }

    // Cache hasil fetch TERAKHIR -- filter status di atas murni menyaring
    // array ini di sisi klien (TIDAK ada request baru per perubahan filter).
    let _koreksiRowsCache = [];
    function renderKoreksiList() {
      koreksiListBody.innerHTML = "";
      const rows = _koreksiRowsCache || [];
      const filtered = koreksiFilterSelect.value ? rows.filter((r) => r.status === koreksiFilterSelect.value) : rows;
      if (!filtered.length) {
        koreksiListBody.appendChild(MugenUI.emptyState(rows.length ? "Tidak ada pengajuan dengan status ini." : "Belum ada pengajuan koreksi."));
        return;
      }
      filtered.forEach((r) => koreksiListBody.appendChild(buatKartuKoreksi(r)));
    }
    koreksiFilterSelect.addEventListener("change", renderKoreksiList);

    async function loadKoreksiSaya() {
      await MugenUI.refreshInto(koreksiListBody, async () => {
        try {
          _koreksiRowsCache = await MugenApi.get("/api/attendance/koreksi") || [];
        } catch (e) {
          _koreksiRowsCache = [];
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const filtered = koreksiFilterSelect.value ? _koreksiRowsCache.filter((r) => r.status === koreksiFilterSelect.value) : _koreksiRowsCache;
        if (!filtered.length) return MugenUI.emptyState(_koreksiRowsCache.length ? "Tidak ada pengajuan dengan status ini." : "Belum ada pengajuan koreksi.");
        return MugenUI.el("div", {}, filtered.map((r) => buatKartuKoreksi(r)));
      }, { senyap: true, skeleton: { kind: "card", lines: 4 } });
    }
    loadKoreksiSaya();

    // PERMINTAAN OWNER: Ajukan Koreksi instan (tidak menunggu server) --
    // pola sama persis dengan Simpan Transaksi di input_data.js.
    const userIni = MugenState.getUser();
    let koreksiPendingList = bacaPendingKoreksiAbsensi(userIni.id);

    function renderKoreksiPendingBanner() {
      koreksiPendingBanner.innerHTML = "";
      if (koreksiPendingList.length === 0) {
        koreksiPendingBanner.style.display = "none";
        return;
      }
      koreksiPendingBanner.style.display = "";
      const box = MugenUI.el("div", { class: "card", style: "border:1px solid var(--danger);" });
      box.appendChild(MugenUI.el("div", { style: "font-weight:600;margin-bottom:6px;" },
        `${koreksiPendingList.length} pengajuan koreksi belum terkonfirmasi tersimpan di server.`));
      box.appendChild(MugenUI.el("div", { style: "margin-bottom:8px;color:var(--text-muted);" },
        'Cek dulu di tab "Riwayat Koreksi Saya" -- kalau sudah muncul di sana, klik "Sudah Ada, Buang" (jangan Kirim Ulang supaya tidak dobel).'));
      for (const entry of koreksiPendingList) {
        const row = MugenUI.el("div", { class: "row", style: "align-items:center;margin-bottom:4px;flex-wrap:wrap;gap:8px;" });
        row.appendChild(MugenUI.el("div", { style: "flex:1;" }, entry.label));
        const btnKirim = MugenUI.el("button", {}, "Kirim Ulang");
        btnKirim.addEventListener("click", () => kirimKoreksiPending(entry, btnKirim));
        const btnBuang = MugenUI.el("button", { class: "btn-danger" }, "Sudah Ada, Buang");
        btnBuang.addEventListener("click", () => {
          koreksiPendingList = koreksiPendingList.filter((e) => e.tempId !== entry.tempId);
          tulisPendingKoreksiAbsensi(userIni.id, koreksiPendingList);
          renderKoreksiPendingBanner();
        });
        row.appendChild(btnKirim);
        row.appendChild(btnBuang);
        box.appendChild(row);
      }
      koreksiPendingBanner.appendChild(box);
    }

    function kirimKoreksiPending(entry, btnEl) {
      const kirim = () => MugenApi.post("/api/attendance/koreksi", entry.body);
      (btnEl ? MugenUI.withButtonLoading(btnEl, kirim) : kirim())
        .then(() => {
          koreksiPendingList = koreksiPendingList.filter((e) => e.tempId !== entry.tempId);
          tulisPendingKoreksiAbsensi(userIni.id, koreksiPendingList);
          renderKoreksiPendingBanner();
          loadKoreksiSaya();
        })
        .catch((e) => {
          renderKoreksiPendingBanner();
          MugenUI.toast(`Pengajuan ${entry.label} gagal terkirim: ${e.detail && e.detail.detail ? e.detail.detail : e.message}`, "error", { force: true });
        });
    }

    renderKoreksiPendingBanner();
  }

  // ---- Pengaturan Absensi (Jam Kerja, Radius, Limit, Lokasi Toko) --
  // REVISI (feedback Owner): sebelumnya tab terpisah di Setting > Absensi,
  // sekarang dipindahkan ke sini (menu utama Absensi) supaya semuanya jadi
  // satu tempat. Gate izin SAMA seperti sebelumnya (izin_absensi_pengaturan,
  // backend tetap menegakkan lewat require_permission() di PUT
  // /api/attendance/settings -- pemanggil hanya menyembunyikan/menampilkan
  // kartu ini, BUKAN satu-satunya lapis perlindungan).
  async function renderPengaturanAbsensi(root) {
    // RESTYLE (PERMINTAAN Owner, tampilan saja): header halaman + empat kartu
    // (Jam Kerja & Geofencing / Toleransi Absen Lebih Awal / Limit &
    // Toleransi Pulang / Lokasi Toko) + tombol Simpan. Field, payload, dan
    // endpoint TIDAK berubah.
    root.appendChild(MugenUI.el("div", { class: "lk-halaman-kepala" }, [
      MugenUI.el("span", { class: "lk-halaman-ikon", html: MugenIcons.setting }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Pengaturan Absensi"),
        MugenUI.el("div", { class: "subtitle" }, "Atur jam kerja, toleransi, limit, dan lokasi absensi karyawan."),
      ]),
    ]));
    const wadah = MugenUI.el("div", { class: "pa-wadah" });
    root.appendChild(wadah);

    let settings;
    try {
      settings = await MugenApi.get("/api/attendance/settings");
    } catch (e) {
      wadah.appendChild(MugenUI.el("div", { class: "card" }, MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message)));
      return;
    }

    const lbl = (t) => MugenUI.el("label", { class: "bm-label" }, t);
    const kolom = (label, isi) => MugenUI.el("div", { class: "pa-kolom" }, [lbl(label), isi]);
    const info = (teks) => MugenUI.el("div", { class: "bs-info pa-info" }, [
      MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }),
      MugenUI.el("span", {}, teks),
    ]);
    const judulKartu = (ikon, teks) => MugenUI.el("h3", { class: "pa-judul" }, [
      MugenUI.el("span", { class: "pa-judul-ikon", html: ikon }), teks]);

    // ---- Kartu 1: Jam Kerja & Geofencing ----
    const inputJamMasuk = MugenUI.el("input", { type: "time", value: settings.jam_masuk || "09:00" });
    const inputToleransi = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: MugenUI.nilaiTampilAngka(settings.toleransi_menit) });
    const inputJamPulang = MugenUI.el("input", { type: "time", value: settings.jam_pulang || "20:00" });
    const selRadius = MugenUI.el("select", {}, [100, 250, 500, 750, 1000].map((r) =>
      MugenUI.el("option", { value: String(r) }, `${r} meter`)));
    selRadius.value = String(settings.radius_meter || 500);
    wadah.appendChild(MugenUI.el("div", { class: "card pa-kartu" }, [
      judulKartu(MugenIcons.clock, "Jam Kerja & Geofencing"),
      MugenUI.el("div", { class: "pa-grid4" }, [
        kolom("Jam Masuk", MugenUI.selectIcon(MugenIcons.clock, inputJamMasuk)),
        kolom("Toleransi Masuk (menit)", inputToleransi),
        kolom("Jam Pulang", MugenUI.selectIcon(MugenIcons.clock, inputJamPulang)),
        kolom("Radius Absensi", MugenUI.selectIcon(MugenIcons.mapPin, selRadius)),
      ]),
    ]));

    // FITUR Toleransi Absen Lebih Awal (feedback Owner): SEBELUMNYA Check In
    // SELALU ditolak keras sebelum Jam Masuk PERSIS -- field ini menggeser
    // BATAS AWAL yang diizinkan Check In (Jam Masuk dikurangi nilai ini),
    // TIDAK mengubah Jam Masuk/status tepat waktu itu sendiri. Default 0 =
    // perilaku lama (harus tepat Jam Masuk atau lebih).
    const inputToleransiAbsenAwal = MugenUI.el("input", { type: "number", min: "0", placeholder: "—",
      value: MugenUI.nilaiTampilAngka(settings.toleransi_absen_awal_menit) });
    wadah.appendChild(MugenUI.el("div", { class: "card pa-kartu" }, [
      judulKartu(MugenIcons.chevronGanda, "Toleransi Absen Lebih Awal"),
      MugenUI.el("div", { class: "pa-split" }, [
        kolom("Toleransi Absen Lebih Awal (menit)", inputToleransiAbsenAwal),
        MugenUI.el("span", { class: "pa-sekat" }),
        info("Mengizinkan karyawan melakukan Check In sebelum jam masuk sesuai toleransi yang ditentukan. Tidak mengubah status ketepatan waktu (tetap dianggap masuk tepat waktu). Kosongkan/0 kalau tidak ingin mengizinkan Check In lebih awal."),
      ]),
    ]));

    // ---- Kartu 3: Limit + Toleransi Pulang Lebih Awal ----
    const inputBatasTerlambat = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: MugenUI.nilaiTampilAngka(settings.batas_menit_terlambat) });
    const inputBatasPulangAwal = MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: MugenUI.nilaiTampilAngka(settings.batas_menit_pulang_awal) });
    // FITUR Uang Harian Dinamis: field BARU, KHUSUS dipakai mesin kalkulasi
    // Uang Harian Dinamis (menu Pengaturan > Uang Harian) -- TIDAK memengaruhi
    // status/badge/keterangan Absensi di atas sama sekali (pulang lebih awal
    // di Absensi tetap dihitung tanpa toleransi seperti sebelumnya).
    const inputToleransiPulangAwal = MugenUI.el("input", { type: "number", min: "0", placeholder: "—",
      value: MugenUI.nilaiTampilAngka(settings.toleransi_pulang_awal_menit) });
    wadah.appendChild(MugenUI.el("div", { class: "card pa-kartu" }, [
      judulKartu(MugenIcons.filter, "Limit Keterlambatan & Pulang Lebih Awal"),
      MugenUI.el("div", { class: "pa-split pa-split--dua" }, [
        MugenUI.el("div", { class: "pa-dua" }, [
          kolom("Limit Keterlambatan per Bulan (menit)", inputBatasTerlambat),
          kolom("Limit Pulang Lebih Awal per Bulan (menit)", inputBatasPulangAwal),
        ]),
        MugenUI.el("span", { class: "pa-sekat" }),
        info("Batas akumulasi keterlambatan dan pulang lebih awal per bulan, per barber (dua anggaran terpisah). Limit akan direset setiap tanggal 1 di bulan berikutnya. Pengaturan ini tidak memblokir Check In / Check Out, hanya dicatat di Keterangan (dengan tanda merah)."),
      ]),
      MugenUI.el("hr", { class: "pa-garis" }),
      judulKartu(MugenIcons.logout, "Toleransi Pulang Lebih Awal"),
      MugenUI.el("div", { class: "pa-split" }, [
        kolom("Toleransi Pulang Lebih Awal (menit)", inputToleransiPulangAwal),
        MugenUI.el("span", { class: "pa-sekat" }),
        info("Digunakan hanya untuk perhitungan Uang Harian Dinamis (menu Pengaturan > Uang Harian). Tidak mengubah status absensi (tetap dianggap pulang sesuai aturan)."),
      ]),
    ]));

    // ---- Kartu 4: Lokasi Toko ----
    const inputLokasiNama = MugenUI.el("input", { type: "text", value: settings.lokasi_nama || "", placeholder: "Contoh: Rivoir Barbershop Pusat" });
    const inputLat = MugenUI.el("input", { type: "text", value: settings.lokasi_latitude != null ? String(settings.lokasi_latitude) : "", placeholder: "Latitude", readonly: "" });
    const inputLng = MugenUI.el("input", { type: "text", value: settings.lokasi_longitude != null ? String(settings.lokasi_longitude) : "", placeholder: "Longitude", readonly: "" });
    const NAMA_TOMBOL_LOKASI = "Gunakan Lokasi Saat Ini";
    const btnLokasiSaatIni = MugenUI.el("button", { type: "button", class: "pa-btn-lokasi" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.target }), NAMA_TOMBOL_LOKASI]);
    const teksTombolLokasi = (t) => { btnLokasiSaatIni.lastChild.textContent = t; };
    const lokasiError = MugenUI.el("div", { class: "login-error" });
    wadah.appendChild(MugenUI.el("div", { class: "card pa-kartu" }, [
      judulKartu(MugenIcons.mapPin, "Lokasi Toko"),
      MugenUI.el("div", { class: "pa-lokasi" }, [
        kolom("Nama Lokasi", inputLokasiNama),
        kolom("Latitude", inputLat),
        kolom("Longitude", inputLng),
        MugenUI.el("div", { class: "pa-kolom pa-kolom--tombol" }, [btnLokasiSaatIni]),
      ]),
      lokasiError,
    ]));

    btnLokasiSaatIni.addEventListener("click", () => {
      lokasiError.textContent = "";
      if (!navigator.geolocation) {
        lokasiError.textContent = "Perangkat/browser ini tidak mendukung Geolocation.";
        return;
      }
      btnLokasiSaatIni.disabled = true;
      teksTombolLokasi("Mengambil lokasi…");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          inputLat.value = String(pos.coords.latitude);
          inputLng.value = String(pos.coords.longitude);
          btnLokasiSaatIni.disabled = false;
          teksTombolLokasi(NAMA_TOMBOL_LOKASI);
        },
        (err) => {
          lokasiError.textContent = "Gagal mengambil lokasi: " + (err.message || "izin lokasi ditolak.");
          btnLokasiSaatIni.disabled = false;
          teksTombolLokasi(NAMA_TOMBOL_LOKASI);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
      );
    });

    const errorBox = MugenUI.el("div", { class: "login-error" });
    const btnSimpan = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan pa-btn-simpan" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), "Simpan Pengaturan Absensi"]);
    wadah.appendChild(errorBox);
    wadah.appendChild(btnSimpan);

    btnSimpan.addEventListener("click", async () => {
      errorBox.textContent = "";
      const body2 = {
        jam_masuk: inputJamMasuk.value, toleransi_menit: Number(inputToleransi.value),
        jam_pulang: inputJamPulang.value, radius_meter: Number(selRadius.value),
        lokasi_nama: inputLokasiNama.value.trim(),
        batas_menit_terlambat: Number(inputBatasTerlambat.value),
        batas_menit_pulang_awal: Number(inputBatasPulangAwal.value),
        toleransi_pulang_awal_menit: Number(inputToleransiPulangAwal.value),
        toleransi_absen_awal_menit: Number(inputToleransiAbsenAwal.value),
      };
      if (inputLat.value) body2.lokasi_latitude = Number(inputLat.value);
      if (inputLng.value) body2.lokasi_longitude = Number(inputLng.value);
      try {
        await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put("/api/attendance/settings", body2));
        MugenUI.toast("Pengaturan Absensi disimpan.", "success");
      } catch (e) {
        errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });
  }

  // ---- Kuota Cuti & Libur (PERMINTAAN OWNER: dipindahkan dari Setting >
  // Karyawan ke sini, jadi tab sendiri -- supaya pengaturan seputar Absensi/
  // Izin & Cuti berkumpul di satu menu). Gate SAMA seperti wewenang
  // approve/tolak pengajuan Izin & Cuti (izin_cuti_karyawan, lihat
  // routers/izin_cuti.py::ambil_cuti_settings()/ubah_cuti_settings() --
  // pemanggil di sini hanya menyembunyikan/menampilkan tab, BUKAN
  // satu-satunya lapis perlindungan).
  //
  // FITUR Kebijakan Cuti Dinamis: opsional per tenant -- default 0/off
  // (kuota TIDAK dipakai, H-min TIDAK ada, bersamaan TIDAK dibatasi),
  // HANYA berlaku jenis='cuti' (izin TIDAK PERNAH tersentuh). Owner/
  // Admin/Staff (yang membuat pengajuan ATAS NAMA barber lewat menu
  // Izin & Cuti) SELALU melewati kebijakan ini -- HANYA barber sendiri
  // (self-service) yang tunduk penuh, lihat izin_cuti_db.py::
  // _validasi_kebijakan_cuti().
  // PENGHAPUSAN Input Data Barber (keputusan Owner): kartu "Tandai Libur"
  // DULU menempel di menu Input Data (mode "Input Data Barber", sudah
  // dihapus total) -- dipindah ke sini (tab "Kuota Cuti & Libur", namanya
  // pas) karena fungsinya murni menandai barber libur, tidak terkait
  // transaksi/mode input apa pun. Endpoint backend (POST/DELETE
  // /api/input-data/libur, dikelola kuota_libur_db.py) TIDAK berubah sama
  // sekali -- hanya lokasi form-nya yang pindah.
  async function renderTandaiLiburManual(root) {
    // RESTYLE (PERMINTAAN Owner, tampilan saja): kartu "Tandai Libur Manual"
    // di kolom kiri tab Kuota Cuti & Libur. Endpoint/logika TIDAK berubah.
    const card = MugenUI.el("div", { class: "card kc-kartu" });
    root.appendChild(card);
    card.appendChild(MugenUI.el("div", { class: "kc-kepala-kartu" }, [
      MugenUI.el("span", { class: "lk-ikon", html: MugenIcons.calendarTambah }),
      MugenUI.el("div", {}, [
        MugenUI.el("h3", {}, "Tandai Libur Manual"),
        MugenUI.el("div", { class: "subtitle" }, "Menandai tanggal libur untuk karyawan tertentu."),
      ]),
    ]));

    let barbers = [];
    try {
      barbers = await MugenApi.get("/api/input-data/barbers", { useCache: true });
    } catch (e) {
      card.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
      return;
    }

    const liburTanggal = MugenUI.el("input", { type: "date", value: MugenUI.isoHariIniWib() });
    const liburBarberSel = MugenUI.el("select");
    liburBarberSel.appendChild(MugenUI.el("option", { value: "" }, "Pilih barber / karyawan"));
    for (const b of barbers) liburBarberSel.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
    const btnTandaiLibur = MugenUI.el("button", { type: "button", class: "btn-primary kc-btn-utama" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.calendarTambah }), "Tandai Libur"]);
    const btnBatalkanLibur = MugenUI.el("button", { type: "button", class: "pa-btn-lokasi" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.close }), "Batalkan Libur"]);

    const lbl = (t) => MugenUI.el("label", { class: "bm-label" }, t);
    card.appendChild(MugenUI.el("div", { class: "pa-kolom" }, [lbl("Tanggal"), MugenUI.selectIcon(MugenIcons.calendar, liburTanggal)]));
    card.appendChild(MugenUI.el("div", { class: "pa-kolom", style: "margin-top:12px;" }, [lbl("Barber / Karyawan"), MugenUI.selectIcon(MugenIcons.karyawan, liburBarberSel)]));
    card.appendChild(MugenUI.el("div", { class: "kc-tombol" }, [btnTandaiLibur, btnBatalkanLibur]));

    function liburBody() {
      return { barber_id: Number(liburBarberSel.value) || null, tanggal: liburTanggal.value };
    }
    btnTandaiLibur.addEventListener("click", async () => {
      if (!liburBarberSel.value) { MugenUI.toast("Pilih barber dulu.", "error"); return; }
      try {
        const hasil = await MugenUI.withButtonLoading(btnTandaiLibur, () => MugenApi.post("/api/input-data/libur", liburBody()));
        // PERMINTAAN OWNER: Tandai Libur bisa "dikonversi" otomatis kalau
        // Kuota Libur bulan itu sudah habis (lihat kuota_libur_db.py) --
        // beri tahu Admin/Owner persis apa yang terjadi, bukan selalu
        // "Ditandai libur" walau sebenarnya tercatat sebagai Cuti.
        if (hasil.jenis === "cuti") {
          MugenUI.toast("Kuota Libur bulan ini sudah habis -- tanggal ini dicatat sebagai Cuti.", "success", { force: true });
        } else if (hasil.jenis === "kelebihan_kuota") {
          MugenUI.toast("Kuota Libur & Izin/Cuti bulan ini sama-sama sudah habis -- tetap ditandai libur (distabilo merah di Rekap).", "success", { force: true });
        } else {
          MugenUI.toast("Ditandai libur.", "success");
        }
      } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
    });
    btnBatalkanLibur.addEventListener("click", async () => {
      if (!liburBarberSel.value) { MugenUI.toast("Pilih barber dulu.", "error"); return; }
      try {
        await MugenUI.withButtonLoading(btnBatalkanLibur, () => MugenApi.del("/api/input-data/libur", liburBody()));
        MugenUI.toast("Libur dibatalkan.", "success");
      } catch (e) { MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error"); }
    });
  }

  async function renderKuotaCuti(root) {
    // RESTYLE (PERMINTAAN Owner, tampilan saja): header halaman, kolom kiri
    // (Tandai Libur Manual + Informasi Aturan), kolom kanan (Pengaturan Izin
    // & Cuti dalam empat bagian). Field, payload, endpoint TIDAK berubah.
    //
    // FITUR Kebijakan Cuti Dinamis: opsional per tenant -- default 0/off
    // (kuota TIDAK dipakai, H-min TIDAK ada, bersamaan TIDAK dibatasi),
    // HANYA berlaku jenis='cuti' (izin TIDAK PERNAH tersentuh). Owner/
    // Admin/Staff (yang membuat pengajuan ATAS NAMA barber lewat menu
    // Izin & Cuti) SELALU melewati kebijakan ini -- HANYA barber sendiri
    // (self-service) yang tunduk penuh, lihat izin_cuti_db.py::
    // _validasi_kebijakan_cuti().
    root.appendChild(MugenUI.el("div", { class: "lk-halaman-kepala" }, [
      MugenUI.el("span", { class: "lk-halaman-ikon", html: MugenIcons.calendar }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Kuota Cuti & Libur"),
        MugenUI.el("div", { class: "subtitle" }, "Kelola kuota izin, cuti, dan libur karyawan serta tandai libur manual."),
      ]),
    ]));
    const grid = MugenUI.el("div", { class: "kc-grid" });
    root.appendChild(grid);
    const kiri = MugenUI.el("div", { class: "kc-kolom" });
    const kanan = MugenUI.el("div", { class: "kc-kolom" });
    grid.appendChild(kiri);
    grid.appendChild(kanan);

    await renderTandaiLiburManual(kiri);

    const poin = (t) => MugenUI.el("li", {}, t);
    kiri.appendChild(MugenUI.el("div", { class: "card kc-kartu" }, [
      MugenUI.el("h3", { class: "pa-judul" }, [MugenUI.el("span", { class: "pa-judul-ikon", html: MugenIcons.infoCircle }), "Informasi Aturan"]),
      MugenUI.el("ul", { class: "kc-aturan" }, [
        poin("Izin dan Cuti menggunakan satu saldo gabungan (bukan jatah terpisah)."),
        poin("Izin boleh diajukan mendadak, maksimal 2 hari berturut-turut per pengajuan; lebih dari itu wajib memakai Cuti."),
        poin("Kuota Libur dihitung per bulan kalender."),
        poin("Jika kuota libur habis, libur berikutnya otomatis dicatat sebagai Cuti dan mengurangi saldo Izin & Cuti."),
        poin("Jika seluruh kuota habis, tanggal tetap dicatat sebagai Libur, namun ditandai merah pada Rekap Bulanan."),
        poin("Kebijakan hanya mengikat pengajuan dari akun karyawan sendiri; Owner/Admin tetap bebas membuat pengajuan atas nama karyawan."),
      ]),
    ]));

    const card = MugenUI.el("div", { class: "card kc-kartu" });
    kanan.appendChild(card);
    card.appendChild(MugenUI.el("h3", { class: "pa-judul" }, [
      MugenUI.el("span", { class: "pa-judul-ikon", html: MugenIcons.setting }), "Pengaturan Izin & Cuti"]));

    let settings;
    try {
      settings = await MugenApi.get("/api/izin-cuti/pengaturan");
    } catch (e) {
      card.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
      return;
    }

    const lbl = (t) => MugenUI.el("label", { class: "bm-label" }, t);
    const kolom = (label, isi) => MugenUI.el("div", { class: "pa-kolom" }, [lbl(label), isi]);
    const info = (teks) => MugenUI.el("div", { class: "bs-info pa-info" }, [
      MugenUI.el("span", { class: "bs-info-ikon", html: MugenIcons.infoCircle }), MugenUI.el("span", {}, teks)]);
    const bagian = (ikon, judul, ...isi) => MugenUI.el("div", { class: "kc-bagian" }, [
      MugenUI.el("h4", { class: "kc-bagian-judul" }, [MugenUI.el("span", { html: ikon }), judul]), ...isi]);
    const angka = (nilai) => MugenUI.el("input", { type: "number", min: "0", placeholder: "—", value: MugenUI.nilaiTampilAngka(nilai) });

    // Periode Kuota: durasi (0/kosong = kuota mati) + tanggal mulai periode pertama.
    const inputKuotaPeriode = angka(settings.kuota_periode_bulan);
    const inputPeriodeMulaiDasar = MugenUI.el("input", { type: "date", value: settings.periode_mulai_dasar || "" });
    const inputKuotaDipecah = MugenUI.el("input", { type: "checkbox" });
    inputKuotaDipecah.checked = settings.kuota_boleh_dipecah !== false;
    const cekDipecah = MugenUI.el("label", { class: "kc-cek" }, [inputKuotaDipecah, document.createTextNode("Boleh Dipecah (dicicil beberapa kali dalam periode)")]);
    const bagianPeriode = bagian(MugenIcons.calendar, "Periode Kuota",
      MugenUI.el("div", { class: "pa-dua" }, [
        kolom("Durasi Periode (bulan) — 0 = kuota mati", inputKuotaPeriode),
        kolom("Mulai Periode Pertama", MugenUI.selectIcon(MugenIcons.calendar, inputPeriodeMulaiDasar)),
      ]),
      cekDipecah,
      MugenUI.el("div", { class: "kc-catatan" },
        "Periode berikutnya otomatis lanjut dari tanggal mulai (mis. mulai 1 September, 3 bulan -> Sep-Nov, lalu Des-Feb). Sisa kuota tidak terbawa ke periode berikutnya. Kosongkan/0 untuk mematikan kuota."));

    const inputKuotaGabungan = angka(settings.kuota_gabungan_hari);
    const bagianGabungan = bagian(MugenIcons.layers, "Kuota Izin & Cuti (Gabungan)",
      MugenUI.el("div", { class: "pa-split" }, [
        kolom("Maksimal Izin + Cuti per Periode (hari)", inputKuotaGabungan),
        MugenUI.el("span", { class: "pa-sekat" }),
        info("Satu saldo bersama, bukan jatah terpisah."),
      ]));

    const inputHMin = angka(settings.h_min_pengajuan);
    const inputMaksimalBersamaan = angka(settings.maksimal_bersamaan);
    const bagianAturan = bagian(MugenIcons.calendar, "Aturan Pengajuan Cuti",
      MugenUI.el("div", { class: "pa-dua" }, [
        kolom("Minimal H- Cuti (hari) — 0 = tanpa batas", inputHMin),
        kolom("Maksimal Cuti Bersamaan (orang) — 0 = tanpa batas", inputMaksimalBersamaan),
      ]),
      MugenUI.el("div", { class: "kc-catatan" }, "Hanya berlaku untuk Cuti, tidak untuk Izin."));

    // PERMINTAAN OWNER: jatah "Kuota Libur/bulan" untuk Tandai Libur
    // MANUAL -- 0 = tidak dibatasi (perilaku lama, tidak ada cascade apa
    // pun). Begitu kuota ini habis, Tandai Libur berikutnya bulan itu
    // OTOMATIS dicatat sebagai Cuti -- lihat kuota_libur_db.py.
    const inputKuotaLibur = angka(settings.kuota_libur_bulanan);
    const bagianLibur = bagian(MugenIcons.calendar, "Kuota Libur per Bulan",
      MugenUI.el("div", { class: "pa-split" }, [
        kolom("Kuota Libur per Barber (hari) — 0 = tidak dibatasi", inputKuotaLibur),
        MugenUI.el("span", { class: "pa-sekat" }),
        info("Jumlah hari libur yang dapat diberikan kepada setiap barber dalam 1 bulan kalender."),
      ]));

    const errorBox = MugenUI.el("div", { class: "login-error" });
    const btnSimpan = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan kc-btn-simpan" }, [
      MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.simpan }), "Simpan Pengaturan Izin & Cuti"]);
    card.appendChild(MugenUI.el("div", { class: "kc-bagian-wadah" }, [bagianPeriode, bagianGabungan, bagianAturan, bagianLibur]));
    card.appendChild(errorBox);
    card.appendChild(btnSimpan);

    btnSimpan.addEventListener("click", async () => {
      errorBox.textContent = "";
      const payload = {
        kuota_periode_bulan: Number(inputKuotaPeriode.value) || 0,
        periode_mulai_dasar: inputPeriodeMulaiDasar.value || null,
        kuota_gabungan_hari: Number(inputKuotaGabungan.value) || 0,
        kuota_boleh_dipecah: inputKuotaDipecah.checked,
        h_min_pengajuan: Number(inputHMin.value) || 0,
        maksimal_bersamaan: Number(inputMaksimalBersamaan.value) || 0,
        kuota_libur_bulanan: Number(inputKuotaLibur.value) || 0,
      };
      try {
        await MugenUI.withButtonLoading(btnSimpan, () => MugenApi.put("/api/izin-cuti/pengaturan", payload));
        MugenUI.toast("Pengaturan Izin & Cuti disimpan.", "success", { force: true });
      } catch (e) {
        errorBox.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
      }
    });
  }

  // ================= OWNER/ADMIN: Daftar + Laporan + Audit =================
  async function renderAdminView(root) {
    // PERFORMA (PERMINTAAN Owner: "menu Absensi loading terasa lama"): dulu
    // semua prasyarat di bawah di-await BERURUTAN (izin menu, export, kuota
    // cuti, daftar karyawan, hak akses) PLUS isi tab Pengaturan & Kuota Cuti
    // dibangun penuh -- baru setelah itu Daftar Absensi (tab yang langsung
    // terlihat) mulai diambil. Sekarang: prasyarat diambil PARALEL, daftar
    // karyawan (hanya untuk dropdown filter) tidak ditunggu, Daftar Absensi
    // (data HARI INI) diambil lebih dulu, dan data tab lain dimuat diam-diam
    // sesudahnya (atau seketika saat tab-nya dibuka).
    const userAktif = MugenState.getUser();
    const isOwnerAktif = userAktif.role === "admin";
    // Owner selalu boleh mengatur Pengaturan Absensi; staff HANYA kalau diberi
    // izin_absensi_pengaturan lewat Setting > Hak Akses User.
    const izinSettingsPromise = isOwnerAktif
      ? Promise.resolve(true)
      : MugenApi.get("/api/pengaturan/hak-akses-admin").then((izin) => !!izin.izin_absensi_pengaturan).catch(() => false);
    const barbersPromise = MugenApi.get("/api/input-data/karyawan", { useCache: true }).catch(() => []);
    const [levelAbsensi, bolehExportExcel, bolehAturKuotaCuti, bolehAturSettings] = await Promise.all([
      MugenMenuAccess.get("absensi"),
      // REVISI Hak Akses (sub-item BARU izin_absensi_export_excel) -- dipakai
      // tombolExport() di bawah, SELAIN gate paket "export_excel".
      MugenMenuAccess.has("izin_absensi_export_excel"),
      // PERMINTAAN OWNER: gate tab "Kuota Cuti & Libur" SAMA seperti wewenang
      // approve/tolak pengajuan Izin & Cuti (izin_cuti_karyawan).
      MugenMenuAccess.has("izin_cuti_karyawan"),
      izinSettingsPromise,
    ]);
    root.innerHTML = ""; // buang skeleton sementara dari render()
    // AUDIT Hak Akses Menu (permintaan Owner): "Tidak Ada Akses" -- HANYA
    // pesan kosong, tanpa riwayat/pengaturan apa pun.
    if (levelAbsensi === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }

    // ---- Tab menu (diminta Owner -- sebelumnya SEMUA card ditumpuk satu
    // halaman panjang): kelompok terpisah, TIDAK saling memuat ulang data
    // saat pindah tab (semua dimuat SEKALI di awal seperti sebelumnya, tab
    // tinggal menyembunyikan/menampilkan panel via display:none -- murni
    // perubahan TATA LETAK, bukan logika pemuatan data). "Pengaturan" HANYA
    // muncul untuk yang boleh (bolehAturSettings, sama seperti sebelumnya).
    const tabItems = [
      { key: "daftar", label: "Daftar Absensi" },
      { key: "limit-kuota", label: "Sisa Limit & Kuota" },
      { key: "koreksi", label: "Pengajuan Koreksi" },
      { key: "audit", label: "Log Audit" },
    ];
    if (bolehAturSettings) tabItems.push({ key: "pengaturan", label: "Pengaturan" });
    if (bolehAturKuotaCuti) tabItems.push({ key: "kuota-cuti", label: "Kuota Cuti & Libur" });

    const panels = {};
    for (const item of tabItems) {
      panels[item.key] = MugenUI.el("div", { style: item.key === tabItems[0].key ? "" : "display:none;" });
    }
    // Pemuat data per tab (diisi di bawah): dijalankan SEKALI -- diam-diam
    // setelah Daftar Absensi tampil, atau seketika kalau tab-nya dibuka lebih
    // dulu oleh user.
    const pemuatTab = {};
    const tabSudahMulai = new Set();
    function muatTab(key) {
      if (tabSudahMulai.has(key) || !pemuatTab[key]) return;
      tabSudahMulai.add(key);
      for (const f of pemuatTab[key]) {
        try {
          const hasil = f();
          if (hasil && hasil.catch) hasil.catch(() => {});
        } catch (e) { /* tiap pemuat menangani errornya sendiri */ }
      }
    }
    const tabsWidget = MugenUI.tabs(tabItems, {
      onChange: (key) => {
        for (const k in panels) panels[k].style.display = k === key ? "" : "none";
        muatTab(key);
      },
    });
    root.appendChild(tabsWidget.bar);
    for (const item of tabItems) root.appendChild(panels[item.key]);
    tabsWidget.moveIndicator();

    // Isi tab Pengaturan & Kuota Cuti dibangun DIAM-DIAM (lihat pemuatTab).
    if (bolehAturSettings) pemuatTab.pengaturan = [() => renderPengaturanAbsensi(panels.pengaturan)];
    if (bolehAturKuotaCuti) pemuatTab["kuota-cuti"] = [() => renderKuotaCuti(panels["kuota-cuti"])];

    // ---- Tab "Sisa Limit & Kuota" (RESTYLE, PERMINTAAN Owner, tampilan saja):
    // header halaman + dua kartu berdampingan (Sisa Limit Bulan Ini | Sisa
    // Kuota Izin, Cuti & Libur), baris per barber dengan pil berwarna --
    // hijau normal, kuning mendekati batas (<= ambang peringatan), merah
    // habis. Data/endpoint/rumus TIDAK berubah. ----
    const lkPil = (teks, tingkat) => MugenUI.el("span", { class: `lk-pil lk-pil--${tingkat}` }, teks);
    const lkNama = (nama) => MugenUI.el("div", { class: "lk-nama" }, [
      MugenUI.el("span", { class: "lk-avatar", html: MugenIcons.user }), MugenUI.el("span", {}, nama),
    ]);
    function lkTabel(kepala, rows, buatSel, kosong) {
      const wrap = MugenUI.el("div", { class: "lk-tabel" });
      wrap.appendChild(MugenUI.el("div", { class: "lk-baris lk-baris--kepala" },
        kepala.map((k) => MugenUI.el("div", { html: k }))));
      if (!rows.length) {
        wrap.appendChild(MugenUI.el("div", { class: "lk-kosong" }, kosong));
        return wrap;
      }
      for (const r of rows) wrap.appendChild(MugenUI.el("div", { class: "lk-baris" }, buatSel(r)));
      return wrap;
    }
    function lkKartu(ikon, judul, deskripsi) {
      const badan = MugenUI.el("div");
      const sub = MugenUI.el("div", { class: "lk-kartu-sub" }, deskripsi);
      const kartu = MugenUI.el("div", { class: "card lk-kartu" }, [
        MugenUI.el("div", { class: "lk-kartu-kepala" }, [
          MugenUI.el("span", { class: "lk-ikon", html: ikon }),
          MugenUI.el("div", {}, [MugenUI.el("h2", {}, judul), sub]),
        ]),
        badan,
      ]);
      return { kartu, badan, sub };
    }
    panels["limit-kuota"].appendChild(MugenUI.el("div", { class: "lk-halaman-kepala" }, [
      MugenUI.el("span", { class: "lk-halaman-ikon", html: MugenIcons.kalenderCek }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Sisa Limit & Kuota"),
        MugenUI.el("div", { class: "subtitle" }, "Limit keterlambatan, pulang lebih awal, serta kuota izin, cuti dan libur karyawan."),
      ]),
    ]));
    const lkGrid = MugenUI.el("div", { class: "lk-grid" });
    panels["limit-kuota"].appendChild(lkGrid);

    // ---- Sisa Limit Keterlambatan & Pulang Lebih Awal (bulan berjalan) ----
    const limit = lkKartu(MugenIcons.clock, "Sisa Limit Bulan Ini",
      "Limit keterlambatan dan pulang lebih awal dihitung per barber, dalam menit per bulan, dan otomatis reset setiap tanggal 1.");
    lkGrid.appendChild(limit.kartu);
    const limitBody = limit.badan;
    const pilLimit = (menit, ambang) => {
      const tingkat = menit <= 0 ? "merah" : (menit <= (ambang ?? 40) ? "kuning" : "hijau");
      return lkPil(`${menit} menit`, tingkat);
    };
    async function loadLimit() {
      await MugenUI.refreshInto(limitBody, async () => {
        let rows;
        try {
          rows = await MugenApi.get("/api/attendance/ringkasan-bulan");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        return lkTabel(["Barber", "Sisa Limit<br>Keterlambatan", "Sisa Limit<br>Pulang Lebih Awal"], rows, (r) => [
          lkNama(r.nama_barber),
          MugenUI.el("div", { class: "lk-sel" }, pilLimit(r.sisa_limit_terlambat, r.ambang_peringatan_menit)),
          MugenUI.el("div", { class: "lk-sel" }, pilLimit(r.sisa_limit_pulang_awal, r.ambang_peringatan_menit)),
        ], "Belum ada barber aktif.");
      }, { senyap: true, skeleton: { kind: "table", cols: 3, rows: 3 } });
    }
    pemuatTab["limit-kuota"] = [loadLimit];

    // ---- KOREKSI Owner: ringkasan Sisa Kuota Izin, Cuti & Libur semua
    // barber sekaligus -- pola SAMA seperti "Sisa Limit Bulan Ini" di
    // atas. Pil merah per kolom kalau kuota kolom itu sudah habis (Izin &
    // Cuti: sisa_gabungan <= 0; Libur: terpakai >= kuota). ----
    const kuota = lkKartu(MugenIcons.calendar, "Sisa Kuota Izin, Cuti & Libur",
      "Izin dan Cuti menggunakan satu saldo gabungan per periode. Kuota Libur akan direset setiap bulan.");
    lkGrid.appendChild(kuota.kartu);
    const kuotaBody = kuota.badan;
    async function loadRingkasanKuota() {
      await MugenUI.refreshInto(kuotaBody, async () => {
        let rows;
        try {
          rows = await MugenApi.get("/api/izin-cuti/saldo-semua-barber");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        // PERMINTAAN OWNER: tampilkan TERPAKAI/kuota (bukan sisa/kuota) --
        // konsisten dengan kartu barber.
        return lkTabel(["Barber", "Izin & Cuti<br>(Terpakai / Kuota)", "Libur Bulan Ini<br>(Terpakai / Kuota)"], rows, (r) => {
          const izinCuti = r.aktif
            ? lkPil(`${r.kuota_gabungan - r.sisa_gabungan} / ${r.kuota_gabungan} hari`, r.sisa_gabungan <= 0 ? "merah" : "hijau")
            : lkPil("-", "netral");
          const lb = r.libur;
          const libur = lb && lb.aktif
            ? lkPil(`${lb.terpakai} / ${lb.kuota} hari`, lb.terpakai >= lb.kuota ? "merah" : "hijau")
            : lkPil("-", "netral");
          return [lkNama(r.nama_barber), MugenUI.el("div", { class: "lk-sel" }, izinCuti), MugenUI.el("div", { class: "lk-sel" }, libur)];
        }, "Belum ada barber aktif.");
      }, { senyap: true, skeleton: { kind: "table", cols: 3, rows: 3 } });
    }
    pemuatTab["limit-kuota"].push(loadRingkasanKuota);

    // ---- Filter & Daftar Absensi ----
    // RESTYLE (PERMINTAAN Owner, tampilan): kartu "Filter Daftar Absensi"
    // (Karyawan / Status / Periode berlabel, tombol Cetak PDF & Export Excel
    // di kanan atas) dan kartu "Daftar Absensi" berisi tabel berkepala
    // lavender, avatar nama, pil status berikon, tombol Lihat Detail.
    // Data, endpoint, dan filter TIDAK berubah.
    const filterCard = MugenUI.el("div", { class: "card uh-kartu" });
    const listCard = MugenUI.el("div", { class: "card uh-kartu" });
    panels.daftar.appendChild(filterCard);
    panels.daftar.appendChild(listCard);

    const filBarber = MugenUI.el("select");
    filBarber.appendChild(MugenUI.el("option", { value: "" }, "Semua Karyawan"));
    // Daftar karyawan hanya untuk dropdown filter -- TIDAK ditunggu sebelum
    // Daftar Absensi diambil; opsinya menyusul begitu datanya tiba.
    barbersPromise.then((barbers) => {
      for (const b of barbers) filBarber.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
    });
    const filStatus = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "" }, "Semua Status"),
      MugenUI.el("option", { value: "belum_check_in" }, "Belum Check In"),
      MugenUI.el("option", { value: "sedang_bekerja" }, "Sedang Bekerja"),
      MugenUI.el("option", { value: "sudah_check_out" }, "Sudah Check Out"),
      MugenUI.el("option", { value: "tidak_check_in" }, "Tidak Check In"),
      MugenUI.el("option", { value: "tidak_check_out" }, "Tidak Check Out"),
    ]);
    const filPeriode = MugenUI.el("select", {}, [
      MugenUI.el("option", { value: "hari" }, "Hari Ini"),
      MugenUI.el("option", { value: "minggu" }, "Minggu Ini"),
      MugenUI.el("option", { value: "bulan" }, "Bulan Ini"),
      MugenUI.el("option", { value: "rentang" }, "Rentang Tanggal"),
    ]);
    const today = MugenUI.isoHariIniWib();
    const inputDari = MugenUI.el("input", { type: "date", value: today });
    const inputSampai = MugenUI.el("input", { type: "date", value: today });
    const kolomDari = MugenUI.el("div", { class: "pa-kolom", style: "display:none;" }, [MugenUI.el("label", { class: "bm-label" }, "Dari Tanggal"), inputDari]);
    const kolomSampai = MugenUI.el("div", { class: "pa-kolom", style: "display:none;" }, [MugenUI.el("label", { class: "bm-label" }, "Sampai Tanggal"), inputSampai]);
    const kolomFilter = (label, isi) => MugenUI.el("div", { class: "pa-kolom" }, [MugenUI.el("label", { class: "bm-label" }, label), isi]);

    function rentangPeriode() {
      // BUGFIX (audit): dulu `new Date()` (waktu lokal BROWSER, belum tentu
      // WIB) dipakai untuk aritmatika tanggal lalu dikonversi balik lewat
      // toISOString() (UTC) -- dua sumber pergeseran zona waktu sekaligus.
      // MugenUI.tambahHariWib()/awalBulanWib() murni aritmatika kalender
      // dari `today` yang SUDAH benar (WIB), tanpa konversi UTC sama sekali.
      if (filPeriode.value === "hari") return { tanggal: today };
      if (filPeriode.value === "minggu") {
        return { tanggal_dari: MugenUI.tambahHariWib(today, -6), tanggal_sampai: today };
      }
      if (filPeriode.value === "bulan") {
        return { tanggal_dari: MugenUI.awalBulanWib(today), tanggal_sampai: today };
      }
      return { tanggal_dari: inputDari.value, tanggal_sampai: inputSampai.value };
    }

    filPeriode.addEventListener("change", () => {
      const rentang = filPeriode.value === "rentang";
      kolomDari.style.display = rentang ? "" : "none";
      kolomSampai.style.display = rentang ? "" : "none";
      loadList();
    });

    function paramsAktif() {
      const params = { ...rentangPeriode() };
      if (filBarber.value) params.barber_id = filBarber.value;
      if (filStatus.value) params.status = filStatus.value;
      return params;
    }

    // AUDIT (enforcement paket/subscription): SEBELUMNYA tombol Excel ikut
    // digerbang oleh "export_pdf" (kode SALAH -- backend
    // routers/attendance.py:239 menggerbangnya dengan "export_excel",
    // kode BEDA) -- akibatnya tenant yang punya export_excel TAPI TIDAK
    // punya export_pdf kehilangan tombol Excel sama sekali, dan tenant
    // sebaliknya (punya export_pdf, tidak punya export_excel) melihat
    // tombol Excel yang selalu gagal 403. Sekarang tiap tombol dicek
    // fiturnya SENDIRI-SENDIRI, sesuai gate backend masing-masing.
    function tombolExport() {
      const wrap = MugenUI.el("div", { class: "ab-aksi-ekspor" });
      const adaFitur = typeof MugenFeature === "undefined" || MugenFeature.has("export_pdf");
      const adaFiturExcel = bolehExportExcel && (typeof MugenFeature === "undefined" || MugenFeature.has("export_excel"));
      if (adaFitur) {
        const btnPdf = MugenUI.el("button", { type: "button", class: "br-btn-garis" }, [
          MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.pdf }), "Cetak PDF"]);
        btnPdf.addEventListener("click", () => {
          const qs = new URLSearchParams(paramsAktif());
          MugenPdfPreview.open({
            generate: () => MugenApi.fetchBlob(`/api/attendance/pdf?${qs}`),
            filename: MugenUI.namaFileAman("Laporan Absensi.pdf"),
          });
        });
        wrap.appendChild(btnPdf);
      }
      if (adaFiturExcel) {
        const btnExcel = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan ab-btn-excel" }, [
          MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.excel }), MugenUI.el("span", {}, "Export Excel")]);
        btnExcel.addEventListener("click", async () => {
          try {
            const qs = new URLSearchParams(paramsAktif());
            const blob = await MugenUI.withButtonLoading(btnExcel, () => MugenApi.fetchBlob(`/api/attendance/excel?${qs}`));
            MugenApi.saveBlob(blob, MugenUI.namaFileAman("Laporan Absensi.xlsx"));
          } catch (e) {
            MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
          }
        });
        wrap.appendChild(btnExcel);
      }
      if (!adaFitur && !adaFiturExcel) {
        wrap.appendChild(MugenFeature.upgradeBlock("Export PDF/Excel"));
      }
      return wrap;
    }
    filterCard.appendChild(MugenUI.el("div", { class: "uh-kepala" }, [
      MugenUI.el("span", { class: "lk-ikon", html: MugenIcons.filter }),
      MugenUI.el("div", { class: "uh-kepala-teks" }, [
        MugenUI.el("h3", {}, "Filter Daftar Absensi"),
        MugenUI.el("div", { class: "subtitle" }, "Tentukan karyawan, status, dan periode untuk menampilkan data."),
      ]),
      tombolExport(),
    ]));
    filterCard.appendChild(MugenUI.el("div", { class: "ab-filter-grid" }, [
      kolomFilter("Karyawan", MugenUI.selectIcon(MugenIcons.karyawan, filBarber)),
      kolomFilter("Status", MugenUI.selectIcon(MugenIcons.statusCheck, filStatus)),
      kolomFilter("Periode", MugenUI.selectIcon(MugenIcons.calendar, filPeriode)),
      kolomDari, kolomSampai,
    ]));

    listCard.appendChild(MugenUI.el("div", { class: "uh-kepala" }, [
      MugenUI.el("span", { class: "lk-ikon", html: MugenIcons.daftar }),
      MugenUI.el("div", { class: "uh-kepala-teks" }, [
        MugenUI.el("h3", {}, "Daftar Absensi"),
        MugenUI.el("div", { class: "subtitle" }, "Menampilkan data absensi sesuai filter yang dipilih."),
      ]),
    ]));
    const listBody = MugenUI.el("div");
    listCard.appendChild(listBody);

    function bukaDetail(r) {
      // BUGFIX (dilaporkan Owner: "Lihat Detail" klik tidak muncul apa-apa):
      // MugenUI.el() HANYA mengonversi child bertipe string jadi text node
      // otomatis -- child berupa NUMBER (mis. latitude/longitude di bawah,
      // field asli dari API adalah angka, bukan string) dilempar APA ADANYA
      // ke node.appendChild(), yang melempar TypeError ("parameter 1 is not
      // of type 'Node'") dan menggagalkan SELURUH pembangunan body2 sebelum
      // infoModal() sempat dipanggil -- modal tidak pernah tampil, tanpa
      // pesan error apa pun yang terlihat user. String(value) di sini
      // memastikan child SELALU string apa pun tipe aslinya.
      const baris = (label, value) => MugenUI.el("div", { style: "display:flex;justify-content:space-between;gap:16px;padding:6px 0;border-bottom:1px solid var(--border);" }, [
        MugenUI.el("span", { class: "subtitle" }, label), MugenUI.el("span", {}, value == null ? "-" : String(value)),
      ]);
      const body2 = MugenUI.el("div", {}, [
        baris("Barber", r.nama_barber),
        baris("Tanggal", r.tanggal),
        baris("Jam Check In", jamDariIso(r.check_in_at)),
        baris("Jam Check Out", jamDariIso(r.check_out_at)),
        baris("Durasi Kerja", durasiText(r.durasi_kerja_menit)),
        baris("Latitude Check In", r.check_in_latitude),
        baris("Longitude Check In", r.check_in_longitude),
        baris("Akurasi GPS Check In", r.check_in_accuracy != null ? `${Math.round(r.check_in_accuracy)} meter` : "-"),
        baris("Jarak dari Toko (Check In)", r.check_in_jarak_meter != null ? `${Math.round(r.check_in_jarak_meter)} meter` : "-"),
        baris("Latitude Check Out", r.check_out_latitude),
        baris("Longitude Check Out", r.check_out_longitude),
        baris("Jarak dari Toko (Check Out)", r.check_out_jarak_meter != null ? `${Math.round(r.check_out_jarak_meter)} meter` : "-"),
        baris("Browser", r.check_in_browser),
        baris("Device", r.check_in_device),
        baris("IP Address", r.check_in_ip),
      ]);
      MugenUI.infoModal({ title: `Detail Absensi -- ${r.nama_barber}`, body: body2 });
    }

    async function loadList(opts) {
      await MugenUI.refreshInto(listBody, async () => {
        const qs = new URLSearchParams(paramsAktif());
        let rows;
        try {
          rows = await MugenApi.get(`/api/attendance?${qs.toString()}`);
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const tabel = MugenUI.buildTable([
          // BUGFIX (PERMINTAAN Owner): tabel ini SEBELUMNYA tidak punya
          // kolom Tanggal sama sekali -- tidak kentara selama filter
          // Periode default "Hari Ini", tapi begitu diganti ke rentang
          // (banyak baris per barber lintas hari) tidak ada cara tahu baris
          // mana untuk tanggal mana. `r.tanggal` sudah selalu ada di data.
          { key: "tanggal", label: "Tanggal", format: _tglSingkatHari },
          {
            key: "nama_barber", label: "Nama", format: (v) => MugenUI.el("div", { class: "ab-nama" }, [
              MugenUI.el("span", { class: "ab-avatar" }, String(v || "?").charAt(0).toUpperCase()), MugenUI.el("span", {}, v)]),
          },
          { key: "check_in_at", label: "Check In", format: jamDariIso },
          { key: "check_out_at", label: "Check Out", format: jamDariIso },
          { key: "status", label: "Status", format: (_, r) => pilStatusAbsensi(r) },
          { key: "durasi_kerja_menit", label: "Durasi Kerja", format: durasiPanjang },
          { key: "keterangan", label: "Keterangan", format: keteranganText },
          {
            key: "aksi", label: "Detail", format: (_, r) => {
              if (!r.id) return MugenUI.el("span", { class: "subtitle" }, "-");
              const btn = MugenUI.el("button", { type: "button", class: "br-btn-garis ab-btn-detail" }, [
                MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.mata }), "Lihat Detail"]);
              btn.addEventListener("click", () => bukaDetail(r));
              return btn;
            },
          },
        ], rows, { emptyText: "Belum ada data absensi pada periode ini." });
        if (!rows.length) return tabel;
        return MugenUI.el("div", { class: "uh-tabel ab-tabel" }, [
          tabel,
          MugenUI.el("div", { class: "uh-kaki" }, [MugenUI.el("span", {}, `Menampilkan 1 – ${rows.length} dari ${rows.length} data`)]),
        ]);
      }, { senyap: !!(opts && opts.senyap === true), skeleton: { kind: "table", cols: 7, rows: 4 } });
    }
    filBarber.addEventListener("change", loadList);
    filStatus.addEventListener("change", loadList);
    inputDari.addEventListener("change", loadList);
    inputSampai.addEventListener("change", loadList);
    // Daftar Absensi (data HARI INI -- filter default) diambil PERTAMA; data
    // tab lain (limit, kuota, koreksi, audit, pengaturan, kuota cuti) dimuat
    // diam-diam begitu daftar ini selesai, satu per satu supaya tidak
    // berebut koneksi dengan permintaan yang sedang terlihat user.
    loadList().finally(() => {
      Object.keys(pemuatTab).forEach((key, i) => setTimeout(() => muatTab(key), i * 150));
    });

    // BUGFIX (lihat catatan _cacheAdminRefresh di awal file): disimpan di
    // sini (BUKAN di akhir fungsi) supaya tetap persis sejajar dengan
    // loadList() yang DIPANGGIL di baris ini -- render() memanggilnya ulang
    // SETIAP KALI cache adminRoot dipakai ulang, supaya tabel Daftar Absensi
    // tidak pernah basi walau DOM-nya tidak dibangun ulang dari nol.
    _cacheAdminRefresh = () => { loadList({ senyap: true }); };

    // ---- Pengajuan Koreksi Absensi (barber lupa Check In/Check Out) ----
    // RESTYLE (PERMINTAAN Owner, tampilan saja): header halaman, baris filter
    // (Status / Bulan / Barber / Cari), lalu daftar KARTU per pengajuan
    // (menggantikan tabel). Endpoint/aksi TIDAK berubah (GET /koreksi,
    // PUT /koreksi/{id}/status, DELETE /koreksi/{id} & /koreksi-riwayat/{id});
    // filter Bulan/Barber/Cari dijalankan di sisi klien dari hasil GET.
    const BLN_PENDEK_KOREKSI = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    const tglKoreksi = (iso) => {
      if (!iso) return "-";
      const [y, m, d] = iso.slice(0, 10).split("-");
      return `${Number(d)} ${BLN_PENDEK_KOREKSI[Number(m) - 1]} ${y}`;
    };
    const waktuDiajukanKoreksi = (iso) => (iso ? `${tglKoreksi(iso)}, ${iso.slice(11, 16)}` : "-");

    panels.koreksi.appendChild(MugenUI.el("div", { class: "lk-halaman-kepala" }, [
      MugenUI.el("span", { class: "lk-halaman-ikon", html: MugenIcons.kalenderCek }),
      MugenUI.el("div", {}, [
        MugenUI.el("h2", {}, "Pengajuan Koreksi Absensi"),
        MugenUI.el("div", { class: "subtitle" }, "Daftar pengajuan koreksi check in / check out dari karyawan."),
      ]),
    ]));
    const kFilStatus = MugenUI.el("select");
    const kFilBulan = MugenUI.el("select");
    const kFilBarber = MugenUI.el("select");
    const kCari = MugenUI.el("input", { type: "text", placeholder: "Cari nama atau alasan..." });
    // PERMINTAAN OWNER (FITUR Pembersihan Data Bulanan Otomatis): tombol
    // manual "Hapus Semua Riwayat" di sini sudah DIHAPUS SELURUHNYA --
    // riwayat koreksi yang sudah diputuskan sekarang dibersihkan otomatis
    // setiap tanggal 10 (lihat data_purge_db.py).
    panels.koreksi.appendChild(MugenUI.el("div", { class: "kr-filter" }, [
      MugenUI.selectIcon(MugenIcons.filter, kFilStatus),
      MugenUI.selectIcon(MugenIcons.calendar, kFilBulan),
      MugenUI.selectIcon(MugenIcons.karyawan, kFilBarber),
      MugenUI.el("div", { class: "kr-cari" }, [MugenUI.el("span", { html: MugenIcons.search }), kCari]),
    ]));
    const koreksiJumlah = MugenUI.el("div", { class: "kr-jumlah" }, "");
    panels.koreksi.appendChild(koreksiJumlah);
    const koreksiListBody = MugenUI.el("div", { class: "kr-daftar" });
    panels.koreksi.appendChild(koreksiListBody);
    let semuaKoreksi = [];
    let statusPilihanKoreksi = "pending"; // "" = Semua Status (valid), jadi tidak boleh dipakai `||`

    const HARI_KOREKSI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
    const tglKoreksiHari = (iso) => {
      if (!iso) return "-";
      const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
      return `${HARI_KOREKSI[new Date(y, m - 1, d).getDay()]}, ${tglKoreksi(iso)}`;
    };

    // Dialog "Setujui Koreksi Absensi" (PERMINTAAN Owner; menggantikan
    // prompt() bawaan browser). Promise<string|null>: catatan persetujuan
    // (boleh kosong) kalau Setujui diklik, null kalau Batal/X/klik di luar.
    function dialogSetujuiKoreksi(r) {
      return new Promise((resolve) => {
        let selesai = false;
        const akhiri = (nilai) => { if (selesai) return; selesai = true; resolve(nilai); };
        const catatan = MugenUI.el("textarea", { class: "kd-catatan", rows: "3", placeholder: "Tulis catatan jika diperlukan...", maxlength: "500" });
        const btnSetujui = MugenUI.el("button", { type: "button", class: "btn-primary pr-btn-simpan kd-btn-setujui" }, [
          MugenUI.el("span", { class: "kd-btn-ikon", html: MugenIcons.centang }), MugenUI.el("span", {}, "Setujui")]);
        const btnBatal = MugenUI.el("button", { type: "button", class: "br-btn-garis kd-btn-batal" }, "Batal");
        const modal = MugenUI.infoModal({
          body: MugenUI.el("div", { class: "kd-wrap" }, [
            MugenUI.el("div", { class: "kd-kepala" }, [
              MugenUI.el("span", { class: "kd-ikon", html: MugenIcons.centang }),
              MugenUI.el("h3", { class: "kd-judul" }, "Setujui Koreksi Absensi"),
            ]),
            MugenUI.el("div", { class: "kd-info" }, [
              MugenUI.el("span", { class: "kd-avatar", html: MugenIcons.user }),
              MugenUI.el("div", {}, [
                MugenUI.el("div", { class: "kd-nama" }, r.nama_barber || "-"),
                MugenUI.el("div", { class: "kd-tgl" }, `Koreksi: ${tglKoreksiHari(r.tanggal)}`),
              ]),
            ]),
            MugenUI.el("div", { class: "kd-garis" }),
            MugenUI.el("div", { class: "kd-label" }, ["Catatan Persetujuan ", MugenUI.el("span", {}, "(Opsional)")]),
            catatan,
            MugenUI.el("div", { class: "kd-hint" }, [MugenUI.el("span", { html: MugenIcons.infoCircle }), "Catatan boleh dikosongkan."]),
            MugenUI.el("div", { class: "kd-aksi" }, [btnBatal, btnSetujui]),
          ]),
          onClose: () => akhiri(null),
        });
        btnSetujui.addEventListener("click", () => { akhiri(catatan.value.trim()); modal.close(); });
        btnBatal.addEventListener("click", () => modal.close());
        setTimeout(() => catatan.focus(), 50);
      });
    }

    async function ubahStatusKoreksi(btn, id, status) {
      let catatan;
      if (status === "disetujui") {
        const barisKoreksi = semuaKoreksi.find((x) => x.id === id) || {};
        catatan = await dialogSetujuiKoreksi(barisKoreksi);
        if (catatan === null) return;
      } else {
        catatan = prompt("Alasan penolakan (opsional):") || "";
      }
      // REVISI (permintaan Owner): tombol Setujui/Tolak menunggu server
      // (spinner di tombol lewat withButtonLoading) -- begitu sukses, kartu
      // INI SAJA yang berubah/hilang. Daftar Absensi & kartu Limit TETAP
      // di-refresh (loadList/loadLimit) -- approve/tolak koreksi benar-benar
      // mengubah data itu.
      try {
        await MugenUI.withButtonLoading(btn,
          () => MugenApi.put(`/api/attendance/koreksi/${id}/status`, { status, catatan_approval: catatan }));
        MugenUI.toast(`Koreksi ${status === "disetujui" ? "disetujui" : "ditolak"}.`, "success");
        const row = semuaKoreksi.find((x) => x.id === id);
        if (row) { row.status = status; row.catatan_approval = catatan; }
        renderKoreksi();
        loadList({ senyap: true }); // senyap: baris lain tidak berkedip
        loadLimit();
        loadRingkasanKuota();
      } catch (e) {
        MugenUI.toast(`Gagal memproses koreksi: ${e.detail && e.detail.detail ? e.detail.detail : e.message}`, "error", { force: true });
      }
    }

    async function hapusKoreksi(r) {
      const pending = r.status === "pending";
      const pesan = pending
        ? `Hapus pengajuan koreksi ${LABEL_JENIS_KOREKSI[r.jenis] || r.jenis} tanggal ${r.tanggal} (${r.nama_barber})?`
        : `Hapus riwayat koreksi ${LABEL_JENIS_KOREKSI[r.jenis] || r.jenis} tanggal ${r.tanggal} (${r.nama_barber})? Tindakan ini TIDAK BISA dibatalkan.`;
      if (!(await MugenUI.confirmModal({ message: pesan, danger: true }))) return;
      try {
        await MugenApi.del(pending ? `/api/attendance/koreksi/${r.id}` : `/api/attendance/koreksi-riwayat/${r.id}`);
        MugenUI.toast(pending ? "Pengajuan koreksi dihapus." : "Riwayat koreksi dihapus.", "success");
        semuaKoreksi = semuaKoreksi.filter((x) => x.id !== r.id);
        renderKoreksi();
      } catch (e) {
        MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
      }
    }

    function kartuKoreksi(r) {
      const pending = r.status === "pending";
      const checkIn = r.jenis === "check_in";
      const pilStatus = MugenUI.el("span", { class: `kr-status kr-status--${r.status}` }, [
        MugenUI.el("span", { class: "kr-status-ikon", html: r.status === "disetujui" ? MugenIcons.centang : r.status === "ditolak" ? MugenIcons.close : MugenIcons.clock }),
        r.status === "disetujui" ? "Disetujui" : r.status === "ditolak" ? "Ditolak" : "Pending",
      ]);
      const btnAksi = MugenUI.el("button", { type: "button", class: "aksi-btn", "aria-label": "Aksi", html: MugenIcons.moreVertical });
      btnAksi.addEventListener("click", (e) => {
        e.stopPropagation();
        MugenUI.bukaMenuAksi(btnAksi, [{ label: "Hapus", danger: true, onClick: () => hapusKoreksi(r) }]);
      });
      const aksi = [];
      if (pending) {
        const btnSetujui = MugenUI.el("button", { type: "button", class: "kr-btn-setujui" }, [
          MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.centang }), "Setujui"]);
        btnSetujui.addEventListener("click", () => ubahStatusKoreksi(btnSetujui, r.id, "disetujui"));
        const btnTolak = MugenUI.el("button", { type: "button", class: "kr-btn-tolak" }, [
          MugenUI.el("span", { class: "oh-btn-ikon", html: MugenIcons.close }), "Tolak"]);
        btnTolak.addEventListener("click", () => ubahStatusKoreksi(btnTolak, r.id, "ditolak"));
        aksi.push(btnSetujui, btnTolak);
      } else if (r.catatan_approval) {
        aksi.push(MugenUI.el("div", { class: "kr-catatan" }, `Catatan: ${r.catatan_approval}`));
      }
      return MugenUI.el("div", { class: "card kr-kartu" }, [
        MugenUI.el("div", { class: "kr-kiri" }, [
          MugenUI.el("span", { class: "kr-avatar" }, (r.nama_barber || "?").trim().charAt(0).toUpperCase()),
          MugenUI.el("div", { class: "kr-kiri-teks" }, [
            MugenUI.el("div", { class: "kr-nama" }, r.nama_barber),
            MugenUI.el("div", { class: "kr-tanggal" }, [MugenUI.el("span", { html: MugenIcons.calendar }), tglKoreksi(r.tanggal)]),
            MugenUI.el("div", { class: "kr-diajukan" }, `Diajukan: ${waktuDiajukanKoreksi(r.created_at)}`),
          ]),
        ]),
        MugenUI.el("div", { class: "kr-tengah" }, [
          MugenUI.el("div", { class: "kr-tengah-atas" }, [
            MugenUI.el("span", { class: "kr-jenis" }, [
              MugenUI.el("span", { class: "kr-jenis-ikon", html: checkIn ? MugenIcons.login : MugenIcons.logout }),
              LABEL_JENIS_KOREKSI[r.jenis] || r.jenis,
            ]),
            MugenUI.el("div", { class: "kr-waktu" }, [
              MugenUI.el("div", { class: "kr-waktu-label" }, [MugenUI.el("span", { html: MugenIcons.clock }), "Waktu Diajukan"]),
              MugenUI.el("div", { class: "kr-waktu-nilai" }, r.waktu_diajukan),
            ]),
          ]),
          MugenUI.el("div", { class: "kr-alasan" }, [
            MugenUI.el("div", { class: "kr-alasan-label" }, [MugenUI.el("span", { html: MugenIcons.pesanChat }), "Alasan Pengajuan"]),
            MugenUI.el("div", { class: "kr-alasan-isi" }, r.alasan),
          ]),
        ]),
        MugenUI.el("div", { class: "kr-kanan" }, [
          pilStatus,
          MugenUI.el("div", { class: "kr-aksi" }, [...aksi, btnAksi]),
        ]),
      ]);
    }

    function isiPilihanKoreksi() {
      const pendingN = semuaKoreksi.filter((x) => x.status === "pending").length;
      const statusLama = statusPilihanKoreksi;
      kFilStatus.innerHTML = "";
      for (const [v, t] of [["pending", `Pending (${pendingN})`], ["", "Semua Status"], ["disetujui", "Disetujui"], ["ditolak", "Ditolak"]]) {
        kFilStatus.appendChild(MugenUI.el("option", { value: v }, t));
      }
      kFilStatus.value = statusLama;
      const bulanLama = kFilBulan.value;
      const bulanAda = [...new Set(semuaKoreksi.map((x) => (x.tanggal || "").slice(0, 7)).filter(Boolean))].sort().reverse();
      kFilBulan.innerHTML = "";
      kFilBulan.appendChild(MugenUI.el("option", { value: "" }, "Semua Bulan"));
      for (const ym of bulanAda) {
        const [y, m] = ym.split("-");
        kFilBulan.appendChild(MugenUI.el("option", { value: ym }, `${MugenUI.namaBulan(Number(m))} ${y}`));
      }
      kFilBulan.value = bulanAda.includes(bulanLama) ? bulanLama : "";
      const barberLama = kFilBarber.value;
      const barberAda = new Map();
      for (const x of semuaKoreksi) barberAda.set(String(x.barber_id), x.nama_barber);
      kFilBarber.innerHTML = "";
      kFilBarber.appendChild(MugenUI.el("option", { value: "" }, "Semua Barber"));
      for (const [id, nama] of [...barberAda.entries()].sort((a, b) => a[1].localeCompare(b[1]))) {
        kFilBarber.appendChild(MugenUI.el("option", { value: id }, nama));
      }
      kFilBarber.value = barberAda.has(barberLama) ? barberLama : "";
    }

    function renderKoreksi() {
      isiPilihanKoreksi();
      const q = kCari.value.trim().toLowerCase();
      const rows = semuaKoreksi.filter((r) =>
        (!kFilStatus.value || r.status === kFilStatus.value)
        && (!kFilBulan.value || (r.tanggal || "").startsWith(kFilBulan.value))
        && (!kFilBarber.value || String(r.barber_id) === kFilBarber.value)
        && (!q || (r.nama_barber || "").toLowerCase().includes(q) || (r.alasan || "").toLowerCase().includes(q)));
      koreksiJumlah.textContent = `Menampilkan ${rows.length} pengajuan`;
      koreksiListBody.innerHTML = "";
      if (!rows.length) {
        koreksiListBody.appendChild(MugenUI.emptyState(semuaKoreksi.length ? "Tidak ada pengajuan yang cocok dengan filter." : "Belum ada pengajuan koreksi."));
        return;
      }
      for (const r of rows) koreksiListBody.appendChild(kartuKoreksi(r));
    }

    async function loadKoreksi() {
      koreksiListBody.innerHTML = "";
      koreksiListBody.appendChild(MugenUI.skeleton("card", { lines: 3 }));
      try {
        semuaKoreksi = await MugenApi.get("/api/attendance/koreksi") || [];
      } catch (e) {
        koreksiListBody.innerHTML = "";
        koreksiListBody.appendChild(MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message));
        return;
      }
      renderKoreksi();
    }
    kFilStatus.addEventListener("change", () => { statusPilihanKoreksi = kFilStatus.value; renderKoreksi(); });
    kFilBulan.addEventListener("change", renderKoreksi);
    kFilBarber.addEventListener("change", renderKoreksi);
    kCari.addEventListener("input", renderKoreksi);
    pemuatTab.koreksi = [loadKoreksi];

    // ---- Log Audit (investigasi Fake GPS/Mock Location) ----
    const auditCard = MugenUI.el("div", { class: "card" });
    panels.audit.appendChild(auditCard);
    auditCard.appendChild(MugenUI.el("h2", {}, "Log Audit Percobaan Check In/Out"));
    auditCard.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Rekam SEMUA percobaan Check In/Check Out (berhasil maupun gagal) untuk investigasi -- termasuk alasan penolakan, akurasi GPS, browser, device, dan IP Address."));
    // PERMINTAAN OWNER (FITUR Pembersihan Data Bulanan Otomatis): tombol
    // manual "Hapus Semua Log Audit" di sini sudah DIHAPUS SELURUHNYA --
    // Log Audit sekarang dibersihkan otomatis setiap tanggal 10 (lihat
    // data_purge_db.py).
    const auditBody = MugenUI.el("div");
    auditCard.appendChild(auditBody);

    async function loadAudit() {
      await MugenUI.refreshInto(auditBody, async () => {
        let rows;
        try {
          rows = await MugenApi.get("/api/attendance/audit");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        return MugenUI.buildTable([
          { key: "waktu_server", label: "Waktu Server" },
          { key: "nama_barber", label: "Barber" },
          { key: "aksi", label: "Aksi", format: (v) => (v === "check_in" ? "Check In" : "Check Out") },
          { key: "sukses", label: "Hasil", format: (v) => MugenUI.el("span", { class: "badge " + (v ? "badge-success" : "badge-danger") }, v ? "Berhasil" : "Gagal") },
          { key: "alasan_gagal", label: "Alasan Gagal", format: (v) => v || "-" },
          { key: "accuracy", label: "Akurasi GPS", format: (v) => (v != null ? `${Math.round(v)} m` : "-") },
          { key: "browser", label: "Browser" },
          { key: "device", label: "Device" },
          { key: "ip_address", label: "IP Address" },
        ], rows, { emptyText: "Belum ada percobaan Check In/Out." });
      }, { skeleton: { kind: "table", cols: 9, rows: 4 } });
    }
    pemuatTab.audit = [loadAudit];

    // ---- Hapus Riwayat Absensi Karyawan (mengantisipasi data menumpuk) ----
    // BEDA dari Hapus Log Audit di atas: ini menghapus attendance_logs
    // PERMINTAAN OWNER (FITUR Pembersihan Data Bulanan Otomatis): card
    // "Hapus Riwayat Absensi Karyawan" (tombol "Hapus Riwayat Absensi") di
    // sini sudah DIHAPUS SELURUHNYA -- riwayat Check In/Out sekarang
    // dibersihkan otomatis setiap tanggal 10 (lihat data_purge_db.py),
    // Uang Harian & Keterlambatan/Pulang Cepat yang sudah pernah dihitung
    // tetap dibekukan otomatis sebelum riwayat mentahnya dihapus, sama
    // seperti sebelumnya.
  }

  // FITUR Kru (OB): akun staff+barber_id (self-service, SAMA seperti
  // barber -- lihat auth.require_barber_atau_kru di backend) dibedakan dari
  // staff BIASA (Admin tanpa barber_id terhubung) murni lewat ADA/TIDAKnya
  // user.barber_id -- TIDAK perlu cek izin apa pun di sini (mirip pola
  // require_kru backend, self-scoped by barber_id, bukan permission).
  function _adalahKruSelfService(user) {
    return user.role === "staff" && user.barber_id != null;
  }

  async function render(root) {
    const user = MugenState.getUser();
    root.innerHTML = "";
    const selfService = user.role === "barber" || _adalahKruSelfService(user);

    if (selfService) {
      // Running text info cuti -- PALING ATAS halaman, di atas judul "Absensi"
      // sekalipun (ketentuan eksplisit), HANYA self-service (Barber/Kru --
      // tampilan role lain, renderAdminView(), sama sekali tidak disentuh).
      await renderCutiMarquee(root);
    }
    root.appendChild(MugenUI.pageTitle("Absensi", MugenIcons.absensi));

    // REVISI Work #2 (Superadmin Package Permission Tree): kode fitur
    // "absensi" tersendiri DIHAPUS -- gate paket ditegakkan backend
    // (izin_absensi_lihat, lewat auth.py::require_menu_feature()). BUGFIX:
    // sekarang JUGA ditampilkan di sini (MugenFeature.hasIzin(), field
    // `izin_paket` dari subscription.js -- lihat routers/subscription.py::
    // subscription_status()) -- judul "Absensi" tetap tampil dulu, baru
    // kartu upgrade MENGGANTIKAN konten (BUKAN lagi menunggu 403 di dalam
    // halaman, pola SAMA PERSIS nav.js/router.js untuk menu ber-field
    // `izin`, HANYA dipasang manual di sini karena root Absensi punya
    // has_any multi-key di sisi Role -- lihat routers/attendance.py::
    // _cek_akses_lihat() -- sehingga tidak masuk gerbang generik
    // router.js::MugenNav.cariIzinUntukHash()).
    if (typeof MugenFeature !== "undefined" && !MugenFeature.hasIzin("izin_absensi_lihat")) {
      root.appendChild(MugenFeature.upgradeBlock("Absensi"));
      return;
    }

    if (selfService) {
      // BUGFIX PERFORMA (diminta Owner): pola SAMA PERSIS seperti
      // _cacheAdminDom di bawah -- lihat catatan lengkap di _cacheBarberDom.
      if (_cacheBarberDom && _cacheBarberUserId === user.id) {
        root.appendChild(_cacheBarberDom);
        return;
      }
      const barberRoot = MugenUI.el("div");
      await renderBarberView(barberRoot);
      root.appendChild(barberRoot);
      _cacheBarberDom = barberRoot;
      _cacheBarberUserId = user.id;
      return;
    }

    // BUGFIX PERFORMA (diminta Owner): lihat catatan lengkap di
    // _cacheAdminDom di atas -- pasang ulang DOM yang sudah pernah
    // dibangun (data sudah dimuat) kalau user yang login masih SAMA,
    // jangan dibangun ulang dari nol.
    if (_cacheAdminDom && _cacheUserId === user.id) {
      root.appendChild(_cacheAdminDom);
      if (_cacheAdminRefresh) _cacheAdminRefresh();
      return;
    }
    const adminRoot = MugenUI.el("div");
    // PERFORMA: pasang kerangka SEKARANG (tab + skeleton terlihat langsung),
    // isinya terisi bertahap -- jangan tunggu renderAdminView() selesai.
    adminRoot.appendChild(MugenUI.skeleton("table", { cols: 7, rows: 4 }));
    root.appendChild(adminRoot);
    await renderAdminView(adminRoot);
    _cacheAdminDom = adminRoot;
    _cacheUserId = user.id;
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageAbsensi begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageAbsensi = PageAbsensi;
