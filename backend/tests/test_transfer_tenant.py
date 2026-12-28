"""test_transfer_tenant.py — Uang yang harus ditransfer ke tenant (Super Admin):
uang masuk (booking + POS lewat Payment Gateway, PAID), potongan persen
dinamis per tenant, filter tanggal WIB, hak akses, dan audit."""

from datetime import datetime
from decimal import Decimal

import pytest

import snap_payment_db
import transfer_tenant_db
from database import get_conn


def _login_superadmin(client, username="sa-transfer", password="rahasia123"):
    import auth_db
    auth_db.tambah_user(username=username, password=password, role="superadmin", tenant_id=None)
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _trx(tenant_id, jenis, amount, status="PAID", created_at=None, entity=1):
    if jenis == "BOOKING":
        row = snap_payment_db.buat_transaksi(snap_payment_db.TRANSACTION_TYPE_BOOKING, tenant_id, amount,
                                              booking_id=entity, channel="qris")
    elif jenis == "POS":
        row = snap_payment_db.buat_transaksi(snap_payment_db.TRANSACTION_TYPE_POS, tenant_id, amount,
                                              pos_transaksi_id=entity, channel="qris")
    else:
        row = snap_payment_db.buat_transaksi(snap_payment_db.TRANSACTION_TYPE_SAAS_BILLING, tenant_id, amount,
                                              subscription_invoice_id=entity, channel="qris")
    if status != "CREATED":
        snap_payment_db.update_status(row["id"], status, sumber="test")
    if created_at:
        with get_conn() as conn:
            conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id = ?", (created_at, row["id"]))
    return row["id"]


def _item(data, tenant_id):
    """Gabungan semua baris (per hari) milik satu tenant; nol kalau tidak ada."""
    baris = [i for i in data["items"] if i["tenant_id"] == tenant_id]
    gabung = {k: sum(b[k] for b in baris) for k in
              ("jumlah_transaksi", "uang_masuk", "uang_masuk_booking", "uang_masuk_pos", "nominal_potongan", "harus_ditransfer")}
    gabung["potongan_persen"] = baris[0]["potongan_persen"] if baris else transfer_tenant_db.get_semua_potongan().get(tenant_id, 0)
    return gabung


def test_uang_masuk_hanya_booking_dan_pos_yang_paid(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 100000, entity=1)
    _trx(tid, "POS", 50000, entity=2)
    _trx(tid, "BOOKING", 70000, status="PENDING", entity=3)       # belum dibayar
    _trx(tid, "BOOKING", 80000, status="FAILED", entity=4)        # gagal
    _trx(tid, "SAAS", 999000, entity=5)                           # langganan ke Rivoir, bukan uang tenant
    it = _item(transfer_tenant_db.hitung_per_tenant(), tid)
    assert it["uang_masuk"] == 150000
    assert (it["uang_masuk_booking"], it["uang_masuk_pos"], it["jumlah_transaksi"]) == (100000, 50000, 2)
    assert it["potongan_persen"] == 0 and it["nominal_potongan"] == 0
    assert it["harus_ditransfer"] == 150000


def test_potongan_persen_per_tenant_berbeda(two_tenants):
    a, b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    _trx(a, "BOOKING", 100000, entity=1)
    _trx(b, "BOOKING", 100000, entity=2)
    transfer_tenant_db.set_potongan_persen(a, 5, "sa")
    transfer_tenant_db.set_potongan_persen(b, 2.5, "sa")
    data = transfer_tenant_db.hitung_per_tenant()
    assert (_item(data, a)["nominal_potongan"], _item(data, a)["harus_ditransfer"]) == (5000, 95000)
    assert (_item(data, b)["nominal_potongan"], _item(data, b)["harus_ditransfer"]) == (2500, 97500)
    assert data["total"]["uang_masuk"] == 200000
    assert data["total"]["nominal_potongan"] == 7500
    assert data["total"]["harus_ditransfer"] == 192500


def test_potongan_dibulatkan_ke_rupiah(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "POS", 10001)
    transfer_tenant_db.set_potongan_persen(tid, "12.5", "sa")     # 1250.125 -> 1250
    it = _item(transfer_tenant_db.hitung_per_tenant(), tid)
    assert it["nominal_potongan"] == 1250 and it["harus_ditransfer"] == 8751
    assert transfer_tenant_db.hitung_potongan(3, Decimal("50")) == 2   # 1.5 dibulatkan ke atas


