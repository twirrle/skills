# Go (net/http; works the same under chi, gin, echo, fiber)

Env: `TWIRRLE_API_KEY`, `TWIRRLE_WEBHOOK_SECRET`, `SITE_URL`. Standard library only.

## `twirrle.go`
```go
package twirrle

import (
	"bytes"; "context"; "crypto/hmac"; "crypto/sha256"; "encoding/hex"; "encoding/json"
	"errors"; "fmt"; "math"; "net/http"; "os"; "strconv"; "strings"; "time"
)

type Invoice struct {
	ID                  string `json:"id"`
	Status              string `json:"status"`
	CheckoutURL         string `json:"checkout_url"`
	OrderID             *string `json:"order_id"`
	Livemode            bool   `json:"livemode"`
	VerificationPending bool   `json:"verification_pending"`
}

type CreateParams struct {
	Amount      string            `json:"amount"`   // decimal string, e.g. "49.90"
	Currency    string            `json:"currency"`
	OrderID     string            `json:"order_id"`
	Description string            `json:"description,omitempty"`
	RedirectURL string            `json:"redirect_url,omitempty"`
	CancelURL   string            `json:"cancel_url,omitempty"`
	Metadata    map[string]string `json:"metadata,omitempty"`
}

var client = &http.Client{Timeout: 30 * time.Second}

func CreateInvoice(ctx context.Context, p CreateParams) (*Invoice, error) {
	body, _ := json.Marshal(p)
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.twirrle.com/v1/invoices", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+os.Getenv("TWIRRLE_API_KEY"))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", "order-"+p.OrderID)
	res, err := client.Do(req)
	if err != nil { return nil, err }
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		var e struct{ Error struct{ Code, Message string } `json:"error"` }
		_ = json.NewDecoder(res.Body).Decode(&e)
		return nil, fmt.Errorf("twirrle %d %s: %s", res.StatusCode, e.Error.Code, e.Error.Message)
	}
	var inv Invoice
	return &inv, json.NewDecoder(res.Body).Decode(&inv)
}

// Verify checks Twirrle-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + body)>.
func Verify(header string, body []byte, secret string) error {
	var t int64 = -1
	var sigs []string
	for _, p := range strings.Split(header, ",") {
		k, v, _ := strings.Cut(strings.TrimSpace(p), "=")
		switch k {
		case "t": t, _ = strconv.ParseInt(v, 10, 64)
		case "v1": sigs = append(sigs, strings.ToLower(v))
		}
	}
	if t < 0 || math.Abs(float64(time.Now().Unix()-t)) > 300 { return errors.New("bad or stale header") }
	m := hmac.New(sha256.New, []byte(secret))
	fmt.Fprintf(m, "%d.", t)
	m.Write(body)
	want := hex.EncodeToString(m.Sum(nil))
	for _, s := range sigs {
		if hmac.Equal([]byte(s), []byte(want)) { return nil }
	}
	return errors.New("signature mismatch")
}

type Event struct {
	ID       string          `json:"id"`
	Type     string          `json:"type"`
	Livemode bool            `json:"livemode"`
	Data     json.RawMessage `json:"data"`
}

// InvoiceOf returns the invoice for any event type.
func InvoiceOf(ev Event) (Invoice, error) {
	var inv Invoice
	if ev.Type == "invoice.late_payment" || strings.HasPrefix(ev.Type, "refund.") {
		var w struct{ Invoice Invoice `json:"invoice"` }
		err := json.Unmarshal(ev.Data, &w)
		return w.Invoice, err
	}
	return inv, json.Unmarshal(ev.Data, &inv)
}
```

## Handlers
```go
mux.HandleFunc("POST /checkout/{id}/crypto", func(w http.ResponseWriter, r *http.Request) {   // Go 1.22 patterns
	order, err := store.Order(r.Context(), r.PathValue("id"))
	if err != nil { http.NotFound(w, r); return }
	inv, err := twirrle.CreateInvoice(r.Context(), twirrle.CreateParams{Amount: order.Total, Currency: "USD", OrderID: order.ID,
		RedirectURL: site + "/orders/" + order.ID, CancelURL: site + "/cart"})
	if err != nil { http.Error(w, "payment unavailable", http.StatusBadGateway); return }
	store.SetInvoice(r.Context(), order.ID, inv.ID)
	http.Redirect(w, r, inv.CheckoutURL, http.StatusSeeOther)
})

var newStatus = map[string]string{"invoice.confirming": "confirming", "invoice.paid": "paid", "invoice.overpaid": "paid",
	"invoice.underpaid": "on_hold", "invoice.expired": "failed", "invoice.canceled": "failed"}

mux.HandleFunc("POST /twirrle/webhook", func(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil || twirrle.Verify(r.Header.Get("Twirrle-Signature"), body, os.Getenv("TWIRRLE_WEBHOOK_SECRET")) != nil {
		http.Error(w, "invalid signature", http.StatusBadRequest); return
	}
	var ev twirrle.Event
	if json.Unmarshal(body, &ev) != nil { http.Error(w, "bad json", http.StatusBadRequest); return }
	if ev.Livemode != strings.HasPrefix(os.Getenv("TWIRRLE_API_KEY"), "tp_live_") { w.Write([]byte("ignored")); return }
	inv, _ := twirrle.InvoiceOf(ev)
	// in ONE transaction: INSERT event id ON CONFLICT DO NOTHING (stop if 0 rows);
	// if s, ok := newStatus[ev.Type]; ok && !(s == "paid" && inv.VerificationPending):
	//   UPDATE orders SET status=$1 WHERE id=$2 AND twirrle_invoice_id=$3 AND status<>'paid'
	//   if s == "paid" && rowsAffected == 1 -> enqueue fulfilment after commit
	if err := store.ApplyTwirrleEvent(r.Context(), ev, inv); err != nil {
		http.Error(w, "retry", http.StatusInternalServerError); return   // transient: Twirrle retries
	}
	w.Write([]byte("ok"))
})
```
gin: `body, _ := c.GetRawData()`; echo: `io.ReadAll(c.Request().Body)`; fiber: `c.Body()` (copy it). Read before any binding.
