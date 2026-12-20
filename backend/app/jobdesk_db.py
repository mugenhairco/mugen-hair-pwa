"""
jobdesk_db.py — FITUR Kru (OB): Jobdesk (checklist pekerjaan harian)
=============================================================================
Daftar pekerjaan 100% diatur Owner (TIDAK ADA yang hardcoded) -- Owner
menambah/mengedit/menghapus/mengaktifkan-nonaktifkan `jobdesk`, menugaskan
tiap jobdesk ke SATU Kru (`jobdesk.barber_id`, PERMINTAAN Owner: "ditugaskan
per Kru", bukan daftar bersama). Kru menandai jobdesk-nya selesai hari ini
lewat `tandai_selesai()` -- waktu SELALU diambil dari server
(attendance_db._sekarang_wib()), TIDAK PERNAH dari input Kru, supaya Kru
tidak bisa memanipulasi waktu penyelesaian (PERMINTAAN Owner eksplisit).

Riwayat (`jobdesk_completion`) PERMANEN: `jobdesk_id` di baris riwayat
TIDAK PERNAH dihapus/ditimpa saat jobdesk induknya diedit/dinonaktifkan/
dihapus -- `nama_snapshot` menyimpan nama jobdesk PERSIS seperti saat
diselesaikan, jadi riwayat lama tetap bisa dibaca apa adanya walau nama
jobdesk-nya kemudian diubah, atau jobdesk-nya sendiri sudah tidak ada lagi
(lihat jobdesk_migrasi.py -- `jobdesk_id` di tabel riwayat SENGAJA tanpa FK
constraint).

REVISI (PERMINTAAN Owner: jenis pekerjaan "Berkala" -- dicentang ULANG tiap
interval tertentu dalam satu hari, mis. menyapu tiap 2 jam mulai 08:00):
`jobdesk.jenis` ('satu_kali', perilaku LAMA byte-for-byte / 'berkala', BARU).
Jobdesk berkala punya `jam_mulai_pengulangan` (milik jobdesk itu sendiri,
INDEPENDEN dari jam kerja Kru) + `interval_menit`, dan WAJIB ditugaskan ke
SATU Kru yang SUDAH punya `jam_kerja_mulai`/`jam_kerja_selesai` terisi
(lihat `_validasi_berkala()`) -- batas "hari operasional" periode berkala
MENGIKUTI `jam_kerja_selesai` PRIBADI Kru itu (DIKONFIRMASI eksplisit oleh
Owner, BUKAN jam tutup toko/booking) -- lihat `_hitung_periode()`.

Setiap periode berkala adalah baris `jobdesk_completion` TERSENDIRI
(`periode_mulai` = jam mulai periode itu, "HH:MM") -- status 4 nilai:
"belum_waktunya" (dihitung, TIDAK disimpan) / "bisa_dikerjakan" (dihitung,
TIDAK disimpan) / "selesai" (disimpan saat Kru mencentang) / "terlewat"
(DISIMPAN lazy pertama kali checklist HARI ITU dibaca setelah periodenya
tutup -- lihat `_materialisasi_terlewat()`; SENGAJA cuma utk hari berjalan,
BUKAN tanggal lampau, supaya perubahan interval/jam mulai TIDAK PERNAH
menghasilkan riwayat "palsu" utk hari yang belum pernah dilihat siapa pun).
Jadwal TIDAK PERNAH bergeser karena Kru telat/lupa -- periode murni fungsi
waktu absolut (`jam_mulai_pengulangan` + kelipatan `interval_menit`), bukan
relatif ke kapan Kru terakhir mencentang.
"""

from datetime import datetime

import attendance_db
import database as db
from database import get_conn
from db_compat import IntegrityError

JENIS_SATU_KALI = "satu_kali"
JENIS_BERKALA = "berkala"
_JENIS_VALID = {JENIS_SATU_KALI, JENIS_BERKALA}

STATUS_SELESAI = "selesai"
STATUS_TERLEWAT = "terlewat"
STATUS_BISA_DIKERJAKAN = "bisa_dikerjakan"
STATUS_BELUM_WAKTUNYA = "belum_waktunya"


def _pastikan_jobdesk_tenant_sama(jobdesk: dict | None, tenant_id: int):
    if jobdesk is None or jobdesk.get("tenant_id") != tenant_id:
        raise ValueError("Pekerjaan tidak ditemukan.")


