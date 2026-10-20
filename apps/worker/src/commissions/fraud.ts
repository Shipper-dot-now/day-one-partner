import { clicks, type Executor, session, user } from "@dop/db";
import { eq } from "drizzle-orm";

export type Review =
  | { review: "clear"; reason: null }
  | { review: "held"; reason: string };

const clear: Review = { review: "clear", reason: null };

const sameEmail = (a: string | null, b: string | null) =>
  Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

/**
 * The basic self-referral check: a commission is held for the company to
 * review when the paying customer's email is the affiliate's own, or the
 * click came from an internet address the affiliate signs in from. Held,
 * not blocked: the company decides, and a false alarm costs nobody money.
 */
export async function reviewSale(
  db: Executor,
  input: {
    affiliateUserId: string;
    customerEmail: string | null;
    clickId: string | null;
    hashIp: (ip: string) => string;
  },
): Promise<Review> {
  const [affiliate] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, input.affiliateUserId));
  if (sameEmail(affiliate?.email ?? null, input.customerEmail)) {
    return {
      review: "held",
      reason: "The customer's email is the affiliate's own.",
    };
  }
  if (!input.clickId) return clear;

  const [click] = await db
    .select({ ipHash: clicks.ipHash })
    .from(clicks)
    .where(eq(clicks.id, input.clickId));
  if (!click?.ipHash) return clear;
  const signIns = await db
    .select({ ip: session.ipAddress })
    .from(session)
    .where(eq(session.userId, input.affiliateUserId));
  const fromAffiliate = signIns.some(
    ({ ip }) => ip !== null && input.hashIp(ip) === click.ipHash,
  );
  return fromAffiliate
    ? {
        review: "held",
        reason:
          "The referral click came from an internet connection the affiliate signs in from.",
      }
    : clear;
}
