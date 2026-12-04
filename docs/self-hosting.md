# Self-hosting

Run all of Day 1 Partner on your own machine or server with Docker: the
dashboard, the API, the background worker and Postgres. Migrations apply
themselves on every start, and a self-hosted install never bills anyone.

## Quick start

You need Docker with Compose v2.24 or newer (Docker Desktop, OrbStack,
Colima or Docker Engine), about 4 GB of memory and 10 GB of free disk for
the first build. The finished image is under 500 MB; the build's
dependencies and cache are what need the room (`docker builder prune`
frees them afterwards).

```bash
git clone https://github.com/Shipper-dot-now/day-one-partner.git
cd day-one-partner
cp .env.example .env
docker compose up
```

The first start builds the image from source, which takes a few minutes.
To skip the build, use a prebuilt image instead (below). When the logs show
`api listening` and `worker started`:

1. Open http://localhost:3000 and click **Sign up**.
2. Day 1 Partner emails a 6-digit code. Until you set up real email, every
   email lands in the bundled inbox at http://localhost:8025. Enter the code.
3. Name your company to create your workspace. You're on the dashboard.

To check it's healthy: http://localhost:3001/health/ready answers
`{"status":"ok"}` once the database is reachable.

On a remote server, Mailpit is only bound to `127.0.0.1:8025` there. Reach
it through an SSH tunnel, then open http://localhost:8025 on your own
machine:

```bash
ssh -L 8025:localhost:8025 user@your-server
```

