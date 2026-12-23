import type { Database } from "@dop/db";
import { authTables } from "@dop/db";
import { and, eq } from "drizzle-orm";

type NewAccount = { userId: string; providerId: string };

/**
 * Lets a Google sign-in claim an account whose email was never confirmed,
 * such as a promoter imported from another platform: Google has just shown
 * the person owns the address, which our own code would have.
 *
 * Linking to an unconfirmed account is only safe once nothing someone else
 * set up on it survives. A password on an unconfirmed account was never
 * proven to belong to the address's owner (whoever signed up with it may
 * not), so it goes before Google joins. Unconfirmed accounts can't hold a
 * session or create a workspace, so the password is all there is to remove.
 * Better Auth then marks the email confirmed.
 */
export function claimUnconfirmedAccount(db: Database) {
  return async (account: NewAccount) => {
    if (account.providerId === "credential") return;
    const [owner] = await db
      .select({ emailVerified: authTables.user.emailVerified })
      .from(authTables.user)
      .where(eq(authTables.user.id, account.userId));
    if (!owner || owner.emailVerified) return;
    await db
      .delete(authTables.account)
      .where(
        and(
          eq(authTables.account.userId, account.userId),
          eq(authTables.account.providerId, "credential"),
        ),
      );
  };
}
