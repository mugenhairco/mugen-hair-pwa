// pages/settlement_faspay.js — Settlement Faspay per Terminal (Tenant)
// "Terminal" = toko/tenant ini sendiri (keputusan eksplisit Owner). Fokus
// HANYA transaksi Faspay SNAP Advance -- backend (routers/faspay_settlement.py)
// SELALU men-scope tenant_id dari akun login, TIDAK PERNAH menerima
// tenant_id dari parameter apa pun di sini.
//
// PERMINTAAN OWNER (menu tanpa jeda loading): sama seperti
// riwayat_transaksi.js -- halaman ini SENGAJA TIDAK diikutkan ke pola
// cache halamanKotor, karena status rekonsiliasi (RECONCILED/WARNING/
// FINAL_MISMATCH) berubah lewat proses settlement/webhook Faspay, bukan
// dari aksi akun yang sedang login ini. Fetch ulang setiap dibuka tetap
// jalan seperti biasa.

const PageSettlementFaspay = (() => {
  const STATUS_LABEL = { RECONCILED: "Reconciled", WARNING: "Warning", FINAL_MISMATCH: "Final Mismatch" };
  const STATUS_BADGE = { RECONCILED: "badge-success", WARNING: "badge-warning", FINAL_MISMATCH: "badge-danger" };
  const STATUS_ICON = { RECONCILED: "🟢", WARNING: "🟡", FINAL_MISMATCH: "🔴" };

  function statusBadge(status) {
    return MugenUI.el("span", { class: "badge" + (STATUS_BADGE[status] ? " " + STATUS_BADGE[status] : "") },
      `${STATUS_ICON[status] || ""} ${STATUS_LABEL[status] || status}`.trim());
  }

  const MATCH_LABEL = {
    match: "Match", pending_faspay: "Pending Faspay", final_match: "Match (Final)",
    missing_di_faspay: "Missing in Faspay", amount_mismatch: "Amount Mismatch",
    status_mismatch: "Status Mismatch", reference_mismatch: "Reference Mismatch",
    tidak_bisa_dicek: "Tidak Bisa Dicek",
  };

  function waktuLengkap(iso) {
    if (!iso) return "-";
    const [tanggal, jam] = iso.split("T");
    return `${MugenUI.formatTanggal(tanggal)} ${(jam || "").slice(0, 8)}`.trim();
  }

  function kolomItem() {
    return [
      { key: "order_id", label: "Order ID" },
      { key: "reference_id_provider", label: "Reference Faspay", format: (v) => v || "-" },
      { key: "payment_method", label: "Metode", format: (v) => (v || "-").toUpperCase() },
      { key: "nominal", label: "Nominal", format: MugenUI.formatRupiah },
      { key: "status_pembayaran", label: "Status" },
      { key: "timestamp_transaksi", label: "Waktu", format: waktuLengkap },
      { key: "match_status", label: "Real-time", format: (v) => MATCH_LABEL[v] || v },
      { key: "h1_match_status", label: "Final (H+1)", format: (v) => (v ? MATCH_LABEL[v] || v : "Belum dijalankan") },
    ];
  }

  function bukaDetailSettlement(settlement) {
    const body = [
      MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:16px;margin-bottom:10px;" }, [
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Status"), statusBadge(settlement.status_rekonsiliasi)]),
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Tanggal"), MugenUI.el("div", {}, MugenUI.formatTanggal(settlement.tanggal))]),
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Diajukan Oleh"), MugenUI.el("div", {}, settlement.dibuat_oleh_nama)]),
      ]),
      MugenUI.el("div", { class: "row", style: "flex-wrap:wrap;gap:16px;margin-bottom:10px;" }, [
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Jumlah Transaksi"), MugenUI.el("div", {}, String(settlement.jumlah_transaksi))]),
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Total Nominal"), MugenUI.el("div", {}, MugenUI.formatRupiah(settlement.total_nominal))]),
        MugenUI.el("div", {}, [MugenUI.el("div", { class: "subtitle" }, "Match / Warning"), MugenUI.el("div", {}, `${settlement.jumlah_match} / ${settlement.jumlah_warning}`)]),
      ]),
      settlement.h1_dijalankan_at
        ? MugenUI.el("div", { style: "margin-bottom:10px;" }, [
            MugenUI.el("div", { class: "subtitle" }, "Rekonsiliasi H+1"),
            MugenUI.el("div", {}, `${waktuLengkap(settlement.h1_dijalankan_at)} oleh ${settlement.h1_dijalankan_oleh} -- ${settlement.jumlah_final_mismatch} bermasalah`),
          ])
        : MugenUI.el("div", { class: "subtitle", style: "margin-bottom:10px;" }, "Rekonsiliasi H+1 belum dijalankan Super Admin."),
      MugenUI.el("h3", { style: "margin-top:16px;" }, "Detail Transaksi"),
      MugenUI.buildTable(kolomItem(), settlement.items || [], { emptyText: "Tidak ada transaksi." }),
    ];
    MugenUI.infoModal({ title: `Settlement Faspay -- ${MugenUI.formatTanggal(settlement.tanggal)}`, body });
  }

  async function render(root) {
    root.innerHTML = "";
    root.appendChild(MugenUI.pageTitle("Settlement Faspay", MugenIcons.keuangan));
    root.appendChild(MugenUI.el("div", { class: "subtitle" },
      "Closing harian transaksi Faspay toko ini. Settlement dibuat OTOMATIS oleh sistem tiap pukul 00.05 WIB untuk transaksi hari sebelumnya -- tidak perlu diajukan manual. Settlement dikunci dan tidak bisa diubah; rekonsiliasi final (H+1) dijalankan Super Admin."));

    const level = await MugenMenuAccess.get("settlement_faspay");
    if (level === "none") {
      root.appendChild(MugenUI.emptyState("Anda tidak memiliki akses ke menu ini."));
      return;
    }

    const historyCard = MugenUI.el("div", { class: "card" });
    root.appendChild(historyCard);

    historyCard.appendChild(MugenUI.el("h2", {}, "Riwayat Settlement"));
    const historyBody = MugenUI.el("div");
    historyCard.appendChild(historyBody);

    async function muatRiwayat() {
      // REVISI UI/UX Premium (fix posisi scroll): lihat catatan di
      // muatPreview() di atas -- refreshInto() menggantikan pola
      // innerHTML="";...skeleton manual.
      await MugenUI.refreshInto(historyBody, async () => {
        try {
          const data = await MugenApi.get("/api/settlement-faspay");
          return MugenUI.buildTable(
            [
              { key: "tanggal", label: "Tanggal", format: MugenUI.formatTanggal },
              { key: "dibuat_oleh_nama", label: "Dibuat Oleh" },
              { key: "jumlah_transaksi", label: "Jumlah Transaksi" },
              { key: "total_nominal", label: "Total Nominal", format: MugenUI.formatRupiah },
              { key: "status_rekonsiliasi", label: "Status", format: statusBadge },
              {
                key: "aksi", label: "Aksi", format: (_, s) => {
                  const btn = MugenUI.el("button", {}, "Detail");
                  btn.addEventListener("click", async () => {
                    try {
                      const detail = await MugenUI.withButtonLoading(btn, () => MugenApi.get(`/api/settlement-faspay/${s.id}`));
                      bukaDetailSettlement(detail);
                    } catch (e) {
                      MugenUI.toast(e.detail && e.detail.detail ? e.detail.detail : e.message, "error");
                    }
                  });
                  return btn;
                },
              },
            ],
            data,
            { emptyText: "Belum ada settlement. Settlement dibuat otomatis tiap pukul 00.05 WIB untuk hari yang punya transaksi Faspay." },
          );
        } catch (e) {
          return MugenUI.errorState(e.message);
        }
      }, { skeleton: { kind: "table", cols: 6, rows: 3 } });
    }

    await muatRiwayat();
  }

  return { render };
})();

// PERBAIKAN PERFORMA: modul ini dimuat DINAMIS oleh page_loader.js (lihat
// catatan identik di pages/riwayat_transaksi.js) -- expose eksplisit ke
// window supaya page_loader.js bisa memverifikasi modul berhasil dimuat.
window.PageSettlementFaspay = PageSettlementFaspay;
