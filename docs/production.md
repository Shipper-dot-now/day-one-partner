# Running in production

What the live install needs, service by service. Staging and previews
follow the same rules (see `docs/previews.md`).

## Services

| Service | Where | Start | Notes |
| --- | --- | --- | --- |
| Dashboard (`apps/web`) | Vercel | Next.js build | Browsers only ever talk to this domain |
| API (`apps/api`) | Railway | `pnpm --filter @dop/api start` | Pre-deploy `pnpm db:migrate:deploy`; healthcheck `/health/ready` |
| Worker (`apps/worker`) | Railway | `pnpm --filter @dop/worker start` | No public domain |
| Postgres | Neon | | API uses the pooled URL, worker the direct one |

## Dashboard (Vercel)

Set these for **Production and Preview**, then redeploy. The rewrites to
the API are fixed at build time, so a build without them fails on purpose.

| Variable | Value |
| --- | --- |
| `API_INTERNAL_URL` | The API's own `https://` address, no trailing slash |
| `PROXY_SECRET` | 32+ random characters; the same value as the API's |

`proxy.ts` passes each visitor's IP (from Vercel's `X-Forwarded-For`) to
the API with `PROXY_SECRET`. The API trusts that IP only with the secret,
so sign-in rate limits, click de-duplication and the self-referral check
see real visitors, and nobody can claim an address by calling the API's
Railway domain directly.

The dashboard sends `X-Frame-Options: DENY`, `frame-ancestors 'none'`,
`nosniff`, HSTS, a referrer policy and a permissions policy everywhere
except `/embed/*`, whose framing rules come from the program's website.

## API (Railway)

Required, or the API refuses to start:

- `DATABASE_URL` (pooled), `DATABASE_URL_DIRECT`
- `WEB_URL`: the dashboard's origin, e.g. `https://app.dayonepartner.com`
- `BETTER_AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_APP_INSTALL_URL`
  (live values in production; see `docs/stripe-app.md`)
- `PROXY_SECRET`: required whenever `NODE_ENV=production`

Optional:

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (`docs/google-sign-in.md`)
- Billing: `BILLING_*` and `BILLING_WEBHOOK_SECRET` (`docs/billing.md`)
- `STAFF_EMAILS`: comma-separated staff emails for the Billing terms page

The API keeps its own Railway domain only for Stripe's webhooks
(`/v1/webhooks/stripe`, `/v1/webhooks/billing`). Request bodies over 2 MB
are refused everywhere; the public tracking and embed endpoints are also
rate-limited per visitor.

## Worker (Railway)

- `DATABASE_URL` (direct), `TOKEN_ENCRYPTION_KEY`, `STRIPE_SECRET_KEY`
- `WEB_URL`: the dashboard's origin, for links in emails
- Email: `ENCHARGE_API_KEY`, `EMAIL_FROM_ADDRESS` (`docs/email.md`)
- Billing: the same `BILLING_*` values as the API. They must match: the
  API shows the terms and the worker charges them.

## Before launch

1. The domain points at Vercel, and `WEB_URL` matches it exactly.
2. Stripe live mode: the Connect webhook and, if billing is on, the
   billing webhook point at the API's domain.
3. Encharge's sender domain is verified.
4. Sign up on the live site, connect Stripe, make a small purchase through
   your own promoter link, refund it, and check the commission appears and
   is taken back.
5. Something watches `/health/ready` and alerts when it fails. The worker
   logs `stripe events still unprocessed after a day of retries` when
   events are stuck; alert on that line too.
