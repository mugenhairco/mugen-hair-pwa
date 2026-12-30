// live_chat_cache.js — Cache lokal (IndexedDB) percakapan Live Chat, SATU entri per nomor pelanggan
// (PERMINTAAN Owner: Live Chat terasa seperti WhatsApp -- percakapan yang sudah pernah dibuka langsung tampil tanpa
// loading ulang, termasuk setelah widget ditutup/halaman dimuat ulang).
//
// ATURAN KEAMANAN & RETENSI (disepakati dengan Owner):
//  1. KUNCI per tenant + user + nomor (`<tenant_id>:<user_id>:<nomor>`) -- perangkat bersama tidak mencampur data
//     antar-tenant maupun antar-akun, dan entri milik akun lain TIDAK PERNAH dibaca (dicek ULANG di dalam rekaman).
//  2. SELURUH cache dihapus saat logout/sesi berakhir (state.js::clearSession() memanggil hapusSemua()).
//  3. Umur maksimal entri 7 hari sejak terakhir diperbarui; lewat itu dibuang saat dibaca.
//  4. Pesan yang lebih tua dari batas retensi server dibuang dari cache (server menghapus semua pesan sebelum tanggal 1
//     bulan berjalan di tanggal 10 -- lihat live_chat_db.hapus_kedaluwarsa()); pesan yang dihapus server di luar itu
//     (percakapan dihapus, foto dihapus otomatis) dikoreksi widget lewat `ids_cek` tiap sinkron.
//  5. Yang disimpan HANYA metadata/teks pesan (baris JSON dari API) -- TIDAK ada isi foto/dokumen (itu tetap diambil dari
//     server lewat /gambar/{id}, jadi foto yang sudah dihapus server tidak pernah "hidup lagi" dari cache).
//  6. Kalau IndexedDB tidak tersedia/gagal (mode privat, kuota, dll) SEMUA fungsi diam-diam no-op -- widget tetap jalan
//     seperti biasa tanpa cache. Tidak pernah melempar error ke pemanggil.

const MugenLiveChatCache = (() => {
  const NAMA_DB = "mugen-livechat";
  const NAMA_STORE = "thread";
  const VERSI_DB = 1;
  const UMUR_MAKS_MS = 7 * 24 * 60 * 60 * 1000;
  const MAKS_PESAN_PER_THREAD = 300;

  let _dbPromise = null;

  function _buka() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve) => {
      try {
        if (typeof indexedDB === "undefined") return resolve(null);
        const req = indexedDB.open(NAMA_DB, VERSI_DB);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(NAMA_STORE)) db.createObjectStore(NAMA_STORE, { keyPath: "kunci" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
    return _dbPromise;
  }

  function _identitas() {
    try {
      const u = MugenState.getUser();
      if (!u || u.id == null) return null;
      return { tenant: u.tenant_id == null ? 0 : u.tenant_id, user: u.id };
    } catch (e) {
      return null;
    }
  }

  function _kunci(idn, nomor) {
    return `${idn.tenant}:${idn.user}:${nomor}`;
  }

  // Batas retensi tampilan: server menghapus semua pesan sebelum tanggal 1 bulan berjalan pada tanggal 10 (+1 hari
  // toleransi); sebelum itu pesan bulan lalu masih sah. Dibandingkan sebagai string "YYYY-MM-DD" (waktu pesan = ISO WIB).
  function batasRetensi(sekarang = new Date()) {
    const wib = new Date(sekarang.getTime() + 7 * 60 * 60 * 1000); // geser ke WIB lalu baca komponen UTC
    let tahun = wib.getUTCFullYear();
    let bulan = wib.getUTCMonth() + 1;
    if (wib.getUTCDate() < 11) {
      bulan -= 1;
      if (bulan === 0) { bulan = 12; tahun -= 1; }
    }
    return `${tahun}-${String(bulan).padStart(2, "0")}-01`;
  }

  function _jalankan(mode, fn) {
    return _buka().then((db) => new Promise((resolve) => {
      if (!db) return resolve(null);
      try {
        const tx = db.transaction(NAMA_STORE, mode);
        const store = tx.objectStore(NAMA_STORE);
        const hasil = fn(store);
        tx.oncomplete = () => resolve(hasil && "result" in hasil ? hasil.result : true);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    }));
  }

  // Entri valid -> { pesan: [...], adaLebihLama: bool, diperbarui: ms }; tidak ada/kedaluwarsa/bukan milik akun ini -> null.
  async function ambil(nomor) {
    const idn = _identitas();
    if (!idn) return null;
    const kunci = _kunci(idn, nomor);
    const rec = await _jalankan("readonly", (store) => store.get(kunci));
    if (!rec || rec.tenant !== idn.tenant || rec.user !== idn.user || rec.nomor !== nomor) return null;
    if (Date.now() - rec.diperbarui > UMUR_MAKS_MS) {
      hapus(nomor);
      return null;
    }
    const batas = batasRetensi();
    const pesan = (rec.pesan || []).filter((p) => !p.waktu || String(p.waktu).slice(0, 10) >= batas);
    return { pesan, adaLebihLama: !!rec.adaLebihLama || pesan.length < (rec.pesan || []).length, diperbarui: rec.diperbarui };
  }

  async function simpan(nomor, { pesan, adaLebihLama }) {
    const idn = _identitas();
    if (!idn) return false;
    let daftar = pesan;
    let lebihLama = !!adaLebihLama;
    if (daftar.length > MAKS_PESAN_PER_THREAD) {
      daftar = daftar.slice(daftar.length - MAKS_PESAN_PER_THREAD);
      lebihLama = true;
    }
    // Hanya data JSON polos (tanpa properti sementara berawalan "_" seperti _blobUrl/_file milik bubble optimistik).
    const bersih = daftar.map((p) => {
      const o = {};
      for (const k of Object.keys(p)) if (k[0] !== "_") o[k] = p[k];
      return o;
    });
    const rec = {
      kunci: _kunci(idn, nomor), tenant: idn.tenant, user: idn.user, nomor,
      pesan: bersih, adaLebihLama: lebihLama, diperbarui: Date.now(),
    };
    return !!(await _jalankan("readwrite", (store) => { store.put(rec); }));
  }

  async function hapus(nomor) {
    const idn = _identitas();
    if (!idn) return false;
    return !!(await _jalankan("readwrite", (store) => { store.delete(_kunci(idn, nomor)); }));
  }

  // Dipanggil saat logout/sesi berakhir (state.js::clearSession()) -- kosongkan SEMUA entri, milik akun mana pun.
  async function hapusSemua() {
    try {
      await _jalankan("readwrite", (store) => { store.clear(); });
    } catch (e) { /* diamkan */ }
    return true;
  }

  return { ambil, simpan, hapus, hapusSemua, batasRetensi };
})();

window.MugenLiveChatCache = MugenLiveChatCache;
