// index.js — FITUR Live Chat via Baileys (WhatsApp Web sendiri)
// =============================================================================
// Lihat docstring backend/app/live_chat_baileys_db.py untuk latar belakang &
// arsitektur lengkap (kenapa service terpisah ini ada, kenapa berdampingan
// dengan Fonnte bukan ganti total). Ringkasan:
//
// - Multi-tenant SEJAK AWAL (konsisten pola seluruh codebase Rivoir): SATU
//   proses Node.js ini memegang BANYAK socket Baileys sekaligus, satu per
//   tenant_id yang sedang aktif/tersambung (lihat `sockets` Map di bawah).
// - TIDAK connect ke Neon/database apa pun sama sekali -- semua penyimpanan
//   (termasuk sesi login WhatsApp-nya sendiri) dititipkan ke backend Python
//   lewat HTTP (lihat backend-client.js), dilindungi satu shared secret
//   (BAILEYS_INTERNAL_SECRET) -- service ini TIDAK PERNAH memegang
//   kredensial database.
// - Endpoint yang diekspos di sini (dipanggil backend Python, lihat
//   routers/live_chat_baileys.py): POST /tenant/:tenantId/connect, kirim,
//   putuskan.
//
// CATATAN PENTING (sudah diuji end-to-end sungguhan oleh Owner, 27 Nov
// 2026): scan QR + kirim/terima pesan WhatsApp asli BERHASIL. Ditemukan 2
// bug nyata dari pengujian itu (sudah diperbaiki di revisi ini):
// 1. Logger BAWAAN Baileys (default pino level "info") ternyata mencetak
//    OBJEK SESI ENKRIPSI MENTAH (kunci privat Signal Protocol!) ke log
//    Render tiap sesi dibuat/ditutup -- risiko keamanan nyata (siapa pun
//    yang bisa baca log Render bisa baca kunci privat itu). Diperbaiki:
//    logger khusus level "error" dipasang eksplisit (lihat `_logBaileys`
//    di bawah) -- log yang KITA tulis sendiri (console.log/error) TIDAK
//    ikut terpengaruh, tetap muncul seperti biasa.
// 2. Satu pesan masuk dari customer bisa membuat 2 baris di Live Chat
//    kalau Fonnte (webhook LAMA) masih terpasang DI SAMPING Baileys yang
//    baru -- keduanya "melihat" pesan yang sama secara independen, tidak
//    ada cara mencocokkan ID antara 2 sistem berbeda itu. Diperbaiki di
//    sisi backend (routers/live_chat.py::terima_webhook() sekarang skip
//    diam-diam kalau tenant itu sudah tersambung Baileys) -- TAPI Owner
//    tetap disarankan melepas/menghapus URL webhook lama dari dashboard
//    Fonnte-nya sendiri supaya Fonnte berhenti mencoba sama sekali.

const express = require("express");
const pino = require("pino");
const makeWASocket = require("@whiskeysockets/baileys").default;
const { DisconnectReason, Browsers, fetchLatestBaileysVersion, toNumber, jidDecode, downloadMediaMessage } = require("@whiskeysockets/baileys");

const backend = require("./backend-client");

// Lihat catatan keamanan di atas -- "error" saja (bukan default "info"),
// supaya dump state internal Baileys (termasuk kunci sesi Signal Protocol)
// tidak ikut tercetak ke log Render. console.log/error KITA sendiri di
// bawah TIDAK lewat logger ini, jadi tetap muncul seperti biasa.
const _logBaileys = pino({ level: "error" });
const { useDbAuthState } = require("./auth-state");

const PORT = process.env.PORT || 3000;

// tenant_id (number) -> socket Baileys aktif. Satu-satunya "sumber
// kebenaran" soal tenant mana yang sedang tersambung di PROSES ini --
// status TERSIMPAN (live_chat_baileys_sesi.status di backend Python) bisa
// saja mengatakan 'tersambung' dari sesi sebelumnya walau proses ini baru
// saja restart (Map ini kosong lagi) -- connect() dipanggil ulang
// otomatis saat reconnect (lihat connection.update di bawah) MEMAKAI
// auth_state tersimpan, jadi tidak perlu scan QR ulang.
const sockets = new Map();

