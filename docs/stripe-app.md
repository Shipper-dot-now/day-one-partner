# Connecting Stripe

Companies connect Stripe in one of two ways, and can switch between them:

- **Our Stripe App** (one click, recommended). Events arrive by webhook.
- **A read-only restricted key** they create and paste in. The worker
  fetches their events, every minute while events are arriving and less
  often when quiet (below). This works without our app being published,
  and the key can only read.

Both store their credentials encrypted and feed the same event pipeline.

## Restricted keys

The dashboard's "Create the key in Stripe" button opens Stripe's key form
with our name and permissions filled in (Stripe doesn't document those URL
parameters, so the page also lists the permissions to check). When a key is
pasted, the API refuses full secret keys (`sk_`) and keys from the other
mode, then tries one read per permission and names any that are missing.
The permission list lives in `packages/stripe/src/key-permissions.ts`.

The worker's `stripe-key-sync-due` schedule queues a fetch for each
connection that is due; each fetch records new events oldest first and
saves its place after every one. If the company deletes or rolls the key, Stripe rejects it
and the connection is marked disconnected. The worker needs
`TOKEN_ENCRYPTION_KEY` and `STRIPE_SECRET_KEY` (the API's values): the
first reads stored keys, the second refreshes Stripe App tokens for the
daily check against Stripe (see `docs/commissions.md`).

### How often a key is fetched

Every fetch is a visit to the database, and a database that is visited
every minute never suspends (Neon suspends after 5 idle minutes), so each
connection has its own next time (`events_next_sync_at`, set after every
fetch by `apps/worker/src/stripe-sync/poll.ts`):

- **1 minute** while events arrived in the last 30 minutes, and for 30
  minutes after the key is connected, so a test purchase follows quickly.
- **The next quarter hour** (at least a minute away) once quiet. Those are
  the minutes the other schedules already wake the database at
  (`docs/jobs.md`), so a quiet account adds no wake-ups. The first event
  after a quiet spell is picked up within 16 minutes.

The worker also keeps the earliest next time of all connections in the
`dop-state` KV (`key-sync-wake`, `key-sync-gate.ts`). The per-minute cron
reads it and, while it is in the future, doesn't touch the database at
all. With no connections the note says "a quarter hour". It never skips
the check at the quarter-hour minutes, when the queue is tidied anyway.
A missing, garbled or expired note, or any KV failure, means "look in the
database", so a KV problem costs sleep, never a missed sync.

Connecting or replacing a key sets its next time to now and queues its
first fetch straight away (`connectWithKey`), whose end rewrites the KV
note with the earliest time, so a new account never waits for a rest that
began before it. Restricted keys have no "sync now" button; the setup
check, billing usage and the daily check against Stripe read their own
data and don't depend on these times.

A Stripe account is connected to one workspace at a time in each mode.
Once it's disconnected there, another workspace can connect it (to try an
import again in a fresh workspace, say). Each event goes to the workspace
that was connected when it arrived, so anything the first workspace
received and hadn't processed stays with it and, now disconnected, credits
nothing.

## The Stripe App

**Hidden until published.** Until Stripe publishes the app, its install
link only works for test accounts, so the dashboard offers restricted keys
alone. Two build-time settings of the dashboard control this
(`apps/web/components/workspace/stripe-connection-card.tsx`):
`NEXT_PUBLIC_STRIPE_APP_REVIEW_WORKSPACES` lists the workspace ids Stripe's
reviewers sign in to, which are offered the app before it's published, and
`NEXT_PUBLIC_STRIPE_APP_LISTED=true` offers it to everyone. Once it's
published, set `NEXT_PUBLIC_STRIPE_APP_LISTED=true`, clear the review
workspaces, set production's `STRIPE_APP_INSTALL_URL` to the public install
link, and click "Install the app" again in
`tooling/e2e/tests/stripe.spec.ts`. The API route and any
existing app connections are unaffected.

We use **a Stripe App** with OAuth, not Stripe Connect. Connect only allows one platform per Stripe account, so a
company already using another Stripe tool couldn't connect us; Stripe Apps
install on any account. Stripe marks OAuth as the recommended method for
apps like this.

## How it works

1. An owner or admin calls `POST /v1/workspaces/:id/stripe/connect` and is sent
   to the app's install link with a signed, 15-minute `state`.
2. After installing, Stripe redirects to `GET /v1/stripe/oauth/callback` on
   the dashboard's domain, which forwards it to the API with the session
   cookie attached (see "Domains" below). The API checks the state belongs to the same signed-in user, who must still be
   an owner or admin, then exchanges the code for tokens.
3. Tokens are encrypted (AES-256-GCM, `TOKEN_ENCRYPTION_KEY`) before they reach
   the database. Access tokens expire hourly and refresh tokens rotate on every
   refresh, so refreshes are serialised with a row lock.
4. Events from every installed account arrive at one webhook,
   `POST /v1/webhooks/stripe`. Each is verified, stored raw in
   `provider_events` and queued for the worker in the same transaction;
   redeliveries are no-ops. Events of a type nothing reads are deleted
   180 days after they're processed; the rest are kept (see "Pruning" in
   `docs/jobs.md`).
