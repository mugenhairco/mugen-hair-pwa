"""
auth.py
=======
Login berbasis TOKEN untuk FastAPI (terpisah dari auth_db.py yang isinya
CRUD tabel `users` + hash password). File ini yang tahu soal HTTP:
membuat token saat login, dan menyediakan dependency FastAPI untuk
memvalidasi token + membatasi akses per role (admin / barber) di semua
router lain.

Token dibuat dengan itsdangerous.URLSafeTimedSerializer (bukan JWT) supaya
tidak perlu library tambahan selain yang sudah ada di requirements.txt.
Isinya cuma user_id, jadi kalau perlu dicabut cukup nonaktifkan user di
tabel `users` (auth_db.nonaktifkan_user) — token lama otomatis ditolak
karena get_current_user selalu re-check ke database, bukan cuma percaya isi token.
"""

import hashlib
import os

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from itsdangerous import URLSafeTimedSerializer, BadSignature, SignatureExpired

import auth_db
import db_compat

_SECRET_KEY_DEFAULT_DEV = "dev-secret-jangan-dipakai-di-produksi"

# SECRET_KEY WAJIB diisi lewat environment variable saat deploy (lihat render.yaml).
# Default di bawah ini HANYA untuk development lokal.
SECRET_KEY = os.environ.get("SECRET_KEY", _SECRET_KEY_DEFAULT_DEV)

# BUGFIX (audit): dulu tidak ada penjagaan APA PUN kalau env var SECRET_KEY
# lupa diset saat deploy -- aplikasi tetap jalan diam-diam memakai nilai
# default di atas, dan siapa pun yang tahu string default itu (source code
# ini publik) bisa memalsukan token login untuk USER MANAPUN termasuk admin
# bootstrap (itsdangerous cuma menandatangani {"user_id": N}, tidak ada
# lapisan keamanan lain). render.yaml sudah generateValue:true untuk
# deployment lewat Render, tapi README mendokumentasikan jalur hosting
# manual lain juga -- fail-fast di sini (gagal boot, bukan gagal diam-diam
# saat runtime) untuk jalur mana pun. db_compat.IS_POSTGRES dipakai sebagai
# penanda "ini kemungkinan besar deployment sungguhan" (dev lokal & seluruh
# test suite selalu memakai SQLite tanpa DATABASE_URL) -- dev lokal Postgres
# manual TETAP wajib mengisi SECRET_KEY sendiri, itu memang praktik yang benar.
if SECRET_KEY == _SECRET_KEY_DEFAULT_DEV and db_compat.IS_POSTGRES:
    raise RuntimeError(
        "SECRET_KEY belum diisi (env var kosong, jatuh ke nilai default development) "
        "padahal DATABASE_URL (Postgres) sudah diisi -- ini terdeteksi sebagai deployment "
        "sungguhan, bukan dev lokal. Aplikasi MENOLAK jalan dengan konfigurasi ini karena "
        "nilai default ada di source code publik dan bisa dipakai memalsukan token login "
        "siapa pun. Isi SECRET_KEY lewat environment variable sebelum deploy."
    )

TOKEN_MAX_AGE_DETIK = 60 * 60 * 24 * 14  # 14 hari

_serializer = URLSafeTimedSerializer(SECRET_KEY, salt="mugen-hair-auth")

_bearer = HTTPBearer(auto_error=False)

