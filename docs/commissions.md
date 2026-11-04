# Commissions and the ledger

How Day One Partner turns a referred customer's Stripe payments into what an
affiliate is owed, and how the numbers are kept matching Stripe.

## Earning

A commission is earned once per paid **invoice** (subscriptions, renewals,
upgrades, invoiced sales), per paid **one-off Checkout payment** that
created no invoice, or per **payment a billing tool made through Stripe**,
when the paying customer was referred (see `docs/tracking.md`) and their
affiliate is approved.

A billing tool such as Chargebee keeps the invoices itself and only charges
cards through Stripe, so Stripe sees a payment and never an invoice. When a
referred customer's payment is captured, the worker asks Stripe whether it
paid a Stripe invoice or came from Checkout (those earn through their own
events, so nothing counts twice); if neither, the payment itself earns.
Stripe only sees the total charged, so tax the billing tool added can't be
taken out of these. Refunds and disputes find them by their payment, like
one-off Checkout payments.

- The amount is the program's rule applied to what the customer actually
  paid, minus tax. Discounts are already out of the invoice total, and a
  partly paid invoice counts in proportion.
- Trials and fully credited invoices pay nothing, so they earn nothing and
  don't count as the customer's first payment.
- Upgrades and downgrades need no special handling: each invoice already
  reflects them.
- Duration: once (first commissioned payment only), N calendar months from
  the customer's first commissioned payment, or lifetime.
- The rule is copied onto the commission, so later program changes don't
  rewrite past earnings.
- Only payments made after the customer was referred earn: the click's
  time for a link, else when Stripe recorded the event that credited them
  (`referrals.referred_at`), with an hour's allowance for Stripe sending a
  first invoice just before its checkout. A long-time customer who later
  buys through a promoter's link earns them nothing for earlier months.
  Imported referrals follow their cutover date instead.
- A click older than its program's cookie window (plus a day) at the time
  of the sale credits nobody, as the browser would have forgotten it.
- Payments that arrived before their referral are earned in the order they
  were paid, so a first-payment-only program pays on the real first one.

An event that keeps failing is retried for about a day. After that the
worker's daily `stuck-events` job queues it again, every day for 30 days,
logging an error each time, and "Check my setup" counts it against its
workspace. Once the cause is fixed and deployed they go through with no
one having to find them.

## Status

Worked out from the facts, never moved along by a job:

| Status | Meaning |
| --- | --- |
| pending | within the program's hold period (30 days by default) |
| due | the hold period has passed; ready to pay |
| held | the fraud check flagged it; the company approves or rejects |
| rejected | the company rejected it |
| reversed | refunds or disputes took it all back |

Totals add a **paid** figure, and **due** there is what's owed now: the
ledger after payouts, refunds and opening balances, not just the sum of due
commissions.

## The ledger

Every change to what an affiliate is owed is an entry with a signed amount
and a unique key, so a repeated event can't count twice. Entries are never
updated or deleted (a database trigger refuses it); corrections are new
entries:

- `earned`: the commission.
- `refund`, `dispute`: a share taken back, in proportion to what the
  customer got back. The running total is exact: refunding everything
  reverses the commission to the cent, however many partial refunds it took.
- `refund_reversed`, `dispute_reinstated`: money put back when a refund
  fails or the company wins a dispute.
- `rejected`: what was left of a commission the company rejected.
- `payout`: money the company marked as paid (see `docs/payouts.md`).
- `opening_balance`: what a promoter was owed before joining us. One the
  old platform hadn't made due yet carries its due date and counts as
  pending until then; one held for review counts as held.

Each entry records whether it's test-mode or live money; the two are
separate balances.

A refund after a payout leaves a negative balance, which comes off the next
payout. Each workspace's money changes are applied one at a time (a lock
on the workspace's `money_locks` row, `lockWorkspaceMoney` from `@dop/db`,
taken by the worker and by the API's review and payout actions; a row lock
because Cloudflare's Hyperdrive pooler doesn't support advisory locks), and
arriving out of order is handled: a refund stored before its payment's
commission is applied once the commission exists.

## Fraud check

A commission is **held** for review when the customer's email is the
affiliate's own, or the referral click came from an internet connection the
affiliate signs in from (compared as keyed hashes, never raw IPs).

## Daily check against Stripe

Every day at 03:15 UTC, for each connected account, the worker:

1. recovers events from the last 3 days that never reached us;
2. compares referred customers' paid invoices and billing-tool payments from
   the last 35 days with their commissions (this also earns a billing-tool
   payment whose event arrived before its customer was credited, or while an
   imported customer was still being activated);
3. compares refunds and disputes from the same window with the ledger.

Anything missing is filled in by the same code that handles events, so a fix
is exactly what the event would have done. Each run is recorded, and the
dashboard shows when the numbers last matched Stripe.
