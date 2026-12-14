# Laravel

`.env`: `TWIRRLE_API_KEY`, `TWIRRLE_WEBHOOK_SECRET`. `config/services.php`:
```php
'twirrle' => ['key' => env('TWIRRLE_API_KEY'), 'webhook_secret' => env('TWIRRLE_WEBHOOK_SECRET')],
```

## Create invoice + redirect
```php
use Illuminate\Support\Facades\Http;

public function payWithCrypto(Order $order)
{
    $inv = Http::withToken(config('services.twirrle.key'))
        ->withHeaders(['Idempotency-Key' => 'order-' . $order->id])
        ->timeout(30)
        ->post('https://api.twirrle.com/v1/invoices', [
            'amount' => number_format($order->total, 2, '.', ''), 'currency' => 'USD', 'order_id' => (string) $order->id,
            'redirect_url' => route('orders.show', $order), 'cancel_url' => route('cart'),
        ])->throw()->json();
    $order->update(['twirrle_invoice_id' => $inv['id']]);
    return redirect()->away($inv['checkout_url'], 303);   // popup: return response()->json(['invoiceId' => $inv['id']]);
}
```

## Webhook
Route in `routes/api.php` (no CSRF, no session): `Route::post('/twirrle/webhook', TwirrleWebhookController::class);` → URL `/api/twirrle/webhook`.
If you put it in `routes/web.php`, exclude it: Laravel 11+ `->withMiddleware(fn ($m) => $m->validateCsrfTokens(except: ['twirrle/webhook']))` in `bootstrap/app.php`; Laravel ≤10 `VerifyCsrfToken::$except`.
```php
class TwirrleWebhookController
{
    public function __invoke(Request $request)
    {
        $raw = $request->getContent();
        $header = (string) $request->header('Twirrle-Signature');
        $t = null; $sigs = [];
        foreach (explode(',', $header) as $p) { [$k, $v] = array_pad(explode('=', trim($p), 2), 2, ''); if ($k === 't') $t = $v; elseif ($k === 'v1') $sigs[] = $v; }
        $want = hash_hmac('sha256', $t . '.' . $raw, config('services.twirrle.webhook_secret'));
        $ok = $t && ctype_digit($t) && abs(time() - (int) $t) <= 300 && collect($sigs)->contains(fn ($s) => hash_equals($want, strtolower($s)));
        if (! $ok) return response('invalid signature', 400);

        $ev = json_decode($raw, true);
        if ($ev['livemode'] !== str_starts_with(config('services.twirrle.key'), 'tp_live_')) return response('ignored');

        DB::transaction(function () use ($ev) {
            if (! DB::table('twirrle_events')->insertOrIgnore(['id' => $ev['id'], 'type' => $ev['type'], 'created_at' => now()])) return;
            $inv = ($ev['type'] === 'invoice.late_payment' || str_starts_with($ev['type'], 'refund.')) ? $ev['data']['invoice'] : $ev['data'];
            $q = Order::whereKey($inv['order_id'])->where('twirrle_invoice_id', $inv['id'])->where('status', '!=', 'paid');
            match ($ev['type']) {
                'invoice.confirming' => $q->update(['status' => 'confirming']),
                'invoice.paid', 'invoice.overpaid' => empty($inv['verification_pending']) && $q->update(['status' => 'paid', 'paid_at' => now()])
                    ? FulfilOrder::dispatch($inv['order_id'])->afterCommit() : null,
                'invoice.underpaid' => $q->update(['status' => 'on_hold']),
                'invoice.expired', 'invoice.canceled' => $q->update(['status' => 'failed']),
                default => Log::info('twirrle', ['type' => $ev['type'], 'invoice' => $inv['id'] ?? null]),
            };
        });
        return response('ok');
    }
}
```
Migration: `twirrle_events (id string primary, type string, created_at)`; `orders.twirrle_invoice_id` (string, nullable, indexed).
Test: `php artisan serve`, then `node scripts/sign-webhook.mjs $TWIRRLE_WEBHOOK_SECRET --url http://127.0.0.1:8000/api/twirrle/webhook --order <id> --invoice <inv id>`.
