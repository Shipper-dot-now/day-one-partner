import { companyEmails, type Database, siteSignInCodes } from "@dop/db";
import { enqueueEmail, type JobQueue, transactionDb } from "@dop/queue";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import type { ActiveSite } from "./site.ts";

type Deps = {
  db: Database;
  boss: JobQueue;
  hashIp: (value: string) => string;
};

const CODE_MINUTES = 15;
const MAX_ATTEMPTS = 5;
/** A new code is sent at most this often for one company and email. */
const RESEND_SECONDS = 30;

/** Six random digits, every value equally likely. */
function sixDigits(): string {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  // 4,294,000,000 is a multiple of 1,000,000: no value is favoured.
  if (value >= 4_294_000_000) return sixDigits();
  return String(value % 1_000_000).padStart(6, "0");
}

const codeHash = (deps: Deps, key: string, code: string) =>
  deps.hashIp(`site-sign-in:${key}:${code}`);

const scope = (workspaceId: string, email: string) =>
  and(
    eq(siteSignInCodes.workspaceId, workspaceId),
    eq(siteSignInCodes.email, email),
  );

/**
 * Emails a sign-in code for the company's portal, replacing any earlier
 * one. Does nothing if one went out in the last few seconds, so a double
 * click doesn't send two.
 */
export async function sendSiteCode(
  deps: Deps,
  input: {
    site: ActiveSite;
    email: string;
    pageUrl: string;
    webUrl: string;
    now: Date;
  },
): Promise<void> {
  const { site, email, now } = input;
  const code = sixDigits();
  const values = {
    codeHash: codeHash(deps, `${site.workspaceId}:${email}`, code),
    attempts: 0,
    expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000),
    createdAt: now,
  };
  await deps.db.transaction(async (tx) => {
    const [written] = await tx
      .insert(siteSignInCodes)
      .values({ workspaceId: site.workspaceId, email, ...values })
      .onConflictDoUpdate({
        target: [siteSignInCodes.workspaceId, siteSignInCodes.email],
        set: values,
        setWhere: lt(
          siteSignInCodes.createdAt,
          new Date(now.getTime() - RESEND_SECONDS * 1000),
        ),
      })
      .returning({ email: siteSignInCodes.email });
    if (!written) return;
    const { sender } = await companyEmails(tx, {
      workspaceId: site.workspaceId,
      webUrl: input.webUrl,
    });
    await enqueueEmail(
      deps.boss,
      {
        to: email,
        sender,
        expiresAt: values.expiresAt.toISOString(),
        template: {
          kind: "site-sign-in-code",
          companyName: site.companyName,
          code,
          actionUrl: input.pageUrl,
        },
      },
      { db: transactionDb(tx) },
    );
  });
}

export type CodeCheck = "ok" | "wrong_code";

/**
 * Whether `code` is the one emailed for this company and email. A right
 * code works once; a code expires, and stops working after five wrong
 * tries. Every failure looks the same to the caller.
 */
export async function redeemSiteCode(
  deps: Deps,
  input: { site: ActiveSite; email: string; code: string; now: Date },
): Promise<CodeCheck> {
  const { site, email, now } = input;
  const where = scope(site.workspaceId, email);
  const [row] = await deps.db
    .select()
    .from(siteSignInCodes)
    .where(and(where, gt(siteSignInCodes.expiresAt, now)));
  if (!row || row.attempts >= MAX_ATTEMPTS) return "wrong_code";
  const right =
    row.codeHash === codeHash(deps, `${site.workspaceId}:${email}`, input.code);
  if (!right) {
    await deps.db
      .update(siteSignInCodes)
      .set({ attempts: sql`${siteSignInCodes.attempts} + 1` })
      .where(where);
    return "wrong_code";
  }
  // Used once: deleted only if it's still this code, so two tries at once
  // can't both get in.
  const [used] = await deps.db
    .delete(siteSignInCodes)
    .where(and(where, eq(siteSignInCodes.codeHash, row.codeHash)))
    .returning({ email: siteSignInCodes.email });
  return used ? "ok" : "wrong_code";
}
