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
});
