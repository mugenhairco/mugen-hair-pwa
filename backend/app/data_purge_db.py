"""data_purge_db.py — FITUR Pembersihan Data Bulanan Otomatis
=============================================================================
Permintaan Owner: setiap tanggal 10, hapus PERMANEN seluruh data operasional
yang sudah lebih lama dari bulan berjalan (tanggal < tanggal 1 bulan ini) --
ATURAN SERAGAM, TIDAK dibedakan siklus pertama kali (catch-up seluruh
backlog lama) vs siklus bulanan biasa (hanya bulan lalu) -- keduanya memakai
cutoff yang SAMA, jadi tenant yang baru pertama kali diaktifkan fiturnya
otomatis "mengejar" seluruh riwayat lamanya di siklus pertama tanpa logika
spesial. Dipicu EKSTERNAL lewat routers/cron_purge_data.py (pola SAMA PERSIS
absensi_reminder_db.py/routers/cron_reminder.py) -- TIDAK ada proses latar
belakang di dalam aplikasi.

Sebelas kategori, DUA kelompok:

1. PERLU ARSIP PDF dulu (dikirim ke email tenant SEBELUM dihapus):
   - Rekap Transaksi Barber -- 1 PDF Detail PER barber (termasuk yang
     sudah nonaktif, lihat get_barbers(hanya_aktif=False)) + 1 PDF
     Ringkasan gabungan SEMUA barber. Data Karyawan Non-Barber (Kasir/OB/
     Kru, lihat data_non_barber_db.py -- tabel TERPISAH dari `transaksi`,
     tapi muncul di laporan "Rekap Transaksi" yang SAMA lewat
     gabung_ke_rekap_transaksi()) IKUT dihapus di sini juga, terarsip
     lewat PDF Ringkasan yang SAMA (TIDAK muncul di PDF Detail per
     barber -- itu khusus barber asli).
   - Riwayat Absensi (attendance_logs) -- 1 PDF gabungan semua barber
     (pola SAMA seperti tombol "Cetak PDF" yang sudah ada di tab Daftar
     Absensi).
   - Riwayat Mutasi Produk (restock/jual/tester) -- 1 PDF gabungan semua
     produk (pola SAMA seperti tombol "Cetak PDF" yang sudah ada di menu
     Produk).
   - Riwayat Izin & Cuti (yang SUDAH diputuskan, status != 'pending') --
     1 PDF gabungan (pola SAMA seperti tombol "Cetak PDF" yang sudah ada
     di halaman Izin & Cuti). Celah ditemukan Owner lewat Rekap production:
     baris Cuti otomatis "Libur ⚠️" (dicatat sistem di izin_cuti, BUKAN
     absensi_libur, saat kuota Libur bulanan habis -- lihat
     kuota_libur_db.tandai_rekap_transaksi_kuota()) tetap tampil di Rekap
     Transaksi walau Transaksi/Absensi periode yang sama sudah dihapus,
     karena kategori ini memang tidak pernah masuk ke desain awal fitur
     ini. Cutoff-nya BISA LEBIH AWAL dari cutoff seragam di atas (lihat
     izin_cuti_db.cutoff_aman_purge() -- kuota Gabungan Izin&Cuti
     Owner-editable BISA periode lebih dari 1 bulan, TIDAK boleh menghapus
     baris yang masih masuk periode kuota yang sedang aktif).
   KEEMPATNYA dikirim lewat SATU email (satu lampiran per PDF) -- supaya
   "sudah terkirim" berarti SATU keputusan all-or-nothing: kalau emailnya
   GAGAL terkirim (Resend belum dikonfigurasi/API error/tenant belum punya
   email terdaftar), KEEMPAT kategori ini TIDAK dihapus siklus ini --
   dicoba lagi bulan depan dengan cutoff yang lebih baru (backlog makin
   besar, bukan hilang). Prinsip: PDF adalah jaring pengaman, menghapus
   data tanpa jaring pengaman itu terkirim MELANGGAR tujuan fitur ini.

2. HAPUS LANGSUNG (tanpa PDF, tidak bergantung status email di atas):
   - Booking Customer (+ turunannya) -- pakai booking_db.hapus_riwayat_booking()
     yang SUDAH ADA (dulu dipakai tombol manual "Reset Riwayat Booking").
   - Log Audit & jejak mentah percobaan Check In/Out (attendance_audit_logs).
   - Riwayat Pengajuan Koreksi Absensi yang SUDAH diputuskan (status !=
     'pending' -- yang masih pending TIDAK PERNAH ikut terhapus).
   - Slip Gaji, BAIK 'belum_dibayar' MAUPUN 'sudah_dibayar' (permintaan
     eksplisit Owner, BEDA dari hapus_slip_gaji() manual yang menolak
     status 'sudah_dibayar') -- lihat slip_gaji_db.hapus_slip_gaji_sebelum()
     untuk penjelasan lengkap penanganan FK kasbon_pembayaran.
   - Riwayat Libur (absensi_libur -- Tandai Libur manual MAUPUN Libur
     Mingguan) -- lihat kuota_libur_db.hapus_riwayat_libur_sebelum() untuk
     alasan tidak butuh PDF dan penjagaan anti-"kebangkitan" baris yang
     sudah dihapus (fungsi itu JUGA mencatat cutoff tercapai supaya
     pastikan_libur_mingguan_tercatat() tidak membuat ulang baris untuk
     periode yang sudah dipurge, hanya karena periode itu dilihat lagi di
     Rekap).
   - Riwayat Pembayaran Kasbon (kasbon_pembayaran -- manual MAUPUN
     potong_gaji) -- lihat kasbon_db.hapus_riwayat_pembayaran_sebelum()
     untuk alasan tidak butuh PDF (hanya nilai yang SUDAH DIBAYAR) dan
     kenapa aman (kasbon.sisa kolom tersimpan, TIDAK dihitung ulang dari
     riwayat pembayarannya). Baris kasbon (pinjaman) itu sendiri TIDAK
     ikut terhapus, HANYA riwayat pembayarannya.
   - Riwayat Pekerjaan Kru (jobdesk_completion -- dilihat User Kru MAUPUN
     Owner/Admin lewat tab "Riwayat Pekerjaan", lihat jobdesk_db.py::
     get_riwayat_pekerjaan()) -- PERMINTAAN Owner eksplisit, tidak butuh
     arsip PDF (lihat jobdesk_db.hapus_riwayat_pekerjaan_sebelum() untuk
     alasan aman dihapus tanpa penjagaan "cutoff tercapai" tambahan).
     Jobdesk master (`jobdesk`) TIDAK ikut terhapus, HANYA riwayat
     penyelesaiannya.

Riwayat Mutasi Produk PERLU langkah tambahan SEBELUM dihapus: saldo stok
dihitung ulang dari SELURUH riwayat produk_mutasi (TIDAK ada kolom stok
tersimpan) -- menghapus baris lama begitu saja akan membuat
get_stok_produk() menghitung dari titik nol lagi. database.py::
arsipkan_dan_hapus_mutasi_lama() membawa saldo bersihnya ke SATU baris
sintetis tipe='saldo_awal' SEBELUM baris lama benar-benar dihapus (lihat
docstring fungsi itu) -- dipanggil di sini PER produk.

TIDAK ADA tabel/pencatatan idempotensi terpisah -- pipeline ini aman
dipanggil berulang TANPA efek samping (idempotent "by construction"):
kalau sebuah tenant sudah dibersihkan sampai cutoff bulan ini, pemanggilan
kedua di hari yang sama tidak menemukan baris tersisa di rentang itu
(SEMUA fungsi hapus_*/arsipkan_* di atas sudah di-scope `tanggal < cutoff`)
-- jadi tidak ada apa pun untuk diarsipkan/dihapus lagi, dan tidak ada
email dobel terkirim. Penjaga TANGGAL_JALAN di bawah (hanya jalan tanggal
10) murni pengaman tambahan kalau cron eksternal salah dikonfigurasi
memanggil tiap hari."""

