// e2e/baileys-ack.spec.js — baileys-service/ack.js::parseAck(): penerjemah kabar status pesan
// GOWA (`message.ack`) -> 'diterima' (centang 2) / 'dibaca' (centang 2 biru). Fungsi murni,
// diuji langsung di Node. Juga memastikan ack.js ikut disalin di Dockerfile dan event
// `message.ack` didaftarkan di semua tempat webhook diatur.
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { parseAck } = require("../../baileys-service/ack.js");

const baca = (rel) => fs.readFileSync(path.join(__dirname, rel), "utf8");
const CHAT = "6281234567890@s.whatsapp.net";

test("receipt_type 'read'/'played' -> dibaca; '' / 'delivered' -> diterima", () => {
  expect(parseAck({ ids: ["A"], chat_id: CHAT, receipt_type: "read" })).toEqual({ status: "dibaca", ids: ["A"] });
  expect(parseAck({ ids: ["A"], chat_id: CHAT, receipt_type: "READ " })).toEqual({ status: "dibaca", ids: ["A"] });
  expect(parseAck({ ids: ["A"], chat_id: CHAT, receipt_type: "played" })).toEqual({ status: "dibaca", ids: ["A"] });
  expect(parseAck({ ids: ["A", "B"], chat_id: CHAT, receipt_type: "delivered" })).toEqual({ status: "diterima", ids: ["A", "B"] });
  expect(parseAck({ ids: ["A"], chat_id: CHAT, receipt_type: "" })).toEqual({ status: "diterima", ids: ["A"] });
  expect(parseAck({ ids: ["A"], chat_id: CHAT, receipt_type: null })).toEqual({ status: "diterima", ids: ["A"] });
});

test("bentuk id alternatif: id tunggal, message_ids, string", () => {
  expect(parseAck({ id: "X", receipt_type: "read" })).toEqual({ status: "dibaca", ids: ["X"] });
  expect(parseAck({ message_ids: ["Y"], type: "read" })).toEqual({ status: "dibaca", ids: ["Y"] });
  expect(parseAck({ ids: "Z", status: "delivered" })).toEqual({ status: "diterima", ids: ["Z"] });
});

test("diabaikan: grup, tipe lain (read-self/sender/retry), tanpa id, payload aneh", () => {
  expect(parseAck({ ids: ["A"], chat_id: "123@g.us", receipt_type: "read" })).toBeNull();
  for (const t of ["read-self", "sender", "retry", "inactive", "server-error"]) {
    expect(parseAck({ ids: ["A"], chat_id: CHAT, receipt_type: t })).toBeNull();
  }
  expect(parseAck({ chat_id: CHAT, receipt_type: "read" })).toBeNull();
  expect(parseAck({ ids: [], receipt_type: "read" })).toBeNull();
  expect(parseAck({ ids: [123, "", null], receipt_type: "read" })).toBeNull();
  expect(parseAck(null)).toBeNull();
  expect(parseAck("read")).toBeNull();
  expect(parseAck(undefined)).toBeNull();
});

test("ack.js ikut disalin Dockerfile; event message.ack didaftarkan di start.sh dan semua webhook_events", () => {
  expect(baca("../../baileys-service/Dockerfile")).toMatch(/COPY index\.js backend-client\.js ack\.js( penahan\.js)? \.\//);
  expect(baca("../../baileys-service/start.sh")).toContain('WHATSAPP_WEBHOOK_EVENTS="message,message.ack,device.logged_out"');
  const idx = baca("../../baileys-service/index.js");
  expect((idx.match(/webhook_events: "message,message\.ack,device\.logged_out"/g) || []).length).toBe(2);
  expect(idx).not.toMatch(/webhook_events: "message,device\.logged_out"/);
  expect(idx).toMatch(/require\("\.\/ack"\)/);
  expect(idx).toMatch(/body\.event === "message\.ack"/);
  expect(baca("../../baileys-service/backend-client.js")).toMatch(/laporAck/);
});

// ---- Kirim/Terima File (foto, PDF, Excel) di layanan Baileys ----
test("layanan Baileys: endpoint kirim-media biner (GOWA /send/image & /send/file), cek kuota sebelum unduh, dokumen masuk", () => {
  const idx = baca("../../baileys-service/index.js");
  expect(idx).toMatch(/app\.post\("\/tenant\/:tenantId\/kirim-media", express\.raw\(/);
  expect(idx).toMatch(/gambar \? "\/send\/image" : "\/send\/file"/);
  expect(idx).toMatch(/form\.append\(gambar \? "image" : "file"/);
  expect(idx).toMatch(/idempotency_key/);
  // media KELUAR tidak diunduh lagi; kuota dicek SEBELUM mengunduh file pelanggan
  expect(idx).toMatch(/if \(adaMedia && arah === "keluar"\) return;/);
  expect(idx).toMatch(/await backend\.mediaBoleh\(tenantId\)/);
  expect(idx.indexOf("backend.mediaBoleh")).toBeLessThan(idx.indexOf("await _teruskanDokumen(tenantId, payload"));
  // dokumen hanya pdf/xls/xlsx, maksimal 5 MB, selain itu -> keterangan (bukan diunduh)
  expect(idx).toMatch(/_DOKUMEN_DIDUKUNG = \{ pdf:/);
  expect(idx).toMatch(/_DOKUMEN_MAKS_BYTES = 5 \* 1024 \* 1024/);
  expect(idx).toMatch(/jenis: "media_ditolak"/);
  expect(baca("../../baileys-service/backend-client.js")).toMatch(/media-boleh/);
  // foto > 10 MB (sama dengan batas backend) tidak diteruskan -- hemat bandwidth keluar
  expect(idx).toMatch(/_GAMBAR_MAKS_BYTES = 10 \* 1024 \* 1024/);
  expect(idx).toMatch(/buffer\.length > _GAMBAR_MAKS_BYTES/);
  // stiker masuk: diunduh lewat path statis GOWA, maks. 1 MB, diteruskan sebagai jenis "stiker"; gagal -> keterangan
  expect(idx).toMatch(/payload\.sticker/);
  expect(idx).toMatch(/_STIKER_MAKS_BYTES = 1024 \* 1024/);
  expect(idx).toMatch(/async function _teruskanStiker/);
  expect(idx).toMatch(/jenis: "stiker"/);
  expect(idx).toMatch(/await _teruskanStiker\(tenantId, payload, nomorWa, waktuEpoch, kirimKeterangan\)/);
});
