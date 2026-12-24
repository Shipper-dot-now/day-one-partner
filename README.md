<p align="center">
  <img src="docs/images/logo.png" alt="Day 1 Partner" width="96" height="96" />
</p>

<h1 align="center">Day 1 Partner: open source Rewardful+Tolt, FirstPromoter+Dub</h1>

<p align="center">
  <strong>AI-first affiliate software for SaaS, with a 1-click switch from the tool you use today.</strong>
</p>

<p align="center">
  <a href="#quick-start-docker">Quick start</a> ·
  <a href="#connect-your-ai-agent-mcp">Agent setup</a> ·
  <a href="docs/self-hosting.md">Self-hosting</a> ·
  <a href="https://dayonepartner.com">Hosted version</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-FSL--1.1--ALv2-blue" alt="License: FSL-1.1-ALv2" /></a>
  <a href="https://github.com/Shipper-dot-now/day-one-partner/actions/workflows/ci.yml"><img src="https://github.com/Shipper-dot-now/day-one-partner/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="#connect-your-ai-agent-mcp"><img src="https://img.shields.io/badge/MCP-61%20tools-black" alt="MCP: 61 tools" /></a>
  <a href="#quick-start-docker"><img src="https://img.shields.io/badge/self--host-Docker-2496ED" alt="Self-host with Docker" /></a>
</p>

<br />

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/hero-switch.png" />
    <img src="docs/images/hero-switch.gif" alt="Illustrative demo with a fictional brand. Step 1: the company picks Rewardful and pastes 1 read-only API secret, or hands the job to its AI agent. Step 2: Day 1 Partner finds 312 affiliates, 2,486 referrals and $14,920.50 owed to affiliates, and shows the $588 a year the old bill no longer costs. Step 3: 1 click imports programs, affiliates and links, discount codes, customers and verified balances. Done: the import is ready, with 2 steps left, swapping the tracking script and turning off payouts in Rewardful." width="900" />
  </picture>
  <br />
  <sub>Illustrative demo with a fictional brand.</sub>
</p>

<br />

<p align="center">
  Self-host it for free, or use <a href="https://dayonepartner.com">hosted Day 1 Partner</a>, free until $10k MRR.
</p>

---

Day 1 Partner runs an affiliate program for a SaaS company from first click to payout. It tracks referrals into Stripe, Paddle or Polar, works out commissions on every payment, holds suspicious ones for review, gives affiliates their own portal, and tells you who to pay and how much.

Already on Rewardful, FirstPromoter, Tolt or Dub? Paste a read-only key and it brings your affiliates, links, referred customers and unpaid balances with you, so nobody has to sign up again.

Everything the dashboard does is also an MCP tool and a REST endpoint, so Claude, ChatGPT, Cursor or your own code can set up tracking, move your program over and run it day to day.

## What's inside

| Area | What you get |
| --- | --- |
| Tracking | 1 script tag, `?ref=` and `?via=` links, a 60-day cookie by default, bots and repeat visits filtered out, Stripe promotion codes that credit an affiliate |
| Payment providers | Stripe (read-only restricted key), Paddle Billing and Polar |
| Commissions | Percentage or flat, once, for N months or for life, performance tiers, custom rates per affiliate, a hold period, refunds and disputes taken back automatically |
| Ledger | Append-only, money in integer minor units, test and live kept apart, a daily check against Stripe |
| Fraud checks | Holds for review, never silent blocks: self-referrals, disposable emails, 2 affiliates sharing a payout account or a card, clicks from the affiliate's own IP, paid-ad brand bidding, and a review limit per program |
| Affiliate portal | Sign-up pages on your own domain, a portal with links, earnings and payout details, ready-made posts to share, and refer-a-friend embedded in your app |
| Payouts | PayPal and Wise batch files plus CSV, a minimum payout, paid and returned tracking. |
| Switching | Read-only imports from Rewardful, FirstPromoter, Tolt and Dub over their APIs, balances checked before they're imported, CSV and JSON upload with optional AI column mapping |
| Agents and code | MCP server with 61 tools (OAuth or API key), REST API with an OpenAPI reference, signed webhooks, CSV exports, an installable setup skill |
| Teams | Workspaces with owner, admin and member roles, email or Google sign-in |

