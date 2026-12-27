"""
test_pdf_tampilan_baru.py — REDESIGN tampilan PDF (PERMINTAAN Owner, gambar
contoh 4 laporan: Rekap Detail, Rekap Periode (Ringkasan), Rekap Bulanan
Barber, Rekap Pengeluaran).

Murni tampilan -- angka/kolom TIDAK berubah (itu sudah dicover
test_maintenance_pdf_dan_urutan.py). Di sini diverifikasi lewat ISI TEKS PDF
& orientasi halaman (pypdf) bahwa kop baru (logo Rivoir + nama toko + judul
HURUF BESAR), kotak ringkasan, dan bar total tercetak.
"""

import io
import re

import database as db
import pengaturan_identitas
import pengeluaran_db
import laporan_pdf


def _baca(konten: bytes):
    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(konten))
    teks = re.sub(r"\s+", " ", "\n".join(p.extract_text() for p in reader.pages))
    return reader, teks


def _siapkan_transaksi(tenant_id):
    db.set_setting("persentase_komisi", "40", tenant_id=tenant_id)
    barber_id = db.add_barber("Budi", uang_harian=0, tenant_id=tenant_id)
    service_id = db.add_service("MT Dry Cut", 100000, tenant_id=tenant_id)
    db.tambah_transaksi("2026-07-01", barber_id, [{"service_id": service_id, "jumlah": 1}], tips=10000)
    return barber_id


def _cek_kop(teks, tenant_id):
    nama_toko = pengaturan_identitas.get_identitas(tenant_id=tenant_id)["nama_barbershop"]
    assert "Rivoir" in teks
    assert "Point of Sale" in teks
    assert nama_toko in teks  # nama toko tenant tetap tercetak di kop
    assert "Dicetak:" in teks and "Oleh: tester" in teks


def test_rekap_detail_kop_judul_dan_kotak_ringkasan_baru(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    _siapkan_transaksi(tenant_id)

    reader, teks = _baca(laporan_pdf.buat_pdf_rekap_transaksi(2026, 7, None, "tester", tenant_id=tenant_id))

    _cek_kop(teks, tenant_id)
    assert "REKAP DETAIL" in teks
    assert "Periode: 1 Jul 2026 \u2013 31 Jul 2026" in teks
    assert "Ringkasan Periode" in teks
    assert "Total Komisi Barber : Rp 40.000" in teks
    assert "Total Tips : Rp 10.000" in teks
    assert "Total Diterima Rp 50.000" in teks  # 40000 komisi + 10000 tips
    assert "01 Jul 2026" in teks  # format tanggal baru di tabel
    lebar, tinggi = (float(reader.pages[0].mediabox.width), float(reader.pages[0].mediabox.height))
    assert lebar > tinggi  # Rekap Detail tetap landscape


def test_rekap_periode_ringkasan_judul_dan_landscape(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    _siapkan_transaksi(tenant_id)

    reader, teks = _baca(laporan_pdf.buat_pdf_rekap_transaksi_ringkasan(2026, 7, None, "tester", tenant_id=tenant_id))

    _cek_kop(teks, tenant_id)
    assert "REKAP PERIODE (RINGKASAN)" in teks
    assert "Ringkasan Periode" in teks
    assert "Total Diterima Rp 50.000" in teks
    assert float(reader.pages[0].mediabox.width) > float(reader.pages[0].mediabox.height)


def test_rekap_bulanan_barber_bar_total_dan_portrait(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    _siapkan_transaksi(tenant_id)

    reader, teks = _baca(laporan_pdf.buat_pdf_rekap_bulanan(2026, 7, None, "tester", tenant_id=tenant_id))

    _cek_kop(teks, tenant_id)
    assert "REKAP BULANAN BARBER" in teks
    assert "Bulan: Juli 2026" in teks
    assert "Total Pendapatan Barber Rp 50.000" in teks
    assert float(reader.pages[0].mediabox.width) < float(reader.pages[0].mediabox.height)


def test_rekap_pengeluaran_bar_total_dan_nominal(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    pengeluaran_db.tambah_pengeluaran("2026-07-02", "Operasional", "Beli sabun", 450000, tenant_id=tenant_id)
    pengeluaran_db.tambah_pengeluaran("2026-07-05", "Sewa", "Sewa tempat", 5000000, tenant_id=tenant_id)

    reader, teks = _baca(laporan_pdf.buat_pdf_rekap_pengeluaran(2026, 7, "tester", tenant_id=tenant_id))

    _cek_kop(teks, tenant_id)
    assert "REKAP PENGELUARAN" in teks
    assert "02 Jul 2026" in teks
    assert "Operasional" in teks and "Sewa" in teks  # kategori (pil berwarna)
    assert "Rp 450.000" in teks and "Rp 5.000.000" in teks  # nominal tidak terpotong/membungkus
    assert "Total Pengeluaran Rp 5.450.000" in teks
    assert float(reader.pages[0].mediabox.width) < float(reader.pages[0].mediabox.height)


def test_laporan_pengeluaran_list_ikut_gaya_baru(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    pengeluaran_db.tambah_pengeluaran("2026-07-02", "Operasional", "Beli sabun", 450000, tenant_id=tenant_id)

    _, teks = _baca(laporan_pdf.buat_pdf_pengeluaran_list(2026, 7, None, None, "tester", tenant_id=tenant_id))

    _cek_kop(teks, tenant_id)
    assert "LAPORAN PENGELUARAN" in teks
    assert "Total Pengeluaran Rp 450.000" in teks
