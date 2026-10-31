import { signupEmailHash } from "@dop/core";
import { affiliates, clicks, type Executor, programs, signups } from "@dop/db";
import { and, eq } from "drizzle-orm";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Allows for the payment and the sign-up report arriving in either order. */
const GRACE_MS = DAY_MS;

/**
 * The click behind a sign-up with this email, for a payment that carried no
 * referral: the person clicked an affiliate's link, signed up, then paid
 * from another device or browser. The sign-up credits a sale for as long as
 * a click would (the program's cookie window), counted from the sign-up.
 */
export async function signupCredit(
  db: Executor,
  input: { workspaceId: string; email: string; at: Date },
) {
  const [found] = await db
    .select({
      affiliateId: clicks.affiliateId,
      programId: clicks.programId,
      clickId: clicks.id,
      clickedAt: clicks.createdAt,
      signedUpAt: signups.createdAt,
      cookieDays: programs.cookieDays,
    })
    .from(signups)
    .innerJoin(clicks, eq(clicks.id, signups.clickId))
    .innerJoin(affiliates, eq(affiliates.id, clicks.affiliateId))
    .innerJoin(programs, eq(programs.id, clicks.programId))
    .where(
      and(
        eq(signups.workspaceId, input.workspaceId),
        eq(signups.emailHash, signupEmailHash(input.workspaceId, input.email)),
        eq(affiliates.status, "approved"),
      ),
    );
  if (!found) return null;
  const { signedUpAt, cookieDays, ...credit } = found;
  const sinceSignup = input.at.getTime() - signedUpAt.getTime();
  return sinceSignup > cookieDays * DAY_MS + GRACE_MS ? null : credit;
}
