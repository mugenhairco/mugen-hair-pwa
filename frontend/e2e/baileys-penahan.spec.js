// e2e/baileys-penahan.spec.js — Jendela malam Live Chat (baileys-service/penahan.js): di jam malam (default
// 22.00-07.00 WIB) SELAMA tidak ada aplikasi aktif, laporan pesan/status centang DITAHAN di memori sidecar lalu
// dibilas sekaligus (tanpa notifikasi per-pesan + satu ringkasan). Logika murni, diuji langsung di Node.
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { bacaKonfigurasi, dalamJendela, buatPenahan, buatPembilas } = require("../../baileys-service/penahan.js");

const baca = (rel) => fs.readFileSync(path.join(__dirname, rel), "utf8");
const JEDA = 7 * 3600 * 1000;
// Epoch ms untuk jam:menit WIB pada satu hari tetap.
const wib = (jam, menit = 0) => Date.UTC(2027, 0, 5, jam, menit) - JEDA;
const K = { mulai: 22, selesai: 7 };

test("bacaKonfigurasi: '22-7', spasi, off/kosong/tidak valid", () => {
  expect(bacaKonfigurasi("22-7")).toEqual({ mulai: 22, selesai: 7 });
  expect(bacaKonfigurasi(" 23 - 6 ")).toEqual({ mulai: 23, selesai: 6 });
  expect(bacaKonfigurasi(undefined)).toEqual({ mulai: 22, selesai: 7 });        // default
  for (const v of ["off", "OFF", "mati", "", "abc", "22-22", "25-7", "22-99"]) expect(bacaKonfigurasi(v)).toBeNull();
});

test("dalamJendela: batas 22.00 s/d 07.00 WIB (melewati tengah malam)", () => {
  expect(dalamJendela(wib(21, 59), K)).toBe(false);
  expect(dalamJendela(wib(22, 0), K)).toBe(true);
  expect(dalamJendela(wib(23, 59), K)).toBe(true);
  expect(dalamJendela(wib(0, 0), K)).toBe(true);
  expect(dalamJendela(wib(6, 59), K)).toBe(true);
  expect(dalamJendela(wib(7, 0), K)).toBe(false);
  expect(dalamJendela(wib(12, 0), K)).toBe(false);
  expect(dalamJendela(wib(23, 0), null)).toBe(false);                            // fitur mati
  expect(dalamJendela(wib(2, 0), { mulai: 1, selesai: 5 })).toBe(true);          // jendela tanpa melewati tengah malam
  expect(dalamJendela(wib(5, 0), { mulai: 1, selesai: 5 })).toBe(false);
});

function buat(jamAwal, opsi = {}) {
  let t = wib(jamAwal);
  const p = buatPenahan({ konfigurasi: K, now: () => t, ...opsi });
  return { p, maju: (ms) => { t += ms; }, ke: (jam, menit = 0) => { t = wib(jam, menit); } };
}

test("harusTahan: hanya saat jendela malam DAN tidak ada aplikasi aktif", () => {
  const { p, maju, ke } = buat(14);
  expect(p.harusTahan(1)).toBe(false);                  // siang: langsung diteruskan
  ke(23);
  expect(p.harusTahan(1)).toBe(true);                   // malam, tidak ada aplikasi
  p.tandaiAktif(1);
  expect(p.harusTahan(1)).toBe(false);                  // aplikasi aktif: langsung
  expect(p.harusTahan(2)).toBe(true);                   // tenant lain tidak ikut aktif
  maju(14 * 60 * 1000);
  expect(p.harusTahan(1)).toBe(false);                  // masih dalam 15 menit
  maju(2 * 60 * 1000);
  expect(p.harusTahan(1)).toBe(true);                   // tanpa sinyal baru -> kembali menahan
});

test("jendela mati (konfigurasi null): tidak pernah menahan", () => {
  const p = buatPenahan({ konfigurasi: null, now: () => wib(23) });
  expect(p.harusTahan(1)).toBe(false);
  expect(p.dalamJendelaSekarang()).toBe(false);
});

