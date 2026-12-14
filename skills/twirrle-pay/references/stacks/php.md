# Plain PHP (also Symfony, Slim, CodeIgniter...)

PHP 8.1+, ext-curl, ext-json. Env: `TWIRRLE_API_KEY`, `TWIRRLE_WEBHOOK_SECRET`, `SITE_URL` (or the framework's config). Optional SDK `composer require twirrle/pay` (`\Twirrle\Client`) if available; the file below has no dependency.

## `twirrle.php`
```php
<?php
function twirrle_request(string $method, string $path, ?array $body = null, ?string $idem = null): array {
    $h = ['Authorization: Bearer ' . getenv('TWIRRLE_API_KEY'), 'Content-Type: application/json'];
    if ($idem) $h[] = 'Idempotency-Key: ' . $idem;
    $ch = curl_init('https://api.twirrle.com' . $path);
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $h,
        CURLOPT_TIMEOUT => 30, CURLOPT_POSTFIELDS => $body === null ? null : json_encode($body)]);
    $raw = curl_exec($ch);
    if ($raw === false) throw new RuntimeException('Twirrle: ' . curl_error($ch));
    $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $json = json_decode($raw, true) ?? [];
    if ($status >= 400) throw new RuntimeException('Twirrle ' . $status . ' ' . ($json['error']['code'] ?? '') . ': ' . ($json['error']['message'] ?? ''));
    return $json;
}

function twirrle_verify(string $raw, ?string $header, string $secret, int $tolerance = 300): array {
    if (!$header) throw new RuntimeException('missing signature');
    $t = null; $sigs = [];
    foreach (explode(',', $header) as $part) {
        [$k, $v] = array_pad(explode('=', trim($part), 2), 2, '');
        if ($k === 't') $t = $v; elseif ($k === 'v1') $sigs[] = strtolower($v);
    }
    if (!$t || !ctype_digit($t) || !$sigs || abs(time() - (int)$t) > $tolerance) throw new RuntimeException('bad header');
    $want = hash_hmac('sha256', $t . '.' . $raw, $secret);
    foreach ($sigs as $s) if (hash_equals($want, $s)) return json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    throw new RuntimeException('signature mismatch');
}
```

## `checkout.php` (POST from the "Pay with crypto" button)
```php
<?php
require __DIR__ . '/twirrle.php';
$order = find_order((int)$_POST['order_id']);                 // amount from YOUR db
$inv = twirrle_request('POST', '/v1/invoices', [
    'amount' => number_format($order['total'], 2, '.', ''), 'currency' => 'USD', 'order_id' => (string)$order['id'],
    'redirect_url' => getenv('SITE_URL') . '/order.php?id=' . $order['id'], 'cancel_url' => getenv('SITE_URL') . '/cart.php',
], 'order-' . $order['id']);
save_invoice_id($order['id'], $inv['id']);
header('Location: ' . $inv['checkout_url'], true, 303);
exit;
```
For the popup, `header('Content-Type: application/json'); echo json_encode(['invoiceId' => $inv['id']]);` instead (`references/embed.md`).

## `twirrle-webhook.php`
```php
<?php
require __DIR__ . '/twirrle.php';
$raw = file_get_contents('php://input');                      // never $_POST
try { $ev = twirrle_verify($raw, $_SERVER['HTTP_TWIRRLE_SIGNATURE'] ?? null, getenv('TWIRRLE_WEBHOOK_SECRET')); }
catch (Throwable $e) { http_response_code(400); exit('invalid signature'); }

if ($ev['livemode'] !== str_starts_with(getenv('TWIRRLE_API_KEY'), 'tp_live_')) exit('ignored');
$pdo->beginTransaction();
$ins = $pdo->prepare('INSERT IGNORE INTO twirrle_events (id) VALUES (?)');   // PRIMARY KEY(id); Postgres: ON CONFLICT DO NOTHING
$ins->execute([$ev['id']]);
if ($ins->rowCount() === 0) { $pdo->commit(); exit('dup'); }

$inv = ($ev['type'] === 'invoice.late_payment' || str_starts_with($ev['type'], 'refund.')) ? $ev['data']['invoice'] : $ev['data'];
$set = fn(string $s) => $pdo->prepare("UPDATE orders SET status = ? WHERE id = ? AND twirrle_invoice_id = ? AND status <> 'paid'")
                            ->execute([$s, $inv['order_id'], $inv['id']]);
switch ($ev['type']) {
    case 'invoice.confirming': $set('confirming'); break;
    case 'invoice.paid': case 'invoice.overpaid': if (empty($inv['verification_pending'])) $set('paid'); /* then fulfil once */ break;
    case 'invoice.underpaid': $set('on_hold'); break;
    case 'invoice.expired': case 'invoice.canceled': $set('failed'); break;
    default: error_log('twirrle ' . $ev['type']);              // settled, late_payment, refund.*, webhook.test
}
$pdo->commit();
echo 'ok';
```
Fulfil only when the `paid` UPDATE affected a row (`rowCount() === 1`), so a duplicate never ships twice.
Symfony: `$request->getContent()` + `$request->headers->get('Twirrle-Signature')`; exclude the route from CSRF/firewall. Slim: `(string)$request->getBody()`.
