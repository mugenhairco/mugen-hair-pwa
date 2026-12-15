"""test_live_chat_status_dibaca.py -- BUGFIX (audit lanjutan -- membuka
thread Live Chat di Rivoir tidak menghilangkan badge unread kalau belum
dibalas): routers/live_chat.py::ambil_thread() (GET /api/live-chat/pesan/
{nomor_wa}) SEBELUMNYA hanya memanggil live_chat_db.tandai_dibuka() (per-
pesan, dipakai hapus_gambar_sudah_dibaca() untuk retensi) -- TIDAK PERNAH
menyentuh live_chat_kontak_meta.dibaca_hingga_waktu, field yang SUNGGUHAN
dipakai list_kontak() menghitung `belum_dibuka`. Staff membuka thread
tanpa membalas TIDAK PERNAH menghilangkan badge unread-nya. SEKARANG
ambil_thread() JUGA memanggil tandai_dibaca_wa_asli() (reuse fungsi yang
sama dipakai event "sudah dibaca" WhatsApp asli/linked-device) -- status
tersimpan di database (live_chat_kontak_meta), bukan cuma di frontend,
jadi bertahan lintas reload/buka-ulang Live Chat."""

import time

import live_chat_db


def _belum_dibuka(tenant_id: int, nomor_wa: str) -> int:
    kontak = next((k for k in live_chat_db.list_kontak(tenant_id) if k["nomor_wa"] == nomor_wa), None)
    assert kontak is not None, f"Kontak {nomor_wa} tidak ditemukan di list_kontak()"
    return kontak["belum_dibuka"]


def test_buka_thread_tanpa_balas_menghilangkan_badge_unread(single_tenant):
    """Temuan Owner: klik/buka pesan masuk harus langsung menandai sudah
    dibaca & badge unread langsung hilang, MESKIPUN pesan itu tidak
    dibalas sama sekali."""
    client, tenant_id, headers = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    nomor = "081234500001"
    live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Budi", "Halo, ada promo?")

    assert _belum_dibuka(tenant_id, nomor) == 1  # baseline: belum dibaca sama sekali

    r = client.get(f"/api/live-chat/pesan/{nomor}", headers=headers)
    assert r.status_code == 200

    # TIDAK ADA balasan 'keluar' sama sekali -- badge harus TETAP hilang
    # murni karena thread-nya dibuka.
    assert _belum_dibuka(tenant_id, nomor) == 0


def test_status_dibaca_tersimpan_di_backend_bertahan_lintas_pemanggilan_ulang(single_tenant):
    """Temuan Owner: status terbaca WAJIB tersimpan di backend/database,
    bukan cuma state frontend -- disimulasikan dengan memanggil
    list_kontak() lagi dari awal (pola SAMA seperti reload halaman/buka
    ulang Live Chat, yang SELALU fetch ulang dari server, bukan dari
    cache apa pun)."""
    client, tenant_id, headers = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    nomor = "081234500002"
    live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Rina", "Jadwal besok masih ada?")

    r = client.get(f"/api/live-chat/pesan/{nomor}", headers=headers)
    assert r.status_code == 200
    assert _belum_dibuka(tenant_id, nomor) == 0

    # "Reload"/"buka lagi" -- list_kontak() dipanggil FRESH dari database,
    # tanpa ada state session/frontend apa pun yang ikut dibawa.
    assert _belum_dibuka(tenant_id, nomor) == 0
    assert _belum_dibuka(tenant_id, nomor) == 0  # dipanggil berkali-kali, hasilnya tetap konsisten (bukan efek samping sekali pakai)


def test_pesan_masuk_baru_setelah_dibaca_tetap_terdeteksi_belum_dibuka(single_tenant):
    """Pastikan perbaikan ini TIDAK menandai pesan yang BELUM ADA sebagai
    sudah dibaca -- pesan baru yang masuk SETELAH thread dibuka harus
    tetap terhitung belum dibaca (bukan ikut "dibaca" gara-gara timestamp
    dibaca_hingga_waktu yang terlalu longgar mencakup pesan di masa
    depan)."""
    client, tenant_id, headers = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    nomor = "081234500003"
    live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Dedi", "Halo")

    r = client.get(f"/api/live-chat/pesan/{nomor}", headers=headers)
    assert r.status_code == 200
    assert _belum_dibuka(tenant_id, nomor) == 0

    # waktu_wa_epoch dipaksa beberapa detik di masa depan -- murni supaya
    # presisi detik dibaca_hingga_waktu/waktu pesan tidak kebetulan bentrok
    # di detik yang SAMA (test berjalan sangat cepat), BUKAN mengubah
    # perilaku produksi apa pun.
    live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Dedi", "Masih ada ya mas?",
                                          waktu_wa_epoch=int(time.time()) + 5)

    assert _belum_dibuka(tenant_id, nomor) == 1


def test_buka_thread_tidak_mengubah_isi_pesan_atau_logika_kirim(single_tenant):
    """Pastikan perbaikan status dibaca TIDAK mengubah isi/urutan pesan
    yang dikembalikan endpoint ini -- cakupan perbaikan murni status
    dibaca, bukan logika pengiriman/penerimaan pesan."""
    client, tenant_id, headers = single_tenant["client"], single_tenant["tenant_id"], single_tenant["headers"]
    nomor = "081234500004"
    live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Sari", "Pesan pertama")
    live_chat_db.simpan_pesan_teks_masuk(tenant_id, nomor, "Sari", "Pesan kedua")

    r = client.get(f"/api/live-chat/pesan/{nomor}", headers=headers)
    assert r.status_code == 200
    isi = [p["isi_teks"] for p in r.json()]
    assert isi == ["Pesan pertama", "Pesan kedua"]
