---
name: twirrle-pay
description: Integrate Twirrle Pay crypto payments (BTC, ETH, BNB, USDT, USDC) into any stack - create invoices server-side, redirect or open the checkout popup (Twirrle.open), verify signed webhooks, map order statuses, test mode and going live. Use when the user wants to accept crypto, add a "Pay with crypto" button or checkout, "integrate Twirrle", or handle Twirrle webhooks - in Next.js, Express/Node, PHP, Laravel, WordPress/WooCommerce, Django, Flask, FastAPI, Rails, Go, .NET, Shopify, static sites, mobile apps or a no-code setup.
license: MIT
metadata:
  version: "2.0"
  homepage: https://docs.twirrle.com
---

# Integrate Twirrle Pay

How it works: the merchant's **server** creates an **invoice** → the customer pays on the hosted checkout (`checkout_url`, redirect or popup) → Twirrle POSTs a **signed webhook** on every status change → the server marks the order paid **only from a verified webhook**. No KYC. Twirrle forwards funds to the merchant's wallet minus fee and network fee; overpayments and late payments are handled by Twirrle's refund flow (policy set in dashboard settings), so no refund code is needed.

API `https://api.twirrle.com` · Checkout `https://pay.twirrle.com` · Dashboard `https://app.twirrle.com` · Docs `https://docs.twirrle.com` · OpenAPI `https://docs.twirrle.com/openapi.yaml`

## Non-negotiable rules
1. **Secrets stay on the server.** `TWIRRLE_API_KEY` (`tp_test_...` / `tp_live_...`) and `TWIRRLE_WEBHOOK_SECRET` live in server env/config only. Never in browser or mobile code, `NEXT_PUBLIC_*`, `VITE_*`, HTML, or a committed `.env`. Add placeholders to `.env.example`.
2. **Never trust the redirect or `onPaid`.** Landing on `redirect_url` or the popup's `onPaid` is UI only. Fulfil only from a verified webhook (or a server-side `GET /v1/invoices/{id}` showing `paid`/`overpaid`).
3. **Verify every webhook on the RAW body** before parsing: `Twirrle-Signature: t=<unix>,v1=<hex>`, `v1 = HMAC_SHA256(secret, t + "." + rawBody)` hex; any `v1` may match (secret rotation sends two); constant-time compare; reject `|now - t| > 300 s`.
4. **Idempotent.** Dedupe on event `id`; "mark paid" must be safe to run twice; send `Idempotency-Key: order-<id>` when creating invoices.
5. **Amounts are decimal strings** in the currency's decimals (`"49.90"`, JPY `"1500"`), never floats.
6. **Test first** with a `tp_test_` key. Switch to `tp_live_` only when the user asks.
7. **Never invent endpoints or fields.** Everything that exists is in `references/http-api.md`.

## Procedure
1. **Detect the stack** (first match wins; check the repo root and obvious subfolders):

   | Signal | Stack | Recipe |
   |---|---|---|
   | `wp-config.php`, `wp-content/`, WooCommerce plugin | WordPress / WooCommerce | `references/stacks/wordpress.md` |
   | `package.json` with `next` | Next.js | `references/stacks/nextjs.md` |
   | `package.json` with `express`, `fastify`, `hono`, `@nestjs/core`, `koa`, or a Workers/Lambda function | Node | `references/stacks/node.md` |
   | `artisan` / `composer.json` with `laravel/framework` | Laravel | `references/stacks/laravel.md` |
   | `composer.json` (Symfony, Slim...) or loose `*.php` | PHP | `references/stacks/php.md` |
   | `manage.py`, `requirements.txt`/`pyproject.toml` with django, flask or fastapi | Python | `references/stacks/python.md` |
   | `Gemfile` with `rails` (or sinatra) | Ruby | `references/stacks/rails.md` |
   | `go.mod` | Go | `references/stacks/go.md` |
   | `*.csproj`, `*.sln`, `Program.cs` | .NET | `references/stacks/dotnet.md` |
   | Shopify / Wix / Squarespace / Gumroad, or "no website", "just a link" | No-code | `references/stacks/no-code.md` |
   | Only HTML/CSS/JS, Astro/Hugo/Jekyll static output, no server | Static site | `references/stacks/static.md` |
   | iOS / Android / Flutter / React Native app | Mobile | `references/stacks/mobile.md` |
   | Anything else (Java/Spring, Elixir, Rust...) | Raw HTTP | `references/http-api.md` + `references/webhooks.md` |

   Then find where orders are created and where "order paid" logic lives (or should). If there is no order model, create the smallest one (id, amount, currency, status, twirrle_invoice_id).
