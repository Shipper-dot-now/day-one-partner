import { createDb, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, deliver, hashIp } from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import { invoice } from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(() => close());
async function imported(duration: "once" | "months" | "lifetime") {
  const { workspaceId, affiliate, program } = await seedProgram(db, {
    program: {
      commissionDuration: duration,
      commissionMonths: duration === "months" ? 3 : null,
    },
  });
  await db.insert(referrals).values({
    workspaceId,
    programId: program.id,
    affiliateId: affiliate.id,
    livemode: false,
    stripeCustomerId: "cus_1",
    source: "import",
    importedCutoverAt: new Date("2026-01-01T00:00:00Z"),
    importedFirstPaidAt: new Date("2025-01-01T00:00:00Z"),
    importedCommissioned: 1,
  });
}
it("does not commission replayed payments at or before the imported cutover", async () => {
  await imported("lifetime");
  const cutover = Date.parse("2026-01-01T00:00:00Z") / 1000;
  await deliver(
    db,
    "invoice.paid",
    invoice({ status_transitions: { paid_at: cutover } }),
  );
  expect(await allCommissions(db)).toHaveLength(0);
  await deliver(
    db,
    "invoice.paid",
    invoice({ id: "in_after", status_transitions: { paid_at: cutover + 1 } }),
  );
  expect(await allCommissions(db)).toHaveLength(1);
});
it.each(["once", "months"] as const)(
  "preserves imported %s commission history",
  async (duration) => {
    await imported(duration);
    await deliver(db, "invoice.paid", invoice());
    expect(await allCommissions(db)).toHaveLength(0);
  },
);

it("starts the imported customer's month with the first award after verified zero history", async () => {
  const AT = 1_790_000_000;
  const { workspaceId, program, affiliate } = await seedProgram(db, {
    program: {
      commissionInitialBasisPoints: 5000,
      commissionInitialPayments: 1,
      commissionDuration: "months",
      commissionMonths: 1,
    },
  });
  await db.insert(referrals).values({
    workspaceId,
    programId: program.id,
    affiliateId: affiliate.id,
    livemode: false,
    stripeCustomerId: "cus_1",
    source: "import",
    importedCutoverAt: new Date((AT - 86400) * 1000),
    importedCommissioned: 0,
    importedHistoryKnown: true,
  });
  const stripe = historyStripe({
    charges: [sale("pre", AT - 200 * 86400), sale("post", AT)],
    invoices: { in_post: ["post"] },
  });
  const event = await storeEvent(db, {
    type: "invoice.paid",
    object: invoice({
      id: "in_post",
      payment_intent: "pi_post",
      status_transitions: { paid_at: AT },
    }),
  });
  await processStripeEvent(
    {
      db,
      hashIp,
      logger: createLogger("worker", "silent"),
      stripeFor: async () => stripe,
    },
    event.id,
  );
  expect(await allCommissions(db)).toMatchObject([{ amount: 980n }]);
});
