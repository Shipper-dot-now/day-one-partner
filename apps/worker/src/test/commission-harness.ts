import { createIpHasher } from "@dop/core";
import { commissions, type Database, ledgerEntries } from "@dop/db";
import { createLogger } from "@dop/logger";
import { asc, eq } from "drizzle-orm";
import { processStripeEvent } from "../stripe-events/process.ts";
import { storeEvent } from "./fixtures.ts";

export const hashIp = createIpHasher("test-secret");
const logger = createLogger("worker", "silent");

/** Stores a Stripe event and processes it, as the worker would. */
export async function deliver(
  db: Database,
  type: string,
  object: Record<string, unknown>,
) {
  const event = await storeEvent(db, { type, object });
  const outcome = await processStripeEvent({ db, logger, hashIp }, event.id);
  if (outcome !== "processed") throw new Error(`event ${type}: ${outcome}`);
}

export const allCommissions = (db: Database) =>
  db.select().from(commissions).orderBy(asc(commissions.paidAt));

/** The ledger for one commission, oldest first, as kind and amount. */
export async function ledgerOf(db: Database, commissionId: string) {
  const entries = await db
    .select({ kind: ledgerEntries.kind, amount: ledgerEntries.amount })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.commissionId, commissionId))
    .orderBy(asc(ledgerEntries.createdAt));
  return entries;
}

/** What's left of a commission after every entry. */
export async function netOf(db: Database, commissionId: string) {
  const entries = await ledgerOf(db, commissionId);
  return entries.reduce((sum, entry) => sum + entry.amount, 0n);
}
