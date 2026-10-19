import { clickToKeep, isLikelyBot, normalizeReferralCode } from "@dop/core";
import {
  affiliates,
  clicks,
  type Database,
  programs,
  referralCodes,
} from "@dop/db";
import { and, desc, eq, gt } from "drizzle-orm";

export type ClickInput = {
  workspaceKey: string;
  code: string;
  landingUrl: string | null;
  referrer: string | null;
  /** The click the visitor's browser already remembers, if any. */
  current: string | null;
  ip: string | null;
  userAgent: string | null;
  now: Date;
};

/** The click the browser should remember, and until when. */
export type ClickResult = { clickId: string; expiresAt: Date } | null;

/** Visits from the same person within this window count as one click. */
const REPEAT_WINDOW_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

async function approvedCode(db: Database, workspaceKey: string, code: string) {
  const [found] = await db
    .select({
      codeId: referralCodes.id,
      affiliate: affiliates,
      program: programs,
    })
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

async function clickAt(db: Database, programId: string, id: string | null) {
  if (!id) return null;
  const [found] = await db
    .select({ id: clicks.id, at: clicks.createdAt })
    .from(clicks)
    .where(and(eq(clicks.id, id), eq(clicks.programId, programId)));
  return found ?? null;
}

/**
 * Records a visit through an affiliate link and says which click the
 * browser should keep. Bots, unknown codes and affiliates who aren't
 * approved record nothing; a repeat visit within the hour reuses its click.
 */
export async function recordClick(
  db: Database,
  { input, hashIp }: { input: ClickInput; hashIp: (ip: string) => string },
): Promise<ClickResult> {
  const code = normalizeReferralCode(input.code);
  if (!code || isLikelyBot(input.userAgent)) return null;
  const found = await approvedCode(db, input.workspaceKey, code);
  if (!found) return null;
  const { affiliate, program } = found;

  const ipHash = input.ip ? hashIp(input.ip) : null;
  const [repeat] = ipHash
    ? await db
        .select({ id: clicks.id, at: clicks.createdAt })
        .from(clicks)
        .where(
          and(
            eq(clicks.affiliateId, affiliate.id),
            eq(clicks.ipHash, ipHash),
            gt(
              clicks.createdAt,
              new Date(input.now.getTime() - REPEAT_WINDOW_MS),
            ),
          ),
        )
        .orderBy(desc(clicks.createdAt))
        .limit(1)
    : [];
  const [fresh] = repeat
    ? [repeat]
    : await db
        .insert(clicks)
        .values({
          workspaceId: program.workspaceId,
          programId: program.id,
          affiliateId: affiliate.id,
          referralCodeId: found.codeId,
          landingUrl: input.landingUrl,
          referrer: input.referrer,
          ipHash,
          userAgent: input.userAgent,
          createdAt: input.now,
        })
        .returning({ id: clicks.id, at: clicks.createdAt });
  if (!fresh) throw new Error("Recording the click returned no row");

  const current = await clickAt(db, program.id, input.current);
  const keptId = clickToKeep({
    attribution: program.attribution,
    cookieDays: program.cookieDays,
    current,
    fresh,
  });
  const keptAt = keptId === fresh.id ? fresh.at : (current?.at ?? fresh.at);
  return {
    clickId: keptId,
    expiresAt: new Date(keptAt.getTime() + program.cookieDays * DAY_MS),
  };
}
