# Billing

How Day One Partner charges workspaces. It's free until a workspace's
monthly usage passes a limit, then it pays through a subscription in our own
Stripe account. Billing is **off** unless `BILLING_WEBHOOK_SECRET` is set
and there are terms (from the env's `BILLING_PRICE_ID`, or saved by staff),
so self-hosted installs charge nothing.

## Usage

Usage is measured per calendar month (UTC), in US dollars. Referred
revenue (the default) is added up from what's recorded each time the Billing
page loads, so a sale shows as soon as it's saved; the page has a Refresh
button. All revenue reads weeks of raw Stripe events, too heavy for every
page view, so the worker keeps a saved count (`billing_usage`): any Stripe
payment, refund or dispute, or a commission review, queues a `usage-recount`
job in the same transaction (a burst shares one), and every workspace is
counted once a day as a safety net. Either way, a month's bill is worked out
fresh when it's charged. It's one of two things, chosen by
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

The terms say how a workspace over the free limit (default $10,000) pays:

- **flat**: a monthly Stripe price, charged by Stripe every month once the
  owner subscribes, including months back under the limit.
- **percentage**: the subscription's price is $0, and each month the worker
  adds the rate (for example 1.5%) of the usage above the limit to the
  workspace's next invoice as an invoice item.

## Changing the terms

The env's billing variables are the default terms. Staff (the verified
emails in the API's `STAFF_EMAILS`) change them on the dashboard's
**Billing terms** page, from the user menu, with no redeploy:

- New terms start in a chosen month: this one or a later one. Each month is
  billed on the latest terms started by then (`termsForMonth` in
  `@dop/core`); a later change never reaches back, and past months are
  never re-billed. Saved terms are only ever added (`billing_terms`).
- A percentage plan's limit, rate or basis can change from this month,
  since its fee is worked out after the month ends. Switching between flat
  and percentage starts next month at the earliest, so nobody pays both for
  one month.
- The Stripe price is checked before saving: active, monthly, US dollars,
  and $0 for a percentage plan.
- Everyone is on the same terms. Subscriptions renew on the 1st (UTC):
  Checkout anchors them there, prorating the first part-month, so a billing
  period is exactly a usage month. The worker's hourly `billing-prices` job
  moves each subscriber to the price of the month their next renewal
  starts, before it, with nothing charged or credited now
  (`proration_behavior: none`). A month is never billed on two plans.
  `workspace_billing.stripe_price_id` mirrors the price from subscription
  events.

The usage fee for a month is added from the 4th of the next month, after
late events have landed. A `billing_charges` row is claimed before Stripe is
asked, and Stripe is checked for a fee already waiting for that month, so a
retry, even days later, never charges twice. A claimed fee is finished as
claimed, without measuring again, and one workspace failing doesn't hold
up the others; it's tried again the next day.

Going over the limit never stops anything working: the Billing page asks
the owner to subscribe.

## Subscribing

The owner subscribes from **Billing** through Stripe Checkout, and manages
or cancels through Stripe's billing portal. Subscribing again is refused
while a subscription hasn't ended. Two Checkout pages opened side by side
could still both complete; the worker logs an error naming the second
subscription, to cancel and refund in Stripe. The workspace's customer in our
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
   `https://<app-domain>/v1/webhooks/billing`, with `checkout.session.completed`
   and `customer.subscription.created`, `.updated`, `.deleted`, `.paused`
   and `.resumed`. Copy its signing secret.
3. Turn on the customer portal (Settings → Billing → Customer portal).

Set on **both** the API and the worker:

| Variable | Value |
| --- | --- |
| `BILLING_PRICE_ID` | The default price id; unset, billing waits for staff to save terms |
| `BILLING_MODEL` | `flat` (default) or `percentage` |
| `BILLING_FREE_UP_TO_USD` | Free monthly usage in dollars, e.g. `10000` (the default) |
| `BILLING_RATE_PERCENT` | Percentage plans: e.g. `1.5` |
| `BILLING_USAGE_BASIS` | `affiliate_revenue` (default) or `total_revenue` |

And on the API only: `BILLING_WEBHOOK_SECRET`, the endpoint's signing
secret (billing stays off without it), and `STAFF_EMAILS`, the
comma-separated emails of staff who can change the terms. Bills use
`STRIPE_SECRET_KEY`'s account and mode; terms saved in test mode don't
apply in live mode.