# AUDIT (enforcement paket/subscription): sebelumnya status subscription
# (expired/suspended/cancelled -- lihat subscription_db.STATUS_AKSES_DIBLOKIR)
# HANYA ditegakkan di frontend (router.js, dari cache localStorage) DAN di
# endpoint booking publik -- SELURUH API dashboard ber-login TETAP bisa
# diakses penuh walau subscription tenant sudah diblokir, asal tahu
# endpoint-nya (curl/Postman/token lama), sama sekali tidak melewati SPA.
# Gerbang di bawah menegakkannya di get_current_user() -- SATU-SATUNYA titik
# yang dilewati SETIAP request ber-token, pola SAMA PERSIS dengan
# pengecekan status tenant di bawah -- supaya berlaku otomatis untuk SELURUH
# endpoint, bukan didaftar manual satu-satu.
#
# Prefix di bawah TETAP boleh diakses walau diblokir -- tenant yang
# diblokir HARUS tetap bisa melihat status/tagihannya & membayar untuk
# memulihkan akses (sama seperti pengecualian "#/billing" di router.js
# frontend), dan logout/ganti kata sandi tidak boleh ikut terkunci.
# "/api/pengaturan/barber", "/api/pengaturan/service", "/api/pengaturan/user"
# (BARU, diminta Owner): tenant suspended yang pemakaian barber/user/
# layanan aktifnya MELEBIHI limit paket tujuan TIDAK BISA downgrade
# (billing_limits.evaluasi_downgrade() menolak), dan SEBELUM pengecualian
# ini, satu-satunya cara mengurangi pemakaian (Setting > Karyawan/User/
# Layanan) justru ikut terkunci di sini juga -- jalan buntu total.
# Dikecualikan di SINI JUGA (bukan cuma router.js frontend) -- tanpa ini,
# Owner bisa MASUK ke halaman Setting (router.js sudah dikecualikan) tapi
# SETIAP aksi nonaktifkan barber/user/layanan tetap ditolak 403 oleh
# gerbang backend ini, membuat pengecualian frontend-nya percuma.
#
# SENGAJA HANYA TIGA SUB-PATH INI, BUKAN SELURUH "/api/pengaturan" --
# regresi CI (lihat test_login_owner_tetap_berhasil_walau_subscription_
# diblokir di test_subscription.py) menangkap percobaan pertama yang
# mengecualikan seluruh prefix: endpoint Setting lain (whatsapp/branding/
# backup/komisi/dst) SENGAJA harus TETAP 403 saat diblokir (keputusan
# audit sebelumnya, bukan bagian dari perbaikan jalan buntu downgrade
# ini) -- hanya tiga resource yang benar-benar dipakai untuk mengurangi
# pemakaian limit yang dikecualikan.
_PREFIX_BEBAS_BLOKIR_SUBSCRIPTION = (
    "/api/billing", "/api/subscription", "/api/auth",
    "/api/pengaturan/barber", "/api/pengaturan/service", "/api/pengaturan/user",
)

# FITUR Jalan Buntu Limit Booking (diminta Owner, lanjutan dari PR #200
# "/api/pengaturan/barber|service|user"): tenant suspended yang booking
# aktif BULAN INI melebihi limit paket tujuan TIDAK BISA downgrade/
# checkout (billing_limits.evaluasi_downgrade(), field "max_booking"),
# dan SEBELUM pengecualian ini, satu-satunya cara mengurangi pemakaian
# (batalkan booking lewat halaman Booking) justru ikut terkunci -- jalan
# buntu yang sama persis seperti barber/user/layanan.
#
# BUKAN prefix biasa seperti PR #200 -- SELURUH router booking.py dipasang
# di prefix "/api/booking" (termasuk payment-settings/qris/closed-slot/
# toko-libur/booking-slug/dst yang SENGAJA TETAP harus 403 saat diblokir,
# sama seperti whatsapp/branding di /api/pengaturan), jadi exact-path/
# shape match di _booking_bebas_blokir() di bawah, BUKAN startswith tuple
# seperti _PREFIX_BEBAS_BLOKIR_SUBSCRIPTION -- hanya GET /api/booking
# (daftar booking, untuk melihat apa yang perlu dibatalkan) dan
# POST /api/booking/{id}/batalkan (satu-satunya aksi yang MENGURANGI
# hitungan booking_db.batalkan_booking() mengubah status_booking, TIDAK
# PERNAH menghapus baris booking -- sama seperti prinsip "tidak pernah
# hapus data" di seluruh billing_limits.py).
def _booking_bebas_blokir(path: str) -> bool:
    if path == "/api/booking":
        return True
    return path.startswith("/api/booking/") and path.endswith("/batalkan")


def buat_token(user_id: int) -> str:
    return _serializer.dumps({"user_id": user_id})


def hash_token(token: str) -> str:
    """Kontrol Sesi Login Satu-Device per Akun -- hash SHA-256 murni
    (tidak reversibel, aman dibandingkan/disimpan) dari string token
    ITSELF. itsdangerous menyisipkan timestamp SETIAP kali .dumps()
    dipanggil (lihat buat_token()), jadi token baru untuk user_id yang
    SAMA selalu menghasilkan hash yang BERBEDA -- login di device mana pun
    otomatis membuat hash lama (tersimpan di users.current_session_hash,
    lihat auth_db.set_session_hash()) tidak pernah cocok lagi begitu
    ditulis ulang. Dipakai get_current_user()/resolve_tenant_hibrid()/
    resolve_tenant_untuk_branding() di bawah, DAN routers/auth_router.py
    (login/logout)."""
    return hashlib.sha256(token.encode()).hexdigest()


def _decode_token(token: str) -> int:
    try:
        data = _serializer.loads(token, max_age=TOKEN_MAX_AGE_DETIK)
    except SignatureExpired:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sesi login sudah kedaluwarsa, silakan login lagi.")
    except BadSignature:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token tidak valid.")
    return data["user_id"]


