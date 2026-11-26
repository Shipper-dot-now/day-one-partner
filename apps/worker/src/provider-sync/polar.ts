import {
  type PolarClient,
  polarEventId,
  readPolarDispute,
} from "@dop/providers";
import { POLAR_DISPUTE_EVENT } from "../provider-events/polar.ts";
import type { SyncInput, SyncOutcome } from "./paddle.ts";

const MAX_PAGES = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Refunds settle within days of being made. */
const REFUND_LOOKBACK_MS = 7 * DAY_MS;
/** Disputes are decided weeks or months after they're opened. */
const DISPUTE_LOOKBACK_MS = 120 * DAY_MS;

type Page = { items: Record<string, unknown>[]; hasMore: boolean };

const createdAt = (item: Record<string, unknown>) =>
  typeof item.created_at === "string" ? new Date(item.created_at) : null;

/** Stores one item as the event it would have arrived as, if new. */
function store(input: SyncInput, type: string, item: Record<string, unknown>) {
  const eventId = polarEventId(type, item);
  if (!eventId) return Promise.resolve(false);
  return input.record({
    provider: "polar",
    eventId,
    type,
    accountId: input.accountId,
    workspaceId: input.workspaceId,
    livemode: input.livemode,
    payload: { type, timestamp: new Date().toISOString(), data: item },
  });
}

/** Paid orders since `from`, oldest first. */
async function syncOrders(client: PolarClient, input: SyncInput) {
  let stored = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { items, hasMore } = await client.orders({ from: input.from, page });
    for (const order of items)
      if (await store(input, "order.paid", order)) stored += 1;
    const last = items.at(-1);
    if (!hasMore || !last) return { stored, through: null };
    if (page === MAX_PAGES) return { stored, through: createdAt(last) };
  }
  return { stored, through: null };
}

/** Pages newest first until items are older than `until`. */
async function syncNewest(
  input: SyncInput,
  options: {
    list: (page: number) => Promise<Page>;
    until: Date;
    type: (item: Record<string, unknown>) => string | null;
  },
) {
  let stored = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { items, hasMore } = await options.list(page);
    for (const item of items) {
      const type = options.type(item);
      if (type && (await store(input, type, item))) stored += 1;
    }
    const oldest = createdAt(items.at(-1) ?? {});
    if (!hasMore || !oldest || oldest < options.until) break;
  }
  return stored;
}

/**
 * Stores what Polar's webhook would have told us since `from`: paid
 * orders, refunds, and lost or won disputes (which Polar has no events
 * for). Each is stored under the id the webhook's copy gets, so nothing
 * is stored twice.
 */
export async function syncPolar(
  client: PolarClient,
  input: SyncInput,
): Promise<SyncOutcome> {
  const orders = await syncOrders(client, input);
  const refunds = await syncNewest(input, {
    list: (page) => client.refunds({ page }),
    until: new Date(input.from.getTime() - REFUND_LOOKBACK_MS),
    type: () => "refund.updated",
  });
  const disputes = await syncNewest(input, {
    list: (page) => client.disputes({ page }),
    until: new Date(input.from.getTime() - DISPUTE_LOOKBACK_MS),
    type: (item) => (readPolarDispute(item) ? POLAR_DISPUTE_EVENT : null),
  });
  return {
    stored: orders.stored + refunds + disputes,
    through: orders.through,
  };
}
