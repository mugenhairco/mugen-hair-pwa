// e2e/pos-overdue-retry.spec.js — BUGFIX (audit lanjutan -- celah fail-open
// "GET /api/pos/booking-overdue gagal -> POS dianggap sudah diperiksa dan
// terbuka"): pages/pos.js::_pastikanBookingOverdueTuntas() SEBELUM
// perbaikan ini langsung `return true` begitu request itu gagal (network/
// server bermasalah) -- POS langsung terbuka SEOLAH sudah dipastikan tidak
// ada booking overdue, padahal pemeriksaannya sendiri belum pernah benar-
// benar berhasil. Sekarang fail-CLOSED: gagal fetch menampilkan pesan error
// + tombol "Coba Lagi", POS TIDAK terbuka sampai pemeriksaan BENAR-BENAR
// berhasil (baik langsung maupun lewat retry).
//
// Intercept lewat page.route() DIDAFTARKAN SETELAH fixture ("page" dari
// ./fixtures sudah memasang route generik ke semua panggilan API) --
// Playwright mencocokkan route TERBARU lebih dulu, jadi route spesifik di
// bawah ini mengambil alih endpoint /api/pos/booking-overdue SAJA (endpoint
// lain tetap diteruskan ke backend E2E sungguhan lewat route fixture).
const { test, expect } = require("./fixtures");
const { login } = require("./helpers");

