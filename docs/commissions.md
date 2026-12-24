# Commissions and the ledger

How Day 1 Partner turns a referred customer's Stripe payments into what an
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

- The amount is the affiliate's rule (their custom rate, see below, else
  their program's at the performance tier they've reached) applied to what the customer actually paid, minus tax.
  Discounts are already out of the invoice total, and a partly paid
  invoice counts in proportion.
- Trials and fully credited invoices pay nothing, so they earn nothing and
  don't count as the customer's first payment.
- Upgrades and downgrades need no special handling: each invoice already
  reflects them.
- Duration: once (first commissioned payment only), N calendar months from
  the customer's first commissioned payment, or lifetime. Earlier successful
  purchases that earned no commission count toward the introductory rate
  limit but never start this period.
- The rule is copied onto the commission, so later program or custom rate
  changes don't rewrite past earnings.
- Only payments made after the customer was referred earn: the click's
  time for a link, else when Stripe recorded the event that credited them
  (`referrals.referred_at`), with an hour's allowance for Stripe sending a
  first invoice just before its checkout. A long-time customer who later
  buys through a promoter's link earns them nothing for earlier months.
  Imported referrals follow their cutover date instead, and customers
  credited by hand (below) earn from the second of the credit, with no
  allowance.
- A click older than its program's cookie window (plus a day) at the time
  of the sale credits nobody, as the browser would have forgotten it.
- Invoices, Checkout payments and verified standalone captures that arrived
  before their referral are earned in payment order. A program that pays
  once rewards the first eligible payment.
- When a payment arrives after a later one already earned, and that puts
  the later one past the program's duration, the earlier payment earns and
  the later commission is taken back with a `superseded` ledger entry. The
  duration checked is the one in the later commission's own rule snapshot,
  so a commission earned for life stays. The daily check does the same only
  for a payment we never heard of or a standalone capture processed before
  the referral existed. A payment skipped under the affiliate's terms or
  while the affiliate was inactive stays excluded after a rule change or
  reinstatement. The worker saves that decision in `commission_exclusions`
  for the payment, referral and affiliate, even when daily repair saw it
  first. A later change to an initial rate does not require verifying
  old excluded payments again. A new sale still requires the full payment
  history for its rate. Missing attribution and pending import activation
  remain open.

If an earlier sale arrives after a later sale was credited, the earliest
eligible referral wins. If the affiliate changes, the worker records a
`superseded` entry for the old balance, marks the original
award as reassigned and replays payments and reversals for the new affiliate.
The old award appears as reversed and stays available for audit. It leaves
the review queue and cannot be adjusted. A new award uses the winning
affiliate's current terms and checks. Hand adjustments stay with the original
record and do not transfer. Rejected payments stay rejected. Manual and
imported referrals keep their boundaries.

An event that keeps failing is retried for about a day. After that the
worker's daily `stuck-events` job queues it again, every day for 30 days,
logging an error each time, and "Check my setup" counts it against its
workspace. Once the cause is fixed and deployed they go through with no
one having to find them.

### Custom rates

An owner or admin can give one affiliate a **custom rate**
(`affiliate_commission_rules`, set with
`PUT /v1/workspaces/{id}/affiliates/{affiliateId}/commission`): a whole
commission rule, with the same columns and checks as a program's, that
replaces the program's rule for that affiliate. Each commission uses the
affiliate's custom rate if one exists when it's earned, else the program's,
and copies the rule it actually used onto `commissions.rule`. Setting,
changing or removing a custom rate (`DELETE` on the same path) therefore
only changes commissions earned afterwards; duration and initial-rate
counts still follow the customer's payment history, whichever rule applies.
The affiliate's portal shows the rule they earn under.
A custom rate with an initial rate needs the same verified Stripe sale
history as a program with one, so the worker fetches it for that
affiliate's customers too. FirstPromoter imports set custom rates for
promoters on their own reward (see `docs/migrations.md`).

### Performance tiers

A program paying a percentage can raise (or lower) that percentage once an
affiliate has brought enough **paying customers**: `programs.commission_tiers`,
a JSON list such as `[{ "customers": 5, "basisPoints": 2500 }, { "customers":
20, "basisPoints": 3000 }]`, or null for none. It's a program setting
(`commissionTiers` on the programs API), not part of the commission rule,
so custom rates have none. `commissionTierProblems` in `@dop/core` checks
it on create and change (422 otherwise): percentage rewards only, 1 to 10
tiers, each from 1 to 1,000,000 customers and 0.01% to 100%, with
`customers` strictly increasing. A database check refuses tiers on a flat
program, so a change that switches the reward to a fixed amount must clear
them (`commissionTiers: null`).

