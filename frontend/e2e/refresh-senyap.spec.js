// e2e/refresh-senyap.spec.js — MugenUI.refreshInto(..., { senyap: true }): refresh setelah aksi user tidak berkedip.
//  * default (tanpa opsi) TIDAK berubah: isi lama dipudarkan (kelas mugen-refresh-fade-out) selama menunggu, lalu fade-in
//  * senyap: isi lama tetap tampil apa adanya selama menunggu (tanpa kelas fade), ditukar langsung tanpa fade-in
//  * senyap pada container KOSONG (pemuatan pertama) tetap menampilkan skeleton
//  * Absensi memakai senyap di semua refresh pasca-aksi (penjaga sumber)
const fs = require("fs");
const path = require("path");
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("refreshInto senyap", () => {
  test("default tetap fade; senyap tidak fade; pemuatan pertama tetap skeleton", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1000);

    const hasil = await page.evaluate(async () => {
      const buat = (teks) => () => new Promise((res) => setTimeout(() => {
        const d = document.createElement("div");
        d.textContent = teks;
        res(d);
      }, 150));
      const out = {};

      // 1) pemuatan pertama + senyap: container kosong -> skeleton tampil selama menunggu
      const c1 = document.createElement("div");
      document.body.appendChild(c1);
      const p1 = MugenUI.refreshInto(c1, buat("A"), { senyap: true, skeleton: { kind: "card", lines: 2 } });
      out.skeletonSaatPertama = c1.children.length > 0 && c1.textContent === "";
      await p1;
      out.isiPertama = c1.textContent;

      // 2) refresh kedua DEFAULT: kelas fade-out dipasang selama menunggu
      const p2 = MugenUI.refreshInto(c1, buat("B"));
      out.defaultFadeOut = c1.classList.contains("mugen-refresh-fade-out");
      await p2;
      out.defaultFadeIn = c1.classList.contains("mugen-refresh-fade-in");

      // 3) refresh ketiga SENYAP: isi lama tetap (tanpa fade-out) selama menunggu, tanpa fade-in sesudahnya
      await new Promise((r) => setTimeout(r, 300));
      const p3 = MugenUI.refreshInto(c1, buat("C"), { senyap: true });
      out.senyapFadeOut = c1.classList.contains("mugen-refresh-fade-out");
      out.senyapIsiLamaSaatMenunggu = c1.textContent;
      await p3;
      out.senyapFadeIn = c1.classList.contains("mugen-refresh-fade-in");
      out.isiAkhir = c1.textContent;
      c1.remove();
      return out;
    });

    expect(hasil.skeletonSaatPertama).toBe(true);
    expect(hasil.isiPertama).toBe("A");
    expect(hasil.defaultFadeOut).toBe(true);
    expect(hasil.defaultFadeIn).toBe(true);
    expect(hasil.senyapFadeOut).toBe(false);
    expect(hasil.senyapIsiLamaSaatMenunggu).toBe("B");   // isi lama tetap terlihat sampai data baru tiba
    expect(hasil.senyapFadeIn).toBe(false);
    expect(hasil.isiAkhir).toBe("C");
  });

  test("absensi.js memakai senyap untuk refresh pasca-aksi", async () => {
    const src = fs.readFileSync(path.join(__dirname, "../app/js/pages/absensi.js"), "utf8");
    // status hari ini, riwayat, limit saya, koreksi saya, limit admin, kuota admin: selalu senyap
    expect(src.match(/\{ senyap: true, skeleton:/g).length).toBeGreaterThanOrEqual(6);
    // Daftar Absensi admin: senyap hanya bila diminta pemanggil (filter berubah tetap fade biasa)
    expect(src).toContain("senyap: !!(opts && opts.senyap === true)");
    // approve/tolak koreksi + penyegaran cache admin memakai versi senyap
    expect((src.match(/loadList\(\{ senyap: true \}\)/g) || []).length).toBeGreaterThanOrEqual(2);
  });

  test("Kasbon: simpan data baru -> baris lama tetap tampil selama daftar dimuat ulang (tanpa fade/skeleton)", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.click("text=Karyawan");
    await page.waitForTimeout(300);
    await page.click("text=Kasbon");
    await page.waitForTimeout(1000);

    const simpan = async (jumlah) => {
      await page.locator("select").first().selectOption({ label: "E2E Barber" });
      await page.locator('input[placeholder="—"]').first().fill(jumlah);
      await page.locator('button:has-text("Simpan")').first().click();
    };

    await simpan("111111");
    await expect(page.locator("tr", { hasText: "Rp 111.111" }).first()).toBeVisible();

    // Muat ulang daftar sengaja diperlambat: selama menunggu, baris lama HARUS tetap terlihat
    // dan kontainer tidak boleh sedang memudar (itu yang dulu membuat semua baris berkedip).
    // Pemeriksaan dilakukan SESAAT (bukan expect auto-retry, yang akan menunggu sampai kondisi benar sendiri).
    let getTertahan = false;
    await page.route(/\/api\/kasbon$/, async (route) => {
      if (route.request().method() === "GET") {
        getTertahan = true;
        await new Promise((r) => setTimeout(r, 1500));
        getTertahan = false;
      }
      await route.fallback();   // fallback (bukan continue) agar tetap lewat rute fixture ke server uji lokal
    });
    await simpan("222222");
    await page.waitForTimeout(600);   // POST selesai, GET daftar masih tertahan
    const saatTertahan = await page.evaluate(() => ({
      memudar: document.querySelectorAll(".mugen-refresh-fade-out").length,
      baris: [...document.querySelectorAll("tr")].some((tr) => tr.textContent.includes("Rp 111.111")),
    }));
    expect(getTertahan).toBe(true);        // memang sedang menunggu muat ulang (pemeriksaan tidak kosong)
    expect(saatTertahan.memudar).toBe(0);  // tanpa fade-out
    expect(saatTertahan.baris).toBe(true); // baris lama tetap tampil
    // sesudah GET selesai, baris baru muncul
    await expect(page.locator("tr", { hasText: "Rp 222.222" }).first()).toBeVisible({ timeout: 8000 });
    await expect(page.locator("tr", { hasText: "Rp 111.111" }).first()).toBeVisible();
  });

  test("semua menu yang di-refresh setelah aksi memakai senyap (penjaga sumber)", async () => {
    const dir = path.join(__dirname, "../app/js/pages");
    // file -> jumlah minimal pemanggilan pasca-aksi { senyap: true } dan pemuat yang menerima opsinya
    const harapan = {
      "izin_cuti.js": 4, "kasbon.js": 3, "komisi.js": 2, "pemasukan.js": 2, "reimburse.js": 5, "pekerjaan.js": 4,
      "produk.js": 7, "booking.js": 5, "input_data.js": 1, "pengaturan.js": 13, "superadmin.js": 40,
      "kas_pengeluaran.js": 1, "slip_gaji.js": 3,
    };
    for (const [file, minimal] of Object.entries(harapan)) {
      const src = fs.readFileSync(path.join(dir, file), "utf8");
      expect(src, file).toMatch(/senyap: (opts|loadOpts)\.senyap === true, skeleton:/);
      const jumlah = (src.match(/\(\{ senyap: true \}\)/g) || []).length;
      expect(jumlah, `${file}: pemanggil pasca-aksi`).toBeGreaterThanOrEqual(minimal);
    }
    // pemuat awal & filter TIDAK boleh ikut senyap: pemuatan pertama tetap skeleton, filter tetap fade
    const abs = fs.readFileSync(path.join(dir, "absensi.js"), "utf8");
    expect(abs).toMatch(/filBarber\.addEventListener\("change", loadList\)/);
  });

  test("Pengaturan > Hak Akses: tambah Role menyegarkan dropdown Role di tempat (isian form User tidak hilang)", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.locator('a[aria-label="Setting"]').click();
    await page.waitForTimeout(700);
    await page.locator(".mugen-tabs button", { hasText: "User & Hak Akses" }).click();
    await page.waitForTimeout(1200);

    // isian form User yang BELUM disimpan: dulu hilang karena seluruh tab dirender ulang tiap Role berubah
    const inputUsername = page.locator('input[placeholder="Masukkan username"]');
    await inputUsername.fill("ketikan-belum-disimpan");
    const namaRole = "RoleUji" + (Date.now() % 100000);
    await page.locator('input[placeholder^="Nama Role"]').fill(namaRole);
    await page.locator('input[placeholder^="Nama Role"]').locator("xpath=ancestor::div[contains(@class,'uh-kartu')][1]")
      .locator("button.kw-btn-simpan").click();

    // Role baru muncul di daftar Role DAN di dropdown Role form User, tanpa render ulang tab
    await expect(page.locator(".uh-kartu", { hasText: namaRole }).first()).toBeVisible({ timeout: 8000 });
    await expect(page.locator("select option", { hasText: namaRole }).first()).toBeAttached({ timeout: 8000 });
    await expect(inputUsername).toHaveValue("ketikan-belum-disimpan");
    await page.waitForTimeout(600);   // biarkan permintaan susulan selesai sebelum halaman ditutup
  });

  test("Kasbon modal Bayar: isi modal tetap tampil selama data dimuat ulang (tidak sempat kosong)", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.click("text=Karyawan");
    await page.waitForTimeout(300);
    await page.click("text=Kasbon");
    await page.waitForTimeout(1000);
    await page.locator("select").first().selectOption({ label: "E2E Barber" });
    await page.locator('input[placeholder="—"]').first().fill("333333");
    await page.locator('button:has-text("Simpan")').first().click();
    const baris = page.locator("tr", { hasText: "Rp 333.333" }).first();
    await expect(baris).toBeVisible();
    await baris.locator("button.aksi-btn").click();
    await page.locator(".aksi-menu-item", { hasText: "Riwayat" }).click();
    const modal = page.locator(".modal-box--info");
    await expect(modal.locator("h3", { hasText: "Riwayat Pembayaran" })).toBeVisible();

    let tertahan = false;
    await page.route(/\/api\/kasbon\/\d+\/pembayaran$/, async (route) => {
      if (route.request().method() === "GET") {
        tertahan = true;
        await new Promise((r) => setTimeout(r, 1500));
        tertahan = false;
      }
      await route.fallback();
    });
    await modal.locator('input[placeholder="—"]').first().fill("100000");
    await modal.locator('button:has-text("Simpan Pembayaran")').click();
    await page.waitForTimeout(700);   // POST selesai, muat ulang riwayat masih tertahan
    const saatTertahan = await page.evaluate(() => {
      const m = document.querySelector(".modal-box--info");
      return m ? m.textContent.includes("Riwayat Pembayaran") && m.textContent.includes("Rp 333.333") : false;
    });
    expect(tertahan).toBe(true);
    expect(saatTertahan).toBe(true);   // isi modal TIDAK kosong selama menunggu
    await expect(modal).toContainText("Rp 233.333", { timeout: 8000 });   // sisa setelah dibayar 100.000
    await page.waitForTimeout(600);
  });

  test("Kas & Pengeluaran: edit lalu simpan -> daftar lama tetap tampil selama muat ulang (tanpa fade)", async ({ page }) => {
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1200);
    // data awal lewat API (konteks terpisah dari halaman, bicara langsung ke server uji)
    const token = await page.evaluate(() => localStorage.getItem("mugen_token"));
    const tanggal = new Date().toISOString().slice(0, 10);
    const sufiks = String(Date.now() % 100000);
    for (const ket of [`Uji lama ${sufiks}`, `Uji ubah ${sufiks}`]) {
      const res = await page.request.post("http://127.0.0.1:8031/api/pengeluaran", {
        headers: { Authorization: `Bearer ${token}` },
        data: { tanggal, kategori: "Operasional", keterangan: ket, jumlah: 12345, sumber_dana: "kas", barber_id: null, aktif: true },
      });
      expect(res.ok()).toBeTruthy();
    }
    await page.evaluate(() => { location.hash = "#/keuangan/kas-pengeluaran"; });
    await expect(page.locator("text=" + `Uji lama ${sufiks}`).first()).toBeVisible({ timeout: 10000 });

    // edit baris "Uji ubah": ubah keterangan lalu Simpan, dengan muat ulang daftar sengaja ditahan
    const barisUbah = page.locator("tr, .uk-item, [class*=riwayat]", { hasText: `Uji ubah ${sufiks}` }).first();
    await barisUbah.locator("button.aksi-btn").first().click();
    await page.locator(".aksi-menu-item", { hasText: /^Edit$/ }).click();
    const inputKet = page.locator('input[placeholder="Untuk apa pengeluaran ini"]');
    await expect(inputKet).toBeVisible();
    await inputKet.fill(`Uji sudah diubah ${sufiks}`);

    let tertahan = false;
    await page.route(/\/api\/pengeluaran\?/, async (route) => {
      if (route.request().method() === "GET") {
        tertahan = true;
        await new Promise((r) => setTimeout(r, 1500));
        tertahan = false;
      }
      await route.fallback();
    });
    await page.locator("button.pr-btn-simpan").click();
    await page.waitForTimeout(700);   // PUT selesai, muat ulang daftar masih tertahan
    const saatTertahan = await page.evaluate((lama) => ({
      memudar: document.querySelectorAll(".mugen-refresh-fade-out").length,
      baris: document.body.textContent.includes(lama),
    }), `Uji lama ${sufiks}`);
    expect(tertahan).toBe(true);
    expect(saatTertahan.memudar).toBe(0);    // tanpa fade-out
    expect(saatTertahan.baris).toBe(true);   // baris lain tetap tampil, tidak berkedip
    await expect(page.locator("text=" + `Uji sudah diubah ${sufiks}`).first()).toBeVisible({ timeout: 8000 });
    await page.waitForTimeout(600);
  });
});
