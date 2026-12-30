// ack.js -- penerjemah kabar status pesan GOWA (`message.ack`) -> status Rivoir.
// Fungsi MURNI (tanpa I/O) supaya mudah diuji (lihat frontend/e2e/baileys-ack.spec.js).
//
// Bentuk payload `message.ack` GOWA BELUM terverifikasi dari sini (tidak bisa menjalankan
// GOWA/WhatsApp) -- penguraian ditulis defensif untuk bentuk yang dikenal:
//   { ids: ["3EB0..."], chat_id: "628...@s.whatsapp.net", receipt_type: "read" | "delivered" | "" | ... }
// (receipt_type mengikuti whatsmeow: "" / "delivered" = masuk ke penerima, "read" / "played" =
// dibaca; "read-self", "sender", "retry", "inactive" dst. BUKAN status pesan kita -> diabaikan).
// index.js juga mencatat cuplikan payload mentah ke log + backend, supaya bentuk aslinya terlihat
// dan penguraian ini bisa dikoreksi kalau ternyata berbeda.

function parseAck(payload) {
  if (!payload || typeof payload !== "object") return null;

  let ids = payload.ids || payload.message_ids || (payload.id ? [payload.id] : null);
  if (typeof ids === "string") ids = [ids];
  if (!Array.isArray(ids)) return null;
  ids = ids.filter((x) => typeof x === "string" && x.length > 0);
  if (!ids.length) return null;

  const chat = payload.chat_id || payload.chat || "";
  if (typeof chat === "string" && chat.endsWith("@g.us")) return null; // Live Chat khusus chat pribadi

  const tipeMentah = payload.receipt_type !== undefined ? payload.receipt_type
    : payload.type !== undefined ? payload.type
    : payload.status !== undefined ? payload.status : "";
  const tipe = String(tipeMentah === null ? "" : tipeMentah).toLowerCase().trim();

  let status = null;
  if (tipe === "read" || tipe === "played") status = "dibaca";
  else if (tipe === "" || tipe === "delivered" || tipe === "delivery") status = "diterima";
  if (!status) return null;
  return { status, ids };
}

module.exports = { parseAck };
