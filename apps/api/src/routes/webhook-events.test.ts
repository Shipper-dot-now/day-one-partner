import { programs, webhookDeliveries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { jobs } from "@dop/queue";
import { z } from "@hono/zod-openapi";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CommissionJson } from "../commissions/json.ts";
import { AffiliatePageJson } from "../programs/json.ts";
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, signUp, type TestApp } from "../test/harness.ts";
import {
  newBatch,
  type PayoutCompany,
  payoutCompany,
  setProfile,
} from "../test/payouts.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";
import { CreatedWebhookEndpointJson } from "../webhooks/json.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

async function subscribe(
  c: PayoutCompany,
  body: { eventTypes?: string[]; enabled?: boolean } = {},
) {
  const created = await parsed(
    c.request("/webhooks", "POST", {
      url: "https://hooks.example.com",
      ...body,
    }),
    CreatedWebhookEndpointJson,
  );
  return created.endpoint.id;
}

/** Every delivery recorded, oldest first. */
async function sent() {
  const rows = await t.deps.db
    .select()
    .from(webhookDeliveries)
    .orderBy(asc(webhookDeliveries.createdAt), asc(webhookDeliveries.id));
  return rows;
}

async function programOf(workspaceId: string) {
  const [program] = await t.deps.db
    .select()
    .from(programs)
    .where(eq(programs.workspaceId, workspaceId));
  if (!program) throw new Error("no program");
  return program;
}

describe("webhook events", () => {
  it("sends affiliate events to the endpoints that want them, as the API shows the affiliate", async () => {
    const c = await payoutCompany(t);
    const all = await subscribe(c);
    const updatesOnly = await subscribe(c, {
      eventTypes: ["affiliate.updated"],
    });
    await subscribe(c, { eventTypes: ["payout.paid"] });
    await subscribe(c, { enabled: false });

    const manual = await parsed(
      c.request("/programs", "POST", newProgram({ approval: "manual" })),
      z.object({ id: z.uuid(), slug: z.string() }),
    );
    const grace = await signUp(
      t.app,
      `grace-${crypto.randomUUID()}@x.test`,
      "Grace Hopper",
    );
    await t.app.request(
      `/v1/programs/${manual.slug}/applications`,
      asUser(grace, "POST", { note: "I write about compilers" }),
    );
    const created = await sent();
    expect(created.map((d) => [d.endpointId, d.eventType])).toEqual([
      [all, "affiliate.created"],
    ]);

    const page = await parsed(
      c.request(`/programs/${manual.id}/affiliates`),
      AffiliatePageJson,
    );
    const [applicant] = page.affiliates;
    if (!applicant) throw new Error("no applicant");
    expect(created[0]?.payload).toMatchObject({
      id: created[0]?.id,
      type: "affiliate.created",
      workspaceId: c.workspaceId,
      livemode: false,
      data: { ...applicant, programId: manual.id, status: "pending" },
    });

    const decided = await c.request(
      `/affiliates/${applicant.id}/decision`,
      "POST",
      { decision: "approve" },
    );
    expect(decided.status).toBe(204);
    const after = (await sent()).slice(created.length);
    expect(after.map((d) => [d.endpointId, d.eventType]).sort()).toEqual(
      [
        [all, "affiliate.updated"],
        [updatesOnly, "affiliate.updated"],
      ].sort(),
    );
    const approved = await parsed(
      c.request(`/programs/${manual.id}/affiliates`),
      AffiliatePageJson,
    );
    expect(after[0]?.payload).toMatchObject({
      data: { ...approved.affiliates[0], programId: manual.id },
    });
    const queued = await t.deps.boss.findJobs<{ deliveryId: string }>(
      jobs.webhookDelivery.name,
    );
    expect(queued.map((job) => job.data.deliveryId).sort()).toEqual(
      (await sent()).map((d) => d.id).sort(),
    );
  });

  it("sends nothing, and queues nothing, without endpoints", async () => {
    const c = await payoutCompany(t);
    const commission = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 500n,
      paidDaysAgo: 3,
      review: "held",
    });
    await c.request(`/commissions/${commission.id}/review`, "POST", {
      decision: "approve",
    });
    expect(await sent()).toEqual([]);
    expect(await t.deps.boss.findJobs(jobs.webhookDelivery.name)).toEqual([]);
  });

  it("sends commission.updated when a held commission is reviewed, as the API lists it", async () => {
    const c = await payoutCompany(t);
    await subscribe(c, { eventTypes: ["commission.updated"] });
    const commission = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 500n,
      paidDaysAgo: 3,
      review: "held",
    });
    const reviewed = await c.request(
      `/commissions/${commission.id}/review`,
      "POST",
      { decision: "reject" },
    );
    expect(reviewed.status).toBe(204);
    const listed = await parsed(
      c.request("/commissions"),
      z.object({ commissions: z.array(CommissionJson) }),
    );
    const [delivery] = await sent();
    expect(delivery?.payload).toMatchObject({
      type: "commission.updated",
      data: {
        ...listed.commissions[0],
        programId: (await programOf(c.workspaceId)).id,
        status: "rejected",
        net: { amount: "0", currency: "USD" },
        change: "reviewed_rejected",
      },
    });
  });

  it("says why commission.updated was sent: approved, or adjusted by hand", async () => {
    const c = await payoutCompany(t);
    await subscribe(c, { eventTypes: ["commission.updated"] });
    const commission = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 500n,
      paidDaysAgo: 3,
      review: "held",
    });
    await c.request(`/commissions/${commission.id}/review`, "POST", {
      decision: "approve",
    });
    const adjusted = await c.request(
      `/commissions/${commission.id}/adjustments`,
      "POST",
      {
        id: crypto.randomUUID(),
        amount: { amount: "-100", currency: "USD" },
        reason: "Partial goodwill refund",
      },
    );
    expect(adjusted.status).toBe(201);
    expect(
      (await sent()).map((d) => (d.payload as PayloadData).data.change),
    ).toEqual(["reviewed_approved", "adjusted"]);
  });

  it("sends payout.paid, payout.returned and payout.cancelled", async () => {
    const c = await payoutCompany(t);
    await subscribe(c, {
      eventTypes: ["payout.paid", "payout.returned", "payout.cancelled"],
    });
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 40,
    });
    await setProfile(t, c.ada);
    const batch = await newBatch(c);
    const [payout] = batch.payouts;
    if (!payout) throw new Error("no payout");
    await c.request(`/payout-batches/${batch.id}/paid`, "POST", {});
    await c.request(`/payouts/${payout.id}/returned`, "POST", {});
    const again = await newBatch(c);
    const [next] = again.payouts;
    await c.request(`/payouts/${next?.id}/cancel`, "POST");

    const deliveries = await sent();
    expect(
      deliveries.map((d) => [d.eventType, (d.payload as PayloadData).data.id]),
    ).toEqual([
      ["payout.paid", payout.id],
      ["payout.returned", payout.id],
      ["payout.cancelled", next?.id],
    ]);
    expect(deliveries[0]?.payload).toMatchObject({
      data: { ...payout, status: "paid", paidAt: expect.any(String) },
    });
    expect(deliveries[2]?.payload).toMatchObject({
      data: { status: "cancelled", amount: { amount: "980", currency: "USD" } },
    });
  });
});

type PayloadData = { data: { id: string; change?: string } };
