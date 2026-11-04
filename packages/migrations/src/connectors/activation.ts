import {
  type Database,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  lockWorkspaceMoney,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  programs,
  type StripeConnection,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { activateCustomer } from "../customer-activation.ts";
import { customerIssues } from "../customer-status.ts";
import { MigrationConflict } from "../records.ts";
import { importContext } from "./context.ts";
import { mapLimited } from "./limited.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";
import { type CustomerEmailFinder, stripeIdentity } from "./stripe-identity.ts";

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
        eq(importedCustomers.workspaceId, item.workspaceId),
        eq(importedCustomers.source, item.source),
        eq(importedCustomers.sourceAccount, item.sourceAccount ?? ""),
        eq(importedCustomers.externalId, source.externalId),
      ),
    );
  if (!customer)
    return {
      id: source.id,
      destinationId: null,
      issues: [
        ...source.data.issues,
        "This customer needs a destination program and referrer before activation.",
      ],
    };
  let issues = source.data.issues;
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
    // Not paying at the source (never paid, or cancelled) and not in Stripe:
    // nothing to review, only to wait for. One who is in Stripe is linked
    // like anyone else.
    if (!customer.awaitingFirstPayment && !customer.noLongerPaying)
      issues = [...new Set([...issues, error.message])];
  }
  return { id: source.id, destinationId: customer.id, issues };
}

async function verifyAndPrepare(
  deps: ActivationDeps,
  item: MigrationConnector,
  customerId: string,
) {
  const [customer] = await deps.db
    .select()
    .from(importedCustomers)
    .where(
      and(
        eq(importedCustomers.id, customerId),
        eq(importedCustomers.workspaceId, item.workspaceId),
      ),
    );
  if (!customer || ["active", "queued"].includes(customer.activationStatus))
    return;
  if (
    customer.stripeCustomerId &&
    customer.billingEvidence &&
    customer.termsConfirmed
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
    const [program] = await tx
      .select()
      .from(programs)
      .where(
        and(
          eq(programs.id, customer.programId),
          eq(programs.workspaceId, item.workspaceId),
        ),
      );
    const patch = await customerProof(tx, item, customer, {
      verifiedId: verified.id,
      matchedBy: identity.matchedBy,
      connection,
    });
    const pendingIssues = customerIssues(
      { ...customer, ...patch },
      program?.commissionDuration ?? "once",
    );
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

async function sourceHistory(
  tx: Executor,
  item: MigrationConnector,
  customer: ImportedCustomer,
) {
  const historyScope = and(
    eq(migrationConnectorRecords.connectorId, item.id),
    eq(migrationConnectorRecords.kind, "commission"),
    eq(migrationConnectorRecords.programKey, customer.profile.campaign ?? ""),
    sql`${migrationConnectorRecords.data}->>'customerId' = ${customer.externalId}`,
    sql`(${migrationConnectorRecords.data}->>'paidAt' is null or (${migrationConnectorRecords.data}->>'paidAt')::timestamptz <= ${item.cutoverAt?.toISOString()})`,
  );
  const [history] = await tx
    .select({
      count: sql<number>`count(distinct ${migrationConnectorRecords.data}->>'paymentId')::integer`,
      first: sql<
        string | null
      >`min((${migrationConnectorRecords.data}->>'paidAt')::timestamptz)::text`,
      uncertain: sql<number>`count(*) filter (where ${migrationConnectorRecords.data}->>'countsForHistory' is distinct from 'true' or ${migrationConnectorRecords.data}->>'paymentId' is null or ${migrationConnectorRecords.data}->>'paidAt' is null)::integer`,
    })
    .from(migrationConnectorRecords)
    .where(historyScope);

  return history;
}

const billingEvidence = {
  id: (connectionId: string) =>
    `Source API customer ID verified against Stripe connection ${connectionId}.`,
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
  const history = await sourceHistory(tx, item, customer);
  const [invalid] = await tx
    .select({ id: migrationConnectorRecords.id })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "configuration"),
        sql`${migrationConnectorRecords.externalId} like 'invalid:commission%'`,
      ),
    )
    .limit(1);
  const known =
    item.source === "rewardful" && history?.uncertain === 0 && !invalid;
  const patch = {
    stripeCustomerId: input.verifiedId,
    stripeAccountId: input.connection.stripeAccountId,
    billingEvidence: billingEvidence[input.matchedBy](input.connection.id),
    historyKnown: known,
    commissionedPayments: known ? history.count : null,
    firstPaidAt: known && history.first ? new Date(history.first) : null,
    historyEvidence: known
      ? "Complete source API commission history, deduplicated by payment ID."
      : null,
    termsConfirmed: true,
    reviewedByUserId: item.approvedByUserId,
    updatedAt: new Date(),
  };

  return patch;
}
