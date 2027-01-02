"""Tab "Bulanan" dan "Pengeluaran" di halaman Rekap DIHAPUS (PERMINTAAN Owner: pengeluaran dilihat di menu Kas &
Pengeluaran, rekap per periode di Rekap Transaksi). Tes ini memastikan:
- endpoint khusus tab itu (/bulanan/pdf, /pengeluaran, /pengeluaran/pdf) sudah tidak ada,
- endpoint yang MASIH dipakai menu lain tetap berfungsi: /api/rekap/bulanan (dipakai halaman Komisi) dan
  /api/rekap/transaksi (Rekap Transaksi + PDF-nya),
- izin "izin_rekap_pengeluaran" sudah keluar dari katalog, sedangkan "izin_rekap_bulanan" (penggerbang /bulanan) tetap ada,
- pembuat PDF khusus tab yang dihapus sudah tidak ada, pembuat PDF lain (Rekap Transaksi, Daftar Pengeluaran) tetap ada."""

import pytest

import laporan_pdf
import permissions


@pytest.mark.parametrize("url", [
    "/api/rekap/pengeluaran?tahun=2026&bulan=7",
    "/api/rekap/pengeluaran/pdf?tahun=2026&bulan=7",
    "/api/rekap/bulanan/pdf?tahun=2026&bulan=7",
])
def test_endpoint_tab_yang_dihapus_sudah_tidak_ada(single_tenant, url):
    client, headers = single_tenant["client"], single_tenant["headers"]
    r = client.get(url, headers=headers)
    assert r.status_code in (404, 405), (url, r.status_code)


def test_endpoint_yang_masih_dipakai_menu_lain_tetap_jalan(single_tenant):
    client, headers = single_tenant["client"], single_tenant["headers"]
    assert client.get("/api/rekap/bulanan?tahun=2026&bulan=7", headers=headers).status_code == 200   # dipakai halaman Komisi
    assert client.get("/api/rekap/transaksi?tahun=2026&bulan=7", headers=headers).status_code == 200


def test_izin_rekap_pengeluaran_dihapus_izin_rekap_bulanan_tetap():
    assert "izin_rekap_pengeluaran" not in permissions.PERMISSION_TREE
    assert "izin_rekap_bulanan" in permissions.PERMISSION_TREE                     # masih menggerbang /api/rekap/bulanan
    assert permissions.PERMISSION_TREE["izin_rekap_bulanan"][1] == "izin_rekap_lihat"
    assert "izin_rekap_transaksi" in permissions.PERMISSION_TREE
    with pytest.raises(ValueError):
        permissions.has("izin_rekap_pengeluaran")                                  # kunci tidak dikenal lagi


def test_pembuat_pdf_tab_yang_dihapus_hilang_yang_lain_tetap_ada():
    assert not hasattr(laporan_pdf, "buat_pdf_rekap_bulanan")
    assert not hasattr(laporan_pdf, "buat_pdf_rekap_pengeluaran")
    assert callable(laporan_pdf.buat_pdf_rekap_transaksi)
    assert callable(laporan_pdf.buat_pdf_pengeluaran_list)                         # PDF menu Kas & Pengeluaran
    assert callable(laporan_pdf.buat_pdf_komisi_list)