// BUGFIX (laporan Owner: Live Chat tidak bisa konek, klik "Hubungkan" tidak
// memunculkan QR -- ditemukan lewat log Render & query langsung ke tabel
// live_chat_baileys_sesi, lihat percakapan): auto-reconnect di
// connection.update (close) di bawah SEBELUMNYA retry 5 detik SELAMANYA
// tanpa batas untuk SEMUA alasan putus selain loggedOut (401) -- termasuk
// alasan "unavailableService" (503, WhatsApp menolak reconnect sementara,
// pola SAMA seperti DisconnectReason.unavailableService resmi di Baileys).
// Kalau sesi tersimpan sudah TIDAK diterima lagi oleh WhatsApp (ditolak
// terus-menerus, bukan cuma putus jaringan sesaat), loop ini TIDAK PERNAH
// menyerah -- socket baru selalu ada di Map hampir sepanjang waktu (tiap
// 5 detik), jadi klik manual "Hubungkan" Owner cuma "numpang" ke percobaan
// otomatis yang sudah pasti gagal lagi, QR TIDAK PERNAH sempat diminta
// ulang. Diperbaiki: batasi percobaan OTOMATIS (jeda bertahap, menyerah
// setelah beberapa kali gagal berturut-turut) -- setelah menyerah, socket
// TIDAK ada lagi di Map sama sekali, jadi klik "Hubungkan" manual
// berikutnya PASTI memulai percobaan baru yang bersih (lihat
// docstring live_chat_baileys_db.py::hapus_sesi() soal cara memaksa QR
// baru kalau kredensial lama sudah benar-benar tidak valid).
const _percobaanReconnect = new Map(); // tenantId -> jumlah gagal berturut-turut
const _MAKS_RECONNECT_OTOMATIS = 5;
const _JEDA_DASAR_MS = 5000;
const _JEDA_MAKS_MS = 60000;

// BUGFIX (laporan Owner: Live Chat mengirim pesan ke customer ASLI
// berkali-kali untuk satu balasan yang sama): baileys_client.py di backend
// Python COBA LAGI endpoint /kirim di bawah kalau koneksi putus atau dapat
// 502/503 -- itu AMAN selama proses ini belum sempat memanggil
// sock.sendMessage() sama sekali (container masih "bangun" dari tidur,
// lihat baileys_client.py).
//
// REVISI (laporan Owner: MASIH mengirim dobel walau revisi pertama --
// idempotency_key + cache HANYA diisi SETELAH sendMessage() selesai --
// sudah dicoba): revisi pertama itu punya race condition -- jeda antar
// percobaan ulang (JEDA_RETRY_DETIK=3 detik di baileys_client.py) bisa
// LEBIH PENDEK dari waktu sendMessage() yang PERTAMA masih berjalan
// (jaringan lambat/WhatsApp lambat merespons) -- percobaan KEDUA tiba
// SAAT cache masih kosong (percobaan pertama belum selesai sama sekali),
// jadi tetap memanggil sendMessage() lagi SECARA BERSAMAAN. Dengan
// PERCOBAAN_MAKS=8 x jeda 3 detik, ini bisa menumpuk banyak sendMessage()
// paralel untuk SATU balasan yang sama.
//
// Diperbaiki jadi pola "singleflight": begitu idempotency_key BARU
// diterima, Promise sendMessage()-nya LANGSUNG disimpan ke cache SEBELUM
// di-await -- percobaan ulang dengan key yang SAMA yang tiba SELAGI
// percobaan pertama masih berjalan akan ikut menunggu (await) Promise
// YANG SAMA itu, bukan memanggil sendMessage() baru. Hasil SUKSES tetap
// disimpan beberapa menit (TTL) untuk percobaan ulang yang tiba SETELAH
// selesai (skenario asli revisi pertama). Kegagalan asli dihapus dari
// cache segera (lihat pemakaiannya di bawah) -- retry pada kegagalan
// nyata (nomor tidak valid, dst) tetap bisa dicoba ulang dari awal.
const _pesanTerkirimCache = new Map(); // idempotency_key -> { promise, waktu }
const _PESAN_CACHE_TTL_MS = 5 * 60 * 1000;
setInterval(() => {
  const batas = Date.now() - _PESAN_CACHE_TTL_MS;
  for (const [key, v] of _pesanTerkirimCache) {
    if (v.waktu < batas) _pesanTerkirimCache.delete(key);
  }
}, 60 * 1000);

