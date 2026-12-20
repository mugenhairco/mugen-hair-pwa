"""test_jobdesk_kru.py — FITUR Kru (OB): role login (staff + Role custom
"Kru (OB)"), checklist Jobdesk (dinamis, ditugaskan per-Kru), self-service
Absensi (reuse endpoint Barber lewat auth.require_barber_atau_kru), jadwal
kerja per-individu (jam_kerja_mulai/selesai, TERPISAH dari jam operasional
toko/jadwal shift Barber), dan koreksi absensi self-submit.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

import auth_db
import database as db
import jobdesk_db
import user_roles_db

WIB = ZoneInfo("Asia/Jakarta")

TOKO_LAT, TOKO_LNG = -6.175392, 106.827153
DEKAT_LAT, DEKAT_LNG = -6.175800, 106.827153  # ~45 meter dari toko


def _buat_role_kru(tenant_id, izin=("izin_pekerjaan_lihat", "izin_riwayat_pekerjaan_lihat",
                                      "izin_absensi_lihat")):
    role = user_roles_db.create_role(tenant_id, "Kru (OB)")
    user_roles_db.set_role_permission_keys(role["id"], set(izin))
    return role["id"]


def _buat_kru_dan_login(client, tenant_id, nama="Kru Test", username="kru1", password="password123",
                         izin=("izin_pekerjaan_lihat",)):
    barber_id = db.add_barber(nama, jabatan="kru", tenant_id=tenant_id)
    role_id = _buat_role_kru(tenant_id, izin=izin)
    auth_db.tambah_user(username, password, role="staff", barber_id=barber_id,
                         tenant_id=tenant_id, custom_role_id=role_id)
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    headers = {"Authorization": f"Bearer {r.json()['token']}"}
    return barber_id, headers


def _atur_lokasi_toko(tenant_id):
    import attendance_db
    attendance_db.set_settings(tenant_id, jam_masuk="09:00", toleransi_menit=15, jam_pulang="20:00",
                                radius_meter=500, lokasi_nama="Toko Test",
                                lokasi_latitude=TOKO_LAT, lokasi_longitude=TOKO_LNG)


# ============================= Owner: CRUD jobdesk =============================

def test_owner_crud_jobdesk(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Kru A", jabatan="kru", tenant_id=tenant_id)

    r = client.post("/api/jobdesk", json={"nama": "Menyapu area barbershop", "barber_id": barber_id}, headers=headers)
    assert r.status_code == 200, r.text
    jobdesk_id = r.json()["id"]
    assert r.json()["barber_id"] == barber_id

    r2 = client.put(f"/api/jobdesk/{jobdesk_id}", json={"nama": "Menyapu & mengepel"}, headers=headers)
    assert r2.status_code == 200, r2.text
    assert r2.json()["nama"] == "Menyapu & mengepel"

    r3 = client.put(f"/api/jobdesk/{jobdesk_id}", json={"aktif": False}, headers=headers)
    assert r3.json()["aktif"] == 0

    r4 = client.delete(f"/api/jobdesk/{jobdesk_id}", headers=headers)
    assert r4.status_code == 200
    assert jobdesk_db.get_jobdesk(jobdesk_id) is None


def test_kru_tidak_bisa_kelola_jobdesk(single_tenant):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    _, headers_kru = _buat_kru_dan_login(client, tenant_id)
    r = client.post("/api/jobdesk", json={"nama": "Coba Tambah"}, headers=headers_kru)
    assert r.status_code == 403


# ============================= Kru: checklist self-service =============================

def test_kru_lihat_dan_centang_checklist_sendiri(single_tenant):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id)

    client.post("/api/jobdesk", json={"nama": "Mencuci handuk", "barber_id": barber_id}, headers=owner_headers)
    client.post("/api/jobdesk", json={"nama": "Membersihkan kaca", "barber_id": barber_id}, headers=owner_headers)

    r = client.get("/api/jobdesk/checklist-saya", headers=headers_kru)
    assert r.status_code == 200, r.text
    checklist = r.json()
    assert len(checklist) == 2
    assert all(item["selesai"] is False for item in checklist)

    jobdesk_id = checklist[0]["id"]
    r2 = client.post(f"/api/jobdesk/{jobdesk_id}/selesai", headers=headers_kru)
    assert r2.status_code == 200, r2.text
    assert r2.json()["selesai_at"] is not None

    r3 = client.get("/api/jobdesk/checklist-saya", headers=headers_kru)
    selesai_map = {item["id"]: item["selesai"] for item in r3.json()}
    assert selesai_map[jobdesk_id] is True

    # Tap dobel -- ditolak, bukan diam-diam duplikat.
    r4 = client.post(f"/api/jobdesk/{jobdesk_id}/selesai", headers=headers_kru)
    assert r4.status_code == 422


def test_kru_tidak_bisa_centang_jobdesk_kru_lain(single_tenant):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    barber_a, headers_a = _buat_kru_dan_login(client, tenant_id, nama="Kru A", username="krua")
    barber_b, headers_b = _buat_kru_dan_login(client, tenant_id, nama="Kru B", username="krub")

    r = client.post("/api/jobdesk", json={"nama": "Tugas Kru A", "barber_id": barber_a}, headers=owner_headers)
    jobdesk_a = r.json()["id"]

    # Checklist Kru B TIDAK berisi tugas Kru A.
    checklist_b = client.get("/api/jobdesk/checklist-saya", headers=headers_b).json()
    assert all(item["id"] != jobdesk_a for item in checklist_b)

    # Kru B mencoba centang tugas Kru A langsung -- ditolak.
    r2 = client.post(f"/api/jobdesk/{jobdesk_a}/selesai", headers=headers_b)
    assert r2.status_code == 422


def test_riwayat_permanen_setelah_jobdesk_dihapus(single_tenant):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id)

    r = client.post("/api/jobdesk", json={"nama": "Menyiapkan handuk panas", "barber_id": barber_id},
                     headers=owner_headers)
    jobdesk_id = r.json()["id"]
    client.post(f"/api/jobdesk/{jobdesk_id}/selesai", headers=headers_kru)

    client.delete(f"/api/jobdesk/{jobdesk_id}", headers=owner_headers)

    riwayat = jobdesk_db.get_riwayat_pekerjaan(tenant_id, barber_id=barber_id)
    assert len(riwayat) == 1
    assert riwayat[0]["nama_snapshot"] == "Menyiapkan handuk panas"
    assert riwayat[0]["jobdesk_id"] == jobdesk_id


# ============================= Kru: Absensi self-service (reuse endpoint Barber) =============================

def test_kru_checkin_checkout_lewat_endpoint_absensi_lama(single_tenant):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    _atur_lokasi_toko(tenant_id)
    _, headers_kru = _buat_kru_dan_login(client, tenant_id)

    r = client.post("/api/attendance/check-in", json={"latitude": DEKAT_LAT, "longitude": DEKAT_LNG},
                     headers=headers_kru)
    assert r.status_code == 200, r.text

    r2 = client.get("/api/attendance/today", headers=headers_kru)
    assert r2.json()["log"]["check_in_at"] is not None

    r3 = client.post("/api/attendance/check-out", json={"latitude": DEKAT_LAT, "longitude": DEKAT_LNG},
                      headers=headers_kru)
    assert r3.status_code == 200, r3.text
    assert r3.json()["check_out_at"] is not None


def test_kru_berjadwal_tidak_pernah_diblokir_jendela_waktu_checkin(single_tenant, monkeypatch):
    """REVISI (PERMINTAAN Owner: "khusus kru tolong hapus limit keterlambatan
    dan pulang lebih awal, kru boleh checkin dan checkout di jam berapa
    saja"): Kru yang SUDAH punya jam_kerja_mulai/selesai (14:00-22:00) TIDAK
    LAGI dibatasi kapan boleh Check In -- jam 03:00 (jauh sebelum jadwal)
    MAUPUN jam 23:30 (sudah lewat jam_kerja_selesai) harus SAMA-SAMA
    diterima (200). Perilaku LAMA menolak keduanya dengan 422 "Belum
    waktunya" (lihat test_jam_kerja_kru_membatasi_checkin yang sudah
    dihapus/diganti test ini)."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    _atur_lokasi_toko(tenant_id)
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id)

    # Owner atur jam kerja Kru ini 14:00-22:00 (BEDA dari jam operasional
    # toko 09:00-20:00 yang dipakai Barber).
    r = client.put(f"/api/pengaturan/barber/{barber_id}",
                   json={"jam_kerja_mulai": "14:00", "jam_kerja_selesai": "22:00"}, headers=owner_headers)
    assert r.status_code == 200, r.text
    assert r.json()["jam_kerja_mulai"] == "14:00"

    import attendance_db
    # Jauh SEBELUM jam_kerja_mulai -- dulu ditolak 422 "Belum waktunya".
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 2, 10, 3, 0, tzinfo=WIB))
    r_pagi = client.post("/api/attendance/check-in", json={"latitude": DEKAT_LAT, "longitude": DEKAT_LNG},
                          headers=headers_kru)
    assert r_pagi.status_code == 200, r_pagi.text
    # Check In sebelum jam_kerja_mulai -> TETAP "tepat_waktu" (klasifikasi
    # status_ketepatan TIDAK berubah, cuma blokirnya yang dihapus).
    assert r_pagi.json()["check_in_status"] == "tepat_waktu"

    # Hari BERBEDA, SETELAH jam_kerja_selesai -- dulu juga ditolak 422.
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 2, 11, 23, 30, tzinfo=WIB))
    r_malam = client.post("/api/attendance/check-in", json={"latitude": DEKAT_LAT, "longitude": DEKAT_LNG},
                           headers=headers_kru)
    assert r_malam.status_code == 200, r_malam.text
    assert r_malam.json()["check_in_status"] == "terlambat"


