"""test_komisi_per_layanan.py -- FITUR BARU Komisi Per Layanan (PERMINTAAN Owner).

Komisi barber tidak lagi satu persentase global (Setting > Komisi, tab dihapus), melainkan per layanan:
  * 'persen'  -> (Harga - Modal) x nilai%      * 'nominal' -> Rp tetap per layanan (modal TIDAK dikurangkan)
  * layanan lama otomatis persen 40 (DEFAULT kolom hasil migrasi), layanan baru default 40%
  * komisi disnapshot di transaksi_detail saat transaksi dibuat/dikoreksi -> mengubah komisi layanan
    belakangan TIDAK mengubah komisi transaksi lama; baris lama (snapshot NULL) tetap memakai persentase
    global lama.
Cakupan: skema/migrasi, CRUD + validasi API, rumus, preview, snapshot, koreksi, baris lama, isolasi tenant."""

import database as db
import pengaturan_service
from komisi_layanan_migrasi import migrasi_komisi_layanan


def _kolom(tabel):
    with db.get_conn() as conn:
        return [r["name"] for r in conn.execute(f"PRAGMA table_info({tabel})").fetchall()]


def _buat_layanan(single_tenant, nama="Layanan K", harga=100000, **kw):
    r = single_tenant["client"].post(
        "/api/pengaturan/service", json={"nama": nama, "harga": harga, **kw}, headers=single_tenant["headers"])
    assert r.status_code == 200, r.text
    return r.json()


def _barber(single_tenant, nama="Barber K"):
    return db.add_barber(nama, tenant_id=single_tenant["tenant_id"])


def _set_modal(service_id, modal):
    with db.get_conn() as conn:
        conn.execute("UPDATE services SET modal = ? WHERE id = ?", (modal, service_id))


# ---------------------------------------------------------------- skema & default

def test_kolom_komisi_ada_dan_migrasi_idempotent(single_tenant):
    for k in ("komisi_tipe", "komisi_nilai"):
        assert k in _kolom("services") and k in _kolom("transaksi_detail")
    migrasi_komisi_layanan()  # dipanggil ulang -> tidak error / tidak menggandakan kolom
    migrasi_komisi_layanan()
    assert _kolom("services").count("komisi_tipe") == 1


def test_layanan_lama_otomatis_persen_40(single_tenant):
    """Baris services yang dibuat TANPA menyebut komisi (seperti layanan lama sebelum migrasi) -> persen 40."""
    t = single_tenant["tenant_id"]
    with db.get_conn() as conn:
        cur = conn.execute("INSERT INTO services (nama, harga, tenant_id) VALUES (?, ?, ?)", ("Layanan Lama", 50000, t))
        sid = cur.lastrowid
    s = db.get_service(sid)
    assert s["komisi_tipe"] == "persen" and s["komisi_nilai"] == 40


def test_layanan_baru_tanpa_isian_komisi_default_persen_40(single_tenant):
    s = _buat_layanan(single_tenant)
    assert s["komisi_tipe"] == "persen" and s["komisi_nilai"] == 40


# ---------------------------------------------------------------- CRUD + validasi API

def test_tambah_layanan_dengan_komisi_nominal_dan_persen(single_tenant):
    a = _buat_layanan(single_tenant, "Nominal", 50000, komisi_tipe="nominal", komisi_nilai=15000)
    assert (a["komisi_tipe"], a["komisi_nilai"]) == ("nominal", 15000)
    b = _buat_layanan(single_tenant, "Persen", 50000, komisi_tipe="persen", komisi_nilai=37.5)
    assert (b["komisi_tipe"], b["komisi_nilai"]) == ("persen", 37.5)
    daftar = single_tenant["client"].get("/api/pengaturan/service", headers=single_tenant["headers"]).json()
    per_nama = {x["nama"]: x for x in daftar}
    assert per_nama["Nominal"]["komisi_tipe"] == "nominal" and per_nama["Persen"]["komisi_nilai"] == 37.5


def test_validasi_komisi_ditolak_422(single_tenant):
    c, h = single_tenant["client"], single_tenant["headers"]
    kasus = [
        {"komisi_tipe": "lainnya", "komisi_nilai": 10},      # jenis tidak dikenal
        {"komisi_tipe": "persen", "komisi_nilai": 101},      # > 100%
        {"komisi_tipe": "persen", "komisi_nilai": -1},       # negatif
        {"komisi_tipe": "nominal", "komisi_nilai": -500},    # negatif
        {"komisi_tipe": "nominal", "komisi_nilai": 60000},   # nominal > harga (50000)
    ]
    for i, k in enumerate(kasus):
        r = c.post("/api/pengaturan/service", json={"nama": f"Tolak {i}", "harga": 50000, **k}, headers=h)
        assert r.status_code == 422, (k, r.text)
    # tidak ada layanan yang tersimpan dari percobaan yang ditolak
    assert not any(x["nama"].startswith("Tolak") for x in c.get("/api/pengaturan/service", headers=h).json())