// BUGFIX (laporan Owner: nomor WhatsApp yang tampil di Live Chat kadang
// tidak sesuai/salah, satu customer bisa "terpecah" jadi 2 nomor_wa
// berbeda): SEBELUMNYA fungsi ini cuma `jid.split("@")[0]" -- JID WhatsApp
// multi-device BISA menyertakan sufiks ":<device>" (mis.
// "6281234567890:42@s.whatsapp.net" untuk perangkat tertaut ke-42, atau
// "_<agent>" untuk kasus lain) SEBELUM "@", split naif di atas ikut
// membawa sufiks itu sebagai "bagian dari nomor" -- pesan dari nomor WA
// yang SAMA PERSIS bisa tersimpan dengan nomor_wa yang BEDA (satu dengan
// sufiks, satu tanpa) tergantung device mana yang terakhir mengirim,
// memecah SATU percakapan jadi dua baris kontak berbeda di Live Chat.
// `jidDecode()` (helper RESMI Baileys, dipakai library ini sendiri secara
// internal -- lihat node_modules/@whiskeysockets/baileys/lib/WABinary/
// jid-utils.js) mem-parse JID dengan BENAR dan membuang sufiks itu,
// menyisakan `user` (nomor HP murni, SELALU format kode negara+nomor
// tanpa "+", mis. "6281234567890") terlepas device mana yang mengirim.
function _nomorDariJid(jid) {
  const decoded = jidDecode(jid || "");
  if (decoded && decoded.user) return decoded.user;
  return (jid || "").split("@")[0].split(":")[0]; // fallback kalau jidDecode gagal (jid kosong/tidak valid)
}

