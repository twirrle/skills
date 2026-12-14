# Next.js (App Router; Pages Router notes at the end)

Env (server only, no `NEXT_PUBLIC_`): `TWIRRLE_API_KEY`, `TWIRRLE_WEBHOOK_SECRET`, `SITE_URL`.
Optional SDK: `npm i @twirrle/pay` gives `new Twirrle(key).createInvoice(params, idempotencyKey)` and `verifyWebhook(raw, header, secret)`. The code below has no dependency, so it works either way.

## `lib/twirrle.ts` (server only)
```ts
import "server-only"; // remove if the package is not installed
const API = "https://api.twirrle.com";

export type Invoice = { id: string; status: string; checkout_url: string; order_id: string | null; livemode: boolean; verification_pending?: boolean };

export async function createInvoice(p: { amount: string; currency: string; order_id: string; description?: string;
  customer_email?: string; redirect_url?: string; cancel_url?: string; metadata?: Record<string, string> }): Promise<Invoice> {
  const res = await fetch(`${API}/v1/invoices`, {
    method: "POST", cache: "no-store",
    headers: { Authorization: `Bearer ${process.env.TWIRRLE_API_KEY}`, "Content-Type": "application/json",
      "Idempotency-Key": `order-${p.order_id}` },
    body: JSON.stringify(p),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Twirrle ${res.status} ${json?.error?.code}: ${json?.error?.message}`);
  return json;
}

async function hmacHex(secret: string, msg: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
/** Throws on a bad signature. Works on Node and Edge runtimes. */
export async function verifyWebhook(raw: string, header: string | null, secret: string, toleranceSec = 300) {
  if (!header) throw new Error("missing signature");
  let t = ""; const sigs: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = [part.slice(0, part.indexOf("=")).trim(), part.slice(part.indexOf("=") + 1).trim()];
    if (k === "t") t = v; else if (k === "v1") sigs.push(v.toLowerCase());
  }
  if (!/^\d+$/.test(t) || !sigs.length) throw new Error("bad signature header");
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) throw new Error("stale timestamp");
  const want = await hmacHex(secret, `${t}.${raw}`);
  if (!sigs.some((s) => safeEqual(s, want))) throw new Error("signature mismatch");
  return JSON.parse(raw);
}
```

## Checkout: server action (redirect)
```ts
// app/checkout/actions.ts
"use server";
import { redirect } from "next/navigation";
import { createInvoice } from "@/lib/twirrle";

export async function payWithCrypto(orderId: string) {
  const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });   // amount from YOUR db, never from the client
  const inv = await createInvoice({ amount: order.total.toFixed(2), currency: "USD", order_id: order.id,
    redirect_url: `${process.env.SITE_URL}/orders/${order.id}`, cancel_url: `${process.env.SITE_URL}/cart` });
  await db.order.update({ where: { id: order.id }, data: { twirrleInvoiceId: inv.id } });
  redirect(inv.checkout_url);   // outside try/catch: redirect() throws by design
}
```
Use `order.total.toFixed(2)` only if the DB stores a number; with a Decimal type use its string form.
`<form action={payWithCrypto.bind(null, order.id)}><button>Pay with crypto</button></form>`

## Checkout: route handler (for the popup or a client fetch)
```ts
// app/api/twirrle/checkout/route.ts
import { createInvoice } from "@/lib/twirrle";
export async function POST(req: Request) {
  const { orderId } = await req.json();
  const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
  const inv = await createInvoice({ amount: String(order.total), currency: "USD", order_id: order.id,
    redirect_url: `${process.env.SITE_URL}/orders/${order.id}`, cancel_url: `${process.env.SITE_URL}/cart` });
  await db.order.update({ where: { id: order.id }, data: { twirrleInvoiceId: inv.id } });
  return Response.json({ invoiceId: inv.id, checkoutUrl: inv.checkout_url });
}
```
Popup client component: see `references/embed.md` (React section).

## Webhook: `app/api/twirrle/webhook/route.ts`
```ts
import { verifyWebhook } from "@/lib/twirrle";
export const runtime = "nodejs";          // or "edge"; both work
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const raw = await req.text();           // raw body - do NOT use req.json() first
  let ev: any;
  try { ev = await verifyWebhook(raw, req.headers.get("twirrle-signature"), process.env.TWIRRLE_WEBHOOK_SECRET!); }
  catch { return new Response("invalid signature", { status: 400 }); }

  const live = process.env.TWIRRLE_API_KEY!.startsWith("tp_live_");
  if (ev.livemode !== live) return new Response("ignored");

  const inv = ev.type === "invoice.late_payment" || ev.type.startsWith("refund.") ? ev.data.invoice : ev.data;
  await db.$transaction(async (tx) => {
    const seen = await tx.webhookEvent.findUnique({ where: { id: ev.id } });
    if (seen) return;
    await tx.webhookEvent.create({ data: { id: ev.id, type: ev.type } });
    const order = inv?.order_id ? await tx.order.findUnique({ where: { id: inv.order_id } }) : null;
    if (!order || order.twirrleInvoiceId !== inv.id) return;
    const paid = order.status === "paid";
    switch (ev.type) {
      case "invoice.confirming": if (!paid) await tx.order.update({ where: { id: order.id }, data: { status: "confirming" } }); break;
      case "invoice.paid": case "invoice.overpaid":
        if (!paid && !inv.verification_pending) {
          await tx.order.update({ where: { id: order.id }, data: { status: "paid", paidAt: new Date() } });
          // enqueue fulfilment / email here (after commit)
        }
        break;
      case "invoice.underpaid": if (!paid) await tx.order.update({ where: { id: order.id }, data: { status: "on_hold" } }); break;
      case "invoice.expired": case "invoice.canceled":
        if (!paid) await tx.order.update({ where: { id: order.id }, data: { status: "failed" } }); break;
      default: break; // settled, late_payment, refund.*, webhook.test: log only
    }
  });
  return new Response("ok");
}
```
The Prisma calls are illustrative: use the project's ORM. Middleware (`middleware.ts`) that enforces auth must skip `/api/twirrle/webhook`.

## Pages Router
`pages/api/twirrle/webhook.ts`: `export const config = { api: { bodyParser: false } };` then read the raw body:
```ts
const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
const raw = Buffer.concat(chunks).toString("utf8");
```
Header: `req.headers["twirrle-signature"] as string`. Redirect with `res.redirect(303, inv.checkout_url)`.
