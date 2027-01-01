// penahan.js — Jendela malam Live Chat (PERMINTAAN Owner): di jam malam (default 22.00-07.00 WIB), selama TIDAK ADA
// aplikasi yang sedang dipakai, laporan pesan/status centang dari WhatsApp toko TIDAK langsung dikirim ke backend
// (yang akan membangunkan database Neon tiap kejadian). Laporan itu DITAHAN di memori sidecar ini, lalu dikirim
// sekaligus begitu jendela malam berakhir ATAU begitu ada yang membuka aplikasi (backend memanggil
// POST /tenant/:id/aktif). Di luar jendela malam perilaku TIDAK berubah sama sekali (langsung diteruskan).
//
// Modul ini murni logika (tanpa jaringan/timer) supaya bisa diuji langsung dari Node -- lihat
// frontend/e2e/baileys-penahan.spec.js. Pemakaiannya ada di index.js.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

// "22-7" -> { mulai: 22, selesai: 7 }; "off"/kosong/tidak valid -> null (fitur mati). Format sama dengan env
// LIVE_CHAT_JENDELA_MALAM di backend (live_chat_jendela.py).
function bacaKonfigurasi(teks) {
  const t = String(teks === undefined || teks === null ? "22-7" : teks).trim().toLowerCase();
  if (!t || t === "off" || t === "mati") return null;
  const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(t);
  if (!m) return null;
  const mulai = Number(m[1]);
  const selesai = Number(m[2]);
  if (mulai > 23 || selesai > 23 || mulai === selesai) return null;
  return { mulai, selesai };
}

// Jam (0-23) di WIB untuk waktu epoch milidetik.
function jamWib(nowMs) {
  return new Date(nowMs + WIB_OFFSET_MS).getUTCHours();
}

function dalamJendela(nowMs, konfigurasi) {
  if (!konfigurasi) return false;
  const jam = jamWib(nowMs);
  const { mulai, selesai } = konfigurasi;
  // jendela yang melewati tengah malam (22 -> 7) maupun yang tidak (mis. 1 -> 5)
  return mulai > selesai ? (jam >= mulai || jam < selesai) : (jam >= mulai && jam < selesai);
}

function _perkiraanByte(body) {
  let n = 512; // overhead JSON
  if (body && typeof body === "object") {
    for (const k of ["gambar_base64", "file_base64"]) if (typeof body[k] === "string") n += body[k].length;
    for (const k of ["isi_teks", "balas_ke_teks_fallback"]) if (typeof body[k] === "string") n += body[k].length;
  }
  return n;
}

