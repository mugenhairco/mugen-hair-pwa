"""test_produk_mutasi_saldo_berjalan.py — REVISI "Sisa Stok" Riwayat Mutasi
Produk jadi saldo berjalan (PERMINTAAN Owner, laporan: "Sisa Stok sama di
semua baris, membingungkan")
=============================================================================
Perilaku LAMA (sengaja, lihat docstring get_mutasi_produk_list() sebelum
revisi ini): `sisa_stok` tiap baris adalah stok produk SAAT INI, diulang
sama di semua baris -- Owner melaporkan ini membingungkan karena baris
riwayat lama (mis. saldo awal) ikut menampilkan stok TERKINI, bukan stok
saat itu.

Perilaku BARU: `sisa_stok` tiap baris = saldo stok TEPAT SETELAH mutasi
baris itu terjadi (akumulasi kronologis), WAJIB konsisten dengan
get_stok_produk() soal tanda (restock/saldo_awal/koreksi_rahasia
menambah apa adanya, tipe lain -- jual/tester -- mengurangi)."""

from datetime import datetime

import database as db

HARI_INI = datetime.now().strftime("%Y-%m-%d")


def test_sisa_stok_saldo_berjalan_urutan_kronologis(single_tenant, monkeypatch):
    # Restock/Jual/Tester hanya boleh hari ini s.d. 2 hari ke belakang (db._sekarang()) --
    # tanggal data uji dibuat tetap, jadi waktu "sekarang" dikunci di awal rentang.
    monkeypatch.setattr(db, "_sekarang", lambda: datetime(2026, 12, 1, 12, 0))
    tenant_id = single_tenant["tenant_id"]
    produk_id = db.tambah_produk("Produk Saldo Berjalan", harga_modal=10000, harga_jual=30000, tenant_id=tenant_id)

    db.restock_produk(produk_id, "2026-12-01", 11)
    db.jual_produk(produk_id, "2026-12-04", 1)
    db.jual_produk(produk_id, "2026-12-05", 1)
    db.jual_produk(produk_id, "2026-12-05", 1)
    db.tester_produk(produk_id, "2026-12-15", 1)
    db.jual_produk(produk_id, "2026-12-17", 1)

    assert db.get_stok_produk(produk_id) == 6  # stok akhir, tidak berubah oleh revisi ini

    mutasi = db.get_mutasi_produk_list(produk_id=produk_id, tenant_id=tenant_id)
    # Urutan hasil TETAP tanggal terbaru dulu (perilaku lama, tidak berubah).
    assert [m["tanggal"] for m in mutasi] == [
        "2026-12-17", "2026-12-15", "2026-12-05", "2026-12-05", "2026-12-04", "2026-12-01",
    ]
    # Saldo berjalan: 11 -> 10 -> 9 -> 8 -> 7 -> 6 (kronologis), dibalik
    # urutannya mengikuti hasil (terbaru dulu).
    assert [m["sisa_stok"] for m in mutasi] == [6, 7, 8, 9, 10, 11]
    # Baris TERTUA (saldo awal) TIDAK LAGI menampilkan stok terkini (6) --
    # inilah inti laporan Owner yang diperbaiki.
    assert mutasi[-1]["tipe"] == "restock"
    assert mutasi[-1]["sisa_stok"] == 11


def test_sisa_stok_saldo_berjalan_ikut_koreksi_rahasia_walau_tidak_ditampilkan(single_tenant, monkeypatch):
    """Koreksi Stok Rahasia TETAP TIDAK tercatat/terlihat di Riwayat Mutasi
    (perilaku lama, lihat test_produk_stok_rahasia.py) -- TAPI efeknya ke
    saldo tetap harus ikut terhitung di baris-baris SESUDAHNYA, persis
    seperti get_stok_produk() memperlakukannya."""
    monkeypatch.setattr(db, "_sekarang", lambda: datetime(2026, 12, 1, 12, 0))
    tenant_id = single_tenant["tenant_id"]
    produk_id = db.tambah_produk("Produk Rahasia Saldo", harga_modal=10000, harga_jual=30000, tenant_id=tenant_id)

    db.restock_produk(produk_id, "2026-12-01", 10)
    db.jual_produk(produk_id, "2026-12-02", 2)  # stok 8
    # Koreksi rahasia selalu bertanggal "hari ini" menurut db._sekarang() -- dikunci ke 6 Des (di antara dua
    # penjualan) supaya urutan kronologisnya TETAP sama kapan pun test ini dijalankan (sebelumnya memakai tanggal
    # asli, sehingga test gagal begitu tanggal sebenarnya melewati 10 Des 2026).
    monkeypatch.setattr(db, "_sekarang", lambda: datetime(2026, 12, 6, 12, 0))
    db.atur_stok_rahasia_produk(produk_id, 20)  # lompat ke 20 (koreksi_rahasia +12, TERSEMBUNYI)
    db.jual_produk(produk_id, "2026-12-10", 3)  # stok 17

    assert db.get_stok_produk(produk_id) == 17

    mutasi = db.get_mutasi_produk_list(produk_id=produk_id, tenant_id=tenant_id)
    assert all(m["tipe"] != "koreksi_rahasia" for m in mutasi)  # tetap tersembunyi
    # Baris jual tanggal 02 Des (SEBELUM koreksi rahasia): saldo berjalan
    # tetap 8 (koreksi belum terjadi pada titik itu).
    baris_02des = next(m for m in mutasi if m["tanggal"] == "2026-12-02")
    assert baris_02des["sisa_stok"] == 8
    # Baris jual tanggal 10 Des (SETELAH koreksi rahasia +12): saldo
    # berjalan 17 (20 - 3), BUKAN 5 (8 - 3, kalau koreksi diabaikan).
    baris_10des = next(m for m in mutasi if m["tanggal"] == "2026-12-10")
    assert baris_10des["sisa_stok"] == 17


def test_sisa_stok_saldo_berjalan_konsisten_dengan_filter_tanggal(single_tenant, monkeypatch):
    """Filter tanggal_mulai/tanggal_selesai (dipakai halaman & arsip PDF)
    HANYA memengaruhi baris mana yang DITAMPILKAN, bukan hilangnya baris
    DI LUAR rentang dari perhitungan saldo -- baris yang difilter TETAP
    menampilkan saldo berjalan yang benar relatif terhadap SELURUH
    riwayat, bukan cuma yang ada di jendela filter itu."""
    monkeypatch.setattr(db, "_sekarang", lambda: datetime(2026, 11, 1, 12, 0))
    tenant_id = single_tenant["tenant_id"]
    produk_id = db.tambah_produk("Produk Filter Saldo", harga_modal=10000, harga_jual=30000, tenant_id=tenant_id)

    db.restock_produk(produk_id, "2026-11-01", 20)
    db.jual_produk(produk_id, "2026-11-15", 5)  # stok 15, DI LUAR filter Desember
    db.jual_produk(produk_id, "2026-12-05", 2)  # stok 13, DI DALAM filter Desember

    mutasi_desember = db.get_mutasi_produk_list(
        produk_id=produk_id, tenant_id=tenant_id,
        tanggal_mulai="2026-12-01", tanggal_selesai="2026-12-31",
    )
    assert len(mutasi_desember) == 1
    assert mutasi_desember[0]["sisa_stok"] == 13  # BUKAN 18 (20 - 2, kalau baris November diabaikan)
