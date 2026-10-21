import { type Database, organization, workspaceBilling } from "@dop/db";
import {
  createBillingCheckout,
  createBillingCustomer,
  createBillingPortal,
  type Stripe,
} from "@dop/stripe";
import { eq } from "drizzle-orm";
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
  input: Scope & { email: string },
): Promise<string> {
  const existing = await billingRowOf(db, input);
  if (existing) return existing.stripeCustomerId;
  const [workspace] = await db
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, input.workspaceId));
  if (!workspace) throw new Error("Workspace missing");
  const customerId = await createBillingCustomer(stripe, {
    workspaceId: input.workspaceId,
    name: workspace.name,
    email: input.email,
  });
  await db
    .insert(workspaceBilling)
    .values({
      workspaceId: input.workspaceId,
      livemode: input.livemode,
      stripeCustomerId: customerId,
    })
    .onConflictDoNothing();
  const saved = await billingRowOf(db, input);
  if (!saved) throw new Error("Workspace billing row missing");
  return saved.stripeCustomerId;
}

/** A Stripe Checkout page that subscribes the workspace to our plan. */
export async function startCheckout(
  db: Database,
  stripe: Stripe,
  input: Scope & { email: string; priceId: string; returnUrl: string },
): Promise<string> {
  const customerId = await customerFor(db, stripe, input);
  return createBillingCheckout(stripe, {
    workspaceId: input.workspaceId,
    customerId,
    priceId: input.priceId,
    successUrl: `${input.returnUrl}?checkout=done`,
    cancelUrl: input.returnUrl,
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