test("antrean: tambah/ambil menjaga urutan per tenant, kembalikan ke depan", () => {
  const { p } = buat(23);
  expect(p.tambah(1, "pesan", { isi_teks: "a" })).toBe(true);
  expect(p.tambah(1, "ack", { status: "dibaca" })).toBe(true);
  expect(p.tambah(2, "pesan", { isi_teks: "x" })).toBe(true);
  expect(p.ukuran(1)).toBe(2);
  const items = p.ambil(1);
  expect(items.map((i) => i.jenis)).toEqual(["pesan", "ack"]);
  expect(p.ukuran(1)).toBe(0);
  expect(p.ukuran(2)).toBe(1);                          // tenant lain utuh
  p.tambah(1, "pesan", { isi_teks: "baru" });
  p.kembalikan(1, items);                               // yang gagal dikirim kembali ke DEPAN
  expect(p.ambil(1).map((i) => i.body.isi_teks || i.body.status)).toEqual(["a", "dibaca", "baru"]);
});

test("antrean penuh (jumlah atau byte): tambah() false supaya pemanggil mengirim langsung, tidak ada yang hilang", () => {
  const { p } = buat(23, { maksItem: 2 });
  expect(p.tambah(1, "pesan", {})).toBe(true);
  expect(p.tambah(1, "pesan", {})).toBe(true);
  expect(p.tambah(1, "pesan", {})).toBe(false);
  const q = buat(23, { maksByte: 2000 }).p;
  expect(q.tambah(1, "pesan", { gambar_base64: "x".repeat(1000) })).toBe(true);
  expect(q.tambah(1, "pesan", { gambar_base64: "x".repeat(5000) })).toBe(false);
  expect(q.totalByte()).toBeLessThan(2000);
  q.ambil(1);
  expect(q.totalByte()).toBe(0);
});

test("siapKirim: tenant dengan antrean siap dikirim begitu jendela berakhir ATAU aplikasi aktif", () => {
  const { p, ke } = buat(23);
  p.tambah(1, "pesan", {});
  p.tambah(2, "pesan", {});
  expect(p.siapKirim()).toEqual([]);                    // masih malam, tidak ada aplikasi
  p.tandaiAktif(2);
  expect(p.siapKirim()).toEqual([2]);                   // aplikasi tenant 2 dibuka
  ke(7, 0);
  expect(p.siapKirim().sort()).toEqual([1, 2]);         // jam 07.00: semua
});

function backendPalsu() {
  const b = { pesan: [], ack: [], ringkasan: [], gagal: null };
  b.laporPesan = async (tid, body) => { if (b.gagal) throw new Error(b.gagal); b.pesan.push([tid, body]); };
  b.laporAck = async (tid, body) => { if (b.gagal) throw new Error(b.gagal); b.ack.push([tid, body]); };
  b.laporRingkasan = async (tid, n) => { b.ringkasan.push([tid, n]); };
  return b;
}

test("pembilas: pesan dikirim tertunda:true, ack apa adanya, SATU ringkasan = jumlah pesan MASUK", async () => {
  const { p } = buat(23);
  const b = backendPalsu();
  const bilas = buatPembilas({ penahan: p, backend: b, log: () => {} });
  p.tambah(1, "pesan", { arah: "masuk", isi_teks: "a", baileys_msg_id: "1" });
  p.tambah(1, "pesan", { arah: "keluar", isi_teks: "b", baileys_msg_id: "2" });      // diketik dari HP toko: tidak dihitung
  p.tambah(1, "ack", { baileys_msg_ids: ["2"], status: "dibaca" });
  p.tambah(1, "pesan", { arah: "masuk", isi_teks: "c", baileys_msg_id: "3" });
  const h = await bilas(1);
  expect(h).toMatchObject({ terkirim: 4, jumlahMasuk: 2, dibuang: 0, tertahanLagi: 0 });
  expect(b.pesan.map(([, x]) => x.isi_teks)).toEqual(["a", "b", "c"]);
  expect(b.pesan.every(([, x]) => x.tertunda === true)).toBe(true);
  expect(b.ack).toHaveLength(1);
  expect(b.ack[0][1].tertunda).toBeUndefined();         // ack tidak punya notifikasi
  expect(b.ringkasan).toEqual([[1, 2]]);
  expect(p.ukuran(1)).toBe(0);
});

test("pembilas: tanpa pesan masuk (hanya ack/keluar) -> tidak ada ringkasan", async () => {
  const { p } = buat(23);
  const b = backendPalsu();
  const bilas = buatPembilas({ penahan: p, backend: b, log: () => {} });
  p.tambah(1, "ack", { status: "diterima" });
  p.tambah(1, "pesan", { arah: "keluar", isi_teks: "b", baileys_msg_id: "2" });
  await bilas(1);
  expect(b.ringkasan).toEqual([]);
});

