"""test_pos_tips_tanpa_service.py -- PERMINTAAN Owner: di POS, kasir boleh mencatat TIPS tanpa memilih service
(mis. customer hanya memberi tips), tetapi Barber tetap WAJIB dipilih. Lihat pos_db.py::buat_transaksi()/_lengkapi()."""

import pytest

import database as db
import pos_db


def test_tips_tanpa_service_diterima_total_dan_daftar_barber(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber = db.add_barber("Barber Tips", tenant_id=tenant_id)

    pos = pos_db.buat_transaksi(
        tenant_id, jasa_items=[{"barber_id": barber, "service_ids": [], "tips": 15000}],
        produk_items=[], metode_pembayaran="qris", dibuat_oleh="uji",
    )
    assert pos["total_harga"] == 15000
    assert pos["total_tips"] == 15000
    # barber yang hanya menerima tips tetap tampil di daftar_barber (tanpa service)
    assert len(pos["daftar_barber"]) == 1
    entri = pos["daftar_barber"][0]
    assert entri["barber_id"] == barber
    assert entri["daftar_service"] == []
    assert entri["tips"] == 15000


def test_tips_tanpa_service_barber_wajib(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    with pytest.raises(ValueError, match="Barber wajib dipilih"):
        pos_db.buat_transaksi(
            tenant_id, jasa_items=[{"barber_id": None, "service_ids": [], "tips": 5000}],
            produk_items=[], metode_pembayaran="qris", dibuat_oleh="uji",
        )


def test_tanpa_service_dan_tips_nol_ditolak(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber = db.add_barber("Barber Kosong", tenant_id=tenant_id)
    with pytest.raises(ValueError, match="Service atau isi Tips"):
        pos_db.buat_transaksi(
            tenant_id, jasa_items=[{"barber_id": barber, "service_ids": [], "tips": 0}],
            produk_items=[], metode_pembayaran="qris", dibuat_oleh="uji",
        )


def test_tips_negatif_tetap_ditolak(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber = db.add_barber("Barber Negatif", tenant_id=tenant_id)
    with pytest.raises(ValueError, match="Tips tidak boleh negatif"):
        pos_db.buat_transaksi(
            tenant_id, jasa_items=[{"barber_id": barber, "service_ids": [], "tips": -1}],
            produk_items=[], metode_pembayaran="qris", dibuat_oleh="uji",
        )


def test_tips_tanpa_service_dicampur_barber_lain_dengan_service(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_a = db.add_barber("Barber A Tips", tenant_id=tenant_id)
    barber_b = db.add_barber("Barber B Tips", tenant_id=tenant_id)
    svc = db.add_service("Cukur Tips", 50000, tenant_id=tenant_id)

    pos = pos_db.buat_transaksi(
        tenant_id,
        jasa_items=[
            {"barber_id": barber_a, "service_ids": [svc], "tips": 0},
            {"barber_id": barber_b, "service_ids": [], "tips": 7000},   # hanya tips
        ],
        produk_items=[], metode_pembayaran="qris", dibuat_oleh="uji",
    )
    assert pos["total_harga"] == 50000 + 7000
    per_barber = {b["barber_id"]: b for b in pos["daftar_barber"]}
    assert [s["id"] for s in per_barber[barber_a]["daftar_service"]] == [svc]
    assert per_barber[barber_b]["daftar_service"] == []
    assert per_barber[barber_b]["tips"] == 7000
    assert pos["total_tips"] == 7000


def test_transaksi_hari_ini_menampilkan_baris_tips_saja(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber = db.add_barber("Barber Hari Ini", tenant_id=tenant_id)
    pos = pos_db.buat_transaksi(
        tenant_id, jasa_items=[{"barber_id": barber, "service_ids": [], "tips": 12000}],
        produk_items=[], metode_pembayaran="qris", dibuat_oleh="uji",
    )
    pos = pos_db.verifikasi_manual(pos["id"], tenant_id)
    assert pos["status"] == "lunas"

    hasil = pos_db.get_transaksi_hari_ini(tenant_id, pos["tanggal"])
    baris = [b for b in hasil["service"] if b.get("pos_id") == pos["id"]]
    assert len(baris) == 1
    assert baris[0]["daftar_service"] == "Tips saja"
    assert baris[0]["nominal"] == 0
    assert baris[0]["tips"] == 12000
