"""routers/attendance.py — /api/attendance/* (Modul BARU: Absensi GPS Check In/Out)
=============================================================================
Hak akses (SESUAI SPESIFIKASI, dibahas & disetujui Owner sebelum implementasi):
- superadmin: TIDAK PUNYA akses sama sekali ke modul ini (akun platform,
  bukan operasional tenant -- tidak didaftarkan lewat get_current_user
  biasa, endpoint di sini otomatis menolaknya lewat require_owner_or_staff/
  require_barber_atau_kru, konsisten seluruh modul operasional lain).
- admin (Owner): akses PENUH tanpa syarat (lihat semua endpoint).
- staff (Admin, label UI): boleh MELIHAT (dashboard/riwayat/laporan/audit)
  kalau punya salah satu izin_absensi_* (lihat _cek_akses_lihat()) --
  TAPI mengubah Pengaturan Absensi (PUT /settings) wajib izin eksplisit
  Owner (permissions.izin_absensi_pengaturan).
- barber: HANYA self-service (Check In/Out milik sendiri, status hari ini
  sendiri, riwayat sendiri) -- endpoint /settings, /dashboard, list semua
  barber, dan /audit SEMUA ditolak untuk role ini.
- FITUR Kru (OB): akun role='staff' yang TERHUBUNG ke barber_id (jabatan
  'kru', lihat require_kru/require_barber_atau_kru di auth.py) BERBAGI
  endpoint self-service yang SAMA dengan barber (Check In/Out/status/
  riwayat milik sendiri) -- TIDAK otomatis dapat akses oversight
  (dashboard/daftar/audit) kecuali Owner juga meng-grant salah satu
  izin_absensi_* ke Role "Kru (OB)"-nya (biasanya TIDAK, lihat
  permissions.py::izin_pekerjaan_lihat untuk menu Kru yang sesungguhnya).

"Semua validasi dilakukan di backend. Frontend hanya menampilkan hasil
validasi." -- endpoint check-in/check-out di sini murni meneruskan input
mentah (koordinat GPS, accuracy, dst) ke attendance_db.check_in()/
check_out() yang melakukan SELURUH validasi (radius Haversine, jendela
waktu, akurasi GPS, dst)."""

import re

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

import attendance_db
import database as db
import izin_cuti_db
import laporan_pdf
import permissions
from auth import (get_current_user, require_barber_atau_kru, require_feature, require_menu_feature,
                   require_owner_or_staff, require_permission)

# FITUR Feature Gating "Absensi Karyawan": SELURUH endpoint di router ini
# (Check In/Out, riwayat, dashboard, pengaturan, koreksi, audit, export
# PDF/Excel) digerbang SATU key `izin_absensi_lihat` lewat `dependencies=`
# di level router -- FastAPI menjalankannya untuk SETIAP request ke
# prefix ini, TIDAK PERLU ditambahkan satu per satu ke tiap endpoint.
# REVISI Work #2 (Superadmin Package Permission Tree, diminta Owner): dulu
# kode fitur "absensi" tersendiri (subscription_features, fail-CLOSED
# tanpa grandfather) -- SEKARANG diwakili root key pohon yang sama dipakai
# Role (izin_absensi_lihat, lihat permissions.py::PERMISSION_TREE), dicek
# lewat require_menu_feature() (package-ONLY, BUKAN require_permission --
# endpoint di sini juga dipakai Barber self-service yang tidak lewat
# require_owner_or_staff). Berlaku untuk SEMUA role (Owner/Admin/Barber)
# tanpa kecuali, independen dari gate "barber_app" (login akun barber,
# lihat routers/auth_router.py) -- tenant bisa saja punya barber_app TANPA
# izin_absensi_lihat (barber tetap bisa login & booking, tapi menu Absensi
# tidak bisa dipakai sama sekali), atau sebaliknya.
router = APIRouter(prefix="/api/attendance", tags=["attendance"],
                    dependencies=[Depends(require_menu_feature("izin_absensi_lihat"))])


