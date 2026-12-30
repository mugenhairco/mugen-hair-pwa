// e2e/live-chat-cache-inkremental.spec.js — Live Chat widget ala WhatsApp (PERMINTAAN Owner):
//  * buka widget -> hanya daftar kontak (tanpa riwayat pesan); buka nomor -> 10 pesan terbaru saja
//  * pindah nomor lalu kembali -> tampil dari cache (memori/IndexedDB), tanpa muat ulang 10 pesan
//  * pesan baru -> HANYA bubble baru yang ditambahkan (bubble lama tetap node DOM yang sama, tanpa spinner)
//  * pesan baru untuk nomor lain saat membuka nomor B -> cache A ikut diperbarui, thread B tidak terganggu
//  * scroll ke atas -> 20 pesan lama (kursor id), posisi scroll tidak meloncat
//  * pesan keluar optimistis tidak digandakan (termasuk saat push tiba sebelum respons kirim)
//  * cache bertahan setelah reload, dihapus saat logout, terisolasi per user, pesan yang dihapus server ikut hilang,
//    status centang disegarkan saat dibuka ulang, reconnect (online) mengambil pesan yang terlewat
//  * daftar percakapan: 10 dulu + "Muat lebih"
// Server Live Chat dipalsukan di dalam spec ini (dengan semantik parameter yang SAMA seperti backend) agar pesan masuk
// bisa disimulasikan tanpa WhatsApp sungguhan; setiap permintaan dicatat di `S.log`.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const A = "628111000001";
const B = "628111000002";

function buatServer(jumlahA = 35, jumlahB = 5, kontakTambahan = 0) {
  const S = { id: 1000, t: 0, pesan: {}, unread: {}, log: [], nama: {}, penundaanKirim: 0, offline: false };
  const waktu = () => {
    const m = S.t++;
    return `2026-12-30T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+07:00`;
  };
  S.tambah = (nomor, arah, teks, extra = {}) => {
    const row = {
      id: ++S.id, arah, jenis: "teks", isi_teks: teks, waktu: waktu(), gambar_dihapus_otomatis: 0,
      status_kirim: arah === "keluar" ? "terkirim" : null, ...extra,
    };
    (S.pesan[nomor] = S.pesan[nomor] || []).push(row);
    if (arah === "masuk") S.unread[nomor] = (S.unread[nomor] || 0) + 1;
    return row;
  };
  S.nama[A] = "Pelanggan A";
  S.nama[B] = "Pelanggan B";
  for (let i = 1; i <= jumlahA; i++) S.tambah(A, i % 5 === 0 ? "keluar" : "masuk", `A pesan ${i}`);
  for (let i = 1; i <= jumlahB; i++) S.tambah(B, "masuk", `B pesan ${i}`);
  for (let k = 0; k < kontakTambahan; k++) {
    const n = `62822${String(k).padStart(7, "0")}`;
    S.nama[n] = `Kontak ${k}`;
    S.tambah(n, "masuk", `halo ${k}`);
  }
  S.unread[A] = 0; S.unread[B] = 0;
  return S;
}

const json = (route, data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });

