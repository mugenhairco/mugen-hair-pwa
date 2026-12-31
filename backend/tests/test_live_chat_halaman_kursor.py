"""test_live_chat_halaman_kursor.py -- OPTIMASI Live Chat ala WhatsApp (PERMINTAAN Owner):

GET /api/live-chat/pesan/{nomor_wa} sekarang punya parameter OPSIONAL (limit / sebelum_id / setelah_id / ids_cek /
tandai_dibaca) supaya widget cukup memuat 10 pesan terbaru, 20 pesan lama saat scroll ke atas, dan HANYA pesan baru
saat sinkron inkremental -- TANPA mengubah perilaku lama (tanpa parameter = list 200 pesan terbaru, dipakai halaman
penuh Inbox). list_kontak() juga diganti dari pola N+1 ke 3 query total -- hasilnya harus identik.
"""

import live_chat_db
from database import get_conn


def _isi_pesan(tenant_id, nomor, jumlah, awal=1):
    """Simpan `jumlah` pesan masuk berurutan; return daftar id-nya (naik)."""
    return [live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Budi", f"pesan {i}") for i in range(awal, awal + jumlah)]


def _get(client, headers, nomor, **params):
    r = client.get(f"/api/live-chat/pesan/{nomor}", params=params, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def test_tanpa_parameter_perilaku_lama_berupa_list(single_tenant):
    c, t, h = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    ids = _isi_pesan(t, "081200000001", 12)
    data = _get(c, h, "081200000001")
    assert isinstance(data, list)
    assert [p["id"] for p in data] == ids


def test_muat_awal_10_terbaru_lalu_scroll_ke_atas_20_20(single_tenant):
    c, t, h = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    nomor = "081200000002"
    ids = _isi_pesan(t, nomor, 55)

    awal = _get(c, h, nomor, limit=10)
    assert [p["id"] for p in awal["pesan"]] == ids[-10:]  # 10 terbaru, urut lama -> baru
    assert awal["ada_lebih_lama"] is True

    hal2 = _get(c, h, nomor, sebelum_id=awal["pesan"][0]["id"], limit=20, tandai_dibaca="false")
    assert [p["id"] for p in hal2["pesan"]] == ids[-30:-10]
    assert hal2["ada_lebih_lama"] is True

    hal3 = _get(c, h, nomor, sebelum_id=hal2["pesan"][0]["id"], limit=20, tandai_dibaca="false")
    assert [p["id"] for p in hal3["pesan"]] == ids[-50:-30]

    hal4 = _get(c, h, nomor, sebelum_id=hal3["pesan"][0]["id"], limit=20, tandai_dibaca="false")
    assert [p["id"] for p in hal4["pesan"]] == ids[:5]  # sisa
    assert hal4["ada_lebih_lama"] is False

    semua = hal4["pesan"] + hal3["pesan"] + hal2["pesan"] + awal["pesan"]
    assert [p["id"] for p in semua] == ids  # tidak ada yang hilang / dobel / salah urut


def test_thread_kurang_dari_10_menampilkan_semua(single_tenant):
    c, t, h = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    ids = _isi_pesan(t, "081200000003", 4)
    data = _get(c, h, "081200000003", limit=10)
    assert [p["id"] for p in data["pesan"]] == ids
    assert data["ada_lebih_lama"] is False


def test_setelah_id_hanya_mengembalikan_pesan_baru(single_tenant):
    c, t, h = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    nomor = "081200000004"
    ids = _isi_pesan(t, nomor, 10)

    kosong = _get(c, h, nomor, setelah_id=ids[-1])
    assert kosong["pesan"] == []

    baru = _isi_pesan(t, nomor, 3, awal=11)
    data = _get(c, h, nomor, setelah_id=ids[-1])
    assert [p["id"] for p in data["pesan"]] == baru  # HANYA 3 pesan baru, 10 lama tidak ikut
    assert data["ada_lebih_baru"] is False


def test_setelah_id_pesan_keluar_ikut_dan_status_default_terkirim(single_tenant):
    c, t, h = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    nomor = "081200000005"
    ids = _isi_pesan(t, nomor, 2)
    keluar = live_chat_db.simpan_pesan_teks_keluar(t, nomor, "Halo kak", "BAILEYS-1")
    data = _get(c, h, nomor, setelah_id=ids[-1])
    assert [p["id"] for p in data["pesan"]] == [keluar]
    assert data["pesan"][0]["arah"] == "keluar"
    assert data["pesan"][0]["status_kirim"] in ("terkirim", "menunggu", "diterima", "dibaca")


def _belum_dibuka(tenant_id, nomor):
    return next(k for k in live_chat_db.list_kontak(tenant_id) if k["nomor_wa"] == nomor)["belum_dibuka"]


def test_tandai_dibaca_false_tidak_menghapus_badge_dan_default_menghapus(single_tenant):
    c, t, h = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    nomor = "081200000006"
    ids = _isi_pesan(t, nomor, 3)
    assert _belum_dibuka(t, nomor) == 3

    _get(c, h, nomor, sebelum_id=ids[-1] + 1, limit=2, tandai_dibaca="false")
    assert _belum_dibuka(t, nomor) == 3  # sinkron latar belakang/scroll TIDAK menandai dibaca

    _get(c, h, nomor, setelah_id=ids[0])  # default tandai_dibaca=true (thread sedang dibuka)
    assert _belum_dibuka(t, nomor) == 0


def test_ids_cek_mengembalikan_status_dan_daftar_hilang(single_tenant):
    c, t, h = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    nomor = "081200000007"
    masuk = _isi_pesan(t, nomor, 2)
    keluar = live_chat_db.simpan_pesan_teks_keluar(t, nomor, "Balasan", "BAILEYS-2")
    live_chat_db.update_status_kirim(t, ["BAILEYS-2"], "dibaca")
    with get_conn() as conn:  # simulasi retensi bulanan menghapus pesan pertama
        conn.execute("DELETE FROM live_chat_pesan WHERE id = ?", (masuk[0],))

    data = _get(c, h, nomor, setelah_id=keluar, ids_cek=",".join(str(i) for i in [masuk[0], masuk[1], keluar]),
                tandai_dibaca="false")
    status = {s["id"]: s for s in data["status"]}
    assert status[keluar]["status_kirim"] == "dibaca"
    assert status[masuk[1]]["status_kirim"] is None  # pesan masuk tidak punya status kirim
    assert data["hilang"] == [masuk[0]]


def test_parameter_tidak_valid_ditolak(single_tenant):
    c, h = single_tenant["client"], single_tenant["headers"]
    assert c.get("/api/live-chat/pesan/081200000008", params={"limit": 0}, headers=h).status_code == 422
    assert c.get("/api/live-chat/pesan/081200000008", params={"limit": 9999}, headers=h).status_code == 422


def test_isolasi_tenant_halaman_dan_ids_cek(two_tenants):
    c = two_tenants["client"]
    ta, ha, hb = two_tenants["tenant_a"], two_tenants["headers_a"], two_tenants["headers_b"]
    nomor = "081200000009"
    ids = _isi_pesan(ta, nomor, 5)

    # Tenant B meminta nomor yang sama: tidak melihat satu pun pesan tenant A.
    data_b = _get(c, hb, nomor, limit=10, ids_cek=",".join(str(i) for i in ids))
    assert data_b["pesan"] == []
    assert data_b["status"] == []
    assert data_b["hilang"] == ids  # id milik tenant A dianggap "tidak ada" bagi B (tidak bocor)

    data_a = _get(c, ha, nomor, limit=10)
    assert [p["id"] for p in data_a["pesan"]] == ids


def test_list_kontak_satu_entri_per_nomor_dan_hitung_belum_dibuka(single_tenant):
    t = single_tenant["tenant_id"]
    nomor = "081200000010"
    with get_conn() as conn:  # dua pesan dengan waktu PERSIS sama (dulu bisa memunculkan kontak dobel)
        for isi in ("a", "b"):
            conn.execute(
                "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, jenis, isi_teks, waktu) "
                "VALUES (?, 'masuk', ?, 'teks', ?, '2026-12-01T10:00:00+07:00')", (t, nomor, isi))
    kontak = [k for k in live_chat_db.list_kontak(t) if k["nomor_wa"] == nomor]
    assert len(kontak) == 1
    assert kontak[0]["belum_dibuka"] == 2

    # Balasan 'keluar' lebih baru menutup hitungan; pesan masuk sesudahnya dihitung lagi.
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, jenis, isi_teks, waktu) "
            "VALUES (?, 'keluar', ?, 'teks', 'ok', '2026-12-01T11:00:00+07:00')", (t, nomor))
        conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, jenis, isi_teks, waktu) "
            "VALUES (?, 'masuk', ?, 'teks', 'lagi', '2026-12-01T12:00:00+07:00')", (t, nomor))
    kontak = next(k for k in live_chat_db.list_kontak(t) if k["nomor_wa"] == nomor)
    assert kontak["belum_dibuka"] == 1
    assert kontak["preview"] == "lagi"
