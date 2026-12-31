// e2e/sse-pwa.spec.js — SSE untuk PWA di layar depan (Android/iOS; PERMINTAAN Owner), melengkapi Web Push saat aplikasi terbuka:
//  * hanya PWA (display-mode standalone / navigator.standalone) yang membuka sambungan ?klien=pwa; browser biasa tidak
//  * sambungan hanya saat aplikasi TERLIHAT; ditolak server (403) = berhenti mencoba, tidak mengulang
//  * kabar yang tiba lewat Web Push (service worker) DAN SSE dengan event_id yang sama diproses SEKALI
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const CORS = { "access-control-allow-origin": "*" };
const STREAM = /\/api\/desktop\/stream(\?.*)?$/;

function ssePush(event) {
  return ": terhubung\n\nevent: push\ndata: " + JSON.stringify(event) + "\n\n";
}

async function jadikanPwa(page, { terlihat = true } = {}) {
  await page.addInitScript((terlihatAwal) => {
    Object.defineProperty(navigator, "standalone", { get: () => true });
    let status = terlihatAwal ? "visible" : "hidden";
    Object.defineProperty(document, "visibilityState", { get: () => status });
    Object.defineProperty(document, "hidden", { get: () => status === "hidden" });
    window.__ubahVisibilitas = (baru) => { status = baru; document.dispatchEvent(new Event("visibilitychange")); };
  }, terlihat);
}

async function hitungSuntik(page) {
  await page.evaluate(() => {
    window.__suntik = [];
    const asli = MugenLiveChatWidget.suntikPesanMasuk;
    MugenLiveChatWidget.suntikPesanMasuk = (d) => { window.__suntik.push(d && d.nomor_wa); return asli(d); };
  });
}

test.describe("SSE untuk PWA", () => {
  test("PWA membuka sambungan ?klien=pwa; browser biasa tidak membuka sambungan sama sekali", async ({ page, browser }) => {
    await jadikanPwa(page);
    const diminta = [];
    await page.route(STREAM, (r) => { diminta.push(r.request().url()); r.fulfill({ status: 200, contentType: "text/event-stream", headers: CORS, body: ": terhubung\n\n" }); });
    await login(page, "e2eowner", "e2eowner12345");
    await expect.poll(() => diminta.length, { timeout: 15000 }).toBeGreaterThan(0);
    expect(diminta[0]).toContain("klien=pwa");

    const ctx = await browser.newContext();
    const biasa = await ctx.newPage();
    const dimintaBiasa = [];
    await biasa.route(STREAM, (r) => { dimintaBiasa.push(r.request().url()); r.fulfill({ status: 200, contentType: "text/event-stream", headers: CORS, body: ": terhubung\n\n" }); });
    await login(biasa, "e2eowner", "e2eowner12345");
    await biasa.waitForTimeout(4000);
    expect(dimintaBiasa).toHaveLength(0);
    await ctx.close();
  });

  test("sambungan hanya saat aplikasi terlihat: tersembunyi -> tidak menyambung; terlihat -> langsung menyambung", async ({ page }) => {
    await jadikanPwa(page, { terlihat: false });
    let diminta = 0;
    await page.route(STREAM, (r) => { diminta += 1; r.fulfill({ status: 200, contentType: "text/event-stream", headers: CORS, body: ": terhubung\n\n" }); });
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(3500);
    expect(diminta).toBe(0);                                              // tersembunyi: tidak ada sambungan
    await page.evaluate(() => window.__ubahVisibilitas("visible"));
    await expect.poll(() => diminta, { timeout: 8000 }).toBeGreaterThan(0);
  });

  test("403 dari server (bukan Owner/Admin atau fitur dimatikan) -> berhenti mencoba, tidak mengulang", async ({ page }) => {
    await jadikanPwa(page);
    let diminta = 0;
    await page.route(STREAM, (r) => { diminta += 1; r.fulfill({ status: 403, contentType: "application/json", headers: CORS, body: JSON.stringify({ detail: "Sambungan realtime PWA sedang dinonaktifkan." }) }); });
    await login(page, "e2eowner", "e2eowner12345");
    await expect.poll(() => diminta, { timeout: 15000 }).toBe(1);
    await page.waitForTimeout(13000);                                      // > satu siklus pengecekan (10 dtk) + jeda
    expect(diminta).toBe(1);
  });

  test("kabar yang sama dari Web Push dan SSE (event_id sama) diproses sekali; id berbeda diproses dua kali", async ({ page }) => {
    await jadikanPwa(page);
    await page.route(STREAM, (r) => r.fulfill({ status: 200, contentType: "text/event-stream", headers: CORS, body: ": terhubung\n\n" }));
    await login(page, "e2eowner", "e2eowner12345");
    await hitungSuntik(page);
    const kirim = (id) => page.evaluate((eventId) => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
      data: { type: "push-notifikasi", jenis: "live_chat_masuk", url: "/app/", event_id: eventId,
              data: { nomor_wa: "628100000001", arah: "masuk", jenis: "teks", isi_teks: "halo" } },
    })), id);
    await kirim("evt-1");
    await kirim("evt-1");                                                  // jalur kedua, kejadian yang sama
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__suntik)).toEqual(["628100000001"]);
    await kirim("evt-2");
    await kirim(null);                                                     // tanpa event_id (push lama) tetap diproses
    await kirim(null);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__suntik)).toHaveLength(4);
  });

  test("kabar pesan masuk lewat SSE diteruskan ke widget Live Chat", async ({ page }) => {
    await jadikanPwa(page);
    let n = 0;
    await page.route(STREAM, (r) => {
      n += 1;
      if (n > 1) return r.fulfill({ status: 200, contentType: "text/event-stream", headers: CORS, body: ": terhubung\n\n" });
      return r.fulfill({
        status: 200, contentType: "text/event-stream", headers: CORS,
        body: ssePush({ type: "push-notifikasi", title: "Budi", body: "", url: "/app/", jenis: "live_chat_masuk", event_id: "sse-1",
                        data: { nomor_wa: "628100000002", arah: "masuk", jenis: "teks", isi_teks: "halo" } }),
      });
    });
    await page.addInitScript(() => {
      window.__suntik = [];
      window.addEventListener("load", () => {
        const w = window.MugenLiveChatWidget; if (!w) return;
        const asli = w.suntikPesanMasuk;
        w.suntikPesanMasuk = (d) => { window.__suntik.push(d && d.nomor_wa); return asli(d); };
      });
    });
    await login(page, "e2eowner", "e2eowner12345");
    await expect.poll(() => page.evaluate(() => window.__suntik.length), { timeout: 15000 }).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__suntik[0])).toBe("628100000002");
  });
});
