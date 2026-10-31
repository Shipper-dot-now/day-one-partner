# Deploying

Day One Partner runs on Cloudflare Workers, with Postgres on Neon. One
Alchemy stack ([tooling/deploy/alchemy.run.ts](../tooling/deploy/alchemy.run.ts))
defines every environment; they differ only in stage name, env file and
database.

| When | Stage | Database | Address |
| --- | --- | --- | --- |
| CI passes on `main` | `production` | Neon production | The app's own domain |
| CI passes on the `staging` branch | `staging` | Neon `staging` branch | Its `APP_DOMAIN` (staging.example.com) or `dop-web-staging.<subdomain>`; public, Stripe test mode |
| A PR is opened or pushed | `pr-<n>` | Neon branch `preview/pr-<n>`, a copy of staging | `dop-web-pr-<n>.<subdomain>`, behind Access |
| The PR closes | `pr-<n>` destroyed | Branch deleted | — |

The `staging` branch is a sandbox: push anything to it to update staging. It
doesn't feed `main`.

Staging is public so the whole product can be tested end to end from
outside: Stripe's webhooks, the tracking script on a test site, affiliates
signing up, the refer-a-friend embed and AI agents connecting all need to
reach it, and an Access login would stop them. It's safe to leave open
because its Stripe key is a test-mode one (a real company's live key can't
connect to it) and its database started empty. Its pages ask search
engines not to index them.

## What a stage is

Each stage has its own:

- **Three Workers.** `dop-web` serves the dashboard, and hands `/api/auth/*`,
  `/v1/*` and `/health` to `dop-api` over a service binding, so the whole
  app is one address and auth cookies stay first-party. `dop-worker` runs
  background jobs. Only `dop-web` is public. Names carry the stage
  (`dop-web-staging`), except production's.
- **Hyperdrive config**, pooling connections to the stage's Neon database,
  caching off.
- **Queue** `dop-jobs` and its dead-letter queue. Jobs live in Postgres
  (`docs/jobs.md`); a message only wakes the worker when one is due.
- **KV namespace** `dop-state`, for the little state kept off the database
  so Neon can sleep.

Production and staging run cron schedules. Previews run jobs as they're
queued, but nothing on a clock: schedules fetch from Stripe and send emails.

`/t.js` is a static file in the dashboard's assets, served from Cloudflare's
cache without running a Worker.

## Deploying

`pnpm deploy:production`, `pnpm deploy:staging` and `pnpm deploy:preview
<stage>` each:

1. **Migrate** the stage's database. Migrations run before the new code, so
   keep them additive: drop a column only in a release after the code
   stopped using it.
2. **Build** the bundles (`pnpm build:cloudflare`): Wrangler bundles the API
   and worker from their `wrangler.jsonc`, OpenNext builds the dashboard.
3. **Apply the stack**, uploading those bundles and creating or updating the
   stage's resources and settings.

`pnpm destroy:preview <stage>` removes a preview. Production is never
destroyed from here, and its resources are kept even if its state is lost.

CI does all of this (`.github/workflows/deploy.yml`, `preview.yml`), and
checks afterwards that production and staging answer `/health/ready` and
that previews answer only with the Access login.

## Settings

Each stage reads one env file in `tooling/deploy`: `.env.production`,
`.env.staging`, or `.env.preview` for every preview. Copy the matching
`.example` file; it lists every setting. Secrets become Cloudflare secrets;
nothing credential-shaped is committed. In CI, each file's contents are a
GitHub secret (below).

`DATABASE_URL_DIRECT` is Neon's **direct** connection string, not the
`-pooler` one: Hyperdrive does the pooling, and migrations need a direct
connection. Previews get their branch's from CI.

## One-time setup

### Cloudflare

1. A Cloudflare account on Workers Paid: password hashing needs more CPU
   per request than the free plan allows.
2. Add the app's domain to the account.
3. From `tooling/deploy`: `pnpm exec alchemy profile edit` to sign in to
   the account, then `pnpm exec alchemy provider cloudflare bootstrap` once:
   it creates the state store every machine and CI share.
4. `pnpm deploy:access` once, with `.env.preview` filled in: the Access
   login for every preview, kept in its own stack so destroying
   a preview can never remove it. Re-run it to change who's allowed in.
