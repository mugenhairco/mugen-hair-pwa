"""routers/dashboard.py — /api/dashboard/*
Owner: bisa lihat ringkasan SEMUA barber untuk bulan manapun.
Barber: HANYA bisa lihat ringkasan miliknya sendiri (barber_id diambil dari
akun login-nya di tabel users, bukan dari parameter request — supaya Barber
tidak bisa mengintip data barber lain hanya dengan mengubah query string)."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, status

import database as db
import permissions
from auth import require_admin, require_barber, require_owner_or_staff, require_menu_read

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])

# BUGFIX (laporan Owner: jam di beberapa fitur tidak mengikuti WIB) --
# `date.today()` polos SEBELUMNYA dipakai di sini, mengikuti jam SISTEM
# SERVER (Render = UTC, 7 jam di belakang WIB) -- "bulan ini" default
# Dashboard Owner bisa diam-diam menampilkan BULAN LALU di jendela tengah
# malam-07:00 WIB tepat di pergantian bulan (server masih UTC bulan
# sebelumnya). Sama seperti catatan WIB di booking_db.py/routers/booking.py.
_WIB = ZoneInfo("Asia/Jakarta")


def _bulan_ini():
    today = datetime.now(_WIB).date()
    return today.year, today.month


def _tanpa_kolom_biner_ringkasan(ringkasan: dict) -> dict:
    """db.get_ringkasan_barber_bulan() menyisipkan dict barber APA ADANYA
    (dari db.get_barber(), SELECT *) di key "barber" -- ikut membawa kolom
    biner (foto_data BLOB, sejak Tahap 16) yang TIDAK bisa di-serialize jadi
    JSON (bug laten yang ditemukan saat audit migrasi R2: Dashboard Owner
    MAUPUN Dashboard Barber akan crash 500 begitu barber yang disasar punya
    foto tersimpan -- murni bug pre-existing di database.py, tidak terkait
    R2, dan TIDAK diperbaiki di database.py itu sendiri karena file itu
    harus tetap identik dengan aplikasi Desktop -- dibuang di sini, di
    lapisan API, sebelum dikembalikan ke client. Frontend Dashboard tidak
    pernah membaca foto_data/foto_r2_key dari respons endpoint ini)."""
    if ringkasan.get("barber"):
        ringkasan["barber"].pop("foto_data", None)
        ringkasan["barber"].pop("foto_r2_key", None)
    return ringkasan


def _filter_dashboard_untuk_staff(hasil: dict, user: dict) -> dict:
    """'staff' (Admin) HANYA melihat kartu ringkasan toko yang diizinkan
    Owner lewat Setting > Hak Akses User (lihat permissions.py) -- rincian
    per-barber (komisi/tips/dst masing-masing orang) dan grafik pendapatan
    TIDAK PERNAH ikut dikirim untuk role ini sama sekali, sesuai spesifikasi
    Dashboard Admin (hanya 4 kartu ringkasan toko, bukan rincian per orang).

    FITUR Role Custom: `user.get("custom_role_id")` diteruskan ke
    permissions.get_all() -- staff yang ditempelkan ke role custom melihat
    kartu sesuai checklist role-nya sendiri, bukan default tenant."""
    izin = permissions.get_all(tenant_id=user["tenant_id"], role_id=user.get("custom_role_id"))
    if not izin.get("izin_dashboard_nilai_service"):
        hasil["total_toko"]["nilai_service"] = None
    if not izin.get("izin_dashboard_total_komisi"):
        hasil["total_toko"]["komisi"] = None
    if not izin.get("izin_dashboard_total_tips"):
        hasil["total_toko"]["tips"] = None
    if not izin.get("izin_dashboard_uang_harian"):
        hasil["total_toko"]["uang_harian"] = None
    if not izin.get("izin_dashboard_bonus_customer"):
        hasil["total_toko"]["bonus_customer"] = None
    if not izin.get("izin_dashboard_pengeluaran_toko"):
        hasil["total_pengeluaran"] = None
    if not izin.get("izin_dashboard_penjualan_produk"):
        hasil["penjualan_produk"] = None
    if not izin.get("izin_dashboard_laba_kotor"):
        hasil["laba_kotor"] = None
    # REVISI (PERMINTAAN Owner: tampilan Dashboard Admin disamakan dengan
    # Dashboard Owner): panel "Jumlah Service" + kartu "Service Terpopuler"
    # sekarang tampil untuk Admin SELAMA izin_dashboard_jumlah_service
    # aktif (bendera `jumlah_service_diizinkan` memberi tahu frontend
    # kapan harus menyembunyikannya), dan Grafik Pendapatan SELAMA
    # izin_dashboard_nilai_service aktif (`grafik_diizinkan`).
    jumlah_service_ok = bool(izin.get("izin_dashboard_jumlah_service"))
    hasil["jumlah_service_diizinkan"] = jumlah_service_ok
    hasil["grafik_diizinkan"] = bool(izin.get("izin_dashboard_nilai_service"))
    if not jumlah_service_ok:
        hasil["rincian_service_semua_barber"] = []
    # per_barber untuk Admin HANYA berisi id+nama barber & rincian service
    # (dropdown filter Jumlah Service/Service Terpopuler) -- komisi/tips/uang
    # harian/bonus per orang TIDAK PERNAH ikut dikirim.
    hasil["per_barber"] = [
        {"barber": {"id": r["barber"]["id"], "nama": r["barber"]["nama"]}, "rincian_service": r["rincian_service"]}
        for r in hasil.get("per_barber", [])
    ] if jumlah_service_ok else []
    return hasil


@router.get("/owner")
def dashboard_owner(tahun: int = None, bulan: int = None, user: dict = Depends(require_menu_read("dashboard"))):
    """Ringkasan SEMUA barber aktif untuk satu bulan, plus total keseluruhan toko.
    REVISI: Bonus Kehadiran dihapus total (lihat database.get_ringkasan_barber_bulan).
    `rincian_service_semua_barber` ditambahkan (gabungan rincian_service seluruh
    barber, dijumlahkan per nama service) supaya dropdown "Semua Barber" pada
    kartu Service Bulan Ini tidak perlu menghitung apa pun sendiri di frontend."""
    if tahun is None or bulan is None:
        tahun, bulan = _bulan_ini()
    barbers = db.get_barbers(tenant_id=user["tenant_id"])
    # AUDIT KONEKSI (psycopg2.pool.PoolError "connection pool exhausted" di
    # produksi): SEBELUMNYA memanggil db.get_ringkasan_barber_bulan() satu-
    # satu per barber, masing-masing ~15 checkout koneksi terpisah -- untuk
    # toko dengan banyak barber, SATU load Dashboard Owner bisa menghabiskan
    # ratusan checkout sekaligus. get_ringkasan_semua_barber_bulan() (versi
    # batch, rumus IDENTIK, lihat docstring-nya) menghitung SEMUA barber
    # lewat segelintir query saja.
    ringkasan_per_barber = [_tanpa_kolom_biner_ringkasan(r) for r in db.get_ringkasan_semua_barber_bulan(barbers, tahun, bulan, tenant_id=user["tenant_id"])]
    total_toko = {
        "nilai_service": sum(r["nilai_service"] for r in ringkasan_per_barber),
        "komisi": sum(r["komisi"] for r in ringkasan_per_barber),
        "tips": sum(r["tips"] for r in ringkasan_per_barber),
        "uang_harian": sum(r["uang_harian"] for r in ringkasan_per_barber),
        "bonus_customer": sum(r["bonus_customer"] for r in ringkasan_per_barber),
        "total_pendapatan": sum(r["total_pendapatan"] for r in ringkasan_per_barber),
        "jumlah_customer": sum(r["jumlah_customer"] for r in ringkasan_per_barber),
    }
    total_pengeluaran = db.get_total_pengeluaran(tahun=tahun, bulan=bulan, tenant_id=user["tenant_id"])
    # REVISI: kartu "Penjualan Produk" -- omzet HANYA dari transaksi produk
    # bertipe Jual (Restock bukan penjualan, Tester sengaja tidak dihitung,
    # lihat database.get_omzet_penjualan_produk). SENGAJA TIDAK diikutkan ke
    # laba_kotor di bawah -- bukan diminta, rumus laba kotor toko lama tetap
    # sama persis seperti sebelumnya.
    penjualan_produk = db.get_omzet_penjualan_produk(tahun=tahun, bulan=bulan, tenant_id=user["tenant_id"])

    rincian_gabungan = {}
    for r in ringkasan_per_barber:
        for item in r["rincian_service"]:
            rincian_gabungan[item["nama_service"]] = rincian_gabungan.get(item["nama_service"], 0) + item["jumlah"]
    rincian_service_semua_barber = sorted(
        [{"nama_service": k, "jumlah": v} for k, v in rincian_gabungan.items() if v > 0],
        key=lambda x: (-x["jumlah"], x["nama_service"]),
    )

    hasil = {
        "tahun": tahun,
        "bulan": bulan,
        "per_barber": ringkasan_per_barber,
        "total_toko": total_toko,
        "total_pengeluaran": total_pengeluaran,
        "penjualan_produk": penjualan_produk,
        "rincian_service_semua_barber": rincian_service_semua_barber,
        "laba_kotor": total_toko["nilai_service"] - total_toko["komisi"] - total_toko["uang_harian"]
        - total_toko["bonus_customer"] - total_pengeluaran,
    }
    if user["role"] == "staff":
        hasil = _filter_dashboard_untuk_staff(hasil, user)
    return hasil


@router.get("/owner/periode")
def dashboard_owner_periode(tanggal_mulai: str, tanggal_selesai: str, user: dict = Depends(require_menu_read("dashboard"))):
    """FITUR Dashboard Owner mode "Periode" (rentang tanggal bebas, diminta
    Owner -- BEDA dari /owner di atas yang selalu satu bulan kalender
    penuh). Bentuk respons SENGAJA dibuat semirip mungkin dengan /owner
    (field yang sama, `per_barber`/`rincian_service_semua_barber`/dst)
    supaya frontend bisa memakai ulang render kartu/tabel yang sama --
    HANYA field terkait Bonus Customer yang berbeda (selalu None di sini,
    lihat get_ringkasan_semua_barber_periode()). "tahun"/"bulan" diganti
    "tanggal_mulai"/"tanggal_selesai" di root respons.

    Bonus Customer TIDAK dihitung sama sekali untuk periode custom
    (keputusan eksplisit Owner: nominalnya berdasar tier target jumlah
    service SATU BULAN KALENDER PENUH, tidak ada cara membaginya secara
    berarti untuk rentang tanggal bebas) -- `laba_kotor` mengikuti: HANYA
    Nilai Service - Komisi - Uang Harian - Pengeluaran Toko (TANPA suku
    Bonus Customer, karena memang tidak dihitung, bukan 0 yang menyesatkan
    seolah-olah barber tidak dapat bonus)."""
    barbers = db.get_barbers(tenant_id=user["tenant_id"])
    ringkasan_per_barber = [_tanpa_kolom_biner_ringkasan(r) for r in db.get_ringkasan_semua_barber_periode(
        barbers, tanggal_mulai, tanggal_selesai, tenant_id=user["tenant_id"],
    )]
    total_toko = {
        "nilai_service": sum(r["nilai_service"] for r in ringkasan_per_barber),
        "komisi": sum(r["komisi"] for r in ringkasan_per_barber),
        "tips": sum(r["tips"] for r in ringkasan_per_barber),
        "uang_harian": sum(r["uang_harian"] for r in ringkasan_per_barber),
        "bonus_customer": None,
        "total_pendapatan": sum(r["total_pendapatan"] for r in ringkasan_per_barber),
        "jumlah_customer": sum(r["jumlah_customer"] for r in ringkasan_per_barber),
    }
    total_pengeluaran = db.get_total_pengeluaran(tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai, tenant_id=user["tenant_id"])
    penjualan_produk = db.get_omzet_penjualan_produk(tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai, tenant_id=user["tenant_id"])

    rincian_gabungan = {}
    for r in ringkasan_per_barber:
        for item in r["rincian_service"]:
            rincian_gabungan[item["nama_service"]] = rincian_gabungan.get(item["nama_service"], 0) + item["jumlah"]
    rincian_service_semua_barber = sorted(
        [{"nama_service": k, "jumlah": v} for k, v in rincian_gabungan.items() if v > 0],
        key=lambda x: (-x["jumlah"], x["nama_service"]),
    )

    hasil = {
        "tanggal_mulai": tanggal_mulai,
        "tanggal_selesai": tanggal_selesai,
        "per_barber": ringkasan_per_barber,
        "total_toko": total_toko,
        "total_pengeluaran": total_pengeluaran,
        "penjualan_produk": penjualan_produk,
        "rincian_service_semua_barber": rincian_service_semua_barber,
        "laba_kotor": total_toko["nilai_service"] - total_toko["komisi"] - total_toko["uang_harian"] - total_pengeluaran,
    }
    if user["role"] == "staff":
        hasil = _filter_dashboard_untuk_staff(hasil, user)
    return hasil


@router.get("/owner/pendapatan-harian")
def dashboard_owner_pendapatan_harian(hari: int = 7, user: dict = Depends(require_menu_read("dashboard"))):
    """PERMINTAAN Owner (Grafik Pendapatan Harian, area chart di Dashboard):
    total "Nilai Service" per tanggal untuk `hari` hari terakhir (termasuk
    hari ini) -- KHUSUS Owner, sama seperti "SERVICE BULAN INI"/Grafik
    Pendapatan lain di bagian ini (TIDAK PERNAH jadi bagian Dashboard
    Admin/staff, lihat _filter_dashboard_untuk_staff() -- tidak perlu
    izin_dashboard_* apa pun, cukup require_admin langsung).
    REVISI (PERMINTAAN Owner, Dashboard Admin disamakan dengan Owner): kini
    juga boleh dibuka 'staff' (Admin) yang diberi izin_dashboard_nilai_service
    oleh Owner -- tanpa izin itu tetap 403.
    `hari` dibatasi 1-90 supaya tidak ada yang iseng minta rentang raksasa."""
    if user["role"] == "staff":
        izin = permissions.get_all(tenant_id=user["tenant_id"], role_id=user.get("custom_role_id"))
        if not izin.get("izin_dashboard_nilai_service"):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Anda tidak memiliki izin untuk grafik pendapatan.")
    hari = max(1, min(hari, 90))
    hari_ini = datetime.now(_WIB).date()
    tanggal_mulai = (hari_ini - timedelta(days=hari - 1)).isoformat()
    tanggal_selesai = hari_ini.isoformat()
    return db.get_pendapatan_harian(tanggal_mulai, tanggal_selesai, tenant_id=user["tenant_id"])


@router.get("/barber")
def dashboard_barber(tahun: int = None, bulan: int = None, user: dict = Depends(require_barber)):
    if tahun is None or bulan is None:
        tahun, bulan = _bulan_ini()
    barber_id = user.get("barber_id")
    if barber_id is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                             detail="Akun ini belum dikaitkan ke data Barber. Hubungi Owner.")
    return _tanpa_kolom_biner_ringkasan(db.get_ringkasan_barber_bulan(barber_id, tahun, bulan))


@router.get("/barber/jumlah-service")
def dashboard_barber_jumlah_service(tahun: int = None, bulan: int = None, user: dict = Depends(require_barber)):
    """RINGAN (performa, mengurangi beban DB): HANYA total jumlah service
    barber ini pada satu bulan -- SATU query (db.get_jumlah_service_bulan),
    BUKAN seluruh ringkasan (~belasan query terpisah) seperti /barber di atas.

    Dipakai Dashboard Barber untuk badge tren "Jumlah Service dibanding bulan
    lalu" (lihat dashboard_barber.js::cardJumlahServiceTrend). SEBELUMNYA badge
    itu memanggil /barber PENUH untuk bulan lalu hanya demi SATU angka ini --
    artinya tiap buka Dashboard = 2x ringkasan penuh (bulan ini + bulan lalu),
    beban yang pernah memicu keluhan Dashboard terasa berat/lambat. Dengan
    endpoint ringan ini, panggilan pembanding bulan lalu turun dari ~belasan
    query jadi 1 query. Rumus get_ringkasan_barber_bulan() TIDAK disentuh sama
    sekali (jalur Uang Harian Dinamis dkk tetap aman, tidak ada risiko beda
    hitung). barber_id SELALU dari akun login (require_barber), bukan query
    string -- konsisten dengan /barber, Barber tidak bisa mengintip barber lain."""
    if tahun is None or bulan is None:
        tahun, bulan = _bulan_ini()
    barber_id = user.get("barber_id")
    if barber_id is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                             detail="Akun ini belum dikaitkan ke data Barber. Hubungi Owner.")
    return {"tahun": tahun, "bulan": bulan,
            "jumlah_service_bulan": db.get_jumlah_service_bulan(barber_id, tahun, bulan)}


def _barber_terpilih(barber_id: int, tenant_id: int):
    """Dipakai kedua endpoint grafik di bawah: barber_id kosong (None) berarti
    gabungan SEMUA barber aktif; kalau diisi, hanya barber itu (dicari
    langsung by id, bukan cuma dari daftar aktif -- konsisten dengan endpoint
    lain yang tetap bisa menampilkan data historis barber yang sudah
    dinonaktifkan).
    FONDASI Multi-Tenant Phase 1: barber_id dari query string bebas ditulis
    siapa pun yang memanggil endpoint -- kalau ID itu ternyata milik tenant
    LAIN, kembalikan [] (bukan 404/403) supaya perilaku sama seperti
    "barber_id tidak ditemukan" tanpa membocorkan bahwa ID itu sebenarnya ada."""
    if barber_id is not None:
        barber = db.get_barber(barber_id)
        if barber is None or barber.get("tenant_id") != tenant_id:
            return []
        return [barber]
    return db.get_barbers(tenant_id=tenant_id)


