"""test_faspay_settlement_pemeriksaan.py — Pemeriksaan ke Payment Gateway
(rekonsiliasi) yang diperbaiki + otomatis tiap malam.

Cakupan: status VA dibaca dari `paymentFlagStatus` (field Inquiry VA yang
asli, bukan `latestTransactionStatus`); kode QR/VA yang masa berlakunya di
Payment Gateway sudah habis dan tidak dibayar = "dipastikan tidak dibayar";
"dibayar terlambat" (Rivoir sudah menutup tapi Payment Gateway mencatat
dibayar) dan "belum tercatat" masuk kategori Perlu Tindakan; "belum final"
tidak dihitung sebagai masalah dan diperiksa ulang; pemeriksaan otomatis
(idempoten, jendela hari, tidak berjalan ganda) dan pemicunya di endpoint cron."""

from datetime import datetime, timedelta

import faspay_settlement_db
import snap_advance_client
import snap_payment_db
from database import get_conn
from routers import cron_settlement_faspay

WIB = faspay_settlement_db.WIB


def _tgl(selisih_hari: int) -> str:
    return (datetime.now(WIB).date() - timedelta(days=selisih_hari)).isoformat()


def _buat(tenant_id, tanggal, *, status, channel="va", amount=100000, expired="auto"):
    trx = snap_payment_db.buat_transaksi(
        snap_payment_db.TRANSACTION_TYPE_BOOKING, tenant_id, amount, booking_id=1, channel=channel,
        channel_code="702" if channel == "va" else "QRIS-X",
    )
    snap_payment_db.catat_hasil_create_transaction(
        trx["id"], provider_transaction_id=f"PROV-{trx['id']}",
        va_number=f"88808{trx['id']:05d}" if channel == "va" else None,
    )
    if status != "CREATED":
        snap_payment_db.update_status(trx["id"], status, sumber="test")
    if expired == "auto":
        expired = f"{tanggal}T10:15:00+07:00"  # batas 15 menit: sudah lewat untuk tanggal lampau
    with get_conn() as conn:
        conn.execute("UPDATE snap_payment_transactions SET created_at = ?, expired_at = ? WHERE id = ?",
                     (f"{tanggal}T10:00:00", expired, trx["id"]))
    return trx["id"]


def _rekap(tenant_id, tanggal):
    s = faspay_settlement_db.buat_settlement(tenant_id, "Toko Uji", tanggal, {"id": 1, "username": "owner1"})
    # supaya syarat "hari setelah rekap dibuat" terpenuhi
    with get_conn() as conn:
        conn.execute("UPDATE faspay_settlements SET submitted_at = ? WHERE id = ?",
                     (f"{tanggal}T23:59:59+07:00", s["id"]))
    return s["id"]


def _periksa(settlement_id):
    return faspay_settlement_db.jalankan_rekonsiliasi_h1(settlement_id, "Sistem (otomatis)")


def _item(settlement, trx_id):
    return next(i for i in settlement["items"] if i["snap_transaction_id"] == trx_id)


def _mock_va(monkeypatch, *, flag=None, latest=None, paid="100000.00"):
    def _fake(ref, va, kode):
        data = {"paidAmount": {"value": paid}}
        if flag is not None:
            data["paymentFlagStatus"] = flag
        if latest is not None:
            data["latestTransactionStatus"] = latest
        data["trxId"] = f"PROV-{int(va[-5:])}"
        return data
    monkeypatch.setattr(snap_advance_client, "inquiry_status_va", _fake)


