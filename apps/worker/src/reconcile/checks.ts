import {
  affiliateCommissionRules,
  affiliates,
  type Database,
  invoicePayments,
  programs,
  referrals,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import {
  type PaidInvoice,
  readMoneyTakenBack,
  readPaidInvoice,
  recordStripeEvent,
  type Stripe,
} from "@dop/stripe";
import { and, eq, isNotNull } from "drizzle-orm";
import { initialBasisPointsSql } from "../commissions/affiliate-rule.ts";
import { earnCommission } from "../commissions/earn.ts";
import {
  reinstate,
  type TakeBackInput,
  type TakeBackOutcome,
  takeBack,
} from "../commissions/take-back.ts";
import { stripeEventHandlers } from "../stripe-events/handlers.ts";
import { invoicesToEarn } from "./initial-history.ts";

/** One connection's account, as the checks see it. */
export type Scope = {
  db: Database;
  boss: JobQueue;
  stripe: Stripe;
  workspaceId: string;
  livemode: boolean;
  stripeAccountId: string;
  hashIp: (ip: string) => string;
  /** Unix seconds: only Stripe objects created since are compared. */
  since: number;
  eventsSince: number;
};

/** What a run compared and what it had to fill in, by kind. */
export type Tally = {
  checked: Record<string, number>;
  fixed: Record<string, number>;
};

export const bump = (counts: Record<string, number>, kind: string) => {
  counts[kind] = (counts[kind] ?? 0) + 1;
};

/** Events our webhook or fetcher missed: stored and queued like any other. */
export async function recoverRecentEvents(scope: Scope, tally: Tally) {
  const types = Object.keys(stripeEventHandlers);
  for await (const event of scope.stripe.events.list({
    created: { gte: scope.eventsSince },
    types,
    limit: 100,
  })) {
    bump(tally.checked, "events");
    const added = await scope.db.transaction((tx) =>
      recordStripeEvent(tx, {
        boss: scope.boss,
        event,
        stripeAccountId: scope.stripeAccountId,
      }),
    );
    if (added) bump(tally.fixed, "events");
  }
}

/**
 * Each referred customer, and whether their affiliate's rule (custom rate,
 * else program) has an initial rate.
 */
export function referredCustomers(scope: Scope) {
  return scope.db
    .select({
      id: referrals.stripeCustomerId,
      initialBasisPoints: initialBasisPointsSql(),
    })
    .from(referrals)
    .innerJoin(affiliates, eq(affiliates.id, referrals.affiliateId))
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .leftJoin(
      affiliateCommissionRules,
      eq(affiliateCommissionRules.affiliateId, affiliates.id),
    )
    .where(
      and(
        eq(referrals.workspaceId, scope.workspaceId),
        eq(referrals.livemode, scope.livemode),
        isNotNull(referrals.stripeCustomerId),
      ),
    );
}

/** Oldest first, so a first-payment rule pays on the real first one. */
async function paidInvoices(scope: Scope, customer: string) {
  const invoices: PaidInvoice[] = [];
  for await (const raw of scope.stripe.invoices.list({
    customer,
    status: "paid",
    created: { gte: scope.since },
    limit: 100,
  })) {
    const invoice = readPaidInvoice(raw);
    if (invoice) invoices.push(invoice);
  }
  return invoices.sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
}

/** Paid invoices of referred customers that should have earned. */
export async function checkInvoices(scope: Scope, tally: Tally) {
  for (const row of await referredCustomers(scope)) {
    const customer = row.id;
    if (!customer) continue;
    const paid = await paidInvoices(scope, customer);
    for (const _invoice of paid) bump(tally.checked, "invoices");
    const { invoices, history } = await invoicesToEarn({
      db: scope.db,
      stripe: scope.stripe,
      scope,
      customerId: customer,
      initialRate: row.initialBasisPoints !== null,
      invoices: paid,
    });
    for (const invoice of invoices) {
      const outcome = await scope.db.transaction((tx) =>
        earnCommission(tx, {
          workspaceId: scope.workspaceId,
          livemode: scope.livemode,
          payment: invoice,
          providerEventId: null,
          hashIp: scope.hashIp,
          initialPaymentHistory: history,
          recheck: true,
        }),
      );
      if (outcome === "earned") bump(tally.fixed, "commissions");
    }
  }
}

/**
 * Learns which invoices a payment paid, from Stripe, when no invoice
 * payment event told us. Returns whether it found any.
 */
async function linkPaymentFromStripe(scope: Scope, paymentIntentId: string) {
  let linked = false;
  for await (const payment of scope.stripe.invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentIntentId },
    limit: 100,
  })) {
    if (typeof payment.invoice !== "string") continue;
    await scope.db
      .insert(invoicePayments)
      .values({
        workspaceId: scope.workspaceId,
        livemode: scope.livemode,
        stripePaymentIntentId: paymentIntentId,
        stripeInvoiceId: payment.invoice,
      })
      .onConflictDoNothing();
    linked = true;
  }
  return linked;
}

/** Applies a take-back or reinstatement, linking the payment if needed. */
async function settle(
  scope: Scope,
  input: TakeBackInput,
  action: typeof takeBack,
): Promise<TakeBackOutcome> {
  const run = () => scope.db.transaction((tx) => action(tx, input));
  const outcome = await run();
  const paymentIntentId = input.object.paymentIntentId;
  if (outcome !== "no_commission" || !paymentIntentId) return outcome;
  return (await linkPaymentFromStripe(scope, paymentIntentId))
    ? run()
    : outcome;
}

const changed = (outcome: TakeBackOutcome) =>
  outcome === "reversed" || outcome === "reinstated";

function takeBackInput(scope: Scope, kind: "refund" | "dispute", raw: unknown) {
  return {
    workspaceId: scope.workspaceId,
    livemode: scope.livemode,
    providerEventId: null,
    kind,
    object: readMoneyTakenBack(raw),
  };
}

/** Refunds that should have reversed commission, or restored it on failure. */
export async function checkRefunds(scope: Scope, tally: Tally) {
  for await (const raw of scope.stripe.refunds.list({
    created: { gte: scope.since },
    limit: 100,
  })) {
    bump(tally.checked, "refunds");
    const input = takeBackInput(scope, "refund", raw);
    const failed = ["failed", "canceled"].includes(input.object.status);
    const outcome = await settle(scope, input, failed ? reinstate : takeBack);
    if (changed(outcome)) bump(tally.fixed, "refunds");
  }
}

/** Lost disputes that should have reversed commission; won ones restore it. */
export async function checkDisputes(scope: Scope, tally: Tally) {
  for await (const raw of scope.stripe.disputes.list({
    created: { gte: scope.since },
    limit: 100,
  })) {
    bump(tally.checked, "disputes");
    const input = takeBackInput(scope, "dispute", raw);
    const { status } = input.object;
    if (status !== "won" && status !== "lost") continue;
    const outcome = await settle(
      scope,
      input,
      status === "won" ? reinstate : takeBack,
    );
    if (changed(outcome)) bump(tally.fixed, "disputes");
  }
}
