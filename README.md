# Day One Partner

Affiliate programs for Stripe-first SaaS — free until you're making money.

## Stack

TypeScript 7 on Node 24 · pnpm + Turborepo · Hono API · pg-boss worker ·
Drizzle + Postgres 18 · Next.js + shadcn/ui · Zod · Biome · Vitest

## Getting started

Requirements: Node 24 (`nvm use`), pnpm 12, Postgres 18.

```bash
# Postgres via Homebrew (or any Postgres 18 you already run)
brew install postgresql@18 && brew services start postgresql@18
createdb day_one_partner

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
| `pnpm dev:api`     | Only the API (also `dev:worker`, `dev:web`)         |
| `pnpm ci:check`    | Biome lint + format check, typecheck every package  |
| `pnpm check:fix`   | Apply Biome fixes and formatting                    |
| `pnpm test`        | Unit tests                                          |
| `pnpm build`       | Production build                                    |
| `pnpm db:generate` | Generate a migration from schema changes            |
| `pnpm db:migrate`  | Apply migrations to `DATABASE_URL`                  |
| `pnpm db:studio`   | Browse the database                                 |

Add UI components from `apps/web`: `pnpm dlx shadcn@latest add <component>`.

See [AGENTS.md](AGENTS.md) for architecture rules and
[docs/previews.md](docs/previews.md) for per-PR preview environments.
