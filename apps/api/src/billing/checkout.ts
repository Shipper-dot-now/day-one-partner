import {
  type Database,
  organization,
  problemSinceAfter,
  workspaceBilling,
} from "@dop/db";
import { type JobQueue, queueBillingResume, transactionDb } from "@dop/queue";
import {
  createBillingCheckout,
  createBillingCustomer,
  createBillingPortal,
  finishedBillingCheckout,
  refuseBlockedCountry,
  type Stripe,
  setBillingCountry,
  stripeErrorKind,
} from "@dop/stripe";
import { and, eq, isNull, lte, or } from "drizzle-orm";
import { billingRowOf } from "./status.ts";

type Scope = { workspaceId: string; livemode: boolean };

/**
 * The workspace's customer in our Stripe account, created on first use.
 * Stripe's idempotency key and our unique row make a retry or a double
 * click end with the same single customer.
 */
async function customerFor(
  db: Database,
  stripe: Stripe,
  input: Scope & { email: string; country: string },
): Promise<string> {
  const existing = await billingRowOf(db, input);
  if (existing) {
    const customerId = existing.stripeCustomerId;
    await setBillingCountry(stripe, { customerId, country: input.country });
    await db
      .update(workspaceBilling)
      .set({ billingCountry: input.country })
      .where(eq(workspaceBilling.stripeCustomerId, customerId));
    return customerId;
  }
  const [workspace] = await db
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, input.workspaceId));
  if (!workspace) throw new Error("Workspace missing");
  const customerId = await createBillingCustomer(stripe, {
    workspaceId: input.workspaceId,
    name: workspace.name,
    email: input.email,
    country: input.country,
  });
  await db
    .insert(workspaceBilling)
    .values({
      workspaceId: input.workspaceId,
      livemode: input.livemode,
      stripeCustomerId: customerId,
      billingCountry: input.country,
    })
    .onConflictDoNothing();
  const saved = await billingRowOf(db, input);
  if (!saved) throw new Error("Workspace billing row missing");
  return saved.stripeCustomerId;
}

/** Subscription states that have ended: only then may another start. */
const ENDED = new Set(["canceled", "incomplete_expired"]);
const PAYING = new Set(["active", "trialing"]);

/**
 * A Stripe Checkout page that subscribes the workspace to our plan, or
 * null while it already has a subscription that hasn't ended: a second
 * one would charge it twice.
 */
export async function startCheckout(
  db: Database,
  stripe: Stripe,
  input: Scope & {
    email: string;
    /** The billing country, one we can bill. */
    country: string;
    priceId: string;
    returnUrl: string;
  },
): Promise<string | null> {
  const existing = await billingRowOf(db, input);
  if (
    existing?.stripeSubscriptionId &&
    !ENDED.has(existing.subscriptionStatus ?? "")
  ) {
    return null;
  }
  const customerId = await customerFor(db, stripe, input);
  const now = new Date();
  return createBillingCheckout(stripe, {
    workspaceId: input.workspaceId,
    customerId,
    priceId: input.priceId,
    // Stripe fills in the session, which the dashboard confirms on return.
    successUrl: `${input.returnUrl}?checkout={CHECKOUT_SESSION_ID}`,
    cancelUrl: input.returnUrl,
    renewsFrom: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1)),
  });
}

/** Stripe's billing portal, once the workspace is our customer. */
export async function openPortal(
  db: Database,
  stripe: Stripe,
  input: Scope & { returnUrl: string },
): Promise<string | null> {
  const row = await billingRowOf(db, input);
  if (!row) return null;
  return createBillingPortal(stripe, {
    customerId: row.stripeCustomerId,
    returnUrl: input.returnUrl,
  });
}

/**
 * Records the subscription a finished Checkout started, read from Stripe
 * as the owner comes back, so the workspace unlocks at once rather than
 * when the webhook lands. Only a session for this workspace and its own
 * customer counts, and only for the subscription it already follows, or
 * one that's paying in place of one that ended: an old Checkout opened
 * again never swaps out a live subscription. The webhook's later events
 * still apply on top, and an older one never undoes this. A billing
 * country changed on Stripe's page to one we can't bill is refused.
 */
export async function confirmCheckout(
  db: Database,
  stripe: Stripe,
  input: Scope & { sessionId: string; boss: JobQueue },
): Promise<"recorded" | "not_finished" | "refused"> {
  const row = await billingRowOf(db, input);
  if (!row) return "not_finished";
  // Whole seconds, like Stripe's event times: an event from the same
  // second, which may be newer than this read, still applies on top.
  const readAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  const finished = await finishedBillingCheckout(stripe, input.sessionId).catch(
    (error: unknown) => {
      if (stripeErrorKind(error) === "resource_missing") return null;
      throw error;
    },
  );
  if (
    finished?.workspaceId !== input.workspaceId ||
    finished.customerId !== row.stripeCustomerId
  ) {
    return "not_finished";
  }
  const { subscription } = finished;
  if (
    await refuseBlockedCountry(db, stripe, {
      workspaceId: input.workspaceId,
      livemode: input.livemode,
      subscriptionId: subscription.subscriptionId,
      now: new Date(),
    })
  ) {
    return "refused";
  }
  const follows =
    !row.stripeSubscriptionId ||
    row.stripeSubscriptionId === subscription.subscriptionId ||
    (ENDED.has(row.subscriptionStatus ?? "") &&
      PAYING.has(subscription.status));
  if (!follows) return "not_finished";
  await db.transaction(async (tx) => {
    await tx
      .update(workspaceBilling)
      .set({
        stripeSubscriptionId: subscription.subscriptionId,
        subscriptionStatus: subscription.status,
        problemSince: problemSinceAfter(subscription.status, readAt),
        currentPeriodEnd: subscription.currentPeriodEnd,
        ...(subscription.priceId && { stripePriceId: subscription.priceId }),
        subscriptionEventAt: readAt,
      })
      .where(
        and(
          eq(workspaceBilling.workspaceId, input.workspaceId),
          eq(workspaceBilling.livemode, input.livemode),
          eq(workspaceBilling.stripeCustomerId, row.stripeCustomerId),
          or(
            isNull(workspaceBilling.subscriptionEventAt),
            lte(workspaceBilling.subscriptionEventAt, readAt),
          ),
        ),
      );
    // A card that pays: any sales held while it was paused are credited
    // straight away.
    if (PAYING.has(subscription.status)) {
      await queueBillingResume(input.boss, input.workspaceId, {
        db: transactionDb(tx),
      });
    }
  });
  return "recorded";
}
