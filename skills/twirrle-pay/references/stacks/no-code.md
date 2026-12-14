# No-code: Shopify, Wix, Squarespace, Gumroad-style sellers, "just a link"

Twirrle has no native Shopify/Wix/Squarespace checkout app. Be honest about that and pick one of these.

## A. Payment links (zero code, works everywhere)
Follow `references/payment-links.md`: the merchant creates a link in app.twirrle.com (fixed amount or customer-entered, any supported currency), then shares `https://pay.twirrle.com/l/<slug>` as a button, in emails, invoices, social bios or a QR code. Each visit creates its own invoice; the merchant sees payments in the dashboard and can receive webhooks.
- Site builders: add a button/link block pointing to the link, or an HTML/embed block with the popup:
  ```html
  <script src="https://pay.twirrle.com/embed.js" defer></script>
  <button onclick="Twirrle.open({ url: 'https://pay.twirrle.com/l/YOUR-SLUG' })">Pay with crypto</button>
  ```
- Good for: services, donations, deposits, fixed-price products, invoices sent by hand.

## B. Shopify: manual payment method + Twirrle invoice per order
1. Shopify admin > Settings > Payments > Manual payment methods > **Create custom payment method**, e.g. "Crypto (BTC, ETH, USDT, USDC)", with instructions "You will receive a payment link right after ordering."
2. Smallest version (no code): the merchant creates the invoice in the Twirrle dashboard (or a payment link with the order total) and emails the link; marks the Shopify order paid when the dashboard shows it paid.
3. Automated version (needs a tiny backend - any recipe in `references/stacks/`, e.g. a Vercel function from `nextjs.md`):
   - Subscribe to the Shopify `orders/create` webhook (Shopify signs it with `X-Shopify-Hmac-Sha256`, base64 HMAC of the raw body with the app secret - verify it).
   - If `payment_gateway_names` contains the custom method: `POST /v1/invoices` with `amount` = order total, `currency` = order currency, `order_id` = Shopify order id, `customer_email`, `redirect_url` = order status URL. Email `checkout_url` to the customer (or show it via the order status page's additional scripts).
   - Twirrle webhook `invoice.paid`/`invoice.overpaid` → Shopify Admin GraphQL `orderMarkAsPaid(input: {id: "gid://shopify/Order/<id>"})` with a custom app token (`write_orders`). `invoice.expired` → add an order note/tag; let the merchant cancel.
   - All Twirrle webhook rules apply (`references/webhooks.md`).
   Shopify's own checkout payment providers require Shopify partner approval; this is the supported path for everyone else.

## C. Wix / Squarespace / Webflow with forms or a member area
Same as B: a custom/manual payment option + payment link, or a small backend function (Wix Velo `http-functions.js` can host the webhook: use `request.body.text()` for the raw body).
