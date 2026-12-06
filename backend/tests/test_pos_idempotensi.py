from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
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


def test_gateway_local_validation_failure_marks_batal_not_stuck(single_tenant, monkeypatch):
    """BUGFIX (laporan Owner, dikonfirmasi lewat log Render produksi, POS
    #161/#163): sebelum perbaikan ini, SETIAP exception saat
    payment_provider_client.buat_transaksi() -- termasuk ValueError validasi
    LOKAL yang terjadi SEBELUM request apa pun terkirim ke provider (mis.
    QRIS SNAP Advance tanpa nomor WhatsApp, lihat snap_advance_client.py::
    buat_transaksi_qris()) -- dibungkus jadi IdempotencyNotReady. Error itu
    deterministik (akan SELALU gagal lagi persis sama), tapi pos_transaksi
    tetap 'menunggu' selamanya dan replay() dengan idempotency_key yang
    sama ikut melempar IdempotencyNotReady lagi -- kasir terjebak retry
    tanpa jalan keluar. ValueError sekarang diteruskan APA ADANYA (pesan
    asli, bukan dibungkus ulang) DAN pos_transaksi ditandai 'batal' segera,
    supaya replay() berikutnya (idempotency_key sama) pulang damai sebagai
    status='batal' alih-alih melempar exception lagi."""
    tenant = single_tenant['tenant_id']
    barber = db.add_barber('GagalLokal', tenant_id=tenant)
    service = db.add_service('GagalLokal service', 50000, tenant_id=tenant)

    # snap_payment_db.buat_transaksi()/update_status() TIDAK dimock --
    # dibiarkan berjalan sungguhan (SQLite test db) supaya baris
    # snap_payment_transactions NYATA tersimpan -- hanya panggilan ke
    # PROVIDER (payment_provider_client.buat_transaksi(), batas luar
    # sungguhan ke Faspay) yang dipalsukan gagal, persis skenario
    # produksi (validasi lokal snap_advance_client.py gagal SEBELUM
    # request apa pun terkirim).
    def _gagal_validasi_lokal(*a, **kw):
        raise ValueError(
            'Generate QRIS SNAP Advance wajib menyertakan nomor WhatsApp customer '
            '(field phoneNo, Mandatory per dokumen resmi Faspay).'
        )
    monkeypatch.setattr(pos_db.payment_provider_client, 'buat_transaksi', _gagal_validasi_lokal)

    args = dict(jasa_items=[{'barber_id': barber, 'service_ids': [service], 'tips': 0}],
                metode_pembayaran='gateway', channel='qris', idempotency_key='gagal-lokal')
    with pytest.raises(ValueError, match='wajib menyertakan nomor WhatsApp'):
        pos_db.buat_transaksi(tenant, **args)

    # pos_transaksi HARUS sudah 'batal' -- tidak nyangkut 'menunggu'.
    pos_terakhir = pos_db.get_pos_transaksi(_id_terakhir(tenant))
    assert pos_terakhir['status'] == 'batal'
    snap = pos_db.snap_payment_db.get_transaksi_terkini_untuk_pos(pos_terakhir['id'])
    assert snap['status'] == pos_db.snap_payment_db.STATUS_FAILED

    # Replay dengan idempotency_key YANG SAMA harus pulang damai (status
    # 'batal'), BUKAN melempar IdempotencyNotReady lagi -- tanda kasir
    # tidak terjebak loop.
    hasil_replay = pos_db.buat_transaksi(tenant, **args)
    assert hasil_replay['status'] == 'batal'
    assert hasil_replay['id'] == pos_terakhir['id']


def test_gateway_qris_uses_tenant_own_whatsapp(single_tenant, monkeypatch):
    """Lanjutan fix POS #161/#163 (lihat test di atas): Owner menolak
    tambah form input nomor WhatsApp customer di POS (PERMINTAAN eksplisit
    "sembunyikan saja, otomatis isikan nomor toko saja") -- QRIS SNAP
    Advance sekarang diisi nomor WhatsApp AKUN TOKO sendiri
    (tenants.whatsapp, sama kolom yang dipakai routers/billing.py untuk
    checkout QRIS langganan SaaS -- lihat tenant_db.set_whatsapp_akun()),
    bukan dikumpulkan dari kasir per transaksi."""
    import tenant_db
    tenant = single_tenant['tenant_id']
    tenant_db.set_whatsapp_akun(tenant, '081234567890')
    barber = db.add_barber('PunyaWA', tenant_id=tenant)
    service = db.add_service('PunyaWA service', 50000, tenant_id=tenant)

    diterima = {}
    monkeypatch.setattr(pos_db.snap_payment_db, 'buat_transaksi', lambda *a, **kw: {'id': 1, 'payment_reference': 'ref'})
    monkeypatch.setattr(pos_db.snap_payment_db, 'catat_hasil_create_transaction', lambda *a, **kw: None)

    def _rekam_customer_details(channel, ref, total, customer_details, **kw):
        diterima['whatsapp'] = customer_details['whatsapp']
        return {'qr_data': 'xxx'}
    monkeypatch.setattr(pos_db.payment_provider_client, 'buat_transaksi', _rekam_customer_details)

    pos_db.buat_transaksi(
        tenant, jasa_items=[{'barber_id': barber, 'service_ids': [service], 'tips': 0}],
        metode_pembayaran='gateway', channel='qris',
    )
    assert diterima['whatsapp'] == '081234567890'