import logging
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import attendance_db
import booking_db
import data_non_barber_db
import database as db
import izin_cuti_db
import jobdesk_db
import kasbon_db
import kuota_libur_db
import laporan_pdf
import slip_gaji_db
import tenant_db
from email_service import kirim_email

logger = logging.getLogger("mugen.data_purge")

WIB = ZoneInfo("Asia/Jakarta")

TANGGAL_JALAN = 10  # tanggal 10 setiap bulan -- lihat catatan modul

DICETAK_OLEH = "Sistem (Pembersihan Data Otomatis)"


def _sekarang_wib() -> datetime:
    return datetime.now(WIB)


def _cutoff_bulan_ini(sekarang: datetime) -> str:
    """Awal bulan berjalan ("YYYY-MM-01") -- SEMUA data bertanggal lebih
    lama dari ini dibersihkan, lihat catatan "ATURAN SERAGAM" di atas."""
    return sekarang.strftime("%Y-%m-01")


def _sehari_sebelum(tanggal: str) -> str:
    return (datetime.strptime(tanggal, "%Y-%m-%d") - timedelta(days=1)).strftime("%Y-%m-%d")


def _tanggal_mulai_arsip(tenant: dict) -> str:
    """Batas awal rentang PDF arsip -- dipakai sebagai `tanggal_mulai` di
    SELURUH generator PDF di bawah. Sengaja TIDAK menghitung tanggal data
    paling lama yang sesungguhnya lewat query tambahan -- tanggal
    `created_at` tenant ini sudah PASTI sama atau lebih awal dari baris
    data apa pun miliknya (tidak ada data yang bisa tercatat sebelum
    tenant-nya sendiri dibuat), dan rentang tanggal yang lebih lebar dari
    yang sesungguhnya TIDAK mengubah data yang ikut ter-filter (query
    filter tanggal >= tanggal_mulai, kosong = tidak ada baris yang hilang/
    ekstra) -- jadi cukup dipakai apa adanya, tanpa query tambahan per
    kategori."""
    created_at = (tenant.get("created_at") or "")[:10]
    if len(created_at) == 10:
        return created_at
    return "2020-01-01"  # jaga-jaga kalau created_at kosong/tidak terbaca