def _boleh_oversight_absensi(user: dict) -> bool:
    """True kalau staff ini boleh melihat data Absensi SEMUA karyawan
    (oversight: dashboard/daftar/export/koreksi semua orang) --
    izin_absensi_pengaturan/izin_absensi_koreksi SELALU cukup (keduanya
    memang izin administratif eksplisit). izin_absensi_lihat (root, HANYA
    untuk memunculkan menu Absensi di sidebar, lihat nav.js) ikut dihitung
    HANYA untuk staff TANPA barber_id (Admin biasa, pola dari SEBELUM
    fitur Kru (OB) ada, saat role=='staff' selalu berarti akun Admin).

    BUGFIX (laporan: tab Riwayat Koreksi "bocor" ke akun Kru): staff
    DENGAN barber_id (Kru (OB), lihat auth.require_kru) WAJIB punya
    izin_absensi_lihat HANYA supaya bisa memakai Absensi self-service
    sama sekali (Check In/Out miliknya sendiri) -- key itu TIDAK BOLEH
    lagi otomatis berarti oversight untuk akun seperti ini, HARUS izin
    administratif eksplisit (izin_absensi_pengaturan/izin_absensi_koreksi)
    yang sengaja TIDAK diberikan Role "Kru (OB)" minimal manapun."""
    kunci = ["izin_absensi_pengaturan", "izin_absensi_koreksi"]
    if user.get("barber_id") is None:
        kunci.append("izin_absensi_lihat")
    return permissions.has_any(kunci, tenant_id=user.get("tenant_id"), role_id=user.get("custom_role_id"))


def _cek_akses_lihat(user: dict):
    """Owner boleh MELIHAT tanpa syarat -- 'staff' sekarang digerbang level
    menu "Absensi" (Hak Akses Menu, izin_absensi_lihat, REVISI dari
    sebelumnya yang tanpa gerbang permission sama sekali) -- barber &
    superadmin tetap ditolak total (self-service barber lewat endpoint lain,
    lihat require_barber)."""
    if user["role"] == "admin":
        return
    if user["role"] != "staff":
        raise HTTPException(status_code=403, detail="Tidak diizinkan.")
    if not _boleh_oversight_absensi(user):
        raise HTTPException(status_code=403, detail="Admin tidak punya akses ke menu ini. Hubungi Owner.")


_UA_BROWSER_PATTERNS = [
    ("Edge", r"Edg/"), ("Samsung Internet", r"SamsungBrowser/"), ("Opera", r"OPR/|Opera/"),
    ("Chrome", r"Chrome/"), ("Firefox", r"Firefox/"), ("Safari", r"Version/.*Safari/"),
]
_UA_DEVICE_PATTERNS = [
    ("iPhone", r"iPhone"), ("iPad", r"iPad"), ("Android", r"Android"),
    ("Windows", r"Windows"), ("Mac", r"Macintosh"), ("Linux", r"Linux"),
]


def _ekstrak_metadata(request: Request) -> tuple[str, str, str]:
    """Browser/Device (parsing ringan User-Agent, TIDAK butuh dependency
    tambahan) + IP Address (X-Forwarded-For didahulukan -- Render/reverse
    proxy lain selalu ada di depan aplikasi ini, request.client.host akan
    selalu berisi IP proxy internal, BUKAN IP asli pengunjung, kalau header
    itu tidak dicek dulu)."""
    ua = request.headers.get("user-agent", "") or ""
    browser = next((nama for nama, pola in _UA_BROWSER_PATTERNS if re.search(pola, ua)), "Tidak diketahui")
    device = next((nama for nama, pola in _UA_DEVICE_PATTERNS if re.search(pola, ua)), "Tidak diketahui")
    xff = request.headers.get("x-forwarded-for")
    ip = xff.split(",")[0].strip() if xff else (request.client.host if request.client else None)
    return browser, device, ip


# ---------------------------------------------------------------------------
# Pengaturan Absensi
# ---------------------------------------------------------------------------