def test_batalkan_pos_gateway_menunggu_sekarang_bisa_dibatalkan(single_tenant, monkeypatch):
    """BUGFIX (laporan Owner: "payment gateway tidak bisa dibatalkan sama
    sekali, padahal customer belum bayar/scan QR"): SEBELUM perbaikan ini,
    routers/pos.py::batalkan_pos() menolak dengan 409 SETIAP transaksi
    gateway yang masih 'menunggu' -- justru SATU-SATUNYA status yang kasir
    ingin batalkan, jadi tombol "Batalkan" untuk gateway TIDAK PERNAH bisa
    dipakai sama sekali. Guard 409 itu dihapus; pos_db.batalkan_pos()
    sekarang benar-benar menandai transaksi gateway terkait jadi CANCELLED
    juga (reuse pola booking_db.py::batalkan_booking() yang sudah lama
    terbukti aman di produksi), bukan cuma mengubah pos_transaksi.status
    seperti sebelumnya (comment lama mengklaim fix ini sudah ada, padahal
    kodenya belum pernah ditulis)."""
    tenant = single_tenant['tenant_id']
    barber = db.add_barber('BatalGateway', tenant_id=tenant)
    service = db.add_service('BatalGateway service', 50000, tenant_id=tenant)
    monkeypatch.setattr(pos_db.payment_provider_client, 'buat_transaksi',
                         lambda *a, **kw: {'qr_url': 'https://example.test/qr.png'})

    pos = pos_db.buat_transaksi(
        tenant, jasa_items=[{'barber_id': barber, 'service_ids': [service], 'tips': 0}],
        metode_pembayaran='gateway', channel='qris',
    )
    assert pos['status'] == 'menunggu'
    snap_sebelum = snap_payment_db.get_transaksi_terkini_untuk_pos(pos['id'])
    assert snap_sebelum['status'] in (snap_payment_db.STATUS_CREATED, snap_payment_db.STATUS_PENDING)

    hasil = pos_db.batalkan_pos(pos['id'])
    assert hasil['status'] == 'batal'
    snap_sesudah = snap_payment_db.get_transaksi_terkini_untuk_pos(pos['id'])
    assert snap_sesudah['status'] == snap_payment_db.STATUS_CANCELLED

    # Idempotent -- panggil lagi aman, tidak error, tetap batal.
    hasil2 = pos_db.batalkan_pos(pos['id'])
    assert hasil2['status'] == 'batal'


def test_batalkan_pos_tidak_menimpa_snap_yang_sudah_paid(single_tenant, monkeypatch):
    """Race jarang: webhook PAID menang lebih dulu menandai snap PAID
    SEBELUM pos_transaksi sempat ikut ditandai 'lunas' (jendela sempit
    antara DUA update terpisah) -- batalkan_pos() TIDAK BOLEH menimpa
    status PAID itu jadi CANCELLED. Dijamin oleh snap_payment_db.
    update_status() SENDIRI (lihat STATUS_FINAL) -- bukan guard tambahan
    di batalkan_pos()."""
    tenant = single_tenant['tenant_id']
    barber = db.add_barber('BatalRace', tenant_id=tenant)
    service = db.add_service('BatalRace service', 50000, tenant_id=tenant)
    monkeypatch.setattr(pos_db.payment_provider_client, 'buat_transaksi',
                         lambda *a, **kw: {'qr_url': 'https://example.test/qr.png'})

    pos = pos_db.buat_transaksi(
        tenant, jasa_items=[{'barber_id': barber, 'service_ids': [service], 'tips': 0}],
        metode_pembayaran='gateway', channel='qris',
    )
    snap = snap_payment_db.get_transaksi_terkini_untuk_pos(pos['id'])
    snap_payment_db.update_status(snap['id'], snap_payment_db.STATUS_PAID, sumber='webhook')

    hasil = pos_db.batalkan_pos(pos['id'])
    assert hasil['status'] == 'batal'  # pos_transaksi tetap ditandai batal (CAS lokal menang)
    snap_sesudah = snap_payment_db.get_transaksi_terkini_untuk_pos(pos['id'])
    assert snap_sesudah['status'] == snap_payment_db.STATUS_PAID  # TAPI snap TIDAK ditimpa CANCELLED


