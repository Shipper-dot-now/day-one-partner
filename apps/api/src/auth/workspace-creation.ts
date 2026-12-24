import { createHmac } from "node:crypto";
import type { Database } from "@dop/db";
import { authTables } from "@dop/db";
import type { Env } from "../env.ts";

/**
 * Who may create a workspace. open: anyone with a confirmed email, as on the
 * hosted service. first-only: the first person to, then nobody. allowlist:
 * only the listed emails (lower case), as many as they like.
 */
export type WorkspaceCreation =
  | { mode: "open" }
  | { mode: "first-only" }
  | { mode: "allowlist"; emails: ReadonlySet<string> };

/** Self-hosted installs are for one company unless their settings say more. */
export function workspaceCreationOf(
  env: Pick<
    Env,
    "SELF_HOSTED" | "WORKSPACE_CREATION" | "WORKSPACE_CREATION_ALLOWLIST"
  >,
): WorkspaceCreation {
  const mode =
    env.WORKSPACE_CREATION ?? (env.SELF_HOSTED ? "first-only" : "open");
  return mode === "allowlist"
    ? { mode, emails: env.WORKSPACE_CREATION_ALLOWLIST }
    : { mode };
}

/** Why this person can't create a workspace now, or null when they can. */
export async function workspaceCreationRefusal(
  db: Database,
  rule: WorkspaceCreation,
  email: string,
): Promise<string | null> {
  if (rule.mode === "open") return null;
  if (rule.mode === "allowlist") {
    return rule.emails.has(email.toLowerCase())
      ? null
      : "Your email isn't on the list of people who can create a workspace here. Ask whoever runs this install to add it, or to invite you to theirs.";
  }
  const [existing] = await db
    .select({ id: authTables.organization.id })
    .from(authTables.organization)
    .limit(1);
  return existing
    ? "This install already has its workspace. Ask its owner to invite you."
    : null;
}

/**
 * The id every first workspace of this install would get. Two people creating
 * it at the same moment both pass the check above, but only one row can hold
 * this primary key, so the database refuses the other.
 */
export function firstWorkspaceId(secret: string): string {
  return createHmac("sha256", secret)
    .update("first-workspace")
    .digest("hex")
    .slice(0, 32);
}