def test_kru_keterangan_terlambat_pakai_jam_pribadi_bukan_jam_toko(single_tenant, monkeypatch):
    """REVISI (PERMINTAAN Owner: keterangan di Riwayat Absensi menyebutkan
    berapa menit terlambat, MENGIKUTI jam operasional PRIBADI Kru, bukan
    jam toko): _menit_terlambat_baris() harus menghitung dari jam_kerja_
    mulai Kru (14:00), BUKAN jam_masuk toko (09:00, lihat _atur_lokasi_
    toko()) -- kalau salah pakai acuan toko, Check In jam 14:10 akan
    keliru dilaporkan "Terlambat 310 menit", padahal yang benar cuma 10
    menit dari jadwal pribadinya."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    _atur_lokasi_toko(tenant_id)
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id)
    r = client.put(f"/api/pengaturan/barber/{barber_id}",
                   json={"jam_kerja_mulai": "14:00", "jam_kerja_selesai": "22:00"}, headers=owner_headers)
    assert r.status_code == 200, r.text

    import attendance_db
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 2, 10, 14, 10, tzinfo=WIB))
    r_checkin = client.post("/api/attendance/check-in", json={"latitude": DEKAT_LAT, "longitude": DEKAT_LNG},
                             headers=headers_kru)
    assert r_checkin.status_code == 200, r_checkin.text
    assert r_checkin.json()["check_in_status"] == "terlambat"

    r_hist = client.get("/api/attendance/history", headers=headers_kru)
    assert r_hist.status_code == 200, r_hist.text
    baris = r_hist.json()[0]
    assert baris["keterangan"] == ["Terlambat 10 menit pada 10 Februari 2026"]


def test_kru_keterangan_pulang_awal_pakai_jam_pribadi(single_tenant, monkeypatch):
    """REVISI: Kru (jabatan='kru') yang SUDAH diberi jam_kerja_selesai
    SEKARANG JUGA dianggap "pulang lebih awal" kalau Check Out sebelum
    jam itu (sebelumnya seluruh Non-Barber dikecualikan total dari
    _menit_pulang_awal_baris(), lihat docstring fungsi itu) -- dihitung
    dari jam_kerja_selesai PRIBADI (22:00), bukan jam_pulang toko (20:00)."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    _atur_lokasi_toko(tenant_id)
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id)
    r = client.put(f"/api/pengaturan/barber/{barber_id}",
                   json={"jam_kerja_mulai": "14:00", "jam_kerja_selesai": "22:00"}, headers=owner_headers)
    assert r.status_code == 200, r.text

    import attendance_db
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 2, 10, 14, 0, tzinfo=WIB))
    r_checkin = client.post("/api/attendance/check-in", json={"latitude": DEKAT_LAT, "longitude": DEKAT_LNG},
                             headers=headers_kru)
    assert r_checkin.status_code == 200, r_checkin.text

    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 2, 10, 21, 45, tzinfo=WIB))
    r_checkout = client.post("/api/attendance/check-out", json={"latitude": DEKAT_LAT, "longitude": DEKAT_LNG},
                              headers=headers_kru)
    assert r_checkout.status_code == 200, r_checkout.text

    r_hist = client.get("/api/attendance/history", headers=headers_kru)
    assert r_hist.status_code == 200, r_hist.text
    baris = r_hist.json()[0]
    assert "Pulang lebih awal 15 menit pada 10 Februari 2026" in baris["keterangan"]


