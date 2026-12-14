# Python: Django, Flask, FastAPI

Env: `TWIRRLE_API_KEY`, `TWIRRLE_WEBHOOK_SECRET`, `SITE_URL`. Uses `requests` (or `httpx`, same shape).

## `twirrle.py` (shared)
```python
import hashlib, hmac, json, os, time
from decimal import Decimal
import requests

API = "https://api.twirrle.com"

def create_invoice(order_id: str, amount: Decimal, currency: str = "USD", **extra) -> dict:
    r = requests.post(f"{API}/v1/invoices", timeout=30,
        headers={"Authorization": f"Bearer {os.environ['TWIRRLE_API_KEY']}", "Idempotency-Key": f"order-{order_id}"},
        json={"amount": f"{amount:.2f}", "currency": currency, "order_id": str(order_id), **extra})
    if r.status_code >= 400:
        err = r.json().get("error", {})
        raise RuntimeError(f"Twirrle {r.status_code} {err.get('code')}: {err.get('message')}")
    return r.json()          # store ["id"], redirect to ["checkout_url"]

def verify_webhook(raw: bytes, header: str | None, secret: str, tolerance: int = 300) -> dict:
    t, sigs = "", []
    for part in (header or "").split(","):
        k, _, v = part.strip().partition("=")
        if k == "t": t = v
        elif k == "v1": sigs.append(v.lower())
    if not t.isdigit() or not sigs or abs(time.time() - int(t)) > tolerance:
        raise ValueError("bad or stale signature header")
    want = hmac.new(secret.encode(), t.encode() + b"." + raw, hashlib.sha256).hexdigest()
    if not any(hmac.compare_digest(want, s) for s in sigs):
        raise ValueError("signature mismatch")
    return json.loads(raw)

def invoice_of(ev: dict) -> dict:
    return ev["data"]["invoice"] if ev["type"] == "invoice.late_payment" or ev["type"].startswith("refund.") else ev["data"]

NEW_STATUS = {"invoice.confirming": "confirming", "invoice.paid": "paid", "invoice.overpaid": "paid",
              "invoice.underpaid": "on_hold", "invoice.expired": "failed", "invoice.canceled": "failed"}
```
Use `Decimal` for money; for zero-decimal currencies (JPY) format without decimals.

## Django
```python
# views.py
from django.db import IntegrityError, transaction
from django.http import HttpResponse, HttpResponseBadRequest
from django.shortcuts import redirect, get_object_or_404
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

@require_POST
def pay_with_crypto(request, order_id):
    order = get_object_or_404(Order, pk=order_id, user=request.user)
    inv = create_invoice(str(order.pk), order.total,
        redirect_url=f"{settings.SITE_URL}/orders/{order.pk}/", cancel_url=f"{settings.SITE_URL}/cart/")
    order.twirrle_invoice_id = inv["id"]; order.save(update_fields=["twirrle_invoice_id"])
    return redirect(inv["checkout_url"])          # JsonResponse({"invoiceId": inv["id"]}) for the popup

@csrf_exempt
@require_POST
def twirrle_webhook(request):
    try:
        ev = verify_webhook(request.body, request.headers.get("Twirrle-Signature"), settings.TWIRRLE_WEBHOOK_SECRET)
    except ValueError:
        return HttpResponseBadRequest("invalid signature")
    if ev["livemode"] != settings.TWIRRLE_API_KEY.startswith("tp_live_"):
        return HttpResponse("ignored")
    try:
        with transaction.atomic():
            TwirrleEvent.objects.create(id=ev["id"], type=ev["type"])     # id = primary key -> dedupe
            inv = invoice_of(ev)
            status = NEW_STATUS.get(ev["type"])
            if status and not (status == "paid" and inv.get("verification_pending")):
                n = (Order.objects.filter(pk=inv.get("order_id"), twirrle_invoice_id=inv["id"])
                     .exclude(status="paid").update(status=status))
                if n and status == "paid":
                    transaction.on_commit(lambda: fulfil_order.delay(inv["order_id"]))
    except IntegrityError:
        pass                                                              # duplicate event
    return HttpResponse("ok")
```
`request.body` is the raw bytes. Don't read `request.POST` first. Django REST Framework: use a plain Django view for this, or `request.body` before touching `request.data`.

## Flask
```python
@app.post("/twirrle/webhook")          # exempt from Flask-WTF CSRF: @csrf.exempt
def twirrle_webhook():
    try:
        ev = verify_webhook(request.get_data(), request.headers.get("Twirrle-Signature"), os.environ["TWIRRLE_WEBHOOK_SECRET"])
    except ValueError:
        return "invalid signature", 400
    handle_event(ev)                    # same logic as the Django view: dedupe, NEW_STATUS, never downgrade paid
    return "ok"

@app.post("/checkout/<order_id>/crypto")
def checkout(order_id):
    order = Order.query.get_or_404(order_id)
    inv = create_invoice(order_id, order.total, redirect_url=f"{SITE}/orders/{order_id}", cancel_url=f"{SITE}/cart")
    order.twirrle_invoice_id = inv["id"]; db.session.commit()
    return redirect(inv["checkout_url"], code=303)
```
Call `request.get_data()` before anything touches `request.json`/`request.form`.

## FastAPI
```python
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import RedirectResponse, PlainTextResponse

@app.post("/twirrle/webhook")
async def twirrle_webhook(request: Request):
    raw = await request.body()
    try:
        ev = verify_webhook(raw, request.headers.get("twirrle-signature"), os.environ["TWIRRLE_WEBHOOK_SECRET"])
    except ValueError:
        raise HTTPException(400, "invalid signature")
    await handle_event(ev)
    return PlainTextResponse("ok")

@app.post("/checkout/{order_id}/crypto")
async def checkout(order_id: str):
    order = await get_order(order_id)
    inv = await run_in_threadpool(create_invoice, order_id, order.total,
                                  redirect_url=f"{SITE}/orders/{order_id}", cancel_url=f"{SITE}/cart")
    await save_invoice_id(order_id, inv["id"])
    return RedirectResponse(inv["checkout_url"], status_code=303)
```
Do not declare a Pydantic body model on the webhook route (it would parse first). With `httpx.AsyncClient` you can `await` the create call directly. `run_in_threadpool` is from `starlette.concurrency`.