def get_current_user(request: Request, credentials: HTTPAuthorizationCredentials = Depends(_bearer)) -> dict:
    """Dependency dasar: wajib login (role apa saja). Selalu ambil data user
    TERBARU dari database (bukan dari isi token) supaya kalau user dinonaktifkan
    atau role-nya diubah, efeknya langsung terlihat tanpa harus tunggu token expired.

    FONDASI Multi-Tenant Phase 1: `user["tenant_id"]` ikut terbawa dari baris
    yang sama (SELECT * di auth_db.get_user(), tidak perlu query tambahan)
    -- inilah SATU-SATUNYA titik di seluruh aplikasi tempat tenant aktif
    di-resolve untuk endpoint ber-login, lihat get_current_tenant_id() di
    bawah. Tenant yang di-nonaktifkan (lihat tenant_db.py, kolom `status`)
    langsung menolak SEMUA request user-nya di sini, sama seperti akun user
    yang di-nonaktifkan -- efeknya konsisten & langsung terlihat tanpa
    tunggu token expired, pola yang sama dengan pengecekan `user.aktif`."""
    if credentials is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Belum login.")
    user_id = _decode_token(credentials.credentials)
    user = auth_db.get_user(user_id)
    if user is None or not user.get("aktif"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Akun tidak aktif atau tidak ditemukan.")
    # Kontrol Sesi Login Satu-Device per Akun: token ini HARUS sama dengan
    # token TERAKHIR yang diterbitkan untuk akun ini (users.current_session_hash,
    # ditulis routers/auth_router.py::login() SETIAP kali akun ini login --
    # lihat hash_token() untuk kenapa login di device lain otomatis membuat
    # perbandingan ini gagal). Dicek di SINI (satu-satunya titik yang
    # dilewati SETIAP request ber-token, sama seperti pengecekan tenant/
    # subscription/feature di bawah) supaya sesi lama langsung mati di
    # request BERIKUTNYA, tanpa polling/heartbeat apa pun.
    if hash_token(credentials.credentials) != user.get("current_session_hash"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED,
                             detail="Sesi ini sudah tidak berlaku (akun sedang login di perangkat lain). Silakan login kembali.")
    # BUGFIX: sebelumnya hanya mengecek `tenant_id is not None` -- secara
    # PRAKTIK tetap benar untuk superadmin/sales yang dibuat lewat jalur
    # normal (tambah_user() MEWAJIBKAN tenant_id=None untuk kedua role
    # ini), tapi bergantung diam-diam pada invarian itu, bukan pengecekan
    # role eksplisit. Superadmin DAN sales adalah akun PLATFORM (tidak
    # terikat satu barbershop mana pun, lihat require_superadmin()/
    # require_sales() di bawah) -- TIDAK BOLEH pernah diblokir oleh status
    # tenant mana pun, jadi role dicek LANGSUNG di sini supaya tidak
    # bergantung pada invarian data (gejala NYATA kalau invarian itu
    # dilanggar: akun 'sales' yang baris tenant_id-nya KEBETULAN terisi
    # bukan hanya diblokir di sini -- branding-nya ikut "bocor" jadi
    # branding tenant itu, lihat resolve_tenant_untuk_branding() di
    # bawah & BUGFIX Branding Super Admin/Sales di frontend/js/brand.js).
    if user["role"] not in ("superadmin", "sales") and user.get("tenant_id") is not None:
        import tenant_db  # import lokal: hindari import siklik (tenant_db.py -> database.py)
        tenant = tenant_db.get_tenant(user["tenant_id"])
        if tenant is None or tenant["status"] != "aktif":
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED,
                                 detail="Akun barbershop ini sedang tidak aktif. Hubungi penyedia layanan.")
        # AUDIT (enforcement paket/subscription): lihat catatan
        # _PREFIX_BEBAS_BLOKIR_SUBSCRIPTION di atas -- status subscription
        # (expired/suspended/cancelled) sekarang ditegakkan DI SINI untuk
        # SELURUH endpoint ber-login, bukan cuma booking publik/frontend.
        if not request.url.path.startswith(_PREFIX_BEBAS_BLOKIR_SUBSCRIPTION) and not _booking_bebas_blokir(request.url.path):
            import subscription_db  # import lokal: hindari import siklik
            if subscription_db.akses_diblokir(user["tenant_id"]):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Langganan toko ini sedang tidak aktif. Selesaikan pembayaran di menu Langganan untuk memulihkan akses.",
                )
    # BUGFIX (audit): gerbang fitur "Aplikasi Barber" (barber_app) SEBELUMNYA
    # hanya dicek SEKALI saat login (routers/auth_router.py) -- token barber
    # berlaku sampai 14 hari (TOKEN_MAX_AGE_DETIK), jadi kalau Superadmin
    # mencabut fitur ini dari paket tenant SETELAH barber login, sesi lama
    # tetap bisa dipakai penuh sampai token itu sendiri kedaluwarsa,
    # bertentangan dengan desain fail-closed TANPA grandfather yang memang
    # diminta untuk fitur ini. Dicek ulang di SINI (satu-satunya titik yang
    # dilewati SETIAP request ber-token, sama seperti pengecekan status
    # tenant di atas) supaya pencabutan fitur langsung berlaku, bukan
    # menunggu token expired.
    if user["role"] == "barber" and user.get("tenant_id") is not None:
        import feature_access  # import lokal: hindari import siklik (feature_access.py -> database.py)
        if not feature_access.tenant_has_feature(user["tenant_id"], "barber_app"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Aplikasi Barber tidak tersedia di paket toko ini. Hubungi Owner untuk upgrade paket.",
            )
    user.pop("password_hash", None)
    user.pop("current_session_hash", None)
    return user


