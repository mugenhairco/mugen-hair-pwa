"""live_chat_baileys_db.py — FITUR Live Chat via Baileys (WhatsApp Web sendiri)
=============================================================================
PERMINTAAN Owner: pesan WA yang diketik manual dari HP toko (aplikasi
WhatsApp asli, BUKAN lewat kotak balas Live Chat) tidak pernah muncul di
Rivoir -- dipastikan ini keterbatasan Fonnte sendiri (webhook-nya HANYA
untuk pesan MASUK dari customer, tidak ada fitur melaporkan pesan keluar
manual, lihat screenshot dashboard Fonnte Owner: semua toggle Device/
Webhook eksplisit tertulis "incoming message"). Solusinya: tenant yang mau
bisa menyambungkan WhatsApp toko-nya LANGSUNG ke Rivoir lewat scan QR (pola
sama persis WhatsApp Web biasa, lewat service terpisah `baileys-service/`
yang menjalankan library Baileys, Node.js) -- begitu tersambung, SEMUA
pesan (masuk dari customer MAUPUN keluar yang diketik manual dari HP)
otomatis terlihat Rivoir, tidak cuma balasan lewat Live Chat.

PERMINTAAN Owner (lanjutan): Live Chat jadi HANYA lewat Baileys, jalur
webhook Fonnte + fallback kirimnya sudah DIHAPUS TOTAL dari
routers/live_chat.py -- tenant WAJIB scan QR dulu (status 'tersambung' di
sini, lihat kirim_terpasang() di bawah) sebelum Live Chat bisa kirim/
terima sama sekali.

REVISI (FITUR Baileys sebagai Provider Alternatif untuk OTP/Reminder,
PERMINTAAN Owner): kalimat di atas soal "reminder/OTP tidak ada hubungannya
dengan modul ini" SUDAH TIDAK AKURAT -- whatsapp_service.py::kirim_whatsapp()
SEKARANG bisa memanggil kirim_terpasang() di bawah (lewat baileys_client.py)
untuk tenant yang memilih provider="baileys" pada reminder/OTP/notifikasi
booking, dengan fallback otomatis ke Fonnte kalau sesi ini belum tersambung
atau pengiriman gagal. Modul ini SENDIRI tetap TIDAK diubah sama sekali --
cuma dibaca lebih banyak pemanggil sekarang.

Modul ini TIDAK PERNAH bicara langsung ke service Baileys (lihat
routers/live_chat_baileys.py untuk itu) -- murni baca/tulis tabel
`live_chat_baileys_sesi`. `auth_state` (blob JSON kredensial+kunci sesi
WhatsApp milik Baileys) dititipkan DI SINI (bukan disimpan sendiri oleh
service Node.js-nya) supaya kredensial database tidak perlu ada di service
Node.js itu sama sekali -- service Baileys HANYA punya satu shared secret
(BAILEYS_INTERNAL_SECRET) untuk bicara ke backend Python ini."""

from datetime import datetime

from database import get_conn

STATUS_BELUM_TERHUBUNG = "belum_terhubung"
STATUS_MENUNGGU_SCAN = "menunggu_scan"
STATUS_TERSAMBUNG = "tersambung"
STATUS_TERPUTUS = "terputus"

# BUGFIX (laporan Owner: QR yang tidak discan membuat status macet
# permanen di "menunggu_scan", tombol "Hubungkan WhatsApp Toko" tidak
# pernah muncul lagi): baileys-service (index.js::_pollSampaiTersambung)
# HANYA mencoba sampai koneksi berhasil selama ~2 menit (PERCOBAAN_MAKS=60
# x interval 2 detik) lalu berhenti diam-diam TANPA PERNAH melapor balik
# status "gagal" ke sini -- baris di tabel ini tertinggal SELAMANYA di
# "menunggu_scan" dengan QR yang sudah pasti kedaluwarsa di sisi WhatsApp
# (dikonfirmasi lewat data produksi: tenant "gentlemen" macet di
# menunggu_scan lebih dari 1 jam). 180 detik (3 menit) -- margin aman di
# atas batas ~2 menit baileys-service supaya tidak keliru menganggap
# "kedaluwarsa" selagi percobaan SUNGGUHAN masih berjalan.
_MENUNGGU_SCAN_KEDALUWARSA_DETIK = 180


