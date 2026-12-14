"""test_pos_cash_dan_rincian.py -- FITUR Cash di POS + Rincian per Metode
=============================================================================
PERMINTAAN Owner: metode "Cash" sekarang ditawarkan juga di Point of Sale
(kasir input nominal uang diterima, sistem hitung kembalian -- lihat
pos_db.bayar_cash()), dan tab "Transaksi Hari Ini" menampilkan rincian
total per metode pembayaran (Payment Gateway/QRIS manual/Cash, termasuk
tips & produk) + total keseluruhan -- lihat pos_db.get_transaksi_hari_ini()."""

from datetime import datetime

import database as db
import pos_db
import rekap_gabungan_db
import booking_db
from booking_db import WIB


def test_bayar_cash_hitung_kembalian_dan_rekap_tetap_benar(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_a = db.add_barber("Barber Cash A", tenant_id=tenant_id)
    svc = db.add_service("Dry Cut Cash 1", 50000, tenant_id=tenant_id)

    pos = pos_db.buat_transaksi(
        tenant_id, jasa_items=[{"barber_id": barber_a, "service_ids": [svc], "tips": 5000}],
        produk_items=[], metode_pembayaran="cash", dibuat_oleh="smoke",
    )
    assert pos["status"] == "menunggu"
    assert pos["total_harga"] == 55000

    try:
        pos_db.bayar_cash(pos["id"], tenant_id, 50000)
        assert False, "harus ditolak -- uang diterima kurang dari total"
    except ValueError as e:
        assert "kurang" in str(e).lower()

    pos = pos_db.bayar_cash(pos["id"], tenant_id, 100000)
    assert pos["status"] == "lunas"
    assert pos["uang_diterima"] == 100000
    assert pos["kembalian"] == 45000

    tanggal = pos["tanggal"]
    # REVISI Upload Manual Transaksi Hari Ini -> Rekap: transaksi POS yang
    # lunas TIDAK LAGI otomatis masuk Rekap (lihat pos_db.py::
    # _proses_setelah_lunas()) -- Kasir harus upload dulu, manual atau lewat
    # cron 23:59 WIB. Test ini mengikuti alur itu sebelum memeriksa Rekap.
    rekap_gabungan_db.upload_transaksi_hari_ini(tenant_id, tanggal)
    rekap = db.get_transaksi_list(tahun=int(tanggal[:4]), bulan=int(tanggal[5:7]), barber_id=barber_a, tenant_id=tenant_id)
    assert len(rekap) == 1
    assert rekap[0]["tips"] == 5000


def test_bayar_cash_tolak_metode_bukan_cash_dan_sudah_lunas(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_a = db.add_barber("Barber Cash B", tenant_id=tenant_id)
    svc = db.add_service("Dry Cut Cash 2", 50000, tenant_id=tenant_id)

    pos_qris = pos_db.buat_transaksi(
        tenant_id, jasa_items=[{"barber_id": barber_a, "service_ids": [svc]}],
        produk_items=[], metode_pembayaran="qris", dibuat_oleh="smoke",
    )
    try:
        pos_db.bayar_cash(pos_qris["id"], tenant_id, 50000)
        assert False, "harus ditolak -- bukan metode cash"
    except ValueError as e:
        assert "cash" in str(e).lower()

    pos_cash = pos_db.buat_transaksi(
        tenant_id, jasa_items=[{"barber_id": barber_a, "service_ids": [svc]}],
        produk_items=[], metode_pembayaran="cash", dibuat_oleh="smoke",
    )
    pos_cash = pos_db.bayar_cash(pos_cash["id"], tenant_id, 50000)
    assert pos_cash["status"] == "lunas"
    try:
        pos_db.bayar_cash(pos_cash["id"], tenant_id, 50000)
        assert False, "harus ditolak -- sudah diproses sebelumnya"
    except ValueError as e:
        assert "sebelumnya" in str(e).lower()


def test_rincian_metode_dan_total_keseluruhan_transaksi_hari_ini(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    barber_a = db.add_barber("Barber Cash C", tenant_id=tenant_id)
    svc = db.add_service("Dry Cut Cash 3", 50000, tenant_id=tenant_id)
    produk_id = db.tambah_produk("Pomade Cash", 10000, 20000, tenant_id=tenant_id)
    # Insert langsung (BUKAN db.restock_produk()) -- fungsi itu sekarang
    # menolak tanggal > 2 hari ke belakang (PERMINTAAN Owner, lihat
    # _validasi_tanggal_mutasi_produk() di database.py), sedangkan di sini
    # tanggal restocknya SENGAJA lampau, cuma utk setup stok awal.
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO produk_mutasi (produk_id, tanggal, tipe, jumlah, created_at) VALUES (?, ?, 'restock', ?, ?)",
            (produk_id, "2020-01-01", 10, datetime.now().isoformat(timespec="seconds")),
        )

    pos_qris = pos_db.buat_transaksi(
        tenant_id, jasa_items=[{"barber_id": barber_a, "service_ids": [svc], "tips": 5000}],
        produk_items=[{"produk_id": produk_id, "jumlah": 1}],
        metode_pembayaran="qris", dibuat_oleh="smoke",
    )
    pos_qris = pos_db.verifikasi_manual(pos_qris["id"], tenant_id)
    assert pos_qris["total_harga"] == 50000 + 5000 + 20000

    pos_cash = pos_db.buat_transaksi(
        tenant_id, jasa_items=[{"barber_id": barber_a, "service_ids": [svc]}],
        produk_items=[], metode_pembayaran="cash", dibuat_oleh="smoke",
    )
    pos_cash = pos_db.bayar_cash(pos_cash["id"], tenant_id, 50000)

    tanggal = pos_qris["tanggal"]
    hasil = pos_db.get_transaksi_hari_ini(tenant_id, tanggal)
    assert hasil["rincian_metode"]["qris"] == pos_qris["total_harga"]
    assert hasil["rincian_metode"]["cash"] == pos_cash["total_harga"]
    assert hasil["rincian_metode"]["gateway"] == 0
    assert hasil["total_keseluruhan"] == pos_qris["total_harga"] + pos_cash["total_harga"]


def test_nama_customer_hanya_terisi_untuk_baris_sumber_booking(single_tenant, monkeypatch):
    """PERMINTAAN Owner: tab Transaksi Hari Ini tampilkan nama customer --
    HANYA untuk baris sumber="booking" (online maupun kasir_mandiri, lihat
    pos_db.get_transaksi_hari_ini()). Baris sumber="pos" (Kasir walk-in)
    TIDAK PERNAH punya nama customer (form checkout Kasir tidak
    menanyakannya sama sekali).

    BUGFIX (test flaky): jam_mulai="15:00" di bawah SEBELUMNYA hardcoded --
    gagal dengan ValueError "Jam yang dipilih sudah lewat" begitu test ini
    kebetulan dijalankan setelah jam 15:00 WIB (buat_booking() menolak jam
    booking HARI INI yang sudah lewat waktu sekarang, lihat booking_db.py).
    _sekarang_wib() di-monkeypatch ke jam tetap (pola SAMA seperti
    test_nomor_transaksi_dan_jam_operasional.py::_patch_sekarang()) supaya
    test ini deterministik, tidak tergantung jam real berapa pun dijalankan.
    """
    monkeypatch.setattr(booking_db, "_sekarang_wib",
                         lambda: datetime.now(WIB).replace(hour=12, minute=0, second=0, microsecond=0))
    tenant_id = single_tenant["tenant_id"]
    barber_a = db.add_barber("Barber Nama Customer", tenant_id=tenant_id)
    svc = db.add_service("Dry Cut Nama Customer", 50000, tenant_id=tenant_id)

    pos_cash = pos_db.buat_transaksi(
        tenant_id, jasa_items=[{"barber_id": barber_a, "service_ids": [svc]}],
        produk_items=[], metode_pembayaran="cash", dibuat_oleh="smoke",
    )
    pos_cash = pos_db.bayar_cash(pos_cash["id"], tenant_id, 50000)
    tanggal = pos_cash["tanggal"]

    booking_db.update_payment_settings(metode_aktif=["cash"], tenant_id=tenant_id)
    booking = booking_db.buat_booking(
        barber_id=barber_a, tanggal=tanggal, jam_mulai="15:00", service_ids=[svc],
        customer_nama="Rudi Pelanggan", customer_whatsapp="081234567890",
        metode_pembayaran="cash", tenant_id=tenant_id, sumber="kasir_mandiri",
    )
    # BUGFIX (test basi, ditemukan lewat laporan CI Owner -- BUKAN bug
    # aplikasi): booking cash TIDAK lagi langsung "terverifikasi" begitu
    # dibuat (lihat booking_db.py::buat_booking(), komentar "REVISI
    # PERMINTAAN OWNER") -- Kasir/Admin wajib klik "Verifikasi" begitu
    # customer BENAR-BENAR membayar. get_transaksi_hari_ini() HANYA
    # menyertakan booking yang status_pembayaran="terverifikasi" (lihat
    # pos_db.py), jadi test ini sekarang memanggil verifikasi_pembayaran()
    # eksplisit -- sama seperti Kasir/Admin akan lakukan di dunia nyata --
    # supaya baris booking-nya benar-benar muncul untuk dicek di bawah.
    assert booking["status_pembayaran"] == "menunggu_verifikasi"
    booking_db.verifikasi_pembayaran(booking["id"], oleh="smoke")

    hasil = pos_db.get_transaksi_hari_ini(tenant_id, tanggal)
    baris_pos = next(s for s in hasil["service"] if s["sumber"] == "pos")
    baris_booking = next(s for s in hasil["service"] if s["sumber"] == "booking")
    assert baris_pos.get("nama_customer") is None
    assert baris_booking["nama_customer"] == "Rudi Pelanggan"


def test_baris_booking_di_transaksi_hari_ini_punya_booking_id(single_tenant, monkeypatch):
    """BUGFIX (laporan Owner: "booking yang sudah dihapus masih muncul di
    POS"): akar masalahnya -- baris sumber="booking" dari
    get_transaksi_hari_ini() TIDAK PERNAH mengirim field booking_id,
    padahal pages/pos.js::hapusBookingDariPos()/suntikBookingLunas() mencari/
    menghapus baris lewat `s.booking_id === booking.id`. Baris yang datang
    dari fetch AWAL (bukan hasil suntik sesi ini) jadi tidak pernah cocok,
    hapus booking tidak pernah menemukan barisnya di cache POS. Test ini
    memastikan field itu SEKARANG ada dan BENAR, baik di baris service
    (booking dibayar DAN layanannya hari ini) maupun di entri penyesuaian
    "tambah" (booking dibayar hari ini TAPI layanannya tanggal lain)."""
    monkeypatch.setattr(booking_db, "_sekarang_wib",
                         lambda: datetime.now(WIB).replace(hour=12, minute=0, second=0, microsecond=0))
    tenant_id = single_tenant["tenant_id"]
    barber_a = db.add_barber("Barber Booking Id", tenant_id=tenant_id)
    svc = db.add_service("Dry Cut Booking Id", 50000, tenant_id=tenant_id)
    booking_db.update_payment_settings(metode_aktif=["cash"], tenant_id=tenant_id)

    # Kasus 1: booking dibayar DAN layanannya hari ini -- harus masuk
    # hasil["service"], baris-nya harus punya booking_id yang benar.
    tanggal_hari_ini = booking_db._sekarang_wib().strftime("%Y-%m-%d")
    booking_hari_ini = booking_db.buat_booking(
        barber_id=barber_a, tanggal=tanggal_hari_ini, jam_mulai="15:00", service_ids=[svc],
        customer_nama="Budi Hari Ini", customer_whatsapp="081234567891",
        metode_pembayaran="cash", tenant_id=tenant_id, sumber="kasir_mandiri",
    )
    booking_db.verifikasi_pembayaran(booking_hari_ini["id"], oleh="smoke")

    # Kasus 2: booking dibayar hari ini TAPI layanannya besok -- harus masuk
    # hasil["penyesuaian"] (arah "tambah"), entrinya harus punya booking_id.
    from datetime import timedelta
    y, m, d = (int(x) for x in tanggal_hari_ini.split("-"))
    tanggal_besok = (datetime(y, m, d) + timedelta(days=1)).strftime("%Y-%m-%d")
    booking_db.update_booking_settings(hari_operasional=list(booking_db.HARI_LIST), tenant_id=tenant_id)
    booking_besok = booking_db.buat_booking(
        barber_id=barber_a, tanggal=tanggal_besok, jam_mulai="11:00", service_ids=[svc],
        customer_nama="Budi Besok", customer_whatsapp="081234567892",
        metode_pembayaran="cash", tenant_id=tenant_id, sumber="kasir_mandiri",
    )
    booking_db.verifikasi_pembayaran(booking_besok["id"], oleh="smoke")

    hasil = pos_db.get_transaksi_hari_ini(tenant_id, tanggal_hari_ini)
    baris_booking = next(s for s in hasil["service"] if s["sumber"] == "booking")
    assert baris_booking["booking_id"] == booking_hari_ini["id"]

    entri_tambah = next(p for p in hasil["penyesuaian"] if p["arah"] == "tambah")
    assert entri_tambah["booking_id"] == booking_besok["id"]


def test_rincian_per_barber_transaksi_hari_ini(single_tenant, monkeypatch):
    """FITUR BARU Rincian Per Barber (PERMINTAAN Owner, kartu "Detail
    Transaksi" pages/pos.js::bukaDetailTransaksi()): get_transaksi_hari_ini()
    sekarang JUGA mengelompokkan service per barber (nama service + jumlah +
    nominal), digabung dari KEDUA sumber (POS walk-in + booking terverifikasi
    hari ini) -- SAMA PERSIS rincian_service yang sudah ada, hanya ditambah
    satu level pengelompokan per barber di depannya."""
    monkeypatch.setattr(booking_db, "_sekarang_wib",
                         lambda: datetime.now(WIB).replace(hour=12, minute=0, second=0, microsecond=0))
    tenant_id = single_tenant["tenant_id"]
    barber_pos = db.add_barber("Barber Rincian POS", tenant_id=tenant_id)
    barber_booking = db.add_barber("Barber Rincian Booking", tenant_id=tenant_id)
    svc = db.add_service("Dry Cut Rincian Barber", 50000, tenant_id=tenant_id)
    svc_lain = db.add_service("Keramas Rincian Barber", 20000, tenant_id=tenant_id)
    booking_db.update_payment_settings(metode_aktif=["cash"], tenant_id=tenant_id)

    # Barber POS: 2x service yang SAMA (Dry Cut) + 1x service lain (Keramas)
    # -- dalam SATU transaksi, lewat metode cash.
    pos_cash = pos_db.buat_transaksi(
        tenant_id,
        jasa_items=[{"barber_id": barber_pos, "service_ids": [svc, svc, svc_lain]}],
        produk_items=[], metode_pembayaran="cash", dibuat_oleh="smoke",
    )
    pos_cash = pos_db.bayar_cash(pos_cash["id"], tenant_id, pos_cash["total_harga"])

    # Barber Booking: booking terverifikasi hari ini, 1x Dry Cut.
    tanggal_hari_ini = booking_db._sekarang_wib().strftime("%Y-%m-%d")
    booking_hari_ini = booking_db.buat_booking(
        barber_id=barber_booking, tanggal=tanggal_hari_ini, jam_mulai="16:00", service_ids=[svc],
        customer_nama="Rincian Barber Customer", customer_whatsapp="081234567893",
        metode_pembayaran="cash", tenant_id=tenant_id, sumber="kasir_mandiri",
    )
    booking_db.verifikasi_pembayaran(booking_hari_ini["id"], oleh="smoke")

    hasil = pos_db.get_transaksi_hari_ini(tenant_id, tanggal_hari_ini)
    rincian = hasil["rincian_per_barber"]
    assert len(rincian) == 2

    entri_pos = next(b for b in rincian if b["barber_id"] == barber_pos)
    assert entri_pos["nama_barber"] == "Barber Rincian POS"
    layanan_pos = {l["nama"]: l for l in entri_pos["layanan"]}
    assert layanan_pos["Dry Cut Rincian Barber"]["jumlah"] == 2
    assert layanan_pos["Dry Cut Rincian Barber"]["nominal"] == 100000
    assert layanan_pos["Keramas Rincian Barber"]["jumlah"] == 1
    assert layanan_pos["Keramas Rincian Barber"]["nominal"] == 20000
    assert entri_pos["total_nominal"] == 120000

    entri_booking = next(b for b in rincian if b["barber_id"] == barber_booking)
    assert entri_booking["nama_barber"] == "Barber Rincian Booking"
    assert len(entri_booking["layanan"]) == 1
    assert entri_booking["layanan"][0]["nama"] == "Dry Cut Rincian Barber"
    assert entri_booking["layanan"][0]["jumlah"] == 1
    assert entri_booking["layanan"][0]["nominal"] == 50000
    assert entri_booking["total_nominal"] == 50000

    # rincian_service (gabungan semua barber) TETAP benar/tidak terganggu --
    # Dry Cut Rincian Barber dari KEDUA barber digabung jadi satu baris.
    rincian_gabungan = {s["nama"]: s for s in hasil["rincian_service"]}
    assert rincian_gabungan["Dry Cut Rincian Barber"]["jumlah"] == 3
    assert rincian_gabungan["Dry Cut Rincian Barber"]["nominal"] == 150000


def test_endpoint_bayar_cash_pos(single_tenant):
    client, headers, tenant_id = single_tenant["client"], single_tenant["headers"], single_tenant["tenant_id"]
    barber_a = db.add_barber("Barber Cash D", tenant_id=tenant_id)
    svc = db.add_service("Dry Cut Cash 4", 50000, tenant_id=tenant_id)

    r_buat = client.post("/api/pos/transaksi", headers=headers, json={
        "jasa_items": [{"barber_id": barber_a, "service_ids": [svc], "tips": 0}],
        "produk_items": [], "metode_pembayaran": "cash",
    })
    assert r_buat.status_code == 200, r_buat.text
    pos_id = r_buat.json()["id"]

    r_kurang = client.post(f"/api/pos/transaksi/{pos_id}/bayar-cash", headers=headers, json={"uang_diterima": 10000})
    assert r_kurang.status_code == 422, r_kurang.text

    r_bayar = client.post(f"/api/pos/transaksi/{pos_id}/bayar-cash", headers=headers, json={"uang_diterima": 60000})
    assert r_bayar.status_code == 200, r_bayar.text
    assert r_bayar.json()["status"] == "lunas"
    assert r_bayar.json()["kembalian"] == 10000
