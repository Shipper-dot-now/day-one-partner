import { commissions, invoicePayments, lockWorkspaceMoney } from "@dop/db";
import {
  type CapturedCharge,
  paymentOrigin,
  readCapturedCharge,
  type Stripe,
} from "@dop/stripe";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { captureTimes, paymentTime } from "../commissions/capture-times.ts";
import { correctDisplacedRates } from "../commissions/displaced-rate.ts";
import { chargePayment, type Payment } from "../commissions/earn.ts";
import { fetchInitialPaymentHistory } from "../commissions/fetch-initial-history.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";
import { stripeExclusions } from "../commissions/payment-order.ts";
import {
  referredCustomers,
  repairLink,
  repairPayment,
  type Scope,
} from "./checks.ts";
import { attempt, bump, type Tally } from "./tally.ts";

/**
 * Payments a billing tool such as Chargebee made through Stripe for
 * referred customers, outside Stripe's invoices and Checkout, that should
 * have earned. Also earns the ones whose event came before the customer
 * was credited, or while their import was still being activated.
 */
export async function checkBillingToolPayments(scope: Scope, tally: Tally) {
  for (const row of await referredCustomers(scope)) {
    const customer = row.id;
    if (!customer) continue;
    await attempt(tally, async () => {
      const { payments, recheck } = await paymentsToEarn(
        scope,
        tally,
        customer,
      );
      if (!payments.length && !recheck) return;
      const history = await rateHistory(
        scope,
        customer,
        recheck,
        row.initialBasisPoints !== null,
      );
      if (history && recheck)
        await attempt(tally, () => recheckRates(scope, tally, history));
      for (const payment of payments)
        await attempt(tally, () =>
          repairPayment(scope, tally, payment, history),
        );
    });
  }
}

/**
 * The customer's billing-tool payments still to earn, oldest first, so a
 * first-payment rule pays on the real first one.
 */
async function paymentsToEarn(scope: Scope, tally: Tally, customerId: string) {
  const payments: Payment[] = [];
  const { unearned, recheck } = await unearnedCharges(scope, customerId, tally);
  if (!unearned.length) return { payments, recheck };
  const times = await captureTimes(scope, customerId);
  for (const charge of unearned) {
    bump(tally.checked, "payments");
    await attempt(tally, async () => {
      const origin = await paymentOrigin(scope.stripe, charge.paymentIntentId);
      if (origin.made === "payment") {
        const paidAt = await paymentTime({
          times,
          stripe: scope.stripe,
          charge: charge.raw,
        });
        payments.push(chargePayment({ ...charge, paidAt }));
      }
      // Remembered, so tomorrow's check needn't ask again.
      if (origin.made === "invoice") {
        const fixes = await repairLink(scope, {
          invoiceId: origin.invoiceId,
          paymentIntentId: charge.paymentIntentId,
        });
        for (const kind of fixes) bump(tally.fixed, kind);
      }
    });
  }
  return {
    payments: payments.sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime()),
    recheck,
  };
}

type Unearned = CapturedCharge & {
  paymentIntentId: string;
  raw: Stripe.Charge;
};

/**
 * The customer's recent captured payments with no commission yet, leaving
 * out those already known to have paid an invoice, so Stripe is asked
 * about as few as possible.
 */
