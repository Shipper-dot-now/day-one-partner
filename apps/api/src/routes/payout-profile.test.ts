import { payoutProfiles } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { jobs } from "@dop/queue";
import { z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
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
  });

  it("change only once the emailed code is entered", async () => {
    const c = await payoutCompany(t);
    const get = async () =>
      (
        await parsed(
          t.app.request("/v1/me/payout-profile", asUser(c.ada, "GET")),
          Profile,
        )
      ).profile;
    await setProfile(t, c.ada);
    const changed = { ...paypal, email: "thief@pay.test" };
    const asked = await setProfile(t, c.ada, changed);
    expect(asked.status).toBe(200);
    expect(await asked.json()).toEqual({ profile: paypal, pending: changed });
    // Nothing changes until the code is entered.
    expect(await get()).toEqual(paypal);

    const queued = await t.deps.boss.findJobs<Email>(jobs.email.name);
    const email = queued.find(
      (job) => job.data.template.kind === "payout-details-code",
    )?.data;
    expect(email?.template).toMatchObject({
      destination: "PayPal (thief@pay.test)",
    });
    const code =
      email?.template.kind === "payout-details-code" ? email.template.code : "";
    const confirm = (value: string) =>
      t.app.request(
        "/v1/me/payout-profile/confirm",
        asUser(c.ada, "POST", { code: value }),
      );
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await confirm(wrong)).status).toBe(422);
    expect(await get()).toEqual(paypal);

    expect((await confirm(code)).status).toBe(200);
    expect(await get()).toEqual(changed);
    // A code works once.
    expect((await confirm(code)).status).toBe(409);
  });

  it("stop accepting codes after five wrong ones", async () => {
    const c = await payoutCompany(t);
    await setProfile(t, c.ada);
    await setProfile(t, c.ada, { ...paypal, email: "new@pay.test" });
    const confirm = (value: string) =>
      t.app.request(
        "/v1/me/payout-profile/confirm",
        asUser(c.ada, "POST", { code: value }),
      );
    const queued = await t.deps.boss.findJobs<Email>(jobs.email.name);
    const template = queued.find(
      (job) => job.data.template.kind === "payout-details-code",
    )?.data.template;
    const code = template?.kind === "payout-details-code" ? template.code : "";
    const wrong = code === "123456" ? "654321" : "123456";
    for (let n = 0; n < 5; n++) expect((await confirm(wrong)).status).toBe(422);
    const locked = await confirm(code);
    expect(locked.status).toBe(409);
    expect(await locked.json()).toEqual({ error: "too_many_attempts" });
  });

  it("count guesses made at the same time, and asking again adds none", async () => {
    const c = await payoutCompany(t);
    await setProfile(t, c.ada);
    await setProfile(t, c.ada, { ...paypal, email: "new@pay.test" });
    const confirm = (value: string) =>
      t.app.request(
        "/v1/me/payout-profile/confirm",
        asUser(c.ada, "POST", { code: value }),
      );
    const latestCode = async () => {
      const queued = await t.deps.boss.findJobs<Email>(jobs.email.name);
      const codes = queued.flatMap(({ data: { template } }) =>
        template.kind === "payout-details-code" ? [template.code] : [],
      );
      return codes.at(-1) ?? "";
    };
    const first = await latestCode();
    const wrong = first === "123456" ? "654321" : "123456";
    const guesses = await Promise.all(
      Array.from({ length: 12 }, () => confirm(wrong)),
    );
    const statuses = guesses.map(({ status }) => status);
    expect(statuses.filter((status) => status === 422)).toHaveLength(5);
    expect(statuses.filter((status) => status === 409)).toHaveLength(7);

    // A fresh code for the same live change doesn't reset the count.
    await setProfile(t, c.ada, { ...paypal, email: "other@pay.test" });
    const locked = await confirm(await latestCode());
    expect(locked.status).toBe(409);
    expect(await locked.json()).toEqual({ error: "too_many_attempts" });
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
    await t.deps.db
      .update(payoutProfiles)
      .set({ email: "new@pay.test" })
      .where(eq(payoutProfiles.email, "ada@pay.test"));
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
