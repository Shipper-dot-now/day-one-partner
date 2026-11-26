# Agent guidance

Day One Partner is an affiliate platform for Stripe-first SaaS. The backend
handles other people's money, so correctness beats speed everywhere.

## Layout

- `apps/api` — Hono HTTP API: public REST API, provider webhooks, click tracking,
  and the MCP server for AI agents (`docs/ai-agents.md`).
- `apps/worker` — background jobs: event processing, commissions, reconciliation.
- `apps/web` — Next.js + shadcn/ui frontend. Display only.
- `packages/core` — pure domain logic (money, commissions, ledger rules).
- `packages/db` — Drizzle schema, client and migrations.
- `packages/logger` — shared pino logger with secret redaction.
- `packages/stripe` — Stripe App OAuth, encrypted token storage, API client.
- `packages/providers` — Paddle and Polar: API clients, webhook signatures,
  payload readers and connections; see `docs/payment-providers.md`.
- `packages/payouts` — paying promoters: payout batches, marking them paid,
  cancelled or returned, payout accounts and automatic sending; see
  `docs/payouts.md`.
- `packages/queue` — our Postgres job queue (`queue_jobs`): job definitions,
  transactional enqueueing, the runner and schedules; see `docs/jobs.md`.
- Companies' own domains for their sign-up pages: `apps/api/src/custom-domains`
  and `apps/web/site-hosts.ts`; see `docs/custom-domains.md`.
- `packages/api-client` — typed API client generated from the API's OpenAPI document.
- `tooling/deploy` — the Alchemy stack and deploy command for production,
  staging and PR previews on Cloudflare; see `docs/deploying.md`.
- `tooling/api-codegen` — runs openapi-typescript (it needs TypeScript 5's compiler API).
- `tooling/e2e` — Playwright suite against the real API, web app and Postgres.

## Rules

- `packages/core` does no I/O and imports no framework, database or provider SDK
  (enforced by Biome). Apps load data and pass plain values in.
- `apps/web` never touches the database (enforced by Biome); it calls the API.
- Money is an integer count of minor units held as a `bigint`, with a currency
  code. Never use floats for money.
- Ledger entries are append-only (a database trigger refuses UPDATE and
  DELETE). Corrections are new entries with their own idempotency key.
  Commission, ledger and payout writes take `lockWorkspaceMoney` (from
  `@dop/db`) and must work in any event order; see `docs/commissions.md`.
  Each entry carries `livemode`: test and live money are separate balances.
- Every provider event is stored raw and processed idempotently, keyed by the
  provider's event ID. Enqueue jobs inside the transaction that writes their
  data (`transactionDb(tx)`), never after it.
- Workspaces are Better Auth organizations; guard workspace routes with
  `requireWorkspace(db, roles)`. Regenerate auth tables with
  `pnpm --filter @dop/api auth:generate` after changing the auth config.
- Every tenant-owned table carries `workspace_id`.
- Deployed, everything runs on Cloudflare Workers (each app's
  `src/cloudflare.ts`, or `apps/web/cloudflare.js`); locally, the API and
  worker run on Node (`src/index.ts`). Backend code must work on both: no
  advisory locks or other session-level Postgres features (connections go
  through a transaction pooler), no reading the app's own files at runtime,
  nothing shared through process memory (rate limits use `rate_limits`), and
  no promise shared between requests.
- The dashboard calls the API only through `@dop/api-client` (wrap calls in
  `dataOrThrow` inside TanStack Query hooks). After changing a route, run
  `pnpm api:generate` and commit the result; CI fails if it drifts. Name
  shared response schemas with `.openapi("Name")`.
- Dashboard forms use `useAppForm` (`apps/web/components/form`) with a Zod
  schema under `validators.onDynamic`; server calls go through a mutation via
  `submitWith`.
- Validate untrusted input with Zod at the boundary. Each app parses its env in
  `src/env.ts` at boot.
- Relative imports in backend code keep their `.ts` extension: Node runs the
  TypeScript source directly with type stripping, so only erasable syntax is
  allowed (no enums, namespaces or parameter properties).
- Schema changes need a generated migration (`pnpm db:generate`); CI fails otherwise.
- Log through `@dop/logger` (pino): structured fields, never string-built messages.
  Credentials are redacted by key name; never log raw request bodies or headers.
- Before using a library API, check the installed version's types or docs.

## Code limits (Biome fails CI on these)

- Files ≤ 300 lines, functions ≤ 80 lines, cognitive complexity ≤ 15,
  ≤ 4 parameters (pass an object instead). Split by responsibility rather
  than raising a limit.
- Named exports only, except where a framework needs a default export.
- No `console` (use the logger), no nested ternaries, no `any`, no `!`
  assertions, no import cycles, no unawaited promises.
- Drizzle `update`/`delete` must have a `where`.
- `apps/web/components/ui/**` is shadcn-generated and exempt from size limits.

## Commands

- `pnpm dev` — api (3001), worker and web (3000) in watch mode; `pnpm dev:api`, `dev:worker`, `dev:web` run one.
- `pnpm ci:check` — Biome lint and format check, then typecheck every package.
- `pnpm test` — unit and integration tests; DB tests need local Postgres
  (`TEST_DATABASE_URL`, each package gets its own database). The api and
  worker also run `*.cloudflare.test.ts` in workerd.
- `pnpm test:e2e` — Playwright end-to-end tests; starts the API (3201) and web (3200) against its own database.
- `pnpm api:generate` — regenerate `packages/api-client` from the API's routes.
- `pnpm build`
- `pnpm db:generate` / `pnpm db:migrate` / `pnpm db:studio`
- `pnpm db:migrate:deploy` — runtime migrator.
- `pnpm build:cloudflare` — the Workers' bundles (Wrangler, and OpenNext for the dashboard).
- `pnpm deploy:production` / `deploy:staging` / `deploy:preview <stage>` /
  `destroy:preview <stage>` — migrate, build and apply the Alchemy stack (CI runs these).

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