def _validasi_jam_hhmm(jam: str):
    try:
        datetime.strptime(jam, "%H:%M")
    except (ValueError, TypeError):
        raise ValueError(f"Format jam tidak valid: {jam!r} (harus HH:MM).")


def _ke_menit(jam_hhmm: str) -> int:
    jam, menit = jam_hhmm.split(":")
    return int(jam) * 60 + int(menit)


def _dari_menit(menit_total: int) -> str:
    return f"{menit_total // 60:02d}:{menit_total % 60:02d}"


def _hitung_periode(jam_mulai: str, interval_menit: int, jam_tutup: str) -> list:
    """[(periode_mulai, periode_selesai), ...] HH:MM utk SATU hari --
    `periode_mulai` dimulai persis dari `jam_mulai` (milik jobdesk), berlanjut
    tiap `interval_menit`, SELAMA titik mulainya < `jam_tutup` (eksklusif,
    pola sama persis booking_db.py::_di_luar_jam_operasional). `periode_
    selesai` = mulai periode berikutnya, ATAU `jam_tutup` utk periode
    TERAKHIR -- ini yang membuat periode terakhir "ditandai terlewat pada
    akhir hari operasional" (di sini: jam_kerja_selesai Kru yang
    ditugaskan). `jam_mulai` >= `jam_tutup` -> list kosong (tidak ada
    periode sama sekali hari itu -- kasus pinggir, Owner salah atur, bukan
    error keras)."""
    mulai_menit = _ke_menit(jam_mulai)
    tutup_menit = _ke_menit(jam_tutup)
    titik = []
    t = mulai_menit
    while t < tutup_menit:
        titik.append(t)
        t += interval_menit
    hasil = []
    for i, t in enumerate(titik):
        akhir = titik[i + 1] if i + 1 < len(titik) else tutup_menit
        hasil.append((_dari_menit(t), _dari_menit(akhir)))
    return hasil


def _validasi_berkala(jenis: str, jam_mulai_pengulangan, interval_menit, barber_id):
    """Dipanggil HANYA kalau state efektif (setelah simpan) jenisnya
    'berkala' -- lihat docstring modul utk kenapa batas jamnya ikut Kru,
    bukan toko."""
    if jenis != JENIS_BERKALA:
        return
    if not jam_mulai_pengulangan or not interval_menit:
        raise ValueError("Pekerjaan berkala wajib diisi jam mulai pengulangan dan interval.")
    _validasi_jam_hhmm(jam_mulai_pengulangan)
    if not isinstance(interval_menit, int) or interval_menit <= 0:
        raise ValueError("Interval pengulangan harus angka lebih dari 0 menit.")
    if barber_id is None:
        raise ValueError("Pekerjaan berkala harus ditugaskan ke satu Kru yang sudah punya jam kerja pribadi.")
    barber = db.get_barber(barber_id)
    if barber is None or not barber.get("jam_kerja_mulai") or not barber.get("jam_kerja_selesai"):
        raise ValueError("Pekerjaan berkala harus ditugaskan ke Kru yang sudah diberi jam kerja pribadi "
                          "(atur lewat Setting > Karyawan > Edit).")


def get_jobdesk(jobdesk_id: int) -> dict | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM jobdesk WHERE id = ?", (jobdesk_id,)).fetchone()
        return dict(row) if row else None


def get_jobdesk_list(tenant_id: int, barber_id: int = None, hanya_aktif: bool = False) -> list:
    """Daftar master jobdesk (tampilan kelola Owner) -- urut `urutan` lalu
    `nama` (pola sama seperti get_services()/get_barbers())."""
    klausa = ["tenant_id = ?"]
    params = [tenant_id]
    if barber_id is not None:
        klausa.append("barber_id = ?")
        params.append(barber_id)
    if hanya_aktif:
        klausa.append("aktif = 1")
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM jobdesk WHERE {' AND '.join(klausa)} ORDER BY urutan, nama", params,
        ).fetchall()
        return [dict(r) for r in rows]


