import {
  type BillingMonth,
  type BillingTerms,
  billingMonth,
  money,
  monthlyFee,
  previousMonth,
} from "@dop/core";
import {
  billingCharges,
  billingTermsFor,
  freeWorkspaceIds,
  stripeConnections,
  type WorkspaceBilling,
  workspaceBilling,
} from "@dop/db";
import { chargeFeeNow, refuseBlockedCountry } from "@dop/stripe";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { announceFees, mayCharge } from "./fee-notice.ts";
import { type FeeDeps, recheckOpen, record } from "./fee-records.ts";
import { chargeableMrr } from "./mrr.ts";
import { requireProcessedAdjustments } from "./resume.ts";
import { type BillingDeps, storeUsage } from "./usage.ts";

/** Subscriptions with a card being charged: only these are sent a fee. */
const PAYING = ["active", "trialing"];

type Subscriber = WorkspaceBilling & { stripeSubscriptionId: string };
type Tally = { charged: number; failed: number };

/**
 * The months checked for a fee, newest last: this month and the one
 * before after a change to one workspace, and the last three in the daily
 * run. Commissions approved, or held sales credited, after their month
 * still count towards it. `from` reaches back further, to the start of a
 * pause whose sales are being credited.
 */
function monthsToCheck(input: {
  now: Date;
  workspaceId?: string | undefined;
  from?: BillingMonth | undefined;
}): BillingMonth[] {
  const months = [billingMonth(input.now)];
  const back = input.workspaceId ? 1 : 2;
  for (let i = 0; i < back; i += 1) {
    months.unshift(previousMonth(months[0] ?? billingMonth(input.now)));
  }
  while (input.from && (months[0] ?? "") > input.from) {
    months.unshift(previousMonth(months[0] ?? input.from));
  }
  return months;
}

/** Those months whose terms are a monthly fee, with the terms. */
async function feeMonths(deps: BillingDeps, candidates: BillingMonth[]) {
  const months: { month: BillingMonth; terms: BillingTerms }[] = [];
  for (const month of candidates) {
    const terms = await billingTermsFor(deps.db, {
      livemode: deps.livemode,
      month,
      defaults: deps.billing,
    });
    if (terms?.plan.model === "monthly_fee") months.push({ month, terms });
  }
  return months;
}

/** The usage a month is charged on, and its fee; null while it's free. */
async function feeFor(
  deps: BillingDeps,
  input: {
    workspaceId: string;
    month: BillingMonth;
    terms: BillingTerms;
    now: Date;
  },
): Promise<{ usage: bigint; amount: bigint } | null> {
  const { basis, plan } = input.terms;
  const usage =
    basis === "mrr"
      ? await chargeableMrr(deps, input)
      : (
          await storeUsage(deps.db, {
            workspaceId: input.workspaceId,
            livemode: deps.livemode,
            month: input.month,
            basis,
            now: input.now,
          })
        ).usd;
  if (usage === null) return null;
  const { amount } = monthlyFee(plan, money(usage, "USD"));
  return amount > 0n ? { usage, amount } : null;
}

/**
 * Records the month's fee once its usage is over the limit, whatever state
 * the workspace's card is in: a month spent without a card, tracking
 * sales while locked, is still owed once a card is added. Recording it
 * before Stripe is asked means a crash finishes this charge rather than
 * starting a second.
 */
async function claimFee(
  deps: BillingDeps,
  input: {
    workspaceId: string;
    month: BillingMonth;
    terms: BillingTerms;
    now: Date;
  },
): Promise<void> {
  const scope = {
    workspaceId: input.workspaceId,
    livemode: deps.livemode,
    month: input.month,
  };
  const [claimed] = await deps.db
    .select({ month: billingCharges.month })
    .from(billingCharges)
    .where(
      and(
        eq(billingCharges.workspaceId, scope.workspaceId),
        eq(billingCharges.livemode, scope.livemode),
        eq(billingCharges.month, scope.month),
      ),
    );
  if (claimed) return;
  if (input.terms.basis !== "mrr")
    await requireProcessedAdjustments(deps.db, scope);
  const fee = await feeFor(deps, input);
  if (!fee) return;
  await deps.db
    .insert(billingCharges)
    .values({ ...scope, ...fee, standalone: true })
    .onConflictDoNothing();
}

/**
 * One workspace, or every one with Stripe connected: revenue comes from
 * there. Free workspaces are never charged, so they're left out.
 */
async function workspacesToCheck(
  deps: BillingDeps,
  workspaceId?: string,
): Promise<string[]> {
  const free = await freeWorkspaceIds(deps.db);
  if (workspaceId) return free.has(workspaceId) ? [] : [workspaceId];
  const rows = await deps.db
    .selectDistinct({ id: stripeConnections.workspaceId })
    .from(stripeConnections)
    .where(eq(stripeConnections.livemode, deps.livemode));
  return rows.map(({ id }) => id).filter((id) => !free.has(id));
}

