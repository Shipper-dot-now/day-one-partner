# Discount code attribution

Owners and admins can open an affiliate's **Discount codes** controls on the
Affiliates page and assign an existing Stripe promotion code ID (`promo_…`).
Stripe must be connected, the code must be active in that connection's mode,
and the affiliate must be approved. The stored credential must have permission
to read promotion codes. The customer-facing code and coupon ID are not valid
inputs. Assignment reads Stripe; it does not create or change a discount there. Importing from another platform assigns affiliates' existing codes the same way (docs/migrations.md).

## Attribution rules

- Later payments keep the customer’s original affiliate. An earlier eligible
  paid sale received late can correct an automatic credit from a later sale.
  Payments before assignment cannot move a referral.
- Within one event, a valid referral link or metadata token takes priority over
  a promotion code. An invalid token can fall back to the promotion code.
- A single assigned promotion code can credit a customer or guest payment.
  Multiple assigned codes in one event are ambiguous and create no referral.
- Assignments are scoped to workspace, Stripe account and test/live mode.
  Codes keep their first owner permanently, including after disabling.
- Disabling ends new attribution for events created at or after its cutoff.
  Delayed events created before the cutoff remain eligible. Existing customers
  continue to earn renewal commissions under the program's terms.
- Assignment starts and disabling takes effect at the next whole second,
  matching Stripe event timestamps. Earlier payments are not backfilled.

Checkout, subscription creation and paid invoice events can establish
attribution. Paid invoices and one-off Checkout payments use the existing
commission engine, including its approval checks, program duration, refund and
dispute adjustments, locks and idempotency keys. When attribution arrives late,
previously processed eligible invoices are replayed through that engine.

## Stripe discount references

The worker reads actual `promotion_code` references, including expanded
references. Coupon IDs and unexpanded discount IDs never stand in for promotion
code IDs. For invoices and subscriptions that carry discount IDs, the worker
expands the source object outside the money transaction, using that account's
credential. Only discount IDs present in the original event are accepted.
A later replacement discount cannot attribute an older event. If a historical
subscription discount is no longer available, that event creates no promotion
referral; an invoice or Checkout event carrying the original code can still
establish attribution.

Raw provider events remain unchanged. Referrals record both the provider event
and assignment ID for audit. Stripe read failures are retried through the
existing event job. This includes refused credentials and original IDs
returned without expansion. The worker checks both the older singular
discount and the discounts array. A missing original invoice discount
needs a retry. An explicit null promotion code means no promotion.
Replacing the credential on the same account
lets the stored event retry. Accounts with no code assignments need no
additional provider reads.