def tambah_jobdesk(nama: str, tenant_id: int, barber_id: int = None, urutan: int = None,
                    jenis: str = JENIS_SATU_KALI, jam_mulai_pengulangan: str = None,
                    interval_menit: int = None) -> int:
    nama = (nama or "").strip()
    if not nama:
        raise ValueError("Nama pekerjaan tidak boleh kosong.")
    jenis = (jenis or JENIS_SATU_KALI).strip()
    if jenis not in _JENIS_VALID:
        raise ValueError(f"Jenis pekerjaan tidak dikenal: {jenis}")
    if jenis == JENIS_SATU_KALI:
        jam_mulai_pengulangan = None
        interval_menit = None
    else:
        _validasi_berkala(jenis, jam_mulai_pengulangan, interval_menit, barber_id)
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        if urutan is None:
            baris = conn.execute(
                "SELECT COALESCE(MAX(urutan), -1) + 1 AS u FROM jobdesk WHERE tenant_id = ?", (tenant_id,),
            ).fetchone()
            urutan = baris["u"]
        cur = conn.execute(
            "INSERT INTO jobdesk (tenant_id, nama, aktif, barber_id, urutan, jenis, jam_mulai_pengulangan, "
            "interval_menit, created_at) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)",
            (tenant_id, nama, barber_id, urutan, jenis, jam_mulai_pengulangan, interval_menit, now),
        )
        return cur.lastrowid


def update_jobdesk(jobdesk_id: int, tenant_id: int, nama: str = None, aktif: bool = None,
                    barber_id: int = None, hapus_penugasan: bool = False,
                    jenis: str = None, jam_mulai_pengulangan: str = None, interval_menit: int = None):
    """`hapus_penugasan=True` melepas assignment (barber_id -> NULL) --
    dibedakan dari `barber_id=None` (default, berarti "tidak diubah") supaya
    endpoint bisa membedakan "tidak dikirim" vs "sengaja dikosongkan".

    REVISI (PERMINTAAN Owner: jenis "Berkala"): `jenis`/`jam_mulai_
    pengulangan`/`interval_menit` SELALU dikirim BERSAMAAN sebagai satu
    paket kalau jenis/jadwalnya memang diubah (frontend mengirim state form
    LENGKAP setiap submit, pola sama seperti `nama`/`barber_id` yang sudah
    ada) -- `jenis=None` berarti jenis/jadwal TIDAK disentuh sama sekali
    (mis. form ini cuma toggle Aktifkan/Nonaktifkan). Jobdesk `berkala`
    TIDAK BISA dilepas penugasannya (`hapus_penugasan`) -- tidak ada lagi
    acuan jam tutup kalau begitu; ganti ke Kru LAIN tetap boleh, asal Kru
    baru itu juga sudah punya jam kerja pribadi (divalidasi ulang)."""
    jobdesk = get_jobdesk(jobdesk_id)
    _pastikan_jobdesk_tenant_sama(jobdesk, tenant_id)
    if nama is not None and not nama.strip():
        raise ValueError("Nama pekerjaan tidak boleh kosong.")

    barber_id_efektif = None if hapus_penugasan else (barber_id if barber_id is not None else jobdesk["barber_id"])
    if jenis is not None:
        jenis = jenis.strip()
        if jenis not in _JENIS_VALID:
            raise ValueError(f"Jenis pekerjaan tidak dikenal: {jenis}")
        if jenis == JENIS_SATU_KALI:
            jam_mulai_pengulangan = None
            interval_menit = None
        if jenis == JENIS_BERKALA and hapus_penugasan:
            raise ValueError("Pekerjaan berkala tidak bisa dilepas penugasannya -- "
                              "jadwalnya mengikuti jam kerja Kru yang ditugaskan.")
        _validasi_berkala(jenis, jam_mulai_pengulangan, interval_menit, barber_id_efektif)
    elif jobdesk["jenis"] == JENIS_BERKALA:
        if hapus_penugasan:
            raise ValueError("Pekerjaan berkala tidak bisa dilepas penugasannya -- "
                              "jadwalnya mengikuti jam kerja Kru yang ditugaskan.")
        if barber_id is not None:
            # Ganti Kru pada jobdesk berkala yang SUDAH berkala (jenis/jadwal
            # tidak disentuh form ini) -- tetap validasi Kru BARU itu.
            _validasi_berkala(JENIS_BERKALA, jobdesk["jam_mulai_pengulangan"], jobdesk["interval_menit"],
                               barber_id_efektif)

    data = {}
    if nama is not None:
        data["nama"] = nama.strip()
    if aktif is not None:
        data["aktif"] = 1 if aktif else 0
    if hapus_penugasan:
        data["barber_id"] = None
    elif barber_id is not None:
        data["barber_id"] = barber_id
    if jenis is not None:
        data["jenis"] = jenis
        data["jam_mulai_pengulangan"] = jam_mulai_pengulangan
        data["interval_menit"] = interval_menit
    if not data:
        return
    data["updated_at"] = datetime.now().isoformat(timespec="seconds")
    set_clause = ", ".join(f"{k} = ?" for k in data)
    with get_conn() as conn:
        conn.execute(f"UPDATE jobdesk SET {set_clause} WHERE id = ?", (*data.values(), jobdesk_id))


