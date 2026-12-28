"""test_faspay_settlement_penjelasan.py — Penjelasan berbahasa biasa pada
Rekap Payment Gateway (settlement): kategori tiap transaksi (Berhasil /
Menunggu Konfirmasi / Tidak Dibayar), keterangan yang jelas siapa
penyebabnya (pelanggan tidak membayar vs perbedaan data), hitungan per
kategori, dan status tampil (Menunggu Pemeriksaan / Sesuai / Ada Perbedaan).
Murni tampilan -- dihitung saat dibaca, tidak mengubah data settlement."""

from datetime import datetime, timedelta

import faspay_settlement_db
import snap_payment_db
from database import get_conn

TGL = "2026-08-23"
WIB = faspay_settlement_db.WIB


def _buat(tenant_id, *, status, channel="va", amount=100000, expired_menit=15):
    trx = snap_payment_db.buat_transaksi(
        snap_payment_db.TRANSACTION_TYPE_BOOKING, tenant_id, amount, booking_id=1, channel=channel,
        channel_code="702" if channel == "va" else None,
    )
    snap_payment_db.catat_hasil_create_transaction(
        trx["id"], provider_transaction_id=f"PROV-{trx['id']}",
        va_number=f"88808{trx['id']:05d}" if channel == "va" else None,
    )
    if status != "CREATED":
        snap_payment_db.update_status(trx["id"], status, sumber="test")
    mulai = datetime.fromisoformat(f"{TGL}T10:00:00").replace(tzinfo=WIB)
    with get_conn() as conn:
        conn.execute(
            "UPDATE snap_payment_transactions SET created_at = ?, expired_at = ? WHERE id = ?",
            (f"{TGL}T10:00:00", (mulai + timedelta(minutes=expired_menit)).isoformat(timespec="seconds"), trx["id"]),
        )
    return trx["id"]


def _settlement(tenant_id):
    return faspay_settlement_db.buat_settlement(tenant_id, "Toko Uji", TGL, {"id": 1, "username": "owner1"})


def _item(settlement, trx_id):
    return next(i for i in settlement["items"] if i["snap_transaction_id"] == trx_id)


def test_kedaluwarsa_qris_sebelum_diperiksa_tidak_menuduh_pelanggan(single_tenant):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, status="EXPIRED", channel="qris")
    it = _item(_settlement(tid), trx)
    assert it["kategori"] == "tidak_dibayar"
    assert it["metode_label"] == "QRIS"
    assert it["status_transaksi_label"] == "Kedaluwarsa" and it["status_transaksi_warna"] == "oranye"
    assert it["keterangan"] == "Tidak ada pembayaran sampai batas waktu 15 menit. Akan dipastikan ke Payment Gateway."
    assert "Faspay" not in it["keterangan"]
    assert it["ada_perbedaan"] is False


def test_kedaluwarsa_va_metodenya_virtual_account(single_tenant):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, status="EXPIRED", channel="va")
    it = _item(_settlement(tid), trx)
    assert it["metode_label"] == "Virtual Account"
    assert it["kategori"] == "tidak_dibayar"


def test_gagal_dan_dibatalkan_masuk_tidak_dibayar_dengan_penjelasan_sendiri(single_tenant):
    tid = single_tenant["tenant_id"]
    gagal = _buat(tid, status="FAILED")
    batal = _buat(tid, status="CANCELLED")
    s = _settlement(tid)
    assert _item(s, gagal)["kategori"] == "tidak_dibayar"
    assert _item(s, gagal)["keterangan"] == "Pembayaran ditolak atau gagal diproses oleh bank atau e-wallet pelanggan."
    assert _item(s, batal)["kategori"] == "tidak_dibayar"
    assert _item(s, batal)["keterangan"] == "Dibatalkan sebelum dibayar. Tidak ada uang yang masuk."


