import { and, eq, inArray } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { type Balance, ledgerBalances } from "./ledger-balances.ts";
import { affiliates, programs } from "./schema/affiliates.ts";
import { user } from "./schema/auth.ts";
import {
  type PayoutProfile,
  payoutProfiles,
  payouts,
} from "./schema/payouts.ts";

export type Payable = {
  balance: Balance;
  affiliate: { id: string; name: string; email: string; userId: string };
  /** The program the balance was earned in: one person can be in several. */
  program: { id: string; name: string };
  /** The open payout's amount, if one already reserves this balance. */
  inPayout: bigint | null;
  profile: PayoutProfile | null;
};

const key = (affiliateId: string, currency: string) =>
  `${affiliateId}:${currency}`;

/**
 * Every promoter the workspace owes money to, per currency, with what's
 * needed to pay them. Pass a transaction holding the workspace's money lock
 * when the answer decides a payout.
 */
export async function payables(
  db: Executor,
  input: { workspaceId: string; livemode: boolean; now: Date },
): Promise<Payable[]> {
  const owed = (await ledgerBalances(db, input)).filter((b) => b.due > 0n);
  if (owed.length === 0) return [];
  const ids = [...new Set(owed.map((b) => b.affiliateId))];
  const [people, open] = await Promise.all([
    db
      .select({
        id: affiliates.id,
        userId: affiliates.userId,
        name: user.name,
        email: user.email,
        programId: programs.id,
        programName: programs.name,
        profile: payoutProfiles,
      })
      .from(affiliates)
      .innerJoin(user, eq(user.id, affiliates.userId))
      .innerJoin(programs, eq(programs.id, affiliates.programId))
      .leftJoin(payoutProfiles, eq(payoutProfiles.userId, affiliates.userId))
      .where(inArray(affiliates.id, ids)),
    db
      .select({
        affiliateId: payouts.affiliateId,
        currency: payouts.currency,
        amount: payouts.amount,
      })
      .from(payouts)
      .where(
        and(
          eq(payouts.workspaceId, input.workspaceId),
          eq(payouts.livemode, input.livemode),
          eq(payouts.status, "pending"),
          inArray(payouts.affiliateId, ids),
        ),
      ),
  ]);
  const byId = new Map(people.map((person) => [person.id, person]));
  const reserved = new Map(
    open.map((row) => [key(row.affiliateId, row.currency), row.amount]),
  );
  return owed.flatMap((balance) => {
    const person = byId.get(balance.affiliateId);
    if (!person) return [];
    const { profile, programId, programName, ...affiliate } = person;
    return [
      {
        balance,
        affiliate,
        program: { id: programId, name: programName },
        inPayout:
          reserved.get(key(balance.affiliateId, balance.currency)) ?? null,
        profile,
      },
    ];
  });
}

/** Ready to go into a new payout: has details and nothing already open. */
export const isReady = (payable: Payable): boolean =>
  payable.profile !== null && payable.inPayout === null;
