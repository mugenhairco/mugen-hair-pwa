// backend-client.js — jembatan HTTP ke backend Python (SATU-SATUNYA tempat
// di service ini yang bicara ke backend Rivoir, lihat docstring index.js
// untuk kenapa service ini TIDAK PERNAH connect ke Neon langsung).
//
// Dilindungi shared secret (BAILEYS_INTERNAL_SECRET, SAMA PERSIS nilai yang
// diisi di backend Python -- pola header X-Cron-Secret/CRON_REMINDER_SECRET
// yang sudah dipakai routers/cron_reminder.py), dikirim lewat header
// "X-Baileys-Secret" (lihat routers/live_chat_baileys.py::_wajib_secret_
// internal() di backend).

const BACKEND_URL = (process.env.BACKEND_URL || "").replace(/\/$/, "");
const SECRET = process.env.BAILEYS_INTERNAL_SECRET || "";

function _headers(extra = {}) {
  return { "X-Baileys-Secret": SECRET, "Content-Type": "application/json", ...extra };
}

async function ambilTenantTersambung() {
  const r = await fetch(`${BACKEND_URL}/api/internal/baileys/tersambung`, { headers: _headers() });
  if (!r.ok) throw new Error(`ambilTenantTersambung gagal (HTTP ${r.status})`);
  const data = await r.json();
  // REVISI (engine GOWA): dulu cuma array tenant_id polos -- sekarang ikut
  // nomor_tersambung per tenant (lihat docstring live_chat_baileys_db.py::
  // list_tenant_tersambung()), dipakai index.js mencari ulang device GOWA
  // yang benar lewat GET /devices kalau device_id custom hilang restart.
  //
  // BUGFIX (terjadi nyata di produksi: Node CRASH total "tenants is not
  // iterable" saat index.js sempat redeploy lebih dulu dari backend --
  // backend LAMA masih balas bentuk `{tenant_id: [...]}`, `data.tenant`
  // jadi undefined, dan pemanggilnya langsung `for...of` tanpa cek):
  // validasi bentuknya DI SINI -- kalau tidak sesuai array, lempar error
  // eksplisit supaya ditangkap _ambilTenantTersambungRetry() (coba lagi
  // dengan jeda, SAMA seperti gagal HTTP biasa), bukan diam-diam balas
  // undefined yang bikin pemanggil crash.
  if (!Array.isArray(data.tenant)) {
    throw new Error("ambilTenantTersambung: bentuk respons backend tidak sesuai (data.tenant bukan array)");
  }
  return data.tenant; // array of {tenant_id, nomor_tersambung}
}

// ambilSesi()/simpanSesi() (blob JSON auth_state Baileys) DIHAPUS -- sejak
// migrasi ke whatsmeow-node, sesi login disimpan LANGSUNG oleh proses Go
// whatsmeow-node ke database Postgres per-tenant (lihat index.js), bukan
// dititipkan ke backend Python lewat HTTP lagi. Endpoint backend-nya
// (GET/PUT /api/internal/baileys/sesi/{tenant_id}) dibiarkan ada di
// routers/live_chat_baileys.py (tidak dihapus), cuma tidak dipanggil lagi
// dari sini.

async function laporStatus(tenantId, status, extra = {}) {
  const r = await fetch(`${BACKEND_URL}/api/internal/baileys/status/${tenantId}`, {
    method: "POST",
    headers: _headers(),
    body: JSON.stringify({ status, ...extra }),
  });
  if (!r.ok) throw new Error(`laporStatus gagal (HTTP ${r.status})`);
}

async function laporPesan(tenantId, body) {
  const r = await fetch(`${BACKEND_URL}/api/internal/baileys/pesan/${tenantId}`, {
    method: "POST",
    headers: _headers(),
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`laporPesan gagal (HTTP ${r.status})`);
}

// FITUR BARU Kirim/Terima File: cek ringan SEBELUM mengunduh file pelanggan dari GOWA -- kuota media
// bulanan tenant ini masih ada? Gagal menghubungi backend = diizinkan (jangan memblokir pesan karena
// gangguan sesaat; backend tetap memeriksa lagi saat menyimpan).
async function mediaBoleh(tenantId) {
  try {
    const r = await fetch(`${BACKEND_URL}/api/internal/baileys/media-boleh/${tenantId}`, { headers: _headers() });
    if (!r.ok) return true;
    const data = await r.json();
    return data.boleh !== false;
  } catch (e) {
    return true;
  }
}

// FITUR BARU Status Kirim ala WhatsApp (Tahap 2): kabar pesan KELUAR sudah diterima/dibaca
// penerima (GOWA `message.ack`, sudah diterjemahkan ack.js::parseAck()).
async function laporAck(tenantId, body) {
  const r = await fetch(`${BACKEND_URL}/api/internal/baileys/ack/${tenantId}`, {
    method: "POST",
    headers: _headers(),
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`laporAck gagal (HTTP ${r.status})`);
}

// FITUR BARU Sinkronisasi Status Belum Dibaca (PERMINTAAN Owner): dipanggil
// index.js begitu linked-device WhatsApp LAIN (termasuk HP toko sendiri)
// membaca sebuah chat (lihat listener "chats.update" di index.js).
async function laporDibaca(tenantId, nomorWa) {
  const r = await fetch(`${BACKEND_URL}/api/internal/baileys/dibaca/${tenantId}`, {
    method: "POST",
    headers: _headers(),
    body: JSON.stringify({ nomor_wa: nomorWa }),
  });
  if (!r.ok) throw new Error(`laporDibaca gagal (HTTP ${r.status})`);
}

// FITUR BARU Nama Kontak Live Chat (PERMINTAAN Owner: "nama kontak yang
// sudah tersimpan di WA toko tampil di Live Chat") -- dipanggil index.js
// setelah device tersambung (scan QR baru MAUPUN reconnect boot) dan
// berkala sesudahnya (lihat _sinkronKontak() di index.js), mengirim
// daftar {nomor_wa, nama} hasil GET /user/my/contacts GOWA (address book
// yang tersimpan di HP toko, BUKAN nama profil WA yang customer set
// sendiri). Best-effort -- kegagalan di sini TIDAK PERNAH boleh
// mengganggu alur sambung/pesan utama, lihat pemanggilnya.
async function kirimKontak(tenantId, kontak) {
  const r = await fetch(`${BACKEND_URL}/api/internal/baileys/kontak/${tenantId}`, {
    method: "POST",
    headers: _headers(),
    body: JSON.stringify({ kontak }),
  });
  if (!r.ok) throw new Error(`kirimKontak gagal (HTTP ${r.status})`);
}

// FITUR BARU Jendela Malam: satu notifikasi ringkasan "N pesan baru" setelah antrean tertahan dibilas (lihat index.js).
async function laporRingkasan(tenantId, jumlah) {
  const r = await fetch(`${BACKEND_URL}/api/internal/baileys/ringkasan/${tenantId}`, {
    method: "POST",
    headers: _headers(),
    body: JSON.stringify({ jumlah }),
  });
  if (!r.ok) throw new Error(`laporRingkasan gagal (HTTP ${r.status})`);
}

module.exports = { ambilTenantTersambung, laporStatus, laporPesan, laporDibaca, laporAck, mediaBoleh, kirimKontak, laporRingkasan };
