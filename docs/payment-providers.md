# Paddle and Polar

Besides Stripe (see `docs/stripe-app.md`), a workspace can take its sales
from **Paddle** (Billing, not Classic) or **Polar**. Both work the same way
in Day 1 Partner; a workspace can connect any of the three.

## Connecting

An owner or admin pastes a key on the dashboard's Payments page
(`/settings/stripe`; the sidebar calls it Payments). Live keys connect in
production, sandbox keys everywhere else.

| | Paddle | Polar |
|---|---|---|
| Key | API key, `pdl_live_apikey_…` / `pdl_sdbx_apikey_…` (made since May 2025) | Organization Access Token, `polar_oat_…` |
| Needs | `notification_setting.write`, `notification.read`, `customer.read`, `transaction.read` | `organizations:read`, `webhooks:write`, `orders:read`, `refunds:read`, `disputes:read` |
| API version | `Paddle-Version: 1` | `Polar-Version: 2026-10` |
| Sandbox | `sandbox-api.paddle.com` (the key says which) | `sandbox-api.polar.sh` (a separate site) |

`POST /v1/workspaces/:id/payment-providers/:provider` checks the key, then
creates our webhook in their account at
`{WEBHOOK_BASE_URL}/v1/webhooks/{provider}/{workspaceId}`, subscribed only to
what we act on, and stores the key and the webhook's signing secret
encrypted (`provider_connections`). Reconnecting replaces the connection
and deletes the old webhook. An account is connected to one workspace at a
time in each mode. Disconnecting deletes our webhook and the key; events
from then on credit nothing.

Reconnecting the same account (after its key was refused, or while it
still works) resumes catch-up where it stopped, so sales made while the
key was refused are still read, and removes the old webhook with the new
key. A refused key leaves queued events unprocessed. Replacing the key
requeues unfinished events for the same workspace, provider, account and
mode, even after normal retries expire. Events held for billing stay in
their ordered replay. Switching accounts or deliberately disconnecting
does not start this recovery. A catch-up still using the old key stops
before storing further observations. Finishing an old webhook deletion
cannot disconnect the replacement.

`WEBHOOK_BASE_URL` defaults to `WEB_URL` (the API's paths are served on the
dashboard's domain). Locally, set it to a tunnel's address to receive
sandbox events.

Paddle keys expire (90 days by default). When Paddle or Polar refuses the
key, the hourly catch-up ends the connection with `key_rejected`, and Setup
check tells the company to paste a new one.

## Events

Webhooks are verified with the connection's own secret (Paddle's
`Paddle-Signature`; Polar's Standard Webhooks headers), stored raw in
`provider_events` with provider `paddle` or `polar`, and processed by the
same job as Stripe's events, idempotently and in any order. Each is stored
with the workspace that received it (from the webhook URL or the
connection catching up), and only ever credits that workspace, while it
has that account: an account moved to another workspace never takes
earlier events with it.

| | Paddle | Polar |
|---|---|---|
| A payment | `transaction.completed` | `order.paid` |
| Its referral | `custom_data.dop_referral` (copied to renewals) | `metadata.dop_referral`, else `metadata.reference_id` (from a checkout link), else the customer's `dop_referral` |
| Sale amount | `details.totals`: paid is `grand_total`, base is `total − tax` | paid is `total_amount`, base is `net_amount` |
| Refund | `adjustment.*` with action `refund`, once **approved** | `refund.*`, once `succeeded` |
| Chargeback | adjustment action `chargeback`; `chargeback_reverse` (or status `reversed`) restores it | no events: catch-up stores lost and won disputes as `dispute.synced` |
| Stored as | Paddle's `event_id` | what it's about: `order.paid:{id}`, `refund:{id}:{status}`, `dispute:{id}:{status}` |

Notes:

- Polar tries the referral fields above in order until one identifies an eligible affiliate.
- A customer is credited the first time a payment names a referral, or
  matches a sign-up by email (Paddle's events leave the email out, so it's
  looked up with the key before processing). A customer response with a
  different ID fails the job for retry. A refused customer lookup
  waits for a retry with a key that has `customer.read`, even for a direct
  referral, since review also needs the email. After that, every payment by
  that customer earns under the program's rules, exactly as with Stripe.
  Payment time decides which qualifying sale came first. If it arrives late,
  the worker corrects the credit and replays the customer's payments.
- When a sale depends on what the customer paid before (their affiliate's
  program has an initial rate, or only a sign-up credits them), their
  payments are listed from the provider first. Paddle keys made before
  `transaction.read` was asked for keep working for everything else; those
  sales wait, with an error saying so, until Paddle is reconnected with a
  key that has it.
- Paddle credit adjustments are ignored: they lower what the customer pays
  later, so later payments earn less already.
- Paddle's `chargeback_reverse` doesn't name the chargeback it reverses, so
  a transaction's reversals are paired with its chargebacks in the order
  they happened, preserving fractions of a millisecond. An explicit
  reversed status identifies its chargeback
  and counts once with its companion reversal. When late events change
  a pairing, the ledger offsets the old restoration and applies the new
  one, keeping other withdrawals and refunds in the balance.
- A Polar refund made for a dispute is skipped; the dispute itself counts.
- Refunds take back the share of the commission the customer got back, tax
  included on both sides, as with Stripe.

## Catch-up

Hourly (`provider-sync`), each active connection stores whatever its webhook
missed since the last run (with a 15-minute overlap): Paddle's event stream
(kept 90 days), Polar's paid orders, recent refunds and decided disputes.
Each is stored under the same id its webhook copy gets, so nothing counts
twice.

For Polar disputes the latest observation for that account, mode, order
and dispute determines the balance, even if an older job runs last. If a
status returns or a processed win or loss disagrees with the ledger,
sync queues a fresh observation. This includes an older win which
returned commission on a separate refund. Its id includes the preceding
observation when the ordinary status id has already been used. Unchanged
outcomes with a matching ledger create no more events.

## Billing

Affiliate revenue comes from commissions, so Paddle and
Polar sales count automatically. Total revenue adds their payments less
refunds and lost disputes (`billing/provider-revenue.ts`). Within the
billing month, Paddle uses the same chargeback pairing as commissions,
including reversals received before a chargeback status update.

## Stripe-only for now

- Imports from other affiliate platforms (they match Stripe customers).
- Affiliates' Stripe promotion codes, and crediting a customer by hand.
- The daily reconciliation against Stripe; Paddle and Polar have the hourly
  catch-up instead.
