import type { ImportedCustomer } from "@dop/db";
import { MigrationConflict } from "@dop/migrations/records";
import type { Stripe } from "@dop/stripe";
import type { AppDeps } from "../context.ts";

async function retrieveCustomer(stripe: Stripe, id: string) {
  try {
    return await stripe.customers.retrieve(id);
  } catch {
    throw new MigrationConflict(
      "Could not verify this customer in the connected Stripe account. Check the ID and Stripe access, then try again.",
    );
  }
}
export async function verifyCustomerBilling(
  deps: AppDeps,
  row: ImportedCustomer,
  customerId: string,
) {
  const connection = await deps.stripe.connections.findForWorkspace(
    row.workspaceId,
    row.livemode,
  );
  if (connection?.status !== "active")
    throw new MigrationConflict(
      "Connect Stripe in the customer's selected mode first.",
    );
  if (
    row.profile.stripeAccountId &&
    row.profile.stripeAccountId !== connection.stripeAccountId
  )
    throw new MigrationConflict(
      "The source Stripe account differs from the connected account. Complete a separate billing migration first.",
    );
  const stripe = deps.stripe.clientFor(
    await deps.stripe.connections.credential(connection.id),
  );
  const customer = await retrieveCustomer(stripe, customerId);
  if (customer.deleted || customer.livemode !== row.livemode)
    throw new MigrationConflict(
      "Use an existing Stripe customer in the selected account and mode.",
    );
  return { customerId: customer.id, connection };
}