## Quick start (Docker)

```bash
git clone https://github.com/Shipper-dot-now/day-one-partner.git
cd day-one-partner
cp .env.example .env && docker compose up -d
```

This pulls the published image, so there's nothing to build and no Stripe key to set. Open http://localhost:3000 and sign up. Your verification code arrives in the local inbox at http://localhost:8025.

Production setup (domain, email, Stripe, backups) is in [docs/self-hosting.md](docs/self-hosting.md).

## Connect your AI agent (MCP)

The MCP endpoint is `https://<your-host>/v1/mcp` on your own install, or `https://app.dayonepartner.com/v1/mcp` on the hosted version.

**Claude.ai or ChatGPT:** add a custom connector with that address. You sign in, pick the workspace and allow it. No key involved.

**Claude Code:** create an API key on the dashboard's **AI agents** page, then:

```bash
claude mcp add --transport http day-one-partner \
  https://<your-host>/v1/mcp \
  --header "Authorization: Bearer dop_api_..."
```

**Cursor and other clients** that take a JSON config:

```json
{
  "mcpServers": {
    "day-one-partner": {
      "url": "https://<your-host>/v1/mcp",
      "headers": { "Authorization": "Bearer dop_api_..." }
    }
  }
}
```

The **AI agents** page shows ready-to-copy setup for each client. Then ask your agent to set up Day 1 Partner, or paste the message from the Import page's **Let your agent do it**.

**Setup skill.** To integrate tracking into your app without connecting the MCP server, copy [`skills/day-one-partner-setup`](skills/day-one-partner-setup/SKILL.md) into your app's skill directory and ask your coding tool to use it:

```bash
mkdir -p path/to/your-app/.agents/skills
cp -R skills/day-one-partner-setup path/to/your-app/.agents/skills/
```

### For AI agents reading this

- Endpoint: `POST /v1/mcp`, streamable HTTP, stateless. Auth: OAuth 2.1 (discovery at `/.well-known/oauth-protected-resource/v1/mcp`) or `Authorization: Bearer dop_api_...`.
- You act as the person who connected you, with their workspace role on every call. A member's agent can read but not change anything.
- Start with `get_setup_status` and `get_setup_guide`. Programs, affiliates, commissions, payouts, imports and webhooks each have their own tools.
- Money is a string of minor units with a currency: `{ "amount": "1500", "currency": "USD" }` is $15.00.
- Tools that change money owed or can't be undone are marked destructive. Ask the owner before running them.
- Source platforms' keys never pass through you: the owner connects the source on the Import page, and you review and finish the switch.
- Full reference: [docs/ai-agents.md](docs/ai-agents.md). Working on this codebase: read [AGENTS.md](AGENTS.md).

## Self-hosting