Or set `SMTP_URL` to a real mail server (see [Email](#email)) before the
first sign-up, so the code goes straight to your inbox.

### Prebuilt image or building from source

Every release tag (`v1.2.3`) publishes a ready-made image for amd64 and
arm64 to `ghcr.io/shipper-dot-now/day-one-partner` (built by
`.github/workflows/self-host.yml`). To use it instead of building, set
`DOP_IMAGE` in `.env` to a release:

```bash
DOP_IMAGE=ghcr.io/shipper-dot-now/day-one-partner:1.2.3
```

Then pull it and start without building:

```bash
docker compose pull
docker compose up -d --no-build
```

Tags follow the release: `1.2.3`, `1.2` for the latest patch of a minor
version, and `latest`. Pin a full version in production. Leave `DOP_IMAGE`
unset to build from your checkout, which is what you want when you change
the code.

Run it in the background with `docker compose up -d`, follow the logs with
`docker compose logs -f`, and stop it with `docker compose down` (your data
stays in Docker volumes; `docker compose down --volumes` deletes it).

## What runs

| Service | What it does | Address |
| --- | --- | --- |
| `web` | The dashboard. Also forwards API paths (`/v1`, `/api/auth`, `/t.js`) to `api`, so browsers only ever talk to one origin. | http://localhost:3000 |
| `api` | The HTTP API, webhooks, click tracking and the MCP server for AI agents. | http://localhost:3001 |
| `worker` | Background jobs: provider events, commissions, payouts, emails, schedules. Jobs live in Postgres (`queue_jobs`); no Redis or message queue. | none |
| `setup` | Runs once per start: creates any missing secrets, applies migrations, exits. | none |
| `postgres` | Postgres 18. Data in the `postgres` volume. | inside Docker only |
| `mailpit` | A local inbox for outgoing email. Not needed once real email is set up. | http://localhost:8025 |

All ports are published on `127.0.0.1` only. To reach the install from
other machines, put a reverse proxy in front of `web` (below).

On the hosted service the same code runs on Cloudflare Workers. Here the API
and worker run on Node with no Cloudflare services: the job queue is
Postgres, schedules run inside the worker, and rate limits are stored in
Postgres.

## Settings

Everything is in `.env`, explained line by line in `.env.example`. Docker
fills in the rest:

- **Secrets.** `BETTER_AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY` and
  `PROXY_SECRET` are generated on first start if left empty, and kept in the
  `secrets` volume. For production, generate your own (the commands are in
  `.env.example`), put them in `.env` and keep a copy somewhere safe: without
  `TOKEN_ENCRYPTION_KEY`, stored payment-provider keys can't be read.
- **Database.** The bundled Postgres, user and database `dop`. Set
  `POSTGRES_PASSWORD` before the first start for a password other than `dop`.
- **Fixed for Docker:** `NODE_ENV=production`, `SELF_HOSTED=true`,
  `EMAIL_TRANSPORT=smtp` and the internal addresses. `compose.yaml` sets
  these, and they win over `.env`.

After changing `.env`, run `docker compose up -d`. Containers restart with
the new values; nothing is rebuilt.

### Self-hosted mode

`SELF_HOSTED=true` (always on in Docker) switches off what only the hosted
service needs:

- **Billing of workspaces.** No plan, no usage limit, no checkout, no locked
  workspaces, whatever the `BILLING_*` variables say. The Billing page just
  says the install is free, and the image's dashboard leaves out the hosted
  service's pricing lines (built with `NEXT_PUBLIC_SELF_HOSTED=true`).
- **Staff pages.** `STAFF_EMAILS` is ignored, so nobody sees the billing
  terms page.

Nothing reports usage anywhere: there's no analytics in the app, and Next.js
and Turborepo telemetry are off in the image (`NEXT_TELEMETRY_DISABLED`,
`DO_NOT_TRACK`). The API reference page (`/docs/api`) loads Scalar's viewer
from a CDN when someone opens it.

## Email

Every new account confirms its email with a code, and the app emails
affiliates and owners about commissions, payouts and invitations. Out of
the box it all goes to Mailpit and never leaves the machine. For real
email, add your provider's SMTP settings to `.env`:

```bash
SMTP_URL=smtps://user:password@smtp.yourprovider.com:465
EMAIL_FROM_ADDRESS=affiliates@yourdomain.com
EMAIL_FROM_NAME=Your Company Affiliates
```

Use `smtp://...:587` for servers that upgrade to TLS (STARTTLS). Special
characters in the password must be URL-encoded. Any provider with SMTP
works (Postmark, Resend, SES, Mailgun, Brevo, your own server).

## Connecting Stripe

Companies connect their Stripe accounts from **Connect > Payments** by
pasting a read-only restricted key; the dashboard walks them through making
one. The worker fetches their events every minute while sales are coming in.
No Stripe App, webhook or public URL is needed for this.

The install's own `STRIPE_SECRET_KEY` decides test or live mode:

- **Testing.** Keep the placeholder (`sk_test_replace_me`), or use a test
  secret key from your Stripe account. Paste a test-mode restricted key
  (`rk_test_...`) in the dashboard, make a test payment through a
  referral link, and watch the commission appear.
- **Real money.** Set `STRIPE_SECRET_KEY` to a live secret key of your own
  Stripe account (`sk_live_...`). Companies then paste live restricted keys.
  Test and live money are always kept apart.

`STRIPE_WEBHOOK_SECRET` and `STRIPE_APP_INSTALL_URL` are only for publishing
a Stripe App of your own (`docs/stripe-app.md`); the placeholders are fine
otherwise.

Paddle and Polar connect the same way, with a key pasted on the Payments
page. They deliver events by webhook to `WEBHOOK_BASE_URL` (defaults to
`WEB_URL`), so the install must be reachable from the internet for them
(see `docs/payment-providers.md`).

## Running it in production

1. **A domain and HTTPS.** Point a domain at your server and run a reverse
   proxy (Caddy, nginx, Traefik) that terminates TLS and forwards to
   `127.0.0.1:3000`. With Caddy that's two lines:

   ```
   affiliates.example.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```

   Set `WEB_URL=https://affiliates.example.com` in `.env`. It must match
   the address in the browser exactly: sign-in cookies, OAuth and email links
   are built from it. The proxy must pass `X-Forwarded-For` (all of the above
   do by default), and you must set `TRUSTED_PROXY_HOPS=1` in `.env` (one
   proxy in front) so rate limits and click tracking see visitors' real IPs.
   Without it, visitor IPs are ignored, because a caller could otherwise
   write any address into that header.
2. **Your own secrets** in `.env`, backed up (above).
3. **Real email** through SMTP (above).
4. **A live Stripe key** when you're ready for real money (above).
5. **Backups** of the `postgres` volume, for example a nightly
   `docker compose exec -T postgres pg_dump -U dop dop | gzip > backup.sql.gz`.

Optional features (Google sign-in, Turnstile bot checks, PayPal payouts,
companies' own domains) are described in `.env.example` and their docs.

### Using your own Postgres

To use a managed Postgres (version 18 or newer: the schema uses its `uuidv7()`) instead of the bundled one,
create `compose.override.yaml`:

```yaml
services:
  setup:
    environment:
      DATABASE_URL: postgres://user:password@your-host:5432/dop?sslmode=require
  api:
    environment:
      DATABASE_URL: postgres://user:password@your-host:5432/dop?sslmode=require
  worker:
    environment:
      DATABASE_URL: postgres://user:password@your-host:5432/dop?sslmode=require
```

Compose merges it automatically. The bundled `postgres` still starts but
holds nothing; leave it or remove it from your override's `depends_on`.

## Upgrading

```bash
git pull
docker compose up -d --build
```

With a prebuilt image, change `DOP_IMAGE` to the new release instead, then
`docker compose pull && docker compose up -d --no-build`.

`setup` applies any new migrations before the API and worker start. Read the
release notes before upgrading across a major version.

## Building and running the image yourself

The image is one `Dockerfile` for every part; the command picks the part:
`setup`, `api`, `worker` or `web`.

```bash
docker build -t day-one-partner .
docker run --rm --env-file .env -e DATABASE_URL=... day-one-partner setup
```

The dashboard's forwarding address to the API is fixed when the image is
built (`API_INTERNAL_URL`, default `http://api:3001`, the service name in
`compose.yaml`). If your API runs elsewhere, build with
`--build-arg API_INTERNAL_URL=http://your-api:3001`.

To check a running stack end to end (health, migrations, sign-up, a
workspace, the dashboard), run `docker/smoke-test.sh` from the repository
root; it needs `curl` and `jq`. CI runs the same check on every pull
request (`.github/workflows/self-host.yml`).

## Troubleshooting

- **`Invalid environment` in the logs.** The message lists each setting
  that's missing or malformed. Fix `.env`, then `docker compose up -d`.
- **No verification email.** Open http://localhost:8025. With your own SMTP
  server, check `docker compose logs worker` for `email job` lines.
- **Signed out straight after signing in.** `WEB_URL` doesn't match the
  address in your browser (scheme, host and port all count).
- **Port already in use.** Set `WEB_PORT`, `API_PORT` or `MAILPIT_PORT` in
  `.env`. If you change `WEB_PORT`, change `WEB_URL` to match.
- **Start again from nothing.** `docker compose down --volumes` deletes the
  database and the generated secrets.
