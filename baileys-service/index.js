// index.js — FITUR Live Chat via WhatsApp Web sendiri (engine GOWA)
// =============================================================================
// Lihat docstring backend/app/live_chat_baileys_db.py untuk latar belakang &
// arsitektur lengkap (kenapa service terpisah ini ada, kenapa berdampingan
// dengan Fonnte bukan ganti total).
//
// MIGRASI DARI WHATSMEOW-NODE KE GOWA (keputusan Owner, lihat percakapan):
// whatsmeow-node (binding Node pihak ketiga) berhasil jalan normal, TAPI
// kontak ber-ID privasi "@lid" WhatsApp tetap pecah jadi 2 nomor & gagal
// kirim (kena rate-limit WhatsApp sendiri pada query internal "usync") --
// dikonfirmasi lewat pembacaan langsung source code: wrapper Node-nya TIDAK
// meneruskan field SenderAlt/RecipientAlt yang sebenarnya SUDAH ada di
// library Go whatsmeow. GOWA (go-whatsapp-web-multidevice) adalah REST
// server RESMI dari project whatsmeow itu sendiri -- diuji coba nyata di
// Render: device-add + QR + status "connected" semua berhasil, RAM ~26-31MB
// (lebih ringan dari whatsmeow-node ~37-52MB), DAN webhook-nya eksplisit
// mengekspos `from_lid`/`chat_lid` + sudah meresolve `from` ke nomor asli
// kalau LID store-nya tahu -- inilah perbaikan utama yang dicari.
//
// PERUBAHAN ARSITEKTUR PENTING (konsekuensi teknis, BUKAN pilihan bebas):
// GOWA BUKAN library yang di-embed seperti whatsmeow-node -- dia REST
// server Go yang jalan SENDIRI di proses terpisah (lihat start.sh: binary
// `/app/whatsapp rest` dijalankan di background, bind ke 127.0.0.1:3001,
// TIDAK PERNAH diekspos keluar container -- aman TANPA Basic Auth karena
// memang tidak bisa diakses dari luar). File ini (proses Node, bind ke
// $PORT -- INILAH yang Render expose keluar) jadi HTTP BRIDGE murni:
// memanggil REST API GOWA lewat loopback, dan menerima webhook balik dari
// GOWA di endpoint /webhook/gowa. Kontrak HTTP ke backend Python
// (/tenant/:id/*) TIDAK BERUBAH SAMA SEKALI dari migrasi sebelumnya.
//
// GOWA mengurus SEMUA device/tenant dalam SATU database Postgres (`DB_URI`,
// diisi dari WA_STORE_BASE_URL di start.sh) -- TIDAK ADA LAGI 1 database
// per tenant seperti whatsmeow-node (GOWA sendiri yang bikin tabelnya saat
// boot, tenant dibedakan lewat device_id = "tenant_<tenantId>"). `pg`
// dependency di Node DIHAPUS TOTAL -- tidak ada yang menggantikannya.
//
// REGRESI YANG TETAP DITERIMA (sudah diterima Owner sejak whatsmeow-node,
// TIDAK dicoba direstorasi di migrasi ini): fitur "Sinkronisasi Status
// Belum Dibaca" -- webhook events GOWA tidak mendokumentasikan event
// "chat ditandai dibaca di device lain" (cuma message.ack untuk status
// pesan TERKIRIM). Endpoint backend POST /api/internal/baileys/dibaca/
// {tenant_id} dibiarkan ada tapi SENGAJA tidak pernah dipanggil dari sini.

const express = require("express");
const crypto = require("crypto");

const backend = require("./backend-client");

const PORT = process.env.PORT || 3000;
const GOWA_BASE = "http://127.0.0.1:3001";
const WEBHOOK_SECRET = process.env.BAILEYS_INTERNAL_SECRET || "";
// BUGFIX (dibuktikan lewat uji coba nyata branch diagnostik claude/diag-
// gowa-test): GOWA tetap mewajibkan Basic Auth walau bind-nya loopback
// (dokumentasi resminya menyiratkan sebaliknya) -- kredensial ini TIDAK
// PERNAH keluar container (start.sh set APP_BASIC_AUTH dengan nilai yang
// sama, GOWA sendiri tidak pernah diekspos ke $PORT publik).
const GOWA_AUTH = "Basic " + Buffer.from(`internal:${WEBHOOK_SECRET}`).toString("base64");

