#!/usr/bin/env node
// Make signed Twirrle webhook requests to test a local handler (no network calls, no deps, Node 16+).
//
//   node sign-webhook.mjs <webhook_secret> [--url URL] [--type invoice.paid] [--order 1001]
//                         [--invoice inv_local] [--livemode] [--body file.json | --body '{"json":1}'] [--t unix]
//
// Prints: the Twirrle-Signature header, and three curl commands -
//   1) signed request (expect 200), 2) replay of the same event (expect 200, no double fulfilment),
//   3) tampered body with the same signature (expect 400).
// Signature: v1 = hex(HMAC_SHA256(secret, t + "." + rawBody)).
import { createHmac } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";

const argv = process.argv.slice(2);
const secret = argv[0];
if (!secret || secret.startsWith("--")) {
  console.error("usage: node sign-webhook.mjs <webhook_secret> [--url URL] [--type TYPE] [--order ID] [--invoice ID] [--livemode] [--body FILE|JSON] [--t UNIX]");
  process.exit(1);
}
const opt = (name, def) => { const i = argv.indexOf("--" + name); return i > 0 && argv[i + 1] !== undefined ? argv[i + 1] : def; };
const url = opt("url", "http://localhost:3000/api/twirrle/webhook");
const type = opt("type", "invoice.paid");
const orderId = opt("order", "1001");
const invoiceId = opt("invoice", "inv_local_test");
const livemode = argv.includes("--livemode");
const t = Number(opt("t", Math.floor(Date.now() / 1000)));

const statusOf = { "invoice.confirming": "confirming", "invoice.paid": "paid", "invoice.underpaid": "underpaid",
  "invoice.overpaid": "overpaid", "invoice.expired": "expired", "invoice.canceled": "canceled", "invoice.settled": "paid" };
const invoice = { id: invoiceId, object: "invoice", livemode, status: statusOf[type] || "paid", amount: "49.90", currency: "USD",
  order_id: orderId, metadata: {}, verification_pending: false };
const data = type === "invoice.late_payment" || type.startsWith("refund.") ? { invoice } : invoice;

let body;
const b = opt("body");
if (b) body = existsSync(b) ? readFileSync(b, "utf8") : b;
else body = JSON.stringify({ id: "evt_local_" + t + "_" + Math.random().toString(36).slice(2, 8), type, created_at: new Date(t * 1000).toISOString(), livemode, data });

const sign = (s) => createHmac("sha256", secret).update(`${t}.${s}`).digest("hex");
const header = `t=${t},v1=${sign(body)}`;
const q = (s) => "'" + s.replace(/'/g, "'\\''") + "'";
const curl = (s) => `curl -s -o /dev/null -w '%{http_code}\\n' -X POST ${q(url)} -H 'Content-Type: application/json' -H ${q("Twirrle-Signature: " + header)} --data-binary ${q(s)}`;
const tampered = body.replace(/49\.90|"[a-z]/, (m) => (m === "49.90" ? "0.01" : m.toUpperCase()));

console.log(`Twirrle-Signature: ${header}\n\nBody:\n${body}\n`);
console.log("# 1) signed - expect 200\n" + curl(body) + "\n");
console.log("# 2) replay - expect 200 and NO second fulfilment\n" + curl(body) + "\n");
console.log("# 3) tampered body - expect 400\n" + curl(tampered));
