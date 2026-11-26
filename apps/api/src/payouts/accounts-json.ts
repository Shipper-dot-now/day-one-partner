import { billingMonth } from "@dop/core";
import {
  type Executor,
  type PayoutAccount,
  type PayoutSchedule,
  payoutSchedules,
} from "@dop/db";
import { findPayoutAccount } from "@dop/payouts";
import { z } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";

export const PayoutAccountJson = z
  .object({
    provider: z.enum(["paypal"]),
    /** PayPal's id for the app. */
    accountId: z.string(),
    livemode: z.boolean(),
    status: z.enum(["active", "revoked"]),
    revocationReason: z
      .enum(["disconnected", "credentials_rejected"])
      .nullable(),
    connectedAt: z.iso.datetime(),
  })
  .openapi("PayoutAccount");

export const AutomaticPayoutsJson = z
  .object({
    /** Off where this install doesn't offer automatic payouts yet. */
    available: z.boolean(),
    paypal: z.object({
      account: z.union([PayoutAccountJson, z.null()]),
      /** Live credentials in production; sandbox ones everywhere else. */
      livemode: z.boolean(),
      /** Where the company creates the REST app whose credentials we need. */
      createAppUrl: z.url(),
    }),
    schedule: z
      .object({
        dayOfMonth: z.number().int(),
        /** The next day it runs (UTC date). */
        nextRunOn: z.iso.date(),
      })
      .nullable(),
  })
  .openapi("AutomaticPayouts");

export function payoutAccountToJson(
  account: PayoutAccount,
): z.infer<typeof PayoutAccountJson> {
  return {
    provider: "paypal",
    accountId: account.accountId,
    livemode: account.livemode,
    status: account.status,
    revocationReason: account.revocationReason,
    connectedAt: account.connectedAt.toISOString(),
  };
}

/** The schedule's next run: this month's day unless it ran already. */
function nextRunOn(schedule: PayoutSchedule, now: Date): string {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const ranThisMonth = schedule.lastRunMonth === billingMonth(now);
  const day = new Date(
    Date.UTC(year, ranThisMonth ? month + 1 : month, schedule.dayOfMonth),
  );
  // A day already past runs on the next hourly check.
  const next = day < now && !ranThisMonth ? now : day;
  return next.toISOString().slice(0, 10);
}

/** What the Payouts page shows about automatic payouts. */
export async function automaticPayouts(
  db: Executor,
  input: { workspaceId: string; livemode: boolean; available: boolean },
): Promise<z.infer<typeof AutomaticPayoutsJson>> {
  const account = await findPayoutAccount(db, {
    ...input,
    provider: "paypal",
  });
  const [schedule] = await db
    .select()
    .from(payoutSchedules)
    .where(
      and(
        eq(payoutSchedules.workspaceId, input.workspaceId),
        eq(payoutSchedules.livemode, input.livemode),
      ),
    );
  return {
    available: input.available,
    paypal: {
      account: account ? payoutAccountToJson(account) : null,
      livemode: input.livemode,
      createAppUrl: `https://developer.paypal.com/dashboard/applications/${input.livemode ? "live" : "sandbox"}`,
    },
    schedule: schedule
      ? {
          dayOfMonth: schedule.dayOfMonth,
          nextRunOn: nextRunOn(schedule, new Date()),
        }
      : null,
  };
}