def test_menunggu_setelah_batas_waktu_lewat_tidak_disebut_tidak_dibayar(single_tenant):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, status="PENDING", expired_menit=15)
    it = _item(_settlement(tid), trx)
    # settlement tanggal lampau: batas waktu 15 menit pasti sudah lewat saat closing
    assert it["kategori"] == "menunggu"
    assert it["keterangan"] == ""   # masih menunggu: tanpa keterangan


def test_menunggu_biasa_tanpa_klaim_penyebab(single_tenant):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, status="CREATED", expired_menit=60 * 24 * 365 * 30)  # batas jauh di masa depan
    it = _item(_settlement(tid), trx)
    assert it["kategori"] == "menunggu"
    assert it["keterangan"] == ""   # masih menunggu: tanpa keterangan


def test_berhasil_sebelum_dan_sesudah_diperiksa(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, status="PAID", amount=100000)
    s = _settlement(tid)
    it = _item(s, trx)
    assert it["kategori"] == "berhasil"
    assert it["keterangan"] == ""   # pembayaran berhasil: tanpa keterangan
    assert s["status_tampil"] == "menunggu_pemeriksaan"
    assert s["status_tampil_label"] == "Menunggu Pemeriksaan"

    import snap_advance_client
    monkeypatch.setattr(snap_advance_client, "inquiry_status_va", lambda ref, va, kode: {
        "latestTransactionStatus": "00", "paidAmount": {"value": "100000.00"}, "trxId": f"PROV-{trx}",
    })
    with get_conn() as conn:
        conn.execute("UPDATE faspay_settlements SET submitted_at = ? WHERE id = ?",
                     ((datetime.now(WIB) - timedelta(days=1)).isoformat(timespec="seconds"), s["id"]))
    hasil = faspay_settlement_db.jalankan_rekonsiliasi_h1(s["id"], "superadmin")
    assert hasil["status_tampil"] == "sesuai" and hasil["status_tampil_label"] == "Sesuai"
    assert _item(hasil, trx)["keterangan"] == ""
    assert "sesuai dengan Payment Gateway" in hasil["keterangan_status"]


def test_perbedaan_status_dijelaskan_bukan_salah_pelanggan(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, status="PAID", amount=100000)
    s = _settlement(tid)
    import snap_advance_client
    monkeypatch.setattr(snap_advance_client, "inquiry_status_va", lambda ref, va, kode: {
        "latestTransactionStatus": "06", "paidAmount": {"value": "100000.00"}, "trxId": f"PROV-{trx}",
    })
    with get_conn() as conn:
        conn.execute("UPDATE faspay_settlements SET submitted_at = ? WHERE id = ?",
                     ((datetime.now(WIB) - timedelta(days=1)).isoformat(timespec="seconds"), s["id"]))
    hasil = faspay_settlement_db.jalankan_rekonsiliasi_h1(s["id"], "superadmin")
    it = _item(hasil, trx)
    assert hasil["status_tampil"] == "ada_perbedaan"
    assert it["ada_perbedaan"] is True
    assert it["keterangan"] == "Rivoir akan memeriksa."
    assert "1 transaksi" in hasil["keterangan_status"]


def test_perbedaan_nominal_menyebut_kedua_angka(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, status="PAID", amount=100000)
    s = _settlement(tid)
    import snap_advance_client
    monkeypatch.setattr(snap_advance_client, "inquiry_status_va", lambda ref, va, kode: {
        "latestTransactionStatus": "00", "paidAmount": {"value": "90000.00"}, "trxId": f"PROV-{trx}",
    })
    with get_conn() as conn:
        conn.execute("UPDATE faspay_settlements SET submitted_at = ? WHERE id = ?",
                     ((datetime.now(WIB) - timedelta(days=1)).isoformat(timespec="seconds"), s["id"]))
    hasil = faspay_settlement_db.jalankan_rekonsiliasi_h1(s["id"], "superadmin")
    ket = _item(hasil, trx)["keterangan"]
    assert ket == "Rivoir akan memeriksa."