async function mulaiSocket(tenantId) {
  if (sockets.has(tenantId)) return sockets.get(tenantId);

  const { state, saveCreds } = await useDbAuthState(tenantId);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    // BUGFIX (laporan Owner: QR sama sekali tidak pernah muncul, log
    // menunjukkan kode 405 sebelum WhatsApp sempat mengeluarkan QR --
    // dipastikan lewat pencarian laporan serupa dari pengguna Baileys
    // lain: identitas "Browsers.ubuntu" (platform WEB) sejak awal 2026
    // mulai ditolak WhatsApp untuk pairing perangkat BARU, BUKAN masalah
    // kode Rivoir sendiri). Eksperimen: ganti ke identitas macOS --
    // BELUM ADA konfirmasi resmi ini pasti memperbaiki dari pembuat
    // Baileys, murni percobaan berisiko rendah sambil menunggu rilis
    // resmi yang menangani ini.
    browser: Browsers.macOS("Rivoir Live Chat"),
    printQRInTerminal: false,
    logger: _logBaileys,
  });
  sockets.set(tenantId, sock);

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;
    try {
      if (qr) {
        await backend.laporStatus(tenantId, "menunggu_scan", { qr_data: qr });
      }
      if (connection === "open") {
        _percobaanReconnect.delete(tenantId); // sambung berhasil -- hitungan gagal berturut-turut reset
        const nomor = _nomorDariJid(sock.user && sock.user.id);
        await backend.laporStatus(tenantId, "tersambung", { nomor_tersambung: nomor });
      }
      if (connection === "close") {
        sockets.delete(tenantId);
        await backend.laporStatus(tenantId, "terputus");
        const kodeAlasan = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
          && lastDisconnect.error.output.statusCode;
        // Logout EKSPLISIT (tombol "Putuskan", lihat /tenant/:id/putuskan di
        // bawah) -- JANGAN coba sambung ulang otomatis. Sebab lain (jaringan
        // putus sebentar, dst) -- coba sambung ulang, auth_state tersimpan
        // dipakai lagi, TIDAK perlu scan QR ulang -- TAPI dibatasi (lihat
        // BUGFIX di deklarasi _percobaanReconnect di atas): menyerah setelah
        // beberapa kali gagal berturut-turut, jeda antar percobaan makin
        // panjang (bukan tetap 5 detik selamanya) supaya tidak terus-menerus
        // menghajar WhatsApp kalau sesi memang sudah ditolak.
        if (kodeAlasan === DisconnectReason.loggedOut) {
          _percobaanReconnect.delete(tenantId);
        } else {
          const percobaan = (_percobaanReconnect.get(tenantId) || 0) + 1;
          _percobaanReconnect.set(tenantId, percobaan);
          if (percobaan <= _MAKS_RECONNECT_OTOMATIS) {
            const jeda = Math.min(_JEDA_DASAR_MS * (2 ** (percobaan - 1)), _JEDA_MAKS_MS);
            setTimeout(() => { mulaiSocket(tenantId).catch(() => {}); }, jeda);
          } else {
            console.error(`[tenant ${tenantId}] menyerah reconnect otomatis setelah ${percobaan} percobaan `
              + `berturut-turut gagal (kode terakhir: ${kodeAlasan}) -- perlu klik "Hubungkan" manual lagi.`);
          }
        }
      }
    } catch (e) {
      console.error(`[tenant ${tenantId}] gagal lapor status:`, e.message);
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    // BUGFIX (pertanyaan Owner: pesan yang masuk SAAT service ini tertidur
    // -- lihat catatan free-tier Render di atas -- apakah ikut masuk begitu
    // bangun lagi): dipastikan LANGSUNG dari source code Baileys terpasang
    // (node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js,
    // upsertMessage(msg, node.attrs.offline ? 'append' : 'notify')) --
    // WhatsApp MEMANG tetap mengirim ulang pesan yang terlewat saat koneksi
    // putus begitu socket ini sambung lagi, TAPI diberi tipe event
    // "append" (bukan "notify" yang dipakai pesan real-time). SEBELUM fix
    // ini, baris di bawah cuma menerima "notify" -- pesan susulan itu
    // dibuang diam-diam, tidak pernah ikut tersimpan di Rivoir. "append"
    // juga dipakai Baileys untuk notifikasi non-teks (reaksi/revoke/dst,
    // lihat messages-recv.js lain) -- itu otomatis tersaring sendiri di
    // _teruskanPesan() lewat cek `if (!teks) return`, jadi aman diterima
    // di sini tanpa menyaring tipe secara eksplisit.
    if (type !== "notify" && type !== "append") return;
    for (const msg of messages) {
      await _teruskanPesan(tenantId, msg, sock);
    }
  });

  // FITUR BARU Sinkronisasi Status Belum Dibaca (PERMINTAAN Owner, WhatsApp
  // asli <-> Live Chat Rivoir): WhatsApp mengirim event ini ke SEMUA linked
  // device (socket Baileys ini salah satunya) begitu sebuah chat dibaca
  // lewat device LAIN -- termasuk HP toko sendiri (perangkat utama/primary)
  // -- `unreadCount` turun ke 0 persis saat itu terjadi. Dipakai SEBAGAI
  // SATU-SATUNYA sumber "sudah dibaca di WhatsApp asli" (lihat docstring
  // backend live_chat_db.py::tandai_dibaca_wa_asli()/list_kontak()) --
  // BUKAN dari membuka thread di Rivoir (PERMINTAAN Owner sebelumnya:
  // status harus ikuti kondisi WhatsApp sungguhan, bukan "dibuka di
  // Rivoir"). Event ini JUGA bisa muncul massal saat socket baru pertama
  // kali sinkron (riwayat semua chat) -- aman dilaporkan apa adanya, cuma
  // menyamakan status dengan kondisi akun yang sungguhan saat itu.
  sock.ev.on("chats.update", async (updates) => {
    for (const u of updates) {
      if (u.unreadCount !== 0 || !u.id) continue;
      if (u.id.endsWith("@g.us") || u.id === "status@broadcast") continue; // bukan chat pribadi
      const nomorWa = _nomorDariJid(u.id);
      try {
        await backend.laporDibaca(tenantId, nomorWa);
      } catch (e) {
        console.error(`[tenant ${tenantId}] gagal lapor dibaca:`, e.message);
      }
    }
  });

  return sock;
}