def hapus_jobdesk(jobdesk_id: int, tenant_id: int):
    """Hapus PERMANEN baris master -- riwayat (`jobdesk_completion`) TIDAK
    ikut terhapus (tidak ada FK, `nama_snapshot` berdiri sendiri, lihat
    docstring modul ini)."""
    jobdesk = get_jobdesk(jobdesk_id)
    _pastikan_jobdesk_tenant_sama(jobdesk, tenant_id)
    with get_conn() as conn:
        conn.execute("DELETE FROM jobdesk WHERE id = ?", (jobdesk_id,))


def _materialisasi_terlewat(tenant_id: int, jobdesk_id: int, nama: str, barber_id: int,
                             tanggal: str, periode_mulai: str):
    """Catat PERMANEN satu periode berkala yang sudah lewat tanpa dicentang
    -- IDEMPOTEN: `IntegrityError` dari index unique parsial
    (idx_jobdesk_completion_periode) diabaikan, berarti SUDAH ada baris utk
    periode ini (baik 'selesai' -- Kru sempat mencentang tepat sebelum
    periode ditutup -- atau 'terlewat' dari pembaca lain yang lebih dulu).
    HANYA dipanggil utk `tanggal` == hari ini, lihat docstring modul."""
    now_iso = attendance_db._sekarang_wib().isoformat(timespec="seconds")
    try:
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO jobdesk_completion (tenant_id, jobdesk_id, nama_snapshot, barber_id, tanggal, "
                "periode_mulai, status, selesai_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 'terlewat', NULL, ?)",
                (tenant_id, jobdesk_id, nama, barber_id, tanggal, periode_mulai, now_iso),
            )
    except IntegrityError:
        pass


def get_checklist_hari_ini(barber_id: int, tenant_id: int, tanggal: str = None) -> list:
    """Checklist Kru untuk satu tanggal (default hari ini, WIB) -- hanya
    jobdesk AKTIF yang ditugaskan ke barber_id ini. Urutan hasil: SEMUA
    jobdesk 'berkala' dulu (satu baris PER PERIODE hari itu), baru 'satu_kali'
    (urutan dalam masing-masing kelompok tetap `urutan, nama`).

    Tiap item SELALU punya `status` (satu dari STATUS_*/BELUM_WAKTUNYA/
    BISA_DIKERJAKAN) + `selesai` (bool, KOMPAT dashboard_kru.js yang sudah
    ada) + `periode_mulai`/`periode_selesai` (None utk 'satu_kali')."""
    sekarang = attendance_db._sekarang_wib()
    if tanggal is None:
        tanggal = sekarang.strftime("%Y-%m-%d")
    hari_ini = tanggal == sekarang.strftime("%Y-%m-%d")
    jam_sekarang = sekarang.strftime("%H:%M") if hari_ini else None

    barber = db.get_barber(barber_id)
    jam_kerja_selesai = barber.get("jam_kerja_selesai") if barber else None

    with get_conn() as conn:
        jobdesk_rows = conn.execute(
            "SELECT * FROM jobdesk WHERE tenant_id = ? AND barber_id = ? AND aktif = 1 ORDER BY urutan, nama",
            (tenant_id, barber_id),
        ).fetchall()
        completion_rows = conn.execute(
            "SELECT jobdesk_id, periode_mulai, status, selesai_at FROM jobdesk_completion "
            "WHERE tenant_id = ? AND barber_id = ? AND tanggal = ?",
            (tenant_id, barber_id, tanggal),
        ).fetchall()
    completion_map = {(r["jobdesk_id"], r["periode_mulai"]): r for r in completion_rows}

    hasil_berkala, hasil_satu_kali = [], []
    for j in jobdesk_rows:
        if j["jenis"] == JENIS_BERKALA:
            if not j["jam_mulai_pengulangan"] or not j["interval_menit"] or not jam_kerja_selesai:
                continue  # data tak lengkap (dicegah validasi simpan) -- lewati diam-diam, bukan error keras.
            for p_mulai, p_selesai in _hitung_periode(j["jam_mulai_pengulangan"], j["interval_menit"], jam_kerja_selesai):
                existing = completion_map.get((j["id"], p_mulai))
                if existing:
                    status, selesai_at = existing["status"], existing["selesai_at"]
                elif hari_ini and jam_sekarang < p_mulai:
                    status, selesai_at = STATUS_BELUM_WAKTUNYA, None
                elif hari_ini and p_mulai <= jam_sekarang < p_selesai:
                    status, selesai_at = STATUS_BISA_DIKERJAKAN, None
                else:
                    status, selesai_at = STATUS_TERLEWAT, None
                    if hari_ini:
                        _materialisasi_terlewat(tenant_id, j["id"], j["nama"], barber_id, tanggal, p_mulai)
                hasil_berkala.append({
                    "id": j["id"], "nama": j["nama"], "jenis": JENIS_BERKALA,
                    "periode_mulai": p_mulai, "periode_selesai": p_selesai,
                    "status": status, "selesai": status == STATUS_SELESAI, "selesai_at": selesai_at,
                })
        else:
            existing = completion_map.get((j["id"], None))
            status = STATUS_SELESAI if existing else STATUS_BISA_DIKERJAKAN
            hasil_satu_kali.append({
                "id": j["id"], "nama": j["nama"], "jenis": JENIS_SATU_KALI,
                "periode_mulai": None, "periode_selesai": None,
                "status": status, "selesai": status == STATUS_SELESAI,
                "selesai_at": existing["selesai_at"] if existing else None,
            })
    return hasil_berkala + hasil_satu_kali


