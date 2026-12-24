# Billing

How Day 1 Partner charges workspaces. It's free until a business makes $10k
a month (MRR), then $49 a month, through a subscription in our own Stripe
account (see "Billing on MRR"). Nobody is charged before an email says so
(see "No email, no charge"). Billing is **off** unless `BILLING_WEBHOOK_SECRET` is set
and there are terms (from the env's `BILLING_PRICE_ID`, or saved by staff),
so self-hosted installs charge nothing.

## Usage

Usage is measured per calendar month (UTC), in US dollars. Gross revenue
(the default) reads weeks of raw Stripe events, too heavy for every page
view, so the worker keeps a saved count (`billing_usage`): any Stripe
payment, refund or dispute, or a commission review, queues a `usage-recount`
job in the same transaction (a burst shares one), and every workspace is
counted once a day as a safety net. Referred revenue is added up from
what's recorded each time the Billing page loads, so a sale shows as soon
as it's saved; the page has a Refresh button. Either way, a month's bill is
worked out fresh when it's charged. It's one of three things, chosen by
`BILLING_USAGE_BASIS`:

- `total_revenue` (default): gross revenue, everything the workspace's
  customers paid, tax included, minus refunds and lost disputes. Within
  the month, a Stripe dispute win or reinstatement cancels its withdrawal
  even if delivered first. A closed loss counts even when the withdrawal
  event is missing. Separate refunds still count. Stripe payments are counted
  from charges (`charge.succeeded`, `charge.captured`), so a company that
  bills through a tool such as Chargebee, Recurly or its own code, which
  charge through Stripe without Stripe invoices, is counted too.
  [Paddle and Polar](payment-providers.md) contribute their own stored
  payments and adjustments. Before charges were stored, only paid invoices and Checkout
  payments were: a stretch of events with no charges counts those instead,
  never both, so a month straddling the switch can only be undercounted.
  Delayed Checkout payments count when Stripe reports payment, even if
  the session was opened in the previous month.
- `affiliate_revenue`: what referred customers paid, before tax. Each sale
  is reduced in the same proportion refunds and disputes reduced its
  commission. Rejected commissions don't count, nor do ones an earlier
  payment took the place of (`superseded`, see [commissions.md](commissions.md)).
- `mrr`: the company's monthly recurring revenue, for monthly-fee plans
  only (next section).

Both round down, so usage is never overstated. Revenue in other currencies
is shown on the Billing page but not counted (no exchange rates are
guessed); counting it needs a rate source.

## Billing on MRR

What dayonepartner.com promises, for new workspaces:

1. **Free until $10k MRR.** The worker reads MRR from the company's own
   Stripe (`readMrr` in `@dop/stripe`): active subscriptions, each fixed
   price per month, less running discounts. Trials, paused and past-due
   subscriptions, metered and tiered prices and other currencies don't
   count, and everything rounds down. It's read daily and at most hourly
   after a payment, and the Billing page shows the same number.
2. **Billing starts the month after MRR closes above it.** The first
   reading in the first 3 days of a month closes the month before
   (`billing_usage`, `computed_at` past the month's end) and is never
   changed. A month that couldn't be closed, because Stripe was down or
   disconnected, makes the next one free. Drop back under and the month
   after is $0.
3. **Already above it?** The first 30 days are free, or the first $10k of
   affiliate revenue, whichever comes first, counted from the first MRR
   reading (`billing_starts`). A month that began before that is free.
4. **A card at the start.** A new workspace is asked for one before
   anything but its first program (402 `card_required`). It goes on a $0
   subscription, which charges nothing.

Workspaces from before this (`earlier_workspaces`, filled by the migration
that added it) keep what they were told: no card needed until a fee is due,
and a month is free unless their affiliates also bring in more than the
limit in it. To end that for one, give the promised 30 days' notice and
delete its row.

## No email, no charge

Every fee is announced first (`fee-notice.ts`). When a fee is recorded, the
owners are emailed the amount and a date a week ahead (`charge_from`). Only
the email being accepted for delivery sets `noticed_at`, and a fee is
charged only with both set and the date reached. An email that didn't go
out is sent again a day later with a new date. The next months in a row at
the same price aren't announced again, only receipted; after a free month,
the next charge is.

## Plans

The terms say how a workspace over the free limit (default $10,000) pays:

- **flat**: a monthly Stripe price, charged by Stripe every month once the
  owner subscribes, including months back under the limit.
- **percentage**: the subscription's price is $0, and each month the worker
  adds the rate (for example 1.5%) of the usage above the limit to the
  workspace's next invoice as an invoice item.
- **monthly_fee**: the subscription's price is $0, and the worker charges
  a fixed fee (for example $49) for each month over the limit, however far
  over: on its own invoice, paid by the subscription's card, a week after
  the email. A month under the limit costs nothing.

## Changing the terms

The env's billing variables are the default terms. Staff (the verified
emails in the API's `STAFF_EMAILS`) change them on the dashboard's
**Billing terms** page, from the user menu, with no redeploy:

- New terms start in a chosen month: this one or a later one. Each month is
  billed on the latest terms started by then (`termsForMonth` in
  `@dop/core`); a later change never reaches back, and past months are
  never re-billed. Saved terms are only ever added (`billing_terms`).
- A percentage or monthly-fee plan's limit, rate, fee or basis can change
  from this month, since its fee is worked out after the month ends.
  Switching to another kind of plan starts next month at the earliest, so
  nobody pays two kinds for one month.
- The Stripe price is checked before saving: active, monthly, US dollars,
  and $0 for a percentage or monthly-fee plan.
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

A monthly fee is recorded in `billing_charges` (`standalone`) a few
minutes after the sale that takes the month over (the `usage-recount`
job, which looks at this month and last), and in the daily run, which
looks back three months, so commissions approved after their month still
count, whatever state the card is in:
a month spent locked without a card, with tracking still running, is owed
once a card is added. It's charged once it was announced and the workspace
has a paying card. The month's invoice is found by its metadata before another is
made, so it's charged once, and a draft is only finalized once its fee
line is read back on it, so a crash can't leave an empty invoice that
counts as paid. A declined fee is left to Stripe's retries and the owner;
it's settled by `invoice.paid`, or `invoice.voided` when our staff waive
it in Stripe, and the daily run reads unpaid invoices back from Stripe in
case a webhook went missing.

When the owner saves a new card in the billing portal, Stripe sends
`customer.updated`, and a `billing-card` job puts that card on the
subscription and tries every unpaid fee on it at once. The portal only
sets the customer's default card, but Stripe charges and retries the
subscription's card first (Checkout put the first one there), so without
this the declined card would keep being tried. Each fee is read from
Stripe before it's paid, so a retried job never pays twice.

## Locking

A new workspace adds its card first (above). One from before, or one that
later cancels, works normally with no card until a fee is due. A payment problem
gets a grace period (`billingStanding` in `@dop/core`), timed from when it
started:

| Day | Stage | What happens |
| --- | --- | --- |
| 0 | warning | Everything works; a banner on every page, and an email |
| 5 | warning | Email: the workspace locks in 2 days |
| 7 | locked | The dashboard and API are shut except billing; tracking and commissions carry on |
| 12 | locked | Email: tracking pauses in 2 days |
| 14 | paused | Also, clicks aren't recorded and the workspace's Stripe events are held |

The problems are: a month's fee owed with no card to charge it, timed from
the day its email gave (`charge_from` on `billing_charges`); the
subscription's payment failing (`problem_since` on `workspace_billing`); and
a monthly fee's card declining (`declined_at` on `billing_charges`). The
oldest one sets the clock. Adding a card charges the due fee at once.

A locked workspace gets 402 from the API
(`apps/api/src/billing/guard.ts`), except its billing routes. People
outside the workspace still get 404.

While paused, a click isn't recorded. The tracking script keeps the
existing referral and saves the visit for recovery. Without an existing
referral it can pass the code for one day, as described in
[tracking](tracking.md). The workspace's
Stripe, Paddle and Polar events are held (`held_at` on `provider_events`), unprocessed, and
it isn't reconciled. Nothing is lost: once it pays, a `billing-resume` job,
queued with the payment, processes held events in receipt order for each
customer or guest payment. A failed event waits with that customer's later
events for the daily retry. Other customers continue. The worker rotates
failed customers behind waiting work so a full batch cannot block the next
one. Before checking fees it lets the next batch run if it contains
untouched customers, since their refunds can affect the total. It checks
back to the earliest month reached by completed events and keeps their
replay timestamps until that check succeeds. The worker processes each
connected provider before checking combined workspace revenue. New fees
based on revenue wait while a held refund, adjustment or dispute remains
pending in that mode. This includes ordinary recounts and percentage fees.
MRR and fees already recorded follow their existing rules.
A daily run catches anything missed. Events about the connection itself
(an uninstall) are never held.

The owners are emailed at each step (`billing-notices`, hourly, each
email once through `billing_notices`), once it's over, and with a receipt
when a monthly fee is paid. Every link goes to the dashboard's Billing
page, never to Stripe.

Coming back from Checkout, the dashboard sends the session id to
`POST …/billing/checkout/confirm`, which reads the session from Stripe and
unlocks at once if it's this workspace's, finished, for its own customer,
and for the subscription it follows (or a paying one replacing one that
ended, never an old Checkout opened again); the webhook's events apply on
top. Stripe's pay page is only shown to the owner.

## Free workspaces

Free workspaces are set directly in the database: a row in
`free_workspaces` exempts that workspace from billing, in both modes. There
is no route or dashboard switch for it.

```sql
insert into free_workspaces (workspace_id) values ('<workspace id>')
on conflict do nothing;
```

A free workspace has no standing (`workspaceStanding` returns null), so
it's never warned, locked or paused; no fee is recorded or charged for it,
and fees it owed from before stay uncharged. Its Billing page says it's
free. Deleting the row bills it again, owed fees included.

## Where we can't bill

We take no payment from the United Arab Emirates. Before Stripe opens, the
owner picks the country of their billing address (it starts on the one their
IP is in), and `POST …/billing/checkout` answers 403 `country_unavailable`
if either is `AE`, before a customer or a Checkout is created. The IP's
country is Cloudflare's own `request.cf.country`, never a header. Every ask,
refused or not, is a row in `billing_checkouts` with both countries.

Stripe's pages let the country be changed, so it's read back from Stripe
(`refuseBlockedCountry`): when the owner comes back, when Stripe's webhook
says a card arrived, and before each fee. If the billing address on the
card, or the customer's, is in the UAE by then, the subscription is
cancelled with nothing invoiced and the workspace needs a card again. A
card's issuing country is never looked at.

Cards from before this (`workspace_billing.billing_country` is null) are
left alone, and self-hosted installs have no billing. On a flat plan Stripe
charges as Checkout finishes, before this can look: use a monthly fee with
a $0 price.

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

## Local testing

`STRIPE_SECRET_KEY` (test mode) comes from Phase, or from `.env.local`;
Phase's value wins over the file's:

```bash
phase run "pnpm stripe:setup"   # $0 price, portal, cards-only, secrets into .env.local
phase run "pnpm dev"
phase run "pnpm stripe:listen"  # second terminal: forwards Stripe's events locally
```

`stripe:setup` is safe to run again. It turns off every payment method but
cards, Apple Pay, Google Pay and Link on our own account (not on connected
accounts), and writes the `stripe listen` signing secret to both
`STRIPE_WEBHOOK_SECRET` and `BILLING_WEBHOOK_SECRET`: one `stripe listen`
forwards both webhooks. Retry settings and branding have no API; set them
in the Dashboard.

## Setup

In our Stripe account (test mode first):

1. Create the plan's price: a monthly recurring price, flat, or $0 for
   percentage and monthly-fee plans. Copy its id.
2. Add a webhook endpoint for **this account's** events (not Connect) at
   `https://<app-domain>/v1/webhooks/billing`, with `checkout.session.completed`,
   `customer.subscription.created`, `.updated`, `.deleted`, `.paused` and
   `.resumed`, `customer.updated`, and `invoice.paid` and `invoice.voided`. Copy its signing
   secret.
3. Turn on the customer portal (Settings → Billing → Customer portal).

Set on **both** the API and the worker:

| Variable | Value |
| --- | --- |
| `BILLING_PRICE_ID` | The default price id; unset, billing waits for staff to save terms |
| `BILLING_MODEL` | `flat` (default), `percentage` or `monthly_fee` |
| `BILLING_FREE_UP_TO_USD` | Free monthly usage in dollars, e.g. `10000` (the default) |
| `BILLING_RATE_PERCENT` | Percentage plans: e.g. `1.5` |
| `BILLING_MONTHLY_FEE_USD` | Monthly-fee plans: the fee in dollars for each month over, e.g. `49` |
| `BILLING_USAGE_BASIS` | `total_revenue` (default), `affiliate_revenue` or `mrr` |

The hosted service's terms are `monthly_fee`, $10,000, $49, `mrr` and a $0
price. A flat plan breaks the website's promise: Stripe charges it on
subscribing.

And on the API only: `BILLING_WEBHOOK_SECRET`, the endpoint's signing
secret (billing stays off without it), and `STAFF_EMAILS`, the
comma-separated emails of staff who can change the terms. Bills use
`STRIPE_SECRET_KEY`'s account and mode; terms saved in test mode don't
apply in live mode.
