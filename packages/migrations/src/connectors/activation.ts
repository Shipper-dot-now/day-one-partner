import {
  type Database,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  lockWorkspaceMoney,
  type MigrationConnector,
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
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";
export type BillingVerifier = (
  connectionId: string,
  customerId: string,
) => Promise<{ id: string; livemode: boolean; deleted: boolean }>;
export async function activateConnectorCustomer(
  deps: { db: Database; boss: JobQueue; verifyStripeCustomer: BillingVerifier },
  item: MigrationConnector,
) {
  const [source] = await deps.db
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
    .limit(1);
  if (!source)
    return deps.db.transaction((tx) =>
      enqueueConnector({ tx, boss: deps.boss }, item, {
        phase: "finish",
        cursor: null,
      }),
    );
  if (source.data.kind !== "customer") return;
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
  let issues = source.data.issues;
  if (customer) {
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
      issues = [...new Set([...issues, error.message])];
    }
  } else
    issues = [
      ...issues,
      "This customer needs a destination program and referrer before activation.",
    ];
  await deps.db.transaction(async (tx) => {
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    await tx
      .update(migrationConnectorRecords)
      .set({ issues, destinationId: customer?.id ?? null })
      .where(
        and(
          eq(migrationConnectorRecords.id, source.id),
          eq(migrationConnectorRecords.workspaceId, item.workspaceId),
        ),
      );
    await enqueueConnector({ tx, boss: deps.boss }, current, {
      cursor: source.id,
    });
  });
}
async function verifyAndPrepare(
  deps: { db: Database; verifyStripeCustomer: BillingVerifier },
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
  if (!customer.profile.stripeCustomerId)
    throw new MigrationConflict(
      "The source did not supply a Stripe customer ID. Confirm billing identity in Customer review.",
    );
  const verified = await deps.verifyStripeCustomer(
    item.stripeConnectionId,
    customer.profile.stripeCustomerId,
  );
  if (
    verified.deleted ||
    verified.id !== customer.profile.stripeCustomerId ||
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

async function customerProof(
  tx: Executor,
  item: MigrationConnector,
  customer: ImportedCustomer,
  input: { verifiedId: string; connection: StripeConnection },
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
    billingEvidence: `Source API customer ID verified against Stripe connection ${input.connection.id}.`,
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
