# Billing

How Day One Partner charges workspaces. It's free until a workspace's
monthly usage passes a limit, then it pays through a subscription in our own
Stripe account. Billing is **off** unless `BILLING_PRICE_ID` is set, so
self-hosted installs charge nothing.

## Usage

Usage is measured per calendar month (UTC), in US dollars, by the worker
every hour (`billing_usage`). It's one of two things, chosen by
`BILLING_USAGE_BASIS`:

- `affiliate_revenue` (default): what referred customers paid, before tax.
  Each sale is reduced in the same proportion refunds and disputes reduced
  its commission, and rejected commissions don't count.
- `total_revenue`: everything the workspace's customers paid, before tax,
  from the Stripe events we store for its connected account, minus refunds
  and lost disputes.

Both round down, so usage is never overstated. Revenue in other currencies
is shown on the Billing page but not counted (no exchange rates are
guessed); counting it needs a rate source.

## Plans

`BILLING_MODEL` picks how a workspace over the free limit
(`BILLING_FREE_UP_TO_USD`, default $5,000) pays:

- `flat`: the Stripe price `BILLING_PRICE_ID`, charged by Stripe every
  month once the owner subscribes.
- `percentage`: `BILLING_PRICE_ID` is the subscription's base price (use a
  $0 monthly price), and each month the worker adds
  `BILLING_RATE_PERCENT` of the usage above the limit to the workspace's
  next invoice as an invoice item.

The usage fee for a month is added from the 4th of the next month, after
late events have landed. A `billing_charges` row is claimed before Stripe is
asked, and Stripe is checked for a fee already waiting for that month, so a
retry, even days later, never charges twice.

Going over the limit never stops anything working: the Billing page asks
the owner to subscribe.

## Subscribing

The owner subscribes from **Billing** through Stripe Checkout, and manages
or cancels through Stripe's billing portal. The workspace's customer in our
Stripe account is created once (`workspace_billing`).

Our own account's events reach `POST /v1/webhooks/billing`. They're stored
raw (provider `stripe_billing`) and queued in one transaction, and the
worker applies them once. Subscription events only move a workspace's state
forward, so one delivered late can't undo a newer one.

## Setup

In our Stripe account (test mode first):

1. Create the plan's price: a monthly recurring price, flat or $0 for
   percentage plans. Copy its id.
2. Add a webhook endpoint for **this account's** events (not Connect) at
   `https://<api>/v1/webhooks/billing`, with `checkout.session.completed`
   and `customer.subscription.created`, `.updated`, `.deleted`, `.paused`
   and `.resumed`. Copy its signing secret.
3. Turn on the customer portal (Settings → Billing → Customer portal).

Set on **both** the API and the worker:

| Variable | Value |
| --- | --- |
| `BILLING_PRICE_ID` | The price id; leave unset to turn billing off |
| `BILLING_MODEL` | `flat` (default) or `percentage` |
| `BILLING_FREE_UP_TO_USD` | Free monthly usage in dollars, e.g. `5000` |
| `BILLING_RATE_PERCENT` | Percentage plans: e.g. `1.5` |
| `BILLING_USAGE_BASIS` | `affiliate_revenue` (default) or `total_revenue` |

And on the API only: `BILLING_WEBHOOK_SECRET`, the endpoint's signing
secret. Bills use `STRIPE_SECRET_KEY`'s account and mode.