function buatPenahan({ konfigurasi, aktifMs = 15 * 60 * 1000, maksItem = 1000, maksByte = 30 * 1024 * 1024, now = () => Date.now() } = {}) {
  const aktifSampai = new Map(); // tenantId -> ms sampai kapan aplikasi dianggap sedang dipakai
  const antrean = new Map();     // tenantId -> [{ jenis: "pesan"|"ack", body, byte }]
  let totalByte = 0;

  const jendelaSekarang = () => dalamJendela(now(), konfigurasi);
  const aktif = (tenantId) => (aktifSampai.get(tenantId) || 0) > now();

  return {
    // Sedang jendela malam?
    dalamJendelaSekarang: jendelaSekarang,
    // Laporan untuk tenant ini harus ditahan? (jendela malam DAN tidak ada aplikasi aktif)
    harusTahan(tenantId) {
      return jendelaSekarang() && !aktif(tenantId);
    },
    // Aplikasi sedang dipakai (dipanggil backend) -- laporan langsung diteruskan sampai aktifMs berlalu tanpa sinyal baru.
    tandaiAktif(tenantId) {
      aktifSampai.set(tenantId, now() + aktifMs);
    },
    // Tambah ke antrean. Return false kalau antrean penuh (pemanggil WAJIB mengirim langsung supaya tidak ada yang hilang).
    tambah(tenantId, jenis, body) {
      const byte = _perkiraanByte(body);
      const daftar = antrean.get(tenantId) || [];
      if (daftar.length >= maksItem || totalByte + byte > maksByte) return false;
      daftar.push({ jenis, body, byte });
      antrean.set(tenantId, daftar);
      totalByte += byte;
      return true;
    },
    // Tenant yang antreannya tidak kosong DAN sudah boleh dikirim (jendela berakhir / aplikasi aktif).
    siapKirim() {
      const hasil = [];
      for (const [tenantId, daftar] of antrean) {
        if (daftar.length && !this.harusTahan(tenantId)) hasil.push(tenantId);
      }
      return hasil;
    },
    // Ambil SEMUA isi antrean tenant ini (dan kosongkan).
    ambil(tenantId) {
      const daftar = antrean.get(tenantId) || [];
      antrean.delete(tenantId);
      for (const it of daftar) totalByte -= it.byte;
      return daftar;
    },
    // Kembalikan item yang belum sempat terkirim ke DEPAN antrean (urutan asli terjaga).
    kembalikan(tenantId, items) {
      if (!items.length) return;
      const sisa = antrean.get(tenantId) || [];
      antrean.set(tenantId, [...items, ...sisa]);
      for (const it of items) totalByte += it.byte;
    },
    ukuran(tenantId) {
      return (antrean.get(tenantId) || []).length;
    },
    totalByte: () => totalByte,
  };
}

// Pembilas antrean: kirim semua laporan yang tertahan untuk satu tenant ke backend. Pesan disimpan TANPA notifikasi
// per-pesan (`tertunda: true`), lalu SATU notifikasi ringkasan (laporRingkasan). Gagal sementara (jaringan/5xx/429) ->
// sisanya dikembalikan ke depan antrean (urutan terjaga) dan dicoba lagi pada siklus berikutnya; 4xx lain = ditolak
// permanen, dibuang supaya antrean tidak macet. Satu tenant tidak dibilas paralel (penjaga _sedang).
function buatPembilas({ penahan, backend, log = console.error }) {
  const sedang = new Set();
  return async function bilas(tenantId) {
    if (sedang.has(tenantId)) return { dilewati: true };
    sedang.add(tenantId);
    try {
      const items = penahan.ambil(tenantId);
      let terkirim = 0;
      let jumlahMasuk = 0;
      let dibuang = 0;
      let tertahanLagi = 0;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        try {
          if (it.jenis === "pesan") await backend.laporPesan(tenantId, { ...it.body, tertunda: true });
          else await backend.laporAck(tenantId, it.body);
          terkirim += 1;
          if (it.jenis === "pesan" && it.body && it.body.arah === "masuk") jumlahMasuk += 1;
        } catch (e) {
          const m = /HTTP (\d+)/.exec((e && e.message) || "");
          const kode = m ? Number(m[1]) : 0;
          if (kode >= 400 && kode < 500 && kode !== 429) {
            log(`[tenant ${tenantId}] laporan tertahan ditolak backend (HTTP ${kode}), dibuang: ${e.message}`);
            dibuang += 1;
            continue;
          }
          tertahanLagi = items.length - i;
          penahan.kembalikan(tenantId, items.slice(i));
          log(`[tenant ${tenantId}] gagal membilas antrean, dicoba lagi: ${e && e.message}`);
          break;
        }
      }
      if (jumlahMasuk > 0) {
        try {
          await backend.laporRingkasan(tenantId, jumlahMasuk);
        } catch (e) {
          log(`[tenant ${tenantId}] gagal kirim ringkasan: ${e && e.message}`);
        }
      }
      return { terkirim, jumlahMasuk, dibuang, tertahanLagi };
    } finally {
      sedang.delete(tenantId);
    }
  };
}

module.exports = { bacaKonfigurasi, dalamJendela, jamWib, buatPenahan, buatPembilas };
