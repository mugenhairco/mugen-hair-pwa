"""
attendance_db.py — Modul BARU: Absensi (Check In/Check Out GPS Geofencing)
=============================================================================
Modul MANDIRI (berdiri sendiri) -- SENGAJA TIDAK terhubung ke izin_cuti.py
maupun absensi_libur (Barber Holiday, dipakai Booking) sama sekali, sesuai
keputusan eksplisit Owner ("Absensi berdiri sendiri"). Barber yang sedang
cuti/libur dan tidak check-in tetap tercatat "Tidak Check In" -- Owner
yang perlu menyilangkan datanya sendiri kalau diperlukan.

Tiga tabel (id murni milik modul ini):
- attendance_settings: SATU baris PER TENANT (konvensi "id = tenant_id",
  identik kas_saldo_awal/uang_kas_db.py -- lihat _pastikan_baris_settings()).
  Jam Masuk, Toleransi Masuk, Jam Pulang, Radius Absensi, Lokasi Toko.
- attendance_logs: SATU baris per barber PER HARI (UNIQUE(barber_id,
  tanggal)), dibuat pertama kali saat Check In, di-UPDATE saat Check Out.
  Kolom `status` = status WORKFLOW hari itu (lihat hitung_status_hari_ini())
  -- selalu DIHITUNG ULANG dari waktu server (WIB), TIDAK PERNAH dipercaya
  dari cache/frontend. Kolom `check_in_status` (tepat_waktu/terlambat)
  adalah klasifikasi ketepatan waktu SEKALI SAAT check-in, permanen,
  terpisah dari status workflow (lihat komentar hitung_status_hari_ini()
  untuk penjelasan kenapa dua kolom terpisah).
- attendance_audit_logs: APPEND-ONLY, satu baris per PERCOBAAN check-in/out
  (berhasil MAUPUN gagal) -- untuk investigasi Owner (lihat bagian ANTI
  FAKE GPS di spesifikasi). TIDAK PERNAH diedit/dihapus lewat aplikasi.

ANTI MANIPULASI WAKTU: seluruh perhitungan tanggal/jam "sekarang" di modul
ini memakai zona waktu Asia/Jakarta (WIB) dari SERVER (_sekarang_wib() di
bawah), pola yang sama seperti booking_db.py -- TIDAK PERNAH memakai jam/
tanggal yang dikirim dari perangkat client.

ANTI FAKE GPS (keputusan Owner: prioritaskan kelancaran Barber, longgarkan
sedikit -- BUKAN heuristik agresif): validasi KERAS di backend HANYA untuk
kondisi yang eksplisit diminta spesifikasi (lihat validasi_checkin()/
validasi_checkout() di bawah) -- akurasi GPS yang lemah/sinyal aneh dicatat
ke attendance_audit_logs untuk ditinjau Owner, TIDAK memblokir Barber
kecuali akurasinya benar-benar sangat buruk (> AKURASI_MAKSIMAL_METER).

Tabel baru murni milik modul ini -- init_attendance_db() dipanggil dari
main.py on_startup() jalur SQLite. Jalur PostgreSQL: tabel yang SAMA
dibuat di postgres_schema.py.
"""

import math
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import database
from database import get_conn, get_barber

WIB = ZoneInfo("Asia/Jakarta")

# Akurasi GPS dalam meter -- lebih besar dari ini dianggap terlalu tidak
# presisi untuk dipercaya (ditolak). Sengaja LONGGAR (bukan 50-100m seperti
# rekomendasi awal) sesuai keputusan Owner supaya Barber dengan GPS HP biasa
# (bukan pasti indikasi Fake GPS) tidak terkunci dari Absensi.
AKURASI_MAKSIMAL_METER = 150

RADIUS_VALID = {100, 250, 500, 750, 1000}
CHECK_IN_STATUS_VALID = {"tepat_waktu", "terlambat"}
STATUS_HARI_INI_VALID = {"belum_check_in", "sedang_bekerja", "sudah_check_out",
                          "tidak_check_in", "tidak_check_out"}

# FITUR Limit Keterlambatan & Pulang Lebih Awal (keputusan Owner): SATU
# barber punya "anggaran" menit/bulan untuk keterlambatan Check In, dan
# anggaran menit/bulan TERPISAH untuk pulang lebih awal saat Check Out --
# setiap kejadian mengurangi anggaran sejumlah menitnya, direset otomatis
# tiap tanggal 1 (dihitung ON-THE-FLY dari attendance_logs bulan berjalan,
# TIDAK ADA kolom "sisa limit" tersimpan/proses reset terjadwal -- pola sama
# seperti billing_limits.py::pastikan_boleh_tambah_booking, lihat
# hitung_ringkasan_bulan() di bawah). Limit habis TIDAK memblokir Check
# In/Out (keputusan eksplisit Owner) -- cuma menambahkan catatan di
# keterangan supaya Owner tahu. REVISI: besar anggaran (per tenant, TERPISAH
# untuk keterlambatan vs pulang lebih awal) sekarang bisa diatur Owner/Admin
# lewat attendance_settings.batas_menit_terlambat/batas_menit_pulang_awal
# (menu Absensi, kartu Pengaturan Absensi) -- konstanta di bawah HANYA dipakai sebagai nilai
# default baris pengaturan baru.
BATAS_LIMIT_MENIT_DEFAULT = 120
# Sisa limit <= ini -> frontend menampilkan ikon peringatan + teks merah.
AMBANG_PERINGATAN_MENIT = 40

JENIS_KOREKSI_VALID = {"check_in", "check_out"}
STATUS_KOREKSI_VALID = {"pending", "disetujui", "ditolak"}

DEFAULT_SETTINGS = {
    "jam_masuk": "09:00",
    "toleransi_menit": 15,
    "jam_pulang": "20:00",
    "radius_meter": 500,
    "lokasi_nama": "",
    "lokasi_latitude": None,
    "lokasi_longitude": None,
    "batas_menit_terlambat": BATAS_LIMIT_MENIT_DEFAULT,
    "batas_menit_pulang_awal": BATAS_LIMIT_MENIT_DEFAULT,
    # FITUR Uang Harian Dinamis: KHUSUS dipakai mesin kalkulasi Uang Harian
    # Dinamis (uang_harian_dinamis_db.py) sebagai pasangan simetris
    # toleransi_menit (keterlambatan) di atas -- pulang_awal SEBELUMNYA
    # (dan TETAP, untuk fitur Absensi sendiri) tidak punya toleransi harian
    # sama sekali, lihat _menit_pulang_awal_baris() di bawah yang TIDAK
    # membaca kolom ini. Default 0 = perilaku lama (tanpa toleransi).
    "toleransi_pulang_awal_menit": 0,
    # FITUR Toleransi Absen Lebih Awal (feedback Owner): SEBELUMNYA Check In
    # SELALU ditolak keras sebelum jam_masuk PERSIS (lihat validasi_checkin()
    # di bawah) -- tidak ada cara Barber check-in lebih awal walau cuma
    # untuk bersiap-siap sebelum toko buka. Kolom ini (menit, opsional per
    # tenant) menggeser BATAS AWAL yang diizinkan Check In jadi
    # (jam_masuk - toleransi_absen_awal_menit), TIDAK mengubah jam_masuk itu
    # sendiri (tetap acuan tunggal utk "tepat waktu"/keterlambatan, lihat
    # status_ketepatan di validasi_checkin()). Default 0 = perilaku lama
    # (harus tepat jam_masuk atau lebih, tanpa perubahan sama sekali).
    "toleransi_absen_awal_menit": 0,
}