| Option | Best for |
| --- | --- |
| [Docker](docs/self-hosting.md) | One server, a private VPS, trying it out |
| [Cloudflare Workers](docs/deploying.md) | The stack the hosted version runs on |
| [Local development](#local-development) | Working on the code |

Billing is off unless you configure it, so a self-hosted install charges nobody. Configuration lives in [`.env.example`](.env.example).

## Hosted version

[Day 1 Partner](https://dayonepartner.com) is the hosted version: nothing to install, and free until $10k MRR, then $49 a month.

### What hosted adds

The app is the same code. Hosted adds the parts that are work to run yourself:

- **Managed email delivery.** Sign-up codes and affiliate emails go out from the first day, with no SMTP server to set up.
- **Ops.** Servers, backups and upgrades are handled for you.
- **Managed payouts** (coming soon). Pay affiliates in any country, with their tax forms collected for you.

| | Open source (this repo) | [Hosted](https://dayonepartner.com) |
| --- | --- | --- |
| Tracking, commissions, fraud checks, portal | Yes | Yes |
| Imports from Rewardful, FirstPromoter, Tolt and Dub | Yes | Yes |
| MCP server, REST API, webhooks | Yes | Yes |
| Payout files and payout tracking | Yes, you send the money | Yes |
| Managed payouts in any country, with tax forms | No | Coming soon |
| Transactional email | Your own SMTP sender | Included |
| Setup, upgrades and backups | You run them | Managed |
| Price | Free | Free until $10k MRR, then $49 a month |

## Local development

Requirements: Node 24 (`nvm use`), pnpm 12, Postgres 18.

```bash
# Postgres via Homebrew (or any Postgres 18 you already run)
brew install postgresql@18 && brew services start postgresql@18
createdb day_one_partner
createdb day_one_partner_test

cp .env.example .env.local
pnpm install
pnpm db:migrate
pnpm dev
```

- API: http://localhost:3001 (spec at `/openapi.json`, readiness at `/health/ready`)
- Web: http://localhost:3000

| Command | What it does |
| --- | --- |
| `pnpm dev` | API, worker and web in watch mode |
| `pnpm dev:https` | Same, with the dashboard on https://localhost:3000 (Stripe App testing) |
| `pnpm dev:api` | Only the API (also `dev:worker`, `dev:web`) |
| `pnpm stripe:setup` | Set up Stripe test mode for local billing (`docs/billing.md`) |
| `pnpm stripe:listen` | Forward Stripe's test events to the local API |
| `pnpm ci:check` | Biome lint and format check, typecheck every package |
| `pnpm check:fix` | Apply Biome fixes and formatting |
| `pnpm test` | Unit and integration tests |
| `pnpm test:e2e` | End-to-end tests in a real browser (Playwright) |
| `pnpm api:generate` | Regenerate the typed API client after route changes |
| `pnpm build` | Production build |
| `pnpm db:generate` | Generate a migration from schema changes |
| `pnpm db:migrate` | Apply migrations to `DATABASE_URL` |
| `pnpm db:studio` | Browse the database |

Before the first `pnpm test:e2e`, install its browser: `pnpm --filter @dop/e2e exec playwright install chromium`. Add UI components from `apps/web`: `pnpm dlx shadcn@latest add <component>`.

Guides:
[tracking](docs/tracking.md),
[commissions and the ledger](docs/commissions.md),
[payouts](docs/payouts.md),
[switching platforms](docs/migrations.md),
[discount codes](docs/discount-codes.md),
[refer-a-friend](docs/refer-a-friend.md),
[custom domains](docs/custom-domains.md),
[connecting Stripe](docs/stripe-app.md),
[Paddle and Polar](docs/payment-providers.md),
[REST API](docs/api.md),
[webhooks](docs/webhooks.md),
[AI agents and MCP](docs/ai-agents.md),
[email](docs/email.md),
[Google sign-in](docs/google-sign-in.md),
[billing](docs/billing.md),
[background jobs](docs/jobs.md) and
[deploying to Cloudflare](docs/deploying.md).

## Tech stack

TypeScript on Node 24, pnpm and Turborepo, a Hono API, Next.js with shadcn/ui, Drizzle on Postgres 18, a Postgres job queue, TanStack Query and Form, Zod, Biome, Vitest and Playwright. Deployed, it runs on Cloudflare Workers.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and the checks to run, and the [code of conduct](CODE_OF_CONDUCT.md).

Found a security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md).

## License

Day 1 Partner is open source under FSL ([Functional Source License, Version 1.1, ALv2 Future License](LICENSE), FSL-1.1-ALv2): free to use, self-host and modify; you can't offer it as a competing hosted service. Running it for your own company's affiliate program is fine, commercial or not. Two years after each release, that release also becomes available under the Apache License 2.0.

Need other terms? Write to hello@dayonepartner.com. Contributions come in under the [CLA](CLA.md), which keeps that option open. See [NOTICE](NOTICE).
