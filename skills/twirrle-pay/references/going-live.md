# Going live (only when the user asks)

1. User creates a Live API key in app.twirrle.com > API keys (`tp_live_...`) and sets it as `TWIRRLE_API_KEY` in the PRODUCTION environment (hosting dashboard / secrets manager). Never commit it.
2. Live webhook URL = the deployed HTTPS endpoint; `TWIRRLE_WEBHOOK_SECRET` in production equals the live secret shown in the dashboard (test and live secrets differ).
3. Payout wallets set for every coin offered (otherwise invoice creation fails with `422 no_assets_available`).
4. The handler accepts `livemode:true` in production, and the test environment keeps ignoring live events (and vice versa).
5. Remove any simulate/test-only code paths from production builds.
6. One small real payment end to end: order marked paid once, `invoice.settled` arrives, money in the wallet.
7. WooCommerce: untick Test mode in the plugin.