function _deviceId(tenantId) {
  return `tenant_${tenantId}`;
}

// BUGFIX (dibuktikan lewat uji coba nyata branch diagnostik claude/diag-
// gowa-test): payload webhook GOWA ternyata TERBALIK dari asumsi awal --
// field top-level `device_id` berisi JID WhatsApp NYATA device itu (mis.
// "6282371348008@s.whatsapp.net"), BUKAN device_id yang kita set sendiri.
// Device_id kita ("tenant_<tenantId>") justru ada di field `session_id`.
function _tenantIdDariSessionId(sessionId) {
  const n = Number((sessionId || "").replace(/^tenant_/, ""));
  return Number.isFinite(n) ? n : null;
}

// BUGFIX (laporan Owner, era Baileys/whatsmeow-node: nomor WhatsApp yang
// tampil di Live Chat kadang tidak sesuai -- JID bisa menyertakan sufiks
// ":<device>" sebelum "@"): sama persis fallback yang sudah terbukti aman
// di 2 migrasi sebelumnya.
function _nomorDariJid(jid) {
  return (jid || "").split("@")[0].split(":")[0];
}

async function _gowaFetch(path, opts = {}) {
  opts.headers = { Authorization: GOWA_AUTH, ...(opts.headers || {}) };
  const r = await fetch(`${GOWA_BASE}${path}`, opts);
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    json = { _raw: text };
  }
  if (!r.ok) {
    const err = new Error(`GOWA ${path} HTTP ${r.status}: ${text}`);
    err.status = r.status;
    throw err;
  }
  return json;
}

function _webhookUrlSendiri() {
  return `http://127.0.0.1:${PORT}/webhook/gowa`;
}

// BUGFIX (dibuktikan lewat log produksi nyata: "Panic recovered in
// middleware: device tenant_4 already exists" + "QR context canceled
// while sending QR path"): GOWA PANIC (bukan sekadar balas error biasa)
// kalau POST /devices dipanggil untuk device_id yang SUDAH ada --
// sebelumnya fungsi ini asal POST lalu menelan errornya, cukup aman kalau
// cuma dipanggil sekali, TAPI jadi pemicu panic + merusak proses
// login/QR yang SEDANG berjalan kalau ada 2 percobaan /connect tumpang
// tindih (mis. Owner klik "Hubungkan" 2x karena request pertama lambat
// bangun dari tidur paket free Render). Cek dulu device-nya ADA atau
// TIDAK (GET, tidak memicu panic) -- POST HANYA kalau benar-benar belum
// ada.
//
// BUGFIX LANJUTAN (dibuktikan lewat log produksi nyata putaran
// berikutnya): device yang BELUM ADA ternyata dibalas GOWA dengan HTTP
// 500 (BUKAN 404 seperti dugaan awal dari OpenAPI spec resminya),
// pesannya "device not found" -- GOWA PANIC lagi untuk kasus ini
// (konsisten dengan panic di kasus "already exists" di atas, tampaknya
// endpoint GET /devices/:id pada versi GOWA ini memang panic untuk
// device_id yang tidak dikenal, bukan balas 404 bersih). Deteksi "belum
// ada" dari ISI PESAN error ("not found"), bukan dari kode status HTTP,
// supaya pengecekan ini TIDAK ikut rapuh kalau GOWA mengubah kode status
// di versi mendatang tapi pesannya tetap sama.
async function _pastikanDeviceAda(tenantId) {
  const id = _deviceId(tenantId);
  try {
    await _gowaFetch(`/devices/${id}`);
    return; // sudah ada, tidak perlu POST lagi
  } catch (e) {
    if (!/not found/i.test(e.message)) throw e; // error lain (mis. GOWA belum siap) -- jangan dipaksa lanjut
  }
  await _gowaFetch("/devices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      device_id: id,
      webhook_url: _webhookUrlSendiri(),
      webhook_secret: WEBHOOK_SECRET,
      webhook_events: "message,device.logged_out",
    }),
  });
}

