"""test_kasbon_edit_pembayaran.py — kasbon_db.edit_pembayaran_kasbon()
=============================================================================
PERMINTAAN Owner (modal "Riwayat" baru di menu Kasbon): koreksi satu baris
pembayaran kasbon manual (tanggal/jumlah/keterangan) yang sudah tersimpan,
TANPA perlu Batalkan + bayar ulang -- lihat catatan panjang di
kasbon_db.py::edit_pembayaran_kasbon()."""

import pytest

import database as db
import kasbon_db


def test_edit_tanggal_saja_tidak_mengubah_sisa(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Barber Edit Tanggal", tenant_id=tenant_id)
    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-12-01", 500000, tenant_id=tenant_id)
    hasil_bayar = kasbon_db.bayar_kasbon(kasbon["id"], "2026-12-14", 200000)
    pembayaran_id = hasil_bayar["pembayaran"]["id"]

    hasil = kasbon_db.edit_pembayaran_kasbon(pembayaran_id, tanggal="2026-12-10")

    assert hasil["tanggal"] == "2026-12-10"
    assert hasil["jumlah"] == 200000
    kasbon_terbaru = kasbon_db.get_kasbon(kasbon["id"])
    assert kasbon_terbaru["sisa"] == 300000  # TIDAK berubah, cuma tanggal yang dikoreksi
    assert kasbon_terbaru["status"] == "belum_lunas"


def test_edit_jumlah_menghitung_ulang_sisa_dan_status(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Barber Edit Jumlah", tenant_id=tenant_id)
    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-12-01", 500000, tenant_id=tenant_id)
    hasil_bayar = kasbon_db.bayar_kasbon(kasbon["id"], "2026-12-10", 200000)
    pembayaran_id = hasil_bayar["pembayaran"]["id"]

    # Naikkan jumlah pembayaran jadi pas melunasi semuanya.
    kasbon_db.edit_pembayaran_kasbon(pembayaran_id, jumlah=500000)
    kasbon_terbaru = kasbon_db.get_kasbon(kasbon["id"])
    assert kasbon_terbaru["sisa"] == 0
    assert kasbon_terbaru["status"] == "lunas"

    # Turunkan lagi -- status harus balik ke belum_lunas, sisa mengikuti.
    kasbon_db.edit_pembayaran_kasbon(pembayaran_id, jumlah=100000)
    kasbon_terbaru = kasbon_db.get_kasbon(kasbon["id"])
    assert kasbon_terbaru["sisa"] == 400000
    assert kasbon_terbaru["status"] == "belum_lunas"


def test_edit_jumlah_melebihi_sisa_ditolak(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Barber Edit Melebihi", tenant_id=tenant_id)
    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-12-01", 500000, tenant_id=tenant_id)
    hasil_bayar = kasbon_db.bayar_kasbon(kasbon["id"], "2026-12-10", 200000)
    pembayaran_id = hasil_bayar["pembayaran"]["id"]

    with pytest.raises(ValueError, match="melebihi sisa kasbon"):
        kasbon_db.edit_pembayaran_kasbon(pembayaran_id, jumlah=600000)

    # Tidak ada yang berubah setelah ditolak.
    assert kasbon_db.get_kasbon(kasbon["id"])["sisa"] == 300000
    assert kasbon_db.get_pembayaran_kasbon(pembayaran_id)["jumlah"] == 200000


def test_edit_jumlah_nol_atau_negatif_ditolak(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Barber Edit Nol", tenant_id=tenant_id)
    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-12-01", 500000, tenant_id=tenant_id)
    hasil_bayar = kasbon_db.bayar_kasbon(kasbon["id"], "2026-12-10", 200000)
    pembayaran_id = hasil_bayar["pembayaran"]["id"]

    with pytest.raises(ValueError, match="lebih dari 0"):
        kasbon_db.edit_pembayaran_kasbon(pembayaran_id, jumlah=0)


def test_edit_pembayaran_potong_gaji_ditolak(single_tenant):
    """sumber='potong_gaji' HARUS dikoreksi lewat Slip Gaji terkait, bukan
    dari sini -- pola sama seperti batalkan_pembayaran_kasbon()."""
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Barber Edit Potong Gaji", tenant_id=tenant_id)
    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-12-01", 500000, tenant_id=tenant_id)
    hasil_bayar = kasbon_db.bayar_kasbon(kasbon["id"], "2026-12-10", 200000, sumber="potong_gaji")
    pembayaran_id = hasil_bayar["pembayaran"]["id"]

    with pytest.raises(ValueError, match="potongan otomatis Slip Gaji"):
        kasbon_db.edit_pembayaran_kasbon(pembayaran_id, tanggal="2026-12-05")


def test_edit_pembayaran_tidak_ditemukan_ditolak(single_tenant):
    with pytest.raises(ValueError, match="tidak ditemukan"):
        kasbon_db.edit_pembayaran_kasbon(999999, tanggal="2026-12-05")


def test_edit_tanggal_format_salah_ditolak(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Barber Edit Format", tenant_id=tenant_id)
    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-12-01", 500000, tenant_id=tenant_id)
    hasil_bayar = kasbon_db.bayar_kasbon(kasbon["id"], "2026-12-10", 200000)
    pembayaran_id = hasil_bayar["pembayaran"]["id"]

    with pytest.raises(ValueError):
        kasbon_db.edit_pembayaran_kasbon(pembayaran_id, tanggal="10-12-2026")


def test_edit_keterangan_saja(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_id = db.add_barber("Barber Edit Keterangan", tenant_id=tenant_id)
    kasbon = kasbon_db.buat_kasbon(barber_id, "2026-12-01", 500000, tenant_id=tenant_id)
    hasil_bayar = kasbon_db.bayar_kasbon(kasbon["id"], "2026-12-10", 200000, keterangan="lama")
    pembayaran_id = hasil_bayar["pembayaran"]["id"]

    hasil = kasbon_db.edit_pembayaran_kasbon(pembayaran_id, keterangan="dikoreksi")
    assert hasil["keterangan"] == "dikoreksi"
    assert hasil["tanggal"] == "2026-12-10"  # tidak ikut berubah
    assert kasbon_db.get_kasbon(kasbon["id"])["sisa"] == 300000  # tidak ikut berubah