- An affiliate's paying customers are their referrals in this program and
  mode with at least one commission whose review isn't `rejected` and whose
  ledger net (earned plus every reversal, reinstatement and adjustment) is
  above zero, plus imported referrals the old platform says paid
  (`imported_first_paid_at`), plus the customer whose payment is being
  earned on (`payingCustomerCounts` in `@dop/db`). A held commission with a
  positive net counts. A customer rejected, or refunded, disputed or
  adjusted to nothing, stops counting for commissions earned afterwards.
- Each payment earns at the highest tier whose `customers` is at most that
  count, else the program's base percentage (`tieredRule` in `@dop/core`).
  An initial rate still decides each customer's first payments; the tier
  replaces only the recurring rate. A custom rate replaces the program's
  rule, tiers included.
- The count is taken in the earning transaction, under the workspace's
  money lock, so concurrent payments see one consistent number. It's the
  count when the payment is processed: reaching a tier raises later
  commissions only, never earlier ones, and payments processed out of
  order earn at the tier reached at the time.
- The commission's `rule` snapshot holds the percentage actually applied
  and, when a tier set it, `tier: { customers, basisPoints,
  payingCustomers, baseBasisPoints }`.
- The affiliate's portal shows the tiers and their paying customers
  (`commissionTiers` and `payingCustomers` on memberships), and members
  see them in Program settings.

### Crediting a customer by hand

When a referral wasn't tracked, or an imported customer couldn't be
matched, an owner or admin can credit a Stripe customer to an approved
affiliate (`POST /v1/workspaces/{id}/affiliates/{affiliateId}/customers`
with `{ stripeCustomerId }`, or "Credit a customer" on the affiliate's row).
The API checks the customer exists, undeleted, in the workspace's connected
Stripe account in the API's mode, then writes a `referrals` row with
`source = 'manual'`, `credited_by_user_id`, and `referred_at` set to the
moment of the credit (rounded up to the second). Only payments from then on
earn: never earlier ones, which the old platform may already have paid, and
without the hour's allowance tracked referrals get. A customer who already
has a referral in the workspace and mode keeps it; the request is refused
(409) and names the affiliate who has them.

## Status

Worked out from the facts, never moved along by a job:

| Status | Meaning |
| --- | --- |
| pending | within the program's hold period (30 days by default) |
| due | the hold period has passed; ready to pay |
| held | the fraud check flagged it; the company approves or rejects |
| rejected | the company rejected it |
| reversed | taken back in full, adjusted to zero or replaced by an earlier sale |

The hold period runs from when the customer's money arrived. An invoice
says so itself; a Checkout payment is dated by the event that reported it
paid, since a bank debit or voucher can pay days after its session was made.
For a card authorized first and captured later, the capture event dates the
payment, including during replay and daily repair. When the worker needs a
manual capture date it cannot verify, it retries.

An introductory percentage follows the order in which the customer paid.
If a verified payment changes which sale received that rate, the worker
uses the percentages saved with each commission and appends the difference
to the ledger. It also corrects the share already reversed for refunds or
disputes. If an increase exceeds the program's current review limit, the
commission is held for review.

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
  fails or the company wins a dispute. The balance still reflects every
  other refund and withdrawal, even if an earlier withdrawal had already
  reduced it to zero. Replaying a restoration can correct an old mismatch
  with a new entry unless a subsequent adjustment needs review. When a
  Stripe scan finds a failed refund or a won dispute on an award before
  its debit arrives, a zero entry records that outcome. A delayed debit
  then leaves the balance alone.
- `rejected`: what was left of a commission the company rejected.
- `superseded`: what was left of a commission that only earned because an
  earlier payment by the customer hadn't arrived yet (see Earning).
- `adjustment` records a hand correction or an automatic rate correction.
  Only hand corrections have a reason and author in `commission_adjustments`
  and count toward the CSV hand adjustment total.
- `payout`: money the company marked as paid (see `docs/payouts.md`).
- `opening_balance`: what a promoter was owed before joining us. One the
  old platform hadn't made due yet carries its due date and counts as
  pending until then; one held for review counts as held.

Each entry records whether it's test-mode or live money; the two are
separate balances.

### Adjusting a commission

An owner or admin can correct a commission's amount (a one-off deal, a
mistake) with
`POST /v1/workspaces/{id}/commissions/{commissionId}/adjustments`, body
`{ id, amount: { amount, currency }, reason }`, or "Adjust amount" on the
commission's page. It changes what an affiliate is paid, so it's for a
person signed in to the dashboard only: an API key or agent token gets 403
`api_key_not_allowed`. The change is a new `adjustment` ledger entry tied to
the commission, a signed amount in the commission's currency, so nothing
recorded is edited; `commission_adjustments` keeps the reason and who made
it, one row per entry. Because the entry belongs to the commission, it
counts exactly as the commission does: pending until its due date, due
after, held while it's held, and taken back with the rest if it's rejected.
Its net and status (and the totals, payables and stats) include it.

