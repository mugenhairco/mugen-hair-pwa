// pages/register.js — FONDASI Multi-Tenant Phase 5: Landing Page SaaS
// =============================================================================
// Halaman PENUH (dirender langsung ke #app, BUKAN lewat router.js::shell(),
// pola sama seperti PageLogin) untuk Register self-service dari Landing Page
// publik (tombol "Get Started" -> /app/#/register).
//
// REVISI FITUR Verifikasi Email: sukses register SEBELUMNYA langsung
// login (token dikembalikan backend) & diarahkan ke #/billing. SEKARANG
// akun baru WAJIB verifikasi email dulu (routers/tenant_registration.py
// TIDAK LAGI mengembalikan token) -- form diganti layar "cek email Anda"
// + tombol "Kirim Ulang", Owner baru login NORMAL lewat #/login setelah
// klik link verifikasi di emailnya. Begitu login, mekanisme #/billing
// untuk tenant status 'expired' (router.js) TETAP jalan APA ADANYA
// seperti sebelumnya, TIDAK diubah sama sekali.

const PageRegister = (() => {
  function render(root) {
    root.innerHTML = "";
    const wrap = MugenUI.el("div", { class: "login-wrap" });
    const card = MugenUI.el("div", { class: "login-card" });
    // BUGFIX Register: halaman ini pintu masuk PLATFORM (calon Owner
    // BELUM PERNAH "dikenal" tenant apa pun), BUKAN halaman tenant mana
    // pun seperti Login -- SELALU branding Rivoir, TIDAK BOLEH terpengaruh
    // cache/slug tenant yang kebetulan "diingat" di perangkat itu dari
    // toko lain yang pernah login/dilihat sebelumnya (lihat
    // MugenBrand.refreshPlatformOnly() untuk penjelasan lengkap) --
    // refreshPlatformOnly() akan mengonfirmasi ulang ke server begitu
    // render() ini selesai.
    //
    // PERMINTAAN Owner: nama toko (.brand-name) dihapus -- logo (diperbesar,
    // lihat style.css ".login-logo") jadi satu-satunya identitas visual di
    // sini, dengan fallback logo bawaan Rivoir (lihat
    // brand.js::LOGO_FALLBACK_RIVOIR) -- konsisten dengan platform branding
    // di atas, TIDAK PERNAH logo toko lain yang kebetulan ter-cache.
    card.appendChild(MugenUI.el("img", { class: "brand-logo login-logo", style: "display:none;", alt: "Logo" }));
    card.appendChild(MugenUI.el("div", { class: "subtitle" }, "Daftarkan barbershop Anda"));

    const inputNamaBarbershop = MugenUI.el("input", { type: "text", placeholder: "Nama Barbershop", autocomplete: "organization" });
    const inputOwnerName = MugenUI.el("input", { type: "text", placeholder: "Nama Owner", autocomplete: "name" });
    // FITUR Registrasi: Username WAJIB diisi & unik di seluruh sistem
    // (dicek backend, lihat routers/tenant_registration.py::register())
    // -- dipakai LANGSUNG untuk login setelah verifikasi email, MENGGANTI
    // perilaku lama yang diam-diam memakai email sebagai username.
    // autocapitalize/autocorrect/spellcheck dimatikan, pola sama seperti
    // input username di pages/login.js (BUGFIX autocapitalize keyboard HP).
    const inputUsername = MugenUI.el("input", {
      type: "text", placeholder: "Username", autocomplete: "username",
      autocapitalize: "off", autocorrect: "off", spellcheck: "false",
    });
    const inputEmail = MugenUI.el("input", { type: "email", placeholder: "Email", autocomplete: "email" });
    const inputWhatsapp = MugenUI.el("input", { type: "tel", placeholder: "Nomor WhatsApp", autocomplete: "tel" });
    const inputPassword = MugenUI.el("input", { type: "password", placeholder: "Password", autocomplete: "new-password" });
    const inputConfirmPassword = MugenUI.el("input", { type: "password", placeholder: "Konfirmasi Password", autocomplete: "new-password" });
    // FITUR Program Afiliasi Sales/Marketing (sales_db.py): opsional --
    // diisi otomatis dari parameter "?ref=KODE" di URL pendaftaran (link
    // yang dibagikan sales, mis. ".../#/register?ref=PROMO10"), atau
    // diketik manual. Kode yang tidak dikenal diabaikan diam-diam oleh
    // backend (routers/tenant_registration.py), TIDAK PERNAH memblokir
    // pendaftaran.
    const inputReferral = MugenUI.el("input", { type: "text", placeholder: "Kode Referral (opsional)" });
    const kodeDariUrl = MugenUI.ambilQueryHash().get("ref");
    if (kodeDariUrl) inputReferral.value = kodeDariUrl;
    const errorBox = MugenUI.el("div", { class: "login-error" });
    const btnSubmit = MugenUI.el("button", { class: "btn-primary", style: "width:100%;margin-top:16px;" }, "Daftar");

    const linkLogin = MugenUI.el("a", { href: "#/login", style: "display:block;text-align:center;margin-top:16px;" },
      "Sudah punya akun? Masuk");

    const form = MugenUI.el("form", {}, [
      MugenUI.el("label", {}, "Nama Barbershop"), inputNamaBarbershop,
      MugenUI.el("label", {}, "Nama Owner"), inputOwnerName,
      MugenUI.el("label", {}, "Username"), inputUsername,
      MugenUI.el("label", {}, "Email"), inputEmail,
      MugenUI.el("label", {}, "Nomor WhatsApp"), inputWhatsapp,
      MugenUI.el("label", {}, "Password"), inputPassword,
      MugenUI.el("label", {}, "Konfirmasi Password"), inputConfirmPassword,
      MugenUI.el("label", {}, "Kode Referral (opsional)"), inputReferral,
      errorBox,
      btnSubmit,
    ]);

    // FITUR Verifikasi Email: layar "cek email Anda" menggantikan form
    // begitu register() berhasil -- BUKAN dialihkan ke halaman lain,
    // supaya tombol "Kirim Ulang" (kalau emailnya tidak sampai) tetap
    // langsung terlihat tanpa Owner perlu mencari-cari.
    function tampilkanCekEmail(email) {
      card.innerHTML = "";
      // PERMINTAAN Owner: nama toko (.brand-name) dihapus -- card dibangun
      // ULANG dari kosong di sini (card.innerHTML di atas), jadi img BARU
      // ini butuh diisi ULANG supaya src-nya tidak kosong (logo bawaan
      // Rivoir, lihat brand.js::LOGO_FALLBACK_RIVOIR) -- TANPA ini img akan
      // diam selamanya di display:none (gap yang sudah ada SEBELUM
      // perbaikan ini juga, tapi dulu tertutupi oleh teks "Rivoir" literal
      // yang sekarang sudah dihapus). refreshPlatformOnly() (BUKAN
      // applyToDom() biasa) -- halaman ini SELALU branding platform, TIDAK
      // BOLEH membaca `current`/cache tenant lain (lihat catatan panjang
      // di atas fungsi render()).
      card.appendChild(MugenUI.el("img", { class: "brand-logo login-logo", style: "display:none;", alt: "Logo" }));
      MugenBrand.refreshPlatformOnly();
      card.appendChild(MugenUI.el("div", { class: "subtitle" }, "Registrasi Berhasil!"));
      card.appendChild(MugenUI.el("p", { style: "font-size:14px;color:var(--text-dim);margin:12px 0;" },
        `Kami telah mengirimkan link verifikasi ke ${email}. Silakan cek kotak masuk (dan folder spam) Anda, lalu klik link tersebut sebelum bisa login.`));
      const btnKirimUlang = MugenUI.el("button", { class: "btn-primary", style: "width:100%;" }, "Kirim Ulang Email Verifikasi");
      btnKirimUlang.addEventListener("click", async () => {
        try {
          const res = await MugenUI.withButtonLoading(btnKirimUlang,
            () => MugenApi.post("/api/public/registration/resend-verification", { email }));
          MugenUI.toast(res.message || "Email verifikasi telah dikirim ulang.", "success", { force: true });
        } catch (e) {
          MugenUI.toast(e.message, "error");
        }
      });
      card.appendChild(btnKirimUlang);
      card.appendChild(MugenUI.el("a", { href: "#/login", style: "display:block;text-align:center;margin-top:16px;" }, "Sudah verifikasi? Masuk"));
    }

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      errorBox.textContent = "";
      if (!inputUsername.value.trim()) {
        errorBox.textContent = "Username tidak boleh kosong.";
        return;
      }
      if (inputPassword.value !== inputConfirmPassword.value) {
        errorBox.textContent = "Konfirmasi password tidak cocok.";
        return;
      }
      btnSubmit.disabled = true;
      btnSubmit.textContent = "Memproses...";
      try {
        const email = inputEmail.value.trim();
        await MugenUI.withLoading(() => MugenApi.post("/api/public/registration/register", {
          nama_barbershop: inputNamaBarbershop.value.trim(),
          owner_name: inputOwnerName.value.trim(),
          username: inputUsername.value.trim(),
          email,
          whatsapp: inputWhatsapp.value.trim(),
          password: inputPassword.value,
          confirm_password: inputConfirmPassword.value,
          referral_code: inputReferral.value.trim(),
        }), { message: "Mendaftarkan toko Anda…" });
        tampilkanCekEmail(email);
      } catch (e) {
        const detail = e.detail && e.detail.detail;
        errorBox.textContent = (typeof detail === "string" && detail) || e.message;
      } finally {
        btnSubmit.disabled = false;
        btnSubmit.textContent = "Daftar";
      }
    });

    card.appendChild(form);
    card.appendChild(linkLogin);
    wrap.appendChild(card);
    root.appendChild(wrap);
    MugenBrand.refreshPlatformOnly();
  }

  return { render };
})();
