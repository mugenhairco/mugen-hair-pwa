"""test_laporan_pdf_tanpa_logo.py — PERMINTAAN Owner: logo tab Branding
dihapus dari kop surat SEMUA laporan PDF (nama toko/judul/periode rata
kiri mengisi ruang bekas logo) -- lihat laporan_pdf.py::
_header_footer_factory(). Satu fungsi dipakai SEMUA buat_pdf_*(), jadi
cukup diverifikasi lewat satu laporan (Kasbon) mewakili semuanya."""

import base64
import io

import kasbon_db
import laporan_pdf
import pengaturan_identitas

# PNG 1x1 piksel valid minimal (transparan) -- cukup untuk simpan_logo(),
# tidak perlu file gambar sungguhan.
_PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def _teks_pdf(konten: bytes) -> str:
    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(konten))
    return "\n".join(p.extract_text() for p in reader.pages)


def test_pdf_tidak_menyertakan_logo_walau_tenant_sudah_upload_logo(single_tenant):
    tenant_id = single_tenant["tenant_id"]
    pengaturan_identitas.simpan_logo("logo.png", _PNG_1X1, tenant_id=tenant_id)
    identitas = pengaturan_identitas.get_identitas(tenant_id=tenant_id)
    assert identitas["logo_url"]  # pastikan upload benar-benar berhasil

    konten = laporan_pdf.buat_pdf_kasbon_list(None, None, None, None, "tester", tenant_id=tenant_id)
    assert konten[:4] == b"%PDF"

    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(konten))
    for page in reader.pages:
        assert list(page.images) == []  # TIDAK ADA gambar apa pun tercetak (logo dihapus)

    teks = _teks_pdf(konten)
    assert identitas["nama_barbershop"] in teks  # header lain tetap tercetak normal
    assert "LAPORAN KASBON" in teks  # judul kop dicetak huruf besar (redesign tampilan PDF)


def test_pdf_header_tetap_normal_untuk_tenant_tanpa_logo(single_tenant):
    """Non-regresi: tenant yang MEMANG tidak pernah upload logo (kasus
    paling umum) harus tetap mencetak header dengan benar seperti
    sebelumnya."""
    tenant_id = single_tenant["tenant_id"]
    identitas = pengaturan_identitas.get_identitas(tenant_id=tenant_id)
    assert not identitas["logo_url"]

    konten = laporan_pdf.buat_pdf_kasbon_list(None, None, None, None, "tester", tenant_id=tenant_id)
    teks = _teks_pdf(konten)
    assert identitas["nama_barbershop"] in teks
    assert "LAPORAN KASBON" in teks  # judul kop dicetak huruf besar (redesign tampilan PDF)