// BUGFIX (sama root cause dengan di atas): kalau Owner klik "Hubungkan"
// lagi SEBELUM percobaan sebelumnya selesai (mis. menunggu GOWA bangun
// dari tidur ~50 detik), /tenant/:id/connect akan dipanggil backend 2x
// nyaris bersamaan untuk tenant yang SAMA -- tanpa guard ini, keduanya
// sama-sama coba ensure-device + login + ambil QR sendiri-sendiri,
// saling menyela proses GOWA yang satu sama lain (QR context ter-cancel).
// Map ini menyimpan promise percobaan yang SEDANG berjalan per tenant --
// percobaan susulan untuk tenant yang sama cukup numpang ke promise yang
// sama, tidak memulai proses baru.
const _connectSedangBerjalan = new Map(); // tenantId -> Promise

async function mulaiClient(tenantId) {
  if (_connectSedangBerjalan.has(tenantId)) {
    return _connectSedangBerjalan.get(tenantId);
  }
  const promise = _mulaiClientSekaliJalan(tenantId).finally(() => {
    _connectSedangBerjalan.delete(tenantId);
  });
  _connectSedangBerjalan.set(tenantId, promise);
  return promise;
}

async function _mulaiClientSekaliJalan(tenantId) {
  await _pastikanDeviceAda(tenantId);
  const id = _deviceId(tenantId);

  const login = await _gowaFetch(`/devices/${id}/login`);
  const qrResp = await fetch(login.results.qr_link, { headers: { Authorization: GOWA_AUTH } });
  const qrBuffer = Buffer.from(await qrResp.arrayBuffer());
  await backend
    .laporStatus(tenantId, "menunggu_scan", { qr_image_base64: qrBuffer.toString("base64") })
    .catch((e) => console.error(`[tenant ${tenantId}] gagal lapor status:`, e.message));

  _pollSampaiTersambung(tenantId);
}

// GOWA tidak punya event/webhook khusus "berhasil login setelah scan QR" --
// poll GET /devices/:id sampai benar-benar berpasangan.
//
// BUGFIX (dibuktikan lewat log + data produksi nyata: status "tersambung"
// langsung tertulis ~1 detik setelah device dibuat, nomor_tersambung
// kosong): `state` berubah jadi "connected" begitu GOWA selesai membuka
// koneksi websocket ke server WhatsApp -- yaitu SAAT QR SEDANG
// DITAMPILKAN, BUKAN setelah di-scan dan benar-benar berpasangan dengan
// nomor. Field `jid` HANYA terisi setelah pairing SUNGGUHAN selesai
// (dikonfirmasi dari field ini kosong "" pada laporan status palsu tadi)
// -- jadikan jid TERISI sebagai syarat WAJIB kedua, bukan cuma
// state === "connected" sendirian.
async function _pollSampaiTersambung(tenantId, percobaan = 0) {
  const PERCOBAAN_MAKS = 60; // ~2 menit (interval 2 detik)
  if (percobaan > PERCOBAAN_MAKS) return;
  try {
    const info = await _gowaFetch(`/devices/${_deviceId(tenantId)}`);
    const state = info && info.results && info.results.state;
    const jid = (info && info.results && info.results.jid) || "";
    if (state === "connected" && jid) {
      await backend
        .laporStatus(tenantId, "tersambung", { nomor_tersambung: _nomorDariJid(jid) })
        .catch((e) => console.error(`[tenant ${tenantId}] gagal lapor status:`, e.message));
      return;
    }
  } catch (e) {
    // GOWA belum siap/device belum ada -- coba lagi.
  }
  setTimeout(() => _pollSampaiTersambung(tenantId, percobaan + 1), 2000);
}

