"""
laporan_pdf.py — Download Laporan PDF (Menu Backup, Owner + Admin dengan izin)
=============================================================================
Tiga jenis laporan (sesuai spesifikasi): Transaksi, Pengeluaran, Rekap
Bulanan Barber. Format WAJIB tiap laporan (semuanya lewat _header_footer()
di bawah, dipanggil otomatis reportlab di SETIAP halaman): Nama Barbershop,
Judul Laporan, Periode, Tanggal Cetak, Nomor Halaman, Nama pengguna yang
mencetak -- SEMUA rata kiri (PERMINTAAN Owner: logo tenant dihapus dari kop
surat seluruh laporan).

Data diambil APA ADANYA lewat fungsi baca yang sudah ada (database.py/
pengeluaran_db.py) -- file ini murni menyusun tata letak PDF, TIDAK
menghitung ulang satu angka pun sendiri.
"""

import os
import zlib
from datetime import datetime
from io import BytesIO
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer, Flowable
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle

import database as db
import pengeluaran_db
import pengaturan_identitas
import kasbon_db
import pemasukan_db
import komisi_penyesuaian_db
import reimburse_db
import slip_gaji_db
import izin_cuti_db
import uang_kas_db
import data_non_barber_db
import rekap_ringkasan
import attendance_db

# REDESIGN tampilan PDF (PERMINTAAN Owner): huruf Inter (OFL, file TTF di
# app/fonts/) supaya tampilan sama dengan contoh desain -- bobot Medium untuk
# isi tabel, Bold/ExtraBold untuk judul & angka total. Kalau file font tidak
# ada/rusak, otomatis kembali ke Helvetica bawaan reportlab (PDF tetap jadi).
_DIR_FONT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")
_FR, _FM, _FSB, _FB, _FXB = "Helvetica", "Helvetica", "Helvetica-Bold", "Helvetica-Bold", "Helvetica-Bold"


def _daftarkan_font():
    global _FR, _FM, _FSB, _FB, _FXB
    try:
        for nama, berkas in (("Inter", "Inter-Regular.ttf"), ("Inter-Medium", "Inter-Medium.ttf"),
                             ("Inter-SemiBold", "Inter-SemiBold.ttf"), ("Inter-Bold", "Inter-Bold.ttf"),
                             ("Inter-ExtraBold", "Inter-ExtraBold.ttf")):
            if nama not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(nama, os.path.join(_DIR_FONT, berkas)))
        for fam in ("Inter", "Inter-Medium", "Inter-SemiBold"):
            pdfmetrics.registerFontFamily(fam, normal=fam, bold="Inter-Bold", italic=fam, boldItalic="Inter-Bold")
        _FR, _FM, _FSB, _FB, _FXB = "Inter", "Inter-Medium", "Inter-SemiBold", "Inter-Bold", "Inter-ExtraBold"
    except Exception:  # file font hilang/rusak -> tetap Helvetica
        pass


_daftarkan_font()


# REDESIGN tampilan PDF (PERMINTAAN Owner, gambar contoh 4 laporan): palet
# ungu yang sama dengan aplikasi (POS) -- header tabel ungu muda dengan teks
# gelap, garis tipis ungu muda, kotak ringkasan/total berlatar lavender.
# Murni tampilan: isi/rumus/kolom laporan TIDAK berubah.
_UNGU = colors.HexColor("#6D28D9")
_UNGU_GELAP = colors.HexColor("#2E1065")
_TINTA = colors.HexColor("#111827")  # warna teks isi (hampir hitam, lebih pekat dari abu)
_TINTA_KEPALA = colors.HexColor("#1E1B4B")  # teks header tabel
_UNGU_MUDA = colors.HexColor("#EDE4FF")
_UNGU_KEPALA = colors.HexColor("#EBE1FB")  # latar header tabel
_UNGU_GARIS = colors.HexColor("#DCCFF7")
_UNGU_GARIS_TIPIS = colors.HexColor("#EEE7FA")
_UNGU_LATAR = colors.HexColor("#F7F3FF")


# BUGFIX: "Dicetak: ..." di footer tiap halaman & stempel waktu di nama file
# sebelumnya memakai datetime.now() polos -- waktu SERVER (default UTC di
# Render), bukan WIB, jadi tampil mundur 7 jam dari jam dinding Indonesia.
# Sama seperti catatan WIB di booking_db.py -- SELALU pakai datetime.now(WIB).
WIB = ZoneInfo("Asia/Jakarta")

_NAMA_BULAN = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
               "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

JENIS_VALID = {"transaksi", "pengeluaran", "rekap_bulanan", "kasbon", "pemasukan", "komisi", "reimburse"}
# Jenis yang dipilih lewat Tahun+Bulan (satu bulan kalender penuh), BUKAN
# rentang tanggal bebas -- Rekap Bulanan (perhitungan komisi/bonus/uang
# harian bertumpu pada batas bulan kalender) dan Komisi (baris
# komisi_penyesuaian tidak punya kolom tanggal harian, terikat tahun+bulan
# saja, lihat komisi_penyesuaian_db.py). Semua jenis LAIN pakai rentang
# tanggal bebas (tanggal_mulai/tanggal_selesai) -- lihat buat_laporan().
JENIS_TAHUN_BULAN = {"rekap_bulanan", "komisi"}

# Dipakai HANYA untuk kolom Laporan Transaksi yang bisa berisi teks panjang
# (Ket, gabungan beberapa catatan) -- sel string biasa di reportlab Table
# TIDAK auto-wrap (bisa meluber ke luar lebar kolom/halaman), jadi dibungkus
# Paragraph supaya ikut membungkus baris. Header tabel TETAP string biasa
# (judul kolom selalu pendek, dan supaya style bold+putih dari TableStyle di
# _bangun_pdf() tetap berlaku apa adanya -- TableStyle tidak bisa menimpa
# style internal sebuah Paragraph).
_SEL_STYLE = ParagraphStyle("sel-laporan", fontName=_FM, fontSize=8, leading=10.5, textColor=_TINTA, alignment=1)

# Baris ringkasan di BAWAH tabel (Laporan Transaksi: Total Semua Pendapatan +
# Total Jumlah per Service) -- font sedikit lebih besar dari sel tabel (9pt)
# supaya terlihat sebagai ringkasan, bukan bagian dari tabel. Boleh berisi
# tag <b> (Paragraph reportlab mendukung mini-HTML dasar) untuk baris yang
# perlu ditebalkan.
_RINGKASAN_STYLE = ParagraphStyle("ringkasan-laporan", fontName=_FM, fontSize=9, leading=13)


def _sel(nilai) -> Paragraph:
    return Paragraph(str(nilai), _SEL_STYLE)


# Nominal rupiah rata kanan (REDESIGN tampilan PDF Pemasukan/Pengeluaran).
_SEL_STYLE_KANAN = ParagraphStyle("sel-laporan-kanan", parent=_SEL_STYLE, alignment=2)
_SEL_STYLE_KIRI = ParagraphStyle("sel-laporan-kiri", parent=_SEL_STYLE, alignment=0)


def _sel_kanan(nilai) -> Paragraph:
    return Paragraph(str(nilai), _SEL_STYLE_KANAN)


def _sel_kiri(nilai) -> Paragraph:
    return Paragraph(str(nilai), _SEL_STYLE_KIRI)


# Sel TEBAL (nama karyawan & kolom Total/Jumlah di gambar contoh Owner).
_SEL_STYLE_TEBAL = ParagraphStyle("sel-laporan-tebal", parent=_SEL_STYLE, fontName=_FB)
_SEL_STYLE_TEBAL_KANAN = ParagraphStyle("sel-laporan-tebal-kanan", parent=_SEL_STYLE_TEBAL, alignment=2)


def _sel_tebal(nilai) -> Paragraph:
    return Paragraph(str(nilai), _SEL_STYLE_TEBAL)


_SEL_STYLE_TEBAL_KIRI = ParagraphStyle("sel-laporan-tebal-kiri", parent=_SEL_STYLE_TEBAL, alignment=0)


def _sel_tebal_kiri(nilai) -> Paragraph:
    return Paragraph(str(nilai), _SEL_STYLE_TEBAL_KIRI)


def _sel_tebal_kanan(nilai) -> Paragraph:
    return Paragraph(str(nilai), _SEL_STYLE_TEBAL_KANAN)


_BULAN_PENDEK = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]


def _tgl_tampil(iso: str) -> str:
    """'2026-12-03' -> '03 Des 2026' (format tanggal di gambar contoh)."""
    try:
        t, b, h = iso[:10].split("-")
        return f"{h} {_BULAN_PENDEK[int(b)]} {t}"
    except (ValueError, IndexError):
        return str(iso)


def _tgl_periode(iso: str) -> str:
    """'2026-12-01' -> '1 Des 2026' (tanpa nol di depan, untuk teks Periode)."""
    d = _tgl(iso)
    return f"{d.day} {_BULAN_PENDEK[d.month]} {d.year}"


def _periode_pendek(tanggal_mulai: str, tanggal_selesai: str) -> str:
    """'1 Des 2026 \u2013 31 Des 2026' -- format teks Periode di kop gambar contoh."""
    return f"{_tgl_periode(tanggal_mulai)} \u2013 {_tgl_periode(tanggal_selesai)}"


def _periode_pendek_opsional(tahun: int | None, bulan: int | None) -> str:
    """Padanan _periode_text_opsional() dengan format rentang pendek."""
    import calendar
    if tahun and bulan:
        akhir = calendar.monthrange(tahun, bulan)[1]
        return _periode_pendek(f"{tahun:04d}-{bulan:02d}-01", f"{tahun:04d}-{bulan:02d}-{akhir:02d}")
    if tahun:
        return _periode_pendek(f"{tahun:04d}-01-01", f"{tahun:04d}-12-31")
    return "Semua Periode"


# Warna pil kategori (latar, teks) -- dipilih konsisten dari nama kategori.
_WARNA_PIL = [
    ("#EDE4FF", "#5B21B6"), ("#DBEAFE", "#1D4ED8"), ("#FEF3C7", "#B45309"),
    ("#CFFAFE", "#0E7490"), ("#DCFCE7", "#15803D"), ("#FCE7F3", "#BE185D"),
]


class _Pil(Flowable):
    """Label kategori berbentuk pil (sudut membulat penuh) berwarna."""

    def __init__(self, teks: str):
        super().__init__()
        self.teks = teks or "-"
        # Kategori umum dipetakan tetap (sesuai gambar contoh), selain itu
        # dipilih konsisten dari nama.
        tetap = {"operasional": 0, "bahan/chemical": 1, "gaji": 2, "listrik & air": 3, "sewa": 0}
        kunci = self.teks.strip().lower()
        idx = tetap.get(kunci, zlib.crc32(kunci.encode("utf-8")) % len(_WARNA_PIL))
        self.latar, self.huruf = (colors.HexColor(c) for c in _WARNA_PIL[idx])
        self.ukuran = 7.5
        self.tinggi = 14
        self.hAlign = "CENTER"

    def wrap(self, availWidth, availHeight):
        lebar = pdfmetrics.stringWidth(self.teks, _FB, self.ukuran) + 14
        self.width = min(lebar, availWidth)
        return self.width, self.tinggi

    def draw(self):
        c = self.canv
        c.setFillColor(self.latar)
        c.roundRect(0, 0, self.width, self.tinggi, self.tinggi / 2, stroke=0, fill=1)
        c.setFillColor(self.huruf)
        c.setFont(_FB, self.ukuran)
        c.drawCentredString(self.width / 2, 4.2, self.teks)


def _sel_pil(nilai):
    """Sel Kategori: '-' kalau kosong, selain itu pil berwarna."""
    if not nilai or nilai == "-":
        return _sel("-")
    return _Pil(str(nilai))


_LABEL_JABATAN_RINGKASAN = {"kasir": "Kasir", "ob": "OB", "kru": "Kru"}


def _label_jabatan(jabatan: str) -> str:
    """Label role untuk baris ringkasan 'Total Gaji {role}' -- 3 role baku
    (Kasir/OB/Kru) pakai label singkatan yang sudah dikenal, role kustom
    (ditulis bebas Owner lewat Setting > Karyawan) ditampilkan apa adanya
    (Title Case) supaya tetap terbaca rapi tanpa perlu daftar label baru
    tiap kali Owner membuat role baru."""
    return _LABEL_JABATAN_RINGKASAN.get(jabatan, (jabatan or "Lainnya").title())


def _sel_service(daftar_service: str) -> Paragraph:
    """Kolom Service (Rekap Transaksi): kalau lebih dari satu jenis service,
    tampilkan SATU BARIS BARU per jenis (bukan digabung koma dalam satu
    baris) -- murni kosmetik render PDF lewat tag <br/> yang didukung
    Paragraph reportlab, TIDAK mengubah `daftar_service` sumbernya sama
    sekali (field yang sama dipakai tampilan layar & Input Data apa adanya,
    lihat database.py). Baris tabel otomatis melebar tingginya sendiri
    (Platypus Table menyesuaikan ke flowable tertinggi di barisnya) --
    tidak perlu logika tambahan untuk itu. "Nama xN" diganti "Nama ×N"
    (tanda kali) supaya lebih mudah dibaca saat sudah per baris."""
    if not daftar_service:
        return _sel("-")
    bagian = [b.strip() for b in daftar_service.split(", ") if b.strip()]
    diformat = []
    for b in bagian:
        if " x" in b:
            nama, jumlah = b.rsplit(" x", 1)
            diformat.append(f"{nama} ×{jumlah}")
        else:
            diformat.append(b)
    # Sesuai gambar contoh Owner: SATU baris dipisah koma ("Dry Cut, Cut & Wash"),
    # membungkus otomatis kalau kolom sempit.
    return Paragraph(", ".join(diformat), _SEL_STYLE)


# REDESIGN Rapikan PDF Rekap Detail/Ringkasan (contoh gambar disetujui
# Owner): kolom Keterangan dilonggarkan sedikit jaraknya (leading 12.5,
# bukan 10 seperti _SEL_STYLE sel biasa) -- TERPISAH dari _SEL_STYLE supaya
# _sel()/_sel_service() (kolom lain) tidak ikut berubah.
_SEL_STYLE_KETERANGAN = ParagraphStyle("sel-keterangan", fontName=_FM, fontSize=8, leading=12.5, textColor=_TINTA, alignment=1)


def _format_tanggal_libur_ringkas(daftar_iso: list) -> str:
    """Gabungkan daftar tanggal ISO (urut) jadi teks ringkas, dikelompokkan
    per bulan yang sama -- "3, 10, 12 November 2026" -- supaya hari libur
    SEBANYAK APA PUN tetap satu baris di kolom Keterangan Rekap Ringkasan
    (sebelumnya satu baris PER TANGGAL). Rentang lintas bulan (jarang
    terjadi) menghasilkan beberapa kelompok dipisah "; ", mis. "28, 29
    Oktober 2026; 1, 2 November 2026"."""
    kelompok = []  # [(tahun, bulan, [hari, ...]), ...]
    for iso in daftar_iso:
        tahun, bulan, hari = int(iso[:4]), int(iso[5:7]), int(iso[8:10])
        if kelompok and kelompok[-1][0] == tahun and kelompok[-1][1] == bulan:
            kelompok[-1][2].append(hari)
        else:
            kelompok.append((tahun, bulan, [hari]))
    return "; ".join(
        f"{', '.join(str(h) for h in hari_list)} {_NAMA_BULAN[bulan]} {tahun}"
        for tahun, bulan, hari_list in kelompok
    )


def _sel_keterangan(nilai) -> Paragraph:
    """Kolom Keterangan/Ket (Rekap Transaksi Detail & Ringkasan) -- REDESIGN
    Rapikan PDF (contoh gambar disetujui Owner), TIDAK mengubah data
    sumbernya, murni cara menampilkannya:

    - dict (BARU -- rekap_ringkasan.py, field `keterangan`, SATU baris
      mewakili SELURUH periode per karyawan): dikelompokkan per kategori,
      label kategori ditebalkan SEKALI (bukan diulang tiap baris). Kasbon/
      Reimburse (nilai pendek) digabung SATU baris dipisah koma. Libur
      (bisa banyak tanggal) diringkas lewat _format_tanggal_libur_ringkas()
      -- SATU baris + jumlah hari, bukan satu baris per tanggal. Catatan
      (kalimat bebas, tidak cocok digabung koma): 1 catatan jadi satu
      baris "Label: isi", 2+ catatan jadi label sekali + bullet per baris.
    - string gabungan "; " (LAMA -- r["keterangan"] baris Rekap Detail dari
      database.py/reimburse_db.py/kasbon_db.py/data_non_barber_db.py, SATU
      baris mewakili satu transaksi/hari, biasanya cuma 1-2 info): tetap
      satu baris per info, pakai bullet HANYA kalau lebih dari satu info
      (1 info berdiri sendiri tidak perlu bullet)."""
    if isinstance(nilai, dict):
        baris = []
        catatan = [c for c in (nilai.get("catatan") or []) if c]
        if len(catatan) == 1:
            baris.append(f"<b>Catatan</b>: {catatan[0]}")
        elif len(catatan) > 1:
            baris.append("<b>Catatan</b>")
            baris.extend(f"&bull; {c}" for c in catatan)
        kasbon = nilai.get("kasbon") or []
        if kasbon:
            baris.append(f"<b>Kasbon</b>: {', '.join(kasbon)}")
        reimburse = nilai.get("reimburse") or []
        if reimburse:
            baris.append(f"<b>Reimburse</b>: {', '.join(reimburse)}")
        libur = nilai.get("libur") or []
        if libur:
            label = f"Libur ({len(libur)} hari)" if len(libur) > 1 else "Libur"
            baris.append(f"<b>{label}</b>: {_format_tanggal_libur_ringkas(libur)}")
        if not baris:
            return _sel("-")
        return Paragraph("<br/>".join(baris), _SEL_STYLE_KETERANGAN)

    bagian = [b.strip() for b in (nilai or "").split("; ") if b.strip()]
    if not bagian:
        return _sel("-")
    if len(bagian) == 1:
        return Paragraph(bagian[0], _SEL_STYLE_KETERANGAN)
    return Paragraph("<br/>".join(f"&bull; {b}" for b in bagian), _SEL_STYLE_KETERANGAN)