def _kirim_arsip_dan_hapus_kategori_pdf(tenant: dict, cutoff: str) -> dict:
    """Kelompok 1 (lihat catatan modul): bangun PDF Rekap Transaksi
    (per barber + ringkasan)/Riwayat Absensi/Riwayat Mutasi Produk untuk
    rentang [tanggal_mulai_arsip, cutoff - 1 hari], kirim SATU email kalau
    ada isinya, LALU hapus ketiga kategori itu HANYA kalau email berhasil
    terkirim (lihat alasan lengkap di catatan modul). Mengembalikan
    ringkasan jumlah untuk log/respons endpoint."""
    tenant_id = tenant["id"]
    tanggal_mulai = _tanggal_mulai_arsip(tenant)
    tanggal_selesai = _sehari_sebelum(cutoff)
    # Kuota Gabungan Izin&Cuti Owner-editable bisa LEBIH LAMA dari 1 bulan
    # (kuota_periode_bulan) -- cutoff Izin&Cuti BISA LEBIH AWAL dari cutoff
    # seragam di atas supaya periode kuota yang SEDANG AKTIF tidak ikut
    # terhapus (lihat izin_cuti_db.cutoff_aman_purge()). Dihitung SEKALI di
    # sini, dipakai PERSIS SAMA untuk rentang PDF arsip di bawah MAUPUN
    # argumen hapus_riwayat_izin_cuti_sebelum() nanti -- keduanya WAJIB
    # konsisten (apa yang diarsipkan harus sama dengan apa yang dihapus).
    cutoff_izin_cuti = izin_cuti_db.cutoff_aman_purge(tenant_id, cutoff)
    tanggal_selesai_izin_cuti = _sehari_sebelum(cutoff_izin_cuti)
    hasil = {"email_terkirim": None, "transaksi_dihapus": 0, "absensi_dihapus": 0, "produk_diarsipkan": 0,
             "non_barber_dihapus": 0, "izin_cuti_dihapus": 0}

    lampiran = []

    barbers = db.get_barbers(hanya_aktif=False, tenant_id=tenant_id)
    ada_transaksi = False
    for barber in barbers:
        data_barber = db.get_rekap_transaksi_list(barber_id=barber["id"], tanggal_mulai=tanggal_mulai,
                                                    tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
        if not data_barber:
            continue
        ada_transaksi = True
        pdf_bytes = laporan_pdf.buat_pdf_rekap_transaksi(
            None, None, barber["id"], DICETAK_OLEH, tanggal_mulai=tanggal_mulai,
            tanggal_selesai=tanggal_selesai, tenant_id=tenant_id,
        )
        nama_file = f"Rekap-Transaksi-{barber['nama']}.pdf".replace(" ", "-")
        lampiran.append((nama_file, pdf_bytes))

    # Karyawan Non-Barber (Kasir/OB/Kru, lihat data_non_barber_db.py) -- SATU
    # tabel terpisah (BUKAN tabel transaksi), tapi tergabung ke PDF Ringkasan
    # yang SAMA (buat_pdf_rekap_transaksi_ringkasan() di bawah memanggil
    # data_non_barber_db.gabung_ke_rekap_transaksi() juga) -- jadi PDF Detail
    # PER barber di atas TIDAK pernah memuatnya (field barber_id di sana
    # selalu barber ASLI), tapi Ringkasan gabungan HARUS tetap dibuat kalau
    # ADA data non-barber walau TIDAK ADA transaksi barber sama sekali.
    data_non_barber = data_non_barber_db.get_data_non_barber_list(
        tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai, tenant_id=tenant_id)
    ada_non_barber = bool(data_non_barber)

    if ada_transaksi or ada_non_barber:
        ringkasan_bytes = laporan_pdf.buat_pdf_rekap_transaksi_ringkasan(
            None, None, None, DICETAK_OLEH, tanggal_mulai=tanggal_mulai,
            tanggal_selesai=tanggal_selesai, tenant_id=tenant_id,
        )
        lampiran.append(("Rekap-Transaksi-Ringkasan-Semua-Barber.pdf", ringkasan_bytes))

    data_absensi = attendance_db.get_log_list(tenant_id, tanggal_dari=tanggal_mulai, tanggal_sampai=tanggal_selesai)
    if data_absensi:
        pdf_bytes = laporan_pdf.buat_pdf_absensi_list(
            None, tanggal_mulai, tanggal_selesai, None, None, DICETAK_OLEH, tenant_id=tenant_id,
        )
        lampiran.append(("Riwayat-Absensi.pdf", pdf_bytes))

    data_produk = db.get_mutasi_produk_list(tenant_id=tenant_id, tanggal_mulai=tanggal_mulai,
                                              tanggal_selesai=tanggal_selesai)
    if data_produk:
        pdf_bytes = laporan_pdf.buat_pdf_mutasi_produk(
            None, None, None, None, DICETAK_OLEH, tenant_id=tenant_id,
            tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai,
        )
        lampiran.append(("Riwayat-Mutasi-Produk.pdf", pdf_bytes))

    # Riwayat Izin & Cuti (termasuk Cuti otomatis "Libur ⚠️" saat kuota
    # Libur habis, lihat kuota_libur_db.tandai_rekap_transaksi_kuota() --
    # celah ditemukan Owner lewat Rekap production: baris itu TIDAK pernah
    # hilang dari Rekap Transaksi walau Transaksi/Absensi periode yang sama
    # sudah dihapus, karena sumbernya izin_cuti, BUKAN absensi_libur).
    # Rentangnya pakai cutoff_izin_cuti (bisa LEBIH AWAL dari cutoff
    # seragam di atas, lihat catatan di awal fungsi ini).
    data_izin_cuti = izin_cuti_db.get_pengajuan_list(
        status=None, tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai_izin_cuti, tenant_id=tenant_id,
    )
    data_izin_cuti = [r for r in data_izin_cuti if r["status"] != "pending"]
    if data_izin_cuti:
        pdf_bytes = laporan_pdf.buat_pdf_izin_cuti_list(
            None, None, None, DICETAK_OLEH, tenant_id=tenant_id,
            tanggal_mulai=tanggal_mulai, tanggal_selesai=tanggal_selesai_izin_cuti,
        )
        lampiran.append(("Riwayat-Izin-Cuti.pdf", pdf_bytes))

    if not lampiran:
        # Tidak ada data sama sekali di keempat kategori ini pada rentang
        # itu -- tidak ada yang perlu diarsipkan MAUPUN dihapus, lewati
        # langsung (tidak terhitung gagal, cukup "tidak ada kerjaan").
        return hasil

    email_tenant = (tenant.get("email") or "").strip()
    if not email_tenant:
        logger.warning(
            "Pembersihan Data: tenant_id=%s TIDAK punya email terdaftar -- Rekap Transaksi/Non-Barber/"
            "Absensi/Mutasi Produk/Izin & Cuti TIDAK dihapus siklus ini (dicoba lagi bulan depan).", tenant_id,
        )
        hasil["email_terkirim"] = False
        return hasil

    nama_toko = tenant.get("nama_barbershop") or tenant.get("slug") or "Toko Anda"
    html = (
        f"<p>Halo,</p>"
        f"<p>Berikut arsip data operasional {nama_toko} periode "
        f"<b>{tanggal_mulai}</b> s/d <b>{tanggal_selesai}</b>, dikirim otomatis setiap tanggal {TANGGAL_JALAN} "
        f"sebagai bagian dari pengarsipan rutin sistem.</p>"
        f"<p>Arsip lengkap data tersebut terlampir dalam bentuk PDF.</p>"
        f"<p>Email ini dikirim otomatis, tidak perlu dibalas.</p>"
    )
    terkirim = kirim_email(email_tenant, f"Arsip Data Bulanan - {nama_toko}", html,
                            attachments=lampiran)
    hasil["email_terkirim"] = terkirim
    if not terkirim:
        logger.warning(
            "Pembersihan Data: tenant_id=%s GAGAL kirim email arsip -- Rekap Transaksi/Non-Barber/Absensi/"
            "Mutasi Produk/Izin & Cuti TIDAK dihapus siklus ini (dicoba lagi bulan depan).", tenant_id,
        )
        return hasil

    # URUTAN WAJIB: Absensi dihapus SEBELUM Transaksi -- hapus_riwayat_absensi()
    # membekukan Uang Harian/Keterlambatan (lihat attendance_db.py::
    # _bekukan_sebelum_hapus_riwayat()) SEBELUM baris attendance_logs
    # dihapus, dan perhitungan itu (baik sistem lama maupun Uang Harian
    # Dinamis, lihat database.py::hitung_uang_harian_per_hari()/
    # uang_harian_dinamis_db.py) MASIH MEMBACA transaksi_detail hari itu.
    # Kalau Transaksi sudah duluan dihapus, angka yang dibekukan akan SALAH
    # (baris transaksi kosong -> Uang Harian ikut terhitung 0, padahal
    # seharusnya ada nilainya) -- riwayat historisnya jadi rusak permanen.
    if data_absensi:
        hasil["absensi_dihapus"] = attendance_db.hapus_riwayat_absensi(tenant_id, sebelum_tanggal=cutoff)
    if ada_transaksi:
        hasil["transaksi_dihapus"] = db.hapus_riwayat_transaksi(tenant_id, cutoff)
    if ada_non_barber:
        hasil["non_barber_dihapus"] = data_non_barber_db.hapus_riwayat_non_barber(tenant_id, cutoff)
    if data_produk:
        produk_list = db.get_produk_list(hanya_aktif=False, tenant_id=tenant_id)
        for produk in produk_list:
            if db.arsipkan_dan_hapus_mutasi_lama(produk["id"], cutoff) is not None:
                hasil["produk_diarsipkan"] += 1
    if data_izin_cuti:
        hasil["izin_cuti_dihapus"] = izin_cuti_db.hapus_riwayat_izin_cuti_sebelum(tenant_id, cutoff_izin_cuti)

    return hasil


def _hapus_kategori_tanpa_pdf(tenant_id: int, cutoff: str) -> dict:
    """Kelompok 2 (lihat catatan modul): Booking/Log Audit/Pengajuan
    Koreksi (yang sudah diputuskan)/Slip Gaji/Riwayat Pekerjaan -- dihapus
    LANGSUNG, TIDAK bergantung sama sekali pada hasil email arsip
    kelompok 1."""
    return {
        "booking_dihapus": booking_db.hapus_riwayat_booking(tenant_id, sebelum_tanggal=cutoff),
        "audit_log_dihapus": attendance_db.hapus_audit_log_sebelum(tenant_id, cutoff),
        "koreksi_dihapus": attendance_db.hapus_koreksi_terputuskan_sebelum(tenant_id, cutoff),
        "slip_gaji_dihapus": slip_gaji_db.hapus_slip_gaji_sebelum(tenant_id, cutoff),
        "libur_dihapus": kuota_libur_db.hapus_riwayat_libur_sebelum(tenant_id, cutoff),
        "kasbon_pembayaran_dihapus": kasbon_db.hapus_riwayat_pembayaran_sebelum(tenant_id, cutoff),
        # PERMINTAAN Owner: Riwayat Pekerjaan (jobdesk_completion -- dilihat
        # User Kru MAUPUN Owner/Admin, lihat jobdesk_db.py::get_riwayat_
        # pekerjaan()) ikut dibersihkan rutin tiap tanggal TANGGAL_JALAN,
        # TANPA arsip PDF (eksplisit diminta Owner -- murni catatan
        # operasional, tidak ada nilai uang yang perlu diarsipkan dulu).
        "riwayat_pekerjaan_dihapus": jobdesk_db.hapus_riwayat_pekerjaan_sebelum(tenant_id, cutoff),
    }


def jalankan_pembersihan(paksa: bool = False, tenant_id: int = None) -> dict:
    """Loop SELURUH tenant (lihat catatan modul -- TIDAK disaring status
    'aktif', berbeda dari absensi_reminder_db.py, karena ini pembersihan
    data murni, bukan fitur berbayar, dan tenant suspended pun tetap
    menumpuk data yang perlu dibersihkan). Satu tenant gagal (exception
    apa pun) TIDAK menghentikan tenant lain -- dicatat log & dilanjutkan.

    `paksa` (dipakai Superadmin/debug, BUKAN jalur cron) -- True
    melewati penjagaan TANGGAL_JALAN, berguna untuk menjalankan ulang
    manual kalau cron sempat terlewat. Jalur cron EKSTERNAL (routers/
    cron_purge_data.py) SELALU memanggil tanpa `paksa` (default False).

    `tenant_id` (opsional, dipakai Superadmin/debug juga, lihat
    routers/superadmin.py::jalankan_pembersihan_data_manual()) -- diisi
    -> HANYA tenant itu yang diproses (aman dipakai untuk tes satu toko
    tanpa menyentuh tenant lain di platform); kosong -> SEMUA tenant,
    sama seperti jalur cron normal."""
    sekarang = _sekarang_wib()
    if not paksa and sekarang.day != TANGGAL_JALAN:
        return {"dijalankan": False, "alasan": f"bukan tanggal {TANGGAL_JALAN}"}

    cutoff = _cutoff_bulan_ini(sekarang)
    ringkasan = {"dijalankan": True, "cutoff": cutoff, "tenant_diperiksa": 0, "tenant_gagal": 0, "per_tenant": {}}

    for tenant in tenant_db.list_tenants():
        if tenant_id is not None and tenant["id"] != tenant_id:
            continue
        current_tenant_id = tenant["id"]
        ringkasan["tenant_diperiksa"] += 1
        try:
            hasil_pdf = _kirim_arsip_dan_hapus_kategori_pdf(tenant, cutoff)
            hasil_langsung = _hapus_kategori_tanpa_pdf(current_tenant_id, cutoff)
            ringkasan["per_tenant"][str(current_tenant_id)] = {**hasil_pdf, **hasil_langsung}
        except Exception as e:
            ringkasan["tenant_gagal"] += 1
            logger.error("Pembersihan Data GAGAL untuk tenant_id=%s: %s: %s", current_tenant_id, type(e).__name__, e)

    return ringkasan