def init_live_chat_baileys_db():
    with get_conn() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS live_chat_baileys_sesi (
                tenant_id         INTEGER PRIMARY KEY,
                auth_state        TEXT,
                status            TEXT NOT NULL DEFAULT 'belum_terhubung',
                qr_data           TEXT,
                nomor_tersambung  TEXT,
                updated_at        TEXT NOT NULL
            )
        """)
        # Migrasi kolom baru di live_chat_pesan (idempotent, pola SAMA
        # PERSIS booking_notif_dimatikan_migrasi.py) -- dipanggil di sini
        # (bukan file migrasi terpisah) karena satu-satunya pemakai kolom
        # ini adalah fitur Baileys. Jalur Postgres: ALTER TABLE ADD COLUMN
        # IF NOT EXISTS yang setara ada di postgres_schema.py.
        kolom = [r["name"] for r in conn.execute("PRAGMA table_info(live_chat_pesan)").fetchall()]
        if "baileys_msg_id" not in kolom:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN baileys_msg_id TEXT")
        # FITUR BARU Reply WhatsApp (kutipan pesan, dua arah -- PERMINTAAN
        # Owner): `balas_ke_pesan_id` = id baris live_chat_pesan milik KITA
        # SENDIRI yang dibalas (diresolve dari baileys_msg_id yang dibawa
        # webhook GOWA `replied_to_id`/dikirim admin sendiri saat membalas),
        # NULL kalau pesan aslinya tidak ketemu (lihat live_chat_db.py::
        # list_pesan_thread() -- fallback dipakai, TIDAK PERNAH merusak
        # percakapan). `balas_ke_fallback_teks`/`balas_ke_fallback_jenis`
        # SELALU diisi (snapshot teks/jenis pesan asli SAAT balasan ini
        # dibuat) -- jaring pengaman kalau pesan aslinya BELAKANGAN terhapus
        # (purge bulanan `hapus_kedaluwarsa()`) walau `balas_ke_pesan_id`
        # sempat berhasil diresolve.
        if "balas_ke_pesan_id" not in kolom:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN balas_ke_pesan_id INTEGER")
        if "balas_ke_fallback_teks" not in kolom:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN balas_ke_fallback_teks TEXT")
        if "balas_ke_fallback_jenis" not in kolom:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN balas_ke_fallback_jenis TEXT")
        # FITUR BARU Keterangan "Foto dihapus otomatis" (PERMINTAAN Owner):
        # hapus_gambar_sudah_dibaca() SEKARANG mengosongkan isi gambar
        # (soft-delete) alih-alih menghapus barisnya -- baris pesan TETAP
        # ada (riwayat percakapan & kutipan Reply ke foto itu TIDAK rusak),
        # cuma ditandai di sini supaya frontend tahu menampilkan keterangan
        # "Foto sudah dihapus otomatis" alih-alih mencoba memuat thumbnail
        # yang sudah tidak ada.
        if "gambar_dihapus_otomatis" not in kolom:
            conn.execute("ALTER TABLE live_chat_pesan ADD COLUMN gambar_dihapus_otomatis INTEGER NOT NULL DEFAULT 0")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_live_chat_pesan_baileys_msg_id ON live_chat_pesan(baileys_msg_id)")

        # Migrasi engine Baileys -> GOWA (lihat komentar panjang di
        # postgres_schema.py) -- qr_image_base64 menampung PNG QR dari GOWA
        # (base64 apa adanya), BEDA dari qr_data (string mentah, dirender
        # jadi gambar sendiri oleh qrcode.make() -- jalur whatsmeow-node
        # lama, dibiarkan ada untuk kompatibilitas mundur).
        kolom_sesi = [r["name"] for r in conn.execute("PRAGMA table_info(live_chat_baileys_sesi)").fetchall()]
        if "qr_image_base64" not in kolom_sesi:
            conn.execute("ALTER TABLE live_chat_baileys_sesi ADD COLUMN qr_image_base64 TEXT")


def _upsert(tenant_id: int, **kolom):
    """Helper internal -- INSERT baris baru (status default) kalau tenant
    ini belum pernah punya baris, lalu UPDATE kolom yang diberikan.
    SQLite/Postgres generik (pola get_conn() yang sudah dipakai modul lain
    di proyek ini)."""
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO live_chat_baileys_sesi (tenant_id, status, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT (tenant_id) DO NOTHING",
            (tenant_id, STATUS_BELUM_TERHUBUNG, now),
        )
        if kolom:
            set_sql = ", ".join(f"{k} = ?" for k in kolom)
            conn.execute(
                f"UPDATE live_chat_baileys_sesi SET {set_sql}, updated_at = ? WHERE tenant_id = ?",
                (*kolom.values(), now, tenant_id),
            )


def get_status(tenant_id: int) -> dict:
    """Selalu mengembalikan baris (belum_terhubung kalau tenant belum pernah
    mulai connect sama sekali -- TIDAK ADA baris di tabel), supaya pemanggil
    (routers/live_chat_baileys.py) tidak perlu cek None secara terpisah.

    BUGFIX (lihat catatan panjang _MENUNGGU_SCAN_KEDALUWARSA_DETIK di atas):
    status "menunggu_scan" yang sudah lebih lama dari batas kedaluwarsa
    dianggap "belum_terhubung" DI SINI (read-time, TIDAK menulis ulang
    baris) -- mulai_connect() di routers/live_chat_baileys.py sendiri
    TIDAK PERNAH menggerbang berdasar status tersimpan saat ini (langsung
    diteruskan ke baileys-service apa pun status lama di baris ini), jadi
    cukup diperbaiki di SINI SAJA supaya tombol "Hubungkan WhatsApp Toko"
    muncul lagi di frontend -- TIDAK PERLU mengubah baileys-service/
    index.js (servis Node.js terpisah, di akun Render lain) sama sekali."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT status, qr_data, qr_image_base64, nomor_tersambung, updated_at "
            "FROM live_chat_baileys_sesi WHERE tenant_id = ?",
            (tenant_id,),
        ).fetchone()
    if row is None:
        return {"status": STATUS_BELUM_TERHUBUNG, "qr_data": None, "qr_image_base64": None, "nomor_tersambung": None}
    status = row["status"]
    qr_data, qr_image_base64 = row["qr_data"], row["qr_image_base64"]
    if status == STATUS_MENUNGGU_SCAN and row["updated_at"]:
        try:
            umur_detik = (datetime.now() - datetime.fromisoformat(row["updated_at"])).total_seconds()
        except (TypeError, ValueError):
            umur_detik = 0
        if umur_detik > _MENUNGGU_SCAN_KEDALUWARSA_DETIK:
            status = STATUS_BELUM_TERHUBUNG
            qr_data, qr_image_base64 = None, None
    return {
        "status": status,
        "qr_data": qr_data,
        "qr_image_base64": qr_image_base64,
        "nomor_tersambung": row["nomor_tersambung"],
    }


