// e2e/whatsapp-hubungkan-polling.spec.js — tab "Hubungkan Live Chat" (menu WhatsApp) tidak boleh memanggil
// /api/live-chat/baileys/status terus-menerus: SEBELUMNYA polling 3 detik tanpa batas selama tab terbuka
// (±28.800 panggilan/hari -> database Neon tidak pernah tidur). SEKARANG polling hanya saat "menunggu_scan",
// berhenti saat tersambung/terputus, ada batas 5 menit, dan berhenti begitu tab ditinggalkan.
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

async function mulai(page, status) {
  const state = { status, n: 0 };
  await page.route("**/api/live-chat/baileys/status", (r) => {
    state.n++;
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: state.status, nomor_tersambung: "6281234" }) });
  });
  await page.route("**/api/live-chat/baileys/qr.png", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  await page.route("**/api/live-chat/kontak", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.route("**/api/booking/belum-dikonfirmasi", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"jumlah":0}' }));
  await page.clock.install();
  await login(page, "e2eowner", "e2eowner12345");
  await expect(page.getByText("Dashboard Owner").first()).toBeVisible({ timeout: 20000 });   // login benar-benar selesai
  // Menu WhatsApp dibuka lewat sidebar (hash langsung dialihkan router sebelum gerbang akses selesai dimuat).
  await page.getByText("WhatsApp", { exact: true }).first().click();
  await page.getByText("Hubungkan Live Chat", { exact: true }).first().click({ timeout: 15000 });
  await expect(page.getByText("Hubungkan WhatsApp", { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(300);
  return state;
}
// Jam dimajukan per 3 detik dengan jeda nyata pendek: respons (mock) perlu sempat selesai antar tick seperti di dunia nyata.
const detik = async (page, n) => { for (let i = 0; i < Math.ceil(n / 3); i++) { await page.clock.runFor(3000); await page.waitForTimeout(40); } };

test.describe("WhatsApp — Hubungkan Live Chat: polling status", () => {
  test("tersambung: status dimuat SEKALI dan tidak dipolling lagi walau tab dibiarkan terbuka", async ({ page }) => {
    const st = await mulai(page, "tersambung");
    const awal = st.n;
    expect(awal).toBeGreaterThanOrEqual(1);
    await detik(page, 120);
    expect(st.n).toBe(awal);
  });

  test("belum terhubung / terputus: tidak dipolling", async ({ page }) => {
    const st = await mulai(page, "terputus");
    const awal = st.n;
    await detik(page, 120);
    expect(st.n).toBe(awal);
  });

  test("menunggu_scan: dipolling tiap 3 detik (QR disegarkan)", async ({ page }) => {
    const st = await mulai(page, "menunggu_scan");
    const awal = st.n;
    await detik(page, 15);
    await expect.poll(() => st.n - awal).toBeGreaterThanOrEqual(4);
  });

  test("menunggu_scan lalu tersambung: polling berhenti sendiri", async ({ page }) => {
    const st = await mulai(page, "menunggu_scan");
    await detik(page, 6);
    st.status = "tersambung";
    await detik(page, 6);                    // satu tick membaca status baru, lalu berhenti
    const setelah = st.n;
    await detik(page, 60);
    expect(st.n).toBe(setelah);
  });

  test("menunggu_scan dibiarkan >5 menit: polling berhenti + tombol 'Perbarui status'; tombol memulai lagi", async ({ page }) => {
    const st = await mulai(page, "menunggu_scan");
    await detik(page, 5 * 60 + 10);
    const berhenti = st.n;
    await expect(page.getByRole("button", { name: "Perbarui status" })).toBeVisible();
    await detik(page, 120);
    expect(st.n).toBe(berhenti);             // tidak ada panggilan lagi setelah batas
    await page.getByRole("button", { name: "Perbarui status" }).click();
    await expect.poll(() => st.n).toBeGreaterThan(berhenti);
    const lagi = st.n;
    await detik(page, 9);
    await expect.poll(() => st.n - lagi).toBeGreaterThanOrEqual(2);   // polling jalan lagi karena masih menunggu scan
  });

  test("meninggalkan tab/halaman: polling berhenti", async ({ page }) => {
    const st = await mulai(page, "menunggu_scan");
    await detik(page, 6);
    await page.getByText("Dashboard", { exact: true }).first().click();
    await detik(page, 6);                    // beri satu tick untuk mendeteksi kartu sudah hilang
    const setelah = st.n;
    await detik(page, 60);
    expect(st.n).toBe(setelah);
  });
});
