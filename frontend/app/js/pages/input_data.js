// pages/input_data.js
// PENGHAPUSAN Input Data Barber (keputusan Owner: jalur input transaksi
// harian hanya POS & Manual Customer): mode "Input Data Barber" (form
// Tambah/Koreksi Transaksi qty-per-service + tab "Transaksi Bulan Ini" +
// kartu "Tandai Libur") SUDAH DIHAPUS TOTAL dari halaman ini. Dua fungsi
// yang dulu menempel di mode itu dipindahkan:
// - Tandai Libur -> pages/absensi.js, tab "Kuota Cuti & Libur"
//   (renderTandaiLiburManual()) -- endpoint backend (POST/DELETE
//   /api/input-data/libur) TIDAK berubah, hanya lokasi formnya.
// - Koreksi Transaksi -> pages/rekap.js, tombol "✏ Koreksi" di samping
//   "🗑 Hapus" pada baris bertipe transaksi -- endpoint backend (PUT
//   /api/input-data/transaksi/{id}) TIDAK berubah.
// Router/endpoint `/api/input-data/*` (barbers/karyawan/services/libur/
// transaksi) TETAP ADA APA ADANYA -- dipakai bersama oleh Manual Customer
// (di bawah), Non-Barber (di bawah), Rekap, Booking (Barber Holiday), dan
// Absensi. Halaman ini sekarang HANYA berisi Manual Customer & Input Data
// Non-Barber.