def test_kru_tidak_pernah_limit_habis_walau_lewat_batas_bulanan(single_tenant):
    """REVISI (PERMINTAAN Owner: "khusus kru tolong hapus limit keterlambatan
    dan pulang lebih awal"): Kru TIDAK PUNYA konsep limit/kuota bulanan sama
    sekali -- keterangan "Terlambat X menit" tetap muncul per hari, TAPI
    suffix "... limit ... sudah habis" TIDAK PERNAH ditambahkan untuk Kru
    walau total keterlambatan bulan itu jauh melewati batas tenant (default
    120 menit) -- regresi dibandingkan Barber dalam situasi PERSIS SAMA
    (menit terlambat sama persis), yang HARUS tetap dapat suffix itu."""
    import attendance_db
    tenant_id = single_tenant["tenant_id"]
    _atur_lokasi_toko(tenant_id)  # toko jam_masuk=09:00
    barber_kru = db.add_barber("Kru Limit Test", jabatan="kru", tenant_id=tenant_id)
    db.update_barber(barber_kru, jam_kerja_mulai="14:00", jam_kerja_selesai="22:00")
    barber_biasa = db.add_barber("Barber Limit Test", jabatan="barber", tenant_id=tenant_id)

    # Dua baris @ 70 menit terlambat/baris -> total 140 menit, TEMBUS batas
    # default 120 menit tenant ini. Kru terlambat dari jam_kerja_mulai-nya
    # sendiri (14:00 -> check-in 15:10); Barber dari jam_masuk toko
    # (09:00 -> check-in 10:10) -- keduanya 70 menit.
    baris = [
        (barber_kru, "2026-02-05", "2026-02-05T15:10:00+07:00"),
        (barber_kru, "2026-02-06", "2026-02-06T15:10:00+07:00"),
        (barber_biasa, "2026-02-05", "2026-02-05T10:10:00+07:00"),
        (barber_biasa, "2026-02-06", "2026-02-06T10:10:00+07:00"),
    ]
    with db.get_conn() as conn:
        for barber_id, tanggal, check_in_at in baris:
            conn.execute(
                "INSERT INTO attendance_logs (barber_id, tanggal, check_in_at, check_in_status, created_at, tenant_id) "
                "VALUES (?, ?, ?, 'terlambat', ?, ?)",
                (barber_id, tanggal, check_in_at, check_in_at, tenant_id),
            )

    ringkasan_kru = attendance_db.hitung_ringkasan_bulan(barber_kru, tenant_id, 2026, 2)
    ringkasan_biasa = attendance_db.hitung_ringkasan_bulan(barber_biasa, tenant_id, 2026, 2)

    teks_kru = [t for lst in ringkasan_kru["keterangan_per_tanggal"].values() for t in lst]
    teks_biasa = [t for lst in ringkasan_biasa["keterangan_per_tanggal"].values() for t in lst]
    assert teks_kru, "Kru tetap harus dapat keterangan 'Terlambat X menit' per hari"
    assert not any("sudah habis" in t for t in teks_kru), \
        "Kru TIDAK BOLEH pernah dapat suffix 'limit ... sudah habis'"
    assert any("sudah habis" in t for t in teks_biasa), \
        "Barber (kontrol regresi) HARUS tetap dapat suffix itu saat limit tembus"


