# Ruby on Rails (Sinatra notes at the end)

Credentials/env: `TWIRRLE_API_KEY`, `TWIRRLE_WEBHOOK_SECRET` (`ENV` or `Rails.application.credentials.twirrle`).

## `app/services/twirrle.rb`
```ruby
require "net/http"
require "openssl"
require "json"

module Twirrle
  API = URI("https://api.twirrle.com")
  Error = Class.new(StandardError)

  def self.create_invoice(params)
    uri = URI.join(API, "/v1/invoices")
    req = Net::HTTP::Post.new(uri, "Authorization" => "Bearer #{ENV.fetch('TWIRRLE_API_KEY')}",
      "Content-Type" => "application/json", "Idempotency-Key" => "order-#{params[:order_id]}")
    req.body = params.to_json
    res = Net::HTTP.start(uri.host, uri.port, use_ssl: true, read_timeout: 30) { |h| h.request(req) }
    json = JSON.parse(res.body)
    raise Error, "#{res.code} #{json.dig('error', 'code')}: #{json.dig('error', 'message')}" unless res.is_a?(Net::HTTPSuccess)
    json
  end

  def self.verify!(raw, header, secret, tolerance: 300)
    parts = header.to_s.split(",").map { |p| p.strip.split("=", 2) }
    t = parts.find { |k, _| k == "t" }&.last
    sigs = parts.select { |k, _| k == "v1" }.map { |_, v| v.to_s.downcase }
    raise Error, "bad header" unless t&.match?(/\A\d+\z/) && sigs.any? && (Time.now.to_i - t.to_i).abs <= tolerance
    want = OpenSSL::HMAC.hexdigest("SHA256", secret, "#{t}.#{raw}")
    raise Error, "mismatch" unless sigs.any? { |s| ActiveSupport::SecurityUtils.secure_compare(want, s) }
    JSON.parse(raw)
  end
end
```

## Controllers
```ruby
# config/routes.rb
post "/orders/:id/crypto", to: "crypto_checkouts#create", as: :crypto_checkout
post "/twirrle/webhook",   to: "twirrle_webhooks#create"

class CryptoCheckoutsController < ApplicationController
  def create
    order = current_user.orders.find(params[:id])
    inv = Twirrle.create_invoice(amount: format("%.2f", order.total), currency: "USD", order_id: order.id.to_s,
      redirect_url: order_url(order), cancel_url: cart_url)
    order.update!(twirrle_invoice_id: inv["id"])
    redirect_to inv["checkout_url"], allow_other_host: true, status: :see_other   # popup: render json: { invoiceId: inv["id"] }
  end
end

class TwirrleWebhooksController < ActionController::API   # no CSRF / session; or ApplicationController + skip_forgery_protection
  STATUS = { "invoice.confirming" => "confirming", "invoice.paid" => "paid", "invoice.overpaid" => "paid",
             "invoice.underpaid" => "on_hold", "invoice.expired" => "failed", "invoice.canceled" => "failed" }.freeze

  def create
    ev = Twirrle.verify!(request.raw_post, request.headers["Twirrle-Signature"], ENV.fetch("TWIRRLE_WEBHOOK_SECRET"))
    return head(:ok) if ev["livemode"] != ENV.fetch("TWIRRLE_API_KEY").start_with?("tp_live_")
    ActiveRecord::Base.transaction do
      TwirrleEvent.create!(id: ev["id"], event_type: ev["type"])              # PK on id
      inv = ev["type"] == "invoice.late_payment" || ev["type"].start_with?("refund.") ? ev["data"]["invoice"] : ev["data"]
      status = STATUS[ev["type"]]
      if status && !(status == "paid" && inv["verification_pending"])
        n = Order.where(id: inv["order_id"], twirrle_invoice_id: inv["id"]).where.not(status: "paid").update_all(status: status)
        FulfilOrderJob.perform_later(inv["order_id"]) if n == 1 && status == "paid"   # use after_commit-safe queue (e.g. Sidekiq + after_commit)
      else
        Rails.logger.info("twirrle #{ev['type']} #{inv&.dig('id')}")
      end
    end
    head :ok
  rescue ActiveRecord::RecordNotUnique
    head :ok
  rescue Twirrle::Error
    head :bad_request
  end
end
```
`request.raw_post` is the raw body. Sinatra: `request.body.rewind; raw = request.body.read`, header `request.env["HTTP_TWIRRLE_SIGNATURE"]`, and use `Rack::Utils.secure_compare`.