async function pasangServer(page, S) {
  await page.route(/\/api\/live-chat\/kontak(\?.*)?$/, (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    S.log.push({ jenis: "kontak" });
    const daftar = Object.keys(S.pesan).map((nomor) => {
      const semua = S.pesan[nomor];
      const akhir = semua[semua.length - 1];
      return {
        nomor_wa: nomor, nama_kontak: S.nama[nomor], preview: akhir.isi_teks, waktu_terakhir: akhir.waktu,
        belum_dibuka: S.unread[nomor] || 0, penting: false, _id: akhir.id,
      };
    }).sort((x, y) => y._id - x._id);
    return json(route, daftar);
  });
  await page.route(/\/api\/live-chat\/pesan\/[^/?]+(\?.*)?$/, (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const url = new URL(route.request().url());
    const nomor = decodeURIComponent(url.pathname.split("/").pop());
    const q = url.searchParams;
    S.log.push({ jenis: "pesan", nomor, query: url.search, q: Object.fromEntries(q.entries()) });
    const semua = (S.pesan[nomor] || []).slice();
    if (!q.has("limit") && !q.has("sebelum_id") && !q.has("setelah_id")) return json(route, semua.slice(-200));
    const limit = Number(q.get("limit") || 10);
    let rows;
    let lebihLama = false;
    let lebihBaru = false;
    if (q.has("setelah_id")) {
      const sisa = semua.filter((p) => p.id > Number(q.get("setelah_id")));
      rows = sisa.slice(0, limit);
      lebihBaru = sisa.length > limit;
    } else {
      const dasar = q.has("sebelum_id") ? semua.filter((p) => p.id < Number(q.get("sebelum_id"))) : semua;
      rows = dasar.slice(-limit);
      lebihLama = dasar.length > limit;
    }
    const ids = (q.get("ids_cek") || "").split(",").filter(Boolean).map(Number);
    const status = ids.map((id) => semua.find((p) => p.id === id)).filter(Boolean).map((p) => ({
      id: p.id, status_kirim: p.arah === "keluar" ? p.status_kirim : null, gambar_dihapus_otomatis: !!p.gambar_dihapus_otomatis,
    }));
    const hilang = ids.filter((id) => !semua.some((p) => p.id === id));
    if (q.get("tandai_dibaca") !== "0") S.unread[nomor] = 0;
    return json(route, { pesan: rows, ada_lebih_lama: lebihLama, ada_lebih_baru: lebihBaru, status, hilang });
  });
  await page.route(/\/api\/live-chat\/kirim\/[^/?]+$/, async (route) => {
    const nomor = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop());
    const body = route.request().postDataJSON();
    S.log.push({ jenis: "kirim", nomor });
    const row = S.tambah(nomor, "keluar", body.pesan);
    if (S.penundaanKirim) await new Promise((r) => setTimeout(r, S.penundaanKirim));
    return json(route, { ok: true, id: row.id, status_kirim: "terkirim" });
  });
  // Didaftarkan TERAKHIR supaya dijalankan PERTAMA (Playwright memproses route dari yang terakhir didaftarkan).
  // Koneksi putus disimulasikan di sini (route.fulfill Playwright tidak terpengaruh context.setOffline).
  await page.route(/\/api\/live-chat\//, (route) => (S.offline ? route.abort("internetdisconnected") : route.fallback()));
}

const reqPesan = (S, nomor) => S.log.filter((l) => l.jenis === "pesan" && l.nomor === nomor);
const bubble = (page) => page.locator(".rfc-thread .live-chat-bubble");

async function bukaWidget(page) {
  await page.locator(".rfc-fab").click();
  await expect(page.locator(".rfc-k-item").first()).toBeVisible();
}
async function bukaNomor(page, nama) {
  await page.locator(".rfc-k-item", { hasText: nama }).click();
}
async function kembaliKeDaftar(page) {
  await page.locator('.rfc-icon-btn[aria-label="Kembali"]').click();
  await expect(page.locator(".rfc-k-item").first()).toBeVisible();
}
async function masuk(page, S) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await pasangServer(page, S);
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(800);
}
const suntik = (page, nomor) => page.evaluate((n) => MugenLiveChatWidget.suntikPesanMasuk({ nomor_wa: n, arah: "masuk" }), nomor);