def test_kru_dikecualikan_dari_daftar_sisa_limit_bulan_semua_barber(single_tenant):
    """REVISI: panel Owner "Sisa Limit Bulan Ini" (GET /ringkasan-bulan TANPA
    barber_id) HARUS mengecualikan Kru TOTAL dari daftarnya (bukan cuma
    menyembunyikan suffix "sudah habis"-nya) -- lihat get_ringkasan_bulan_
    semua_barber(). Barber biasa tetap harus muncul."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    db.add_barber("Barber Biasa", jabatan="barber", tenant_id=tenant_id)
    barber_kru = db.add_barber("Kru Dikecualikan", jabatan="kru", tenant_id=tenant_id)
    db.update_barber(barber_kru, jam_kerja_mulai="14:00", jam_kerja_selesai="22:00")

    r = client.get("/api/attendance/ringkasan-bulan", headers=owner_headers)
    assert r.status_code == 200, r.text
    nama_di_daftar = {row["nama_barber"] for row in r.json()}
    assert "Barber Biasa" in nama_di_daftar
    assert "Kru Dikecualikan" not in nama_di_daftar


def test_kru_tanpa_jadwal_tidak_terikat_jendela_waktu(single_tenant, monkeypatch):
    """Perilaku LAMA Non-Barber tetap berlaku kalau Owner belum mengisi
    jam_kerja_mulai/selesai Kru ini -- regresi untuk Kasir/OB yang TIDAK
    diberi jadwal sama sekali."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    _atur_lokasi_toko(tenant_id)
    _, headers_kru = _buat_kru_dan_login(client, tenant_id)

    import attendance_db
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 2, 10, 2, 0, tzinfo=WIB))
    r = client.post("/api/attendance/check-in", json={"latitude": DEKAT_LAT, "longitude": DEKAT_LNG},
                     headers=headers_kru)
    assert r.status_code == 200, r.text


