// e2e/live-chat-file.spec.js — Live Chat widget: kirim/terima FOTO, PDF, EXCEL (PERMINTAAN Owner).
//  * foto diklik -> tampil di TENGAH layar dengan latar diredupkan (Esc / klik luar menutup)
//  * PDF/Excel diklik -> dibuka dengan aplikasi bawaan perangkat (unduh di browser, aplikasi desktop lewat IPC)
//  * kirim: tombol lampiran, foto diperkecil di browser, batas PDF/Excel 5 MB, kuota bulanan 20 MB
//  * melebihi kuota: kirim ditolak dengan kotak pesan; bubble keterangan dari Rivoir tampil di percakapan
// API Live Chat di-mock (tanpa WhatsApp sungguhan).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

const NOMOR = "628111222333";
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PDF_ISI = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(3000, 0x78)]);
const lokal = (th, bl, tg, j, m) => { const p = (n) => String(n).padStart(2, "0"); return `${th}-${p(bl)}-${p(tg)}T${p(j)}:${p(m)}:00`; };

async function siapkan(page, pesan, { kuota = { terpakai: 0, batas: 20 * 1024 * 1024, sisa: 20 * 1024 * 1024 } } = {}) {
  await page.route("**/api/live-chat/kontak", (r) => r.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify([{ nomor_wa: NOMOR, nama_kontak: "Budi", preview: "halo", waktu_terakhir: lokal(2020, 3, 5, 9, 7), belum_dibuka: 0, penting: false }]),
  }));
  await page.route(new RegExp(`/api/live-chat/pesan/${NOMOR}(\\?.*)?$`), (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(pesan) }));
  await page.route("**/api/live-chat/media/kuota", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(kuota) }));
  await page.route("**/api/live-chat/gambar/*/thumbnail", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 }));
  await page.route(/\/api\/live-chat\/gambar\/\d+$/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 }));
  await page.route(/\/api\/live-chat\/file\/\d+$/, (r) => r.fulfill({ status: 200, contentType: "application/pdf", body: PDF_ISI }));
  await login(page, "e2eowner", "e2eowner12345");
  await page.waitForTimeout(800);
  await page.locator(".rfc-fab").click();
  await page.locator(".rfc-k-item").first().click();
  await expect(page.locator(".rfc-thread .live-chat-bubble, .rfc-thread .live-chat-sistem").first()).toBeVisible();
}

const THREAD = [
  { id: 1, arah: "masuk", jenis: "gambar", waktu: lokal(2020, 3, 5, 9, 1), gambar_dihapus_otomatis: 0 },
  { id: 2, arah: "masuk", jenis: "dokumen", waktu: lokal(2020, 3, 5, 9, 2), file_nama_asli: "Faktur Maret.pdf", file_ukuran: 12 * 1024, gambar_dihapus_otomatis: 0 },
  { id: 3, arah: "keluar", jenis: "dokumen", waktu: lokal(2020, 3, 5, 9, 3), file_nama_asli: "Laporan.xlsx", file_ukuran: 2 * 1024 * 1024, status_kirim: "dibaca", gambar_dihapus_otomatis: 0 },
  { id: 4, arah: "masuk", jenis: "dokumen", waktu: lokal(2020, 3, 5, 9, 4), file_nama_asli: "lama.pdf", file_ukuran: 500, gambar_dihapus_otomatis: 1 },
  { id: 5, arah: "masuk", jenis: "sistem", waktu: lokal(2020, 3, 5, 9, 5), isi_teks: "Batas penggunaan layanan melebihi batas. File dari pelanggan tidak dapat diterima, hubungi customer service." },
];