def test_komisi_nominal_dibatasi_harga_dikurangi_modal(single_tenant):
    """PERMINTAAN Owner: komisi nominal maksimal (Harga - Modal), supaya toko tidak rugi."""
    c, h = single_tenant["client"], single_tenant["headers"]
    lebih = c.post("/api/pengaturan/service", headers=h, json={
        "nama": "Batas Modal", "harga": 110000, "modal": 10000, "komisi_tipe": "nominal", "komisi_nilai": 100001})
    assert lebih.status_code == 422 and "Harga - Modal" in lebih.json()["detail"]
    assert "100.000" in lebih.json()["detail"]          # batas ditampilkan ke pengguna
    pas = c.post("/api/pengaturan/service", headers=h, json={
        "nama": "Batas Modal", "harga": 110000, "modal": 10000, "komisi_tipe": "nominal", "komisi_nilai": 100000})
    assert pas.status_code == 200
    sid = pas.json()["id"]
    # menaikkan modal sehingga nominal melebihi (Harga - Modal) ditolak, modal tidak berubah
    naik = c.put(f"/api/pengaturan/service/{sid}", json={"modal": 20000}, headers=h)
    assert naik.status_code == 422
    assert db.get_service(sid)["modal"] == 10000
    # menaikkan modal SAMBIL menurunkan komisi nominal diterima
    ok = c.put(f"/api/pengaturan/service/{sid}", json={"modal": 20000, "komisi_nilai": 90000}, headers=h)
    assert ok.status_code == 200 and db.get_service(sid)["modal"] == 20000
    # komisi persentase tidak terpengaruh batas ini (selalu dihitung dari Harga - Modal)
    persen = c.put(f"/api/pengaturan/service/{sid}", json={"komisi_tipe": "persen", "komisi_nilai": 40}, headers=h)
    assert persen.status_code == 200


def test_edit_komisi_dan_validasi_terhadap_harga_baru(single_tenant):
    c, h = single_tenant["client"], single_tenant["headers"]
    s = _buat_layanan(single_tenant, "Edit Komisi", 80000)
    r = c.put(f"/api/pengaturan/service/{s['id']}", json={"komisi_tipe": "nominal", "komisi_nilai": 20000}, headers=h)
    assert r.status_code == 200 and (r.json()["komisi_tipe"], r.json()["komisi_nilai"]) == ("nominal", 20000)
    # menurunkan harga di bawah komisi nominal ditolak (komisi tidak boleh lebih besar dari harga)
    r2 = c.put(f"/api/pengaturan/service/{s['id']}", json={"harga": 10000}, headers=h)
    assert r2.status_code == 422
    assert db.get_service(s["id"])["harga"] == 80000
    # edit lain (mis. nonaktifkan) tidak menyentuh komisi
    r3 = c.put(f"/api/pengaturan/service/{s['id']}", json={"aktif": False}, headers=h)
    assert r3.status_code == 200 and r3.json()["komisi_tipe"] == "nominal" and r3.json()["komisi_nilai"] == 20000


def test_tab_komisi_global_tidak_lagi_dipakai_perhitungan_transaksi_baru(single_tenant):
    """Mengubah persentase_komisi global (endpoint lama masih ada) TIDAK mengubah komisi transaksi baru."""
    t = single_tenant["tenant_id"]
    db.set_setting("persentase_komisi", "90", tenant_id=t)
    s = _buat_layanan(single_tenant, "Abaikan Global", 100000)
    tx = db.tambah_transaksi("2026-03-01", _barber(single_tenant), [{"service_id": s["id"], "jumlah": 1}])
    assert db.get_transaksi(tx)["total_komisi"] == 40000   # 40% layanan, bukan 90% global


# ---------------------------------------------------------------- rumus

def test_hitung_komisi_service_persen_nominal_dan_legacy():
    assert db.hitung_komisi_service(100000, 20000, komisi_tipe="persen", komisi_nilai=25) == 20000   # (100000-20000)*25%
    assert db.hitung_komisi_service(100000, 20000, komisi_tipe="nominal", komisi_nilai=15000) == 15000  # modal tidak dikurangkan
    assert db.hitung_komisi_service(100000, 0, komisi_tipe="persen", komisi_nilai=None) == 40000      # nilai kosong -> 40%
    assert db.hitung_komisi_service(100000, 0, persentase=0.55) == 55000                              # legacy (tanpa tipe)
    assert db.hitung_komisi_service(10000, 50000, komisi_tipe="persen", komisi_nilai=40) == 0         # modal > harga -> 0


def test_komisi_transaksi_per_layanan_beda_beda_dan_dikali_jumlah(single_tenant):
    t = single_tenant["tenant_id"]
    persen = _buat_layanan(single_tenant, "Persen 25", 100000, komisi_tipe="persen", komisi_nilai=25)
    nominal = _buat_layanan(single_tenant, "Nominal 15rb", 60000, komisi_tipe="nominal", komisi_nilai=15000)
    _set_modal(persen["id"], 20000)
    _set_modal(nominal["id"], 30000)   # modal TIDAK mengurangi komisi nominal
    barber = _barber(single_tenant)
    items = [{"service_id": persen["id"], "jumlah": 2}, {"service_id": nominal["id"], "jumlah": 3}]
    # persen: (100000-20000)*25% = 20000 x2 = 40000 ; nominal: 15000 x3 = 45000
    tx = db.tambah_transaksi("2026-03-02", barber, items)
    assert db.get_transaksi(tx)["total_komisi"] == 85000
    assert db.get_transaksi_list(tenant_id=t)[0]["total_komisi"] == 85000   # jalur batch sama persis
    preview = db.hitung_preview_items(items, tenant_id=t)
    assert preview["total_komisi"] == 85000
    assert [r["komisi"] for r in preview["rincian"]] == [40000, 45000]


