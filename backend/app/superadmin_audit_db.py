"""
superadmin_audit_db.py — FONDASI Multi-Tenant Phase 2.1: Audit Log Super Admin
=============================================================================
Mencatat SETIAP aksi Super Admin yang mengubah lifecycle tenant (buat toko,
aktifkan, nonaktifkan -- dan hapus tenant kalau fitur itu ditambahkan nanti)
-- akun `role='superadmin'` bisa mempengaruhi SELURUH tenant sekaligus, jadi
setiap aksinya WAJIB tercatat & bisa diaudit, beda dengan aksi Owner/Admin
biasa yang sudah cukup terisolasi lewat tenant_id.

Tabel baru murni milik modul ini, TIDAK terhubung ke tenant_id mana pun
(baris log ini milik SELURUH sistem, bukan satu tenant) -- init_*_db()
dipanggil dari main.py jalur SQLite; tabel yang SAMA dibuat di
postgres_schema.py untuk jalur PostgreSQL."""

from datetime import datetime

from database import get_conn

AKSI_VALID = {
    "buat_tenant", "aktifkan_tenant", "nonaktifkan_tenant", "hapus_tenant",
    # FITUR Migrasi Subdomain: ganti slug (subdomain utama) tenant yang
    # sudah ada -- lihat tenant_db.set_slug()/routers/superadmin.py.
    "ubah_slug_tenant",
    # FONDASI Multi-Tenant Phase 3 (Subscription & Tenant Lifecycle) --
    # lihat routers/subscription.py, subscription_db.py.
    "ubah_package_subscription", "ubah_status_subscription",
    "ubah_trial_subscription", "ubah_grace_subscription",
    # Perbaikan Billing/Subscription: "↻ Reset Subscription" -- koreksi
    # package/periode/status SATU tenant TANPA menyentuh invoice/pembayaran,
    # lihat routers/subscription.py::reset_subscription()/
    # subscription_db.py::reset_subscription().
    "reset_subscription",
    # FONDASI Multi-Tenant Phase 5 (Landing Page SaaS) -- registrasi
    # tenant self-service lewat halaman publik, lihat routers/tenant_registration.py.
    "registrasi_publik",
    "ubah_config_subscription", "buat_pembayaran_subscription",
    "ubah_status_pembayaran_subscription",
    # FITUR Program Afiliasi Sales/Marketing (sales_db.py, routers/sales.py):
    # Super Admin merekrut sales + kode referral, komisi fleksibel, dan
    # transaksi Lisensi Lifetime (Beli Putus) yang diproses manual.
    "buat_akun_sales", "ubah_password_sales", "ubah_kode_referral", "tempel_referral_tenant",
    "ubah_status_komisi", "buat_transaksi_lifetime", "ubah_status_lifetime",
    # FONDASI Multi-Tenant Phase 4 (Billing & Payment Gateway) -- lihat
    # routers/billing.py, billing_db.py.
    "ubah_paket_billing",
    # REVISI (audit "fitur hardcode di Superadmin"): "tambah_fitur_billing"
    # dihapus dari sini -- endpoint POST /features yang menghasilkannya
    # sudah dihapus total (lihat routers/billing.py).
    "ubah_fitur_billing", "hapus_fitur_billing",
    "ubah_fitur_paket_billing",
    # REVISI Work #2 (Superadmin Package Permission Tree): izin per-menu
    # untuk paket billing -- lihat routers/billing.py::simpan_package_permissions().
    "ubah_permission_tree_paket_billing",
    # Payment Gateway (booking publik, platform-wide) -- lihat
    # routers/payment_gateway.py, payment_gateway_db.py.
    "ubah_config_payment_gateway",
    # Payment Gateway Billing SaaS (Faspay Xpress v4, platform-wide, TERPISAH
    # dari Payment Gateway booking di atas) -- lihat routers/billing.py,
    # billing_gateway_db.py.
    "ubah_config_billing_gateway",
    # Migrasi Faspay SNAP Advance: provider BARU (TERPISAH dari Xpress v4 di
    # atas, lihat routers/snap_advance.py, snap_advance_db.py) -- SATU
    # konfigurasi dipakai untuk Booking Payment Tenant & SaaS Billing.
    "ubah_config_snap_advance", "ubah_potongan_transfer_tenant", "tandai_transfer_tenant",
    # Alat Uji Sertifikasi Faspay (SEMENTARA, lihat snap_advance_diagnostic.py)
    # -- mengirim request sengaja rusak ke sandbox Faspay, dicatat di sini
    # supaya SIAPA yang menjalankannya tetap tercatat, sama seperti
    # perubahan konfigurasi lain.
    # REVISI (fitur WA Bot DIHAPUS TOTAL per permintaan Owner -- "tidak
    # terlalu berguna"): 4 aksi "...whatsapp_bot" yang dulu di sini DIHAPUS
    # dari daftar valid (tidak ada lagi kode yang memanggil catat() dengan
    # aksi itu) -- baris log LAMA yang sudah tersimpan dengan aksi ini TETAP
    # ada & tetap bisa dibaca apa adanya (daftar ini cuma memvalidasi
    # TULISAN baru, lihat catat() di bawah, TIDAK pernah dipakai untuk
    # memfilter/membaca baris lama). Label tampilannya di superadmin.js
    # (aksi_label) SENGAJA TIDAK dihapus, supaya Audit Log lama tetap
    # terbaca manusiawi.
    # FITUR Pembersihan Data Bulanan Otomatis -- jalankan manual (paksa=True)
    # untuk testing/verifikasi, lihat routers/superadmin.py::
    # jalankan_pembersihan_data_manual().
    "jalankan_pembersihan_data_manual",
    # BUGFIX (ditemukan dari laporan Owner: Simpan Payment Settings selalu
    # gagal 500 walau datanya sendiri sudah tersimpan): Payment Settings
    # (metode aktif, label/instruksi, upload/hapus foto QRIS) dipindah
    # TOTAL ke Superadmin (lihat routers/superadmin.py::
    # simpan_payment_settings_tenant()/upload_qris_foto_tenant()/
    # hapus_qris_foto_tenant()) tapi ketiga nama aksi di bawah ini lupa
    # ditambahkan ke sini -- catat() melempar ValueError "Aksi audit tidak
    # dikenal" SETELAH perubahan datanya sendiri sukses di-commit, jadi
    # request selalu berakhir 500 walau datanya sudah berubah.
    "ubah_payment_settings", "upload_qris_foto", "hapus_qris_foto",
}