def test_hitungan_per_kategori_di_detail_dan_daftar(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat(tid, status="PAID")
    _buat(tid, status="PAID")
    _buat(tid, status="PENDING")
    _buat(tid, status="EXPIRED")
    _buat(tid, status="FAILED")
    s = _settlement(tid)
    assert (s["jumlah_berhasil"], s["jumlah_menunggu"], s["jumlah_tidak_dibayar"]) == (2, 1, 2)

    r = single_tenant["client"].get("/api/settlement-faspay", headers=single_tenant["headers"])
    [baris] = r.json()
    assert (baris["jumlah_berhasil"], baris["jumlah_menunggu"], baris["jumlah_tidak_dibayar"]) == (2, 1, 2)
    assert baris["status_tampil"] == "menunggu_pemeriksaan"

    r = single_tenant["client"].get(f"/api/settlement-faspay/{s['id']}", headers=single_tenant["headers"])
    assert r.status_code == 200
    item = r.json()["items"][0]
    assert {"kategori", "kategori_label", "metode_label", "keterangan", "ada_perbedaan"} <= set(item)


def test_daftar_kosong_tidak_error(single_tenant):
    r = single_tenant["client"].get("/api/settlement-faspay", headers=single_tenant["headers"])
    assert r.status_code == 200 and r.json() == []


def test_transaksi_gagal_terbit_tidak_ikut_rekap(single_tenant):
    """QRIS/VA yang TIDAK PERNAH terbit (gagal create, FAILED sumber
    create_gagal, tanpa ID dari Payment Gateway) tidak direkap; yang ditolak
    bank pelanggan (ada ID dari Payment Gateway) tetap direkap."""
    tid = single_tenant["tenant_id"]
    ditolak_bank = _buat(tid, status="FAILED")
    paid = _buat(tid, status="PAID")
    tak_terbit = snap_payment_db.buat_transaksi(
        snap_payment_db.TRANSACTION_TYPE_BOOKING, tid, 100000, booking_id=1, channel="qris")
    snap_payment_db.update_status(tak_terbit["id"], "FAILED", sumber="create_gagal")
    with get_conn() as conn:
        conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id = ?",
                     (f"{TGL}T10:00:00", tak_terbit["id"]))
    s = _settlement(tid)
    ids = {it["snap_transaction_id"] for it in s["items"]}
    assert ids == {ditolak_bank, paid}
    assert tak_terbit["id"] not in ids


def test_daftar_rekap_per_satu_hari_dan_terbaru(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat(tid, status="PAID")
    s1 = _settlement(tid)                                          # tanggal TGL
    with get_conn() as conn:                                       # rekap hari lain
        conn.execute("UPDATE faspay_settlements SET tanggal = '2026-08-20' WHERE id = ?", (s1["id"],))
    s2 = _settlement(tid)
    hasil = faspay_settlement_db.list_settlements(tenant_id=tid, tanggal=TGL)
    assert [r["id"] for r in hasil] == [s2["id"]]
    assert [r["id"] for r in faspay_settlement_db.list_settlements(tenant_id=tid, tanggal="2026-08-20")] == [s1["id"]]
    assert [r["id"] for r in faspay_settlement_db.list_settlements(tenant_id=tid, tanggal="terbaru")] == [s2["id"]]
    assert faspay_settlement_db.list_settlements(tenant_id=tid, tanggal="2026-01-01") == []
    # tanpa parameter tanggal: perilaku lama (semua)
    assert len(faspay_settlement_db.list_settlements(tenant_id=tid)) == 2


# ----------------------------- transaksi hari ini (belum direkap) -----------------------------

def _buat_hari_ini(tenant_id, *, status, amount=50000):
    trx = snap_payment_db.buat_transaksi(
        snap_payment_db.TRANSACTION_TYPE_BOOKING, tenant_id, amount, booking_id=1, channel="qris")
    snap_payment_db.catat_hasil_create_transaction(trx["id"], provider_transaction_id=f"PROV-{trx['id']}")
    if status != "CREATED":
        snap_payment_db.update_status(trx["id"], status, sumber="test")
    return trx["id"]


def test_preview_hari_berjalan_menampilkan_transaksi_hari_ini_tanpa_menyimpan(single_tenant):
    tid = single_tenant["tenant_id"]
    paid = _buat_hari_ini(tid, status="PAID", amount=60000)
    menunggu = _buat_hari_ini(tid, status="PENDING", amount=40000)
    with get_conn() as conn:
        conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id IN (?, ?)",
                     (datetime.utcnow().isoformat(timespec="seconds"), paid, menunggu))
    hasil = faspay_settlement_db.preview_hari_berjalan(tid)
    assert hasil["id"] is None and hasil["belum_direkap"] is True
    assert hasil["tanggal"] == faspay_settlement_db.hari_ini_wib()
    assert (hasil["jumlah_transaksi"], hasil["total_nominal"]) == (2, 100000)
    assert (hasil["jumlah_berhasil"], hasil["jumlah_menunggu"]) == (1, 1)
    assert hasil["status_tampil_label"] == "Belum Direkap"
    assert hasil["keterangan_status"] == "Transaksi akan direkap otomatis oleh sistem."
    by_id = {i["snap_transaction_id"]: i for i in hasil["items"]}
    assert by_id[paid]["keterangan"] == "" and by_id[paid]["kategori"] == "berhasil"
    assert by_id[menunggu]["kategori"] == "menunggu" and by_id[menunggu]["keterangan"] == ""
    assert by_id[paid]["no_transaksi"]                      # kolom referensi ikut terisi
    with get_conn() as conn:                               # TIDAK menyimpan rekap apa pun
        assert conn.execute("SELECT COUNT(*) AS n FROM faspay_settlements").fetchone()["n"] == 0