def kirim_terpasang(tenant_id: int) -> bool:
    """Dipakai routers/live_chat.py::kirim_balasan() -- True HANYA kalau
    tenant ini sudah tersambung Baileys (lihat docstring modul); kalau
    False, kirim_balasan() menolak dengan 409 (tidak ada fallback Fonnte
    lagi)."""
    return get_status(tenant_id)["status"] == STATUS_TERSAMBUNG


def set_qr(tenant_id: int, qr_data: str | None = None, qr_image_base64: str | None = None):
    """qr_data (string mentah, jalur whatsmeow-node lama) dan qr_image_base64
    (PNG base64 apa adanya, jalur GOWA -- lihat komentar postgres_schema.py)
    SALING LEPAS -- engine yang sedang aktif cuma mengisi salah satu, yang
    lain tetap None. Keduanya diterima di sini supaya pemanggil tidak perlu
    tahu engine mana yang aktif."""
    _upsert(tenant_id, status=STATUS_MENUNGGU_SCAN, qr_data=qr_data, qr_image_base64=qr_image_base64)


def set_tersambung(tenant_id: int, nomor_tersambung: str):
    _upsert(tenant_id, status=STATUS_TERSAMBUNG, qr_data=None, qr_image_base64=None, nomor_tersambung=nomor_tersambung)


