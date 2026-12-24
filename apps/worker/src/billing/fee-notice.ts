import {
  type BillingMonth,
  chargeDateFor,
  formatMoney,
  money,
  previousMonth,
} from "@dop/core";
import {
  type BillingCharge,
  billingCharges,
  billingTermsFor,
  freeWorkspaceIds,
  workspaceBilling,
} from "@dop/db";
import { and, eq, isNull } from "drizzle-orm";
import { chargeKey, type FeeDeps } from "./fee-records.ts";
import { dayName, emailOwners, monthName } from "./notices.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The email is dropped if it can't go out within a day, and sent again. */
const SEND_WITHIN_MS = DAY_MS;

const PAYING = new Set(["active", "trialing"]);

/**
 * The announcement a fee carries on from: the month before was announced
 * and charged at the same price, so this one isn't the first charge.
 */
async function announcedBefore(
  deps: FeeDeps,
  charge: BillingCharge,
): Promise<Date | null> {
  if (!charge.standalone) return null;
  const [before] = await deps.db
    .select()
    .from(billingCharges)
    .where(
      chargeKey({
        ...charge,
        month: previousMonth(charge.month as BillingMonth),
      }),
    );
  return before?.stripeInvoiceId && before.amount === charge.amount
    ? before.noticedAt
    : null;
}

async function hasCard(deps: FeeDeps, workspaceId: string): Promise<boolean> {
  const [row] = await deps.db
    .select({ status: workspaceBilling.subscriptionStatus })
    .from(workspaceBilling)
    .where(
      and(
        eq(workspaceBilling.workspaceId, workspaceId),
        eq(workspaceBilling.livemode, deps.livemode),
      ),
    );
  return PAYING.has(row?.status ?? "");
}

/**
 * Emails the owners that a fee is coming and when, and saves that day. The
 * email job marks the fee announced once one is delivered
 * (confirmFeeNotice): queued isn't sent.
 */
async function sendNotice(
  deps: FeeDeps & { notify: NonNullable<FeeDeps["notify"]> },
  charge: BillingCharge,
  now: Date,
): Promise<void> {
  const month = charge.month as BillingMonth;
  const terms = await billingTermsFor(deps.db, {
    livemode: deps.livemode,
    month,
    defaults: deps.billing,
  });
  const chargeFrom = chargeDateFor(now);
  const card = await hasCard(deps, charge.workspaceId);
  await deps.db.transaction(async (tx) => {
    await tx
      .update(billingCharges)
      .set({ chargeFrom })
      .where(chargeKey(charge));
    await emailOwners(tx, deps.notify, {
      workspaceId: charge.workspaceId,
      details: {
        notice: "upcoming",
        problem: card ? null : "card_needed",
        amount: formatMoney(money(charge.amount, "USD")),
        month: monthName(month),
        locksOn: null,
        pausesOn: null,
        chargedOn: dayName(chargeFrom),
        closedMonth:
          terms?.basis === "mrr" ? monthName(previousMonth(month)) : null,
      },
      announces: {
        workspaceId: charge.workspaceId,
        livemode: charge.livemode,
        month,
      },
      sendWithinMs: SEND_WITHIN_MS,
      now,
    });
  });
}

/**
 * Whether a recorded fee may be charged now: only once the owner's email
 * about it was delivered and the day it gave has come. Announces it if
 * nobody has yet, and again a day later if that email never went out. No
 * email, no charge.
 */
export async function mayCharge(
  deps: FeeDeps,
  charge: BillingCharge,
  now: Date,
): Promise<boolean> {
  if (charge.noticedAt && charge.chargeFrom) return charge.chargeFrom <= now;
  const earlier = await announcedBefore(deps, charge);
  if (earlier) {
    await deps.db
      .update(billingCharges)
      .set({ noticedAt: earlier, chargeFrom: now })
      .where(chargeKey(charge));
    return true;
  }
  const { notify } = deps;
  if (!notify) return false;
  const stillSending =
    charge.chargeFrom &&
    charge.chargeFrom.getTime() > chargeDateFor(now).getTime() - SEND_WITHIN_MS;
  if (!stillSending) await sendNotice({ ...deps, notify }, charge, now);
  return false;
}

/**
 * Announces every recorded monthly fee that isn't yet, card or not: an
 * owner without one hears before it's due too. Free workspaces are left
 * out. One failing doesn't hold up the others.
 */
export async function announceFees(
  deps: FeeDeps,
  input: { now: Date; workspaceId?: string },
): Promise<void> {
  const free = await freeWorkspaceIds(deps.db);
  const waiting = await deps.db
    .select()
    .from(billingCharges)
    .where(
      and(
        eq(billingCharges.livemode, deps.livemode),
        eq(billingCharges.standalone, true),
        isNull(billingCharges.noticedAt),
        isNull(billingCharges.stripeInvoiceId),
        isNull(billingCharges.settledAt),
        input.workspaceId
          ? eq(billingCharges.workspaceId, input.workspaceId)
          : undefined,
      ),
    );
  for (const charge of waiting) {
    if (free.has(charge.workspaceId)) continue;
    try {
      await mayCharge(deps, charge, input.now);
    } catch (error) {
      deps.logger?.error(
        { err: error, workspaceId: charge.workspaceId, month: charge.month },
        "announcing the fee failed; tried again on the next run",
      );
    }
  }
}