5. The worker processes each event exactly once. Uninstalling the app revokes
   the connection; other event types are stored for Phase 2.

## One-time setup (per Stripe developer account)

Give the app its own Stripe account, one that isn't a Connect platform:
Stripe won't publish a public app from a Connect platform account ("A
Connect platform account can't publish an app on the Stripe Marketplace").
Nothing here uses Connect. In the app's account, never choose a "Platform"
or "Marketplace" business model and never start Connect's setup ("Test
Connect", "Build your Connect integration"): that blocks the app for
good.

### 1. Create the app

The app's project (from `stripe apps create`) lives outside this repo
(Stripe's app tooling supports pnpm 10, not 11+). It has no Dashboard UI:
the manifest (`stripe-app.json`) only sets OAuth, our icon (a 300×300 PNG)
and these read-only permissions, which match what the code calls:

| Permission | Why |
| --- | --- |
| `event_read` | Payment, refund and subscription events |
| `connected_account_read` | Which account is connected |
| `checkout_session_read` | Which affiliate referred a checkout |
| `customer_read` | Link customers to affiliates |
| `subscription_read` | Recurring commissions |
| `invoice_read` | Commissions from paid invoices and invoice payments |
| `payment_intent_read` | Invoice payments expand their payment intent |
| `charge_read` | Charges and refunds |
| `dispute_read` | Hold commissions on disputed payments |
| `promotion_code_read`, `coupon_read` | Discount-code attribution |

Its redirect URIs are `https://<app-domain>/v1/stripe/oauth/callback`
and `https://localhost:3000/v1/stripe/oauth/callback`: Stripe only accepts
HTTPS, so local testing runs the dashboard with `pnpm dev:https`. It's
`sandbox_install_compatible`, so it can be tested in sandboxes before
review.

Upload a new version from that folder, to the live account (uploading
doesn't publish it):

```bash
stripe switch context <the app account's id> --live
stripe apps upload --live
```

The **External test** tab on the app's page gives the install links that
work before review; the **Settings** tab gives the public ones, which work
once the app is published. Copy the one for the environment into
`STRIPE_APP_INSTALL_URL`.

### 2. Create the webhook endpoint

Only after the app is uploaded: with no app yet, choosing "Connected
accounts" events can lead into Connect's setup, which turns the account
into a Connect platform. If Stripe asks you to set up Connect, stop.

In the app's account: **Developers → Webhooks → Add destination**.

- URL: `https://<app-domain>/v1/webhooks/stripe` (the API's paths are served on the app's domain)
- **Listen to events on Connected accounts**
- API version: **`2026-09-30.endive`**: the version the SDK pins
  (`STRIPE_API_VERSION`), so stored payloads have the shape the code expects
- Events: `apps.install.deleted`, `account.application.deauthorized`,
  `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `customer.created`, `customer.updated`, `customer.subscription.created`,
  `invoice.paid`, `invoice_payment.paid`, `refund.created`,
  `refund.updated`, `refund.failed`, `charge.dispute.funds_withdrawn`,
  `charge.dispute.funds_reinstated`, `charge.dispute.closed`,
  `charge.succeeded`, `charge.captured`. Don't add
  `invoice.created`: Stripe holds a merchant's invoices until every
  connected endpoint answers it.

Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.

## Environment variables (API)

| Variable | Value |
| --- | --- |
| `WEB_URL` | The dashboard's origin, which is also the API's public address for auth cookies, email links and the OAuth redirect |
| `BETTER_AUTH_SECRET` | `openssl rand -base64 48` |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`. Never change it without re-encrypting stored tokens |
| `STRIPE_SECRET_KEY` | The app developer account's key. Test in staging, live in production |
| `STRIPE_WEBHOOK_SECRET` | From step 2 |
| `STRIPE_APP_INSTALL_URL` | From step 1 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional; enable Google sign-in (see `docs/google-sign-in.md`) |

## Domains

Browsers only ever talk to the dashboard's domain: it forwards `/api/auth/*`,
`/v1/*` and `/t.js` to the API (Next.js rewrites to `API_INTERNAL_URL`, set on
the web app). Auth cookies stay first-party, which Safari requires, and
Stripe's OAuth redirect arrives with the session attached. The webhook is the
exception: Stripe calls the API's own domain directly, since it carries no
cookies and shouldn't depend on the dashboard being up.

## Local development

Installs into a sandbox are handled by the app's **managed sandbox**, a
sandbox Stripe made in the app's account, named after the app. Its secret
key exchanges the install code for tokens, so locally `STRIPE_SECRET_KEY`
(in Phase) is that key, and `STRIPE_APP_INSTALL_URL` is the sandbox link
from the External test tab.

```bash
phase run "pnpm stripe:setup"   # billing in the same sandbox; webhook secrets
phase run "pnpm dev:https"      # dashboard on https://localhost:3000
phase run "pnpm stripe:listen"  # forwards events from installs to the API
```

Then create another sandbox to play a customer, connect it from the
dashboard and make test payments there.
