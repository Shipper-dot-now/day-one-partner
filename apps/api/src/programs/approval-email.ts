import {
  affiliates,
  companyEmails,
  type Executor,
  programs,
  user,
} from "@dop/db";
import { enqueueEmail, type JobQueue, transactionDb } from "@dop/queue";
import { and, eq } from "drizzle-orm";

export type ApprovalEmailDeps = { boss: JobQueue; webUrl: string };

/** Persist the notification with the approval; delivery happens in the worker. */
export async function queueApprovalEmail(
  tx: Executor,
  deps: ApprovalEmailDeps,
  input: { affiliateId: string; workspaceId: string; now: Date },
): Promise<void> {
  const [recipient] = await tx
    .select({ email: user.email, name: user.name, programName: programs.name })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId))
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .where(
      and(
        eq(affiliates.id, input.affiliateId),
        eq(affiliates.workspaceId, input.workspaceId),
      ),
    );
  if (!recipient) throw new Error("Approved affiliate recipient missing");
  const company = await companyEmails(tx, {
    workspaceId: input.workspaceId,
    webUrl: deps.webUrl,
  });
  await enqueueEmail(
    deps.boss,
    {
      to: recipient.email,
      sender: company.sender,
      expiresAt: new Date(
        input.now.getTime() + 7 * 24 * 3600_000,
      ).toISOString(),
      template: {
        kind: "affiliate-approved",
        name: recipient.name,
        programName: recipient.programName,
        actionUrl: company.portalUrl,
      },
    },
    { db: transactionDb(tx) },
  );
}
