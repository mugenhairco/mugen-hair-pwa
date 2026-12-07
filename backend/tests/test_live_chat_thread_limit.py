"""test_live_chat_thread_limit.py — BUGFIX list_pesan_thread() (laporan
Owner: pesan baru terkirim muncul di preview daftar kontak tapi TIDAK
muncul di isi thread sama sekali, walau dibuka ulang berkali-kali).

Akar masalah: query SEBELUMNYA ORDER BY waktu ASC LIMIT -- untuk kontak
yang riwayatnya SUDAH LEBIH dari `limit` pesan (dikonfirmasi lewat kasus
nyata produksi: kontak dengan 231 pesan, limit default 200), itu mengambil
`limit` pesan TERLAMA, bukan terbaru -- pesan baru yang terus bertambah di
atas `limit` jadi TIDAK PERNAH ikut terambil sama sekali. Test di sini
memastikan pesan TERBARU yang selalu ikut terambil, dan urutan tampil
tetap kronologis (lama -> baru)."""

from datetime import datetime, timedelta

import live_chat_db
from live_chat_db import WIB


def _insert_pesan(tenant_id, nomor_wa, isi_teks, waktu, arah="masuk"):
    with live_chat_db.get_conn() as conn:
        conn.execute(
            "INSERT INTO live_chat_pesan (tenant_id, arah, nomor_wa, jenis, isi_teks, waktu) "
            "VALUES (?, ?, ?, 'teks', ?, ?)",
            (tenant_id, arah, nomor_wa, isi_teks, waktu),
        )


def test_list_pesan_thread_pesan_terbaru_tetap_ikut_saat_riwayat_lebih_dari_limit(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    nomor_wa = "6287777777777"
    mulai = datetime.now(WIB) - timedelta(days=1)

    # 205 pesan (melebihi limit default 200), berurutan menaik 1 menit
    # sekali supaya ORDER BY waktu tidak ambigu.
    total_pesan = 205
    for i in range(total_pesan):
        waktu = (mulai + timedelta(minutes=i)).isoformat(timespec="seconds")
        _insert_pesan(tenant_id, nomor_wa, f"pesan-{i:04d}", waktu)

    hasil = live_chat_db.list_pesan_thread(tenant_id, nomor_wa, limit=200)

    # Pesan paling baru (index 204, dikirim TERAKHIR) WAJIB ikut -- ini
    # yang sebelumnya hilang total pada kasus nyata.
    assert hasil[-1]["isi_teks"] == "pesan-0204"
    # Hanya 200 pesan TERBARU yang diambil (bukan 200 TERLAMA) -- 5 pesan
    # paling lama (index 0-4) sengaja terpotong.
    assert len(hasil) == 200
    assert hasil[0]["isi_teks"] == "pesan-0005"
    # Urutan tampil tetap kronologis menaik (lama -> baru), BUKAN urutan
    # terbalik -- frontend menampilkan bubble apa adanya sesuai urutan ini.
    isi_berurutan = [p["isi_teks"] for p in hasil]
    assert isi_berurutan == sorted(isi_berurutan)


def test_list_pesan_thread_riwayat_di_bawah_limit_tidak_berubah(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    nomor_wa = "6288888888888"
    mulai = datetime.now(WIB) - timedelta(hours=1)

    for i in range(5):
        waktu = (mulai + timedelta(minutes=i)).isoformat(timespec="seconds")
        _insert_pesan(tenant_id, nomor_wa, f"pesan-{i}", waktu)

    hasil = live_chat_db.list_pesan_thread(tenant_id, nomor_wa, limit=200)

    assert len(hasil) == 5
    assert [p["isi_teks"] for p in hasil] == ["pesan-0", "pesan-1", "pesan-2", "pesan-3", "pesan-4"]
