import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords as records,
} from "@dop/db";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import {
  datedWithoutSourceStatus,
  restoreSourceStatus,
} from "./source-status.ts";

const DAY_MS = 86_400_000;
const DEFAULT_HOLD_DAYS = 30;

type Payable = {
  id: string;
  externalId: string;
  createdAt: string;
  amount: bigint;
};

/**
 * FirstPromoter splits what it owes a promoter in each campaign: "due" (it
 * would pay it now) and the rest, still in its hold period. Its API gives
 * the due figure but no dates, and it pays the oldest commissions first, so
 * the newest commissions beyond the due figure are the ones not due yet.
 * Each is dated one hold period after it was earned, and imports pending
 * until then rather than owed now. When the commissions don't add up to the
 * due figure exactly, none counts as due: none is paid early. One whose
 * date has already passed though FirstPromoter still holds it is held for
 * the company's review. It starts again from FirstPromoter's own statuses
 * each time, so running it again gives the same result.
 */
export async function dateFirstpromoterCommissions(
  tx: Executor,
  item: MigrationConnector,
) {
  // FirstPromoter gives no dates: any on these commissions were worked out.
  if (await datedWithoutSourceStatus(tx, item)) return;
  await restoreSourceStatus(tx, item, { clearDueAt: true });
  const [payable, due, holdDays] = await Promise.all([
    payableCommissions(tx, item),
    dueByCampaign(tx, item),
    holdDaysByCampaign(tx, item),
  ]);
  const asOf = item.cutoverAt ?? new Date();
  const dated: { id: string; dueAt: string }[] = [];
  const held: string[] = [];
  for (const [key, rows] of payable) {
    const days = holdDays.get(key.split(":")[1] ?? "") ?? DEFAULT_HOLD_DAYS;
    for (const row of notYetDue(rows, due.get(key) ?? 0n)) {
      const dueAt = new Date(Date.parse(row.createdAt) + days * DAY_MS);
      if (dueAt > asOf) dated.push({ id: row.id, dueAt: dueAt.toISOString() });
      else held.push(row.id);
    }
  }
  for (const row of dated)
    await tx
      .update(records)
      .set({
        data: sql`jsonb_set(${records.data}, '{dueAt}', to_jsonb(${row.dueAt}::text))`,
      })
      .where(eq(records.id, row.id));
  if (held.length)
    await tx
      .update(records)
      .set({ data: sql`jsonb_set(${records.data}, '{status}', '"held"')` })
      .where(and(eq(records.connectorId, item.id), inArray(records.id, held)));
}

/** The newest commissions beyond what FirstPromoter says is due. */
function notYetDue(rows: Payable[], due: bigint): Payable[] {
  const oldestFirst = [...rows].sort(
    (a, b) =>
      Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
      a.externalId.localeCompare(b.externalId),
  );
  let running = 0n;
  for (const [index, row] of oldestFirst.entries()) {
    if (running === due) return oldestFirst.slice(index);
    running += row.amount;
  }
  return running === due ? [] : oldestFirst;
}

/** Approved, unpaid, readable commissions, by promoter and campaign. */
async function payableCommissions(tx: Executor, item: MigrationConnector) {
  const rows = await tx
    .select({
      id: records.id,
      externalId: records.externalId,
      programKey: records.programKey,
      promoter: sql<string>`${records.data}->>'promoterId'`,
      createdAt: sql<string>`${records.data}->>'createdAt'`,
      amount: sql<string>`${records.data}->>'amount'`,
    })
    .from(records)
    .where(
      and(
        eq(records.connectorId, item.id),
        eq(records.kind, "commission"),
        sql`${records.data}->>'status' = 'payable' and cardinality(${records.issues}) = 0 and ${records.data}->>'amount' ~ '^-?[0-9]+$' and ${records.data}->>'createdAt' is not null`,
      ),
    );
  const byGroup = new Map<string, Payable[]>();
  for (const row of rows) {
    const key = `${row.promoter}:${row.programKey}`;
    const group = byGroup.get(key) ?? [];
    group.push({ ...row, amount: BigInt(row.amount) });
    byGroup.set(key, group);
  }
  return byGroup;
}

/** What FirstPromoter says is due, by promoter and campaign. */
async function dueByCampaign(tx: Executor, item: MigrationConnector) {
  const rows = await tx
    .select({
      original: sql<Record<string, unknown>>`${records.data}->'original'`,
    })
    .from(records)
    .where(
      and(
        eq(records.connectorId, item.id),
        eq(records.kind, "configuration"),
        like(records.externalId, "balance:%"),
      ),
    );
  const due = new Map<string, bigint>();
  for (const { original } of rows) {
    const campaigns = original.due_by_campaign;
    if (!campaigns || typeof campaigns !== "object") continue;
    for (const [campaign, cash] of Object.entries(campaigns))
      if (typeof cash === "number" && Number.isSafeInteger(cash))
        due.set(`${String(original.promoter_id)}:${campaign}`, BigInt(cash));
  }
  return due;
}

/** Each campaign's hold period, as the summary read it. */
async function holdDaysByCampaign(tx: Executor, item: MigrationConnector) {
  const rows = await tx
    .select({
      campaign: records.externalId,
      days: sql<number | null>`(${records.data}->'rule'->>'holdDays')::integer`,
    })
    .from(records)
    .where(and(eq(records.connectorId, item.id), eq(records.kind, "program")));
  return new Map(
    rows.flatMap((row) =>
      row.days === null ? [] : [[row.campaign, row.days]],
    ),
  );
}