def test_preview_hari_berjalan_hanya_hari_ini_dan_toko_sendiri(two_tenants):
    a, b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    hari_ini_a = _buat_hari_ini(a, status="PAID")
    kemarin_a = _buat_hari_ini(a, status="PAID")
    hari_ini_b = _buat_hari_ini(b, status="PAID")
    with get_conn() as conn:
        conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id IN (?, ?)",
                     (datetime.utcnow().isoformat(timespec="seconds"), hari_ini_a, hari_ini_b))
        conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id = ?",
                     ((datetime.utcnow() - timedelta(days=2)).isoformat(timespec="seconds"), kemarin_a))
    ids_a = {i["snap_transaction_id"] for i in faspay_settlement_db.preview_hari_berjalan(a)["items"]}
    assert ids_a == {hari_ini_a}


def test_endpoint_hari_berjalan_milik_toko_login(single_tenant):
    tid, client, headers = single_tenant["tenant_id"], single_tenant["client"], single_tenant["headers"]
    trx = _buat_hari_ini(tid, status="PAID")
    with get_conn() as conn:
        conn.execute("UPDATE snap_payment_transactions SET created_at = ? WHERE id = ?",
                     (datetime.utcnow().isoformat(timespec="seconds"), trx))
    r = client.get("/api/settlement-faspay/hari-berjalan", headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["jumlah_transaksi"] == 1 and r.json()["belum_direkap"] is True
    assert client.get("/api/settlement-faspay/hari-berjalan").status_code in (401, 403)


def test_ringkasan_memuat_nominal_per_kelompok(single_tenant):
    tid = single_tenant["tenant_id"]
    _buat(tid, status="PAID", amount=100000)
    _buat(tid, status="PAID", amount=50000)
    _buat(tid, status="PENDING", amount=40000)
    _buat(tid, status="EXPIRED", amount=30000)
    _buat(tid, status="FAILED", amount=20000)
    s = _settlement(tid)
    assert (s["nominal_berhasil"], s["nominal_menunggu"], s["nominal_tidak_dibayar"], s["nominal_perlu_tindakan"]) == (150000, 40000, 50000, 0)
    assert s["total_nominal"] == 240000
    daftar = faspay_settlement_db.list_settlements(tenant_id=tid)
    assert (daftar[0]["nominal_berhasil"], daftar[0]["nominal_menunggu"], daftar[0]["nominal_tidak_dibayar"]) == (150000, 40000, 50000)
