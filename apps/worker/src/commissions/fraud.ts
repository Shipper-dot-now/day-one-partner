import { formatMoney, money, paidAdSource } from "@dop/core";
import {
  clicks,
  type Executor,
  session,
  sharedPayoutAccounts,
  signups,
  user,
} from "@dop/db";
import { isDisposableEmail } from "disposable-email-domains-js";
import { eq } from "drizzle-orm";
import { SHARED_CARD, sharesCard } from "./shared-cards.ts";

export type Review =
  | { review: "clear"; reason: null }
  | { review: "held"; reason: string };

const clear: Review = { review: "clear", reason: null };

const sameEmail = (a: string | null, b: string | null) =>
  Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

/**
 * The fraud check: a commission is held for the company to review when the
 * paying customer's email is the affiliate's own or a disposable address,
 * the click came from an internet address the affiliate signs in from, the
 * customer was credited through a sign-up a browser reported that may be an
 * affiliate claiming someone's email (see signupDoubt), or
 * (unless the program allows them) the click came from a paid ad, which is
 * how an affiliate bidding on the company's brand shows up. Held, not blocked: the company
 * decides, and a false alarm costs nobody money.
 */
export async function reviewSale(
  db: Executor,
  input: {
    workspaceId: string;
    livemode: boolean;
    affiliateId: string;
    affiliateUserId: string;
    /** The referred customer in Stripe, for the shared-card check. */
    stripeCustomerId: string | null;
    customerEmail: string | null;
    clickId: string | null;
    /**
     * Set when the sale was credited through a reported sign-up: when the
     * customer first paid, null for a guest, whose earlier payments nobody
     * can look up.
     */
    signup: { firstPaidAt: Date | null } | null;
    hashIp: (ip: string) => string;
    /** The program's choice for sales through an affiliate's paid ad. */
    paidAds: "review" | "allow";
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
  const shared = await sharedPayoutAccounts(db, {
    workspaceId: input.workspaceId,
    userIds: [input.affiliateUserId],
  });
  const twin = shared.get(input.affiliateUserId);
  if (twin) {
    return {
      review: "held",
      reason: `The affiliate is paid to the same PayPal or Wise account as ${twin}, another affiliate, which usually means one person with two accounts.`,
    };
  }
  if (await sharesCard(db, input))
    return { review: "held", reason: SHARED_CARD };
  if (input.customerEmail && isDisposableEmail(input.customerEmail)) {
    return {
      review: "held",
      reason:
        "The customer signed up with a disposable email address, as fake accounts often do.",
    };
  }
  if (!input.clickId) return clear;

  const [click] = await db
    .select({
      ipHash: clicks.ipHash,
      landingUrl: clicks.landingUrl,
      referrer: clicks.referrer,
    })
    .from(clicks)
    .where(eq(clicks.id, input.clickId));
  if (!click) return clear;
  if (click.ipHash && (await fromAffiliate(db, input, click.ipHash)))
    return {
      review: "held",
      reason:
        "The referral click came from an internet connection the affiliate signs in from.",
    };
  const doubt = input.signup
    ? await signupDoubt(db, { clickId: input.clickId, ...input.signup })
    : null;
  if (doubt) return { review: "held", reason: doubt };
  const ad = input.paidAds === "review" ? paidAdSource(click) : null;
  return ad
    ? {
        review: "held",
        reason: `The referral click came from ${ad}. Check the affiliate isn't bidding on your brand name.`,
      }
    : clear;
}

const CHECK_AFFILIATE =
  "Check the affiliate didn't report the customer's email themselves.";
const SIGNED_UP_ELSEWHERE = `The customer was credited through a sign-up reported from a different internet connection than the referral click. ${CHECK_AFFILIATE}`;
const PAID_FIRST = `The customer had already paid when a browser reported the sign-up that credited them. ${CHECK_AFFILIATE}`;
const PAID_AS_GUEST = `The customer was credited through a sign-up a browser reported, and paid as a guest, so earlier payments can't be checked. ${CHECK_AFFILIATE}`;

/** Paying and making an account within this time is one visit. */
const SAME_VISIT_MS = 60 * 60 * 1000;

/**
 * Why the sign-up that credited a sale may be an affiliate's own report of
 * someone else's email, or null. Anyone can send a browser's report, so one
 * is doubted when it came from another connection than the click (a real
 * visitor usually clicks and signs up from the same one), or when the
 * customer isn't known to be new since. The company's own server is
 * trusted: its reports carry no connection.
 */
async function signupDoubt(
  db: Executor,
  input: { clickId: string; firstPaidAt: Date | null },
): Promise<string | null> {
  const [signup] = await db
    .select({
      otherConnection: signups.otherConnection,
      ipHash: signups.ipHash,
      createdAt: signups.createdAt,
    })
    .from(signups)
    .where(eq(signups.clickId, input.clickId));
  if (!signup) return null;
  if (signup.otherConnection) return SIGNED_UP_ELSEWHERE;
  if (signup.ipHash === null) return null;
  if (!input.firstPaidAt) return PAID_AS_GUEST;
  const early = signup.createdAt.getTime() - input.firstPaidAt.getTime();
  return early > SAME_VISIT_MS ? PAID_FIRST : null;
}

/** Whether the click's address is one the affiliate signs in from. */
async function fromAffiliate(
  db: Executor,
  input: { affiliateUserId: string; hashIp: (ip: string) => string },
  ipHash: string,
) {
  const signIns = await db
    .select({ ip: session.ipAddress })
    .from(session)
    .where(eq(session.userId, input.affiliateUserId));
  return signIns.some(({ ip }) => ip !== null && input.hashIp(ip) === ipHash);
}

/** Held for review when it's above the program's limit for approving on its own. */
export function overLimit(
  program: {
    reviewAboveAmount: bigint | null;
    reviewAboveCurrency: string | null;
  },
  earned: { amount: bigint; currency: string },
): Review | null {
  const { reviewAboveAmount: limit, reviewAboveCurrency: currency } = program;
  if (limit === null || currency !== earned.currency || earned.amount <= limit)
    return null;
  return {
    review: "held",
    reason: `It's above the program's ${formatMoney(money(limit, currency))} limit for approving commissions on their own.`,
  };
}