def test_va_status_dibaca_dari_payment_flag_status_yang_asli(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    ok = _buat(tid, _tgl(2), status="PAID")
    rekap = _rekap(tid, _tgl(2))
    _mock_va(monkeypatch, flag="00")
    assert _item(_periksa(rekap), ok)["h1_match_status"] == "final_match"

    # Rivoir mencatat DIBAYAR, tapi Payment Gateway bilang belum ("01"): masalah nyata.
    # (Sebelum perbaikan, field yang salah dibaca sehingga ini lolos sebagai cocok.)
    _mock_va(monkeypatch, flag="01")
    hasil = _periksa(rekap)
    assert _item(hasil, ok)["h1_match_status"] == "status_mismatch"
    assert hasil["status_tampil"] == "ada_perbedaan"


def test_kode_sudah_habis_masa_berlaku_dan_tidak_dibayar_dipastikan_tidak_dibayar(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="PENDING")
    rekap = _rekap(tid, _tgl(2))
    _mock_va(monkeypatch, flag="01")
    hasil = _periksa(rekap)
    it = _item(hasil, trx)
    assert it["h1_match_status"] == "dipastikan_tidak_dibayar"
    assert it["kategori"] == "tidak_dibayar"
    assert it["status_transaksi_label"] == "Tidak Dibayar"
    assert it["keterangan"] == "Pelanggan tidak membayar sampai batas waktu habis (sudah dipastikan Payment Gateway)."
    assert (hasil["jumlah_menunggu"], hasil["jumlah_tidak_dibayar"]) == (0, 1)
    assert hasil["jumlah_final_mismatch"] == 0
    assert hasil["status_tampil"] == "sesuai"


def test_expired_di_rivoir_dan_tidak_dibayar_di_gateway_cocok(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="EXPIRED")
    rekap = _rekap(tid, _tgl(2))
    _mock_va(monkeypatch, flag="01")
    it = _item(_periksa(rekap), trx)
    assert it["h1_match_status"] == "final_match"
    assert it["keterangan"] == "Pelanggan tidak membayar sampai batas waktu 15 menit, jadi transaksi otomatis dibatalkan."


def test_dibayar_terlambat_masuk_perlu_tindakan(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="EXPIRED")
    rekap = _rekap(tid, _tgl(2))
    _mock_va(monkeypatch, flag="00")
    hasil = _periksa(rekap)
    it = _item(hasil, trx)
    assert it["h1_match_status"] == "dibayar_terlambat"
    assert it["kategori"] == "perlu_tindakan"
    assert (it["status_transaksi_label"], it["status_transaksi_warna"]) == ("Dibayar Terlambat", "merah")
    assert "Dibayar setelah booking dibatalkan atau melewati batas waktu 15 menit: uang sudah masuk" in it["keterangan"]
    assert "booking tidak aktif" in it["keterangan"]
    assert hasil["jumlah_perlu_tindakan"] == 1 and hasil["jumlah_tidak_dibayar"] == 0
    assert hasil["status_tampil"] == "perlu_tindakan" and hasil["status_tampil_label"] == "Perlu Tindakan"
    assert hasil["jumlah_final_mismatch"] == 1 and hasil["status_rekonsiliasi"] == "FINAL_MISMATCH"
    assert "Perlu Tindakan" in hasil["keterangan_status"]


def test_belum_tercatat_saat_rivoir_masih_menunggu(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="PENDING")
    rekap = _rekap(tid, _tgl(2))
    _mock_va(monkeypatch, flag="00")
    it = _item(_periksa(rekap), trx)
    assert it["h1_match_status"] == "belum_tercatat"
    assert it["kategori"] == "perlu_tindakan"
    assert it["status_transaksi_label"] == "Belum Tercatat"
    assert it["keterangan"] == "Rivoir akan memeriksa."


def test_belum_final_bukan_masalah_dan_menahan_status_menunggu(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    # masa berlaku di Payment Gateway masih lama (kode masih bisa dibayar)
    trx = _buat(tid, _tgl(2), status="PENDING", expired="2099-12-31T23:59:59+07:00")
    rekap = _rekap(tid, _tgl(2))
    _mock_va(monkeypatch, flag="01")
    hasil = _periksa(rekap)
    it = _item(hasil, trx)
    assert it["h1_match_status"] == "belum_final"
    assert it["kategori"] == "menunggu"
    assert it["keterangan"] == ""   # masih menunggu: tanpa keterangan
    assert hasil["jumlah_final_mismatch"] == 0
    assert hasil["jumlah_belum_final"] == 1
    assert hasil["status_tampil"] == "menunggu_pemeriksaan"


def test_qris_tanpa_expired_at_memakai_akhir_hari_pembuatan(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="PENDING", channel="qris", expired=None)
    rekap = _rekap(tid, _tgl(2))
    monkeypatch.setattr(snap_advance_client, "query_payment_qris", lambda ref, prov, kode: {
        "latestTransactionStatus": "03", "amount": {"value": "100000.00"}, "originalReferenceNo": f"PROV-{trx}",
    })
    it = _item(_periksa(rekap), trx)
    assert it["h1_match_status"] == "dipastikan_tidak_dibayar"
    assert it["kategori"] == "tidak_dibayar"


def test_ringkasan_daftar_ikut_kategori_baru(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    _buat(tid, _tgl(2), status="EXPIRED")
    rekap = _rekap(tid, _tgl(2))
    _mock_va(monkeypatch, flag="00")
    _periksa(rekap)
    r = single_tenant["client"].get("/api/settlement-faspay", headers=single_tenant["headers"])
    [baris] = r.json()
    assert baris["jumlah_perlu_tindakan"] == 1
    assert baris["status_tampil"] == "perlu_tindakan"
    assert baris["jumlah_tidak_dibayar"] == 0


# ----------------------------- pemeriksaan otomatis -----------------------------

def test_pemeriksaan_otomatis_memeriksa_rekap_yang_belum_pernah_diperiksa(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="PAID")
    rekap = _rekap(tid, _tgl(2))
    _mock_va(monkeypatch, flag="00")
    ringkasan = faspay_settlement_db.jalankan_pemeriksaan_otomatis()
    assert ringkasan["diperiksa"] == 1 and ringkasan["gagal"] == 0
    s = faspay_settlement_db.get_settlement(rekap)
    assert s["h1_dijalankan_at"] and s["h1_dijalankan_oleh"] == "Sistem (otomatis)"
    assert _item(s, trx)["h1_match_status"] == "final_match"
    # sudah tuntas -> dijalankan lagi tidak memeriksa ulang
    assert faspay_settlement_db.jalankan_pemeriksaan_otomatis()["diperiksa"] == 0


def test_pemeriksaan_otomatis_mengulang_yang_belum_final_sampai_tuntas(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="PENDING", expired="2099-12-31T23:59:59+07:00")
    rekap = _rekap(tid, _tgl(2))
    _mock_va(monkeypatch, flag="01")
    _periksa(rekap)
    assert _item(faspay_settlement_db.get_settlement(rekap), trx)["h1_match_status"] == "belum_final"

    # malam ini: kode masih berlaku di Payment Gateway -> diperiksa ulang, tetap belum final
    assert faspay_settlement_db.jalankan_pemeriksaan_otomatis()["diperiksa"] == 1
    assert _item(faspay_settlement_db.get_settlement(rekap), trx)["h1_match_status"] == "belum_final"

    # malam berikutnya: masa berlaku sudah habis dan tidak dibayar -> tuntas
    with get_conn() as conn:
        conn.execute("UPDATE snap_payment_transactions SET expired_at = ? WHERE id = ?",
                     (f"{_tgl(2)}T23:59:59+07:00", trx))
    assert faspay_settlement_db.jalankan_pemeriksaan_otomatis()["diperiksa"] == 1
    s = faspay_settlement_db.get_settlement(rekap)
    assert _item(s, trx)["h1_match_status"] == "dipastikan_tidak_dibayar"
    assert s["status_tampil"] == "sesuai"
    assert faspay_settlement_db.jalankan_pemeriksaan_otomatis()["diperiksa"] == 0


def test_pemeriksaan_otomatis_hanya_jendela_hari_terakhir(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    _buat(tid, _tgl(20), status="PAID")
    lama = _rekap(tid, _tgl(20))
    _mock_va(monkeypatch, flag="00")
    ringkasan = faspay_settlement_db.jalankan_pemeriksaan_otomatis()
    assert ringkasan["diperiksa"] == 0
    assert faspay_settlement_db.get_settlement(lama)["h1_dijalankan_at"] is None


def test_pemeriksaan_otomatis_belum_waktunya_dilewati(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    _buat(tid, _tgl(1), status="PAID")
    s = faspay_settlement_db.buat_settlement(tid, "Toko Uji", _tgl(1), {"id": 1, "username": "owner1"})
    _mock_va(monkeypatch, flag="00")  # submitted_at = sekarang -> belum lewat hari
    ringkasan = faspay_settlement_db.jalankan_pemeriksaan_otomatis()
    assert ringkasan["belum_waktunya"] == 1 and ringkasan["diperiksa"] == 0
    assert faspay_settlement_db.get_settlement(s["id"])["h1_dijalankan_at"] is None


def test_pemeriksaan_otomatis_tidak_berjalan_ganda():
    assert faspay_settlement_db._lock_pemeriksaan.acquire(blocking=False)
    try:
        hasil = faspay_settlement_db.jalankan_pemeriksaan_otomatis()
    finally:
        faspay_settlement_db._lock_pemeriksaan.release()
    assert "dilewati" in hasil


def test_satu_rekap_gagal_tidak_menghentikan_yang_lain(single_tenant, monkeypatch):
    tid = single_tenant["tenant_id"]
    _buat(tid, _tgl(2), status="PAID")
    _buat(tid, _tgl(3), status="PAID")
    r_a = _rekap(tid, _tgl(2))
    r_b = _rekap(tid, _tgl(3))
    asli = faspay_settlement_db.jalankan_rekonsiliasi_h1

    def _rusak(settlement_id, oleh):
        if settlement_id == r_b:
            raise RuntimeError("sengaja gagal")
        return asli(settlement_id, oleh)

    monkeypatch.setattr(faspay_settlement_db, "jalankan_rekonsiliasi_h1", _rusak)
    _mock_va(monkeypatch, flag="00")
    hasil = faspay_settlement_db.jalankan_pemeriksaan_otomatis()
    assert hasil["gagal"] == 1 and hasil["diperiksa"] == 1
    assert faspay_settlement_db.get_settlement(r_a)["h1_dijalankan_at"] is not None


# ----------------------------- pemicu di endpoint cron -----------------------------

def test_endpoint_cron_memulai_pemeriksaan_di_latar_belakang(single_tenant, monkeypatch):
    monkeypatch.setattr(cron_settlement_faspay, "_SECRET", "rahasia-uji")
    dipanggil = []
    monkeypatch.setattr(faspay_settlement_db, "mulai_pemeriksaan_otomatis_di_belakang",
                        lambda: dipanggil.append(True))
    r = single_tenant["client"].post("/api/cron/settlement-faspay-harian", headers={"X-Cron-Secret": "rahasia-uji"})
    assert r.status_code == 200
    assert r.json()["pemeriksaan"] == "dimulai di latar belakang"
    assert dipanggil == [True]


# ----------------------------- keterangan singkat & gagal cek -----------------------------

def test_pembayaran_berhasil_yang_tidak_bisa_dicek_tanpa_keterangan_dan_bukan_perbedaan(single_tenant):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="PAID")
    rekap = _rekap(tid, _tgl(2))
    with get_conn() as conn:  # tidak ada nomor VA -> tidak bisa dicek
        conn.execute("UPDATE snap_payment_transactions SET va_number = NULL WHERE id = ?", (trx,))
    hasil = _periksa(rekap)
    it = _item(hasil, trx)
    assert it["h1_match_status"] == "tidak_bisa_dicek"
    assert it["kategori"] == "berhasil"
    assert it["keterangan"] == ""                       # berhasil -> tanpa keterangan
    assert hasil["status_tampil"] == "sesuai"           # bukan "Ada Perbedaan"
    assert "1 transaksi belum bisa dicek otomatis" in hasil["keterangan_status"]


def test_tidak_bisa_dicek_untuk_yang_tidak_berhasil_menyebut_sebab_singkat(single_tenant):
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="FAILED")
    rekap = _rekap(tid, _tgl(2))
    with get_conn() as conn:
        conn.execute("UPDATE snap_payment_transactions SET va_number = NULL WHERE id = ?", (trx,))
    it = _item(_periksa(rekap), trx)
    assert it["keterangan"] == ("Pembayaran ditolak atau gagal diproses oleh bank atau e-wallet pelanggan. "
                                "Belum bisa dicek ke Payment Gateway: nomor VA tidak tersimpan.")


def test_gangguan_sambungan_dicoba_lagi_dan_bukan_perbedaan(single_tenant, monkeypatch):
    import gateway_client_base as core
    tid = single_tenant["tenant_id"]
    trx = _buat(tid, _tgl(2), status="PAID")
    gagal = _buat(tid, _tgl(2), status="FAILED")
    rekap = _rekap(tid, _tgl(2))

    def _timeout(ref, va, kode):
        raise core.GatewayTimeoutError("timeout")
    monkeypatch.setattr(snap_advance_client, "inquiry_status_va", _timeout)
    hasil = _periksa(rekap)
    assert _item(hasil, trx)["h1_match_status"] == "gagal_cek_sementara"
    assert _item(hasil, trx)["keterangan"] == ""        # berhasil -> tanpa keterangan
    assert _item(hasil, gagal)["keterangan"] == ("Pembayaran ditolak atau gagal diproses oleh bank atau e-wallet pelanggan. "
                                                 "Pengecekan ke Payment Gateway gagal sementara, dicoba lagi otomatis malam berikutnya.")
    assert hasil["jumlah_final_mismatch"] == 0
    assert hasil["status_tampil"] == "menunggu_pemeriksaan"

    # malam berikutnya sambungan pulih -> diperiksa ulang otomatis sampai tuntas
    _mock_va(monkeypatch, flag="00")
    assert faspay_settlement_db.jalankan_pemeriksaan_otomatis()["diperiksa"] == 1
    s = faspay_settlement_db.get_settlement(rekap)
    assert _item(s, trx)["h1_match_status"] == "final_match"