def init_superadmin_audit_db():
    with get_conn() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS superadmin_audit_log (
                id                    INTEGER PRIMARY KEY AUTOINCREMENT,
                waktu                 TEXT NOT NULL,
                superadmin_username   TEXT NOT NULL,
                aksi                  TEXT NOT NULL,
                tenant_id             INTEGER,
                tenant_slug           TEXT,
                detail                TEXT
            )
        """)


def catat(superadmin_username: str, aksi: str, tenant_id: int = None, tenant_slug: str = None, detail: str = None):
    """Dipanggil SETELAH aksi berhasil (bukan sebelum -- kalau aksi gagal,
    tidak ada apa pun yang perlu diaudit). `tenant_slug` disimpan sebagai
    SNAPSHOT terpisah dari `tenant_id` supaya riwayat tetap terbaca dengan
    jelas walau tenant itu nanti berganti slug atau (kalau fitur hapus
    tenant pernah ada) sudah tidak ada lagi baris `tenants`-nya."""
    if aksi not in AKSI_VALID:
        raise ValueError(f"Aksi audit tidak dikenal: {aksi}")
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO superadmin_audit_log (waktu, superadmin_username, aksi, tenant_id, tenant_slug, detail) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (now, superadmin_username, aksi, tenant_id, tenant_slug, detail),
        )


def list_log(limit: int = 200) -> list:
    """Terbaru dulu -- log audit dilihat sebagai riwayat, bukan diedit/
    dihapus (tabel ini WRITE-ONCE dari sisi aplikasi, tidak ada fungsi
    UPDATE/DELETE sama sekali di modul ini, sengaja)."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM superadmin_audit_log ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
        return [dict(r) for r in rows]