test.describe("POS — retry pemeriksaan booking overdue", () => {
  test("GET gagal -> POS terkunci dengan pesan+Coba Lagi, retry berhasil -> POS terbuka", async ({ page }) => {
    let panggilanOverdue = 0;
    await page.route("**/api/pos/booking-overdue", async (route) => {
      panggilanOverdue += 1;
      if (panggilanOverdue === 1) {
        // Simulasikan server/network bermasalah pada percobaan PERTAMA.
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "simulated failure" }) });
      } else {
        // Percobaan KEDUA (setelah klik "Coba Lagi") berhasil, tidak ada booking overdue.
        await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      }
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.click("text=Point of Sale");
    await page.waitForTimeout(1000);

    // POS harus TERKUNCI: pesan error jelas + tombol Coba Lagi, BUKAN tab Kasir/Transaksi Hari Ini.
    await expect(page.locator("text=Gagal memeriksa booking")).toBeVisible();
    const btnCobaLagi = page.locator("button", { hasText: "Coba Lagi" });
    await expect(btnCobaLagi).toBeVisible();
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toHaveCount(0);
    expect(panggilanOverdue).toBe(1); // belum ada retry otomatis/polling apa pun

    // Klik "Coba Lagi" -- SATU kali request ulang, kali ini berhasil & kosong -> POS terbuka.
    await btnCobaLagi.click();
    await page.waitForTimeout(1200);

    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toBeVisible();
    await expect(btnCobaLagi).toHaveCount(0);
    expect(panggilanOverdue).toBe(2); // tepat satu kali retry, tidak lebih
  });

  // BUGFIX (audit lanjutan -- celah bentuk respons tidak valid): HTTP 200
  // dengan body BUKAN array (mis. "{}") sebelumnya bisa lolos `!daftar.length`
  // (pada object polos, itu `undefined` -> `!undefined` -> `true`) dan
  // DIANGGAP "daftar kosong", padahal pemeriksaannya sendiri tidak pernah
  // benar-benar memberi jawaban valid. Sekarang Array.isArray() menolaknya
  // SAMA PERSIS seperti gagal fetch -- pesan+Coba Lagi, POS tetap terkunci.
  test("respons 200 tapi bukan array -> diperlakukan sebagai error, bukan daftar kosong", async ({ page }) => {
    let panggilanOverdue = 0;
    await page.route("**/api/pos/booking-overdue", async (route) => {
      panggilanOverdue += 1;
      if (panggilanOverdue === 1) {
        // HTTP 200 "sukses" TAPI body-nya object kosong, bukan array.
        await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      } else {
        await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      }
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.click("text=Point of Sale");
    await page.waitForTimeout(1000);

    // Respons {} TIDAK BOLEH membuka POS -- harus diperlakukan sebagai error.
    await expect(page.locator("text=Respons pemeriksaan booking tidak valid")).toBeVisible();
    const btnCobaLagi = page.locator("button", { hasText: "Coba Lagi" });
    await expect(btnCobaLagi).toBeVisible();
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toHaveCount(0);
    expect(panggilanOverdue).toBe(1);

    await btnCobaLagi.click();
    await page.waitForTimeout(1200);

    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toBeVisible();
    await expect(btnCobaLagi).toHaveCount(0);
    expect(panggilanOverdue).toBe(2);
  });

  // BUGFIX (audit lanjutan -- elemen array null/objek tanpa field wajib):
  // Array.isArray(daftar) SAJA tidak cukup -- array berisi `null` sebelumnya
  // membuat _dialogKonfirmasiOverdue() melempar TypeError tak tertangkap
  // (mengakses `booking.created_at` pada null), dan objek tanpa `id` lolos
  // sampai ke endpoint resolve dengan URL ".../undefined/resolve". Sekarang
  // setiap elemen divalidasi (_bookingOverdueValid()) -- array cacat
  // diperlakukan PERSIS seperti gagal fetch, POS tetap terkunci, TIDAK
  // crash dan TIDAK memproses booking yang datanya tidak lengkap.
  test("array berisi elemen null/cacat -> diperlakukan sebagai error, tidak crash", async ({ page }) => {
    let panggilanOverdue = 0;
    await page.route("**/api/pos/booking-overdue", async (route) => {
      panggilanOverdue += 1;
      if (panggilanOverdue === 1) {
        // Array valid secara bentuk, TAPI elemennya null -- harus ditolak juga.
        await route.fulfill({ status: 200, contentType: "application/json", body: "[null]" });
      } else if (panggilanOverdue === 2) {
        // Elemen berupa objek TAPI tanpa field wajib (id/created_at/customer_nama).
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ status_booking: "aktif" }]) });
      } else {
        await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      }
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.click("text=Point of Sale");
    await page.waitForTimeout(1000);

    // Elemen null -- POS TIDAK BOLEH crash/macet, harus tampil sebagai error biasa.
    await expect(page.locator("text=Respons pemeriksaan booking tidak valid")).toBeVisible();
    const btnCobaLagi = page.locator("button", { hasText: "Coba Lagi" });
    await expect(btnCobaLagi).toBeVisible();
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toHaveCount(0);
    expect(panggilanOverdue).toBe(1);

    // Coba Lagi -- kali ini elemen objek tanpa id/created_at/customer_nama, TETAP ditolak.
    await btnCobaLagi.click();
    await page.waitForTimeout(1200);
    await expect(page.locator("text=Respons pemeriksaan booking tidak valid")).toBeVisible();
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toHaveCount(0);
    expect(panggilanOverdue).toBe(2);

    // Coba Lagi sekali lagi -- kali ini benar-benar kosong, POS terbuka normal.
    await page.locator("button", { hasText: "Coba Lagi" }).click();
    await page.waitForTimeout(1200);
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toBeVisible();
    expect(panggilanOverdue).toBe(3);
  });

  // BUGFIX (audit lanjutan -- gate overdue hanya dicek SEKALI saat render()
  // pertama, tidak lagi kalau POS dibiarkan terbuka tanpa pindah menu
  // melewati pergantian tanggal WIB): sebelumnya begitu gate lolos (tidak
  // ada overdue), POS tetap terbuka SELAMANYA sampai user pindah menu lalu
  // kembali/reload manual, walau SEBENARNYA ada booking yang baru saja
  // ketahuan overdue (mis. lewat tengah malam WIB). Diuji di sini lewat
  // pemicu "tab kembali terlihat" (visibilitychange) -- pemicu "tanggal
  // berganti" sendiri pakai timer 60 detik (lihat _jadwalkanTimerTanggalOverdue()
  // di pos.js), terlalu lama untuk diuji langsung di e2e, tapi keduanya
  // memanggil fungsi recheck YANG SAMA (_cekUlangOverdueKalauPerlu()).
  test("tab kembali terlihat -> overdue baru terdeteksi, POS dikunci ulang tanpa reload", async ({ page }) => {
    let overdueSaatIni = []; // diubah test di tengah jalan -- simulasikan booking yang BARU ketahuan overdue selagi tab tetap terbuka.
    let panggilanOverdue = 0;
    await page.route("**/api/pos/booking-overdue", async (route) => {
      panggilanOverdue += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(overdueSaatIni) });
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.click("text=Point of Sale");
    await page.waitForTimeout(1000);
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toBeVisible();
    const panggilanSebelumVisible = panggilanOverdue;

    // Booking overdue baru "muncul" (server-side) TANPA navigasi/reload apa
    // pun di tab ini -- lalu simulasikan tab kembali terlihat (dispatch
    // event murni, document.visibilityState di Playwright TETAP "visible"
    // -- listener-nya sendiri cuma mengecek state SAAT event ini terjadi).
    overdueSaatIni = [{ id: 4242, created_at: "2020-01-01 10:00:00", customer_nama: "Budi Overdue" }];
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(1200);

    // POS harus kembali TERKUNCI -- dialog Ya/Tidak booking yang baru
    // ketahuan overdue itu, BUKAN tab Kasir seperti sebelumnya.
    await expect(page.locator("text=Budi Overdue")).toBeVisible();
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toHaveCount(0);
    expect(panggilanOverdue).toBeGreaterThan(panggilanSebelumVisible); // recheck BENAR-BENAR memanggil backend lagi, dipicu event ini (bukan polling berkala).
  });
});
