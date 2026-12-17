"""
durasi_service_migrasi.py — Migrasi data untuk dropdown Durasi Layanan/Interval Slot
======================================================================================
PERMINTAAN Owner: Interval Slot (Setting > Booking) sekarang dropdown 30/60
menit saja (lihat booking_db.update_booking_settings()), dan Durasi Layanan
(Setting > Layanan) sekarang dropdown kelipatan interval tersebut, maks 240
menit/4 jam (lihat pengaturan_service._validasi_durasi_kelipatan_interval()).

Migrasi SATU fungsi di sini membulatkan `services.durasi_menit` LAMA yang
SUDAH TERLANJUR tidak kelipatan interval tenant-nya (mis. layanan 45 menit
yang dibuat sebelum aturan ini ada) ke kelipatan TERDEKAT (diklem ke rentang
interval..240 menit) -- supaya validasi baru di pengaturan_service.py tidak
tiba-tiba menolak data lama begitu Owner membuka Edit layanan itu lagi.

Aman dipanggil berkali-kali: begitu durasi sudah kelipatan yang benar,
kondisi deteksinya (durasi % interval != 0) otomatis jadi False untuk baris
itu (pola "re-checkable condition", SAMA seperti
booking_form_migrasi._normalisasi_urutan_service_kolisi() -- BUKAN flag
settings sekali-jalan seperti billing_db.migrasi_harga_pricing_v2(), supaya
kalau Owner ganti Interval Slot lagi nanti (mis. 30->60) -- yang sejak
sekarang DITOLAK kalau ada layanan tidak sesuai, lihat
update_booking_settings() -- baris yang kebetulan masih belum rapi dari
migrasi SEBELUM aturan larangan-ganti itu ada tetap ikut dibulatkan ulang.
"""

from database import get_conn, _kunci_tenant

DURASI_MAKS_MENIT = 240  # SAMA dengan pengaturan_service.DURASI_MAKS_MENIT


def migrasi_durasi_service():
    with get_conn() as conn:
        _bulatkan_durasi_service_tidak_rapi(conn)


def _bulatkan_durasi_service_tidak_rapi(conn):
    """BUGFIX urutan startup: dipanggil SETELAH migrasi_tenant() di
    main.py::on_startup() -- sama seperti catatan di
    _normalisasi_urutan_service_kolisi(), keluar lebih awal kalau kolom
    tenant_id belum ada (boot pertama instalasi baru, belum mungkin ada
    data lama yang perlu dibulatkan)."""
    kolom = [r["name"] for r in conn.execute("PRAGMA table_info(services)").fetchall()]
    if "tenant_id" not in kolom:
        return
    tenant_ids = [r["tenant_id"] for r in conn.execute("SELECT DISTINCT tenant_id FROM services").fetchall()]
    for tenant_id in tenant_ids:
        interval = _ambil_interval_tenant(conn, tenant_id)
        if tenant_id is None:
            rows = conn.execute("SELECT id, durasi_menit FROM services WHERE tenant_id IS NULL").fetchall()
        else:
            rows = conn.execute("SELECT id, durasi_menit FROM services WHERE tenant_id = ?", (tenant_id,)).fetchall()
        for row in rows:
            durasi = row["durasi_menit"]
            if durasi is not None and durasi % interval == 0 and interval <= durasi <= DURASI_MAKS_MENIT:
                continue  # sudah rapi, tidak perlu disentuh
            baru = _bulatkan_ke_kelipatan_terdekat(durasi, interval)
            if baru != durasi:
                conn.execute("UPDATE services SET durasi_menit = ? WHERE id = ?", (baru, row["id"]))


def _ambil_interval_tenant(conn, tenant_id) -> int:
    """Baca booking_interval_menit LANGSUNG lewat `conn` yang sama (bukan
    booking_db.get_booking_settings(), yang membuka koneksi sendiri) --
    default 60 SAMA PERSIS dengan get_booking_settings() kalau belum pernah
    diatur sama sekali."""
    row = conn.execute(
        "SELECT value FROM settings WHERE key = ?", (_kunci_tenant(tenant_id, "booking_interval_menit"),)
    ).fetchone()
    return int(row["value"]) if row and row["value"] else 60


def _bulatkan_ke_kelipatan_terdekat(durasi, interval: int) -> int:
    durasi = durasi or interval
    kelipatan = max(1, round(durasi / interval))
    hasil = kelipatan * interval
    return max(interval, min(DURASI_MAKS_MENIT, hasil))
