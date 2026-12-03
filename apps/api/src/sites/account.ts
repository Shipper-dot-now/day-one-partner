import { affiliates, type Database, type Program } from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { Auth } from "../auth/auth.ts";
import { applyToProgram, type MembershipDeps } from "../programs/enrollment.ts";
import type { ActiveSite } from "./site.ts";

/** The account for an email that has just proved itself with a code. */
async function accountFor(
  auth: Auth,
  input: { email: string; name: string | null; create: boolean },
): Promise<{ id: string; name: string } | null> {
  const { internalAdapter } = await auth.$context;
  const found = await internalAdapter.findUserByEmail(input.email);
  if (found) return found.user;
  if (!input.create) return null;
  try {
    // The code proved the address. No password: on our own site they sign
    // in with "Forgot password", Google, or another code.
    return await internalAdapter.createUser(
      {
        email: input.email,
        name: input.name || input.email.split("@")[0] || "Affiliate",
        emailVerified: true,
      },
      { method: "site" },
    );
  } catch (error) {
    // Created a moment ago, in another tab.
    const raced = await internalAdapter.findUserByEmail(input.email);
    if (raced) return raced.user;
    throw error;
  }
}

/** Whether the user belongs to any of the company's programs. */
async function isMember(db: Database, userId: string, workspaceId: string) {
  const [member] = await db
    .select({ id: affiliates.id })
    .from(affiliates)
    .where(
      and(
        eq(affiliates.userId, userId),
        eq(affiliates.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return Boolean(member);
}

/** Whether an email can sign in to this company's portal yet. */
export async function canSignIn(
  deps: { db: Database; auth: Auth },
  input: { site: ActiveSite; email: string },
): Promise<boolean> {
  const { internalAdapter } = await deps.auth.$context;
  const found = await internalAdapter.findUserByEmail(input.email);
  return found
    ? isMember(deps.db, found.user.id, input.site.workspaceId)
    : false;
}

/**
 * Who signs in, once their code is right: their account, and, coming from
 * a program's page, their application to it (approved at once where the
 * program does that). Null when they belong to none of the company's
 * programs and didn't apply to one.
 */
export async function siteAccount(
  deps: { db: Database; auth: Auth; notifications: MembershipDeps },
  input: {
    site: ActiveSite;
    email: string;
    name: string | null;
    program: Program | null;
    now: Date;
  },
): Promise<string | null> {
  const account = await accountFor(deps.auth, {
    email: input.email,
    name: input.name,
    create: input.program !== null,
  });
  if (!account) return null;
  if (input.program) {
    await applyToProgram(
      deps.db,
      { program: input.program, user: account, note: null, now: input.now },
      deps.notifications,
    );
  }
  return (await isMember(deps.db, account.id, input.site.workspaceId))
    ? account.id
    : null;
}
