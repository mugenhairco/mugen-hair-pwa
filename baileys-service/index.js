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

const backendAsli = require("./backend-client");
const { parseAck } = require("./ack");
const { bacaKonfigurasi, buatPenahan, buatPembilas } = require("./penahan");

// FITUR BARU Jendela Malam (PERMINTAAN Owner): di jam malam (default 22.00-07.00 WIB, env LIVE_CHAT_JENDELA_MALAM,
// "off" = mati) SELAMA TIDAK ADA aplikasi yang dipakai, laporan pesan/status centang ke backend DITAHAN di memori
// (tidak membangunkan database Neon tiap kejadian), lalu dikirim sekaligus saat jendela berakhir atau saat backend
// memberi tahu ada yang membuka aplikasi (POST /tenant/:id/aktif). Di luar jendela malam TIDAK ada perubahan.
// Detail & alasan: penahan.js. Hanya laporPesan/laporAck/mediaBoleh yang ditahan -- status sambung/putus, sinkron
// kontak di luar jendela, dst tetap langsung.
const penahan = buatPenahan({ konfigurasi: bacaKonfigurasi(process.env.LIVE_CHAT_JENDELA_MALAM) });
const backend = {
  ...backendAsli,
  async laporPesan(tenantId, body) {
    if (penahan.harusTahan(tenantId) && penahan.tambah(tenantId, "pesan", body)) return; // ditahan
    return backendAsli.laporPesan(tenantId, body);
  },
  async laporAck(tenantId, body) {
    if (penahan.harusTahan(tenantId) && penahan.tambah(tenantId, "ack", body)) return; // ditahan
    return backendAsli.laporAck(tenantId, body);
  },
  async mediaBoleh(tenantId) {
    // Cek kuota media memanggil backend (database) -- saat ditahan dianggap boleh; backend memeriksa ulang kuota
    // sendiri begitu pesannya dikirim sungguhan (lihat live_chat_baileys.py: media_boleh() saat menyimpan).
    if (penahan.harusTahan(tenantId)) return true;
    return backendAsli.mediaBoleh(tenantId);
  },
};

// Kirim semua laporan yang tertahan untuk tenant ini (logika & alasan: penahan.js::buatPembilas()).
const _bilasAntrean = buatPembilas({ penahan, backend: backendAsli });
// Jendela malam berakhir (atau aplikasi aktif) -> bilas. Tidak ada panggilan jaringan kalau antrean kosong.
setInterval(() => {
  for (const tenantId of penahan.siapKirim()) {
    _bilasAntrean(tenantId).catch((e) => console.error("Bilas antrean gagal:", e.message));
  }
}, 60 * 1000);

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

// SOLUSI B (investigasi nyata baca source Go GOWA, repo aldinokemal/
// go-whatsapp-web-multidevice -- BUKAN dugaan): device_id custom kita
// ("tenant_<id>") disimpan GOWA cuma di file SQLite lokal yang hardcode
// (`src/config/settings.go`: `ChatStorageURI = "file:storages/
// chatstorage.db"`, TIDAK ADA env var/flag untuk override -- sudah grep
// SELURUH source, tidak ketemu) -- hilang TOTAL tiap container restart,
// beda dari sesi WhatsApp asli (whatsmeow, lewat DB_URI kita ke Postgres,
// SUDAH persisten terbukti). TAPI dari `device_manager.go::
// LoadExistingDevices()`: begitu boot, GOWA tetap me-resume sesi lama itu
// dari Postgres (fungsi whatsmeow `GetAllDevices()`) dan mendaftarkannya
// ke struktur device yang SAMA yang dibaca `GET /devices` -- cuma dengan
// ID = JID aslinya (`instance.ID()`, dikonfirmasi jadi nilai `session_id`
// webhook juga, lihat `event_device.go:118`), BUKAN "tenant_<id>" lagi
// (karena tidak ada slot registry "tenant_<id>" untuk dicocokkan -- slot
// itu yang hilang, bukan sesinya). Jadi sesi lama TETAP HIDUP & BISA
// dipakai lagi, device_id-nya saja yang berubah -- `_deviceIdTenant`/
// `_tenantDeviceId` di bawah menyimpan pemetaan BARU ini di memori
// (ditemukan ulang tiap boot lewat `GET /devices`, lihat boot-time
// reconnect di bagian bawah file), dipakai menggantikan `_deviceId()`
// polos di semua operasi SETELAH koneksi awal (kirim pesan, putuskan,
// routing webhook masuk) supaya TIDAK perlu scan QR ulang padahal
// sesinya sendiri masih valid.
const _deviceIdTenant = new Map(); // tenantId -> device_id GOWA yang SEDANG berlaku
const _tenantDeviceId = new Map(); // device_id GOWA -> tenantId (kebalikannya, untuk webhook masuk)

function _idDeviceSaatIni(tenantId) {
  return _deviceIdTenant.get(tenantId) || _deviceId(tenantId);
}

