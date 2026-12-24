import {
  type Database,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  lockWorkspaceMoney,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  type StripeConnection,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, asc, eq, gt } from "drizzle-orm";
import { activateCustomer } from "../customer-activation.ts";
import {
  customerIssues,
  customerLifecycleIssues,
  customerRecord,
} from "../customer-status.ts";
import { MigrationConflict } from "../records.ts";
import { SOURCE_ID_EVIDENCE, staleBillingProof } from "../source-customers.ts";
import { customersOf } from "./billing-references.ts";
import { importContext } from "./context.ts";
import { mapLimited } from "./limited.ts";
import { sourceHistory } from "./source-history.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";
import {
  type CustomerEmailFinder,
  NoBillingMatch,
  stripeIdentity,
} from "./stripe-identity.ts";

type ActivationDeps = {
  db: Database;
  boss: JobQueue;
  verifyStripeCustomer: BillingVerifier;
  findStripeCustomerByEmail: CustomerEmailFinder;
};
export type BillingVerifier = (
  connectionId: string,
  customerId: string,
) => Promise<{ id: string; livemode: boolean; deleted: boolean }>;
/** Customers activated per step; Stripe is asked about a few at once. */
const CUSTOMERS_PER_STEP = 10;
const PARALLEL_STRIPE_CHECKS = 4;

export async function activateConnectorCustomer(
  deps: ActivationDeps,
  item: MigrationConnector,
) {
  const sources = await deps.db
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "customer"),
        item.cursor ? gt(migrationConnectorRecords.id, item.cursor) : undefined,
      ),
    )
    .orderBy(asc(migrationConnectorRecords.id))
    .limit(CUSTOMERS_PER_STEP);
  if (!sources.length)
    return deps.db.transaction((tx) =>
      enqueueConnector({ tx, boss: deps.boss }, item, {
        phase: "finish",
        cursor: null,
      }),
    );
  // Each activation takes the workspace's money lock itself, so only the
  // Stripe checks really overlap; money writes still happen one at a time.
  const results = await mapLimited(sources, PARALLEL_STRIPE_CHECKS, (source) =>
    activateOne(deps, item, source),
  );
  await deps.db.transaction(async (tx) => {
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    for (const result of results) {
      if (!result) continue;
      if (result.conflict)
        await recordConflict(
          tx,
          result.conflict.customer,
          result.conflict.message,
        );
      await tx
        .update(migrationConnectorRecords)
        .set({ issues: result.issues, destinationId: result.destinationId })
        .where(
          and(
            eq(migrationConnectorRecords.id, result.id),
            eq(migrationConnectorRecords.workspaceId, item.workspaceId),
          ),
        );
    }
    await enqueueConnector({ tx, boss: deps.boss }, current, {
      cursor: sources.at(-1)?.id ?? null,
    });
  });
}

/** Verifies and activates one source customer; what to record for it. */
async function activateOne(
  deps: ActivationDeps,
  item: MigrationConnector,
  source: MigrationConnectorRecord,
) {
  if (source.data.kind !== "customer") return null;
  const [customer] = await deps.db
    .select()
    .from(importedCustomers)
    .where(
      and(
        customersOf(item),
        eq(importedCustomers.externalId, source.externalId),
      ),
    );
  if (!customer)
    return {
      id: source.id,
      destinationId: null,
      conflict: null,
      issues: [
        ...source.data.issues,
        "This customer needs a destination program and referrer before activation.",
      ],
    };
  let issues = source.data.issues;
  let conflict = null;
  try {
    await verifyAndPrepare(deps, item, customer.id);
    await activateCustomer(deps, {
      workspaceId: item.workspaceId,
      customerId: customer.id,
      userId: item.approvedByUserId ?? item.requestedByUserId,
      revision: customer.revision,
    });
  } catch (error) {
    if (!(error instanceof MigrationConflict)) throw error;
    const waiting = customer.awaitingFirstPayment || customer.noLongerPaying;
    const reasons =
      waiting && error instanceof NoBillingMatch
        ? customerLifecycleIssues(customer)
        : [error.message];
    if (waiting && !(error instanceof NoBillingMatch))
      conflict = { customer, message: error.message };
    issues = [...new Set([...issues, ...reasons])];
  }
  return { id: source.id, destinationId: customer.id, issues, conflict };
}

