import {
  type Affiliate,
  affiliates,
  type Executor,
  lockWorkspaceMoney,
  type Referral,
  referrals,
  stripeConnections,
  user,
} from "@dop/db";
import { type Stripe, stripeErrorKind } from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import type { AppDeps } from "../context.ts";

export type CreditScope = {
  workspaceId: string;
  affiliateId: string;
  livemode: boolean;
  stripeCustomerId: string;
  userId: string;
};

type Owner = { affiliateId: string; name: string; email: string };

export type CreditFailure =
  | {
      error:
        | "affiliate_not_found"
        | "affiliate_not_approved"
        | "stripe_not_connected"
        | "stripe_customer_not_found"
        | "stripe_customer_unreadable"
        | "stripe_connection_changed";
    }
  | { error: "customer_already_referred"; owner: Owner };

export type CreditResult = { referral: Referral } | CreditFailure;

/** The approved affiliate, or why the customer can't be credited to them. */
async function affiliateFor(
  db: Executor,
  scope: CreditScope,
  lock: boolean,
): Promise<{ affiliate: Affiliate } | CreditFailure> {
  const query = db
    .select()
    .from(affiliates)
    .where(
      and(
        eq(affiliates.id, scope.affiliateId),
        eq(affiliates.workspaceId, scope.workspaceId),
      ),
    );
  const [affiliate] = lock ? await query.for("update") : await query;
  if (!affiliate) return { error: "affiliate_not_found" };
  if (affiliate.status !== "approved")
    return { error: "affiliate_not_approved" };
  return { affiliate };
}

/** Whoever the customer is already credited to in this workspace and mode. */
async function currentOwner(
  db: Executor,
  scope: CreditScope,
): Promise<Owner | null> {
  const [owner] = await db
    .select({
      affiliateId: referrals.affiliateId,
      name: user.name,
      email: user.email,
    })
    .from(referrals)
    .innerJoin(affiliates, eq(affiliates.id, referrals.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(
      and(
        eq(referrals.workspaceId, scope.workspaceId),
        eq(referrals.livemode, scope.livemode),
        eq(referrals.stripeCustomerId, scope.stripeCustomerId),
      ),
    );
  return owner ?? null;
}

/** Whether the customer exists, undeleted, in the connected account's mode. */
async function verifyCustomer(
  stripe: Stripe,
  scope: CreditScope,
): Promise<CreditFailure | null> {
  try {
    const customer = await stripe.customers.retrieve(scope.stripeCustomerId);
    if (customer.deleted || customer.livemode !== scope.livemode)
      return { error: "stripe_customer_not_found" };
    return null;
  } catch (error) {
    const kind = stripeErrorKind(error);
    if (kind === "resource_missing")
      return { error: "stripe_customer_not_found" };
    if (kind === "permission") return { error: "stripe_customer_unreadable" };
    throw error;
  }
}

/** Checks that need no Stripe call, so a doomed request never makes one. */
async function precheck(
  db: Executor,
  scope: CreditScope,
): Promise<CreditFailure | null> {
  const found = await affiliateFor(db, scope, false);
  if ("error" in found) return found;
  const owner = await currentOwner(db, scope);
  return owner ? { error: "customer_already_referred", owner } : null;
}

/**
 * Credits a Stripe customer to an affiliate by hand: the customer's
 * payments from now on earn the affiliate commission, never earlier ones
 * (the old platform may already have paid for those). The customer must
 * exist in the workspace's connected Stripe account, and a customer
 * already credited to someone stays with them.
 */
export async function creditCustomer(
  deps: AppDeps,
  scope: CreditScope,
): Promise<CreditResult> {
  const refused = await precheck(deps.db, scope);
  if (refused) return refused;
  const connection = await deps.stripe.connections.findForWorkspace(
    scope.workspaceId,
    scope.livemode,
  );
  if (connection?.status !== "active") return { error: "stripe_not_connected" };
  const stripe = deps.stripe.clientFor(
    await deps.stripe.connections.credential(connection.id),
  );
  const missing = await verifyCustomer(stripe, scope);
  if (missing) return missing;
  return deps.db.transaction(async (tx) => {
    // Referrals are money: earning reads them under the same lock.
    await lockWorkspaceMoney(tx, scope.workspaceId);
    const found = await affiliateFor(tx, scope, true);
    if ("error" in found) return found;
    const [current] = await tx
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.id, connection.id))
      .for("update");
    if (
      current?.status !== "active" ||
      current.stripeAccountId !== connection.stripeAccountId
    )
      return { error: "stripe_connection_changed" };
    return insertReferral(tx, scope, found.affiliate);
  });
}

async function insertReferral(
  tx: Executor,
  scope: CreditScope,
  affiliate: Affiliate,
): Promise<CreditResult> {
  const [referral] = await tx
    .insert(referrals)
    .values({
      workspaceId: scope.workspaceId,
      programId: affiliate.programId,
      affiliateId: affiliate.id,
      livemode: scope.livemode,
      stripeCustomerId: scope.stripeCustomerId,
      source: "manual",
      creditedByUserId: scope.userId,
      // Rounded up to the second Stripe times payments in, so a payment
      // made in the same second as the credit doesn't count.
      referredAt: new Date(Math.ceil(Date.now() / 1000) * 1000),
    })
    .onConflictDoNothing()
    .returning();
  if (referral) return { referral };
  const owner = await currentOwner(tx, scope);
  if (!owner) throw new Error("The customer's referral can't be read");
  return { error: "customer_already_referred", owner };
}
