"""live_chat_db.py — FITUR BARU "Live Chat": Inbox WhatsApp customer terintegrasi
=============================================================================
PERMINTAAN Owner: Live Chat HANYA lewat koneksi WhatsApp Web sendiri (lihat
live_chat_baileys_db.py, library Baileys) -- Fonnte (dipakai whatsapp_service.py
KHUSUS reminder/OTP/notifikasi booking otomatis, SAMA SEKALI TIDAK disentuh)
SUDAH TIDAK dipakai sama sekali untuk fitur ini (jalur webhook Fonnte +
fallback kirimnya sudah dihapus total dari routers/live_chat.py, lihat
riwayat git kalau perlu arsip kodenya). Pesan masuk dari customer MAUPUN
keluar (dari Rivoir atau diketik manual dari HP toko) sama-sama dilaporkan
baileys-service lewat routers/live_chat_baileys.py.

Retensi otomatis (REVISI PERMINTAAN Owner -- diseragamkan dengan jadwal
Pembersihan Data Bulanan Otomatis, lihat data_purge_db.py & routers/
cron_live_chat_purge.py): SATU kali sebulan (cron eksternal dikonfigurasi
menembak tanggal 10), hapus_kedaluwarsa() menghapus PERMANEN seluruh pesan
(gambar MAUPUN teks) dengan `waktu` sebelum tanggal 1 bulan berjalan --
TANPA arsip PDF (beda dari sebagian kategori di data_purge_db.py). Jadwal
LAMA (gambar >24 jam / teks >7 hari sejak dibuka_di_rivoir_at, dipicu
SERING/tiap jam) sudah tidak dipakai lagi.

Tabel baru murni milik modul ini -- init_live_chat_db() dipanggil dari
main.py on_startup() jalur SQLite. Jalur PostgreSQL: tabel yang SAMA
dibuat di postgres_schema.py."""

import io
import logging
import os
import threading
import time
import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

from PIL import Image, ImageOps

import r2_storage
from database import get_conn

logger = logging.getLogger("mugen.live_chat")

# BUGFIX (laporan Owner: jam pesan di Live Chat ikut jam server, bukan jam
# lokal Indonesia): SEBELUMNYA modul ini pakai datetime.now() polos (naive,
# ikut jam sistem container Render yang UTC) -- frontend (pages/live_chat.js
# ::_formatWaktu()) mem-parsing string TANPA offset itu seolah SUDAH jam
# lokal browser (standar parsing JS Date), jadi tampil mundur ~7 jam dari WIB
# sungguhan. Pola yang BENAR (dipakai konsisten modul lain: attendance_db.py/
# booking_db.py/pos_db.py/dkk, lihat _sekarang_wib()): datetime SADAR ZONA
# (aware, bawa offset "+07:00" di isoformat()-nya) -- begitu offset itu ada,
# JS Date mem-parsingnya dengan BENAR sebagai instant absolut, baru dirender
# ke zona lokal browser lewat toLocaleTimeString().
WIB = ZoneInfo("Asia/Jakarta")


def _sekarang_wib() -> datetime:
    return datetime.now(WIB)


# BUGFIX (laporan Owner: waktu pesan Live Chat yang tampil memakai waktu
# KAPAN Rivoir memprosesnya, bukan kapan WhatsApp sungguhan menerima/
# mengirim pesan itu -- paling terasa untuk pesan susulan yang datang
# beruntun begitu baileys-service bangun lagi dari tidur, lihat docstring
# index.js::_teruskanPesan()): `waktu_wa_epoch` (detik epoch UTC dari
# WhatsApp sendiri, opsional -- None kalau tidak dikirim si pemanggil, mis.
# service lama belum redeploy) dikonversi ke zona WIB yang sama persis
# dipakai _sekarang_wib(), supaya konsisten dengan kolom `waktu` yang sudah
# ada (selalu aware +07:00, bukan naive).
def _waktu_pesan(waktu_wa_epoch: int | None) -> datetime:
    if waktu_wa_epoch:
        return datetime.fromtimestamp(waktu_wa_epoch, tz=WIB)
    return _sekarang_wib()


GAMBAR_EXT_KE_CONTENT_TYPE = {
    "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp",
}
MAKS_UKURAN_GAMBAR_BYTES = 10 * 1024 * 1024  # 10MB -- generos, WA sendiri kompres sebelum kirim

# FITUR BARU Kirim/Terima File (PERMINTAAN Owner): foto (selalu diperkecil lagi di server --
# _kompres_gambar_penuh()), PDF, dan Excel. Dokumen maksimal 5 MB per file.
DOKUMEN_EXT_KE_CONTENT_TYPE = {
    "pdf": "application/pdf",
    "xls": "application/vnd.ms-excel",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}
MAKS_UKURAN_DOKUMEN_BYTES = 5 * 1024 * 1024
# Kuota pemakaian media (foto + dokumen, terkirim + diterima) per tenant per bulan (WIB).
# Dihitung dari ukuran file yang BENAR-BENAR disimpan/dikirim (foto sesudah diperkecil).
# FITUR BARU Terima Stiker (PERMINTAAN Owner): stiker WhatsApp = WebP (statis/animasi) kecil. Disimpan
# sebagai jenis='gambar' APA ADANYA (tanpa diperkecil/thumbnail supaya animasi & transparansi tidak
# hilang) dengan penanda file_nama_asli='stiker' -- jadi retensi/jadwal hapus/kuota otomatis ikut foto.
NAMA_ASLI_STIKER = "stiker"
MAKS_UKURAN_STIKER_BYTES = 1024 * 1024  # 1 MB (stiker WA normal 20-100 KB, animasi paling besar ~500 KB)
KUOTA_MEDIA_BULANAN_BYTES = int(float(os.environ.get("LIVE_CHAT_KUOTA_MEDIA_MB", "20")) * 1024 * 1024)
PESAN_KUOTA_MEDIA_MASUK = "Batas penggunaan layanan melebihi batas. File dari pelanggan tidak dapat diterima, hubungi customer service."
PESAN_KUOTA_MEDIA_KIRIM = "Batas penggunaan layanan melebihi batas. Pengiriman file ditolak, hubungi customer service."


