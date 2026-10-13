# Agent guidance

Day One Partner is an affiliate platform for Stripe-first SaaS. The backend
handles other people's money, so correctness beats speed everywhere.

## Layout

- `apps/api` — Hono HTTP API: public REST API, provider webhooks, click tracking.
- `apps/worker` — pg-boss background jobs: event processing, commissions, reconciliation.
- `apps/web` — Next.js + shadcn/ui frontend. Display only.
- `packages/core` — pure domain logic (money, commissions, ledger rules).
- `packages/db` — Drizzle schema, client and migrations.
- `packages/logger` — shared pino logger with secret redaction.
- `tooling/preview` — per-PR preview environments (Railway + Neon); see `docs/previews.md`.

## Rules

- `packages/core` does no I/O and imports no framework, database or provider SDK
  (enforced by Biome). Apps load data and pass plain values in.
- `apps/web` never touches the database (enforced by Biome); it calls the API.
- Money is an integer count of minor units held as a `bigint`, with a currency
  code. Never use floats for money.
- Ledger entries are append-only. Corrections are new reversing entries.
- Every provider event is stored raw and processed idempotently, keyed by the
  provider's event ID.
- Every tenant-owned table carries `workspace_id`.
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
- `pnpm test` / `pnpm build`
- `pnpm db:generate` / `pnpm db:migrate` / `pnpm db:studio`
- `pnpm db:migrate:deploy` — runtime migrator used by CI, previews and Railway pre-deploy.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
