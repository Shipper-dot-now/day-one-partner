import { signupEmailHash } from "@dop/core";
import { createDb, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { allCommissions, deliver } from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
import { invoice, subscriptionCheckout } from "../test/stripe-objects.ts";

// A sign-up reported from another connection than the click is how an
// affiliate claiming a future customer's email shows up: the sale it
// credits waits for the company's review instead of paying out.

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** Pays through a sign-up under the customer's email: no referral on it. */
async function paidThroughSignup(otherConnection: boolean) {
  const seeded = await seedProgram(db);
  await db.insert(signups).values({
    workspaceId: seeded.workspaceId,
    clickId: seeded.click.id,
    emailHash: signupEmailHash(seeded.workspaceId, "grace@example.com"),
    ipHash: "reported-from",
    otherConnection,
  });
  await deliver(db, "checkout.session.completed", {
    ...subscriptionCheckout(seeded.click.id),
    client_reference_id: null,
    created: Math.floor(Date.now() / 1000),
    customer_details: { email: "grace@example.com" },
  });
  const paid_at = Math.floor(Date.now() / 1000);
  await deliver(
    db,
    "invoice.paid",
    invoice({ created: paid_at, status_transitions: { paid_at } }),
  );
  return (await allCommissions(db)).map((c) => [c.review, c.reviewReason]);
}

describe("a sale credited through a sign-up", () => {
  it("is held for review when the sign-up came from another connection", async () => {
    expect(await paidThroughSignup(true)).toEqual([
      ["held", expect.stringContaining("different internet connection")],
    ]);
  });

  it("is approved as usual from the click's own connection", async () => {
    expect(await paidThroughSignup(false)).toEqual([["clear", null]]);
  });
});
