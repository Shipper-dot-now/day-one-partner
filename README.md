# Day One Partner

Affiliate programs for Stripe-first SaaS — free until you're making money.

## Stack

TypeScript 7 on Node 24 · pnpm + Turborepo · Hono API · Postgres job queue ·
Drizzle + Postgres 18 (Neon) · Next.js + shadcn/ui · TanStack Query and Form ·
Zod · Biome · Vitest · Playwright · Cloudflare Workers, deployed with Alchemy
(`docs/deploying.md`)

## Getting started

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

In shared environments, secrets come from Phase rather than `.env.local`:
`phase run pnpm dev`.

## Scripts

| Command            | What it does                                        |
| ------------------ | --------------------------------------------------- |
| `pnpm dev`         | API, worker and web in watch mode                   |
| `pnpm dev:https`   | Same, with the dashboard on https://localhost:3000 (Stripe App testing) |
| `pnpm dev:api`     | Only the API (also `dev:worker`, `dev:web`)         |
| `pnpm stripe:setup`| Set up Stripe test mode for local billing (`docs/billing.md`) |
| `pnpm stripe:listen`| Forward Stripe's test events to the local API      |
| `pnpm ci:check`    | Biome lint + format check, typecheck every package  |
| `pnpm check:fix`   | Apply Biome fixes and formatting                    |
| `pnpm test`        | Unit and integration tests                          |
| `pnpm test:e2e`    | End-to-end tests in a real browser (Playwright)     |
| `pnpm api:generate`| Regenerate the typed API client after route changes |
| `pnpm build`       | Production build                                    |
| `pnpm db:generate` | Generate a migration from schema changes            |
| `pnpm db:migrate`  | Apply migrations to `DATABASE_URL`                  |
| `pnpm db:studio`   | Browse the database                                 |

Before the first `pnpm test:e2e`, install its browser:
`pnpm --filter @dop/e2e exec playwright install chromium`.

Add UI components from `apps/web`: `pnpm dlx shadcn@latest add <component>`.

See [AGENTS.md](AGENTS.md) for architecture rules,
[docs/stripe-app.md](docs/stripe-app.md) for connecting Stripe,
[docs/google-sign-in.md](docs/google-sign-in.md) for Google sign-in,
[docs/email.md](docs/email.md) for Encharge and local email previews,
[docs/tracking.md](docs/tracking.md) for the companies' tracking setup,
[docs/refer-a-friend.md](docs/refer-a-friend.md) for embedding refer-a-friend in a company's app,
[docs/commissions.md](docs/commissions.md) for commissions, the ledger and the daily Stripe check,
[docs/payouts.md](docs/payouts.md) for paying promoters and the PayPal and Wise files,
[docs/billing.md](docs/billing.md) for how workspaces are billed,
[the setup skill](skills/day-one-partner-setup/SKILL.md) for AI-assisted application integration,
[docs/ai-agents.md](docs/ai-agents.md) for API keys and the MCP server agents connect to,
[docs/api.md](docs/api.md) for the public REST API, its reference at `/docs/api` and CSV exports,
[docs/webhooks.md](docs/webhooks.md) for the signed events companies' endpoints receive, and
[docs/deploying.md](docs/deploying.md) for deploying to Cloudflare: production, staging and per-PR previews.

## Install the integration skill

Copy `skills/day-one-partner-setup` into the client application's skill directory.
For tools that discover `.agents/skills`, run from this repository:

```bash
mkdir -p path/to/client-app/.agents/skills
cp -R skills/day-one-partner-setup path/to/client-app/.agents/skills/
```

Replace `path/to/client-app` with the application repository. For a tool with a
different skill directory, copy the same folder there. Ask the coding tool to
use `day-one-partner-setup` to integrate Day One Partner. The skill is
self-contained; the client application does not need this platform repository
or the MCP server to follow it.
