"""test_live_chat_baileys_status.py -- BUGFIX (laporan Owner: QR Live Chat
yang tidak discan membuat status macet permanen di "menunggu_scan", tombol
"Hubungkan WhatsApp Toko" tidak pernah muncul lagi di frontend):

baileys-service (index.js::_pollSampaiTersambung) HANYA mencoba sampai
koneksi berhasil selama ~2 menit (PERCOBAAN_MAKS=60 x interval 2 detik)
lalu berhenti diam-diam TANPA PERNAH melapor balik status "gagal" ke
backend Python ini -- baris di tabel live_chat_baileys_sesi tertinggal
SELAMANYA di "menunggu_scan" dengan QR yang sudah pasti kedaluwarsa di
sisi WhatsApp (dikonfirmasi lewat data produksi: tenant "gentlemen" macet
di menunggu_scan lebih dari 1 jam).

Cakupan: live_chat_baileys_db.get_status() menganggap "menunggu_scan" yang
sudah lebih lama dari _MENUNGGU_SCAN_KEDALUWARSA_DETIK sebagai
"belum_terhubung" (read-time, TIDAK menulis ulang baris)."""

from datetime import datetime, timedelta

import live_chat_baileys_db


def _set_updated_at(tenant_id, waktu_iso):
    with live_chat_baileys_db.get_conn() as conn:
        conn.execute(
            "UPDATE live_chat_baileys_sesi SET updated_at = ? WHERE tenant_id = ?",
            (waktu_iso, tenant_id),
        )


def test_menunggu_scan_baru_tetap_menunggu_scan_dengan_qr_utuh(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    live_chat_baileys_db.set_qr(tenant_id, qr_image_base64="ABCDEF")

    hasil = live_chat_baileys_db.get_status(tenant_id)

    assert hasil["status"] == live_chat_baileys_db.STATUS_MENUNGGU_SCAN
    assert hasil["qr_image_base64"] == "ABCDEF"


def test_menunggu_scan_kedaluwarsa_dianggap_belum_terhubung(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    live_chat_baileys_db.set_qr(tenant_id, qr_image_base64="ABCDEF")
    # Mundurkan updated_at melewati batas kedaluwarsa (lihat
    # _MENUNGGU_SCAN_KEDALUWARSA_DETIK) -- simulasikan baileys-service
    # sudah lama berhenti mencoba tanpa pernah melapor balik.
    waktu_lama = (datetime.now() - timedelta(
        seconds=live_chat_baileys_db._MENUNGGU_SCAN_KEDALUWARSA_DETIK + 30,
    )).isoformat(timespec="seconds")
    _set_updated_at(tenant_id, waktu_lama)

    hasil = live_chat_baileys_db.get_status(tenant_id)

    assert hasil["status"] == live_chat_baileys_db.STATUS_BELUM_TERHUBUNG
    assert hasil["qr_image_base64"] is None
    assert hasil["qr_data"] is None


def test_menunggu_scan_belum_kedaluwarsa_tidak_terpengaruh(single_tenant):
    """Batas aman -- menunggu_scan yang masih di DALAM jendela ~2 menit
    percobaan baileys-service TIDAK BOLEH keliru dianggap kedaluwarsa
    (akan memutus pengguna yang sedang genuinely dalam proses scan)."""
    tenant_id = single_tenant["tenant_id"]
    live_chat_baileys_db.set_qr(tenant_id, qr_image_base64="ABCDEF")
    waktu_baru = (datetime.now() - timedelta(
        seconds=live_chat_baileys_db._MENUNGGU_SCAN_KEDALUWARSA_DETIK - 30,
    )).isoformat(timespec="seconds")
    _set_updated_at(tenant_id, waktu_baru)

    hasil = live_chat_baileys_db.get_status(tenant_id)

    assert hasil["status"] == live_chat_baileys_db.STATUS_MENUNGGU_SCAN
    assert hasil["qr_image_base64"] == "ABCDEF"


def test_tersambung_tidak_pernah_dianggap_kedaluwarsa(single_tenant):
    """Pengecekan kedaluwarsa HANYA berlaku untuk status menunggu_scan --
    tenant yang genuinely sudah tersambung lama (updated_at tua) TIDAK
    BOLEH ikut dianggap belum_terhubung."""
    tenant_id = single_tenant["tenant_id"]
    live_chat_baileys_db.set_tersambung(tenant_id, "6281234567890")
    waktu_sangat_lama = (datetime.now() - timedelta(days=30)).isoformat(timespec="seconds")
    _set_updated_at(tenant_id, waktu_sangat_lama)

    hasil = live_chat_baileys_db.get_status(tenant_id)

    assert hasil["status"] == live_chat_baileys_db.STATUS_TERSAMBUNG
    assert hasil["nomor_tersambung"] == "6281234567890"