// BUGFIX (laporan Owner: Live Chat mengirim pesan ke customer ASLI
// berkali-kali untuk satu balasan yang sama, era Baileys): baileys_client.py
// di backend Python COBA LAGI endpoint /kirim kalau koneksi putus atau
// dapat 502/503. Pola singleflight ini TETAP DIPERTAHANKAN APA ADANYA di
// migrasi GOWA -- masalah & solusinya sama sekali tidak berubah cuma
// karena ganti engine WhatsApp di baliknya.
const _pesanTerkirimCache = new Map(); // idempotency_key -> { promise, waktu }
const _PESAN_CACHE_TTL_MS = 5 * 60 * 1000;
setInterval(() => {
  const batas = Date.now() - _PESAN_CACHE_TTL_MS;
  for (const [key, v] of _pesanTerkirimCache) {
    if (v.waktu < batas) _pesanTerkirimCache.delete(key);
  }
}, 60 * 1000);

const app = express();

app.get("/health", (req, res) => res.json({ ok: true }));

app.post("/tenant/:tenantId/connect", express.json(), async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  try {
    await mulaiClient(tenantId);
    res.json({ ok: true });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal connect:`, e.message);
    res.status(500).json({ ok: false, error: String(e.message || e) });
  }
});

app.post("/tenant/:tenantId/kirim", express.json(), async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  const { nomor_wa, pesan, idempotency_key } = req.body || {};
  if (!nomor_wa || !pesan) {
    return res.status(422).json({ ok: false, error: "nomor_wa dan pesan wajib diisi." });
  }

  let entry = idempotency_key ? _pesanTerkirimCache.get(idempotency_key) : null;
  if (!entry) {
    entry = {
      promise: _gowaFetch("/send/message", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-Id": _deviceId(tenantId) },
        body: JSON.stringify({ phone: `${nomor_wa}@s.whatsapp.net`, message: pesan }),
      }),
      waktu: Date.now(),
    };
    if (idempotency_key) _pesanTerkirimCache.set(idempotency_key, entry);
  }
  try {
    const hasil = await entry.promise;
    entry.waktu = Date.now(); // refresh TTL sejak SELESAI, bukan sejak mulai
    res.json({ ok: true, baileys_msg_id: hasil.results && hasil.results.message_id });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal kirim:`, e.message);
    if (idempotency_key) _pesanTerkirimCache.delete(idempotency_key);
    res.status(502).json({ ok: false, error: String(e.message || e) });
  }
});

app.post("/tenant/:tenantId/putuskan", async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  try {
    await _gowaFetch(`/devices/${_deviceId(tenantId)}/logout`, { method: "POST" });
  } catch (e) {
    // Best-effort -- tetap balas ok ke backend walau device sudah mati/
    // tidak ditemukan, sama pola kode lama.
  }
  res.json({ ok: true });
});