def get_current_tenant_id(user: dict = Depends(get_current_user)) -> int:
    """Dependency tenant-resolution UTAMA untuk seluruh Dashboard PWA (§4
    rancangan audit) -- tenant SELALU diturunkan dari sesi login yang
    sedang aktif, TIDAK PERNAH dari parameter/header yang bisa disuntik
    client. Endpoint yang butuh menyaring data per-tenant memakai dependency
    ini (bukan membaca user["tenant_id"] manual di tiap endpoint) supaya ada
    SATU titik yang menolak tegas kalau suatu saat ada akun tanpa tenant_id
    (seharusnya tidak pernah terjadi lewat alur normal aplikasi)."""
    if user.get("tenant_id") is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                             detail="Akun ini belum dikaitkan ke barbershop mana pun.")
    return user["tenant_id"]


def require_admin(user: dict = Depends(get_current_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Khusus Owner (admin).")
    return user


def require_barber(user: dict = Depends(get_current_user)) -> dict:
    if user["role"] != "barber":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Khusus akun Barber.")
    return user


def require_barber_atau_kru(user: dict = Depends(get_current_user)) -> dict:
    """Dipakai endpoint self-service Absensi (Check In/Out/riwayat/status
    hari ini) yang SEKARANG dipakai BERSAMA oleh role='barber' (lama) DAN
    akun Kru (role='staff' + barber_id terhubung, lihat require_kru di
    bawah) -- keduanya self-scoped lewat user['barber_id'] masing-masing
    di badan endpoint, jadi aman digabung satu dependency tanpa permission
    tambahan (SAMA PERSIS alasan require_barber tidak butuh permission)."""
    if user["role"] == "barber":
        return user
    if user["role"] == "staff" and user.get("barber_id") is not None:
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Khusus akun Barber atau Kru.")


def require_kru(user: dict = Depends(get_current_user)) -> dict:
    """FITUR Kru (OB): akun login role='staff' (Role custom "Kru (OB)",
    lihat permissions.py izin_pekerjaan_lihat) yang TERHUBUNG ke baris
    `barbers` (jabatan='kru') lewat users.barber_id -- dipakai endpoint
    self-service Kru sendiri (check-in/out, checklist Pekerjaan, riwayat,
    laporan aktivitas milik sendiri). SENGAJA BUKAN require_barber (yang
    hanya menerima role=='barber' persis) -- Kru tetap role='staff' supaya
    akses menu lain (POS/Keuangan/Booking/Setting) tetap diatur permission
    biasa (require_permission), bukan jalur khusus baru."""
    if user["role"] != "staff" or user.get("barber_id") is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Khusus akun Kru.")
    return user


def require_superadmin(user: dict = Depends(get_current_user)) -> dict:
    """FONDASI Multi-Tenant Phase 2.1: Super Admin Dashboard -- akun
    `role='superadmin'` (selalu `tenant_id=None`, lihat auth_db.tambah_user())
    mengelola SELURUH tenant. get_current_user() di atas TIDAK menjalankan
    pengecekan tenant aktif untuk akun ini (tenant_id None), dan
    get_current_tenant_id() menolak akun ini dari SEMUA endpoint ber-scope
    tenant biasa -- dua sifat itu bersama-sama memastikan superadmin dan
    akun tenant biasa saling eksklusif dari sisi endpoint yang bisa diakses."""
    if user["role"] != "superadmin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Khusus Super Admin.")
    return user


def require_sales(user: dict = Depends(get_current_user)) -> dict:
    """FITUR Program Afiliasi Sales (sales_db.py): akun `role='sales'`
    (selalu `tenant_id=None`, pola identik 'superadmin' di atas -- lihat
    auth_db.tambah_user()) mengelola portalnya sendiri (kode referral,
    tenant yang terdaftar lewat kodenya, rincian komisi). get_current_user()
    sudah melewatkan pengecekan tenant aktif untuk akun tenant_id=None
    (lihat kondisi `user["role"] != "superadmin" and user.get("tenant_id")
    is not None` di atas -- berlaku untuk role APA PUN selama tenant_id
    None, termasuk 'sales'), jadi tidak ada penyesuaian lain yang
    dibutuhkan di luar dependency ini."""
    if user["role"] != "sales":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Khusus akun Sales.")
    return user


def require_owner_or_staff(user: dict = Depends(get_current_user)) -> dict:
    """'admin' (Owner, akses penuh) atau 'staff' (Admin, akses dibatasi hak
    akses yang diatur Owner lewat Setting > Hak Akses Admin -- lihat
    permissions.py). Dipakai sebagai dasar untuk require_permission() di
    bawah; endpoint yang butuh Owner MURNI (tanpa pengecualian apa pun,
    mis. menu Hak Akses Admin itu sendiri) tetap memakai require_admin di atas."""
    if user["role"] not in ("admin", "staff"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Khusus Owner atau Admin.")
    return user


def resolve_tenant_hibrid(request: Request, credentials: HTTPAuthorizationCredentials = Depends(_bearer),
                           tenant: str | None = None) -> int:
    """Dipakai endpoint yang PUBLIC tapi JUGA dipanggil dari sisi SUDAH LOGIN
    lewat endpoint yang SAMA PERSIS -- mis. GET /pengaturan/identitas,
    /pengaturan/logo, /website/content/*, /website/gallery* dipakai baik
    oleh halaman Login/booking publik (belum ada token) MAUPUN oleh menu
    Setting/Website Content setelah login (SUDAH ada token, tapi frontend-
    nya tidak dan tidak perlu tahu slug tenant-nya sendiri untuk membaca
    data miliknya sendiri).

    Kalau ada token valid, tenant diambil dari SESI LOGIN (prioritas --
    kalau tidak, Setting Tenant B akan diam-diam menampilkan data Tenant
    default, bug nyata yang ditemukan lewat pengujian dua-tenant Phase 1).
    Kalau tidak ada token (pengunjung publik sungguhan), fallback ke
    resolve_tenant_publik() (query string `?tenant=<slug>` / tenant
    default) -- endpoint TETAP bisa diakses tanpa login sama sekali,
    perilaku publik tidak berubah."""
    if credentials is not None:
        try:
            user_id = _decode_token(credentials.credentials)
            user = auth_db.get_user(user_id)
            # Kontrol Sesi Login Satu-Device per Akun: sesi yang sudah
            # dicabut (lihat get_current_user()) TIDAK dianggap sesi valid
            # di sini juga -- jatuh ke fallback publik di bawah (BUKAN
            # error, dependency ini memang best-effort), bukan diam-diam
            # tetap memakai identitas sesi lama.
            if (user is not None and user.get("aktif") and user.get("tenant_id") is not None
                    and hash_token(credentials.credentials) == user.get("current_session_hash")):
                # BUGFIX (audit): dulu tidak mengecek status tenant di sini
                # sama sekali -- beda dari get_current_user() yang secara
                # eksplisit mengecek ulang status tenant di SETIAP request
                # dan menjamin tenant nonaktif "diblokir di mana pun,
                # langsung" (lihat docstring-nya). Endpoint hybrid ini
                # (identitas/logo/website content) dulu jadi celah: staff
                # yang tokennya masih hidup tetap dapat data tenant yang
                # sudah dinonaktifkan Superadmin. Kalau tenant sudah tidak
                # aktif, JANGAN pakai sesi ini -- fallback ke jalur publik
                # di bawah (yang SUDAH menolak tenant nonaktif dengan 404).
                import tenant_db  # import lokal: hindari import siklik
                tenant = tenant_db.get_tenant(user["tenant_id"])
                if tenant is not None and tenant["status"] == "aktif":
                    return user["tenant_id"]
        except HTTPException:
            pass
    return resolve_tenant_publik(request, tenant)


def resolve_tenant_publik(request: Request, tenant: str | None = None) -> int:
    """FONDASI Multi-Tenant Phase 1: dependency resolusi tenant untuk SELURUH
    endpoint PUBLIC (tanpa sesi login -- halaman Login/booking /book) yang
    perlu tahu tenant mana yang aktif. Lihat tenant_db.cari_tenant_publik()
    untuk penjelasan lengkap kenapa mekanisme ini (query string
    `?tenant=<slug>`, BUKAN subdomain/custom domain -- custom domain
    eksplisit di luar cakupan Phase 1) dipilih. Query string kosong =
    tenant default, SATU-SATUNYA tenant yang ada di deployment single-tenant
    SEKARANG -- frontend yang belum dimodifikasi TIDAK PERNAH mengirim
    parameter ini, jadi perilakunya 100% sama seperti sebelum Phase 1.

    FONDASI Multi-Tenant Phase 2.0: kalau `tenant` (query string, prioritas
    utama -- tidak berubah) kosong, fallback ke
    `request.state.requested_tenant_slug` yang sudah di-resolve
    TenantResolutionMiddleware dari header `X-Tenant-Slug` atau subdomain
    (lihat tenant_middleware.py) -- deployment yang belum memakai keduanya
    (termasuk deployment produksi saat ini) selalu dapat None dari situ,
    jadi perilakunya tetap identik sebelum Phase 2.0."""
    import tenant_db  # import lokal: hindari import siklik (tenant_db.py -> database.py)
    slug = tenant or getattr(request.state, "requested_tenant_slug", None)
    t = tenant_db.cari_tenant_publik(slug)
    if t is None or t["status"] != "aktif":
        raise HTTPException(status_code=404, detail="Barbershop tidak ditemukan.")
    return t["id"]


def resolve_tenant_untuk_branding(request: Request, credentials: HTTPAuthorizationCredentials = Depends(_bearer),
                                   tenant: str | None = None) -> int | None:
    """FONDASI Multi-Tenant Phase 2.2 (Tenant Branding & Platform Branding):
    dependency KHUSUS endpoint publik GET /api/tenant/branding -- BEDA
    dengan resolve_tenant_hibrid()/resolve_tenant_publik() di atas (dipakai
    endpoint LAIN, TIDAK diubah sama sekali di sini, supaya tidak ada
    breaking change) dalam SATU hal penting: kalau tidak ada sinyal tenant
    APA PUN, fungsi ini return None (artinya "pakai branding platform") --
    BUKAN diam-diam jatuh ke tenant default pertama seperti
    resolve_tenant_publik() (perilaku ITU sengaja dipertahankan apa adanya
    untuk halaman publik /book dkk, supaya kompatibilitas mundur terjaga).

    Prioritas:
    1. Sesi login valid (token benar, akun aktif) -> `user["tenant_id"]`
       APA ADANYA -- integer untuk Owner/Admin/Barber biasa (branding toko
       sendiri, TIDAK BISA disuntik lewat query string manapun), atau None
       untuk superadmin MAUPUN sales (branding platform, sesuai spesifikasi
       "Super Admin tetap branding platform, bukan branding tenant
       tertentu" -- berlaku sama untuk akun Sales, keduanya SAMA-SAMA tidak
       terikat tenant mana pun) -- role 'superadmin'/'sales' SELALU
       dipetakan ke None secara EKSPLISIT di sini (BUKAN cuma mengandalkan
       `user["tenant_id"]` yang kebetulan NULL), supaya branding platform
       tetap benar walau baris user di database ternyata korup/tidak
       konsisten dengan invarian "superadmin/sales tidak terikat tenant"
       (mis. tenant_id ter-isi lewat jalur lain di luar auth_db.tambah_user(),
       yang seharusnya menolak kombinasi itu -- SUDAH PERNAH TERJADI NYATA
       di produksi untuk akun 'sales': lihat BUGFIX Branding Super Admin/
       Sales di frontend/js/brand.js untuk gejala yang PERSIS ditimbulkan
       bug data semacam ini).
    2. Tidak ada sesi valid (pengunjung anonim / halaman Login belum
       submit) -> `tenant` (query string eksplisit, TERMASUK slug yang
       "diingat" browser dari login sebelumnya -- lihat frontend/js/
       brand.js, murni untuk TAMPILAN, bukan otorisasi apa pun jadi aman
       dikirim proaktif) -> fallback slug dari middleware (header
       X-Tenant-Slug/subdomain, lihat tenant_middleware.py) -> None
       (branding platform) kalau semuanya kosong/tidak ditemukan/nonaktif."""
    if credentials is not None:
        try:
            user_id = _decode_token(credentials.credentials)
            user = auth_db.get_user(user_id)
            # Kontrol Sesi Login Satu-Device per Akun: sama seperti
            # resolve_tenant_hibrid() di atas -- sesi yang sudah dicabut
            # jatuh ke fallback slug publik di bawah, bukan tetap dipakai.
            if (user is not None and user.get("aktif")
                    and hash_token(credentials.credentials) == user.get("current_session_hash")):
                # 'superadmin' MAUPUN 'sales' dicek LANGSUNG by role (BUKAN
                # cuma mengandalkan tenant_id yang kebetulan NULL) -- lihat
                # BUGFIX KRITIS (Branding Super Admin/Sales) di
                # frontend/js/brand.js untuk gejala PERSIS yang ditimbulkan
                # kalau baris user di database korup/melanggar invarian ini
                # (sudah pernah terjadi nyata di produksi).
                if user.get("role") in ("superadmin", "sales"):
                    return None
                # BUGFIX (audit): sama seperti resolve_tenant_hibrid() di
                # atas -- dulu tidak mengecek status tenant, jadi staff
                # dengan token yang masih hidup tetap mendapat branding
                # tenant yang sudah dinonaktifkan Superadmin. Kalau tenant
                # session ini sudah nonaktif, JANGAN pakai -- lanjut ke
                # fallback slug publik di bawah (yang sudah return None =
                # branding platform kalau tidak ada slug lain).
                tid = user.get("tenant_id")
                if tid is not None:
                    import tenant_db  # import lokal: hindari import siklik
                    tenant = tenant_db.get_tenant(tid)
                    if tenant is not None and tenant["status"] == "aktif":
                        return tid
                else:
                    return tid
        except HTTPException:
            pass
    import tenant_db  # import lokal: hindari import siklik (tenant_db.py -> database.py)
    slug = tenant or getattr(request.state, "requested_tenant_slug", None)
    if not slug:
        return None
    # FITUR URL Booking Publik per Tenant: fallback ke booking_slug kalau
    # `slug` (dashboard/staff) tidak ketemu -- SATU-SATUNYA perubahan di
    # sini, supaya Logo/Nama Bisnis/dst tetap tampil benar begitu customer
    # membuka subdomain booking_slug (lihat tenant_guard.js, memakai
    # endpoint ini untuk memutuskan "Tenant Tidak Ditemukan" atau tidak).
    t = tenant_db.get_tenant_by_slug_atau_booking_slug(slug)
    if t is None or t["status"] != "aktif":
        return None
    return t["id"]


def require_feature(kode: str):
    """Dependency factory: FONDASI Multi-Tenant Phase 4 lanjutan (Feature
    Gating per Paket) -- BEDA SUMBU dari require_permission() di bawah
    (izin_* = peran DALAM satu tenant, ini = fitur yang TERMASUK di paket
    TENANT itu sendiri). Superadmin (akun platform, tidak terikat tenant
    mana pun) SELALU lolos tanpa syarat -- lihat feature_access.py untuk
    penjelasan lengkap & daftar kode fitur yang sungguhan ditegakkan.

    Dipasang sebagai dependency TAMBAHAN (bukan pengganti) di endpoint yang
    sudah ada -- signature endpoint tetap punya `user: dict = Depends(...)`
    aslinya (get_current_user/require_owner_or_staff/dst, TIDAK diubah,
    supaya pembatasan role yang sudah ada tidak ikut berubah), ditambah satu
    parameter baru `Depends(require_feature("kode_fitur"))` yang HANYA
    menegakkan gate fitur, dipanggil sama seperti require_permission()."""
    def _dep(user: dict = Depends(get_current_user)) -> dict:
        if user["role"] == "superadmin":
            return user
        import feature_access  # import lokal: hindari import siklik (feature_access.py -> database.py)
        tenant_id = user.get("tenant_id")
        if tenant_id is None or not feature_access.tenant_has_feature(tenant_id, kode):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={
                "message": "Fitur ini tidak tersedia di paket Anda saat ini. Upgrade paket untuk menggunakannya.",
                "feature": kode,
                "upgrade_required": True,
            })
        return user
    return _dep


def require_menu_feature(izin_key: str):
    """Dependency factory (Work #2, diminta Owner): versi require_feature()
    di atas yang memeriksa Package Permission Tree (izin_key dari
    permissions.PERMISSION_TREE, lihat feature_access.tenant_has_menu_access())
    bukan katalog subscription_features lama -- dipakai mengganti
    require_feature("absensi")/require_feature("whatsapp_reminder") yang
    SEKARANG diwakili root key pohon yang sama (izin_absensi_lihat/
    izin_whatsapp_lihat), SEKALI gate ini sudah meng-cover seluruh menunya
    (BUKAN penggantian baru -- modul ini sudah SAMA PERSIS menegakkan
    package di gerbang 1 require_permission()/require_menu_read(), key ini
    HANYA dibutuhkan untuk titik yang TIDAK memakai salah satu dari
    keduanya, mis. router level `dependencies=` yang juga harus meloloskan
    Barber self-service, atau fungsi non-endpoint seperti booking_db.py::
    _kirim_notifikasi_wa_booking())."""
    def _dep(user: dict = Depends(get_current_user)) -> dict:
        if user["role"] == "superadmin":
            return user
        import feature_access  # import lokal: hindari import siklik
        tenant_id = user.get("tenant_id")
        if tenant_id is None or not feature_access.tenant_has_menu_access(tenant_id, izin_key):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={
                "message": "Menu ini tidak termasuk paket Anda saat ini. Upgrade paket untuk menggunakannya.",
                "feature": izin_key,
                "upgrade_required": True,
            })
        return user
    return _dep


