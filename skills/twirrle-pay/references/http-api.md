# Twirrle Pay HTTP API (raw, any language)

Base `https://api.twirrle.com`, JSON in/out, `Authorization: Bearer tp_test_xxx|tp_live_xxx`. Errors: `{"error":{"code":"...","message":"..."}}` with a 4xx/5xx status.

## Create invoice
```
POST /v1/invoices
Idempotency-Key: order-1001        (optional, recommended)
{"amount":"49.90","currency":"USD","order_id":"1001","description":"Order #1001",
 "assets":["USDT_ETH","USDC_BSC"],"customer_email":"a@b.c",
 "redirect_url":"https://shop.example/thanks","cancel_url":"https://shop.example/cart",
 "metadata":{"cart":"abc"}}
-> 201 Invoice
```
Redirect the customer to `invoice.checkout_url` (`https://pay.twirrle.com/i/inv_...`). Do not build your own payment UI.

## Invoice object
`id, object:"invoice", livemode, status, amount, currency, amount_usd, order_id, description, metadata, customer_email, checkout_url, redirect_url, cancel_url, expires_at, created_at, paid_at, payment, options[], settlement, verification_pending, quote` (+ `breakdown, late_payments[], refunds[]` on GET by id)
- `payment` is null until the customer selects an asset; then `{asset, network, address, amount_due, amount_received, tx_hash, confirmations, required_confirmations}`.
- `options[]`: `{asset, network, address, amount_due, payment_uri}` per selectable coin.
- Quote is locked 30 minutes (`expires_at`); unpaid after that -> `expired`.

## Other endpoints
- `GET /v1/invoices/{id}`
- `GET /v1/invoices?limit=20&starting_after=inv_...&status=paid` -> `{data:[...], has_more}`
- `POST /v1/invoices/{id}/cancel`
- `POST /v1/invoices/{id}/simulate {"status":"paid"}` (test keys only; fires the real webhook)
- `GET /v1/assets` -> `[{code,name,symbol,network,decimals,min_amount_usd,required_confirmations,enabled}]`
- `GET /v1/currencies` -> `{object:"list", data:[{code,name,kind,decimals,symbol,enabled}]}`
- `GET /v1/refunds?invoice_id=&status=`, `GET /v1/refunds/{id}`, `GET /v1/late-payments?invoice_id=` (read-only; Twirrle runs refunds)
- `breakdown`: `{asset, gross, twirrle_fee, network_fee, net, final}`; network fees are deducted from the payment.

## curl
```
curl https://api.twirrle.com/v1/invoices -H "Authorization: Bearer $TWIRRLE_API_KEY" \
  -H "Content-Type: application/json" -d '{"amount":"10.00","currency":"USD","order_id":"t1"}'
```
