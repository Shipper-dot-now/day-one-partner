# Connecting Stripe

Companies connect Stripe in one of two ways, and can switch between them:

- **Our Stripe App** (one click, recommended). Events arrive by webhook.
- **A read-only restricted key** they create and paste in. The worker
  fetches their events every minute. This works without our app being
  published, and the key can only read.

Both store their credentials encrypted and feed the same event pipeline.

## Restricted keys

The dashboard's "Create the key in Stripe" button opens Stripe's key form
with our name and permissions filled in (Stripe doesn't document those URL
parameters, so the page also lists the permissions to check). When a key is
pasted, the API refuses full secret keys (`sk_`) and keys from the other
mode, then tries one read per permission and names any that are missing.
The permission list lives in `packages/stripe/src/key-permissions.ts`.

The worker's `stripe-key-sync-due` schedule queues a fetch per connection
each minute; each fetch records new events oldest first and saves its place
after every one. If the company deletes or rolls the key, Stripe rejects it
and the connection is marked disconnected. The worker needs
`TOKEN_ENCRYPTION_KEY` and `STRIPE_SECRET_KEY` (the API's values): the
first reads stored keys, the second refreshes Stripe App tokens for the
daily check against Stripe (see `docs/commissions.md`).

## The Stripe App

We use **our Stripe App** with OAuth, not Stripe Connect. Connect only allows one platform per Stripe account, so a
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
   redeliveries are no-ops.
5. The worker processes each event exactly once. Uninstalling the app revokes
   the connection; other event types are stored for Phase 2.

## One-time setup (per Stripe developer account)

### 1. Create the app

Apps are created with the Stripe CLI; the Dashboard can't create one.

```bash
stripe login
stripe plugin install apps
stripe plugin install generate
stripe generate app day-one-partner
```

The generator adds a sample Dashboard view we don't use: remove the
`ui_extension` block from the manifest. Stripe's app tooling supports pnpm 10
(not 11+), so run it outside this repo. Set the manifest (`stripe-app.json`)
to OAuth with the permissions we use:

```json
{
  "id": "com.dayonepartner.app",
  "version": "0.1.0",
  "name": "Day One Partner",
  "icon": "./icon.png",
  "distribution_type": "public",
  "stripe_api_access_type": "oauth",
  "sandbox_install_compatible": true,
  "allowed_redirect_uris": [
    "https://<web-domain>/v1/stripe/oauth/callback",
    "http://localhost:3000/v1/stripe/oauth/callback"
  ],
  "permissions": [
    { "permission": "event_read", "purpose": "Receive payment events to attribute sales to affiliates" },
    { "permission": "checkout_session_read", "purpose": "Read which affiliate referred a checkout" },
    { "permission": "customer_read", "purpose": "Link customers to the affiliate who referred them" },
    { "permission": "subscription_read", "purpose": "Calculate recurring commissions" },
    { "permission": "invoice_read", "purpose": "Calculate commissions from paid invoices" },
    { "permission": "charge_read", "purpose": "Reverse commissions when payments are refunded" }
  ]
}
```

Upload it with `stripe apps upload`, then copy the install link from the app's
**External test** tab (or **Settings** once published) into
`STRIPE_APP_INSTALL_URL`.

### 2. Create the webhook endpoint

In the same Stripe account: **Developers → Webhooks → Add destination**.

- URL: `https://<api-domain>/v1/webhooks/stripe`
- **Listen to events on Connected accounts**
- API version: **`2026-09-30.endive`**: the version the SDK pins
  (`STRIPE_API_VERSION`), so stored payloads have the shape the code expects
- Events: `apps.install.deleted`, `account.application.deauthorized`,
  `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `customer.created`, `customer.updated`, `customer.subscription.created`,
  `invoice.paid`, `invoice_payment.paid`, `refund.created`,
  `refund.updated`, `refund.failed`, `charge.dispute.funds_withdrawn`,
  `charge.dispute.funds_reinstated`, `charge.dispute.closed`. Don't add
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
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional; without them emails are logged |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional; enable Google sign-in (see `docs/google-sign-in.md`) |

## Domains

Browsers only ever talk to the dashboard's domain: it forwards `/api/auth/*`,
`/v1/*` and `/t.js` to the API (Next.js rewrites to `API_INTERNAL_URL`, set on
the web app). Auth cookies stay first-party, which Safari requires, and
Stripe's OAuth redirect arrives with the session attached. The webhook is the
exception: Stripe calls the API's own domain directly, since it carries no
cookies and shouldn't depend on the dashboard being up.

## Local development

```bash
# Forward events from accounts that installed the app to your machine;
# it prints the whsec_ secret to put in .env.local.
stripe listen --forward-connect-to localhost:3001/v1/webhooks/stripe
```