def init_live_chat_db():
    with get_conn() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS live_chat_pesan (
                id                   INTEGER PRIMARY KEY AUTOINCREMENT,
                tenant_id            INTEGER NOT NULL,
                arah                 TEXT NOT NULL,   -- 'masuk' (dari customer) / 'keluar' (balasan Owner/Admin)
                nomor_wa             TEXT NOT NULL,
                nama_kontak          TEXT,
                jenis                TEXT NOT NULL,   -- 'teks' / 'gambar'
                isi_teks             TEXT,
                gambar_filename      TEXT,
                gambar_data          BLOB,
                gambar_r2_key        TEXT,
                gambar_content_type  TEXT,
                gambar_thumb_data         BLOB,
                gambar_thumb_content_type TEXT,
                waktu                TEXT NOT NULL,
                dibuka_di_rivoir_at  TEXT
            )
        """)
        # FITUR BARU Dukungan Gambar Masuk -- Thumbnail Otomatis (PERMINTAAN
        # Owner): tabel ini SUDAH ADA sejak sebelum kolom ini ditambahkan di
        # produksi, jadi CREATE TABLE IF NOT EXISTS di atas tidak cukup --
        # ALTER TABLE idempotent, pola SAMA PERSIS `dibaca_hingga_waktu` di
        # bawah. Disimpan LANGSUNG sebagai BLOB di tabel yang sama (BUKAN
        # R2) -- thumbnail-nya kecil (target 10-30KB, lihat _buat_thumbnail_
        # gambar()), satu DELETE baris pesan otomatis ikut membersihkan
        # thumbnail-nya juga, tidak perlu logika hapus terpisah.
        kolom_pesan = [r["name"] for r in conn.execute("PRAGMA table_info(live_chat_pesan)").fetchall()]
        if "gambar_thumb_data" not in kolom_pesan:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN gambar_thumb_data BLOB")
        if "gambar_thumb_content_type" not in kolom_pesan:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN gambar_thumb_content_type TEXT")
        # FITUR BARU Status Kirim ala WhatsApp (Tahap 2, PERMINTAAN Owner): status
        # pesan KELUAR -- NULL/'terkirim' (centang 1), 'diterima' (centang 2),
        # 'dibaca' (centang 2 biru). Diisi dari kabar ack WhatsApp (GOWA
        # `message.ack`) lewat update_status_kirim(); hanya relevan untuk arah='keluar'.
        if "status_kirim" not in kolom_pesan:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN status_kirim TEXT")
        # FITUR BARU Kirim/Terima File: jenis='dokumen' (PDF/Excel) memakai kolom gambar_* yang
        # sama (nama file unik, data/R2, content-type) + nama asli & ukuran untuk tampilan;
        # jenis='sistem' = keterangan dari Rivoir (mis. batas kuota media terlampaui).
        if "file_nama_asli" not in kolom_pesan:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN file_nama_asli TEXT")
        if "file_ukuran" not in kolom_pesan:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN file_ukuran INTEGER")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS live_chat_kuota_media (
                tenant_id      INTEGER NOT NULL,
                bulan          TEXT NOT NULL,
                bytes_terpakai INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (tenant_id, bulan)
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_live_chat_pesan_tenant_waktu ON live_chat_pesan(tenant_id, waktu)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_live_chat_pesan_tenant_nomor ON live_chat_pesan(tenant_id, nomor_wa, waktu)")
        # Kursor halaman Live Chat berbasis id (lihat list_pesan_thread_halaman()).
        conn.execute("CREATE INDEX IF NOT EXISTS idx_live_chat_pesan_tenant_nomor_id ON live_chat_pesan(tenant_id, nomor_wa, id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_live_chat_pesan_dibuka ON live_chat_pesan(dibuka_di_rivoir_at)")
        # FITUR BARU Menu Aksi per percakapan (PERMINTAAN Owner): "Tandai
        # Penting" perlu disimpan per (tenant_id, nomor_wa) -- BUKAN per
        # pesan -- supaya tetap tersimpan lintas reload walau pesan baru
        # terus masuk/keluar di thread itu. Tabel kecil TERPISAH (bukan
        # kolom baru di live_chat_pesan) karena ini properti PERCAKAPAN,
        # bukan properti satu baris pesan.
        conn.execute("""
            CREATE TABLE IF NOT EXISTS live_chat_kontak_meta (
                tenant_id  INTEGER NOT NULL,
                nomor_wa   TEXT NOT NULL,
                penting    INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (tenant_id, nomor_wa)
            )
        """)
        # FITUR BARU Sinkronisasi Status Belum Dibaca (WhatsApp asli <->
        # Live Chat Rivoir, PERMINTAAN Owner): kolom baru di tabel yang
        # SUDAH ADA (migrasi ALTER TABLE idempotent, pola SAMA PERSIS
        # booking_notif_dimatikan_migrasi.py -- tabel ini sendiri sudah
        # pernah dibuat di produksi SEBELUM kolom ini ada, jadi tidak cukup
        # cuma CREATE TABLE IF NOT EXISTS di atas). Menyimpan kapan terakhir
        # pesan customer "dianggap sudah dibaca" lewat WhatsApp ASLI (linked
        # device lain, termasuk HP toko -- lihat baileys-service/index.js::
        # listener "chats.update" unreadCount=0) -- lihat tandai_dibaca_
        # wa_asli() & list_kontak() di bawah untuk bagaimana ini digabung
        # dengan status "sudah dibalas" yang sudah ada sebelumnya.
        kolom_meta = [r["name"] for r in conn.execute("PRAGMA table_info(live_chat_kontak_meta)").fetchall()]
        if "dibaca_hingga_waktu" not in kolom_meta:
            conn.execute("ALTER TABLE live_chat_kontak_meta ADD COLUMN dibaca_hingga_waktu TEXT")
        # FITUR BARU Nama Kontak Live Chat (PERMINTAAN Owner: "nama kontak
        # yang sudah tersimpan di WA toko tampil di Live Chat") -- nama
        # address book yang disinkron baileys-service dari GOWA (GET
        # /user/my/contacts, lihat docstring simpan_nama_kontak_massal()
        # di bawah). DISENGAJA di tabel meta ini (properti KONTAK, bukan
        # properti satu pesan) -- bukan kolom live_chat_pesan.nama_kontak
        # yang sudah ada (itu tetap dibiarkan apa adanya, diam-diam selalu
        # kosong sejak migrasi GOWA, lihat list_kontak() untuk bagaimana
        # keduanya digabung).
        if "nama_kontak" not in kolom_meta:
            conn.execute("ALTER TABLE live_chat_kontak_meta ADD COLUMN nama_kontak TEXT")


# ---------------------------------------------------------------------------
# Pesan
# ---------------------------------------------------------------------------

def simpan_pesan_teks_masuk(tenant_id: int, nomor_wa: str, nama_kontak: str, isi_teks: str,
                             waktu_wa_epoch: int | None = None, baileys_msg_id: str | None = None,
                             balas_ke_pesan_id: int | None = None, balas_ke_fallback_teks: str | None = None,
                             balas_ke_fallback_jenis: str | None = None) -> int:
    """FITUR BARU Reply WhatsApp (PERMINTAAN Owner): `baileys_msg_id` SEKARANG
    ikut disimpan utk pesan MASUK juga (sebelumnya HANYA pesan keluar,
    lihat simpan_pesan_teks_keluar()) -- WAJIB supaya kalau Admin membalas
    pesan customer ini LEWAT Live Chat, kirim_balasan() di routers/
    live_chat.py tahu ID WhatsApp pesan ini untuk dikirim sebagai
    `reply_message_id` ke GOWA. `balas_ke_*` -- lihat docstring
    live_chat_baileys_db.py::init_live_chat_baileys_db() utk penjelasan
    masing-masing kolom."""
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, nama_kontak, jenis, isi_teks, waktu, "
            "baileys_msg_id, balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis) "
            "VALUES (?, 'masuk', ?, ?, 'teks', ?, ?, ?, ?, ?, ?)",
            (tenant_id, nomor_wa, nama_kontak, isi_teks, _waktu_pesan(waktu_wa_epoch).isoformat(timespec="seconds"),
             baileys_msg_id, balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis),
        )
        return cur.lastrowid


# FITUR BARU Dukungan Gambar Masuk -- Thumbnail Otomatis (PERMINTAAN
# Owner): placeholder kecil ditampilkan SEGERA di Live Chat (lihat pages/
# live_chat.js::_bungkusGambar()), gambar resolusi penuh baru diunduh saat
# ikon download diklik -- TIDAK pernah otomatis.
_THUMB_MAKS_DIMENSI_PX = 240
_THUMB_TARGET_MAKS_BYTES = 30 * 1024  # "sekitar 10-30KB", best-effort
_THUMB_KUALITAS_BERTAHAP = (60, 45, 30, 20)


def _buat_thumbnail_gambar(konten: bytes) -> bytes | None:
    """Pola PERSIS booking_db.py::_perkecil_foto_barber() (Pillow sudah
    terpasang untuk itu) -- SELALU keluaran WEBP (beda dari fungsi itu
    yang mempertahankan format asli) karena ini thumbnail baru, bukan
    varian dari file yang sudah ada. Coba quality menurun bertahap sampai
    ukuran <= _THUMB_TARGET_MAKS_BYTES ("sekitar 10-30KB kalau
    memungkinkan" -- best-effort, BUKAN gagal keras kalau gambar sumber
    memang padat/detail jadi tidak bisa turun sampai target itu, dipakai
    hasil quality TERENDAH yang sudah dicoba). Kegagalan proses (file
    aneh/corrupt tapi lolos validasi ekstensi) -> return None, TIDAK
    PERNAH membatalkan penyimpanan pesan gambar aslinya -- pemanggil
    (simpan_pesan_gambar_masuk()) tetap menyimpan foto asli apa pun
    hasilnya di sini."""
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(konten)))
        img.thumbnail((_THUMB_MAKS_DIMENSI_PX, _THUMB_MAKS_DIMENSI_PX), Image.Resampling.LANCZOS)
        if img.mode not in ("RGB", "RGBA", "L"):
            img = img.convert("RGB")
        hasil = None
        for kualitas in _THUMB_KUALITAS_BERTAHAP:
            buf = io.BytesIO()
            img.save(buf, format="WEBP", quality=kualitas)
            hasil = buf.getvalue()
            if len(hasil) <= _THUMB_TARGET_MAKS_BYTES:
                break
        return hasil
    except Exception:
        logger.warning("Gagal membuat thumbnail gambar Live Chat, pesan tetap disimpan tanpa thumbnail.", exc_info=True)
        return None


# PERMINTAAN Owner (lanjutan fitur Dukungan Gambar Masuk): gambar PENUH
# (bukan thumbnail -- lihat _THUMB_* di atas, target beda) yang disimpan
# ke R2/BLOB JUGA dikompres, supaya ukuran file tidak sebesar hasil kirim
# WhatsApp apa adanya. Dimensi dibatasi generos (jauh di atas resolusi
# layar HP mana pun) supaya detail tidak hilang terlihat.
_GAMBAR_PENUH_MAKS_DIMENSI_PX = 1600
_GAMBAR_PENUH_TARGET_MAKS_BYTES = 500 * 1024  # ~500KB
_GAMBAR_PENUH_KUALITAS_BERTAHAP = (85, 70, 55, 40)


def _kompres_gambar_penuh(konten: bytes, ext: str) -> bytes | None:
    """Pola PERSIS booking_db.py::_perkecil_foto_barber() (dimensi+quality
    bertahap, format dipertahankan sesuai ekstensi asli -- BEDA dari
    _buat_thumbnail_gambar() yang selalu WebP). "Sekitar 500KB" best-effort
    -- gambar yang memang sangat detail/kompleks bisa saja tetap sedikit
    di atas itu di quality terendah yang dicoba, BUKAN gagal keras. Return
    None kalau gambar sudah di bawah target (tidak perlu diproses ulang),
    hasil proses TIDAK lebih kecil dari aslinya (jarang, tapi jaga-jaga),
    ekstensi tidak dikenal, ATAU proses gagal (file aneh/corrupt) --
    pemanggil (simpan_pesan_gambar_masuk()) fallback ke bytes asli di
    SEMUA kasus None, TIDAK PERNAH membatalkan penyimpanan."""
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(konten)))
        if (img.width <= _GAMBAR_PENUH_MAKS_DIMENSI_PX and img.height <= _GAMBAR_PENUH_MAKS_DIMENSI_PX
                and len(konten) <= _GAMBAR_PENUH_TARGET_MAKS_BYTES):
            return None
        img.thumbnail((_GAMBAR_PENUH_MAKS_DIMENSI_PX, _GAMBAR_PENUH_MAKS_DIMENSI_PX), Image.Resampling.LANCZOS)
        hasil = None
        if ext in ("jpg", "jpeg"):
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            for kualitas in _GAMBAR_PENUH_KUALITAS_BERTAHAP:
                buf = io.BytesIO()
                img.save(buf, format="JPEG", quality=kualitas, optimize=True)
                hasil = buf.getvalue()
                if len(hasil) <= _GAMBAR_PENUH_TARGET_MAKS_BYTES:
                    break
        elif ext == "webp":
            for kualitas in _GAMBAR_PENUH_KUALITAS_BERTAHAP:
                buf = io.BytesIO()
                img.save(buf, format="WEBP", quality=kualitas)
                hasil = buf.getvalue()
                if len(hasil) <= _GAMBAR_PENUH_TARGET_MAKS_BYTES:
                    break
        elif ext == "png":
            buf = io.BytesIO()
            img.save(buf, format="PNG", optimize=True)
            hasil = buf.getvalue()
        else:
            return None
        return hasil if hasil and len(hasil) < len(konten) else None
    except Exception:
        logger.warning("Gagal mengompres gambar penuh Live Chat, pesan tetap disimpan dengan ukuran asli.", exc_info=True)
        return None


def _bulan_wib() -> str:
    return _sekarang_wib().strftime("%Y-%m")


def pemakaian_media_bulan_ini(tenant_id: int) -> int:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT bytes_terpakai FROM live_chat_kuota_media WHERE tenant_id = ? AND bulan = ?",
            (tenant_id, _bulan_wib()),
        ).fetchone()
    return int(row["bytes_terpakai"]) if row else 0


def media_boleh(tenant_id: int, ukuran: int = 0) -> bool:
    """True kalau pemakaian media bulan ini + `ukuran` belum melewati kuota. `ukuran` <= 0
    (belum diketahui, mis. cek awal sebelum mengunduh file masuk) = True selama kuota belum habis."""
    terpakai = pemakaian_media_bulan_ini(tenant_id)
    if ukuran <= 0:
        return terpakai < KUOTA_MEDIA_BULANAN_BYTES
    return terpakai + ukuran <= KUOTA_MEDIA_BULANAN_BYTES


def status_kuota_media(tenant_id: int) -> dict:
    terpakai = pemakaian_media_bulan_ini(tenant_id)
    return {"terpakai": terpakai, "batas": KUOTA_MEDIA_BULANAN_BYTES, "sisa": max(KUOTA_MEDIA_BULANAN_BYTES - terpakai, 0)}


def catat_pemakaian_media(tenant_id: int, ukuran: int) -> None:
    if not ukuran or ukuran <= 0:
        return
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO live_chat_kuota_media (tenant_id, bulan, bytes_terpakai) VALUES (?, ?, ?) "
            "ON CONFLICT(tenant_id, bulan) DO UPDATE SET bytes_terpakai = live_chat_kuota_media.bytes_terpakai + excluded.bytes_terpakai",
            (tenant_id, _bulan_wib(), int(ukuran)),
        )


def siapkan_gambar_untuk_simpan(filename_asli: str, konten: bytes) -> dict:
    """Validasi + perkecil foto (SELALU, ~500 KB / maks. 1600 px) + thumbnail. Dipakai foto masuk
    MAUPUN foto keluar. Return {nama_file, content_type, konten, thumb, ukuran}."""
    nama_file, content_type = r2_storage.validasi_dan_beri_nama(
        filename_asli, konten, GAMBAR_EXT_KE_CONTENT_TYPE, "gambar",
        maks_ukuran_bytes=MAKS_UKURAN_GAMBAR_BYTES)
    thumb_data = _buat_thumbnail_gambar(konten)
    konten = _kompres_gambar_penuh(konten, nama_file.rsplit(".", 1)[-1].lower()) or konten
    return {"nama_file": nama_file, "content_type": content_type, "konten": konten,
            "thumb": thumb_data, "ukuran": len(konten)}


def _simpan_konten(nama_file: str, konten: bytes, content_type: str):
    """(r2_key, data_kolom): ke R2 kalau aktif, kalau tidak langsung di kolom BLOB."""
    if r2_storage.IS_ENABLED:
        return r2_storage.upload("live-chat", nama_file, konten, content_type), None
    return None, konten


def simpan_pesan_gambar_masuk(tenant_id: int, nomor_wa: str, nama_kontak: str,
                               filename_asli: str, konten: bytes, baileys_msg_id: str | None = None,
                               balas_ke_pesan_id: int | None = None, balas_ke_fallback_teks: str | None = None,
                               balas_ke_fallback_jenis: str | None = None, siap: dict | None = None) -> int:
    g = siap or siapkan_gambar_untuk_simpan(filename_asli, konten)
    r2_key, data_kolom = _simpan_konten(g["nama_file"], g["konten"], g["content_type"])
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, nama_kontak, jenis, "
            "gambar_filename, gambar_data, gambar_r2_key, gambar_content_type, "
            "gambar_thumb_data, gambar_thumb_content_type, waktu, baileys_msg_id, "
            "balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis, file_ukuran) "
            "VALUES (?, 'masuk', ?, ?, 'gambar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (tenant_id, nomor_wa, nama_kontak, g["nama_file"], data_kolom, r2_key, g["content_type"],
             g["thumb"], "image/webp" if g["thumb"] else None,
             _sekarang_wib().isoformat(timespec="seconds"), baileys_msg_id,
             balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis, g["ukuran"]),
        )
        pesan_id = cur.lastrowid
    catat_pemakaian_media(tenant_id, g["ukuran"])
    return pesan_id


def validasi_stiker(konten: bytes) -> None:
    """Stiker harus WebP asli (header RIFF....WEBP), tidak kosong, maks. MAKS_UKURAN_STIKER_BYTES."""
    if not konten:
        raise ValueError("File stiker kosong.")
    if len(konten) > MAKS_UKURAN_STIKER_BYTES:
        raise ValueError("Ukuran stiker melebihi batas.")
    if not (konten[:4] == b"RIFF" and konten[8:12] == b"WEBP"):
        raise ValueError("Format stiker tidak didukung.")


def simpan_pesan_stiker_masuk(tenant_id: int, nomor_wa: str, nama_kontak: str | None, konten: bytes,
                               baileys_msg_id: str | None = None, balas_ke_pesan_id: int | None = None,
                               balas_ke_fallback_teks: str | None = None,
                               balas_ke_fallback_jenis: str | None = None) -> int:
    """Stiker dari pelanggan. Raise ValueError kalau bukan WebP valid / terlalu besar."""
    validasi_stiker(konten)
    nama_file = f"{uuid.uuid4().hex}.webp"
    r2_key, data_kolom = _simpan_konten(nama_file, konten, "image/webp")
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, nama_kontak, jenis, "
            "gambar_filename, gambar_data, gambar_r2_key, gambar_content_type, waktu, baileys_msg_id, "
            "balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis, file_nama_asli, file_ukuran) "
            "VALUES (?, 'masuk', ?, ?, 'gambar', ?, ?, ?, 'image/webp', ?, ?, ?, ?, ?, ?, ?)",
            (tenant_id, nomor_wa, nama_kontak, nama_file, data_kolom, r2_key,
             _sekarang_wib().isoformat(timespec="seconds"), baileys_msg_id,
             balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis,
             NAMA_ASLI_STIKER, len(konten)),
        )
        pesan_id = cur.lastrowid
    catat_pemakaian_media(tenant_id, len(konten))
    return pesan_id


def simpan_pesan_gambar_keluar(tenant_id: int, nomor_wa: str, filename_asli: str, konten: bytes,
                                baileys_msg_id: str | None = None, siap: dict | None = None) -> int:
    """Foto yang DIKIRIM dari Rivoir. `siap` = hasil siapkan_gambar_untuk_simpan() kalau pemanggil
    sudah memprosesnya (dipakai kirim_file() supaya foto diperkecil SEKALI, lalu bytes yang SAMA
    dikirim ke WhatsApp dan disimpan)."""
    g = siap or siapkan_gambar_untuk_simpan(filename_asli, konten)
    r2_key, data_kolom = _simpan_konten(g["nama_file"], g["konten"], g["content_type"])
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, jenis, "
            "gambar_filename, gambar_data, gambar_r2_key, gambar_content_type, "
            "gambar_thumb_data, gambar_thumb_content_type, waktu, baileys_msg_id, file_ukuran) "
            "VALUES (?, 'keluar', ?, 'gambar', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (tenant_id, nomor_wa, g["nama_file"], data_kolom, r2_key, g["content_type"],
             g["thumb"], "image/webp" if g["thumb"] else None,
             _sekarang_wib().isoformat(timespec="seconds"), baileys_msg_id, g["ukuran"]),
        )
        pesan_id = cur.lastrowid
    catat_pemakaian_media(tenant_id, g["ukuran"])
    if baileys_msg_id:
        tertunda = ambil_ack_tertunda(tenant_id, baileys_msg_id)
        if tertunda:
            update_status_kirim(tenant_id, [baileys_msg_id], tertunda)
    return pesan_id


def validasi_dokumen(filename_asli: str, konten: bytes) -> tuple:
    """Validasi PDF/Excel (ekstensi, tidak kosong, maks. 5 MB). Return (nama_file_unik, content_type)."""
    return r2_storage.validasi_dan_beri_nama(
        filename_asli, konten, DOKUMEN_EXT_KE_CONTENT_TYPE, "dokumen (PDF atau Excel)",
        maks_ukuran_bytes=MAKS_UKURAN_DOKUMEN_BYTES)


def _bersihkan_nama_asli(nama: str | None, cadangan: str) -> str:
    nama = (nama or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    nama = "".join(ch for ch in nama if ch.isprintable() and ch not in '<>:"|?*')[:120]
    return nama or cadangan


def simpan_pesan_dokumen(tenant_id: int, arah: str, nomor_wa: str, filename_asli: str, konten: bytes,
                          baileys_msg_id: str | None = None, nama_kontak: str | None = None,
                          balas_ke_pesan_id: int | None = None, balas_ke_fallback_teks: str | None = None,
                          balas_ke_fallback_jenis: str | None = None) -> int:
    """PDF/Excel (arah 'masuk' dari pelanggan atau 'keluar' dari Rivoir). Mengikuti jadwal penghapusan
    yang sama dengan foto (lihat hapus_gambar_sudah_dibaca()/hapus_kedaluwarsa())."""
    nama_file, content_type = validasi_dokumen(filename_asli, konten)
    r2_key, data_kolom = _simpan_konten(nama_file, konten, content_type)
    nama_asli = _bersihkan_nama_asli(filename_asli, nama_file)
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, nama_kontak, jenis, "
            "gambar_filename, gambar_data, gambar_r2_key, gambar_content_type, waktu, baileys_msg_id, "
            "balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis, file_nama_asli, file_ukuran) "
            "VALUES (?, ?, ?, ?, 'dokumen', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (tenant_id, arah, nomor_wa, nama_kontak, nama_file, data_kolom, r2_key, content_type,
             _sekarang_wib().isoformat(timespec="seconds"), baileys_msg_id,
             balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis, nama_asli, len(konten)),
        )
        pesan_id = cur.lastrowid
    catat_pemakaian_media(tenant_id, len(konten))
    if arah == "keluar" and baileys_msg_id:
        tertunda = ambil_ack_tertunda(tenant_id, baileys_msg_id)
        if tertunda:
            update_status_kirim(tenant_id, [baileys_msg_id], tertunda)
    return pesan_id


def simpan_pesan_sistem(tenant_id: int, nomor_wa: str, isi_teks: str, baileys_msg_id: str | None = None) -> int:
    """Keterangan dari Rivoir di dalam percakapan (jenis='sistem', arah 'masuk' supaya tampil sebagai
    pemberitahuan baru) -- mis. file pelanggan ditolak karena kuota media bulanan habis."""
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, jenis, isi_teks, waktu, baileys_msg_id) "
            "VALUES (?, 'masuk', ?, 'sistem', ?, ?, ?)",
            (tenant_id, nomor_wa, isi_teks, _sekarang_wib().isoformat(timespec="seconds"), baileys_msg_id),
        )
        return cur.lastrowid


def simpan_pesan_teks_keluar(tenant_id: int, nomor_wa: str, isi_teks: str, baileys_msg_id: str = None,
                              waktu_wa_epoch: int | None = None, balas_ke_pesan_id: int | None = None,
                              balas_ke_fallback_teks: str | None = None,
                              balas_ke_fallback_jenis: str | None = None) -> int:
    """`baileys_msg_id` HANYA diisi kalau pesan ini dikirim lewat jalur
    Baileys (lihat live_chat_baileys_db.py) -- dipakai routers/live_chat_
    baileys.py mencocokkan event "pesan keluar" yang dilaporkan BALIK oleh
    Baileys (Baileys melihat SEMUA pesan keluar, termasuk yang baru saja
    dikirim lewat sini sendiri) supaya tidak tersimpan dobel. `waktu_wa_epoch`
    -- lihat docstring _waktu_pesan(). `balas_ke_*` (FITUR BARU Reply
    WhatsApp, PERMINTAAN Owner) -- diisi KEDUANYA: routers/live_chat.py::
    kirim_balasan() (Admin balas LEWAT Live Chat, tahu persis pesan mana
    yang dibalas) MAUPUN routers/live_chat_baileys.py::lapor_pesan() cabang
    arah='keluar' (Admin balas lewat WhatsApp ASLI di HP toko -- webhook
    GOWA membawa replied_to_id/quoted_body sendiri)."""
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, jenis, isi_teks, waktu, baileys_msg_id, "
            "balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis) "
            "VALUES (?, 'keluar', ?, 'teks', ?, ?, ?, ?, ?, ?)",
            (tenant_id, nomor_wa, isi_teks, _waktu_pesan(waktu_wa_epoch).isoformat(timespec="seconds"), baileys_msg_id,
             balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis),
        )
        pesan_id = cur.lastrowid
    # Ack WhatsApp ("diterima"/"dibaca") bisa tiba SEBELUM baris ini sempat tersimpan (pesan
    # dikirim dulu, baru disimpan) -- terapkan ack yang sempat tertunda untuk id ini.
    if baileys_msg_id:
        tertunda = ambil_ack_tertunda(tenant_id, baileys_msg_id)
        if tertunda:
            update_status_kirim(tenant_id, [baileys_msg_id], tertunda)
    return pesan_id


def update_status_kirim(tenant_id: int, baileys_msg_ids: list, status: str) -> int:
    """FITUR BARU Status Kirim ala WhatsApp (Tahap 2): naikkan status pesan KELUAR
    berdasarkan kabar ack WhatsApp. Aturan:
    * hanya 'diterima' atau 'dibaca' yang valid;
    * status hanya boleh NAIK (terkirim < diterima < dibaca) -- ack "diterima" yang
      terlambat tidak pernah menurunkan pesan yang sudah 'dibaca';
    * dibatasi ke tenant ini dan arah='keluar' saja (isolasi tenant + pesan masuk tidak disentuh);
    * id tak dikenal diabaikan diam-diam. Mengembalikan jumlah baris yang berubah."""
    if status not in ("diterima", "dibaca"):
        return 0
    ids = [i for i in dict.fromkeys(baileys_msg_ids or []) if isinstance(i, str) and i][:200]
    if not ids:
        return 0
    lebih_rendah = ["terkirim"] if status == "diterima" else ["terkirim", "diterima"]
    ph_ids = ",".join("?" * len(ids))
    ph_rendah = ",".join("?" * len(lebih_rendah))
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE live_chat_pesan SET status_kirim = ? WHERE tenant_id = ? AND arah = 'keluar' "
            f"AND baileys_msg_id IN ({ph_ids}) "
            f"AND (status_kirim IS NULL OR status_kirim IN ({ph_rendah}))",
            (status, tenant_id, *ids, *lebih_rendah),
        )
        return cur.rowcount


# ---- Ack yang tiba sebelum pesannya tersimpan (race kirim vs. ack) ----
# kirim_balasan() mengirim ke WhatsApp LEBIH DULU baru menyimpan barisnya, jadi ack "diterima"
# yang cepat bisa datang saat barisnya belum ada. Dititipkan sebentar di memori (best-effort,
# satu proses) lalu diterapkan oleh simpan_pesan_teks_keluar().
_URUTAN_STATUS_KIRIM = {"terkirim": 0, "diterima": 1, "dibaca": 2}
_ACK_TERTUNDA: dict = {}  # (tenant_id, baileys_msg_id) -> (status, waktu monotonic)
_ACK_TERTUNDA_TTL_DETIK = 120
_ACK_TERTUNDA_MAKS = 500
_ack_tertunda_lock = threading.Lock()


def catat_ack_tertunda(tenant_id: int, baileys_msg_id: str, status: str) -> None:
    if status not in ("diterima", "dibaca") or not baileys_msg_id:
        return
    sekarang = time.monotonic()
    with _ack_tertunda_lock:
        for k in [k for k, (_, t) in _ACK_TERTUNDA.items() if sekarang - t > _ACK_TERTUNDA_TTL_DETIK]:
            _ACK_TERTUNDA.pop(k, None)
        if len(_ACK_TERTUNDA) >= _ACK_TERTUNDA_MAKS:
            _ACK_TERTUNDA.pop(next(iter(_ACK_TERTUNDA)), None)
        lama = _ACK_TERTUNDA.get((tenant_id, baileys_msg_id))
        if lama is None or _URUTAN_STATUS_KIRIM[status] > _URUTAN_STATUS_KIRIM[lama[0]]:
            _ACK_TERTUNDA[(tenant_id, baileys_msg_id)] = (status, sekarang)


def ambil_ack_tertunda(tenant_id: int, baileys_msg_id: str):
    """Ambil (dan hapus) status ack yang tertunda untuk pesan ini, atau None (juga None kalau kedaluwarsa)."""
    with _ack_tertunda_lock:
        item = _ACK_TERTUNDA.pop((tenant_id, baileys_msg_id), None)
    if item is None or time.monotonic() - item[1] > _ACK_TERTUNDA_TTL_DETIK:
        return None
    return item[0]


def ambil_pesan_keluar_by_baileys_ids(tenant_id: int, baileys_msg_ids: list) -> list:
    """Pesan KELUAR milik tenant ini dengan baileys_msg_id di daftar (id, nomor_wa, status_kirim)."""
    ids = [i for i in dict.fromkeys(baileys_msg_ids or []) if isinstance(i, str) and i][:200]
    if not ids:
        return []
    ph = ",".join("?" * len(ids))
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT id, nomor_wa, baileys_msg_id, status_kirim FROM live_chat_pesan "
            f"WHERE tenant_id = ? AND arah = 'keluar' AND baileys_msg_id IN ({ph})",
            (tenant_id, *ids),
        ).fetchall()
    return [{"id": r["id"], "nomor_wa": r["nomor_wa"], "baileys_msg_id": r["baileys_msg_id"],
             "status_kirim": r["status_kirim"] or "terkirim"} for r in rows]


def get_status_kirim(tenant_id: int, pesan_id: int) -> str:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT status_kirim FROM live_chat_pesan WHERE id = ? AND tenant_id = ? AND arah = 'keluar'",
            (pesan_id, tenant_id),
        ).fetchone()
    return (row["status_kirim"] if row else None) or "terkirim"


def baileys_msg_id_sudah_tersimpan(baileys_msg_id: str) -> bool:
    """Dipakai routers/live_chat_baileys.py -- lihat catatan dedup di
    docstring simpan_pesan_teks_keluar() di atas."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT 1 AS ada FROM live_chat_pesan WHERE baileys_msg_id = ? LIMIT 1", (baileys_msg_id,)
        ).fetchone()
    return row is not None


