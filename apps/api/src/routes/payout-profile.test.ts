import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { jobs } from "@dop/queue";
import { z } from "@hono/zod-openapi";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PayoutProfileJson, ReceivedPayoutJson } from "../payouts/json.ts";
import { MembershipJson } from "../programs/json.ts";
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import {
  Batches,
  newBatch,
  payoutCompany,
  paypal,
  setProfile,
} from "../test/payouts.ts";
import { asUser, parsed } from "../test/programs.ts";

const Profile = z.object({
  profile: z.union([PayoutProfileJson, z.null()]),
});
const Received = z.object({ payouts: z.array(ReceivedPayoutJson) });
const Memberships = z.object({ memberships: z.array(MembershipJson) });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

describe("payout details", () => {
  it("are empty until set, then saved with the email lowercased", async () => {
    const c = await payoutCompany(t);
    const get = () =>
      parsed(
        t.app.request("/v1/me/payout-profile", asUser(c.ada, "GET")),
        Profile,
      );
    expect(await get()).toEqual({ profile: null });

    const saved = await setProfile(t, c.ada, {
      method: "wise",
      email: "Ada@Pay.Test",
      accountName: "  Ada Lovelace ",
    });
    expect(saved.status).toBe(200);
    const expected = {
      method: "wise",
      email: "ada@pay.test",
      accountName: "Ada Lovelace",
    };
    expect(await get()).toEqual({ profile: expected });
    await setProfile(t, c.ada, paypal);
    expect((await get()).profile?.method).toBe("paypal");
  });

  it("refuses details a payout couldn't be sent to", async () => {
    const c = await payoutCompany(t);
    for (const bad of [
      { ...paypal, email: "not-an-email" },
      { ...paypal, method: "venmo" },
      { ...paypal, accountName: "   " },
    ]) {
      expect((await setProfile(t, c.ada, bad)).status).toBe(400);
    }
  });

  it("need a signed-in user", async () => {
    const response = await t.app.request("/v1/me/payout-profile");
    expect(response.status).toBe(401);
  });

  it("don't change where an existing payout goes", async () => {
    const c = await payoutCompany(t);
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 40,
    });
    await setProfile(t, c.ada);
    await newBatch(c);
    await setProfile(t, c.ada, { ...paypal, email: "new@pay.test" });
    const { batches } = await parsed(c.request("/payout-batches"), Batches);
    expect(batches[0]?.payouts[0]?.recipientEmail).toBe("ada@pay.test");
  });
});

describe("a promoter's payments", () => {
  it("show what they've been paid, in the portal too", async () => {
    const c = await payoutCompany(t);
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 40,
    });
    await setProfile(t, c.ada);
    const batch = await newBatch(c);
    await c.request(`/payout-batches/${batch.id}/paid`, "POST", {});

    const received = await parsed(
      t.app.request("/v1/me/payouts", asUser(c.ada, "GET")),
      Received,
    );
    expect(received.payouts).toMatchObject([
      { amount: { amount: "980", currency: "USD" }, method: "paypal" },
    ]);
    const { memberships } = await parsed(
      t.app.request("/v1/me/memberships", asUser(c.ada, "GET")),
      Memberships,
    );
    expect(memberships[0]?.earnings).toEqual([
      { currency: "USD", pending: "0", due: "0", held: "0", paid: "980" },
    ]);
  });
});

it("emails the promoter, at their account address, when they're paid", async () => {
  const c = await payoutCompany(t);
  await seedCommission(t, {
    workspaceId: c.workspaceId,
    amount: 12_345n,
    paidDaysAgo: 40,
  });
  await setProfile(t, c.ada);
  const batch = await newBatch(c);
  const paid = () => c.request(`/payout-batches/${batch.id}/paid`, "POST", {});
  await paid();
  await paid();

  const jobsQueued = await t.deps.boss.findJobs<Email>(jobs.email.name);
  const sent = jobsQueued.filter(
    (job) => job.data.template.kind === "payout-sent",
  );
  expect(sent).toHaveLength(1);
  expect(sent[0]?.data.to).toMatch(/^ada-.+@x\.test$/);
  expect(sent[0]?.data.template).toEqual({
    kind: "payout-sent",
    name: "Ada Lovelace",
    companyName: expect.stringMatching(/^ws-/),
    amount: "$123.45",
    method: "PayPal",
    actionUrl: "http://localhost:3000/portal",
  });
});
