"""
booking_db.py — Modul BOOKING: tabel & logika inti
=====================================================
Pola yang sama seperti auth_db.py (Tahap 1): file terpisah dengan
init_xxx_db() sendiri, TIDAK menambah apa pun ke database.py (yang tetap
salinan verbatim logika bisnis aplikasi Desktop). Booking adalah modul
BARU yang tidak ada di aplikasi Desktop, jadi wajar hidup di modulnya
sendiri, terpisah dari transaksi/komisi/dst.

Tabel yang dipakai:
- `bookings` / `booking_items` (baru di sini, lihat init_booking_db()).
- `closed_slot` (baru di sini) — jam yang ditutup manual oleh Owner/Admin.
- `absensi_libur` (SUDAH ADA di database.py, dipakai APA ADANYA lewat
  db.get_conn() -- SENGAJA TIDAK membuat tabel "barber holiday" baru.
  absensi_libur sudah persis merepresentasikan "barber ini libur pada
  tanggal ini", dipakai juga oleh hitung_bonus_customer() untuk kehadiran.
  Kalau Booking punya tabel holiday sendiri yang terpisah, akan ada dua
  sumber kebenaran yang bisa saling tidak sinkron -- mis. Owner menutup
  booking barber tapi lupa tandai di sistem lain, jadi bonus kehadirannya
  tetap dihitung seperti masuk kerja. Menu "Barber Holiday" di Booking
  memakai fungsi db.tandai_libur/batalkan_libur/get_libur_list yang
  SUDAH ADA, lewat endpoint /api/input-data/libur yang SUDAH ADA juga.

Prioritas pengecekan ketersediaan slot (SESUAI SPEK, urutan ini harus
selalu dipakai dan tidak boleh dibalik):
  1. Barber Holiday (absensi_libur)
  2. Closed Slot (closed_slot)
  3. Sudah dibooking (bookings + booking_items, status_booking='aktif')
  4. Available
"""

import io
import json
import logging
import re
import secrets
import threading
from collections import defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from PIL import Image, ImageOps

import booking_gateway_db
import database as db
import file_asset_db
import live_chat_db
import pengaturan_identitas
import push_service
import r2_storage
import rekap_gabungan_db
import snap_payment_db
import whatsapp_service
import whatsapp_templates
from database import get_conn

# Migrasi Faspay SNAP Advance: jembatan status SNAP_payment_transactions
# (CREATED/PENDING/PAID/FAILED/EXPIRED/CANCELLED, Inggris besar) ->
# kosakata booking_gateway_db yang SUDAH ditampilkan Daftar/Detail Booking
# (menunggu_pembayaran/diproses/berhasil/gagal/kedaluwarsa/dibatalkan) --
# pola SAMA seperti snap_webhook.py::_STATUS_KE_VOCAB_BILLING, supaya
# frontend yang SUDAH ADA (booking.js/riwayat_transaksi.js) tidak perlu
# mengenal dua kosakata status sekaligus.
_SNAP_STATUS_KE_VOCAB_GATEWAY = {
    "CREATED": "menunggu_pembayaran", "PENDING": "diproses", "PAID": "berhasil",
    "FAILED": "gagal", "EXPIRED": "kedaluwarsa", "CANCELLED": "dibatalkan",
}

# BUGFIX (audit, race condition): _validasi_slot_tersedia() (SELECT overlap)
# dan INSERT booking baru di buat_booking() dua langkah terpisah (check-
# then-act) -- dua customer submit form booking publik untuk barber/slot
# yang sama nyaris bersamaan bisa SAMA-SAMA lolos validasi sebelum salah
# satu INSERT commit, menghasilkan dua booking aktif yang tumpang tindih.
# Lock per (barber_id, tanggal) menyerialkan validasi+insert untuk
# kombinasi itu -- cukup untuk topologi deployment aplikasi ini (satu
# proses uvicorn tanpa --workers, lihat render.yaml).
_kunci_per_slot_booking: dict[tuple, threading.Lock] = defaultdict(threading.Lock)


def _kunci_slot_booking(barber_id: int, tanggal: str) -> threading.Lock:
    return _kunci_per_slot_booking[(barber_id, tanggal)]

# BUGFIX (laporan Owner, fitur cache Booking List lintas-navigasi): kunci
# SERUPA di atas, tapi per booking_id -- batalkan_booking()/
# verifikasi_pembayaran()/reschedule_booking() di bawah masing-masing
# HANYA punya CAS atomik pada KOLOM miliknya sendiri (status_booking vs
# status_pembayaran vs kolom reschedule), TIDAK ADA yang mencegah DUA
# AKSI BEDA (mis. reschedule vs batalkan) pada booking yang SAMA saling
# menyelip dari dua device nyaris bersamaan -- reschedule_booking()
# khususnya menulis beberapa statement TANPA guard CAS sama sekali
# (lihat docstring-nya). Lock ini membungkus seluruh baca-cek-tulis tiap
# fungsi supaya ketiganya tidak pernah interleave untuk booking_id yang
# sama (sama-sama berlaku karena satu proses uvicorn tanpa --workers,
# lihat catatan di atas).
_kunci_per_booking: dict[int, threading.Lock] = defaultdict(threading.Lock)


def _kunci_booking(booking_id: int) -> threading.Lock:
    return _kunci_per_booking[booking_id]

# PENYEMPURNAAN: "hari ini"/"jam sekarang" untuk keperluan slot booking HARUS
# selalu dihitung memakai zona waktu Asia/Jakarta (WIB) -- BUKAN zona waktu
# jam sistem server (yang di Render defaultnya UTC), dan BUKAN jam perangkat
# customer. Sebelumnya kode ini memakai date.today()/datetime.now() polos,
# yang diam-diam mengikuti zona waktu server -- karena Render biasanya UTC
# (7 jam di belakang WIB), ini bisa salah tanggal (dekat tengah malam WIB)
# maupun salah menentukan jam yang "sudah lewat".
WIB = ZoneInfo("Asia/Jakarta")

logger = logging.getLogger("mugen.booking")


def _sekarang_wib() -> datetime:
    return datetime.now(WIB)


def _hari_ini_wib() -> date:
    return _sekarang_wib().date()


def _inisial_tenant(nama: str) -> str:
    """2 huruf inisial nama tenant untuk nomor transaksi booking (format
    baru) -- huruf pertama dari DUA kata pertama nama tenant ("Mugen Hair
    Co Barber Shop" -> "MH", "King Barber Shop" -> "KB"), TIDAK PERNAH dari
    nama service (lihat _buat_nomor_transaksi_booking())."""
    kata = [k for k in (nama or "").split() if k]
    if len(kata) >= 2:
        return (kata[0][0] + kata[1][0]).upper()
    if kata:
        return kata[0][:2].upper().ljust(2, "X")
    return "XX"


def _buat_nomor_transaksi_booking(sekarang_wib: datetime, tanggal_booking: str, jam_mulai: str, nama_tenant: str) -> str:
    """Format BARU nomor transaksi booking (permintaan Owner, MENGGANTIKAN
    rumus lama berbasis inisial nama service -- lihat ui.js::
    buatNomorTransaksi(), yang sekarang HANYA jadi fallback tampilan untuk
    booking LAMA yang kolom `bookings.nomor_transaksi`-nya NULL):

    [JAM KONFIRMASI][MENIT KONFIRMASI][TANGGAL BOOKING][BULAN BOOKING]
    [JAM BOOKING][INISIAL TENANT]

    - Jam+menit konfirmasi: waktu AKTUAL saat baris booking ini dibuat
      (`sekarang_wib` -- SELALU _sekarang_wib(), lihat pemanggil), BUKAN
      jam appointment.
    - Tanggal+bulan: tanggal booking yang dipilih customer (bukan hari ini
      kalender).
    - Jam booking: HANYA jam (2 digit) dari jam_mulai appointment, menitnya
      SENGAJA dibuang (beda dari rumus lama yang menyertakan menit booking).
    - Inisial tenant: lihat _inisial_tenant().

    Contoh: konfirmasi 17:05, booking 07 Agustus jam 13:00, tenant "Mugen
    Hair Co Barber Shop" -> "1705071313MH"."""
    d = datetime.strptime(tanggal_booking, "%Y-%m-%d")
    jam_booking_saja = (jam_mulai or "00:00").split(":")[0].zfill(2)[:2]
    return (
        f"{sekarang_wib.hour:02d}{sekarang_wib.minute:02d}"
        f"{d.day:02d}{d.month:02d}"
        f"{jam_booking_saja}"
        f"{_inisial_tenant(nama_tenant)}"
    )


def _di_luar_jam_operasional(sekarang_wib: datetime, jam_buka: str, jam_tutup: str) -> bool:
    """Bandingkan jam SAAT INI (WIB, wajib _sekarang_wib() -- lihat catatan
    panjang soal Render server default UTC di atas) terhadap jam operasional
    tenant. Batas jam_tutup EKSKLUSIF (tepat di jam_tutup dianggap SUDAH
    tutup, konsisten dengan validasi slot booking di atas yang menolak slot
    berakhir SETELAH jam_tutup) -- jam_buka INKLUSIF (tepat di jam_buka
    dianggap SUDAH buka)."""
    menit_sekarang = sekarang_wib.hour * 60 + sekarang_wib.minute
    return not (_ke_menit(jam_buka) <= menit_sekarang < _ke_menit(jam_tutup))

BOOKING_SETTINGS_KEYS = [
    "booking_jam_buka", "booking_jam_tutup", "booking_interval_menit",
    "booking_maksimal_hari_kedepan",
]
PAYMENT_SETTINGS_KEYS = [
    "booking_metode_aktif", "booking_qris_merchant_nama",
]
# PERMINTAAN OWNER: metode "transfer" dihapus total (termasuk field info
# rekening bank_nama/bank_nomor_rekening/bank_nama_pemilik, lihat
# get_payment_settings()/update_payment_settings() di bawah). Metode baru
# "cash" (Bayar di Toko) ditambahkan -- REVISI: dulu TIDAK PERNAH butuh
# verifikasi Admin (langsung 'terverifikasi' begitu booking dibuat), SEKARANG
# tetap butuh (Kasir/Admin klik "Sudah Bayar"/"Verifikasi" begitu customer
# BENAR-BENAR bayar fisik di toko) -- lihat status_pembayaran_awal di
# buat_booking() untuk alasannya.
METODE_VALID = {"qris", "gateway", "cash"}
# PERMINTAAN OWNER: batas waktu TAMPILAN (bukan pembatalan sungguhan di
# sisi Faspay -- QR/VA TETAP berlaku penuh di sana, tidak ada endpoint
# cancel/void yang tersedia) untuk Payment Gateway (QRIS/VA) -- setelah
# ini, KITA sendiri berhenti menghormati transaksi itu: booking dibatalkan
# & slot dibebaskan, QR disembunyikan total dari layar. Lihat
# batalkan_booking_gateway_kedaluwarsa()/_gateway_detik_tersisa() di bawah.
GATEWAY_EXPIRE_MENIT = 15   # nilai bawaan; yang berlaku diatur Super Admin, lihat gateway_expire_menit()


def gateway_expire_menit() -> int:
    """Batas waktu bayar booking (menit) yang berlaku SAAT INI: diatur Super Admin
    (snap_advance_db.masa_berlaku_menit('booking')), jatuh ke GATEWAY_EXPIRE_MENIT
    kalau belum diatur. Nilai yang sama dikirim ke Payment Gateway sebagai masa
    berlaku QR/VA, jadi QR/VA mati di waktu yang sama dengan pembatalan otomatis."""
    try:
        import snap_advance_db
        return snap_advance_db.masa_berlaku_menit("booking")
    except Exception:
        return GATEWAY_EXPIRE_MENIT

# PENYEMPURNAAN FORM BOOKING: hari dalam seminggu (index Python-style,
# senin=0 .. minggu=6, sama seperti datetime.weekday()) yang toko buka.
# Default SEMUA hari aktif (7 hari) supaya migrasi tidak diam-diam menutup
# toko di hari yang sebelumnya bisa dibooking -- Owner yang mempersempit
# sendiri lewat Setting kalau memang ada hari libur rutin.
HARI_LIST = ["senin", "selasa", "rabu", "kamis", "jumat", "sabtu", "minggu"]
_DEFAULT_HARI_OPERASIONAL = json.dumps(HARI_LIST)
_DEFAULT_METODE_NAMA = json.dumps({})
_DEFAULT_METODE_INSTRUKSI = json.dumps({})


