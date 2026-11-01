import { isLikelyBot, parseReferralToken, signupEmailHash } from "@dop/core";
import { affiliates, clicks, type Database, programs, signups } from "@dop/db";
import { and, eq } from "drizzle-orm";

export type SignupInput = {
  workspaceKey: string;
  /** The referral the visitor's browser remembers. */
  referral: string;
  email: string;
  userAgent: string | null;
  now: Date;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Notes that the visitor behind a click signed up with this email, so a
 * later payment under it, from any device, credits the click's affiliate.
 * Only a click this workspace recorded, for an approved affiliate and still
 * within its program's cookie window, counts: an affiliate can't claim an
 * address without someone having clicked their link. One sign-up per click,
 * and the first one for an address wins. Returns whether it was recorded.
 */
export async function recordSignup(
  db: Database,
  input: SignupInput,
): Promise<boolean> {
  const token = parseReferralToken(input.referral);
  if (token?.kind !== "click" || isLikelyBot(input.userAgent)) return false;
  const [click] = await db
    .select({ clickedAt: clicks.createdAt, cookieDays: programs.cookieDays })
    .from(clicks)
    .innerJoin(affiliates, eq(affiliates.id, clicks.affiliateId))
    .innerJoin(programs, eq(programs.id, clicks.programId))
    .where(
      and(
        eq(clicks.id, token.clickId),
        eq(clicks.workspaceId, input.workspaceKey),
        eq(affiliates.status, "approved"),
      ),
    );
  if (
    !click ||
    input.now.getTime() - click.clickedAt.getTime() > click.cookieDays * DAY_MS
  ) {
    return false;
  }
  const inserted = await db
    .insert(signups)
    .values({
      workspaceId: input.workspaceKey,
      clickId: token.clickId,
      emailHash: signupEmailHash(input.workspaceKey, input.email),
      createdAt: input.now,
    })
    .onConflictDoNothing()
    .returning({ id: signups.id });
  return inserted.length > 0;
}