# Header kolom tabel -- BEDA dari _SEL_STYLE (isi sel biasa): tebal + putih
# (menyamai TEXTCOLOR/FONTNAME row header di _gaya_tabel()), supaya bisa
# dibungkus Paragraph juga (lihat _kepala() di bawah). PENTING: TableStyle
# (BACKGROUND/TEXTCOLOR/FONTNAME) TIDAK berlaku untuk isi sel berupa
# Paragraph/flowable (hanya berlaku untuk teks mentah) -- makanya warna/tebal
# header harus diatur di ParagraphStyle ini sendiri, bukan cukup lewat
# TableStyle seperti sebelum kolom header dibungkus Paragraph.
_HEADER_STYLE = ParagraphStyle("header-laporan", fontName=_FB, fontSize=8, leading=10,
                                textColor=_TINTA_KEPALA, alignment=1)


def _kepala(nilai) -> Paragraph:
    """Bungkus label header kolom jadi Paragraph supaya BISA MELIPAT KE
    BARIS BARU kalau lebih lebar dari kolomnya -- sebelumnya header dikirim
    sebagai string mentah ke Table, yang TIDAK melipat teks sama sekali
    (beda dari isi sel biasa yang sudah lewat _sel()/Paragraph), sehingga
    header kolom sempit (mis. "Jml Service", "Kasbon Dibayar") tumpang
    tindih ke kolom sebelahnya alih-alih melipat rapi ke baris kedua."""
    return Paragraph(str(nilai), _HEADER_STYLE)


def _rupiah(v) -> str:
    return f"Rp {int(v or 0):,}".replace(",", ".")


def _periode_text(tahun: int, bulan: int | None) -> str:
    return f"{_NAMA_BULAN[bulan]} {tahun}" if bulan else f"Tahun {tahun}"


def _tgl(iso: str) -> datetime:
    return datetime.strptime(iso, "%Y-%m-%d")


def _tgl_pendek(iso: str) -> str:
    """Format 'DD/MM' -- dipakai sebagai label tanggal di kolom Ket (Laporan
    Transaksi), yang isinya sudah dirangkum per barber untuk SELURUH periode
    (bukan per hari lagi), supaya setiap catatan tetap jelas tanggalnya."""
    d = _tgl(iso)
    return f"{d.day}/{d.month}"


def _periode_text_rentang(tanggal_mulai: str, tanggal_selesai: str) -> str:
    """Rentang tanggal bebas (Laporan Transaksi/Pengeluaran) -- BEDA dari
    _periode_text() di atas yang khusus Rekap Bulanan (selalu satu bulan/
    tahun penuh). Nama bulan/tahun tidak diulang kalau sama di kedua ujung,
    contoh: '3 - 25 Juli 2026' atau '20 Juni - 5 Juli 2026'."""
    d1, d2 = _tgl(tanggal_mulai), _tgl(tanggal_selesai)
    if d1.year == d2.year and d1.month == d2.month:
        if d1.day == d2.day:
            return f"{d1.day} {_NAMA_BULAN[d1.month]} {d1.year}"
        return f"{d1.day} - {d2.day} {_NAMA_BULAN[d2.month]} {d2.year}"
    if d1.year == d2.year:
        return f"{d1.day} {_NAMA_BULAN[d1.month]} - {d2.day} {_NAMA_BULAN[d2.month]} {d2.year}"
    return f"{d1.day} {_NAMA_BULAN[d1.month]} {d1.year} - {d2.day} {_NAMA_BULAN[d2.month]} {d2.year}"


def _periode_text_opsional(tahun: int | None, bulan: int | None) -> str:
    """Sama seperti _periode_text(), tapi untuk laporan cetak-langsung-dari-
    menu yang tahun/bulan-nya OPSIONAL (mengikuti filter halaman aslinya,
    yang beberapa punya opsi "Semua Bulan"/"Semua Tahun") -- BEDA dari
    _periode_text() yang mengasumsikan tahun+bulan selalu terisi."""
    if tahun and bulan:
        return _periode_text(tahun, bulan)
    if tahun:
        return f"Tahun {tahun}"
    return "Semua Periode"


def _judul(jenis: str) -> str:
    return {
        "transaksi": "Laporan Transaksi",
        "pengeluaran": "Laporan Pengeluaran",
        "rekap_bulanan": "Rekap Bulanan Barber",
        "kasbon": "Laporan Kasbon",
        "pemasukan": "Laporan Pemasukan",
        "komisi": "Laporan Komisi",
        "reimburse": "Laporan Reimburse",
    }[jenis]


def _header_footer_factory(judul: str, periode: str, dicetak_oleh: str, tenant_id: int | None = None):
    """FONDASI Multi-Tenant Phase 2.2 (Tenant Branding): `tenant_id` SEBELUMNYA
    tidak pernah diteruskan sampai ke sini -- identitas yang tercetak di
    SETIAP laporan PDF (apa pun tenant-nya) selalu diambil TANPA tenant_id,
    yaitu key `settings` GLOBAL/tanpa-prefix (nilai lama dari sebelum Phase 1,
    beku sejak migrasi) -- bug nyata: PDF Tenant B akan tercetak dengan nama
    Tenant A (tenant default) di kop suratnya, bukan milik tenant itu
    sendiri. Sekarang WAJIB diteruskan dari seluruh fungsi buat_pdf_*() di
    bawah (semuanya sudah menerima tenant_id untuk scoping data sejak Phase
    1.1, tinggal diteruskan satu langkah lagi).

    PERMINTAAN Owner: logo tenant (tab Branding) DIHAPUS dari kop surat
    SEMUA laporan PDF -- nama toko/judul/periode SELALU mulai dari margin
    kiri (15mm), mengisi ruang yang dulu disisakan untuk logo."""
    identitas = pengaturan_identitas.get_identitas(tenant_id=tenant_id)
    nama_barbershop = identitas.get("nama_barbershop") or "Rivoir"
    tanggal_cetak = datetime.now(WIB).strftime("%d/%m/%Y %H:%M")

    def _on_page(canvas, doc):
        canvas.saveState()
        # Baca dari doc.pagesize (BUKAN konstanta A4) supaya tetap benar di
        # dokumen landscape (lihat _bangun_pdf() param `landscape`).
        width, height = doc.pagesize
        landscape_halaman = width > height
        kiri, kanan = 8 * mm, width - 8 * mm  # sejajar dengan tepi tabel

        # --- Bingkai kartu halaman (sudut membulat, garis ungu muda) ---
        canvas.setStrokeColor(colors.HexColor("#EFEDF6"))  # bayangan lembut
        canvas.setLineWidth(2.2)
        canvas.roundRect(4.9 * mm, 4.1 * mm, width - 9 * mm, height - 9 * mm, 4 * mm, stroke=1, fill=0)
        canvas.setStrokeColor(_UNGU_GARIS)
        canvas.setLineWidth(0.9)
        canvas.roundRect(4.5 * mm, 4.5 * mm, width - 9 * mm, height - 9 * mm, 4 * mm, stroke=1, fill=0)

        # --- Logo (kotak ungu membulat + huruf R) + "Rivoir" + tagline ---
        ukuran = 13 * mm
        y_logo = height - 9 * mm - ukuran
        canvas.setFillColor(_UNGU_KEPALA)
        canvas.setStrokeColor(_UNGU_GARIS)
        canvas.setLineWidth(0.6)
        canvas.roundRect(kiri, y_logo, ukuran, ukuran, 2.6 * mm, stroke=1, fill=1)
        canvas.setFillColor(_UNGU)
        canvas.setFont(_FXB, 20)
        canvas.drawCentredString(kiri + ukuran / 2, y_logo + 3.4 * mm, "R")
        x_teks = kiri + ukuran + 3.5 * mm
        canvas.setFillColor(_UNGU_GELAP)
        canvas.setFont(_FXB, 18)
        canvas.drawString(x_teks, y_logo + 6.2 * mm, "Rivoir")
        canvas.setFillColor(colors.HexColor("#4B5563"))
        canvas.setFont(_FM, 6.8)
        canvas.drawString(x_teks, y_logo + 2 * mm, "POS \u00b7 Point of Sale")

        # --- Pemisah vertikal + nama toko (tenant) ---
        x_sekat = x_teks + 31 * mm
        canvas.setStrokeColor(_UNGU)
        canvas.setLineWidth(1.1)
        canvas.line(x_sekat, y_logo + 0.5 * mm, x_sekat, y_logo + ukuran - 0.5 * mm)
        canvas.setFillColor(_TINTA)
        # Nama toko panjang: kecilkan huruf supaya tidak menabrak blok judul.
        x_nama = x_sekat + 4.5 * mm
        batas = (width * 0.53 - 4 * mm if landscape_halaman else kanan) - x_nama
        ukuran_nama = 12
        while ukuran_nama > 7 and pdfmetrics.stringWidth(nama_barbershop, _FB, ukuran_nama) > batas:
            ukuran_nama -= 0.5
        canvas.setFont(_FB, ukuran_nama)
        canvas.drawString(x_nama, y_logo + 4.8 * mm, nama_barbershop)

        # --- Judul + periode: landscape di kanan (satu baris dengan logo),
        # portrait di tengah halaman di bawah logo ---
        if landscape_halaman:
            x_judul = width * 0.53
            y_judul = y_logo + 7.5 * mm
            y_garis = y_logo - 3.5 * mm
        else:
            x_judul = width / 2
            y_judul = y_logo - 11 * mm
            y_garis = y_logo - 23 * mm
        canvas.setFillColor(_TINTA_KEPALA)
        canvas.setFont(_FXB, 18)
        # Landscape: blok judul rata kiri di kanan logo; portrait: di tengah.
        gambar = canvas.drawString if landscape_halaman else canvas.drawCentredString
        gambar(x_judul, y_judul, judul.upper())
        canvas.setFillColor(_TINTA)
        canvas.setFont(_FM, 10)
        # Label bawaan "Periode: " -- laporan yang periodenya sudah berlabel
        # sendiri (mis. "Bulan: Desember 2026") dicetak apa adanya.
        teks_periode = periode if periode.startswith("Bulan: ") else f"Periode: {periode}"
        gambar(x_judul, y_judul - 6 * mm, teks_periode)

        # --- Garis ungu pemisah kop dan isi ---
        canvas.setStrokeColor(colors.HexColor("#B79CEB"))
        canvas.setLineWidth(1.2)
        canvas.line(kiri, y_garis, kanan, y_garis)

        # --- Footer: dicetak (kiri), nomor halaman (tengah), oleh (kanan) ---
        canvas.setFillColor(colors.HexColor("#6B7280"))
        canvas.setFont(_FM, 7.5)
        canvas.drawString(kiri, 8.5 * mm, f"Dicetak: {tanggal_cetak}")
        canvas.drawRightString(kanan, 8.5 * mm, f"Oleh: {dicetak_oleh}")
        canvas.drawCentredString(width / 2, 8.5 * mm, f"Halaman {doc.page}")
        canvas.setFillColor(colors.black)
        canvas.restoreState()

    return _on_page


def _gaya_tabel(padat: bool = False) -> TableStyle:
    """Gaya dasar tabel SEMUA laporan (REDESIGN sesuai gambar contoh Owner):
    sudut tabel membulat, header lavender dengan huruf tebal gelap, isi putih
    dengan garis pemisah tipis ungu muda."""
    return TableStyle([
        ("ROUNDEDCORNERS", [6, 6, 6, 6]),
        ("BACKGROUND", (0, 0), (-1, 0), _UNGU_KEPALA),
        ("TEXTCOLOR", (0, 0), (-1, 0), _TINTA_KEPALA),
        ("FONTNAME", (0, 0), (-1, 0), _FB),
        ("FONTNAME", (0, 1), (-1, -1), _FM),
        ("TEXTCOLOR", (0, 1), (-1, -1), _TINTA),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, _UNGU_GARIS_TIPIS),
        ("LINEBELOW", (0, 0), (-1, -2), 0.6, _UNGU_GARIS),
        ("BOX", (0, 0), (-1, -1), 0.9, _UNGU_GARIS),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4 if padat else 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 4 if padat else 7),
        ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ])


_LEBAR_HALAMAN_POTRET = 194 * mm  # A4 potret (210mm) dikurangi margin kiri+kanan 8mm+8mm


def _bar_total(label: str, nilai: str, lebar) -> Table:
    """Bar ringkasan total (mis. "Total Pengeluaran  Rp 8.750.000") --
    kotak lavender bersudut membulat, label tebal di kiri, nominal besar
    ungu di kanan."""
    gaya_label = ParagraphStyle("bar-total-label", fontName=_FB, fontSize=14, leading=18, textColor=_UNGU_GELAP)
    gaya_nilai = ParagraphStyle("bar-total-nilai", fontName=_FXB, fontSize=18, leading=22,
                                 textColor=_UNGU, alignment=2)
    t = Table([[Paragraph(label, gaya_label), Paragraph(nilai, gaya_nilai)]], colWidths=[lebar * 0.5, lebar * 0.5])
    t.setStyle(TableStyle([
        ("ROUNDEDCORNERS", [8, 8, 8, 8]),
        ("BACKGROUND", (0, 0), (-1, -1), _UNGU_MUDA),
        ("BOX", (0, 0), (-1, -1), 0.9, _UNGU_GARIS),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 16), ("RIGHTPADDING", (0, 0), (-1, -1), 16),
        ("TOPPADDING", (0, 0), (-1, -1), 12), ("BOTTOMPADDING", (0, 0), (-1, -1), 12),
    ]))
    return t


# REDESIGN Rapikan PDF Rekap Detail/Ringkasan (contoh gambar disetujui
# Owner): gaya-gaya kotak ringkasan di bawah tabel -- dua kolom ("Ringkasan
# Total" & "Rincian Service") dibungkus satu kotak abu-abu tipis, SATU-
# SATUNYA pemakai gaya-gaya ini (lihat _bangun_kotak_ringkasan() di bawah),
# TIDAK menyentuh _RINGKASAN_STYLE (laporan lain yang masih pakai daftar
# string polos lama).
_SUBHEAD_RINGKASAN_STYLE = ParagraphStyle("subhead-ringkasan", fontName=_FB, fontSize=8,
                                           leading=11, textColor=colors.HexColor("#666666"))
_LABEL_RINGKASAN_STYLE = ParagraphStyle("label-ringkasan", fontName=_FM, fontSize=9, leading=14)
_VALUE_RINGKASAN_STYLE = ParagraphStyle("value-ringkasan", fontName=_FM, fontSize=9, leading=14, alignment=2)
_TOTAL_LABEL_RINGKASAN_STYLE = ParagraphStyle("total-label-ringkasan", fontName=_FB, fontSize=10.5, leading=16)
_TOTAL_VALUE_RINGKASAN_STYLE = ParagraphStyle("total-value-ringkasan", fontName=_FB, fontSize=10.5,
                                               leading=16, alignment=2)
_SVC_NAME_RINGKASAN_STYLE = ParagraphStyle("svc-name-ringkasan", fontName=_FM, fontSize=9, leading=13.5)
_SVC_QTY_RINGKASAN_STYLE = ParagraphStyle("svc-qty-ringkasan", fontName=_FM, fontSize=9, leading=13.5, alignment=2)


class _KotakBulat(Flowable):
    """Kotak bersudut membulat (latar + garis tepi) yang membungkus satu
    flowable di dalamnya, isi diletakkan di tengah secara vertikal. `tinggi`
    (opsional) menyamakan tinggi beberapa kotak yang berdampingan."""

    def __init__(self, isi, lebar, latar, tepi, tinggi=None, pad=10, radius=9):
        super().__init__()
        self.isi, self.lebar, self.latar, self.tepi = isi, lebar, latar, tepi
        self.pad, self.radius, self.tinggi_min = pad, radius, tinggi
        self._iw, self._ih = isi.wrap(lebar - 2 * pad, 10000)

    def tinggi_isi(self):
        return self._ih + 2 * self.pad

    def wrap(self, availWidth, availHeight):
        self.width = self.lebar
        self.height = max(self.tinggi_isi(), self.tinggi_min or 0)
        return self.width, self.height

    def draw(self):
        c = self.canv
        if self.latar is not None:  # latar None = tanpa kotak (hanya menata isi)
            c.setFillColor(self.latar)
            c.setStrokeColor(self.tepi)
            c.setLineWidth(0.9)
            c.roundRect(0, 0, self.width, self.height, self.radius, stroke=1, fill=1)
        self.isi.drawOn(c, self.pad, (self.height - self._ih) / 2)


