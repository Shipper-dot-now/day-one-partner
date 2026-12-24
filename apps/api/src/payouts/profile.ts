import {
  affiliates,
  type Database,
  organization,
  payoutProfiles,
  payouts,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { PayoutProfileJson, ReceivedPayoutJson } from "./json.ts";

type Profile = z.infer<typeof PayoutProfileJson>;

/** Where the person said they want to be paid; null until they have. */
export async function payoutProfileOf(
  db: Database,
  userId: string,
): Promise<Profile | null> {
  const [profile] = await db
    .select({
      method: payoutProfiles.method,
      email: payoutProfiles.email,
      accountName: payoutProfiles.accountName,
    })
    .from(payoutProfiles)
    .where(
      and(
        eq(payoutProfiles.userId, userId),
        isNotNull(payoutProfiles.confirmedAt),
      ),
    );
  return profile ?? null;
}

/**
 * Saves where the promoter wants to be paid. Payouts already in a batch
 * keep the details they were made with. Only for the person themselves,
 * signed in: every company they share with pays them here.
 */
export async function savePayoutProfile(
  db: Database,
  userId: string,
  profile: Profile,
): Promise<Profile> {
  const values = {
    method: profile.method,
    email: profile.email.toLowerCase(),
    accountName: profile.accountName,
  };
  const saved = { ...values, confirmedAt: new Date() };
  await db
    .insert(payoutProfiles)
    .values({ userId, ...saved })
    .onConflictDoUpdate({ target: payoutProfiles.userId, set: saved });
  return values;
}

/** Payments the promoter has received, newest first, across programs. */
export async function receivedPayouts(
  db: Database,
  input: {
    userId: string;
    livemode: boolean;
    limit: number;
    /** Only this company's payments. */
    workspaceId?: string;
  },
): Promise<z.infer<typeof ReceivedPayoutJson>[]> {
  const rows = await db
    .select({ payout: payouts, companyName: organization.name })
    .from(payouts)
    .innerJoin(affiliates, eq(affiliates.id, payouts.affiliateId))
    .innerJoin(organization, eq(organization.id, payouts.workspaceId))
    .where(
      and(
        eq(affiliates.userId, input.userId),
        eq(payouts.livemode, input.livemode),
        eq(payouts.status, "paid"),
        input.workspaceId
          ? eq(payouts.workspaceId, input.workspaceId)
          : undefined,
      ),
    )
    .orderBy(desc(payouts.paidAt), desc(payouts.id))
    .limit(input.limit);
  return rows.flatMap(({ payout, companyName }) =>
    payout.paidAt
      ? [
          {
            id: payout.id,
            companyName,
            amount: {
              amount: payout.amount.toString(),
              currency: payout.currency,
            },
            method: payout.method,
            paidAt: payout.paidAt.toISOString(),
          },
        ]
      : [],
  );
}