def tandai_selesai(jobdesk_id: int, barber_id: int, tenant_id: int) -> dict:
    """Waktu selesai SELALU dari server (attendance_db._sekarang_wib()) --
    TIDAK PERNAH menerima jam/tanggal dari input Kru (PERMINTAAN Owner:
    "Kru tidak boleh memanipulasi waktu penyelesaian").

    REVISI (jenis 'berkala'): endpoint TIDAK menerima `periode_mulai` dari
    klien -- backend sendiri menghitung periode mana yang SEDANG AKTIF
    SEKARANG (waktu server + jadwal jobdesk + jam_kerja_selesai Kru ini),
    lalu menandai PERIODE ITU selesai. Ditolak (ValueError) kalau tidak ada
    periode aktif saat ini (belum waktunya periode manapun / sudah lewat
    semua hari itu) -- validasi waktu checklist WAJIB di backend."""
    jobdesk = get_jobdesk(jobdesk_id)
    _pastikan_jobdesk_tenant_sama(jobdesk, tenant_id)
    if jobdesk.get("barber_id") != barber_id:
        raise ValueError("Pekerjaan ini bukan tugas Anda.")
    if not jobdesk.get("aktif"):
        raise ValueError("Pekerjaan ini sudah dinonaktifkan Owner.")
    sekarang = attendance_db._sekarang_wib()
    tanggal = sekarang.strftime("%Y-%m-%d")
    now_iso = sekarang.isoformat(timespec="seconds")

    periode_mulai = None
    if jobdesk["jenis"] == JENIS_BERKALA:
        barber = db.get_barber(barber_id)
        jam_kerja_selesai = barber.get("jam_kerja_selesai") if barber else None
        if not jam_kerja_selesai:
            raise ValueError("Jam kerja Kru ini belum/sudah tidak diatur -- hubungi Owner.")
        jam_sekarang = sekarang.strftime("%H:%M")
        for p_mulai, p_selesai in _hitung_periode(jobdesk["jam_mulai_pengulangan"], jobdesk["interval_menit"],
                                                    jam_kerja_selesai):
            if p_mulai <= jam_sekarang < p_selesai:
                periode_mulai = p_mulai
                break
        if periode_mulai is None:
            raise ValueError("Belum waktunya, atau sudah lewat waktu, untuk periode pekerjaan ini saat ini.")

    try:
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO jobdesk_completion (tenant_id, jobdesk_id, nama_snapshot, barber_id, tanggal, "
                "periode_mulai, status, selesai_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 'selesai', ?, ?)",
                (tenant_id, jobdesk_id, jobdesk["nama"], barber_id, tanggal, periode_mulai, now_iso, now_iso),
            )
    except IntegrityError:
        raise ValueError("Pekerjaan ini sudah ditandai selesai untuk periode ini." if periode_mulai
                          else "Pekerjaan ini sudah ditandai selesai hari ini.")
    return {"jobdesk_id": jobdesk_id, "nama": jobdesk["nama"], "selesai_at": now_iso, "tanggal": tanggal,
            "periode_mulai": periode_mulai}