test.describe("Live Chat — tampilan file di percakapan", () => {
  test("dokumen, file terhapus otomatis, dan bubble keterangan sistem tampil benar", async ({ page }) => {
    await siapkan(page, THREAD);
    await expect(page.locator(".live-chat-dokumen").nth(0)).toContainText("Faktur Maret.pdf");
    await expect(page.locator(".live-chat-dokumen").nth(0)).toContainText("PDF · 12 KB");
    await expect(page.locator(".live-chat-dokumen").nth(1)).toContainText("Laporan.xlsx");
    await expect(page.locator(".live-chat-dokumen").nth(1)).toContainText("Excel · 2,0 MB");
    await expect(page.locator(".live-chat-bubble-img-dihapus")).toContainText("File sudah dihapus otomatis");
    const sistem = page.locator(".live-chat-sistem");
    await expect(sistem).toContainText("Batas penggunaan layanan melebihi batas");
    await expect(sistem).toContainText("hubungi customer service");
    await expect(page.locator(".rfc-lampiran-btn")).toBeVisible();
    // dokumen keluar punya ikon status (centang 2 biru karena 'dibaca'); keterangan sistem tidak
    await expect(page.locator(".live-chat-bubble--keluar .live-chat-status--dibaca")).toHaveCount(1);
    await expect(sistem.locator(".live-chat-status")).toHaveCount(0);
  });

  test("foto diklik -> tampil di tengah dengan latar redup; Esc dan klik luar menutup", async ({ page }) => {
    await siapkan(page, THREAD);
    await page.locator(".live-chat-bubble-img-thumb.dapat-diklik").first().click();
    const overlay = page.locator(".rfc-lightbox");
    await expect(overlay).toBeVisible();
    await expect(overlay.locator("img.rfc-lightbox-img")).toBeVisible();
    const lat = await overlay.evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, pos: getComputedStyle(e).position, ...e.getBoundingClientRect().toJSON(), vw: innerWidth, vh: innerHeight }));
    expect(lat.pos).toBe("fixed");
    expect(lat.width).toBe(lat.vw); expect(lat.height).toBe(lat.vh);       // menutupi seluruh aplikasi
    expect(lat.bg).toMatch(/rgba\(.*0\.\d+\)/);                              // latar diredupkan (transparan sebagian)
    const img = await overlay.locator("img").boundingBox();
    expect(Math.abs(img.x + img.width / 2 - lat.vw / 2)).toBeLessThan(2);   // di tengah horizontal
    expect(Math.abs(img.y + img.height / 2 - lat.vh / 2)).toBeLessThan(2);  // di tengah vertikal
    await page.keyboard.press("Escape");
    await expect(overlay).toHaveCount(0);
    await page.locator(".live-chat-bubble-img-thumb.dapat-diklik").first().click();
    await expect(overlay).toBeVisible();
    await overlay.click({ position: { x: 4, y: 4 } });                        // klik di luar foto
    await expect(overlay).toHaveCount(0);
  });

  test("dokumen diklik di browser/HP -> diunduh dengan nama aslinya (dibuka aplikasi bawaan perangkat)", async ({ page }) => {
    await siapkan(page, THREAD);
    const [unduhan] = await Promise.all([page.waitForEvent("download"), page.locator(".live-chat-dokumen").first().click()]);
    expect(unduhan.suggestedFilename()).toBe("Faktur Maret.pdf");
  });

  test("dokumen diklik di aplikasi desktop -> diserahkan ke aplikasi bawaan lewat IPC (tanpa unduhan)", async ({ page }) => {
    await page.addInitScript(() => {
      window.rivoirDesktop = { bukaFile: (nama, buf) => { window.__dibuka = { nama, ukuran: buf.byteLength }; return Promise.resolve({ ok: true }); } };
    });
    await siapkan(page, THREAD);
    let adaUnduhan = false;
    page.on("download", () => { adaUnduhan = true; });
    await page.locator(".live-chat-dokumen").first().click();
    await expect.poll(() => page.evaluate(() => window.__dibuka)).toEqual({ nama: "Faktur Maret.pdf", ukuran: PDF_ISI.length });
    expect(adaUnduhan).toBe(false);
  });
});