# ---------------------------------------------------------------- snapshot riwayat

def test_mengubah_komisi_layanan_tidak_mengubah_komisi_transaksi_lama(single_tenant):
    t = single_tenant["tenant_id"]
    s = _buat_layanan(single_tenant, "Snapshot", 100000)   # 40%
    barber = _barber(single_tenant)
    lama = db.tambah_transaksi("2026-03-03", barber, [{"service_id": s["id"], "jumlah": 1}])
    assert db.get_transaksi(lama)["total_komisi"] == 40000

    pengaturan_service.update_service_lengkap(s["id"], komisi_tipe="nominal", komisi_nilai=70000)
    baru = db.tambah_transaksi("2026-03-04", barber, [{"service_id": s["id"], "jumlah": 1}])
    assert db.get_transaksi(baru)["total_komisi"] == 70000
    assert db.get_transaksi(lama)["total_komisi"] == 40000          # TETAP
    per_id = {x["id"]: x["total_komisi"] for x in db.get_transaksi_list(tenant_id=t)}
    assert per_id[lama] == 40000 and per_id[baru] == 70000


def test_koreksi_transaksi_memotret_ulang_komisi_layanan_saat_koreksi(single_tenant):
    s = _buat_layanan(single_tenant, "Koreksi", 100000)
    tx = db.tambah_transaksi("2026-03-05", _barber(single_tenant), [{"service_id": s["id"], "jumlah": 1}])
    pengaturan_service.update_service_lengkap(s["id"], komisi_tipe="persen", komisi_nilai=50)
    assert db.get_transaksi(tx)["total_komisi"] == 40000
    db.koreksi_transaksi(tx, items=[{"service_id": s["id"], "jumlah": 1}])
    assert db.get_transaksi(tx)["total_komisi"] == 50000
    pengaturan_service.update_service_lengkap(s["id"], komisi_tipe="persen", komisi_nilai=10)
    assert db.get_transaksi(tx)["total_komisi"] == 50000            # snapshot baru terkunci


def test_baris_transaksi_lama_tanpa_snapshot_komisi_memakai_persentase_global_lama(single_tenant):
    t = single_tenant["tenant_id"]
    db.set_setting("persentase_komisi", "55", tenant_id=t)
    s = _buat_layanan(single_tenant, "Baris Lama", 100000)
    tx = db.tambah_transaksi("2026-03-06", _barber(single_tenant), [{"service_id": s["id"], "jumlah": 1}])
    with db.get_conn() as conn:   # simulasikan baris dari SEBELUM fitur ini
        conn.execute("UPDATE transaksi_detail SET komisi_tipe = NULL, komisi_nilai = NULL WHERE transaksi_id = ?", (tx,))
    assert db.get_transaksi(tx)["total_komisi"] == 55000
    assert db.get_transaksi_list(tenant_id=t)[0]["total_komisi"] == 55000


def test_transaksi_baru_menyimpan_snapshot_tipe_dan_nilai(single_tenant):
    s = _buat_layanan(single_tenant, "Cek Kolom", 90000, komisi_tipe="nominal", komisi_nilai=12000)
    tx = db.tambah_transaksi("2026-03-07", _barber(single_tenant), [{"service_id": s["id"], "jumlah": 1}])
    item = db.get_transaksi(tx)["items"][0]
    assert item["komisi_tipe"] == "nominal" and item["komisi_nilai"] == 12000


# ---------------------------------------------------------------- isolasi tenant & publik

def test_komisi_layanan_terpisah_antar_tenant(two_tenants):
    a, b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    sa = db.add_service("Potong A", 100000, tenant_id=a)
    sb = db.add_service("Potong B", 100000, tenant_id=b)
    pengaturan_service.update_service_lengkap(sb, komisi_tipe="nominal", komisi_nilai=33000)
    ba, bb = db.add_barber("BA", tenant_id=a), db.add_barber("BB", tenant_id=b)
    ta = db.tambah_transaksi("2026-03-08", ba, [{"service_id": sa, "jumlah": 1}])
    tb = db.tambah_transaksi("2026-03-08", bb, [{"service_id": sb, "jumlah": 1}])
    assert db.get_transaksi(ta)["total_komisi"] == 40000
    assert db.get_transaksi(tb)["total_komisi"] == 33000


def test_endpoint_publik_booking_tidak_membocorkan_komisi(single_tenant):
    from routers import booking as router_booking
    import inspect
    sumber = inspect.getsource(router_booking.public_services)
    assert "komisi" not in sumber   # hanya id/nama/harga/durasi yang diproyeksikan ke publik