function _pasangRemapDevice(tenantId, idGowaAsli) {
  _lepasRemapDevice(tenantId);
  _deviceIdTenant.set(tenantId, idGowaAsli);
  _tenantDeviceId.set(idGowaAsli, tenantId);
}

function _lepasRemapDevice(tenantId) {
  const idLama = _deviceIdTenant.get(tenantId);
  if (idLama) _tenantDeviceId.delete(idLama);
  _deviceIdTenant.delete(tenantId);
}

// BUGFIX (dibuktikan lewat uji coba nyata branch diagnostik claude/diag-
// gowa-test, waktu itu): payload webhook GOWA SEMPAT terbalik dari asumsi
// awal -- field top-level `device_id` berisi JID WhatsApp NYATA device itu,
// device_id yang kita set sendiri ("tenant_<tenantId>") justru ada di
// field `session_id`.
//
// BUGFIX LANJUTAN (laporan Owner, produksi nyata: pesan masuk SEMUA
// tersimpan di "tenant 0" alih-alih tenant yang benar, persis setelah
// pencarian ulang device pasca-restart akhirnya berhasil -- lihat PR GET
// /devices results.data): image dasar `:latest` naik versi LAGI --
// payload webhook SEKARANG malah kembali ke penamaan "wajar": `device_id`
// = device_id custom kita (`tenant_<id>`, atau JID kalau sudah di-remap),
// field `session_id` SUDAH TIDAK ADA SAMA SEKALI (dikonfirmasi lewat
// docs/webhook-payload.md proyek GOWA) -- device JID sendiri sekarang
// field TERPISAH `device_jid`. Akibatnya `body.session_id` SELALU
// undefined -> `Number("")` == 0 (bukan NaN, gotcha JS) -> SEMUA pesan
// masuk/keluar lolos sebagai tenant_id=0 (bukan error keras, makanya
// tidak pernah ketahuan lewat log error -- tersimpan diam-diam ke tenant
// yang tidak pernah ada). Diperbaiki DUA arah: pakai `body.device_id`
// (bukan `session_id` lagi), DAN fungsi ini sekarang menolak string
// kosong/undefined secara eksplisit (return null) alih-alih diam-diam
// jadi 0 -- supaya kalau field ini berubah nama LAGI di masa depan,
// gagalnya jelas ("pesan tidak diproses sama sekali", mudah ketahuan)
// bukan nyasar ke tenant_id palsu lagi.
function _tenantIdDariSessionId(sessionId) {
  if (_tenantDeviceId.has(sessionId)) return _tenantDeviceId.get(sessionId);
  if (!sessionId) return null;
  const n = Number(sessionId.replace(/^tenant_/, ""));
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
      webhook_events: "message,message.ack,device.logged_out",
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
  // Pairing BARU dari nol (klik "Hubungkan") -- lepas remap lama kalau ada
  // (lihat catatan _deviceIdTenant di atas), device_id konvensi "tenant_
  // <id>" dipakai lagi mulai dari sini.
  _lepasRemapDevice(tenantId);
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
      _sinkronKontak(tenantId); // fire-and-forget, lihat docstring fungsinya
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
  const { nomor_wa, pesan, idempotency_key, reply_message_id } = req.body || {};
  if (!nomor_wa || !pesan) {
    return res.status(422).json({ ok: false, error: "nomor_wa dan pesan wajib diisi." });
  }

  let entry = idempotency_key ? _pesanTerkirimCache.get(idempotency_key) : null;
  if (!entry) {
    // FITUR BARU Reply WhatsApp (PERMINTAAN Owner): `reply_message_id`
    // opsional (ID WhatsApp dari pesan yang dibalas, lihat backend/app/
    // baileys_client.py) -- GOWA sendiri yang menyusun kutipan native
    // WhatsApp dari ID ini (lihat docs/webhook-payload.md GOWA), kita
    // tidak perlu tahu isi pesan aslinya di sini sama sekali.
    const bodyKirim = { phone: `${nomor_wa}@s.whatsapp.net`, message: pesan };
    if (reply_message_id) bodyKirim.reply_message_id = reply_message_id;
    entry = {
      // Solusi B: pakai ID GOWA yang SEDANG berlaku (hasil remap pasca-restart
      // kalau ada), bukan konvensi "tenant_<id>" mentah -- lihat catatan
      // _deviceIdTenant di atas.
      promise: _gowaFetch("/send/message", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-Id": _idDeviceSaatIni(tenantId) },
        body: JSON.stringify(bodyKirim),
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

// FITUR BARU Kirim File (foto / PDF / Excel): badan biner mentah + metadata di query string
// (hemat bandwidth dibanding base64). `idempotency_key` mencegah kirim ganda saat backend
// mengulang permintaan (pola sama dengan /kirim). GOWA: POST /send/image (field `image`) atau
// POST /send/file (field `file`), multipart.
app.post("/tenant/:tenantId/kirim-media", express.raw({ type: "*/*", limit: "12mb" }), async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  const { nomor_wa, nama_file, mimetype, jenis, idempotency_key } = req.query || {};
  if (!nomor_wa || !nama_file || !Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(422).json({ ok: false, error: "nomor_wa, nama_file, dan isi file wajib diisi." });
  }
  let entry = idempotency_key ? _pesanTerkirimCache.get(idempotency_key) : null;
  if (!entry) {
    const form = new FormData();
    form.append("phone", `${nomor_wa}@s.whatsapp.net`);
    const blob = new Blob([req.body], { type: String(mimetype || "application/octet-stream") });
    const gambar = jenis === "gambar";
    form.append(gambar ? "image" : "file", blob, String(nama_file));
    entry = {
      promise: _gowaFetch(gambar ? "/send/image" : "/send/file", {
        method: "POST",
        headers: { "X-Device-Id": _idDeviceSaatIni(tenantId) }, // Content-Type multipart diisi fetch sendiri
        body: form,
      }),
      waktu: Date.now(),
    };
    if (idempotency_key) _pesanTerkirimCache.set(idempotency_key, entry);
  }
  try {
    const hasil = await entry.promise;
    entry.waktu = Date.now();
    const id = hasil.results && hasil.results.message_id;
    if (!id) throw new Error("GOWA tidak mengembalikan message_id: " + JSON.stringify(hasil).slice(0, 200));
    res.json({ ok: true, baileys_msg_id: id });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal kirim media:`, e.message);
    if (idempotency_key) _pesanTerkirimCache.delete(idempotency_key);
    res.status(502).json({ ok: false, error: String(e.message || e) });
  }
});

app.post("/tenant/:tenantId/putuskan", async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  try {
    await _gowaFetch(`/devices/${_idDeviceSaatIni(tenantId)}/logout`, { method: "POST" });
  } catch (e) {
    // Best-effort -- tetap balas ok ke backend walau device sudah mati/
    // tidak ditemukan, sama pola kode lama.
  }
  _lepasRemapDevice(tenantId); // slate bersih -- connect berikutnya pakai device_id konvensi lagi
  res.json({ ok: true });
});

// Dipanggil backend (live_chat_jendela.py) saat ada yang memakai Live Chat di jam malam: dari sini sampai beberapa
// menit ke depan laporan diteruskan langsung, dan antrean yang tertahan dibilas SEKARANG.
app.post("/tenant/:tenantId/aktif", (req, res) => {
  const tenantId = Number(req.params.tenantId);
  penahan.tandaiAktif(tenantId);
  _bilasAntrean(tenantId).catch((e) => console.error("Bilas antrean gagal:", e.message));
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

  // BUGFIX: field ini BERNAMA `device_id` di payload webhook GOWA versi
  // sekarang (BUKAN `session_id` lagi) -- lihat komentar panjang di
  // _tenantIdDariSessionId() di atas.
  const tenantId = _tenantIdDariSessionId(body.device_id);
  if (tenantId === null) return;

  if (body.event === "device.logged_out") {
    _lepasRemapDevice(tenantId); // device benar2 dicabut -- bersihkan remap, jangan nyangkut di memori
    await backend.laporStatus(tenantId, "terputus").catch(() => {});
    return;
  }

  // FITUR BARU Status Kirim ala WhatsApp (Tahap 2): kabar pesan KELUAR sudah masuk ke penerima
  // ("diterima", centang 2) atau dibaca ("dibaca", centang 2 biru). Cuplikan payload MENTAH dicatat
  // (di sini dan di log backend) karena bentuk aslinya belum terverifikasi -- lihat ack.js.
  if (body.event === "message.ack") {
    const mentah = JSON.stringify(body.payload || {}).slice(0, 300);
    const ack = parseAck(body.payload);
    if (!ack) {
      console.log(`[tenant ${tenantId}] ack diabaikan: ${mentah}`);
      return;
    }
    console.log(`[tenant ${tenantId}] ack ${ack.status} (${ack.ids.length} pesan): ${mentah}`);
    await backend
      .laporAck(tenantId, { baileys_msg_ids: ack.ids, status: ack.status, raw: mentah })
      .catch((e) => console.error(`[tenant ${tenantId}] gagal lapor ack:`, e.message));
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

const _DOKUMEN_DIDUKUNG = { pdf: "application/pdf", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
const _DOKUMEN_MAKS_BYTES = 5 * 1024 * 1024;
const _GAMBAR_MAKS_BYTES = 10 * 1024 * 1024; // sama dengan MAKS_UKURAN_GAMBAR_BYTES di backend (live_chat_db.py)

// Dokumen (PDF/Excel) dari pelanggan: unduh dari GOWA lewat path statis di webhook (pola sama dengan gambar),
// lalu teruskan ke backend. Nama field di payload GOWA BELUM terverifikasi -- beberapa kemungkinan dicoba.
async function _teruskanDokumen(tenantId, payload, nomorWa, waktuEpoch, kirimKeterangan) {
  const info = payload.media_info || {};
  const path = typeof payload.document === "string" ? payload.document : null;
  const nama = String(info.file_name || info.filename || payload.file_name || payload.filename || payload.document_name ||
    (path ? path.split("/").pop() : "") || "dokumen");
  const ext = (nama.includes(".") ? nama.split(".").pop() : "").toLowerCase()
    || Object.keys(_DOKUMEN_DIDUKUNG).find((k) => _DOKUMEN_DIDUKUNG[k] === info.mime_type) || "";
  const ukuranInfo = Number(info.file_length || info.size || payload.file_length || 0);
  const pesanTolak = "Pelanggan mengirim file yang tidak dapat ditampilkan di Live Chat (hanya foto, PDF, dan Excel, maksimal 5 MB). Buka di WhatsApp untuk melihatnya.";
  if (!path || !_DOKUMEN_DIDUKUNG[ext] || (ukuranInfo && ukuranInfo > _DOKUMEN_MAKS_BYTES)) {
    console.log(`[tenant ${tenantId}] dokumen dilewati: nama=${nama} ext=${ext} ukuran=${ukuranInfo}`);
    await kirimKeterangan(pesanTolak);
    return;
  }
  try {
    const r = await fetch(`${GOWA_BASE}/${path}`, { headers: { Authorization: GOWA_AUTH } });
    if (!r.ok) throw new Error(`download HTTP ${r.status}`);
    const buffer = Buffer.from(await r.arrayBuffer());
    if (buffer.length > _DOKUMEN_MAKS_BYTES) {
      await kirimKeterangan(pesanTolak);
      return;
    }
    console.log(`[tenant ${tenantId}] dokumen masuk dari ${nomorWa}: ${nama} (${buffer.length} bytes)`);
    await backend.laporPesan(tenantId, {
      arah: "masuk",
      nomor_wa: nomorWa,
      nama_kontak: null,
      jenis: "dokumen",
      file_base64: buffer.toString("base64"),
      file_mimetype: info.mime_type || _DOKUMEN_DIDUKUNG[ext],
      file_nama: nama,
      isi_teks: payload.caption || null,
      baileys_msg_id: payload.id,
      waktu_wa_epoch: waktuEpoch,
      balas_ke_baileys_msg_id: payload.replied_to_id || null,
      balas_ke_teks_fallback: payload.quoted_body || null,
    });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal unduh/lapor dokumen:`, e.message);
  }
}

// FITUR BARU Terima Stiker: stiker WhatsApp (WebP kecil) diunduh dari GOWA lewat path statis (pola sama
// dengan foto) lalu diteruskan APA ADANYA ke backend. Bentuk field `sticker` di payload GOWA belum
// terverifikasi (diduga string path seperti `image`) -- dibuat defensif; kalau gagal, staf tetap diberi
// keterangan supaya stiker pelanggan tidak hilang tanpa jejak.
const _STIKER_MAKS_BYTES = 1024 * 1024; // sama dengan MAKS_UKURAN_STIKER_BYTES di backend (live_chat_db.py)
function _pathStiker(v) {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") return v.path || v.url || v.media_path || null;
  return null;
}
async function _teruskanStiker(tenantId, payload, nomorWa, waktuEpoch, kirimKeterangan) {
  const ket = "Pelanggan mengirim stiker yang tidak dapat ditampilkan. Buka di WhatsApp untuk melihatnya.";
  try {
    const path = _pathStiker(payload.sticker);
    if (!path) { await kirimKeterangan(ket); return; }
    const r = await fetch(`${GOWA_BASE}/${path}`, { headers: { Authorization: GOWA_AUTH } });
    if (!r.ok) throw new Error(`download HTTP ${r.status}`);
    const buffer = Buffer.from(await r.arrayBuffer());
    if (buffer.length > _STIKER_MAKS_BYTES) { await kirimKeterangan(ket); return; }
    console.log(`[tenant ${tenantId}] stiker masuk dari ${nomorWa} (${buffer.length} bytes)`);
    await backend.laporPesan(tenantId, {
      arah: "masuk",
      nomor_wa: nomorWa,
      nama_kontak: null,
      jenis: "stiker",
      gambar_base64: buffer.toString("base64"),
      gambar_mimetype: "image/webp",
      baileys_msg_id: payload.id,
      waktu_wa_epoch: waktuEpoch,
      balas_ke_baileys_msg_id: payload.replied_to_id || null,
      balas_ke_teks_fallback: payload.quoted_body || null,
    });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal unduh/lapor stiker:`, e.message);
    await kirimKeterangan(ket);
  }
}

async function _teruskanPesan(tenantId, payload) {
  const nomorWa = _nomorDariJid(payload.chat_id);
  const arah = payload.is_from_me ? "keluar" : "masuk";
  // payload.timestamp dari GOWA berupa string RFC3339 (BEDA dari
  // whatsmeow-node yang sudah epoch number) -- WAJIB dikonversi di sini.
  const waktuEpoch = payload.timestamp ? Math.floor(new Date(payload.timestamp).getTime() / 1000) : null;

  // FITUR BARU Kirim/Terima File: media yang KELUAR (dikirim dari Rivoir sendiri atau dari HP toko)
  // tidak perlu diunduh lagi -- Rivoir sudah menyimpannya saat mengirim, dan backend memang
  // mengabaikan gambar/dokumen arah 'keluar' dari webhook. Menghemat bandwidth.
  const adaMedia = !!(payload.image || payload.document || payload.audio || payload.video || payload.sticker);
  if (adaMedia && arah === "keluar") return;

  // Pesan masuk berisi media tak dikenal/tidak didukung -> cukup keterangan di percakapan (tanpa unduh).
  const kirimKeterangan = (teks) =>
    backend
      .laporPesan(tenantId, { arah: "masuk", nomor_wa: nomorWa, nama_kontak: null, jenis: "media_ditolak", isi_teks: teks, baileys_msg_id: payload.id, waktu_wa_epoch: waktuEpoch })
      .catch((e) => console.error(`[tenant ${tenantId}] gagal lapor keterangan media:`, e.message));

  if (adaMedia) {
    // Format payload dokumen/audio/video dari GOWA belum terverifikasi -- catat bentuknya untuk diagnosis.
    console.log(`[tenant ${tenantId}] media masuk, field=${Object.keys(payload).join(",")} info=${JSON.stringify(payload.media_info || {}).slice(0, 200)}`);
    // Kuota media bulanan: kalau habis, JANGAN unduh -- cukup keterangan di percakapan.
    if (!(await backend.mediaBoleh(tenantId))) {
      await backend
        .laporPesan(tenantId, { arah: "masuk", nomor_wa: nomorWa, nama_kontak: null, jenis: "media_ditolak", baileys_msg_id: payload.id, waktu_wa_epoch: waktuEpoch })
        .catch((e) => console.error(`[tenant ${tenantId}] gagal lapor media ditolak:`, e.message));
      return;
    }
  }

  if (!payload.image && payload.document) {
    await _teruskanDokumen(tenantId, payload, nomorWa, waktuEpoch, kirimKeterangan);
    return;
  }
  if (!payload.image && payload.sticker) {
    await _teruskanStiker(tenantId, payload, nomorWa, waktuEpoch, kirimKeterangan);
    return;
  }
  if (!payload.image && payload.audio) {
    await kirimKeterangan("Pelanggan mengirim pesan suara. Buka di WhatsApp untuk mendengarkannya.");
    return;
  }
  if (!payload.image && payload.video) {
    await kirimKeterangan("Pelanggan mengirim video. Buka di WhatsApp untuk melihatnya.");
    return;
  }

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
      // Foto di atas 10 MB tidak dikirim ke backend (hemat bandwidth keluar & memori; backend memang menolaknya).
      if (buffer.length > _GAMBAR_MAKS_BYTES) {
        console.log(`[tenant ${tenantId}] foto ${buffer.length} bytes melebihi batas, tidak diteruskan`);
        await kirimKeterangan("Pelanggan mengirim foto yang terlalu besar untuk ditampilkan di Live Chat (maksimal 10 MB). Buka di WhatsApp untuk melihatnya.");
        return;
      }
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
        // FITUR BARU Reply WhatsApp (PERMINTAAN Owner): field webhook GOWA
        // sendiri kalau pesan INI SENDIRI adalah balasan atas pesan lain --
        // lihat docs/webhook-payload.md GOWA & live_chat_db.py::resolve_
        // balas_ke(). undefined/tidak ada kalau bukan balasan -- backend
        // menerimanya sebagai None lewat Pydantic Optional.
        balas_ke_baileys_msg_id: payload.replied_to_id || null,
        balas_ke_teks_fallback: payload.quoted_body || null,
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
      // FITUR BARU Reply WhatsApp (PERMINTAAN Owner) -- lihat komentar
      // sejenis di cabang gambar di atas.
      balas_ke_baileys_msg_id: payload.replied_to_id || null,
      balas_ke_teks_fallback: payload.quoted_body || null,
    })
    .catch((e) => console.error(`[tenant ${tenantId}] gagal lapor pesan:`, e.message));
}

app.listen(PORT, () => {
  console.log(`baileys-service (GOWA) jalan di port ${PORT}`);
});

// BUGFIX (laporan Owner, tetap relevan lintas migrasi: setelah
// baileys-service di-deploy ulang, kirim & terima pesan error "tidak bisa
// terhubung"): device yang sudah login TIDAK PERLU scan QR ulang -- sesi
// tersimpan aman di DB_URI Postgres GOWA. Dipanggil SEKALI saat proses
// baru boot untuk tiap tenant yang sebelumnya 'tersambung'.
//
// SOLUSI B (investigasi nyata baca source Go GOWA -- lihat catatan
// panjang di _deviceIdTenant/device manager di atas file ini): device_id
// custom kita ("tenant_<id>") SELALU hilang tiap restart (registry-nya
// cuma SQLite lokal, hardcode, tidak ada cara arahkan ke Postgres) --
// tapi sesi WhatsApp aslinya (whatsmeow, lewat DB_URI kita ke Postgres)
// TETAP auto-reconnect sendiri oleh GOWA, cuma dengan ID BARU (JID asli,
// BUKAN "tenant_<id>" lagi). Jadi alur boot sekarang:
//   1. Coba /reconnect dengan ID konvensi dulu (jaga-jaga kalau registry
//      KEBETULAN tidak hilang, mis. proses Node restart tapi container
//      GOWA-nya tidak) -- kalau sukses, selesai.
//   2. Kalau gagal "not found": cari ulang device yang BENAR lewat
//      GET /devices, cocokkan nomor HP-nya dengan `nomor_tersambung` yang
//      SUDAH tersimpan di backend kita -- kalau ketemu, pasang remap
//      (_pasangRemapDevice) dan pakai ID itu untuk SEMUA operasi
//      berikutnya (kirim pesan, webhook masuk, dst, lihat _idDeviceSaatIni/
//      _tenantIdDariSessionId). TIDAK scan QR baru, TIDAK buat device
//      baru -- device yang GOWA buat otomatis itu DIPAKAI, bukan diganti.
//   3. Kalau TIDAK ketemu sama sekali di GET /devices (sesi memang benar2
//      sudah tidak ada di GOWA, bukan cuma device_id-nya yang hilang) --
//      BARU lapor 'terputus' ke backend, supaya Owner tahu harus klik
//      "Hubungkan" (scan QR baru benar-benar diperlukan di kasus ini).
// Re-assert webhook URL/secret dilakukan di kedua kasus sukses (1 & 2),
// jaga-jaga webhook lama tidak terbawa restart.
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

// FITUR Nama Kontak Live Chat (PERMINTAAN Owner, REVISI setelah investigasi
// 2026-12-03 -- lihat PR terkait): ambil daftar kontak tersimpan di HP toko
// (address book) lewat GOWA GET /user/my/contacts/detailed, BUKAN /user/
// my/contacts biasa. Dibuktikan langsung dari source code whatsmeow +
// endpoint diagnostik produksi: /contacts BIASA menggabungkan FullName
// (address book) dengan PushName/BusinessName (nama profil yang CUSTOMER
// set sendiri, ditulis whatsmeow setiap kali pesan masuk -- user.go::
// updatePushName()) sebagai fallback kalau FullName kosong -- itu bug-nya,
// nama profil pelanggan ikut tersimpan seolah nama kontak toko. /detailed
// mengembalikan full_name/first_name (HANYA dari mutasi app-state "contact",
// appstate.go -- sinkronisasi address book sungguhan) TERPISAH dari push_
// name/business_name -- kita HARUS pakai full_name/first_name SAJA, tidak
// pernah fallback ke keduanya.
//
// Filter jid JUGA diperketat: hanya terima "@s.whatsapp.net" (nomor
// telepon asli). JID "@lid" (identifier privasi WhatsApp) SENGAJA dibuang
// total, TIDAK pernah diubah jadi "nomor" via _nomorDariJid() -- dibuktikan
// dari komentar source GOWA sendiri (buildDetailedContacts(), device_
// manager.go): "a phone number is never derived from a LID". Mengubah LID
// mentah jadi nomor_wa dulu menghasilkan ratusan baris sampah di live_chat_
// kontak_meta (lihat investigasi "LID jadi nomor sembarangan").
//
// Best-effort TOTAL -- dipanggil "fire and forget" (tidak pernah menunda/
// menggagalkan alur sambung/pesan yang memanggilnya), gagal di sini cukup
// dicatat di log.
async function _sinkronKontak(tenantId, percobaan = 0) {
  if (percobaan > 0) console.log(`[tenant ${tenantId}] sinkron kontak: mencoba ulang (percobaan ke-${percobaan + 1})...`);
  try {
    const hasil = await _gowaFetch("/user/my/contacts/detailed", {
      headers: { "X-Device-Id": _idDeviceSaatIni(tenantId) },
    });
    const daftar = (hasil.results && hasil.results.data) || [];
    const kontak = daftar
      .filter((k) => k && String(k.jid || "").endsWith("@s.whatsapp.net"))
      .map((k) => ({ nomor_wa: _nomorDariJid(k.jid), nama: k.full_name || k.first_name || "" }))
      .filter((k) => k.nomor_wa && k.nama);
    if (!kontak.length) {
      // DIAGNOSTIK (investigasi produksi 2026-12-02, lihat PR terkait): dulu
      // diam-diam return tanpa log sama sekali -- tidak bisa dibedakan dari
      // log saja apakah GOWA memang mengembalikan daftar kontak kosong/tanpa
      // nama, atau request-nya sendiri tidak pernah sampai. Sengaja dicatat
      // jumlah mentah dari GOWA supaya kelihatan jelas lain kali.
      console.log(`[tenant ${tenantId}] sinkron kontak: GOWA balas ${daftar.length} entri, 0 yang punya nama terpakai (tidak ada yang disimpan).`);
      return;
    }
    await backend.kirimKontak(tenantId, kontak);
    console.log(`[tenant ${tenantId}] sinkron ${kontak.length} nama kontak ke Live Chat.`);
  } catch (e) {
    // BUGFIX (log produksi nyata 2026-12-02): tepat setelah reconnect/
    // auto-connect saat boot, GOWA kadang belum selesai mendaftarkan device
    // itu ke registry internalnya -- panggilan /user/my/contacts yang
    // menyusul langsung bisa kena race "you are not logged in" (401) walau
    // device SUDAH tersambung (device_id konvensi tetap sama, bukan berarti
    // benar-benar terputus). Retry beberapa kali dengan jeda singkat khusus
    // untuk gejala race ini sebelum menyerah.
    if (/401|not logged in/i.test(e.message) && percobaan < 3) {
      console.warn(`[tenant ${tenantId}] sinkron kontak kena race (percobaan ke-${percobaan + 1}, akan dicoba lagi 5 detik lagi): ${e.message}`);
      setTimeout(() => _sinkronKontak(tenantId, percobaan + 1), 5000);
      return;
    }
    console.error(`[tenant ${tenantId}] gagal sinkron kontak (menyerah setelah ${percobaan} percobaan ulang):`, e.message);
  }
}

// Sinkron ulang berkala (PERMINTAAN Owner: kontak BARU yang ditambahkan
// toko setelah sinkron pertama tetap ikut ter-update, tanpa perlu
// restart service) -- setiap 6 jam, untuk SEMUA tenant yang sedang
// tersambung. Dipasang sebagai interval top-level (bukan per-tenant
// setTimeout) supaya tidak menumpuk timer kalau sebuah tenant
// connect/disconnect berkali-kali.
const _JEDA_SINKRON_KONTAK_MS = 6 * 60 * 60 * 1000;
setInterval(() => {
  (async () => {
    if (penahan.dalamJendelaSekarang()) return; // jendela malam: jangan membangunkan database untuk sinkron kontak
    let tenants;
    try {
      tenants = await backend.ambilTenantTersambung();
    } catch (e) {
      console.error("Gagal ambil daftar tenant untuk sinkron kontak berkala:", e.message);
      return;
    }
    if (!Array.isArray(tenants)) return;
    for (const { tenant_id: tenantId } of tenants) {
      await _sinkronKontak(tenantId);
    }
  })().catch((e) => console.error("Sinkron kontak berkala gagal:", e.message));
}, _JEDA_SINKRON_KONTAK_MS);

async function _assertWebhookDiBoot(tenantId, idGowa) {
  try {
    await _gowaFetch(`/devices/${idGowa}/webhook`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        webhook_url: _webhookUrlSendiri(),
        webhook_secret: WEBHOOK_SECRET,
        webhook_events: "message,message.ack,device.logged_out",
      }),
    });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal re-assert webhook saat boot:`, e.message);
  }
}

// Cari device di GET /devices yang nomornya cocok dengan nomor yang SUDAH
// tersambung sebelumnya -- id device yang dibuat GOWA otomatis dari sesi
// whatsmeow lama berupa JID asli (mis. "6282371348008@s.whatsapp.net"),
// _nomorDariJid() menormalkannya jadi nomor polos untuk dibandingkan.
//
// BUGFIX (laporan Owner, produksi nyata: "[tenant 4] gagal cari ulang
// device lewat GET /devices: semua.find is not a function", persis saat
// pencarian ulang ini paling dibutuhkan -- device_id konvensi "tenant_<id>"
// hilang total tiap restart, lihat catatan panjang di _deviceIdTenant di
// atas): image dasar `:latest` (lihat Dockerfile) sudah naik versi GOWA
// sejak kode ini ditulis -- respons GET /devices SEKARANG membungkus
// array di `results.data` (bentuk list-dengan-pagination, SAMA pola yang
// sudah dipakai _sinkronKontak() untuk /user/my/contacts/detailed di atas),
// BUKAN langsung sebagai `results` array polos seperti dulu. `results`
// tanpa `.data` jadi objek `{data, pagination}`, bukan array -- itu yang
// bikin `.find is not a function`, bukan pernah ketemu device-nya sama
// sekali walau sesi aslinya tetap valid (dikonfirmasi GOWA sendiri log
// "auto-connected device ..." tepat sebelum baris gagal ini).
async function _cariUlangDeviceLewatNomor(nomorTersambung) {
  const daftar = await _gowaFetch("/devices");
  const semua = (daftar && daftar.results && daftar.results.data) || [];
  const nomorDicari = _nomorDariJid(nomorTersambung);
  return semua.find((d) => _nomorDariJid(d && d.id) === nomorDicari) || null;
}

(async () => {
  let tenants;
  try {
    tenants = await _ambilTenantTersambungRetry();
  } catch (e) {
    console.error("Gagal ambil daftar tenant tersambung saat boot, menyerah:", e.message);
    return;
  }
  // BUGFIX (CRASH nyata di produksi: "TypeError: tenants is not iterable"
  // -- backend-client.js SEKARANG sudah melempar error eksplisit kalau
  // bentuknya salah (ditangkap try/catch di atas), TAPI jaga-jaga dobel di
  // sini juga -- for...of di bawah TIDAK PERNAH boleh menjatuhkan seluruh
  // proses Node cuma karena bentuk respons tidak terduga).
  if (!Array.isArray(tenants)) {
    console.error("Gagal ambil daftar tenant tersambung saat boot: bentuk respons bukan array, dibatalkan.");
    return;
  }
  for (const { tenant_id: tenantId, nomor_tersambung: nomorTersambung } of tenants) {
    console.log(`[tenant ${tenantId}] menyambung ulang otomatis setelah restart...`);
    (async () => {
      const idKonvensi = _deviceId(tenantId);
      // BUGFIX (laporan Owner, produksi nyata: redeploy baileys-service ->
      // Live Chat gagal kirim pesan terus-menerus dengan "DEVICE_NOT_FOUND"
      // sampai di-restart manual): kode LAMA langsung "return" (menyerah,
      // dianggap best-effort) begitu /reconnect gagal dengan error SELAIN
      // "not found" -- padahal penyebab paling umum justru race MURNI
      // antara dua proses di container yang sama (binary GOWA belum selesai
      // boot tepat saat Node.js ini sudah mulai mencoba reconnect), BUKAN
      // kegagalan permanen. Akibatnya tenant itu nyangkut SELAMANYA memakai
      // device_id konvensi yang sudah tidak valid sampai ada restart manual
      // berikutnya. SEKARANG: retry beberapa kali dengan jeda dulu (GOWA
      // normalnya selesai boot dalam hitungan detik) -- kalau SEMUA
      // percobaan tetap gagal (apa pun error-nya), lanjut ke pencarian ulang
      // lewat nomor HP di bawah alih-alih diam menyerah -- paling buruk
      // berakhir dilaporkan "terputus" (jelas terlihat Owner), jauh lebih
      // baik daripada nyangkut diam-diam tanpa ada tanda apa pun.
      const RECONNECT_PERCOBAAN_MAKS = 4;
      const RECONNECT_JEDA_MS = 5000;
      let berhasilReconnect = false;
      for (let percobaan = 1; percobaan <= RECONNECT_PERCOBAAN_MAKS; percobaan++) {
        try {
          await _gowaFetch(`/devices/${idKonvensi}/reconnect`, { method: "POST" });
          berhasilReconnect = true;
          break;
        } catch (e) {
          console.error(
            `[tenant ${tenantId}] gagal reconnect (percobaan ${percobaan}/${RECONNECT_PERCOBAAN_MAKS}` +
            `${/not found/i.test(e.message) ? "" : ", bukan 'device not found'"}):`, e.message,
          );
          if (percobaan < RECONNECT_PERCOBAAN_MAKS) await new Promise((r) => setTimeout(r, RECONNECT_JEDA_MS));
        }
      }
      if (berhasilReconnect) {
        await _assertWebhookDiBoot(tenantId, idKonvensi);
        _sinkronKontak(tenantId); // fire-and-forget, lihat docstring fungsinya
        return; // registry kebetulan tidak hilang -- device_id konvensi masih berlaku
      }

      // Device_id konvensi dikonfirmasi hilang/tidak bisa dipastikan lagi
      // setelah seluruh percobaan di atas -- cari ulang sesi lama lewat
      // nomor HP-nya, JANGAN langsung anggap terputus (poin 4 plan Owner:
      // beda "alamat berubah" vs "benar-benar dicabut").
      if (!nomorTersambung) {
        await backend.laporStatus(tenantId, "terputus").catch(() => {});
        return;
      }
      try {
        const ditemukan = await _cariUlangDeviceLewatNomor(nomorTersambung);
        if (!ditemukan) {
          console.log(`[tenant ${tenantId}] sesi lama (${nomorTersambung}) tidak ditemukan di GET /devices -- benar-benar terputus.`);
          await backend.laporStatus(tenantId, "terputus").catch(() => {});
          return;
        }
        _pasangRemapDevice(tenantId, ditemukan.id);
        console.log(`[tenant ${tenantId}] sesi lama ditemukan ulang, device_id GOWA sekarang: ${ditemukan.id}`);
        await _assertWebhookDiBoot(tenantId, ditemukan.id);
        _sinkronKontak(tenantId); // fire-and-forget, lihat docstring fungsinya
        // Status TIDAK diubah -- tenant ini MEMANG masih tersambung, cuma
        // alamat device_id-nya berubah, bukan putus (tidak perlu QR baru).
      } catch (e) {
        console.error(`[tenant ${tenantId}] gagal cari ulang device lewat GET /devices:`, e.message);
      }
    })().catch((e) => console.error(`[tenant ${tenantId}] gagal menyambung ulang otomatis:`, e.message));
  }
})();
