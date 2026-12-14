# WordPress / WooCommerce

## WooCommerce: use the plugin (no code)
1. Get the Twirrle Pay WooCommerce plugin zip (see `https://docs.twirrle.com/plugins`), upload it in **Plugins > Add New > Upload Plugin**, activate.
2. **WooCommerce > Settings > Payments > Twirrle Pay**: enable; paste the test and live API keys; tick **Test mode** while trying it.
3. In the Twirrle dashboard (Developers > Webhook) set the URL to `https://YOURSITE/wp-json/twirrle-pay/v1/webhook` and copy the webhook secret into the plugin's **Webhook secret** field.
4. Place a test order, simulate payment from the dashboard. Order states: pending → on-hold (confirming/underpaid) → processing/completed (paid/overpaid); failed (expired/canceled). Settlement, late payments and refunds become order notes.
5. Untick Test mode to go live. Supports HPOS and block checkout; the site must be reachable over HTTPS.

Do not write a custom gateway when the plugin fits. If REST is blocked by a security plugin (Wordfence, iThemes), allow `/wp-json/twirrle-pay/v1/webhook`.

## WordPress without WooCommerce (memberships, donations, digital downloads)
- Simplest: a payment link (`references/payment-links.md`) on a button, or the popup with `Twirrle.open({ url })`.
- With per-order tracking, a tiny plugin/mu-plugin. Keys in `wp-config.php`: `define('TWIRRLE_API_KEY', '...'); define('TWIRRLE_WEBHOOK_SECRET', '...');`
```php
add_action('rest_api_init', function () {
    register_rest_route('mysite/v1', '/twirrle-webhook', [
        'methods' => 'POST', 'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            $raw = $req->get_body();
            $t = null; $sigs = [];
            foreach (explode(',', (string) $req->get_header('twirrle_signature')) as $p) {
                [$k, $v] = array_pad(explode('=', trim($p), 2), 2, '');
                if ($k === 't') $t = $v; elseif ($k === 'v1') $sigs[] = $v;
            }
            $want = hash_hmac('sha256', $t . '.' . $raw, TWIRRLE_WEBHOOK_SECRET);
            $ok = $t && ctype_digit($t) && abs(time() - (int) $t) <= 300 && array_filter($sigs, fn ($s) => hash_equals($want, strtolower($s)));
            if (!$ok) return new WP_REST_Response('invalid signature', 400);
            $ev = json_decode($raw, true);
            if (get_transient('twirrle_evt_' . $ev['id'])) return new WP_REST_Response('dup', 200);   // or a custom table with a unique key
            set_transient('twirrle_evt_' . $ev['id'], 1, 7 * DAY_IN_SECONDS);
            // apply the status table from references/webhooks.md to your post/user meta
            return new WP_REST_Response('ok', 200);
        },
    ]);
});
```
Create invoices with `wp_remote_post('https://api.twirrle.com/v1/invoices', ['headers' => ['Authorization' => 'Bearer ' . TWIRRLE_API_KEY, 'Content-Type' => 'application/json', 'Idempotency-Key' => 'order-' . $id], 'body' => wp_json_encode($params), 'timeout' => 30])`, then `wp_redirect($inv['checkout_url'], 303); exit;`.
`get_header('twirrle_signature')`: WP normalizes header names to lowercase with underscores.
