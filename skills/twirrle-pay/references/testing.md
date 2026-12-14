# Testing

- Use a `tp_test_` key. Test invoices have `livemode:false`, are never watched on chain, and their webhooks are `livemode:false`.
- Simulate a payment: `POST /v1/invoices/{id}/simulate {"status":"confirming|paid|underpaid|overpaid|expired"}` (test keys only). It fires the real signed webhook to the configured URL.
  ```
  curl -X POST https://api.twirrle.com/v1/invoices/inv_xxx/simulate -H "Authorization: Bearer $TWIRRLE_API_KEY" -H "Content-Type: application/json" -d '{"status":"paid"}'
  ```
- The webhook URL must be public HTTPS. Locally: `cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000`, set the tunnel URL + path in the dashboard (test mode). Or use the dashboard's "Send test webhook".
- Offline, no account needed: `node scripts/sign-webhook.mjs <secret> --url http://localhost:3000/api/twirrle/webhook [--type invoice.paid] [--order 1001] [--invoice inv_x] [--body file.json]` prints three curl commands:
  1. signed → expect 200 and the order marked paid;
  2. same event again → expect 200 and no second fulfilment;
  3. tampered body → expect 400.
  Use the real secret from the app's env, and an `order_id`/invoice id that exist in the local DB.
- Also check: `invoice.expired` releases stock but never un-pays a paid order; the thank-you page alone never marks paid; `grep -r "tp_test_\|tp_live_"` over the client build output finds nothing.