def test_kru_ajukan_koreksi_untuk_diri_sendiri(single_tenant):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id)

    r = client.post("/api/attendance/koreksi", json={
        "tanggal": "2026-01-10", "jenis": "check_in", "waktu_diajukan": "09:00", "alasan": "Lupa check-in",
    }, headers=headers_kru)
    assert r.status_code == 200, r.text
    assert r.json()["barber_id"] == barber_id

    # Kru melihat daftar koreksi -- hanya miliknya sendiri.
    r2 = client.get("/api/attendance/koreksi", headers=headers_kru)
    assert r2.status_code == 200, r2.text
    assert all(k["barber_id"] == barber_id for k in r2.json())


def test_kru_dengan_izin_absensi_lihat_tidak_bocor_koreksi_kru_lain(single_tenant):
    """BUGFIX (laporan Owner: "tab riwayat koreksi absen bocor ke user
    kru"): Role "Kru (OB)" yang WAJAR -- izin_pekerjaan_lihat (menu
    Pekerjaan) + izin_absensi_lihat (WAJIB supaya menu Absensi muncul di
    sidebar sama sekali, lihat nav.js) -- SEBELUM fix,
    _staff_boleh_lihat_koreksi_semua()/_cek_akses_lihat() di routers/
    attendance.py menganggap izin_absensi_lihat SENDIRIAN sudah cukup
    untuk oversight (lihat SEMUA koreksi tenant), padahal key itu HANYA
    seharusnya memunculkan menu -- akibatnya GET /koreksi milik Kru
    sendiri diam-diam mengembalikan koreksi SEMUA karyawan lain juga.
    Test ini pakai DUA Kru berbeda di tenant yang sama, masing-masing
    mengajukan koreksi sendiri, lalu memastikan Kru pertama HANYA melihat
    koreksinya sendiri -- TIDAK melihat punya Kru kedua."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    izin_kru_wajar = ("izin_pekerjaan_lihat", "izin_absensi_lihat")
    barber_id_a, headers_a = _buat_kru_dan_login(client, tenant_id, nama="Kru A", username="krua",
                                                  izin=izin_kru_wajar)
    barber_id_b, headers_b = _buat_kru_dan_login(client, tenant_id, nama="Kru B", username="krub",
                                                  izin=izin_kru_wajar)

    r_a = client.post("/api/attendance/koreksi", json={
        "tanggal": "2026-01-10", "jenis": "check_in", "waktu_diajukan": "09:00", "alasan": "Lupa check-in A",
    }, headers=headers_a)
    assert r_a.status_code == 200, r_a.text
    r_b = client.post("/api/attendance/koreksi", json={
        "tanggal": "2026-01-11", "jenis": "check_in", "waktu_diajukan": "09:00", "alasan": "Lupa check-in B",
    }, headers=headers_b)
    assert r_b.status_code == 200, r_b.text

    r_list_a = client.get("/api/attendance/koreksi", headers=headers_a)
    assert r_list_a.status_code == 200, r_list_a.text
    hasil_a = r_list_a.json()
    assert all(k["barber_id"] == barber_id_a for k in hasil_a), \
        "Kru A tidak boleh melihat pengajuan koreksi milik Kru B"
    assert any(k["barber_id"] == barber_id_a for k in hasil_a)

    # Dashboard/daftar oversight Absensi (gerbang sama, _cek_akses_lihat())
    # juga HARUS tetap ditolak untuk Kru dengan izin_absensi_lihat polos.
    r_dash = client.get("/api/attendance/dashboard", headers=headers_a)
    assert r_dash.status_code == 403, r_dash.text


def test_kru_lihat_sisa_limit_bulan_sendiri(single_tenant):
    """BUGFIX (laporan Owner: panel "Sisa Limit Bulan Ini" di halaman
    Absensi Kru menampilkan "Admin tidak punya akses ke menu ini" --
    pages/absensi.js memakai SATU tampilan self-service yang sama untuk
    Barber MAUPUN Kru, tapi GET /api/attendance/ringkasan-bulan SEBELUMNYA
    hanya punya cabang self-service untuk role=='barber' -- Kru
    (staff+barber_id) langsung jatuh ke _cek_akses_lihat() oversight yang
    ditolak. Sekarang harus 200 dengan ringkasan miliknya sendiri."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    _, headers_kru = _buat_kru_dan_login(client, tenant_id, izin=("izin_pekerjaan_lihat", "izin_absensi_lihat"))

    r = client.get("/api/attendance/ringkasan-bulan", headers=headers_kru)
    assert r.status_code == 200, r.text


# ============================= Payroll otomatis =============================

def test_hitung_hari_valid_payroll(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Kru Payroll", jabatan="kru", tenant_id=tenant_id)
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO attendance_logs (barber_id, tanggal, check_in_at, check_out_at, created_at, tenant_id) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (barber_id, "2026-02-01", "2026-02-01T09:00:00", "2026-02-01T17:00:00", "2026-02-01T09:00:00", tenant_id),
        )
        conn.execute(
            "INSERT INTO attendance_logs (barber_id, tanggal, check_in_at, check_out_at, created_at, tenant_id) "
            "VALUES (?, ?, ?, NULL, ?, ?)",
            (barber_id, "2026-02-02", "2026-02-02T09:00:00", "2026-02-02T09:00:00", tenant_id),
        )
    jumlah = jobdesk_db.hitung_hari_valid_payroll(barber_id, tenant_id, "2026-02-01", "2026-02-28")
    assert jumlah == 1  # hanya tanggal yang check-in DAN check-out lengkap


# ============================= Isolasi multi-tenant =============================

def test_isolasi_jobdesk_antar_tenant(two_tenants):
    client = two_tenants["client"]
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    headers_a, headers_b = two_tenants["headers_a"], two_tenants["headers_b"]

    barber_a = db.add_barber("Kru Tenant A", jabatan="kru", tenant_id=tenant_a)
    client.post("/api/jobdesk", json={"nama": "Tugas Tenant A", "barber_id": barber_a}, headers=headers_a)

    r = client.get("/api/jobdesk", headers=headers_b)
    assert r.status_code == 200
    assert r.json() == []


def test_endpoint_hitung_hari_kru_untuk_payroll(single_tenant):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    barber_id = db.add_barber("Kru Payroll Endpoint", jabatan="kru", tenant_id=tenant_id)
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO attendance_logs (barber_id, tanggal, check_in_at, check_out_at, created_at, tenant_id) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (barber_id, "2026-03-01", "2026-03-01T09:00:00", "2026-03-01T17:00:00", "2026-03-01T09:00:00", tenant_id),
        )
    r = client.get("/api/data-non-barber/hitung-hari-kru", params={
        "barber_id": barber_id, "tanggal_mulai": "2026-03-01", "tanggal_selesai": "2026-03-31",
    }, headers=owner_headers)
    assert r.status_code == 200, r.text
    assert r.json()["hari_masuk"] == 1