def _mundurkan_created_at_snap(snap_id, menit):
    with pos_db.get_conn() as conn:
        baru = (datetime.now() - timedelta(minutes=menit)).isoformat(timespec='seconds')
        conn.execute('UPDATE snap_payment_transactions SET created_at = ? WHERE id = ?', (baru, snap_id))


def test_batalkan_pos_gateway_kedaluwarsa_lazy_sweep(single_tenant, monkeypatch):
    """PERMINTAAN Owner (antisipasi Kasir klik Batalkan/pindah tab/pindah
    menu lain saat Payment Gateway POS belum dibayar customer, transaksinya
    ditinggal begitu saja): transaksi gateway POS yang sudah lewat
    GATEWAY_EXPIRE_MENIT & masih 'menunggu' harus ikut dibatalkan begitu
    fungsi lazy-sweep dipanggil -- pola SAMA PERSIS booking_db.py::
    batalkan_booking_gateway_kedaluwarsa()."""
    tenant = single_tenant['tenant_id']
    barber = db.add_barber('Kedaluwarsa', tenant_id=tenant)
    service = db.add_service('Kedaluwarsa service', 50000, tenant_id=tenant)
    monkeypatch.setattr(pos_db.payment_provider_client, 'buat_transaksi',
                         lambda *a, **kw: {'qr_url': 'https://example.test/qr.png'})

    # Transaksi "lama" -- dibuat, lalu created_at snap-nya dimundurkan 16
    # menit (lewat GATEWAY_EXPIRE_MENIT=15). BELUM ada checkout lain yang
    # dibuat sesudahnya, jadi ini murni menguji pemanggilan EKSPLISIT.
    pos_lama = pos_db.buat_transaksi(
        tenant, jasa_items=[{'barber_id': barber, 'service_ids': [service], 'tips': 0}],
        metode_pembayaran='gateway', channel='qris',
    )
    snap_lama = snap_payment_db.get_transaksi_terkini_untuk_pos(pos_lama['id'])
    _mundurkan_created_at_snap(snap_lama['id'], pos_db.GATEWAY_EXPIRE_MENIT + 1)

    jumlah = pos_db.batalkan_pos_gateway_kedaluwarsa(tenant_id=tenant)
    assert jumlah == 1
    assert pos_db.get_pos_transaksi(pos_lama['id'])['status'] == 'batal'
    snap_lama_sesudah = snap_payment_db.get_transaksi_terkini_untuk_pos(pos_lama['id'])
    assert snap_lama_sesudah['status'] == snap_payment_db.STATUS_EXPIRED

    # Transaksi "baru" -- BELUM lewat 15 menit, TIDAK boleh ikut tersapu.
    pos_baru = pos_db.buat_transaksi(
        tenant, jasa_items=[{'barber_id': barber, 'service_ids': [service], 'tips': 0}],
        metode_pembayaran='gateway', channel='qris',
    )
    assert pos_db.get_pos_transaksi(pos_baru['id'])['status'] == 'menunggu'
    snap_baru = snap_payment_db.get_transaksi_terkini_untuk_pos(pos_baru['id'])
    assert snap_baru['status'] in (snap_payment_db.STATUS_CREATED, snap_payment_db.STATUS_PENDING)

    # Sekarang mundurkan pos_baru juga, lalu buat checkout LAIN (metode
    # cash) -- buat_transaksi() SENDIRI memanggil sweep ini di awal (titik
    # pemicu pertama), jadi pos_baru harus ikut terbersihkan TANPA perlu
    # memanggil fungsi sweep-nya secara eksplisit lagi.
    _mundurkan_created_at_snap(snap_baru['id'], pos_db.GATEWAY_EXPIRE_MENIT + 1)
    pos_db.buat_transaksi(
        tenant, jasa_items=[{'barber_id': barber, 'service_ids': [service], 'tips': 0}],
        metode_pembayaran='cash',
    )
    assert pos_db.get_pos_transaksi(pos_baru['id'])['status'] == 'batal'


def _id_terakhir(tenant_id):
    with pos_db.get_conn() as conn:
        row = conn.execute(
            'SELECT id FROM pos_transaksi WHERE tenant_id = ? ORDER BY id DESC LIMIT 1', (tenant_id,)
        ).fetchone()
    return row['id']
