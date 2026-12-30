"""
pengaturan_service.py — Manajemen Layanan tambahan (TAHAP 10)
================================================================
`database.py` (Tahap 2) SUDAH punya get_services/add_service/update_service/
hapus_service/service_sudah_dipakai — dipakai APA ADANYA (tidak diduplikasi).
File ini hanya menambah:
1. Field `modal` per layanan (kolom baru dari pengaturan_migrasi.py) — sejak
   REVISI Struktur Setting (lihat revisi_setting_migrasi.py), field ini
   DIPAKAI oleh hitung_komisi_service() di database.py sebagai "Harga Modal"
   yang dikurangkan dari harga sebelum dikali Persentase Komisi (mengganti
   skema lama Potongan Modal Chemical berbasis nama service) — jadi bukan
   lagi field murni tampilan seperti sebelumnya.
2. Field `durasi_menit` per layanan (kolom baru dari booking_migrasi.py,
   modul BOOKING) — dipakai untuk menghitung berapa slot jadwal yang perlu
   diblokir saat customer booking online, TIDAK dipakai di hitung_komisi_service
   ataupun perhitungan bisnis lain yang sudah ada.
3. FITUR BARU Komisi Per Layanan: `komisi_tipe` ('persen'/'nominal') + `komisi_nilai` per layanan
   (menggantikan Persentase Komisi global Setting > Komisi) -- lihat komisi_layanan_migrasi.py.
4. Validasi harga/modal/durasi tidak boleh negatif, dan pesan error ramah
   untuk nama layanan kosong/duplikat (database.py mengandalkan UNIQUE
   constraint SQLite untuk itu).

Catatan: `get_services()`/`get_service()` di database.py memakai `SELECT *`,
jadi kolom `modal`/`durasi_menit` otomatis ikut ke luar begitu kolom itu
ada — tidak perlu fungsi baca terpisah.
"""

from db_compat import IntegrityError
import database as db
from database import get_conn
import booking_db

# PERMINTAAN Owner (dropdown Interval Slot & Durasi Layanan, Setting >
# Booking/Layanan): durasi layanan WAJIB kelipatan Interval Slot tenant ini
# (lihat booking_db.get_booking_settings()["interval_menit"], sekarang
# dibatasi hanya 30/60 menit -- lihat update_booking_settings()) supaya
# setiap kandidat jam booking (hitung_slot(), langkahnya = interval) SELALU
# pas dengan akhir layanan, tidak pernah menyisakan sisa menit "ganjil" yang
# tidak bisa ditawarkan sebagai slot berikutnya.
DURASI_MAKS_MENIT = 240  # 4 jam -- batas atas dropdown Durasi Layanan


def _validasi_angka(nama_field: str, nilai):
    if nilai is not None and nilai < 0:
        raise ValueError(f"{nama_field} tidak boleh negatif.")


def _validasi_durasi_kelipatan_interval(durasi_menit: int, tenant_id: int = None):
    if not durasi_menit or durasi_menit <= 0:
        raise ValueError("Durasi harus lebih dari 0 menit.")
    if durasi_menit > DURASI_MAKS_MENIT:
        raise ValueError(f"Durasi maksimal {DURASI_MAKS_MENIT} menit (4 jam).")
    interval = booking_db.get_booking_settings(tenant_id=tenant_id)["interval_menit"]
    if durasi_menit % interval != 0:
        raise ValueError(
            f"Durasi harus kelipatan {interval} menit (sesuai Interval Slot di Setting > Booking) -- "
            f"mis. {interval}, {interval * 2}, {interval * 3} menit, dst."
        )


def _validasi_komisi(komisi_tipe: str, komisi_nilai, harga, modal=0):
    """FITUR BARU Komisi Per Layanan: 'persen' 0-100, 'nominal' >= 0 dan TIDAK boleh melebihi (Harga - Modal)
    layanan (PERMINTAAN Owner: komisi nominal tidak boleh membuat toko rugi). Return (tipe, nilai) yang
    sudah dinormalkan (nominal dibulatkan ke rupiah utuh)."""
    if komisi_tipe not in (db.KOMISI_TIPE_PERSEN, db.KOMISI_TIPE_NOMINAL):
        raise ValueError("Jenis komisi harus Persentase (%) atau Nominal (Rp).")
    if komisi_nilai is None:
        raise ValueError("Nilai komisi wajib diisi.")
    nilai = float(komisi_nilai)
    if nilai != nilai or nilai < 0:  # NaN / negatif
        raise ValueError("Komisi tidak boleh negatif.")
    if komisi_tipe == db.KOMISI_TIPE_PERSEN:
        if nilai > 100:
            raise ValueError("Komisi persentase maksimal 100%.")
        return komisi_tipe, nilai
    nilai = float(round(nilai))
    if harga is not None:
        batas = max(0, int(harga) - int(modal or 0))
        if nilai > batas:
            raise ValueError(
                f"Komisi nominal tidak boleh lebih besar dari Harga - Modal (maksimal Rp {batas:,}).".replace(",", "."))
    return komisi_tipe, nilai


