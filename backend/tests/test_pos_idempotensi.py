from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
import database as db
import pos_db
import manual_customer_db
import snap_webhook
import snap_payment_db


@pytest.mark.parametrize('status', ['PAID', 'FAILED', 'EXPIRED', 'CANCELLED'])
def test_terminal_pos_cascade_retried(status, monkeypatch):
    calls = []
    transaction = {'id': 1, 'transaction_type': snap_payment_db.TRANSACTION_TYPE_POS,
                   'pos_transaksi_id': 7, 'status': status}
    monkeypatch.setattr(snap_webhook, '_cascade_pos', lambda pos_id, state: calls.append((pos_id, state)))
    assert snap_webhook.terapkan_status_transaksi(transaction, status, 'test') == transaction
    assert calls == [(7, status)]


@pytest.mark.parametrize('channel', ['va', 'qris'])
def test_missing_inquiry_identifier_fails_closed(channel, monkeypatch):
    transaction = {'id': 1, 'transaction_type': snap_payment_db.TRANSACTION_TYPE_POS,
                   'status': 'CREATED', 'channel': channel}
    monkeypatch.setattr(snap_payment_db, 'get_transaksi', lambda *a, **kw: transaction)
    with pytest.raises(ValueError, match='operator'):
        snap_webhook.rekonsiliasi_manual(1, 1)


def test_parallel_mode_claim_preserves_conflict(single_tenant):
    tenant = single_tenant['tenant_id']
    barrier = Barrier(2)

    def claim(mode):
        barrier.wait()
        try:
            manual_customer_db.pastikan_mode(tenant, '2030-01-02', mode)
            return 'ok'
        except ValueError:
            return 'conflict'

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(claim, ['pos', 'barber']))
    assert sorted(results) == ['conflict', 'ok']
    assert manual_customer_db.get_status_hari(tenant, '2030-01-02')['mode'] in ('pos', 'barber')


def test_replay_conflict_and_legacy(single_tenant, monkeypatch):
    tenant = single_tenant['tenant_id']
    barber = db.add_barber('Idem', tenant_id=tenant)
    service = db.add_service('Idem service', 50000, tenant_id=tenant)
    args = dict(jasa_items=[{'barber_id': barber, 'service_ids': [service], 'tips': 0}], metode_pembayaran='qris')
    first = pos_db.buat_transaksi(tenant, idempotency_key='key', **args)
    assert pos_db.buat_transaksi(tenant, idempotency_key='key', **args)['id'] == first['id']
    with pytest.raises(pos_db.IdempotencyConflict):
        pos_db.buat_transaksi(tenant, idempotency_key='key', **{**args, 'channel': 'different'})
    assert pos_db.buat_transaksi(tenant, **args)['id'] != first['id']


def test_parallel_and_gateway_replay(single_tenant, monkeypatch):
    tenant = single_tenant['tenant_id']
    barber = db.add_barber('Parallel', tenant_id=tenant)
    service = db.add_service('Parallel service', 50000, tenant_id=tenant)
    args = dict(jasa_items=[{'barber_id': barber, 'service_ids': [service], 'tips': 0}], metode_pembayaran='qris', idempotency_key='parallel')
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: pos_db.buat_transaksi(tenant, **args), range(2)))
    assert results[0]['id'] == results[1]['id']
    calls = []
    monkeypatch.setattr(pos_db.snap_payment_db, 'buat_transaksi', lambda *a, **kw: {'id': 1, 'payment_reference': 'ref'})
    monkeypatch.setattr(pos_db.payment_provider_client, 'buat_transaksi', lambda *a, **kw: calls.append(1) or {'va_number': '123'})
    monkeypatch.setattr(pos_db.snap_payment_db, 'catat_hasil_create_transaction', lambda *a, **kw: None)
    monkeypatch.setattr(pos_db.snap_payment_db, 'get_transaksi_terkini_untuk_pos', lambda _: {'status': 'PENDING', 'payment_reference': 'ref', 'va_number': '123', 'channel_code': 'bca'})
    gateway = {**args, 'metode_pembayaran': 'gateway', 'channel': 'va', 'bank_code': 'bca', 'idempotency_key': 'gateway'}
    first = pos_db.buat_transaksi(tenant, **gateway)
    assert pos_db.buat_transaksi(tenant, **gateway)['va_number'] == '123'
    assert first['id'] and len(calls) == 1
    monkeypatch.setattr(pos_db.snap_payment_db, 'get_transaksi_terkini_untuk_pos', lambda _: None)
    with pytest.raises(pos_db.IdempotencyNotReady):
        pos_db.buat_transaksi(tenant, **gateway)