test.describe("Live Chat — kirim file", () => {
  const kuotaBesar = { terpakai: 0, batas: 20 * 1024 * 1024, sisa: 20 * 1024 * 1024 };
  const mulai = (page) => siapkan(page, [{ id: 1, arah: "masuk", jenis: "teks", isi_teks: "halo", waktu: lokal(2020, 3, 5, 9, 7) }]);
  const pilih = (page, berkas) => page.locator(".rfc-input-bar input[type=file]").setInputFiles(berkas);

  test("PDF: bubble langsung muncul (jam) lalu centang; dikirim sebagai multipart ke endpoint kirim-file", async ({ page }) => {
    await mulai(page);
    let lepas; const tahan = new Promise((res) => { lepas = res; });
    let diterima = null;
    await page.route(`**/api/live-chat/kirim-file/${NOMOR}`, async (r) => {
      diterima = { tipe: r.request().headers()["content-type"], ukuran: r.request().postDataBuffer().length };
      await tahan;
      await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, id: 55, jenis: "dokumen", status_kirim: "terkirim" }) });
    });
    await pilih(page, { name: "Penawaran.pdf", mimeType: "application/pdf", buffer: PDF_ISI });
    const baru = page.locator(".rfc-thread .live-chat-bubble--keluar").last();
    await expect(baru.locator(".live-chat-dokumen")).toContainText("Penawaran.pdf");
    await expect(baru.locator(".live-chat-status--menunggu")).toHaveCount(1);
    lepas();
    await expect(baru.locator(".live-chat-status--terkirim")).toHaveCount(1);
    await expect(baru).toHaveAttribute("data-pesan-id", "55");
    expect(diterima.tipe).toContain("multipart/form-data");
    expect(diterima.ukuran).toBeGreaterThan(PDF_ISI.length);
  });

  test("foto diperkecil di browser sebelum dikirim (JPEG, jauh lebih kecil dari aslinya)", async ({ page }) => {
    await mulai(page);
    const asli = await page.evaluate(async () => { // PNG besar berderau (sulit dikompres)
      const c = document.createElement("canvas"); c.width = 3200; c.height = 2400;
      const x = c.getContext("2d"); const d = x.createImageData(c.width, c.height);
      for (let i = 0; i < d.data.length; i += 4) { d.data[i] = (i * 7) % 256; d.data[i + 1] = (i * 13) % 251; d.data[i + 2] = (i * 29) % 241; d.data[i + 3] = 255; }
      x.putImageData(d, 0, 0);
      const b = await new Promise((r) => c.toBlob(r, "image/png"));
      return Array.from(new Uint8Array(await b.arrayBuffer()));
    });
    const bufAsli = Buffer.from(asli);
    let isiKirim = null;
    await page.route(`**/api/live-chat/kirim-file/${NOMOR}`, async (r) => {
      isiKirim = r.request().postDataBuffer();
      await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, id: 56, jenis: "gambar", status_kirim: "terkirim" }) });
    });
    await pilih(page, { name: "foto-besar.png", mimeType: "image/png", buffer: bufAsli });
    await expect(page.locator(".rfc-thread .live-chat-bubble--keluar").last().locator(".live-chat-status--terkirim")).toHaveCount(1);
    const teks = isiKirim.toString("latin1");
    expect(teks).toContain('filename="foto-besar.jpg"');
    expect(teks).toContain("Content-Type: image/jpeg");
    expect(isiKirim.length).toBeLessThan(bufAsli.length / 3);
    expect(isiKirim.length).toBeLessThan(1024 * 1024);
    await expect(page.locator(".rfc-thread .live-chat-bubble--keluar").last().locator("img.dapat-diklik")).toHaveCount(1);
  });

  test("format tidak didukung dan PDF/Excel di atas 5 MB ditolak di browser (tanpa mengirim)", async ({ page }) => {
    await mulai(page);
    let terkirim = 0;
    await page.route(`**/api/live-chat/kirim-file/${NOMOR}`, (r) => { terkirim++; r.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
    await pilih(page, { name: "surat.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("x") });
    await expect(page.locator(".toast, .mugen-toast").filter({ hasText: "Format file tidak didukung" }).first()).toBeVisible();
    await pilih(page, { name: "besar.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 0x78) });
    await expect(page.locator(".toast, .mugen-toast").filter({ hasText: "maksimal 5 MB" }).first()).toBeVisible();
    expect(terkirim).toBe(0);
    await expect(page.locator(".rfc-thread .live-chat-bubble--keluar")).toHaveCount(0);
  });

  test("sisa kuota tidak cukup -> langsung ditolak dengan kotak pesan, tanpa bubble dan tanpa mengirim", async ({ page }) => {
    await siapkan(page, [{ id: 1, arah: "masuk", jenis: "teks", isi_teks: "halo", waktu: lokal(2020, 3, 5, 9, 7) }],
      { kuota: { terpakai: 20 * 1024 * 1024 - 50, batas: 20 * 1024 * 1024, sisa: 50 } });
    let terkirim = 0;
    await page.route(`**/api/live-chat/kirim-file/${NOMOR}`, (r) => { terkirim++; r.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
    await pilih(page, { name: "a.pdf", mimeType: "application/pdf", buffer: PDF_ISI });
    const kotak = page.locator(".modal-box");
    await expect(kotak).toContainText("Batas penggunaan layanan melebihi batas");
    await expect(kotak).toContainText("hubungi customer service");
    expect(terkirim).toBe(0);
    await expect(page.locator(".rfc-thread .live-chat-bubble--keluar")).toHaveCount(0);
  });

  test("server menolak 429 (kuota) -> kotak pesan dan bubble sementara dihapus", async ({ page }) => {
    await mulai(page);
    await page.route(`**/api/live-chat/kirim-file/${NOMOR}`, (r) => r.fulfill({
      status: 429, contentType: "application/json",
      body: JSON.stringify({ detail: "Batas penggunaan layanan melebihi batas. Pengiriman file ditolak, hubungi customer service." }),
    }));
    await pilih(page, { name: "b.pdf", mimeType: "application/pdf", buffer: PDF_ISI });
    await expect(page.locator(".modal-box")).toContainText("Pengiriman file ditolak");
    await expect(page.locator(".rfc-thread .live-chat-bubble--keluar")).toHaveCount(0);
  });

  test("gagal kirim biasa -> tanda seru; ketuk = kirim ulang", async ({ page }) => {
    await mulai(page);
    let gagal = true;
    await page.route(`**/api/live-chat/kirim-file/${NOMOR}`, (r) => gagal
      ? r.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ detail: "Gagal mengirim file lewat koneksi WhatsApp." }) })
      : r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, id: 60, jenis: "dokumen", status_kirim: "terkirim" }) }));
    await pilih(page, { name: "c.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(500)]) });
    const baru = page.locator(".rfc-thread .live-chat-bubble--keluar").last();
    await expect(baru.locator(".live-chat-status--gagal")).toHaveCount(1);
    gagal = false;
    await baru.locator(".live-chat-status--gagal").click();
    await expect(baru.locator(".live-chat-status--terkirim")).toHaveCount(1);
  });
});
