// index.js — FITUR Live Chat via WhatsApp Web sendiri (engine whatsmeow-node)
// =============================================================================
// Lihat docstring backend/app/live_chat_baileys_db.py untuk latar belakang &
// arsitektur lengkap (kenapa service terpisah ini ada, kenapa berdampingan
// dengan Fonnte bukan ganti total). Ringkasan:
//
// - Multi-tenant SEJAK AWAL (konsisten pola seluruh codebase Rivoir): SATU
//   proses Node.js ini memegang BANYAK client whatsmeow-node sekaligus, satu
//   per tenant_id yang sedang aktif/tersambung (lihat `clients` Map di bawah).
// - Endpoint yang diekspos di sini (dipanggil backend Python, lihat
//   routers/live_chat_baileys.py): POST /tenant/:tenantId/connect, kirim,
//   putuskan.
//
// MIGRASI DARI BAILEYS KE WHATSMEOW-NODE (keputusan Owner, lihat percakapan):
// Baileys (`@whiskeysockets/baileys@7.0.0-rc14`) dipastikan ditolak WhatsApp
// dengan kode 405 "Connection Failure" di SETIAP percobaan pairing baru --
// dikonfirmasi lewat proses eliminasi menyeluruh (sesi baru, region server
// berbeda, identitas browser berbeda, semua gagal identik) DAN laporan
// independen pengguna Baileys lain dengan gejala sama persis sejak awal
// 2026 -- akar masalah di LIBRARY itu sendiri, bukan kode Rivoir. Owner
// memilih migrasi ke `@whatsmeow-node/whatsmeow-node` (binding tipis ke
// binary Go `whatsmeow`, via subprocess IPC) setelah uji coba NYATA (bukan
// cuma baca dokumentasi) membuktikan: berhasil mencapai event `qr` dalam <1
// detik boot, RAM total proses (Node+Go gabungan) cuma ~37-52MB (dibanding
// WAHA+GOWS yang walau juga berhasil, makan ~466MB dari limit 512MB Render
// free tier -- terlalu mepet untuk multi-tenant).
//
// PERUBAHAN ARSITEKTUR PENTING (konsekuensi teknis migrasi, BUKAN pilihan
// bebas): whatsmeow-node TIDAK punya API pluggable storage seperti
// `useDbAuthState` versi Baileys (titip sesi ke backend Python lewat HTTP,
// lihat auth-state.js versi LAMA, SUDAH DIHAPUS) -- opsi `store` cuma
// terima path SQLite lokal (hilang tiap redeploy, disk Render ephemeral)
// ATAU connection string Postgres MENTAH (dibaca-tulis LANGSUNG oleh proses
// Go-nya). Supaya sesi tetap aman lintas redeploy TANPA bergantung pada
// disk lokal, tiap tenant diberi DATABASE Postgres TERPISAH (bukan
// skema/tabel bersama) di project Neon yang sama, dibuat on-demand
// (`_pastikanDatabaseTenantAda()` di bawah) -- 1 database = 1 device,
// menghindari ambiguitas "device mana yang dipilih kalau satu store
// Postgres berisi banyak device" yang TIDAK didokumentasikan whatsmeow-
// node. Env var baru: WA_STORE_BASE_URL (connection string dasar, TANPA
// nama database tenant -- lihat render.yaml).
//
// REGRESI YANG DITERIMA OWNER (lihat percakapan): fitur "Sinkronisasi
// Status Belum Dibaca" (listener `chats.update`/`unreadCount` versi
// Baileys) TIDAK ADA PADANANNYA di whatsmeow-node -- dokumentasi resminya
// eksplisit bilang event app-state sync (mute/pin/archive/dibaca-di-
// device-lain) belum diteruskan. TIDAK ada pengganti di versi ini,
// endpoint backend `POST /api/internal/baileys/dibaca/{tenant_id}`
// dibiarkan ada tapi SENGAJA tidak pernah dipanggil dari sini lagi.

