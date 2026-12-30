# Payouts

How a company pays its promoters what they're owed. Day 1 Partner never
holds money: it works out who is owed what, gives the company a file to pay
with, and records each payment.

## The flow

1. **Promoters say where to be paid** in their portal: PayPal or Wise, the
   account's email and the name on it. One set of details per person, used
   by every company they promote. The first details are saved at once;
   **changing them** emails the promoter a 6-digit code (valid 15 minutes,
   5 tries), and the change applies only once it's entered, so someone who
   gets into their account can't quietly send their money elsewhere.
2. **The Payouts page lists who is owed money now**, per currency: what's
   past the hold period, minus refunds and earlier payouts. Promoters
   without details are shown but can't be paid yet.
   A program can set a **minimum payout** (Program settings → Tracking):
   an affiliate owed less than it, in its currency, is listed as below the
   minimum and left out of payouts until their balance reaches it. A
   balance in another currency has no minimum.
3. **Create payout** puts everyone ready into a batch: one payout per
   promoter and currency, with their details copied in, so a later change
   doesn't redirect a payment already on its way.
4. **The company downloads a file per currency** and pays outside the app:
   - **PayPal file**: PayPal Payouts' "upload a payment file" format: no
     header; recipient, amount, currency, (unused customer id), note,
     `PAYPAL`. EUR and BRL amounts use a quoted decimal comma. At most 5,000
     rows and one currency per file.
   - **Wise file**: Wise's batch template for email recipients (`Name`,
     `recipientEmail`, `sourceCurrency`, `targetCurrency`, `amountCurrency`,
     `Amount`). `amountCurrency` is `target`, so the promoter receives the
     exact amount. At most 1,000 rows and one source currency per batch.
   - **CSV**: everyone in the batch, for any bank or spreadsheet.

   PayPal and Wise files hold only payouts still to pay, so downloading one
   again after paying some can't pay anyone twice. The CSV keeps paid ones
   as the batch's record. Before every download the API checks the pending
   payouts in that file against current dues under the workspace money lock.
   If any amount is too high, the download returns 409 `stale_payout` with
   the affected payouts. Cancel unsent ones and make a new batch. Record
   payments already sent at their original amounts. PayPal pays Hungarian forints and Taiwan dollars
   in whole units only: such a payout takes the whole units, and the
   fraction waits on the promoter's balance.
5. **Mark paid**, for the whole batch or one payout at a time. Each payout
   becomes a `payout` ledger entry that takes its amount off the promoter's
   balance. A payout PayPal or Wise rejected can be **cancelled** instead;
   nothing was taken off, so the money is simply payable again.
6. **Mark returned**, for a paid payout that came back (PayPal returned it
   unclaimed, or Wise rejected it later). Its `payout` entry stays and a
   `payout_returned` entry adds the amount back, so the promoter is owed it
   again and the next batch includes them. Cancel, reject and return all
   ask for confirmation first.

Every file is checked before it's written: one currency only, and within the
provider's row limit. Names promoters typed are kept from running as
spreadsheet formulas.

Wise publishes its batch template only to signed-in business accounts. Check
the headers above against a freshly downloaded template before relying on
them in production.

## Whose payout details

A promoter enters where they're paid once, in their portal
(`payout_profiles`). A company sees and uses those details only after the
promoter's own yes: they applied to its program, accepted its invitation, or
pressed **Share** in their portal (`company_payout_details.shared_at`). A
company that only imported or enrolled their email sees that they haven't
shared any yet, whether or not they have some elsewhere.

Details a company imported from its old platform are kept on the same row
(`imported_*`) and pay the promoter at that company alone, until the promoter
shares their own. The promoter sees them in their portal, and their first own
details then need the emailed code, as a change does.

Everything reads them through `visiblePayoutDetails` in `@dop/db`: the payable
list, payout batches (so files and automatic payouts too), the API, MCP and
the shared-account warning. Never join `payout_profiles` for a company.

## Automatic payouts

Off unless the install sets `AUTOMATIC_PAYOUTS=on`, for the API and the
worker both (`AUTOMATIC_PAYOUTS_RELEASED` in `packages/payouts/src/released.ts`
can switch it off everywhere). Off, the dashboard offers only payout files,
sending, connecting and scheduling answer 503, and the worker sends nothing:
a batch still waiting to be sent goes back to be paid by hand. In CI deploys
the `AUTOMATIC_PAYOUTS` environment variable sets it for a stage.

It was switched off in 0.2.0 because it could pay someone twice, or pay for
a refunded sale. Those are fixed, each with a test:

- **Refunds since the batch:** a send request is refused (`stale_payout`)
  while a payout is more than its promoter is owed now, as the payout files
  are; and just before the worker hands payouts to PayPal, one never handed
  over before that a refund has made too much goes back to be paid by hand.
