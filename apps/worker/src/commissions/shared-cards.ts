import { commissions, customerCards, type Executor, referrals } from "@dop/db";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { EventContext } from "../stripe-events/context.ts";

export const SHARED_CARD =
  "The customer paid with the same card as another customer this affiliate referred, which usually means one person posing as several customers.";

const Charge = z.object({
  customer: z.string().nullish(),
  payment_method_details: z
    .object({
      card: z.object({ fingerprint: z.string().nullish() }).nullish(),
    })
    .nullish(),
});

type Scope = { workspaceId: string; livemode: boolean };

/**
 * The customers referred by the same affiliate as one who paid with the
 * same card as another of that affiliate's customers: by affiliate.
 */
async function sharedCardCustomers(
  db: Executor,
  scope: Scope & { cardHash: string },
) {
  const holders = db
    .select({ customer: customerCards.stripeCustomerId })
    .from(customerCards)
    .where(
      and(
        eq(customerCards.workspaceId, scope.workspaceId),
        eq(customerCards.livemode, scope.livemode),
        eq(customerCards.cardHash, scope.cardHash),
      ),
    );
  const rows = await db
    .select({
      affiliateId: referrals.affiliateId,
      referralIds: sql<string[]>`array_agg(${referrals.id})`,
    })
    .from(referrals)
    .where(
      and(
        eq(referrals.workspaceId, scope.workspaceId),
        eq(referrals.livemode, scope.livemode),
        inArray(referrals.stripeCustomerId, holders),
      ),
    )
    .groupBy(referrals.affiliateId)
    .having(sql`count(distinct ${referrals.stripeCustomerId}) > 1`);
  return rows.flatMap((row) => row.referralIds);
}

/**
 * Records the card a Stripe charge was paid with. When it's a card another
 * customer of the same affiliate also paid with, every one of those
 * customers' commissions still in their hold period is held for review,
 * whichever payment came first. One already due is left: it may be in a
 * payout.
 */
export async function recordCard({
  db,
  event,
  workspaceId,
  hashIp,
  now,
}: EventContext): Promise<void> {
  if (!workspaceId) return;
  const parsed = Charge.safeParse(
    (event.payload as { data?: { object?: unknown } }).data?.object,
  );
  const customer = parsed.data?.customer;
  const fingerprint = parsed.data?.payment_method_details?.card?.fingerprint;
  if (!customer || !fingerprint) return;
  const scope = { workspaceId, livemode: event.livemode };
  const cardHash = hashIp(`card:${fingerprint}`);
  await db
    .insert(customerCards)
    .values({ ...scope, stripeCustomerId: customer, cardHash })
    .onConflictDoNothing();
  const shared = await sharedCardCustomers(db, { ...scope, cardHash });
  if (shared.length === 0) return;
  await db
    .update(commissions)
    .set({ review: "held", reviewReason: SHARED_CARD })
    .where(
      and(
        eq(commissions.workspaceId, workspaceId),
        inArray(commissions.referralId, shared),
        eq(commissions.review, "clear"),
        gt(commissions.dueAt, now),
      ),
    );
}

/**
 * Whether a customer paid with a card another customer of the same
 * affiliate also used: for a commission earned after the cards are known.
 */
export async function sharesCard(
  db: Executor,
  input: Scope & { affiliateId: string; stripeCustomerId: string | null },
): Promise<boolean> {
  if (!input.stripeCustomerId) return false;
  const cards = await db
    .select({ cardHash: customerCards.cardHash })
    .from(customerCards)
    .where(
      and(
        eq(customerCards.workspaceId, input.workspaceId),
        eq(customerCards.livemode, input.livemode),
        eq(customerCards.stripeCustomerId, input.stripeCustomerId),
      ),
    );
  for (const { cardHash } of cards) {
    const ids = await sharedCardCustomers(db, { ...input, cardHash });
    if (ids.length === 0) continue;
    const [mine] = await db
      .select({ id: referrals.id })
      .from(referrals)
      .where(
        and(
          inArray(referrals.id, ids),
          eq(referrals.affiliateId, input.affiliateId),
        ),
      )
      .limit(1);
    if (mine) return true;
  }
  return false;
}
