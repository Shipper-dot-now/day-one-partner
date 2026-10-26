import {
  affiliates,
  type Database,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  lockWorkspaceMoney,
  programs,
  referrals,
  stripeConnections,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq } from "drizzle-orm";
import { customerIssues } from "./customer-status.ts";
import { MigrationConflict } from "./records.ts";
import { MigrationNotFound } from "./upload-store.ts";

export function activateCustomer(
  deps: { db: Database; boss: JobQueue },
  input: {
    workspaceId: string;
    customerId: string;
    userId: string;
    revision: number;
  },
) {
  return deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    const [row] = await tx
      .select()
      .from(importedCustomers)
      .where(
        and(
          eq(importedCustomers.id, input.customerId),
          eq(importedCustomers.workspaceId, input.workspaceId),
        ),
      )
      .for("update");
    if (!row) throw new MigrationNotFound("Customer import not found.");
    if (row.revision !== input.revision)
      throw new MigrationConflict(
        "This customer changed. Review it again before activation.",
      );
    if (["active", "queued"].includes(row.activationStatus)) return;
    const identity = await activationIdentity(tx, row);
    let referralId = row.referralId;
    if (!referralId) {
      const [created] = await tx
        .insert(referrals)
        .values({
          workspaceId: input.workspaceId,
          programId: row.programId,
          affiliateId: identity.affiliateId,
          livemode: row.livemode,
          stripeCustomerId: identity.stripeCustomerId,
          source: "import",
          createdAt: identity.referredAt,
          importedCutoverAt: row.cutoverAt,
          importedHistoryKnown: row.historyKnown,
          importedActivationReady: false,
          importedCommissioned: row.commissionedPayments ?? 0,
          importedFirstPaidAt: row.firstPaidAt,
        })
        .onConflictDoNothing()
        .returning();
      if (!created)
        throw new MigrationConflict(
          "This Stripe customer already has attribution. Existing referrals are never overwritten.",
        );
      referralId = created.id;
    }
    const step = row.catchupStep + 1;
    await tx
      .update(importedCustomers)
      .set({
        referralId,
        activationStatus: "queued",
        activationError: null,
        activatedByUserId: input.userId,
        catchupStep: step,
        catchupWatermark: row.catchupWatermark ?? new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(importedCustomers.id, row.id),
          eq(importedCustomers.workspaceId, input.workspaceId),
        ),
      );
    const job = await deps.boss.send(
      jobs.migrationCustomerActivation.name,
      { customerId: row.id, step },
      { db: transactionDb(tx) },
    );
    if (!job) throw new Error("Could not queue customer activation");
  });
}

async function activationIdentity(tx: Executor, row: ImportedCustomer) {
  const [program] = await tx
    .select()
    .from(programs)
    .where(
      and(
        eq(programs.id, row.programId),
        eq(programs.workspaceId, row.workspaceId),
      ),
    );
  const [affiliate] = await tx
    .select()
    .from(affiliates)
    .where(
      and(
        eq(
          affiliates.id,
          row.affiliateId ?? "00000000-0000-0000-0000-000000000000",
        ),
        eq(affiliates.workspaceId, row.workspaceId),
        eq(affiliates.programId, row.programId),
      ),
    );
  const [connection] = await tx
    .select()
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.workspaceId, row.workspaceId),
        eq(stripeConnections.livemode, row.livemode),
        eq(stripeConnections.status, "active"),
        eq(stripeConnections.stripeAccountId, row.stripeAccountId ?? ""),
      ),
    );
  const issues = customerIssues(
    row,
    program?.commissionDuration ?? "once",
    affiliate?.status === "approved",
  );
  if (!connection)
    issues.push("The verified Stripe connection must still be active.");
  if (row.cutoverAt > new Date())
    issues.push("Wait until the cutover time before activation.");
  if (issues.length) throw new MigrationConflict(issues.join(" "));
  if (!affiliate || !row.profile.referredAt || !row.stripeCustomerId)
    throw new MigrationConflict("Customer identity is incomplete.");

  return {
    affiliateId: affiliate.id,
    referredAt: new Date(row.profile.referredAt),
    stripeCustomerId: row.stripeCustomerId,
  };
}