_MAKS_PANJANG_FALLBACK_TEKS = 200


def _snapshot_balas_ke(row: dict | None) -> tuple:
    """Bangun snapshot (balas_ke_fallback_teks, balas_ke_fallback_jenis)
    dari SATU baris live_chat_pesan -- dipakai DUA arah (pesan masuk MAUPUN
    keluar yang membawa kutipan). Dipotong ke _MAKS_PANJANG_FALLBACK_TEKS
    (kutipan hanya perlu cuplikan, bukan isi penuh) -- `None` kalau row
    tidak ada (pesan asli benar-benar tidak ketemu di DB kita sama sekali,
    lihat pemanggil utk fallback lanjutan ke quoted_body dari webhook GOWA)."""
    if row is None:
        return None, None
    jenis = row["jenis"]
    if jenis == "dokumen":
        # kutipan dokumen ditampilkan sebagai "📄 nama-file" (bukan teks kosong)
        return "📄 " + ((row.get("file_nama_asli") if hasattr(row, "get") else row["file_nama_asli"]) or "Dokumen"), "teks"
    if jenis != "teks":
        return None, jenis
    teks = row["isi_teks"] or ""
    if len(teks) > _MAKS_PANJANG_FALLBACK_TEKS:
        teks = teks[:_MAKS_PANJANG_FALLBACK_TEKS - 3] + "..."
    return teks, jenis


