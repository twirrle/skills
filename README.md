# Twirrle agent skills

Agent skills that let a coding AI integrate [Twirrle Pay](https://twirrle.com) crypto payments (BTC, ETH, BNB, USDT, USDC) into your product. Install the skill, then tell your AI:

> **"Add Twirrle Pay crypto payments to my site."**

The skill detects your stack, creates invoices on the server, adds the redirect or popup checkout, writes a webhook endpoint with signature verification and idempotency, maps every payment status to your orders, and tests it all before it says it is done.

| Skill | What it does |
|---|---|
| [`twirrle-pay`](skills/twirrle-pay/SKILL.md) | End-to-end Twirrle Pay integration for any stack |

**Stacks covered:** Next.js (App Router and Pages Router), Express, Fastify, Hono, NestJS, Cloudflare Workers, plain PHP, Laravel, WordPress and WooCommerce, Django, Flask, FastAPI, Ruby on Rails, Go, .NET, Shopify and other no-code builders, static sites, and mobile apps with a backend. Anything else works through the plain HTTP reference.

## Install

### Any agent (recommended)

```bash
npx skills add twirrle/skills
```

The [`skills`](https://github.com/vercel-labs/skills) CLI asks which agents to install for (Claude Code, Cursor, Codex, and others) and copies the skill to the right place. Add `-g` to install for every project on your machine.

### Claude Code

```bash
npx skills add twirrle/skills -a claude-code
```

Or by hand:

```bash
git clone --depth 1 https://github.com/twirrle/skills /tmp/twirrle-skills
mkdir -p ~/.claude/skills && cp -r /tmp/twirrle-skills/skills/twirrle-pay ~/.claude/skills/
```

Use `.claude/skills/` inside a project instead of `~/.claude/skills/` to install it for that project only. Claude loads it by itself when you ask for crypto payments.

### Claude.ai and the Claude desktop app

1. Download [twirrle-pay.zip](https://docs.twirrle.com/skill/twirrle-pay.zip) (or zip the `skills/twirrle-pay` folder yourself).
2. Open **Settings > Capabilities > Skills**, choose **Upload skill** and pick the zip.
3. In a new chat, ask: "Add Twirrle Pay to my site."

### Cursor

```bash
npx skills add twirrle/skills -a cursor
```

Or download the single-file rule: `curl -sL https://docs.twirrle.com/skill/twirrle-pay.mdc -o .cursor/rules/twirrle-pay.mdc`

### Codex, ChatGPT and other agents

```bash
npx skills add twirrle/skills -a codex
```

Or append the single-file version to your agent instructions: `curl -sL https://docs.twirrle.com/skill/twirrle-pay.md >> AGENTS.md`

For a chat window without file access, paste [`prompts/chatgpt.md`](prompts/chatgpt.md) and add one line about your stack.

### Manual zip

```bash
curl -sLO https://github.com/twirrle/skills/archive/refs/heads/main.zip
unzip main.zip && cp -r skills-main/skills/twirrle-pay <your agent's skills folder>/
```

## What is inside

```
skills/twirrle-pay/
  SKILL.md                    rules, stack detection, step-by-step procedure
  references/
    http-api.md               every endpoint and field
    webhooks.md               signature check, event -> order status table
    embed.md                  popup checkout (Twirrle.open)
    payment-links.md          no-code payment links
    testing.md                test mode, simulating payments
    going-live.md             test -> live switch
    checklist.md              what the AI verifies before it reports done
    stacks/                   nextjs, node, php, laravel, wordpress, python, rails, go, dotnet, no-code, static, mobile
  scripts/sign-webhook.mjs    signs test webhooks to prove your handler accepts valid and rejects tampered requests
```

## Two things only you can do

1. In the [Twirrle dashboard](https://app.twirrle.com), add your payout wallet and create a test API key.
2. Set your webhook URL and copy the webhook secret into your server environment.

Your API key and webhook secret stay on your server. The skill never puts them in browser or app code.

## Links

- Docs: https://docs.twirrle.com
- API reference (OpenAPI): https://docs.twirrle.com/openapi.yaml

## License

[MIT](LICENSE)