def init_booking_db():
    """CREATE TABLE IF NOT EXISTS — aman dipanggil berkali-kali, tidak pernah
    menimpa/menghapus data yang sudah ada."""
    with get_conn() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS bookings (
                id                  INTEGER PRIMARY KEY AUTOINCREMENT,
                barber_id           INTEGER NOT NULL,
                tanggal             TEXT NOT NULL,
                jam_mulai           TEXT NOT NULL,
                jam_selesai         TEXT NOT NULL,
                customer_nama       TEXT NOT NULL,
                customer_whatsapp   TEXT NOT NULL,
                total_harga         INTEGER NOT NULL,
                total_durasi_menit  INTEGER NOT NULL,
                metode_pembayaran   TEXT NOT NULL,
                status_pembayaran   TEXT NOT NULL DEFAULT 'menunggu_verifikasi',
                status_booking      TEXT NOT NULL DEFAULT 'aktif',
                catatan             TEXT,
                created_at          TEXT NOT NULL,
                verifikasi_booking_at    TEXT,
                verifikasi_booking_oleh  TEXT,
                pembayaran_diterima_at   TEXT,
                pembayaran_diterima_oleh TEXT,
                FOREIGN KEY (barber_id) REFERENCES barbers(id)
            )
        """)
        # BUGFIX PERFORMA index tenant_id+tanggal+barber_id -- SENGAJA TIDAK
        # dibuat di sini (beda dari idx_pos_transaksi_tenant_tanggal di
        # pos_db.py): kolom tenant_id bookings BELUM ADA di titik ini untuk
        # instalasi lama (ditambahkan belakangan lewat ALTER TABLE di
        # tenant_migrasi.py::migrasi_tenant(), yang berjalan SETELAH
        # init_booking_db() ini di main.py::on_startup() -- CREATE INDEX
        # akan error "no such column" kalau dipaksakan di sini). Index-nya
        # dibuat di tenant_migrasi.py SETELAH ALTER TABLE itu, lihat di sana.
        conn.execute("""
            CREATE TABLE IF NOT EXISTS booking_items (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                booking_id    INTEGER NOT NULL,
                service_id    INTEGER NOT NULL,
                nama_service  TEXT NOT NULL,
                harga         INTEGER NOT NULL,
                durasi_menit  INTEGER NOT NULL,
                FOREIGN KEY (booking_id) REFERENCES bookings(id),
                FOREIGN KEY (service_id) REFERENCES services(id)
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS closed_slot (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                barber_id   INTEGER NOT NULL,
                tanggal     TEXT NOT NULL,
                jam_mulai   TEXT NOT NULL,
                jam_selesai TEXT NOT NULL,
                keterangan  TEXT,
                created_at  TEXT NOT NULL,
                FOREIGN KEY (barber_id) REFERENCES barbers(id)
            )
        """)
        # PENYEMPURNAAN FORM BOOKING: hari libur TOKO (semua barber sekaligus,
        # mis. libur nasional/lebaran) -- BEDA dari closed_slot (per-barber,
        # per-jam) dan absensi_libur/Barber Holiday (per-barber, per-hari).
        conn.execute("""
            CREATE TABLE IF NOT EXISTS toko_libur (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                tanggal     TEXT NOT NULL UNIQUE,
                keterangan  TEXT,
                created_at  TEXT NOT NULL
            )
        """)


# ---------------------------------------------------------------------------
# Helper waktu (murni fungsi, tidak sentuh database)
# ---------------------------------------------------------------------------

def _ke_menit(jam_hhmm: str) -> int:
    h, m = jam_hhmm.split(":")
    return int(h) * 60 + int(m)


def _ke_hhmm(menit: int) -> str:
    h, m = divmod(menit, 60)
    return f"{h:02d}:{m:02d}"


def _tumpang_tindih(a_mulai, a_selesai, b_mulai, b_selesai) -> bool:
    return a_mulai < b_selesai and b_mulai < a_selesai


def _validasi_tanggal(tanggal: str):
    datetime.strptime(tanggal, "%Y-%m-%d")


def _validasi_jam(jam: str):
    if len(jam) != 5 or jam[2] != ":":
        raise ValueError("Format jam harus HH:MM.")
    h, m = int(jam[:2]), int(jam[3:])
    if not (0 <= h <= 23 and 0 <= m <= 59):
        raise ValueError("Jam tidak valid.")


_WHATSAPP_RE = re.compile(r"^\+?[0-9]{8,15}$")


def _whatsapp_valid(nomor: str) -> bool:
    """Validasi longgar (nomor Indonesia bisa diawali 08/+62/62) -- hanya
    memastikan formatnya masuk akal (digit + tanda + di depan, 8-15
    digit), bukan verifikasi nomor itu benar-benar aktif."""
    nomor = (nomor or "").strip().replace(" ", "").replace("-", "")
    return bool(_WHATSAPP_RE.match(nomor))


# ---------------------------------------------------------------------------
# SETTING BOOKING (jam operasional, interval, maks. hari ke depan)
# ---------------------------------------------------------------------------

def get_booking_settings(tenant_id: int = None, semua_settings: dict = None) -> dict:
    """FONDASI Multi-Tenant Phase 1: tenant BARU (dibuat lewat
    tenant_db.buat_tenant(), belum pernah membuka Setting > Booking Settings
    sama sekali) belum punya baris `settings` apa pun -- default di bawah
    (10:00-20:00, interval 60 menit, maks 30 hari ke depan) mencegah 500
    (dulu int(None) meledak) sampai Owner tenant itu mengaturnya sendiri,
    SAMA PERSIS dengan DEFAULT_BOOKING_SETTINGS di booking_migrasi.py/
    postgres_schema.py yang otomatis di-seed untuk instalasi satu-tenant.

    PERBAIKAN PERFORMA (permintaan Owner): sebelumnya SETIAP key di atas
    diambil lewat db.get_setting() TERPISAH -- masing-masing SATU round-trip
    DB sendiri. Untuk Neon (database jarak jauh, bukan lokal) ini menumpuk
    jadi detik-detik nyata di halaman booking publik (lihat juga
    get_payment_settings()/payment_gateway_db.get_config() di bawah, SAMA
    PERSIS pola & perbaikannya) -- diukur lewat log produksi (/api/public/
    booking/pengaturan konsisten 1-2,8 detik). db.get_all_settings() sudah
    ADA (SATU query, semua key tenant ini) -- sekadar belum dipakai di sini,
    tinggal baca dari dict-nya, hasil akhirnya PERSIS SAMA.

    `semua_settings` opsional: caller yang SUDAH punya hasil
    db.get_all_settings(tenant_id=tenant_id) sendiri (lihat routers/
    booking.py::public_pengaturan(), satu-satunya tempat yang memanggil
    get_booking_settings() DAN get_payment_settings() tenant yang SAMA di
    request yang SAMA) bisa mengopernya di sini supaya tidak fetch ulang
    query yang IDENTIK dua kali. Caller lain (mayoritas, panggil fungsi ini
    SENDIRIAN) biarkan default None -- fetch sendiri seperti biasa."""
    semua = semua_settings if semua_settings is not None else db.get_all_settings(tenant_id=tenant_id)
    s = {k: semua.get(k) for k in BOOKING_SETTINGS_KEYS}
    try:
        hari_operasional = json.loads(semua.get("booking_hari_operasional") or _DEFAULT_HARI_OPERASIONAL)
    except (TypeError, ValueError):
        hari_operasional = list(HARI_LIST)
    return {
        "jam_buka": s["booking_jam_buka"] or "10:00",
        "jam_tutup": s["booking_jam_tutup"] or "20:00",
        "interval_menit": int(s["booking_interval_menit"] or 60),
        "maksimal_hari_kedepan": int(s["booking_maksimal_hari_kedepan"] or 30),
        "hari_operasional": hari_operasional,
        # REVISI STRUKTUR WEBSITE CONTENT: header_judul/header_subtitle/
        # header_footer/pesan_pembuka (teks tampilan halaman /book) DIHAPUS
        # dari sini -- digantikan Hero/Footer di Booking > Website Content.
        # Pesan di bawah ini TETAP di sini karena bukan "konten tampilan
        # website", melainkan pesan transaksional alur booking (konfirmasi
        # sukses & validasi form), beda kategori.
        "pesan_penutup": semua.get("booking_pesan_penutup")
        or "Terima kasih! Kami akan segera menghubungi Anda lewat WhatsApp untuk konfirmasi.",
        "pesan_nama_kosong": semua.get("booking_pesan_nama_kosong") or "Nama tidak boleh kosong.",
        "pesan_whatsapp_invalid": semua.get("booking_pesan_whatsapp_invalid") or "Nomor WhatsApp tidak valid.",
    }


def update_booking_settings(jam_buka: str = None, jam_tutup: str = None,
                             interval_menit: int = None, maksimal_hari_kedepan: int = None,
                             hari_operasional: list = None,
                             pesan_penutup: str = None,
                             pesan_nama_kosong: str = None, pesan_whatsapp_invalid: str = None,
                             tenant_id: int = None):
    if jam_buka is not None:
        _validasi_jam(jam_buka)
    if jam_tutup is not None:
        _validasi_jam(jam_tutup)
    if jam_buka is not None and jam_tutup is not None and _ke_menit(jam_buka) >= _ke_menit(jam_tutup):
        raise ValueError("Jam buka harus lebih awal dari jam tutup.")
    if interval_menit is not None:
        # PERMINTAAN Owner: Interval Slot sekarang dropdown 30/60 menit saja
        # (bukan input bebas >=5 menit lagi) -- supaya SETIAP durasi layanan
        # (dibatasi kelipatan interval ini, lihat
        # pengaturan_service._validasi_durasi_kelipatan_interval()) selalu
        # pas rata dengan kandidat jam booking (hitung_slot()), tidak pernah
        # menyisakan sisa menit "ganjil" antar-booking.
        if interval_menit not in (30, 60):
            raise ValueError("Interval Slot hanya bisa 30 atau 60 menit.")
        interval_lama = get_booking_settings(tenant_id=tenant_id)["interval_menit"]
        if interval_menit != interval_lama:
            # Ganti interval BISA membuat layanan lama yang durasinya sudah
            # kelipatan interval LAMA jadi tidak kelipatan interval BARU
            # (mis. layanan 30 menit, interval diganti 30->60) -- tolak dulu
            # gantinya sampai Owner menyesuaikan durasi layanan itu lewat
            # Setting > Layanan, supaya tidak ada data yang diam-diam jadi
            # tidak konsisten dengan aturan baru begitu interval diganti.
            tidak_sesuai = [
                s["nama"] for s in db.get_services(hanya_aktif=False, tenant_id=tenant_id)
                if (s.get("durasi_menit") or 0) % interval_menit != 0
            ]
            if tidak_sesuai:
                daftar = ", ".join(tidak_sesuai[:5])
                if len(tidak_sesuai) > 5:
                    daftar += f", dan {len(tidak_sesuai) - 5} layanan lainnya"
                raise ValueError(
                    f"Tidak bisa ganti Interval Slot ke {interval_menit} menit -- ada layanan dengan "
                    f"durasi yang bukan kelipatan {interval_menit} menit: {daftar}. Sesuaikan dulu "
                    f"durasi layanan tersebut di Setting > Layanan."
                )
    if maksimal_hari_kedepan is not None and maksimal_hari_kedepan <= 0:
        raise ValueError("Maksimal hari booking ke depan harus lebih dari 0.")
    if hari_operasional is not None:
        tidak_valid = [h for h in hari_operasional if h not in HARI_LIST]
        if tidak_valid:
            raise ValueError(f"Hari tidak dikenal: {', '.join(tidak_valid)}.")

    data = {}
    if jam_buka is not None: data["booking_jam_buka"] = jam_buka
    if jam_tutup is not None: data["booking_jam_tutup"] = jam_tutup
    if interval_menit is not None: data["booking_interval_menit"] = str(int(interval_menit))
    if maksimal_hari_kedepan is not None: data["booking_maksimal_hari_kedepan"] = str(int(maksimal_hari_kedepan))
    if hari_operasional is not None: data["booking_hari_operasional"] = json.dumps(hari_operasional)
    if pesan_penutup is not None: data["booking_pesan_penutup"] = pesan_penutup.strip()
    if pesan_nama_kosong is not None: data["booking_pesan_nama_kosong"] = pesan_nama_kosong.strip()
    if pesan_whatsapp_invalid is not None: data["booking_pesan_whatsapp_invalid"] = pesan_whatsapp_invalid.strip()
    if data:
        db.set_settings_bulk(data, tenant_id=tenant_id)


# ---------------------------------------------------------------------------
# PAYMENT SETTINGS (metode aktif, QRIS, transfer bank)
# ---------------------------------------------------------------------------

# PENYEMPURNAAN FORM BOOKING: label & teks instruksi bawaan per metode
# pembayaran -- dipakai kalau Owner belum menimpanya lewat Setting (nilai
# ini SAMA PERSIS dengan teks yang sebelumnya hardcode di frontend, supaya
# tampilan tidak berubah sampai Owner sengaja menggantinya).
DEFAULT_METODE_NAMA = {
    # PERMINTAAN Owner (redesign kartu Payment Method book_public.js):
    # "(Bayar di Toko)" dihapus dari label -- deskripsi "Pay directly at
    # the barbershop" di bawah judul sudah menjelaskan ini, judul cukup
    # "Cash" saja.
    "qris": "QRIS", "gateway": "Payment Gateway", "cash": "Cash",
}
DEFAULT_METODE_INSTRUKSI = {
    "qris": "Booking akan berstatus \"Menunggu Verifikasi\" sampai staff mengonfirmasi pembayaran Anda.",
    "gateway": "Selesaikan pembayaran lewat channel yang Anda pilih. Booking otomatis terkonfirmasi begitu pembayaran berhasil.",
    "cash": "Booking Anda sudah terkonfirmasi. Silakan bayar langsung di toko saat kedatangan.",
}


def get_payment_settings(tenant_id: int = None, semua_settings: dict = None) -> dict:
    """PERBAIKAN PERFORMA (lihat catatan lengkap di get_booking_settings()
    di atas): SATU db.get_all_settings() menggantikan 7 panggilan
    db.get_setting() terpisah yang sebelumnya ada di sini. `semua_settings`
    opsional -- lihat catatan parameter yang sama di get_booking_settings().

    PERMINTAAN OWNER: seluruh pengaturan metode pembayaran (termasuk foto
    QRIS) SEKARANG dikelola PENUH oleh Super Admin per tenant (lihat
    routers/superadmin.py) -- fungsi ini TETAP dipakai APA ADANYA (dibaca
    publik & oleh Super Admin), hanya update_payment_settings() di bawah
    yang pemanggilnya berubah (dulu Owner lewat routers/booking.py,
    sekarang Super Admin lewat routers/superadmin.py)."""
    semua = semua_settings if semua_settings is not None else db.get_all_settings(tenant_id=tenant_id)
    s = {k: semua.get(k) for k in PAYMENT_SETTINGS_KEYS}
    try:
        metode_aktif = json.loads(s["booking_metode_aktif"] or "[]")
    except (TypeError, ValueError):
        metode_aktif = []
    # PERMINTAAN OWNER: "transfer" dihapus total dari METODE_VALID -- tenant
    # LAMA yang masih menyimpan "transfer" di dalam daftar ini (dari
    # sebelum perubahan ini) disaring di sini supaya tidak pernah muncul
    # lagi ke customer, TANPA perlu migrasi data apa pun.
    metode_aktif = [m for m in metode_aktif if m in METODE_VALID]
    try:
        metode_nama_custom = json.loads(semua.get("booking_metode_nama") or _DEFAULT_METODE_NAMA)
    except (TypeError, ValueError):
        metode_nama_custom = {}
    try:
        metode_instruksi_custom = json.loads(semua.get("booking_metode_instruksi") or _DEFAULT_METODE_INSTRUKSI)
    except (TypeError, ValueError):
        metode_instruksi_custom = {}
    qris_filename = file_asset_db.ambil_meta("qris", tenant_id=tenant_id)
    qris_url = None
    if qris_filename:
        # AUDIT 404 file media: <img src> QRIS TIDAK BISA membawa Bearer
        # token/Origin (lihat tenant_db.slug_untuk_url_media() untuk
        # penjelasan lengkap -- bug yang sama dengan logo/favicon).
        import tenant_db  # import lokal: hindari import siklik
        slug = tenant_db.slug_untuk_url_media(tenant_id)
        qris_url = f"/api/public/booking/qris?v={qris_filename}" + (f"&tenant={slug}" if slug else "")
    return {
        "metode_aktif": metode_aktif,
        "metode_nama": {**DEFAULT_METODE_NAMA, **metode_nama_custom},
        "metode_instruksi": {**DEFAULT_METODE_INSTRUKSI, **metode_instruksi_custom},
        "qris_merchant_nama": s["booking_qris_merchant_nama"],
        "qris_url": qris_url,
    }


def update_payment_settings(metode_aktif: list = None, qris_merchant_nama: str = None,
                             metode_nama: dict = None,
                             metode_instruksi: dict = None, tenant_id: int = None):
    """PERMINTAAN OWNER: SEKARANG dipanggil HANYA dari routers/superadmin.py
    (Super Admin mengatur per tenant) -- `tenant_id` WAJIB diisi eksplisit
    oleh pemanggil (BUKAN lagi diambil dari user["tenant_id"] milik Owner
    tenant itu sendiri, Owner sudah tidak punya endpoint apa pun ke sini)."""
    data = {}
    if metode_aktif is not None:
        tidak_valid = [m for m in metode_aktif if m not in METODE_VALID]
        if tidak_valid:
            raise ValueError(f"Metode pembayaran tidak dikenal: {', '.join(tidak_valid)}.")
        data["booking_metode_aktif"] = json.dumps(metode_aktif)
    if qris_merchant_nama is not None:
        data["booking_qris_merchant_nama"] = qris_merchant_nama.strip()
    if metode_nama is not None:
        tidak_valid = [m for m in metode_nama if m not in METODE_VALID]
        if tidak_valid:
            raise ValueError(f"Metode pembayaran tidak dikenal: {', '.join(tidak_valid)}.")
        # Gabung dengan yang sudah tersimpan (bukan timpa penuh) supaya
        # menyimpan SATU label tidak menghapus label metode lain yang
        # sudah pernah diatur Owner sebelumnya.
        existing = json.loads(db.get_setting("booking_metode_nama", _DEFAULT_METODE_NAMA, tenant_id=tenant_id))
        existing.update({k: v.strip() for k, v in metode_nama.items()})
        data["booking_metode_nama"] = json.dumps(existing)
    if metode_instruksi is not None:
        tidak_valid = [m for m in metode_instruksi if m not in METODE_VALID]
        if tidak_valid:
            raise ValueError(f"Metode pembayaran tidak dikenal: {', '.join(tidak_valid)}.")
        existing = json.loads(db.get_setting("booking_metode_instruksi", _DEFAULT_METODE_INSTRUKSI,
                                              tenant_id=tenant_id))
        existing.update({k: v.strip() for k, v in metode_instruksi.items()})
        data["booking_metode_instruksi"] = json.dumps(existing)
    if data:
        db.set_settings_bulk(data, tenant_id=tenant_id)


# QRIS image upload — pola SAMA PERSIS seperti pengaturan_identitas.py punya
# untuk logo barbershop (slot tunggal, lihat file_asset_db.py).
EXT_KE_CONTENT_TYPE = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"}

# PERBAIKAN PERFORMA (laporan Owner: foto QRIS tampil pelan-pelan dari atas
# ke bawah di halaman booking publik -- gejala file gambar mentah/besar,
# sama seperti kasus foto barber sebelumnya, lihat _perkecil_foto_barber()
# di atas). Screenshot QRIS dari HP/aplikasi bank/e-wallet sebelumnya
# disimpan & dilayani APA ADANYA (bisa 1-3MB), tidak ada kompresi sama
# sekali. Dimensi maksimal di sini SENGAJA jauh lebih besar & kualitas
# JPEG jauh lebih tinggi daripada foto barber (480px/q82) -- QRIS HARUS
# tetap bisa di-scan kamera HP customer, resolusi/ketajaman modul QR-nya
# tidak boleh dikorbankan demi ukuran file. 1200px & kualitas 90 masih
# jauh lebih besar dari kebutuhan scan sungguhan (QRIS resmi biasanya
# ditampilkan di layar HP, beberapa ratus px saja sudah cukup), tapi tetap
# memangkas drastis dari screenshot mentah beberapa MB.
_QRIS_MAKS_DIMENSI_PX = 1200
_QRIS_KUALITAS_LOSSY = 90


def _perkecil_qris(konten: bytes, ext: str) -> bytes:
    """Fallback ke bytes asli kalau pemrosesan gagal (file aneh/corrupt
    tapi lolos validasi ekstensi) ATAU kalau gambar sudah lebih kecil dari
    batas di atas -- TIDAK PERNAH membatalkan upload/mengecilkan yang
    sudah kecil, sama seperti _perkecil_foto_barber()."""
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(konten)))
        if img.width <= _QRIS_MAKS_DIMENSI_PX and img.height <= _QRIS_MAKS_DIMENSI_PX and ext == "png":
            return konten  # PNG kecil: biarkan lossless apa adanya, tidak perlu diproses ulang.
        img.thumbnail((_QRIS_MAKS_DIMENSI_PX, _QRIS_MAKS_DIMENSI_PX), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        if ext in ("jpg", "jpeg"):
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            img.save(buf, format="JPEG", quality=_QRIS_KUALITAS_LOSSY, optimize=True)
        elif ext == "webp":
            img.save(buf, format="WEBP", quality=_QRIS_KUALITAS_LOSSY)
        elif ext == "png":
            img.save(buf, format="PNG", optimize=True)
        else:
            return konten
        hasil = buf.getvalue()
        return hasil if len(hasil) < len(konten) else konten
    except Exception:
        logging.getLogger("mugen.booking").warning(
            "Gagal memperkecil foto QRIS, memakai bytes asli dari upload.", exc_info=True)
        return konten


def simpan_qris(filename_asli: str, konten: bytes, tenant_id: int = None) -> str:
    # Ekstensi diambil APA ADANYA dari nama file asli HANYA untuk memilih
    # format kompresi di _perkecil_qris() di bawah -- file_asset_db.simpan()
    # di baris terakhir TETAP melakukan validasi ekstensi/content-type/
    # ukuran yang SEBENARNYA (lewat r2_storage.validasi_dan_beri_nama()),
    # jadi upload dengan ekstensi salah/dipalsukan tetap ditolak di sana
    # seperti biasa -- ekstensi di sini cuma percobaan kompresi, bukan
    # validasi keamanan.
    ext = filename_asli.rsplit(".", 1)[-1].lower() if "." in filename_asli else ""
    konten = _perkecil_qris(konten, ext)
    return file_asset_db.simpan("qris", filename_asli, konten, EXT_KE_CONTENT_TYPE, "QRIS",
                                 maks_ukuran_bytes=r2_storage.MAKS_UKURAN_GAMBAR_BYTES, tenant_id=tenant_id)


def hapus_qris(tenant_id: int = None):
    file_asset_db.hapus("qris", tenant_id=tenant_id)


def get_qris_data(tenant_id: int = None):
    return file_asset_db.ambil("qris", tenant_id=tenant_id)


# ---------------------------------------------------------------------------
# CLOSED SLOT
# ---------------------------------------------------------------------------

def tambah_closed_slot(barber_id: int, tanggal: str, jam_mulai: str, jam_selesai: str,
                        keterangan: str = None, tenant_id: int = None) -> int:
    _validasi_tanggal(tanggal)
    _validasi_jam(jam_mulai)
    _validasi_jam(jam_selesai)
    if _ke_menit(jam_mulai) >= _ke_menit(jam_selesai):
        raise ValueError("Jam mulai harus lebih awal dari jam selesai.")
    barber = db.get_barber(barber_id)
    if barber is None or (tenant_id is not None and barber.get("tenant_id") != tenant_id):
        raise ValueError("Barber tidak ditemukan.")
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO closed_slot (barber_id, tanggal, jam_mulai, jam_selesai, keterangan, created_at, tenant_id) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (barber_id, tanggal, jam_mulai, jam_selesai, (keterangan or "").strip() or None, now, tenant_id),
        )
        return cur.lastrowid


def hapus_closed_slot(closed_slot_id: int):
    with get_conn() as conn:
        conn.execute("DELETE FROM closed_slot WHERE id = ?", (closed_slot_id,))


def hapus_semua_closed_slot(tenant_id: int, tahun: int = None, bulan: int = None) -> int:
    """FITUR Owner: tombol "Hapus Semua" di tab Closed Slot (pages/
    booking.js::renderClosedSlot()) -- menghapus SELURUH baris yang SEDANG
    TAMPIL di daftar (lingkup SAMA PERSIS dengan get_closed_slot_list() di
    atas, biasanya difilter bulan berjalan), bukan seluruh riwayat
    sepanjang masa, supaya perilakunya konsisten/dapat diprediksi dengan
    apa yang Owner lihat di layar saat menekan tombol. `tenant_id` WAJIB
    (beda dari hapus_closed_slot() satuan yang sudah fetch-then-authorize
    di router) -- fungsi ini sendiri yang memfilter, supaya tidak mungkin
    menghapus baris tenant lain. Mengembalikan jumlah baris yang terhapus
    supaya router bisa membalas pesan yang informatif."""
    q = "DELETE FROM closed_slot WHERE tenant_id = ?"
    params = [tenant_id]
    # BUGFIX PERFORMA: lihat catatan lengkap di database.py::get_transaksi_list().
    if tahun is not None and bulan is not None:
        q += " AND tanggal >= ? AND tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    with get_conn() as conn:
        return conn.execute(q, params).rowcount


def get_closed_slot(closed_slot_id: int):
    """FONDASI Multi-Tenant Phase 1: dipakai router untuk fetch-then-authorize
    sebelum hapus_closed_slot() (yang sendiri tetap tidak menerima parameter
    tenant_id baru, sama seperti pola get_barber()/get_service())."""
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM closed_slot WHERE id = ?", (closed_slot_id,)).fetchone()
        return dict(row) if row else None


def get_closed_slot_list(barber_id: int = None, tahun: int = None, bulan: int = None,
                          tenant_id: int = None) -> list:
    q = """SELECT cs.*, b.nama AS nama_barber FROM closed_slot cs
           JOIN barbers b ON b.id = cs.barber_id WHERE 1=1"""
    params = []
    if barber_id is not None:
        q += " AND cs.barber_id = ?"; params.append(barber_id)
    if tenant_id is not None:
        q += " AND cs.tenant_id = ?"; params.append(tenant_id)
    # BUGFIX PERFORMA: lihat catatan lengkap di database.py::get_transaksi_list().
    if tahun is not None and bulan is not None:
        q += " AND cs.tanggal >= ? AND cs.tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND cs.tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND cs.tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    q += " ORDER BY cs.tanggal DESC, cs.jam_mulai"
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(q, params).fetchall()]


def _get_closed_slots_tanggal(conn, barber_id: int, tanggal: str) -> list:
    rows = conn.execute(
        "SELECT jam_mulai, jam_selesai FROM closed_slot WHERE barber_id = ? AND tanggal = ?",
        (barber_id, tanggal),
    ).fetchall()
    return [(_ke_menit(r["jam_mulai"]), _ke_menit(r["jam_selesai"])) for r in rows]


# ---------------------------------------------------------------------------
# BARBER HOLIDAY -- pakai absensi_libur yang SUDAH ADA (database.py), lewat
# get_conn() query langsung (bukan lewat fungsi baru di database.py, supaya
# database.py benar-benar tidak tersentuh sama sekali untuk modul ini).
# ---------------------------------------------------------------------------

def _jadwal_mingguan_libur(barber_id: int, tanggal: str, conn) -> bool:
    """Inti CUMA pola mingguan (`barbers.hari_libur_mingguan`), TANPA ikut
    cek baris manual absensi_libur -- diekstrak dari is_barber_libur() di
    bawah supaya bisa dipakai TERPISAH oleh is_jadwal_mingguan_libur()
    (kuota_libur_db.py, lihat docstring di sana) tanpa mengubah perilaku
    is_barber_libur() sendiri satu karakter pun. Kalau tanggal itu jatuh di
    salah satu hari libur mingguan barber ini, DIKALAHKAN kalau barber
    SUDAH Check In hari itu (attendance_logs) -- shift tukar dadakan tidak
    boleh diam-diam dianggap libur."""
    barber = conn.execute("SELECT hari_libur_mingguan FROM barbers WHERE id = ?", (barber_id,)).fetchone()
    if barber is None:
        return False
    try:
        hari_libur_mingguan = json.loads(barber["hari_libur_mingguan"] or "[]")
    except (TypeError, ValueError):
        hari_libur_mingguan = []
    hari_ini = HARI_LIST[datetime.strptime(tanggal, "%Y-%m-%d").weekday()]
    if hari_ini not in hari_libur_mingguan:
        return False

    sudah_checkin = conn.execute(
        "SELECT 1 FROM attendance_logs WHERE barber_id = ? AND tanggal = ?",
        (barber_id, tanggal),
    ).fetchone()
    return sudah_checkin is None


def is_jadwal_mingguan_libur(barber_id: int, tanggal: str) -> bool:
    """Wrapper publik dari _jadwal_mingguan_libur() -- KHUSUS cek pola
    mingguan (TIDAK ikut re-cek baris manual absensi_libur seperti
    is_barber_libur() di bawah). PERMINTAAN OWNER: dipakai
    kuota_libur_db.py::tandai_libur_dengan_kuota() supaya Tandai Libur
    manual (web/WA Bot) MENOLAK tanggal yang sudah otomatis Libur Mingguan
    (jadwal rutin barber, tidak perlu dicatat manual lagi) -- sengaja TIDAK
    pakai is_barber_libur() langsung di sana, supaya tanggal yang sudah
    MANUAL ditandai Libur sebelumnya tetap berperilaku SAMA seperti dulu
    (no-op lewat ON CONFLICT DO NOTHING di database.tandai_libur()), bukan
    ikut ditolak."""
    with get_conn() as conn:
        return _jadwal_mingguan_libur(barber_id, tanggal, conn)


def is_barber_libur(barber_id: int, tanggal: str) -> bool:
    """Requirement Owner (Barber Holiday jadi jadwal libur MINGGUAN):
    tanggal manual di absensi_libur TETAP mutlak (Cuti & Izin/payroll tidak
    berubah sama sekali) -- DITAMBAH (additive OR) pola mingguan (lihat
    _jadwal_mingguan_libur()), dipakai Booking maupun auto_libur_db.py
    (yang memanggil fungsi ini juga, TIDAK disentuh terpisah -- override
    Check In otomatis berlaku di sana juga)."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT 1 FROM absensi_libur WHERE barber_id = ? AND tanggal = ?",
            (barber_id, tanggal),
        ).fetchone()
        if row is not None:
            return True
        return _jadwal_mingguan_libur(barber_id, tanggal, conn)