const express = require("express");
const { createClient } = require("@whatsmeow-node/whatsmeow-node");
const { Client: PgClient } = require("pg");
const fs = require("fs");

const backend = require("./backend-client");

const PORT = process.env.PORT || 3000;
const WA_STORE_BASE_URL = process.env.WA_STORE_BASE_URL || "";

// tenant_id (number) -> WhatsmeowClient aktif. Satu-satunya "sumber
// kebenaran" soal tenant mana yang sedang tersambung di PROSES ini --
// status TERSIMPAN (live_chat_baileys_sesi.status di backend Python) bisa
// saja mengatakan 'tersambung' dari sesi sebelumnya walau proses ini baru
// saja restart (Map ini kosong lagi) -- mulaiClient() dipanggil ulang
// otomatis saat boot (lihat bagian bawah file) MEMAKAI sesi Postgres
// tersimpan, jadi tidak perlu scan QR ulang.
const clients = new Map();

// BUGFIX (laporan Owner: Live Chat mengirim pesan ke customer ASLI
// berkali-kali untuk satu balasan yang sama, era Baileys): baileys_client.py
// di backend Python COBA LAGI endpoint /kirim di bawah kalau koneksi putus
// atau dapat 502/503. Pola singleflight ini TETAP DIPERTAHANKAN APA ADANYA
// di migrasi whatsmeow-node -- masalah & solusinya sama sekali tidak
// berubah cuma karena ganti engine WhatsApp di baliknya.
const _pesanTerkirimCache = new Map(); // idempotency_key -> { promise, waktu }
const _PESAN_CACHE_TTL_MS = 5 * 60 * 1000;
setInterval(() => {
  const batas = Date.now() - _PESAN_CACHE_TTL_MS;
  for (const [key, v] of _pesanTerkirimCache) {
    if (v.waktu < batas) _pesanTerkirimCache.delete(key);
  }
}, 60 * 1000);

// BUGFIX (laporan Owner, era Baileys: nomor WhatsApp yang tampil di Live
// Chat kadang tidak sesuai -- JID bisa menyertakan sufiks ":<device>"
// sebelum "@"): whatsmeow-node tidak menyediakan helper jidDecode seperti
// Baileys, jadi parsing manual ini (SUDAH jadi fallback yang terbukti aman
// di versi Baileys) sekarang jadi SATU-SATUNYA cara, bukan lagi fallback.
function _nomorDariJid(jid) {
  return (jid || "").split("@")[0].split(":")[0];
}

// BUGFIX (laporan Owner: balas ke kontak yang sudah migrasi ke identitas
// privat "@lid" WhatsApp macet loading terus -- tidak pernah terkirim):
// _nomorDariJid() di atas cuma menyimpan ANGKA MENTAH dari JID apa pun
// bentuknya ("@lid" atau "@s.whatsapp.net" sama-sama dibuang sufiksnya),
// sementara kode kirim pesan SELALU menyambung ulang jadi
// "<nomor>@s.whatsapp.net" -- benar untuk nomor HP biasa, TAPI SALAH untuk
// kontak ber-ID "@lid" (sufiksnya harus "@lid", bukan "@s.whatsapp.net").
// whatsmeow-node TIDAK mengekspos info itu di event pesan masuk (lihat
// catatan di _teruskanPesan()), TAPI `isOnWhatsApp()` -- dipakai di SINI,
// saat KIRIM, bukan saat terima -- mengembalikan JID KANONIK yang memang
// disediakan resmi oleh library untuk kasus persis ini. Nomor HP biasa
// akan lolos cek ini (isIn: true) dan JID-nya dipakai apa adanya. String
// yang BUKAN nomor HP valid (ditolak isOnWhatsApp) cuma mungkin satu hal
// di Live Chat: angka mentah "@lid" yang tersimpan sebagai nomor_wa --
// fallback ke situ.
async function _resolveJidTujuan(client, nomorWa) {
  try {
    const hasil = await client.isOnWhatsApp([nomorWa]);
    const r = hasil && hasil[0];
    if (r && r.isIn && r.jid) return r.jid;
  } catch (e) {
    // abaikan, lanjut ke fallback di bawah
  }
  return `${nomorWa}@lid`;
}

