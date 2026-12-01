// SKRIP DIAGNOSTIK SEMENTARA -- uji coba workaround "pin versi WhatsApp Web
// eksplisit" untuk bug kode 405 Baileys (dilaporkan berhasil oleh beberapa
// pengguna lain di GitHub issue WhiskeySockets/Baileys#2370 untuk gelombang
// Februari 2026 yang sama persis dengan yang kita alami). BUKAN bagian
// aplikasi Rivoir. BEDA dari percobaan sebelumnya (ganti browser identity
// macOS, TERBUKTI tidak efektif) -- ini pin nomor versi WA Web tetap,
// BUKAN fetchLatestBaileysVersion() seperti kode lama kita.
const express = require("express");
const pino = require("pino");
const makeWASocket = require("@whiskeysockets/baileys").default;
const { useMultiFileAuthState, Browsers } = require("@whiskeysockets/baileys");

const PORT = process.env.PORT || 3000;
const app = express();
app.get("/health", (req, res) => res.json({ ok: true }));
app.listen(PORT, () => console.log("[DIAG] health server listening on port", PORT));

(async () => {
  const { state } = await useMultiFileAuthState("/tmp/diag-auth-pin-test");

  // Versi yang dilaporkan BERHASIL oleh pengguna lain (issue #2370, #1947)
  // untuk gelombang 405 yang sama -- pin TETAP, bukan hasil fetch dinamis.
  const VERSI_PIN = [2, 3000, 1033893291];
  console.log("[DIAG] memakai versi WA Web PIN (bukan fetchLatestBaileysVersion):", JSON.stringify(VERSI_PIN));

  const sock = makeWASocket({
    version: VERSI_PIN,
    auth: state,
    browser: Browsers.ubuntu("Rivoir Live Chat"),
    printQRInTerminal: false,
    logger: pino({ level: "error" }),
  });

  sock.ev.on("connection.update", (update) => {
    const { connection, qr, lastDisconnect } = update;
    if (qr) console.log("[DIAG] HASIL: QR BERHASIL DITERIMA dari WhatsApp -- panjang data:", qr.length);
    if (connection) console.log("[DIAG] connection.update ->", connection);
    if (lastDisconnect) {
      const sc = lastDisconnect.error && lastDisconnect.error.output && lastDisconnect.error.output.statusCode;
      console.log("[DIAG] lastDisconnect statusCode:", sc, "| message:", lastDisconnect.error && lastDisconnect.error.message);
    }
  });
})().catch((e) => {
  console.error("[DIAG] GAGAL TOTAL sebelum sempat mencoba koneksi:", e);
});