def is_barber_libur_batch(barber_ids: list, tanggal: str) -> set:
    """BUGFIX PERFORMA (audit "susuri menyeluruh" -- "N+1 query di halaman
    Booking publik"): routers/booking.py::public_barbers() memanggil
    is_barber_libur() SATU PER SATU per barber (sampai 3 query + koneksi
    TERPISAH masing-masing -- absensi_libur, barbers.hari_libur_mingguan,
    attendance_logs -- lihat is_barber_libur()/_jadwal_mingguan_libur() di
    atas) di SETIAP kunjungan halaman /book publik. Versi batch ini
    menjawab PERSIS pertanyaan yang sama (barber mana saja yang libur PADA
    tanggal ini) untuk SEMUA barber_ids SEKALIGUS lewat 3 query TOTAL
    (bukan 3 query PER barber) -- return set barber_id yang libur."""
    ids = list({bid for bid in barber_ids if bid is not None})
    if not ids:
        return set()
    placeholder = ", ".join("?" for _ in ids)
    with get_conn() as conn:
        libur_manual = {r["barber_id"] for r in conn.execute(
            f"SELECT DISTINCT barber_id FROM absensi_libur WHERE barber_id IN ({placeholder}) AND tanggal = ?",
            ids + [tanggal],
        ).fetchall()}
        sisa_ids = [bid for bid in ids if bid not in libur_manual]
        if not sisa_ids:
            return libur_manual
        placeholder_sisa = ", ".join("?" for _ in sisa_ids)
        barbers = conn.execute(
            f"SELECT id, hari_libur_mingguan FROM barbers WHERE id IN ({placeholder_sisa})", sisa_ids,
        ).fetchall()
        hari_ini = HARI_LIST[datetime.strptime(tanggal, "%Y-%m-%d").weekday()]
        kandidat_mingguan = set()
        for b in barbers:
            try:
                hari_libur_mingguan = json.loads(b["hari_libur_mingguan"] or "[]")
            except (TypeError, ValueError):
                hari_libur_mingguan = []
            if hari_ini in hari_libur_mingguan:
                kandidat_mingguan.add(b["id"])
        if not kandidat_mingguan:
            return libur_manual
        placeholder_kandidat = ", ".join("?" for _ in kandidat_mingguan)
        sudah_checkin = {r["barber_id"] for r in conn.execute(
            f"SELECT DISTINCT barber_id FROM attendance_logs WHERE barber_id IN ({placeholder_kandidat}) "
            f"AND tanggal = ?", list(kandidat_mingguan) + [tanggal],
        ).fetchall()}
    return libur_manual | (kandidat_mingguan - sudah_checkin)


def is_barber_cuti(barber_id: int) -> bool:
    """Status 'cuti' (On Vacation) di kolom barbers.status_booking -- cuti
    PANJANG/tidak tentu (barber tidak bisa dibooking di SEMUA tanggal
    sampai Owner mengembalikan status-nya ke 'aktif'). BEDA dari
    is_barber_libur() di atas yang per-TANGGAL (Barber Holiday)."""
    barber = db.get_barber(barber_id)
    return barber is not None and barber.get("status_booking") == "cuti"


# ---------------------------------------------------------------------------
# TOKO LIBUR -- hari libur TOKO (SEMUA barber sekaligus), BEDA dari
# Barber Holiday (absensi_libur, per-barber) dan Closed Slot (closed_slot,
# per-barber per-jam). Tabel dibuat di init_booking_db() di atas.
# ---------------------------------------------------------------------------

def is_toko_libur(tanggal: str, tenant_id: int = None) -> bool:
    with get_conn() as conn:
        if tenant_id is not None:
            row = conn.execute("SELECT 1 FROM toko_libur WHERE tanggal = ? AND tenant_id = ?",
                                (tanggal, tenant_id)).fetchone()
        else:
            row = conn.execute("SELECT 1 FROM toko_libur WHERE tanggal = ?", (tanggal,)).fetchone()
        return row is not None


def is_hari_operasional(tanggal: str, tenant_id: int = None) -> bool:
    """Cek pola hari operasional mingguan (mis. toko tidak buka hari Minggu).
    `tanggal.weekday()`: Senin=0 .. Minggu=6, sama urutan dengan HARI_LIST."""
    hari_aktif = get_booking_settings(tenant_id=tenant_id)["hari_operasional"]
    hari_ini = HARI_LIST[datetime.strptime(tanggal, "%Y-%m-%d").weekday()]
    return hari_ini in hari_aktif


def tambah_toko_libur(tanggal: str, keterangan: str = None, tenant_id: int = None) -> int:
    _validasi_tanggal(tanggal)
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        if tenant_id is not None:
            existing = conn.execute("SELECT id FROM toko_libur WHERE tanggal = ? AND tenant_id = ?",
                                     (tanggal, tenant_id)).fetchone()
        else:
            existing = conn.execute("SELECT id FROM toko_libur WHERE tanggal = ?", (tanggal,)).fetchone()
        if existing is not None:
            raise ValueError(f"Tanggal {tanggal} sudah ditandai libur toko.")
        cur = conn.execute(
            "INSERT INTO toko_libur (tanggal, keterangan, created_at, tenant_id) VALUES (?, ?, ?, ?)",
            (tanggal, (keterangan or "").strip() or None, now, tenant_id),
        )
        return cur.lastrowid


def hapus_toko_libur(toko_libur_id: int):
    with get_conn() as conn:
        conn.execute("DELETE FROM toko_libur WHERE id = ?", (toko_libur_id,))


def get_toko_libur(toko_libur_id: int):
    """FONDASI Multi-Tenant Phase 1: dipakai router untuk fetch-then-authorize
    sebelum hapus_toko_libur()."""
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM toko_libur WHERE id = ?", (toko_libur_id,)).fetchone()
        return dict(row) if row else None


def get_toko_libur_list(tahun: int = None, bulan: int = None, tenant_id: int = None) -> list:
    q = "SELECT * FROM toko_libur WHERE 1=1"
    params = []
    if tenant_id is not None:
        q += " AND tenant_id = ?"; params.append(tenant_id)
    # BUGFIX PERFORMA: lihat catatan lengkap di database.py::get_transaksi_list().
    if tahun is not None and bulan is not None:
        q += " AND tanggal >= ? AND tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    q += " ORDER BY tanggal DESC"
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(q, params).fetchall()]


# ---------------------------------------------------------------------------
# BOOKING -- daftar terpakai (untuk cek tumpang tindih) & CRUD
# ---------------------------------------------------------------------------

def _get_booking_aktif_tanggal(conn, barber_id: int, tanggal: str, exclude_booking_id: int = None) -> list:
    """`exclude_booking_id`: dipakai reschedule_booking() -- booking yang
    SEDANG di-reschedule tidak boleh dianggap tumpang tindih dengan slot
    barunya sendiri (kalau barber/tanggal tidak berubah, slot lama booking
    ini sendiri akan selalu "bentrok" dengan dirinya sendiri tanpa ini)."""
    q = "SELECT jam_mulai, jam_selesai FROM bookings WHERE barber_id = ? AND tanggal = ? AND status_booking = 'aktif'"
    params = [barber_id, tanggal]
    if exclude_booking_id is not None:
        q += " AND id != ?"; params.append(exclude_booking_id)
    rows = conn.execute(q, params).fetchall()
    return [(_ke_menit(r["jam_mulai"]), _ke_menit(r["jam_selesai"])) for r in rows]


def hitung_slot(barber_id: int, tanggal: str, service_ids: list = None, tenant_id: int = None) -> dict:
    """Return status ketersediaan untuk SEMUA kandidat jam mulai pada satu
    tanggal, plus info barber libur/tidak. `service_ids` kosong = cek per
    SATU interval (dipakai tampilan awal pilih jam, sebelum service
    dipilih); diisi = cek span PENUH sesuai total durasi service yang
    dipilih (dipakai validasi ulang setelah Pilih Service, dan sekali lagi
    saat submit booking).

    PENYEMPURNAAN FORM BOOKING: prioritas pengecekan sekarang, urutan ini
    harus selalu dipakai dan tidak boleh dibalik:
      0. Toko Libur / di luar Hari Operasional (SEMUA barber tutup)
      1. Barber Holiday (per-tanggal) ATAU status_booking='cuti' (jangka
         panjang) -- keduanya sama-sama berarti barber itu tidak bisa
         dibooking
      2. Closed Slot
      3. Sudah dibooking
      4. Available"""
    _validasi_tanggal(tanggal)
    barber = db.get_barber(barber_id)
    if barber is None or (tenant_id is not None and barber.get("tenant_id") != tenant_id):
        raise ValueError("Barber tidak ditemukan.")

    # PERMINTAAN OWNER (lihat batalkan_booking_gateway_kedaluwarsa()): titik
    # pemicu pertama -- SIAPA PUN cek jadwal kosong barber/tanggal ini ikut
    # membersihkan booking Payment Gateway yang sudah lewat 15 menit & belum
    # bayar, SEBELUM slot dihitung terisi. Lazy, tanpa cron.
    batalkan_booking_gateway_kedaluwarsa(tenant_id=tenant_id, barber_id=barber_id, tanggal=tanggal)

    pengaturan = get_booking_settings(tenant_id=tenant_id)
    interval = pengaturan["interval_menit"]
    jam_buka_menit = _ke_menit(pengaturan["jam_buka"])
    jam_tutup_menit = _ke_menit(pengaturan["jam_tutup"])

    if service_ids:
        durasi = _hitung_total_durasi(service_ids)
    else:
        durasi = interval

    toko_tutup = is_toko_libur(tanggal, tenant_id=tenant_id) or not is_hari_operasional(tanggal, tenant_id=tenant_id)
    barber_libur = is_barber_libur(barber_id, tanggal) or barber.get("status_booking") == "cuti"

    with get_conn() as conn:
        closed = _get_closed_slots_tanggal(conn, barber_id, tanggal)
        booked = _get_booking_aktif_tanggal(conn, barber_id, tanggal)

    # BUGFIX (audit "susuri menyeluruh" -- booking tanggal lampau diterima):
    # sebelumnya `sekarang_menit` (penentu slot "closed" karena jamnya
    # sudah lewat) HANYA diisi kalau tanggal == hari ini -- tanggal yang
    # SELURUHNYA sudah lewat (kemarin, bulan lalu, dst.) tidak pernah
    # masuk cabang ini sama sekali, jadi SEMUA slotnya tampil "available"
    # (lihat juga _validasi_slot_tersedia() yang sekarang menolak tanggal
    # ini lebih awal di jalur submit -- perbaikan DI SINI supaya tampilan
    # pilih jam juga tidak menyesatkan, bukan cuma ditolak belakangan).
    # `sekarang_menit = jam_tutup_menit` membuat SELURUH slot hari itu
    # (yang semuanya t < jam_tutup_menit per kondisi while loop di bawah)
    # otomatis jatuh ke cabang "jam sudah lewat" -> status "closed".
    sekarang_menit = None
    if tanggal == _hari_ini_wib().isoformat():
        now = _sekarang_wib()
        sekarang_menit = now.hour * 60 + now.minute
    elif tanggal < _hari_ini_wib().isoformat():
        sekarang_menit = jam_tutup_menit

    slots = []
    t = jam_buka_menit
    while t < jam_tutup_menit:
        akhir = t + durasi
        if akhir > jam_tutup_menit:
            break  # durasi service tidak muat lagi sebelum tutup, kandidat berikutnya juga pasti tidak muat
        konflik = None
        if toko_tutup or barber_libur:
            status = "closed"
        elif sekarang_menit is not None and t < sekarang_menit:
            status = "closed"  # jam yang sudah lewat hari ini, bukan slot yang benar-benar "ditutup" Owner
        elif any(_tumpang_tindih(t, akhir, b_mulai, b_akhir) for b_mulai, b_akhir in closed):
            status = "closed"
        else:
            # Requirement Owner (pesan penjelasan waktu tidak tersedia):
            # simpan rentang booking yang BENAR-BENAR bentrok (bukan cuma
            # status "booked" polos) supaya frontend bisa menjelaskan
            # PERSIS jam berapa sampai jam berapa yang sudah terpakai --
            # cukup satu (yang pertama ketemu), tidak perlu daftar lengkap
            # untuk pesan yang tetap ringkas dibaca customer.
            konflik = next(((b_mulai, b_akhir) for b_mulai, b_akhir in booked
                             if _tumpang_tindih(t, akhir, b_mulai, b_akhir)), None)
            status = "booked" if konflik else "available"
        slot_entry = {"jam": _ke_hhmm(t), "status": status}
        if konflik is not None:
            slot_entry["conflict"] = {"jam_mulai": _ke_hhmm(konflik[0]), "jam_selesai": _ke_hhmm(konflik[1])}
        slots.append(slot_entry)
        t += interval

    return {
        "toko_libur": toko_tutup,
        "barber_libur": barber_libur,
        "durasi_menit": durasi,
        **pengaturan,
        "slots": slots,
    }


def _hitung_total_durasi(service_ids: list) -> int:
    # BUGFIX PERFORMA: get_services_by_ids() SATU query utk seluruh
    # service_ids (sebelumnya get_service() satu per satu di loop) --
    # lihat docstring database.py::get_services_by_ids().
    services_by_id = db.get_services_by_ids(service_ids)
    total = 0
    for sid in service_ids:
        s = services_by_id.get(int(sid))
        if s is None:
            raise ValueError(f"Service #{sid} tidak ditemukan.")
        total += int(s.get("durasi_menit") or 60)
    return total


def _validasi_slot_tersedia(barber_id: int, tanggal: str, jam_mulai: str, durasi_menit: int,
                             tenant_id: int = None, exclude_booking_id: int = None):
    """Validasi FINAL (dipanggil sekali lagi tepat sebelum booking benar-benar
    disimpan, terlepas dari apa pun yang sudah dicek di frontend) -- jaga-jaga
    dua customer booking slot yang sama nyaris bersamaan. Urutan pengecekan
    mengikuti prioritas: Toko Libur/Hari Operasional -> Barber Holiday/Cuti
    -> Closed Slot -> Sudah dibooking -> Available.

    `exclude_booking_id`: diteruskan ke _get_booking_aktif_tanggal() --
    lihat docstring-nya (dipakai reschedule_booking(), None untuk buat_booking()
    biasa)."""
    # BUGFIX (audit "susuri menyeluruh" -- booking tanggal lampau diterima):
    # pengecekan "jam yang dipilih sudah lewat" di bawah HANYA berlaku kalau
    # `tanggal == hari ini` -- tanggal SEBELUM hari ini (mis. dikirim
    # langsung ke API publik, tanpa lewat UI kalender yang membatasi
    # pilihan) tidak pernah ditolak sama sekali di titik mana pun. Dicek
    # PALING AWAL (lebih mendasar dari toko libur/hari operasional) --
    # perbandingan string ISO "YYYY-MM-DD" aman dibandingkan leksikografis.
    if tanggal < _hari_ini_wib().isoformat():
        raise ValueError("Tidak bisa booking untuk tanggal yang sudah lewat.")
    if is_toko_libur(tanggal, tenant_id=tenant_id):
        raise ValueError("Toko sedang libur pada tanggal ini.")
    if not is_hari_operasional(tanggal, tenant_id=tenant_id):
        raise ValueError("Toko tidak buka pada hari ini.")
    barber = db.get_barber(barber_id)
    if barber is not None and barber.get("status_booking") == "cuti":
        raise ValueError("Barber sedang cuti/On Vacation.")
    if is_barber_libur(barber_id, tanggal):
        raise ValueError("Barber sedang libur pada tanggal ini.")

    pengaturan = get_booking_settings(tenant_id=tenant_id)
    jam_buka_menit = _ke_menit(pengaturan["jam_buka"])
    jam_tutup_menit = _ke_menit(pengaturan["jam_tutup"])
    mulai = _ke_menit(jam_mulai)
    akhir = mulai + durasi_menit
    if mulai < jam_buka_menit or akhir > jam_tutup_menit:
        raise ValueError("Jam booking di luar jam operasional.")
    if tanggal == _hari_ini_wib().isoformat():
        now = _sekarang_wib()
        if mulai < now.hour * 60 + now.minute:
            raise ValueError("Jam yang dipilih sudah lewat.")

    maks_hari = pengaturan["maksimal_hari_kedepan"]
    batas = _hari_ini_wib() + timedelta(days=maks_hari)
    if datetime.strptime(tanggal, "%Y-%m-%d").date() > batas:
        raise ValueError(f"Booking hanya bisa dilakukan maksimal {maks_hari} hari ke depan.")

    with get_conn() as conn:
        closed = _get_closed_slots_tanggal(conn, barber_id, tanggal)
        if any(_tumpang_tindih(mulai, akhir, b_mulai, b_akhir) for b_mulai, b_akhir in closed):
            raise ValueError("Jam yang dipilih sudah ditutup untuk booking.")
        booked = _get_booking_aktif_tanggal(conn, barber_id, tanggal, exclude_booking_id=exclude_booking_id)
        if any(_tumpang_tindih(mulai, akhir, b_mulai, b_akhir) for b_mulai, b_akhir in booked):
            raise ValueError("Jam yang dipilih sudah dibooking, silakan pilih jam lain.")


def _is_advance_booking(created_at: str, tanggal: str) -> bool:
    """Item #4 spek Booking (permintaan Owner): tandai booking yang DIBUAT
    pada tanggal LEBIH AWAL dari tanggal appointment yang dipilih customer
    (mis. booking dibuat 23 Agustus untuk jadwal 27 Agustus) -- dipakai
    frontend untuk highlight kuning No. Transaksi. Booking dibuat & jadwal
    di HARI YANG SAMA TIDAK dianggap "advance" (SESUAI SPEK).

    `created_at` disimpan lewat datetime.now() POLOS (waktu SERVER, default
    UTC di Render -- lihat catatan WIB di _kunci_slot_booking()/WIB di atas,
    BUKAN WIB) -- WAJIB dikonversi eksplisit ke WIB dulu sebelum dibandingkan
    tanggalnya, supaya booking yang dibuat larut malam WIB (masih dini hari
    UTC) tidak salah dianggap beda tanggal, atau sebaliknya."""
    try:
        dibuat_utc = datetime.fromisoformat(created_at).replace(tzinfo=ZoneInfo("UTC"))
    except (TypeError, ValueError):
        return False
    return dibuat_utc.astimezone(WIB).date().isoformat() < tanggal


def _jalankan_di_belakang(fn, *args):
    """PERBAIKAN PERFORMA (permintaan Owner): WhatsApp (Fonnte, timeout 15
    detik -- lihat whatsapp_service._TIMEOUT_DETIK) dan Push (pywebpush,
    timeout 10 detik PER penerima, dikirim BERURUTAN -- lihat
    push_service._kirim_ke_daftar_subscription()) adalah panggilan HTTP
    KELUAR yang bisa lambat/macet. Sebelumnya dipanggil LANGSUNG di jalur
    booking utama (buat_booking()/verifikasi_pembayaran()/
    batalkan_booking()/terima_booking()) -- customer/Admin menunggu sampai
    notifikasi itu SELESAI (atau timeout) sebelum respons booking-nya
    SENDIRI balik, bisa belasan sampai puluhan detik kalau Fonnte/layanan
    push sedang lambat/tidak responsif. Dipindah ke thread terpisah
    (daemon -- tidak menahan proses berhenti) supaya respons booking
    langsung balik begitu DATABASE-nya sendiri selesai; notifikasinya
    tetap terkirim, cuma di belakang, TIDAK PERNAH menggagalkan booking
    utamanya kalau gagal. AMAN dipanggil dari thread mana pun -- `fn`
    (_kirim_notifikasi_wa_booking()/_kirim_notifikasi_push_booking_baru()
    di bawah) SUDAH membungkus isinya sendiri dengan try/except (tidak
    pernah melempar ke pemanggil), dan koneksi database
    (ThreadedConnectionPool, lihat db_compat.py) memang dirancang aman
    dipakai dari banyak thread sekaligus."""
    threading.Thread(target=fn, args=args, daemon=True).start()


