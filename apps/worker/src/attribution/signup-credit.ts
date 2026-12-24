import { signupEmailHash } from "@dop/core";
import {
  affiliates,
  clicks,
  type Executor,
  programs,
  providerEvents,
  type Referral,
  signups,
} from "@dop/db";
import { and, eq } from "drizzle-orm";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Allows for the payment and the sign-up report arriving in either order. */
export const SIGNUP_GRACE_MS = DAY_MS;
/** How far apart our clock and the payment provider's may be. */
const CLOCK_SKEW_MS = 60 * 60 * 1000;

/**
 * When a customer first paid the company, as its payment provider says
 * (null: never yet). `not_asked` when the event didn't look like one a
 * sign-up credits; undefined when there's no provider to ask.
 */
export type FirstPayment = { at: Date | null } | "not_asked";

/** The sign-up under an email, with the click that led to it. */
export async function signupFor(
  db: Executor,
  input: { workspaceId: string; email: string },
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
  return found ?? null;
}

/**
 * The click behind a sign-up with this email, for a payment that carried no
 * referral: the person clicked an affiliate's link, signed up, then paid
 * from another device or browser. The sign-up credits a sale for as long as
 * a click would (the program's cookie window), counted from the sign-up.
 *
 * It only ever credits a new customer. Someone who paid before the click,
 * or more than a day before the sign-up was reported, was the company's
 * already, and an affiliate who knows their email could report it. A sale
 * made before the click doesn't count either, however late we hear of it.
 * One between the click and the sign-up (paying first, then making an
 * account) does.
 */
export async function signupCredit(
  db: Executor,
  input: {
    workspaceId: string;
    email: string;
    at: Date;
    firstPayment: FirstPayment | undefined;
  },
) {
  const found = await signupFor(db, input);
  if (!found) return null;
  const { signedUpAt, cookieDays, ...credit } = found;
  if (credit.clickedAt.getTime() - input.at.getTime() > CLOCK_SKEW_MS)
    return null;
  const sinceSignup = input.at.getTime() - signedUpAt.getTime();
  if (sinceSignup < -SIGNUP_GRACE_MS) return null;
  if (sinceSignup > cookieDays * DAY_MS + SIGNUP_GRACE_MS) return null;
  // Recorded while this event was being handled: a retry asks first.
  if (input.firstPayment === "not_asked")
    throw new Error("A sign-up arrived before its payment history was read");
  const first = input.firstPayment?.at;
  const known = Math.max(
    credit.clickedAt.getTime() - CLOCK_SKEW_MS,
    signedUpAt.getTime() - SIGNUP_GRACE_MS,
  );
  return first && first.getTime() < known ? null : credit;
}

/** Keep the original match key even for Paddle, whose payload omits email. */
export async function rememberUnmatched(
  db: Executor,
  sale: { workspaceId: string; providerEventId: string; email?: string | null },
  existing: Referral | null,
): Promise<"unknown_referral"> {
  if (existing || !sale.email) return "unknown_referral";
  await db
    .update(providerEvents)
    .set({ unmatchedEmailHash: signupEmailHash(sale.workspaceId, sale.email) })
    .where(eq(providerEvents.id, sale.providerEventId));
  return "unknown_referral";
}
