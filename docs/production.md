# Running in production

What the live install needs. How it's deployed, staging and previews
included: `docs/deploying.md`.

## Services

| Service | Runs as | Notes |
| --- | --- | --- |
| Dashboard (`apps/web`) | Worker `dop-web`, on the app's domain | The only public address: the API's paths are served on it too |
| API (`apps/api`) | Worker `dop-api` | Reached through the dashboard's service binding |
| Worker (`apps/worker`) | Worker `dop-worker` | Woken by its queue and a cron each minute |
| Postgres | Neon, through Hyperdrive | Migrated before each deploy |

## Settings

All of production's settings live in one env file,
`tooling/deploy/.env.production` (in CI, the `production` environment's
`DEPLOY_ENV` secret). `.env.production.example` lists them, grouped by the
Worker that reads them. A few to know:

- `APP_DOMAIN`: the domain everything is served on. Better Auth trusts only
  this origin, and email links point at it.
- `DATABASE_URL_DIRECT`: Neon's direct connection string, for migrations
  and Hyperdrive.
- `TOKEN_ENCRYPTION_KEY` encrypts Stripe tokens and restricted keys at rest,
  and `BETTER_AUTH_SECRET` signs sessions. Keep both somewhere durable before
  the first deploy: losing either logs everyone out or leaves stored keys
  unreadable.
- `BILLING_*` (`docs/billing.md`) must match between the API and worker:
  the API shows the terms and the worker charges them. The env file sets
  both from one place.

Visitors' IPs come from Cloudflare itself (`cf-connecting-ip`), so sign-in
rate limits, click de-duplication and the self-referral check see real
visitors without any shared secret. Request bodies over 2 MB are refused
everywhere, and the public tracking and embed endpoints are rate-limited
per visitor.

With `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` set (Cloudflare
dashboard → Turnstile → add the domain), sign-up, sign-in and password
reset also need a Cloudflare Turnstile token. Most visitors never see it: it
only asks for a click when Cloudflare suspects a bot. Without the keys there
is no check and no widget.

## Before launch

1. The domain is on the Cloudflare account and serves the dashboard; its
   `/health/ready` answers.
2. Stripe live mode: the Connect webhook and, if billing is on, the
   billing webhook point at the domain (`docs/deploying.md`).
3. Encharge's sender domain is verified.
4. Sign up on the live site, connect Stripe, make a small purchase through
   your own promoter link, refund it, and check the commission appears and
   is taken back.
5. Something watches `/health/ready` and alerts when it fails. The worker
   logs `stripe events still unprocessed after a day of retries` when
   events are stuck; alert on that line too (Workers Logs).