2. **Read the recipe** for the stack and `references/webhooks.md` (event → order status table). Follow the project's existing conventions (router, ORM, env loading, logging).
3. **Checkout endpoint (server)**: when the customer chooses crypto, `POST /v1/invoices` with `amount`, `currency`, `order_id`, `redirect_url`, `cancel_url` (+ optional `description`, `customer_email`, `assets`, `metadata`) and `Idempotency-Key: order-<id>`. Store `invoice.id` on the order. Then either redirect (HTTP 303) to `checkout_url`, or return `{ invoiceId }` to the page and open the popup (`references/embed.md`).
4. **Webhook endpoint (server)**: raw body → verify → ignore wrong `livemode` → dedupe `event.id` → find order by `data.order_id` (`data.invoice.order_id` for `invoice.late_payment`/`refund.*`) and check the invoice id matches → apply the status table → return 200 fast. Exempt the route from CSRF, auth and JSON body parsers. Bad signature → 400. Unknown type → 200.
5. **Env**: add `TWIRRLE_API_KEY`, `TWIRRLE_WEBHOOK_SECRET` (and the site's public base URL if missing) to `.env.example`; make sure `.env` is git-ignored.
6. **Verify** (`references/testing.md`): build/typecheck; `node scripts/sign-webhook.mjs <secret> --url <local webhook url>` prints a signed request (expect 200), a tampered one (expect 400) and a replay (expect 200, order paid once). With a test key: create an invoice and `POST /v1/invoices/{id}/simulate {"status":"paid"}`.
7. **Hand over the manual steps** (you cannot do them): in `app.twirrle.com` add payout wallet(s) and create a test API key; set the webhook URL to the deployed endpoint and copy the webhook secret into `TWIRRLE_WEBHOOK_SECRET`. Local testing needs a public HTTPS tunnel (cloudflared/ngrok) or the console's "Send test webhook".
8. **Go live only when asked** (`references/going-live.md`). Before reporting done, tick `references/checklist.md`.

## Quick reference
- `POST /v1/invoices` → `201` Invoice `{id, status, checkout_url, expires_at, ...}`; `GET /v1/invoices/{id}`; `GET /v1/invoices?limit=&starting_after=&status=`; `POST /v1/invoices/{id}/cancel`; `POST /v1/invoices/{id}/simulate {status}` (test keys); `GET /v1/assets`; `GET /v1/currencies`; `GET /v1/refunds`, `GET /v1/refunds/{id}`, `GET /v1/late-payments`.
- Auth `Authorization: Bearer tp_...`. Errors `{"error":{"code","message"}}`.
- Invoice statuses: `pending, confirming, paid, underpaid, overpaid, expired, canceled`. Quote locked 30 min.
- Webhook types: `invoice.confirming|paid|underpaid|overpaid|expired|canceled|settled`, `invoice.late_payment`, `refund.requested`, `refund.sent`, `webhook.test`.
- Assets: `BTC, ETH, BNB, USDT_ETH, USDC_ETH, USDT_BSC, USDC_BSC` (`assets` restricts the choice; omit for all enabled).
- Popup: `<script src="https://pay.twirrle.com/embed.js" defer>` + `Twirrle.open({ invoiceId | url, onPaid, onExpired, onClose })`.
- Payment link (no code): `https://pay.twirrle.com/l/<slug>`, made in the dashboard.

References: `http-api.md`, `webhooks.md`, `embed.md`, `payment-links.md`, `testing.md`, `going-live.md`, `checklist.md`, `stacks/*.md`. Script: `scripts/sign-webhook.mjs`.