// Migrasi ke whatsmeow-node, lihat catatan arsitektur di atas file ini:
// tiap tenant dapat database Postgres SENDIRI (bukan skema/tabel bersama),
// dibuat on-demand kalau belum ada. Idempotent -- aman dipanggil ulang
// untuk tenant yang SAMA (dibuktikan lewat uji coba nyata sebelum migrasi
// ini diterapkan, lihat percakapan).
async function _pastikanDatabaseTenantAda(tenantId) {
  const dbName = `wa_tenant_${tenantId}`; // tenantId selalu Number (lihat pemanggil), aman dari injeksi SQL
  const admin = new PgClient({ connectionString: WA_STORE_BASE_URL });
  await admin.connect();
  try {
    const { rows } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (rows.length === 0) {
      await admin.query(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await admin.end();
  }
  return dbName;
}

function _storeUrlTenant(dbName) {
  const u = new URL(WA_STORE_BASE_URL);
  u.pathname = `/${dbName}`;
  return u.toString();
}

async function mulaiClient(tenantId) {
  if (clients.has(tenantId)) return clients.get(tenantId);

  const dbName = await _pastikanDatabaseTenantAda(tenantId);
  const client = createClient({ store: _storeUrlTenant(dbName) });
  clients.set(tenantId, client);

  client.on("qr", ({ code }) => {
    backend.laporStatus(tenantId, "menunggu_scan", { qr_data: code })
      .catch((e) => console.error(`[tenant ${tenantId}] gagal lapor status:`, e.message));
  });

  client.on("connected", ({ jid }) => {
    const nomor = _nomorDariJid(jid);
    backend.laporStatus(tenantId, "tersambung", { nomor_tersambung: nomor })
      .catch((e) => console.error(`[tenant ${tenantId}] gagal lapor status:`, e.message));
  });

  client.on("disconnected", () => {
    // Auto-reconnect SUDAH bawaan whatsmeow-node selama proses Go-nya hidup
    // ("Auto-reconnect is always enabled", dokumentasi resmi) -- TIDAK perlu
    // backoff manual seperti versi Baileys. Client TETAP di Map, hanya
    // status ditandai terputus untuk UI.
    backend.laporStatus(tenantId, "terputus").catch(() => {});
  });

  client.on("logged_out", () => {
    // Sesi dicabut permanen (tombol "Putuskan" DARI HP/device lain, atau
    // logout eksplisit) -- whatsmeow-node TIDAK coba sambung ulang untuk
    // kasus ini, harus scan QR baru. Lepas dari Map + matikan proses Go.
    clients.delete(tenantId);
    try { client.close(); } catch (e) { /* abaikan */ }
    backend.laporStatus(tenantId, "terputus").catch(() => {});
  });

  client.on("exit", ({ code }) => {
    // Proses Go subprocess keluar sendiri (crash) -- beda dari
    // "disconnected" biasa (yang auto-reconnect internal). Lepas dari Map
    // supaya percobaan /connect berikutnya (manual atau boot ulang) mulai
    // bersih, bukan numpang ke client yang sudah mati.
    clients.delete(tenantId);
    console.error(`[tenant ${tenantId}] proses Go keluar, kode ${code}`);
  });

  client.on("error", (e) => {
    console.error(`[tenant ${tenantId}] error whatsmeow-node:`, e && e.message);
  });

  client.on("message", (ev) => {
    _teruskanPesan(tenantId, ev, client).catch((e) => {
      console.error(`[tenant ${tenantId}] gagal teruskan pesan:`, e.message);
    });
  });

  // BUGFIX (laporan Owner: setelah 1x percobaan /connect gagal -- mis. env
  // var WA_STORE_BASE_URL salah/izin database kurang -- klik "Hubungkan"
  // berikutnya TIDAK PERNAH memunculkan QR lagi): client SUDAH disimpan ke
  // `clients` Map di atas (SEBELUM init/getQRChannel/connect) supaya event
  // listener bisa dipasang lebih dulu -- tapi kalau salah satu dari 3
  // panggilan di bawah gagal, client yang RUSAK itu tetap tersangkut di
  // Map selamanya: percobaan /connect berikutnya langsung `return
  // clients.get(tenantId)` di baris paling atas fungsi ini TANPA pernah
  // mencoba init()/connect() ulang -- QR tidak akan pernah diminta lagi
  // sampai proses di-restart manual. Lepas dari Map + matikan proses Go
  // kalau salah satu gagal, supaya percobaan berikutnya benar-benar mulai
  // bersih dari awal lagi.
  try {
    const { jid } = await client.init();
    if (!jid) {
      await client.getQRChannel();
    }
    await client.connect();
  } catch (e) {
    clients.delete(tenantId);
    try { client.close(); } catch (e2) { /* abaikan */ }
    throw e;
  }

  return client;
}

async function _teruskanPesan(tenantId, { info, message }, client) {
  if (!info || !message || info.isGroup) return; // Live Chat khusus chat pribadi, bukan grup

  const nomorWa = _nomorDariJid(info.chat);
  const arah = info.isFromMe ? "keluar" : "masuk";

  // FITUR Dukungan Gambar Masuk (sudah ada di era Baileys, dipertahankan
  // apa adanya -- cuma cara unduh bytes-nya yang beda, `downloadAny()`
  // whatsmeow-node mengembalikan PATH file temp, bukan Buffer langsung
  // seperti `downloadMediaMessage()` Baileys).
  if (message.imageMessage) {
    try {
      const filePath = await client.downloadAny(message);
      const buffer = fs.readFileSync(filePath);
      fs.unlink(filePath, () => {}); // file temp, bersihkan setelah dibaca (best-effort)
      console.log(`[tenant ${tenantId}] pesan gambar ${arah} dari/ke ${nomorWa} (${buffer.length} bytes)`);
      await backend.laporPesan(tenantId, {
        arah,
        nomor_wa: nomorWa,
        nama_kontak: null,
        jenis: "gambar",
        gambar_base64: buffer.toString("base64"),
        gambar_mimetype: message.imageMessage.mimetype || "image/jpeg",
        isi_teks: message.imageMessage.caption || null,
        baileys_msg_id: info.id,
        waktu_wa_epoch: info.timestamp || null,
      });
    } catch (e) {
      console.error(`[tenant ${tenantId}] gagal unduh/lapor pesan gambar:`, e.message);
    }
    return;
  }

  const teks = message.conversation || (message.extendedTextMessage && message.extendedTextMessage.text);
  if (!teks) return;

  console.log(`[tenant ${tenantId}] pesan ${arah} dari/ke ${nomorWa}: "${teks.slice(0, 50)}"`);

  try {
    await backend.laporPesan(tenantId, {
      arah,
      nomor_wa: nomorWa,
      // PERMINTAAN Owner (era Baileys, tidak berubah): tampilkan nomor HP
      // sebagai identitas kontak, BUKAN nama profil WhatsApp.
      nama_kontak: null,
      isi_teks: teks,
      baileys_msg_id: info.id,
      waktu_wa_epoch: info.timestamp || null,
    });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal lapor pesan:`, e.message);
  }
}

const app = express();
app.use(express.json());

app.get("/health", (req, res) => res.json({ ok: true }));

app.post("/tenant/:tenantId/connect", async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  try {
    await mulaiClient(tenantId);
    res.json({ ok: true });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal connect:`, e);
    res.status(500).json({ ok: false, error: String(e.message || e) });
  }
});