- What's left of the commission (earned, refunds, disputes and earlier
  adjustments) can't go below zero; adjusting to exactly zero leaves it
  reversed. Rejected and superseded commissions cannot be adjusted. These
  refusals return 409.
- `id` is a UUID the caller makes once per adjustment; the ledger key is
  `adjustment:<id>`. Retrying with the same id and body returns the same
  adjustment without a second entry; the same id with a different body is
  refused (409).
- A later refund or dispute takes back its share of the adjusted
  commission, so a full refund takes everything back, adjustments included.
- Usage billing counts the sale, not the commission: an adjustment doesn't
  change the affiliate revenue a workspace is billed on, except that a
  commission adjusted to zero counts nothing, like a rejected one.

A refund after a payout leaves a negative balance, which comes off the next
payout. Each workspace's money changes are applied one at a time (a lock
on the workspace's `money_locks` row, `lockWorkspaceMoney` from `@dop/db`,
taken by the worker and by the API's review, adjustment, credit and payout
actions; a row lock
because Cloudflare's Hyperdrive pooler doesn't support advisory locks), and
arriving out of order is handled: a refund stored before its payment's
commission is applied once the commission exists.

## Fraud check

A commission is **held** for review when:

- it's larger than the program's **review limit** (`reviewAbove`, in its
  currency; none by default);
- the customer's email is the affiliate's own, or a disposable address (a
  throwaway provider, from the maintained `disposable-email-domains-js`
  list);
- the affiliate is paid to the same PayPal or Wise account as another
  affiliate of the workspace, which usually means one person with two
  accounts (the Payouts page also flags them);
- the customer paid with the same card as another customer the same
  affiliate referred. Each Stripe charge's card fingerprint is kept as a
  keyed hash (`customer_cards`); when a card turns up on a second customer
  of one affiliate, their commissions still in the hold period are held
  too, whichever payment arrived first. A commission already due is left
  alone, since it may be in a payout. Stripe only: Paddle and Polar don't
  say which card paid;
- the referral click came from an internet connection the affiliate signs
  in from (compared as keyed hashes, never raw IPs);
- the customer was credited through a sign-up a browser reported (no
  referral on the payment, no API key on the report) from another internet
  connection than the click, which is how an affiliate reporting someone
  else's email shows up, or when the customer had first paid over an hour
  before that report, or paid as a guest (see
  [tracking.md](tracking.md#3-record-sign-ups-recommended)); or
- the referral click came from a paid ad, which is how an affiliate bidding
  on the company's brand name shows up. The click's landing address carries
  an ad network's click ID (`gclid`, `gbraid`, `wbraid`, `dclid`, `msclkid`,
  `ttclid`, `li_fat_id`, `twclid`, `sccid`), a paid `utm_medium` (`cpc`,
  `ppc`, `paid_social`…), or the click came straight from Google's ad
  servers. Meta's `fbclid` doesn't count: Facebook adds it to unpaid links
  too. A program can choose to pay these like any other sale
  (`paidAdReferrals: "allow"`); a paid ad isn't proof of brand bidding,
  which is why it's held for a person to decide, not blocked.

The reason is shown with the commission, and the company releases or
rejects it.

## Daily check against Stripe

Every day at 03:15 UTC, for each connected account, the worker:

1. recovers events from the last 3 days that never reached us;
2. compares referred customers' paid invoices and billing-tool payments from
   the last 35 days with their commissions (this also earns a billing-tool
   payment whose event arrived before its customer was credited, or while an
   imported customer was still being activated). A recent manual capture
   that already earned under an introductory rule also triggers a check of
   that customer's saved rates, even if both awards already exist. This can
   change a settled balance through new entries. It leaves existing hold
   dates alone.
3. compares refunds and disputes from the same window with the ledger.
   The worker applies stored adjustments when it repairs a payment or
   learns its invoice link, in the same transaction. This includes queued
   links, refunds and withdrawals belonging to the account and workspace
   at receipt. Payments that already earned also get this check, even
   when no new rate calculation is needed. An open dispute
   changes the balance only with evidence of a withdrawal or reinstatement.
   This can correct an earlier award even if the dispute is still open.

For introductory rates, every paid invoice payment must match verified
charge history. A split invoice remains unresolved even when just one
of its charges is visible.

If one check fails, the worker continues independent payments, customers,
refunds and disputes. It leaves unverified earnings unresolved and records
the run as failed with the first error and the counts of completed repairs.
The next run checks again without repeating a correction.

Anything missing is filled in by the same code that handles events, so a fix
is exactly what the event would have done. Each run is recorded, and the
dashboard shows when the numbers last matched Stripe.
