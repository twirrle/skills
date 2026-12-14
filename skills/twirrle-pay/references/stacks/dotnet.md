# .NET (ASP.NET Core minimal API; MVC notes at the end)

Config: `TWIRRLE_API_KEY`, `TWIRRLE_WEBHOOK_SECRET`, `SITE_URL` via environment / user-secrets (`dotnet user-secrets set TWIRRLE_API_KEY tp_test_...`). Never in `appsettings.json` committed to git.

```csharp
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddHttpClient("twirrle", c => {
    c.BaseAddress = new Uri("https://api.twirrle.com");
    c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", builder.Configuration["TWIRRLE_API_KEY"]);
    c.Timeout = TimeSpan.FromSeconds(30);
});
var app = builder.Build();
var cfg = app.Configuration;

app.MapPost("/checkout/{orderId}/crypto", async (string orderId, IHttpClientFactory f, AppDb db) => {
    var order = await db.Orders.FindAsync(orderId);
    if (order is null) return Results.NotFound();
    var req = new HttpRequestMessage(HttpMethod.Post, "/v1/invoices") {
        Content = JsonContent.Create(new {
            amount = order.Total.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture),
            currency = "USD", order_id = order.Id,
            redirect_url = $"{cfg["SITE_URL"]}/orders/{order.Id}", cancel_url = $"{cfg["SITE_URL"]}/cart" })
    };
    req.Headers.Add("Idempotency-Key", $"order-{order.Id}");
    var res = await f.CreateClient("twirrle").SendAsync(req);
    var inv = await res.Content.ReadFromJsonAsync<JsonObject>();
    if (!res.IsSuccessStatusCode) return Results.Problem($"Twirrle: {inv?["error"]?["code"]}");
    order.TwirrleInvoiceId = (string)inv!["id"]!;
    await db.SaveChangesAsync();
    return Results.Redirect((string)inv["checkout_url"]!);            // popup: Results.Ok(new { invoiceId = order.TwirrleInvoiceId })
});

app.MapPost("/twirrle/webhook", async (HttpRequest http, AppDb db) => {
    using var reader = new StreamReader(http.Body, Encoding.UTF8);
    var raw = await reader.ReadToEndAsync();                           // raw body; no model binding on this endpoint
    if (!TwirrleSig.Verify(raw, http.Headers["Twirrle-Signature"].ToString(), cfg["TWIRRLE_WEBHOOK_SECRET"]!))
        return Results.BadRequest("invalid signature");

    var ev = JsonNode.Parse(raw)!;
    var type = (string)ev["type"]!;
    if ((bool)ev["livemode"]! != cfg["TWIRRLE_API_KEY"]!.StartsWith("tp_live_")) return Results.Ok("ignored");
    var inv = type == "invoice.late_payment" || type.StartsWith("refund.") ? ev["data"]!["invoice"]! : ev["data"]!;

    await using var tx = await db.Database.BeginTransactionAsync();
    try { db.TwirrleEvents.Add(new TwirrleEvent { Id = (string)ev["id"]! }); await db.SaveChangesAsync(); }
    catch (Microsoft.EntityFrameworkCore.DbUpdateException) { return Results.Ok("dup"); }  // PK on event id
    string? status = type switch {
        "invoice.confirming" => "confirming", "invoice.paid" or "invoice.overpaid" => "paid",
        "invoice.underpaid" => "on_hold", "invoice.expired" or "invoice.canceled" => "failed", _ => null };
    if (status is not null && !(status == "paid" && (bool?)inv["verification_pending"] == true)) {
        var orderId = (string?)inv["order_id"]; var invId = (string)inv["id"]!;
        var n = await db.Orders.Where(o => o.Id == orderId && o.TwirrleInvoiceId == invId && o.Status != "paid")
                               .ExecuteUpdateAsync(s => s.SetProperty(o => o.Status, status));
        // if (status == "paid" && n == 1) enqueue fulfilment after commit
    }
    await tx.CommitAsync();
    return Results.Ok("ok");
});
app.Run();

static class TwirrleSig {
    public static bool Verify(string raw, string header, string secret, int toleranceSec = 300) {
        string? t = null; var sigs = new List<string>();
        foreach (var part in header.Split(',')) {
            var kv = part.Trim().Split('=', 2);
            if (kv.Length != 2) continue;
            if (kv[0] == "t") t = kv[1]; else if (kv[0] == "v1") sigs.Add(kv[1].ToLowerInvariant());
        }
        if (!long.TryParse(t, out var ts) || sigs.Count == 0 || Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeSeconds() - ts) > toleranceSec) return false;
        using var h = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
        var want = Encoding.ASCII.GetBytes(Convert.ToHexString(h.ComputeHash(Encoding.UTF8.GetBytes($"{t}.{raw}"))).ToLowerInvariant());
        return sigs.Any(s => CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(s), want));
    }
}
```
`ExecuteUpdateAsync` needs EF Core 7+. MVC controller: `[HttpPost, IgnoreAntiforgeryToken]` and read `Request.Body` the same way (no `[FromBody]` parameter). If something earlier reads the body, call `Request.EnableBuffering()` and rewind.