test.describe("Live Chat — cache & pembaruan inkremental", () => {
  test("buka widget tanpa memuat riwayat; buka nomor = 10 pesan terbaru; pindah-kembali dari cache", async ({ page }) => {
    const S = buatServer();
    await masuk(page, S);
    await bukaWidget(page);
    expect(S.log.filter((l) => l.jenis === "pesan")).toHaveLength(0); // 1. daftar saja, tanpa isi pesan

    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(10);                       // 2. hanya 10 pesan terbaru
    await expect(bubble(page).last()).toContainText("A pesan 35");
    await expect(bubble(page).first()).toContainText("A pesan 26");
    expect(reqPesan(S, A)).toHaveLength(1);
    expect(reqPesan(S, A)[0].q.limit).toBe("10");

    await kembaliKeDaftar(page);
    await bukaNomor(page, "Pelanggan B");
    await expect(bubble(page)).toHaveCount(5);
    await kembaliKeDaftar(page);

    await bukaNomor(page, "Pelanggan A");                              // 3. langsung tampil dari cache
    await expect(bubble(page)).toHaveCount(10);
    await expect(page.locator(".rfc-thread .loading-ring, .rfc-thread [class*='loading']")).toHaveCount(0);
    await page.waitForTimeout(500);
    const lagi = reqPesan(S, A);
    expect(lagi.filter((l) => l.q.limit === "10" && !l.q.setelah_id)).toHaveLength(1); // 10 pesan TIDAK dimuat ulang
    expect(lagi.slice(1).every((l) => l.q.setelah_id)).toBe(true);     // hanya sinkron "setelah id terakhir"
  });

  test("pesan baru: hanya bubble baru ditambahkan (bubble lama tetap node yang sama), satu per satu", async ({ page }) => {
    const S = buatServer();
    await masuk(page, S);
    await bukaWidget(page);
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(10);
    await page.evaluate(() => document.querySelectorAll(".rfc-thread .live-chat-bubble").forEach((b) => { b.dataset.lama = "1"; }));
    const sebelum = S.log.length;

    S.tambah(A, "masuk", "A baru 1");                                  // 4. satu pesan baru
    await suntik(page, A);
    await expect(bubble(page)).toHaveCount(11);
    await expect(bubble(page).last()).toContainText("A baru 1");
    await expect(page.locator('.rfc-thread .live-chat-bubble[data-lama="1"]')).toHaveCount(10); // 6. yang lama tidak dibuat ulang

    S.tambah(A, "masuk", "A baru 2");                                  // 5. tiga pesan sekaligus
    S.tambah(A, "masuk", "A baru 3");
    S.tambah(A, "masuk", "A baru 4");
    await suntik(page, A);
    await expect(bubble(page)).toHaveCount(14);
    await expect(page.locator('.rfc-thread .live-chat-bubble[data-lama="1"]')).toHaveCount(10);

    const baru = S.log.slice(sebelum).filter((l) => l.jenis === "pesan");
    expect(baru.length).toBeGreaterThan(0);
    expect(baru.every((l) => l.q.setelah_id && !l.q.limit_awal)).toBe(true);
    expect(baru.some((l) => l.q.limit === "10" && !l.q.setelah_id)).toBe(false); // tidak ada muat ulang 10 pesan
    await expect(bubble(page).locator("xpath=..").locator("text=A baru 1")).toHaveCount(1); // tidak ada duplikat
  });

  test("pesan untuk nomor A saat membuka B: cache A diperbarui, thread B tidak terganggu; buka A -> pesan baru sudah ada", async ({ page }) => {
    const S = buatServer();
    await masuk(page, S);
    await bukaWidget(page);
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(10);
    await kembaliKeDaftar(page);
    await bukaNomor(page, "Pelanggan B");
    await expect(bubble(page)).toHaveCount(5);
    await page.evaluate(() => document.querySelectorAll(".rfc-thread .live-chat-bubble").forEach((b) => { b.dataset.lama = "1"; }));
    const logSebelum = S.log.length;

    S.tambah(A, "masuk", "A baru saat buka B");                        // 7.
    await suntik(page, A);
    await page.waitForTimeout(600);
    await expect(bubble(page)).toHaveCount(5);                         // B tidak berubah
    await expect(page.locator('.rfc-thread .live-chat-bubble[data-lama="1"]')).toHaveCount(5);
    const untukA = S.log.slice(logSebelum).filter((l) => l.jenis === "pesan" && l.nomor === A);
    expect(untukA).toHaveLength(1);
    expect(untukA[0].q.tandai_dibaca).toBe("0");                       // A tidak ikut ditandai dibaca
    expect(S.log.slice(logSebelum).filter((l) => l.jenis === "pesan" && l.nomor === B)).toHaveLength(0);
    expect(S.unread[A]).toBeGreaterThan(0);

    await kembaliKeDaftar(page);                                       // 8.
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(11);
    await expect(bubble(page).last()).toContainText("A baru saat buka B");
  });

  test("scroll ke atas memuat 20 pesan lama bertahap; posisi scroll tidak meloncat; berhenti saat habis", async ({ page }) => {
    const S = buatServer(60, 3);
    await masuk(page, S);
    await bukaWidget(page);
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(10);

    const posisi = () => page.evaluate(() => {
      const t = document.querySelector(".rfc-thread");
      const pertama = [...t.querySelectorAll(".live-chat-bubble")].find((b) => b.textContent.includes("A pesan 51"));
      return { top: pertama ? pertama.getBoundingClientRect().top - t.getBoundingClientRect().top : null, st: t.scrollTop };
    });
    const topAwal = await page.evaluate(() => {                         // posisi bubble teratas SEBELUM 20 pesan lama masuk
      const t = document.querySelector(".rfc-thread");
      t.scrollTop = 0;
      const b = [...t.querySelectorAll(".live-chat-bubble")].find((x) => x.textContent.includes("A pesan 51"));
      return b.getBoundingClientRect().top;
    });
    await expect(bubble(page)).toHaveCount(30);                        // 9. +20
    const q = S.log.filter((l) => l.jenis === "pesan" && l.q.sebelum_id);
    expect(q).toHaveLength(1);
    expect(q[0].q.limit).toBe("20");
    expect(q[0].q.tandai_dibaca).toBe("0");
    const p1 = await posisi();                                          // 10. bubble teratas semula tidak meloncat
    expect(p1.top).not.toBeNull();
    const topSesudah = await page.evaluate(() => [...document.querySelectorAll(".rfc-thread .live-chat-bubble")]
      .find((x) => x.textContent.includes("A pesan 51")).getBoundingClientRect().top);
    expect(Math.abs(topSesudah - topAwal)).toBeLessThan(4);             // tidak meloncat walau 20 bubble ditambahkan di atas

    await page.evaluate(() => { document.querySelector(".rfc-thread").scrollTop = 0; });
    await expect(bubble(page)).toHaveCount(50);
    await page.evaluate(() => { document.querySelector(".rfc-thread").scrollTop = 0; });
    await expect(bubble(page)).toHaveCount(60);                        // riwayat habis
    await page.evaluate(() => { document.querySelector(".rfc-thread").scrollTop = 0; });
    await page.waitForTimeout(500);
    expect(S.log.filter((l) => l.jenis === "pesan" && l.q.sebelum_id)).toHaveLength(3);
    await expect(page.locator(".rfc-thread .live-chat-bubble", { hasText: "A pesan 1" }).first()).toBeAttached();
    // tidak ada pesan ganda / salah urut
    const teks = await page.locator(".rfc-thread .live-chat-bubble-teks").allTextContents();
    expect(teks).toEqual(Array.from({ length: 60 }, (_, i) => `A pesan ${i + 1}`));
  });

  test("pesan keluar: satu bubble saja (tanpa duplikat) walau push tiba sebelum respons kirim", async ({ page }) => {
    const S = buatServer();
    S.penundaanKirim = 700;
    await masuk(page, S);
    await bukaWidget(page);
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(10);

    await page.locator(".rfc-input-bar textarea").fill("Halo dari admin");
    await page.locator(".rfc-send-btn").click();
    await expect(bubble(page)).toHaveCount(11);                        // bubble optimistis langsung muncul
    await page.waitForTimeout(250);
    await suntik(page, A);                                              // push (event Baileys) tiba SEBELUM respons kirim
    await page.waitForTimeout(1200);
    await expect(bubble(page)).toHaveCount(11);                        // 11. tidak ada bubble dobel
    await expect(page.locator(".rfc-thread .live-chat-bubble-teks", { hasText: "Halo dari admin" })).toHaveCount(1);
    await expect(page.locator(".rfc-thread .live-chat-bubble--keluar").last()).toHaveAttribute("data-pesan-id", /\d+/);
    await suntik(page, A);
    await page.waitForTimeout(600);
    await expect(page.locator(".rfc-thread .live-chat-bubble-teks", { hasText: "Halo dari admin" })).toHaveCount(1);
  });

  test("cache bertahan setelah reload; hanya sinkron 'setelah id' saat dibuka lagi; pesan baru saat tertutup ikut muncul", async ({ page }) => {
    const S = buatServer();
    await masuk(page, S);
    await bukaWidget(page);
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(10);
    await page.waitForTimeout(400);                                    // beri waktu tulis ke IndexedDB

    S.tambah(A, "masuk", "A masuk saat widget tertutup");               // pesan masuk selagi halaman akan dimuat ulang
    S.log.length = 0;
    await page.reload({ waitUntil: "networkidle" });                   // 12. tutup/buka + reload
    await page.waitForTimeout(1000);
    await bukaWidget(page);
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(11);                        // 10 dari cache + 1 baru
    await expect(bubble(page).last()).toContainText("A masuk saat widget tertutup");
    const r = reqPesan(S, A);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((l) => l.q.setelah_id)).toBe(true);                 // TIDAK memuat ulang 10 pesan lama
  });

  test("logout menghapus cache; cache terisolasi per user/tenant", async ({ page }) => {
    const S = buatServer();
    await masuk(page, S);
    await bukaWidget(page);
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(10);
    await page.waitForTimeout(400);

    const dibaca = (user) => page.evaluate(async (u) => {
      const asli = MugenState.getUser;
      if (u) MugenState.getUser = () => u;
      try { return await MugenLiveChatCache.ambil("628111000001"); } finally { MugenState.getUser = asli; }
    }, user);
    expect((await dibaca(null)).pesan.length).toBe(10);
    expect(await dibaca({ id: 987654, tenant_id: 777 })).toBeNull();   // 15. akun/tenant lain tidak melihat cache ini
    const sama = await page.evaluate(() => MugenState.getUser());
    expect(await dibaca({ id: sama.id, tenant_id: (sama.tenant_id || 0) + 1 })).toBeNull();

    const jumlahStore = () => page.evaluate(() => new Promise((resolve) => {
      const req = indexedDB.open("mugen-livechat");
      req.onsuccess = () => {
        const tx = req.result.transaction("thread", "readonly");
        const c = tx.objectStore("thread").count();
        c.onsuccess = () => resolve(c.result);
      };
      req.onerror = () => resolve(-1);
    }));
    expect(await jumlahStore()).toBeGreaterThan(0);
    await page.evaluate(() => MugenState.clearSession());               // logout / sesi berakhir
    await page.waitForTimeout(500);
    expect(await jumlahStore()).toBe(0);
  });

  test("pesan yang dihapus server hilang dari cache; status centang disegarkan saat dibuka ulang", async ({ page }) => {
    const S = buatServer(12, 3);
    const keluar = S.tambah(A, "keluar", "Balasan admin", { status_kirim: "terkirim" });
    await masuk(page, S);
    await bukaWidget(page);
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(10);
    await expect(page.locator(`.rfc-thread [data-pesan-id="${keluar.id}"] .live-chat-status`)).toHaveAttribute("data-status", "terkirim");
    await kembaliKeDaftar(page);

    keluar.status_kirim = "dibaca";                                     // ack WhatsApp tiba saat thread tidak dibuka
    const hapus = S.pesan[A].find((p) => p.isi_teks === "A pesan 5");     // retensi/penghapusan di server
    S.pesan[A] = S.pesan[A].filter((p) => p !== hapus);
    const idLama = S.pesan[A][S.pesan[A].length - 3];
    S.pesan[A] = S.pesan[A].filter((p) => p !== idLama);                 // satu pesan yang tampil juga dihapus server
    await bukaNomor(page, "Pelanggan A");
    await expect(page.locator(`.rfc-thread [data-pesan-id="${keluar.id}"] .live-chat-status`)).toHaveAttribute("data-status", "dibaca");
    await expect(page.locator(`.rfc-thread [data-pesan-id="${idLama.id}"]`)).toHaveCount(0);
    await expect(bubble(page)).toHaveCount(8);                          // 10 dimuat - 2 yang dihapus server
  });

  test("batas retensi cache mengikuti server: sebelum tgl 11 = awal bulan lalu, sesudahnya = awal bulan ini", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, "e2eowner", "e2eowner12345");
    const hasil = await page.evaluate(() => [
      "2026-12-05T10:00:00+07:00", "2026-12-10T23:59:00+07:00", "2026-12-11T00:30:00+07:00",
      "2027-01-03T08:00:00+07:00", "2027-01-20T08:00:00+07:00",
    ].map((t) => MugenLiveChatCache.batasRetensi(new Date(t))));
    expect(hasil).toEqual(["2026-11-01", "2026-11-01", "2026-12-01", "2026-12-01", "2027-01-01"]);
  });

  test("reconnect (online): pesan yang terlewat diambil inkremental, tanpa memuat ulang riwayat", async ({ page }) => {
    const S = buatServer();
    await masuk(page, S);
    await bukaWidget(page);
    await bukaNomor(page, "Pelanggan A");
    await expect(bubble(page)).toHaveCount(10);

    S.offline = true;
    S.tambah(A, "masuk", "A terlewat 1");
    S.tambah(A, "masuk", "A terlewat 2");
    await suntik(page, A);                                              // push saat offline -> gagal diam-diam
    await page.waitForTimeout(400);
    await expect(bubble(page)).toHaveCount(10);
    S.log.length = 0;
    S.offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));   // 13. tersambung lagi -> event "online"
    await expect(bubble(page)).toHaveCount(12);
    await expect(bubble(page).last()).toContainText("A terlewat 2");
    const r = reqPesan(S, A);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((l) => l.q.setelah_id)).toBe(true);
  });

  test("daftar percakapan: 10 dulu, 'Muat lebih' menambah; percakapan dengan pesan baru naik ke paling atas", async ({ page }) => {
    const S = buatServer(3, 2, 12);                                     // 14 kontak
    await masuk(page, S);
    await bukaWidget(page);
    await expect(page.locator(".rfc-k-item")).toHaveCount(10);
    const lebih = page.locator(".rfc-k-lebih");
    await expect(lebih).toContainText("4 percakapan lagi");
    await lebih.click();
    await expect(page.locator(".rfc-k-item")).toHaveCount(14);
    await expect(lebih).toHaveCount(0);

    S.tambah(A, "masuk", "A naik ke atas");
    await suntik(page, A);
    await expect(page.locator(".rfc-k-item").first()).toContainText("Pelanggan A");
    await expect(page.locator(".rfc-k-item").first().locator(".rfc-k-badge")).toHaveText("1");
  });
});