def _kirim_notifikasi_wa_booking(booking: dict, jenis: str) -> bool:
    """FITUR Notifikasi WhatsApp Otomatis Booking: dipanggil dari
    buat_booking()/verifikasi_pembayaran()/batalkan_booking() di bawah --
    "best effort", TIDAK PERNAH melempar exception maupun menggagalkan
    operasi booking utamanya kalau pengiriman WhatsApp gagal/token belum
    diisi (lihat whatsapp_service.kirim_whatsapp()). `booking` WAJIB sudah
    lengkap (hasil get_booking(), punya daftar_service/total_harga/dst).
    `jenis` = salah satu whatsapp_service.TEMPLATE_SETTING_KEYS -- teks
    pesan diambil dari template CUSTOM milik tenant kalau Owner sudah
    mengaturnya lewat Setting > WhatsApp, kalau belum fallback ke
    whatsapp_templates.DEFAULT_TEMPLATES (lihat render()).

    BUGFIX (audit payment gateway lanjutan, Temuan #3C -- revisi): return
    value (`bool`) BARU ditambahkan -- dipakai KHUSUS
    _kirim_notifikasi_wa_pembayaran_booking() di bawah (penanda idempoten
    notifikasi konfirmasi pembayaran) untuk tahu apakah pengiriman
    SUNGGUHAN terkonfirmasi berhasil (True) atau tidak (False, TERMASUK
    kalau digerbang/tidak berlaku -- caller yang keduanya BUTUH tahu).
    Pemanggil LAMA (buat_booking()/batalkan_booking(), dipanggil lewat
    _jalankan_di_belakang() yang mengabaikan return value) TIDAK terdampak
    sama sekali.

    Feature Gating "whatsapp_reminder" (AUDIT "fitur hardcode di
    Superadmin"): SATU pengecualian sengaja dari aturan "business logic
    tidak tahu apa-apa soal billing" (feature_access.py/auth.py::
    require_feature() biasanya dipasang di lapisan router) -- titik pemicu
    notifikasi ini MURNI di dalam booking_db.py sendiri (dipanggil dari
    tengah buat_booking()/verifikasi_pembayaran()/batalkan_booking(), bukan
    endpoint router tunggal), tidak ada satu titik router yang bisa
    menggerbang di granularitas yang sama tanpa mengubah alur booking utama.
    Dicek di sini SEBELUM try/except best-effort di bawah (bukan di
    dalamnya) supaya tenant tanpa fitur ini TIDAK tercatat sebagai
    "percobaan gagal" di mana pun -- murni tidak pernah mencoba sama sekali,
    sama seperti token Fonnte kosong."""
    # FITUR Booking Mandiri (PERMINTAAN Owner): "untuk pesan WhatsApp
    # Fonte, tidak berlaku untuk booking mandiri baik kasir input WA
    # maupun tidak" -- SATU titik blokir (bukan ditempel di tiap
    # pemanggil: buat_booking()/verifikasi_pembayaran()/batalkan_booking()/
    # terima_booking(), total 4 jalur) supaya booking sumber="kasir_mandiri"
    # TIDAK PERNAH memicu Fonte di jalur apa pun, sekarang maupun jalur
    # baru di masa depan yang lupa menambahkan guard sendiri-sendiri.
    #
    # REVISI (PERMINTAAN Owner): "booking mandiri metode pembayaran qris
    # juga mengirimkan pesan seperti booking online" -- dibuka KHUSUS untuk
    # booking QRIS (baik QRIS statis manual metode_pembayaran=="qris",
    # maupun QRIS dinamis lewat gateway/channel=="qris"), dan KHUSUS jenis
    # pesan "reminder_qris" (sudah digerbang metode_pembayaran=="qris" oleh
    # pemanggilnya sendiri -- lihat buat_booking()/terima_booking() di
    # atas), "konfirmasi_pembayaran" (dipanggil utk SEMUA metode dari
    # verifikasi_pembayaran(), jadi perlu dicek is_qris di sini), DAN
    # "pembatalan" (REVISI LAGI, permintaan Owner: booking mandiri QRIS
    # yang dibatalkan karena tidak kunjung dibayar SEHARUSNYA tetap
    # memberi tahu customer, sama seperti booking online -- sebelumnya
    # jenis ini selalu diblokir total untuk Booking Mandiri tanpa
    # pengecualian), DAN "reminder_gateway" (REVISI LAGI: setara
    # reminder_qris tapi untuk booking metode Payment Gateway, lihat
    # whatsapp_templates.py -- gerbang is_qris di bawah TETAP berlaku,
    # jadi booking mandiri channel VA masih TIDAK dapat pesan ini, HANYA
    # channel QRIS dinamis, konsisten "khusus QRIS saja" sejak awal).
    # "booking_luar_jam_operasional" & metode selain QRIS TETAP diblokir
    # total untuk Booking Mandiri, sesuai keputusan awal.
    if booking.get("sumber") == "kasir_mandiri":
        metode = booking.get("metode_pembayaran")
        is_qris = metode == "qris" or (metode == "gateway" and booking.get("gateway_channel") == "qris")
        if jenis not in ("reminder_qris", "reminder_gateway", "konfirmasi_pembayaran", "pembatalan") or not is_qris:
            return False
    tenant_id = booking.get("tenant_id")
    import feature_access  # import lokal: hindari import siklik (feature_access.py -> database.py)
    # REVISI Work #2 (Superadmin Package Permission Tree): kode fitur
    # "whatsapp_reminder" tersendiri DIHAPUS -- diwakili root key pohon
    # yang sama dipakai Role (izin_whatsapp_lihat, lihat permissions.py).
    if tenant_id is None or not feature_access.tenant_has_menu_access(tenant_id, "izin_whatsapp_lihat"):
        return False
    try:
        nama_toko = pengaturan_identitas.get_identitas(tenant_id=tenant_id).get("nama_barbershop") or "Kami"
        template_text = whatsapp_service.get_templates(tenant_id=tenant_id).get(jenis)
        # FITUR Link Cek Status Booking Langsung (PERMINTAAN Owner): link
        # disisipkan ke SEMUA pesan lewat placeholder {link_status} (lihat
        # whatsapp_templates.py) -- SATU titik pembuatan link di sini,
        # bukan di tiap jenis pesan, supaya konsisten & otomatis ikut kalau
        # ada jenis pesan baru di masa depan. "best effort" juga -- gagal
        # membentuk link (tenant belum punya booking_slug, dll) TIDAK
        # BOLEH menggagalkan pengiriman pesan itu sendiri, placeholder
        # cukup jadi string kosong (lihat whatsapp_templates.render()).
        link_status = None
        try:
            import tenant_db  # import lokal: hindari import siklik
            tenant = tenant_db.get_tenant(tenant_id)
            booking_url = tenant_db.get_booking_url(tenant) if tenant else None
            if booking_url:
                token = get_atau_buat_status_token(booking["id"])
                if token:
                    link_status = f"{booking_url}/status/{token}"
        except Exception as e:
            logger.error("Link status booking #%s GAGAL dibentuk: %s: %s", booking.get("id"), type(e).__name__, e)
        pesan = whatsapp_templates.render(jenis, booking, nama_toko, template_text, link_status=link_status)
        # PERMINTAAN Owner (REVISI: "pastikan Baileys berhasil, jangan
        # lempar ke Fonnte" -- lihat docstring whatsapp_service.py): provider
        # Baileys sekarang retry sendiri sampai PERCOBAAN_MAKS habis, TANPA
        # fallback Fonnte apa pun -- fungsi ini tidak perlu tahu detail itu.
        terkirim, baileys_msg_id = whatsapp_service.kirim_whatsapp_dengan_id(
            booking["customer_whatsapp"], pesan, tenant_id=tenant_id)
        # BUGFIX (laporan Owner: "pesan WA yang dikirim dari toko ke
        # customer tidak muncul di Live Chat, yang muncul hanya chat dari
        # customer"): notifikasi booking otomatis ini SELALU lewat jalur
        # terpisah dari kotak balas Live Chat (pages/live_chat.js ->
        # routers/live_chat.py::kirim_balasan(), yang SUDAH menyimpan
        # pesannya sendiri lewat simpan_pesan_teks_keluar() di bawah) --
        # jadi tidak pernah tercatat ke live_chat_pesan sama sekali.
        # Disimpan juga di sini (best-effort, SAMA seperti kirim_whatsapp()
        # di atasnya -- gagal simpan TIDAK BOLEH menggagalkan apa pun)
        # supaya SEMUA pesan keluar ke customer (bukan cuma balasan manual)
        # tampil di satu thread Live Chat yang sama. normalisasi_nomor_wa()
        # WAJIB disamakan dengan format yang dikirim webhook Fonnte (lihat
        # docstring fungsi itu) -- tanpa ini, nomor yang sama bisa kebentuk
        # jadi 2 "kontak" berbeda (satu dari sini, satu dari webhook).
        #
        # BUGFIX LANJUTAN (laporan Owner: notifikasi booking tercatat 2-3x
        # di Live Chat untuk tenant provider Baileys, padahal WhatsApp ASLI
        # cuma menerima SATU pesan): SEBELUMNYA baris ini disimpan TANPA
        # baileys_msg_id (kirim_whatsapp() lama cuma mengembalikan bool) --
        # kalau providernya Baileys, pesan yang BARU SAJA dikirim di sini
        # SELALU ikut "ter-echo" balik lewat socket Baileys sendiri (sock
        # melihat SEMUA pesan keluar, lihat baileys-service/index.js::
        # messages.upsert) dan dilaporkan ULANG ke routers/live_chat_baileys.
        # py::lapor_pesan() -- TANPA ID yang cocok, event echo itu tidak
        # bisa dikenali "sudah tercatat", jadi SELALU disimpan LAGI jadi
        # baris KEDUA (celah desain, pasti terjadi, bukan cuma race). Dengan
        # baileys_msg_id disertakan DI SINI, event echo yang menyusul akan
        # match lewat baileys_msg_id_sudah_tersimpan() dan dilewati.
        if terkirim:
            try:
                live_chat_db.simpan_pesan_teks_keluar(
                    tenant_id, whatsapp_service.normalisasi_nomor_wa(booking["customer_whatsapp"]), pesan,
                    baileys_msg_id)
            except Exception as e:
                logger.error("Gagal menyimpan notifikasi booking #%s ke Live Chat: %s: %s",
                             booking.get("id"), type(e).__name__, e)
        return terkirim
    except Exception as e:
        logger.error("Notifikasi WhatsApp booking #%s GAGAL disiapkan: %s: %s", booking.get("id"), type(e).__name__, e)
        return False


def _kirim_notifikasi_push_booking_baru(booking: dict):
    """FITUR Notifikasi Push: dipanggil dari buat_booking() di bawah --
    "best effort" sama persis _kirim_notifikasi_wa_booking() di atas, TIDAK
    PERNAH melempar exception maupun menggagalkan booking utamanya kalau
    push gagal/belum dikonfigurasi Owner (lihat push_service.IS_ENABLED).
    DUA audiens, DUA percobaan TERPISAH (satu gagal tidak menggagalkan yang
    lain):
    1. Role admin/staff (yang mengelola menu Booking) -- audiens SAMA
       seperti badge/suara "Booking Baru" yang sudah ada (booking_notif.js).
    2. PERMINTAAN Owner: barber yang kebagian booking ini JUGA diberi tahu
       lewat akun login barber-nya sendiri (kirim_ke_barber() -- TIDAK ada
       efek apa pun kalau barber ybs belum punya akun login/belum
       mengaktifkan notifikasi push sendiri, lihat push_db.
       get_subscriptions_untuk_barber())."""
    tenant_id = booking.get("tenant_id")
    try:
        push_service.kirim_ke_role(
            tenant_id, ["admin", "staff"],
            title="Booking Baru",
            body=f"{booking.get('customer_nama') or 'Customer'} booking {booking.get('tanggal')} {booking.get('jam_mulai')}.",
            url="/app/#/booking",
            # FITUR Auto-Refresh Booking via Push: `jenis` diteruskan ke payload
            # push (lihat push_service.py) supaya service-worker.js bisa
            # merelai postMessage KHUSUS untuk push jenis ini ke tab yang
            # terbuka -- app.js lalu memanggil MugenBookingNotif.refreshNow()
            # + render ulang halaman Booking kalau sedang dibuka, TANPA
            # menambah polling/timer jaringan apa pun (murni reaksi atas push
            # yang memang sudah dikirim backend saat booking baru masuk).
            jenis="booking_baru",
            # PERMINTAAN Owner (suntik diam-diam ke List Booking): kirim
            # baris booking LENGKAP (hasil get_booking(), lihat pemanggil
            # fungsi ini) apa adanya -- frontend (pages/booking.js::
            # refreshDiamDiam()) menyuntikkannya langsung ke tabel yang
            # sedang tampil TANPA fetch ulang. Lihat catatan panjang di
            # push_service.py soal batas ukuran payload.
            data=booking,
        )
    except Exception as e:
        logger.error("Notifikasi push booking #%s (role admin/staff) GAGAL disiapkan: %s: %s",
                      booking.get("id"), type(e).__name__, e)
    try:
        barber_id = booking.get("barber_id")
        if barber_id is not None:
            # PERMINTAAN Owner (lama, TETAP berlaku): nomor WhatsApp
            # customer TIDAK ditampilkan ke akun Barber -- lihat
            # routers/booking.py::booking_saya() yang juga membuang field
            # ini dari respons GET /api/booking/mine. Buang juga di sini
            # SEBELUM diteruskan sebagai payload push ke barber ybs.
            booking_utk_barber = dict(booking)
            booking_utk_barber.pop("customer_whatsapp", None)
            push_service.kirim_ke_barber(
                barber_id,
                title="Booking Baru",
                body=f"{booking.get('customer_nama') or 'Customer'} booking Anda {booking.get('tanggal')} {booking.get('jam_mulai')}.",
                url="/app/#/booking",
                jenis="booking_baru",
                data=booking_utk_barber,
            )
    except Exception as e:
        logger.error("Notifikasi push booking #%s (barber ybs) GAGAL disiapkan: %s: %s",
                      booking.get("id"), type(e).__name__, e)


def _kirim_notifikasi_push_booking_berubah(booking: dict, judul: str, deskripsi: str):
    """FITUR Auto-Refresh Booking List via Push, LANJUTAN booking_baru
    (PERMINTAAN Owner, lewat diskusi "hilangkan loading penuh Booking
    List"): push "booking_baru" HANYA menutupi booking BARU -- Verifikasi,
    Batalkan, dan Reschedule (lihat pemanggil fungsi ini) TIDAK PERNAH
    memberi tahu device lain sama sekali sebelum ini, satu-satunya cara
    device lain tahu statusnya berubah adalah fetch ulang manual (pindah
    menu lalu balik). Pola best-effort SAMA PERSIS
    _kirim_notifikasi_push_booking_baru() -- TIDAK PERNAH melempar/
    menggagalkan operasi booking utamanya, HANYA audiens admin/staff
    (BUKAN barber ybs -- fitur ini lahir dari pengalaman Owner/Admin di
    menu Booking List, di luar scope untuk diperluas ke sisi Barber).
    `jenis="booking_berubah"` dipakai app.js/service-worker.js membedakan
    dari "booking_baru" -- relay & suntik upsert-by-id di frontend SAMA,
    lihat pages/booking.js::terapkanPushBookingList().

    BUGFIX (audit notifikasi pembayaran lanjutan): return value (`bool`)
    BARU ditambahkan -- dipakai KHUSUS
    _kirim_notifikasi_push_pembayaran_booking() di bawah (penanda idempoten
    notifikasi pembayaran, pola SAMA PERSIS _kirim_notifikasi_wa_booking())
    untuk tahu apakah push SUNGGUHAN terkirim ke MINIMAL satu device (True)
    atau tidak (False, TERMASUK exception/VAPID belum dikonfigurasi/tidak
    ada yang subscribe). Pemanggil LAMA (buat_booking()/batalkan_booking()/
    reschedule_booking(), lewat _jalankan_di_belakang() yang mengabaikan
    return value) TIDAK terdampak sama sekali."""
    tenant_id = booking.get("tenant_id")
    try:
        terkirim = push_service.kirim_ke_role(
            tenant_id, ["admin", "staff"],
            title=judul,
            body=f"{booking.get('customer_nama') or 'Customer'} -- {deskripsi} ({booking.get('tanggal')} {booking.get('jam_mulai')}).",
            url="/app/#/booking",
            jenis="booking_berubah",
            data=booking,
        )
        return terkirim > 0
    except Exception as e:
        logger.error("Notifikasi push booking_berubah #%s GAGAL disiapkan: %s: %s",
                      booking.get("id"), type(e).__name__, e)
        return False


def _kirim_notifikasi_wa_pembayaran_booking(booking_id: int):
    """BUGFIX (audit payment gateway lanjutan, Temuan #3C -- REVISI): titik
    SATU-SATUNYA yang boleh menulis notifikasi_wa_pembayaran_terkirim_at --
    dipanggil LEWAT _jalankan_di_belakang() dari verifikasi_pembayaran()
    SETIAP kali (bukan cuma transisi pertama), dan fungsi INI SENDIRI yang
    memutuskan perlu kirim atau tidak berdasarkan state TERBARU di DB
    (bukan snapshot booking basi dari closure pemanggil).

    Klaim (CAS `WHERE notifikasi_wa_pembayaran_terkirim_at IS NULL`) DAN
    percobaan pengiriman terjadi DI DALAM fungsi yang SAMA, berurutan --
    beda dari revisi sebelumnya yang menulis klaim di verifikasi_pembayaran()
    SEBELUM memanggil fungsi pengirim sama sekali (celah: proses mati
    tepat setelah klaim tertulis tapi SEBELUM thread pengirim sempat
    jalan -- notifikasi hilang selamanya, retry berikutnya mengira sudah
    terkirim). Sekarang:
    - Kalau proses mati SEBELUM fungsi ini sempat dipanggil/jalan sama
      sekali (restart Render dkk) -- kolom TETAP NULL, retry berikutnya
      (webhook/cascade duplikat) memanggil fungsi ini lagi dan BENAR-BENAR
      mencoba kirim.
    - Kalau klaim berhasil TAPI pengiriman gagal (whatsapp_service.
      kirim_whatsapp_dengan_id() return False -- Fonnte menolak/token
      kosong/dll) -- klaim DILEPAS (dikembalikan NULL) supaya retry
      berikutnya mencoba lagi, BUKAN dianggap selesai selamanya.
    - Kalau klaim GAGAL (sudah ada baris lain yang mengklaim/berhasil
      lebih dulu) -- fungsi ini berhenti tanpa mengirim apa pun, mencegah
      WA terkirim dobel ke customer."""
    booking = get_booking(booking_id)
    if booking is None or booking["status_pembayaran"] != "terverifikasi":
        return
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE bookings SET notifikasi_wa_pembayaran_terkirim_at = ? "
            "WHERE id = ? AND notifikasi_wa_pembayaran_terkirim_at IS NULL",
            (now, booking_id),
        )
        menang_klaim = cur.rowcount > 0
    if not menang_klaim:
        return
    terkirim = _kirim_notifikasi_wa_booking(booking, "konfirmasi_pembayaran")
    if not terkirim:
        with get_conn() as conn:
            conn.execute(
                "UPDATE bookings SET notifikasi_wa_pembayaran_terkirim_at = NULL "
                "WHERE id = ? AND notifikasi_wa_pembayaran_terkirim_at = ?",
                (booking_id, now),
            )


def _kirim_notifikasi_push_pembayaran_booking(booking_id: int):
    """Padanan push dari _kirim_notifikasi_wa_pembayaran_booking() di atas
    (lihat docstring itu untuk alasan lengkap pola klaim+kirim+lepas-kalau-
    gagal) -- kolom TERPISAH (notifikasi_push_pembayaran_terkirim_at),
    sengaja TIDAK terikat ke keberhasilan WA sama sekali (satu gagal tidak
    boleh menahan yang lain, SESUAI permintaan Owner "pisahkan status WA
    dan push").

    BUGFIX (audit notifikasi pembayaran lanjutan -- celah yang ditemukan:
    push TIDAK PERNAH melepas klaim sama sekali walau gagal total, BEDA
    dari WA di atas yang sudah punya pelepasan klaim -- klaim push yang
    SUDAH terlanjur tertulis tapi pengiriman genuinely gagal/proses mati
    di tengah jalan sebelumnya TIDAK PERNAH dicoba ulang lagi oleh
    pemanggilan verifikasi_pembayaran() berikutnya, mis. retry webhook
    gateway/duplikat). SEKARANG disamakan PERSIS pola WA: klaim DILEPAS
    (dikembalikan NULL) kalau _kirim_notifikasi_push_booking_berubah()
    mengembalikan False (genuinely tidak terkirim ke device mana pun --
    termasuk 0 yang subscribe/VAPID belum dikonfigurasi/exception) supaya
    percobaan BERIKUTNYA (kalau ada) tetap mencoba lagi, BUKAN dianggap
    selesai selamanya."""
    booking = get_booking(booking_id)
    if booking is None or booking["status_pembayaran"] != "terverifikasi":
        return
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE bookings SET notifikasi_push_pembayaran_terkirim_at = ? "
            "WHERE id = ? AND notifikasi_push_pembayaran_terkirim_at IS NULL",
            (now, booking_id),
        )
        menang_klaim = cur.rowcount > 0
    if not menang_klaim:
        return
    terkirim = _kirim_notifikasi_push_booking_berubah(booking, "Booking Terverifikasi", "pembayaran terverifikasi")
    if not terkirim:
        with get_conn() as conn:
            conn.execute(
                "UPDATE bookings SET notifikasi_push_pembayaran_terkirim_at = NULL "
                "WHERE id = ? AND notifikasi_push_pembayaran_terkirim_at = ?",
                (booking_id, now),
            )


# FITUR Sinkronisasi Booking -> Rekap (PERMINTAAN Owner): sejak modul ini
# dibuat, Booking "berdiri sendiri" -- lunas atau tidak, TIDAK PERNAH
# tersambung ke tabel `transaksi` yang dibaca Rekap/Komisi/Slip Gaji
# (docstring modul di atas: "terpisah dari transaksi/komisi/dst").
# rekap_gabungan_db.rebuild_transaksi_pos_booking_barber_hari()
# menyambungkannya -- SEKARANG digabung dengan kontribusi POS (PERMINTAAN
# Owner: satu barber di satu hari yang sama tidak boleh pecah jadi 2 baris
# Rekap kalau dilayani lewat Booking DAN POS sekaligus), lihat
# rekap_gabungan_db.py untuk detail. Fungsi khusus booking yang lama
# (_rebuild_transaksi_booking_barber_hari()) sudah DIHAPUS, gantikan
# dengan pemanggilan langsung ke modul gabungan di titik yang sama persis
# (buat_booking() metode cash, verifikasi_pembayaran(), batalkan_booking(),
# hapus_booking(), reschedule_booking() -- untuk barber+tanggal LAMA *dan*
# BARU) -- idempotent & aman dipanggil berkali-kali.