// In particular, a nonunique email leaves no Stripe ID or label on the
// profile. A later webhook must not be able to pick one of those buyers.
async function recordConflict(
  db: Executor,
  customer: ImportedCustomer,
  message: string,
) {
  await db
    .update(importedCustomers)
    .set({ activationError: message })
    .where(
      and(
        eq(importedCustomers.workspaceId, customer.workspaceId),
        eq(importedCustomers.id, customer.id),
        eq(importedCustomers.revision, customer.revision),
        eq(importedCustomers.activationStatus, "inactive"),
      ),
    );
}

async function verifyAndPrepare(
  deps: ActivationDeps,
  item: MigrationConnector,
  customerId: string,
) {
  const [customer] = await deps.db
    .select()
    .from(importedCustomers)
    .where(and(eq(importedCustomers.id, customerId), customersOf(item)));
  if (!customer || ["active", "queued"].includes(customer.activationStatus))
    return;
  if (
    customer.stripeCustomerId &&
    customer.billingEvidence &&
    customer.termsConfirmed &&
    (customer.referralId || !staleBillingProof(customer))
  )
    return;
  const identity = await stripeIdentity(deps, item, customer);
  const verified = await deps.verifyStripeCustomer(
    item.stripeConnectionId,
    identity.id,
  );
  if (
    verified.deleted ||
    verified.id !== identity.id ||
    verified.livemode !== item.livemode
  )
    throw new MigrationConflict(
      "This source customer does not match the connected Stripe account and mode.",
    );
  const issues = await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, item.workspaceId);
    const connection = await checkAuthority(tx, item);
    await importContext(tx, item, customer.profile.campaign ?? "");
    if (
      customer.profile.stripeAccountId &&
      customer.profile.stripeAccountId !== connection.stripeAccountId
    )
      throw new MigrationConflict(
        "This customer belongs to a different Stripe account.",
      );
    const { duration } = await customerRecord(
      tx,
      customer.workspaceId,
      customer.id,
    );
    const patch = await customerProof(tx, item, customer, {
      verifiedId: verified.id,
      matchedBy: identity.matchedBy,
      connection,
    });
    const pendingIssues = customerIssues({ ...customer, ...patch }, duration);
    await tx
      .update(importedCustomers)
      .set(patch)
      .where(
        and(
          eq(importedCustomers.id, customer.id),
          eq(importedCustomers.workspaceId, item.workspaceId),
          eq(importedCustomers.revision, customer.revision),
        ),
      );
    return pendingIssues;
  });
  if (issues.length) throw new MigrationConflict(issues.join(" "));
}

const billingEvidence = {
  id: (connectionId: string) => `${SOURCE_ID_EVIDENCE}${connectionId}.`,
  billing_reference: (connectionId: string) =>
    `The only Stripe customer whose billing tool labelled it with the source's customer ID, verified against Stripe connection ${connectionId}.`,
  email: (connectionId: string) =>
    `The only Stripe customer with the source customer's email, verified against Stripe connection ${connectionId}.`,
};

async function customerProof(
  tx: Executor,
  item: MigrationConnector,
  customer: ImportedCustomer,
  input: {
    verifiedId: string;
    matchedBy: "id" | "billing_reference" | "email";
    connection: StripeConnection;
  },
) {
  const patch = {
    stripeCustomerId: input.verifiedId,
    stripeAccountId: input.connection.stripeAccountId,
    billingEvidence: billingEvidence[input.matchedBy](input.connection.id),
    ...(customer.historyKnown
      ? {}
      : await sourceHistory(tx, item, {
          externalId: customer.externalId,
          programKey: customer.profile.campaign ?? "",
        })),
    termsConfirmed: true,
    reviewedByUserId: item.approvedByUserId,
    updatedAt: new Date(),
  };

  return patch;
}