- **Paid from a file too:** downloading a PayPal or Wise file records it
  (`payouts.exported_at`), and a send request including such a payout is
  refused (`in_payment_file`): mark it paid, or cancel it and send a new batch.
- **Held by PayPal:** "not sent" is refused for any payout PayPal took
  (other than one it refused on the spot) while the same connection is active.
- **One send refused:** only that send's payouts come back, never ones
  handed over under another key or held after reconnecting.
- **Late retries:** a payout handed over with PayPal's answer lost is sent
  again only for 3 days (PayPal remembers a key for 30); then it waits for
  the company to check PayPal and settle it by hand.
- **Keys:** each payout's key to PayPal is fixed when sending is asked for
  (`payouts.send_key`), so a retry never sends it under a new one.
- **PayPal's 403** (Payouts not enabled) is a refusal PayPal made nothing
  for, not a refused key: the batch comes back with why and PayPal stays
  connected.

How it works: a company sends
PayPal payouts from its own PayPal Business account, in one click or every
month, straight from its PayPal balance to promoters' PayPal accounts.

- **Connecting:** the company creates a REST app in PayPal's developer
  dashboard with Payouts turned on (live Payouts need PayPal's approval;
  the sandbox works before that) and pastes its client ID and secret on
  the Payouts page. We check PayPal accepts them and, when PayPal lists
  the app's scopes, that it may send Payouts, then store them encrypted
  (`payout_accounts`).
- **Dashboard only:** sending, settling by hand, connecting or
  disconnecting PayPal and the schedule need a person signed in to the
  dashboard (`browserOnly`): an API key or agent token gets 403
  `api_key_not_allowed`, so a leaked one can't pay anyone or swap the
  account money is sent from. Keys can still make batches and record
  payouts the company made itself.
- **Sending** (`POST …/payout-batches/:id/send`, or "Send with PayPal"):
  the batch's pending PayPal payouts are marked as being sent (`sentVia`,
  `sendRequestedAt`) and the `payout-send` job is queued in the same
  transaction. From then on they're in no PayPal or Wise file and can't be
  marked paid or cancelled by hand: only PayPal's answer settles them.
