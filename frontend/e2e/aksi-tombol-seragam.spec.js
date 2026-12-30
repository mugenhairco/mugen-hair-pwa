// e2e/aksi-tombol-seragam.spec.js — SEMUA tombol aksi per baris seragam seperti Booking List:
// titik tiga "⋮" polos (.aksi-btn + MugenIcons.moreVertical) yang membuka menu ber-ikon (bukaMenuAksi).
//  * MugenUI.tombolAksi() menghasilkan tombol itu (array item ATAU fungsi (btn) => array; kosong -> "-")
//  * menu: tiap item punya ikon; item danger berwarna merah; klik item memanggil handler & menutup menu
//  * penjaga sumber: halaman tidak boleh lagi memakai pola lama (tombol "Hapus" merah inline / menu "⋯" khusus /
//    .pos-aksi-titik) di kolom aksi.
const fs = require("fs");
const path = require("path");
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("Tombol aksi seragam (⋮ + menu ber-ikon)", () => {
  test("MugenUI.tombolAksi: ⋮ polos, menu ber-ikon, danger merah, handler jalan, kosong -> '-'", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(1500);

    await page.evaluate(() => {
      window.__aksiDipanggil = [];
      const host = document.createElement("div");
      host.id = "uji-aksi";
      host.style.cssText = "position:fixed;top:120px;left:300px;z-index:9999;";
      host.appendChild(MugenUI.tombolAksi((btn) => [
        { label: "Ubah", icon: MugenIcons.pensil, onClick: () => window.__aksiDipanggil.push(btn.className) },
        { label: "Hapus", icon: MugenIcons.tempatSampah, danger: true, onClick: () => window.__aksiDipanggil.push("hapus") },
      ]));
      host.appendChild(MugenUI.tombolAksi([]));
      document.body.appendChild(host);
    });

    const btn = page.locator("#uji-aksi button.aksi-btn");
    await expect(btn).toHaveCount(1);
    await expect(btn.locator("svg")).toHaveCount(1);
    await expect(page.locator("#uji-aksi span")).toHaveText("-");   // daftar kosong -> "-"
    expect(await btn.evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe("0px");   // polos, tanpa kotak/garis

    await btn.click();
    const menu = page.locator(".aksi-menu--ikon");
    await expect(menu).toBeVisible();
    const item = menu.locator(".aksi-menu-item");
    await expect(item).toHaveCount(2);
    for (let i = 0; i < 2; i++) await expect(item.nth(i).locator(".aksi-menu-ikon svg")).toHaveCount(1);
    await expect(item.filter({ hasText: "Hapus" })).toHaveClass(/danger/);

    await item.filter({ hasText: "Ubah" }).click();
    await expect(menu).toHaveCount(0);   // menu menutup setelah item dipilih
    expect(await page.evaluate(() => window.__aksiDipanggil)).toEqual(["aksi-btn"]);   // handler menerima tombolnya sendiri
  });

  test("sumber halaman tidak lagi memakai pola tombol aksi lama", async () => {
    const dir = path.join(__dirname, "..", "app", "js", "pages");
    const larangan = [
      [/class:\s*"pos-aksi-titik"/, "tombol titik tiga khusus POS"],
      [/oh-btn-ikon", html: MugenIcons\.tempatSampah \}\), "Hapus",/, "tombol Hapus merah inline di kolom aksi"],
      [/class:\s*"rf-ikon-btn rf-ikon-btn--kotak"/, "menu ⋯ khusus Super Admin"],
    ];
    const temuan = [];
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js"))) {
      const isi = fs.readFileSync(path.join(dir, f), "utf8");
      for (const [pola, nama] of larangan) if (pola.test(isi)) temuan.push(`${f}: ${nama}`);
    }
    expect(temuan).toEqual([]);

    // halaman yang sudah dikonversi memakai helper bersama
    for (const f of ["input_data", "izin_cuti", "kasbon", "komisi", "pemasukan", "reimburse", "slip_gaji", "rekap", "superadmin"]) {
      const isi = fs.readFileSync(path.join(dir, `${f}.js`), "utf8");
      expect(isi, `${f}.js`).toContain("MugenUI.tombolAksi(");
    }
  });
});
