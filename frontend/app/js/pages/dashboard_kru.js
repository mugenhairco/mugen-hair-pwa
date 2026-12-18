// pages/dashboard_kru.js — FITUR Kru (OB): dashboard ringkas murni (status
// absensi hari ini + ringkasan checklist Pekerjaan) -- SAMA filosofinya
// dengan dashboard_barber.js (ringkasan read-only, aksi sesungguhnya --
// Check In/Out, centang pekerjaan -- ada di menu Absensi/Pekerjaan
// masing-masing, BUKAN di sini). Backend (routers/attendance.py/jobdesk.py)
// yang menjamin data ini selalu milik akun yang login sendiri.

const PageDashboardKru = (() => {
  async function render(root) {
    root.innerHTML = "";
    const user = MugenState.getUser();
    root.appendChild(MugenUI.pageTitle(`Selamat datang, ${user.username}`, MugenIcons.dashboard));

    const body = MugenUI.el("div", { class: "grid-cards" });
    root.appendChild(body);

    const kartuAbsensi = MugenUI.el("div", { class: "card" });
    const kartuPekerjaan = MugenUI.el("div", { class: "card" });
    body.appendChild(kartuAbsensi);
    body.appendChild(kartuPekerjaan);

    await Promise.all([
      MugenUI.refreshInto(kartuAbsensi, async () => {
        let today;
        try {
          today = await MugenApi.get("/api/attendance/today");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const log = today.log || {};
        const status = !log.check_in_at
          ? "Belum Check In hari ini."
          : !log.check_out_at
            ? `Check In jam ${(log.check_in_at || "").slice(11, 16)} -- belum Check Out.`
            : `Check In ${(log.check_in_at || "").slice(11, 16)} -- Check Out ${(log.check_out_at || "").slice(11, 16)}.`;
        const btn = MugenUI.el("a", { href: "#/absensi", class: "btn-primary" }, "Buka Absensi");
        return MugenUI.el("div", {}, [
          MugenUI.el("h2", {}, "Absensi Hari Ini"),
          MugenUI.el("div", { class: "subtitle" }, status),
          MugenUI.el("div", { style: "margin-top:12px;" }, btn),
        ]);
      }),
      MugenUI.refreshInto(kartuPekerjaan, async () => {
        let checklist;
        try {
          checklist = await MugenApi.get("/api/jobdesk/checklist-saya");
        } catch (e) {
          return MugenUI.errorState(e.detail && e.detail.detail ? e.detail.detail : e.message);
        }
        const total = checklist.length;
        const selesai = checklist.filter((c) => c.selesai).length;
        const btn = MugenUI.el("a", { href: "#/pekerjaan", class: "btn-primary" }, "Buka Pekerjaan");
        return MugenUI.el("div", {}, [
          MugenUI.el("h2", {}, "Pekerjaan Hari Ini"),
          MugenUI.el("div", { class: "subtitle" },
            total === 0 ? "Belum ada pekerjaan yang ditugaskan." : `${selesai} dari ${total} pekerjaan selesai.`),
          MugenUI.el("div", { style: "margin-top:12px;" }, btn),
        ]);
      }),
    ]);
  }

  return { render };
})();

window.PageDashboardKru = PageDashboardKru;