async function unearnedCharges(scope: Scope, customerId: string, tally: Tally) {
  const charges: Unearned[] = [];
  let manual = false;
  for await (const raw of scope.stripe.charges.list({
    expand: ["data.payment_intent"],
    customer: customerId,
    created: { gte: scope.since },
    limit: 100,
  })) {
    const charge = await attempt(tally, async () => readCapturedCharge(raw));
    if (
      charge &&
      typeof raw.payment_intent === "object" &&
      raw.payment_intent?.capture_method === "manual"
    )
      manual = true;
    if (charge?.paymentIntentId && !charge.invoiceId)
      charges.push({ ...charge, raw, paymentIntentId: charge.paymentIntentId });
  }
  // Manual capture can reorder a customer's payments even when the
  // charge paid an invoice and has no standalone commission of its own.
  const recheck = manual && (await hasSteppedAward(scope, customerId));
  if (!charges.length) return { unearned: [], recheck };
  const ids = charges.map((charge) => charge.paymentIntentId);
  const [earned, invoiced, excluded] = await Promise.all([
    scope.db
      .select({ id: commissions.stripePaymentIntentId })
      .from(commissions)
      .where(
        and(
          eq(commissions.workspaceId, scope.workspaceId),
          eq(commissions.livemode, scope.livemode),
          isNull(commissions.reassignedAt),
          isNull(commissions.stripeInvoiceId),
          inArray(commissions.stripePaymentIntentId, ids),
        ),
      ),
    scope.db
      .select({ id: invoicePayments.stripePaymentIntentId })
      .from(invoicePayments)
      .where(
        and(
          eq(invoicePayments.workspaceId, scope.workspaceId),
          eq(invoicePayments.livemode, scope.livemode),
          inArray(invoicePayments.stripePaymentIntentId, ids),
        ),
      ),
    stripeExclusions(
      scope.db,
      scope,
      customerId,
      ids.map((id) => `payment:${id}`),
    ),
  ]);
  for (const { id } of earned) {
    if (!id) continue;
    await attempt(tally, async () => {
      const fixes = await repairLink(scope, {
        invoiceId: null,
        paymentIntentId: id,
      });
      for (const kind of fixes) bump(tally.fixed, kind);
    });
  }
  const known = new Set([...earned, ...invoiced].map((row) => row.id));
  return {
    unearned: charges.filter(
      (charge) =>
        !known.has(charge.paymentIntentId) &&
        !excluded.has(`payment:${charge.paymentIntentId}`),
    ),
    recheck,
  };
}

async function hasSteppedAward(scope: Scope, customerId: string) {
  const [award] = await scope.db
    .select({ id: commissions.id })
    .from(commissions)
    .where(
      and(
        eq(commissions.workspaceId, scope.workspaceId),
        eq(commissions.livemode, scope.livemode),
        eq(commissions.stripeCustomerId, customerId),
        isNull(commissions.reassignedAt),
        sql`${commissions.rule} ? 'initialReward'`,
      ),
    )
    .limit(1);
  return Boolean(award);
}

async function recheckRates(
  scope: Scope,
  tally: Tally,
  history: InitialPaymentHistory,
) {
  const changed = await scope.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, scope.workspaceId);
    const rows = await tx
      .select()
      .from(commissions)
      .where(
        and(
          eq(commissions.workspaceId, scope.workspaceId),
          eq(commissions.livemode, scope.livemode),
          eq(commissions.stripeCustomerId, history.customerId ?? ""),
          isNull(commissions.reassignedAt),
        ),
      );
    return correctDisplacedRates(tx, rows, history, null);
  });
  if (changed)
    tally.fixed.commissions = (tally.fixed.commissions ?? 0) + changed;
}

async function rateHistory(
  scope: Scope,
  customerId: string,
  recheck: boolean,
  initial: boolean,
) {
  if (!initial && !recheck) return undefined;
  // Older invoice awards have no saved charge ID. Resolve them before
  // taking the money lock, only when checking settled manual captures.
  const legacy = recheck
    ? await scope.db
        .select({ id: commissions.stripeInvoiceId })
        .from(commissions)
        .where(
          and(
            eq(commissions.workspaceId, scope.workspaceId),
            eq(commissions.livemode, scope.livemode),
            eq(commissions.stripeCustomerId, customerId),
            isNull(commissions.reassignedAt),
            isNotNull(commissions.stripeInvoiceId),
            sql`${commissions.rule} ? 'initialReward' and not (${commissions.rule} ? 'saleId')`,
          ),
        )
    : [];
  return fetchInitialPaymentHistory({
    scope,
    stripe: scope.stripe,
    customerId,
    invoiceIds: legacy.flatMap((row) => (row.id ? [row.id] : [])),
    livemode: scope.livemode,
  });
}
