import {
  affiliates,
  type Database,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  member,
  programs,
  stripeConnections,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import { customerIssues } from "@dop/migrations/customer-status";
import { MigrationConflict } from "@dop/migrations/records";
import type { JobQueue } from "@dop/queue";
import type { Stripe } from "@dop/stripe";
import { and, eq } from "drizzle-orm";

export type CustomerActivationDeps = {
  db: Database;
  boss: JobQueue;
  logger: Logger;
  hashIp: (ip: string) => string;
  stripeFor: (connectionId: string) => Promise<Stripe>;
};
export async function activationConnection(
  tx: Executor,
  row: ImportedCustomer,
) {
  const [authority] = await tx
    .select({ role: member.role })
    .from(member)
    .where(
      and(
        eq(member.organizationId, row.workspaceId),
        eq(member.userId, row.activatedByUserId ?? ""),
      ),
    );
  if (!authority || !["owner", "admin"].includes(authority.role))
    throw new MigrationConflict(
      "An owner or admin must approve this customer again.",
    );
  const [program] = await tx
    .select()
    .from(programs)
    .where(
      and(
        eq(programs.workspaceId, row.workspaceId),
        eq(programs.id, row.programId),
      ),
    );
  const [affiliate] = await tx
    .select()
    .from(affiliates)
    .where(
      and(
        eq(affiliates.workspaceId, row.workspaceId),
        eq(affiliates.programId, row.programId),
        eq(
          affiliates.id,
          row.affiliateId ?? "00000000-0000-0000-0000-000000000000",
        ),
      ),
    );
  const issues = customerIssues(
    row,
    program?.commissionDuration ?? "once",
    affiliate?.status === "approved",
  );
  if (issues.length) throw new MigrationConflict(issues.join(" "));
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
  if (!connection)
    throw new MigrationConflict(
      "The verified Stripe account must still be connected in the selected mode.",
    );
  return connection;
}
export async function activationRow(
  tx: Executor,
  input: { customerId: string; step: number },
) {
  const [row] = await tx
    .select()
    .from(importedCustomers)
    .where(eq(importedCustomers.id, input.customerId));
  if (row?.activationStatus !== "queued" || row.catchupStep !== input.step)
    return null;
  return row;
}