# ============================= Jobdesk Berkala (PERMINTAAN Owner) =============================
# Pekerjaan yang dicentang ULANG tiap interval tertentu dalam satu hari
# (mis. menyapu tiap 2 jam) -- batas jam periode mengikuti jam_kerja_selesai
# PRIBADI Kru yang ditugaskan (DIKONFIRMASI Owner, bukan jam toko/booking).

def _atur_jam_kerja_kru(barber_id, jam_mulai="08:00", jam_selesai="20:00"):
    db.update_barber(barber_id, jam_kerja_mulai=jam_mulai, jam_kerja_selesai=jam_selesai)


def test_hitung_periode_jadwal_dan_batas():
    assert jobdesk_db._hitung_periode("08:00", 120, "20:00") == [
        ("08:00", "10:00"), ("10:00", "12:00"), ("12:00", "14:00"),
        ("14:00", "16:00"), ("16:00", "18:00"), ("18:00", "20:00"),
    ]
    assert jobdesk_db._hitung_periode("14:00", 30, "14:00") == []  # mulai >= tutup -> tidak ada periode.


def test_tambah_jobdesk_berkala_sukses(single_tenant):
    client, owner_headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Kru Berkala", jabatan="kru", tenant_id=tenant_id)
    _atur_jam_kerja_kru(barber_id)

    r = client.post("/api/jobdesk", json={
        "nama": "Menyapu area barbershop", "barber_id": barber_id,
        "jenis": "berkala", "jam_mulai_pengulangan": "08:00", "interval_menit": 120,
    }, headers=owner_headers)
    assert r.status_code == 200, r.text
    assert r.json()["jenis"] == "berkala"
    assert r.json()["jam_mulai_pengulangan"] == "08:00"
    assert r.json()["interval_menit"] == 120


def test_tambah_jobdesk_berkala_tanpa_kru_ditolak(single_tenant):
    client, owner_headers = single_tenant["client"], single_tenant["headers"]
    r = client.post("/api/jobdesk", json={
        "nama": "Pekerjaan Berkala Tanpa Kru",
        "jenis": "berkala", "jam_mulai_pengulangan": "08:00", "interval_menit": 120,
    }, headers=owner_headers)
    assert r.status_code == 422, r.text