def buat_booking(barber_id: int, tanggal: str, jam_mulai: str, service_ids: list,
                  customer_nama: str, customer_whatsapp: str, metode_pembayaran: str,
                  catatan: str = None, tenant_id: int = None, sumber: str = "publik") -> dict:
    """FONDASI Multi-Tenant Phase 1: `tenant_id` (resolusi tenant publik,
    lihat routers/booking.py::resolve_tenant_publik()) diverifikasi TEGAS
    terhadap barber_id/service_ids yang dikirim customer -- SATU-SATUNYA
    cara memastikan "customer TIDAK PERNAH bisa booking ke barber/service
    milik toko lain" (persyaratan eksplisit Phase 1), bukan cuma dipercaya
    dari parameter. Baris `bookings` yang tersimpan ikut membawa tenant_id
    ini (kolom langsung, lihat tenant_migrasi.py).

    FITUR Booking Mandiri (PERMINTAAN Owner -- kasir mencatat customer
    walk-in langsung dari menu Booking): `sumber="kasir_mandiri"` (dipanggil
    routers/booking.py::buat_booking_mandiri(), SELALU staff yang sudah
    login, BUKAN endpoint publik) mengubah 2 aturan dibanding sumber
    "publik" default:
    1. Nomor WhatsApp BOLEH kosong (opsional -- kasir yang menangani
       langsung/lewat telepon, TIDAK wajib dicatat) -- TETAP divalidasi
       formatnya kalau DIISI (bukan lolos apa adanya).
    2. `metode_pembayaran` boleh juga "bayar_nanti" (status_pembayaran
       mulai 'menunggu_verifikasi', SAMA seperti qris -- tombol aksinya
       di-relabel "Sudah Bayar" di UI, lihat booking.js, tapi fungsi yang
       dipanggil TETAP verifikasi_pembayaran() yang sama) -- SATU-SATUNYA
       metode yang TIDAK dicek terhadap metode_aktif Superadmin (bukan
       metode pembayaran sungguhan, murni "belum pilih, bayar nanti").

    `sumber` ikut disimpan ke kolom `bookings.sumber` (lihat
    booking_sumber_migrasi.py) -- dibaca _kirim_notifikasi_wa_booking()
    untuk blokir SEMUA notifikasi WhatsApp Fonte milik booking
    kasir_mandiri (baik WA diisi maupun tidak, lihat docstring fungsi
    itu)."""
    pesan = get_booking_settings(tenant_id=tenant_id)
    if not service_ids:
        raise ValueError("Pilih minimal satu service.")
    if not (customer_nama or "").strip():
        raise ValueError(pesan["pesan_nama_kosong"])
    if sumber == "kasir_mandiri":
        if customer_whatsapp and not _whatsapp_valid(customer_whatsapp):
            raise ValueError(pesan["pesan_whatsapp_invalid"])
    elif not _whatsapp_valid(customer_whatsapp):
        raise ValueError(pesan["pesan_whatsapp_invalid"])
    metode_valid_untuk_sumber = METODE_VALID | ({"bayar_nanti"} if sumber == "kasir_mandiri" else set())
    if metode_pembayaran not in metode_valid_untuk_sumber:
        raise ValueError("Metode pembayaran tidak dikenal.")
    if metode_pembayaran != "bayar_nanti":
        metode_aktif = get_payment_settings(tenant_id=tenant_id)["metode_aktif"]
        if metode_pembayaran not in metode_aktif:
            raise ValueError("Metode pembayaran itu sedang tidak aktif.")
    _validasi_tanggal(tanggal)
    _validasi_jam(jam_mulai)

    barber = db.get_barber(barber_id)
    if barber is None or not barber.get("aktif") or (tenant_id is not None and barber.get("tenant_id") != tenant_id):
        raise ValueError("Barber tidak ditemukan atau tidak aktif.")

    # BUGFIX PERFORMA: get_services_by_ids() SATU query utk seluruh
    # service_ids (sebelumnya get_service() satu per satu di loop) --
    # lihat docstring database.py::get_services_by_ids(). Validasi
    # aktif/tenant_id per service TIDAK berubah.
    services_by_id = db.get_services_by_ids(service_ids)
    items = []
    total_harga = 0
    total_durasi = 0
    for sid in service_ids:
        s = services_by_id.get(int(sid))
        if s is None or not s.get("aktif") or (tenant_id is not None and s.get("tenant_id") != tenant_id):
            raise ValueError(f"Service #{sid} tidak ditemukan atau tidak aktif.")
        items.append(s)
        total_harga += int(s["harga"])
        total_durasi += int(s.get("durasi_menit") or 60)

    jam_selesai = _ke_hhmm(_ke_menit(jam_mulai) + total_durasi)
    now = datetime.now().isoformat(timespec="seconds")

    # Format Baru Nomor Transaksi Booking + Pesan Otomatis Berdasarkan Jam
    # Operasional Tenant (permintaan Owner): KEDUANYA harus dihitung dari
    # waktu AKTUAL saat customer menekan/menjalankan proses booking (momen
    # baris ini dibuat), BUKAN jam appointment yang dipilih -- WAJIB
    # _sekarang_wib() (BUKAN `now`/datetime.now() polos di atas, yang
    # mengikuti zona waktu server/Render, defaultnya UTC, lihat catatan
    # panjang WIB di atas modul ini) supaya perbandingan terhadap
    # jam_buka/jam_tutup (selalu jam dinding WIB) benar apa pun zona waktu
    # host server-nya.
    sekarang_wib = _sekarang_wib()
    nama_tenant = None
    if tenant_id is not None:
        import tenant_db  # import lokal: hindari import siklik
        t = tenant_db.get_tenant(tenant_id)
        nama_tenant = t["nama_barbershop"] if t else None
    # `nomor_transaksi` TETAP None kalau nama_tenant tidak diketahui (mis.
    # tenant_id=None, jalur non-multi-tenant lama) -- kolom NULL berarti
    # frontend jatuh ke rumus lama (MugenUI.buatNomorTransaksi()), SAMA
    # PERSIS perlakuan untuk booking yang benar-benar dibuat sebelum
    # migrasi ini (lihat nomor_transaksi_booking_migrasi.py).
    nomor_transaksi = (
        _buat_nomor_transaksi_booking(sekarang_wib, tanggal, jam_mulai, nama_tenant)
        if nama_tenant else None
    )
    dibuat_di_luar_jam_operasional = _di_luar_jam_operasional(sekarang_wib, pesan["jam_buka"], pesan["jam_tutup"])
    # Implementasi Payment Gateway & Riwayat Transaksi Multi-Tenant: SEMUA
    # metode (termasuk "gateway") SEKARANG mulai 'menunggu_verifikasi' --
    # SEBELUMNYA "gateway" langsung dianggap 'terverifikasi' begitu wizard
    # publik melapor sendiri (self-report, TANPA verifikasi pembayaran
    # nyata sama sekali). Status pembayaran booking "gateway" HANYA boleh
    # berubah jadi 'terverifikasi' lewat booking_gateway_webhook.py
    # (webhook resmi provider tervalidasi signature), TIDAK PERNAH dari
    # klaim customer/frontend -- lihat routers/booking.py::public_buat_booking()
    # untuk alur checkout gateway (buat transaksi provider SETELAH baris
    # ini dibuat).
    # REVISI PERMINTAAN OWNER (sebelumnya "cash" langsung 'terverifikasi'
    # begitu booking dibuat -- DIUBAH): customer yang booking HARI INI
    # untuk LAYANAN di tanggal mendatang belum tentu benar-benar datang
    # (bisa batal/tidak datang), jadi uang Cash belum tentu diterima --
    # SEMUA metode (termasuk cash) sekarang mulai 'menunggu_verifikasi',
    # Kasir/Admin WAJIB klik "Sudah Bayar"/"Verifikasi" (verifikasi_pembayaran()
    # di bawah, tombol sudah ada & generik di booking.js, tidak perlu
    # tombol baru) begitu customer BENAR-BENAR membayar fisik di toko --
    # konsisten dengan skema rekonsiliasi pembayaran booking (tanggal
    # PEMBAYARAN diterima vs tanggal LAYANAN, lihat pos_db.
    # get_transaksi_hari_ini()/get_booking_terverifikasi_by_tanggal_bayar()
    # di bawah).
    status_pembayaran_awal = "menunggu_verifikasi"
    # FITUR Unread Row Highlight (List Booking Owner/Admin, lihat
    # booking_dilihat_migrasi.py): sumber="kasir_mandiri" DIANGGAP sudah
    # dilihat SEJAK DIBUAT -- staff sendiri yang menginputnya saat itu
    # juga (PERMINTAAN Owner: booking Booking Mandiri tidak perlu
    # di-highlight). sumber="publik" (customer self-booking, TERMASUK
    # metode "gateway") mulai dari 0/belum dilihat, ditandai dilihat lewat
    # tandai_booking_dilihat() di bawah.
    dilihat_awal = 1 if sumber == "kasir_mandiri" else 0

    # BUGFIX (audit, race condition): validasi ketersediaan slot + INSERT
    # booking dikunci BERSAMA per (barber_id, tanggal) -- lihat catatan
    # _kunci_slot_booking() di atas. Sebelumnya dua langkah terpisah tanpa
    # penguncian apa pun, membuka celah dua customer booking slot yang sama
    # nyaris bersamaan lolos validasi berdua-duanya.
    with _kunci_slot_booking(barber_id, tanggal):
        _validasi_slot_tersedia(barber_id, tanggal, jam_mulai, total_durasi, tenant_id=tenant_id)
        with get_conn() as conn:
            cur = conn.execute(
                "INSERT INTO bookings (barber_id, tanggal, jam_mulai, jam_selesai, customer_nama, "
                "customer_whatsapp, customer_whatsapp_normalized, total_harga, total_durasi_menit, metode_pembayaran, "
                "status_pembayaran, status_booking, catatan, created_at, tenant_id, nomor_transaksi, sumber, dilihat, "
                "status_token) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?, ?, ?, ?, ?, ?, ?)",
                (barber_id, tanggal, jam_mulai, jam_selesai, customer_nama.strip(),
                 (customer_whatsapp or "").strip(), _normalisasi_whatsapp(customer_whatsapp) or None,
                 total_harga, total_durasi, metode_pembayaran,
                 status_pembayaran_awal, (catatan or "").strip() or None, now, tenant_id, nomor_transaksi, sumber,
                 dilihat_awal, secrets.token_urlsafe(16)),
            )
            booking_id = cur.lastrowid
            for s in items:
                conn.execute(
                    "INSERT INTO booking_items (booking_id, service_id, nama_service, harga, durasi_menit) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (booking_id, s["id"], s["nama"], s["harga"], int(s.get("durasi_menit") or 60)),
                )
    booking_baru = get_booking(booking_id)
    # FITUR Sinkronisasi Booking -> Rekap: SEMUA metode (termasuk cash,
    # lihat REVISI status_pembayaran_awal di atas) sekarang SELALU mulai
    # 'menunggu_verifikasi' di sini -- sinkronisasi ke Rekap jadi SELALU
    # lewat verifikasi_pembayaran() (satu-satunya titik, tidak ada lagi
    # pengecualian cash langsung lunas di sini).
    # Pesan Otomatis Berdasarkan Jam Operasional Tenant: `dibuat_di_luar_jam_operasional`
    # field TRANSIEN, HANYA dipakai layar konfirmasi wizard booking publik
    # tepat setelah booking ini dibuat (book_public.js::renderConfirmed())
    # -- SENGAJA TIDAK disimpan ke kolom apa pun (tidak perlu dibaca ulang
    # di lain waktu, beda dari nomor_transaksi yang memang harus
    # persisten). `jam_buka` JUGA transien -- HANYA dipakai mengisi
    # placeholder {jam_buka} template WhatsApp "Booking di Luar Jam
    # Operasional" di bawah (whatsapp_templates.py::render()).
    booking_baru["dibuat_di_luar_jam_operasional"] = dibuat_di_luar_jam_operasional
    booking_baru["jam_buka"] = pesan["jam_buka"]
    # FITUR Notifikasi WhatsApp Otomatis Booking: HANYA metode "qris" (QRIS
    # offline yang di-upload Owner, customer scan sendiri) yang butuh
    # reminder segera bayar -- metode lain (cash/transfer dibayar langsung
    # di tempat/rekening, "gateway" dapat pesan sendiri lewat
    # verifikasi_pembayaran() begitu Faspay konfirmasi sukses).
    if metode_pembayaran == "qris":
        _jalankan_di_belakang(_kirim_notifikasi_wa_booking, booking_baru, "reminder_qris")
    # Pesan Otomatis Berdasarkan Jam Operasional Tenant: TAMBAHAN (bukan
    # pengganti) notifikasi di atas -- dikirim untuk SEMUA metode
    # pembayaran begitu booking dibuat SAAT toko sedang di luar jam
    # operasional (permintaan Owner: "juga ingin ada pesan WhatsApp" untuk
    # kasus ini, bisa diedit lewat Setting > WhatsApp seperti template lain).
    if dibuat_di_luar_jam_operasional:
        _jalankan_di_belakang(_kirim_notifikasi_wa_booking, booking_baru, "booking_luar_jam_operasional")
    _jalankan_di_belakang(_kirim_notifikasi_push_booking_baru, booking_baru)
    return booking_baru


def _perkaya_status_gateway(booking: dict):
    """Implementasi Payment Gateway & Riwayat Transaksi Multi-Tenant:
    tambahkan field gateway_status/gateway_channel/gateway_transaction_id/
    gateway_reference_id/gateway_paid_at dari transaksi Payment Gateway
    TERBARU milik booking ini (null kalau bukan booking metode "gateway",
    atau belum ada percobaan checkout sama sekali) -- TIDAK mengubah kolom
    bookings.status_pembayaran yang sudah ada, murni field TAMBAHAN untuk
    tampilan status 7-state yang lebih rinci (Daftar/Detail Booking)."""
    booking["gateway_transaksi_id"] = None
    booking["gateway_status"] = None
    booking["gateway_channel"] = None
    booking["gateway_transaction_id"] = None
    booking["gateway_reference_id"] = None
    booking["gateway_paid_at"] = None
    # Migrasi Faspay SNAP Advance: id tabel SNAP beda dari
    # booking_payment_transactions, discriminator eksplisit supaya
    # pemanggil (mis. endpoint detail/cek-ulang) tahu tabel mana yang
    # dirujuk gateway_transaksi_id -- lihat routers/booking.py.
    booking["gateway_provider"] = None
    if booking.get("metode_pembayaran") != "gateway":
        return
    transaksi = booking_gateway_db.get_transaksi_terkini_untuk_booking(booking["id"])
    if transaksi is not None:
        booking["gateway_provider"] = "xpress"
        booking["gateway_transaksi_id"] = transaksi["id"]
        booking["gateway_status"] = transaksi["status_pembayaran"]
        booking["gateway_channel"] = transaksi["channel_pembayaran"]
        booking["gateway_transaction_id"] = transaksi["transaction_id_provider"]
        booking["gateway_reference_id"] = transaksi["reference_id_provider"]
        booking["gateway_paid_at"] = transaksi["paid_at"]
        return
    # Xpress v4 tidak menemukan apa pun -- coba SNAP Advance (booking baru
    # pasca migrasi checkout gateway ke SNAP, lihat routers/booking.py::
    # public_buat_booking()).
    transaksi_snap = snap_payment_db.get_transaksi_terkini_untuk_booking(booking["id"])
    if transaksi_snap is None:
        return
    booking["gateway_provider"] = "snap_advance"
    booking["gateway_transaksi_id"] = transaksi_snap["id"]
    booking["gateway_status"] = _SNAP_STATUS_KE_VOCAB_GATEWAY.get(transaksi_snap["status"], transaksi_snap["status"])
    booking["gateway_channel"] = transaksi_snap["channel"]
    booking["gateway_transaction_id"] = transaksi_snap["provider_transaction_id"]
    booking["gateway_reference_id"] = transaksi_snap["payment_reference"]
    booking["gateway_paid_at"] = transaksi_snap["paid_at"]


def get_booking(booking_id: int):
    with get_conn() as conn:
        row = conn.execute(
            "SELECT bk.*, b.nama AS nama_barber FROM bookings bk "
            "JOIN barbers b ON b.id = bk.barber_id WHERE bk.id = ?",
            (booking_id,),
        ).fetchone()
        if row is None:
            return None
        booking = dict(row)
        items = conn.execute(
            "SELECT service_id, nama_service, harga, durasi_menit FROM booking_items WHERE booking_id = ?",
            (booking_id,),
        ).fetchall()
        booking["items"] = [dict(i) for i in items]
        booking["daftar_service"] = ", ".join(i["nama_service"] for i in items)
        booking["is_advance_booking"] = _is_advance_booking(booking["created_at"], booking["tanggal"])
        _perkaya_status_gateway(booking)
        return booking


def get_booking_ringkas_batch(booking_ids: list) -> dict:
    """BUGFIX PERFORMA (audit "susuri menyeluruh" -- "N+1 query di Riwayat
    Transaksi Gateway"): routers/booking.py::_terjemahkan_transaksi_snap_ke_gateway()
    dipanggil SEKALI PER BARIS transaksi SNAP (list_transaksi_gateway(),
    bisa ribuan baris untuk tenant yang sudah lama jalan), dan sebelumnya
    memanggil get_booking(booking_id) PENUH (header + items + enrichment
    status gateway lewat _perkaya_status_gateway(), yang sama sekali TIDAK
    dipakai di sana -- hanya nomor_transaksi/customer_nama/nama_barber/
    daftar_service yang diambil) -- SATU get_booking() saja ~4-6 query,
    dikali ribuan baris jadi ribuan query per buka halaman.

    Fungsi ini mengambil HANYA keempat field itu, untuk SEMUA booking_ids
    SEKALIGUS lewat 2 query total (bukan 2 query PER booking) -- return
    dict {booking_id: {"nomor_transaksi", "customer_nama", "nama_barber",
    "daftar_service"}}, booking_id yang tidak ditemukan tidak ikut jadi
    key (caller pakai .get(id) dengan fallback None, pola sama seperti
    get_transaksi_terkini_untuk_booking_batch())."""
    ids = list({bid for bid in booking_ids if bid is not None})
    if not ids:
        return {}
    placeholder = ", ".join("?" for _ in ids)
    with get_conn() as conn:
        headers = conn.execute(
            f"SELECT bk.id, bk.nomor_transaksi, bk.customer_nama, b.nama AS nama_barber "
            f"FROM bookings bk JOIN barbers b ON b.id = bk.barber_id WHERE bk.id IN ({placeholder})",
            ids,
        ).fetchall()
        items = conn.execute(
            f"SELECT booking_id, nama_service FROM booking_items WHERE booking_id IN ({placeholder}) ORDER BY id",
            ids,
        ).fetchall()
    layanan_per_booking = {}
    for i in items:
        layanan_per_booking.setdefault(i["booking_id"], []).append(i["nama_service"])
    hasil = {}
    for h in headers:
        hasil[h["id"]] = {
            "nomor_transaksi": h["nomor_transaksi"], "customer_nama": h["customer_nama"],
            "nama_barber": h["nama_barber"],
            "daftar_service": ", ".join(layanan_per_booking.get(h["id"], [])),
        }
    return hasil


def tandai_booking_dilihat(booking_id: int) -> dict:
    """FITUR Unread Row Highlight (List Booking Owner/Admin, lihat
    booking_dilihat_migrasi.py): dipanggil endpoint POST /{id}/tandai-dilihat
    -- frontend (pages/booking.js) memanggilnya begitu staff klik salah satu
    tombol aksi (Verifikasi/Batalkan/Reschedule) ATAU klik barisnya langsung
    (KHUSUS booking metode "gateway", tidak ada tombol Verifikasi untuk
    ditekan). Status "dilihat" BERSAMA untuk semua staff/Owner (bukan per
    akun) -- lihat catatan lengkap di migrasi. UPDATE idempotent (aman
    dipanggil berkali-kali walau sudah dilihat sebelumnya)."""
    with get_conn() as conn:
        conn.execute("UPDATE bookings SET dilihat = 1 WHERE id = ?", (booking_id,))
    return get_booking(booking_id)


def matikan_notifikasi_suara_booking(booking_id: int) -> dict:
    """FITUR Matikan Notifikasi Suara per-Booking (lihat booking_notif_
    dimatikan_migrasi.py): dipanggil endpoint POST /{id}/matikan-
    notifikasi-suara -- frontend (pages/booking.js) memanggilnya begitu
    staff klik "No. Transaksi" booking yang masih menunggu verifikasi.
    Permanen & BERSAMA untuk semua staff/Owner (bukan per akun, SAMA
    seperti dilihat) -- tidak ada jalur "nyalakan lagi". UPDATE idempotent
    (aman dipanggil berkali-kali)."""
    with get_conn() as conn:
        conn.execute("UPDATE bookings SET notif_suara_dimatikan = 1 WHERE id = ?", (booking_id,))
    return get_booking(booking_id)


