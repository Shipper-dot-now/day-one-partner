import { createDb, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { allCommissions, deliver } from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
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
