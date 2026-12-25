import { type Database, providerEvents } from "@dop/db";
import type { Stripe } from "@dop/stripe";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { customerOfEvent } from "../stripe-events/references.ts";

export type CaptureScope = {
  db: Database;
  workspaceId: string;
  stripeAccountId?: string | undefined;
  livemode: boolean;
};

const Successful = z.object({
  paid: z.boolean(),
  captured: z.boolean(),
  amount: z.number().int().nonnegative(),
  amount_captured: z.number().int().nonnegative(),
  created: z.number().int(),
});

/** A refunded purchase still counts. An authorization never does. */
export function collectedFunds(
  charge: Stripe.Charge,
  scope?: { customerId: string; livemode: boolean },
) {
  if (charge.status !== "succeeded") return false;
  const { paid, captured, amount, amount_captured } = Successful.parse(charge);
  if (!paid || !captured || amount <= 0 || amount_captured <= 0) return false;
  const customer =
    typeof charge.customer === "string" ? charge.customer : charge.customer?.id;
  if (
    scope &&
    (customer !== scope.customerId || charge.livemode !== scope.livemode)
  )
    throw new Error(
      "Successful payment history returned a different customer or mode",
    );
  return true;
}

const Evidence = z.object({
  created: z.number().int(),
  data: z.object({
    object: z.object({
      id: z.string(),
      captured: z.boolean(),
      amount_captured: z.number().int(),
      status: z.string(),
    }),
  }),
});

/** A manual charge's creation is only its authorization. A capture event
 * can be stored but still waiting for its own processing job. */
export async function captureTimes(scope: CaptureScope, customerId: string) {
  const { db, workspaceId, livemode, stripeAccountId } = scope;
  const rows = await db
    .select({ type: providerEvents.type, payload: providerEvents.payload })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.provider, "stripe"),
        eq(providerEvents.livemode, livemode),
        stripeAccountId
          ? eq(providerEvents.providerAccountId, stripeAccountId)
          : undefined,
        or(
          eq(providerEvents.workspaceId, workspaceId),
          stripeAccountId ? isNull(providerEvents.workspaceId) : undefined,
        ),
        inArray(providerEvents.type, ["charge.succeeded", "charge.captured"]),
        sql`${customerOfEvent} = ${customerId}`,
      ),
    );
  return timesOf(rows);
}

function timesOf(rows: { type: string; payload: unknown }[]) {
  const times = new Map<string, Date | null>();
  for (const row of rows) {
    const event = Evidence.safeParse(row.payload).data;
    if (!event) continue;
    const charge = event.data.object;
    if (!charge.captured) {
      if (!times.has(charge.id)) times.set(charge.id, null);
    } else if (
      row.type === "charge.captured" &&
      charge.status === "succeeded" &&
      charge.amount_captured > 0
    ) {
      const at = new Date(event.created * 1000);
      const known = times.get(charge.id);
      if (!known || at < known) times.set(charge.id, at);
    }
  }
  return times;
}

const DAY_SECONDS = 24 * 60 * 60;
/** Stripe lists events for 30 days; one more leaves room for the edge. */
const EVENTS_KEPT_SECONDS = 31 * DAY_SECONDS;
/** The longest a card authorization can wait for its capture. */
const LONGEST_HOLD_SECONDS = 31 * DAY_SECONDS;

type PaymentTimeInput = {
  times: Map<string, Date | null>;
  stripe: Stripe;
  charge: {
    id: string;
    created: number;
    payment_intent: string | { capture_method?: string } | null;
  };
};

export async function paymentTime(input: PaymentTimeInput) {
  return (await paymentTimeEvidence(input)).at;
}

/**
 * When a charge's money was collected. A recent manual capture without its
 * event throws, so a hold never starts at authorization and the job tries
 * again. Once Stripe has dropped the event, trying again can't help: the
 * capture is then known to be older than every event Stripe still lists,
 * and the authorization stands in for it, marked as approximate.
 */
export async function paymentTimeEvidence(
  input: PaymentTimeInput,
): Promise<{ at: Date; approximate: boolean }> {
  const { times, stripe, charge } = input;
  const known = times.get(charge.id);
  if (known) return { at: known, approximate: false };
  const created = new Date(charge.created * 1000);
  const intent = charge.payment_intent;
  if (
    known !== null &&
    (typeof intent === "string" || intent?.capture_method !== "manual")
  )
    return { at: created, approximate: false };
  const age = Date.now() / 1000 - charge.created;
  // Any capture was too long ago to be listed, so Stripe isn't asked.
  if (age > EVENTS_KEPT_SECONDS + LONGEST_HOLD_SECONDS)
    return { at: created, approximate: true };
  for await (const event of stripe.events.list({
    type: "charge.captured",
    created: { gte: charge.created },
    limit: 100,
  })) {
    const evidence = Evidence.safeParse(event).data;
    const object = evidence?.data.object;
    if (
      evidence &&
      object?.id === charge.id &&
      object.captured &&
      object.amount_captured > 0 &&
      object.status === "succeeded"
    )
      return { at: new Date(evidence.created * 1000), approximate: false };
  }
  if (age > EVENTS_KEPT_SECONDS) return { at: created, approximate: true };
  throw new Error("Cannot verify when a manual charge was captured");
}