def cari_pesan_untuk_balas(tenant_id: int, nomor_wa: str, baileys_msg_id: str) -> dict | None:
    """FITUR BARU Reply WhatsApp (PERMINTAAN Owner): resolve `replied_to_id`
    dari webhook GOWA (pesan MASUK/KELUAR yang membalas sesuatu) ke baris
    live_chat_pesan KITA SENDIRI -- DISKOP KETAT ke (tenant_id, nomor_wa)
    yang SAMA (balasan SELALU dalam satu percakapan 1:1 yang sama, lihat
    PERMINTAAN Owner "Jangan sampai pesan balasan salah mengutip pesan
    lain") -- walau baileys_msg_id SECARA TEORI unik global, scoping ganda
    ini pengaman tambahan murah (index sudah ada di kolom ini). Return None
    kalau tidak ketemu (pesan asli di luar jangkauan retensi/tidak pernah
    tersimpan) -- PEMANGGIL wajib fallback ke quoted_body webhook, TIDAK
    PERNAH menganggap ini error keras."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id, jenis, isi_teks, file_nama_asli FROM live_chat_pesan WHERE tenant_id = ? AND nomor_wa = ? AND baileys_msg_id = ?",
            (tenant_id, nomor_wa, baileys_msg_id),
        ).fetchone()
    return dict(row) if row else None


def resolve_balas_ke(tenant_id: int, nomor_wa: str, baileys_msg_id: str | None,
                      quoted_body_fallback: str | None) -> tuple:
    """Satu titik resolusi dipakai SEMUA jalur ingest webhook (teks masuk,
    gambar masuk, teks keluar dari WA asli) -- return (balas_ke_pesan_id,
    balas_ke_fallback_teks, balas_ke_fallback_jenis) siap dioper ke
    simpan_pesan_*(). `baileys_msg_id` None (pesan ini BUKAN balasan sama
    sekali) -> (None, None, None) langsung, tidak query apa pun."""
    if not baileys_msg_id:
        return None, None, None
    asli = cari_pesan_untuk_balas(tenant_id, nomor_wa, baileys_msg_id)
    if asli:
        teks, jenis = _snapshot_balas_ke(asli)
        return asli["id"], teks, jenis
    # Pesan asli tidak ketemu di DB kita (sebelum Live Chat terpasang, atau
    # sudah lewat retensi) -- fallback ke quoted_body APA ADANYA dari GOWA
    # (bisa kosong/None kalau pesan aslinya gambar tanpa caption) supaya
    # kutipan TETAP menampilkan sesuatu yang bermakna alih-alih kosong
    # total, PERMINTAAN eksplisit Owner "jangan merusak percakapan".
    return None, (quoted_body_fallback or None), None


def get_pesan_untuk_balas_manual(tenant_id: int, nomor_wa: str, pesan_id: int) -> dict | None:
    """Dipakai routers/live_chat.py::kirim_balasan() -- Admin membalas LEWAT
    Live Chat (bukan dari webhook GOWA), jadi pesan yang dibalas SUDAH PASTI
    ada di DB kita (user memilihnya dari thread yang sedang tampil). DISKOP
    ke (tenant_id, nomor_wa) yang SAMA -- Admin TIDAK BOLEH membalas pesan
    di percakapan LAIN (PERMINTAAN Owner, cegah salah kutip), walau
    `pesan_id` kebetulan valid di tenant yang sama."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id, jenis, isi_teks, baileys_msg_id, file_nama_asli FROM live_chat_pesan "
            "WHERE id = ? AND tenant_id = ? AND nomor_wa = ?",
            (pesan_id, tenant_id, nomor_wa),
        ).fetchone()
    return dict(row) if row else None


