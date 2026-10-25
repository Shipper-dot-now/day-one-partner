# Payouts

How a company pays its promoters what they're owed. Day One Partner never
moves money: it works out who is owed what, gives the company a file to pay
with, and records the payment once the company says it's sent.

## The flow

1. **Promoters say where to be paid** in their portal: PayPal or Wise, the
   account's email and the name on it. One set of details per person, used
   by every company they promote.
2. **The Payouts page lists who is owed money now**, per currency: what's
   past the hold period, minus refunds and earlier payouts. Promoters
   without details are shown but can't be paid yet.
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
   as the batch's record. PayPal pays Hungarian forints and Taiwan dollars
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
