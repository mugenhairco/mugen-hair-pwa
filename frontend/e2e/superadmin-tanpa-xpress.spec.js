// e2e/superadmin-tanpa-xpress.spec.js — Super Admin > Payment Gateway: kartu Faspay Xpress v4 (legacy, tidak pernah dipakai
// transaksi) sudah dihapus dari tampilan; hanya Faspay SNAP Advance yang tampil. (Pemeriksaan sumber halaman, tanpa login Super Admin.)
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const sumber = fs.readFileSync(path.join(__dirname, "..", "app", "js", "pages", "superadmin.js"), "utf8");

test.describe("Super Admin: tanpa kartu Faspay Xpress v4", () => {
  test("kartu Xpress (Billing SaaS + Payment Gateway booking) tidak ada lagi, SNAP Advance tetap ada", () => {
    expect(sumber).not.toContain("Billing SaaS – Payment Gateway");
    expect(sumber).not.toContain("Simpan Payment Gateway");
    expect(sumber).not.toContain("Nama provider Payment Gateway");
    expect(sumber).not.toContain("/api/superadmin/payment-gateway/config");
    expect(sumber).not.toContain("/api/superadmin/billing/gateway-config");
    expect(sumber).not.toContain("pgw-provider");           // kartu provider "Faspay SNAP Advance - Aktif" juga dihapus
    expect(sumber).toContain("snapAdvanceCard");
  });
});