async function claimAll(
  deps: FeeDeps,
  input: { now: Date; workspaceId?: string; from?: BillingMonth },
): Promise<number> {
  const months = await feeMonths(deps, monthsToCheck(input));
  if (months.length === 0) return 0;
  let failed = 0;
  for (const workspaceId of await workspacesToCheck(deps, input.workspaceId)) {
    for (const { month, terms } of months) {
      try {
        await claimFee(deps, { workspaceId, month, terms, now: input.now });
      } catch (error) {
        failed += 1;
        deps.logger?.error(
          { err: error, workspaceId, month },
          "measuring the monthly fee failed; tried again on the next run",
        );
      }
    }
  }
  return failed;
}

/**
 * Paying subscribers, leaving out free workspaces: a fee one owed from
 * before it was made free stays uncharged.
 */
async function subscribers(
  deps: BillingDeps,
  workspaceId?: string,
): Promise<Subscriber[]> {
  const free = await freeWorkspaceIds(deps.db);
  const rows = await deps.db
    .select()
    .from(workspaceBilling)
    .where(
      and(
        eq(workspaceBilling.livemode, deps.livemode),
        isNotNull(workspaceBilling.stripeSubscriptionId),
        inArray(workspaceBilling.subscriptionStatus, PAYING),
        workspaceId ? eq(workspaceBilling.workspaceId, workspaceId) : undefined,
      ),
    )
    .orderBy(asc(workspaceBilling.workspaceId));
  return rows.flatMap(({ stripeSubscriptionId, ...row }) =>
    stripeSubscriptionId && !free.has(row.workspaceId)
      ? [{ ...row, stripeSubscriptionId }]
      : [],
  );
}

const countryRefused = (deps: FeeDeps, workspaceId: string, now: Date) =>
  refuseBlockedCountry(deps.db, deps.billingStripe, {
    workspaceId,
    livemode: deps.livemode,
    now,
  });

/**
 * Charges a paying subscriber's recorded fees that Stripe hasn't been asked
 * for yet, whatever their month, once their owner was told (mayCharge). A
 * fee already invoiced is left to Stripe's own retries and the owner's pay
 * page, so a failing card isn't tried again on every sale.
 */
async function chargeAll(
  deps: FeeDeps,
  input: { now: Date; workspaceId?: string },
): Promise<Tally> {
  const tally = { charged: 0, failed: 0 };
  for (const subscriber of await subscribers(deps, input.workspaceId)) {
    const unsent = await deps.db
      .select()
      .from(billingCharges)
      .where(
        and(
          eq(billingCharges.workspaceId, subscriber.workspaceId),
          eq(billingCharges.livemode, deps.livemode),
          eq(billingCharges.standalone, true),
          isNull(billingCharges.stripeInvoiceId),
          isNull(billingCharges.settledAt),
        ),
      );
    for (const charge of unsent) {
      try {
        if (!(await mayCharge(deps, charge, input.now))) continue;
        // Changed to a country we can't bill since: the card is gone.
        if (await countryRefused(deps, subscriber.workspaceId, input.now)) {
          break;
        }
        const invoice = await chargeFeeNow(deps.billingStripe, {
          customerId: subscriber.stripeCustomerId,
          subscriptionId: subscriber.stripeSubscriptionId,
          workspaceId: subscriber.workspaceId,
          month: charge.month,
          fee: money(charge.amount, "USD"),
        });
        await record(deps, charge, { ...invoice, now: input.now });
        if (invoice.outcome === "paid") tally.charged += 1;
      } catch (error) {
        tally.failed += 1;
        deps.logger?.error(
          { err: error, workspaceId: charge.workspaceId, month: charge.month },
          "charging the monthly fee failed; tried again on the next run",
        );
      }
    }
  }
  return tally;
}

/**
 * Monthly-fee plans: records a month's fee as soon as it's due (see
 * chargeableMrr for MRR terms), emails the owner a week ahead, then charges
 * it on its own invoice, paid by the card on file, once the workspace has a
 * paying card. Runs a few minutes after anything changes a workspace's
 * revenue or it adds a card (one workspace), and daily for all of them,
 * when unpaid invoices are read back from Stripe too. One fee failing
 * doesn't hold up the others.
 */
export async function collectMonthlyFees(
  deps: FeeDeps,
  input: { now: Date; workspaceId?: string; from?: BillingMonth },
): Promise<Tally> {
  const claimFailures = await claimAll(deps, input);
  await announceFees(deps, input);
  const tally = await chargeAll(deps, input);
  const recheckFailures = input.workspaceId
    ? 0
    : await recheckOpen(deps, input.now);
  return {
    charged: tally.charged,
    failed: tally.failed + claimFailures + recheckFailures,
  };
}
