"""test_live_chat_gambar_masuk.py — FITUR Dukungan Gambar Masuk Live Chat +
Thumbnail Otomatis (PERMINTAAN Owner)
=============================================================================
Cakupan: _buat_thumbnail_gambar() (WebP, <=240x240, best-effort <=30KB),
simpan_pesan_gambar_masuk() diperluas (thumbnail TERSIMPAN tanpa mengganggu
gambar penuh), get_gambar_thumbnail() (isolasi tenant, None untuk pesan
bukan gambar), dan endpoint GET /gambar/{id}/thumbnail (200/404) + endpoint
LAMA GET /gambar/{id} TETAP tidak terpengaruh."""

import io
import os

import pytest
from PIL import Image

import live_chat_db


def _buat_gambar_test(lebar=400, tinggi=300, warna=(200, 50, 50)) -> bytes:
    img = Image.new("RGB", (lebar, tinggi), color=warna)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    return buf.getvalue()


def _buat_gambar_noise(lebar, tinggi) -> bytes:
    """Gambar noise ACAK (bukan warna polos) -- JPEG encode BURUK (high
    entropy, tidak bisa dikompres efektif) supaya ukuran filenya realistis
    besar, cukup untuk memicu loop penurunan quality di
    _kompres_gambar_penuh() saat diuji."""
    data = os.urandom(lebar * tinggi * 3)
    img = Image.frombytes("RGB", (lebar, tinggi), data)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=95)
    return buf.getvalue()


def test_buat_thumbnail_gambar_hasil_webp_dan_dimensi_dibatasi():
    konten = _buat_gambar_test(800, 600)
    thumb = live_chat_db._buat_thumbnail_gambar(konten)
    assert thumb is not None
    img = Image.open(io.BytesIO(thumb))
    assert img.format == "WEBP"
    assert img.width <= 240
    assert img.height <= 240
    # "sekitar 10-30KB kalau memungkinkan" -- longgar, bukan assert ketat.
    assert len(thumb) < 50 * 1024


def test_buat_thumbnail_gambar_konten_rusak_return_none():
    assert live_chat_db._buat_thumbnail_gambar(b"bukan gambar sama sekali") is None


def test_kompres_gambar_penuh_gambar_kecil_tidak_diproses():
    konten = _buat_gambar_test(400, 300)  # jauh di bawah 1600px & 500KB
    assert live_chat_db._kompres_gambar_penuh(konten, "jpg") is None


def test_kompres_gambar_penuh_dimensi_besar_dibatasi():
    konten = _buat_gambar_noise(2000, 1500)
    hasil = live_chat_db._kompres_gambar_penuh(konten, "jpg")
    assert hasil is not None
    img = Image.open(io.BytesIO(hasil))
    assert img.width <= 1600
    assert img.height <= 1600
    assert len(hasil) < len(konten)


def test_kompres_gambar_penuh_konten_rusak_return_none():
    assert live_chat_db._kompres_gambar_penuh(b"bukan gambar sama sekali", "jpg") is None


def test_kompres_gambar_penuh_ekstensi_tidak_dikenal_return_none():
    konten = _buat_gambar_noise(2000, 1500)
    assert live_chat_db._kompres_gambar_penuh(konten, "gif") is None


def test_simpan_pesan_gambar_masuk_gambar_besar_otomatis_dikompres(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    konten_asli = _buat_gambar_noise(2000, 1500)
    pesan_id = live_chat_db.simpan_pesan_gambar_masuk(tenant_id, "081234567890", "Budi", "foto.jpg", konten_asli)

    data_tersimpan, _ = live_chat_db.get_gambar(tenant_id, pesan_id)
    assert len(data_tersimpan) < len(konten_asli)
    img = Image.open(io.BytesIO(data_tersimpan))
    assert img.width <= 1600
    assert img.height <= 1600


def test_simpan_pesan_gambar_masuk_punya_thumbnail_dan_gambar_penuh(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    konten = _buat_gambar_test()
    pesan_id = live_chat_db.simpan_pesan_gambar_masuk(tenant_id, "081234567890", "Budi", "foto.jpg", konten)

    data_penuh, ct_penuh = live_chat_db.get_gambar(tenant_id, pesan_id)
    assert data_penuh == konten
    assert ct_penuh == "image/jpeg"

    data_thumb, ct_thumb = live_chat_db.get_gambar_thumbnail(tenant_id, pesan_id)
    assert data_thumb is not None
    assert ct_thumb == "image/webp"
    assert len(data_thumb) < len(konten)  # thumbnail jauh lebih kecil dari aslinya


def test_get_gambar_thumbnail_pesan_teks_none(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    pesan_id = live_chat_db.simpan_pesan_teks_masuk(tenant_id, "081234567890", "Budi", "Halo")
    assert live_chat_db.get_gambar_thumbnail(tenant_id, pesan_id) == (None, None)


def test_get_gambar_thumbnail_tenant_lain_none(two_tenants):
    tenant_a, tenant_b = two_tenants["tenant_a"], two_tenants["tenant_b"]
    pesan_id = live_chat_db.simpan_pesan_gambar_masuk(tenant_a, "081234567890", "Budi", "foto.jpg", _buat_gambar_test())
    assert live_chat_db.get_gambar_thumbnail(tenant_b, pesan_id) == (None, None)


def test_get_gambar_thumbnail_pesan_tidak_ada_none(single_tenant):
    assert live_chat_db.get_gambar_thumbnail(single_tenant["tenant_id"], 999999) == (None, None)


def test_api_thumbnail_200_dan_gambar_penuh_tidak_terpengaruh(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    konten = _buat_gambar_test()
    pesan_id = live_chat_db.simpan_pesan_gambar_masuk(tenant_id, "081234567890", "Budi", "foto.jpg", konten)

    r_thumb = client.get(f"/api/live-chat/gambar/{pesan_id}/thumbnail", headers=headers)
    assert r_thumb.status_code == 200
    assert r_thumb.headers["content-type"] == "image/webp"
    assert len(r_thumb.content) < len(konten)

    r_penuh = client.get(f"/api/live-chat/gambar/{pesan_id}", headers=headers)
    assert r_penuh.status_code == 200
    assert r_penuh.content == konten


def test_api_thumbnail_404_untuk_pesan_teks(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    tenant_id = single_tenant["tenant_id"]
    pesan_id = live_chat_db.simpan_pesan_teks_masuk(tenant_id, "081234567890", "Budi", "Halo")
    r = client.get(f"/api/live-chat/gambar/{pesan_id}/thumbnail", headers=headers)
    assert r.status_code == 404


def test_api_thumbnail_404_untuk_id_tidak_ada(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    r = client.get("/api/live-chat/gambar/999999/thumbnail", headers=headers)
    assert r.status_code == 404