def require_permission(key: str):
    """Dependency factory -- DUA gerbang berurutan (Work #2, diminta Owner):
    1. Package Permission Tree (BATAS LUAR, berlaku untuk SEMUA role
       TERMASUK Owner -- paket tenant menentukan apa yang BISA diakses
       SAMA SEKALI, lihat feature_access.tenant_has_menu_access() &
       billing_db.py::subscription_package_permissions). Gagal di sini =
       403 upgrade_required, SAMA PERSIS bentuk error require_feature().
    2. Role (BATAS DALAM, HANYA berlaku untuk 'staff'): Owner ('admin')
       SELALU lolos tanpa syarat begitu lolos gerbang 1. 'staff' hanya
       lolos kalau Owner sudah mengaktifkan permission `key` ini lewat
       Setting > Hak Akses User. 'barber' selalu ditolak (lewat
       require_owner_or_staff).

    FITUR Role Custom: `user.get("custom_role_id")` (kolom baru di tabel
    `users`, lihat user_roles_db.py) diteruskan apa adanya ke
    permissions.has()."""
    def _dep(user: dict = Depends(require_owner_or_staff)) -> dict:
        import feature_access  # import lokal: hindari import siklik (feature_access.py -> database.py)
        if not feature_access.tenant_has_menu_access(user.get("tenant_id"), key):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={
                "message": "Menu/fitur ini tidak termasuk paket Anda saat ini. Upgrade paket untuk menggunakannya.",
                "feature": key,
                "upgrade_required": True,
            })
        if user["role"] == "admin":
            return user
        import permissions  # import lokal: hindari import siklik (permissions.py -> database.py)
        if not permissions.has(key, tenant_id=user.get("tenant_id"), role_id=user.get("custom_role_id")):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                                 detail="Admin tidak punya izin untuk aksi ini. Hubungi Owner.")
        return user
    return _dep