const PageInputData = (() => {
  // PERMINTAAN OWNER: pola SAMA seperti produk.js/rekap.js -- simpan hasil
  // fetch TERAKHIR (Status & Daftar Manual Customer, Data Gaji Non-Barber --
  // key dibedakan lewat `bagian` di bawah) di LUAR render() (modul-level)
  // supaya bertahan lintas navigasi menu. Kalau Input Data dibuka lagi
  // TANPA ada simpan/edit/hapus apa pun sejak terakhir kali BAGIAN itu
  // berhasil dimuat (lihat state.js::halamanPerluRefresh()) DAN filter
  // (url) yang aktif sama persis, tampilkan ulang data ini TANPA
  // fetch/skeleton.
  let _cacheTerakhir = {}; // { [bagian]: { userId, url, data } }

  function _ambilDariCache(bagian, userId, url) {
    const c = _cacheTerakhir[bagian];
    if (!c || c.userId !== userId || c.url !== url) return null;
    return c.data;
  }

  function _simpanKeCache(bagian, userId, url, data) {
    _cacheTerakhir[bagian] = { userId, url, data };
  }

  function todayIso() {
    // BUGFIX (audit): lihat catatan lengkap di MugenUI.isoHariIniWib()
    // (dulu toISOString().slice(0,10) di sini salah satu hari antara jam
    // 00:00-06:59 WIB karena mengonversi ke UTC dulu).
    return MugenUI.isoHariIniWib();
  }

  // REDESAIN tampilan (PERMINTAAN Owner, mockup Input Data): kepala kartu berikon, field berlabel (tanda * = wajib).
  // Murni tampilan -- logika/endpoint halaman ini tidak berubah.
  function idKepala(ikon, judulEl, sub) {
    return MugenUI.el("div", { class: "id-kepala" }, [
      MugenUI.el("span", { class: "id-ikon", html: ikon }),
      MugenUI.el("div", { class: "id-kepala-teks" }, [judulEl, MugenUI.el("p", { class: "id-sub" }, sub)]),
    ]);
  }
  function idField(label, kontrol, wajib = false, kelas = "") {
    return MugenUI.el("div", { class: "id-field" + (kelas ? " " + kelas : "") }, [
      MugenUI.el("label", {}, wajib ? [label + " ", MugenUI.el("span", { class: "id-wajib" }, "*")] : label),
      kontrol,
    ]);
  }

  async function render(root) {
    const user = MugenState.getUser();
    const isAdmin = user.role === "admin" || user.role === "staff";

    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Input Data", MugenIcons.inputData));
    root.appendChild(MugenUI.el("p", { class: "id-subjudul" }, "Input data manual customer (waiting list & booking) atau data non-barber."));

    // AUDIT Hak Akses Menu (permintaan Owner): "Tidak Ada Akses" -- HANYA
    // pesan kosong, tanpa form/data apa pun (mencakup kedua mode: Manual
    // Customer/Non-Barber, satu menu yang sama).
    if (isAdmin && (await MugenMenuAccess.get("input_data")) === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }

    // Dropdown pemilih mode -- KHUSUS Owner/Admin (Non-Barber murni fitur
    // pengelolaan data, sama seperti seluruh Input Data yang memang sudah
    // Owner/Admin-only). Default "Manual Customer" SELALU terpilih.
    const manualCustomerSection = MugenUI.el("div");
    const nonBarberSection = MugenUI.el("div", { style: "display:none;" });
    if (isAdmin) {
      // REDESAIN tampilan (mockup): dua tab pil menggantikan dropdown mode -- pilihannya SAMA
      // (Manual Customer / Input Data Non-Barber), default Manual Customer.
      const buatTab = (ikon, teks) => MugenUI.el("button", { type: "button", class: "id-tab", role: "tab" },
        [MugenUI.el("span", { class: "id-tab-ikon", html: ikon }), teks]);
      const tabManual = buatTab(MugenIcons.inputData, "Input Data Manual");
      const tabNonBarber = buatTab(MugenIcons.karyawan, "Input Data Non-Barber");
      const pilihMode = (mode) => {
        manualCustomerSection.style.display = mode === "manual_customer" ? "" : "none";
        nonBarberSection.style.display = mode === "non_barber" ? "" : "none";
        tabManual.classList.toggle("aktif", mode === "manual_customer");
        tabNonBarber.classList.toggle("aktif", mode === "non_barber");
        tabManual.setAttribute("aria-selected", String(mode === "manual_customer"));
        tabNonBarber.setAttribute("aria-selected", String(mode === "non_barber"));
      };
      tabManual.addEventListener("click", () => pilihMode("manual_customer"));
      tabNonBarber.addEventListener("click", () => pilihMode("non_barber"));
      root.appendChild(MugenUI.el("div", { class: "id-tabs", role: "tablist" }, [tabManual, tabNonBarber]));
      pilihMode("manual_customer");
    }
    root.appendChild(manualCustomerSection);
    root.appendChild(nonBarberSection);

    // Hak Akses Menu: level "Baca" -- sembunyikan form Tambah/Koreksi
    // (kedua mode: Manual Customer/Non-Barber), daftar tetap tampil.
    // Dihitung sekali di sini, dipakai lagi di renderManualCustomer()/
    // renderNonBarber() di bawah lewat closure.
    const bolehEditInputData = !isAdmin || (await MugenMenuAccess.get("input_data")) === "write";

    // `services`/`barbers` dipakai Manual Customer (dropdown Barber +
    // checklist Service di form Booking) -- Non-Barber punya fetch
    // karyawan sendiri (/api/input-data/karyawan), tidak butuh dua ini.
    let services = [];
    let barbers = [];
    try {
      [services, barbers] = await Promise.all([
        MugenApi.get("/api/input-data/services", { useCache: true }),
        isAdmin ? MugenApi.get("/api/input-data/barbers", { useCache: true }) : Promise.resolve([]),
      ]);
    } catch (e) {
      root.appendChild(MugenUI.errorState(e.message));
      return;
    }

    // --- INPUT DATA NON-BARBER (Kasir/OB/Kru/role lainnya) ---
    // Tabel & endpoint baru, TIDAK terhubung ke `transaksi`/Slip Gaji Barber
    // sama sekali (lihat data_non_barber_db.py) -- murni tambahan, bagian
    // ini di-skip total untuk Barber (dropdown mode di atas juga tidak
    // pernah muncul untuknya).
    // PERBAIKAN PERFORMA (keluhan Owner: menu terasa ada jeda): KEDUANYA
    // sengaja TIDAK di-await lagi -- seksi Non-Barber TERSEMBUNYI
    // (display:none) sampai Owner/Admin pilih dropdown modenya, jadi
    // fetch-nya tidak boleh menahan render() Input Data (seksi Manual
    // Customer yang langsung terlihat) selesai lebih dulu.
    if (isAdmin) renderManualCustomer();
    if (isAdmin) renderNonBarber();

    // --- INPUT DATA MANUAL CUSTOMER (Waiting List / Booking) ---
    // Metode input transaksi harian -- lihat manual_customer_db.py untuk
    // aturan lengkap ("satu tanggal satu mode", jam immutable, Closing
    // tidak mengunci Rekap, dst). Tabel & endpoint baru, TIDAK PERNAH
    // menyentuh `transaksi`/Rekap langsung -- hanya lewat
    // database.tambah_transaksi() saat tombol "Tutup & Simpan Hari Ini"
    // ditekan.
    async function renderManualCustomer() {
      const mcStatusCard = MugenUI.el("div", { class: "card" });
      const mcFormCard = MugenUI.el("div", { class: "card" });
      const mcListCard = MugenUI.el("div", { class: "card" });
      manualCustomerSection.appendChild(mcStatusCard);
      // Hak Akses Menu: level "Baca" -- sembunyikan form Manual Customer.
      if (bolehEditInputData) manualCustomerSection.appendChild(mcFormCard);
      manualCustomerSection.appendChild(mcListCard);

      // REDESAIN tampilan (mockup): satu baris -- kotak Tanggal, lencana status (titik hijau = OPEN), dua tombol.
      const mcTanggal = MugenUI.el("input", { type: "date", value: todayIso() });
      mcStatusCard.classList.add("id-bar");
      mcStatusCard.appendChild(MugenUI.el("label", { class: "id-tanggal" }, [
        MugenUI.el("span", { class: "id-tanggal-ikon", html: MugenIcons.calendar }),
        MugenUI.el("span", { class: "id-tanggal-isi" }, [MugenUI.el("span", { class: "id-tanggal-label" }, "Tanggal"), mcTanggal]),
      ]));
      const mcStatusBadge = MugenUI.el("div", { class: "id-status" }, "Memuat status...");
      mcStatusCard.appendChild(mcStatusBadge);
      const btnTutupHari = MugenUI.el("button", { class: "btn-primary" }, "Tutup & Simpan Hari Ini");
      const btnResetHari = MugenUI.el("button", { class: "btn-danger" }, "Reset Semua Transaksi Hari Ini");
      mcStatusCard.appendChild(MugenUI.el("div", { class: "id-bar-aksi" }, [btnTutupHari, btnResetHari]));

      let mcStatus = { mode: null, status: null };
      let mcEditingId = null;

      // --- FORM TAMBAH ---
      const mcFormTitle = MugenUI.el("h2", {}, "Tambah Customer");
      const inputNamaCustomer = MugenUI.el("input", { type: "text", placeholder: "Masukkan nama customer" });
      const selJenis = MugenUI.el("select", {}, [
        MugenUI.el("option", { value: "waiting_list" }, "Waiting List"),
        MugenUI.el("option", { value: "booking" }, "Booking"),
      ]);
      const bookingFields = MugenUI.el("div", { class: "id-grid id-grid--booking", style: "display:none;" });
      const inputJamBooking = MugenUI.el("input", { type: "time" });
      const selBarberMc = MugenUI.el("select");
      selBarberMc.appendChild(MugenUI.el("option", { value: "" }, "-- pilih barber --"));
      for (const b of barbers) selBarberMc.appendChild(MugenUI.el("option", { value: String(b.id) }, b.nama));
      const mcServiceChecks = {}; // service_id -> checkbox
      const mcServiceList = MugenUI.el("div", { class: "checklist-service" });
      for (const s of services) {
        const cb = MugenUI.el("input", { type: "checkbox" });
        mcServiceChecks[s.id] = cb;
        mcServiceList.appendChild(MugenUI.el("label", { class: "id-svc" },
          [cb, MugenUI.el("span", { class: "id-svc-nama" }, s.nama), MugenUI.el("span", { class: "id-svc-harga" }, MugenUI.formatRupiah(s.harga))]));
      }
      const inputTipsMc = MugenUI.el("input", { type: "number", min: "0", placeholder: "Masukkan nominal tips" });
      bookingFields.appendChild(idField("Jam Booking", inputJamBooking, true));
      bookingFields.appendChild(idField("Barber", MugenUI.selectIcon(MugenIcons.karyawan, selBarberMc), true));
      bookingFields.appendChild(idField("Service", mcServiceList, true, "id-field--service"));
      bookingFields.appendChild(idField("Tips (Rp, Opsional)", inputTipsMc));

      // Field khusus mode Koreksi (jam/jenis TIDAK PERNAH bisa diedit -- lihat
      // manual_customer_db.py -- Koreksi selalu tampilkan Barber/Service/Tips
      // terlepas jenisnya, supaya Waiting List juga bisa dilengkapi belakangan).
      const mcJamJenisInfo = MugenUI.el("div", { class: "subtitle", style: "display:none;" });

      selJenis.addEventListener("change", () => {
        if (mcEditingId) return; // terkunci saat koreksi
        bookingFields.style.display = selJenis.value === "booking" ? "" : "none";
      });

      const mcFormError = MugenUI.el("div", { class: "login-error" });
      const btnMcSubmit = MugenUI.el("button", { class: "btn-primary" }, "Tambah");
      const btnMcBatal = MugenUI.el("button", { style: "display:none;" }, "Batal Koreksi");

      // REDESAIN tampilan (mockup): kepala berikon; baris 1 = Nama, Jenis, tombol Tambah; kolom Booking di bawahnya.
      mcFormCard.appendChild(idKepala(MugenIcons.karyawan, mcFormTitle, "Tambahkan data customer ke waiting list atau booking."));
      mcFormCard.appendChild(MugenUI.el("div", { class: "id-grid id-grid--mc" }, [
        idField("Nama Customer", inputNamaCustomer, true),
        idField("Jenis", MugenUI.selectIcon(MugenIcons.tag, selJenis), true),
        MugenUI.el("div", { class: "id-form-aksi" }, [btnMcSubmit, btnMcBatal]),
      ]));
      mcFormCard.appendChild(mcJamJenisInfo);
      mcFormCard.appendChild(bookingFields);
      mcFormCard.appendChild(mcFormError);

      function mcCurrentServiceIds() {
        return Object.entries(mcServiceChecks).filter(([, cb]) => cb.checked).map(([id]) => Number(id));
      }

      function resetMcForm() {
        mcEditingId = null;
        mcFormTitle.textContent = "Tambah Customer";
        btnMcSubmit.textContent = "Tambah";
        btnMcBatal.style.display = "none";
        selJenis.disabled = false;
        mcJamJenisInfo.style.display = "none";
        inputNamaCustomer.value = "";
        selJenis.value = "waiting_list";
        bookingFields.style.display = "none";
        inputJamBooking.value = "";
        selBarberMc.value = "";
        for (const cb of Object.values(mcServiceChecks)) cb.checked = false;
        inputTipsMc.value = "";
        mcFormError.textContent = "";
      }

      function isiMcFormUntukKoreksi(e) {
        mcEditingId = e.id;
        mcFormTitle.textContent = `Koreksi Customer #${e.id}`;
        btnMcSubmit.textContent = "Simpan Koreksi";
        btnMcBatal.style.display = "";
        selJenis.disabled = true; // jenis immutable
        selJenis.value = e.jenis;
        const labelJenis = e.jenis === "booking" ? "Booking" : "Waiting List";
        mcJamJenisInfo.style.display = "";
        mcJamJenisInfo.textContent = `Jenis: ${labelJenis} — Jam: ${e.jam} (tidak bisa diubah; hapus & buat ulang jika salah).`;
        inputNamaCustomer.value = e.nama_customer;
        bookingFields.style.display = ""; // selalu tampilkan Barber/Service/Tips saat koreksi
        inputJamBooking.value = e.jam || "";
        selBarberMc.value = e.barber_id != null ? String(e.barber_id) : "";
        for (const [id, cb] of Object.entries(mcServiceChecks)) cb.checked = (e.service_ids || []).includes(Number(id));
        inputTipsMc.value = MugenUI.nilaiTampilAngka(e.tips);
        mcFormError.textContent = "";
        mcFormCard.scrollIntoView({ behavior: "smooth" });
      }

      btnMcBatal.addEventListener("click", resetMcForm);

      btnMcSubmit.addEventListener("click", async () => {
        mcFormError.textContent = "";
        const nama = inputNamaCustomer.value.trim();
        if (!nama) { mcFormError.textContent = "Nama Customer wajib diisi."; return; }
        try {
          let hasil = null;
          await MugenUI.withButtonLoading(btnMcSubmit, async () => {
            if (mcEditingId) {
              hasil = await MugenApi.put(`/api/manual-customer/transaksi/${mcEditingId}`, {
                nama_customer: nama,
                barber_id: selBarberMc.value ? Number(selBarberMc.value) : null,
                service_ids: mcCurrentServiceIds(),
                tips: Number(inputTipsMc.value) || 0,
              });
              MugenUI.toast("Customer dikoreksi.", "success");
            } else {
              const jenis = selJenis.value;
              if (jenis === "booking") {
                if (!inputJamBooking.value) { throw { message: "Jam Booking wajib diisi." }; }
                if (!selBarberMc.value) { throw { message: "Pilih barber terlebih dahulu untuk Booking." }; }
                if (mcCurrentServiceIds().length === 0) { throw { message: "Pilih minimal satu Service untuk Booking." }; }
              }
              hasil = await MugenApi.post("/api/manual-customer/transaksi", {
                tanggal: mcTanggal.value,
                nama_customer: nama,
                jenis,
                jam_booking: jenis === "booking" ? inputJamBooking.value : null,
                barber_id: jenis === "booking" ? Number(selBarberMc.value) : (selBarberMc.value ? Number(selBarberMc.value) : null),
                service_ids: mcCurrentServiceIds(),
                tips: Number(inputTipsMc.value) || 0,
              });
              MugenUI.toast(jenis === "booking" ? "Booking ditambahkan." : "Waiting List ditambahkan.", "success");
            }
          });
          resetMcForm();
          // Respons POST/PUT = baris lengkap (bentuk sama seperti daftar) -> sisipkan/ganti HANYA baris itu.
          if (hasil && hasil.id != null && hasil.tanggal === mcTanggal.value) terapkanBarisMc(hasil);
          else await loadMcList();
          await loadMcStatus();
        } catch (e) {
          mcFormError.textContent = (e.detail && e.detail.detail) ? e.detail.detail : e.message;
        }
      });

      // --- STATUS HARI (mode/OPEN/CLOSED) ---
      async function loadMcStatus(opts = {}) {
        const url = `/api/manual-customer/status?tanggal=${mcTanggal.value}`;

        // PERMINTAAN OWNER: pola SAMA seperti loadMcStatus()/loadProdukList() --
        // lihat catatan panjang di produk.js::loadProdukList(). Hanya
        // berlaku untuk pemuatan AWAL (tanggal default = hari ini) --
        // ganti tanggal/tutup/reset/submit SELALU fetch ulang.
        const cached = opts.bisaDariCache && !MugenState.halamanPerluRefresh("input_data")
          ? _ambilDariCache("mc_status", MugenState.getUser().id, url)
          : null;
        if (cached) {
          mcStatus = cached;
        } else {
          try {
            mcStatus = await MugenApi.get(url);
            _simpanKeCache("mc_status", MugenState.getUser().id, url, mcStatus);
            MugenState.tandaiHalamanBersih("input_data");
          } catch (e) {
            mcStatus = { mode: null, status: null };
          }
        }

        if (mcStatus.mode === null) {
          mcStatusBadge.textContent = "Tanggal ini belum dipakai -- mode bebas dipilih.";
        } else if (mcStatus.mode === "barber") {
          // Data LAMA (dari sebelum mode "Input Data Barber" dihapus) --
          // tanggal itu sudah terkunci mode 'barber' selamanya sampai
          // di-Reset, biarpun form pembuatnya sudah tidak ada lagi.
          mcStatusBadge.textContent = "Tanggal ini sudah memakai metode Input Barber (data lama) -- Manual Customer tidak bisa dipakai (Reset dulu untuk berganti metode).";
        } else {
          mcStatusBadge.textContent = mcStatus.status === "closed"
            ? "Mode Manual Customer — sudah DITUTUP (Closing). Data tetap bisa dikoreksi/dihapus lewat Rekap seperti biasa."
            : "Mode Manual Customer — masih OPEN.";
        }
        const bolehInput = mcStatus.mode === null || (mcStatus.mode === "manual_customer" && mcStatus.status !== "closed");
        mcStatusBadge.className = "id-status" + (bolehInput ? "" : " id-status--netral"); // hijau = bisa input, abu = tertutup/terkunci
        inputNamaCustomer.disabled = !bolehInput && !mcEditingId;
        btnMcSubmit.disabled = !bolehInput && !mcEditingId;
        btnTutupHari.style.display = mcStatus.mode === "manual_customer" && mcStatus.status !== "closed" ? "" : "none";
        btnResetHari.style.display = mcStatus.mode !== null ? "" : "none";
      }

      btnTutupHari.addEventListener("click", async () => {
        if (!(await MugenUI.confirmModal({ message: `Tutup & simpan transaksi Manual Customer tanggal ${mcTanggal.value}? Baris yang sudah punya Barber+Service akan masuk ke Rekap.` }))) return;
        try {
          const hasil = await MugenUI.withButtonLoading(btnTutupHari, () => MugenApi.post(`/api/manual-customer/close?tanggal=${mcTanggal.value}`, {}));
          MugenUI.toast(`Hari ditutup: ${hasil.diproses} masuk Rekap, ${hasil.dilewati} tetap histori (belum lengkap).`, "success", { force: true });
          await loadMcStatus();
          await loadMcList();
        } catch (e) {
          MugenUI.toast((e.detail && e.detail.detail) ? e.detail.detail : e.message, "error");
        }
      });

      btnResetHari.addEventListener("click", async () => {
        if (!(await MugenUI.confirmModal({ message: `Hapus SELURUH transaksi tanggal ${mcTanggal.value} supaya metode bisa dipilih ulang? Tindakan ini tidak bisa dibatalkan.`, danger: true }))) return;
        try {
          await MugenUI.withButtonLoading(btnResetHari, () => MugenApi.post(`/api/manual-customer/reset?tanggal=${mcTanggal.value}`, {}));
          MugenUI.toast("Seluruh transaksi tanggal ini direset.", "success", { force: true });
          resetMcForm();
          await loadMcStatus();
          await loadMcList();
        } catch (e) {
          MugenUI.toast(e.message, "error");
        }
      });

      mcTanggal.addEventListener("change", async () => {
        resetMcForm();
        await loadMcStatus();
        await loadMcList();
      });

      // --- DAFTAR TRANSAKSI HARI ITU ---
      mcListCard.appendChild(idKepala(MugenIcons.daftar, MugenUI.el("h2", {}, "Daftar Customer Hari Ini"),
        "Semua data customer yang diinput secara manual pada tanggal ini."));
      const mcListBody = MugenUI.el("div");
      mcListCard.appendChild(mcListBody);

      // BUGFIX (posisi scroll reset ke atas setelah refresh): MEMBANGUN
      // node baru lalu di-return (BUKAN memutasi mcListBody langsung) --
      // lihat catatan lengkap di bangunKontenBulanan() (pages/rekap.js)
      // untuk alasannya (konten yang menyusut drastis ke skeleton sebelum
      // fetch selesai bikin browser mengklem scrollTop turun dan tidak
      // pernah pulih walau data penuh sudah kembali).
      // PERBAIKAN (PERMINTAAN Owner): tambah/koreksi/hapus satu customer HANYA menyentuh barisnya sendiri -- baris lain
      // tidak dibangun ulang, tidak berkedip, tidak ada skeleton/crossfade (sebelumnya seluruh daftar dimuat ulang tiap
      // aksi). `mcRows` = baris yang sedang tampil (urutan SAMA seperti server: jam, id); `mcTbody` = <tbody>-nya.
      let mcRows = [];
      let mcTbody = null;
      const urutMc = (x, y) => String(x.jam || "").localeCompare(String(y.jam || "")) || (x.id - y.id);

      function kolomMc() {
        return [
          { key: "jam", label: "Jam" },
          {
            key: "nama_customer", label: "Nama Customer", format: (v, r) => (
              r.jenis === "booking" ? MugenUI.el("span", { class: "mc-nama-booking" }, v) : v
            ),
          },
          {
            key: "jenis", label: "Jenis", format: (v) => MugenUI.el("span", { class: "id-pil" + (v === "booking" ? " id-pil--booking" : "") },
              v === "booking" ? "Booking" : "Waiting List"),
          },
          { key: "nama_barber", label: "Barber", format: (v) => v || "-" },
          { key: "daftar_service", label: "Service", format: (v) => (v && v.length ? v.map((s) => s.nama).join(", ") : "-") },
          { key: "tips", label: "Tips", format: MugenUI.formatRupiahAtauStrip },
          {
            key: "aksi", label: "Aksi", format: (_, r) => MugenUI.tombolAksi((btn) => [
              { label: "Koreksi", icon: MugenIcons.pensil, onClick: () => isiMcFormUntukKoreksi(r) },
              {
                label: "Hapus", icon: MugenIcons.tempatSampah, danger: true, onClick: async () => {
                  if (!(await MugenUI.confirmModal({ message: `Hapus data customer "${r.nama_customer}"?`, danger: true }))) return;
                  try {
                    await MugenUI.withButtonLoading(btn, () => MugenApi.del(`/api/manual-customer/transaksi/${r.id}`));
                    MugenUI.toast("Data customer dihapus.", "success");
                    hapusBarisMc(r.id); // hanya baris ini yang hilang; baris lain tidak dimuat ulang
                    await loadMcStatus();
                  } catch (e) {
                    MugenUI.toast((e.detail && e.detail.detail) ? e.detail.detail : e.message, "error");
                  }
                },
              },
            ]),
          },
        ];
      }

      function bangunKontenMc(rows) {
        const wrap = MugenUI.el("div", { class: "id-tabel" });
        wrap.appendChild(MugenUI.buildTable(
          kolomMc(),
          rows,
          { emptyText: "Belum ada data customer. Tambahkan data customer melalui form di atas." },
        ));
        mcRows = [...(rows || [])];
        mcTbody = wrap.querySelector("tbody");
        if (mcRows.length) [...mcTbody.children].forEach((tr, k) => { tr.dataset.id = String(mcRows[k].id); });
        return wrap;
      }

      function buatTrMc(row) {
        const tr = MugenUI.buildTable(kolomMc(), [row]).querySelector("tbody tr");
        tr.dataset.id = String(row.id);
        return tr;
      }

      function simpanCacheMc() {
        _simpanKeCache("mc_list", MugenState.getUser().id, `/api/manual-customer/transaksi?tanggal=${mcTanggal.value}`, mcRows);
        MugenState.tandaiHalamanBersih("input_data");
      }

      // Tambah ATAU ganti satu baris (hasil POST/PUT) di posisi yang benar; baris lain tidak disentuh.
      function terapkanBarisMc(row) {
        mcRows = mcRows.filter((r) => r.id !== row.id);
        mcRows.push(row);
        mcRows.sort(urutMc);
        const trBaru = buatTrMc(row);
        const trLama = mcTbody && mcTbody.querySelector(`tr[data-id="${row.id}"]`);
        if (trLama) {
          trLama.replaceWith(trBaru);
        } else if (!mcTbody || !mcTbody.querySelector("tr[data-id]")) {
          // tabel masih kosong ("Belum ada data customer") -> bangun SEKALI; tidak ada baris lain yang bisa berkedip
          mcListBody.replaceChildren(bangunKontenMc(mcRows));
        } else {
          const berikut = mcRows[mcRows.findIndex((r) => r.id === row.id) + 1];
          const acuan = berikut ? mcTbody.querySelector(`tr[data-id="${berikut.id}"]`) : null;
          mcTbody.insertBefore(trBaru, acuan);
        }
        const trSekarang = mcTbody && mcTbody.querySelector(`tr[data-id="${row.id}"]`);
        if (trSekarang) {
          trSekarang.classList.add("mc-baris-sorot"); // sorot lembut HANYA baris ini
          setTimeout(() => trSekarang.classList.remove("mc-baris-sorot"), 1600);
        }
        simpanCacheMc();
      }

      function hapusBarisMc(id) {
        mcRows = mcRows.filter((r) => r.id !== id);
        const tr = mcTbody && mcTbody.querySelector(`tr[data-id="${id}"]`);
        if (tr) tr.remove();
        if (!mcRows.length) mcListBody.replaceChildren(bangunKontenMc([])); // tampilkan keadaan kosong
        simpanCacheMc();
      }

      async function loadMcList(opts = {}) {
        const url = `/api/manual-customer/transaksi?tanggal=${mcTanggal.value}`;

        // PERMINTAAN OWNER: pola SAMA seperti loadMcStatus() di atas --
        // hanya berlaku untuk pemuatan AWAL, ganti tanggal/tutup/reset/
        // submit/hapus SELALU fetch ulang.
        if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("input_data")) {
          const cached = _ambilDariCache("mc_list", MugenState.getUser().id, url);
          if (cached) {
            mcListBody.innerHTML = "";
            mcListBody.appendChild(bangunKontenMc(cached));
            return;
          }
        }

        // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade,
        // TANPA mengosongkan mcListBody sebelum fetch selesai -- lihat
        // catatan bangunKontenMc() di atas) menggantikan pola lama
        // innerHTML=""+skeleton manual SEBELUM await.
        await MugenUI.refreshInto(mcListBody, async () => {
          try {
            const rows = await MugenApi.get(url);
            _simpanKeCache("mc_list", MugenState.getUser().id, url, rows);
            MugenState.tandaiHalamanBersih("input_data");
            return bangunKontenMc(rows);
          } catch (e) {
            return MugenUI.errorState(e.message);
          }
        }, { skeleton: { kind: "table", cols: 7, rows: 4 } });
      }

      resetMcForm();
      await loadMcStatus({ bisaDariCache: true });
      await loadMcList({ bisaDariCache: true });
    }

    async function renderNonBarber() {
      const LABEL_JABATAN = { barber: "Barber", kasir: "Kasir", ob: "OB", kru: "Kru" };
      const labelJabatan = (j) => LABEL_JABATAN[j] || j;

      let karyawanNonBarber = [];
      try {
        const semua = await MugenApi.get("/api/input-data/karyawan", { useCache: true });
        karyawanNonBarber = (Array.isArray(semua) ? semua : []).filter((k) => k.jabatan !== "barber");
      } catch (e) { /* form tetap tampil, dropdown karyawan kosong */ }

      const nbFormCard = MugenUI.el("div", { class: "card" });
      const nbListCard = MugenUI.el("div", { class: "card" });
      // Hak Akses Menu: level "Baca" -- sembunyikan form Non-Barber.
      if (bolehEditInputData) nonBarberSection.appendChild(nbFormCard);
      nonBarberSection.appendChild(nbListCard);

      let nbEditingId = null;

      // REDESAIN tampilan (mockup): bar info + kotak Periode (daftar di bawah memang SELALU bulan berjalan).
      const namaBulanIni = new Date().toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
      const nbBar = MugenUI.el("div", { class: "card id-bar" }, [
        MugenUI.el("div", { class: "id-tanggal id-tanggal--statis" }, [
          MugenUI.el("span", { class: "id-tanggal-ikon", html: MugenIcons.calendar }),
          MugenUI.el("span", { class: "id-tanggal-isi" }, [
            MugenUI.el("span", { class: "id-tanggal-label" }, "Periode"),
            MugenUI.el("strong", { class: "id-tanggal-nilai" }, namaBulanIni),
          ]),
        ]),
        MugenUI.el("div", { class: "id-info" }, [
          MugenUI.el("span", { class: "id-info-ikon", html: MugenIcons.infoCircle }),
          MugenUI.el("span", {}, "Input data gaji karyawan non-barber seperti kasir, OB, dan kru."),
        ]),
      ]);
      nonBarberSection.insertBefore(nbBar, nonBarberSection.firstChild);

      const nbFormTitle = MugenUI.el("h2", {}, "Tambah Data Gaji Non-Barber");
      const selKaryawan = MugenUI.el("select");
      selKaryawan.appendChild(MugenUI.el("option", { value: "" }, "-- pilih karyawan --"));
      for (const k of karyawanNonBarber) {
        selKaryawan.appendChild(MugenUI.el("option", { value: String(k.id) }, `${k.nama} (${labelJabatan(k.jabatan)})`));
      }
      const roleTerpilih = MugenUI.el("div", { class: "subtitle", style: "margin:0 0 8px;" }, "Role: -");

      const inputTglMulai = MugenUI.el("input", { type: "date", value: todayIso() });
      const inputTglSelesai = MugenUI.el("input", { type: "date", value: todayIso() });
      const inputGajiPerHari = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
      const inputHariMasuk = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
      const inputHariLibur = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
      const inputBonus = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
      const inputPotongan = MugenUI.el("input", { type: "number", min: "0", placeholder: "—" });
      const inputCatatanNb = MugenUI.el("input", { type: "text", placeholder: "Opsional" });
      const totalGajiBox = MugenUI.el("div", { class: "id-total" }, "Total Gaji: Rp 0");

      function hitungTotalGaji() {
        const total = (Number(inputGajiPerHari.value) || 0) * (Number(inputHariMasuk.value) || 0)
          + (Number(inputBonus.value) || 0) - (Number(inputPotongan.value) || 0);
        totalGajiBox.textContent = `Total Gaji: ${MugenUI.formatRupiah(total)}`;
        return total;
      }
      for (const inp of [inputGajiPerHari, inputHariMasuk, inputBonus, inputPotongan]) {
        inp.addEventListener("input", hitungTotalGaji);
      }
      selKaryawan.addEventListener("change", () => {
        const k = karyawanNonBarber.find((x) => String(x.id) === selKaryawan.value);
        roleTerpilih.textContent = `Role: ${k ? labelJabatan(k.jabatan) : "-"}`;
        if (k && !nbEditingId) {
          inputGajiPerHari.value = MugenUI.nilaiTampilAngka(k.gaji_per_hari);
          hitungTotalGaji();
        }
      });

      const nbBtnSubmit = MugenUI.el("button", { class: "btn-primary" }, "Simpan");
      const nbBtnBatal = MugenUI.el("button", { style: "display:none;" }, "Batal Koreksi");
      const nbFormError = MugenUI.el("div", { class: "login-error" });

      nbFormCard.appendChild(idKepala(MugenIcons.karyawan, nbFormTitle, "Tambahkan data gaji atau pendapatan karyawan non-barber."));
      nbFormCard.appendChild(MugenUI.el("div", { class: "id-grid id-grid--nb" }, [
        idField("Nama Karyawan", MugenUI.el("div", {}, [MugenUI.selectIcon(MugenIcons.karyawan, selKaryawan), roleTerpilih]), true),
        idField("Periode: Tanggal Mulai", inputTglMulai, true),
        idField("Periode: Tanggal Selesai", inputTglSelesai, true),
        idField("Gaji per Hari (Rp)", inputGajiPerHari, true),
        idField("Jumlah Hari Masuk", inputHariMasuk, true),
        idField("Jumlah Hari Libur", inputHariLibur, true),
        idField("Bonus (Rp, Opsional)", inputBonus),
        idField("Potongan (Rp, Opsional)", inputPotongan),
        idField("Catatan/Keterangan (Opsional)", inputCatatanNb),
      ]));
      nbFormCard.appendChild(totalGajiBox);
      nbFormCard.appendChild(nbFormError);
      nbFormCard.appendChild(MugenUI.el("div", { class: "id-form-aksi id-form-aksi--bawah" }, [nbBtnSubmit, nbBtnBatal]));

      function resetNbForm() {
        nbEditingId = null;
        nbFormTitle.textContent = "Tambah Data Gaji Non-Barber";
        nbBtnSubmit.textContent = "Simpan";
        nbBtnBatal.style.display = "none";
        selKaryawan.value = "";
        roleTerpilih.textContent = "Role: -";
        inputTglMulai.value = todayIso();
        inputTglSelesai.value = todayIso();
        inputGajiPerHari.value = "";
        inputHariMasuk.value = "";
        inputHariLibur.value = "";
        inputBonus.value = "";
        inputPotongan.value = "";
        inputCatatanNb.value = "";
        hitungTotalGaji();
        nbFormError.textContent = "";
      }

      function isiNbFormUntukKoreksi(e) {
        nbEditingId = e.id;
        nbFormTitle.textContent = `Koreksi Data Gaji #${e.id}`;
        nbBtnSubmit.textContent = "Simpan Koreksi";
        nbBtnBatal.style.display = "";
        selKaryawan.value = String(e.barber_id);
        roleTerpilih.textContent = `Role: ${labelJabatan(e.jabatan)}`;
        inputTglMulai.value = e.tanggal_mulai;
        inputTglSelesai.value = e.tanggal_selesai;
        inputGajiPerHari.value = MugenUI.nilaiTampilAngka(e.gaji_per_hari);
        inputHariMasuk.value = MugenUI.nilaiTampilAngka(e.hari_masuk);
        inputHariLibur.value = MugenUI.nilaiTampilAngka(e.hari_libur);
        inputBonus.value = MugenUI.nilaiTampilAngka(e.bonus);
        inputPotongan.value = MugenUI.nilaiTampilAngka(e.potongan);
        inputCatatanNb.value = e.catatan || "";
        hitungTotalGaji();
        nbFormError.textContent = "";
        nbFormCard.scrollIntoView({ behavior: "smooth" });
      }

      nbBtnBatal.addEventListener("click", resetNbForm);

      nbBtnSubmit.addEventListener("click", async () => {
        nbFormError.textContent = "";
        if (!selKaryawan.value) { nbFormError.textContent = "Pilih karyawan terlebih dahulu."; return; }
        if (!inputTglMulai.value || !inputTglSelesai.value) { nbFormError.textContent = "Periode wajib diisi."; return; }
        // PERMINTAAN Owner ("nilai kosong tidak otomatis dianggap 0"):
        // Gaji per Hari/Hari Masuk/Hari Libur WAJIB diisi (bukan opsional
        // seperti Bonus/Potongan yang labelnya sendiri sudah bilang
        // "Opsional" -- itu TETAP boleh lenient, 0 kalau kosong).
        const gajiPerHari = MugenUI.bacaAngkaWajib(inputGajiPerHari);
        const hariMasuk = MugenUI.bacaAngkaWajib(inputHariMasuk);
        const hariLibur = MugenUI.bacaAngkaWajib(inputHariLibur);
        if (gajiPerHari === null) { nbFormError.textContent = "Gaji per Hari wajib diisi."; return; }
        if (hariMasuk === null) { nbFormError.textContent = "Jumlah Hari Masuk wajib diisi."; return; }
        if (hariLibur === null) { nbFormError.textContent = "Jumlah Hari Libur wajib diisi."; return; }
        const body = {
          barber_id: Number(selKaryawan.value),
          tanggal_mulai: inputTglMulai.value,
          tanggal_selesai: inputTglSelesai.value,
          gaji_per_hari: gajiPerHari,
          hari_masuk: hariMasuk,
          hari_libur: hariLibur,
          bonus: Number(inputBonus.value) || 0,
          potongan: Number(inputPotongan.value) || 0,
          catatan: inputCatatanNb.value || "",
        };
        try {
          // REVISI UI/UX Premium: spinner inline di tombol, bukan overlay layar penuh.
          await MugenUI.withButtonLoading(nbBtnSubmit, async () => {
            if (nbEditingId) {
              await MugenApi.put(`/api/data-non-barber/${nbEditingId}`, body);
              MugenUI.toast("Data gaji dikoreksi.", "success");
            } else {
              await MugenApi.post("/api/data-non-barber", body);
              MugenUI.toast("Data gaji disimpan.", "success");
            }
          });
          resetNbForm();
          loadNbList({ senyap: true });
        } catch (e) {
          nbFormError.textContent = e.detail && e.detail.detail ? e.detail.detail : e.message;
        }
      });

      // --- DAFTAR DATA GAJI NON-BARBER (bulan berjalan) ---
      nbListCard.appendChild(idKepala(MugenIcons.daftar, MugenUI.el("h2", {}, "Daftar Data Non-Barber"),
        "Semua data gaji non-barber pada bulan berjalan."));
      const nbListBody = MugenUI.el("div");
      nbListCard.appendChild(nbListBody);

      // BUGFIX (posisi scroll reset ke atas setelah refresh): MEMBANGUN
      // node baru lalu di-return (BUKAN memutasi nbListBody langsung) --
      // lihat catatan lengkap di bangunKontenBulanan() (pages/rekap.js).
      function bangunKontenNb(rows) {
        const wrap = MugenUI.el("div", { class: "id-tabel" });
        const daftar = Array.isArray(rows) ? rows : rows.data || [];
        wrap.appendChild(MugenUI.buildTable(
          [
            { key: "tanggal_mulai", label: "Periode", format: (v, r) => `${MugenUI.formatTanggal(r.tanggal_mulai)} s/d ${MugenUI.formatTanggal(r.tanggal_selesai)}` },
            { key: "nama_barber", label: "Nama" },
            { key: "jabatan", label: "Role", format: (v) => labelJabatan(v) },
            { key: "gaji_per_hari", label: "Gaji/Hari", format: MugenUI.formatRupiah },
            { key: "hari_masuk", label: "Hari Masuk" },
            { key: "hari_libur", label: "Hari Libur" },
            { key: "bonus", label: "Bonus", format: MugenUI.formatRupiah },
            { key: "potongan", label: "Potongan", format: MugenUI.formatRupiah },
            { key: "total_gaji", label: "Total Gaji", format: MugenUI.formatRupiah },
            { key: "catatan", label: "Catatan", format: (v) => v || "-" },
            {
              // PERMINTAAN OWNER: tombol Hapus Data Gaji Non-Barber dihapus
              // dari sini -- redundan dengan Rekap > Transaksi (lihat
              // rekap.js, kolom Aksi "Hapus Data Gaji Non-Barber").
              key: "aksi", label: "Aksi", format: (_, r) => MugenUI.tombolAksi([
                { label: "Koreksi", icon: MugenIcons.pensil, onClick: () => isiNbFormUntukKoreksi(r) },
              ]),
            },
          ],
          daftar,
        ));
        return wrap;
      }

      async function loadNbList(opts = {}) {
        const now = new Date();
        const url = `/api/data-non-barber?tahun=${now.getFullYear()}&bulan=${now.getMonth() + 1}`;

        // PERMINTAAN OWNER: pola SAMA seperti loadList()/loadProdukList() --
        // lihat catatan panjang di produk.js::loadProdukList().
        if (opts.bisaDariCache && !MugenState.halamanPerluRefresh("input_data")) {
          const cached = _ambilDariCache("non_barber", MugenState.getUser().id, url);
          if (cached) {
            nbListBody.innerHTML = "";
            nbListBody.appendChild(bangunKontenNb(cached));
            return;
          }
        }

        // REVISI UI/UX Premium: refreshInto() (skeleton tabel + crossfade,
        // TANPA mengosongkan nbListBody sebelum fetch selesai) menggantikan
        // pola lama innerHTML=""+skeleton manual SEBELUM await.
        await MugenUI.refreshInto(nbListBody, async () => {
          try {
            const rows = await MugenApi.get(url, { useCache: true });
            if (!rows.__offline) {
              _simpanKeCache("non_barber", MugenState.getUser().id, url, rows);
              MugenState.tandaiHalamanBersih("input_data");
            }
            return bangunKontenNb(rows);
          } catch (e) {
            return MugenUI.errorState(e.message);
          }
        }, { senyap: opts.senyap === true, skeleton: { kind: "table", cols: 11, rows: 4 } });
      }

      resetNbForm();
      loadNbList({ bisaDariCache: true });
    }
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js
// (bukan <script> biasa lagi, lihat index.html/router.js) -- top-level
// "const" TIDAK menempel ke objek window di browser (beda dari "var"),
// jadi page_loader.js TIDAK BISA mendeteksi lewat window.PageInputData begitu saja
// setelah script ini selesai dimuat. Baris di bawah ini SATU-SATUNYA
// perubahan di file ini untuk mendukung lazy-load -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul benar-benar
// berhasil dimuat sebelum memanggil render()-nya.
window.PageInputData = PageInputData;