class _IkonKalkulator(Flowable):
    """Ikon kalkulator ungu di dalam kotak lavender kecil (blok "Ringkasan
    Periode")."""

    def __init__(self, ukuran=34):
        super().__init__()
        self.ukuran = ukuran

    def wrap(self, availWidth, availHeight):
        return self.ukuran, self.ukuran

    def draw(self):
        c, u = self.canv, self.ukuran
        c.setFillColor(colors.HexColor("#F3ECFF"))
        c.setStrokeColor(_UNGU_GARIS)
        c.setLineWidth(0.8)
        c.roundRect(0, 0, u, u, 7, stroke=1, fill=1)
        c.setStrokeColor(_UNGU)
        c.setFillColor(_UNGU)
        c.setLineWidth(1.4)
        c.roundRect(u * 0.26, u * 0.17, u * 0.48, u * 0.66, 2.2, stroke=1, fill=0)
        c.setLineWidth(1.1)
        c.line(u * 0.34, u * 0.70, u * 0.66, u * 0.70)
        for gx in (0.36, 0.50, 0.64):
            for gy in (0.55, 0.42, 0.29):
                c.circle(u * gx, u * gy, 0.9, stroke=0, fill=1)


def _bangun_kotak_ringkasan(komisi_total: int, uang_harian_total: int, tips_total: int,
                             non_barber_per_role: dict, reimburse_total: int, kasbon_total: int,
                             ada_reimburse: bool, ada_kasbon: bool, total_diterima: int,
                             rincian_service: list, lebar_total) -> Table:
    """Strip ringkasan di BAWAH tabel Rekap Detail/Ringkasan (REDESIGN sesuai
    gambar contoh Owner) -- TIGA kotak bersudut membulat sejajar:
    [ikon kalkulator + "Ringkasan Periode"] [daftar total (2 kolom: total
    penghasilan | reimburse/kasbon + Rekap Service), label : nilai]
    [Total Diterima]. Murni tata letak, TIDAK menghitung ulang satu angka
    pun (semua nilai dikirim pemanggil apa adanya). Baris bernilai 0 TIDAK
    dikirim -- urusan pemanggil."""
    gaya_label = ParagraphStyle("kr-label", fontName=_FM, fontSize=8.5, leading=12.5, textColor=_TINTA)
    gaya_nilai = ParagraphStyle("kr-nilai", fontName=_FB, fontSize=8.5, leading=12.5, textColor=_TINTA, alignment=2)
    gaya_nilai_kiri = ParagraphStyle("kr-nilai-kiri", parent=gaya_nilai, alignment=0)
    gaya_judul_kecil = ParagraphStyle("kr-judul-kecil", fontName=_FB, fontSize=8.5, leading=12.5, textColor=_TINTA)

    def _daftar(baris, lebar):
        """Tabel 3 kolom: label | ':' | nilai (rata kanan)."""
        data = []
        for item in baris:
            label, nilai = item[0], item[1]
            if nilai is None:  # sub-judul tanpa nilai (mis. "Rekap Service")
                data.append([Paragraph(label, gaya_judul_kecil), "", ""])
            else:
                gaya_n = gaya_nilai_kiri if len(item) > 2 else gaya_nilai
                data.append([Paragraph(label, gaya_label), Paragraph(":", gaya_label), Paragraph(nilai, gaya_n)])
        t = Table(data, colWidths=[lebar * 0.60, lebar * 0.06, lebar * 0.34])
        gaya = [
            ("TOPPADDING", (0, 0), (-1, -1), 1.2), ("BOTTOMPADDING", (0, 0), (-1, -1), 1.2),
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]
        for i, item in enumerate(baris):
            if item[1] is None:
                gaya += [("SPAN", (0, i), (2, i)), ("TOPPADDING", (0, i), (-1, i), 4)]
        t.setStyle(TableStyle(gaya))
        return t

    kolom_kiri = []
    if komisi_total:
        kolom_kiri.append(("Total Komisi Barber", _rupiah(komisi_total)))
    if uang_harian_total:
        kolom_kiri.append(("Total Uang Harian", _rupiah(uang_harian_total)))
    if tips_total:
        kolom_kiri.append(("Total Tips", _rupiah(tips_total)))
    for role, total in non_barber_per_role.items():
        if total:
            kolom_kiri.append((f"Total Gaji {_label_jabatan(role)}", _rupiah(total)))

    kolom_kanan = []
    if ada_reimburse:
        kolom_kanan.append(("Total Reimburse", _rupiah(reimburse_total)))
    if ada_kasbon:
        kolom_kanan.append(("Total Kasbon Dibayar", f"-{_rupiah(kasbon_total)}"))
    if rincian_service:
        kolom_kanan.append(("Rekap Service", None))
        for svc in rincian_service:
            kolom_kanan.append((svc["nama_service"], str(svc["jumlah"]), "kiri"))
    if not kolom_kiri:
        kolom_kiri.append(("-", ""))

    # Lebar tiga kotak + dua celah
    celah = 8
    lebar_label_kotak = lebar_total * 0.17
    lebar_total_kotak = lebar_total * 0.22
    lebar_tengah = lebar_total - lebar_label_kotak - lebar_total_kotak - 2 * celah
    pad = 10
    isi_tengah_w = lebar_tengah - 2 * pad
    if kolom_kanan:
        w_kiri, w_kanan = isi_tengah_w * 0.5 - 8, isi_tengah_w * 0.5 - 8
        tengah = Table([[_daftar(kolom_kiri, w_kiri), _daftar(kolom_kanan, w_kanan)]],
                       colWidths=[isi_tengah_w * 0.5, isi_tengah_w * 0.5])
        tengah.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (0, 0), 8),
            ("LEFTPADDING", (1, 0), (1, 0), 12), ("RIGHTPADDING", (1, 0), (1, 0), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
            ("LINEAFTER", (0, 0), (0, 0), 0.8, _UNGU_GARIS),
        ]))
    else:
        tengah = _daftar(kolom_kiri, isi_tengah_w * 0.6)

    # Kotak kiri: ikon + "Ringkasan Periode"
    gaya_judul_blok = ParagraphStyle("kr-judul-blok", fontName=_FB, fontSize=11, leading=14, textColor=_UNGU_GELAP)
    isi_kiri = Table([[_IkonKalkulator(34), Paragraph("Ringkasan<br/>Periode", gaya_judul_blok)]],
                     colWidths=[34 + 8, lebar_label_kotak - 2 * pad - 34 - 8])
    isi_kiri.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))

    # Kotak kanan: Total Diterima
    gaya_total_label = ParagraphStyle("kr-total-label", fontName=_FB, fontSize=11.5, leading=15,
                                       textColor=_UNGU, alignment=1)
    gaya_total_nilai = ParagraphStyle("kr-total-nilai", fontName=_FXB, fontSize=17, leading=22,
                                       textColor=_UNGU_GELAP, alignment=1)
    isi_total = Table([[Paragraph("Total Diterima", gaya_total_label)], [Paragraph(_rupiah(total_diterima), gaya_total_nilai)]],
                      colWidths=[lebar_total_kotak - 2 * pad])
    isi_total.setStyle(TableStyle([
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))

    tinggi = max(_KotakBulat(x, w, colors.white, colors.white, pad=pad).tinggi_isi()
                 for x, w in ((isi_kiri, lebar_label_kotak), (tengah, lebar_tengah), (isi_total, lebar_total_kotak)))
    kotak_kiri = _KotakBulat(isi_kiri, lebar_label_kotak, _UNGU_KEPALA, _UNGU_GARIS, tinggi=tinggi, pad=pad)
    # Daftar total di tengah TANPA kotak (sesuai gambar contoh Owner).
    kotak_tengah = _KotakBulat(tengah, lebar_tengah, None, None, tinggi=tinggi, pad=pad)
    kotak_total = _KotakBulat(isi_total, lebar_total_kotak, colors.HexColor("#E4D8FA"), _UNGU_GARIS, tinggi=tinggi, pad=pad)

    strip = Table([[kotak_kiri, "", kotak_tengah, "", kotak_total]],
                  colWidths=[lebar_label_kotak, celah, lebar_tengah, celah, lebar_total_kotak])
    strip.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    return strip


def _bangun_pdf(judul: str, periode: str, dicetak_oleh: str, header_kolom: list, baris: list,
                 col_widths: list | None = None, ringkasan_tambahan: list | None = None,
                 landscape_page: bool = False, extra_style: list | None = None,
                 tenant_id: int | None = None) -> bytes:
    """`landscape_page`/`extra_style` (REVISI Rapikan PDF Rekap Periode
    Ringkasan): KHUSUS dipakai laporan yang kolomnya terlalu banyak untuk
    muat rapi di lebar A4 potret (Rekap Periode Ringkasan) -- default TETAP
    False/None untuk SEMUA laporan lain di file ini, jadi tidak ada laporan
    lain yang tata letaknya berubah sama sekali. `extra_style` = daftar
    command TableStyle TAMBAHAN (mis. ALIGN per kolom), diterapkan SETELAH
    _gaya_tabel() supaya bisa menimpa/melengkapi tanpa mengubah gaya dasar
    yang dipakai laporan lain."""
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=landscape(A4) if landscape_page else A4,
        # Margin kiri-kanan dibuat SEKECIL MUNGKIN (bukan atas-bawah, yang
        # tetap dipakai untuk area header/nomor halaman) supaya tabel
        # tampil "full" selebar mungkin -- 8mm masih menyisakan sedikit
        # ruang aman cetak (kebanyakan printer tidak bisa benar-benar cetak
        # sampai tepi kertas 0mm).
        topMargin=(30 if landscape_page else 46) * mm, bottomMargin=16 * mm, leftMargin=8 * mm, rightMargin=8 * mm,
        title=judul,
    )
    styles = getSampleStyleSheet()
    elemen = [Spacer(1, 2 * mm)]

    if not baris:
        elemen.append(Paragraph("Tidak ada data pada periode ini.", styles["Normal"]))
    else:
        data_tabel = [[_kepala(h) for h in header_kolom]] + baris
        tabel = Table(data_tabel, colWidths=col_widths, repeatRows=1)
        gaya = _gaya_tabel(padat=landscape_page)
        if extra_style:
            for command in extra_style:
                gaya.add(*command)
        tabel.setStyle(gaya)
        elemen.append(tabel)

        if ringkasan_tambahan:
            elemen.append(Spacer(1, 4 * mm))
            for baris_ringkasan in ringkasan_tambahan:
                # REDESIGN Rapikan PDF Rekap Detail/Ringkasan: item BUKAN lagi
                # SELALU string -- buat_pdf_rekap_transaksi()/buat_pdf_rekap_
                # transaksi_ringkasan() sekarang mengirim SATU flowable (Table
                # kotak dari _bangun_kotak_ringkasan()) menggantikan daftar
                # string lama. Laporan lain (Rekap Bulanan/Pengeluaran/dst)
                # TIDAK diubah -- tetap mengirim list string apa adanya, jadi
                # cabang isinstance ini TIDAK mengubah tampilannya sama sekali.
                if isinstance(baris_ringkasan, str):
                    elemen.append(Paragraph(baris_ringkasan, _RINGKASAN_STYLE))
                else:
                    elemen.append(baris_ringkasan)

    on_page = _header_footer_factory(judul, periode, dicetak_oleh, tenant_id=tenant_id)
    doc.build(elemen, onFirstPage=on_page, onLaterPages=on_page)
    return buf.getvalue()


# Judul sub-bagian dalam PDF multi-tabel (lihat _bangun_pdf_sections()) --
# HANYA dipakai halaman Komisi yang punya dua tabel (Riwayat Komisi Dasar +
# Daftar Penyesuaian) dalam satu PDF, supaya keduanya jelas beda bagian.
class _JudulSeksi(Flowable):
    """Judul seksi ("Rekap Barber"/"Rekap Non-Barber") dengan ikon ungu di
    kiri -- gunting untuk Barber, dua orang untuk Non-Barber."""

    def __init__(self, teks: str):
        super().__init__()
        self.teks = teks
        self.orang = "Non-Barber" in teks

    def wrap(self, availWidth, availHeight):
        self.width = availWidth
        return availWidth, 24

    def draw(self):
        c = self.canv
        c.saveState()
        c.setStrokeColor(_UNGU)
        c.setLineWidth(1.4)
        c.setLineCap(1)
        if self.orang:
            for dx, r in ((5, 3.0), (14.5, 2.4)):  # dua kepala + bahu
                c.circle(4 + dx, 14, r, stroke=1, fill=0)
                p = c.beginPath()
                p.moveTo(4 + dx - r - 2.5, 4)
                p.curveTo(4 + dx - r - 2.5, 10.5, 4 + dx + r + 2.5, 10.5, 4 + dx + r + 2.5, 4)
                c.drawPath(p, stroke=1, fill=0)
        else:  # gunting
            c.circle(5, 4.5, 2.6, stroke=1, fill=0)
            c.circle(15, 4.5, 2.6, stroke=1, fill=0)
            c.line(6.7, 6.6, 15.5, 17.5)
            c.line(13.3, 6.6, 4.5, 17.5)
        c.restoreState()
        c.setFillColor(_TINTA_KEPALA)
        c.setFont(_FB, 13)
        c.drawString(27, 5, self.teks)


_SUBJUDUL_STYLE = ParagraphStyle("subjudul-laporan", fontName=_FB, fontSize=11, leading=15,
                                   textColor=_UNGU_GELAP, spaceBefore=2, spaceAfter=3)


def _bangun_pdf_sections(judul: str, periode: str, dicetak_oleh: str, sections: list,
                          ringkasan_tambahan: list | None = None, tenant_id: int | None = None,
                          landscape_page: bool = False) -> bytes:
    """Sama seperti _bangun_pdf(), tapi mendukung LEBIH DARI SATU tabel
    dalam satu PDF (masing-masing didahului sub-judul) -- dipakai halaman
    yang PDF cetak-langsungnya perlu menampilkan lebih dari satu tabel data
    yang sedang tampil di halaman itu (lihat buat_pdf_komisi_list(), DAN
    REDESIGN Rekap Detail/Ringkasan -- tabel Barber & Non-Barber terpisah,
    contoh gambar disetujui Owner).
    sections = list of {"subjudul": str, "header": list, "baris": list,
    "col_widths": list|None, "extra_style": list|None} -- `extra_style`
    PER SECTION (BEDA dari _bangun_pdf() yang satu `extra_style` untuk satu
    tabel) karena tiap section bisa punya kolom yang beda sama sekali."""
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=landscape(A4) if landscape_page else A4,
        topMargin=(30 if landscape_page else 46) * mm, bottomMargin=16 * mm, leftMargin=8 * mm, rightMargin=8 * mm,
        title=judul,
    )
    styles = getSampleStyleSheet()
    elemen = [Spacer(1, 2 * mm)]

    for sec in sections:
        if sec["subjudul"].startswith("Rekap Barber") or sec["subjudul"].startswith("Rekap Non-Barber"):
            elemen.append(_JudulSeksi(sec["subjudul"]))
        else:
            elemen.append(Paragraph(sec["subjudul"], _SUBJUDUL_STYLE))
        baris = sec["baris"]
        if not baris:
            elemen.append(Paragraph("Tidak ada data pada periode ini.", styles["Normal"]))
        else:
            data_tabel = [[_kepala(h) for h in sec["header"]]] + baris
            tabel = Table(data_tabel, colWidths=sec.get("col_widths"), repeatRows=1)
            gaya = _gaya_tabel(padat=landscape_page)
            if sec.get("extra_style"):
                for command in sec["extra_style"]:
                    gaya.add(*command)
            tabel.setStyle(gaya)
            elemen.append(tabel)
        elemen.append(Spacer(1, 4 * mm))

    if ringkasan_tambahan:
        for baris_ringkasan in ringkasan_tambahan:
            # Lihat catatan sama di _bangun_pdf() -- item BUKAN lagi SELALU
            # string, bisa satu flowable (kotak _bangun_kotak_ringkasan()).
            if isinstance(baris_ringkasan, str):
                elemen.append(Paragraph(baris_ringkasan, _RINGKASAN_STYLE))
            else:
                elemen.append(baris_ringkasan)

    on_page = _header_footer_factory(judul, periode, dicetak_oleh, tenant_id=tenant_id)
    doc.build(elemen, onFirstPage=on_page, onLaterPages=on_page)
    return buf.getvalue()


# Lebar kolom Laporan Transaksi (mm), total 194mm = lebar A4 dikurangi
# margin kiri+kanan 8mm masing-masing (lihat _bangun_pdf topMargin/dst) --
# Tanggal/Barber/UangHarian/Komisi/Tips/Libur/Total/Ket. Uang Harian/Komisi/
# Tips/Total disamakan 20mm (semuanya "Rp X.XXX.XXX", perlu lebar yang
# sama supaya tidak membungkus jadi 2 baris), Ket kebagian sisa lebar
# terbanyak (yang isinya paling mungkin panjang).
_LEBAR_KOLOM_TRANSAKSI = [24 * mm, 16 * mm, 20 * mm, 20 * mm, 20 * mm, 10 * mm, 20 * mm, 64 * mm]


