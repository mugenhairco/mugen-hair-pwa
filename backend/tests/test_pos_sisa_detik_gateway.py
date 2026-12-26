"""
test_pos_sisa_detik_gateway.py -- hitung mundur "Sisa Waktu" layar Pembayaran POS
=================================================================================
pos_db.sisa_detik_gateway() dipakai get_pos_transaksi() (field `sisa_detik`)
supaya layar "Menunggu Pembayaran" Payment Gateway Kasir bisa menampilkan
hitung mundur memakai jam SERVER yang sama dengan pembatalan otomatis
(GATEWAY_EXPIRE_MENIT = 15 menit).
"""

from datetime import datetime, timedelta

import pos_db


def _pos(status="menunggu", metode="gateway", dibuat=None):
    return {"status": status, "metode_pembayaran": metode, "created_at": (dibuat or datetime(2026, 12, 26, 10, 0, 0)).isoformat(timespec="seconds")}


def test_sisa_detik_penuh_saat_baru_dibuat():
    t = datetime(2026, 12, 26, 10, 0, 0)
    assert pos_db.sisa_detik_gateway(_pos(dibuat=t), sekarang=t) == pos_db.GATEWAY_EXPIRE_MENIT * 60


def test_sisa_detik_berkurang_sesuai_waktu_berjalan():
    t = datetime(2026, 12, 26, 10, 0, 0)
    assert pos_db.sisa_detik_gateway(_pos(dibuat=t), sekarang=t + timedelta(minutes=5, seconds=1)) == 15 * 60 - 301


def test_sisa_detik_tidak_negatif_setelah_lewat_batas():
    t = datetime(2026, 12, 26, 10, 0, 0)
    assert pos_db.sisa_detik_gateway(_pos(dibuat=t), sekarang=t + timedelta(hours=2)) == 0


def test_none_untuk_bukan_gateway_menunggu():
    t = datetime(2026, 12, 26, 10, 0, 0)
    assert pos_db.sisa_detik_gateway(_pos(metode="cash", dibuat=t), sekarang=t) is None
    assert pos_db.sisa_detik_gateway(_pos(status="lunas", dibuat=t), sekarang=t) is None
    assert pos_db.sisa_detik_gateway(_pos(status="batal", dibuat=t), sekarang=t) is None


def test_none_kalau_created_at_tidak_valid():
    assert pos_db.sisa_detik_gateway({"status": "menunggu", "metode_pembayaran": "gateway", "created_at": "bukan-tanggal"}) is None
    assert pos_db.sisa_detik_gateway({"status": "menunggu", "metode_pembayaran": "gateway"}) is None