@router.get("/settings")
def ambil_settings(user: dict = Depends(get_current_user)):
    _cek_akses_lihat(user)
    return attendance_db.get_settings(user["tenant_id"])


class SettingsBody(BaseModel):
    jam_masuk: str | None = None
    toleransi_menit: int | None = None
    jam_pulang: str | None = None
    radius_meter: int | None = None
    lokasi_nama: str | None = None
    lokasi_latitude: float | None = None
    lokasi_longitude: float | None = None
    batas_menit_terlambat: int | None = None
    batas_menit_pulang_awal: int | None = None
    # FITUR Uang Harian Dinamis: lihat catatan lengkap di
    # attendance_db.py::DEFAULT_SETTINGS -- disimpan di attendance_settings
    # (pasangan simetris toleransi_menit) tapi TIDAK dipakai logika Absensi
    # itu sendiri, hanya oleh uang_harian_dinamis_db.py.
    toleransi_pulang_awal_menit: int | None = None
    # FITUR Toleransi Absen Lebih Awal: lihat catatan lengkap di
    # attendance_db.py::DEFAULT_SETTINGS/validasi_checkin() -- menggeser
    # batas AWAL yang diizinkan Check In (jam_masuk - nilai ini), TIDAK
    # mengubah jam_masuk/status tepat_waktu itu sendiri.
    toleransi_absen_awal_menit: int | None = None


