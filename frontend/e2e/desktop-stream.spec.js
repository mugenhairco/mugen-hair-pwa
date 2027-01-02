// e2e/desktop-stream.spec.js — Kabar real-time lewat SSE KHUSUS aplikasi
// desktop (Electron, js/desktop_stream.js). Electron tidak punya Web Push,
// jadi aplikasi membuka satu sambungan GET /api/desktop/stream; kabar yang
// tiba diteruskan ke handler push yang sama dengan browser. Browser biasa
// TIDAK membuka sambungan itu sama sekali.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const UA_ELECTRON =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Rivoir/1.0.0 Chrome/130.0.0.0 Electron/45.0.0 Safari/537.36";

const CORS = { "access-control-allow-origin": "*" };

function ssePush(event) {
  return ": terhubung\n\nevent: push\ndata: " + JSON.stringify(event) + "\n\n";
}

async function pasangStubNotification(page) {
  await page.addInitScript(() => {
    window.__notif = [];
    function N(judul, opsi) { window.__notif.push([judul, opsi && opsi.body]); this.close = () => {}; }
    N.permission = "granted";
    N.requestPermission = async () => "granted";
    window.Notification = N;
  });
}

test.describe("Aplikasi desktop (Electron) — SSE", () => {
  test.use({ userAgent: UA_ELECTRON });

  test("Membuka sambungan SSE dan kabar booking baru memicu pengecekan badge", async ({ page }) => {
    let jumlah = 1;
    let jumlahCekBooking = 0;
    await page.route("**/api/booking/belum-dikonfirmasi", (r) => {
      jumlahCekBooking += 1;
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ jumlah }) });
    });
    let streamDiminta = 0;
    await page.route("**/api/desktop/stream", (r) => {
      streamDiminta += 1;
      if (streamDiminta === 1) {
        // sambungan pertama: tahan sebentar lalu kabari "booking baru"
        setTimeout(() => {
          jumlah = 2;
          r.fulfill({
            status: 200, contentType: "text/event-stream", headers: CORS,
            body: ssePush({ type: "push-notifikasi", title: "Booking Baru", body: "x", url: "/app/#/booking", jenis: "booking_baru" }),
          });
        }, 2500);
      } else {
        r.fulfill({ status: 200, contentType: "text/event-stream", headers: CORS, body: ": terhubung\n\n" });
      }
    });
    await login(page, "e2eowner", "e2eowner12345");
    await expect.poll(() => streamDiminta, { timeout: 15000 }).toBeGreaterThan(0);
    const sebelum = jumlahCekBooking;
    // kabar tiba -> handler push booking_baru memanggil MugenBookingNotif.refreshNow()
    await expect.poll(() => jumlahCekBooking, { timeout: 15000 }).toBeGreaterThan(sebelum);
  });

  test("Pesan Live Chat masuk lewat SSE memunculkan pemberitahuan sistem", async ({ page }) => {
    await pasangStubNotification(page);
    await page.route("**/api/booking/belum-dikonfirmasi", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ jumlah: 0 }) }));
    await page.route("**/api/desktop/stream", (r) =>
      r.fulfill({
        status: 200, contentType: "text/event-stream", headers: CORS,
        body: ssePush({
          type: "push-notifikasi", title: "Budi: Halo kak", body: "", url: "/app/", jenis: "live_chat_masuk",
          data: { nomor_wa: "081234567890", arah: "masuk", jenis: "teks", isi_teks: "Halo kak" },
        }),
      }));
    await login(page, "e2eowner", "e2eowner12345");
    await expect.poll(() => page.evaluate(() => window.__notif.length), { timeout: 15000 }).toBeGreaterThan(0);
    const [judul] = await page.evaluate(() => window.__notif[0]);
    expect(judul).toBe("Budi: Halo kak");
  });

  test("Ringkasan jendela malam ('N pesan baru semalam') lewat SSE memunculkan pemberitahuan sistem", async ({ page }) => {
    await pasangStubNotification(page);
    await page.route("**/api/booking/belum-dikonfirmasi", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ jumlah: 0 }) }));
    await page.route("**/api/desktop/stream", (r) =>
      r.fulfill({
        status: 200, contentType: "text/event-stream", headers: CORS,
        body: ssePush({
          type: "push-notifikasi", title: "Live Chat", body: "12 pesan baru semalam", url: "/app/#/live-chat",
          jenis: "live_chat_masuk", data: { arah: "ringkasan", jumlah: 12 },
        }),
      }));
    await login(page, "e2eowner", "e2eowner12345");
    await expect.poll(() => page.evaluate(() => window.__notif.length), { timeout: 15000 }).toBeGreaterThan(0);
    const [judul, isi] = await page.evaluate(() => window.__notif[0]);
    expect(judul).toBe("Live Chat");
    expect(isi).toBe("12 pesan baru semalam");
  });

  test("Pesan keluar (balasan dari HP toko) tidak memunculkan pemberitahuan sistem", async ({ page }) => {
    await pasangStubNotification(page);
    await page.route("**/api/booking/belum-dikonfirmasi", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ jumlah: 0 }) }));
    let diminta = 0;
    await page.route("**/api/desktop/stream", (r) => {
      diminta += 1;
      r.fulfill({
        status: 200, contentType: "text/event-stream", headers: CORS,
        body: ssePush({
          type: "push-notifikasi", title: "Live Chat", body: "Pesan terkirim", url: "/app/", jenis: "live_chat_masuk",
          notifikasi_sistem: false, data: { nomor_wa: "081234567890", arah: "keluar", jenis: "teks", isi_teks: "ok" },
        }),
      });
    });
    await login(page, "e2eowner", "e2eowner12345");
    await expect.poll(() => diminta, { timeout: 15000 }).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__notif.length)).toBe(0);
  });

  // BUGFIX (temuan hemat jam Neon): sesi ditolak server (401, mis. akun login di perangkat lain) dulu diulang tiap ~70 dtk
  // tanpa henti, dan tiap percobaan membangunkan database. Sekarang berhenti sampai token berganti (login ulang).
  test("401 dari server -> berhenti mencoba dengan token yang sama; token baru (login ulang) -> menyambung lagi", async ({ page }) => {
    test.setTimeout(150000);
    await page.route("**/api/booking/belum-dikonfirmasi", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ jumlah: 0 }) }));
    let diminta = 0;
    let tokenTerakhir = null;
    await page.route("**/api/desktop/stream", (r) => {
      diminta += 1;
      tokenTerakhir = r.request().headers()["authorization"];
      if (diminta === 1) {
        r.fulfill({ status: 401, contentType: "application/json", headers: CORS, body: JSON.stringify({ detail: "Sesi ini sudah tidak berlaku." }) });
      } else {
        r.fulfill({ status: 200, contentType: "text/event-stream", headers: CORS, body: ": terhubung\n\n" });
      }
    });
    await login(page, "e2eowner", "e2eowner12345");
    await expect.poll(() => diminta, { timeout: 15000 }).toBe(1);
    // lebih lama dari jeda lama (60 dtk) + satu siklus cek (10 dtk): TIDAK boleh ada percobaan ulang
    await page.waitForTimeout(75000);
    expect(diminta).toBe(1);
    // login ulang (token baru) -> menyambung lagi
    const tokenBaru = await page.evaluate(async () => {
      const r = await fetch(MugenApi.baseUrl + "/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "e2eowner", password: "e2eowner12345" }),
      });
      const j = await r.json();
      localStorage.setItem("mugen_token", j.token);
      return j.token;
    });
    await expect.poll(() => diminta, { timeout: 15000 }).toBe(2);
    expect(tokenTerakhir).toBe("Bearer " + tokenBaru);
    await page.waitForTimeout(800);
  });
});

test.describe("Browser biasa — tanpa sambungan SSE", () => {
  test("Tidak pernah meminta /api/desktop/stream", async ({ page }) => {
    let diminta = 0;
    await page.route("**/api/desktop/stream", (r) => { diminta += 1; r.abort(); });
    await login(page, "e2eowner", "e2eowner12345");
    await page.waitForTimeout(14000); // lebih dari satu siklus cek (10 dtk) milik aplikasi desktop
    expect(diminta).toBe(0);
  });
});
