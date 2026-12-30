import {
  companyPayoutDetails,
  createDb,
  ledgerEntries,
  managedPayoutRecipients,
  managedPayoutTaxForms,
  payoutAccounts,
  payoutSchedules,
  payouts,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import {
  type ManagedPayouts,
  type OutgoingPayment,
  type PaymentStatus,
  ProviderRefusedError,
} from "@dop/providers";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import {
  fakePayPal,
  payoutDeps,
  payoutRow,
  seedSending,
} from "../test/payout-harness.ts";
import { runPayoutSchedules } from "./schedule.ts";
import { sendPayoutBatch } from "./send.ts";
import { canSend } from "./sender.ts";
import { syncSentPayouts } from "./sync.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const NOW = new Date();

beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** A scripted managed payouts service: what it sent, and what it answers. */
function fakeService() {
  const state = {
    sent: [] as { payments: OutgoingPayment[]; key: string }[],
    refuse: null as string | null,
    outcome: "paid" as PaymentStatus["outcome"],
    reason: null as string | null,
  };
  const unused = () => Promise.reject(new Error("not used here"));
  const managed: ManagedPayouts = {
    terms: {
      feeBasisPoints: 300,
      minimumFee: { USD: 100n },
      currencies: ["USD"],
      countries: ["US"],
    },
    quote: () => [],
    sender: () => ({
      prepare: () => Promise.resolve(),
      send: (payments, batch) => {
        if (state.refuse) throw new ProviderRefusedError(state.refuse);
        state.sent.push({ payments, key: batch.key });
        return Promise.resolve({
          providerBatchId: "funding-1",
          items: payments.map((p) => ({
            key: p.key,
            providerItemId: null,
            error: null,
          })),
        });
      },
      status: (sent) =>
        Promise.resolve(
          sent.map((s) => ({
            key: s.key,
            outcome: state.outcome,
            providerStatus:
              state.outcome === "paid" ? "TRANSFERRED" : "FUNDING",
            providerItemId: state.outcome === "paid" ? "tr_1" : null,
            reason: state.reason,
          })),
        ),
    }),
    funding: { start: unused, finish: unused },
    recipients: { view: unused, onboard: unused, submitTaxForm: unused },
  };
  return { state, managed };
}

/** The PayPal seed, turned into a managed payout asked to be sent. */
async function seedManaged() {
  const seeded = await seedSending(db);
  await db
    .update(payoutAccounts)
    .set({ provider: "managed", accountId: "cus_1" })
    .where(eq(payoutAccounts.workspaceId, seeded.workspaceId));
  await db
    .update(payouts)
    .set({ method: "managed", sentVia: "managed" })
    .where(eq(payouts.id, seeded.payout.id));
  return seeded;
}

describe("sending managed payouts", () => {
  it("go through the service's sender, and its answer settles them", async () => {
    const { state, managed } = fakeService();
    const deps = payoutDeps(db, fakePayPal(), managed);
    const { batch, payout, workspaceId } = await seedManaged();
    const input = { batchId: batch.id, provider: "managed" as const };

    expect(await sendPayoutBatch(deps, input, NOW)).toBe("sent");
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]?.payments).toEqual([
      expect.objectContaining({ key: payout.id, amount: 980n }),
    ]);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      sentAt: NOW,
      providerBatchId: "funding-1",
      providerStatus: "PENDING",
    });
    // Still waiting for the company's charge: it says why, nothing else.
    state.outcome = "pending";
    state.reason = "Waiting for your bank payment to clear.";
    await syncSentPayouts(deps, NOW);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "pending",
      providerStatus: "FUNDING",
      providerError: "Waiting for your bank payment to clear.",
    });
    // Paid, the reason it was waiting is gone.
    state.outcome = "paid";
    state.reason = null;
    await syncSentPayouts(deps, NOW);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "paid",
      providerItemId: "tr_1",
      providerError: null,
    });
    const entries = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.workspaceId, workspaceId));
    expect(entries.filter((e) => e.kind === "payout")).toEqual([
      expect.objectContaining({ amount: -980n }),
    ]);
    // A repeat sends nothing.
    expect(await sendPayoutBatch(deps, input, NOW)).toBe("nothing");
    expect(state.sent).toHaveLength(1);
  });

  it("come back to pay by hand when the service refuses the send", async () => {
    const { state, managed } = fakeService();
    state.refuse = "Your card was declined. Update it, then send again.";
    const deps = payoutDeps(db, fakePayPal(), managed);
    const { batch, payout } = await seedManaged();

    expect(
      await sendPayoutBatch(
        deps,
        { batchId: batch.id, provider: "managed" },
        NOW,
      ),
    ).toBe("released");
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "pending",
      sentVia: null,
      sendKey: null,
      providerError: "Your card was declined. Update it, then send again.",
    });
  });

  it("aren't sent where the install doesn't offer them", () => {
    const deps = payoutDeps(db, fakePayPal());
    expect(canSend(deps, "managed")).toBe(false);
    expect(canSend(deps, "paypal")).toBe(true);
    const { managed } = fakeService();
    expect(canSend({ ...deps, managedPayouts: managed }, "managed")).toBe(true);
  });

  it("go out on the monthly schedule to a ready promoter", async () => {
    const { managed } = fakeService();
    const deps = payoutDeps(db, fakePayPal(), managed);
    const { workspaceId, payout, affiliate } = await seedManaged();
    // The seeded payout was never sent: what it reserved is owed again.
    await db
      .update(payouts)
      .set({
        status: "cancelled",
        cancelledAt: NOW,
        sentVia: null,
        sendRequestedAt: null,
      })
      .where(eq(payouts.id, payout.id));
    await db.insert(payoutSchedules).values({
      workspaceId,
      livemode: false,
      dayOfMonth: 1,
    });
    // Set up with the service, a W-9 on file, details shared.
    const { userId } = affiliate;
    await db.insert(managedPayoutRecipients).values({
      userId,
      livemode: false,
      externalId: "acct_1",
      country: "US",
      status: "active",
    });
    await db.insert(managedPayoutTaxForms).values({
      userId,
      formType: "W-9",
      legalName: "Ada Lovelace",
      country: "US",
      signedAt: NOW,
      payloadCiphertext: "x",
    });
    await db
      .insert(companyPayoutDetails)
      .values({ workspaceId, userId, sharedAt: NOW });

    expect(await runPayoutSchedules(deps, NOW)).toEqual({ ran: 1 });
    const open = await db
      .select()
      .from(payouts)
      .where(eq(payouts.status, "pending"));
    expect(open).toEqual([
      expect.objectContaining({
        method: "managed",
        sentVia: "managed",
        amount: 980n,
        sendKey: expect.any(String),
      }),
    ]);
  });
});