def _batas_dibaca_gabungan(conn, tenant_id: int, nomor_wa: str) -> str | None:
    """Batas waktu "sudah dibaca/dibalas" untuk SATU kontak -- diekstrak
    dari list_kontak() (badan PERSIS sama, cuma dipindah) supaya dipakai
    ulang oleh hapus_gambar_sudah_dibaca() di bawah. Gabungan PALING BARU
    antara batas_balasan (MAX waktu pesan 'keluar' -- dibalas lewat Rivoir
    ATAU diketik manual dari HP toko) dan batas_dibaca (live_chat_kontak_
    meta.dibaca_hingga_waktu -- "sudah dibaca" lewat linked-device WhatsApp
    LAIN, lihat tandai_dibaca_wa_asli()). None kalau BELUM PERNAH ada
    balasan 'keluar' MAUPUN event "sudah dibaca" sama sekali di thread ini
    -- caller menafsirkan None sebagai "semua pesan masuk masih belum
    dibaca"."""
    batas_balasan = conn.execute(
        "SELECT MAX(waktu) AS w FROM live_chat_pesan WHERE tenant_id = ? AND nomor_wa = ? AND arah = 'keluar'",
        (tenant_id, nomor_wa),
    ).fetchone()["w"]
    meta = conn.execute(
        "SELECT dibaca_hingga_waktu FROM live_chat_kontak_meta WHERE tenant_id = ? AND nomor_wa = ?",
        (tenant_id, nomor_wa),
    ).fetchone()
    batas_dibaca = meta["dibaca_hingga_waktu"] if meta else None
    return max(filter(None, [batas_balasan, batas_dibaca]), default=None)