def test_tambah_jobdesk_berkala_kru_tanpa_jam_kerja_ditolak(single_tenant):
    """Kru belum/sudah tidak punya jam_kerja_mulai/selesai (lihat fitur jam
    kerja Kru) -- tidak ada acuan batas periode, jadi ditolak saat simpan,
    BUKAN dibiarkan tersimpan lalu error diam-diam saat checklist dibaca."""
    client, owner_headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Kru Tanpa Jadwal", jabatan="kru", tenant_id=tenant_id)
    r = client.post("/api/jobdesk", json={
        "nama": "Pekerjaan Berkala", "barber_id": barber_id,
        "jenis": "berkala", "jam_mulai_pengulangan": "08:00", "interval_menit": 120,
    }, headers=owner_headers)
    assert r.status_code == 422, r.text
    assert "jam kerja" in r.json()["detail"].lower()


def test_update_jobdesk_berkala_hapus_penugasan_ditolak(single_tenant):
    """PERMINTAAN Owner (dikonfirmasi lewat pertanyaan desain): jobdesk
    berkala TIDAK BISA dilepas penugasannya -- jadwalnya mengikuti jam
    kerja Kru yang ditugaskan, tidak ada acuan lagi kalau dilepas."""
    client, owner_headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Kru Berkala 2", jabatan="kru", tenant_id=tenant_id)
    _atur_jam_kerja_kru(barber_id)
    r = client.post("/api/jobdesk", json={
        "nama": "Pel Lantai", "barber_id": barber_id,
        "jenis": "berkala", "jam_mulai_pengulangan": "08:00", "interval_menit": 60,
    }, headers=owner_headers)
    jobdesk_id = r.json()["id"]

    r2 = client.put(f"/api/jobdesk/{jobdesk_id}", json={"hapus_penugasan": True}, headers=owner_headers)
    assert r2.status_code == 422, r2.text


def test_checklist_satu_kali_tetap_kompat_lama(single_tenant):
    """Regresi: jobdesk 'satu_kali' (default, TIDAK diubah) -- field BARU
    (`jenis`/`periode_mulai`/`status`) ikut ada di response, TAPI makna
    LAMA (`selesai`/`selesai_at`, dipakai dashboard_kru.js) byte-for-byte
    sama seperti sebelum fitur berkala ada."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id)
    client.post("/api/jobdesk", json={"nama": "Mencuci Handuk", "barber_id": barber_id}, headers=owner_headers)

    r = client.get("/api/jobdesk/checklist-saya", headers=headers_kru)
    item = r.json()[0]
    assert item["jenis"] == "satu_kali"
    assert item["periode_mulai"] is None
    assert item["status"] == "bisa_dikerjakan"
    assert item["selesai"] is False


def test_checklist_berkala_status_mengikuti_waktu(single_tenant, monkeypatch):
    """Jam kerja Kru 08:00-20:00, pekerjaan berkala mulai 08:00 interval 2
    jam -> 6 periode (08-10, 10-12, ..., 18-20). Sebelum 08:00 -> SEMUA
    'belum_waktunya'; pada 09:00 -> HANYA periode 08-10 'bisa_dikerjakan',
    periode lain tetap 'belum_waktunya' (status per-periode, bukan global)."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id, izin=("izin_pekerjaan_lihat",))
    _atur_jam_kerja_kru(barber_id)
    client.post("/api/jobdesk", json={
        "nama": "Menyapu", "barber_id": barber_id,
        "jenis": "berkala", "jam_mulai_pengulangan": "08:00", "interval_menit": 120,
    }, headers=owner_headers)

    import attendance_db
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 3, 2, 7, 0, tzinfo=WIB))
    r = client.get("/api/jobdesk/checklist-saya", headers=headers_kru)
    checklist = r.json()
    assert len(checklist) == 6
    assert all(item["status"] == "belum_waktunya" for item in checklist)

    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 3, 2, 9, 0, tzinfo=WIB))
    r2 = client.get("/api/jobdesk/checklist-saya", headers=headers_kru)
    status_per_periode = {item["periode_mulai"]: item["status"] for item in r2.json()}
    assert status_per_periode["08:00"] == "bisa_dikerjakan"
    assert status_per_periode["10:00"] == "belum_waktunya"