@pytest.mark.parametrize("nilai", [-1, 100.01, "abc", float("nan"), float("inf")])
def test_potongan_tidak_valid_ditolak(single_tenant, nilai):
    with pytest.raises(ValueError):
        transfer_tenant_db.set_potongan_persen(single_tenant["tenant_id"], nilai, "sa")


def test_filter_tanggal_hari_wib(single_tenant):
    tid = single_tenant["tenant_id"]
    # created_at UTC naif: 2026-08-22T20:00 UTC = 23 Agu 03:00 WIB (hari WIB 23 Agu)
    _trx(tid, "BOOKING", 10000, created_at="2026-08-22T20:00:00", entity=1)
    # 2026-08-23T18:00 UTC = 24 Agu 01:00 WIB (hari WIB 24 Agu)
    _trx(tid, "BOOKING", 20000, created_at="2026-08-23T18:00:00", entity=2)
    d23 = _item(transfer_tenant_db.hitung_per_tenant("2026-08-23", "2026-08-23"), tid)
    d24 = _item(transfer_tenant_db.hitung_per_tenant("2026-08-24", "2026-08-24"), tid)
    semua = _item(transfer_tenant_db.hitung_per_tenant("2026-08-23", "2026-08-24"), tid)
    assert (d23["uang_masuk"], d24["uang_masuk"], semua["uang_masuk"]) == (10000, 20000, 30000)
    with pytest.raises(ValueError):
        transfer_tenant_db.hitung_per_tenant("2026-08-24", "2026-08-23")
    with pytest.raises(ValueError):
        transfer_tenant_db.hitung_per_tenant("23-08-2026")


def test_tenant_tanpa_transaksi_tetap_muncul_dengan_nol(single_tenant):
    it = _item(transfer_tenant_db.hitung_per_tenant(), single_tenant["tenant_id"])
    assert (it["uang_masuk"], it["harus_ditransfer"], it["jumlah_transaksi"]) == (0, 0, 0)


def test_endpoint_superadmin_daftar_dan_ubah_potongan_tercatat_audit(single_tenant):
    client, tid = single_tenant["client"], single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 200000)
    headers = _login_superadmin(client)
    r = client.put(f"/api/superadmin/transfer-tenant/{tid}/potongan", json={"persen": 10}, headers=headers)
    assert r.status_code == 200 and r.json()["potongan_persen"] == 10
    r = client.get("/api/superadmin/transfer-tenant", headers=headers)
    assert r.status_code == 200
    it = _item(r.json(), tid)
    assert (it["uang_masuk"], it["nominal_potongan"], it["harus_ditransfer"]) == (200000, 20000, 180000)
    import superadmin_audit_db
    assert any(l["aksi"] == "ubah_potongan_transfer_tenant" and l["tenant_id"] == tid
               for l in superadmin_audit_db.list_log())


def test_endpoint_validasi_dan_404(single_tenant):
    client, tid = single_tenant["client"], single_tenant["tenant_id"]
    headers = _login_superadmin(client)
    assert client.put(f"/api/superadmin/transfer-tenant/{tid}/potongan", json={"persen": 101}, headers=headers).status_code == 422
    assert client.put("/api/superadmin/transfer-tenant/99999/potongan", json={"persen": 5}, headers=headers).status_code == 404
    assert client.get("/api/superadmin/transfer-tenant?tanggal_mulai=salah", headers=headers).status_code == 422


def test_owner_tenant_tidak_boleh_mengakses(single_tenant):
    client, tid, headers = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    assert client.get("/api/superadmin/transfer-tenant", headers=headers).status_code in (401, 403)
    assert client.put(f"/api/superadmin/transfer-tenant/{tid}/potongan", json={"persen": 0}, headers=headers).status_code in (401, 403)
    assert client.get("/api/superadmin/transfer-tenant").status_code in (401, 403)


# ----------------------------- tandai sudah ditransfer -----------------------------