def tanggal_wib_dari_timestamp(ts: str | None) -> str | None:
    """Konversi timestamp `datetime.now().isoformat()` POLOS (waktu server,
    default UTC di Render, BUKAN WIB -- lihat catatan panjang di
    _is_advance_booking() di atas) ke tanggal WIB (`'YYYY-MM-DD'`) --
    dipakai get_booking_terverifikasi_by_tanggal_bayar()/pos_db.
    get_transaksi_hari_ini() untuk membandingkan tanggal PEMBAYARAN
    diterima (bukan tanggal layanan) secara akurat, pola konversi SAMA
    PERSIS _is_advance_booking(). None kalau ts kosong/tidak valid."""
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts).replace(tzinfo=ZoneInfo("UTC")).astimezone(WIB).date().isoformat()
    except (TypeError, ValueError):
        return None


def get_booking_terverifikasi_by_tanggal_bayar(tenant_id: int, tanggal_bayar: str) -> list:
    """FITUR Rekonsiliasi Pembayaran Booking (PERMINTAAN Owner): daftar
    booking terverifikasi yang PEMBAYARANNYA diterima pada tanggal_bayar
    ini (WIB), APA PUN tanggal LAYANANNYA -- dipakai pos_db.
    get_transaksi_hari_ini() untuk menghitung "Rincian Pembayaran Hari
    Ini"/Total Keseluruhan berdasarkan uang yang BENERAN diterima hari
    itu, BUKAN tanggal layanan -- supaya rekonsiliasi kas/settlement
    QRIS-Gateway harian akurat walau ada booking yang dibayar di muka
    untuk layanan di tanggal lain (lihat tanggal_wib_dari_timestamp()
    untuk alasan konversi WIB eksplisit).

    Query SQL di bawah cuma PRE-FILTER kasar (tanggal_bayar -1/+1 hari,
    mencakup kemungkinan pergeseran akibat selisih zona waktu server vs
    WIB) -- filter PRESISI-nya (konversi WIB per-baris) dilakukan di
    Python."""
    batas = date.fromisoformat(tanggal_bayar)
    awal = (batas - timedelta(days=1)).isoformat()
    akhir = (batas + timedelta(days=1)).isoformat()
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT bk.*, b.nama AS nama_barber FROM bookings bk JOIN barbers b ON b.id = bk.barber_id "
            "WHERE bk.tenant_id = ? AND bk.status_pembayaran = 'terverifikasi' AND bk.status_booking = 'aktif' "
            "AND bk.pembayaran_diterima_at IS NOT NULL "
            "AND substr(bk.pembayaran_diterima_at, 1, 10) BETWEEN ? AND ?",
            (tenant_id, awal, akhir),
        ).fetchall()]
    return [r for r in rows if tanggal_wib_dari_timestamp(r["pembayaran_diterima_at"]) == tanggal_bayar]


def get_booking_list(barber_id: int = None, tahun: int = None, bulan: int = None,
                      tanggal: str = None, dari_tanggal: str = None,
                      status_booking: str = None, tenant_id: int = None,
                      limit: int = None) -> list:
    q = """SELECT bk.*, b.nama AS nama_barber FROM bookings bk
           JOIN barbers b ON b.id = bk.barber_id WHERE 1=1"""
    params = []
    if barber_id is not None:
        q += " AND bk.barber_id = ?"; params.append(barber_id)
    if tenant_id is not None:
        q += " AND bk.tenant_id = ?"; params.append(tenant_id)
    # BUGFIX PERFORMA: lihat catatan lengkap di database.py::get_transaksi_list().
    if tahun is not None and bulan is not None:
        q += " AND bk.tanggal >= ? AND bk.tanggal <= ?"
        params.append(f"{tahun:04d}-{bulan:02d}-01"); params.append(f"{tahun:04d}-{bulan:02d}-31")
    elif tahun is not None:
        q += " AND bk.tanggal LIKE ?"; params.append(f"{tahun:04d}-%")
    elif bulan is not None:
        q += " AND bk.tanggal LIKE ?"; params.append(f"%-{bulan:02d}-%")
    if tanggal is not None:
        q += " AND bk.tanggal = ?"; params.append(tanggal)
    # FITUR Booking "Akan Datang" (tampilan kartu operasional Barber, lihat
    # pages/booking.js): tanpa batas atas -- jumlah booking per barber wajar
    # untuk query terbuka ke depan, TIDAK butuh paginasi di tahap ini.
    if dari_tanggal is not None:
        q += " AND bk.tanggal >= ?"; params.append(dari_tanggal)
    if status_booking is not None:
        q += " AND bk.status_booking = ?"; params.append(status_booking)
    # FITUR "Muat Bertahap" Booking List (PERMINTAAN Owner -- "jangan
    # langsung memuat full semua saat refresh/awal login, cukup 10 teratas
    # termasuk booking yang baru masuk, sisanya diam-diam disuntikkan
    # sekaligus (BUKAN satu-satu seperti Rekap)"): `limit` opsional HANYA
    # dipakai jalur cepat ini (lihat routers/booking.py) -- urutannya
    # SENGAJA beda dari query penuh (tanggal+jam_mulai jadwal kunjungan):
    # "10 teratas" di sini berarti 10 yang PALING BARU MASUK ke sistem
    # (created_at DESC, SAMA PERSIS kriteria _urutkanTerbaruDiAtas() di
    # frontend), bukan 10 jadwal kunjungan terdekat.
    if limit is not None:
        q += " ORDER BY bk.created_at DESC, bk.id DESC LIMIT ?"
        params.append(limit)
    else:
        q += " ORDER BY bk.tanggal DESC, bk.jam_mulai DESC"
    with get_conn() as conn:
        headers = [dict(r) for r in conn.execute(q, params).fetchall()]
        if not headers:
            return []
        ids = [h["id"] for h in headers]
        placeholder = ", ".join("?" for _ in ids)
        rows = conn.execute(
            f"SELECT booking_id, nama_service FROM booking_items WHERE booking_id IN ({placeholder})",
            ids,
        ).fetchall()
        per_booking = {}
        for r in rows:
            per_booking.setdefault(r["booking_id"], []).append(r["nama_service"])
        transaksi_per_booking = booking_gateway_db.get_transaksi_terkini_untuk_booking_batch(ids)
        # Migrasi Faspay SNAP Advance: fallback batch, pola SAMA seperti
        # _perkaya_status_gateway() -- lihat catatan di sana.
        transaksi_snap_per_booking = snap_payment_db.get_transaksi_terkini_untuk_booking_batch(ids)
        for h in headers:
            h["daftar_service"] = ", ".join(per_booking.get(h["id"], []))
            h["is_advance_booking"] = _is_advance_booking(h["created_at"], h["tanggal"])
            h["gateway_transaksi_id"] = None
            h["gateway_status"] = None
            h["gateway_channel"] = None
            h["gateway_transaction_id"] = None
            h["gateway_reference_id"] = None
            h["gateway_paid_at"] = None
            h["gateway_provider"] = None
            if h.get("metode_pembayaran") == "gateway":
                transaksi = transaksi_per_booking.get(h["id"])
                if transaksi is not None:
                    h["gateway_provider"] = "xpress"
                    h["gateway_transaksi_id"] = transaksi["id"]
                    h["gateway_status"] = transaksi["status_pembayaran"]
                    h["gateway_channel"] = transaksi["channel_pembayaran"]
                    h["gateway_transaction_id"] = transaksi["transaction_id_provider"]
                    h["gateway_reference_id"] = transaksi["reference_id_provider"]
                    h["gateway_paid_at"] = transaksi["paid_at"]
                else:
                    transaksi_snap = transaksi_snap_per_booking.get(h["id"])
                    if transaksi_snap is not None:
                        h["gateway_provider"] = "snap_advance"
                        h["gateway_transaksi_id"] = transaksi_snap["id"]
                        h["gateway_status"] = _SNAP_STATUS_KE_VOCAB_GATEWAY.get(
                            transaksi_snap["status"], transaksi_snap["status"])
                        h["gateway_channel"] = transaksi_snap["channel"]
                        h["gateway_transaction_id"] = transaksi_snap["provider_transaction_id"]
                        h["gateway_reference_id"] = transaksi_snap["payment_reference"]
                        h["gateway_paid_at"] = transaksi_snap["paid_at"]
        return headers


def hitung_booking_belum_dikonfirmasi(tenant_id: int = None) -> int:
    """REVISI: Notifikasi Booking Baru -- jumlah booking yang masih
    'menunggu_verifikasi' DAN belum dibatalkan (status_booking='aktif').
    Dipakai badge menu Booking + polling notifikasi suara di sisi Admin
    (Depends(require_admin) di router, HANYA Admin yang bisa
    verifikasi/batalkan booking -- lihat routers/booking.py)."""
    q = ("SELECT COUNT(*) AS jumlah FROM bookings WHERE status_pembayaran = 'menunggu_verifikasi' "
         "AND status_booking = 'aktif' AND (notif_suara_dimatikan IS NULL OR notif_suara_dimatikan = 0)")
    params = []
    if tenant_id is not None:
        q += " AND tenant_id = ?"; params.append(tenant_id)
    with get_conn() as conn:
        row = conn.execute(q, params).fetchone()
        return row["jumlah"]


def batalkan_booking(booking_id: int):
    # BUGFIX (lock _kunci_booking, lihat catatan panjang di definisinya):
    # bungkus SELURUH baca-cek-tulis di bawah supaya tidak interleave
    # dengan reschedule_booking()/verifikasi_pembayaran() untuk booking_id
    # yang SAMA dari device lain nyaris bersamaan.
    with _kunci_booking(booking_id):
        booking = get_booking(booking_id)
        if booking is None:
            raise ValueError("Booking tidak ditemukan.")
        # FITUR Notifikasi WhatsApp Otomatis Booking + BUGFIX (audit "susuri
        # menyeluruh" -- notifikasi WA ke customer bisa dobel saat retry
        # webhook): SEBELUMNYA baca status DULU lalu UPDATE adalah DUA langkah
        # terpisah (check-then-act) -- sama seperti celah yang diperbaiki di
        # verifikasi_pembayaran() (lihat docstring-nya) -- klik dobel Admin ATAU
        # retry webhook Faspay (_terapkan_status() di booking_gateway_webhook.py,
        # BENAR berjalan thread terpisah paralel lewat run_in_threadpool) untuk
        # booking yang SAMA bisa SAMA-SAMA membaca "belum dibatalkan" sebelum
        # salah satu menulis -> KEDUANYA mengirim pesan pembatalan. UPDATE
        # sekarang bersyarat `AND status_booking != 'dibatalkan'` (CAS) --
        # cur.rowcount (menang_klaim) menentukan SIAPA yang benar-benar
        # melakukan transisi ini, BUKAN hasil baca sebelumnya.
        with get_conn() as conn:
            cur = conn.execute(
                # FITUR Anti Stale-Push Booking List: `versi` dinaikkan di
                # SETIAP transisi nyata (lihat booking_versi_migrasi.py) --
                # frontend memakainya menolak push "booking_berubah" yang
                # tiba tidak berurutan (lihat pages/booking.js::
                # _perbaruiSemuaCacheBookingList()).
                "UPDATE bookings SET status_booking = 'dibatalkan', versi = versi + 1 "
                "WHERE id = ? AND status_booking != 'dibatalkan'",
                (booking_id,))
            menang_klaim = cur.rowcount > 0
    # BUGFIX (laporan Owner: "customer polling terus menerus walau admin
    # sudah membatalkan booking-nya"): titik ini SEBELUMNYA hanya mengubah
    # bookings.status_booking -- transaksi Payment Gateway (snap_payment_
    # transactions) milik booking ini TIDAK PERNAH ikut ditandai batal kalau
    # masih berstatus CREATED/PENDING saat admin membatalkan manual (BEDA
    # dari pembatalan OTOMATIS 15 menit, yang memang titik mulainya dari
    # transaksi -- lihat batalkan_booking_gateway_kedaluwarsa()). Akibatnya:
    # (1) endpoint publik /snap-status/{payment_reference} yang di-poll
    # customer tiap 3 detik terus membaca status lama transaksi itu (PENDING
    # selamanya, TIDAK PERNAH tahu booking sudah dibatalkan) -- polling
    # browser customer jadi TIDAK PERNAH berhenti sendiri selama tab/halaman
    # itu masih hidup; (2) mekanisme auto-expire 15 menit JUGA ikut berhenti
    # bekerja untuk transaksi ini sejak saat ini (query-nya mensyaratkan
    # status_booking='aktif', yang sudah tidak terpenuhi lagi) -- transaksi
    # ini akan PERMANEN tidak pernah "dibersihkan" tanpa baris di bawah.
    #
    # Perbaikan: tandai transaksi (kalau ada & masih CREATED/PENDING) jadi
    # CANCELLED di SINI juga, lewat snap_payment_db.update_status()
    # LANGSUNG -- BUKAN snap_webhook.terapkan_status_transaksi() (yang
    # men-cascade balik ke sini lewat _cascade_booking() -> batalkan_booking()
    # untuk status FAILED/EXPIRED/CANCELLED, lihat snap_webhook.py -- kalau
    # dipanggil dari sini akan jadi rekursi tak berujung). update_status()
    # sendiri sudah idempoten & TIDAK men-cascade apa pun, aman dipanggil
    # berkali-kali/dari jalur mana pun.
    if menang_klaim:
        transaksi_gateway = snap_payment_db.get_transaksi_terkini_untuk_booking(booking_id)
        if transaksi_gateway is not None and transaksi_gateway["status"] in (
            snap_payment_db.STATUS_CREATED, snap_payment_db.STATUS_PENDING,
        ):
            snap_payment_db.update_status(transaksi_gateway["id"], snap_payment_db.STATUS_CANCELLED, sumber="batalkan_booking_admin")
    # FITUR Sinkronisasi Booking -> Rekap: booking yang dibatalkan harus
    # ikut hilang dari Rekap kalau sebelumnya sudah lunas+tersinkron --
    # rebuild untuk barber+tanggal booking ini (otomatis mengecualikan
    # baris ini karena status_booking sudah bukan 'aktif' lagi).
    if booking["status_pembayaran"] == "terverifikasi":
        rekap_gabungan_db.rebuild_transaksi_pos_booking_barber_hari(booking["tenant_id"], booking["barber_id"], booking["tanggal"])
    if menang_klaim:
        _jalankan_di_belakang(_kirim_notifikasi_wa_booking, get_booking(booking_id), "pembatalan")
        # FITUR Auto-Refresh Booking List via Push (PERMINTAAN Owner,
        # lanjutan booking_baru): device lain (admin/staff) yang sedang
        # membuka Booking List diberi tahu REAL-TIME lewat push
        # "booking_berubah" -- lihat catatan panjang di
        # _kirim_notifikasi_push_booking_berubah().
        _jalankan_di_belakang(_kirim_notifikasi_push_booking_berubah, get_booking(booking_id),
                               "Booking Dibatalkan", "booking dibatalkan")


def _gateway_detik_tersisa(transaksi_created_at: str) -> int:
    """PERMINTAAN OWNER: countdown 15 menit TAMPILAN (bukan expired_at asli
    Faspay, yang bisa berjam-jam/sampai akhir hari -- lihat GATEWAY_EXPIRE_MENIT
    di atas) dihitung dari SAAT TRANSAKSI DIBUAT (created_at), BUKAN dari
    saat halaman dibuka/di-refresh/dibuka ulang lewat "Sudah Booking?" --
    supaya tidak pernah reset. Dikembalikan sebagai DURASI (detik), bukan
    timestamp mentah -- frontend tinggal `Date.now() + detik*1000` SEKALI,
    menghindari masalah parsing timezone string lintas client/server (lihat
    audit WIB sebelumnya di proyek ini)."""
    dibuat = datetime.fromisoformat(transaksi_created_at)
    berlalu_detik = (datetime.now() - dibuat).total_seconds()
    return max(0, int(gateway_expire_menit() * 60 - berlalu_detik))


def batalkan_booking_gateway_kedaluwarsa(tenant_id: int = None, barber_id: int = None,
                                          tanggal: str = None, payment_reference: str = None) -> int:
    """PERMINTAAN OWNER: QR/VA Payment Gateway TETAP berlaku penuh di sisi
    Faspay (tidak ada endpoint cancel/void yang tersedia) -- TAPI setelah
    GATEWAY_EXPIRE_MENIT, KITA SENDIRI berhenti menghormatinya: booking
    dibatalkan (slot dibebaskan) lewat cascade SAMA PERSIS seperti webhook
    EXPIRED resmi (snap_webhook.terapkan_status_transaksi()), TIDAK ada
    jalur kedua yang berperilaku beda. Kalau customer tetap nekat membayar
    pakai QR/VA lama itu SETELAH dibatalkan di sini, notifikasi PAID dari
    Faspay akan tetap masuk tapi diabaikan guard status final (booking
    SUDAH 'dibatalkan') -- butuh penanganan manual Admin, diterima sebagai
    konsekuensi (keputusan Owner).

    SENGAJA TANPA cron/proses latar belakang apa pun (permintaan eksplisit
    Owner) -- dipanggil lazy dari TIGA titik nyata SAJA:
      1. hitung_slot() -- scoped barber_id+tanggal, setiap kali SIAPA PUN
         cek jadwal kosong barber itu (termasuk Admin/customer lain).
      2. routers/booking.py::public_pengaturan() -- scoped tenant_id,
         setiap kunjungan ke halaman booking publik toko itu (apa pun
         yang dilakukan pengunjungnya setelah itu).
      3. Endpoint publik khusus saat countdown di layar customer SENDIRI
         habis -- scoped SATU payment_reference saja (paling presisi).

    BUGFIX (audit payment gateway, Temuan #1): request create-transaction
    yang TIMEOUT (routers/booking.py::_checkout_gateway_booking(),
    GatewayTimeoutError) meninggalkan baris SNAP tetap berstatus CREATED
    TANPA va_number/provider_transaction_id -- hasilnya GENUINELY ambigu
    (Faspay mungkin SUDAH memproses, kita cuma tidak sempat membaca
    responsnya; TIDAK ADA cara inquiry status ke Faspay tanpa salah satu
    identifier itu, lihat snap_advance_client.py::inquiry_status_va()/
    query_payment_qris() -- KEDUANYA mewajibkan identifier dari respons
    create yang belum pernah kita terima). Baris seperti ini DIKECUALIKAN
    dari sapuan kedaluwarsa otomatis di bawah (`AND (s.va_number IS NOT
    NULL OR s.provider_transaction_id IS NOT NULL)`) -- booking TIDAK
    dibatalkan hanya karena status request gateway-nya belum diketahui,
    hanya webhook terlambat (atau pembatalan manual Admin) yang bisa
    menyelesaikannya. Baris PENDING normal (va_number/provider_transaction_id
    SUDAH terisi, customer sungguh belum bayar dalam waktu yang diberikan)
    TETAP kedaluwarsa seperti biasa -- TIDAK ADA perubahan perilaku untuk
    kasus itu."""
    import snap_webhook  # import lokal: hindari import siklik (snap_webhook -> booking_db)
    batas = (datetime.now() - timedelta(minutes=gateway_expire_menit())).isoformat(timespec="seconds")
    q = ("SELECT s.id AS snap_id FROM snap_payment_transactions s "
         "JOIN bookings b ON b.id = s.booking_id "
         "WHERE s.transaction_type = ? AND s.status IN (?, ?) AND s.created_at < ? "
         "AND b.status_booking = 'aktif' "
         "AND (s.va_number IS NOT NULL OR s.provider_transaction_id IS NOT NULL)")
    params = [snap_payment_db.TRANSACTION_TYPE_BOOKING, snap_payment_db.STATUS_CREATED,
              snap_payment_db.STATUS_PENDING, batas]
    if tenant_id is not None:
        q += " AND s.tenant_id = ?"; params.append(tenant_id)
    if barber_id is not None:
        q += " AND b.barber_id = ?"; params.append(barber_id)
    if tanggal is not None:
        q += " AND b.tanggal = ?"; params.append(tanggal)
    if payment_reference is not None:
        q += " AND s.payment_reference = ?"; params.append(payment_reference)
    with get_conn() as conn:
        snap_ids = [r["snap_id"] for r in conn.execute(q, params).fetchall()]
    jumlah = 0
    for snap_id in snap_ids:
        transaksi = snap_payment_db.get_transaksi(snap_id)
        if transaksi is not None:
            snap_webhook.terapkan_status_transaksi(
                transaksi, snap_payment_db.STATUS_EXPIRED, sumber="auto_15menit_lazy")
            jumlah += 1
    return jumlah


def cari_booking_terbaru_whatsapp(nomor_whatsapp: str, tenant_id: int) -> dict | None:
    """FITUR "Sudah Booking?" (permintaan Owner, customer tidak sengaja
    menutup tab saat pembayaran) -- cari booking PALING BARU (created_at
    DESC) milik nomor WA ini di tenant ini, nomor dinormalisasi dulu
    (08xx/+62xx/62xx dianggap SAMA, format penyimpanan customer_whatsapp
    bisa beda-beda tergantung cara ketik customer) supaya tetap ketemu.
    HANYA booking TERBARU -- bukan riwayat lengkap (di luar cakupan fitur
    ini, lihat pembahasan Owner)."""
    target = _normalisasi_whatsapp(nomor_whatsapp)
    if not target:
        return None
    # BUGFIX PERFORMA (audit bug/server load, permintaan Owner): lookup
    # CEPAT dulu lewat kolom customer_whatsapp_normalized yang sudah
    # diindeks (lihat booking_whatsapp_normalized_migrasi.py) -- diisi HANYA
    # untuk booking BARU (buat_booking()), jadi NULL untuk booking LAMA.
    # Kalau tidak ketemu di sini (booking lama, atau None karena kolomnya
    # NULL), fallback ke scan+normalisasi 300-baris lama di bawah -- supaya
    # booking lama TETAP bisa ditemukan, TIDAK ADA regresi fungsional.
    with get_conn() as conn:
        cepat = conn.execute(
            "SELECT id FROM bookings WHERE tenant_id = ? AND customer_whatsapp_normalized = ? "
            "ORDER BY created_at DESC LIMIT 1",
            (tenant_id, target),
        ).fetchone()
        if cepat is not None:
            return get_booking(cepat["id"])
        rows = conn.execute(
            "SELECT id, customer_whatsapp FROM bookings WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 300",
            (tenant_id,),
        ).fetchall()
    for r in rows:
        if _normalisasi_whatsapp(r["customer_whatsapp"]) == target:
            return get_booking(r["id"])
    return None


