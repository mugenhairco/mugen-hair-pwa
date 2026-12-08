"""test_r2_storage_get_bytes_log.py — Logging ukuran+durasi di r2_storage.get_bytes()
=============================================================================
PERMINTAAN Owner (investigasi "kenapa foto barber lambat" -- 900ms-2000ms
per foto): get_bytes() SATU-SATUNYA titik baca untuk SEMUA jenis file media
(logo, favicon, foto barber, galeri, dst -- lihat docstring modul), jadi
SATU baris log di sini (bytes=.../durasi=...ms) cukup untuk memastikan nanti
dari log Render APAKAH lambatnya karena file masih besar (belum lewat
_perkecil_foto_barber(), HANYA berlaku upload baru) atau murni latensi
jaringan/compute. Test ini HANYA memastikan logging baru ini ADA & akurat,
TIDAK mengubah return value get_bytes() (bytes, content_type) sama sekali."""

import logging

import r2_storage


class _FakeBody:
    def __init__(self, data: bytes):
        self._data = data

    def read(self) -> bytes:
        return self._data


def _pasang_client_fake(monkeypatch, konten: bytes, content_type: str = "image/png"):
    monkeypatch.setattr(r2_storage, "IS_ENABLED", True)
    monkeypatch.setattr(r2_storage, "R2_BUCKET_NAME", "bucket-test")

    class _FakeClient:
        def get_object(self, Bucket, Key):
            assert Bucket == "bucket-test"
            return {"Body": _FakeBody(konten), "ContentType": content_type}

    monkeypatch.setattr(r2_storage, "_get_client", lambda: _FakeClient())


def test_get_bytes_mencatat_ukuran_dan_durasi(monkeypatch, caplog):
    konten = b"x" * 12345
    _pasang_client_fake(monkeypatch, konten)

    with caplog.at_level(logging.INFO, logger="mugen.r2"):
        data, content_type = r2_storage.get_bytes("barbers/contoh.png")

    assert data == konten
    assert content_type == "image/png"

    baris = [r.message for r in caplog.records if "R2 get_object OK" in r.message]
    assert len(baris) == 1
    assert "key=barbers/contoh.png" in baris[0]
    assert "bytes=12345" in baris[0]
    assert "durasi=" in baris[0] and "ms" in baris[0]


def test_get_bytes_tidak_mencatat_ukuran_kalau_object_key_kosong(caplog):
    with caplog.at_level(logging.INFO, logger="mugen.r2"):
        data, content_type = r2_storage.get_bytes("")

    assert data is None and content_type is None
    assert not [r.message for r in caplog.records if "R2 get_object OK" in r.message]