def list_kontak(tenant_id: int) -> list:
    """Satu baris per nomor_wa unik, diurutkan dari pesan TERBARU -- preview
    pesan terakhir (teks apa adanya, atau label "📷 Gambar" untuk jenis
    gambar), status "penting" (lihat set_penting()), dan indikator belum
    dibalas.

    REVISI (PERMINTAAN Owner, logika status belum dibaca diperbaiki):
    field `belum_dibuka` SEBELUMNYA menghitung pesan masuk yang belum
    pernah DIBUKA DI RIVOIR (dibuka_di_rivoir_at IS NULL) -- ini TIDAK
    mencerminkan kondisi percakapan sebenarnya (staff bisa saja sudah
    buka & baca di Rivoir TAPI belum sungguhan membalas lewat WhatsApp,
    atau sebaliknya sudah balas manual dari HP toko tapi di Rivoir thread-
    nya belum pernah dibuka). Field ini SEKARANG dihitung murni dari ARAH
    pesan: jumlah pesan 'masuk' BERUNTUN sejak balasan 'keluar' TERAKHIR
    di thread itu (lewat Rivoir MAUPUN diketik manual dari HP toko --
    Baileys melaporkan keduanya sebagai 'keluar', lihat routers/live_chat_
    baileys.py) -- 0 kalau pesan TERAKHIR di thread itu arahnya 'keluar'
    (berarti sudah dibalas), >0 kalau pesan terakhir 'masuk' (belum
    dibalas sama sekali). Nama field JSON TETAP `belum_dibuka` (BUKAN
    diganti nama) supaya frontend yang sudah ada tidak perlu diubah --
    SEMANTIKNYA yang berubah, bukan bentuknya. `dibuka_di_rivoir_at` TETAP
    ada di skema (tidak dihapus, lihat tandai_dibuka()) tapi TIDAK LAGI
    dipakai di sini.

    REVISI Sinkronisasi Status Belum Dibaca (PERMINTAAN Owner, WhatsApp asli
    <-> Live Chat Rivoir): selain batas_balasan (MAX(waktu) pesan 'keluar',
    lihat di atas), sekarang JUGA menggabungkan `dibaca_hingga_waktu` (lihat
    tandai_dibaca_wa_asli()) -- waktu terakhir pesan dianggap "sudah dibaca"
    lewat linked-device WhatsApp LAIN (termasuk HP toko), dilaporkan
    baileys-service lewat event "chats.update" (unreadCount turun ke 0).
    Batas yang dipakai adalah yang PALING BARU di antara keduanya (string
    ISO +07:00 timespec="seconds" konsisten di SELURUH modul ini, jadi
    perbandingan leksikal sama hasilnya dengan perbandingan waktu asli)."""
    # OPTIMASI (PERMINTAAN Owner, Live Chat ala WhatsApp): SEBELUMNYA 3 query PER KONTAK (batas dibaca, meta, hitung
    # belum dibuka) = pola N+1 yang jalan di SETIAP push pesan masuk & setiap thread dibuka. SEKARANG 3 query TOTAL
    # untuk seluruh daftar (pesan terakhir per nomor, meta, hitung belum dibuka lewat satu GROUP BY) -- hasilnya
    # IDENTIK (semantik `belum_dibuka`/`penting`/`nama_kontak`/`preview` tidak berubah, lihat docstring di atas).
    # Catatan: dua pesan terakhir dengan `waktu` PERSIS sama (resolusi detik) dulu bisa memunculkan kontak yang sama dua
    # kali; sekarang satu entri per nomor (pesan dengan id terbesar menang).
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT p.id, p.nomor_wa, p.nama_kontak, p.jenis, p.isi_teks, p.waktu, p.file_nama_asli
               FROM live_chat_pesan p
               WHERE p.tenant_id = ? AND p.waktu = (
                   SELECT MAX(waktu) FROM live_chat_pesan WHERE tenant_id = p.tenant_id AND nomor_wa = p.nomor_wa
               )
               ORDER BY p.waktu DESC, p.id DESC""",
            (tenant_id,),
        ).fetchall()
        meta_map = {
            m["nomor_wa"]: m for m in conn.execute(
                "SELECT nomor_wa, penting, nama_kontak FROM live_chat_kontak_meta WHERE tenant_id = ?", (tenant_id,),
            ).fetchall()
        }
        # Hitung pesan 'masuk' yang LEBIH BARU dari batas gabungan (MAX waktu 'keluar' vs dibaca_hingga_waktu --
        # sama dengan _batas_dibaca_gabungan()); batas NULL (belum pernah dibalas/dibaca) = SEMUA pesan masuk dihitung.
        belum_map = {
            c["nomor_wa"]: c["n"] for c in conn.execute(
                """SELECT x.nomor_wa AS nomor_wa, COUNT(*) AS n
                   FROM (
                       SELECT p.nomor_wa AS nomor_wa, p.waktu AS waktu,
                              CASE
                                WHEN k.w IS NULL THEN m.dibaca_hingga_waktu
                                WHEN m.dibaca_hingga_waktu IS NULL OR k.w >= m.dibaca_hingga_waktu THEN k.w
                                ELSE m.dibaca_hingga_waktu
                              END AS batas
                       FROM live_chat_pesan p
                       LEFT JOIN (
                           SELECT nomor_wa, MAX(waktu) AS w FROM live_chat_pesan
                           WHERE tenant_id = ? AND arah = 'keluar' GROUP BY nomor_wa
                       ) k ON k.nomor_wa = p.nomor_wa
                       LEFT JOIN live_chat_kontak_meta m ON m.tenant_id = p.tenant_id AND m.nomor_wa = p.nomor_wa
                       WHERE p.tenant_id = ? AND p.arah = 'masuk'
                   ) x
                   WHERE x.batas IS NULL OR x.waktu > x.batas
                   GROUP BY x.nomor_wa""",
                (tenant_id, tenant_id),
            ).fetchall()
        }
    hasil = []
    sudah = set()
    for r in rows:
        if r["nomor_wa"] in sudah:
            continue
        sudah.add(r["nomor_wa"])
        meta = meta_map.get(r["nomor_wa"])
        hasil.append({
            "nomor_wa": r["nomor_wa"],
            # FITUR BARU Nama Kontak Live Chat (PERMINTAAN Owner): utamakan
            # nama address book HP toko (live_chat_kontak_meta.nama_kontak,
            # hasil sinkronisasi GOWA -- lihat simpan_nama_kontak_massal())
            # atas nama per-pesan lama (live_chat_pesan.nama_kontak, SELALU
            # kosong sejak migrasi GOWA, dibiarkan ada untuk kompatibilitas
            # mundur kalau suatu saat terisi lagi dari sumber lain).
            "nama_kontak": (meta["nama_kontak"] if meta and meta["nama_kontak"] else r["nama_kontak"]),
            "preview": (("🙂 Stiker" if r["file_nama_asli"] == NAMA_ASLI_STIKER else "📷 Gambar") if r["jenis"] == "gambar" else ("📄 Dokumen" if r["jenis"] == "dokumen" else (r["isi_teks"] or ""))),
            "waktu_terakhir": r["waktu"],
            "belum_dibuka": belum_map.get(r["nomor_wa"], 0),
            "penting": bool(meta["penting"]) if meta else False,
        })
    return hasil


def tandai_dibaca_wa_asli(tenant_id: int, nomor_wa: str):
    """Dipanggil endpoint internal (lihat routers/live_chat_baileys.py)
    begitu baileys-service melaporkan chat ini sudah dibaca lewat linked-
    device WhatsApp LAIN (termasuk HP toko sendiri) -- lihat docstring
    list_kontak() untuk bagaimana ini dipakai menghitung `belum_dibuka`.

    BUGFIX (audit lanjutan -- membuka thread di Rivoir tidak menghilangkan
    badge unread): SEKARANG JUGA dipanggil routers/live_chat.py::
    ambil_thread() (GET /api/live-chat/pesan/{nomor_wa}) begitu staff
    membuka thread ini DI RIVOIR SENDIRI, nama fungsi tetap "wa_asli" demi
    kompatibilitas mundur/minim perubahan -- SEMANTIKNYA sama persis untuk
    kedua pemicu: "thread ini dianggap sudah dibaca per waktu ini", apa pun
    sumbernya (linked-device WA asli ATAU Rivoir sendiri)."""
    waktu = _sekarang_wib().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO live_chat_kontak_meta (tenant_id, nomor_wa, penting, dibaca_hingga_waktu) "
            "VALUES (?, ?, 0, ?) "
            "ON CONFLICT(tenant_id, nomor_wa) DO UPDATE SET dibaca_hingga_waktu = excluded.dibaca_hingga_waktu",
            (tenant_id, nomor_wa, waktu),
        )


def set_penting(tenant_id: int, nomor_wa: str, penting: bool):
    """FITUR BARU Menu Aksi "Tandai Penting" -- upsert (lihat docstring
    init_live_chat_db() soal tabel live_chat_kontak_meta). Dipanggil juga
    dengan penting=False untuk melepas tanda (toggle dari frontend)."""
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO live_chat_kontak_meta (tenant_id, nomor_wa, penting) VALUES (?, ?, ?) "
            "ON CONFLICT(tenant_id, nomor_wa) DO UPDATE SET penting = excluded.penting",
            (tenant_id, nomor_wa, int(penting)),
        )


def ambil_nama_kontak(tenant_id: int, nomor_wa: str) -> str | None:
    """BUGFIX (laporan Owner: notifikasi push Live Chat menampilkan nomor HP
    padahal daftar kontak sudah tampil dengan nama) -- routers/live_chat_
    baileys.py::lapor_pesan() membangun judul notifikasi dari payload
    webhook per-pesan (`body.nama_kontak`), yang SELALU kosong sejak migrasi
    GOWA (sama seperti `live_chat_pesan.nama_kontak`, lihat docstring
    list_kontak()) -- BUKAN dari live_chat_kontak_meta.nama_kontak hasil
    sinkronisasi address book yang dipakai list_kontak()/frontend. Lookup
    SATU nomor ini dipakai menggantikan `body.nama_kontak` saat membangun
    notifikasi, supaya sumbernya SAMA PERSIS dengan yang tampil di daftar
    kontak Live Chat."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT nama_kontak FROM live_chat_kontak_meta WHERE tenant_id = ? AND nomor_wa = ?",
            (tenant_id, nomor_wa),
        ).fetchone()
    return row["nama_kontak"] if row and row["nama_kontak"] else None


def simpan_nama_kontak_massal(tenant_id: int, daftar: list[dict]):
    """FITUR BARU Nama Kontak Live Chat (PERMINTAAN Owner) -- upsert
    {nomor_wa, nama} hasil sinkronisasi baileys-service dari address book
    HP toko (lihat docstring kolom nama_kontak di init_live_chat_db()).
    Dipanggil BERKALA (bukan cuma sekali, lihat index.js::_sinkronKontak())
    -- SELALU timpa dengan nilai terbaru (bukan cuma isi kalau masih
    kosong), supaya penggantian nama di HP toko ikut terlihat di Live
    Chat tanpa intervensi manual apa pun. Baris meta dibuat kalau belum
    ada (pola upsert SAMA PERSIS set_penting() di atas)."""
    with get_conn() as conn:
        for item in daftar:
            nomor_wa = (item.get("nomor_wa") or "").strip()
            nama = (item.get("nama") or "").strip()
            if not nomor_wa or not nama:
                continue
            conn.execute(
                "INSERT INTO live_chat_kontak_meta (tenant_id, nomor_wa, penting, nama_kontak) VALUES (?, ?, 0, ?) "
                "ON CONFLICT(tenant_id, nomor_wa) DO UPDATE SET nama_kontak = excluded.nama_kontak",
                (tenant_id, nomor_wa, nama),
            )


def hapus_percakapan(tenant_id: int, nomor_wa: str) -> int:
    """FITUR BARU Menu Aksi "Hapus" -- PERMINTAAN Owner: hapus PERMANEN
    (bukan sekadar sembunyikan dari daftar) SELURUH riwayat pesan thread
    ini, termasuk gambar yang masih tersimpan di R2 (kalau ada) supaya
    tidak jadi file yatim, dan baris live_chat_kontak_meta (status
    penting) -- tidak ada gunanya menyimpan status penting untuk
    percakapan yang sudah tidak ada riwayatnya sama sekali. Return jumlah
    baris pesan yang terhapus."""
    with get_conn() as conn:
        baris_gambar = conn.execute(
            "SELECT gambar_r2_key FROM live_chat_pesan "
            "WHERE tenant_id = ? AND nomor_wa = ? AND jenis IN ('gambar', 'dokumen') AND gambar_r2_key IS NOT NULL",
            (tenant_id, nomor_wa),
        ).fetchall()
        for b in baris_gambar:
            r2_storage.delete(b["gambar_r2_key"])
        cur = conn.execute(
            "DELETE FROM live_chat_pesan WHERE tenant_id = ? AND nomor_wa = ?",
            (tenant_id, nomor_wa),
        )
        conn.execute(
            "DELETE FROM live_chat_kontak_meta WHERE tenant_id = ? AND nomor_wa = ?",
            (tenant_id, nomor_wa),
        )
        return cur.rowcount