def _laporan_transaksi(tanggal_mulai: str, tanggal_selesai: str, barber_id: int | None,
                        dicetak_oleh: str, periode: str, tenant_id: int | None = None):
    """Laporan Transaksi = REKAP per barber untuk seluruh rentang tanggal
    (BUKAN daftar per kunjungan customer lagi) -- kolom Libur (hari) & Ket
    (gabungan catatan manual dari Input Data, masing-masing berlabel
    tanggal) ditambahkan supaya satu baris per barber tetap informatif walau
    sudah dirangkum. Kolom Tanggal berisi teks periode yang SAMA di setiap
    baris (rentang yang dipilih), bukan tanggal per baris seperti dulu.

    Return (header, baris, ringkasan_tambahan) -- 3-tuple KHUSUS jenis ini
    (beda dari _laporan_pengeluaran/_laporan_rekap_bulanan yang tetap
    2-tuple) karena ada baris ringkasan di bawah tabel: Total Semua
    Pendapatan (jumlah kolom Total seluruh baris di atas, sudah termasuk
    Tips) dan Total Jumlah per Service (lintas barber yang tampil, hormat
    filter barber_id yang sama dengan tabelnya)."""
    data = db.get_laporan_transaksi_rekap(tanggal_mulai, tanggal_selesai, barber_id=barber_id, tenant_id=tenant_id)
    header = ["Tanggal", "Barber", "Uang Harian", "Komisi", "Tips", "Libur", "Total", "Ket"]
    baris = []
    for r in data:
        keterangan = "; ".join(f"{_tgl_pendek(c['tanggal'])}: {c['catatan']}" for c in r["catatan_list"])
        baris.append([
            _sel(periode), _sel(r["nama_barber"]), _sel(_rupiah(r["uang_harian"])),
            _sel(_rupiah(r["komisi"])), _sel(_rupiah(r["tips"])), _sel(str(r["hari_libur"])),
            _sel(_rupiah(r["total"])), _sel(keterangan),
        ])

    total_pendapatan = sum(r["total"] for r in data)
    rincian_service = db.get_rincian_service_rentang(tanggal_mulai, tanggal_selesai, barber_id=barber_id,
                                                       tenant_id=tenant_id)
    ringkasan_tambahan = [f"<b>Total Semua Pendapatan: {_rupiah(total_pendapatan)}</b>"]
    if rincian_service:
        ringkasan_tambahan.append("<b>Total Jumlah per Service:</b>")
        ringkasan_tambahan.append(", ".join(f"{s['nama_service']}: {s['jumlah']}" for s in rincian_service))

    return header, baris, ringkasan_tambahan


def _laporan_pengeluaran(tanggal_mulai: str, tanggal_selesai: str, dicetak_oleh: str, tenant_id: int = None):
    data = pengeluaran_db.get_pengeluaran_list(tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
                                                tenant_id=tenant_id)
    header = ["Tanggal", "Kategori", "Keterangan", "Barber", "Jumlah"]
    baris = [[p["tanggal"], p.get("kategori") or "-", p["keterangan"], p.get("nama_barber") or "-",
              _rupiah(p["jumlah"])] for p in data]
    return header, baris


def _laporan_pemasukan(tanggal_mulai: str, tanggal_selesai: str, dicetak_oleh: str, tenant_id: int | None = None):
    data = pemasukan_db.get_pemasukan_list(tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
                                            tenant_id=tenant_id)
    header = ["Tanggal", "Kategori", "Keterangan", "Barber", "Jumlah"]
    baris = [[p["tanggal"], p.get("kategori") or "-", p["keterangan"], p.get("nama_barber") or "-",
              _rupiah(p["jumlah"])] for p in data]
    return header, baris


