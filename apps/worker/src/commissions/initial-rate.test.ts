import {
  createDb,
  ledgerEntries,
  programs,
  providerEvents,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { fakeStripe, permissionError } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import {
  invoice,
  refund,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
const logger = createLogger("worker", "silent");
const AT = 1_790_000_000;
const initialRule = {
  commissionDuration: "lifetime",
  commissionInitialBasisPoints: 5_000,
  commissionInitialPayments: 1,
} as const;
const charges = [sale("ch_second", AT + 60), sale("ch_first", AT)];
const source = () =>
  historyStripe({
    charges,
    invoices: { in_1: ["ch_first"], in_2: ["ch_second"] },
  });

beforeEach(() => resetDatabase(url));
afterAll(close);

async function send(
  type: string,
  object: Record<string, unknown>,
  stripe = source(),
) {
  const event = await storeEvent(db, { type, object });
  await processStripeEvent(
    { db, logger, hashIp, stripeFor: async () => stripe },
    event.id,
  );
  return event;
}

async function referred() {
  const seeded = await seedProgram(db, { program: initialRule });
  await send(
    "checkout.session.completed",
    subscriptionCheckout(seeded.click.id),
  );
  return seeded;
}

const paid = (id: string, at: number, intent: string) =>
  invoice({ id, payment_intent: intent, status_transitions: { paid_at: at } });

describe("initial-rate commissions", () => {
  it("uses sale order for reversed invoice delivery and duplicates", async () => {
    await referred();
    await send("invoice.paid", paid("in_2", AT + 60, "pi_ch_second"));
    await send("invoice.paid", paid("in_1", AT, "pi_ch_first"));
    await send("invoice.paid", paid("in_2", AT + 60, "pi_ch_second"));
    const earned = await allCommissions(db);
    expect(earned.map((row) => row.amount)).toEqual([2_450n, 980n]);
    expect(earned[0]?.rule).toMatchObject({
      initialReward: { basisPoints: 5_000, payments: 1 },
    });
    expect(await db.select().from(ledgerEntries)).toHaveLength(2);
  });

  it("keeps the recurring rate after refunding the initial sale", async () => {
    await referred();
    await send("invoice.paid", paid("in_1", AT, "pi_ch_first"));
    await deliver(
      db,
      "refund.created",
      refund({ payment_intent: "pi_ch_first" }),
    );
    await send("invoice.paid", paid("in_2", AT + 60, "pi_ch_second"));
    const earned = await allCommissions(db);
    expect(await netOf(db, earned[0]?.id ?? "")).toBe(0n);
    expect(earned[1]?.amount).toBe(980n);
    expect(await ledgerOf(db, earned[0]?.id ?? "")).toEqual([
      { kind: "earned", amount: 2_450n },
      { kind: "refund", amount: -2_450n },
    ]);
  });

  it("counts a successful sale even if it never earned a commission", async () => {
    await referred();
    await send("invoice.paid", paid("in_2", AT + 60, "pi_ch_second"));
    expect((await allCommissions(db)).map((row) => row.amount)).toEqual([980n]);
  });

  it("rolls back missing evidence and retries when source access recovers", async () => {
    await referred();
    const event = await storeEvent(db, {
      type: "invoice.paid",
      object: paid("in_1", AT, "pi_ch_first"),
    });
    const denied = fakeStripe(() => permissionError)("rk_test_denied");
    await expect(
      processStripeEvent(
        { db, logger, hashIp, stripeFor: async () => denied },
        event.id,
      ),
    ).rejects.toThrow("permissions");
    expect(await allCommissions(db)).toHaveLength(0);
    expect(await db.select().from(ledgerEntries)).toHaveLength(0);
    const [stored] = await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.id, event.id));
    expect(stored?.processedAt).toBeNull();
    await processStripeEvent(
      { db, logger, hashIp, stripeFor: async () => source() },
      event.id,
    );
    expect((await allCommissions(db))[0]?.amount).toBe(2_450n);
  });

  it("preserves imported progression instead of using prior commission count as sale count", async () => {
    const seeded = await seedProgram(db, { program: initialRule });
    await db.insert(referrals).values({
      workspaceId: seeded.workspaceId,
      programId: seeded.program.id,
      affiliateId: seeded.affiliate.id,
      livemode: false,
      stripeCustomerId: "cus_1",
      source: "import",
      importedCutoverAt: new Date((AT + 1) * 1000),
      importedFirstPaidAt: new Date(AT * 1000),
      importedCommissioned: 1,
    });
    await send("invoice.paid", paid("in_2", AT + 60, "pi_ch_second"));
    expect((await allCommissions(db))[0]?.amount).toBe(980n);
  });

  it("blocks imported progression when pre-cutover sales are missing", async () => {
    const seeded = await referred();
    await db
      .update(referrals)
      .set({
        importedCutoverAt: new Date((AT + 1) * 1000),
        importedFirstPaidAt: new Date(AT * 1000),
        importedCommissioned: 2,
      })
      .where(eq(referrals.workspaceId, seeded.workspaceId));
    await expect(
      send("invoice.paid", paid("in_2", AT + 60, "pi_ch_second")),
    ).rejects.toThrow("incomplete");
    expect(await allCommissions(db)).toHaveLength(0);
  });

  it("does not request history for flat rules or unreferenced customers in a mixed workspace", async () => {
    const seeded = await seedProgram(db, {
      program: { commissionDuration: "lifetime" },
    });
    await db.insert(programs).values({
      workspaceId: seeded.workspaceId,
      name: "Stepped",
      slug: `steps-${crypto.randomUUID()}`,
      websiteUrl: "https://example.com",
      commissionType: "percentage",
      commissionBasisPoints: 2_000,
      ...initialRule,
    });
    await deliver(
      db,
      "checkout.session.completed",
      subscriptionCheckout(seeded.click.id),
    );
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "customer.updated", {
      id: "cus_unreferred",
      metadata: {},
    });
    expect((await allCommissions(db))[0]?.amount).toBe(980n);
  });

  it("handles an invoice arriving before referral attribution", async () => {
    const seeded = await seedProgram(db, { program: initialRule });
    await deliver(db, "invoice.paid", paid("in_1", AT, "pi_ch_first"));
    await send(
      "checkout.session.completed",
      subscriptionCheckout(seeded.click.id),
    );
    expect((await allCommissions(db))[0]?.amount).toBe(2_450n);
  });

  it("blocks ambiguous sale ties and split invoice payments", async () => {
    await referred();
    const tied = historyStripe({
      charges: [sale("ch_a", AT), sale("ch_b", AT)],
      invoices: { in_1: ["ch_a"] },
    });
    await expect(
      send("invoice.paid", paid("in_1", AT, "pi_ch_a"), tied),
    ).rejects.toThrow("ambiguous");
    const split = historyStripe({
      charges,
      invoices: { in_1: ["ch_first", "ch_second"] },
    });
    await expect(
      send("invoice.paid", paid("in_1", AT, "pi_ch_first"), split),
    ).rejects.toThrow("one verified");
    expect(await allCommissions(db)).toHaveLength(0);
  });
});

