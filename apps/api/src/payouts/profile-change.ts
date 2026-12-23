import { type Database, payoutProfileChanges, user } from "@dop/db";
import { enqueueEmail, type JobQueue, transactionDb } from "@dop/queue";
import type { z } from "@hono/zod-openapi";
import { and, eq, gt, lt, type SQL, sql } from "drizzle-orm";
import { hasImportedDetails } from "./companies.ts";
import type { PayoutProfileJson } from "./json.ts";
import { payoutProfileOf, savePayoutProfile } from "./profile.ts";

type Profile = z.infer<typeof PayoutProfileJson>;

type Deps = {
  db: Database;
  boss: JobQueue;
  hashIp: (value: string) => string;
  urls: { web: string };
};

const CODE_MINUTES = 15;
const MAX_ATTEMPTS = 5;
const methodNames = { paypal: "PayPal", wise: "Wise" } as const;

/** Six random digits, every value equally likely. */
function sixDigits(): string {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  // 4,294,000,000 is a multiple of 1,000,000: no value is favoured.
  if (value >= 4_294_000_000) return sixDigits();
  return String(value % 1_000_000).padStart(6, "0");
}

const codeHash = (deps: Deps, userId: string, code: string) =>
  deps.hashIp(`payout-details:${userId}:${code}`);

const sameDetails = (a: Profile, b: Profile) =>
  a.method === b.method &&
  a.email.toLowerCase() === b.email.toLowerCase() &&
  a.accountName === b.accountName;

export type SaveResult =
  | { status: "saved"; profile: Profile }
  | { status: "confirm"; profile: Profile | null; pending: Profile };

/**
 * Saves where the affiliate is paid. The first details are saved at once;
 * changing them waits for a code emailed to the affiliate, so someone who
 * gets into their account can't quietly send their money elsewhere. So
 * does the first time when a company already pays them somewhere it imported.
 */
export async function requestPayoutProfile(
  deps: Deps,
  input: { userId: string; profile: Profile; now: Date },
): Promise<SaveResult> {
  const { db } = deps;
  const current = await payoutProfileOf(db, input.userId);
  const free = current
    ? sameDetails(current, input.profile)
    : !(await hasImportedDetails(db, input.userId));
  if (free) {
    const profile = await savePayoutProfile(db, input.userId, input.profile);
    return { status: "saved", profile };
  }
  const code = sixDigits();
  const pending = {
    ...input.profile,
    email: input.profile.email.toLowerCase(),
  };
  await db.transaction(async (tx) => {
    const [person] = await tx
      .select({ email: user.email, name: user.name })
      .from(user)
      .where(eq(user.id, input.userId));
    if (!person) throw new Error("Affiliate missing");
    const values = {
      ...pending,
      codeHash: codeHash(deps, input.userId, code),
      attempts: 0,
      expiresAt: new Date(input.now.getTime() + CODE_MINUTES * 60_000),
      createdAt: input.now,
    };
    // Asking again while a code is still live replaces the code but keeps
    // its wrong attempts and expiry, so re-asking can't buy more guesses.
    const stillLive = gt(payoutProfileChanges.expiresAt, input.now);
    const [saved] = await tx
      .insert(payoutProfileChanges)
      .values({ userId: input.userId, ...values })
      .onConflictDoUpdate({
        target: payoutProfileChanges.userId,
        set: {
          ...values,
          attempts: sql`CASE WHEN ${stillLive} THEN ${payoutProfileChanges.attempts} ELSE 0 END`,
          expiresAt: sql`CASE WHEN ${stillLive} THEN ${payoutProfileChanges.expiresAt} ELSE excluded.expires_at END`,
        },
      })
      .returning({ expiresAt: payoutProfileChanges.expiresAt });
    const expiresAt = saved?.expiresAt ?? values.expiresAt;
    await enqueueEmail(
      deps.boss,
      {
        to: person.email,
        expiresAt: expiresAt.toISOString(),
        template: {
          kind: "payout-details-code",
          name: person.name,
          code,
          destination: `${methodNames[pending.method]} (${pending.email})`,
          actionUrl: new URL("/portal", deps.urls.web).href,
        },
      },
      { db: transactionDb(tx) },
    );
  });
  return { status: "confirm", profile: current, pending };
}

export type ConfirmResult =
  | { ok: true; profile: Profile }
  | { ok: false; reason: "no_change" | "expired" | "too_many_attempts" }
  | { ok: false; reason: "wrong_code" };

/** Applies a waiting change once its emailed code is typed in. */
export async function confirmPayoutProfile(
  deps: Deps,
  input: { userId: string; code: string; now: Date },
): Promise<ConfirmResult> {
  const { db } = deps;
  const where = eq(payoutProfileChanges.userId, input.userId);
  // Spend an attempt before checking the code, in one statement, so
  // parallel guesses can't all read the same count and slip past the cap.
  const [change] = await db
    .update(payoutProfileChanges)
    .set({ attempts: sql`${payoutProfileChanges.attempts} + 1` })
    .where(and(where, lt(payoutProfileChanges.attempts, MAX_ATTEMPTS)))
    .returning();
  if (!change) return refusal(db, where, input.now);
  if (change.expiresAt <= input.now) {
    await db.delete(payoutProfileChanges).where(where);
    return { ok: false, reason: "expired" };
  }
  if (change.codeHash !== codeHash(deps, input.userId, input.code))
    return { ok: false, reason: "wrong_code" };
  const profile = await savePayoutProfile(db, input.userId, {
    method: change.method,
    email: change.email,
    accountName: change.accountName,
  });
  await db.delete(payoutProfileChanges).where(where);
  return { ok: true, profile };
}

/** Why a code couldn't even be tried: no change, an expired one, or no attempts left. */
async function refusal(
  db: Database,
  where: SQL,
  now: Date,
): Promise<ConfirmResult> {
  const [change] = await db.select().from(payoutProfileChanges).where(where);
  if (!change) return { ok: false, reason: "no_change" };
  if (change.expiresAt <= now) {
    await db.delete(payoutProfileChanges).where(where);
    return { ok: false, reason: "expired" };
  }
  return { ok: false, reason: "too_many_attempts" };
}