def list_pesan_thread(tenant_id: int, nomor_wa: str, limit: int = 200) -> list:
    # BUGFIX (laporan Owner: pesan baru terkirim muncul di preview daftar
    # kontak tapi TIDAK muncul di isi thread sama sekali, walau dibuka
    # ulang berkali-kali): query SEBELUMNYA ORDER BY waktu ASC LIMIT --
    # untuk kontak yang riwayatnya SUDAH LEBIH dari `limit` pesan, itu
    # mengambil `limit` pesan TERLAMA, bukan terbaru -- pesan baru yang
    # terus bertambah di atas `limit` jadi TIDAK PERNAH ikut terambil sama
    # sekali (bukan soal cache/race, murni salah arah ORDER BY). Diperbaiki:
    # ambil `limit` pesan TERBARU (ORDER BY ... DESC) dulu, baru dibalik
    # lagi ke urutan kronologis (lama -> baru) di Python supaya tampilan
    # bubble tetap sama seperti sebelumnya (pesan terlama di atas).
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, arah, jenis, isi_teks, gambar_filename, gambar_content_type, waktu, "
            "gambar_dihapus_otomatis, balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis, "
            "status_kirim, file_nama_asli, file_ukuran "
            "FROM live_chat_pesan WHERE tenant_id = ? AND nomor_wa = ? ORDER BY waktu DESC, id DESC LIMIT ?",
            (tenant_id, nomor_wa, limit),
        ).fetchall()
    hasil = [dict(r) for r in rows]
    hasil.reverse()
    return _lengkapi_pesan_thread(hasil)


_KOLOM_PESAN_THREAD = (
    "id, arah, jenis, isi_teks, gambar_filename, gambar_content_type, waktu, "
    "gambar_dihapus_otomatis, balas_ke_pesan_id, balas_ke_fallback_teks, balas_ke_fallback_jenis, "
    "status_kirim, file_nama_asli, file_ukuran"
)
BATAS_HALAMAN_THREAD = 200  # batas keras `limit` satu panggilan (sama dengan default lama)


def list_pesan_thread_halaman(tenant_id: int, nomor_wa: str, limit: int = 10, sebelum_id: int | None = None,
                              setelah_id: int | None = None) -> dict:
    """OPTIMASI Live Chat ala WhatsApp (PERMINTAAN Owner): halaman pesan berbasis KURSOR `id` (stabil -- AUTOINCREMENT,
    TIDAK berubah walau `waktu` pesan terlambat masuk) menggantikan "selalu 200 pesan terbaru".

      * tanpa kursor        -> `limit` pesan TERBARU (muat awal, mis. 10).
      * `sebelum_id=X`      -> `limit` pesan tepat SEBELUM id X (scroll ke atas, mis. 20).
      * `setelah_id=X`      -> pesan BARU setelah id X (sinkron inkremental / setelah reconnect), urut lama -> baru.

    Hasil selalu urut tampil (waktu, id) lama -> baru. `ada_lebih_lama` / `ada_lebih_baru` = masih ada pesan di luar
    halaman ini (dipakai klien untuk scroll-up tak berujung & sinkron berantai). Query SELALU dibatasi tenant_id + nomor_wa
    (isolasi tenant) dan memakai indeks (tenant_id, nomor_wa, id)."""
    limit = max(1, min(int(limit or 10), BATAS_HALAMAN_THREAD))
    kondisi = "tenant_id = ? AND nomor_wa = ?"
    param: list = [tenant_id, nomor_wa]
    if setelah_id is not None:
        kondisi += " AND id > ?"
        param.append(int(setelah_id))
        urut = "ASC"
    else:
        if sebelum_id is not None:
            kondisi += " AND id < ?"
            param.append(int(sebelum_id))
        urut = "DESC"
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT {_KOLOM_PESAN_THREAD} FROM live_chat_pesan WHERE {kondisi} ORDER BY id {urut} LIMIT ?",
            (*param, limit + 1),
        ).fetchall()
    ada_lagi = len(rows) > limit
    rows = rows[:limit]
    hasil = [dict(r) for r in rows]
    if urut == "DESC":
        hasil.reverse()
    hasil.sort(key=lambda r: (r["waktu"] or "", r["id"]))
    return {
        "pesan": _lengkapi_pesan_thread(hasil),
        "ada_lebih_lama": bool(ada_lagi) if setelah_id is None else False,
        "ada_lebih_baru": bool(ada_lagi) if setelah_id is not None else False,
    }


def cek_pesan_thread(tenant_id: int, nomor_wa: str, ids: list) -> dict:
    """Penyegaran RINGAN untuk cache klien (tanpa polling): untuk `ids` pesan yang sudah ada di cache, kembalikan
    status terkini (status_kirim pesan keluar + penanda foto dihapus otomatis) dan daftar `hilang` (id yang sudah
    TIDAK ADA lagi di server -- dihapus retensi bulanan / percakapan dihapus), supaya cache tidak menampilkan data basi.
    Maksimal 100 id per panggilan; selalu dibatasi tenant_id + nomor_wa."""
    ids = [int(i) for i in ids if str(i).lstrip("-").isdigit()][:100]
    if not ids:
        return {"status": [], "hilang": []}
    placeholder = ",".join("?" for _ in ids)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT id, arah, status_kirim, gambar_dihapus_otomatis FROM live_chat_pesan "
            f"WHERE tenant_id = ? AND nomor_wa = ? AND id IN ({placeholder})",
            (tenant_id, nomor_wa, *ids),
        ).fetchall()
    ada = {r["id"] for r in rows}
    return {
        "status": [{
            "id": r["id"],
            "status_kirim": (r["status_kirim"] or "terkirim") if r["arah"] == "keluar" else None,
            "gambar_dihapus_otomatis": bool(r["gambar_dihapus_otomatis"]),
        } for r in rows],
        "hilang": [i for i in ids if i not in ada],
    }


def _lengkapi_pesan_thread(hasil: list) -> list:
    """Pasca-proses SATU jendela pesan (status kirim + kutipan balasan) -- diekstrak apa adanya dari
    list_pesan_thread() supaya dipakai bersama list_pesan_thread_halaman()."""
    for p in hasil:
        # NULL (pesan lama / belum ada ack) = 'terkirim' (centang 1); pesan MASUK tidak punya status.
        p["status_kirim"] = (p.get("status_kirim") or "terkirim") if p["arah"] == "keluar" else None
    # FITUR BARU Reply WhatsApp (PERMINTAAN Owner): kutipan diresolve LIVE
    # terhadap pesan asli di jendela yang SAMA ini (status TERKINI-nya --
    # mis. foto yang sudah di-soft-delete otomatis SETELAH balasan ini
    # dibuat tetap ikut tercermin, bukan snapshot beku) -- kalau pesan
    # aslinya di luar jendela `limit` ini (riwayat lebih lama), TIDAK
    # query tambahan (DIKONFIRMASI Owner: "tidak perlu penanganan khusus"),
    # langsung fallback ke snapshot yang tersimpan saat balasan ini dibuat.
    per_id = {p["id"]: p for p in hasil}
    for p in hasil:
        bid = p.get("balas_ke_pesan_id")
        asli = per_id.get(bid) if bid else None
        if asli:
            if asli["jenis"] == "gambar" and asli.get("file_nama_asli") == NAMA_ASLI_STIKER:
                p["balas_ke_preview_jenis"] = "teks"
                p["balas_ke_preview_teks"] = "🙂 Stiker"
                p["balas_ke_gambar_dihapus"] = False
            elif asli["jenis"] == "gambar":
                p["balas_ke_preview_jenis"] = "gambar"
                p["balas_ke_preview_teks"] = None
                p["balas_ke_gambar_dihapus"] = bool(asli["gambar_dihapus_otomatis"])
            else:
                p["balas_ke_preview_jenis"] = "teks"
                p["balas_ke_preview_teks"] = (
                    "📄 " + (asli.get("file_nama_asli") or "Dokumen") if asli["jenis"] == "dokumen" else asli["isi_teks"])
                p["balas_ke_gambar_dihapus"] = False
        elif p.get("balas_ke_fallback_teks") is not None or p.get("balas_ke_fallback_jenis") is not None:
            p["balas_ke_preview_jenis"] = p.get("balas_ke_fallback_jenis") or "teks"
            p["balas_ke_preview_teks"] = p.get("balas_ke_fallback_teks")
            p["balas_ke_gambar_dihapus"] = False
        else:
            p["balas_ke_preview_jenis"] = None
            p["balas_ke_preview_teks"] = None
            p["balas_ke_gambar_dihapus"] = False
    return hasil


def tandai_dibuka(tenant_id: int, nomor_wa: str):
    with get_conn() as conn:
        conn.execute(
            "UPDATE live_chat_pesan SET dibuka_di_rivoir_at = ? "
            "WHERE tenant_id = ? AND nomor_wa = ? AND dibuka_di_rivoir_at IS NULL",
            (_sekarang_wib().isoformat(timespec="seconds"), tenant_id, nomor_wa),
        )


def get_gambar(tenant_id: int, pesan_id: int):
    """Return (bytes, content_type) -- None, None kalau pesan tidak ada/
    bukan milik tenant ini/bukan jenis gambar (isolasi tenant DICEK DI SINI,
    bukan cuma di endpoint, supaya satu-satunya jalur baca gambar aman
    dipanggil dari mana pun)."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT gambar_filename, gambar_data, gambar_r2_key, gambar_content_type "
            "FROM live_chat_pesan WHERE id = ? AND tenant_id = ? AND jenis = 'gambar'",
            (pesan_id, tenant_id),
        ).fetchone()
    if row is None or not row["gambar_filename"]:
        return None, None
    if row["gambar_r2_key"]:
        data, r2_content_type = r2_storage.get_bytes(row["gambar_r2_key"])
        if data is not None:
            return data, r2_content_type or row["gambar_content_type"]
    if row["gambar_data"] is not None:
        return bytes(row["gambar_data"]), row["gambar_content_type"]
    return None, None


def get_gambar_thumbnail(tenant_id: int, pesan_id: int):
    """Return (bytes, content_type) -- None, None kalau pesan tidak ada/
    bukan milik tenant ini/bukan jenis gambar/thumbnail gagal dibuat saat
    pesan masuk (lihat _buat_thumbnail_gambar()) -- pola PERSIS get_gambar()
    di atas, TANPA fallback R2 (thumbnail SELALU di kolom BLOB langsung,
    lihat docstring init_live_chat_db())."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT gambar_thumb_data, gambar_thumb_content_type "
            "FROM live_chat_pesan WHERE id = ? AND tenant_id = ? AND jenis = 'gambar'",
            (pesan_id, tenant_id),
        ).fetchone()
    if row is None or row["gambar_thumb_data"] is None:
        return None, None
    return bytes(row["gambar_thumb_data"]), row["gambar_thumb_content_type"]


