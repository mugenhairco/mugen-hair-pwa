"""test_live_chat_status_kirim.py -- FITUR BARU Status Kirim ala WhatsApp (Tahap 2A,
PERMINTAAN Owner): centang 1 (terkirim) -> centang 2 (diterima) -> centang 2 biru (dibaca).

Cakupan (penyambung backend; tampilan ikon di widget dikerjakan di Tahap 2B):
* live_chat_db.update_status_kirim(): hanya NAIK (terkirim < diterima < dibaca), terisolasi
  per tenant, hanya pesan KELUAR, id tak dikenal diabaikan, status tak valid ditolak;
* list_pesan_thread(): pesan keluar membawa `status_kirim` (default 'terkirim'), pesan masuk None;
* POST /api/internal/baileys/ack/{tenant_id}: wajib secret internal, memperbarui status;
* POST /api/live-chat/kirim/{nomor}: balasan membawa `id` pesan yang baru disimpan.
"""

import pytest
from fastapi import HTTPException

import live_chat_baileys_db
import live_chat_db
from routers import live_chat as router_live_chat
from routers import live_chat_baileys
from routers.live_chat_baileys import AckBody

NOMOR = "6281234567890"


def _status(tenant_id: int, pesan_id: int):
    return next(p["status_kirim"] for p in live_chat_db.list_pesan_thread(tenant_id, NOMOR) if p["id"] == pesan_id)


def test_pesan_keluar_baru_berstatus_terkirim_dan_pesan_masuk_tanpa_status(single_tenant):
    t = single_tenant["tenant_id"]
    keluar = live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-1")
    masuk = live_chat_db.simpan_pesan_teks_masuk(t, NOMOR, "Budi", "iya")
    thread = {p["id"]: p for p in live_chat_db.list_pesan_thread(t, NOMOR)}
    assert thread[keluar]["status_kirim"] == "terkirim"
    assert thread[masuk]["status_kirim"] is None


def test_status_hanya_boleh_naik(single_tenant):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-2")

    assert live_chat_db.update_status_kirim(t, ["WAID-2"], "diterima") == 1
    assert _status(t, pid) == "diterima"
    assert live_chat_db.update_status_kirim(t, ["WAID-2"], "dibaca") == 1
    assert _status(t, pid) == "dibaca"

    # ack "diterima" yang terlambat TIDAK menurunkan pesan yang sudah dibaca
    assert live_chat_db.update_status_kirim(t, ["WAID-2"], "diterima") == 0
    assert _status(t, pid) == "dibaca"
    # mengulang status yang sama = tidak ada perubahan
    assert live_chat_db.update_status_kirim(t, ["WAID-2"], "dibaca") == 0


def test_dibaca_langsung_dari_terkirim_boleh_melompati_diterima(single_tenant):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-3")
    assert live_chat_db.update_status_kirim(t, ["WAID-3"], "dibaca") == 1
    assert _status(t, pid) == "dibaca"


def test_status_tidak_valid_id_kosong_dan_id_tak_dikenal_diabaikan(single_tenant):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-4")
    assert live_chat_db.update_status_kirim(t, ["WAID-4"], "terkirim") == 0   # bukan status ack yang valid
    assert live_chat_db.update_status_kirim(t, ["WAID-4"], "gagal") == 0
    assert live_chat_db.update_status_kirim(t, [], "dibaca") == 0
    assert live_chat_db.update_status_kirim(t, ["", None, 5], "dibaca") == 0
    assert live_chat_db.update_status_kirim(t, ["TIDAK-ADA"], "dibaca") == 0
    assert _status(t, pid) == "terkirim"


def test_pesan_masuk_tidak_disentuh_walau_id_cocok(single_tenant):
    t = single_tenant["tenant_id"]
    live_chat_db.simpan_pesan_teks_masuk(t, NOMOR, "Budi", "halo", baileys_msg_id="WAID-5")
    assert live_chat_db.update_status_kirim(t, ["WAID-5"], "dibaca") == 0


def test_isolasi_tenant_ack_tenant_lain_tidak_mengubah(single_tenant):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-6")
    assert live_chat_db.update_status_kirim(t + 999, ["WAID-6"], "dibaca") == 0
    assert _status(t, pid) == "terkirim"


