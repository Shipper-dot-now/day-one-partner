import {
  type Database,
  type MigrationConnector,
  migrationConnectorRecords as records,
} from "@dop/db";
import { and, countDistinct, eq, like, lte, type SQL } from "drizzle-orm";
import { countedRecord } from "./record-counts.ts";

type Phase = MigrationConnector["phase"];

/**
 * The records each importing step works through, in the order the steps
 * run. Discount codes are configuration records; the other steps are
 * quick checks with nothing to count.
 */
const steps = [
  { phase: "programs", kind: "program" },
  { phase: "promoters", kind: "promoter" },
  { phase: "codes", kind: null },
  { phase: "customers", kind: "customer" },
  { phase: "balances", kind: "commission" },
  { phase: "activate", kind: "customer" },
] as const;
type Step = (typeof steps)[number];
const order: Phase[] = [
  "discover",
  "reconcile",
  "prepare",
  ...steps.map((step) => step.phase),
  "finish",
];

const discountCodes = and(
  eq(records.kind, "configuration"),
  like(records.externalId, "discount:%"),
);

async function countRecords(
  db: Database,
  item: MigrationConnector,
  where: SQL | undefined,
) {
  const [row] = await db
    .select({ count: countDistinct(countedRecord) })
    .from(records)
    .where(and(eq(records.connectorId, item.id), where));
  return row?.count ?? 0;
}

/** How many of the current step's records it has finished. */
function countFinished(db: Database, item: MigrationConnector, step: Step) {
  const finished =
    item.phase === "balances"
      ? eq(records.processed, true)
      : item.cursor && lte(records.id, item.cursor);
  if (!finished) return 0;
  const scope = step.kind ? eq(records.kind, step.kind) : discountCodes;
  return countRecords(db, item, and(scope, finished));
}

/** A numbered page's number; null for an opaque cursor. */
function pageOf(cursor: string | null) {
  if (cursor === null) return 1;
  return /^\d+$/.test(cursor) ? Number(cursor) : null;
}

/**
 * What it's reading from the source now: the list, its page, and how many
 * lookups of that list are queued (one per affiliate, for links).
 */
function readingOf(item: MigrationConnector) {
  const [task] = item.tasks;
  if (item.phase !== "discover" || !task) return null;
  return {
    resource: task.resource,
    page: pageOf(task.cursor),
    left: item.tasks.filter((queued) => queued.resource === task.resource)
      .length,
  };
}

/**
 * How far a running import has got: what it's reading, the current step's
 * records, all the records it works through, and how long since it last
 * moved, so a slow import can be told from a stuck one. Null once it isn't
 * running. `totalOf` gives the record counts the status already has.
 */
export async function connectorProgress(
  db: Database,
  item: MigrationConnector,
  totalOf: (kind: string) => number,
) {
  if (!["discovering", "switching"].includes(item.status)) return null;
  const idleSeconds = Math.max(
    0,
    Math.round((Date.now() - item.updatedAt.getTime()) / 1000),
  );
  const reading = readingOf(item);
  if (item.status === "discovering")
    return { idleSeconds, reading, step: null, overall: null };
  const codes = await countRecords(db, item, discountCodes);
  const stepTotal = (step: Step) => (step.kind ? totalOf(step.kind) : codes);
  const current = steps.find((step) => step.phase === item.phase);
  const at = order.indexOf(item.phase);
  const before = steps.filter((step) => order.indexOf(step.phase) < at);
  const sum = (list: readonly Step[]) =>
    list.reduce((n, step) => n + stepTotal(step), 0);
  if (!current)
    return {
      idleSeconds,
      reading,
      step: null,
      overall: { done: sum(before), total: sum(steps) },
    };
  const total = stepTotal(current);
  const done = Math.min(await countFinished(db, item, current), total);
  return {
    idleSeconds,
    reading,
    step: { done, total },
    overall: { done: sum(before) + done, total: sum(steps) },
  };
}