def get_dokumen(tenant_id: int, pesan_id: int):
    """Return (bytes, content_type, nama_asli) atau (None, None, None) -- isolasi tenant dicek DI SINI.
    Dokumen yang sudah dihapus otomatis (gambar_filename NULL) juga mengembalikan None."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT gambar_filename, gambar_data, gambar_r2_key, gambar_content_type, file_nama_asli "
            "FROM live_chat_pesan WHERE id = ? AND tenant_id = ? AND jenis = 'dokumen'",
            (pesan_id, tenant_id),
        ).fetchone()
    if row is None or not row["gambar_filename"]:
        return None, None, None
    if row["gambar_r2_key"]:
        data, r2_content_type = r2_storage.get_bytes(row["gambar_r2_key"])
        if data is not None:
            return data, r2_content_type or row["gambar_content_type"], row["file_nama_asli"]
    if row["gambar_data"] is not None:
        return bytes(row["gambar_data"]), row["gambar_content_type"], row["file_nama_asli"]
    return None, None, None


def hapus_kedaluwarsa() -> dict:
    """REVISI (PERMINTAAN Owner, jadwal penghapusan diseragamkan dengan
    Pembersihan Data Bulanan Otomatis -- lihat data_purge_db.py): jadwal
    LAMA (gambar >24 jam / teks >7 hari SEJAK dibuka_di_rivoir_at, dipicu
    SERING/tiap jam) DIGANTI TOTAL jadi SATU jadwal bulanan, SAMA PERSIS
    aturan data_purge_db.jalankan_pembersihan() ("tanggal < tanggal 1 bulan
    ini", cron eksternal dikonfigurasi HANYA menembak tanggal 10 tiap bulan
    -- lihat docstring routers/cron_live_chat_purge.py) -- TANPA arsip PDF
    (beda dari sebagian kategori data_purge_db.py, PERMINTAAN Owner
    eksplisit untuk Live Chat: riwayat chat tidak perlu diarsipkan dulu).
    `dibuka_di_rivoir_at` TIDAK LAGI relevan untuk retensi (lihat juga
    list_kontak() -- field itu TIDAK dihapus dari skema, cuma tidak lagi
    dipakai di sini maupun di sana). Dipicu EKSTERNAL (lihat routers/
    cron_live_chat_purge.py), SELALU lintas SEMUA tenant sekaligus (pola
    SAMA data_purge_db.py)."""
    batas = _sekarang_wib().replace(day=1, hour=0, minute=0, second=0, microsecond=0).isoformat(timespec="seconds")
    with get_conn() as conn:
        baris_gambar = conn.execute(
            "SELECT gambar_r2_key FROM live_chat_pesan WHERE jenis IN ('gambar', 'dokumen') AND waktu < ? AND gambar_r2_key IS NOT NULL",
            (batas,),
        ).fetchall()
        for b in baris_gambar:
            r2_storage.delete(b["gambar_r2_key"])
        jumlah = conn.execute(
            "SELECT COUNT(*) AS n FROM live_chat_pesan WHERE waktu < ?", (batas,),
        ).fetchone()["n"]
        conn.execute("DELETE FROM live_chat_pesan WHERE waktu < ?", (batas,))
    return {"pesan_dihapus": jumlah, "gambar_r2_dihapus": len(baris_gambar), "batas_cutoff": batas}


# ---------------------------------------------------------------------------
# FITUR BARU Auto-Hapus Pesan Gambar Berdasarkan Status Dibaca (PERMINTAAN
# Owner): TAMBAHAN di atas hapus_kedaluwarsa() (retensi bulanan, TIDAK
# diubah) -- khusus pesan jenis='gambar', dihapus begitu sudah DIBACA
# (lihat _batas_dibaca_gabungan() di atas), TIDAK peduli umurnya, TANPA
# menunggu jadwal bulanan. Gambar yang BELUM dibaca dipertahankan selama
# apa pun -- diperiksa ULANG otomatis tiap hari lewat scan ulang (TIDAK
# perlu tabel antrean: baris yang belum memenuhi syarat hari ini otomatis
# "tertunda" untuk diperiksa lagi besok, sampai akhirnya dibaca).
# ---------------------------------------------------------------------------

def hapus_gambar_sudah_dibaca() -> dict:
    """REVISI (PERMINTAAN Owner, FITUR BARU "foto dihapus otomatis"
    terlihat sebagai keterangan, BUKAN celah kosong di percakapan):
    SEBELUMNYA baris pesan jenis='gambar' DIHAPUS PERMANEN (seluruh baris)
    begitu memenuhi syarat "dibaca" -- SEKARANG hanya ISI gambarnya yang
    dikosongkan (soft-delete: gambar_data/gambar_r2_key/gambar_filename/
    gambar_content_type/gambar_thumb_data/gambar_thumb_content_type -> NULL,
    gambar_dihapus_otomatis -> 1), baris pesannya TETAP ADA -- supaya (1)
    riwayat percakapan tidak bolong, (2) kutipan Reply ke foto ini (lihat
    list_pesan_thread()) tetap bisa menampilkan keterangan "Foto sudah
    dihapus otomatis" alih-alih rusak/kosong. File R2 (kalau ada) TETAP
    benar-benar dihapus seperti sebelumnya -- SOFT-delete hanya berlaku
    utk baris database, BUKAN alasan utk tidak membebaskan storage.

    Kontak yang BELUM PERNAH dibalas/ditandai dibaca sama sekali
    (_batas_dibaca_gabungan() == None) DILEWATI -- SEMUA gambar di kontak
    itu masih dianggap belum dibaca, dipertahankan. Idempotent secara
    alami: `gambar_dihapus_otomatis = 0` di WHERE clause membuat baris
    yang sudah di-soft-delete TIDAK PERNAH diproses ulang."""
    gambar_dihapus = 0
    gambar_r2_dihapus = 0
    with get_conn() as conn:
        kontak = conn.execute(
            "SELECT DISTINCT tenant_id, nomor_wa FROM live_chat_pesan WHERE jenis IN ('gambar', 'dokumen') AND gambar_dihapus_otomatis = 0"
        ).fetchall()
        for k in kontak:
            tenant_id, nomor_wa = k["tenant_id"], k["nomor_wa"]
            batas = _batas_dibaca_gabungan(conn, tenant_id, nomor_wa)
            if not batas:
                continue  # belum pernah dibalas/ditandai dibaca -- pertahankan semua
            baris_gambar = conn.execute(
                "SELECT id, gambar_r2_key FROM live_chat_pesan WHERE tenant_id = ? AND nomor_wa = ? "
                "AND jenis IN ('gambar', 'dokumen') AND waktu <= ? AND gambar_dihapus_otomatis = 0",
                (tenant_id, nomor_wa, batas),
            ).fetchall()
            for b in baris_gambar:
                if b["gambar_r2_key"]:
                    r2_storage.delete(b["gambar_r2_key"])
                    gambar_r2_dihapus += 1
                conn.execute(
                    "UPDATE live_chat_pesan SET gambar_data = NULL, gambar_r2_key = NULL, gambar_filename = NULL, "
                    "gambar_content_type = NULL, gambar_thumb_data = NULL, gambar_thumb_content_type = NULL, "
                    "gambar_dihapus_otomatis = 1 WHERE id = ?",
                    (b["id"],),
                )
            gambar_dihapus += len(baris_gambar)
    return {"gambar_dihapus": gambar_dihapus, "gambar_r2_dihapus": gambar_r2_dihapus, "kontak_diperiksa": len(kontak)}


_tanggal_terakhir_dicek_gambar: str | None = None
_lock_cek_gambar = threading.Lock()


def cek_dan_jalankan_hapus_gambar_jika_hari_berganti():
    """Dipanggil SETIAP request API (lihat main.py::_log_dan_no_store()) --
    HARUS murah di jalur UMUM: kalau tanggal WIB hari ini SAMA dengan
    terakhir kali dicek, cukup satu perbandingan string, TIDAK sentuh DB
    sama sekali. Begitu tanggal berubah (hari berganti ATAU proses baru
    boot), jalankan hapus_gambar_sudah_dibaca() SEKALI di thread terpisah
    (pola _jalankan_di_belakang() di booking_db.py) -- TIDAK menunda
    respons request yang memicunya. Lock di sini HANYA membungkus
    cek+tandai tanggal (singkat) -- proses hapus sendiri berjalan di luar
    lock; race TERBURUK (dua request nyaris bersamaan tepat saat hari
    berganti) cuma menjalankan hapus_gambar_sudah_dibaca() dua kali, BUKAN
    menghapus dobel (fungsi itu sendiri sudah idempotent)."""
    global _tanggal_terakhir_dicek_gambar
    hari_ini = _sekarang_wib().strftime("%Y-%m-%d")
    with _lock_cek_gambar:
        if hari_ini == _tanggal_terakhir_dicek_gambar:
            return
        _tanggal_terakhir_dicek_gambar = hari_ini

    def _jalankan():
        try:
            hasil = hapus_gambar_sudah_dibaca()
            logger.info("Auto-hapus gambar Live Chat (sudah dibaca): %s", hasil)
        except Exception as e:
            logger.error("Auto-hapus gambar Live Chat GAGAL: %s: %s", type(e).__name__, e)
    threading.Thread(target=_jalankan, daemon=True).start()