def init_attendance_db():
    with get_conn() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS attendance_settings (
                id                        INTEGER PRIMARY KEY,
                jam_masuk                 TEXT NOT NULL DEFAULT '09:00',
                toleransi_menit           INTEGER NOT NULL DEFAULT 15,
                jam_pulang                TEXT NOT NULL DEFAULT '20:00',
                radius_meter              INTEGER NOT NULL DEFAULT 500,
                lokasi_nama               TEXT,
                lokasi_latitude           REAL,
                lokasi_longitude          REAL,
                updated_at                TEXT,
                tenant_id                 INTEGER,
                batas_menit_terlambat     INTEGER NOT NULL DEFAULT 120,
                batas_menit_pulang_awal   INTEGER NOT NULL DEFAULT 120,
                toleransi_pulang_awal_menit INTEGER NOT NULL DEFAULT 0,
                toleransi_absen_awal_menit INTEGER NOT NULL DEFAULT 0
            )
        """)
        # Instalasi SQLite yang SUDAH ADA sebelum kolom-kolom di atas
        # ditambahkan ke CREATE TABLE (instalasi baru sudah dapat kolomnya
        # langsung) -- pola sama seperti billing_db.py::init_billing_db().
        kolom_settings = [r["name"] for r in conn.execute("PRAGMA table_info(attendance_settings)").fetchall()]
        if kolom_settings and "batas_menit_terlambat" not in kolom_settings:
            conn.execute("ALTER TABLE attendance_settings ADD COLUMN batas_menit_terlambat INTEGER NOT NULL DEFAULT 120")
        if kolom_settings and "batas_menit_pulang_awal" not in kolom_settings:
            conn.execute("ALTER TABLE attendance_settings ADD COLUMN batas_menit_pulang_awal INTEGER NOT NULL DEFAULT 120")
        if kolom_settings and "toleransi_pulang_awal_menit" not in kolom_settings:
            conn.execute("ALTER TABLE attendance_settings ADD COLUMN toleransi_pulang_awal_menit INTEGER NOT NULL DEFAULT 0")
        if kolom_settings and "toleransi_absen_awal_menit" not in kolom_settings:
            conn.execute("ALTER TABLE attendance_settings ADD COLUMN toleransi_absen_awal_menit INTEGER NOT NULL DEFAULT 0")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS attendance_logs (
                id                   INTEGER PRIMARY KEY AUTOINCREMENT,
                barber_id            INTEGER NOT NULL,
                tanggal              TEXT NOT NULL,
                check_in_at          TEXT,
                check_in_latitude    REAL,
                check_in_longitude   REAL,
                check_in_accuracy    REAL,
                check_in_speed       REAL,
                check_in_heading     REAL,
                check_in_jarak_meter REAL,
                check_in_status      TEXT,
                check_in_browser     TEXT,
                check_in_device      TEXT,
                check_in_ip          TEXT,
                check_out_at         TEXT,
                check_out_latitude   REAL,
                check_out_longitude  REAL,
                check_out_accuracy   REAL,
                check_out_speed      REAL,
                check_out_heading    REAL,
                check_out_jarak_meter REAL,
                check_out_browser    TEXT,
                check_out_device     TEXT,
                check_out_ip         TEXT,
                durasi_kerja_menit   INTEGER,
                created_at           TEXT NOT NULL,
                updated_at           TEXT,
                tenant_id            INTEGER,
                sumber               TEXT,
                UNIQUE(barber_id, tanggal)
            )
        """)
        # FITUR BARU Absen Mandiri: kolom `sumber` (mis. "absen_mandiri" --
        # kosong/NULL = Check In/Out Barber biasa lewat akun login, perilaku
        # lama) -- murni jejak audit asal baris, TIDAK memengaruhi validasi/
        # perhitungan apa pun. Instalasi SQLite yang SUDAH ADA sebelum kolom
        # ini ditambahkan ke CREATE TABLE (pola sama seperti kolom
        # attendance_settings di atas).
        kolom_logs = [r["name"] for r in conn.execute("PRAGMA table_info(attendance_logs)").fetchall()]
        if kolom_logs and "sumber" not in kolom_logs:
            conn.execute("ALTER TABLE attendance_logs ADD COLUMN sumber TEXT")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS attendance_audit_logs (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                barber_id    INTEGER,
                aksi         TEXT NOT NULL,
                sukses       INTEGER NOT NULL,
                alasan_gagal TEXT,
                waktu_server TEXT NOT NULL,
                latitude     REAL,
                longitude    REAL,
                accuracy     REAL,
                browser      TEXT,
                device       TEXT,
                ip_address   TEXT,
                tenant_id    INTEGER
            )
        """)
        # FITUR Koreksi Absensi: barber lupa Check In/Check Out mengajukan
        # koreksi (jam yang seharusnya + alasan), Owner/Admin approve/reject
        # -- pola SAMA PERSIS izin_cuti_db.py (status pending/disetujui/
        # ditolak, catatan_approval, self-service selama masih pending).
        # SENGAJA tabel terpisah (bukan menambah kolom ke attendance_logs)
        # supaya riwayat pengajuan (termasuk yang ditolak) tetap tersimpan
        # utuh, tidak tertimpa.
        conn.execute("""
            CREATE TABLE IF NOT EXISTS attendance_koreksi (
                id                INTEGER PRIMARY KEY AUTOINCREMENT,
                barber_id         INTEGER NOT NULL,
                tanggal           TEXT NOT NULL,
                jenis             TEXT NOT NULL,
                waktu_diajukan    TEXT NOT NULL,
                alasan            TEXT NOT NULL,
                status            TEXT NOT NULL DEFAULT 'pending',
                catatan_approval  TEXT,
                diajukan_oleh     TEXT,
                disetujui_oleh    TEXT,
                tanggal_approval  TEXT,
                created_at        TEXT NOT NULL,
                updated_at        TEXT,
                tenant_id         INTEGER
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_attendance_logs_tenant_tanggal ON attendance_logs(tenant_id, tanggal)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_attendance_logs_barber_id ON attendance_logs(barber_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_attendance_audit_logs_tenant_id ON attendance_audit_logs(tenant_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_attendance_audit_logs_barber_id ON attendance_audit_logs(barber_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_attendance_koreksi_tenant_id ON attendance_koreksi(tenant_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_attendance_koreksi_barber_id ON attendance_koreksi(barber_id)")


def _sekarang_wib() -> datetime:
    return datetime.now(WIB)


def _hari_ini_wib() -> str:
    return _sekarang_wib().strftime("%Y-%m-%d")


def tanggal_hari_ini() -> str:
    """Wrapper PUBLIK dari _hari_ini_wib() -- dipakai routers/attendance.py
    (dan modul lain, mis. auto_libur_db.py) supaya tidak memanggil fungsi
    ber-underscore lintas modul."""
    return _hari_ini_wib()


def sekarang_wib() -> datetime:
    """Wrapper PUBLIK dari _sekarang_wib() -- dipakai auto_libur_db.py
    (Auto-Libur real-time, cek jam_pulang) supaya tidak memanggil fungsi
    ber-underscore lintas modul, dan supaya test bisa monkeypatch SATU
    sumber waktu WIB yang sama (attendance_db._sekarang_wib) untuk kedua
    modul sekaligus."""
    return _sekarang_wib()


def _gabung_jam(tanggal: str, jam_hhmm: str) -> datetime:
    """Gabungkan tanggal (YYYY-MM-DD) + jam (HH:MM) jadi datetime ber-zona WIB."""
    jam, menit = (int(x) for x in jam_hhmm.split(":"))
    tgl = datetime.strptime(tanggal, "%Y-%m-%d")
    return datetime(tgl.year, tgl.month, tgl.day, jam, menit, tzinfo=WIB)


def haversine_meter(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Jarak antara dua titik koordinat (meter) memakai Haversine Formula --
    WAJIB dihitung ULANG di backend (spesifikasi ANTI FAKE GPS), tidak
    pernah mempercayai jarak dari frontend."""
    R = 6371000.0  # radius Bumi (meter)
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlambda / 2) ** 2
    return 2 * R * math.asin(min(1, math.sqrt(a)))


# ---------------------------------------------------------------------------
# Pengaturan Absensi ("id = tenant_id", pola SAMA PERSIS uang_kas_db.py)
# ---------------------------------------------------------------------------

def _pastikan_baris_settings(conn, tenant_id: int):
    conn.execute(
        """INSERT INTO attendance_settings
               (id, jam_masuk, toleransi_menit, jam_pulang, radius_meter, tenant_id,
                batas_menit_terlambat, batas_menit_pulang_awal, toleransi_pulang_awal_menit,
                toleransi_absen_awal_menit)
           VALUES (?, '09:00', 15, '20:00', 500, ?, ?, ?, 0, 0) ON CONFLICT DO NOTHING""",
        (tenant_id, tenant_id, BATAS_LIMIT_MENIT_DEFAULT, BATAS_LIMIT_MENIT_DEFAULT),
    )


def get_settings(tenant_id: int) -> dict:
    with get_conn() as conn:
        _pastikan_baris_settings(conn, tenant_id)
        row = conn.execute("SELECT * FROM attendance_settings WHERE id = ?", (tenant_id,)).fetchone()
        return dict(row) if row else {"id": tenant_id, **DEFAULT_SETTINGS, "tenant_id": tenant_id}


def set_settings(tenant_id: int, jam_masuk: str = None, toleransi_menit: int = None,
                  jam_pulang: str = None, radius_meter: int = None, lokasi_nama: str = None,
                  lokasi_latitude: float = None, lokasi_longitude: float = None,
                  batas_menit_terlambat: int = None, batas_menit_pulang_awal: int = None,
                  toleransi_pulang_awal_menit: int = None, toleransi_absen_awal_menit: int = None) -> dict:
    existing = get_settings(tenant_id)
    jam_masuk_baru = jam_masuk if jam_masuk is not None else existing["jam_masuk"]
    jam_pulang_baru = jam_pulang if jam_pulang is not None else existing["jam_pulang"]
    for label, nilai in (("Jam Masuk", jam_masuk_baru), ("Jam Pulang", jam_pulang_baru)):
        try:
            jam, menit = (int(x) for x in nilai.split(":"))
            if not (0 <= jam <= 23 and 0 <= menit <= 59):
                raise ValueError
        except (ValueError, AttributeError):
            raise ValueError(f"Format {label} tidak valid (harus HH:MM).")
    toleransi_baru = toleransi_menit if toleransi_menit is not None else existing["toleransi_menit"]
    if toleransi_baru is None or toleransi_baru < 0:
        raise ValueError("Toleransi Masuk tidak boleh negatif.")
    radius_baru = radius_meter if radius_meter is not None else existing["radius_meter"]
    if radius_baru not in RADIUS_VALID:
        raise ValueError(f"Radius Absensi tidak valid, pilih salah satu: {sorted(RADIUS_VALID)} meter.")
    batas_terlambat_baru = (batas_menit_terlambat if batas_menit_terlambat is not None
                             else existing["batas_menit_terlambat"])
    if batas_terlambat_baru is None or batas_terlambat_baru < 0:
        raise ValueError("Limit Keterlambatan tidak boleh negatif.")
    batas_pulang_awal_baru = (batas_menit_pulang_awal if batas_menit_pulang_awal is not None
                               else existing["batas_menit_pulang_awal"])
    if batas_pulang_awal_baru is None or batas_pulang_awal_baru < 0:
        raise ValueError("Limit Pulang Lebih Awal tidak boleh negatif.")
    # FITUR Uang Harian Dinamis: existing["toleransi_pulang_awal_menit"] bisa
    # None untuk baris lama yang dibaca sebelum ALTER TABLE sempat jalan --
    # fallback 0 (perilaku lama, tanpa toleransi) sama seperti DEFAULT_SETTINGS.
    toleransi_pulang_awal_baru = (toleransi_pulang_awal_menit if toleransi_pulang_awal_menit is not None
                                   else (existing.get("toleransi_pulang_awal_menit") or 0))
    if toleransi_pulang_awal_baru is None or toleransi_pulang_awal_baru < 0:
        raise ValueError("Toleransi Pulang Lebih Awal tidak boleh negatif.")
    # FITUR Toleransi Absen Lebih Awal: existing[...] bisa None untuk baris
    # lama yang dibaca sebelum ALTER TABLE sempat jalan -- fallback 0
    # (perilaku lama, harus tepat jam_masuk), pola sama seperti
    # toleransi_pulang_awal_baru di atas.
    toleransi_absen_awal_baru = (toleransi_absen_awal_menit if toleransi_absen_awal_menit is not None
                                  else (existing.get("toleransi_absen_awal_menit") or 0))
    if toleransi_absen_awal_baru is None or toleransi_absen_awal_baru < 0:
        raise ValueError("Toleransi Absen Lebih Awal tidak boleh negatif.")
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        _pastikan_baris_settings(conn, tenant_id)
        fields, values = ["jam_masuk = ?", "toleransi_menit = ?", "jam_pulang = ?", "radius_meter = ?",
                           "batas_menit_terlambat = ?", "batas_menit_pulang_awal = ?",
                           "toleransi_pulang_awal_menit = ?", "toleransi_absen_awal_menit = ?",
                           "updated_at = ?"], [
            jam_masuk_baru, int(toleransi_baru), jam_pulang_baru, int(radius_baru),
            int(batas_terlambat_baru), int(batas_pulang_awal_baru), int(toleransi_pulang_awal_baru),
            int(toleransi_absen_awal_baru), now]
        if lokasi_nama is not None:
            fields.append("lokasi_nama = ?"); values.append(lokasi_nama.strip())
        if lokasi_latitude is not None:
            fields.append("lokasi_latitude = ?"); values.append(float(lokasi_latitude))
        if lokasi_longitude is not None:
            fields.append("lokasi_longitude = ?"); values.append(float(lokasi_longitude))
        values.append(tenant_id)
        conn.execute(f"UPDATE attendance_settings SET {', '.join(fields)} WHERE id = ?", values)
    return get_settings(tenant_id)


# ---------------------------------------------------------------------------
# Status hari ini -- SELALU dihitung ulang dari waktu server, TIDAK PERNAH
# disimpan sebagai kebenaran statis (supaya "Tidak Check In"/"Tidak Check
# Out" otomatis muncul begitu jam pulang lewat, tanpa perlu job terjadwal).
#
# CATATAN DESAIN: spesifikasi menyebut 7 nilai status (Belum Check In, Tepat
# Waktu, Terlambat, Sedang Bekerja, Sudah Check Out, Tidak Check In, Tidak
# Check Out). Di implementasi ini nilainya dipecah jadi DUA kolom ortogonal
# supaya konsisten sepanjang waktu: `status` (5 nilai, WORKFLOW hari itu --
# STATUS_HARI_INI_VALID di atas) + `check_in_status` (2 nilai, klasifikasi
# ketepatan waktu PERMANEN sejak momen check-in -- tepat_waktu/terlambat).
# Gabungan keduanya tetap mencakup ke-7 nilai spesifikasi (mis. "Terlambat,
# Sedang Bekerja" ditampilkan bersamaan di UI), tapi tidak ada nilai yang
# hilang begitu waktu berjalan (kalau "Tepat Waktu"/"Terlambat" jadi SATU
# status workflow yang berdiri sendiri, ia akan langsung tertimpa "Sedang
# Bekerja" pada request berikutnya -- nyaris tidak pernah terlihat).
# ---------------------------------------------------------------------------

_NAMA_BULAN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli",
                  "Agustus", "September", "Oktober", "November", "Desember"]


def _format_tanggal_id(tanggal: str) -> str:
    """'2026-08-14' -> '14 Agustus 2026' (nama bulan Indonesia, tanpa bergantung locale OS)."""
    tgl = datetime.strptime(tanggal, "%Y-%m-%d")
    return f"{tgl.day} {_NAMA_BULAN_ID[tgl.month]} {tgl.year}"


def _menit_terlambat_baris(row: dict, settings: dict) -> int | None:
    """None kalau baris ini BUKAN keterlambatan (tidak terlambat / belum
    check-in) -- else jumlah menit terlambat (>=0), dihitung dari jam_masuk
    (BUKAN dari batas toleransi -- toleransi hanya menentukan status
    tepat_waktu/terlambat, tapi menit yang mengurangi limit dihitung penuh
    dari jam_masuk supaya "Terlambat 10 menit" cocok dengan selisih
    sungguhan antara jam kedatangan dan jam masuk).

    REVISI (PERMINTAAN Owner): Kru (jabatan='kru') yang punya jam_kerja_
    mulai SENDIRI dihitung dari jadwal PRIBADI-nya itu, BUKAN jam_masuk
    toko -- konsisten dengan status_ketepatan yang sudah dihitung begitu
    sejak awal di validasi_checkin()::is_kru_berjadwal."""
    if row.get("check_in_status") != "terlambat" or not row.get("check_in_at"):
        return None
    jam_masuk_acuan = settings["jam_masuk"]
    barber = get_barber(row["barber_id"])
    if barber is not None and (barber.get("jabatan") or "barber") == "kru" and barber.get("jam_kerja_mulai"):
        jam_masuk_acuan = barber["jam_kerja_mulai"]
    jam_masuk_dt = _gabung_jam(row["tanggal"], jam_masuk_acuan)
    check_in_dt = datetime.fromisoformat(row["check_in_at"])
    return max(0, round((check_in_dt - jam_masuk_dt).total_seconds() / 60))


def _menit_pulang_awal_baris(row: dict, settings: dict) -> int | None:
    """None kalau baris ini BUKAN pulang lebih awal (belum check-out / check-
    out di atas atau tepat jam_pulang) -- else jumlah menit pulang lebih
    awal (>=0).

    Karyawan Non-Barber TANPA jam kerja pribadi (jabatan kasir/ob, atau kru
    yang jam_kerja_selesai-nya belum diisi Owner) TIDAK PERNAH dianggap
    "pulang lebih awal" -- jam_pulang di attendance_settings murni acuan
    Barber, tidak relevan untuk mereka. REVISI (PERMINTAAN Owner): Kru
    (jabatan='kru') yang SUDAH diberi jam_kerja_selesai SEKARANG JUGA
    dihitung "pulang lebih awal", memakai jam_kerja_selesai PRIBADI-nya
    sendiri (bukan jam_pulang toko)."""
    if not row.get("check_out_at"):
        return None
    barber = get_barber(row["barber_id"])
    jabatan = (barber.get("jabatan") or "barber") if barber is not None else "barber"
    if jabatan == "barber":
        jam_pulang_acuan = settings["jam_pulang"]
    elif jabatan == "kru" and barber.get("jam_kerja_selesai"):
        jam_pulang_acuan = barber["jam_kerja_selesai"]
    else:
        return None
    jam_pulang_dt = _gabung_jam(row["tanggal"], jam_pulang_acuan)
    check_out_dt = datetime.fromisoformat(row["check_out_at"])
    if check_out_dt >= jam_pulang_dt:
        return None
    return max(0, round((jam_pulang_dt - check_out_dt).total_seconds() / 60))


def hitung_status_hari_ini(log: dict | None, settings: dict, sekarang: datetime = None, tanggal: str = None) -> str:
    """`tanggal` dipakai untuk menyusun jam_pulang PADA HARI BARIS ITU SENDIRI,
    bukan hari ini -- kalau log punya kolom "tanggal" (baris attendance_logs
    sungguhan) itu yang dipakai lebih dulu. Ini penting untuk baris HISTORIS:
    dihitung ulang pakai tanggal hari ini akan salah membuat baris lama yang
    belum check-out tampil selamanya sebagai "sedang_bekerja" alih-alih
    "tidak_check_out" begitu tanggal itu sudah lewat. Kalau log None (baris
    semu "belum ada log" dari get_log_list()) dan `tanggal` tidak diisi,
    fallback ke tanggal `sekarang` (perilaku lama, dipakai endpoint self-
    service /today yang memang selalu tentang hari ini)."""
    sekarang = sekarang or _sekarang_wib()
    tanggal_acuan = (log or {}).get("tanggal") or tanggal or sekarang.strftime("%Y-%m-%d")
    jam_pulang_dt = _gabung_jam(tanggal_acuan, settings["jam_pulang"])
    if log is None or not log.get("check_in_at"):
        return "belum_check_in" if sekarang < jam_pulang_dt else "tidak_check_in"
    if log.get("check_out_at"):
        return "sudah_check_out"
    return "sedang_bekerja" if sekarang < jam_pulang_dt else "tidak_check_out"


def get_log_hari_ini(barber_id: int, tenant_id: int = None) -> dict | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM attendance_logs WHERE barber_id = ? AND tanggal = ?",
            (barber_id, _hari_ini_wib()),
        ).fetchone()
        log = dict(row) if row else None
    if log is not None and tenant_id is not None and log.get("tenant_id") != tenant_id:
        return None
    return log


# Sentinel supaya _lengkapi() bisa membedakan "keterangan_kaya tidak
# diisi caller" (fallback ke versi ringan) dari "keterangan_kaya diisi TAPI
# baris ini memang tidak ada kejadian" (list kosong yang VALID).
_TIDAK_DIISI = object()


def _lengkapi(row: dict, settings: dict = None, keterangan_kaya=_TIDAK_DIISI) -> dict:
    barber = get_barber(row["barber_id"])
    row["nama_barber"] = barber["nama"] if barber else "(barber terhapus)"
    row["tenant_id"] = row.get("tenant_id") if row.get("tenant_id") is not None else (
        barber["tenant_id"] if barber else None)
    if settings is None and row.get("tenant_id") is not None:
        settings = get_settings(row["tenant_id"])
    if settings is not None:
        row["status"] = hitung_status_hari_ini(row, settings)
        if keterangan_kaya is not _TIDAK_DIISI:
            # Versi KAYA (dari hitung_ringkasan_bulan()) -- termasuk suffix
            # "... limit ... bulan ini sudah habis" kalau kejadian ini
            # terjadi saat anggaran bulanan sudah terpakai habis (dipakai
            # get_log_list() supaya kolom Keterangan di Daftar Absensi/
            # Riwayat Absensi bisa ditandai merah -- lihat keteranganText()
            # di frontend).
            row["keterangan"] = keterangan_kaya
        else:
            # Keterangan ringan per baris (TANPA info "limit habis" -- itu
            # butuh total berjalan satu bulan penuh, lihat hitung_ringkasan_bulan()
            # di bawah untuk itu, supaya baris tunggal (mis. get_log()) tidak
            # perlu query tambahan satu bulan penuh).
            keterangan = []
            menit_terlambat = _menit_terlambat_baris(row, settings)
            if menit_terlambat is not None:
                keterangan.append(f"Terlambat {menit_terlambat} menit pada {_format_tanggal_id(row['tanggal'])}")
            menit_pulang_awal = _menit_pulang_awal_baris(row, settings)
            if menit_pulang_awal is not None:
                keterangan.append(f"Pulang lebih awal {menit_pulang_awal} menit pada {_format_tanggal_id(row['tanggal'])}")
            row["keterangan"] = keterangan
    return row


def get_log(log_id: int) -> dict | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM attendance_logs WHERE id = ?", (log_id,)).fetchone()
        return _lengkapi(dict(row)) if row else None


def get_log_list(tenant_id: int, tanggal: str = None, tanggal_dari: str = None, tanggal_sampai: str = None,
                  barber_id: int = None, status: str = None) -> list:
    """Daftar log absensi milik tenant, PLUS baris "semu" (belum ada log)
    untuk barber yang belum check-in sama sekali hari itu -- supaya
    Dashboard/Laporan bisa menampilkan "Tidak Check In" walau belum pernah
    ada baris attendance_logs untuk barber itu. Hanya berlaku untuk query
    SATU tanggal (tanggal= atau default hari ini) -- rentang tanggal
    (Laporan mingguan/bulanan) hanya menampilkan baris yang SUNGGUHAN ada."""
    settings = get_settings(tenant_id)
    q = "SELECT l.* FROM attendance_logs l JOIN barbers b ON b.id = l.barber_id WHERE b.tenant_id = ?"
    params = [tenant_id]
    if tanggal is not None:
        q += " AND l.tanggal = ?"; params.append(tanggal)
    if tanggal_dari is not None:
        q += " AND l.tanggal >= ?"; params.append(tanggal_dari)
    if tanggal_sampai is not None:
        q += " AND l.tanggal <= ?"; params.append(tanggal_sampai)
    if barber_id is not None:
        q += " AND l.barber_id = ?"; params.append(barber_id)
    q += " ORDER BY l.tanggal DESC, l.id DESC"
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(q, params).fetchall()]

    # Keterangan KAYA per baris (termasuk suffix "... sudah habis" kalau
    # kejadian ini terjadi saat anggaran bulanan barber itu sudah terpakai
    # habis) -- di-cache per (barber_id, tahun, bulan) supaya rentang
    # tanggal yang mencakup banyak baris di bulan yang sama tidak memanggil
    # hitung_ringkasan_bulan() berulang-ulang untuk kombinasi yang sama.
    ringkasan_cache: dict[tuple[int, int, int], dict] = {}

    def _keterangan_kaya(barber_id_baris: int, tanggal_baris: str) -> list:
        tahun, bulan = int(tanggal_baris[:4]), int(tanggal_baris[5:7])
        kunci = (barber_id_baris, tahun, bulan)
        if kunci not in ringkasan_cache:
            ringkasan_cache[kunci] = hitung_ringkasan_bulan(barber_id_baris, tenant_id, tahun, bulan)
        return ringkasan_cache[kunci]["keterangan_per_tanggal"].get(tanggal_baris, [])

    hasil = [_lengkapi(r, settings, keterangan_kaya=_keterangan_kaya(r["barber_id"], r["tanggal"])) for r in rows]

    tanggal_tunggal = tanggal or (_hari_ini_wib() if tanggal_dari is None and tanggal_sampai is None else None)
    if tanggal_tunggal is not None and barber_id is None:
        sudah_ada = {r["barber_id"] for r in hasil}
        with get_conn() as conn:
            aktif = [dict(r) for r in conn.execute(
                "SELECT id, nama FROM barbers WHERE tenant_id = ? AND aktif = 1", (tenant_id,)
            ).fetchall()]
        for b in aktif:
            if b["id"] in sudah_ada:
                continue
            semu = {
                "id": None, "barber_id": b["id"], "nama_barber": b["nama"], "tanggal": tanggal_tunggal,
                "check_in_at": None, "check_out_at": None, "check_in_status": None,
                "durasi_kerja_menit": None, "tenant_id": tenant_id,
            }
            semu["status"] = hitung_status_hari_ini(None, settings, tanggal=tanggal_tunggal)
            hasil.append(semu)

    if status is not None:
        hasil = [r for r in hasil if r["status"] == status]
    return hasil


def get_ringkasan_dashboard(tenant_id: int) -> dict:
    """Kartu ringkasan Dashboard Owner/Admin -- Total Barber, Hadir, Belum
    Hadir, Terlambat, Sedang Bekerja, Sudah Check Out, Tidak Check In,
    Tidak Check Out."""
    daftar = get_log_list(tenant_id, tanggal=_hari_ini_wib())
    total = len(daftar)
    hadir = sum(1 for r in daftar if r.get("check_in_at"))
    return {
        "total_barber": total,
        "hadir": hadir,
        "belum_hadir": total - hadir,
        "terlambat": sum(1 for r in daftar if r.get("check_in_status") == "terlambat"),
        "sedang_bekerja": sum(1 for r in daftar if r["status"] == "sedang_bekerja"),
        "sudah_check_out": sum(1 for r in daftar if r["status"] == "sudah_check_out"),
        "tidak_check_in": sum(1 for r in daftar if r["status"] == "tidak_check_in"),
        "tidak_check_out": sum(1 for r in daftar if r["status"] == "tidak_check_out"),
    }


# ---------------------------------------------------------------------------
# Ringkasan limit Keterlambatan & Pulang Lebih Awal (bulanan, per barber)
# ---------------------------------------------------------------------------

def hitung_ringkasan_bulan(barber_id: int, tenant_id: int, tahun: int = None, bulan: int = None) -> dict:
    """Ringkasan limit SATU barber untuk SATU bulan kalender (default bulan
    berjalan, WIB, kalau tahun/bulan tidak diisi). Dihitung ON-THE-FLY dari
    attendance_logs (bukan kolom "sisa limit" tersimpan -- limit "reset
    sendiri" tiap tanggal 1 karena query di sini cuma memandang baris bulan
    berjalan, pola sama seperti billing_limits.py::pastikan_boleh_tambah_booking).

    Baris diproses URUT TANGGAL NAIK, total dijumlahkan bertahap -- baris
    yang membuat total TEMBUS/SAMA DENGAN batas limit tenant ini (dan semua
    baris SETELAHNYA bulan itu) diberi tambahan keterangan "... sudah
    habis" (keputusan Owner: limit habis TIDAK memblokir absensi, cuma
    dicatat). Batas limit sendiri (menit/bulan, terpisah untuk keterlambatan
    vs pulang lebih awal) diambil dari attendance_settings -- BISA DIATUR
    Owner/Admin lewat menu Absensi, kartu Pengaturan Absensi (lihat set_settings()).

    REVISI (PERMINTAAN Owner: "khusus kru hapus limit keterlambatan dan
    pulang lebih awal"): Kru (jabatan='kru') TIDAK PUNYA konsep limit/kuota
    bulanan sama sekali -- `keterangan_per_tanggal` TETAP berisi "Terlambat/
    Pulang lebih awal X menit" per baris (mengikuti jam kerja PRIBADI Kru
    itu sendiri, lihat _menit_terlambat_baris()/_menit_pulang_awal_baris()),
    TAPI TANPA suffix "... limit ... sudah habis" apa pun -- lihat
    `berlaku_limit` di bawah. `sisa_limit_terlambat`/`sisa_limit_pulang_awal`
    yang dikembalikan untuk Kru TIDAK dipakai/ditampilkan di mana pun
    (panel "Sisa Limit Bulan Ini" tidak pernah dipanggil untuk Kru, lihat
    pages/absensi.js).

    PEMBEKUAN (PERMINTAAN OWNER): kalau bulan ini sudah dibekukan (lihat
    _bekukan_sebelum_hapus_riwayat(), dipanggil hapus_riwayat_absensi()
    sebelum attendance_logs-nya dihapus), nilai beku itu SELALU dipakai
    apa adanya -- `keterangan_per_tanggal` kosong (baris mentahnya sudah
    tidak ada, tapi tidak ada pemanggil yang butuh ini untuk bulan beku,
    lihat get_log_list() -- selalu query attendance_logs LANGSUNG, jadi
    otomatis tidak relevan lagi untuk bulan yang sudah dihapus)."""
    if tahun is None or bulan is None:
        sekarang = _sekarang_wib()
        tahun, bulan = tahun or sekarang.year, bulan or sekarang.month
    beku = database.get_keterlambatan_beku(barber_id, tahun, bulan)
    if beku is not None:
        return {
            "barber_id": barber_id,
            "tahun": tahun,
            "bulan": bulan,
            "batas_menit_terlambat": beku["batas_menit_terlambat"],
            "batas_menit_pulang_awal": beku["batas_menit_pulang_awal"],
            "ambang_peringatan_menit": AMBANG_PERINGATAN_MENIT,
            "menit_terlambat_terpakai": beku["menit_terlambat_terpakai"],
            "sisa_limit_terlambat": max(0, beku["batas_menit_terlambat"] - beku["menit_terlambat_terpakai"]),
            "menit_pulang_awal_terpakai": beku["menit_pulang_awal_terpakai"],
            "sisa_limit_pulang_awal": max(0, beku["batas_menit_pulang_awal"] - beku["menit_pulang_awal_terpakai"]),
            "keterangan_per_tanggal": {},
        }
    settings = get_settings(tenant_id)
    batas_terlambat = settings["batas_menit_terlambat"]
    batas_pulang_awal = settings["batas_menit_pulang_awal"]
    # PERMINTAAN Owner: Kru TIDAK PUNYA limit/kuota bulanan sama sekali --
    # lihat docstring fungsi ini.
    barber = get_barber(barber_id)
    berlaku_limit = not (barber is not None and (barber.get("jabatan") or "barber") == "kru")
    prefix = f"{tahun:04d}-{bulan:02d}"
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(
            """SELECT * FROM attendance_logs WHERE barber_id = ? AND tenant_id = ?
                   AND tanggal LIKE ? ORDER BY tanggal ASC""",
            (barber_id, tenant_id, prefix + "-%"),
        ).fetchall()]

    total_terlambat = 0
    total_pulang_awal = 0
    keterangan_per_tanggal: dict[str, list[str]] = {}

    for row in rows:
        catatan = []
        menit_terlambat = _menit_terlambat_baris(row, settings)
        if menit_terlambat is not None:
            sudah_habis_sebelumnya = total_terlambat >= batas_terlambat
            total_terlambat += menit_terlambat
            teks = f"Terlambat {menit_terlambat} menit pada {_format_tanggal_id(row['tanggal'])}"
            if berlaku_limit and (sudah_habis_sebelumnya or total_terlambat >= batas_terlambat):
                teks += " — limit keterlambatan bulan ini sudah habis"
            catatan.append(teks)
        menit_pulang_awal = _menit_pulang_awal_baris(row, settings)
        if menit_pulang_awal is not None:
            sudah_habis_sebelumnya = total_pulang_awal >= batas_pulang_awal
            total_pulang_awal += menit_pulang_awal
            teks = f"Pulang lebih awal {menit_pulang_awal} menit pada {_format_tanggal_id(row['tanggal'])}"
            if berlaku_limit and (sudah_habis_sebelumnya or total_pulang_awal >= batas_pulang_awal):
                teks += " — limit pulang lebih awal bulan ini sudah habis"
            catatan.append(teks)
        if catatan:
            keterangan_per_tanggal[row["tanggal"]] = catatan

    return {
        "barber_id": barber_id,
        "tahun": tahun,
        "bulan": bulan,
        "batas_menit_terlambat": batas_terlambat,
        "batas_menit_pulang_awal": batas_pulang_awal,
        "ambang_peringatan_menit": AMBANG_PERINGATAN_MENIT,
        "menit_terlambat_terpakai": total_terlambat,
        "sisa_limit_terlambat": max(0, batas_terlambat - total_terlambat),
        "menit_pulang_awal_terpakai": total_pulang_awal,
        "sisa_limit_pulang_awal": max(0, batas_pulang_awal - total_pulang_awal),
        "keterangan_per_tanggal": keterangan_per_tanggal,
    }


def get_ringkasan_bulan_semua_barber(tenant_id: int, tahun: int = None, bulan: int = None) -> list:
    """Ringkasan limit SEMUA barber aktif milik tenant, untuk satu bulan
    (default bulan berjalan) -- dipakai Owner/Admin di menu Absensi (panel
    "Sisa Limit Bulan Ini").

    PERMINTAAN Owner: Kru TIDAK PUNYA konsep limit/kuota bulanan sama
    sekali (lihat hitung_ringkasan_bulan()) -- dikeluarkan total dari
    daftar ini, bukan cuma suffix "sudah habis"-nya yang disembunyikan."""
    with get_conn() as conn:
        aktif = [dict(r) for r in conn.execute(
            "SELECT id, nama FROM barbers WHERE tenant_id = ? AND aktif = 1 "
            "AND COALESCE(jabatan, 'barber') != 'kru' ORDER BY nama", (tenant_id,)
        ).fetchall()]
    hasil = []
    for b in aktif:
        ringkasan = hitung_ringkasan_bulan(b["id"], tenant_id, tahun, bulan)
        ringkasan["nama_barber"] = b["nama"]
        hasil.append(ringkasan)
    return hasil


# ---------------------------------------------------------------------------
# Audit log (append-only)
# ---------------------------------------------------------------------------

def catat_audit(barber_id: int, aksi: str, sukses: bool, alasan_gagal: str = None,
                 latitude: float = None, longitude: float = None, accuracy: float = None,
                 browser: str = None, device: str = None, ip_address: str = None,
                 tenant_id: int = None):
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO attendance_audit_logs
                   (barber_id, aksi, sukses, alasan_gagal, waktu_server, latitude, longitude, accuracy,
                    browser, device, ip_address, tenant_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (barber_id, aksi, 1 if sukses else 0, alasan_gagal, _sekarang_wib().isoformat(timespec="seconds"),
             latitude, longitude, accuracy, browser, device, ip_address, tenant_id),
        )


def hapus_audit_log_sebelum(tenant_id: int, sebelum_tanggal: str) -> int:
    """FITUR Pembersihan Data Bulanan Otomatis: hapus PERMANEN baris
    attendance_audit_logs milik tenant ini bertanggal (waktu_server) lebih
    lama dari `sebelum_tanggal` ("YYYY-MM-DD") -- GANTI dari
    hapus_semua_audit_log() lama (hapus SELURUH baris tanpa batas tanggal,
    dipakai tombol manual "Hapus Semua Log Audit" yang sudah dihapus
    SELURUHNYA dari aplikasi, lihat data_purge_db.py) -- audit log TETAP
    dikecualikan dari prinsip "attendance_logs/attendance_koreksi tidak
    pernah dihapus" karena murni log investigasi teknis (Fake GPS dkk),
    bukan data historis absensi/gaji. `waktu_server` adalah datetime ISO
    penuh ("YYYY-MM-DDTHH:MM:SS") -- perbandingan string `< sebelum_tanggal`
    (tanggal murni) tetap benar karena "YYYY-MM-DD" < "YYYY-MM-DDT..." pada
    tanggal yang sama (baris PERSIS di tanggal cutoff tidak ikut terhapus).
    Mengembalikan jumlah baris yang terhapus."""
    with get_conn() as conn:
        return conn.execute(
            "DELETE FROM attendance_audit_logs WHERE tenant_id = ? AND waktu_server < ?",
            (tenant_id, sebelum_tanggal),
        ).rowcount


def _bekukan_sebelum_hapus_riwayat(tenant_id: int, barber_id: int = None, sebelum_tanggal: str = None) -> None:
    """PERMINTAAN OWNER: dipanggil hapus_riwayat_absensi() SEBELUM baris
    attendance_logs benar-benar dihapus -- membekukan (simpan permanen,
    lihat database.py::simpan_uang_harian_beku()/simpan_keterlambatan_beku())
    Uang Harian per tanggal DAN ringkasan Keterlambatan/Pulang Cepat per
    bulan yang masih bergantung ke data yang akan hilang, supaya Rekap/
    Dashboard/Slip Gaji/Laporan PDF/WA Bot tetap menampilkan angka yang
    SAMA setelah riwayat mentahnya dihapus.

    PERBAIKAN BUG (regresi payroll historis -- sebelumnya Uang Harian
    HANYA dibekukan untuk tenant yang sudah opt-in Uang Harian Dinamis,
    dengan cakupan tanggal dibatasi ke baris attendance_logs saja): tenant
    sistem LAMA (Acuan Service/Target, mayoritas tenant) maupun saklar
    "Syarat Uang Harian" OFF (lihat database.py::uang_harian_syarat_aktif())
    SAMA-SAMA bisa bergantung ke transaksi_detail (dihapus
    database.hapus_riwayat_transaksi() tepat setelah fungsi ini, lihat
    hapus_riwayat_absensi() di bawah) DAN/ATAU attendance_logs -- jadi
    Uang Harian SEKARANG dibekukan untuk SEMUA tenant, dengan cakupan
    tanggal per barber = UNION tanggal attendance_logs DAN tanggal
    transaksi (bukan cuma attendance_logs). Keterlambatan/Pulang Cepat
    TETAP murni berbasis attendance_logs saja (fitur Absensi biasa, tidak
    pernah bergantung transaksi).

    FITUR Pembersihan Data Bulanan Otomatis: `sebelum_tanggal` opsional
    ("YYYY-MM-DD") -- diisi data_purge_db.py supaya HANYA baris lebih lama
    dari itu yang dibekukan+dihapus (riwayat bulan berjalan/mendatang tetap
    aman), kosong (None) = perilaku lama (seluruh riwayat barber/tenant)."""
    with get_conn() as conn:
        q = "SELECT DISTINCT barber_id, tanggal FROM attendance_logs WHERE tenant_id = ?"
        params = [tenant_id]
        if barber_id is not None:
            q += " AND barber_id = ?"
            params.append(barber_id)
        if sebelum_tanggal is not None:
            q += " AND tanggal < ?"
            params.append(sebelum_tanggal)
        attendance_rows = [dict(r) for r in conn.execute(q, params).fetchall()]

        q_trx = ("SELECT DISTINCT t.barber_id, t.tanggal FROM transaksi t "
                 "JOIN barbers b ON b.id = t.barber_id WHERE b.tenant_id = ?")
        params_trx = [tenant_id]
        if barber_id is not None:
            q_trx += " AND t.barber_id = ?"
            params_trx.append(barber_id)
        if sebelum_tanggal is not None:
            q_trx += " AND t.tanggal < ?"
            params_trx.append(sebelum_tanggal)
        transaksi_rows = [dict(r) for r in conn.execute(q_trx, params_trx).fetchall()]

    if not attendance_rows and not transaksi_rows:
        return

    tanggal_per_barber: dict[int, list[str]] = {}
    for r in attendance_rows:
        tanggal_per_barber.setdefault(r["barber_id"], []).append(r["tanggal"])

    uang_harian_tanggal_per_barber: dict[int, set] = {}
    for r in attendance_rows:
        uang_harian_tanggal_per_barber.setdefault(r["barber_id"], set()).add(r["tanggal"])
    for r in transaksi_rows:
        uang_harian_tanggal_per_barber.setdefault(r["barber_id"], set()).add(r["tanggal"])

    for b_id, daftar_tanggal_uh in uang_harian_tanggal_per_barber.items():
        barber = get_barber(b_id)
        if barber is None:
            continue
        for tanggal in daftar_tanggal_uh:
            nominal = database.hitung_uang_harian_per_hari(barber, tanggal)
            database.simpan_uang_harian_beku(tenant_id, b_id, tanggal, nominal)

    for b_id, daftar_tanggal in tanggal_per_barber.items():
        barber = get_barber(b_id)
        if barber is None:
            continue
        for tahun, bulan in {(int(t[:4]), int(t[5:7])) for t in daftar_tanggal}:
            ringkasan = hitung_ringkasan_bulan(b_id, tenant_id, tahun, bulan)
            database.simpan_keterlambatan_beku(
                tenant_id, b_id, tahun, bulan,
                ringkasan["batas_menit_terlambat"], ringkasan["menit_terlambat_terpakai"],
                ringkasan["batas_menit_pulang_awal"], ringkasan["menit_pulang_awal_terpakai"],
            )


def hapus_riwayat_absensi(tenant_id: int, barber_id: int = None, sebelum_tanggal: str = None) -> int:
    """Hapus PERMANEN (hard delete, sampai ke database) riwayat Check In/Out
    (attendance_logs) milik tenant ini. barber_id diisi -> HANYA riwayat
    barber itu yang terhapus; kosong -> SEMUA barber di tenant ini.
    `sebelum_tanggal` opsional ("YYYY-MM-DD", FITUR Pembersihan Data
    Bulanan Otomatis, lihat data_purge_db.py) -- diisi -> HANYA baris
    bertanggal lebih lama dari itu yang terhapus; kosong -> SEMUA riwayat
    (perilaku lama, sebelumnya dipakai tombol manual "Hapus Riwayat
    Absensi Karyawan" yang sudah dihapus SELURUHNYA dari aplikasi, fungsi
    ini sekarang HANYA dipanggil data_purge_db.py dengan sebelum_tanggal
    terisi). TIDAK menyentuh attendance_koreksi/attendance_audit_logs sama
    sekali -- masing-masing punya jalur hapusnya sendiri (lihat
    hapus_pengajuan_koreksi()/hapus_audit_log_sebelum()). Mengembalikan
    jumlah baris yang terhapus.

    PEMBEKUAN (PERMINTAAN OWNER): Uang Harian & Keterlambatan/Pulang Cepat
    yang masih bergantung ke baris yang AKAN dihapus ini dibekukan dulu
    (lihat _bekukan_sebelum_hapus_riwayat() di atas) SEBELUM DELETE di
    bawah benar-benar jalan -- supaya angka yang sudah pernah dihitung
    tidak berubah gara-gara riwayat mentahnya hilang."""
    _bekukan_sebelum_hapus_riwayat(tenant_id, barber_id, sebelum_tanggal)
    with get_conn() as conn:
        q = "DELETE FROM attendance_logs WHERE tenant_id = ?"
        params = [tenant_id]
        if barber_id is not None:
            q += " AND barber_id = ?"
            params.append(barber_id)
        if sebelum_tanggal is not None:
            q += " AND tanggal < ?"
            params.append(sebelum_tanggal)
        return conn.execute(q, params).rowcount


def get_audit_list(tenant_id: int, barber_id: int = None, tanggal_dari: str = None,
                    tanggal_sampai: str = None) -> list:
    q = "SELECT * FROM attendance_audit_logs WHERE tenant_id = ?"
    params = [tenant_id]
    if barber_id is not None:
        q += " AND barber_id = ?"; params.append(barber_id)
    if tanggal_dari is not None:
        q += " AND waktu_server >= ?"; params.append(tanggal_dari)
    if tanggal_sampai is not None:
        q += " AND waktu_server <= ?"; params.append(tanggal_sampai + "T23:59:59")
    q += " ORDER BY id DESC LIMIT 500"
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(q, params).fetchall()]
    for r in rows:
        barber = get_barber(r["barber_id"]) if r["barber_id"] else None
        r["nama_barber"] = barber["nama"] if barber else "(barber terhapus)"
    return rows


# ---------------------------------------------------------------------------
# Validasi (dipanggil dari routers/attendance.py, SEMUA logika di sini --
# "Semua validasi dilakukan di backend. Frontend hanya menampilkan hasil
# validasi.")
# ---------------------------------------------------------------------------

def _validasi_koordinat(latitude, longitude, accuracy):
    if latitude is None or longitude is None:
        raise ValueError("Data koordinat tidak lengkap. Pastikan GPS aktif dan izin lokasi diberikan.")
    try:
        latitude, longitude = float(latitude), float(longitude)
    except (TypeError, ValueError):
        raise ValueError("Data koordinat tidak valid.")
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        raise ValueError("Data koordinat tidak valid.")
    if accuracy is not None and accuracy > AKURASI_MAKSIMAL_METER:
        raise ValueError("Lokasi tidak valid. Nonaktifkan Fake GPS atau Mock Location.")
    return latitude, longitude


def validasi_checkin(tenant_id: int, barber_id: int, latitude, longitude, accuracy=None):
    """Return (settings, jarak_meter, status_ketepatan) kalau valid, raise
    ValueError (pesan siap ditampilkan ke user) kalau tidak.

    Non-Barber (jabatan kasir/ob/kru) TIDAK PERNAH terikat jendela waktu
    sama sekali -- radius GPS TETAP berlaku untuk semua jabatan. REVISI
    (PERMINTAAN Owner: "kru boleh checkin dan checkout di jam berapa saja"):
    Kru yang SUDAH diberi jam_kerja_mulai/jam_kerja_selesai (jadwal kerja
    per-individu, TERPISAH dari jam operasional toko/jadwal Barber,
    cabang `is_kru_berjadwal` di bawah) TIDAK LAGI dibatasi kapan boleh
    Check In -- jadwal pribadinya HANYA dipakai untuk klasifikasi
    status_ketepatan (tepat_waktu/terlambat), yang lalu menghasilkan
    keterangan "Terlambat X menit"/"Pulang lebih awal X menit" di Riwayat
    Absensi (lihat _menit_terlambat_baris()/_menit_pulang_awal_baris()) --
    BUKAN untuk memblokir absensi. Limit/kuota bulanan keterlambatan &
    pulang lebih awal (lihat hitung_ringkasan_bulan()) juga TIDAK berlaku
    untuk Kru sama sekali (keputusan Owner terpisah)."""
    barber = get_barber(barber_id)
    if barber is None or (tenant_id is not None and barber["tenant_id"] != tenant_id):
        raise ValueError("Barber tidak ditemukan.")
    jabatan = barber.get("jabatan") or "barber"
    is_barber = jabatan == "barber"
    is_kru_berjadwal = jabatan == "kru" and barber.get("jam_kerja_mulai") and barber.get("jam_kerja_selesai")
    settings = get_settings(tenant_id)
    if settings.get("lokasi_latitude") is None or settings.get("lokasi_longitude") is None:
        raise ValueError("Lokasi Toko belum diatur Owner. Hubungi Owner untuk mengatur Pengaturan Absensi.")
    latitude, longitude = _validasi_koordinat(latitude, longitude, accuracy)

    existing = get_log_hari_ini(barber_id, tenant_id)
    if existing is not None and existing.get("check_in_at"):
        raise ValueError("Anda sudah Check In hari ini.")

    sekarang = _sekarang_wib()
    tanggal = sekarang.strftime("%Y-%m-%d")
    jam_masuk_pribadi_dt = None
    if is_barber:
        jam_masuk_dt = _gabung_jam(tanggal, settings["jam_masuk"])
        # FITUR Toleransi Absen Lebih Awal (feedback Owner): jam_masuk_dt TETAP
        # acuan tunggal utk status_ketepatan (tepat_waktu/terlambat) di bawah --
        # HANYA batas AWAL yang boleh Check In yang digeser mundur, supaya
        # Barber bisa bersiap-siap sebelum toko buka tanpa mengubah definisi
        # "tepat waktu" itu sendiri. toleransi_absen_awal_menit bisa None utk
        # baris lama sebelum ALTER TABLE (fallback 0 = perilaku lama).
        batas_awal_dt = jam_masuk_dt - timedelta(minutes=settings.get("toleransi_absen_awal_menit") or 0)
        if sekarang < batas_awal_dt:
            raise ValueError(f"Belum waktunya Check In (toko buka jam {settings['jam_masuk']}, "
                              f"Check In bisa dimulai jam {batas_awal_dt.strftime('%H:%M')}).")
        jam_pulang_dt = _gabung_jam(tanggal, settings["jam_pulang"])
        if sekarang >= jam_pulang_dt:
            raise ValueError("Sudah melewati jam pulang. Tidak bisa Check In lagi hari ini.")
    elif is_kru_berjadwal:
        # PERMINTAAN Owner (REVISI): Kru boleh Check In jam berapa saja --
        # TIDAK ADA LAGI jendela waktu yang memblokir (sebelumnya ditolak
        # kalau >1 jam sebelum jam_kerja_mulai / sudah lewat jam_kerja_
        # selesai). jam_kerja_mulai HANYA dipakai untuk klasifikasi
        # status_ketepatan di bawah, yang lalu dipakai _menit_terlambat_
        # baris() menyusun keterangan "Terlambat X menit" di Riwayat
        # Absensi (mengikuti jam kerja PRIBADI Kru ini, bukan jam toko) --
        # BUKAN untuk membatasi kapan boleh Check In.
        jam_masuk_pribadi_dt = _gabung_jam(tanggal, barber["jam_kerja_mulai"])

    jarak = haversine_meter(latitude, longitude, settings["lokasi_latitude"], settings["lokasi_longitude"])
    if jarak > settings["radius_meter"]:
        raise ValueError(f"Anda berada di luar radius absensi ({round(jarak)} meter dari toko, "
                          f"maksimal {settings['radius_meter']} meter).")

    if is_barber:
        batas_toleransi_dt = _gabung_jam(tanggal, settings["jam_masuk"]) + timedelta(minutes=settings["toleransi_menit"])
        status_ketepatan = "terlambat" if sekarang > batas_toleransi_dt else "tepat_waktu"
    elif is_kru_berjadwal:
        status_ketepatan = "terlambat" if sekarang > jam_masuk_pribadi_dt else "tepat_waktu"
    else:
        # Non-Barber tanpa jadwal: tanpa jam operasional -> tanpa klasifikasi
        # tepat waktu/terlambat (lihat _menit_terlambat_baris(), yang hanya
        # menganggap "terlambat" sebagai keterlambatan).
        status_ketepatan = None
    return settings, jarak, status_ketepatan


def validasi_checkout(tenant_id: int, barber_id: int, latitude, longitude, accuracy=None):
    barber = get_barber(barber_id)
    if barber is None or (tenant_id is not None and barber["tenant_id"] != tenant_id):
        raise ValueError("Barber tidak ditemukan.")
    settings = get_settings(tenant_id)
    latitude, longitude = _validasi_koordinat(latitude, longitude, accuracy)

    existing = get_log_hari_ini(barber_id, tenant_id)
    if existing is None or not existing.get("check_in_at"):
        raise ValueError("Anda belum Check In hari ini.")
    if existing.get("check_out_at"):
        raise ValueError("Anda sudah Check Out hari ini.")

    # REVISI (feedback Owner): SEBELUMNYA Check Out sebelum jam_pulang
    # ditolak KERAS di sini -- sekarang SENGAJA diizinkan (pulang lebih
    # awal tetap tercatat, cuma memotong limit "pulang lebih awal" bulanan
    # dan diberi keterangan, TIDAK PERNAH memblokir Check Out). Lihat
    # _menit_pulang_awal_baris()/hitung_ringkasan_bulan().

    jarak = None
    if settings.get("lokasi_latitude") is not None and settings.get("lokasi_longitude") is not None:
        jarak = haversine_meter(latitude, longitude, settings["lokasi_latitude"], settings["lokasi_longitude"])
        if jarak > settings["radius_meter"]:
            raise ValueError(f"Anda berada di luar radius absensi ({round(jarak)} meter dari toko, "
                              f"maksimal {settings['radius_meter']} meter).")
    return settings, existing, jarak


def check_in(tenant_id: int, barber_id: int, latitude, longitude, accuracy=None, speed=None,
             heading=None, browser: str = None, device: str = None, ip_address: str = None) -> dict:
    settings, jarak, status_ketepatan = validasi_checkin(tenant_id, barber_id, latitude, longitude, accuracy)
    sekarang = _sekarang_wib()
    now_iso = sekarang.isoformat(timespec="seconds")
    with get_conn() as conn:
        # REVISI (audit race condition): dulu ON CONFLICT DO UPDATE -- dua
        # check-in nyaris bersamaan (tap ganda, atau device kedua) bisa
        # SAMA-SAMA lolos validasi_checkin() (yang membaca "existing" di
        # transaksi terpisah sebelum INSERT ini), dan yang datang belakangan
        # diam-diam MENIMPA data lokasi/akurasi/browser/audit milik check-in
        # pertama -- merusak tujuan modul ini sendiri sebagai jejak audit
        # anti-fake-GPS. Sekarang DO NOTHING: constraint UNIQUE(barber_id,
        # tanggal) di level DB yang jadi penentu akhir, bukan validasi
        # Python yang bisa balapan -- request kedua yang kalah dideteksi
        # lewat rowcount == 0 dan ditolak, BUKAN menimpa.
        cur = conn.execute(
            """INSERT INTO attendance_logs
                   (barber_id, tanggal, check_in_at, check_in_latitude, check_in_longitude, check_in_accuracy,
                    check_in_speed, check_in_heading, check_in_jarak_meter, check_in_status, check_in_browser,
                    check_in_device, check_in_ip, created_at, tenant_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(barber_id, tanggal) DO NOTHING""",
            (barber_id, sekarang.strftime("%Y-%m-%d"), now_iso, latitude, longitude, accuracy, speed, heading,
             jarak, status_ketepatan, browser, device, ip_address, now_iso, tenant_id),
        )
        gagal_race = cur.rowcount == 0
    # catat_audit() dipanggil SETELAH blok `with` di atas selesai (commit +
    # koneksi ditutup) -- catat_audit() membuka koneksi get_conn() SENDIRI,
    # dan memanggilnya SELAGI transaksi INSERT di atas masih terbuka akan
    # membuat dua koneksi penulis SQLite saling menunggu (deadlock), karena
    # SQLite hanya mengizinkan satu penulis aktif dalam satu waktu.
    if gagal_race:
        catat_audit(barber_id, "check_in", False, alasan_gagal="Race: sudah Check In (konflik DB)",
                    latitude=latitude, longitude=longitude, accuracy=accuracy,
                    browser=browser, device=device, ip_address=ip_address, tenant_id=tenant_id)
        raise ValueError("Anda sudah Check In hari ini.")
    # PERMINTAAN OWNER (lihat kuota_libur_db.py::pastikan_libur_mingguan_tercatat()):
    # kalau hari jadwal mingguan (Barber Holiday) ini SUDAH TERLANJUR
    # tercatat otomatis sebagai Libur (mis. Owner sempat buka Rekap/
    # Dashboard SEBELUM barber ini Check In), Check In yang BARU SAJA
    # berhasil ini membatalkannya -- shift tukar dadakan TIDAK boleh tetap
    # dianggap Libur.
    # PERLUASAN (PERMINTAAN Owner, kasus sama ditemukan utk sumber=
    # 'kelebihan_kuota'): awalnya HANYA 'libur_mingguan' yang dihapus di
    # sini, baris Libur manual/kelebihan_kuota sengaja dibiarkan (dianggap
    # catatan "kuota sudah lewat" yang tetap relevan). Skenario yang SAMA
    # PERSIS ternyata terjadi untuk kelebihan_kuota (barber Check In di
    # hari yang kebetulan tercatat kelebihan_kuota), jadi sekarang
    # disamakan: KEDUA sumber dihapus di sini. Import lokal: kuota_libur_db
    # mengimpor attendance_db (hindari siklik).
    import kuota_libur_db
    with get_conn() as conn:
        conn.execute(
            "DELETE FROM absensi_libur WHERE barber_id = ? AND tanggal = ? AND sumber IN (?, ?)",
            (barber_id, sekarang.strftime("%Y-%m-%d"), kuota_libur_db.SUMBER_LIBUR_MINGGUAN,
             kuota_libur_db.SUMBER_KELEBIHAN_KUOTA),
        )
    catat_audit(barber_id, "check_in", True, latitude=latitude, longitude=longitude, accuracy=accuracy,
                browser=browser, device=device, ip_address=ip_address, tenant_id=tenant_id)
    return _lengkapi(get_log_hari_ini(barber_id, tenant_id), settings)


def check_out(tenant_id: int, barber_id: int, latitude, longitude, accuracy=None, speed=None,
              heading=None, browser: str = None, device: str = None, ip_address: str = None) -> dict:
    settings, existing, jarak = validasi_checkout(tenant_id, barber_id, latitude, longitude, accuracy)
    sekarang = _sekarang_wib()
    now_iso = sekarang.isoformat(timespec="seconds")
    check_in_at = datetime.fromisoformat(existing["check_in_at"])
    durasi_menit = int((sekarang - check_in_at).total_seconds() // 60)
    with get_conn() as conn:
        # REVISI (audit race condition -- simetris dengan fix check_in()
        # sebelumnya): dulu UPDATE tanpa guard apa pun, sedangkan
        # validasi_checkout() membaca `existing.get("check_out_at")` di
        # transaksi TERPISAH sebelum UPDATE ini -- dua Check Out nyaris
        # bersamaan (tap ganda, atau device kedua di Absen Mandiri) bisa
        # SAMA-SAMA lolos validasi, dan yang datang belakangan diam-diam
        # MENIMPA data lokasi/akurasi/durasi_kerja milik Check Out pertama.
        # Sekarang `AND check_out_at IS NULL` di WHERE jadi penentu akhir
        # (DB-level, bukan Python yang bisa balapan) -- request kedua yang
        # kalah dideteksi lewat rowcount == 0 dan ditolak, BUKAN menimpa.
        cur = conn.execute(
            """UPDATE attendance_logs SET check_out_at = ?, check_out_latitude = ?, check_out_longitude = ?,
                   check_out_accuracy = ?, check_out_speed = ?, check_out_heading = ?, check_out_jarak_meter = ?,
                   check_out_browser = ?, check_out_device = ?, check_out_ip = ?, durasi_kerja_menit = ?,
                   updated_at = ? WHERE id = ? AND check_out_at IS NULL""",
            (now_iso, latitude, longitude, accuracy, speed, heading, jarak, browser, device, ip_address,
             durasi_menit, now_iso, existing["id"]),
        )
        gagal_race = cur.rowcount == 0
    if gagal_race:
        catat_audit(barber_id, "check_out", False, alasan_gagal="Race: sudah Check Out (konflik DB)",
                    latitude=latitude, longitude=longitude, accuracy=accuracy,
                    browser=browser, device=device, ip_address=ip_address, tenant_id=tenant_id)
        raise ValueError("Anda sudah Check Out hari ini.")
    catat_audit(barber_id, "check_out", True, latitude=latitude, longitude=longitude, accuracy=accuracy,
                browser=browser, device=device, ip_address=ip_address, tenant_id=tenant_id)
    return get_log(existing["id"])


# ---------------------------------------------------------------------------
# Koreksi Absensi (barber lupa Check In/Check Out, mengajukan koreksi ke
# Owner/Admin) -- pola akses SAMA PERSIS izin_cuti_db.py: self-service
# (barber ajukan/hapus MILIKNYA sendiri selama masih 'pending'), approve/
# reject eksklusif Owner/Admin.
# ---------------------------------------------------------------------------

def _lengkapi_koreksi(row: dict) -> dict:
    barber = get_barber(row["barber_id"])
    row["nama_barber"] = barber["nama"] if barber else "(barber terhapus)"
    return row


def get_koreksi(koreksi_id: int) -> dict | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM attendance_koreksi WHERE id = ?", (koreksi_id,)).fetchone()
        return _lengkapi_koreksi(dict(row)) if row else None


def get_koreksi_list(tenant_id: int, barber_id: int = None, status: str = None) -> list:
    q = "SELECT * FROM attendance_koreksi WHERE tenant_id = ?"
    params = [tenant_id]
    if barber_id is not None:
        q += " AND barber_id = ?"; params.append(barber_id)
    if status is not None:
        q += " AND status = ?"; params.append(status)
    q += " ORDER BY created_at DESC, id DESC"
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(q, params).fetchall()]
    return [_lengkapi_koreksi(r) for r in rows]


def get_jumlah_koreksi_pending(tenant_id: int) -> int:
    """Dipakai badge notifikasi (Owner/Admin di menu Absensi), pola sama
    seperti izin_cuti_db.get_jumlah_pending()."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS jumlah FROM attendance_koreksi WHERE tenant_id = ? AND status = 'pending'",
            (tenant_id,),
        ).fetchone()
    return int(row["jumlah"] or 0)


def buat_pengajuan_koreksi(barber_id: int, tanggal: str, jenis: str, waktu_diajukan: str, alasan: str,
                            diajukan_oleh: str = "", tenant_id: int = None) -> dict:
    barber = get_barber(barber_id)
    if barber is None or (tenant_id is not None and barber["tenant_id"] != tenant_id):
        raise ValueError("Barber tidak ditemukan.")
    if jenis not in JENIS_KOREKSI_VALID:
        raise ValueError(f"Jenis tidak dikenal: {jenis}")
    try:
        datetime.strptime(tanggal, "%Y-%m-%d")
    except (ValueError, TypeError):
        raise ValueError("Format Tanggal tidak valid (harus YYYY-MM-DD).")
    try:
        jam, menit = (int(x) for x in waktu_diajukan.split(":"))
        if not (0 <= jam <= 23 and 0 <= menit <= 59):
            raise ValueError
    except (ValueError, AttributeError, TypeError):
        raise ValueError("Format jam yang diajukan tidak valid (harus HH:MM).")
    alasan = (alasan or "").strip()
    if not alasan:
        raise ValueError("Alasan wajib diisi.")
    with get_conn() as conn:
        sudah_ada = conn.execute(
            """SELECT id FROM attendance_koreksi WHERE barber_id = ? AND tanggal = ? AND jenis = ?
                   AND status = 'pending'""",
            (barber_id, tanggal, jenis),
        ).fetchone()
    if sudah_ada:
        raise ValueError("Sudah ada pengajuan koreksi untuk tanggal & jenis yang sama, "
                          "masih menunggu keputusan Admin/Owner.")
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        cur = conn.execute(
            """INSERT INTO attendance_koreksi (barber_id, tanggal, jenis, waktu_diajukan, alasan, status,
                                                 diajukan_oleh, created_at, tenant_id)
               VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)""",
            (barber_id, tanggal, jenis, waktu_diajukan, alasan, diajukan_oleh, now, tenant_id),
        )
        koreksi_id = cur.lastrowid
    return get_koreksi(koreksi_id)


def hapus_pengajuan_koreksi(koreksi_id: int):
    existing = get_koreksi(koreksi_id)
    if existing is None:
        raise ValueError("Pengajuan koreksi tidak ditemukan.")
    if existing["status"] != "pending":
        raise ValueError("Pengajuan yang sudah diproses (Disetujui/Ditolak) tidak bisa dihapus lagi.")
    with get_conn() as conn:
        conn.execute("DELETE FROM attendance_koreksi WHERE id = ?", (koreksi_id,))


def _terapkan_koreksi_ke_log(koreksi: dict):
    """Dipanggil HANYA saat koreksi disetujui -- terapkan jam yang diajukan
    ke attendance_logs (buat baris baru kalau belum ada SAMA SEKALI hari
    itu, mis. barber lupa Check In total sehingga tidak pernah tercatat).
    Kolom *_browser diisi penanda "(Dikoreksi Admin/Owner)" supaya Owner
    langsung tahu baris ini bukan hasil Check In/Out GPS asli saat melihat
    detail."""
    barber_id, tanggal, tenant_id = koreksi["barber_id"], koreksi["tanggal"], koreksi["tenant_id"]
    waktu_iso = _gabung_jam(tanggal, koreksi["waktu_diajukan"]).isoformat(timespec="seconds")
    now = datetime.now().isoformat(timespec="seconds")
    PENANDA = "(Dikoreksi Admin/Owner)"
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM attendance_logs WHERE barber_id = ? AND tanggal = ?", (barber_id, tanggal)
        ).fetchone()
        row = dict(row) if row else None

        if koreksi["jenis"] == "check_in":
            settings = get_settings(tenant_id)
            batas_toleransi_dt = _gabung_jam(tanggal, settings["jam_masuk"]) + timedelta(minutes=settings["toleransi_menit"])
            status_ketepatan = "terlambat" if _gabung_jam(tanggal, koreksi["waktu_diajukan"]) > batas_toleransi_dt else "tepat_waktu"
            if row is None:
                conn.execute(
                    """INSERT INTO attendance_logs (barber_id, tanggal, check_in_at, check_in_status,
                           check_in_browser, created_at, tenant_id)
                       VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    (barber_id, tanggal, waktu_iso, status_ketepatan, PENANDA, now, tenant_id),
                )
            else:
                conn.execute(
                    """UPDATE attendance_logs SET check_in_at = ?, check_in_status = ?, check_in_browser = ?,
                           updated_at = ? WHERE id = ?""",
                    (waktu_iso, status_ketepatan, PENANDA, now, row["id"]),
                )
            # BUGFIX (PERMINTAAN Owner, ditemukan dari Rekap: hari yang
            # jelas-jelas ada transaksi/Uang Harian tetap tertulis "Libur"):
            # check_in() biasa SUDAH membatalkan jadwal Libur Mingguan yang
            # terlanjur tercatat otomatis (lihat catatan panjang di sana) --
            # koreksi Check In yang disetujui (jalur ini, dipakai barber yang
            # lupa Check In lalu mengajukan koreksi) TIDAK PERNAH melakukan
            # hal yang sama, jadi baris absensi_libur sumber='libur_mingguan'
            # nyangkut selamanya walau barber TERBUKTI masuk hari itu (dari
            # koreksi yang disetujui Admin/Owner, bukan cuma klaim sepihak).
            # PERLUASAN (PERMINTAAN Owner, kasus sama ditemukan utk
            # sumber='kelebihan_kuota'): awalnya HANYA 'libur_mingguan' yang
            # dihapus di sini (sama seperti guard check_in()) -- 'kelebihan_
            # kuota' sengaja dibiarkan manual karena dianggap catatan "kuota
            # sudah lewat" yang relevan buat Admin. Ternyata skenario yang
            # SAMA PERSIS terjadi: barber lupa Check In, bulan itu kuota
            # Libur-nya kebetulan sudah habis, tanggal itu tercatat
            # 'kelebihan_kuota', lalu koreksi disetujui TAPI baris itu tetap
            # nyangkut "Libur" di Rekap walau TERBUKTI masuk hari itu --
            # sekarang disamakan: KEDUA sumber dihapus di sini.
            import kuota_libur_db
            conn.execute(
                "DELETE FROM absensi_libur WHERE barber_id = ? AND tanggal = ? AND sumber IN (?, ?)",
                (barber_id, tanggal, kuota_libur_db.SUMBER_LIBUR_MINGGUAN, kuota_libur_db.SUMBER_KELEBIHAN_KUOTA),
            )
        else:
            if row is None:
                conn.execute(
                    """INSERT INTO attendance_logs (barber_id, tanggal, check_out_at, check_out_browser,
                           created_at, tenant_id)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (barber_id, tanggal, waktu_iso, PENANDA, now, tenant_id),
                )
            else:
                conn.execute(
                    """UPDATE attendance_logs SET check_out_at = ?, check_out_browser = ?, updated_at = ?
                           WHERE id = ?""",
                    (waktu_iso, PENANDA, now, row["id"]),
                )

        # Recompute durasi_kerja_menit kalau SEKARANG check_in_at & check_out_at
        # keduanya sudah terisi (baik dari sebelumnya maupun baru dikoreksi).
        row_terbaru = conn.execute(
            "SELECT * FROM attendance_logs WHERE barber_id = ? AND tanggal = ?", (barber_id, tanggal)
        ).fetchone()
        row_terbaru = dict(row_terbaru) if row_terbaru else None
        if row_terbaru and row_terbaru.get("check_in_at") and row_terbaru.get("check_out_at"):
            check_in_dt = datetime.fromisoformat(row_terbaru["check_in_at"])
            check_out_dt = datetime.fromisoformat(row_terbaru["check_out_at"])
            durasi_menit = max(0, int((check_out_dt - check_in_dt).total_seconds() // 60))
            conn.execute("UPDATE attendance_logs SET durasi_kerja_menit = ? WHERE id = ?",
                         (durasi_menit, row_terbaru["id"]))


def set_status_koreksi(koreksi_id: int, status: str, catatan_approval: str = "",
                        disetujui_oleh: str = "") -> dict:
    if status not in {"disetujui", "ditolak"}:
        raise ValueError(f"Status tidak dikenal: {status}")
    existing = get_koreksi(koreksi_id)
    if existing is None:
        raise ValueError("Pengajuan koreksi tidak ditemukan.")
    if existing["status"] != "pending":
        raise ValueError("Pengajuan ini sudah diproses sebelumnya.")
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            """UPDATE attendance_koreksi SET status = ?, catatan_approval = ?, disetujui_oleh = ?,
                   tanggal_approval = ?, updated_at = ? WHERE id = ?""",
            (status, (catatan_approval or "").strip(), disetujui_oleh, now[:10], now, koreksi_id),
        )
    if status == "disetujui":
        _terapkan_koreksi_ke_log(existing)
    return get_koreksi(koreksi_id)


def hapus_riwayat_koreksi(koreksi_id: int) -> None:
    """PERMINTAAN OWNER: hapus PERMANEN satu baris riwayat koreksi yang
    SUDAH diputuskan (Disetujui/Ditolak) -- KEBALIKAN dari
    hapus_pengajuan_koreksi() di atas (barber batalkan pengajuan sendiri
    yang MASIH 'pending') -- endpoint ini KHUSUS Owner/Admin
    (izin_absensi_koreksi), dipakai untuk membersihkan riwayat yang
    menumpuk. Pengajuan yang MASIH 'pending' TIDAK boleh dihapus lewat
    sini (harus diputuskan Setujui/Tolak dulu, atau dibatalkan barber
    sendiri lewat hapus_pengajuan_koreksi()). TIDAK menyentuh
    attendance_logs yang sudah ditulis koreksi ini (lihat
    _terapkan_koreksi_ke_log()) -- cuma riwayat PENGAJUANnya yang hilang,
    data Absensi hasil koreksi TETAP ada."""
    existing = get_koreksi(koreksi_id)
    if existing is None:
        raise ValueError("Pengajuan koreksi tidak ditemukan.")
    if existing["status"] == "pending":
        raise ValueError("Pengajuan yang masih Pending tidak bisa dihapus dari sini -- "
                          "putuskan (Setujui/Tolak) dulu.")
    with get_conn() as conn:
        conn.execute("DELETE FROM attendance_koreksi WHERE id = ?", (koreksi_id,))


def hapus_koreksi_terputuskan_sebelum(tenant_id: int, sebelum_tanggal: str) -> int:
    """FITUR Pembersihan Data Bulanan Otomatis: hapus PERMANEN riwayat
    koreksi yang SUDAH diputuskan (Disetujui/Ditolak) milik tenant ini,
    bertanggal lebih lama dari `sebelum_tanggal` ("YYYY-MM-DD") -- pengajuan
    yang masih 'pending' TIDAK PERNAH ikut terhapus apa pun tanggalnya
    (masih butuh keputusan Owner/Admin). GANTI dari
    hapus_semua_riwayat_koreksi() lama (hapus SEMUA yang sudah diputuskan
    tanpa batas tanggal, dipakai tombol manual "Hapus Semua Riwayat" di
    tab Pengajuan Koreksi yang sudah dihapus SELURUHNYA dari aplikasi,
    lihat data_purge_db.py). Mengembalikan jumlah baris yang terhapus."""
    with get_conn() as conn:
        return conn.execute(
            "DELETE FROM attendance_koreksi WHERE tenant_id = ? AND status != 'pending' AND tanggal < ?",
            (tenant_id, sebelum_tanggal),
        ).rowcount