def set_terputus(tenant_id: int):
    _upsert(tenant_id, status=STATUS_TERPUTUS, qr_data=None, qr_image_base64=None)


def get_auth_state(tenant_id: int) -> str | None:
    """Return blob JSON mentah (atau None kalau belum pernah ada sesi sama
    sekali) -- Baileys sendiri yang tahu cara parse isinya, modul ini murni
    penyimpanan buta (lihat routers/live_chat_baileys.py)."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT auth_state FROM live_chat_baileys_sesi WHERE tenant_id = ?", (tenant_id,)
        ).fetchone()
    return row["auth_state"] if row else None


def set_auth_state(tenant_id: int, auth_state_json: str):
    _upsert(tenant_id, auth_state=auth_state_json)


def list_tenant_tersambung() -> list[dict]:
    """BUGFIX (laporan Owner: setelah baileys-service di-deploy ulang, kirim
    & terima pesan error "tidak bisa terhubung"): proses Node.js baileys-
    service memegang socket Baileys AKTIF cuma di memori (`sockets` Map di
    index.js) -- begitu proses itu restart (redeploy, crash, dst), Map itu
    kosong lagi, padahal auth_state tersimpan DI SINI tetap ada (tidak perlu
    scan QR ulang). SEBELUM fix ini, tidak ada yang memanggil ulang
    connect() untuk tenant yang sebelumnya sudah 'tersambung' -- socket-nya
    diam saja sampai Owner (atau siapa pun) kebetulan membuka halaman Live
    Chat dan klik "Hubungkan" lagi. Dipakai index.js SAAT BOOT untuk
    menyambung ulang semua tenant 'tersambung' secara otomatis, pakai
    auth_state yang sudah ada -- TIDAK perlu scan QR ulang.

    REVISI (engine GOWA -- investigasi nyata baca source Go GOWA, bukan
    dugaan): `device_id` custom kita ("tenant_<id>") disimpan GOWA di
    file SQLite lokal (`storages/chatstorage.db`, hardcode, tidak ada
    cara arahkan ke Postgres) -- hilang TOTAL tiap container restart,
    BEDA dari sesi WhatsApp asli (whatsmeow, lewat DB_URI kita ke
    Postgres, SUDAH persisten). Akibatnya begitu restart, GOWA tetap
    auto-connect sesi lama TAPI dengan ID = JID asli (BUKAN device_id
    kita lagi) -- index.js perlu `nomor_tersambung` di sini untuk bisa
    mencari ulang device yang BENAR via GET /devices (cocokkan nomor),
    makanya sekarang ikut dikembalikan per tenant (bukan cuma tenant_id
    polos seperti sebelumnya)."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT tenant_id, nomor_tersambung FROM live_chat_baileys_sesi WHERE status = ?", (STATUS_TERSAMBUNG,)
        ).fetchall()
    return [{"tenant_id": r["tenant_id"], "nomor_tersambung": r["nomor_tersambung"]} for r in rows]


def hapus_sesi(tenant_id: int):
    """Dipanggil saat tombol "Putuskan" diklik -- hapus TOTAL (bukan cuma
    set status terputus) supaya connect berikutnya mulai dari QR baru yang
    bersih, bukan mencoba pakai auth_state lama yang sudah sengaja dilepas."""
    with get_conn() as conn:
        conn.execute("DELETE FROM live_chat_baileys_sesi WHERE tenant_id = ?", (tenant_id,))
