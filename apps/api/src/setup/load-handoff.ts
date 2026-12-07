import { type HandoffFacts, OLD_PLATFORM_KEYS } from "@dop/core";
import { clicks, type Database, providerEvents, referrals } from "@dop/db";
import { and, count, desc, eq, gt, inArray, max, sql } from "drizzle-orm";

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;
/** Recent Stripe objects looked at for another platform's keys. */
const RECENT_OBJECTS = 200;

/** Ways a customer is credited from what the company's site passes on. */
const PASSED_ON = [
  "checkout",
  "customer_metadata",
  "subscription_metadata",
  "promotion_code",
  "signup",
] as const;

/** Stripe objects a checkout integration puts its referral on. */
const CARRIERS = [
  "checkout.session.completed",
  "customer.created",
  "customer.subscription.created",
];

/** Other platforms' keys on the workspace's recent Stripe objects. */
async function oldPlatformKeys(
  db: Database,
  input: { workspaceId: string; livemode: boolean },
): Promise<HandoffFacts["oldPlatformKeys"]> {
  const recent = db
    .select({ payload: providerEvents.payload })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, input.workspaceId),
        eq(providerEvents.livemode, input.livemode),
        eq(providerEvents.provider, "stripe"),
        inArray(providerEvents.type, CARRIERS),
        gt(
          providerEvents.receivedAt,
          new Date(Date.now() - WINDOW_DAYS * DAY_MS),
        ),
      ),
    )
    .orderBy(desc(providerEvents.receivedAt))
    .limit(RECENT_OBJECTS)
    .as("recent");
  const metadata = sql`${recent.payload} -> 'data' -> 'object' -> 'metadata'`;
  const keys = await db
    .selectDistinct({
      key: sql<string>`jsonb_object_keys(case when jsonb_typeof(${metadata}) = 'object' then ${metadata} else '{}'::jsonb end)`,
    })
    .from(recent);
  return keys
    .map(({ key }) => ({ key, platform: OLD_PLATFORM_KEYS[key] }))
    .filter(
      (found): found is { key: string; platform: string } =>
        found.platform !== undefined,
    );
}

/**
 * Whether referred visitors are becoming credited customers: clicks and
 * customers credited from what the site passes on, in the last 30 days.
 */
export async function loadHandoffFacts(
  db: Database,
  input: { workspaceId: string; livemode: boolean; now: Date },
): Promise<HandoffFacts> {
  const from = new Date(input.now.getTime() - WINDOW_DAYS * DAY_MS);
  const [[recentClicks], [credited], keys] = await Promise.all([
    db
      .select({ total: count() })
      .from(clicks)
      .where(
        and(
          eq(clicks.workspaceId, input.workspaceId),
          gt(clicks.createdAt, from),
        ),
      ),
    db
      .select({ total: count(), lastAt: max(referrals.createdAt) })
      .from(referrals)
      .where(
        and(
          eq(referrals.workspaceId, input.workspaceId),
          eq(referrals.livemode, input.livemode),
          inArray(referrals.source, [...PASSED_ON]),
          gt(referrals.createdAt, from),
        ),
      ),
    oldPlatformKeys(db, input),
  ]);
  return {
    clicks: recentClicks?.total ?? 0,
    credited: credited?.total ?? 0,
    lastCreditedAt: credited?.lastAt ?? null,
    oldPlatformKeys: keys,
  };
}
