import {
  type Database,
  type Executor,
  importedCustomers,
  type MigrationConnector,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";

/** A page of the connected account's Stripe customers. */
export type StripeCustomerPage = {
  /** Each customer, and the billing tool's ID it was labelled with. */
  customers: { id: string; reference: string | null }[];
  /** Where the next page starts; null after the last. */
  next: string | null;
};
export type StripeCustomerLister = (
  connectionId: string,
  after: string | null,
) => Promise<StripeCustomerPage>;

/**
 * At the switch, before activation: when a billing tool such as Chargebee
 * charges through Stripe, the source knows each customer by that tool's ID
 * (FirstPromoter's UID), and Stripe's customers carry the same ID in their
 * description. Stripe can't search descriptions, so this reads the
 * account's customers a page per step and notes, on each imported customer
 * without a Stripe ID, which Stripe customers carry its ID. Sources that
 * give Stripe IDs skip it.
 */
export async function matchBillingReferences(
  deps: {
    db: Database;
    boss: JobQueue;
    listStripeCustomers: StripeCustomerLister;
  },
  item: MigrationConnector,
) {
  const first = item.cursor === null;
  const page =
    first && !(await needsReferences(deps.db, item))
      ? { customers: [], next: null }
      : await deps.listStripeCustomers(item.stripeConnectionId, item.cursor);
  await deps.db.transaction(async (tx) => {
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    // A run starts afresh, so a customer relabelled since counts once.
    if (first)
      await tx
        .update(importedCustomers)
        .set({ billingReferenceMatches: [] })
        .where(customersOf(item));
    await recordMatches(tx, item, page.customers);
    await enqueueConnector(
      { tx, boss: deps.boss },
      current,
      page.next ? { cursor: page.next } : { phase: "activate", cursor: null },
    );
  });
}

const customersOf = (item: MigrationConnector) =>
  and(
    eq(importedCustomers.workspaceId, item.workspaceId),
    eq(importedCustomers.source, item.source),
    eq(importedCustomers.sourceAccount, item.sourceAccount ?? ""),
    eq(importedCustomers.livemode, item.livemode),
  );

const sourceId = sql<string>`${importedCustomers.profile}->>'uid'`;

/** Customers still to activate that the source knows only by its own ID. */
async function needsReferences(db: Database, item: MigrationConnector) {
  const [found] = await db
    .select({ id: importedCustomers.id })
    .from(importedCustomers)
    .where(
      and(
        customersOf(item),
        ne(importedCustomers.activationStatus, "active"),
        isNull(sql`${importedCustomers.profile}->>'stripeCustomerId'`),
        isNotNull(sourceId),
      ),
    )
    .limit(1);
  return Boolean(found);
}

async function recordMatches(
  tx: Executor,
  item: MigrationConnector,
  customers: StripeCustomerPage["customers"],
) {
  const labelled = customers.filter((customer) => customer.reference);
  if (!labelled.length) return;
  const references = [...new Set(labelled.map((c) => c.reference ?? ""))];
  const found = await tx
    .select({
      id: importedCustomers.id,
      reference: sourceId,
      matches: importedCustomers.billingReferenceMatches,
    })
    .from(importedCustomers)
    .where(and(customersOf(item), inArray(sourceId, references)));
  for (const customer of found) {
    const matches = new Set(customer.matches);
    for (const stripe of labelled)
      if (stripe.reference === customer.reference) matches.add(stripe.id);
    if (matches.size === customer.matches.length) continue;
    await tx
      .update(importedCustomers)
      .set({ billingReferenceMatches: [...matches] })
      .where(eq(importedCustomers.id, customer.id));
  }
}
