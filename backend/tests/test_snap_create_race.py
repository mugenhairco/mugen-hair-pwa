"""Regresi respons create yang datang setelah status final webhook."""
import sqlite3
from contextlib import contextmanager

import pytest
import snap_payment_db


@pytest.fixture
def transaksi_db(monkeypatch, tmp_path):
    path = tmp_path / "snap.db"
    with sqlite3.connect(path) as conn:
        conn.execute("CREATE TABLE snap_payment_transactions (id INTEGER PRIMARY KEY, status TEXT, "
                     "provider TEXT, provider_transaction_id TEXT, va_number TEXT, qr_content TEXT, "
                     "qr_url TEXT, ewallet_deeplink_url TEXT, expired_at TEXT, "
                     "provider_response TEXT, updated_at TEXT)")
        conn.execute("CREATE TABLE snap_payment_status_log (id INTEGER PRIMARY KEY, transaction_id INTEGER, "
                     "status_lama TEXT, status_baru TEXT, sumber TEXT, waktu TEXT)")
        conn.execute("INSERT INTO snap_payment_transactions (id, status, provider) VALUES (1, 'CREATED', 'other_provider')")

    @contextmanager
    def get_conn():
        with sqlite3.connect(path) as conn:
            conn.row_factory = sqlite3.Row
            yield conn

    monkeypatch.setattr(snap_payment_db, "get_conn", get_conn)
    return path


@pytest.mark.parametrize("status_final", sorted(snap_payment_db.STATUS_FINAL))
def test_create_terlambat_tidak_menimpa_status_final(transaksi_db, status_final):
    snap_payment_db.update_status(1, status_final)
    hasil = snap_payment_db.catat_hasil_create_transaction(
        1, status="PENDING", provider_transaction_id="provider-1", qr_content="qr"
    )
    assert hasil["status"] == status_final
    assert hasil["provider"] == "other_provider"
    assert hasil["provider_transaction_id"] == "provider-1"
    assert hasil["qr_content"] == "qr"
    assert len(snap_payment_db.list_status_log(1)) == 1


def test_create_normal_dan_field_none(transaksi_db):
    hasil = snap_payment_db.catat_hasil_create_transaction(1, status="PENDING", va_number="123")
    assert hasil["status"] == "PENDING"
    hasil = snap_payment_db.catat_hasil_create_transaction(1, provider_response="ok")
    assert hasil["status"] == "PENDING"
    assert hasil["va_number"] == "123"