test("pembilas: gagal sementara (5xx/jaringan) -> sisa dikembalikan urut, tidak ada yang hilang, coba lagi berhasil", async () => {
  const { p } = buat(23);
  const b = backendPalsu();
  const bilas = buatPembilas({ penahan: p, backend: b, log: () => {} });
  p.tambah(1, "pesan", { arah: "masuk", isi_teks: "a", baileys_msg_id: "1" });
  p.tambah(1, "pesan", { arah: "masuk", isi_teks: "b", baileys_msg_id: "2" });
  b.gagal = "laporPesan gagal (HTTP 503)";
  const h1 = await bilas(1);
  expect(h1).toMatchObject({ terkirim: 0, tertahanLagi: 2 });
  expect(p.ukuran(1)).toBe(2);
  expect(b.ringkasan).toEqual([]);
  b.gagal = null;
  const h2 = await bilas(1);
  expect(h2).toMatchObject({ terkirim: 2, jumlahMasuk: 2 });
  expect(b.pesan.map(([, x]) => x.isi_teks)).toEqual(["a", "b"]);
  expect(b.ringkasan).toEqual([[1, 2]]);
});

test("pembilas: 4xx (ditolak permanen) dibuang agar antrean tidak macet; 429 dicoba lagi", async () => {
  const { p } = buat(23);
  const b = backendPalsu();
  const log = [];
  const bilas = buatPembilas({ penahan: p, backend: b, log: (m) => log.push(m) });
  let n = 0;
  b.laporPesan = async (tid, body) => {
    n++;
    if (body.isi_teks === "rusak") throw new Error("laporPesan gagal (HTTP 422)");
    if (body.isi_teks === "pelan") throw new Error("laporPesan gagal (HTTP 429)");
    b.pesan.push([tid, body]);
  };
  p.tambah(1, "pesan", { arah: "masuk", isi_teks: "rusak", baileys_msg_id: "1" });
  p.tambah(1, "pesan", { arah: "masuk", isi_teks: "ok", baileys_msg_id: "2" });
  const h = await bilas(1);
  expect(h).toMatchObject({ dibuang: 1, terkirim: 1, jumlahMasuk: 1 });
  expect(p.ukuran(1)).toBe(0);
  p.tambah(1, "pesan", { arah: "masuk", isi_teks: "pelan", baileys_msg_id: "3" });
  const h2 = await bilas(1);
  expect(h2.tertahanLagi).toBe(1);                       // 429 = sementara, dikembalikan
  expect(p.ukuran(1)).toBe(1);
});

test("pembilas: kegagalan ringkasan tidak melempar; dua pembilasan bersamaan untuk tenant yang sama tidak tumpang tindih", async () => {
  const { p } = buat(23);
  const b = backendPalsu();
  b.laporRingkasan = async () => { throw new Error("mati"); };
  const bilas = buatPembilas({ penahan: p, backend: b, log: () => {} });
  p.tambah(1, "pesan", { arah: "masuk", isi_teks: "a", baileys_msg_id: "1" });
  let lepas;
  b.laporPesan = () => new Promise((r) => { lepas = r; });   // tertahan di tengah
  const pertama = bilas(1);
  const kedua = await bilas(1);
  expect(kedua).toEqual({ dilewati: true });
  lepas();
  await pertama;                                             // ringkasan gagal: tetap selesai tanpa melempar
});

test("wiring index.js: hanya laporPesan/laporAck/mediaBoleh ditahan; rute /aktif; sinkron kontak dilewati di jendela; ringkasan", () => {
  const idx = baca("../../baileys-service/index.js");
  expect(idx).toMatch(/require\("\.\/penahan"\)/);
  expect(idx).toMatch(/LIVE_CHAT_JENDELA_MALAM/);
  expect(idx).toMatch(/app\.post\("\/tenant\/:tenantId\/aktif"/);
  expect(idx).toMatch(/penahan\.tandaiAktif\(tenantId\)/);
  expect(idx).toMatch(/if \(penahan\.dalamJendelaSekarang\(\)\) return;/);          // sinkron kontak 6 jam
  // status sambung/putus TIDAK ditahan (tidak ada override laporStatus)
  expect(idx).not.toMatch(/async laporStatus\(/);
  expect(baca("../../baileys-service/backend-client.js")).toMatch(/laporRingkasan/);
  expect(baca("../../baileys-service/Dockerfile")).toMatch(/COPY index\.js backend-client\.js ack\.js penahan\.js/);
});
