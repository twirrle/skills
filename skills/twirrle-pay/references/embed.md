# Checkout popup (Twirrle.open)

Default is a redirect to `invoice.checkout_url`. To keep the customer on the page, load the script and open the popup with an invoice created by YOUR server.

```html
<script src="https://pay.twirrle.com/embed.js" defer></script>
<button id="pay">Pay with crypto</button>
<script>
document.getElementById("pay").addEventListener("click", async () => {
  // your server endpoint creates the invoice with the secret key and returns { invoiceId }
  const r = await fetch("/api/twirrle/checkout", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId }) });
  const { invoiceId } = await r.json();
  Twirrle.open({
    invoiceId,                                   // or url: checkout_url / "https://pay.twirrle.com/l/<slug>"
    onPaid(e) { location.href = "/orders/" + orderId; },   // UI only; e = { type, invoiceId, status }
    onClose(e) { /* e.reason: closed|backdrop|escape|api|replaced; re-check the order on YOUR server */ },
  });
});
</script>
```
Options: `invoiceId` or `url` (must be a `https://pay.twirrle.com/i/...` checkout or `/l/...` payment link), `locale`, and callbacks `onReady(e)`, `onStatus(e)`, `onPaid(e)`, `onExpired(e)` with `e = { type, invoiceId, status }`, plus `onClose({ reason, status, invoiceId })`. `Twirrle.open()` returns `{ close() }`; `Twirrle.close()` also works.
No-JS-code buttons: `<button data-twirrle-invoice="inv_...">Pay</button>` or `<a data-twirrle-url="https://pay.twirrle.com/l/<slug>">Pay</a>` once the script is on the page.

Rules
- `onPaid` is UI only. Fulfil the order ONLY from the verified webhook.
- The page receives only the invoice id or checkout_url, never the API key.
- If the script fails to load (blocked, offline), fall back to `location.href = checkoutUrl`.

## React / Next.js
```tsx
"use client";
import Script from "next/script";             // plain React: append the <script> once in a useEffect
declare global { interface Window { Twirrle?: { open(o: { invoiceId?: string; url?: string;
  locale?: string; onPaid?: (e: { type: string; invoiceId: string | null; status: string | null }) => void;
  onClose?: (e: { reason: string; status: string | null; invoiceId: string | null }) => void }): { close(): void }; close(): void } } }

export function PayWithCrypto({ orderId }: { orderId: string }) {
  async function pay() {
    const r = await fetch("/api/twirrle/checkout", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId }) });
    const { invoiceId, checkoutUrl } = await r.json();
    if (!window.Twirrle) { location.href = checkoutUrl; return; }
    window.Twirrle.open({ invoiceId, onPaid: () => (location.href = `/orders/${orderId}`) });
  }
  return (<><Script src="https://pay.twirrle.com/embed.js" strategy="afterInteractive" />
    <button onClick={pay}>Pay with crypto</button></>);
}
```
Vue/Svelte: same idea, load the script once (in `onMounted` / `onMount` or the HTML head) and call `window.Twirrle.open` in the click handler.

Always use `embed.js` rather than a hand-made iframe: it sets the origin handshake and sandbox the checkout needs.
