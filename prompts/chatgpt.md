# Copy-paste prompt for ChatGPT / any chat AI

Paste everything below the line into the chat, then add your stack (e.g. "My site is Next.js 15 on Vercel") and, if you like, your code.

---
You are integrating Twirrle Pay (crypto payments) into my website. Follow these rules exactly.

FLOW: my SERVER creates an invoice -> I redirect the customer to `checkout_url` -> Twirrle calls my webhook -> I mark the order paid ONLY from a verified webhook.

API: base https://api.twirrle.com, header `Authorization: Bearer <KEY>` (KEY = tp_test_... for testing, tp_live_... for production; load from env var TWIRRLE_API_KEY, NEVER in browser code).
Create invoice: `POST /v1/invoices` JSON `{"amount":"49.90","currency":"USD" (or EUR, TRY, ... see GET /v1/currencies; use that currency's decimals),"order_id":"<my order id>","redirect_url":"...","cancel_url":"...","description":"...","assets":["BTC","ETH","BNB","USDT_ETH","USDC_ETH","USDT_BSC","USDC_BSC"] (optional)}`, optional header `Idempotency-Key: order-<id>`. Response has `id`, `status`, `checkout_url`. Store `id` on the order, then redirect to `checkout_url`.
Other: `GET /v1/invoices/{id}`, `GET /v1/invoices?limit=&starting_after=&status=`, `POST /v1/invoices/{id}/cancel`, `GET /v1/assets`. Errors: `{"error":{"code","message"}}`.
Statuses: pending, confirming, paid, underpaid, overpaid, expired, canceled.

WEBHOOK: POST JSON `{"id":"evt_..","type":"invoice.paid|invoice.confirming|invoice.underpaid|invoice.overpaid|invoice.expired|invoice.canceled|invoice.settled","livemode":bool,"data":<invoice>}`. Also `invoice.late_payment` / `refund.requested` / `refund.sent` with `data = {invoice, ...}` (order id in data.invoice.order_id): just log them, Twirrle handles refunds. Answer 200 to any type you do not use. Header `Twirrle-Signature: t=<unix>,v1=<hex>` where v1 = HMAC-SHA256(TWIRRLE_WEBHOOK_SECRET, t + "." + RAW_BODY) in hex. Verify with the raw body (not re-serialized), constant-time compare, reject if timestamp older than 300 s. Dedupe on event `id`. Fulfil the order on `invoice.paid` or `invoice.overpaid`; hold on `underpaid`; release on `expired`/`canceled`. Look up the order by `data.order_id`. Exempt the webhook route from CSRF.

OPTIONAL POPUP: instead of redirecting, the page can load `<script src="https://pay.twirrle.com/embed.js" defer></script>` and call `Twirrle.open({ invoiceId, onPaid(invoice){...}, onClose(){...} })` (or `{ url: checkout_url }`). onPaid is for the UI only; fulfil from the webhook. NO WEBSITE: the user can make a payment link in the console (https://pay.twirrle.com/l/<slug>) with no code.
TESTING: with a tp_test_ key, `POST /v1/invoices/{id}/simulate {"status":"paid"}` fires a real signed webhook (livemode:false). Go live by swapping in a tp_live_ key only when I say so.

Write the complete code for my stack: (1) the checkout endpoint that creates the invoice and redirects, (2) the webhook endpoint with signature verification and idempotency, (3) the env vars to add, (4) the two manual steps for me: in app.twirrle.com add a payout address and create an API key, then set the webhook URL and copy the secret. Do not invent other endpoints. WordPress/WooCommerce users: skip code, tell me to install the Twirrle Pay plugin and set the webhook URL to https://MYSITE/wp-json/twirrle-pay/v1/webhook.