app.post("/tenant/:tenantId/kirim", async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  const client = clients.get(tenantId);
  if (!client) {
    return res.status(409).json({ ok: false, error: "Belum tersambung ke WhatsApp." });
  }
  const { nomor_wa, pesan, idempotency_key } = req.body || {};
  if (!nomor_wa || !pesan) {
    return res.status(422).json({ ok: false, error: "nomor_wa dan pesan wajib diisi." });
  }

  // Singleflight (TIDAK BERUBAH dari era Baileys, lihat deklarasi
  // _pesanTerkirimCache di atas): entry.promise DISIMPAN SEBELUM di-await --
  // percobaan ulang dengan key yang SAMA ikut `await` PROMISE YANG SAMA ini,
  // TIDAK memanggil sendMessage() baru.
  let entry = idempotency_key ? _pesanTerkirimCache.get(idempotency_key) : null;
  if (!entry) {
    entry = {
      promise: _resolveJidTujuan(client, nomor_wa).then((jidTujuan) => client.sendMessage(jidTujuan, { conversation: pesan })),
      waktu: Date.now(),
    };
    if (idempotency_key) _pesanTerkirimCache.set(idempotency_key, entry);
  }
  try {
    const hasil = await entry.promise;
    entry.waktu = Date.now(); // refresh TTL sejak SELESAI, bukan sejak mulai
    res.json({ ok: true, baileys_msg_id: hasil.id });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal kirim:`, e);
    if (idempotency_key) _pesanTerkirimCache.delete(idempotency_key);
    res.status(502).json({ ok: false, error: String(e.message || e) });
  }
});

app.post("/tenant/:tenantId/putuskan", async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  const client = clients.get(tenantId);
  if (client) {
    try { await client.logout(); } catch (e) { /* abaikan -- tetap lanjut bersihkan */ }
    try { client.close(); } catch (e) { /* abaikan */ }
    clients.delete(tenantId);
  }
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`baileys-service (whatsmeow-node) jalan di port ${PORT}`);
});

// BUGFIX (laporan Owner era Baileys, tetap relevan: setelah baileys-service
// di-deploy ulang, kirim & terima pesan error "tidak bisa terhubung"):
// `clients` Map di atas HANYA hidup di memori proses ini -- tiap kali proses
// restart (redeploy, crash, dst) Map-nya kosong lagi, padahal sesi tiap
// tenant tersimpan AMAN di database Postgres masing-masing. Dipanggil
// SEKALI saat proses baru boot -- whatsmeow-node otomatis memuat sesi yang
// sudah ada dari database tenant itu, TIDAK PERLU scan QR ulang.
async function _ambilTenantTersambungRetry() {
  const PERCOBAAN_MAKS = 8;
  const JEDA_MS = 15000;
  let errorTerakhir;
  for (let percobaan = 1; percobaan <= PERCOBAAN_MAKS; percobaan++) {
    try {
      return await backend.ambilTenantTersambung();
    } catch (e) {
      errorTerakhir = e;
      console.error(`Gagal ambil daftar tenant tersambung saat boot (percobaan ${percobaan}/${PERCOBAAN_MAKS}):`, e.message);
      if (percobaan < PERCOBAAN_MAKS) await new Promise((r) => setTimeout(r, JEDA_MS));
    }
  }
  throw errorTerakhir;
}

(async () => {
  let tenantIds;
  try {
    tenantIds = await _ambilTenantTersambungRetry();
  } catch (e) {
    console.error("Gagal ambil daftar tenant tersambung saat boot, menyerah:", e.message);
    return;
  }
  for (const tenantId of tenantIds) {
    console.log(`[tenant ${tenantId}] menyambung ulang otomatis setelah restart...`);
    mulaiClient(tenantId).catch((e) => {
      console.error(`[tenant ${tenantId}] gagal menyambung ulang otomatis:`, e.message);
    });
  }
})();
