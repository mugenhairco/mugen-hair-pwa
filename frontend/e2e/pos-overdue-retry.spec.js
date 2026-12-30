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
    await page.click('nav a[href="#/pos"]');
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
    await page.click('nav a[href="#/pos"]');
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
    await page.click('nav a[href="#/pos"]');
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

  // REVISI (PERMINTAAN Owner TEGAS -- hapus timer setInterval 60 detik):
  // pengecekan ulang overdue SEKARANG HANYA dipicu (1) render() pertama
  // kali POS dibuka, (2) tab kembali terlihat (visibilitychange) -- TIDAK
  // ADA timer/polling jaringan berkala apa pun lagi. Supaya tidak ada GET
  // berulang TANPA ALASAN selama masih di tanggal WIB yang SAMA (booking
  // yang dibuat HARI INI tidak mungkin overdue, lihat booking_db.py::
  // get_booking_overdue_verifikasi()), pos.js melacak tanggal WIB TERAKHIR
  // yang BERHASIL diperiksa & bersih -- visibilitychange di tanggal yang
  // SAMA TIDAK memicu GET baru, tapi kegagalan (server tidur/timeout/
  // jaringan) TIDAK PERNAH menandai tanggal itu "sudah diperiksa", supaya
  // percobaan BERIKUTNYA (mis. besok paginya) tetap mengirim GET baru --
  // booking overdue tidak pernah terlewat gara-gara kegagalan sebelumnya.
  test("tab kembali terlihat di tanggal WIB yang SAMA -> TIDAK ada GET berulang tanpa alasan", async ({ page }) => {
    let panggilanOverdue = 0;
    await page.route("**/api/pos/booking-overdue", async (route) => {
      panggilanOverdue += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.click('nav a[href="#/pos"]');
    await page.waitForTimeout(1000);
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toBeVisible();
    const panggilanSetelahGateAwal = panggilanOverdue;

    // Tab kembali terlihat BEBERAPA KALI di tanggal WIB yang SAMA -- tidak
    // ada alasan apa pun untuk GET baru (sudah berhasil diperiksa & bersih
    // untuk tanggal ini).
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(300);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(300);

    expect(panggilanOverdue).toBe(panggilanSetelahGateAwal); // TIDAK ADA panggilan tambahan.
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toBeVisible(); // POS tidak terganggu sama sekali.
  });

  // BUGFIX (audit lanjutan -- gate overdue hanya dicek SEKALI saat render()
  // pertama, tidak lagi kalau POS dibiarkan terbuka tanpa pindah menu
  // melewati pergantian tanggal WIB): sebelumnya begitu gate lolos (tidak
  // ada overdue), POS tetap terbuka SELAMANYA sampai user pindah menu lalu
  // kembali/reload manual, walau SEBENARNYA ada booking yang baru saja
  // ketahuan overdue begitu tanggal WIB berganti. Server boleh TIDUR/gagal
  // merespons semalaman -- begitu admin membuka tab ini lagi besok pagi,
  // sistem HARUS tetap mencoba GET baru (BUKAN dianggap "sudah diperiksa"
  // gara-gara kegagalan semalam), dan begitu request itu AKHIRNYA berhasil,
  // booking yang baru ketahuan overdue TIDAK BOLEH terlewat. Tanggal WIB
  // "besok" disimulasikan lewat monkeypatch MugenUI.isoHariIniWib() (TIDAK
  // ADA cara lain mempercepat waktu kalender sungguhan di e2e).
  test("besok paginya -- GET baru dicoba lagi walau semalam gagal, overdue baru tidak terlewat", async ({ page }) => {
    let modeRespons = "kosong"; // "kosong" | "gagal" | "overdue"
    let panggilanOverdue = 0;
    await page.route("**/api/pos/booking-overdue", async (route) => {
      panggilanOverdue += 1;
      if (modeRespons === "gagal") {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "server tidur/timeout" }) });
      } else if (modeRespons === "overdue") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: 4242, created_at: "2020-01-01 10:00:00", customer_nama: "Budi Overdue" }]) });
      } else {
        await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      }
    });

    await login(page, "e2eowner", "e2eowner12345");
    await page.click('nav a[href="#/pos"]');
    await page.waitForTimeout(1000);
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toBeVisible();
    const panggilanSetelahGateAwal = panggilanOverdue;

    // "Besok pagi" -- tanggal WIB berganti (monkeypatch), DAN server
    // kebetulan masih tidur/gagal merespons (GET pertama "besok" ini gagal).
    await page.evaluate(() => {
      MugenUI.isoHariIniWib = () => "2099-01-02";
    });
    modeRespons = "gagal";
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(500);

    // GET BARU harus BENAR-BENAR dicoba (bukan dilewati karena dianggap
    // "sudah diperiksa") -- gagal, TAPI POS TIDAK dipaksa terkunci/terganggu
    // oleh kegagalan pengecekan LATAR BELAKANG ini (beda dari gagalnya gate
    // AWAL saat POS baru dibuka, yang memang harus mengunci).
    expect(panggilanOverdue).toBeGreaterThan(panggilanSetelahGateAwal);
    const panggilanSetelahGagal = panggilanOverdue;
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toBeVisible();

    // Server akhirnya bangun -- tab kembali terlihat LAGI, kali ini BENAR-
    // BENAR ada booking overdue menunggu. Kegagalan sebelumnya TIDAK BOLEH
    // membuat booking ini terlewat.
    modeRespons = "overdue";
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(1200);

    expect(panggilanOverdue).toBeGreaterThan(panggilanSetelahGagal); // GET baru lagi -- BUKAN ter-skip gara-gara kegagalan sebelumnya.
    await expect(page.locator("text=Budi Overdue")).toBeVisible();
    await expect(page.locator(".mugen-tabs button", { hasText: "Kasir" })).toHaveCount(0);
  });
});
