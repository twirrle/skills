# Mobile apps (iOS, Android, Flutter, React Native) and backend-only/API products

**The app never holds the API key.** A mobile binary can be unpacked; the key lives on your backend only.

## Flow
1. App → your backend: `POST /payments/crypto {orderId}` (authenticated as the user).
2. Backend creates the invoice (any server recipe in `references/stacks/`), stores `invoice.id`, returns `{ invoiceId, checkoutUrl }`.
3. App opens `checkoutUrl` in an in-app browser: iOS `SFSafariViewController` / `ASWebAuthenticationSession`, Android Custom Tabs, Flutter `url_launcher` (`LaunchMode.inAppBrowserView`), React Native `expo-web-browser` `openBrowserAsync` or `react-native-inappbrowser-reborn`. A WebView also works; the hosted checkout is responsive.
4. Set `redirect_url` / `cancel_url` to a universal link / app link (e.g. `https://app.example.com/pay/done?order=123`) so the browser hands control back to the app; close the browser there.
5. Backend receives the webhook (verify, dedupe, status table) and marks the order paid; it pushes the new status to the app (push notification, websocket) or the app polls **your** backend `GET /orders/{id}` until `paid`/`failed`. The app never calls api.twirrle.com directly.

## App-store rules (tell the user)
Apple and Google require their in-app purchase systems for digital goods/content consumed in the app. Crypto checkout is generally acceptable for physical goods, real-world services, donations to eligible organizations, and in regions/cases where external payment links are allowed. The user must check the current store guidelines for their case; do not promise approval.

## Backend-only / API products (SaaS credits, top-ups, B2B invoicing)
- Top-up: create an invoice with `metadata: {account_id, credits}`; on `invoice.paid`/`invoice.overpaid` credit the account once (dedupe on event id, conditional update on the invoice id).
- B2B: create the invoice and email `checkout_url` to the customer yourself; same webhook.
- Reconciliation job: periodically `GET /v1/invoices?status=paid&limit=100` (paginate with `starting_after`) and compare with your records, so a missed webhook never loses a payment.
