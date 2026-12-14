# Static sites (plain HTML, Astro/Hugo/Jekyll/Eleventy output, GitHub Pages)

A static site has no place to keep the API key, so pick one:

## A. Payment link (no backend)
Create a link in app.twirrle.com (`references/payment-links.md`) and use it as a button or popup:
```html
<script src="https://pay.twirrle.com/embed.js" defer></script>
<a href="https://pay.twirrle.com/l/YOUR-SLUG" id="pay">Pay with crypto</a>
<script>
  document.getElementById("pay").addEventListener("click", (e) => {
    if (!window.Twirrle) return;                 // script not loaded yet: the plain link still works
    e.preventDefault();
    Twirrle.open({ url: e.currentTarget.href, onPaid() { location.href = "/thanks.html"; } });
  });
</script>
```
Fixed price per link (one link per product), or an open amount. Fulfilment is manual from the dashboard or by a webhook receiver (B).

## B. One serverless function (per-order amount, automatic fulfilment)
Keep the site static; add functions on the same host. They hold `TWIRRLE_API_KEY` / `TWIRRLE_WEBHOOK_SECRET` as host environment variables.
- **Vercel**: `api/checkout.js`, `api/twirrle-webhook.js` (Web `Request` handlers).
- **Netlify**: `netlify/functions/checkout.mjs`, `netlify/functions/twirrle-webhook.mjs` → `/.netlify/functions/...`.
- **Cloudflare Pages**: `functions/api/checkout.js`, `functions/api/twirrle-webhook.js` (`export async function onRequestPost({ request, env })`, use `env.TWIRRLE_API_KEY`).

```js
// checkout - prices come from a server-side table, NEVER from the browser
const PRICES = { "ebook": { amount: "19.00", currency: "USD", name: "The e-book" } };
export async function POST(request) {                       // Cloudflare: onRequestPost({ request, env })
  const { sku, email } = await request.json();
  const p = PRICES[sku]; if (!p) return new Response("unknown product", { status: 400 });
  const orderId = crypto.randomUUID();
  const res = await fetch("https://api.twirrle.com/v1/invoices", { method: "POST",
    headers: { Authorization: `Bearer ${process.env.TWIRRLE_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `order-${orderId}` },
    body: JSON.stringify({ amount: p.amount, currency: p.currency, order_id: orderId, description: p.name,
      customer_email: email, metadata: { sku }, redirect_url: "https://YOURSITE/thanks.html", cancel_url: "https://YOURSITE/" }) });
  const inv = await res.json();
  if (!res.ok) return new Response(inv.error?.message || "error", { status: 502 });
  return Response.json({ invoiceId: inv.id, checkoutUrl: inv.checkout_url });
}
```
Page: `fetch("/api/checkout", {method:"POST", body: JSON.stringify({sku})})` → `Twirrle.open({ invoiceId })` or `location.href = checkoutUrl`.
Webhook function: the WebCrypto `verifyWebhook` from `nextjs.md` + the table in `references/webhooks.md`. With no database, fulfil statelessly from the event (`data.metadata.sku`, `data.customer_email`: send the download link/email) and dedupe with the host's KV store (Cloudflare KV, Netlify Blobs, Vercel KV/Upstash) keyed by event id.
