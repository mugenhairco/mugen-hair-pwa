// SKRIP DIAGNOSTIK SEMENTARA -- menguji pola arsitektur yang akan dipakai
// baileys-service/index.js sungguhan (bridge HTTP ke GOWA loopback +
// webhook receiver dengan verifikasi HMAC) SEBELUM diterapkan ke kode
// produksi. Bukan bagian aplikasi Rivoir.
const express = require("express");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const GOWA_BASE = "http://127.0.0.1:3001";
const WEBHOOK_SECRET = process.env.DIAG_WEBHOOK_SECRET || "diag-secret-sementara";
const GOWA_AUTH = "Basic " + Buffer.from(`internal:${WEBHOOK_SECRET}`).toString("base64");

const app = express();

function deviceId(tenantId) {
  return `tenant_${tenantId}`;
}

async function gowaFetch(path, opts = {}) {
  opts.headers = { Authorization: GOWA_AUTH, ...(opts.headers || {}) };
  const r = await fetch(`${GOWA_BASE}${path}`, opts);
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    json = { _raw: text };
  }
  if (!r.ok) {
    const err = new Error(`GOWA ${path} HTTP ${r.status}: ${text}`);
    err.status = r.status;
    throw err;
  }
  return json;
}

app.get("/health", (req, res) => res.json({ ok: true }));

app.all("/diag/connect/:tenantId", async (req, res) => {
  const id = deviceId(req.params.tenantId);
  const webhookUrl = `http://127.0.0.1:${PORT}/webhook/gowa`;
  let createResult = null;
  try {
    createResult = await gowaFetch("/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: id,
        webhook_url: webhookUrl,
        webhook_secret: WEBHOOK_SECRET,
        webhook_events: "message,device.logged_out",
      }),
    });
    console.log("[DIAG] device dibuat:", JSON.stringify(createResult));
  } catch (e) {
    console.log("[DIAG] device create error (mungkin sudah ada):", e.message);
  }
  try {
    const login = await gowaFetch(`/devices/${id}/login`);
    console.log("[DIAG] login response:", JSON.stringify(login));
    res.json({ ok: true, create: createResult, login, qr_proxy_url: `/diag/qr/${req.params.tenantId}` });
  } catch (e) {
    console.log("[DIAG] login error:", e.message);
    res.status(502).json({ ok: false, error: e.message });
  }
});

app.get("/diag/qr/:tenantId", async (req, res) => {
  try {
    const info = await gowaFetch(`/devices/${deviceId(req.params.tenantId)}/login`);
    const qrResp = await fetch(info.results.qr_link, { headers: { Authorization: GOWA_AUTH } });
    const buf = Buffer.from(await qrResp.arrayBuffer());
    res.set("Content-Type", "image/png");
    res.send(buf);
  } catch (e) {
    console.log("[DIAG] qr proxy error:", e.message);
    res.status(502).send(e.message);
  }
});

app.get("/diag/status/:tenantId", async (req, res) => {
  try {
    const info = await gowaFetch(`/devices/${deviceId(req.params.tenantId)}`);
    res.json(info);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.all("/diag/send/:tenantId", express.json(), async (req, res) => {
  const phone = req.body.phone || req.query.phone;
  const message = req.body.message || req.query.message;
  try {
    const result = await gowaFetch("/send/message", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Device-Id": deviceId(req.params.tenantId) },
      body: JSON.stringify({ phone, message }),
    });
    console.log("[DIAG] send result:", JSON.stringify(result));
    res.json(result);
  } catch (e) {
    console.log("[DIAG] send error:", e.message);
    res.status(502).json({ error: e.message });
  }
});

app.get("/diag/download/:tenantId/:messageId", async (req, res) => {
  try {
    const r = await fetch(`${GOWA_BASE}/message/${req.params.messageId}/download`, {
      headers: { "X-Device-Id": deviceId(req.params.tenantId), Authorization: GOWA_AUTH },
    });
    const contentType = r.headers.get("content-type");
    const buf = Buffer.from(await r.arrayBuffer());
    const preview = buf.slice(0, 120).toString("utf8").replace(/[^\x20-\x7e]/g, ".");
    console.log(`[DIAG] download status=${r.status} content-type=${contentType} len=${buf.length} preview=${preview}`);
    res.set("Content-Type", contentType || "application/octet-stream");
    res.send(buf);
  } catch (e) {
    console.log("[DIAG] download error:", e.message);
    res.status(502).send(e.message);
  }
});

// Pola alternatif: payload webhook kasih path statis langsung (mis.
// "statics/media/xxx.jfif"), sama persis pola qr_link yang sudah terbukti
// jalan -- coba ambil lewat situ, BUKAN lewat /message/:id/download yang
// ternyata salah rute (balas validasi "phone" dari endpoint send-message).
app.get("/diag/staticfetch", async (req, res) => {
  const p = req.query.path;
  if (!p) return res.status(400).send("?path= wajib diisi");
  try {
    const r = await fetch(`${GOWA_BASE}/${p}`, { headers: { Authorization: GOWA_AUTH } });
    const contentType = r.headers.get("content-type");
    const buf = Buffer.from(await r.arrayBuffer());
    const preview = buf.slice(0, 60).toString("utf8").replace(/[^\x20-\x7e]/g, ".");
    console.log(`[DIAG] staticfetch path=${p} status=${r.status} content-type=${contentType} len=${buf.length} preview=${preview}`);
    res.set("Content-Type", contentType || "application/octet-stream");
    res.send(buf);
  } catch (e) {
    console.log("[DIAG] staticfetch error:", e.message);
    res.status(502).send(e.message);
  }
});

// Webhook penerima dari GOWA -- verifikasi HMAC-SHA256 atas RAW body
// (express.raw(), bukan express.json(), supaya bytes persis sama dengan
// yang ditandatangani GOWA sebelum di-parse).
app.post("/webhook/gowa", express.raw({ type: "*/*", limit: "20mb" }), (req, res) => {
  const sigHeader = req.headers["x-hub-signature-256"] || "";
  const expected = "sha256=" + crypto.createHmac("sha256", WEBHOOK_SECRET).update(req.body).digest("hex");
  let valid = false;
  try {
    valid = sigHeader.length === expected.length && crypto.timingSafeEqual(Buffer.from(sigHeader), Buffer.from(expected));
  } catch (e) {
    valid = false;
  }
  console.log(`[DIAG] webhook signature valid=${valid} header=${sigHeader} expected=${expected}`);
  let payload;
  try {
    payload = JSON.parse(req.body.toString("utf8"));
  } catch (e) {
    payload = null;
  }
  console.log("[DIAG] webhook payload:", JSON.stringify(payload));
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`[DIAG] Node listening on ${PORT}, GOWA target ${GOWA_BASE}`));
