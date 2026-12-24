import { parseReferralToken } from "@dop/core";
import {
  affiliates,
  clicks,
  clickWindowStart,
  type Database,
  programs,
  referralCodes,
} from "@dop/db";
import { and, eq } from "drizzle-orm";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Browsers keep a click a little past the cookie window; allow for it. */
const CLICK_GRACE_MS = DAY_MS;

export type OfferInput = {
  workspaceKey: string;
  /** A click id or an affiliate code, as the tracking script holds it. */
  referral: string;
  now: Date;
};

/**
 * What a referred visitor is offered: the program of the affiliate who
 * referred them (its public slug) and the Stripe coupon it gives referred
 * customers, if any.
 */
export type Offer = { program: string; coupon: string | null };

const offerColumns = {
  program: programs.slug,
  coupon: programs.customerCouponId,
};

async function clickOffer(db: Database, workspaceKey: string, id: string) {
  const [click] = await db
    .select({
      ...offerColumns,
      cookieDays: programs.cookieDays,
      clickedAt: clickWindowStart,
    })
    .from(clicks)
    .innerJoin(affiliates, eq(affiliates.id, clicks.affiliateId))
    .innerJoin(programs, eq(programs.id, clicks.programId))
    .where(
      and(
        eq(clicks.id, id),
        eq(clicks.workspaceId, workspaceKey),
        eq(affiliates.status, "approved"),
      ),
    );
  return click ?? null;
}

async function codeOffer(db: Database, workspaceKey: string, code: string) {
  const [found] = await db
    .select(offerColumns)
    .from(referralCodes)
    .innerJoin(affiliates, eq(affiliates.id, referralCodes.affiliateId))
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .where(
      and(
        eq(referralCodes.workspaceId, workspaceKey),
        eq(referralCodes.code, code),
        eq(affiliates.status, "approved"),
      ),
    );
  return found ?? null;
}

/**
 * The offer for the affiliate a referral names: the same affiliate a sale
 * with this referral would credit. Null when it credits nobody (unknown,
 * another workspace's, an affiliate who isn't approved, or a click past its
 * program's cookie window).
 */
export async function referralOffer(
  db: Database,
  input: OfferInput,
): Promise<Offer | null> {
  const token = parseReferralToken(input.referral);
  if (!token) return null;
  if (token.kind === "code")
    return await codeOffer(db, input.workspaceKey, token.code);
  const click = await clickOffer(db, input.workspaceKey, token.clickId);
  if (!click) return null;
  const window = click.cookieDays * DAY_MS + CLICK_GRACE_MS;
  if (input.now.getTime() - click.clickedAt.getTime() > window) return null;
  return { program: click.program, coupon: click.coupon };
}