def get_booking_by_status_token(token: str) -> dict | None:
    """FITUR Link Cek Status Booking Langsung (PERMINTAAN Owner): lookup
    booking lewat `status_token` (string acak, lihat booking_status_token_
    migrasi.py) -- dipakai routers/booking.py::public_cek_status_token(),
    SATU-SATUNYA titik pemicu endpoint publik baru yang tidak butuh nomor
    WA sama sekali (beda dari cari_booking_terbaru_whatsapp() di atas,
    yang mencari booking TERBARU milik satu nomor -- ini mencari booking
    SPESIFIK yang link-nya dibuka, apa pun urutannya). `tenant_id` TIDAK
    perlu dicek terpisah di sini -- token sudah unik per booking (index
    UNIQUE), jadi hasilnya otomatis milik tenant yang benar."""
    if not token:
        return None
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM bookings WHERE status_token = ?", (token,)).fetchone()
    if row is None:
        return None
    return get_booking(row["id"])


def get_atau_buat_status_token(booking_id: int) -> str | None:
    """FITUR Link Cek Status Booking Langsung: booking BARU (dibuat setelah
    fitur ini ada) sudah langsung punya `status_token` diisi saat INSERT
    (lihat buat_booking() di atas) -- fungsi ini HANYA jaring pengaman
    untuk booking LAMA yang kolomnya masih NULL (dibuat SEBELUM migrasi),
    diisi LAZY satu per satu persis saat sebuah notifikasi WhatsApp untuk
    booking itu AKAN dikirim (lihat _kirim_notifikasi_wa_booking() di
    bawah) -- BUKAN migrasi massal retroaktif saat startup (lihat
    booking_status_token_migrasi.py untuk alasan lengkap). None kalau
    booking_id tidak ditemukan sama sekali (seharusnya tidak pernah
    terjadi dari pemanggil manapun -- dijaga defensif)."""
    booking = get_booking(booking_id)
    if booking is None:
        return None
    if booking.get("status_token"):
        return booking["status_token"]
    token = secrets.token_urlsafe(16)
    with get_conn() as conn:
        conn.execute("UPDATE bookings SET status_token = ? WHERE id = ?", (token, booking_id))
    return token


def _normalisasi_whatsapp(nomor: str) -> str:
    """08xx/+62xx/62xx -> "62xxxxxxxxxx" SAJA (dipakai PERBANDINGAN lookup
    "Sudah Booking?" di atas, BUKAN dikirim ke provider manapun -- beda
    konteks dari snap_advance_client.py::_format_msisdn_62(), sengaja tidak
    diimpor dari sana untuk hindari ketergantungan silang modul booking <->
    payment gateway yang tidak perlu)."""
    digit = re.sub(r"\D", "", nomor or "")
    if digit.startswith("0"):
        digit = "62" + digit[1:]
    elif not digit.startswith("62"):
        digit = "62" + digit
    return digit


def verifikasi_pembayaran(booking_id: int, oleh: str = None, tanggal_pembayaran: str = None):
    """"Payment Diterima" -- SATU-SATUNYA titik status_pembayaran boleh
    berubah jadi 'terverifikasi', dipicu DUA jalur (SAMA PERSIS seperti
    sebelumnya): Admin/Owner klik manual (transfer/QRIS milik tenant) MAUPUN
    webhook Faspay otomatis (metode "gateway", lihat booking_gateway_webhook.
    py::_terapkan_status() -- dipanggil TANPA `oleh`, tidak ada admin manusia
    di jalur itu, kolom pembayaran_diterima_oleh tetap NULL). INDEPENDEN dari
    terima_booking() ("Verifikasi Booking") di bawah -- booking BOLEH
    langsung dibayar tanpa pernah "diterima" admin dulu (lihat docstring
    terima_booking()).

    Migrasi Faspay SNAP Advance: SEKARANG punya PEMANGGIL KETIGA --
    snap_webhook.py::_cascade_booking() (webhook SNAP Advance yang baru,
    TERPADU dengan SaaS Billing lewat satu endpoint) memanggil fungsi ini
    LANGSUNG (`oleh=None`, sama seperti webhook Xpress) begitu status
    transaksi SNAP mencapai PAID -- TIDAK ada logika booking baru ditulis
    di sana, fungsi INI tetap satu-satunya titik kebenaran.

    FITUR Pembayaran Manual QRIS Tenant + Notifikasi WhatsApp: `oleh`
    (username admin yang menekan tombol, None untuk webhook) DAN
    waktu-sekarang HANYA dicatat SEKALI, pada transisi PERTAMA ke
    'terverifikasi' -- klik dobel/retry webhook tidak menimpa catatan
    pertama ini.

    Guard idempoten ATOMIK (audit "susuri menyeluruh" -- notifikasi WA ke
    customer bisa dobel saat retry webhook): SEBELUMNYA baca
    status_pembayaran lalu UPDATE adalah DUA langkah terpisah (check-then-
    act) -- dua notifikasi webhook Faspay untuk booking yang SAMA, nyaris
    bersamaan (Faspay resmi mendokumentasikan retry, diproses lewat
    run_in_threadpool di routers/booking_gateway_webhook.py sehingga BENAR
    thread terpisah paralel, BUKAN cuma teori), bisa SAMA-SAMA membaca
    "belum terverifikasi" SEBELUM salah satu sempat menulis -> KEDUANYA
    lolos & mengirim WA "konfirmasi_pembayaran" ke customer. Sekarang UPDATE
    bersyarat `AND status_pembayaran != 'terverifikasi'` (CAS, pola SAMA
    booking_gateway_db.update_status()) -- transisi status INI sendiri
    tetap hanya terjadi sekali dengan cara ini.

    REVISI (audit payment gateway lanjutan, Temuan #3C): klaim pengiriman
    WA/push TIDAK LAGI digabung dengan CAS transisi status di atas --
    lihat _kirim_notifikasi_wa_pembayaran_booking()/
    _kirim_notifikasi_push_pembayaran_booking() di bawah untuk klaim CAS
    TERPISAH masing-masing (independen dari menang/kalahnya transisi
    status ini), supaya notifikasi yang gagal/terhenti tetap bisa dicoba
    ulang oleh retry berikutnya tanpa terikat pada transisi status yang
    cuma terjadi sekali.

    FITUR BARU Penguncian Upload Rekap (PERMINTAAN Owner): `tanggal_pembayaran`
    (opsional, ISO timestamp) -- dipakai KHUSUS resolve_booking_overdue()
    di bawah supaya pembayaran_diterima_at bisa diisi TANGGAL BOOKING
    DIBUAT (created_at), BUKAN waktu admin menjawab message box -- kalau
    kosong (pemanggil lama: klik "Payment Diterima" biasa, webhook gateway),
    perilaku SAMA PERSIS sebelumnya (waktu sekarang)."""
    # BUGFIX (lock _kunci_booking, lihat catatan panjang di definisinya):
    # bungkus SELURUH baca-cek-tulis di bawah supaya tidak interleave
    # dengan batalkan_booking()/reschedule_booking() untuk booking_id yang
    # SAMA dari device lain nyaris bersamaan.
    with _kunci_booking(booking_id):
        booking = get_booking(booking_id)
        if booking is None:
            raise ValueError("Booking tidak ditemukan.")
        if booking["status_booking"] != "aktif":
            raise ValueError("Booking ini sudah dibatalkan.")
        now = tanggal_pembayaran or datetime.now().isoformat(timespec="seconds")
        with get_conn() as conn:
            conn.execute(
                # FITUR Anti Stale-Push Booking List -- lihat catatan di
                # batalkan_booking()/booking_versi_migrasi.py.
                "UPDATE bookings SET status_pembayaran = 'terverifikasi', pembayaran_diterima_at = ?, "
                "pembayaran_diterima_oleh = ?, versi = versi + 1 WHERE id = ? AND status_pembayaran != 'terverifikasi'",
                (now, (oleh or "").strip() or None, booking_id),
            )
    # REVISI Upload Manual Transaksi Hari Ini -> Rekap (PERMINTAAN Owner):
    # panggilan rebuild_transaksi_pos_booking_barber_hari() yang SEBELUMNYA
    # ada di sini (dipicu SETIAP kali booking ini terverifikasi, termasuk
    # klik dobel/retry webhook) SUDAH DIHAPUS -- booking yang baru
    # terverifikasi TIDAK LAGI otomatis masuk Rekap/terlihat barber lain,
    # Kasir/Admin harus menekan tombol upload di tab "Transaksi Hari Ini"
    # (atau menunggu auto-upload jam 23:59 WIB), lihat rekap_gabungan_db.py
    # ::upload_transaksi_hari_ini(). Booking ini TETAP langsung tampil di
    # tab itu (pos_db.get_transaksi_hari_ini() baca langsung dari bookings,
    # tidak bergantung pada rebuild ini).
    #
    # BUGFIX (audit payment gateway lanjutan, Temuan #3C -- REVISI): dua
    # notifikasi (WA & push) dipisah TOTAL -- masing-masing punya kolom
    # penanda sendiri (notifikasi_wa_pembayaran_terkirim_at/
    # notifikasi_push_pembayaran_terkirim_at), dan KEDUANYA diklaim+ditulis
    # DI DALAM fungsi pengirimnya sendiri (_kirim_notifikasi_wa_pembayaran_
    # booking()/_kirim_notifikasi_push_pembayaran_booking() di bawah) --
    # SETELAH percobaan pengiriman benar-benar berjalan (bukan SEBELUM,
    # seperti revisi sebelumnya yang menulis klaim di sini duluan). Dipanggil
    # SELALU (bukan hanya saat menang_klaim) -- fungsi pengirim membaca
    # status TERBARU dari DB sendiri dan skip diam-diam kalau sudah terkirim,
    # jadi retry duplikat (webhook/cascade) aman memanggil ulang: kalau
    # percobaan sebelumnya gagal ATAU proses terhenti (restart Render)
    # sebelum sempat jalan sama sekali, percobaan BERIKUTNYA benar-benar
    # mencoba lagi -- TIDAK dianggap selesai hanya karena status booking
    # sudah 'terverifikasi'.
    _jalankan_di_belakang(_kirim_notifikasi_wa_pembayaran_booking, booking_id)
    # FITUR Auto-Refresh Booking List via Push -- lihat catatan di
    # batalkan_booking()/_kirim_notifikasi_push_booking_berubah().
    _jalankan_di_belakang(_kirim_notifikasi_push_pembayaran_booking, booking_id)


def get_booking_overdue_verifikasi(tenant_id: int) -> list:
    """FITUR BARU Penguncian Upload Rekap (PERMINTAAN Owner): daftar
    booking yang MASIH 'menunggu_verifikasi' TAPI dibuat SEBELUM hari ini
    (WIB) -- "overdue", APA PUN tanggal LAYANANNYA (booking dibuat
    tanggal 13 untuk layanan tanggal 17 TETAP overdue begitu kalender
    berganti ke tanggal 14, walau layanannya masih jauh). Dipakai
    routers/pos.py untuk menolak tombol Upload + menampilkan message box
    konfirmasi (lihat resolve_booking_overdue() di bawah) selama masih
    ada isinya.

    metode_pembayaran='gateway' (VA/QRIS dinamis Faspay) SENGAJA TIDAK
    disertakan -- diverifikasi OTOMATIS lewat webhook resmi provider,
    TIDAK PERNAH "menggantung" menunggu admin seperti metode manual
    (qris statis/cash/bayar_nanti).

    Query SQL di bawah cuma fetch kasar (status/metode) -- filter
    PRESISI tanggal (konversi WIB per baris) dilakukan di Python, pola
    SAMA PERSIS get_booking_terverifikasi_by_tanggal_bayar()."""
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT bk.*, b.nama AS nama_barber FROM bookings bk JOIN barbers b ON b.id = bk.barber_id "
            "WHERE bk.tenant_id = ? AND bk.status_pembayaran = 'menunggu_verifikasi' "
            "AND bk.status_booking = 'aktif' AND bk.metode_pembayaran != 'gateway' "
            "ORDER BY bk.created_at ASC",
            (tenant_id,),
        ).fetchall()]
    hari_ini_wib = _sekarang_wib().strftime("%Y-%m-%d")
    return [r for r in rows if (tanggal_wib_dari_timestamp(r["created_at"]) or hari_ini_wib) < hari_ini_wib]


def resolve_booking_overdue(booking_id: int, sudah_bayar: bool, oleh: str = None) -> dict:
    """FITUR BARU Penguncian Upload Rekap (PERMINTAAN Owner): jawaban
    message box "apakah customer sudah membayar [tanggal booking
    dibuat]?" untuk SATU booking overdue (lihat
    get_booking_overdue_verifikasi() di atas).

    `sudah_bayar=True` ("Ya"): diverifikasi lewat verifikasi_pembayaran()
    dengan `tanggal_pembayaran` = waktu booking ITU SENDIRI dibuat
    (created_at) apa adanya -- BUKAN waktu sekarang -- supaya Detail
    Transaksi/Rincian Pembayaran Hari Ini mencatat tanggal customer
    SUNGGUH membayar (tanggal booking dibuat), bukan tanggal admin baru
    sempat menjawab. Kontribusinya LANGSUNG ditandai diupload_ke_rekap=1
    & baris Rekap barber+tanggal LAYANAN booking ini di-rebuild SAAT ITU
    JUGA -- TIDAK perlu Kasir klik tombol Upload lagi, walau tanggal
    layanan itu kebetulan SUDAH pernah di-upload sebelumnya (rebuild
    MENGGABUNGKAN kontribusi lama + baru, lihat rekap_gabungan_db.py::
    rebuild_transaksi_pos_booking_barber_hari()).

    `sudah_bayar=False` ("Tidak"): booking DIBATALKAN lewat
    batalkan_booking() yang SUDAH ADA (mengirim notifikasi WA
    "pembatalan" + membersihkan transaksi gateway/Rekap kalau perlu --
    TIDAK ADA logika baru ditulis di sini, reuse TOTAL).

    BUGFIX (audit lanjutan -- hanya mengandalkan filter GET, bukan
    divalidasi ulang di sini): SEBELUMNYA fungsi ini HANYA mengecek
    status_pembayaran/status_booking -- TIDAK pernah memeriksa ULANG
    apakah booking ini SUNGGUH "overdue" (metode BUKAN gateway, DAN
    created_at BENAR sebelum hari ini WIB) seperti yang sudah disaring
    get_booking_overdue_verifikasi() untuk GET /booking-overdue. Endpoint
    POST /booking-overdue/{id}/resolve bisa dipanggil LANGSUNG (lewat
    booking_id apa pun, tidak harus lewat UI/daftar GET itu) untuk booking
    metode "gateway" (seharusnya HANYA diverifikasi otomatis lewat webhook
    resmi provider) ATAU booking yang BARU dibuat hari ini (belum overdue
    sama sekali, semestinya lewat alur verifikasi/pembatalan booking biasa)
    -- keduanya lolos tanpa penolakan apa pun sebelum perbaikan ini. SEKARANG
    divalidasi ULANG di sini juga (BUKAN cuma di filter GET/frontend)."""
    booking = get_booking(booking_id)
    if booking is None:
        raise ValueError("Booking tidak ditemukan.")
    if booking["status_pembayaran"] != "menunggu_verifikasi" or booking["status_booking"] != "aktif":
        raise ValueError("Booking ini sudah tidak menunggu verifikasi.")
    if booking.get("metode_pembayaran") == "gateway":
        raise ValueError("Booking Payment Gateway diverifikasi otomatis lewat webhook, bukan lewat jalur ini.")
    hari_ini_wib = _sekarang_wib().strftime("%Y-%m-%d")
    tanggal_dibuat_wib = tanggal_wib_dari_timestamp(booking["created_at"]) or hari_ini_wib
    if not (tanggal_dibuat_wib < hari_ini_wib):
        raise ValueError("Booking ini belum overdue (dibuat hari ini) -- gunakan alur verifikasi/pembatalan booking biasa.")
    if sudah_bayar:
        verifikasi_pembayaran(booking_id, oleh=oleh, tanggal_pembayaran=booking["created_at"])
        with get_conn() as conn:
            conn.execute(
                "UPDATE bookings SET diupload_ke_rekap = 1, diupload_at = ? WHERE id = ?",
                (datetime.now().isoformat(timespec="seconds"), booking_id),
            )
        rekap_gabungan_db.rebuild_transaksi_pos_booking_barber_hari(
            booking["tenant_id"], booking["barber_id"], booking["tanggal"])
    else:
        batalkan_booking(booking_id)
    return get_booking(booking_id)


def terima_booking(booking_id: int, oleh: str = None):
    """"Verifikasi Booking" -- FITUR Pembayaran Manual QRIS Tenant +
    Notifikasi WhatsApp: aksi admin "menerima" booking, INDEPENDEN dari
    status pembayaran (BUKAN prasyarat verifikasi_pembayaran() di atas --
    kalau customer ternyata SUDAH bayar duluan, Admin tetap langsung bisa
    klik "Payment Diterima" tanpa pernah menekan ini).

    REVISI (audit tombol Verifikasi, permintaan Owner): tombol "Verifikasi
    Booking" yang memanggil fungsi ini SUDAH DIHAPUS dari UI (pages/booking.js)
    karena mengirim ulang WA "silakan bayar" begitu diklik -- padahal Fonnte
    SUDAH otomatis mengirim pesan itu sekali saat booking dibuat (lihat
    buat_booking()), jadi klik admin bikin customer terima pesan yang sama
    dua kali. Endpoint routers/booking.py::terima_booking() dan fungsi ini
    SENGAJA TIDAK dihapus (murni tidak lagi dipanggil dari mana pun di UI)
    supaya tidak ada perubahan API/database yang tidak perlu -- HANYA
    verifikasi_pembayaran() ("Payment Diterima", di-relabel "Verifikasi" di
    UI) yang sekarang jadi satu-satunya aksi verifikasi booking manual.

    Mengirim WA "silakan bayar" (jenis `reminder_qris`, SAMA PERSIS template
    yang dipakai buat_booking() untuk metode qris) HANYA kalau:
    1. metode_pembayaran == "qris" -- metode lain (transfer) TIDAK punya
       template "cara bayar" yang relevan (teks default reminder_qris
       eksplisit menyebut "QRIS yang tertera", akan salah/membingungkan
       kalau dikirim untuk instruksi transfer bank), DAN
    2. belum dibayar (status_pembayaran != 'terverifikasi') -- kalau
       customer sudah bayar duluan, pesan "silakan bayar" sudah tidak
       relevan lagi (SESUAI SPEK).

    Idempoten ATOMIK (guard SAMA seperti verifikasi_pembayaran()/
    batalkan_booking() di atas/bawah -- lihat docstring verifikasi_pembayaran()
    untuk alasan lengkap kenapa check-then-act lama diganti CAS): klik
    dobel/berulang TIDAK menimpa verifikasi_booking_at/oleh yang sudah
    tercatat, TIDAK kirim WA lagi -- bahkan kalau dua panggilan untuk
    booking yang SAMA nyaris bersamaan."""
    booking = get_booking(booking_id)
    if booking is None:
        raise ValueError("Booking tidak ditemukan.")
    if booking["status_booking"] != "aktif":
        raise ValueError("Booking ini sudah dibatalkan.")
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE bookings SET verifikasi_booking_at = ?, verifikasi_booking_oleh = ? "
            "WHERE id = ? AND verifikasi_booking_at IS NULL",
            (now, (oleh or "").strip() or None, booking_id),
        )
        menang_klaim = cur.rowcount > 0
    if menang_klaim and booking["metode_pembayaran"] == "qris" and booking["status_pembayaran"] != "terverifikasi":
        _jalankan_di_belakang(_kirim_notifikasi_wa_booking, get_booking(booking_id), "reminder_qris")


