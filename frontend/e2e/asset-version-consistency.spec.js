// e2e/asset-version-consistency.spec.js — BUGFIX (laporan Owner: tombol
// Upload ke Rekap tetap tercentang/non-klik walau sudah ada transaksi baru
// setelah upload, padahal kode pos.js sudah diperbaiki):
//
// Akar masalah SEBENARNYA bukan di logic pos.js -- tiga commit sebelumnya
// yang mengubah isi pos.js/booking_notif.js LUPA menaikkan ASSET_VERSION di
// service-worker.js (dan query "?v=..." yang SAMA di index.html), sehingga
// browser yang sudah pernah membuka app ini terus menyajikan byte LAMA dari
// Cache Storage untuk file-file itu walau server sudah menyajikan kode yang
// sudah diperbaiki di URL yang sama persis (lihat catatan panjang di kedua
// file soal ini -- WAJIB dinaikkan BERSAMAAN, dua angka TIDAK bisa disatukan
// lewat satu file "sumber kebenaran" tanpa proses build).
//
// Test ini TIDAK bisa mendeteksi "lupa menaikkan versi sama sekali" (itu
// butuh tahu isi commit sebelumnya) -- tapi MEMASTIKAN kedua angka itu
// tetap SELALU konsisten satu sama lain (index.html vs service-worker.js,
// dan SETIAP query "?v=" di index.html seragam), supaya kalau lain kali ada
// yang menaikkan salah satu tapi lupa yang lain (bump SEBAGIAN), langsung
// ketahuan di CI -- bukan nyangkut lagi di browser produksi tanpa jejak.
const fs = require("fs");
const path = require("path");
const { test, expect } = require("@playwright/test");

const INDEX_HTML = path.join(__dirname, "..", "app", "index.html");
const SERVICE_WORKER = path.join(__dirname, "..", "app", "service-worker.js");

test.describe("Konsistensi versi cache-busting (index.html vs service-worker.js)", () => {
  test("ASSET_VERSION service-worker.js sama dengan SEMUA query ?v= di index.html", () => {
    const swSource = fs.readFileSync(SERVICE_WORKER, "utf8");
    const htmlSource = fs.readFileSync(INDEX_HTML, "utf8");

    const assetVersionMatch = swSource.match(/const ASSET_VERSION = "(\d+)";/);
    expect(assetVersionMatch, "ASSET_VERSION tidak ditemukan di service-worker.js").not.toBeNull();
    const assetVersion = assetVersionMatch[1];

    const queryMatches = [...htmlSource.matchAll(/\?v=(\d+)"/g)].map((m) => m[1]);
    // Sanity -- pastikan regex di atas benar-benar menangkap sesuatu (index.html
    // production punya puluhan <script src="...?v=...">), bukan diam-diam 0 match.
    expect(queryMatches.length).toBeGreaterThan(10);

    const versiUnik = [...new Set(queryMatches)];
    expect(versiUnik, "SETIAP query ?v= di index.html harus angka yang SAMA").toEqual([assetVersion]);
  });
});
