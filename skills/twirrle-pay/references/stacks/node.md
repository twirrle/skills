# Node: Express, Fastify, Hono, NestJS, Koa, serverless

Env: `TWIRRLE_API_KEY`, `TWIRRLE_WEBHOOK_SECRET`, `SITE_URL`. Node 18+ (global `fetch`).
Optional SDK `@twirrle/pay` (`createInvoice`, `verifyWebhook`); the helpers below need nothing.

## `twirrle.js`
```js
import crypto from "node:crypto";
const API = "https://api.twirrle.com";

export async function createInvoice(params) {
  const res = await fetch(`${API}/v1/invoices`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.TWIRRLE_API_KEY}`, "Content-Type": "application/json",
      "Idempotency-Key": `order-${params.order_id}` },
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json?.error?.message || "Twirrle error"), { status: res.status, code: json?.error?.code });
  return json;
}

export function verifyWebhook(rawBuf, header, secret, toleranceSec = 300) {
  if (!header) throw new Error("missing signature");
  let t = ""; const sigs = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("="); const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t") t = v; else if (k === "v1") sigs.push(v);
  }
  if (!/^\d+$/.test(t) || !sigs.length) throw new Error("bad header");
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) throw new Error("stale");
  const want = crypto.createHmac("sha256", secret).update(`${t}.`).update(rawBuf).digest();
  const ok = sigs.some((s) => { const got = Buffer.from(s, "hex"); return got.length === want.length && crypto.timingSafeEqual(got, want); });
  if (!ok) throw new Error("mismatch");
  return JSON.parse(rawBuf.toString("utf8"));
}
```

## Express
```js
// Webhook FIRST, with express.raw, before app.use(express.json())
app.post("/api/twirrle/webhook", express.raw({ type: "*/*" }), async (req, res) => {
  let ev;
  try { ev = verifyWebhook(req.body, req.get("twirrle-signature"), process.env.TWIRRLE_WEBHOOK_SECRET); }
  catch { return res.status(400).send("invalid signature"); }
  await handleTwirrleEvent(ev);         // see below
  res.send("ok");
});
app.use(express.json());

app.post("/checkout/:orderId/crypto", async (req, res, next) => {
  try {
    const order = await Orders.get(req.params.orderId);           // price from your DB
    const inv = await createInvoice({ amount: order.total, currency: order.currency, order_id: String(order.id),
      redirect_url: `${process.env.SITE_URL}/orders/${order.id}`, cancel_url: `${process.env.SITE_URL}/cart` });
    await Orders.update(order.id, { twirrleInvoiceId: inv.id });
    res.redirect(303, inv.checkout_url);                           // or res.json({ invoiceId: inv.id }) for the popup
  } catch (e) { next(e); }
});
```
If CSRF middleware (csurf/lusca) is global, mount the webhook before it.

## `handleTwirrleEvent(ev)` (shared)
```js
export async function handleTwirrleEvent(ev) {
  if (ev.livemode !== process.env.TWIRRLE_API_KEY.startsWith("tp_live_")) return;
  if (!(await Events.insertIfNew(ev.id))) return;                  // unique key on event id
  const inv = ev.type === "invoice.late_payment" || ev.type.startsWith("refund.") ? ev.data.invoice : ev.data;
  const order = inv?.order_id && await Orders.get(inv.order_id);
  if (!order || order.twirrleInvoiceId !== inv.id) return;
  const paid = order.status === "paid";
  switch (ev.type) {
    case "invoice.confirming": if (!paid) await Orders.setStatus(order.id, "confirming"); break;
    case "invoice.paid": case "invoice.overpaid":
      if (!paid && !inv.verification_pending) { await Orders.setStatus(order.id, "paid"); queue.fulfil(order.id); } break;
    case "invoice.underpaid": if (!paid) await Orders.setStatus(order.id, "on_hold"); break;
    case "invoice.expired": case "invoice.canceled": if (!paid) await Orders.setStatus(order.id, "failed"); break;
    default: console.info("twirrle", ev.type, inv?.id);           // settled, late_payment, refund.*, webhook.test
  }
}
```
Make `setStatus(…, "paid")` a conditional update (`WHERE status <> 'paid'`) so concurrent deliveries cannot fulfil twice.

## Other Node frameworks (raw body)
- **Fastify**: `app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => done(null, body))` inside an encapsulated plugin for the webhook route only; `req.body` is a Buffer.
- **Hono / Cloudflare Workers / Deno / Bun**: `const raw = await c.req.text()`; use WebCrypto HMAC (see `nextjs.md` `verifyWebhook`, it is runtime-neutral). `c.req.header("twirrle-signature")`.
- **NestJS**: `NestFactory.create(AppModule, { rawBody: true })`, then `@Req() req: RawBodyRequest<Request>` → `req.rawBody`.
- **Koa**: `koa-body`/`koa-bodyparser` with raw body enabled (`ctx.request.rawBody`), or skip the parser for this route.
- **AWS Lambda (API Gateway)**: `event.body`, base64-decode if `event.isBase64Encoded`; header names are lowercase in HTTP API v2.
- **Netlify / Vercel functions**: `await req.text()` (Web API style) or `event.body` (Lambda style).