def test_endpoint_ack_butuh_secret_dan_memperbarui_status(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    pid = live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-7")
    body = AckBody(baileys_msg_ids=["WAID-7"], status="diterima", raw='{"receipt_type":"delivered"}')

    with pytest.raises(HTTPException) as e:
        live_chat_baileys.lapor_ack(t, body, x_baileys_secret="salah")
    assert e.value.status_code == 403
    assert _status(t, pid) == "terkirim"

    hasil = live_chat_baileys.lapor_ack(t, body, x_baileys_secret="rahasia-test")
    assert hasil == {"ok": True, "diperbarui": 1}
    assert _status(t, pid) == "diterima"


def test_ackbody_menolak_status_lain():
    with pytest.raises(Exception):
        AckBody(baileys_msg_ids=["X"], status="terkirim")


def test_kirim_balasan_mengembalikan_id_pesan(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tenant_id: True)
    monkeypatch.setattr(router_live_chat, "kirim_pesan_lewat_baileys", lambda *a, **k: "WAID-8")
    r = single_tenant["client"].post(f"/api/live-chat/kirim/{NOMOR}", json={"pesan": "halo"}, headers=single_tenant["headers"])
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    pesan = next(p for p in live_chat_db.list_pesan_thread(t, NOMOR) if p["id"] == body["id"])
    assert pesan["isi_teks"] == "halo" and pesan["status_kirim"] == "terkirim"


# ---- Tahap 2B: kabar langsung ke desktop (SSE) + ack yang tiba sebelum pesannya tersimpan ----

import desktop_stream  # noqa: E402


def _catat_publish(monkeypatch):
    dicatat = []
    monkeypatch.setattr(desktop_stream, "publish", lambda tenant_id, roles, event: dicatat.append((tenant_id, roles, event)) or 1)
    return dicatat


def test_ack_memicu_kabar_langsung_ke_desktop_dengan_id_nomor_dan_status(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    dicatat = _catat_publish(monkeypatch)
    pid = live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-10")

    live_chat_baileys.lapor_ack(t, AckBody(baileys_msg_ids=["WAID-10"], status="dibaca"), x_baileys_secret="rahasia-test")

    assert len(dicatat) == 1
    tenant_id, roles, event = dicatat[0]
    assert tenant_id == t and roles == ["admin", "staff"]
    assert event == {"type": "live-chat-status", "pesan": [{"id": pid, "nomor_wa": NOMOR, "status": "dibaca"}]}


def test_ack_tanpa_perubahan_tidak_memicu_kabar(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    dicatat = _catat_publish(monkeypatch)
    live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-11")
    live_chat_baileys.lapor_ack(t, AckBody(baileys_msg_ids=["WAID-11"], status="dibaca"), x_baileys_secret="rahasia-test")
    dicatat.clear()
    # "diterima" yang terlambat setelah "dibaca" -> tidak ada perubahan, tidak ada kabar
    live_chat_baileys.lapor_ack(t, AckBody(baileys_msg_ids=["WAID-11"], status="diterima"), x_baileys_secret="rahasia-test")
    # id tak dikenal -> tidak ada kabar
    live_chat_baileys.lapor_ack(t, AckBody(baileys_msg_ids=["TIDAK-ADA"], status="dibaca"), x_baileys_secret="rahasia-test")
    assert dicatat == []


def test_ack_yang_tiba_sebelum_pesan_tersimpan_diterapkan_saat_disimpan(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    _catat_publish(monkeypatch)
    # ack tiba DULU (barisnya belum ada)
    hasil = live_chat_baileys.lapor_ack(t, AckBody(baileys_msg_ids=["WAID-12"], status="diterima"), x_baileys_secret="rahasia-test")
    assert hasil["diperbarui"] == 0
    # lalu pesannya baru disimpan -> langsung berstatus 'diterima', bukan 'terkirim'
    pid = live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-12")
    assert _status(t, pid) == "diterima"
    # titipan hanya berlaku sekali
    assert live_chat_db.ambil_ack_tertunda(t, "WAID-12") is None


def test_ack_tertunda_ambil_status_tertinggi_terisolasi_tenant_dan_kedaluwarsa(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    live_chat_db.catat_ack_tertunda(t, "WAID-13", "dibaca")
    live_chat_db.catat_ack_tertunda(t, "WAID-13", "diterima")   # tidak menurunkan
    assert live_chat_db.ambil_ack_tertunda(t + 1, "WAID-13") is None   # tenant lain tidak bisa ambil
    assert live_chat_db.ambil_ack_tertunda(t, "WAID-13") == "dibaca"

    live_chat_db.catat_ack_tertunda(t, "WAID-14", "diterima")
    asli = live_chat_db.time.monotonic
    monkeypatch.setattr(live_chat_db.time, "monotonic", lambda: asli() + live_chat_db._ACK_TERTUNDA_TTL_DETIK + 5)
    assert live_chat_db.ambil_ack_tertunda(t, "WAID-14") is None   # kedaluwarsa

    live_chat_db.catat_ack_tertunda(t, "WAID-15", "terkirim")   # status tidak valid diabaikan
    assert live_chat_db.ambil_ack_tertunda(t, "WAID-15") is None


def test_kirim_balasan_mengembalikan_status_terkini_termasuk_ack_yang_sudah_tiba(single_tenant, monkeypatch):
    t = single_tenant["tenant_id"]
    monkeypatch.setattr(live_chat_baileys, "_INTERNAL_SECRET", "rahasia-test")
    monkeypatch.setattr(live_chat_baileys_db, "kirim_terpasang", lambda tenant_id: True)
    monkeypatch.setattr(router_live_chat, "kirim_pesan_lewat_baileys", lambda *a, **k: "WAID-16")
    _catat_publish(monkeypatch)
    # ack "diterima" tiba sebelum balasan kirim selesai menyimpan
    live_chat_baileys.lapor_ack(t, AckBody(baileys_msg_ids=["WAID-16"], status="diterima"), x_baileys_secret="rahasia-test")
    r = single_tenant["client"].post(f"/api/live-chat/kirim/{NOMOR}", json={"pesan": "halo"}, headers=single_tenant["headers"])
    assert r.status_code == 200
    assert r.json()["status_kirim"] == "diterima"


def test_get_status_kirim_terisolasi_tenant(single_tenant):
    t = single_tenant["tenant_id"]
    pid = live_chat_db.simpan_pesan_teks_keluar(t, NOMOR, "halo", "WAID-17")
    live_chat_db.update_status_kirim(t, ["WAID-17"], "dibaca")
    assert live_chat_db.get_status_kirim(t, pid) == "dibaca"
    assert live_chat_db.get_status_kirim(t + 999, pid) == "terkirim"   # bukan milik tenant itu -> default
