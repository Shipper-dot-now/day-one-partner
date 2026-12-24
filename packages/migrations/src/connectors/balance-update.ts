import {
  affiliates,
  type Database,
  type Executor,
  ledgerEntries,
  lockWorkspaceMoney,
  migrationConnectors,
  migrationRecords,
  user,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { eq, inArray, TransactionRollbackError } from "drizzle-orm";
import { importBalance } from "../balances.ts";
import { fingerprint, MigrationConflict } from "../records.ts";
import type { BalanceUpdatePreview } from "./balance-update-contracts.ts";
import { UPDATE_REVERSAL } from "./balance-update-current.ts";
import {
  type BalanceChange,
  type BalanceSkip,
  currentParts,
  partsOf,
  planBalanceUpdate,
  plannedParts,
} from "./balance-update-plan.ts";
import { importContext } from "./context.ts";
import { findConnector, readConnector } from "./store.ts";

type Scope = { workspaceId: string; id: string };
type Plan = Awaited<ReturnType<typeof planBalanceUpdate>>;

const planFingerprint = (revision: number, plan: Plan) =>
  fingerprint({
    revision,
    changes: plan.changes.map((c) => ({
      affiliateId: c.affiliateId,
      current: c.current.map((b) => b.entry.id),
      planned: c.planned,
    })),
  });

/**
 * What updating the import's opening balances to its current rules would
 * change, worked out in a transaction that is always rolled back.
 */
export async function previewBalanceUpdate(
  db: Database,
  scope: Scope,
): Promise<z.infer<typeof BalanceUpdatePreview>> {
  let preview: z.infer<typeof BalanceUpdatePreview> | undefined;
  try {
    await db.transaction(async (tx) => {
      const item = await readConnector(tx, scope);
      const plan = await planBalanceUpdate(tx, item);
      preview = {
        fingerprint: planFingerprint(item.balancesRevision, plan),
        ...(await describe(tx, plan)),
      };
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
  if (!preview) throw new MigrationConflict("Couldn't work out the update.");
  return preview;
}

/**
 * Applies the update previewed with `fingerprint`: for each affiliate
 * whose balances change, reverses the entries in effect and writes the
 * current rules' ones, each under its own key. Ledger entries are only
 * ever added. Nothing is written if the balances changed since.
 */
export function applyBalanceUpdate(
  db: Database,
  scope: Scope & { userId: string },
  input: { fingerprint: string },
): Promise<{ updated: number }> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, scope.workspaceId);
    const item = await findConnector(tx, scope);
    const plan = await planBalanceUpdate(tx, item);
    if (planFingerprint(item.balancesRevision, plan) !== input.fingerprint)
      throw new MigrationConflict(
        "The balances changed since you reviewed them. Review the update again.",
      );
    if (!plan.changes.length) return { updated: 0 };
    const revision = item.balancesRevision + 1;
    for (const change of plan.changes)
      await applyChange(tx, { item, change, revision, userId: scope.userId });
    await tx
      .update(migrationConnectors)
      .set({ balancesRevision: revision, updatedAt: new Date() })
      .where(eq(migrationConnectors.id, item.id));
    return { updated: plan.changes.length };
  });
}

async function applyChange(
  tx: Executor,
  input: {
    item: Awaited<ReturnType<typeof findConnector>>;
    change: BalanceChange;
    revision: number;
    userId: string;
  },
) {
  const { item, change, revision } = input;
  for (const { recordId, entry } of change.current) {
    const [reversal] = await tx
      .insert(ledgerEntries)
      .values({
        workspaceId: entry.workspaceId,
        livemode: entry.livemode,
        affiliateId: entry.affiliateId,
        kind: "opening_balance",
        openingBalanceHeld: entry.openingBalanceHeld,
        openingBalanceDueAt: entry.openingBalanceDueAt,
        amount: -entry.amount,
        currency: entry.currency,
        idempotencyKey: `${UPDATE_REVERSAL}${entry.id}`,
        stripeObjectId: entry.id,
      })
      .returning({ id: ledgerEntries.id });
    if (!reversal) throw new MigrationConflict("Could not reverse a balance.");
    await tx.insert(migrationRecords).values({
      workspaceId: item.workspaceId,
      source: item.source,
      sourceAccount: item.sourceAccount ?? "",
      livemode: item.livemode,
      kind: "balance_reversal",
      note: "Replaced when the import's balances were updated.",
      createdByUserId: input.userId,
      externalId: recordId,
      targetId: reversal.id,
      fingerprint: fingerprint({ revision, reversed: entry.id }),
    });
  }
  if (!change.planned.length) return;
  const ctx = await importContext(tx, item, change.programKey, {
    checkTerms: false,
  });
  for (const balance of change.planned)
    await importBalance(
      ctx,
      { ...balance, id: `${balance.id}:r${revision}` },
      { revision },
    );
}

const ZERO = (currency: string) => ({ amount: "0", currency });

/** The changes by affiliate and currency, with names, for review. */
async function describe(tx: Executor, plan: Plan) {
  const ids = [
    ...plan.changes.map((c) => c.affiliateId),
    ...plan.skipped.flatMap((s) => (s.affiliateId ? [s.affiliateId] : [])),
  ];
  const people = ids.length
    ? await tx
        .select({ id: affiliates.id, name: user.name, email: user.email })
        .from(affiliates)
        .innerJoin(user, eq(user.id, affiliates.userId))
        .where(inArray(affiliates.id, ids))
    : [];
  const person = new Map(people.map((p) => [p.id, p]));
  const affiliate = (id: string | null) => (id && person.get(id)) || null;
  return {
    changes: plan.changes.flatMap((change) => {
      const who = affiliate(change.affiliateId);
      if (!who) return [];
      const before = partsOf(currentParts(change.current));
      const after = partsOf(plannedParts(change.planned));
      const currencies = new Set(
        [...before.keys(), ...after.keys()].map(
          (key) => (JSON.parse(key) as [string])[0],
        ),
      );
      return [...currencies].map((currency) => ({
        affiliate: who,
        before: summary(before, currency),
        after: summary(after, currency),
      }));
    }),
    skipped: plan.skipped.map((skip: BalanceSkip) => ({
      referrer: skip.referrer,
      affiliate: affiliate(skip.affiliateId),
      reason: skip.reason,
      message: skip.message,
    })),
  };
}

/** Owed, pending and held in one currency now, from parts by key. */
function summary(parts: Map<string, bigint>, currency: string) {
  const now = Date.now();
  const totals = { owed: 0n, pending: 0n, held: 0n };
  for (const [key, amount] of parts) {
    const [cur, held, dueAt] = JSON.parse(key) as [
      string,
      boolean,
      string | null,
    ];
    if (cur !== currency) continue;
    if (held) totals.held += amount;
    else if (dueAt && Date.parse(dueAt) > now) totals.pending += amount;
    else totals.owed += amount;
  }
  return {
    owed: { ...ZERO(currency), amount: totals.owed.toString() },
    pending: { ...ZERO(currency), amount: totals.pending.toString() },
    held: { ...ZERO(currency), amount: totals.held.toString() },
  };
}