5. A scoped API token for CI: `pnpm deploy:ci-token` creates one and saves
   it and the account id to GitHub (`CLOUDFLARE_API_TOKEN`,
   `CLOUDFLARE_ACCOUNT_ID`). It asks for the Cloudflare email and Global
   API Key, which only Cloudflare's token API accepts, and doesn't keep
   them. The token can edit Workers Scripts, Queues, KV and Hyperdrive,
   read Secrets Store and Account Settings (Alchemy's state store), and
   edit Workers Routes and DNS and read the zone of the app's domain.

### Neon

A project with a `staging` branch (previews fork it), and an API key.
Production can be the same project's main branch or its own project. Leave
scale-to-zero on: the app only keeps Neon awake while it has work to do.

`phase run "pnpm deploy:preview-setup"` sets previews up: it writes
`.env.preview` from the local test-mode settings (Stripe in test mode,
email), creates `staging` if it's missing, schema-only so previews never
copy production's data, and saves `NEON_PROJECT_ID`, `NEON_API_KEY` and
`ENV_PREVIEW` to GitHub. It asks for the Neon project and key, the
workers.dev subdomain and who may open previews. Then run
`pnpm deploy:access` once.

### Staging

1. Copy `.env.staging.example` to `.env.staging`. `DATABASE_URL_DIRECT` is
   the Neon `staging` branch's direct connection string; the rest can match
   `.env.preview` (previews copy staging's database, so they need the same
   `TOKEN_ENCRYPTION_KEY` to read its encrypted keys).
   Set `APP_DOMAIN` (e.g. `staging.example.com`) to serve staging
   on its own domain; the stack adds the DNS record. Its cookies are
   host-only, so a staging session never reaches production.
2. `pnpm stripe:setup:staging`: the test-mode price, portal and both
   webhooks pointing at staging, written back to `.env.staging`. Run it
   again after changing `APP_DOMAIN`, and add the domain to Google
   sign-in's OAuth client (`docs/google-sign-in.md`).
3. Save `.env.staging`'s contents as `DEPLOY_ENV` in a GitHub environment
   named `staging`, then push the `staging` branch.

### GitHub

| Where | Name | Value |
| --- | --- | --- |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| Variable | `NEON_PROJECT_ID` | The Neon project previews branch from |
| Secret | `CLOUDFLARE_API_TOKEN` | The CI token above |
| Secret | `ALCHEMY_STATE_STORE` | This machine's login to Alchemy's state store (saved by `pnpm deploy:ci-token` after a local deploy); a scoped token can't fetch it |
| Secret | `NEON_API_KEY` | Neon API key |
| Secret | `ENV_PREVIEW` | `.env.preview`'s contents |
| Environment `production` | `DEPLOY_ENV` | `.env.production`'s contents |
| Environment `staging` | `DEPLOY_ENV` | `.env.staging`'s contents |

The workflows stay inert until `CLOUDFLARE_ACCOUNT_ID` exists; previews
also wait for `NEON_PROJECT_ID`, so production can deploy before they're
set up. Adding
required reviewers to the `production` environment turns every production
deploy into an approve-button one, with no workflow change.

### Outside Cloudflare

Once production is up on its domain:

- Stripe: the Connect webhook at `https://<domain>/v1/webhooks/stripe`
  and, with billing on, ours at `https://<domain>/v1/webhooks/billing`
  (`docs/stripe-app.md`, `docs/billing.md`).
- Google sign-in: the domain's callback (`docs/google-sign-in.md`).
- Something watching `https://<domain>/health/ready`.

## Safety

- Fork PRs never deploy: their code must not run with deploy secrets.
- A preview's teardown runs the default branch's code, not the PR's.
- Every preview's dashboard sits behind the Access login. Production's
  serves only its own domain, which the login's wildcard can't match.
- `preview-reaper.yml` removes previews whose PR closed but whose teardown
  didn't finish, so they can't pile up against Neon's branch limit.

## Running locally

Local development doesn't use any of this: `pnpm dev` runs the API and
worker on Node and the dashboard with `next dev` (`README.md`). The api and
worker also test their Cloudflare entry points in workerd, Cloudflare's
runtime (`pnpm test`); `pnpm --filter @dop/web preview:cloudflare` runs the
dashboard's Worker build.