def test_tandai_ditransfer_menyimpan_snapshot_dan_mengosongkan_daftar(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 100000, entity=1)
    _trx(tid, "POS", 100000, entity=2)
    transfer_tenant_db.set_potongan_persen(tid, 5, "sa")
    log = transfer_tenant_db.tandai_ditransfer(tid, "sa", uang_masuk_diharapkan=200000, persen_diharapkan=5)
    assert (log["jumlah_transaksi"], log["uang_masuk"], log["uang_masuk_booking"], log["uang_masuk_pos"]) == (2, 200000, 100000, 100000)
    assert (log["potongan_persen"], log["nominal_potongan"], log["jumlah_transfer"]) == (5.0, 10000, 190000)
    assert log["ditandai_oleh"] == "sa"
    it = _item(transfer_tenant_db.hitung_per_tenant(), tid)
    assert (it["uang_masuk"], it["harus_ditransfer"]) == (0, 0)
    assert transfer_tenant_db.riwayat_transfer(tid)[0]["jumlah_transfer"] == 190000
    # tidak ada lagi yang bisa ditandai
    with pytest.raises(ValueError):
        transfer_tenant_db.tandai_ditransfer(tid, "sa")


def test_perubahan_persen_tidak_mengubah_transfer_yang_sudah_tersimpan(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 100000, entity=1)
    transfer_tenant_db.set_potongan_persen(tid, 10, "sa")
    log = transfer_tenant_db.tandai_ditransfer(tid, "sa")
    transfer_tenant_db.set_potongan_persen(tid, 50, "sa")           # persen diubah SESUDAH transfer
    tersimpan = transfer_tenant_db.get_transfer(log["id"])
    assert (tersimpan["potongan_persen"], tersimpan["nominal_potongan"], tersimpan["jumlah_transfer"]) == (10.0, 10000, 90000)
    assert transfer_tenant_db.riwayat_transfer(tid)[0]["jumlah_transfer"] == 90000
    # uang masuk BARU setelahnya memakai persen terkini
    _trx(tid, "BOOKING", 100000, entity=2)
    it = _item(transfer_tenant_db.hitung_per_tenant(), tid)
    assert (it["uang_masuk"], it["potongan_persen"], it["nominal_potongan"], it["harus_ditransfer"]) == (100000, 50.0, 50000, 50000)


def test_persen_di_daftar_belum_ditransfer_ikut_berubah(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 100000)
    transfer_tenant_db.set_potongan_persen(tid, 5, "sa")
    assert _item(transfer_tenant_db.hitung_per_tenant(), tid)["harus_ditransfer"] == 95000
    transfer_tenant_db.set_potongan_persen(tid, 20, "sa")
    assert _item(transfer_tenant_db.hitung_per_tenant(), tid)["harus_ditransfer"] == 80000


def test_tandai_hanya_dalam_filter_tanggal(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 10000, created_at="2026-08-22T20:00:00", entity=1)   # 23 Agu WIB
    _trx(tid, "BOOKING", 20000, created_at="2026-08-23T18:00:00", entity=2)   # 24 Agu WIB
    log = transfer_tenant_db.tandai_ditransfer(tid, "sa", tanggal_mulai="2026-08-23", tanggal_selesai="2026-08-23")
    assert log["uang_masuk"] == 10000
    assert (log["transaksi_pertama"], log["transaksi_terakhir"]) == ("2026-08-23", "2026-08-23")
    assert _item(transfer_tenant_db.hitung_per_tenant(), tid)["uang_masuk"] == 20000


def test_tandai_ditolak_kalau_angka_di_layar_sudah_berubah(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 100000, entity=1)
    transfer_tenant_db.set_potongan_persen(tid, 5, "sa")
    _trx(tid, "BOOKING", 50000, entity=2)                  # transaksi baru masuk setelah halaman dimuat
    with pytest.raises(transfer_tenant_db.DataBerubahError):
        transfer_tenant_db.tandai_ditransfer(tid, "sa", uang_masuk_diharapkan=100000, persen_diharapkan=5)
    with pytest.raises(transfer_tenant_db.DataBerubahError):
        transfer_tenant_db.tandai_ditransfer(tid, "sa", uang_masuk_diharapkan=150000, persen_diharapkan=7)
    assert _item(transfer_tenant_db.hitung_per_tenant(), tid)["uang_masuk"] == 150000     # belum ada yang tertandai


def test_satu_transaksi_tidak_bisa_masuk_dua_transfer(single_tenant):
    tid = single_tenant["tenant_id"]
    trx = _trx(tid, "BOOKING", 100000)
    transfer_tenant_db.tandai_ditransfer(tid, "sa")
    with get_conn() as conn:
        import db_compat
        with pytest.raises(db_compat.IntegrityError):
            conn.execute("INSERT INTO tenant_transfer_items (transfer_id, snap_transaction_id) VALUES (999, ?)", (trx,))


