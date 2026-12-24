import { parseReferralToken } from "@dop/core";
import {
  affiliates,
  clicks,
  clickWindowStart,
  type Executor,
  programs,
  referralCodes,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { SaleInput } from "./attribute-sale.ts";
import { promotionCredit } from "./promotion-code.ts";

type Credit = {
  affiliateId: string;
  programId: string;
  clickId: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** Browsers keep a click a little past the cookie window; allow for it. */
const CLICK_GRACE_MS = DAY_MS;

/**
 * The approved affiliate a referral value points to, in this workspace,
 * and when the visitor clicked (null for a bare code). A click older than
 * its program's cookie window at the time of the sale credits nobody, as
 * the browser would have forgotten it.
 */
async function creditFor(
  db: Executor,
  input: { workspaceId: string; value: string | null; at: Date },
): Promise<(Credit & { clickedAt: Date | null }) | null> {
  const token = parseReferralToken(input.value);
  if (!token) return null;
  const approved = eq(affiliates.status, "approved");

  if (token.kind === "click") {
    const [click] = await db
      .select({
        affiliateId: clicks.affiliateId,
        programId: clicks.programId,
        clickId: clicks.id,
        clickedAt: clicks.createdAt,
        windowStart: clickWindowStart,
        cookieDays: programs.cookieDays,
      })
      .from(clicks)
      .innerJoin(affiliates, eq(affiliates.id, clicks.affiliateId))
      .innerJoin(programs, eq(programs.id, clicks.programId))
      .where(
        and(
          eq(clicks.id, token.clickId),
          eq(clicks.workspaceId, input.workspaceId),
          approved,
        ),
      );
    if (!click) return null;
    const { cookieDays, windowStart, ...credit } = click;
    const window = cookieDays * DAY_MS + CLICK_GRACE_MS;
    return input.at.getTime() - windowStart.getTime() > window ? null : credit;
  }
  const [code] = await db
    .select({
      affiliateId: affiliates.id,
      programId: affiliates.programId,
    })
    .from(referralCodes)
    .innerJoin(affiliates, eq(affiliates.id, referralCodes.affiliateId))
    .where(
      and(
        eq(referralCodes.workspaceId, input.workspaceId),
        eq(referralCodes.code, token.code),
        approved,
      ),
    );
  return code ? { ...code, clickId: null, clickedAt: null } : null;
}

export async function explicitCredit(db: Executor, input: SaleInput) {
  const { workspaceId, at } = input;
  for (const value of new Set([
    input.referral,
    ...(input.fallbackReferrals ?? []),
  ])) {
    const link = await creditFor(db, { workspaceId, value, at });
    if (link) return { ...link, source: input.source };
  }
  const promotion = input.promotion
    ? await promotionCredit(db, {
        ...input.promotion,
        workspaceId,
        livemode: input.livemode,
      })
    : null;
  if (promotion) {
    return { ...promotion, clickedAt: null, source: "promotion_code" as const };
  }
  return null;
}
