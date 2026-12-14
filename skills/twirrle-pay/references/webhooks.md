# Webhooks

Twirrle POSTs JSON to the URL set in the dashboard (Developers > Webhook):
```
{"id":"evt_...","type":"invoice.paid","created_at":"2026-01-01T12:00:00Z","livemode":false,"data":{ <Invoice> }}
```
- `data` = Invoice for `invoice.confirming, invoice.paid, invoice.underpaid, invoice.overpaid, invoice.expired, invoice.canceled, invoice.settled`.
- `invoice.late_payment` → `data = {invoice, late_payment, refund}`; `refund.requested` / `refund.sent` → `data = {invoice, refund}`. The order id is `data.invoice.order_id`.
- `webhook.test` comes from the dashboard's "Send test webhook". Answer 200.
- Unknown future types: answer 200 and ignore.
- Non-2xx or timeout → retried with exponential backoff for up to 3 days; failed deliveries can be replayed from the dashboard. Events can arrive more than once and out of order.

## Signature
```
Twirrle-Signature: t=<unix seconds>,v1=<hex>[,v1=<hex signed with the previous secret>]
v1 = lowercase hex( HMAC_SHA256( key = webhook secret (UTF-8), message = t + "." + rawBody ) )
```
1. Read the RAW body bytes exactly as received. Never re-serialize parsed JSON (key order/whitespace change the HMAC).
2. Split the header on `,`, then each part on the first `=`: one `t`, one or more `v1`.
3. Reject if `t` is missing or `|now - t| > 300` seconds.
4. Compute the HMAC and compare to each `v1` with a constant-time function (`crypto.timingSafeEqual`, `hash_equals`, `hmac.compare_digest`, `hmac.Equal`, `ActiveSupport::SecurityUtils.secure_compare`, `CryptographicOperations.FixedTimeEquals`). Any match = valid. During a secret rotation (24 h) two `v1` values are sent.
5. Only then parse the JSON.

## Event → order status

| Event | Meaning | Do |
|---|---|---|
| `invoice.confirming` | Payment seen on chain, waiting for confirmations | Order "payment detected / awaiting confirmation". Do not fulfil. |
| `invoice.paid` | Fully paid and confirmed | Mark paid and fulfil **once**. If `data.verification_pending` is `true`, show "verifying" and wait for the next `invoice.paid`. |
| `invoice.overpaid` | Paid more than due (excess refunded by Twirrle) | Same as paid. |
| `invoice.underpaid` | Partial payment, quote ended | On hold; notify the merchant. Do not fulfil. |
| `invoice.expired` | Not paid within 30 min | Mark failed/expired; release stock. Never downgrade an order that is already paid. |
| `invoice.canceled` | Canceled via API/dashboard | Mark canceled; release stock (unless already paid). |
| `invoice.settled` | Funds forwarded to the merchant wallet | Informational: note/log (`data.settlement`). |
| `invoice.late_payment` | Money arrived after expiry | Log; Twirrle refunds it. Do not fulfil. |
| `refund.requested`, `refund.sent` | Twirrle refund lifecycle | Log/note only. |
| `webhook.test`, unknown | — | 200, nothing else. |

Status precedence (to survive out-of-order delivery): `paid/overpaid` > `underpaid` > `confirming` > `pending`; `expired/canceled` only apply while the order is not paid.

## Handler skeleton (any language)
```
raw = read raw body
if !verify(raw, header("Twirrle-Signature"), WEBHOOK_SECRET): return 400
ev = json(raw)
if ev.livemode != (API key starts with "tp_live_"): return 200      # wrong environment, ignore
if already_processed(ev.id): return 200                           # unique index on event id
inv = ev.data.invoice if ev.type in (invoice.late_payment, refund.requested, refund.sent) else ev.data
order = find_order(inv.order_id); if !order or order.twirrle_invoice_id != inv.id: record(ev.id); return 200
apply table above inside one DB transaction, record ev.id in the same transaction
return 200   (heavy work - emails, fulfilment - in a queue/background job)
```
Return 5xx only for transient errors you want retried (DB down). Never 4xx for an event you just don't care about.
Payment-link invoices have `order_id: null`: key them by `data.id` / `data.metadata` instead.

## Self-made test vector
`node scripts/sign-webhook.mjs whsec_test --t 1800000000 --body '{"a":1}'` prints the header for a fixed timestamp; feed it to your verifier with the clock pinned to 1800000000, then flip one body byte and expect rejection.