def test_tandai_selesai_berkala_periode_aktif_dan_tolak_diluar_waktu(single_tenant, monkeypatch):
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id, izin=("izin_pekerjaan_lihat",))
    _atur_jam_kerja_kru(barber_id)
    r = client.post("/api/jobdesk", json={
        "nama": "Menyapu", "barber_id": barber_id,
        "jenis": "berkala", "jam_mulai_pengulangan": "08:00", "interval_menit": 120,
    }, headers=owner_headers)
    jobdesk_id = r.json()["id"]

    import attendance_db
    # Belum waktunya sama sekali (sebelum periode pertama hari itu).
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 3, 2, 7, 0, tzinfo=WIB))
    r_gagal = client.post(f"/api/jobdesk/{jobdesk_id}/selesai", headers=headers_kru)
    assert r_gagal.status_code == 422, r_gagal.text

    # Dalam periode 08:00-10:00.
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 3, 2, 9, 0, tzinfo=WIB))
    r_sukses = client.post(f"/api/jobdesk/{jobdesk_id}/selesai", headers=headers_kru)
    assert r_sukses.status_code == 200, r_sukses.text
    assert r_sukses.json()["periode_mulai"] == "08:00"

    # Tap dobel MASIH di periode yang sama -- ditolak (anti-duplikat per periode).
    r_dobel = client.post(f"/api/jobdesk/{jobdesk_id}/selesai", headers=headers_kru)
    assert r_dobel.status_code == 422, r_dobel.text

    # Pindah ke periode BERIKUTNYA (10:00-12:00) -- boleh centang lagi,
    # PERMINTAAN Owner: "satu pekerjaan bisa punya beberapa catatan
    # penyelesaian dalam satu hari" (berkala).
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 3, 2, 11, 0, tzinfo=WIB))
    r_periode2 = client.post(f"/api/jobdesk/{jobdesk_id}/selesai", headers=headers_kru)
    assert r_periode2.status_code == 200, r_periode2.text
    assert r_periode2.json()["periode_mulai"] == "10:00"


def test_periode_terlewat_termaterialisasi_dan_jadwal_tidak_bergeser(single_tenant, monkeypatch):
    """PERMINTAAN Owner: jadwal TIDAK bergeser walau Kru lupa/telat centang
    periode sebelumnya -- periode 10:00-12:00 tetap mulai PERSIS jam 10:00
    (bukan mundur karena periode 08-10 terlewat), dan periode yang terlewat
    itu tercatat PERMANEN (status='terlewat') begitu checklist HARI ITU
    dibaca setelah periodenya tutup -- bisa dilihat lagi lewat Riwayat."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id, izin=("izin_pekerjaan_lihat",))
    _atur_jam_kerja_kru(barber_id)
    client.post("/api/jobdesk", json={
        "nama": "Menyapu", "barber_id": barber_id,
        "jenis": "berkala", "jam_mulai_pengulangan": "08:00", "interval_menit": 120,
    }, headers=owner_headers)

    import attendance_db
    # Kru TIDAK centang apa pun saat periode 08-10 berjalan -- lompat ke
    # 11:00 (dalam periode 10-12) lalu baca checklist.
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 3, 2, 11, 0, tzinfo=WIB))
    r_checklist = client.get("/api/jobdesk/checklist-saya", headers=headers_kru)
    status_map = {item["periode_mulai"]: item["status"] for item in r_checklist.json()}
    assert status_map["08:00"] == "terlewat"
    assert status_map["10:00"] == "bisa_dikerjakan"  # PERSIS mulai 10:00, TIDAK ikut mundur.

    # "Terlewat" itu PERMANEN (tersimpan), bukan cuma tampilan sesaat.
    riwayat = jobdesk_db.get_riwayat_pekerjaan(tenant_id, barber_id=barber_id)
    terlewat_rows = [r for r in riwayat if r["status"] == "terlewat"]
    assert len(terlewat_rows) == 1
    assert terlewat_rows[0]["periode_mulai"] == "08:00"
    assert terlewat_rows[0]["selesai_at"] is None


def test_riwayat_owner_tampilkan_periode_dan_status(single_tenant, monkeypatch):
    """Owner (GET /api/jobdesk/riwayat) melihat periode_mulai + status
    (selesai/terlewat) per baris, bukan cuma tanggal+jam selesai."""
    client = single_tenant["client"]
    tenant_id = single_tenant["tenant_id"]
    owner_headers = single_tenant["headers"]
    barber_id, headers_kru = _buat_kru_dan_login(client, tenant_id, izin=("izin_pekerjaan_lihat",))
    _atur_jam_kerja_kru(barber_id)
    r = client.post("/api/jobdesk", json={
        "nama": "Menyapu", "barber_id": barber_id,
        "jenis": "berkala", "jam_mulai_pengulangan": "08:00", "interval_menit": 120,
    }, headers=owner_headers)
    jobdesk_id = r.json()["id"]

    import attendance_db
    monkeypatch.setattr(attendance_db, "_sekarang_wib", lambda: datetime(2026, 3, 2, 9, 0, tzinfo=WIB))
    client.post(f"/api/jobdesk/{jobdesk_id}/selesai", headers=headers_kru)

    r_riwayat = client.get("/api/jobdesk/riwayat", headers=owner_headers)
    assert r_riwayat.status_code == 200, r_riwayat.text
    baris = [b for b in r_riwayat.json() if b["jobdesk_id"] == jobdesk_id][0]
    assert baris["periode_mulai"] == "08:00"
    assert baris["status"] == "selesai"