def set_komisi(service_id: int, komisi_tipe: str, komisi_nilai: float):
    with get_conn() as conn:
        conn.execute("UPDATE services SET komisi_tipe = ?, komisi_nilai = ? WHERE id = ?",
                     (komisi_tipe, float(komisi_nilai), service_id))


def set_modal(service_id: int, modal: int):
    with get_conn() as conn:
        conn.execute("UPDATE services SET modal = ? WHERE id = ?", (int(modal), service_id))


def set_durasi(service_id: int, durasi_menit: int):
    with get_conn() as conn:
        conn.execute("UPDATE services SET durasi_menit = ? WHERE id = ?", (int(durasi_menit), service_id))


def tambah_service_lengkap(nama: str, harga: int, modal: int = 0,
                            pakai_potongan_chemical: bool = None, durasi_menit: int = 60,
                            tenant_id: int = None, komisi_tipe: str = None, komisi_nilai: float = None) -> int:
    if not (nama or "").strip():
        raise ValueError("Nama layanan tidak boleh kosong.")
    _validasi_angka("Harga", harga)
    _validasi_angka("Modal", modal)
    _validasi_durasi_kelipatan_interval(durasi_menit, tenant_id=tenant_id)
    # Komisi tidak diisi (pemanggil lama) -> default persen 40, sama seperti layanan lama hasil migrasi.
    komisi_tipe, komisi_nilai = _validasi_komisi(
        komisi_tipe or db.KOMISI_TIPE_PERSEN,
        db.KOMISI_PERSEN_DEFAULT if komisi_nilai is None else komisi_nilai, harga, modal)
    try:
        service_id = db.add_service(nama, harga, pakai_potongan_chemical, tenant_id=tenant_id)
    except IntegrityError:
        raise ValueError(f"Nama layanan '{nama.strip()}' sudah dipakai.")
    set_modal(service_id, modal)
    set_durasi(service_id, durasi_menit)
    set_komisi(service_id, komisi_tipe, komisi_nilai)
    return service_id


def update_service_lengkap(service_id: int, nama: str = None, harga: int = None, modal: int = None,
                            pakai_potongan_chemical: bool = None, aktif: bool = None,
                            durasi_menit: int = None, komisi_tipe: str = None, komisi_nilai: float = None):
    service_lama = db.get_service(service_id)
    if service_lama is None:
        raise ValueError("Layanan tidak ditemukan.")
    if nama is not None and not nama.strip():
        raise ValueError("Nama layanan tidak boleh kosong.")
    _validasi_angka("Harga", harga)
    _validasi_angka("Modal", modal)
    if durasi_menit is not None:
        _validasi_durasi_kelipatan_interval(durasi_menit, tenant_id=service_lama.get("tenant_id"))
    # Komisi divalidasi terhadap harga & modal BARU (atau yang lama kalau tidak diubah) -- supaya menurunkan
    # harga / menaikkan modal tidak diam-diam membuat komisi nominal lebih besar dari (Harga - Modal).
    komisi_baru = None
    if komisi_tipe is not None or komisi_nilai is not None or harga is not None or modal is not None:
        tipe_efektif = komisi_tipe or service_lama.get("komisi_tipe") or db.KOMISI_TIPE_PERSEN
        nilai_efektif = komisi_nilai if komisi_nilai is not None else service_lama.get("komisi_nilai")
        if nilai_efektif is None:
            nilai_efektif = db.KOMISI_PERSEN_DEFAULT
        harga_efektif = harga if harga is not None else service_lama["harga"]
        modal_efektif = modal if modal is not None else (service_lama.get("modal") or 0)
        komisi_baru = _validasi_komisi(tipe_efektif, nilai_efektif, harga_efektif, modal_efektif)
    try:
        db.update_service(service_id, nama=nama, harga=harga,
                           pakai_potongan_chemical=pakai_potongan_chemical, aktif=aktif)
    except IntegrityError:
        raise ValueError(f"Nama layanan '{(nama or '').strip()}' sudah dipakai.")
    if modal is not None:
        set_modal(service_id, modal)
    if durasi_menit is not None:
        set_durasi(service_id, durasi_menit)
    if komisi_baru is not None:
        set_komisi(service_id, *komisi_baru)
