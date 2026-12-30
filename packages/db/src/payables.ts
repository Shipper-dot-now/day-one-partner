import { and, eq, inArray } from "drizzle-orm";
import type { Executor } from "./client.ts";
import {
  type PayoutDetails,
  payoutDetailsFor,
} from "./company-payout-details.ts";
import { type Balance, ledgerBalances } from "./ledger-balances.ts";
import { managedPayees } from "./managed-payees.ts";
import { payoutGroups } from "./payout-groups.ts";
import { affiliates, programs } from "./schema/affiliates.ts";
import { user } from "./schema/auth.ts";
import { payouts } from "./schema/payouts.ts";
import { sharedPayoutAccounts } from "./shared-payout-accounts.ts";

export type Payable = {
  balance: Balance;
  affiliate: { id: string; name: string; email: string; userId: string };
  /** The program the balance was earned in: one person can be in several. */
  program: { id: string; name: string };
  /** The open payout's amount, if one already reserves this balance. */
  inPayout: bigint | null;
  /**
   * The program's minimum payout, when it applies to this balance (same
   * currency) and the balance hasn't reached it yet; otherwise null.
   */
  belowMinimum: bigint | null;
  /**
   * Another affiliate of the workspace paid to the same PayPal or Wise
   * account, by name: worth a look before paying. Null when there's none.
   */
  sharesAccountWith: string | null;
  /** Where this company may pay them; null when it doesn't know yet. */
  profile: PayoutDetails | null;
  /**
   * Paid through managed payouts rather than their PayPal or Wise: the
   * company turned them on, the person is set up there, and the service
   * pays this currency.
   */
  managed: boolean;
};

type PayablesInput = {
  workspaceId: string;
  livemode: boolean;
  now: Date;
  /**
   * The currencies managed payouts pay on this install; none (the
   * default) where the install doesn't offer them.
   */
  managedCurrencies?: readonly string[];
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
  input: PayablesInput,
): Promise<Payable[]> {
  const owed = (await ledgerBalances(db, input)).filter((b) => b.due > 0n);
  const result: Payable[] = [];
  for (const group of payoutGroups(owed))
    result.push(...(await payableGroup(db, input, group)));
  return result;
}

async function payableGroup(
  db: Executor,
  input: PayablesInput,
  owed: Balance[],
): Promise<Payable[]> {
  const ids = [...new Set(owed.map((b) => b.affiliateId))];
  const currencies = new Set(input.managedCurrencies ?? []);
  const [people, open, { profiles, shared, managed }] = await Promise.all([
    db
      .select({
        id: affiliates.id,
        userId: affiliates.userId,
        name: user.name,
        email: user.email,
        programId: programs.id,
        programName: programs.name,
        minimumAmount: programs.minimumPayoutAmount,
        minimumCurrency: programs.minimumPayoutCurrency,
      })
      .from(affiliates)
      .innerJoin(user, eq(user.id, affiliates.userId))
      .innerJoin(programs, eq(programs.id, affiliates.programId))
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
    owedUsers(db, ids).then(async (userIds) => {
      const scope = { workspaceId: input.workspaceId, userIds };
      return {
        profiles: await payoutDetailsFor(db, scope),
        shared: await sharedPayoutAccounts(db, scope),
        managed: currencies.size
          ? await managedPayees(db, { ...input, userIds })
          : new Set<string>(),
      };
    }),
  ]);
  const byId = new Map(people.map((person) => [person.id, person]));
  const reserved = new Map(
    open.map((row) => [key(row.affiliateId, row.currency), row.amount]),
  );
  return owed.flatMap((balance) => {
    const person = byId.get(balance.affiliateId);
    if (!person) return [];
    const {
      programId,
      programName,
      minimumAmount,
      minimumCurrency,
      ...affiliate
    } = person;
    const below =
      minimumAmount !== null &&
      minimumCurrency === balance.currency &&
      balance.due < minimumAmount;
    return [
      {
        balance,
        affiliate,
        program: { id: programId, name: programName },
        inPayout:
          reserved.get(key(balance.affiliateId, balance.currency)) ?? null,
        belowMinimum: below ? minimumAmount : null,
        sharesAccountWith: shared.get(affiliate.userId) ?? null,
        profile: profiles.get(affiliate.userId) ?? null,
        managed:
          managed.has(affiliate.userId) && currencies.has(balance.currency),
      },
    ];
  });
}

/** The people behind these memberships. */
async function owedUsers(db: Executor, affiliateIds: string[]) {
  const rows = await db
    .selectDistinct({ userId: affiliates.userId })
    .from(affiliates)
    .where(inArray(affiliates.id, affiliateIds));
  return rows.map((row) => row.userId);
}

/**
 * Ready to go into a new payout: has details (or is paid through managed
 * payouts), nothing already open, and is owed at least the program's
 * minimum payout.
 */
export const isReady = (payable: Payable): boolean =>
  (payable.profile !== null || payable.managed) &&
  payable.inPayout === null &&
  payable.belowMinimum === null;