def test_endpoint_tandai_ditransfer_riwayat_dan_potongan_map(single_tenant):
    client, tid = single_tenant["client"], single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 200000)
    headers = _login_superadmin(client)
    assert client.put(f"/api/superadmin/transfer-tenant/{tid}/potongan", json={"persen": 10}, headers=headers).status_code == 200
    assert client.get("/api/superadmin/transfer-tenant/potongan", headers=headers).json()[str(tid)] == 10.0
    # angka layar basi -> 409
    r = client.post(f"/api/superadmin/transfer-tenant/{tid}/tandai-ditransfer",
                    json={"uang_masuk_diharapkan": 1, "potongan_persen_diharapkan": 10}, headers=headers)
    assert r.status_code == 409
    r = client.post(f"/api/superadmin/transfer-tenant/{tid}/tandai-ditransfer",
                    json={"uang_masuk_diharapkan": 200000, "potongan_persen_diharapkan": 10}, headers=headers)
    assert r.status_code == 200 and r.json()["jumlah_transfer"] == 180000
    riwayat = client.get("/api/superadmin/transfer-tenant/riwayat", headers=headers).json()
    assert riwayat[0]["tenant_id"] == tid and riwayat[0]["jumlah_transfer"] == 180000
    # kosong -> 422, toko tidak ada -> 404
    assert client.post(f"/api/superadmin/transfer-tenant/{tid}/tandai-ditransfer", json={}, headers=headers).status_code == 422
    assert client.post("/api/superadmin/transfer-tenant/99999/tandai-ditransfer", json={}, headers=headers).status_code == 404
    import superadmin_audit_db
    assert any(l["aksi"] == "tandai_transfer_tenant" and l["tenant_id"] == tid for l in superadmin_audit_db.list_log())


def test_owner_tenant_tidak_boleh_tandai_atau_lihat_riwayat(single_tenant):
    client, tid, headers = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    assert client.post(f"/api/superadmin/transfer-tenant/{tid}/tandai-ditransfer", json={}, headers=headers).status_code in (401, 403)
    assert client.get("/api/superadmin/transfer-tenant/riwayat", headers=headers).status_code in (401, 403)
    assert client.get("/api/superadmin/transfer-tenant/potongan", headers=headers).status_code in (401, 403)


def test_daftar_dipecah_per_hari_transaksi_wib(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 10000, created_at="2026-08-22T20:00:00", entity=1)   # 23 Agu WIB
    _trx(tid, "POS", 5000, created_at="2026-08-22T21:00:00", entity=2)        # 23 Agu WIB
    _trx(tid, "BOOKING", 20000, created_at="2026-08-23T18:00:00", entity=3)   # 24 Agu WIB
    baris = [i for i in transfer_tenant_db.hitung_per_tenant()["items"] if i["tenant_id"] == tid]
    assert [(b["tanggal"], b["uang_masuk"], b["jumlah_transaksi"]) for b in baris] == [
        ("2026-08-24", 20000, 1), ("2026-08-23", 15000, 2)]          # terbaru di atas


def test_tandai_satu_hari_tidak_menyentuh_hari_lain_dan_mencatat_tanggal(single_tenant):
    tid = single_tenant["tenant_id"]
    _trx(tid, "BOOKING", 10000, created_at="2026-08-22T20:00:00", entity=1)   # 23 Agu WIB
    _trx(tid, "BOOKING", 20000, created_at="2026-08-23T18:00:00", entity=2)   # 24 Agu WIB
    log = transfer_tenant_db.tandai_ditransfer(tid, "sa", tanggal_mulai="2026-08-24", tanggal_selesai="2026-08-24",
                                                uang_masuk_diharapkan=20000)
    assert (log["transaksi_pertama"], log["transaksi_terakhir"], log["uang_masuk"]) == ("2026-08-24", "2026-08-24", 20000)
    assert log["ditandai_at"][:10] == datetime.now(transfer_tenant_db.faspay_settlement_db.WIB).date().isoformat()
    sisa = [i for i in transfer_tenant_db.hitung_per_tenant()["items"] if i["tenant_id"] == tid]
    assert [(b["tanggal"], b["uang_masuk"]) for b in sisa] == [("2026-08-23", 10000)]


def test_toko_tanpa_uang_masuk_tidak_muncul_di_daftar(single_tenant):
    assert [i for i in transfer_tenant_db.hitung_per_tenant()["items"] if i["tenant_id"] == single_tenant["tenant_id"]] == []