async function _teruskanPesan(tenantId, msg, sock) {
  if (!msg.message || !msg.key) return; // bukan pesan konten (reaksi/status, dst)
  let jid = msg.key.remoteJid || "";
  if (jid.endsWith("@g.us") || jid === "status@broadcast") return; // Live Chat khusus chat pribadi, bukan grup

  // BUGFIX (laporan Owner: nomor kontak yang muncul aneh/bukan angka WA
  // biasa, 1 pesan jadi 2 baris beda nomor): WhatsApp sedang migrasi
  // sebagian kontak ke pengenal "@lid" (Linked ID, demi privasi) alih-alih
  // nomor HP asli ("@s.whatsapp.net") -- Baileys MENYEDIAKAN padanan nomor
  // HP asli lewat `key.remoteJidAlt` KHUSUS untuk kasus ini (lihat
  // node_modules/@whiskeysockets/baileys/lib/Types/Message.d.ts). Dipakai
  // di sini supaya nomor_wa yang tersimpan SELALU nomor HP asli yang bisa
  // dikenali Owner, bukan ID internal WhatsApp yang tidak berarti apa pun.
  if (jid.endsWith("@lid") && msg.key.remoteJidAlt) {
    jid = msg.key.remoteJidAlt;
  }

  const nomorWa = _nomorDariJid(jid);
  const arah = msg.key.fromMe ? "keluar" : "masuk";

  // FITUR BARU Dukungan Gambar Masuk (PERMINTAAN Owner, laporan: gambar
  // ke WhatsApp toko tidak muncul di Live Chat): pesan gambar WhatsApp
  // ada di field `imageMessage`, BUKAN `conversation`/`extendedTextMessage`
  // (dua field yang dibaca di bawah) -- SEBELUM revisi ini field itu
  // tidak pernah dibaca sama sekali, jadi gambar jatuh ke `if (!teks)
  // return` dan diabaikan diam-diam. Ditangani di cabang TERPISAH (bukan
  // mencoba memasukkannya ke variabel `teks` di bawah) karena perlu
  // mengunduh BYTES gambarnya (downloadMediaMessage, helper RESMI
  // Baileys), bukan sekadar membaca teks dari field pesan.
  if (msg.message.imageMessage) {
    try {
      const buffer = await downloadMediaMessage(msg, "buffer", {}, {
        logger: _logBaileys,
        // reuploadRequest: praktik resmi Baileys untuk media yang URL
        // unduhannya sudah kedaluwarsa -- bisa terjadi untuk pesan LAMA
        // yang baru diteruskan sebagai event "append" (lihat catatan
        // messages.upsert di atas, skenario SAMA seperti pesan teks
        // susulan saat service ini baru bangun dari tidur).
        reuploadRequest: sock.updateMediaMessage,
      });
      console.log(`[tenant ${tenantId}] pesan gambar ${arah} dari/ke ${nomorWa} (${buffer.length} bytes)`);
      await backend.laporPesan(tenantId, {
        arah,
        nomor_wa: nomorWa,
        nama_kontak: null,
        jenis: "gambar",
        gambar_base64: buffer.toString("base64"),
        gambar_mimetype: msg.message.imageMessage.mimetype || "image/jpeg",
        // Caption (teks yang menyertai gambar, kalau customer mengisinya)
        // -- Live Chat sudah punya kolom isi_teks untuk SEMUA jenis pesan,
        // jadi ikut disimpan apa adanya, null kalau tidak ada caption.
        isi_teks: msg.message.imageMessage.caption || null,
        baileys_msg_id: msg.key.id,
        waktu_wa_epoch: toNumber(msg.messageTimestamp) || null,
      });
    } catch (e) {
      console.error(`[tenant ${tenantId}] gagal unduh/lapor pesan gambar:`, e.message);
    }
    return;
  }

  const teks = msg.message.conversation || (msg.message.extendedTextMessage && msg.message.extendedTextMessage.text);
  if (!teks) return;

  // Log bersih (BUKAN lewat _logBaileys yang sengaja dibungkam, lihat
  // catatan keamanan di atas) -- supaya gampang dicek di log Render kalau
  // ada laporan pesan tidak muncul/salah nomor, tanpa perlu menebak lagi.
  console.log(`[tenant ${tenantId}] pesan ${arah} dari/ke ${nomorWa}: "${teks.slice(0, 50)}"`);

  // BUGFIX (laporan Owner: waktu pesan yang tampil di Live Chat memakai
  // waktu KAPAN Rivoir memprosesnya, bukan kapan WhatsApp sungguhan
  // menerima/mengirim pesan itu -- paling terasa untuk pesan susulan
  // (tipe event "append", lihat catatan messages.upsert di atas) yang
  // datang MEMBERONDONG begitu service ini bangun lagi dari tidur: semua
  // pesan lama itu ikut tercap waktu "sekarang", bukan waktu aslinya).
  // Baileys SELALU menyertakan messageTimestamp (detik epoch UTC, dari
  // server WhatsApp sendiri -- lihat decode-wa-message.js) di SETIAP
  // pesan, termasuk yang "append" -- sebelumnya field ini TIDAK PERNAH
  // diteruskan ke backend sama sekali. `toNumber()` (helper resmi
  // Baileys, dipakai library ini sendiri secara internal) berjaga-jaga
  // kalau suatu saat nilainya berupa objek Long (protobuf), bukan cuma
  // angka polos.
  const waktuWaEpoch = toNumber(msg.messageTimestamp) || null;

  try {
    await backend.laporPesan(tenantId, {
      arah,
      nomor_wa: nomorWa,
      // PERMINTAAN Owner: tampilkan nomor HP sebagai identitas kontak,
      // BUKAN nama profil WhatsApp (pushName) -- frontend sudah otomatis
      // menampilkan nomor_wa kalau nama_kontak kosong (lihat
      // pages/live_chat.js::_renderKontakList()), jadi cukup kirim null.
      nama_kontak: null,
      isi_teks: teks,
      baileys_msg_id: msg.key.id,
      waktu_wa_epoch: waktuWaEpoch,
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
    await mulaiSocket(tenantId);
    res.json({ ok: true });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal connect:`, e);
    res.status(500).json({ ok: false, error: String(e.message || e) });
  }
});

app.post("/tenant/:tenantId/kirim", async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  const sock = sockets.get(tenantId);
  if (!sock) {
    return res.status(409).json({ ok: false, error: "Belum tersambung ke WhatsApp." });
  }
  const { nomor_wa, pesan, idempotency_key } = req.body || {};
  if (!nomor_wa || !pesan) {
    return res.status(422).json({ ok: false, error: "nomor_wa dan pesan wajib diisi." });
  }

  // Singleflight: entry.promise DISIMPAN SEBELUM di-await (lihat BUGFIX di
  // atas) -- percobaan ulang dengan key yang SAMA, baik yang tiba SELAGI
  // promise ini masih berjalan MAUPUN setelah selesai (masih dalam TTL),
  // ikut `await` PROMISE YANG SAMA ini, TIDAK memanggil sendMessage() baru.
  let entry = idempotency_key ? _pesanTerkirimCache.get(idempotency_key) : null;
  if (!entry) {
    entry = { promise: sock.sendMessage(`${nomor_wa}@s.whatsapp.net`, { text: pesan }), waktu: Date.now() };
    if (idempotency_key) _pesanTerkirimCache.set(idempotency_key, entry);
  }
  try {
    const hasil = await entry.promise;
    entry.waktu = Date.now(); // refresh TTL sejak SELESAI, bukan sejak mulai
    res.json({ ok: true, baileys_msg_id: hasil.key.id });
  } catch (e) {
    console.error(`[tenant ${tenantId}] gagal kirim:`, e);
    // Kegagalan asli TIDAK boleh tetap di cache -- retry berikutnya (kalau
    // memang masih ada percobaan sisa) harus mulai dari awal lagi, bukan
    // ikut menunggu promise yang SUDAH TAHU gagal.
    if (idempotency_key) _pesanTerkirimCache.delete(idempotency_key);
    res.status(502).json({ ok: false, error: String(e.message || e) });
  }
});

app.post("/tenant/:tenantId/putuskan", async (req, res) => {
  const tenantId = Number(req.params.tenantId);
  const sock = sockets.get(tenantId);
  if (sock) {
    try { await sock.logout(); } catch (e) { /* abaikan -- tetap lanjut hapus dari Map */ }
    sockets.delete(tenantId);
  }
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`baileys-service jalan di port ${PORT}`);
});

// BUGFIX (laporan Owner setelah redeploy: kirim/terima pesan error "tidak
// bisa terhubung"): `sockets` Map di atas HANYA hidup di memori proses ini
// -- tiap kali proses restart (redeploy, crash, dst) Map-nya kosong lagi,
// padahal auth_state tiap tenant tersimpan AMAN di backend Python. Tanpa
// ini, tenant yang sebelumnya 'tersambung' diam saja (tidak ada socket
// aktif) sampai seseorang kebetulan buka halaman Live Chat & klik
// "Hubungkan" lagi. Dipanggil SEKALI saat proses baru boot -- pakai
// auth_state yang sudah ada, JADI TIDAK PERLU scan QR ulang.
//
// BUGFIX KEDUA (laporan Owner: cron keep-alive jam 7 pagi -- bangun
// PERTAMA setelah jeda semalaman, jam 23-07 SENGAJA tidak diketuk sama
// sekali untuk hemat kuota gratis Render -- kadang gagal, Live Chat tetap
// macet sampai dibuka manual): SEBELUMNYA baris ambilTenantTersambung()
// di bawah HANYA dicoba SEKALI, tanpa retry sama sekali -- kalau backend
// Python KEBETULAN juga masih dalam proses bangun di detik yang sama
// (sangat mungkin terjadi persis jam 7 pagi, dua service terpisah ini
// sama-sama baru saja tidur semalaman & dibangunkan ping yang sama/
// berdekatan), panggilan itu gagal (502/timeout) dan di-catch lalu
// LANGSUNG MENYERAH (return) -- auto-reconnect di atas tidak pernah
// terjadi, padahal sebenarnya cuma soal timing semata, backend yang
// dituju akan siap dalam beberapa detik/menit berikutnya. Retry dengan
// jeda di bawah ini (total percobaan ~2 menit) memberi waktu backend
// Python menyelesaikan proses bangunnya sendiri sebelum menyerah
// sungguhan -- pola SAMA PERSIS _request_baileys_retry() di backend
// Python (routers/live_chat_baileys.py), arah sebaliknya.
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
    mulaiSocket(tenantId).catch((e) => {
      console.error(`[tenant ${tenantId}] gagal menyambung ulang otomatis:`, e.message);
    });
  }
})();
