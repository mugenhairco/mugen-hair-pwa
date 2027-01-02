"""Tab "Draft" di menu POS DIHAPUS total (PERMINTAAN Owner: "benar-benar hapus, jangan cuma disembunyikan").
Tes ini memastikan:
- endpoint /api/pos/draft (GET/POST/PUT/DELETE) sudah tidak ada,
- modul pos_draft_db sudah tidak ada dan tidak lagi diimpor main.py / router POS,
- endpoint POS lain yang masih dipakai (pengaturan, transaksi hari ini) tetap berfungsi,
- skema Postgres tidak lagi membuat tabel pos_draft (tabel lama di produksi sengaja TIDAK di-DROP otomatis)."""

import importlib.util
from pathlib import Path

import postgres_schema

APP_DIR = Path(__file__).resolve().parent.parent / "app"


def test_endpoint_draft_sudah_tidak_ada(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    for metode, url, body in [
        ("get", "/api/pos/draft", None),
        ("post", "/api/pos/draft", {"barber_id": 1, "customer_nama": "Uji"}),
        ("put", "/api/pos/draft/1", {"customer_nama": "Uji"}),
        ("delete", "/api/pos/draft/1", None),
    ]:
        kwargs = {"headers": headers}
        if body is not None:
            kwargs["json"] = body
        r = getattr(client, metode)(url, **kwargs)
        assert r.status_code in (404, 405), (metode, url, r.status_code)


def test_modul_draft_hilang_dan_tidak_diimpor_lagi():
    assert importlib.util.find_spec("pos_draft_db") is None
    assert "pos_draft_db" not in (APP_DIR / "main.py").read_text(encoding="utf-8")
    assert "pos_draft_db" not in (APP_DIR / "routers" / "pos.py").read_text(encoding="utf-8")


def test_endpoint_pos_lain_tetap_jalan(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    assert client.get("/api/pos/pengaturan", headers=headers).status_code == 200
    assert client.get("/api/pos/transaksi-hari-ini", headers=headers).status_code == 200


def test_skema_postgres_tidak_lagi_membuat_tabel_pos_draft():
    assert "CREATE TABLE IF NOT EXISTS pos_transaksi" in postgres_schema._TABLES   # tabel POS lain tetap dibuat
    assert "pos_draft" not in postgres_schema._TABLES