it.each([20, 60])(
  "counts a purchase %i days before credit for rate but starts duration at the first commission",
  async (days) => {
    const { click } = await seedProgram(db, {
      program: {
        ...initialRule,
        commissionDuration: "months",
        commissionMonths: 1,
      },
    });
    const end = AT + 30 * 86400;
    const stripe = historyStripe({
      charges: [
        sale("prior", AT - days * 86400),
        sale("new", AT),
        sale("renewal", end),
      ],
      invoices: { in_first: ["new"], in_end: ["renewal"] },
    });
    await send(
      "checkout.session.completed",
      subscriptionCheckout(click.id),
      stripe,
    );
    await send("invoice.paid", paid("in_first", AT, "pi_new"), stripe);
    await send("invoice.paid", paid("in_end", end, "pi_renewal"), stripe);
    await send("invoice.paid", paid("in_first", AT, "pi_new"), stripe);
    expect(await allCommissions(db)).toMatchObject([
      { stripeInvoiceId: "in_first", amount: 980n },
    ]);
  },
);

it("holds an upward rate correction crossing the program review limit", async () => {
  const { click } = await seedProgram(db, {
    program: {
      ...initialRule,
      commissionInitialBasisPoints: 1000,
      reviewAboveCurrency: "USD",
      reviewAboveAmount: 700n,
    },
  });
  const recent = historyStripe({
    charges: [sale("ch_second", AT + 60)],
    invoices: { in_2: ["ch_second"] },
  });
  await send(
    "checkout.session.completed",
    subscriptionCheckout(click.id),
    recent,
  );
  await send("invoice.paid", paid("in_2", AT + 60, "pi_ch_second"), recent);
  expect(await allCommissions(db)).toMatchObject([
    { amount: 490n, review: "clear" },
  ]);
  await send("invoice.paid", paid("in_1", AT, "pi_ch_first"));
  const rows = await allCommissions(db);
  expect(await netOf(db, rows[1]?.id ?? "")).toBe(980n);
  expect(rows[1]?.review).toBe("held");
});