def reschedule_booking(booking_id: int, tenant_id: int = None, barber_id: int = None, tanggal: str = None,
                        jam_mulai: str = None, service_ids: list = None) -> dict:
    """Item #3 spek Booking (permintaan Owner): admin bisa mengubah
    tanggal/jam/barber/service booking yang SUDAH terverifikasi. Parameter
    yang TIDAK diisi (None) dipertahankan apa adanya dari booking sekarang
    -- admin boleh ganti sebagian saja (mis. cuma jam, barber/service
    tetap). status_pembayaran SENGAJA TIDAK PERNAH disentuh fungsi ini
    (tidak ada di klausa UPDATE sama sekali) -- tetap 'terverifikasi'
    apa adanya meskipun harga berubah gara-gara service baru (SESUAI SPEK:
    "Selisih harga dapat diselesaikan offline").

    Pengecekan ketersediaan slot TETAP wajib (_validasi_slot_tersedia(),
    exclude_booking_id=booking_id supaya slot LAMA booking ini sendiri
    tidak dianggap bentrok dengan slot barunya) -- mencegah double booking
    persis seperti buat_booking(). Booking metode 'gateway' TIDAK BOLEH
    di-reschedule lewat sini -- payment gateway TIDAK BOLEH disentuh sama
    sekali (guard di routers/booking.py, DITEGAKKAN LAGI di sini sebagai
    lapis kedua kalau endpoint ini suatu saat dipanggil dari jalur lain).

    BUGFIX (lock _kunci_booking, lihat catatan panjang di definisinya):
    SELURUH fungsi ini (termasuk baca-cek status_booking/metode_pembayaran
    DAN tulis multi-statement di bawah) dibungkus _kunci_booking(booking_id)
    sebagai lock TERLUAR -- SEBELUMNYA fungsi ini menulis TANPA guard CAS
    sama sekali (polos UPDATE/DELETE/INSERT), jadi kalau device lain
    membatalkan booking yang SAMA PERSIS saat reschedule ini sedang
    berjalan, tulisan reschedule bisa "menghidupkan kembali" booking yang
    baru saja dibatalkan (race TOCTOU murni). Dengan lock ini, kalau
    pembatalan menang akuisisi lock lebih dulu, reschedule yang menunggu
    akan membaca status 'dibatalkan' yang SUDAH TERBARU begitu lock
    didapat & `raise ValueError` seperti biasa -- bukan menulis apa pun.
    `_kunci_slot_booking()` (sudah ada, per barber+tanggal) TETAP nested
    DI DALAM lock ini -- urutan akuisisi konsisten (booking dulu, baru
    slot), tidak ada risiko deadlock baru."""
    with _kunci_booking(booking_id):
        booking = get_booking(booking_id)
        if booking is None:
            raise ValueError("Booking tidak ditemukan.")
        if booking["status_booking"] != "aktif":
            raise ValueError("Booking ini sudah dibatalkan.")
        if booking["metode_pembayaran"] == "gateway":
            raise ValueError("Booking Payment Gateway tidak bisa dijadwal ulang manual.")

        barber_baru = barber_id if barber_id is not None else booking["barber_id"]
        tanggal_baru = tanggal if tanggal is not None else booking["tanggal"]
        jam_baru = jam_mulai if jam_mulai is not None else booking["jam_mulai"]
        service_ids_baru = service_ids if service_ids is not None else [it["service_id"] for it in booking["items"]]
        if not service_ids_baru:
            raise ValueError("Pilih minimal satu service.")
        _validasi_tanggal(tanggal_baru)
        _validasi_jam(jam_baru)

        barber = db.get_barber(barber_baru)
        if barber is None or not barber.get("aktif") or (tenant_id is not None and barber.get("tenant_id") != tenant_id):
            raise ValueError("Barber tidak ditemukan atau tidak aktif.")

        # BUGFIX PERFORMA: get_services_by_ids() SATU query utk seluruh
        # service_ids_baru (sebelumnya get_service() satu per satu di loop).
        services_by_id = db.get_services_by_ids(service_ids_baru)
        items = []
        total_harga = 0
        total_durasi = 0
        for sid in service_ids_baru:
            s = services_by_id.get(int(sid))
            if s is None or not s.get("aktif") or (tenant_id is not None and s.get("tenant_id") != tenant_id):
                raise ValueError(f"Service #{sid} tidak ditemukan atau tidak aktif.")
            items.append(s)
            total_harga += int(s["harga"])
            total_durasi += int(s.get("durasi_menit") or 60)
        jam_selesai_baru = _ke_hhmm(_ke_menit(jam_baru) + total_durasi)

        with _kunci_slot_booking(barber_baru, tanggal_baru):
            _validasi_slot_tersedia(barber_baru, tanggal_baru, jam_baru, total_durasi,
                                     tenant_id=tenant_id, exclude_booking_id=booking_id)
            with get_conn() as conn:
                conn.execute(
                    # FITUR Anti Stale-Push Booking List -- lihat catatan di
                    # batalkan_booking()/booking_versi_migrasi.py.
                    "UPDATE bookings SET barber_id = ?, tanggal = ?, jam_mulai = ?, jam_selesai = ?, "
                    "total_harga = ?, total_durasi_menit = ?, versi = versi + 1 WHERE id = ?",
                    (barber_baru, tanggal_baru, jam_baru, jam_selesai_baru, total_harga, total_durasi, booking_id),
                )
                conn.execute("DELETE FROM booking_items WHERE booking_id = ?", (booking_id,))
                for s in items:
                    conn.execute(
                        "INSERT INTO booking_items (booking_id, service_id, nama_service, harga, durasi_menit) "
                        "VALUES (?, ?, ?, ?, ?)",
                        (booking_id, s["id"], s["nama"], s["harga"], int(s.get("durasi_menit") or 60)),
                    )
    # FITUR Sinkronisasi Booking -> Rekap: status_pembayaran TIDAK disentuh
    # fungsi ini (tetap 'terverifikasi' apa adanya kalau sudah lunas
    # sebelumnya, lihat docstring di atas) -- tapi barber_id/tanggal/
    # service BISA berubah, jadi rebuild harus dipanggil untuk pasangan
    # barber+tanggal LAMA (hilangkan dari Rekap hari lama) *dan* BARU
    # (muncul di Rekap hari baru) -- aman dipanggil dua kali kalau
    # ternyata sama (idempotent, no-op kedua kali).
    if booking["status_pembayaran"] == "terverifikasi":
        rekap_gabungan_db.rebuild_transaksi_pos_booking_barber_hari(tenant_id, booking["barber_id"], booking["tanggal"])
        rekap_gabungan_db.rebuild_transaksi_pos_booking_barber_hari(tenant_id, barber_baru, tanggal_baru)
    hasil = get_booking(booking_id)
    # FITUR Auto-Refresh Booking List via Push -- lihat catatan di
    # batalkan_booking()/_kirim_notifikasi_push_booking_berubah().
    _jalankan_di_belakang(_kirim_notifikasi_push_booking_berubah, hasil,
                           "Booking Dijadwalkan Ulang", f"dijadwalkan ulang ke {tanggal_baru} {jam_baru}")
    return hasil


def hapus_riwayat_booking(tenant_id: int, sebelum_tanggal: str = None) -> int:
    """FITUR Reset Riwayat Booking (mengantisipasi data menumpuk -- pola
    SAMA PERSIS seperti attendance_db.py::hapus_riwayat_absensi(), lihat
    routers/booking.py::hapus_riwayat()). HAPUS PERMANEN booking milik
    tenant ini beserta seluruh data turunannya (booking_items, riwayat
    transaksi Payment Gateway) -- TIDAK BISA dibatalkan.

    `sebelum_tanggal` opsional (format "YYYY-MM-DD"): kalau diisi, HANYA
    booking dengan tanggal < nilai itu yang dihapus (bersihkan riwayat
    lama, booking hari ini/mendatang tetap aman) -- kosong (None) = hapus
    SEMUA booking tenant ini tanpa terkecuali, sama seperti barber_id=None
    di hapus_riwayat_absensi().

    Urutan hapus WAJIB anak sebelum induk (booking_payment_status_log ->
    booking_payment_transactions -> booking_items -> bookings) supaya
    tidak ada baris yatim tersisa -- booking_payment_status_log TIDAK
    punya booking_id langsung (lihat postgres_schema.py), jadi dihapus
    lewat subquery transaction_id."""
    with get_conn() as conn:
        params = [tenant_id]
        filter_tanggal = ""
        if sebelum_tanggal is not None:
            filter_tanggal = " AND tanggal < ?"
            params.append(sebelum_tanggal)

        ids = [r["id"] for r in conn.execute(
            f"SELECT id FROM bookings WHERE tenant_id = ?{filter_tanggal}", params,
        ).fetchall()]
        if not ids:
            return 0
        placeholder = ", ".join("?" for _ in ids)

        conn.execute(
            f"DELETE FROM booking_payment_status_log WHERE transaction_id IN "
            f"(SELECT id FROM booking_payment_transactions WHERE booking_id IN ({placeholder}))",
            ids,
        )
        conn.execute(f"DELETE FROM booking_payment_transactions WHERE booking_id IN ({placeholder})", ids)
        conn.execute(f"DELETE FROM booking_items WHERE booking_id IN ({placeholder})", ids)
        conn.execute(f"DELETE FROM bookings WHERE id IN ({placeholder})", ids)
        return len(ids)


def hapus_booking(booking_id: int) -> dict:
    """Requirement Owner: Hapus PERMANEN satu booking (BEDA dari
    batalkan_booking() di atas yang cuma soft-cancel status_booking, dan
    BEDA dari hapus_riwayat_booking() yang hapus BANYAK sekaligus) -- boleh
    dipakai TERLEPAS dari status_booking/status_pembayaran apa pun
    (termasuk yang sudah 'terverifikasi', permintaan eksplisit Owner).
    Urutan hapus SAMA PERSIS hapus_riwayat_booking() (anak sebelum induk),
    discope ke SATU booking_id. Slot yang tadinya terpakai booking ini
    OTOMATIS terbuka lagi setelah ini -- _get_booking_aktif_tanggal() cuma
    membaca baris `bookings` yang masih ada, tidak perlu langkah "bebaskan
    slot" terpisah. snap_payment_transactions SENGAJA tidak disentuh (tidak
    ada FK constraint ke bookings, sama seperti hapus_riwayat_booking())."""
    booking = get_booking(booking_id)
    if booking is None:
        raise ValueError("Booking tidak ditemukan.")
    # BUGFIX (SAMA PERSIS batalkan_booking() di atas -- lihat komentar
    # panjang di sana): baris `bookings` dihapus TOTAL di bawah, jadi JOIN
    # di batalkan_booking_gateway_kedaluwarsa() TIDAK AKAN PERNAH lagi
    # menemukan transaksi ini (booking_id-nya sudah tidak ada) -- transaksi
    # Payment Gateway yang masih CREATED/PENDING akan PERMANEN tidak
    # pernah "dibersihkan" tanpa baris ini, polling customer tidak pernah
    # berhenti sendiri. Ditandai batal DI SINI, SEBELUM baris bookings-nya
    # dihapus (urutan tidak masalah -- lookup transaksi lewat booking_id,
    # bukan join balik ke booking).
    transaksi_gateway = snap_payment_db.get_transaksi_terkini_untuk_booking(booking_id)
    if transaksi_gateway is not None and transaksi_gateway["status"] in (
        snap_payment_db.STATUS_CREATED, snap_payment_db.STATUS_PENDING,
    ):
        snap_payment_db.update_status(transaksi_gateway["id"], snap_payment_db.STATUS_CANCELLED, sumber="hapus_booking_admin")
    with get_conn() as conn:
        conn.execute(
            "DELETE FROM booking_payment_status_log WHERE transaction_id IN "
            "(SELECT id FROM booking_payment_transactions WHERE booking_id = ?)",
            (booking_id,),
        )
        conn.execute("DELETE FROM booking_payment_transactions WHERE booking_id = ?", (booking_id,))
        conn.execute("DELETE FROM booking_items WHERE booking_id = ?", (booking_id,))
        conn.execute("DELETE FROM bookings WHERE id = ?", (booking_id,))
    # FITUR Sinkronisasi Booking -> Rekap: booking (dan booking_items-nya)
    # sudah terhapus permanen di atas SEBELUM rebuild ini -- dipanggil
    # memakai barber_id/tanggal/tenant_id yang DITANGKAP dari `booking`
    # SEBELUM delete (baris itu sendiri sudah tidak ada lagi untuk dibaca
    # ulang). Hanya perlu kalau booking ini sebelumnya sudah lunas+tersinkron.
    if booking["status_pembayaran"] == "terverifikasi":
        rekap_gabungan_db.rebuild_transaksi_pos_booking_barber_hari(booking["tenant_id"], booking["barber_id"], booking["tanggal"])
    return booking


# ---------------------------------------------------------------------------
# BARBER & SERVICE -- field TAMBAHAN khusus tampilan Booking (status
# Active/On Vacation, foto, urutan). Kolom `nama`/`harga`/`aktif`/dst di
# tabel barbers/services TETAP dikelola lewat db.update_barber/
# update_service & pengaturan_barber.py/pengaturan_service.py yang SUDAH
# ADA -- fungsi di bawah ini HANYA menyentuh kolom baru milik modul
# Booking, lewat UPDATE langsung (pola sama seperti pengaturan_service.py
# set_modal()/set_durasi()), supaya tidak menduplikasi validasi yang
# sudah ada di db.update_barber/update_service.
# ---------------------------------------------------------------------------

STATUS_BOOKING_VALID = {"aktif", "cuti"}
FOTO_EXT_KE_CONTENT_TYPE = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


def set_status_booking_barber(barber_id: int, status_booking: str):
    if db.get_barber(barber_id) is None:
        raise ValueError("Barber tidak ditemukan.")
    if status_booking not in STATUS_BOOKING_VALID:
        raise ValueError("Status tidak dikenal.")
    with get_conn() as conn:
        conn.execute("UPDATE barbers SET status_booking = ? WHERE id = ?", (status_booking, barber_id))


def set_urutan_barber(barber_id: int, urutan: int):
    if db.get_barber(barber_id) is None:
        raise ValueError("Barber tidak ditemukan.")
    with get_conn() as conn:
        conn.execute("UPDATE barbers SET urutan = ? WHERE id = ?", (int(urutan), barber_id))


def set_hari_libur_mingguan(barber_id: int, hari_list: list):
    """Requirement Owner (Barber Holiday jadi jadwal libur MINGGUAN) --
    lihat catatan lengkap di is_barber_libur().

    BUGFIX (laporan Owner, tenant Mugen: "Hapus Semua Closed Slot", lalu
    kosongkan pola mingguan Barber Holiday beberapa barber -- booking HARI
    INI tetap ditolak "Barber sedang libur" walau tab Barber Holiday sudah
    menampilkan "Tidak ada libur rutin"): akar masalahnya BUKAN di Closed
    Slot sama sekali -- kuota_libur_db.pastikan_libur_mingguan_tercatat()
    (dipanggil OPORTUNISTIK setiap kali Rekap/Dashboard/Libur dibuka, lihat
    docstring-nya) MATERIALISASI pola mingguan LAMA jadi baris nyata
    absensi_libur(sumber='libur_mingguan') untuk HARI INI, SEBELUM Owner
    sempat mengosongkan polanya di sini -- fungsi ini SEBELUMNYA HANYA
    menulis ULANG barbers.hari_libur_mingguan, tidak pernah membersihkan
    baris yang SUDAH TERLANJUR dimaterialisasi dari pola LAMA. is_barber_libur()
    membaca absensi_libur LEBIH DULU (mutlak, lihat docstring-nya) -- baris
    basi itu terus memblokir booking walau pola barunya sudah kosong,
    PERSIS pola bug yang sama seperti check_in()/koreksi check-in
    membatalkan baris ini (attendance_db.py) -- disamakan di sini: HARI
    yang baru saja DIHAPUS dari pola (bukan yang masih ada atau yang baru
    ditambah) membuat baris sumber='libur_mingguan' HARI INI/besok
    (TIDAK PERNAH tanggal lampau -- materialisasi sendiri dibatasi <= hari
    ini, lihat pastikan_libur_mingguan_tercatat()) ikut dihapus."""
    barber = db.get_barber(barber_id)
    if barber is None:
        raise ValueError("Barber tidak ditemukan.")
    tidak_valid = [h for h in hari_list if h not in HARI_LIST]
    if tidak_valid:
        raise ValueError(f"Nama hari tidak dikenal: {', '.join(tidak_valid)}. Harus salah satu dari {', '.join(HARI_LIST)}.")
    try:
        hari_lama = set(json.loads(barber.get("hari_libur_mingguan") or "[]"))
    except (TypeError, ValueError):
        hari_lama = set()
    hari_dihapus = hari_lama - set(hari_list)
    with get_conn() as conn:
        conn.execute("UPDATE barbers SET hari_libur_mingguan = ? WHERE id = ?", (json.dumps(hari_list), barber_id))
        if hari_dihapus:
            import kuota_libur_db  # import lokal: hindari impor siklik (kuota_libur_db -> booking_db)
            hari_ini = _hari_ini_wib().isoformat()
            baris = conn.execute(
                "SELECT id, tanggal FROM absensi_libur WHERE barber_id = ? AND sumber = ? AND tanggal >= ?",
                (barber_id, kuota_libur_db.SUMBER_LIBUR_MINGGUAN, hari_ini),
            ).fetchall()
            for r in baris:
                hari_baris = HARI_LIST[datetime.strptime(r["tanggal"], "%Y-%m-%d").weekday()]
                if hari_baris in hari_dihapus:
                    conn.execute("DELETE FROM absensi_libur WHERE id = ?", (r["id"],))


# BUGFIX (audit performa halaman booking publik, lihat _perkecil_foto_barber()
# di bawah): foto barber ditampilkan Owner mungil 92x92px (style.css::
# .book-barber-foto), jauh lebih kecil dari foto asli kamera HP yang bisa
# beberapa MB -- sisi terpanjang di atas ini sudah >4x lipat kerapatan
# retina untuk ukuran tampil itu, jadi tidak ada penurunan kualitas yang
# terlihat di layar mana pun.
_FOTO_BARBER_MAKS_DIMENSI_PX = 480
_FOTO_BARBER_KUALITAS_LOSSY = 82


def _perkecil_foto_barber(konten: bytes, ext: str) -> bytes:
    """BUGFIX (audit performa halaman booking publik -- temuan log: foto
    barber mentah ukuran asli upload butuh 11-14 detik/foto diunduh dari R2
    lewat server untuk tampilan 92x92px). Perkecil & kompres SEKALI di sini
    saat Owner upload, bukan dibiarkan menyimpan file mentah yang baru
    terasa lambat berulang-ulang tiap pengunjung baru memuatnya. Kegagalan
    memproses (file aneh/corrupt tapi lolos validasi ekstensi di
    r2_storage.validasi_dan_beri_nama()) TIDAK PERNAH membatalkan upload --
    fallback ke bytes asli, supaya Owner tidak pernah terblokir gara-gara
    optimasi ini."""
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(konten)))
        img.thumbnail((_FOTO_BARBER_MAKS_DIMENSI_PX, _FOTO_BARBER_MAKS_DIMENSI_PX), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        if ext in ("jpg", "jpeg"):
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            img.save(buf, format="JPEG", quality=_FOTO_BARBER_KUALITAS_LOSSY, optimize=True)
        elif ext == "webp":
            img.save(buf, format="WEBP", quality=_FOTO_BARBER_KUALITAS_LOSSY)
        elif ext == "png":
            img.save(buf, format="PNG", optimize=True)
        else:
            return konten
        hasil = buf.getvalue()
        return hasil if len(hasil) < len(konten) else konten
    except Exception:
        logging.getLogger("mugen.booking").warning(
            "Gagal memperkecil foto barber, memakai bytes asli dari upload.", exc_info=True)
        return konten


def simpan_foto_barber(barber_id: int, filename_asli: str, konten: bytes) -> str:
    if db.get_barber(barber_id) is None:
        raise ValueError("Barber tidak ditemukan.")
    nama_file, content_type = r2_storage.validasi_dan_beri_nama(
        filename_asli, konten, FOTO_EXT_KE_CONTENT_TYPE, "foto",
        maks_ukuran_bytes=r2_storage.MAKS_UKURAN_GAMBAR_BYTES)
    konten = _perkecil_foto_barber(konten, nama_file.rsplit(".", 1)[-1].lower())
    r2_key_lama = _ambil_foto_r2_key(barber_id)

    if r2_storage.IS_ENABLED:
        r2_key_baru = r2_storage.upload("barbers", nama_file, konten, content_type)
        data_kolom = None
    else:
        r2_key_baru = None
        data_kolom = konten

    with get_conn() as conn:
        conn.execute("UPDATE barbers SET foto_filename = ?, foto_data = ?, foto_r2_key = ? WHERE id = ?",
                      (nama_file, data_kolom, r2_key_baru, barber_id))

    if r2_key_lama and r2_key_lama != r2_key_baru:
        r2_storage.delete(r2_key_lama)
    return nama_file


def _ambil_foto_r2_key(barber_id: int):
    with get_conn() as conn:
        row = conn.execute("SELECT foto_r2_key FROM barbers WHERE id = ?", (barber_id,)).fetchone()
    return row["foto_r2_key"] if row else None


def hapus_foto_barber(barber_id: int):
    barber = db.get_barber(barber_id)
    if barber is None:
        raise ValueError("Barber tidak ditemukan.")
    r2_key = _ambil_foto_r2_key(barber_id)
    with get_conn() as conn:
        conn.execute("UPDATE barbers SET foto_filename = NULL, foto_data = NULL, foto_r2_key = NULL WHERE id = ?", (barber_id,))
    if r2_key:
        r2_storage.delete(r2_key)


def get_foto_barber_data(barber_id: int):
    with get_conn() as conn:
        row = conn.execute("SELECT foto_filename, foto_data, foto_r2_key FROM barbers WHERE id = ?", (barber_id,)).fetchone()
    if row is None or not row["foto_filename"]:
        return None, None
    ext = row["foto_filename"].rsplit(".", 1)[-1].lower()
    content_type = FOTO_EXT_KE_CONTENT_TYPE.get(ext, "application/octet-stream")
    if row["foto_r2_key"]:
        data, r2_content_type = r2_storage.get_bytes(row["foto_r2_key"])
        if data is not None:
            return data, r2_content_type or content_type
    if row["foto_data"] is not None:
        return bytes(row["foto_data"]), content_type
    return None, None


def set_urutan_service(service_id: int, urutan: int):
    if db.get_service(service_id) is None:
        raise ValueError("Layanan tidak ditemukan.")
    with get_conn() as conn:
        conn.execute("UPDATE services SET urutan = ? WHERE id = ?", (int(urutan), service_id))
