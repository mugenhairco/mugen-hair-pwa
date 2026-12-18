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
"""

from datetime import datetime

import attendance_db
import database as db
from database import get_conn
from db_compat import IntegrityError


def _pastikan_jobdesk_tenant_sama(jobdesk: dict | None, tenant_id: int):
    if jobdesk is None or jobdesk.get("tenant_id") != tenant_id:
        raise ValueError("Pekerjaan tidak ditemukan.")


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


def tambah_jobdesk(nama: str, tenant_id: int, barber_id: int = None, urutan: int = None) -> int:
    nama = (nama or "").strip()
    if not nama:
        raise ValueError("Nama pekerjaan tidak boleh kosong.")
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        if urutan is None:
            baris = conn.execute(
                "SELECT COALESCE(MAX(urutan), -1) + 1 AS u FROM jobdesk WHERE tenant_id = ?", (tenant_id,),
            ).fetchone()
            urutan = baris["u"]
        cur = conn.execute(
            "INSERT INTO jobdesk (tenant_id, nama, aktif, barber_id, urutan, created_at) "
            "VALUES (?, ?, 1, ?, ?, ?)",
            (tenant_id, nama, barber_id, urutan, now),
        )
        return cur.lastrowid


def update_jobdesk(jobdesk_id: int, tenant_id: int, nama: str = None, aktif: bool = None,
                    barber_id: int = None, hapus_penugasan: bool = False):
    """`hapus_penugasan=True` melepas assignment (barber_id -> NULL) --
    dibedakan dari `barber_id=None` (default, berarti "tidak diubah") supaya
    endpoint bisa membedakan "tidak dikirim" vs "sengaja dikosongkan"."""
    jobdesk = get_jobdesk(jobdesk_id)
    _pastikan_jobdesk_tenant_sama(jobdesk, tenant_id)
    if nama is not None and not nama.strip():
        raise ValueError("Nama pekerjaan tidak boleh kosong.")
    data = {}
    if nama is not None:
        data["nama"] = nama.strip()
    if aktif is not None:
        data["aktif"] = 1 if aktif else 0
    if hapus_penugasan:
        data["barber_id"] = None
    elif barber_id is not None:
        data["barber_id"] = barber_id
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


def get_checklist_hari_ini(barber_id: int, tenant_id: int, tanggal: str = None) -> list:
    """Checklist Kru untuk satu tanggal (default hari ini, WIB) -- hanya
    jobdesk AKTIF yang ditugaskan ke barber_id ini."""
    if tanggal is None:
        tanggal = attendance_db._sekarang_wib().strftime("%Y-%m-%d")
    with get_conn() as conn:
        jobdesk_rows = conn.execute(
            "SELECT * FROM jobdesk WHERE tenant_id = ? AND barber_id = ? AND aktif = 1 ORDER BY urutan, nama",
            (tenant_id, barber_id),
        ).fetchall()
        selesai_rows = conn.execute(
            "SELECT jobdesk_id, selesai_at FROM jobdesk_completion WHERE tenant_id = ? AND barber_id = ? AND tanggal = ?",
            (tenant_id, barber_id, tanggal),
        ).fetchall()
    selesai_map = {r["jobdesk_id"]: r["selesai_at"] for r in selesai_rows}
    hasil = []
    for j in jobdesk_rows:
        hasil.append({
            "id": j["id"], "nama": j["nama"],
            "selesai": j["id"] in selesai_map,
            "selesai_at": selesai_map.get(j["id"]),
        })
    return hasil


def tandai_selesai(jobdesk_id: int, barber_id: int, tenant_id: int) -> dict:
    """Waktu selesai SELALU dari server (attendance_db._sekarang_wib()) --
    TIDAK PERNAH menerima jam/tanggal dari input Kru (PERMINTAAN Owner:
    "Kru tidak boleh memanipulasi waktu penyelesaian")."""
    jobdesk = get_jobdesk(jobdesk_id)
    _pastikan_jobdesk_tenant_sama(jobdesk, tenant_id)
    if jobdesk.get("barber_id") != barber_id:
        raise ValueError("Pekerjaan ini bukan tugas Anda.")
    if not jobdesk.get("aktif"):
        raise ValueError("Pekerjaan ini sudah dinonaktifkan Owner.")
    sekarang = attendance_db._sekarang_wib()
    tanggal = sekarang.strftime("%Y-%m-%d")
    now_iso = sekarang.isoformat(timespec="seconds")
    try:
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO jobdesk_completion (tenant_id, jobdesk_id, nama_snapshot, barber_id, tanggal, "
                "selesai_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (tenant_id, jobdesk_id, jobdesk["nama"], barber_id, tanggal, now_iso, now_iso),
            )
    except IntegrityError:
        raise ValueError("Pekerjaan ini sudah ditandai selesai hari ini.")
    return {"jobdesk_id": jobdesk_id, "nama": jobdesk["nama"], "selesai_at": now_iso, "tanggal": tanggal}


def get_riwayat_pekerjaan(tenant_id: int, barber_id: int = None, tanggal_dari: str = None,
                           tanggal_sampai: str = None) -> list:
    """Riwayat selesai -- Kru: `barber_id` = dirinya sendiri (lihat
    _pastikan_akses_sendiri di router). Owner/Admin (izin_pekerjaan_kelola):
    `barber_id=None` = SEMUA Kru, bisa difilter per tanggal."""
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
            f"SELECT * FROM jobdesk_completion WHERE {' AND '.join(klausa)} ORDER BY tanggal DESC, selesai_at DESC",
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