@router.put("/settings")
def ubah_settings(body: SettingsBody, user: dict = Depends(require_permission("izin_absensi_pengaturan"))):
    try:
        return attendance_db.set_settings(
            user["tenant_id"], jam_masuk=body.jam_masuk, toleransi_menit=body.toleransi_menit,
            jam_pulang=body.jam_pulang, radius_meter=body.radius_meter, lokasi_nama=body.lokasi_nama,
            lokasi_latitude=body.lokasi_latitude, lokasi_longitude=body.lokasi_longitude,
            batas_menit_terlambat=body.batas_menit_terlambat, batas_menit_pulang_awal=body.batas_menit_pulang_awal,
            toleransi_pulang_awal_menit=body.toleransi_pulang_awal_menit,
            toleransi_absen_awal_menit=body.toleransi_absen_awal_menit,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


# ---------------------------------------------------------------------------
# Self-service Barber
# ---------------------------------------------------------------------------

@router.get("/today")
def status_hari_ini(user: dict = Depends(require_barber_atau_kru)):
    if user.get("barber_id") is None:
        raise HTTPException(status_code=400, detail="Akun ini belum dikaitkan ke data Barber.")
    settings = attendance_db.get_settings(user["tenant_id"])
    log = attendance_db.get_log_hari_ini(user["barber_id"], user["tenant_id"])
    status = attendance_db.hitung_status_hari_ini(log, settings)
    # REDESIGN Dashboard Kru (PERMINTAAN Owner): header sapaan butuh nama
    # ASLI akun ini (barbers.nama), BUKAN username login -- endpoint ini
    # SUDAH dipanggil pages/dashboard_kru.js, jadi field tambahan di sini
    # menghindari endpoint/roundtrip baru. Barber tidak mungkin None (sudah
    # dicek barber_id di atas), tapi dijaga null-safe seperti pola lain.
    barber = db.get_barber(user["barber_id"])
    return {"log": log, "status": status, "settings": settings, "nama_barber": barber["nama"] if barber else None}


class GpsBody(BaseModel):
    latitude: float
    longitude: float
    accuracy: float | None = None
    speed: float | None = None
    heading: float | None = None
    # PERMINTAAN OWNER: barber Check In padahal tercatat sedang Cuti/Izin
    # (disetujui) harus dikonfirmasi dulu -- False (default) di percobaan
    # PERTAMA memicu 409 (lihat di bawah), frontend menampilkan dialog
    # konfirmasi lalu mengirim ULANG dengan field ini True.
    konfirmasi_cuti_izin: bool = False


@router.post("/check-in")
def check_in(body: GpsBody, request: Request, user: dict = Depends(require_barber_atau_kru)):
    if user.get("barber_id") is None:
        raise HTTPException(status_code=400, detail="Akun ini belum dikaitkan ke data Barber.")
    browser, device, ip = _ekstrak_metadata(request)
    # PERMINTAAN OWNER: kalau barber ternyata masuk kerja (Check In)
    # padahal tercatat sedang Cuti/Izin (disetujui) hari ini, konfirmasi
    # dulu -- lihat izin_cuti_db.py::get_pengajuan_aktif_pada_tanggal()/
    # potong_karena_checkin().
    tanggal_hari_ini = attendance_db.tanggal_hari_ini()
    pengajuan_aktif = izin_cuti_db.get_pengajuan_aktif_pada_tanggal(user["barber_id"], tanggal_hari_ini)
    if pengajuan_aktif is not None and not body.konfirmasi_cuti_izin:
        jenis_label = "Izin" if pengajuan_aktif["jenis"] == "izin" else "Cuti"
        raise HTTPException(status_code=409, detail={
            "message": f"Anda tercatat sedang {jenis_label} hari ini "
                       f"({pengajuan_aktif['tanggal_mulai']} s/d {pengajuan_aktif['tanggal_selesai']}). "
                       "Lanjutkan Check In? Sisa hari yang belum dijalani akan disesuaikan dan kuotanya kembali.",
            "sedang_cuti_izin": {
                "jenis": pengajuan_aktif["jenis"],
                "tanggal_mulai": pengajuan_aktif["tanggal_mulai"],
                "tanggal_selesai": pengajuan_aktif["tanggal_selesai"],
            },
        })
    try:
        hasil = attendance_db.check_in(
            user["tenant_id"], user["barber_id"], body.latitude, body.longitude, accuracy=body.accuracy,
            speed=body.speed, heading=body.heading, browser=browser, device=device, ip_address=ip,
        )
    except ValueError as e:
        attendance_db.catat_audit(user["barber_id"], "check_in", False, alasan_gagal=str(e),
                                   latitude=body.latitude, longitude=body.longitude, accuracy=body.accuracy,
                                   browser=browser, device=device, ip_address=ip, tenant_id=user["tenant_id"])
        raise HTTPException(status_code=422, detail=str(e))
    if pengajuan_aktif is not None:
        hasil["cuti_izin_disesuaikan"] = izin_cuti_db.potong_karena_checkin(pengajuan_aktif["id"], tanggal_hari_ini)
    return hasil


@router.post("/check-out")
def check_out(body: GpsBody, request: Request, user: dict = Depends(require_barber_atau_kru)):
    if user.get("barber_id") is None:
        raise HTTPException(status_code=400, detail="Akun ini belum dikaitkan ke data Barber.")
    browser, device, ip = _ekstrak_metadata(request)
    try:
        return attendance_db.check_out(
            user["tenant_id"], user["barber_id"], body.latitude, body.longitude, accuracy=body.accuracy,
            speed=body.speed, heading=body.heading, browser=browser, device=device, ip_address=ip,
        )
    except ValueError as e:
        attendance_db.catat_audit(user["barber_id"], "check_out", False, alasan_gagal=str(e),
                                   latitude=body.latitude, longitude=body.longitude, accuracy=body.accuracy,
                                   browser=browser, device=device, ip_address=ip, tenant_id=user["tenant_id"])
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/history")
def riwayat_sendiri(tanggal_dari: str = None, tanggal_sampai: str = None,
                     user: dict = Depends(require_barber_atau_kru)):
    if user.get("barber_id") is None:
        raise HTTPException(status_code=400, detail="Akun ini belum dikaitkan ke data Barber.")
    return attendance_db.get_log_list(user["tenant_id"], tanggal_dari=tanggal_dari,
                                       tanggal_sampai=tanggal_sampai, barber_id=user["barber_id"])


# ---------------------------------------------------------------------------
# Owner/Admin: Dashboard, daftar, detail, laporan, audit
# ---------------------------------------------------------------------------

@router.get("/dashboard")
def dashboard(user: dict = Depends(get_current_user)):
    _cek_akses_lihat(user)
    return attendance_db.get_ringkasan_dashboard(user["tenant_id"])


@router.get("")
def daftar_absensi(tanggal: str = None, tanggal_dari: str = None, tanggal_sampai: str = None,
                    barber_id: int = None, status: str = None, user: dict = Depends(get_current_user)):
    _cek_akses_lihat(user)
    return attendance_db.get_log_list(user["tenant_id"], tanggal=tanggal, tanggal_dari=tanggal_dari,
                                       tanggal_sampai=tanggal_sampai, barber_id=barber_id, status=status)


@router.get("/pdf")
def daftar_absensi_pdf(tanggal: str = None, tanggal_dari: str = None, tanggal_sampai: str = None,
                        barber_id: int = None, status: str = None, user: dict = Depends(get_current_user),
                        _fitur: dict = Depends(require_feature("export_pdf"))):
    """Route ini didaftarkan SEBELUM /{log_id} supaya 'pdf' tidak ditangkap
    sebagai path parameter log_id."""
    _cek_akses_lihat(user)
    konten = laporan_pdf.buat_pdf_absensi_list(tanggal, tanggal_dari, tanggal_sampai, barber_id, status,
                                                user["username"], tenant_id=user["tenant_id"])
    filename = laporan_pdf.buat_nama_file("absensi")
    return Response(content=konten, media_type="application/pdf",
                     headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.get("/excel")
def daftar_absensi_excel(tanggal: str = None, tanggal_dari: str = None, tanggal_sampai: str = None,
                          barber_id: int = None, status: str = None, user: dict = Depends(get_current_user),
                          _fitur: dict = Depends(require_feature("export_excel"))):
    """REVISI (audit "fitur hardcode di Superadmin"): SEBELUMNYA nebeng gate
    "export_pdf" (lihat riwayat git) -- "Export Excel" sudah ada sebagai
    kode fitur SENDIRI di katalog Superadmin sejak awal, jadi sekarang
    benar-benar dipakai (require_feature("export_excel")) alih-alih diam-
    diam ikut aturan Export PDF, supaya Super Admin bisa mengatur keduanya
    independen per paket (lihat billing_db.py::seed_grandfather_fitur_baru_
    digerbang() -- fitur ini sebelumnya selalu menyala gratis, di-grandfather
    ke SEMUA paket yang sudah ada supaya tenant lama tidak kehilangan akses).

    REVISI Hak Akses (tree permissions.py::PERMISSION_TREE): role-level gate
    BARU `izin_absensi_export_excel` -- SEBELUMNYA hanya digerbang paket
    (require_feature di atas) TANPA izin_* Role sama sekali (migrasi otomatis
    mewarisi True dari izin_absensi_lihat lama supaya staff yang sudah bisa
    lihat Absensi tidak tiba-tiba kehilangan akses Export Excel, lihat
    user_roles_db.py::migrasi_role_staff_default())."""
    _cek_akses_lihat(user)
    if user["role"] == "staff" and not permissions.has("izin_absensi_export_excel",
                                                         tenant_id=user.get("tenant_id"), role_id=user.get("custom_role_id")):
        raise HTTPException(status_code=403, detail="Admin tidak punya izin untuk Export Excel. Hubungi Owner.")
    import attendance_excel
    konten = attendance_excel.buat_excel_absensi_list(tanggal, tanggal_dari, tanggal_sampai, barber_id, status,
                                                        tenant_id=user["tenant_id"])
    filename = laporan_pdf.buat_nama_file("absensi").replace(".pdf", ".xlsx")
    return Response(content=konten, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.get("/audit")
def audit_log(barber_id: int = None, tanggal_dari: str = None, tanggal_sampai: str = None,
              user: dict = Depends(require_owner_or_staff)):
    """Investigasi Owner/Admin (bagian ANTI FAKE GPS spesifikasi) -- daftar
    percobaan check-in/out, berhasil MAUPUN gagal."""
    return attendance_db.get_audit_list(user["tenant_id"], barber_id=barber_id, tanggal_dari=tanggal_dari,
                                         tanggal_sampai=tanggal_sampai)


# PERMINTAAN OWNER (FITUR Pembersihan Data Bulanan Otomatis): tombol manual
# "Hapus Semua Log Audit" dan "Hapus Riwayat Absensi Karyawan" (masing-masing
# dulu DELETE /audit dan DELETE /riwayat di sini) sudah DIHAPUS SELURUHNYA --
# tidak diperlukan lagi karena sistem sekarang membersihkan data lama secara
# otomatis setiap tanggal 10 (lihat data_purge_db.py/routers/cron_purge_data.py).
# attendance_db.hapus_audit_log_sebelum()/hapus_riwayat_absensi() TETAP ADA,
# sekarang HANYA dipanggil pipeline otomatis itu, bukan endpoint HTTP mana pun.


# ---------------------------------------------------------------------------
# Ringkasan limit Keterlambatan & Pulang Lebih Awal (bulanan)
# ---------------------------------------------------------------------------

@router.get("/ringkasan-bulan")
def ringkasan_bulan(tahun: int = None, bulan: int = None, barber_id: int = None,
                     user: dict = Depends(get_current_user)):
    """Barber: SELALU ringkasan miliknya sendiri (barber_id diabaikan).

    BUGFIX (laporan Owner: panel "Sisa Limit Bulan Ini" Kru menampilkan
    "Admin tidak punya akses ke menu ini" -- absensi.js memakai SATU
    tampilan self-service yang sama untuk Barber MAUPUN Kru, endpoint ini
    SEBELUMNYA hanya punya cabang self-service untuk role=='barber', staff
    +barber_id (Kru) langsung jatuh ke _cek_akses_lihat() oversight yang
    sejak hotfix izin_absensi_lihat di atas sudah benar ditolak untuknya)
    -- FITUR Kru (OB): staff+barber_id TANPA izin oversight (lihat
    _boleh_oversight_absensi()) SEKARANG JUGA SELALU ringkasan miliknya
    sendiri, sama seperti Barber.

    Owner/Admin: satu barber (barber_id diisi) atau SEMUA barber aktif
    (barber_id kosong) -- panel "Sisa Limit Bulan Ini" di menu Absensi."""
    if user["role"] == "barber":
        if user.get("barber_id") is None:
            raise HTTPException(status_code=400, detail="Akun ini belum dikaitkan ke data Barber.")
        return attendance_db.hitung_ringkasan_bulan(user["barber_id"], user["tenant_id"], tahun, bulan)
    if user["role"] == "staff" and user.get("barber_id") is not None and not _boleh_oversight_absensi(user):
        return attendance_db.hitung_ringkasan_bulan(user["barber_id"], user["tenant_id"], tahun, bulan)
    _cek_akses_lihat(user)
    if barber_id is not None:
        return attendance_db.hitung_ringkasan_bulan(barber_id, user["tenant_id"], tahun, bulan)
    return attendance_db.get_ringkasan_bulan_semua_barber(user["tenant_id"], tahun, bulan)


# ---------------------------------------------------------------------------
# Koreksi Absensi (barber lupa Check In/Check Out) -- pola akses SAMA
# PERSIS routers/izin_cuti.py: self-service (barber ajukan/hapus MILIKNYA
# sendiri selama masih 'pending'), approve/reject wajib
# izin_absensi_koreksi untuk staff (Owner selalu boleh).
# ---------------------------------------------------------------------------

def _staff_boleh_lihat_koreksi_semua(user: dict) -> bool:
    # Sama persis _boleh_oversight_absensi() di atas (dipakai _cek_akses_
    # lihat()) -- lihat docstring-nya untuk BUGFIX staff+barber_id (Kru
    # (OB)) yang izin_absensi_lihat-nya TIDAK BOLEH lagi otomatis berarti
    # oversight ke SEMUA koreksi.
    return _boleh_oversight_absensi(user)


def _cek_akses_koreksi(user: dict, koreksi: dict = None):
    if user["role"] == "admin":
        return
    if user["role"] == "staff":
        if user.get("barber_id") is not None and not _staff_boleh_lihat_koreksi_semua(user):
            # FITUR Kru (OB): staff+barber_id TANPA izin oversight apa pun
            # (Role "Kru (OB)" minimal, lihat permissions.py) -- HANYA
            # boleh lihat pengajuan MILIK SENDIRI, sama seperti barber di
            # bawah (self-service, bukan menu oversight Absensi).
            if koreksi is not None and koreksi["barber_id"] != user["barber_id"]:
                raise HTTPException(status_code=403,
                                     detail="Tidak bisa melihat pengajuan koreksi milik karyawan lain.")
            return
        if not _staff_boleh_lihat_koreksi_semua(user):
            raise HTTPException(status_code=403, detail="Admin tidak punya akses ke menu ini. Hubungi Owner.")
        return
    if user["role"] == "barber":
        if koreksi is not None and koreksi["barber_id"] != user.get("barber_id"):
            raise HTTPException(status_code=403, detail="Tidak bisa melihat pengajuan koreksi milik barber lain.")
        return
    raise HTTPException(status_code=403, detail="Tidak diizinkan.")


def _pastikan_koreksi_tenant_sama(user: dict, koreksi: dict | None):
    if koreksi is None or koreksi.get("tenant_id") != user.get("tenant_id"):
        raise HTTPException(status_code=404, detail="Pengajuan koreksi tidak ditemukan.")


@router.get("/koreksi")
def list_koreksi(barber_id: int = None, status: str = None, user: dict = Depends(get_current_user)):
    _cek_akses_koreksi(user)
    if user["role"] == "barber":
        barber_id = user.get("barber_id")
    elif user["role"] == "staff" and user.get("barber_id") is not None and not _staff_boleh_lihat_koreksi_semua(user):
        barber_id = user["barber_id"]
    return attendance_db.get_koreksi_list(user["tenant_id"], barber_id=barber_id, status=status)


@router.get("/koreksi/pending-count")
def koreksi_pending_count(user: dict = Depends(get_current_user)):
    """Badge notifikasi menu Absensi -- HANYA admin/staff yang berkepentingan."""
    if user["role"] in ("admin", "staff"):
        return {"jumlah": attendance_db.get_jumlah_koreksi_pending(user["tenant_id"])}
    return {"jumlah": 0}


class KoreksiBody(BaseModel):
    barber_id: int | None = None  # diabaikan untuk role barber, wajib untuk admin/staff
    tanggal: str
    jenis: str
    waktu_diajukan: str
    alasan: str


@router.post("/koreksi")
def buat_koreksi(body: KoreksiBody, user: dict = Depends(get_current_user)):
    if user["role"] == "barber":
        if user.get("barber_id") is None:
            raise HTTPException(status_code=400, detail="Akun ini belum dikaitkan ke data Barber.")
        barber_id = user["barber_id"]
    elif user["role"] == "staff" and user.get("barber_id") is not None and body.barber_id is None:
        # FITUR Kru (OB): akun staff+barber_id mengajukan koreksi utk
        # DIRINYA SENDIRI, SAMA PERSIS alur barber (cabang di atas) --
        # HANYA kalau body.barber_id tidak diisi (kosong = "punya saya
        # sendiri"); staff yang mengajukan ATAS NAMA karyawan lain (kirim
        # barber_id eksplisit) tetap lewat cabang admin/staff di bawah.
        barber_id = user["barber_id"]
    elif user["role"] in ("admin", "staff"):
        if body.barber_id is None:
            raise HTTPException(status_code=422, detail="barber_id wajib diisi.")
        barber_id = body.barber_id
    else:
        raise HTTPException(status_code=403, detail="Tidak diizinkan.")
    try:
        return attendance_db.buat_pengajuan_koreksi(
            barber_id, body.tanggal, body.jenis, body.waktu_diajukan, body.alasan,
            diajukan_oleh=user["username"], tenant_id=user["tenant_id"],
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.delete("/koreksi/{koreksi_id}")
def hapus_koreksi(koreksi_id: int, user: dict = Depends(get_current_user)):
    koreksi = attendance_db.get_koreksi(koreksi_id)
    _pastikan_koreksi_tenant_sama(user, koreksi)
    if user["role"] == "barber" and koreksi["barber_id"] != user.get("barber_id"):
        raise HTTPException(status_code=403, detail="Bukan pengajuan milik Anda.")
    elif user["role"] == "staff" and user.get("barber_id") is not None and koreksi["barber_id"] != user["barber_id"]:
        # FITUR Kru (OB): akun staff+barber_id (Kru) HANYA boleh hapus
        # pengajuan milik sendiri -- SAMA PERSIS batasan barber di atas
        # (BEDA dari staff BIASA tanpa barber_id, yang tetap boleh hapus
        # pengajuan siapa saja, perilaku lama tidak berubah).
        raise HTTPException(status_code=403, detail="Bukan pengajuan milik Anda.")
    elif user["role"] not in ("admin", "staff", "barber"):
        raise HTTPException(status_code=403, detail="Tidak diizinkan.")
    try:
        attendance_db.hapus_pengajuan_koreksi(koreksi_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"ok": True}


class KoreksiStatusBody(BaseModel):
    status: str
    catatan_approval: str = ""


@router.put("/koreksi/{koreksi_id}/status")
def ubah_status_koreksi(koreksi_id: int, body: KoreksiStatusBody,
                         user: dict = Depends(require_permission("izin_absensi_koreksi"))):
    _pastikan_koreksi_tenant_sama(user, attendance_db.get_koreksi(koreksi_id))
    try:
        hasil = attendance_db.set_status_koreksi(koreksi_id, body.status,
                                                  catatan_approval=body.catatan_approval,
                                                  disetujui_oleh=user["username"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return hasil


@router.delete("/koreksi-riwayat/{koreksi_id}")
def hapus_satu_riwayat_koreksi(koreksi_id: int, user: dict = Depends(require_permission("izin_absensi_koreksi"))):
    """PERMINTAAN OWNER: hapus riwayat koreksi yang SUDAH diputuskan
    (Disetujui/Ditolak) -- BEDA dari DELETE /koreksi/{koreksi_id} di atas
    (barber batalkan pengajuan sendiri yang MASIH pending) -- endpoint ini
    KEBALIKANNYA, khusus yang SUDAH diputuskan, KHUSUS Owner/Admin dengan
    hak izin_absensi_koreksi."""
    _pastikan_koreksi_tenant_sama(user, attendance_db.get_koreksi(koreksi_id))
    try:
        attendance_db.hapus_riwayat_koreksi(koreksi_id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"ok": True}


# PERMINTAAN OWNER (FITUR Pembersihan Data Bulanan Otomatis): tombol manual
# "Hapus Semua Riwayat" di tab Pengajuan Koreksi (dulu DELETE /koreksi-riwayat
# di sini) sudah DIHAPUS SELURUHNYA -- lihat catatan di dekat DELETE /audit di
# atas. attendance_db.hapus_koreksi_terputuskan_sebelum() TETAP ADA, sekarang
# HANYA dipanggil pipeline otomatis itu.


@router.get("/{log_id}")
def detail_absensi(log_id: int, user: dict = Depends(get_current_user)):
    _cek_akses_lihat(user)
    log = attendance_db.get_log(log_id)
    if log is None or log.get("tenant_id") != user.get("tenant_id"):
        raise HTTPException(status_code=404, detail="Data absensi tidak ditemukan.")
    return log
