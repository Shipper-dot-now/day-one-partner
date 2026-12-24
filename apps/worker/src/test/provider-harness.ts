import {
  type Database,
  type PaymentProvider,
  providerConnections,
  providerEvents,
} from "@dop/db";
import { createLogger } from "@dop/logger";
import { and, eq } from "drizzle-orm";
import { processStripeEvent } from "../stripe-events/process.ts";
import { hashIp } from "./commission-harness.ts";
import { seedProgram } from "./fixtures.ts";

export const SELLER = "seller_1";
const logger = createLogger("worker", "silent");

/** A program (see seedProgram) whose workspace has a Paddle or Polar account. */
export async function seedProviderProgram(
  db: Database,
  provider: PaymentProvider,
  options: Parameters<typeof seedProgram>[1] = {},
) {
  const seeded = await seedProgram(db, options);
  const [connection] = await db
    .insert(providerConnections)
    .values({
      workspaceId: seeded.workspaceId,
      provider,
      accountId: SELLER,
      livemode: false,
      apiKeyCiphertext: "v1.x.x.x",
      webhookId: "hook_1",
      webhookSecretCiphertext: "v1.x.x.x",
      connectedAt: new Date(Date.now() - 60 * 60 * 1000),
    })
    .returning();
  if (!connection) throw new Error("no connection");
  return { ...seeded, connection };
}

/**
 * Stores a Paddle or Polar event the way the webhook does, and processes
 * it as the worker would. Paddle's carry event_id and occurred_at; Polar's
 * a type and timestamp.
 */
export async function deliverProvider(
  db: Database,
  event: {
    provider: PaymentProvider;
    type: string;
    data: Record<string, unknown>;
    occurredAt?: string;
    customerEmail?: string | null;
    /** The customer's payments as the provider's API lists them. */
    history?: Record<string, unknown>[];
  },
) {
  const eventId = `evt_${crypto.randomUUID()}`;
  // Stored for the workspace whose connection received it, as the webhook
  // and catch-up do.
  const [receiver] = await db
    .select({ workspaceId: providerConnections.workspaceId })
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.provider, event.provider),
        eq(providerConnections.accountId, SELLER),
      ),
    );
  const occurredAt = event.occurredAt ?? new Date().toISOString();
  const payload =
    event.provider === "paddle"
      ? {
          event_id: eventId,
          event_type: event.type,
          occurred_at: occurredAt,
          data: event.data,
        }
      : { type: event.type, timestamp: occurredAt, data: event.data };
  const [row] = await db
    .insert(providerEvents)
    .values({
      provider: event.provider,
      providerEventId: eventId,
      providerAccountId: SELLER,
      workspaceId: receiver?.workspaceId ?? null,
      livemode: false,
      type: event.type,
      payload,
    })
    .returning();
  if (!row) throw new Error("no event row");
  const outcome = await processStripeEvent(
    {
      db,
      logger,
      hashIp,
      paddleEmail: () => Promise.resolve(event.customerEmail ?? null),
      providerPayments: () =>
        event.history
          ? Promise.resolve(event.history)
          : Promise.reject(new Error("no payment history")),
    },
    row.id,
  );
  if (outcome !== "processed") throw new Error(`${event.type}: ${outcome}`);
  return row;
}

/** A completed Paddle transaction: 120.00 EUR paid, 20.00 of it tax. */
export function paddleTransaction(
  overrides: Record<string, unknown> & { paidAt?: Date } = {},
) {
  const { paidAt = new Date(), ...rest } = overrides;
  return {
    id: "txn_1",
    status: "completed",
    customer_id: "ctm_1",
    subscription_id: "sub_1",
    custom_data: null,
    billed_at: paidAt.toISOString(),
    created_at: paidAt.toISOString(),
    details: {
      totals: {
        total: "12000",
        tax: "2000",
        grand_total: "12000",
        currency_code: "EUR",
      },
    },
    payments: [{ status: "captured", captured_at: paidAt.toISOString() }],
    ...rest,
  };
}

/** A Paddle adjustment on txn_1: an approved refund of 60.00 by default. */
export const paddleAdjustment = (overrides: Record<string, unknown> = {}) => ({
  id: "adj_1",
  action: "refund",
  status: "approved",
  transaction_id: "txn_1",
  customer_id: "ctm_1",
  totals: { total: "6000", currency_code: "EUR" },
  ...overrides,
});

/** A paid Polar order: 108.00 USD, 18.00 of it tax. */
export function polarOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: "order-1",
    paid: true,
    status: "paid",
    created_at: new Date().toISOString(),
    customer_id: "customer-1",
    subscription_id: "subscription-1",
    currency: "usd",
    net_amount: 9000,
    tax_amount: 1800,
    total_amount: 10800,
    metadata: {},
    customer: { email: "buyer@example.com", metadata: {} },
    ...overrides,
  };
}
