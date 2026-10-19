import {
  type Database,
  type StripeConnection,
  stripeConnections,
} from "@dop/db";
import { type Stripe, stripeErrorKind } from "@dop/stripe";
import { and, eq } from "drizzle-orm";

type RecoveryInput = {
  db: Database;
  stripe: Stripe;
  connection: StripeConnection;
};
type Discovery = { oldest: string | null } | null;
export type EventStream = {
  events: AsyncIterable<Stripe.Event> | Iterable<Stripe.Event>;
};
const MAX_DISCOVERY_PAGES = 10;

/** A replaced or disconnected connection must not inherit an old fetch's state. */
export function connectionScope(connection: StripeConnection) {
  return and(
    eq(stripeConnections.id, connection.id),
    eq(stripeConnections.stripeAccountId, connection.stripeAccountId),
    eq(stripeConnections.apiKeyCiphertext, connection.apiKeyCiphertext ?? ""),
    eq(stripeConnections.status, "active"),
    eq(stripeConnections.method, "restricted_key"),
  );
}

async function checkpoint(
  input: RecoveryInput,
  cursor: string | null,
  ready: boolean,
) {
  const updated = await input.db
    .update(stripeConnections)
    .set({ eventsRecoveryCursor: cursor, eventsRecoveryReady: ready })
    .where(connectionScope(input.connection))
    .returning({ id: stripeConnections.id });
  if (!updated.length)
    throw new Error("Stripe connection changed during recovery");
}

/** Discover backward, saving each page before fetching the next one. */
async function discover(input: RecoveryInput): Promise<Discovery> {
  let cursor = input.connection.eventsRecoveryCursor;
  if (input.connection.eventsRecoveryReady && cursor) return { oldest: cursor };
  for (let pageNumber = 0; pageNumber < MAX_DISCOVERY_PAGES; pageNumber += 1) {
    let page: Stripe.ApiList<Stripe.Event>;
    try {
      page = await input.stripe.events.list({
        created: {
          gte: Math.floor(input.connection.connectedAt.getTime() / 1000),
        },
        limit: 100,
        ...(cursor ? { starting_after: cursor } : {}),
      });
    } catch (error) {
      if (stripeErrorKind(error) !== "resource_missing") throw error;
      await checkpoint(input, null, false);
      return null;
    }
    cursor = page.data.at(-1)?.id ?? cursor;
    await checkpoint(input, cursor, !page.has_more && cursor !== null);
    if (!page.has_more) return { oldest: cursor };
  }
  return null;
}

async function* fromOldest(stripe: Stripe, oldest: Stripe.Event) {
  yield oldest;
  // Stripe's ending_before iterator traverses newer events oldest first.
  yield* stripe.events.list({ ending_before: oldest.id, limit: 100 });
}

/** Null means discovery is checkpointed and should continue next run. */
export async function recoverEvents(
  input: RecoveryInput,
): Promise<EventStream | null> {
  const found = await discover(input);
  if (!found) return null;
  if (!found.oldest) return { events: [] };
  try {
    const oldest = await input.stripe.events.retrieve(found.oldest);
    return { events: fromOldest(input.stripe, oldest) };
  } catch (error) {
    if (stripeErrorKind(error) !== "resource_missing") throw error;
    await checkpoint(input, null, false);
    return null;
  }
}