def _laporan_kasbon(tanggal_mulai: str, tanggal_selesai: str, barber_id: int | None, dicetak_oleh: str,
                     tenant_id: int | None = None):
    """Memenuhi kebutuhan Kasbon "masuk laporan keuangan" -- data APA ADANYA
    lewat kasbon_db.get_kasbon_list() (rentang tanggal bebas, sama seperti
    Laporan Transaksi/Pengeluaran), TIDAK menghitung ulang satu angka pun."""
    data = kasbon_db.get_kasbon_list(barber_id=barber_id, tanggal_mulai=tanggal_mulai,
                                      tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
    header = ["Tanggal", "Barber", "Jumlah Kasbon", "Sisa", "Status", "Keterangan"]
    baris = [[
        _sel(k["tanggal"]), _sel(k["nama_barber"]), _sel(_rupiah(k["jumlah"])), _sel(_rupiah(k["sisa"])),
        _sel("Lunas" if k["status"] == "lunas" else "Belum Lunas"), _sel(k.get("keterangan") or "-"),
    ] for k in data]

    total_diberikan = sum(k["jumlah"] for k in data)
    total_sisa = sum(k["sisa"] for k in data)
    ringkasan_tambahan = [
        f"<b>Total Kasbon Diberikan: {_rupiah(total_diberikan)}</b>",
        f"<b>Total Sisa Belum Lunas: {_rupiah(total_sisa)}</b>",
    ]
    return header, baris, ringkasan_tambahan


def _laporan_rekap_bulanan(tahun: int, bulan: int, barber_id: int | None, dicetak_oleh: str,
                            tenant_id: int | None = None):
    data = db.get_rekap_bulanan_list(tahun, bulan, barber_id=barber_id, tenant_id=tenant_id)
    header = ["Barber", "Jumlah Service", "Komisi", "Tips", "Uang Harian", "Bonus Customer", "Total Pendapatan"]
    baris = [[r["nama_barber"], str(r["jumlah_service"]), _rupiah(r["total_komisi"]), _rupiah(r["tips"]),
              _rupiah(r["uang_harian"]), _rupiah(r["bonus_customer"]), _rupiah(r["total_pendapatan"])]
             for r in data]
    return header, baris


def _laporan_komisi(tahun: int, bulan: int, barber_id: int | None, dicetak_oleh: str,
                     tenant_id: int | None = None):
    """Penyesuaian komisi (bonus/potongan manual) satu bulan kalender --
    data APA ADANYA lewat komisi_penyesuaian_db.get_penyesuaian_list(),
    TIDAK menghitung ulang satu angka pun. Net (Total Bonus - Total
    Potongan) match persis dengan komisi_penyesuaian_db.get_saldo_periode()
    yang dipakai auto-fill Slip Gaji, jadi laporan ini otomatis konsisten
    dengan apa yang sudah tercermin di payroll."""
    data = komisi_penyesuaian_db.get_penyesuaian_list(barber_id=barber_id, tahun=tahun, bulan=bulan,
                                                        tenant_id=tenant_id)
    header = ["Barber", "Jenis", "Jumlah", "Keterangan"]
    baris = [[
        _sel(k["nama_barber"]), _sel("Bonus" if k["jenis"] == "bonus" else "Potongan"),
        _sel(_rupiah(k["jumlah"])), _sel(k.get("keterangan") or "-"),
    ] for k in data]

    total_bonus = sum(k["jumlah"] for k in data if k["jenis"] == "bonus")
    total_potongan = sum(k["jumlah"] for k in data if k["jenis"] == "potongan")
    ringkasan_tambahan = [
        f"<b>Total Bonus: {_rupiah(total_bonus)}</b>",
        f"<b>Total Potongan: {_rupiah(total_potongan)}</b>",
        f"<b>Net: {_rupiah(total_bonus - total_potongan)}</b>",
    ]
    return header, baris, ringkasan_tambahan


def _laporan_reimburse(tanggal_mulai: str, tanggal_selesai: str, barber_id: int | None, dicetak_oleh: str,
                        tenant_id: int | None = None):
    """Klaim reimburse rentang tanggal bebas -- data APA ADANYA lewat
    reimburse_db.get_reimburse_list(), TIDAK menghitung ulang satu angka
    pun. Total Disetujui-lah yang benar-benar berdampak finansial
    (satu-satunya status yang bisa masuk auto-fill Slip Gaji, lihat
    reimburse_db.get_saldo_periode())."""
    data = reimburse_db.get_reimburse_list(barber_id=barber_id, tanggal_mulai=tanggal_mulai,
                                            tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
    label_status = {"pending": "Pending", "disetujui": "Disetujui", "ditolak": "Ditolak"}
    header = ["Tanggal", "Barber", "Kategori", "Nominal", "Status", "Keterangan"]
    baris = [[
        _sel(r["tanggal"]), _sel(r["nama_barber"]), _sel(r["kategori"]), _sel(_rupiah(r["nominal"])),
        _sel(label_status.get(r["status"], r["status"])), _sel(r.get("keterangan") or "-"),
    ] for r in data]

    total_disetujui = sum(r["nominal"] for r in data if r["status"] == "disetujui")
    total_pending = sum(r["nominal"] for r in data if r["status"] == "pending")
    total_ditolak = sum(r["nominal"] for r in data if r["status"] == "ditolak")
    ringkasan_tambahan = [
        f"<b>Total Disetujui: {_rupiah(total_disetujui)}</b>",
        f"Total Pending: {_rupiah(total_pending)}",
        f"Total Ditolak: {_rupiah(total_ditolak)}",
    ]
    return header, baris, ringkasan_tambahan


# Lebar kolom Slip Gaji (mm), total 194mm sama seperti tabel lain di file
# ini (lihat _LEBAR_KOLOM_TRANSAKSI) -- Komponen lebih lebar karena baris
# "Potongan Lain" bisa memuat catatan bebas dari Owner.
_LEBAR_KOLOM_SLIP_GAJI = [110 * mm, 84 * mm]

# Lebar kolom Laporan Kasbon (mm), total 194mm sama seperti tabel lain di
# file ini -- Tanggal/Barber/Jumlah Kasbon/Sisa/Status/Keterangan.
_LEBAR_KOLOM_KASBON = [22 * mm, 28 * mm, 28 * mm, 28 * mm, 24 * mm, 64 * mm]

# Lebar kolom Laporan Komisi (mm), total 194mm -- Barber/Jenis/Jumlah/Keterangan.
_LEBAR_KOLOM_KOMISI = [40 * mm, 24 * mm, 30 * mm, 100 * mm]

# Lebar kolom Laporan Reimburse (mm), total 194mm, proporsi sama persis
# Laporan Kasbon -- Tanggal/Barber/Kategori/Nominal/Status/Keterangan.
_LEBAR_KOLOM_REIMBURSE = [22 * mm, 28 * mm, 28 * mm, 28 * mm, 24 * mm, 64 * mm]


def _periode_text_slip_gaji(row: dict) -> str:
    """Barber: satu bulan kalender penuh (tahun/bulan). Kasir/OB/Kru (Tahap
    13: periode rentang tanggal bebas, row['tanggal_mulai'] terisi): pakai
    _periode_text_rentang() yang sudah ada, sama seperti Laporan Transaksi/
    Pengeluaran."""
    if row.get("tanggal_mulai"):
        return _periode_text_rentang(row["tanggal_mulai"], row["tanggal_selesai"])
    return _periode_text(row["tahun"], row["bulan"])


def buat_slip_gaji_pdf(slip: dict) -> bytes:
    """Slip Gaji satu barber satu periode -- MEMAKAI ULANG tata letak
    _bangun_pdf() yang sama persis dengan Laporan PDF lain di file ini
    (tabel Komponen|Nominal + baris ringkasan Total Diterima di bawahnya),
    TIDAK menghitung ulang satu angka pun sendiri -- seluruh angka `slip`
    sudah final dari slip_gaji_db.buat_slip_gaji()/get_slip_gaji()."""
    periode = f"{_periode_text_slip_gaji(slip)} -- {slip['nama_barber']}"
    label_potongan_lain = "Potongan Lain"
    if slip.get("catatan_potongan"):
        label_potongan_lain += f" ({slip['catatan_potongan']})"
    penyesuaian_komisi = int(slip.get("penyesuaian_komisi") or 0)
    tanda_penyesuaian = "+" if penyesuaian_komisi >= 0 else "-"
    # Karyawan Non-Barber (Kasir/OB/Kru): baris "Gaji Pokok" diganti label
    # yang menunjukkan rincian hari x rate (angka gaji_pokok slip TETAP
    # sama, cuma disimpan lewat jalur berbeda -- lihat slip_gaji_db.py).
    if slip.get("jumlah_hari_masuk") is not None:
        gaji_per_hari = int(slip["gaji_pokok"]) // int(slip["jumlah_hari_masuk"]) if slip["jumlah_hari_masuk"] else 0
        label_gaji = f"Gaji ({slip['jumlah_hari_masuk']} hari x {_rupiah(gaji_per_hari)}/hari)"
    else:
        label_gaji = "Gaji Pokok"
    header = ["Komponen", "Nominal"]
    # MAINTENANCE #1: PDF dinamis -- komponen yang nilainya 0/kosong TIDAK
    # ditampilkan sama sekali (bukan "Rp 0"), formula/field Total Diterima
    # itu sendiri TIDAK berubah (tetap seluruh komponen di bawah, lihat
    # slip_gaji_db.buat_slip_gaji() -- hanya TAMPILANNYA yang jadi dinamis).
    baris_dinamis = [
        (slip["gaji_pokok"], [_sel(label_gaji), _rupiah(slip["gaji_pokok"])]),
        (slip["komisi"], [_sel("Komisi"), _rupiah(slip["komisi"])]),
        (slip["tips"], [_sel("Tips"), _rupiah(slip["tips"])]),
        (slip["uang_harian"], [_sel("Uang Harian"), _rupiah(slip["uang_harian"])]),
        (slip["bonus_customer"], [_sel("Bonus Customer"), _rupiah(slip["bonus_customer"])]),
        (penyesuaian_komisi, [_sel("Penyesuaian Komisi"), f"{tanda_penyesuaian} {_rupiah(abs(penyesuaian_komisi))}"]),
        (slip.get("reimburse") or 0, [_sel("Reimburse"), _rupiah(slip.get("reimburse") or 0)]),
        (slip.get("bonus_manual") or 0, [_sel("Bonus Manual"), _rupiah(slip.get("bonus_manual") or 0)]),
        (slip["potongan_kasbon"], [_sel("Potongan Kasbon"), f"- {_rupiah(slip['potongan_kasbon'])}"]),
        (slip["potongan_lain"], [_sel(label_potongan_lain), f"- {_rupiah(slip['potongan_lain'])}"]),
    ]
    baris = [baris_item for nilai, baris_item in baris_dinamis if nilai]
    status_label = "Sudah Dibayar" if slip["status"] == "sudah_dibayar" else "Belum Dibayar"
    ringkasan_tambahan = [
        f"<b>Total Diterima: {_rupiah(slip['total_diterima'])}</b>",
        f"Status: {status_label}",
    ]
    if slip.get("tanggal_dibayar"):
        ringkasan_tambahan.append(f"Tanggal Dibayar: {slip['tanggal_dibayar']}")
    dicetak_oleh = slip.get("dibuat_oleh") or "-"
    return _bangun_pdf("Slip Gaji", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_SLIP_GAJI, ringkasan_tambahan=ringkasan_tambahan,
                        tenant_id=slip.get("tenant_id"))


def buat_laporan(jenis: str, barber_id: int | None, dicetak_oleh: str,
                  tanggal_mulai: str | None = None, tanggal_selesai: str | None = None,
                  tahun: int | None = None, bulan: int | None = None, tenant_id: int | None = None):
    """Return (bytes_pdf, nama_file). Raise ValueError kalau jenis tidak dikenal
    atau parameter wajib tidak diisi.

    Rekap Bulanan Barber & Komisi dipilih lewat Tahun+Bulan (lihat
    JENIS_TAHUN_BULAN) -- Rekap Bulanan karena perhitungan komisi/bonus/
    uang harian bertumpu pada batas bulan kalender (database.py
    get_ringkasan_barber_bulan()), Komisi karena baris komisi_penyesuaian
    tidak punya kolom tanggal harian sama sekali (terikat tahun+bulan
    saja). Jenis lain (termasuk Reimburse) dipilih lewat rentang tanggal
    bebas (tanggal_mulai/tanggal_selesai) supaya Periode di PDF menunjukkan
    rentang tanggal sebenarnya, bukan cuma Bulan/Tahun.

    FONDASI Multi-Tenant Phase 1.1: `tenant_id` sekarang diteruskan ke
    SELURUH jenis laporan tanpa kecuali (kasbon/reimburse/komisi/pemasukan
    -- lihat _laporan_kasbon/_laporan_reimburse/_laporan_komisi/
    _laporan_pemasukan)."""
    if jenis not in JENIS_VALID:
        raise ValueError(f"Jenis laporan tidak dikenal: {jenis}")

    col_widths = None
    ringkasan_tambahan = None
    if jenis in JENIS_TAHUN_BULAN:
        if not tahun or not bulan:
            raise ValueError(f"Tahun dan Bulan wajib diisi untuk {_judul(jenis)}.")
        if jenis == "komisi":
            header, baris, ringkasan_tambahan = _laporan_komisi(tahun, bulan, barber_id, dicetak_oleh,
                                                                  tenant_id=tenant_id)
            col_widths = _LEBAR_KOLOM_KOMISI
        else:
            header, baris = _laporan_rekap_bulanan(tahun, bulan, barber_id, dicetak_oleh, tenant_id=tenant_id)
        periode = _periode_text(tahun, bulan)
    else:
        if not tanggal_mulai or not tanggal_selesai:
            raise ValueError("Tanggal Dari dan Tanggal Sampai wajib diisi.")
        if tanggal_mulai > tanggal_selesai:
            raise ValueError("Tanggal Dari tidak boleh setelah Tanggal Sampai.")
        periode = _periode_text_rentang(tanggal_mulai, tanggal_selesai)
        if jenis == "transaksi":
            header, baris, ringkasan_tambahan = _laporan_transaksi(
                tanggal_mulai, tanggal_selesai, barber_id, dicetak_oleh, periode, tenant_id=tenant_id,
            )
            col_widths = _LEBAR_KOLOM_TRANSAKSI
        elif jenis == "kasbon":
            header, baris, ringkasan_tambahan = _laporan_kasbon(
                tanggal_mulai, tanggal_selesai, barber_id, dicetak_oleh, tenant_id=tenant_id,
            )
            col_widths = _LEBAR_KOLOM_KASBON
        elif jenis == "reimburse":
            header, baris, ringkasan_tambahan = _laporan_reimburse(
                tanggal_mulai, tanggal_selesai, barber_id, dicetak_oleh, tenant_id=tenant_id,
            )
            col_widths = _LEBAR_KOLOM_REIMBURSE
        elif jenis == "pemasukan":
            header, baris = _laporan_pemasukan(tanggal_mulai, tanggal_selesai, dicetak_oleh, tenant_id=tenant_id)
        else:
            header, baris = _laporan_pengeluaran(tanggal_mulai, tanggal_selesai, dicetak_oleh, tenant_id=tenant_id)

    judul = _judul(jenis)
    konten = _bangun_pdf(judul, periode, dicetak_oleh, header, baris, col_widths, ringkasan_tambahan, tenant_id=tenant_id)
    stamp = datetime.now(WIB).strftime("%Y%m%d-%H%M%S")
    filename = f"laporan_{jenis}_{stamp}.pdf"
    return konten, filename


# =============================================================================
# Cetak PDF LANGSUNG DARI MENU (Revisi Sistem Laporan & PDF)
# =============================================================================
# BEDA dari buat_laporan()/JENIS_VALID di atas (yang khusus dipakai Setting >
# Backup > Download Laporan PDF, dipilih lewat rentang tanggal bebas ATAU
# Tahun+Bulan generik): setiap fungsi buat_pdf_*() di bawah ini menerima
# PERSIS bentuk filter halaman aslinya masing-masing (barber/status/jenis/
# kategori/cari, dst -- bukan cuma tanggal), supaya tombol "Download PDF" di
# halaman itu mencerminkan filter yang SEDANG AKTIF di halaman, bukan filter
# generik. Data tetap diambil APA ADANYA lewat fungsi baca yang sudah ada,
# TIDAK ada satu angka pun dihitung ulang di sini -- murni tata letak PDF,
# sama seperti seluruh isi file ini.


def buat_nama_file(prefix: str) -> str:
    stamp = datetime.now(WIB).strftime("%Y%m%d-%H%M%S")
    return f"{prefix}_{stamp}.pdf"


# REDESIGN (tabel Non-Barber terpisah dari Barber, contoh gambar disetujui
# Owner): "Rekap Transaksi" (Owner/Admin, bukan is_barber) SEKARANG JUGA
# dicetak LANDSCAPE (281mm, sama seperti Rekap Periode Ringkasan & versi
# Barber tunggal di bawah) -- dua tabel terpisah (Barber & Non-Barber)
# ditumpuk VERTIKAL di halaman yang sama (lihat _bangun_pdf_sections()),
# masing-masing BOLEH memakai lebar halaman PENUH karena tidak berbagi
# ruang horizontal. Lebar kolom Rekap Transaksi (mm), total 281mm --
# Tanggal/Barber/Service/Jml Service/Uang Harian/Tips/Pendapatan(/
# Reimburse/Kasbon Dibayar kalau ada)/Total/Ket. (Kolom "Total" ditambah
# sebelum Ket, lebarnya diambil dari jatah Ket -- total tetap 281mm.)
_LEBAR_KOLOM_REKAP_TRANSAKSI = {
    (False, False): [22 * mm, 30 * mm, 50 * mm, 16 * mm, 24 * mm, 22 * mm, 26 * mm, 22 * mm, 69 * mm],
    (True, False):  [22 * mm, 30 * mm, 50 * mm, 16 * mm, 24 * mm, 22 * mm, 26 * mm, 22 * mm, 22 * mm, 47 * mm],
    (False, True):  [22 * mm, 30 * mm, 50 * mm, 16 * mm, 24 * mm, 22 * mm, 26 * mm, 24 * mm, 22 * mm, 45 * mm],
    (True, True):   [22 * mm, 30 * mm, 50 * mm, 16 * mm, 24 * mm, 22 * mm, 26 * mm, 22 * mm, 24 * mm, 22 * mm, 23 * mm],
}

# Lebar kolom Rekap Non-Barber (Kasir/OB/Kru), tabel TERPISAH di bawah
# tabel Barber di atas (sama-sama landscape 281mm) -- Periode/Nama/
# Jabatan/Hari Masuk/Hari Libur/Gaji per Hari/Bonus/Potongan(/Reimburse/
# Kasbon Dibayar kalau ada)/Total Gaji/Catatan. Periode & Catatan kebagian
# porsi terbesar (isinya paling mungkin panjang -- rentang tanggal dan
# catatan bebas).
_LEBAR_KOLOM_REKAP_NONBARBER_DETAIL = {
    (False, False): [38 * mm, 24 * mm, 16 * mm, 18 * mm, 16 * mm, 20 * mm, 18 * mm, 18 * mm, 24 * mm, 89 * mm],
    (True, False):  [38 * mm, 24 * mm, 16 * mm, 18 * mm, 16 * mm, 20 * mm, 18 * mm, 18 * mm, 20 * mm, 24 * mm, 69 * mm],
    (False, True):  [38 * mm, 24 * mm, 16 * mm, 18 * mm, 16 * mm, 20 * mm, 18 * mm, 18 * mm, 22 * mm, 24 * mm, 67 * mm],
    (True, True):   [38 * mm, 24 * mm, 16 * mm, 18 * mm, 16 * mm, 20 * mm, 18 * mm, 18 * mm, 20 * mm, 22 * mm, 24 * mm, 47 * mm],
}

# BUGFIX Rekap Transaksi (KHUSUS Barber, lihat parameter is_barber di
# buat_pdf_rekap_transaksi()): susunan kolom di atas (_LEBAR_KOLOM_REKAP_
# TRANSAKSI, dipakai Owner/Admin -- TIDAK disentuh sama sekali) tidak
# menyertakan kolom Komisi, dan lebarnya (portrait A4, 194mm) sudah pas-
# pasan untuk 8-10 kolom -- terbukti kolom satu kata seperti "Pendapatan"/
# "Reimburse" pecah tengah kata ("Pendapata"/"n") kalau ditambah satu
# kolom lagi (Komisi). Sama seperti Rekap Periode (Ringkasan, lihat
# _LEBAR_HALAMAN_RINGKASAN di bawah) yang sudah lebih dulu pindah ke
# LANDSCAPE untuk alasan yang sama, versi Barber (bisa sampai 11 kolom:
# Tanggal/Nama/Service/Jml Service/Komisi/Uang Harian/Tips/Reimburse/
# Kasbon Dibayar/Pendapatan/Ket) SEKARANG JUGA dicetak landscape (~281mm)
# supaya setiap judul kolom muat satu baris penuh tanpa terpotong (total
# tiap baris di bawah = 281mm, lebar tercetak A4 landscape dikurangi
# margin kiri+kanan 8mm+8mm, SAMA seperti _LEBAR_HALAMAN_RINGKASAN).
_LEBAR_KOLOM_REKAP_TRANSAKSI_BARBER = {
    (False, False): [20 * mm, 30 * mm, 55 * mm, 18 * mm, 24 * mm, 24 * mm, 24 * mm, 26 * mm, 60 * mm],
    (True, False):  [20 * mm, 28 * mm, 50 * mm, 16 * mm, 22 * mm, 22 * mm, 22 * mm, 24 * mm, 24 * mm, 53 * mm],
    (False, True):  [20 * mm, 28 * mm, 50 * mm, 16 * mm, 22 * mm, 22 * mm, 22 * mm, 24 * mm, 24 * mm, 53 * mm],
    (True, True):   [20 * mm, 26 * mm, 46 * mm, 15 * mm, 20 * mm, 20 * mm, 20 * mm, 22 * mm, 22 * mm, 22 * mm, 48 * mm],
}


def _gabung_reimburse_kasbon_kolom(data: list, tahun: int = None, bulan: int = None, barber_id: int = None,
                                    tanggal_mulai: str = None, tanggal_selesai: str = None,
                                    tenant_id: int = None):
    """REVISI (khusus PDF Rekap Transaksi, BEDA dari tampilan layar yang
    tetap pakai reimburse_db.py/kasbon_db.py gabung_ke_rekap_transaksi()
    apa adanya -- baris terpisah): Reimburse & Kasbon Dibayar TIDAK jadi
    baris sendiri, tapi digabung sebagai KOLOM tambahan ke baris yang
    SUDAH ADA di tanggal+barber yang sama (satu tanggal = satu baris) --
    kalau tidak ada baris transaksi/libur di tanggal itu, baru dibuat baris
    baru minimal. Return (data, ada_reimburse, ada_kasbon) -- 2 flag
    terakhir dipakai buat_pdf_rekap_transaksi() untuk MENYEMBUNYIKAN TOTAL
    kolom (bukan cuma mengosongkan nilainya) kalau memang tidak ada
    satupun Reimburse/Kasbon di SELURUH data yang dicetak (baik filter
    satu karyawan maupun semua karyawan)."""
    for r in data:
        r["reimburse"] = 0
        r["kasbon_dibayar"] = 0

    # Baris PERTAMA yang cocok per (barber_id, tanggal) -- jarang ada lebih
    # dari satu transaksi barber yang sama di tanggal yang sama, tapi kalau
    # ada, Reimburse/Kasbon tanggal itu ditempelkan ke satu baris saja
    # (tidak pernah dobel) supaya total tetap benar.
    index = {}
    for r in data:
        index.setdefault((r["barber_id"], r["tanggal"]), r)

    def _tempel(key, jumlah, kolom, catatan, nama_barber):
        row = index.get(key)
        if row is None:
            row = {
                "tipe": "gabungan", "tanggal": key[1], "barber_id": key[0], "nama_barber": nama_barber,
                "daftar_service": "", "jumlah_service": 0, "tips": 0, "uang_harian": 0, "pendapatan": 0,
                "keterangan": "", "reimburse": 0, "kasbon_dibayar": 0,
            }
            index[key] = row
            data.append(row)
        row[kolom] += jumlah
        row["keterangan"] = "; ".join(x for x in [row["keterangan"], catatan] if x)

    for rb in reimburse_db.get_reimburse_list_disetujui(tahun=tahun, bulan=bulan, barber_id=barber_id,
                                                          tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
                                                          tenant_id=tenant_id):
        _tempel((rb["barber_id"], rb["tanggal_approval"]), rb["nominal"], "reimburse",
                f"Reimburse: {rb['kategori']} {_rupiah(rb['nominal'])}", rb["nama_barber"])

    for kb in kasbon_db.get_pembayaran_list_periode(tahun=tahun, bulan=bulan, barber_id=barber_id,
                                                     tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
                                                     tenant_id=tenant_id):
        catatan = f"Kasbon: {_rupiah(kb['jumlah'])} ({kb['keterangan']})" if kb.get("keterangan") else f"Kasbon: {_rupiah(kb['jumlah'])}"
        _tempel((kb["barber_id"], kb["tanggal"]), kb["jumlah"], "kasbon_dibayar", catatan, kb["nama_barber"])

    data.sort(key=lambda r: r["nama_barber"])
    data.sort(key=lambda r: r["tanggal"], reverse=True)
    ada_reimburse = any(r["reimburse"] for r in data)
    ada_kasbon = any(r["kasbon_dibayar"] for r in data)
    return data, ada_reimburse, ada_kasbon


def buat_pdf_rekap_transaksi(tahun: int | None, bulan: int | None, barber_id: int | None, dicetak_oleh: str,
                              tanggal_mulai: str | None = None, tanggal_selesai: str | None = None,
                              tenant_id: int | None = None, is_barber: bool = False) -> bytes:
    """tanggal_mulai/tanggal_selesai (opsional, dikirim dari input Periode
    PDF di halaman Rekap Transaksi) MENGGANTIKAN tahun/bulan sebagai
    periode kalau diisi -- filter tampilan layar (Bulan+Tahun) sendiri
    tidak berubah, ini murni opsi tambahan saat cetak PDF.

    FONDASI Multi-Tenant Phase 1.1: `tenant_id` diteruskan ke SELURUH query
    di bawah, termasuk data_non_barber_db/reimburse_db/kasbon_db yang
    digabung (lihat _gabung_reimburse_kasbon_kolom()) -- Phase 1 sempat
    tidak meneruskannya ke ketiga modul itu, sudah diperbaiki di sini.

    BUGFIX Rekap Transaksi (KHUSUS Barber): `is_barber` (diisi
    routers/rekap.py dari role akun yang login, BUKAN dari barber_id yang
    difilter -- Owner yang memfilter satu barber tetap dapat PDF LAMA apa
    adanya) menambahkan kolom Komisi & mengubah Pendapatan supaya benar-
    benar total baris itu (Komisi+Uang Harian+Tips+Reimburse-Kasbon),
    dicetak LANDSCAPE (lihat _LEBAR_KOLOM_REKAP_TRANSAKSI_BARBER) supaya
    header tidak terpotong. Default False -- susunan kolom/header Owner/
    Admin TIDAK berubah sama sekali (REDESIGN tabel Non-Barber terpisah
    BELAKANGAN membuat is_barber=False juga ikut dicetak landscape, lihat
    komentar di titik return masing-masing di bawah -- hanya orientasi
    halaman yang berubah, bukan isi/susunannya)."""
    if tanggal_mulai and tanggal_selesai:
        data = db.get_rekap_transaksi_list(barber_id=barber_id, tanggal_mulai=tanggal_mulai,
                                            tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
        # Dukungan Barber + Non-Barber: baris Gaji Non-Barber digabung SEBELUM
        # _gabung_reimburse_kasbon_kolom() supaya Reimburse/Kasbon yang
        # kebetulan jatuh di tanggal yang sama ikut tertempel ke baris itu
        # juga (fungsi itu generik, bekerja untuk baris tipe apapun).
        data = data_non_barber_db.gabung_ke_rekap_transaksi(
            data, barber_id=barber_id, tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
            tenant_id=tenant_id)
        data, ada_reimburse, ada_kasbon = _gabung_reimburse_kasbon_kolom(
            data, barber_id=barber_id, tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
            tenant_id=tenant_id)
        rincian_service = db.get_rincian_service_periode(barber_id=barber_id, tanggal_mulai=tanggal_mulai,
                                                          tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
        periode = _periode_pendek(tanggal_mulai, tanggal_selesai)
    else:
        data = db.get_rekap_transaksi_list(tahun=tahun, bulan=bulan, barber_id=barber_id, tenant_id=tenant_id)
        data = data_non_barber_db.gabung_ke_rekap_transaksi(data, tahun=tahun, bulan=bulan, barber_id=barber_id,
                                                             tenant_id=tenant_id)
        data, ada_reimburse, ada_kasbon = _gabung_reimburse_kasbon_kolom(
            data, tahun=tahun, bulan=bulan, barber_id=barber_id, tenant_id=tenant_id)
        rincian_service = db.get_rincian_service_periode(tahun=tahun, bulan=bulan, barber_id=barber_id,
                                                          tenant_id=tenant_id)
        periode = _periode_pendek_opsional(tahun, bulan)

    if is_barber:
        # Susunan BARU khusus Barber: Komisi ditambahkan setelah Jml
        # Service, Pendapatan DIPINDAH ke akhir (setelah Reimburse/Kasbon
        # Dibayar) supaya benar-benar terbaca sebagai TOTAL baris itu.
        # TIDAK PERNAH ada baris Non-Barber di sini (barber_id yang
        # difilter SELALU milik akun barber yang login -- lihat docstring
        # di atas), jadi tabel terpisah Non-Barber TIDAK relevan untuk
        # cabang ini.
        header = ["Tanggal", "Nama", "Service", "Jml Service", "Komisi", "Uang Harian", "Tips"]
        if ada_reimburse:
            header.append("Reimburse")
        if ada_kasbon:
            header.append("Kasbon Dibayar")
        header += ["Pendapatan", "Ket"]

        baris = []
        for r in data:
            komisi = r["pendapatan"] - r["tips"]
            pendapatan_total = r["pendapatan"] + r["uang_harian"] + r.get("reimburse", 0) - r.get("kasbon_dibayar", 0)
            sel = [
                _sel(_tgl_tampil(r["tanggal"])), _sel_tebal(r["nama_barber"]), _sel_service(r["daftar_service"]),
                _sel(str(r["jumlah_service"])), _sel(_rupiah(komisi)),
                _sel(_rupiah(r["uang_harian"])), _sel(_rupiah(r["tips"])),
            ]
            if ada_reimburse:
                sel.append(_sel(_rupiah(r["reimburse"]) if r["reimburse"] else "-"))
            if ada_kasbon:
                sel.append(_sel(f"-{_rupiah(r['kasbon_dibayar'])}" if r["kasbon_dibayar"] else "-"))
            sel.append(_sel_tebal(_rupiah(pendapatan_total)))
            sel.append(_sel_keterangan(r["keterangan"]))
            baris.append(sel)
    else:
        # REDESIGN Rapikan PDF (tabel Non-Barber terpisah dari Barber,
        # contoh gambar disetujui Owner): baris tipe="non_barber" TIDAK
        # lagi ikut nyempil ke tabel ini (kolom Service/Jml Service/Uang
        # Harian/Tips memang tidak relevan untuknya) -- dipindah ke tabel
        # "Rekap Non-Barber" sendiri di bawah, lihat header_nb/baris_nb.
        #
        # BUGFIX (ditemukan smoke-test manual): _gabung_reimburse_kasbon_
        # kolom() menempelkan Reimburse/Kasbon ke baris yang SUDAH ADA di
        # (barber_id, tanggal) yang SAMA PERSIS -- kalau tidak ketemu (SERING
        # terjadi untuk Non-Barber, yang satu-satunya baris "asli" berpatok
        # di tanggal_mulai, sedangkan tanggal Reimburse/Kasbon jarang persis
        # sama), dibuatkan baris baru tipe="gabungan" TANPA field `jabatan`
        # sama sekali -- kalau tidak ditangani, baris ini SALAH masuk ke
        # tabel Barber (default "barber" kalau jabatan kosong). `jabatan_per_
        # barber` di bawah menelusuri jabatan SEBENARNYA lewat barber_id
        # (dari baris transaksi/libur/non_barber yang SELALU membawa
        # jabatan), supaya baris "gabungan" milik karyawan Non-Barber ikut
        # tersaring keluar dari tabel Barber.
        jabatan_per_barber = {}
        for r in data:
            if r.get("jabatan") and r["barber_id"] not in jabatan_per_barber:
                jabatan_per_barber[r["barber_id"]] = r["jabatan"]

        def _non_barber_row(r):
            jabatan = r.get("jabatan") or jabatan_per_barber.get(r["barber_id"])
            return (jabatan or "barber") != "barber"

        header = ["Tanggal", "Nama", "Service", "Jml Service", "Uang Harian", "Tips", "Pendapatan"]
        if ada_reimburse:
            header.append("Reimburse")
        if ada_kasbon:
            header.append("Kasbon Dibayar")
        # PERMINTAAN Owner: kolom "Total" per baris -- SAMA PERSIS rumus
        # "Pendapatan" (sebenarnya Total) di cabang is_barber di atas
        # (Pendapatan + Uang Harian + Reimburse - Kasbon). TIDAK menggantikan
        # kolom "Pendapatan" yang sudah ada (itu tetap Komisi+Tips apa
        # adanya) -- kolom BARU ditambahkan di akhir.
        header.append("Total")
        header.append("Ket")

        baris = []
        for r in data:
            if r.get("tipe") == "non_barber" or _non_barber_row(r):
                continue
            sel = [
                _sel(_tgl_tampil(r["tanggal"])), _sel_tebal(r["nama_barber"]), _sel_service(r["daftar_service"]),
                _sel(str(r["jumlah_service"])), _sel(_rupiah(r["uang_harian"])), _sel(_rupiah(r["tips"])),
                _sel(_rupiah(r["pendapatan"])),
            ]
            if ada_reimburse:
                sel.append(_sel(_rupiah(r["reimburse"]) if r["reimburse"] else "-"))
            if ada_kasbon:
                sel.append(_sel(f"-{_rupiah(r['kasbon_dibayar'])}" if r["kasbon_dibayar"] else "-"))
            total_baris = r["pendapatan"] + r["uang_harian"] + r.get("reimburse", 0) - r.get("kasbon_dibayar", 0)
            sel.append(_sel_tebal(_rupiah(total_baris)))
            sel.append(_sel_keterangan(r["keterangan"]))
            baris.append(sel)

        # Tabel "Rekap Non-Barber" (Kasir/OB/Kru) -- SATU baris per periode
        # data_non_barber (BEDA dari Ringkasan yang satu baris per
        # karyawan, lihat buat_pdf_rekap_transaksi_ringkasan()), kolomnya
        # memakai field nb_* yang disiapkan data_non_barber_db.py::
        # gabung_ke_rekap_transaksi() khusus untuk ini. Reimburse/Kasbon
        # DIHITUNG ULANG di sini (BUKAN cuma baca r["reimburse"]/r["kasbon_
        # dibayar"] bawaan baris non_barber-nya sendiri) -- menjumlah
        # SEMUA baris barber_id yang sama yang tanggalnya jatuh di dalam
        # rentang periode ini, supaya baris "gabungan" (lihat catatan di
        # atas) ikut terhitung, bukan hilang begitu saja dari tabel ini.
        baris_nb_mentah = [r for r in data if r.get("tipe") == "non_barber"]
        header_nb = ["Periode", "Nama", "Jabatan", "Hari Masuk", "Hari Libur", "Gaji/Hari", "Bonus", "Potongan"]
        if ada_reimburse:
            header_nb.append("Reimburse")
        if ada_kasbon:
            header_nb.append("Kasbon Dibayar")
        header_nb += ["Total Gaji", "Catatan"]

        baris_nb = []
        for r in baris_nb_mentah:
            reimburse_periode = sum(
                x.get("reimburse", 0) for x in data
                if x["barber_id"] == r["barber_id"] and r["tanggal"] <= x["tanggal"] <= r["tanggal_selesai"]
            )
            kasbon_periode = sum(
                x.get("kasbon_dibayar", 0) for x in data
                if x["barber_id"] == r["barber_id"] and r["tanggal"] <= x["tanggal"] <= r["tanggal_selesai"]
            )
            total_gaji = r["pendapatan"] + reimburse_periode - kasbon_periode
            sel = [
                _sel(f"{_tgl_tampil(r['tanggal'])} s/d {_tgl_tampil(r['tanggal_selesai'])}"), _sel_tebal(r["nama_barber"]),
                _sel(_label_jabatan(r.get("jabatan"))), _sel(str(r["nb_hari_masuk"])), _sel(str(r["nb_hari_libur"])),
                _sel(_rupiah(r["nb_gaji_per_hari"])), _sel(_rupiah(r["nb_bonus"]) if r["nb_bonus"] else "-"),
                _sel(_rupiah(r["nb_potongan"]) if r["nb_potongan"] else "-"),
            ]
            if ada_reimburse:
                sel.append(_sel(_rupiah(reimburse_periode) if reimburse_periode else "-"))
            if ada_kasbon:
                sel.append(_sel(f"-{_rupiah(kasbon_periode)}" if kasbon_periode else "-"))
            sel.append(_sel_tebal(_rupiah(total_gaji)))
            sel.append(_sel(r.get("catatan") or "-"))
            baris_nb.append(sel)

    # MAINTENANCE #1 (bugfix): Ringkasan di bawah tabel SEBELUMNYA menjumlah
    # "Total Pendapatan Barber" dari get_pendapatan_transaksi() = total_komisi
    # + tips SAJA (lihat database.py) -- Uang Harian ditampilkan per-baris di
    # tabel TAPI TIDAK PERNAH ikut dijumlahkan ke total manapun di bawahnya,
    # jadi "Total Keseluruhan" secara diam-diam kurang sebesar total Uang
    # Harian periode itu. Diperbaiki dengan menjumlahkan Komisi/Uang Harian/
    # Tips SEBAGAI TIGA ANGKA TERPISAH (Uang Harian di-dedup per (barber,
    # tanggal) -- SATU baris per hari itu di tabel bisa terwakili lebih dari
    # satu baris transaksi kalau barber itu dicatat lebih dari sekali hari
    # yang sama, dan tiap baris membawa nilai Uang Harian hari itu yang SAMA
    # apa adanya, lihat get_rekap_transaksi_list() -- menjumlah apa adanya
    # per-baris akan melipatgandakannya).
    #
    # Susunan & tampilan dinamis (MAINTENANCE #1): Komisi/Uang Harian/Tips/
    # Gaji Non-Barber per role/Reimburse/Kasbon HANYA ditampilkan kalau
    # nilainya bukan nol -- baris yang nilainya 0 TIDAK ditampilkan sama
    # sekali (bukan ditampilkan sebagai "Rp0"), lalu Rincian Service (HANYA
    # service yang jumlahnya > 0 -- get_rincian_service_periode() sudah
    # begitu dari awal), diakhiri "Total Diterima" (dulu "Total Keseluruhan").
    komisi_total = sum(r["pendapatan"] - r["tips"] for r in data if r.get("tipe") != "non_barber")
    tips_total = sum(r["tips"] for r in data if r.get("tipe") != "non_barber")
    uang_harian_per_hari = {}
    for r in data:
        if r.get("tipe") == "transaksi":
            uang_harian_per_hari[(r["barber_id"], r["tanggal"])] = r["uang_harian"]
    uang_harian_total = sum(uang_harian_per_hari.values())
    reimburse_total = sum(r["reimburse"] for r in data)
    kasbon_total = sum(r["kasbon_dibayar"] for r in data)

    non_barber_per_role = {}
    for r in data:
        if r.get("tipe") != "non_barber":
            continue
        role = r.get("jabatan") or "lainnya"
        non_barber_per_role[role] = non_barber_per_role.get(role, 0) + r["pendapatan"]
    gaji_non_barber_total = sum(non_barber_per_role.values())

    total_diterima = komisi_total + uang_harian_total + tips_total + gaji_non_barber_total + reimburse_total - kasbon_total
    if is_barber:
        # Barber tunggal dicetak LANDSCAPE -- _LEBAR_HALAMAN_RINGKASAN
        # (281mm, didefinisikan di bawah) dipakai bersama di sini, nilai
        # SAMA (A4 landscape dikurangi margin kiri+kanan 8mm+8mm).
        kotak = _bangun_kotak_ringkasan(komisi_total, uang_harian_total, tips_total, non_barber_per_role,
                                         reimburse_total, kasbon_total, ada_reimburse, ada_kasbon, total_diterima,
                                         rincian_service, lebar_total=_LEBAR_HALAMAN_RINGKASAN)
        return _bangun_pdf("Rekap Detail", periode, dicetak_oleh, header, baris,
                            col_widths=_LEBAR_KOLOM_REKAP_TRANSAKSI_BARBER[(ada_reimburse, ada_kasbon)],
                            ringkasan_tambahan=[kotak], landscape_page=True, tenant_id=tenant_id)
    # REDESIGN (tabel Non-Barber terpisah): sekarang dicetak LANDSCAPE
    # (281mm, SAMA seperti cabang is_barber & Rekap Periode Ringkasan di
    # atas) -- dua tabel ditumpuk vertikal (Barber lalu Non-Barber, kalau
    # ada datanya) lewat _bangun_pdf_sections(), masing-masing memakai
    # lebar halaman PENUH.
    kotak = _bangun_kotak_ringkasan(komisi_total, uang_harian_total, tips_total, non_barber_per_role,
                                     reimburse_total, kasbon_total, ada_reimburse, ada_kasbon, total_diterima,
                                     rincian_service, lebar_total=_LEBAR_HALAMAN_RINGKASAN)
    sections = [{
        "subjudul": "Rekap Barber", "header": header, "baris": baris,
        "col_widths": _LEBAR_KOLOM_REKAP_TRANSAKSI[(ada_reimburse, ada_kasbon)],
    }]
    if baris_nb:
        sections.append({
            "subjudul": "Rekap Non-Barber (Kasir / OB / Kru)", "header": header_nb, "baris": baris_nb,
            "col_widths": _LEBAR_KOLOM_REKAP_NONBARBER_DETAIL[(ada_reimburse, ada_kasbon)],
        })
    return _bangun_pdf_sections("Rekap Detail", periode, dicetak_oleh, sections,
                                 ringkasan_tambahan=[kotak], landscape_page=True, tenant_id=tenant_id)


# REVISI (Rapikan tampilan PDF Rekap Periode Ringkasan): laporan ini bisa
# sampai 13 kolom (Reimburse/Kasbon Dibayar/Gaji Non-Barber dinamis, sama
# seperti Rekap Detail) -- TIDAK muat rapi di lebar A4 potret (194mm) tanpa
# memaksa kolom nominal jadi sempit dan angkanya terpotong ke baris kedua.
# Laporan ini SEKARANG dicetak LANDSCAPE (lihat buat_pdf_rekap_transaksi_
# ringkasan() -> landscape_page=True), memberi ~281mm lebar tercetak --
# HANYA laporan ini, seluruh laporan lain di file ini TETAP potret A4 apa
# adanya (_bangun_pdf() default landscape_page=False).
#
# Lebar kolom nominal (Uang Harian/Tips/Pendapatan/Reimburse/Kasbon Dibayar/
# Gaji Non-Barber/Total) dihitung dari lebar teks Rupiah TERBESAR yang
# realistis ("Rp 99.999.999", 8pt Helvetica) + padding sel, supaya angka
# WAJIB muat satu baris -- lihat komentar tiap nilai di bawah kalau nilai
# ini perlu disesuaikan lagi nanti.
_LEBAR_HALAMAN_RINGKASAN = 281 * mm  # A4 landscape (297mm) dikurangi margin kiri+kanan 8mm+8mm

_LEBAR_TETAP_RINGKASAN = {
    "Nama": 30 * mm,           # nama karyawan, dilebihkan supaya nama panjang tetap satu baris
    "Jml Service": 16 * mm,
    "Hari Libur": 16 * mm,
    "Uang Harian": 23 * mm,    # cukup untuk "Rp 99.999.999" tanpa terpotong
    "Tips": 23 * mm,
    "Pendapatan": 24 * mm,
    "Reimburse": 23 * mm,
    "Kasbon Dibayar": 24 * mm,  # ada prefix "-" tambahan ("-Rp ...")
    "Gaji Non-Barber": 24 * mm,
    "Total": 24 * mm,          # bisa negatif ("Rp -...") kalau kasbon lebih besar dari pendapatan
    # REDESIGN (tabel "Rekap Non-Barber" terpisah, contoh gambar disetujui
    # Owner): kolom KHUSUS tabel itu -- tidak pernah tampil bersamaan
    # dengan "Service"/"Gaji Non-Barber"/dst milik tabel Barber.
    "Jabatan": 18 * mm,
    "Hari Masuk": 20 * mm,
    "Bonus": 20 * mm,
    "Potongan": 20 * mm,
    "Total Gaji": 24 * mm,
}


def _lebar_kolom_ringkasan(kolom: list) -> list:
    """Kolom "Service" & "Keterangan" (satu-satunya yang isinya wajar untuk
    melipat ke banyak baris, lihat _sel_service()/_sel_keterangan())
    berbagi SISA lebar setelah seluruh kolom tetap di atas -- supaya jumlah
    kolom yang tampil (dinamis) tidak perlu tabel lebar per kombinasi.
    Kolom nominal TIDAK PERNAH mengambil dari sisa ini (lebarnya SELALU
    tetap dari _LEBAR_TETAP_RINGKASAN), jadi tidak mungkin ikut menyempit
    walau kolom lain bertambah banyak. REDESIGN (tabel Non-Barber
    terpisah): tabel itu TIDAK punya kolom "Service" sama sekali -- kalau
    cuma "Keterangan" yang ada, SISA lebar diberikan PENUH ke situ (bukan
    dipotong 38% seperti saat "Service" ikut ada), supaya tidak ada ruang
    terbuang percuma."""
    sisa = _LEBAR_HALAMAN_RINGKASAN - sum(_LEBAR_TETAP_RINGKASAN[k] for k in kolom if k not in ("Service", "Keterangan"))
    if "Service" in kolom and "Keterangan" in kolom:
        # Keterangan biasanya menampung lebih banyak baris sekaligus
        # (Catatan + Kasbon + Reimburse + tiap hari Libur) dibanding
        # Service (cuma daftar jenis service), jadi kebagian porsi lebih
        # besar dari sisa lebar.
        lebar_service = sisa * 0.55
        lebar_keterangan = sisa - lebar_service
    elif "Service" in kolom:
        lebar_service, lebar_keterangan = sisa, 0
    else:
        lebar_service, lebar_keterangan = 0, sisa
    hasil = []
    for k in kolom:
        if k == "Service":
            hasil.append(lebar_service)
        elif k == "Keterangan":
            hasil.append(lebar_keterangan)
        else:
            hasil.append(_LEBAR_TETAP_RINGKASAN[k])
    return hasil


# Kolom yang isinya TEKS BEBAS (rata kiri wajar) -- selain ini, seluruh
# kolom Rekap Periode Ringkasan berisi angka/nominal, dirapikan rata kanan
# supaya digit-digitnya sejajar antar baris (lebih mudah dibaca/dibandingkan
# dibanding rata kiri untuk kolom angka).
_KOLOM_TEKS_RINGKASAN = {"Nama", "Service", "Keterangan", "Jabatan"}


def _gaya_kolom_ringkasan(kolom: list) -> list:
    """Command TableStyle TAMBAHAN khusus Rekap Periode Ringkasan (dipakai
    lewat parameter extra_style _bangun_pdf(), TIDAK menyentuh _gaya_tabel()
    dasar yang dipakai laporan lain): header selalu center (rapi terlepas
    dari isi kolom), padding sel eksplisit & seragam (bukan cuma default
    reportlab), kolom angka rata kanan, kolom teks rata kiri."""
    commands = [
        ("ALIGN", (0, 0), (-1, 0), "CENTER"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]
    for i, k in enumerate(kolom):
        align = "LEFT" if k in _KOLOM_TEKS_RINGKASAN else "RIGHT"
        commands.append(("ALIGN", (i, 1), (i, -1), align))
    return commands


def buat_pdf_rekap_transaksi_ringkasan(tahun: int | None, bulan: int | None, barber_id: int | None,
                                        dicetak_oleh: str, tanggal_mulai: str | None = None,
                                        tanggal_selesai: str | None = None, tenant_id: int | None = None) -> bytes:
    """"Rekap Periode (Ringkasan)" -- jenis laporan BARU di menu Rekap
    Transaksi (Perbaikan Alur Cetak PDF), satu baris per karyawan untuk
    SELURUH periode (BEDA dari buat_pdf_rekap_transaksi() / "Rekap Detail"
    yang satu baris per transaksi/hari, TIDAK diubah sama sekali). Data
    sumber & rumus grand total SAMA PERSIS dengan Rekap Detail (dibangun
    dari baris gabungan yang sama), hanya ditampilkan diringkas per
    karyawan lewat rekap_ringkasan.ringkas_per_karyawan() -- murni
    penjumlahan, tidak menghitung ulang satu angka pun."""
    if tanggal_mulai and tanggal_selesai:
        data = db.get_rekap_transaksi_list(barber_id=barber_id, tanggal_mulai=tanggal_mulai,
                                            tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
        data = reimburse_db.gabung_ke_rekap_transaksi(data, barber_id=barber_id, tanggal_mulai=tanggal_mulai,
                                                       tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
        data = kasbon_db.gabung_ke_rekap_transaksi(data, barber_id=barber_id, tanggal_mulai=tanggal_mulai,
                                                    tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
        data = data_non_barber_db.gabung_ke_rekap_transaksi(data, barber_id=barber_id, tanggal_mulai=tanggal_mulai,
                                                             tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
        rincian_service = db.get_rincian_service_periode(barber_id=barber_id, tanggal_mulai=tanggal_mulai,
                                                          tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
        periode = _periode_pendek(tanggal_mulai, tanggal_selesai)
    else:
        data = db.get_rekap_transaksi_list(tahun=tahun, bulan=bulan, barber_id=barber_id, tenant_id=tenant_id)
        data = reimburse_db.gabung_ke_rekap_transaksi(data, tahun=tahun, bulan=bulan, barber_id=barber_id,
                                                       tenant_id=tenant_id)
        data = kasbon_db.gabung_ke_rekap_transaksi(data, tahun=tahun, bulan=bulan, barber_id=barber_id,
                                                    tenant_id=tenant_id)
        data = data_non_barber_db.gabung_ke_rekap_transaksi(data, tahun=tahun, bulan=bulan, barber_id=barber_id,
                                                             tenant_id=tenant_id)
        rincian_service = db.get_rincian_service_periode(tahun=tahun, bulan=bulan, barber_id=barber_id,
                                                          tenant_id=tenant_id)
        periode = _periode_pendek_opsional(tahun, bulan)

    ringkas = rekap_ringkasan.ringkas_per_karyawan(data)
    ada_reimburse = any(r["reimburse"] for r in ringkas)
    ada_kasbon = any(r["kasbon_dibayar"] for r in ringkas)

    # REDESIGN Rapikan PDF (tabel Non-Barber terpisah dari Barber, contoh
    # gambar disetujui Owner): karyawan Non-Barber (jabatan BUKAN "barber",
    # lihat data_non_barber_db.py::_pastikan_non_barber() -- barber TIDAK
    # PERNAH bisa punya baris Non-Barber) dipindah ke tabel "Rekap Non-
    # Barber" sendiri, BUKAN lagi kolom "Gaji Non-Barber" yang nyempil di
    # tabel Barber.
    ringkas_barber = [r for r in ringkas if (r.get("jabatan") or "barber") == "barber"]
    ringkas_nb = [r for r in ringkas if (r.get("jabatan") or "barber") != "barber"]

    header = ["Nama", "Jml Service", "Service", "Hari Libur", "Uang Harian", "Tips", "Pendapatan"]
    if ada_reimburse:
        header.append("Reimburse")
    if ada_kasbon:
        header.append("Kasbon Dibayar")
    header.append("Total")
    header.append("Keterangan")

    baris = []
    for r in ringkas_barber:
        sel = [
            _sel_tebal(r["nama_barber"]), _sel(str(r["jumlah_service"])),
            _sel_service(r["daftar_service"]), _sel(str(r["hari_libur"])), _sel(_rupiah(r["uang_harian"])),
            _sel(_rupiah(r["tips"])), _sel(_rupiah(r["pendapatan"])),
        ]
        if ada_reimburse:
            sel.append(_sel(_rupiah(r["reimburse"]) if r["reimburse"] else "-"))
        if ada_kasbon:
            sel.append(_sel(f"-{_rupiah(r['kasbon_dibayar'])}" if r["kasbon_dibayar"] else "-"))
        sel.append(_sel_tebal(_rupiah(r["total"])))
        sel.append(_sel_keterangan(r["keterangan"]))
        baris.append(sel)

    # Tabel "Rekap Non-Barber" -- satu baris per KARYAWAN (diringkas lintas
    # periode data_non_barber dalam rentang yang dipilih, BEDA dari Rekap
    # Detail yang satu baris per periode), field nb_* disiapkan
    # rekap_ringkasan.py::ringkas_per_karyawan().
    header_nb = ["Nama", "Jabatan", "Hari Masuk", "Hari Libur", "Bonus", "Potongan"]
    if ada_reimburse:
        header_nb.append("Reimburse")
    if ada_kasbon:
        header_nb.append("Kasbon Dibayar")
    header_nb += ["Total Gaji", "Keterangan"]

    baris_nb = []
    for r in ringkas_nb:
        sel = [
            _sel_tebal(r["nama_barber"]), _sel(_label_jabatan(r["jabatan"])),
            _sel(str(r["nb_hari_masuk"])), _sel(str(r["nb_hari_libur"])),
            _sel(_rupiah(r["nb_bonus"]) if r["nb_bonus"] else "-"),
            _sel(_rupiah(r["nb_potongan"]) if r["nb_potongan"] else "-"),
        ]
        if ada_reimburse:
            sel.append(_sel(_rupiah(r["reimburse"]) if r["reimburse"] else "-"))
        if ada_kasbon:
            sel.append(_sel(f"-{_rupiah(r['kasbon_dibayar'])}" if r["kasbon_dibayar"] else "-"))
        sel.append(_sel_tebal(_rupiah(r["total"])))
        sel.append(_sel_keterangan(r["keterangan"]))
        baris_nb.append(sel)

    # MAINTENANCE #1 (bugfix): ringkasan bawah SEBELUMNYA "SAMA PERSIS
    # rumusnya dengan Rekap Detail" apa adanya -- termasuk BUG-nya (Uang
    # Harian tidak ikut dijumlahkan ke total mana pun, lihat catatan bugfix
    # di buat_pdf_rekap_transaksi() di atas). `ringkas` (dari
    # rekap_ringkasan.ringkas_per_karyawan(), sudah diperbaiki juga) SUDAH
    # men-dedup Uang Harian per (barber, tanggal) per karyawan, jadi
    # menjumlahkannya lintas karyawan di sini aman (tidak perlu dedup lagi).
    komisi_total = sum(r["pendapatan"] - r["tips"] for r in ringkas)
    tips_total = sum(r["tips"] for r in ringkas)
    uang_harian_total = sum(r["uang_harian"] for r in ringkas)
    reimburse_total = sum(r["reimburse"] for r in ringkas)
    kasbon_total = sum(r["kasbon_dibayar"] for r in ringkas)
    non_barber_per_role = {}
    for r in ringkas:
        if not r["gaji_non_barber"]:
            continue
        role = r.get("jabatan") or "lainnya"
        non_barber_per_role[role] = non_barber_per_role.get(role, 0) + r["gaji_non_barber"]
    gaji_non_barber_total = sum(non_barber_per_role.values())

    # Susunan & tampilan dinamis (MAINTENANCE #1): SAMA PERSIS
    # buat_pdf_rekap_transaksi() -- lihat catatan lengkap di sana. REDESIGN
    # Rapikan PDF (contoh gambar disetujui Owner): kotak dua kolom lewat
    # _bangun_kotak_ringkasan() menggantikan daftar string polos lama.
    total_diterima = komisi_total + uang_harian_total + tips_total + gaji_non_barber_total + reimburse_total - kasbon_total
    kotak = _bangun_kotak_ringkasan(komisi_total, uang_harian_total, tips_total, non_barber_per_role,
                                     reimburse_total, kasbon_total, ada_reimburse, ada_kasbon, total_diterima,
                                     rincian_service, lebar_total=_LEBAR_HALAMAN_RINGKASAN)

    sections = [{
        "subjudul": "Rekap Barber", "header": header, "baris": baris,
        "col_widths": _lebar_kolom_ringkasan(header), "extra_style": _gaya_kolom_ringkasan(header),
    }]
    if baris_nb:
        sections.append({
            "subjudul": "Rekap Non-Barber (Kasir / OB / Kru)", "header": header_nb, "baris": baris_nb,
            "col_widths": _lebar_kolom_ringkasan(header_nb), "extra_style": _gaya_kolom_ringkasan(header_nb),
        })
    return _bangun_pdf_sections("Rekap Periode (Ringkasan)", periode, dicetak_oleh, sections,
                                 ringkasan_tambahan=[kotak], landscape_page=True, tenant_id=tenant_id)


# Lebar kolom Rekap Bulanan Barber (mm), total 194mm -- BEDA dari
# _LEBAR_KOLOM di _laporan_rekap_bulanan (dipakai Setting > Backup, kolom
# lebih sedikit): varian halaman ini menyertakan Hari Libur & Target Bonus
# persis seperti tabel pages/rekap.js tab Bulanan. Kolom Reimburse (Tahap
# 12) & Kasbon Dibayar (Tahap 17) ditambahkan sebelum Total.
_LEBAR_KOLOM_REKAP_BULANAN_HALAMAN = [19 * mm, 15 * mm, 20 * mm, 18 * mm, 20 * mm, 12 * mm, 14 * mm, 15 * mm, 19 * mm, 17 * mm, 25 * mm]


def buat_pdf_rekap_bulanan(tahun: int, bulan: int, barber_id: int | None, dicetak_oleh: str,
                            tenant_id: int | None = None) -> bytes:
    data = db.get_rekap_bulanan_list(tahun, bulan, barber_id=barber_id, tenant_id=tenant_id)
    header = ["Barber", "Jml Service", "Komisi", "Tips", "Uang Harian", "Hari Libur", "Target Bonus", "Bonus Cust.", "Reimburse", "Kasbon Dibayar", "Total"]
    # Tahap 17: BUGFIX -- Reimburse sebelumnya ditampilkan sebagai kolom
    # terpisah TAPI tidak ikut dijumlah ke Total. Sekarang Total per baris
    # (dan grand total di ringkasan) diperbaiki: + Reimburse - Kasbon
    # Dibayar (kasbon = pinjaman yang dikembalikan, MENGURANGI, bukan
    # pendapatan seperti Reimburse -- lihat kasbon_db.py).
    baris = []
    total_pendapatan = 0
    for r in data:
        reimburse = reimburse_db.get_saldo_periode(r["barber_id"], tahun, bulan)
        kasbon_dibayar = kasbon_db.get_total_dibayar_periode(r["barber_id"], tahun, bulan)
        total_baris = r["total_pendapatan"] + reimburse - kasbon_dibayar
        total_pendapatan += total_baris
        baris.append([
            _sel_tebal_kiri(r["nama_barber"]), _sel(str(r["jumlah_service"])), _sel(_rupiah(r["total_komisi"])),
            _sel(_rupiah(r["tips"])), _sel(_rupiah(r["uang_harian"])), _sel(str(r["hari_libur"])),
            _sel("Tercapai" if r["target_tercapai"] else "Belum"), _sel(_rupiah(r["bonus_customer"])),
            _sel(_rupiah(reimburse)), _sel(_rupiah(kasbon_dibayar)), _sel_tebal(_rupiah(total_baris)),
        ])
    ringkasan_tambahan = [_bar_total("Total Pendapatan Barber", _rupiah(total_pendapatan), _LEBAR_HALAMAN_POTRET)]
    periode = f"Bulan: {_periode_text(tahun, bulan)}"
    return _bangun_pdf("Rekap Bulanan Barber", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_REKAP_BULANAN_HALAMAN, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


# Lebar kolom Rekap Pengeluaran & Laporan Pemasukan/Pengeluaran (mm), total
# 194mm -- Tanggal/Kategori/Keterangan/Barber/Nominal(/Status).
_LEBAR_KOLOM_PENGELUARAN_TAB_REKAP = [24 * mm, 32 * mm, 78 * mm, 28 * mm, 32 * mm]


def buat_pdf_rekap_pengeluaran(tahun: int | None, bulan: int | None, dicetak_oleh: str,
                                tenant_id: int = None) -> bytes:
    data = pengeluaran_db.get_pengeluaran_list(tahun=tahun, bulan=bulan, tenant_id=tenant_id)
    header = ["Tanggal", "Kategori", "Keterangan", "Barber", "Jumlah"]
    baris = [[
        _sel(_tgl_tampil(p["tanggal"])), _sel_pil(p.get("kategori")), _sel_kiri(p["keterangan"]),
        _sel(p.get("nama_barber") or "-"), _sel_tebal_kanan(_rupiah(p["jumlah"])),
    ] for p in data]
    total = sum(p["jumlah"] for p in data)
    ringkasan_tambahan = [_bar_total("Total Pengeluaran", _rupiah(total), _LEBAR_HALAMAN_POTRET)]
    periode = _periode_pendek_opsional(tahun, bulan)
    return _bangun_pdf("Rekap Pengeluaran", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_PENGELUARAN_TAB_REKAP, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


# Lebar kolom Daftar Slip Gaji (mm), total 194mm -- Periode/Barber/
# Reimburse/Total Diterima/Status, mengikuti kolom tabel pages/slip_gaji.js
# apa adanya (kolom Reimburse ditambahkan Tahap 12).
_LEBAR_KOLOM_SLIP_GAJI_LIST = [26 * mm, 44 * mm, 30 * mm, 34 * mm, 60 * mm]


def buat_pdf_slip_gaji_list(tahun: int | None, bulan: int | None, barber_id: int | None, dicetak_oleh: str,
                             tenant_id: int | None = None) -> bytes:
    data = slip_gaji_db.get_slip_gaji_list(tahun=tahun, bulan=bulan, barber_id=barber_id, tenant_id=tenant_id)
    header = ["Periode", "Barber", "Reimburse", "Total Diterima", "Status"]
    baris = [[
        _sel(_periode_text_slip_gaji(r)), _sel(r["nama_barber"]),
        _sel(_rupiah(r["reimburse"])),
        _sel(_rupiah(r["total_diterima"])),
        _sel("Sudah Dibayar" if r["status"] == "sudah_dibayar" else "Belum Dibayar"),
    ] for r in data]
    total = sum(r["total_diterima"] for r in data)
    ringkasan_tambahan = [f"<b>Total Diterima (semua baris): {_rupiah(total)}</b>"]
    periode = _periode_text_opsional(tahun, bulan)
    return _bangun_pdf("Daftar Slip Gaji", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_SLIP_GAJI_LIST, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


def buat_pdf_kasbon_list(barber_id: int | None, status: str | None, tahun: int | None, bulan: int | None,
                          dicetak_oleh: str, tenant_id: int | None = None) -> bytes:
    """Sama seperti _laporan_kasbon() (Setting > Backup), tapi filter
    tahun/bulan+status persis filter halaman Kasbon (BUKAN rentang tanggal
    bebas)."""
    data = kasbon_db.get_kasbon_list(barber_id=barber_id, status=status, tahun=tahun, bulan=bulan,
                                      tenant_id=tenant_id)
    header = ["Tanggal", "Barber", "Jumlah Kasbon", "Sisa", "Status", "Keterangan"]
    baris = [[
        _sel(k["tanggal"]), _sel(k["nama_barber"]), _sel(_rupiah(k["jumlah"])), _sel(_rupiah(k["sisa"])),
        _sel("Lunas" if k["status"] == "lunas" else "Belum Lunas"), _sel(k.get("keterangan") or "-"),
    ] for k in data]
    total_diberikan = sum(k["jumlah"] for k in data)
    total_sisa = sum(k["sisa"] for k in data)
    ringkasan_tambahan = [
        f"<b>Total Kasbon Diberikan: {_rupiah(total_diberikan)}</b>",
        f"<b>Total Sisa Belum Lunas: {_rupiah(total_sisa)}</b>",
    ]
    periode = _periode_text_opsional(tahun, bulan)
    return _bangun_pdf("Laporan Kasbon", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_KASBON, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


# Lebar kolom Riwayat Komisi (Dasar) dalam PDF Laporan Komisi (mm), total
# 194mm -- Barber/Jml Service/Komisi Dasar/Tips/Uang Harian/Bonus Cust./
# Total Pendapatan, mengikuti tabel tampilkanRiwayatKomisi() di komisi.js.
_LEBAR_KOLOM_RIWAYAT_KOMISI_DASAR = [54 * mm, 20 * mm, 24 * mm, 20 * mm, 24 * mm, 24 * mm, 28 * mm]


def buat_pdf_komisi_list(barber_id: int | None, jenis: str | None, tahun: int, bulan: int, dicetak_oleh: str,
                          tenant_id: int | None = None) -> bytes:
    """PDF dua bagian, PERSIS apa yang tampil di halaman Komisi untuk
    filter Barber/Bulan/Tahun yang sama: Riwayat Komisi (Dasar) (reuse
    db.get_rekap_bulanan_list() apa adanya, TIDAK menghitung ulang) +
    Daftar Penyesuaian Komisi (dengan filter Jenis tambahan yang tidak ada
    di _laporan_komisi() versi Setting > Backup)."""
    riwayat = db.get_rekap_bulanan_list(tahun, bulan, barber_id=barber_id, tenant_id=tenant_id)
    header_riwayat = ["Barber", "Jml Service", "Komisi Dasar", "Tips", "Uang Harian", "Bonus Cust.", "Total Pendapatan"]
    baris_riwayat = [[
        _sel(r["nama_barber"]), _sel(str(r["jumlah_service"])), _sel(_rupiah(r["total_komisi"])),
        _sel(_rupiah(r["tips"])), _sel(_rupiah(r["uang_harian"])), _sel(_rupiah(r["bonus_customer"])),
        _sel(_rupiah(r["total_pendapatan"])),
    ] for r in riwayat]

    data = komisi_penyesuaian_db.get_penyesuaian_list(barber_id=barber_id, tahun=tahun, bulan=bulan, jenis=jenis,
                                                        tenant_id=tenant_id)
    header_penyesuaian = ["Barber", "Jenis", "Jumlah", "Keterangan"]
    baris_penyesuaian = [[
        _sel(k["nama_barber"]), _sel("Bonus" if k["jenis"] == "bonus" else "Potongan"),
        _sel(_rupiah(k["jumlah"])), _sel(k.get("keterangan") or "-"),
    ] for k in data]

    total_bonus = sum(k["jumlah"] for k in data if k["jenis"] == "bonus")
    total_potongan = sum(k["jumlah"] for k in data if k["jenis"] == "potongan")
    ringkasan_tambahan = [
        f"<b>Total Bonus: {_rupiah(total_bonus)}</b>",
        f"<b>Total Potongan: {_rupiah(total_potongan)}</b>",
        f"<b>Net: {_rupiah(total_bonus - total_potongan)}</b>",
    ]
    periode = _periode_text(tahun, bulan)
    sections = [
        {"subjudul": "Riwayat Komisi (Dasar)", "header": header_riwayat, "baris": baris_riwayat,
         "col_widths": _LEBAR_KOLOM_RIWAYAT_KOMISI_DASAR},
        {"subjudul": "Daftar Penyesuaian Komisi", "header": header_penyesuaian, "baris": baris_penyesuaian,
         "col_widths": _LEBAR_KOLOM_KOMISI},
    ]
    return _bangun_pdf_sections("Laporan Komisi", periode, dicetak_oleh, sections,
                                 ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


def buat_pdf_reimburse_list(barber_id: int | None, status: str | None, tahun: int | None, bulan: int | None,
                             dicetak_oleh: str, tenant_id: int | None = None) -> bytes:
    """Sama seperti _laporan_reimburse() (Setting > Backup), tapi filter
    tahun/bulan+status persis filter halaman Reimburse (BUKAN rentang
    tanggal bebas)."""
    data = reimburse_db.get_reimburse_list(barber_id=barber_id, status=status, tahun=tahun, bulan=bulan,
                                            tenant_id=tenant_id)
    label_status = {"pending": "Pending", "disetujui": "Disetujui", "ditolak": "Ditolak"}
    header = ["Tanggal", "Barber", "Kategori", "Nominal", "Status", "Keterangan"]
    baris = [[
        _sel(r["tanggal"]), _sel(r["nama_barber"]), _sel(r["kategori"]), _sel(_rupiah(r["nominal"])),
        _sel(label_status.get(r["status"], r["status"])), _sel(r.get("keterangan") or "-"),
    ] for r in data]
    total_disetujui = sum(r["nominal"] for r in data if r["status"] == "disetujui")
    total_pending = sum(r["nominal"] for r in data if r["status"] == "pending")
    total_ditolak = sum(r["nominal"] for r in data if r["status"] == "ditolak")
    ringkasan_tambahan = [
        f"<b>Total Disetujui: {_rupiah(total_disetujui)}</b>",
        f"Total Pending: {_rupiah(total_pending)}",
        f"Total Ditolak: {_rupiah(total_ditolak)}",
    ]
    periode = _periode_text_opsional(tahun, bulan)
    return _bangun_pdf("Laporan Reimburse", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_REIMBURSE, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


# Lebar kolom Laporan Izin & Cuti (mm), total 194mm -- Barber/Jenis/Mulai/
# Selesai/Alasan/Status, mengikuti tabel pages/izin_cuti.js apa adanya.
_LEBAR_KOLOM_IZIN_CUTI = [30 * mm, 16 * mm, 20 * mm, 20 * mm, 84 * mm, 24 * mm]


def buat_pdf_izin_cuti_list(barber_id: int | None, jenis: str | None, status: str | None, dicetak_oleh: str,
                             tenant_id: int | None = None, tanggal_mulai: str | None = None,
                             tanggal_selesai: str | None = None) -> bytes:
    """Halaman Izin & Cuti (pages/izin_cuti.js) TIDAK punya filter tanggal/
    bulan/tahun sama sekali -- Periode "Semua Periode" kalau `tanggal_mulai`/
    `tanggal_selesai` tidak diisi. KEDUA parameter itu (rentang bebas)
    KHUSUS dipakai FITUR Pembersihan Data Bulanan Otomatis untuk PDF arsip
    SEBELUM baris lama dihapus (lihat data_purge_db.py)."""
    data = izin_cuti_db.get_pengajuan_list(barber_id=barber_id, status=status, jenis=jenis,
                                            tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
                                            tenant_id=tenant_id)
    label_status = {"pending": "Pending", "disetujui": "Disetujui", "ditolak": "Ditolak"}
    header = ["Barber", "Jenis", "Mulai", "Selesai", "Alasan", "Status"]
    baris = [[
        _sel(r["nama_barber"]), _sel("Cuti" if r["jenis"] == "cuti" else "Izin"),
        _sel(r["tanggal_mulai"]), _sel(r["tanggal_selesai"]), _sel(r["alasan"]),
        _sel(label_status.get(r["status"], r["status"])),
    ] for r in data]
    jumlah_disetujui = sum(1 for r in data if r["status"] == "disetujui")
    jumlah_pending = sum(1 for r in data if r["status"] == "pending")
    jumlah_ditolak = sum(1 for r in data if r["status"] == "ditolak")
    ringkasan_tambahan = [
        f"<b>Total Pengajuan: {len(data)}</b> "
        f"(Disetujui: {jumlah_disetujui}, Pending: {jumlah_pending}, Ditolak: {jumlah_ditolak})",
    ]
    periode = f"{tanggal_mulai} s/d {tanggal_selesai}" if tanggal_mulai and tanggal_selesai else "Semua Periode"
    return _bangun_pdf("Laporan Izin & Cuti", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_IZIN_CUTI, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


# Modul BARU Absensi: label status hari ini (5 nilai workflow, lihat
# attendance_db.hitung_status_hari_ini()) + ketepatan check-in (2 nilai,
# kolom terpisah check_in_status) -- lihat penjelasan desain lengkap di
# docstring attendance_db.py.
_LABEL_STATUS_ABSENSI = {
    "belum_check_in": "Belum Check In", "sedang_bekerja": "Sedang Bekerja",
    "sudah_check_out": "Sudah Check Out", "tidak_check_in": "Tidak Check In",
    "tidak_check_out": "Tidak Check Out",
}
_LABEL_KETEPATAN_ABSENSI = {"tepat_waktu": "Tepat Waktu", "terlambat": "Terlambat"}


def _label_status_absensi(row: dict) -> str:
    label = _LABEL_STATUS_ABSENSI.get(row["status"], row["status"])
    ketepatan = _LABEL_KETEPATAN_ABSENSI.get(row.get("check_in_status"))
    return f"{label} ({ketepatan})" if ketepatan and row["status"] == "sedang_bekerja" else label


def _durasi_kerja_text(menit: int | None) -> str:
    if menit is None:
        return "-"
    jam, sisa_menit = divmod(int(menit), 60)
    return f"{jam}j {sisa_menit}m"


def _jam_dari_iso(nilai: str | None) -> str:
    if not nilai:
        return "-"
    return nilai[11:16] if len(nilai) >= 16 else nilai


# Lebar kolom Laporan Absensi (mm), total 194mm -- Barber/Tanggal/Check In/
# Check Out/Status/Durasi Kerja, mengikuti tabel Dashboard Absensi Owner/
# Admin (lihat pages/absensi.js) apa adanya.
_LEBAR_KOLOM_ABSENSI = [40 * mm, 26 * mm, 26 * mm, 26 * mm, 46 * mm, 30 * mm]


def buat_pdf_absensi_list(tanggal: str | None, tanggal_dari: str | None, tanggal_sampai: str | None,
                           barber_id: int | None, status: str | None, dicetak_oleh: str,
                           tenant_id: int | None = None) -> bytes:
    data = attendance_db.get_log_list(tenant_id, tanggal=tanggal, tanggal_dari=tanggal_dari,
                                       tanggal_sampai=tanggal_sampai, barber_id=barber_id, status=status)
    header = ["Barber", "Tanggal", "Check In", "Check Out", "Status", "Durasi Kerja"]
    baris = [[
        _sel(r["nama_barber"]), _sel(r["tanggal"]), _sel(_jam_dari_iso(r.get("check_in_at"))),
        _sel(_jam_dari_iso(r.get("check_out_at"))), _sel(_label_status_absensi(r)),
        _sel(_durasi_kerja_text(r.get("durasi_kerja_menit"))),
    ] for r in data]
    jumlah_terlambat = sum(1 for r in data if r.get("check_in_status") == "terlambat")
    jumlah_tidak_checkin = sum(1 for r in data if r["status"] == "tidak_check_in")
    jumlah_tidak_checkout = sum(1 for r in data if r["status"] == "tidak_check_out")
    ringkasan_tambahan = [
        f"<b>Total Baris: {len(data)}</b> (Terlambat: {jumlah_terlambat}, "
        f"Tidak Check In: {jumlah_tidak_checkin}, Tidak Check Out: {jumlah_tidak_checkout})",
    ]
    if tanggal:
        periode = f"Tanggal {tanggal}"
    elif tanggal_dari or tanggal_sampai:
        periode = _periode_text_rentang(tanggal_dari or tanggal_sampai, tanggal_sampai or tanggal_dari)
    else:
        periode = "Semua Periode"
    return _bangun_pdf("Laporan Absensi", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_ABSENSI, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


# Lebar kolom Laporan Pemasukan/Pengeluaran (mm), total 194mm -- Tanggal/
# Kategori/Keterangan/Barber/Nominal/Status, mengikuti tabel pages/
# pemasukan.js & pages/pengeluaran.js apa adanya (BEDA dari
# _LEBAR_KOLOM_PENGELUARAN_TAB_REKAP di atas yang tidak punya kolom Status).
_LEBAR_KOLOM_PEMASUKAN_PENGELUARAN_HALAMAN = [22 * mm, 30 * mm, 64 * mm, 24 * mm, 32 * mm, 22 * mm]


def buat_pdf_pemasukan_list(tahun: int, bulan: int, kategori: str | None, cari: str | None, dicetak_oleh: str,
                             tenant_id: int | None = None) -> bytes:
    data = pemasukan_db.get_pemasukan_list(tahun=tahun, bulan=bulan, kategori=kategori, cari=cari,
                                            tenant_id=tenant_id)
    header = ["Tanggal", "Kategori", "Keterangan", "Barber", "Nominal", "Status"]
    baris = [[
        _sel(_tgl_tampil(p["tanggal"])), _sel_pil(p.get("kategori")), _sel_kiri(p["keterangan"]),
        _sel(p.get("nama_barber") or "-"), _sel_tebal_kanan(_rupiah(p["jumlah"])),
        _sel("Aktif" if p.get("aktif") else "Nonaktif"),
    ] for p in data]
    total = sum(p["jumlah"] for p in data)
    ringkasan_tambahan = [_bar_total("Total Pemasukan", _rupiah(total), _LEBAR_HALAMAN_POTRET)]
    periode = _periode_text(tahun, bulan)
    return _bangun_pdf("Laporan Pemasukan", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_PEMASUKAN_PENGELUARAN_HALAMAN, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


def buat_pdf_pengeluaran_list(tahun: int, bulan: int, kategori: str | None, cari: str | None, dicetak_oleh: str,
                               tenant_id: int = None) -> bytes:
    data = pengeluaran_db.get_pengeluaran_list(tahun=tahun, bulan=bulan, kategori=kategori, cari=cari,
                                                tenant_id=tenant_id)
    header = ["Tanggal", "Kategori", "Keterangan", "Barber", "Nominal", "Status"]
    baris = [[
        _sel(_tgl_tampil(p["tanggal"])), _sel_pil(p.get("kategori")), _sel_kiri(p["keterangan"]),
        _sel(p.get("nama_barber") or "-"), _sel_tebal_kanan(_rupiah(p["jumlah"])),
        _sel("Aktif" if p.get("aktif") else "Nonaktif"),
    ] for p in data]
    total = sum(p["jumlah"] for p in data)
    ringkasan_tambahan = [_bar_total("Total Pengeluaran", _rupiah(total), _LEBAR_HALAMAN_POTRET)]
    periode = _periode_pendek_opsional(tahun, bulan)
    return _bangun_pdf("Laporan Pengeluaran", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_PEMASUKAN_PENGELUARAN_HALAMAN, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


# Lebar kolom Laporan Uang Kas (mm), total 194mm -- Tanggal/Jenis/Jumlah/
# Keterangan/Saldo Berjalan.
_LEBAR_KOLOM_UANG_KAS = [24 * mm, 20 * mm, 28 * mm, 82 * mm, 40 * mm]


def buat_pdf_uang_kas_list(tahun: int | None, bulan: int | None, dicetak_oleh: str,
                            tenant_id: int | None = None) -> bytes:
    """Saldo Berjalan dihitung di PYTHON (bukan SQL) saat iterasi baris
    SECARA KRONOLOGIS (tertua dulu, kebalikan dari get_penyesuaian_list()
    yang defaultnya terbaru dulu -- ledger yang menunjukkan saldo berjalan
    HARUS dibaca kronologis), mulai dari Saldo Kas Awal -- konsisten
    dengan uang_kas_db.get_saldo_kas()."""
    data = list(reversed(uang_kas_db.get_penyesuaian_list(tahun=tahun, bulan=bulan, tenant_id=tenant_id)))
    saldo_awal = uang_kas_db.get_saldo_awal(tenant_id)["saldo"]
    header = ["Tanggal", "Jenis", "Jumlah", "Keterangan", "Saldo Berjalan"]
    baris = []
    saldo_berjalan = saldo_awal
    for k in data:
        if k["jenis"] == "tambah":
            saldo_berjalan += k["jumlah"]
        else:
            saldo_berjalan -= k["jumlah"]
        baris.append([
            _sel(k["tanggal"]), _sel("Tambah" if k["jenis"] == "tambah" else "Kurang"),
            _sel(_rupiah(k["jumlah"])), _sel(k.get("keterangan") or "-"), _sel(_rupiah(saldo_berjalan)),
        ])
    ringkasan_tambahan = [
        f"Saldo Kas Awal: {_rupiah(saldo_awal)}",
        f"<b>Saldo Akhir: {_rupiah(saldo_berjalan)}</b>",
    ]
    periode = _periode_text_opsional(tahun, bulan)
    return _bangun_pdf("Laporan Uang Kas", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_UANG_KAS, ringkasan_tambahan=ringkasan_tambahan, tenant_id=tenant_id)


# Lebar kolom Riwayat Mutasi Produk (mm), total 194mm -- Tanggal/Produk/
# Tipe/Jumlah/Sisa Stok/Catatan (SAMA PERSIS kolom yang tampil di layar,
# lihat produk.js loadRiwayat()).
_LEBAR_KOLOM_MUTASI_PRODUK = [22 * mm, 40 * mm, 20 * mm, 20 * mm, 22 * mm, 70 * mm]
_MUTASI_TIPE_LABEL = {"restock": "Restock", "jual": "Jual", "tester": "Tester", "saldo_awal": "Saldo Awal"}


def buat_pdf_mutasi_produk(produk_id: int | None, tipe: str | None, tahun: int | None, bulan: int | None,
                            dicetak_oleh: str, tenant_id: int | None = None,
                            tanggal_mulai: str | None = None, tanggal_selesai: str | None = None) -> bytes:
    """Cetak PDF Riwayat Mutasi Produk -- kolom dan datanya SENGAJA sumbernya
    SAMA PERSIS dengan tabel di layar (db.get_mutasi_produk_list(), lihat
    docstring-nya untuk arti kolom `sisa_stok`), memakai filter yang sama
    (produk/tipe/tahun/bulan, tahun/bulan OPSIONAL -- sama seperti
    GET /mutasi -- meski tombol Cetak PDF di produk.js selalu mengisi
    keduanya) supaya PDF yang dicetak selalu identik dengan apa yang sedang
    tampil di halaman Produk saat tombol itu ditekan.

    FITUR Pembersihan Data Bulanan Otomatis: `tanggal_mulai`/`tanggal_selesai`
    (opsional, pola SAMA seperti buat_pdf_rekap_transaksi()) MENGGANTIKAN
    tahun/bulan kalau diisi -- dipakai data_purge_db.py untuk arsip rentang
    arbitrer (bisa lebih dari satu bulan kalender)."""
    data = db.get_mutasi_produk_list(produk_id=produk_id, tipe=tipe, tahun=tahun, bulan=bulan, tenant_id=tenant_id,
                                      tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai)
    header = ["Tanggal", "Produk", "Tipe", "Jumlah", "Sisa Stok", "Catatan"]
    baris = [[
        _sel(m["tanggal"]), _sel(m["nama_produk"]), _sel(_MUTASI_TIPE_LABEL.get(m["tipe"], m["tipe"])),
        _sel(m["jumlah"]), _sel(m["sisa_stok"]), _sel(m.get("catatan") or "-"),
    ] for m in data]
    if tanggal_mulai and tanggal_selesai:
        periode = _periode_text_rentang(tanggal_mulai, tanggal_selesai)
    else:
        periode = _periode_text_opsional(tahun, bulan)
    return _bangun_pdf("Riwayat Mutasi Produk", periode, dicetak_oleh, header, baris,
                        col_widths=_LEBAR_KOLOM_MUTASI_PRODUK, tenant_id=tenant_id)
