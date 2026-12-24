import {
  affiliateCommissionRules,
  affiliates,
  type Database,
  lockWorkspaceMoney,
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
import { earnCommission, type Payment } from "../commissions/earn.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";
import {
  applyStripeTakeBack,
  replayPayment,
  takeBackAction,
} from "../commissions/stripe-take-back.ts";
import {
  reinstate,
  type TakeBackInput,
  type TakeBackOutcome,
  takeBack,
} from "../commissions/take-back.ts";
import { stripeEventHandlers } from "../stripe-events/handlers.ts";
import { storedTakeBacks } from "../stripe-events/references.ts";
import { invoicesToEarn } from "./initial-history.ts";
import { attempt, bump, type Tally } from "./tally.ts";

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

/** Events our webhook or fetcher missed: stored and queued like any other. */
export async function recoverRecentEvents(scope: Scope, tally: Tally) {
  const types = Object.keys(stripeEventHandlers);
  for await (const event of scope.stripe.events.list({
    created: { gte: scope.eventsSince },
    types,
    limit: 100,
  })) {
    bump(tally.checked, "events");
    await attempt(tally, async () => {
      const added = await scope.db.transaction((tx) =>
        recordStripeEvent(tx, {
          boss: scope.boss,
          event,
          stripeAccountId: scope.stripeAccountId,
        }),
      );
      if (added) bump(tally.fixed, "events");
    });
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
async function paidInvoices(scope: Scope, customer: string, tally: Tally) {
  const invoices: PaidInvoice[] = [];
  for await (const raw of scope.stripe.invoices.list({
    customer,
    status: "paid",
    created: { gte: scope.since },
    limit: 100,
  })) {
    const invoice = await attempt(tally, async () => readPaidInvoice(raw));
    if (invoice) invoices.push(invoice);
  }
  return invoices.sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
}

/** Paid invoices of referred customers that should have earned. */
export async function checkInvoices(scope: Scope, tally: Tally) {
  for (const row of await referredCustomers(scope)) {
    const customer = row.id;
    if (!customer) continue;
    await attempt(tally, async () => {
      const paid = await paidInvoices(scope, customer, tally);
      for (const _invoice of paid) bump(tally.checked, "invoices");
      const { invoices, history } = await invoicesToEarn({
        db: scope.db,
        stripe: scope.stripe,
        scope,
        customerId: customer,
        initialRate: row.initialBasisPoints !== null,
        invoices: paid,
        tally,
      });
      for (const invoice of invoices)
        await attempt(tally, () =>
          repairPayment(scope, tally, invoice, history),
        );
    });
  }
}

/** Never expose an award between earning and applying stored movements. */
export async function repairPayment(
  scope: Scope,
  tally: Tally,
  payment: Payment,
  history: InitialPaymentHistory | undefined,
) {
  const changes = await scope.db.transaction(async (tx) => {
    const outcome = await earnCommission(tx, {
      workspaceId: scope.workspaceId,
      livemode: scope.livemode,
      payment,
      providerEventId: null,
      hashIp: scope.hashIp,
      initialPaymentHistory: history,
      recheck: true,
    });
    const fixes = await replayPayment(
      tx,
      { ...scope, includeUnassigned: true },
      payment,
    );
    if (outcome === "earned") fixes.push("commissions");
    return fixes;
  });
  for (const kind of changes) bump(tally.fixed, kind);
}

/** Apply stored movements in the transaction that learns a missing link. */
export function repairLink(
  scope: Scope,
  link: { invoiceId: string | null; paymentIntentId: string },
) {
  return scope.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, scope.workspaceId);
    return replayPayment(tx, { ...scope, includeUnassigned: true }, link);
  });
}

/** Applies a take-back or reinstatement, linking the payment if needed. */
async function settle(
  scope: Scope,
  input: TakeBackInput,
  action: typeof takeBack,
): Promise<boolean> {
  const run = () =>
    scope.db.transaction((tx) =>
      applyStripeTakeBack(
        tx,
        input,
        { stripeAccountId: scope.stripeAccountId, includeUnassigned: true },
        action,
      ),
    );
  const outcome = await run();
  const paymentIntentId = input.object.paymentIntentId;
  if (outcome !== "no_commission" || !paymentIntentId) return changed(outcome);
  let linked = false;
  let corrected = false;
  for await (const payment of scope.stripe.invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentIntentId },
    limit: 100,
  })) {
    const invoiceId =
      typeof payment.invoice === "string"
        ? payment.invoice
        : payment.invoice.id;
    const fixes = await repairLink(scope, { invoiceId, paymentIntentId });
    if (fixes.length) corrected = true;
    linked = true;
  }
  if (!linked) return false;
  return changed(await run()) || corrected;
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
    await attempt(tally, async () => {
      const input = takeBackInput(scope, "refund", raw);
      const failed = ["failed", "canceled"].includes(input.object.status);
      const outcome = await settle(scope, input, failed ? reinstate : takeBack);
      if (outcome) bump(tally.fixed, "refunds");
    });
  }
}

/** Lost disputes that should have reversed commission; won ones restore it. */
export async function checkDisputes(scope: Scope, tally: Tally) {
  for await (const raw of scope.stripe.disputes.list({
    created: { gte: scope.since },
    limit: 100,
  })) {
    bump(tally.checked, "disputes");
    await attempt(tally, async () => {
      const input = takeBackInput(scope, "dispute", raw);
      const { status } = input.object;
      if (status !== "won" && status !== "lost") {
        if (await checkOpenDispute(scope, input)) bump(tally.fixed, "disputes");
        return;
      }
      const outcome = await settle(
        scope,
        input,
        status === "won" ? reinstate : takeBack,
      );
      if (outcome) bump(tally.fixed, "disputes");
    });
  }
}

/** An open status alone says nothing about whether funds moved. */
async function checkOpenDispute(scope: Scope, input: TakeBackInput) {
  const intent = input.object.paymentIntentId;
  if (!intent) return false;
  let fixed = false;
  for (const event of await storedTakeBacks(
    scope.db,
    { ...scope, includeUnassigned: true },
    intent,
  )) {
    const move = takeBackAction(event);
    if (move?.kind !== "dispute" || move.object.id !== input.object.id)
      continue;
    const result = await settle(
      scope,
      { ...input, object: move.object, providerEventId: event.id },
      move.action,
    );
    if (result) fixed = true;
  }
  return fixed;
}