def require_menu_read(menu_key: str):
    """Dependency factory Hak Akses Menu (permintaan Owner, lihat
    permissions.py::PERMISSION_TREE): gerbang MELIHAT satu menu sidebar --
    Owner ('admin') SELALU lolos tanpa syarat, 'staff' lolos kalau root
    menu ini (`izin_<menu_key>_lihat`) dicentang Role-nya. REVISI (hapus
    sistem Baca/Baca & Edit 3-level): tidak ada lagi perbedaan level, HANYA
    satu saklar boolean "boleh akses atau tidak" -- sama seperti
    require_permission() di atas, HANYA beda nama key yang dicek (selalu
    root `_lihat` menu, bukan key spesifik per-aksi). Dipasang di endpoint
    GET modul yang SEBELUMNYA selalu terbuka untuk staff tanpa permission
    apa pun (Booking/Input Data/Produk/Pengeluaran/Pemasukan/Uang Kas/
    Dashboard/Rekap/Absensi/Riwayat Transaksi) -- PENTING dicek di backend,
    BUKAN cuma menyembunyikan konten di frontend, supaya user tanpa akses
    tetap ditolak walau memanggil endpoint-nya langsung.

    TIDAK dipakai untuk modul Karyawan (Kasbon/Komisi/Slip Gaji/Reimburse/
    Izin Cuti) -- router-router itu sudah punya pengecekan sendiri
    (_cek_akses_lihat dkk, kini memakai key "_lihat" yang sama lewat
    permissions.has(), lihat masing-masing router) karena juga perlu
    menangani akses Barber (self-service) yang di luar cakupan Hak Akses
    Menu ini sama sekali."""
    key = f"izin_{menu_key}_lihat"

    def _dep(user: dict = Depends(require_owner_or_staff)) -> dict:
        import feature_access  # import lokal: hindari import siklik
        if not feature_access.tenant_has_menu_access(user.get("tenant_id"), key):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={
                "message": "Menu ini tidak termasuk paket Anda saat ini. Upgrade paket untuk menggunakannya.",
                "feature": key,
                "upgrade_required": True,
            })
        if user["role"] == "admin":
            return user
        import permissions  # import lokal: hindari import siklik
        if not permissions.has(key, tenant_id=user.get("tenant_id"), role_id=user.get("custom_role_id")):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                                 detail="Admin tidak punya akses ke menu ini. Hubungi Owner.")
        return user
    return _dep