def get_riwayat_pekerjaan(tenant_id: int, barber_id: int = None, tanggal_dari: str = None,
                           tanggal_sampai: str = None) -> list:
    """Riwayat selesai/terlewat -- Kru: `barber_id` = dirinya sendiri (lihat
    _pastikan_akses_sendiri di router). Owner/Admin (izin_pekerjaan_kelola):
    `barber_id=None` = SEMUA Kru, bisa difilter per tanggal. Baris dibaca
    APA ADANYA dari `jobdesk_completion` (TANPA materialisasi `terlewat`
    tambahan -- lihat docstring modul: materialisasi cuma utk hari
    berjalan, riwayat jujur cuma menampilkan yang BENAR-BENAR pernah
    tercatat). `ORDER BY ... created_at` (bukan `selesai_at`, yang NULL utk
    baris 'terlewat') supaya urutan tetap konsisten utk kedua status."""
    klausa = ["tenant_id = ?"]
    params = [tenant_id]
    if barber_id is not None:
        klausa.append("barber_id = ?")
        params.append(barber_id)
    if tanggal_dari:
        klausa.append("tanggal >= ?")
        params.append(tanggal_dari)
    if tanggal_sampai:
        klausa.append("tanggal <= ?")
        params.append(tanggal_sampai)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM jobdesk_completion WHERE {' AND '.join(klausa)} ORDER BY tanggal DESC, created_at DESC",
            params,
        ).fetchall()
        hasil = []
        for r in rows:
            baris = dict(r)
            barber = db.get_barber(baris["barber_id"])
            baris["nama_barber"] = barber["nama"] if barber else "(karyawan dihapus)"
            hasil.append(baris)
        return hasil


def hitung_hari_valid_payroll(barber_id: int, tenant_id: int, tanggal_dari: str, tanggal_sampai: str) -> int:
    """PERMINTAAN Owner (payroll otomatis Kru): "hari valid" = baris
    attendance_logs dengan check_in_at DAN check_out_at SAMA-SAMA terisi
    (termasuk hasil koreksi yang disetujui, lihat attendance_db.py::
    _terapkan_koreksi_ke_log() -- menulis ke tabel yang SAMA)."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS jumlah FROM attendance_logs "
            "WHERE barber_id = ? AND tenant_id = ? AND tanggal >= ? AND tanggal <= ? "
            "AND check_in_at IS NOT NULL AND check_out_at IS NOT NULL",
            (barber_id, tenant_id, tanggal_dari, tanggal_sampai),
        ).fetchone()
        return row["jumlah"]


def hapus_riwayat_pekerjaan_sebelum(tenant_id: int, sebelum_tanggal: str) -> int:
    """FITUR Pembersihan Data Bulanan Otomatis (PERMINTAAN Owner, lihat
    data_purge_db.py): hapus PERMANEN baris `jobdesk_completion` (Riwayat
    Pekerjaan -- dilihat User Kru MAUPUN Owner/Admin lewat get_riwayat_
    pekerjaan() di atas) milik tenant ini bertanggal lebih lama dari
    `sebelum_tanggal` ("YYYY-MM-01").

    TIDAK butuh arsip PDF (PERMINTAAN eksplisit Owner) -- masuk "Kelompok
    2" data_purge_db.py (hapus langsung, pola SAMA seperti Booking/Log
    Audit/Pengajuan Koreksi/Libur): riwayat checklist pekerjaan murni
    catatan operasional harian, tidak ada nilai uang yang perlu diarsipkan
    dulu sebelum dihapus.

    AMAN dihapus tanpa penjagaan "cutoff tercapai" tambahan (beda dari
    kuota_libur_db.hapus_riwayat_libur_sebelum()) -- baris 'terlewat'
    HANYA pernah dimaterialisasi utk HARI BERJALAN (lihat docstring modul,
    `_materialisasi_terlewat()`), TIDAK PERNAH dibuat ulang utk tanggal
    lampau, jadi tidak ada risiko baris yang sudah dihapus "hidup lagi"
    saat Riwayat bulan itu dilihat ulang. `jobdesk_id` di baris riwayat
    SENGAJA tanpa FK (lihat docstring modul) -- menghapus di sini TIDAK
    menyentuh `jobdesk` master sama sekali, termasuk yang masih aktif.
    Mengembalikan jumlah baris yang terhapus."""
    with get_conn() as conn:
        return conn.execute(
            "DELETE FROM jobdesk_completion WHERE tenant_id = ? AND tanggal < ?",
            (tenant_id, sebelum_tanggal),
        ).rowcount
