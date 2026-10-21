import { type Executor, workspaceAdmins } from "@dop/db";
import { enqueueEmail, transactionDb } from "@dop/queue";
import type { ApprovalEmailDeps } from "./approval-email.ts";

const NOTIFICATION_TTL_MS = 3 * 24 * 3600_000;

/**
 * Tells the workspace's owners and admins that someone applied, queued with
 * the application itself so it can't be lost or sent for a rolled-back one.
 */
export async function queueApplicationEmails(
  tx: Executor,
  deps: ApprovalEmailDeps,
  input: {
    workspaceId: string;
    programName: string;
    applicantName: string;
    now: Date;
  },
): Promise<void> {
  const admins = await workspaceAdmins(tx, input.workspaceId);
  const expiresAt = new Date(
    input.now.getTime() + NOTIFICATION_TTL_MS,
  ).toISOString();
  const actionUrl = new URL(
    `/workspaces/${input.workspaceId}/affiliates`,
    deps.webUrl,
  ).href;
  for (const admin of admins) {
    await enqueueEmail(
      deps.boss,
      {
        to: admin.email,
        expiresAt,
        template: {
          kind: "application-received",
          programName: input.programName,
          applicantName: input.applicantName,
          actionUrl,
        },
      },
      { db: transactionDb(tx) },
    );
  }
}