// Webhook masuk dari GOWA -- WAJIB express.raw() (bukan express.json())
// supaya bytes mentah body persis sama dengan yang ditandatangani GOWA
// sebelum di-parse (lihat docs/webhook-payload.md GOWA).
app.post("/webhook/gowa", express.raw({ type: "*/*", limit: "20mb" }), async (req, res) => {
  const sigHeader = req.headers["x-hub-signature-256"] || "";
  const expected = "sha256=" + crypto.createHmac("sha256", WEBHOOK_SECRET).update(req.body).digest("hex");
  let valid = false;
  try {
    valid = sigHeader.length === expected.length && crypto.timingSafeEqual(Buffer.from(sigHeader), Buffer.from(expected));
  } catch (e) {
    valid = false;
  }
  if (!valid) {
    console.error("[webhook] signature tidak valid, ditolak.");
    return res.status(403).json({ ok: false });
  }

  let body;
  try {
    body = JSON.parse(req.body.toString("utf8"));
  } catch (e) {
    return res.status(400).json({ ok: false });
  }
  res.json({ ok: true }); // balas cepat, proses async di bawah

  const tenantId = _tenantIdDariSessionId(body.session_id);
  if (tenantId === null) return;

  if (body.event === "device.logged_out") {
    await backend.laporStatus(tenantId, "terputus").catch(() => {});
    return;
  }

  if (body.event !== "message") return;
  const payload = body.payload || {};
  if (!payload.chat_id || payload.chat_id.endsWith("@g.us")) return; // Live Chat khusus chat pribadi, bukan grup

  try {
    await _teruskanPesan(tenantId, payload);
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal teruskan pesan:`, e.message);
  }
});

async function _teruskanPesan(tenantId, payload) {
  const nomorWa = _nomorDariJid(payload.chat_id);
  const arah = payload.is_from_me ? "keluar" : "masuk";
  // payload.timestamp dari GOWA berupa string RFC3339 (BEDA dari
  // whatsmeow-node yang sudah epoch number) -- WAJIB dikonversi di sini.
  const waktuEpoch = payload.timestamp ? Math.floor(new Date(payload.timestamp).getTime() / 1000) : null;

  // BUGFIX (dibuktikan lewat uji coba nyata branch diagnostik claude/diag-
  // gowa-test): `GET /message/:id/download` TERNYATA salah rute (balas
  // validasi punya endpoint send-message, bukan download) -- payload.image
  // di webhook sendiri SUDAH berupa path statis mentah (string, mis.
  // "statics/media/xxx.jfif"), persis pola qr_link yang terbukti jalan --
  // diambil LANGSUNG lewat path itu, bukan lewat endpoint /message/.
  if (payload.image) {
    try {
      const r = await fetch(`${GOWA_BASE}/${payload.image}`, {
        headers: { Authorization: GOWA_AUTH },
      });
      if (!r.ok) throw new Error(`download HTTP ${r.status}`);
      const mimetype = (payload.media_info && payload.media_info.mime_type) || r.headers.get("content-type") || "image/jpeg";
      const buffer = Buffer.from(await r.arrayBuffer());
      console.log(`[tenant ${tenantId}] pesan gambar ${arah} dari/ke ${nomorWa} (${buffer.length} bytes)`);
      await backend.laporPesan(tenantId, {
        arah,
        nomor_wa: nomorWa,
        nama_kontak: null,
        jenis: "gambar",
        gambar_base64: buffer.toString("base64"),
        gambar_mimetype: mimetype,
        isi_teks: payload.caption || null,
        baileys_msg_id: payload.id,
        waktu_wa_epoch: waktuEpoch,
      });
    } catch (e) {
      console.error(`[tenant ${tenantId}] gagal unduh/lapor pesan gambar:`, e.message);
    }
    return;
  }

  const teks = payload.body;
  if (!teks) return;

  console.log(`[tenant ${tenantId}] pesan ${arah} dari/ke ${nomorWa}: "${teks.slice(0, 50)}"`);
  await backend
    .laporPesan(tenantId, {
      arah,
      nomor_wa: nomorWa,
      // PERMINTAAN Owner (tidak berubah lintas migrasi): tampilkan nomor
      // HP sebagai identitas kontak, BUKAN nama profil WhatsApp.
      nama_kontak: null,
      isi_teks: teks,
      baileys_msg_id: payload.id,
      waktu_wa_epoch: waktuEpoch,
    })
    .catch((e) => console.error(`[tenant ${tenantId}] gagal lapor pesan:`, e.message));
}

// DIAGNOSTIK SEMENTARA (branch claude/diag-gowa-registry-test, JANGAN merge ke
// cabang lain) -- proxy mentah ke GOWA supaya bisa diperiksa langsung dari
// luar lewat curl, dijaga header rahasia supaya tidak terbuka untuk umum.
app.all("/debug/gowa/*", express.json(), async (req, res) => {
  if (req.headers["x-debug-secret"] !== WEBHOOK_SECRET) return res.status(403).json({ ok: false });
  const path = req.path.replace(/^\/debug\/gowa/, "");
  try {
    const json = await _gowaFetch(path, {
      method: req.method,
      headers: { "Content-Type": "application/json" },
      body: ["GET", "HEAD"].includes(req.method) ? undefined : JSON.stringify(req.body || {}),
    });
    res.json(json);
  } catch (e) {
    res.status(e.status || 500).json({ ok: false, error: e.message });
  }
});

app.listen(PORT, () => {
  console.log(`baileys-service (GOWA) jalan di port ${PORT}`);
});

// DIAGNOSTIK SEMENTARA (branch claude/diag-gowa-registry-test, JANGAN merge):
// self-test otomatis saat boot -- TIDAK butuh curl dari luar sama sekali,
// semua panggilan GOWA lewat loopback yang SUDAH terbukti bisa diakses dari
// index.js produksi, hasilnya ditulis ke console.log (dibaca lewat Render
// list_logs). Device_id tetap ("diag1") supaya percobaan BERIKUTNYA
// (restart container) murni mengecek APAKAH device yang SAMA masih
// dikenali GOWA, bukan membuat device baru lagi.
(async () => {
  await new Promise((r) => setTimeout(r, 4000)); // beri waktu GOWA selesai listen
  const tag = "[DIAG-SELFTEST]";
  try {
    console.log(tag, "GET /devices (list) di awal boot:", JSON.stringify(await _gowaFetch("/devices")));
  } catch (e) {
    console.log(tag, "GET /devices (list) gagal:", e.message);
  }
  try {
    console.log(tag, "GET / (root, cek versi/info):", JSON.stringify(await _gowaFetch("/")));
  } catch (e) {
    console.log(tag, "GET / gagal:", e.message);
  }
  try {
    console.log(tag, "GET /app/info:", JSON.stringify(await _gowaFetch("/app/info")));
  } catch (e) {
    console.log(tag, "GET /app/info gagal:", e.message);
  }
  try {
    await _pastikanDeviceAda("diag1");
    console.log(tag, "_pastikanDeviceAda('diag1') SUKSES (device_id GOWA: tenant_diag1)");
  } catch (e) {
    console.log(tag, "_pastikanDeviceAda('diag1') GAGAL:", e.message);
  }
  try {
    console.log(tag, "GET /devices/tenant_diag1 setelah dibuat:", JSON.stringify(await _gowaFetch("/devices/tenant_diag1")));
  } catch (e) {
    console.log(tag, "GET /devices/tenant_diag1 gagal:", e.message);
  }
  try {
    console.log(tag, "GET /devices (list) di akhir boot:", JSON.stringify(await _gowaFetch("/devices")));
  } catch (e) {
    console.log(tag, "GET /devices (list) akhir gagal:", e.message);
  }
})();

// BUGFIX (laporan Owner, tetap relevan lintas migrasi: setelah
// baileys-service di-deploy ulang, kirim & terima pesan error "tidak bisa
// terhubung"): device yang sudah login TIDAK PERLU scan QR ulang -- sesi
// tersimpan aman di DB_URI Postgres GOWA. Dipanggil SEKALI saat proses
// baru boot: reconnect (best-effort, device sudah ada dari sesi
// sebelumnya) + re-assert webhook URL/secret (jaga-jaga kalau container
// Node restart tapi GOWA-nya reuse state lama), BUKAN memanggil
// mulaiClient() penuh (itu akan minta QR baru).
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
    (async () => {
      const id = _deviceId(tenantId);
      try {
        await _gowaFetch(`/devices/${id}/reconnect`, { method: "POST" });
      } catch (e) {
        // best-effort
      }
      try {
        await _gowaFetch(`/devices/${id}/webhook`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            webhook_url: _webhookUrlSendiri(),
            webhook_secret: WEBHOOK_SECRET,
            webhook_events: "message,device.logged_out",
          }),
        });
      } catch (e) {
        console.error(`[tenant ${tenantId}] gagal re-assert webhook saat boot:`, e.message);
      }
    })().catch((e) => console.error(`[tenant ${tenantId}] gagal menyambung ulang otomatis:`, e.message));
  }
})();