- **Never twice:** each send request goes to PayPal as one batch whose
  `sender_batch_id` (and `PayPal-Request-Id`) is our batch id plus when
  sending was asked for, and each item's `sender_item_id` is our payout
  id. PayPal does a `sender_batch_id` once for 30 days, so a retried job
  gets the original batch back (from the response, or the link in
  PayPal's "already used" error) instead of paying again.
- **One send at a time:** the `payout-send` job is keyed by batch and
  provider, so only one waits and runs for a batch never overlap.
- **Refusals:** if PayPal refuses the whole batch (not enough balance,
  Payouts not enabled, unverified account, an invalid request), it made
  nothing, so the payouts go back to being paid by hand, with the reason
  shown. After any other error the send is retried, since PayPal may have
  made the batch.
- **Maybe sent:** each payout is marked `SUBMITTED` just before it's
  handed to PayPal, until PayPal's answer is stored. Those are never
  handed back to pay by hand: if PayPal then refuses the app's credentials
  (the account is ended) or it's disconnected, they stay sending, with the
  reason, and finish under the same key once PayPal is connected again.
- **Never stuck:** a send still not accepted an hour after it was asked
  for (its job ran out of tries, say) is queued again by the status check.
  Large batches go to PayPal in chunks of at most 15,000, each under its
  own fixed key.
- **Connected again:** payouts submitted before the PayPal app was
  connected again may have gone from the previous app (which the new one
  can't see), so they're never sent again by themselves: they wait, with
  the reason, for the company to check.
- **Settle by hand** (`POST …/payouts/:id/settle-by-hand`, shown on a
  payout PayPal has a problem with): the only way to settle a payout being
  sent without PayPal's answer. After checking PayPal, the owner records
  it paid, or not sent (cancelled, so it's owed again). "Not sent" is
  refused (409 `payout_may_be_sent`) for a payout marked `SUBMITTED` while
  the PayPal connection it went through is still active: the send is
  retried under the same key and PayPal's answer settles it, so cancelling
  it could pay twice. Once PayPal is disconnected or connected again, the
  owner decides.
- **Settled meanwhile:** just before handing payouts to PayPal, the job
  marks them `SUBMITTED` under the workspace's money lock, taking only
  those still pending; one cancelled or settled by hand after the batch
  was read is never sent.
- **Outcomes** (`payout-sync`, every 15 minutes) go through the same code
  as the company's buttons:

  | PayPal item status | Result |
  |---|---|
  | `SUCCESS`, `UNCLAIMED` | Paid: the money left the company's balance; the promoter is emailed |
  | `PENDING`, `ONHOLD` | Still waiting |
  | `FAILED`, `BLOCKED`, `DENIED` | Cancelled with PayPal's reason: payable again |
  | `RETURNED`, `REFUNDED`, `REVERSED` | Returned (owed again), or cancelled if it was never paid |

  Paid payments are watched for 40 days, since PayPal returns unclaimed
  ones after 30 (and can refund or reverse others). A payout sent through
  PayPal can't be marked returned by hand: an unclaimed one can still be
  claimed, so only PayPal's own answer returns it.
- **Every month** (`payout_schedules`, checked hourly): on the chosen day
  (1 to 28, UTC), everyone ready goes into a batch and its PayPal payouts
  are sent. Others stay for the company to pay. A day already past when
  it's turned on starts next month, and a month runs once (a run that
  fails is tried again the next hour).
- The send dialog warns not to send what was already paid from a
  downloaded PayPal file: a download alone records nothing.

Wise and bank payouts stay as files. Wise's API only funds transfers for
business accounts in six countries (US, Canada, Australia, New Zealand,
Singapore, Malaysia), and paying by email address isn't confirmed to work
through it. Each payout provider implements the same small interface
(`PayoutSender` in `packages/providers`: send under our keys, report each
payment's outcome), so Wise or Stripe can be added without changing the
rest; managed payouts are one (below). AI agents can't send payouts; it's a dashboard action.

## Managed payouts

The hosted version can pay promoters for the company: in their own
country, by bank transfer, with their W-9 or W-8 tax form collected first,
for a fee per payout. The service itself is a private package; this
repository holds only its contract, its tables and the screens around it,
so a self-hosted install shows managed payouts as unavailable.

- **The contract** is `ManagedPayouts` in `packages/providers`
  (`managed-payouts.ts`): the service's terms (fee, currencies, countries),
  a quote for a batch, a `PayoutSender` for the workspace's `managed` payout
  account, setting up how the company pays (a payment method saved on a
  payment page), and promoters' accounts and tax forms.
- **The package** `@dop/managed-payouts` (`packages/managed-payouts`)
  exports `createManagedPayouts`. The one here returns null. The hosted
  deploy replaces the directory with the private implementation
  (`.github/workflows/deploy.yml`, "Check out managed payouts"), which must
  keep the package's name, exports and dependency list so the lockfile
  still holds. Set `MANAGED_PAYOUTS=on` and `MANAGED_PAYOUTS_SECRET_KEY` for
  the API and worker; without the private package they change nothing.
- **Companies** turn it on on the Payouts page by saving the card or bank
  account they're charged to (a `payout_accounts` row with provider
  `managed`). It's a dashboard action (`browserOnly`), as is turning it off,
  which is refused while managed payouts are being sent.
- **Promoters** set it up once in their portal, for every company: an
  account with the payout service (its own setup page: identity and bank
  details) and a signed W-9, W-8BEN or W-8BEN-E. Forms are kept encrypted
  (`managed_payout_tax_forms`); only the form type, name, country, the tax
  id's last four characters and the dates are in clear.
- **Who is paid this way:** a promoter whose service account is active,
  who has an unexpired tax form on file and has shared their details with
  the company, for a balance in a currency the service pays, at a company
  that turned it on (`managedPayees` in `@dop/db`). Their payouts get the
  method `managed`; everyone else stays on PayPal or Wise.
- **Sending** is the same pipeline as PayPal's (`POST
  …/payout-batches/:id/send` with provider `managed`, or the monthly
  schedule): fixed send keys, the money lock, `stale_payout` and
  `in_payment_file` checks, `SUBMITTED` before handing over, and outcomes
  read every 15 minutes. At most 100 payouts go in one send, since each
  send is one charge to the company. A whole send the service refuses (a
  declined card) comes back to pay by hand, with why
  (`ProviderRefusedError`).
- **Only the service settles them:** "settle by hand" is refused for a
  managed payout (409 `payout_managed`), since the company can't see the
  service's side.
- **What the company paid the service** is recorded apart from promoters'
  ledger: one funding per send and currency (`managed_payout_fundings`),
  and append-only fee and refund entries per payout
  (`managed_payout_entries`, refused UPDATE and DELETE by a trigger).

## Money rules

- **Due** is worked out from the ledger, not stored: every entry except
  those of commissions still pending or held for review. Payout entries are
  part of it, so paying brings due down to zero.
- **One open payout per promoter and currency.** A payout reserves the
  money until it's marked paid or cancelled (a unique index enforces it),
  so the same money can't go into two batches.
- **A refund after a payout** leaves a negative balance, which comes off the
  next payout automatically.
- Creating, paying and cancelling take the workspace's money lock
  (`lockWorkspaceMoney`), like every other ledger write.
- Test-mode and live payouts are kept apart, like the rest of the ledger.

## Emails

Promoters are emailed when their payout is marked paid, and owners and
admins get a weekly reminder while promoters are ready to be paid. See
`docs/email.md`.

## Who can do what

Any workspace member sees the Payouts page. Owners and admins create
batches, download files, mark payouts paid and cancel them.
