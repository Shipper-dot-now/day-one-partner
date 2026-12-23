import {
  billingCharges,
  commissions,
  type Database,
  ledgerEntries,
  providerEvents,
  referrals,
} from "@dop/db";
import { isNull } from "drizzle-orm";
import type { seedProgram } from "./fixtures.ts";

type Seeded = Awaited<ReturnType<typeof seedProgram>>;

/**
 * A commission as the worker records it, for usage tests: the sale's
 * tax-free amount, its commission, and optionally a refund that took back
 * part of the commission.
 */
export async function saleCommission(
  db: Database,
  seeded: Seeded,
  input: {
    base: bigint;
    paidAt: Date;
    currency?: string;
    review?: "clear" | "held" | "rejected";
    /** Commission taken back by refunds. */
    refunded?: bigint;
  },
) {
  const currency = input.currency ?? "USD";
  const [referral] = await db
    .insert(referrals)
    .values({
      workspaceId: seeded.workspaceId,
      programId: seeded.program.id,
      affiliateId: seeded.affiliate.id,
      livemode: false,
      stripeCustomerId: `cus_${crypto.randomUUID()}`,
      source: "checkout",
    })
    .returning();
  if (!referral) throw new Error("no referral");
  const amount = input.base / 5n;
  const [row] = await db
    .insert(commissions)
    .values({
      workspaceId: seeded.workspaceId,
      programId: seeded.program.id,
      affiliateId: seeded.affiliate.id,
      referralId: referral.id,
      livemode: false,
      stripeInvoiceId: `in_${crypto.randomUUID()}`,
      paidAmount: input.base,
      baseAmount: input.base,
      saleCurrency: currency,
      amount,
      currency,
      rule: {},
      paidAt: input.paidAt,
      dueAt: input.paidAt,
      review: input.review ?? "clear",
    })
    .returning();
  if (!row) throw new Error("no commission");
  const entry = {
    workspaceId: seeded.workspaceId,
    livemode: false,
    affiliateId: seeded.affiliate.id,
    commissionId: row.id,
    currency,
  };
  await db.insert(ledgerEntries).values({
    ...entry,
    kind: "earned",
    amount,
    idempotencyKey: `earned:${row.id}`,
  });
  const takenBack =
    input.review === "rejected" ? amount : (input.refunded ?? 0n);
  if (takenBack > 0n) {
    await db.insert(ledgerEntries).values({
      ...entry,
      kind: input.review === "rejected" ? "rejected" : "refund",
      amount: -takenBack,
      idempotencyKey: `back:${row.id}`,
    });
  }
  return row;
}

/** As if every recorded fee's email went out and its day has come. */
export async function ownersTold(db: Database) {
  const then = new Date(0);
  await db
    .update(billingCharges)
    .set({ noticedAt: then, chargeFrom: then })
    .where(isNull(billingCharges.noticedAt));
}

/** A processed Stripe event from a connected account, owned by the workspace. */
export async function accountEvent(
  db: Database,
  input: {
    workspaceId: string;
    type: string;
    created: Date;
    object: Record<string, unknown>;
    id?: string;
  },
) {
  await db.insert(providerEvents).values({
    provider: "stripe",
    providerEventId: input.id ?? `evt_${crypto.randomUUID()}`,
    providerAccountId: "acct_merchant",
    livemode: false,
    type: input.type,
    workspaceId: input.workspaceId,
    processedAt: input.created,
    receivedAt: input.created,
    payload: {
      type: input.type,
      created: Math.floor(input.created.getTime() / 1000),
      data: { object: input.object },
    },
  });
}

/** An event from our own Stripe account, as the billing webhook stores it. */
export async function billingEvent(
  db: Database,
  input: {
    type: string;
    created: Date;
    object: Record<string, unknown>;
    /** What changed, as Stripe sends it on `*.updated` events. */
    previous?: Record<string, unknown>;
  },
) {
  const [row] = await db
    .insert(providerEvents)
    .values({
      provider: "stripe_billing",
      providerEventId: `evt_${crypto.randomUUID()}`,
      livemode: false,
      type: input.type,
      payload: {
        type: input.type,
        livemode: false,
        created: Math.floor(input.created.getTime() / 1000),
        data: {
          object: input.object,
          ...(input.previous && { previous_attributes: input.previous }),
        },
      },
    })
    .returning();
  if (!row) throw new Error("no event");
  return row;
}
