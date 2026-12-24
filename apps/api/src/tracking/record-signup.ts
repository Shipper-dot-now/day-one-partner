import { isLikelyBot, parseReferralToken, signupEmailHash } from "@dop/core";
import {
  affiliates,
  clicks,
  clickWindowStart,
  type Database,
  programs,
  signups,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, count, eq, gt } from "drizzle-orm";
import { onCompanySite } from "./site-origin.ts";

export type SignupInput = {
  workspaceKey: string;
  /** The referral the visitor's browser remembers. */
  referral: string;
  email: string;
  userAgent: string | null;
  /** The visitor's IP, when the dashboard vouched for it. */
  ip: string | null;
  /** The host of the page that reported it (the browser's Origin). */
  originHost: string | null;
  /**
   * Reported by the company's own server with one of its API keys, rather
   * than by a browser: trusted, so not checked against the click's
   * connection or the company's site.
   */
  fromServer: boolean;
  now: Date;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The most sign-ups one affiliate's clicks can claim in a day. A sign-up
 * only matters for a payment from another device; a real affiliate rarely
 * gets near this, and it caps how many addresses a dishonest one claims.
 */
export const MAX_SIGNUPS_PER_AFFILIATE_PER_DAY = 100;

async function clickOf(db: Database, workspaceKey: string, clickId: string) {
  const [click] = await db
    .select({
      affiliateId: clicks.affiliateId,
      clickedAt: clickWindowStart,
      ipHash: clicks.ipHash,
      cookieDays: programs.cookieDays,
    })
    .from(clicks)
    .innerJoin(affiliates, eq(affiliates.id, clicks.affiliateId))
    .innerJoin(programs, eq(programs.id, clicks.programId))
    .where(
      and(
        eq(clicks.id, clickId),
        eq(clicks.workspaceId, workspaceKey),
        eq(affiliates.status, "approved"),
      ),
    );
  return click ?? null;
}

/** Whether the page that reported it is on one of the company's websites. */
async function fromCompanySite(
  db: Database,
  input: { workspaceKey: string; originHost: string | null },
) {
  if (!input.originHost) return false;
  const sites = await db
    .select({ url: programs.websiteUrl })
    .from(programs)
    .where(eq(programs.workspaceId, input.workspaceKey));
  return onCompanySite(
    input.originHost,
    sites.map((site) => site.url),
  );
}

async function signupsToday(
  db: Database,
  input: { workspaceKey: string; affiliateId: string; now: Date },
) {
  const [row] = await db
    .select({ signups: count() })
    .from(signups)
    .innerJoin(clicks, eq(clicks.id, signups.clickId))
    .where(
      and(
        eq(signups.workspaceId, input.workspaceKey),
        eq(clicks.affiliateId, input.affiliateId),
        gt(signups.createdAt, new Date(input.now.getTime() - DAY_MS)),
      ),
    );
  return row?.signups ?? 0;
}

/**
 * Notes that the visitor behind a click signed up with this email, so a
 * later payment under it, from any device, credits the click's affiliate.
 * Only a click this workspace recorded, for an approved affiliate and still
 * within its program's cookie window, counts: an affiliate can't claim an
 * address without someone having clicked their link. One sign-up per click,
 * and the first one for an address wins.
 *
 * A report from the company's server, with its API key, is trusted. A
 * report from a browser isn't: anyone can send any email with a click id
 * they made themselves, so it must come from the click's own connection
 * (the same IP hash) or from a page on the company's website (one of its
 * programs' websites, or a subdomain). One a browser reported from
 * another connection is marked, and a sale it credits is held for review.
 * Either way an affiliate's clicks claim at most
 * MAX_SIGNUPS_PER_AFFILIATE_PER_DAY a day. Returns whether it was recorded.
 */
export async function recordSignup(
  db: Database,
  {
    input,
    hashIp,
    boss,
    livemode,
  }: {
    input: SignupInput;
    hashIp: (ip: string) => string;
    boss: JobQueue;
    livemode: boolean;
  },
): Promise<boolean> {
  const token = parseReferralToken(input.referral);
  if (token?.kind !== "click") return false;
  // A server's own user agent says nothing about the visitor.
  if (!input.fromServer && isLikelyBot(input.userAgent)) return false;
  const click = await clickOf(db, input.workspaceKey, token.clickId);
  if (
    !click ||
    input.now.getTime() - click.clickedAt.getTime() > click.cookieDays * DAY_MS
  ) {
    return false;
  }
  // The server's address isn't the visitor's: nothing to compare.
  const ipHash = input.ip && !input.fromServer ? hashIp(input.ip) : null;
  const sameConnection = ipHash !== null && ipHash === click.ipHash;
  const trusted =
    input.fromServer || sameConnection || (await fromCompanySite(db, input));
  if (!trusted) return false;
  const today = await signupsToday(db, {
    workspaceKey: input.workspaceKey,
    affiliateId: click.affiliateId,
    now: input.now,
  });
  if (today >= MAX_SIGNUPS_PER_AFFILIATE_PER_DAY) return false;
  return db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(signups)
      .values({
        workspaceId: input.workspaceKey,
        clickId: token.clickId,
        emailHash: signupEmailHash(input.workspaceKey, input.email),
        ipHash,
        otherConnection: !input.fromServer && !sameConnection,
        createdAt: input.now,
      })
      .onConflictDoNothing()
      .returning({ id: signups.id });
    if (!inserted) return false;
    await boss.send(
      jobs.signupMatch.name,
      { signupId: inserted.id, livemode },
      { db: transactionDb(tx) },
    );
    return true;
  });
}
