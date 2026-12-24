import { providerConnections, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { providerClients } from "@dop/providers";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { disconnectProvider } from "../providers/connect.ts";
import {
  addMember,
  createTestApp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";
import { asUser } from "../test/programs.ts";
import {
  connect,
  fake,
  LIVE_KEY,
  owner,
  PADDLE_SECRET,
  providerApi,
  SANDBOX_KEY,
} from "../test/provider-api.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ providerFetch: providerApi });
});
beforeEach(async () => {
  fake.reset();
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

describe("connecting Paddle", () => {
  it("checks the key, creates our webhook, and stores both encrypted", async () => {
    const { cookie, workspaceId } = await owner(t);
    const res = await connect(
      t,
      { cookie, workspaceId },
      "paddle",
      SANDBOX_KEY,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      provider: "paddle",
      accountId: "slr_1",
      accountName: "Acme Ltd",
      livemode: false,
      status: "active",
    });
    const webhook = fake.calls.find((call) => call.method === "POST");
    expect(webhook?.url.href).toBe(
      "https://sandbox-api.paddle.com/notification-settings",
    );
    expect(webhook?.body).toMatchObject({
      destination: `${WEB_URL}/v1/webhooks/paddle/${workspaceId}`,
      subscribed_events: [
        "transaction.completed",
        "adjustment.created",
        "adjustment.updated",
      ],
    });
    const [row] = await t.deps.db.select().from(providerConnections);
    expect(row?.apiKeyCiphertext).not.toContain(SANDBOX_KEY);
    expect(t.cipher.decrypt(row?.apiKeyCiphertext ?? "")).toBe(SANDBOX_KEY);
    expect(t.cipher.decrypt(row?.webhookSecretCiphertext ?? "")).toBe(
      PADDLE_SECRET,
    );

    const status = await t.app.request(
      `/v1/workspaces/${workspaceId}/payment-providers/paddle`,
      asUser(cookie, "GET"),
    );
    expect(await status.json()).toMatchObject({
      connection: { accountId: "slr_1", status: "active" },
      setup: {
        createKeyUrl:
          "https://sandbox-vendors.paddle.com/settings/authentication",
      },
    });
  });

  it("refuses a live key here, a key missing permissions, and a refused key", async () => {
    const { cookie, workspaceId } = await owner(t);
    const live = await connect(t, { cookie, workspaceId }, "paddle", LIVE_KEY);
    expect(await live.json()).toEqual({ error: "wrong_mode" });

    fake.permissions = ["notification.read", "customer.write"];
    const lacking = await connect(
      t,
      { cookie, workspaceId },
      "paddle",
      SANDBOX_KEY,
    );
    expect(lacking.status).toBe(422);
    expect(await lacking.json()).toEqual({
      error: "missing_permissions",
      problems: ["notification_setting.write", "transaction.read"],
    });

    fake.refused = true;
    const res = await connect(
      t,
      { cookie, workspaceId },
      "paddle",
      SANDBOX_KEY,
    );
    expect(await res.json()).toEqual({ error: "key_refused" });
    expect(await t.deps.db.select().from(providerConnections)).toEqual([]);
  });

  it("refuses an account another workspace has connected", async () => {
    const first = await owner(t);
    expect((await connect(t, first, "paddle", SANDBOX_KEY)).status).toBe(200);
    const second = await owner(t);
    const res = await connect(t, second, "paddle", SANDBOX_KEY);
    expect(res.status).toBe(409);
  });

  it("lets only owners and admins connect", async () => {
    const { workspaceId } = await owner(t);
    const member = await addMember(t, {
      workspaceId,
      email: `member-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    const res = await connect(
      t,
      { cookie: member, workspaceId },
      "paddle",
      SANDBOX_KEY,
    );
    expect(res.status).toBe(403);
  });

  it("disconnects: deletes our webhook and the stored key", async () => {
    const { cookie, workspaceId } = await owner(t);
    await connect(t, { cookie, workspaceId }, "paddle", SANDBOX_KEY);
    const path = `/v1/workspaces/${workspaceId}/payment-providers/paddle`;
    expect((await t.app.request(path, asUser(cookie, "DELETE"))).status).toBe(
      204,
    );
    expect(fake.calls.at(-1)).toMatchObject({ method: "DELETE" });
    expect(fake.calls.at(-1)?.url.pathname).toBe(
      "/notification-settings/ntfset_1",
    );
    const [row] = await t.deps.db.select().from(providerConnections);
    expect(row).toMatchObject({
      status: "revoked",
      revocationReason: "disconnected",
      apiKeyCiphertext: null,
    });
    expect((await t.app.request(path, asUser(cookie, "DELETE"))).status).toBe(
      409,
    );
  });
});

describe("reconnecting after Paddle refused the key", () => {
  it.each(["active", "key_rejected", "disconnected", "switch"])(
    "queues only this account's unfinished sales after %s",
    async (state) => {
      const account = await owner(t);
      await connect(t, account, "paddle", SANDBOX_KEY);
      const { workspaceId } = account;
      const { db, boss } = t.deps;
      const base = {
        workspaceId,
        provider: "paddle",
        providerAccountId: "slr_1",
        livemode: false,
        type: "transaction.completed",
        payload: {},
      } as const;
      const [pending] = await db
        .insert(providerEvents)
        .values([
          { ...base, providerEventId: "pending" },
          { ...base, providerEventId: "live", livemode: true },
          { ...base, providerEventId: "other", providerAccountId: "slr_other" },
          { ...base, providerEventId: "done", processedAt: new Date() },
          { ...base, providerEventId: "held", heldAt: new Date() },
        ])
        .returning();
      if (state === "key_rejected" || state === "disconnected")
        await db
          .update(providerConnections)
          .set({
            status: "revoked",
            revocationReason: state,
            revokedAt: new Date(),
            apiKeyCiphertext: null,
            webhookSecretCiphertext: null,
          })
          .where(eq(providerConnections.workspaceId, workspaceId));
      if (state === "switch") fake.seller = "slr_2";
      expect((await connect(t, account, "paddle", SANDBOX_KEY)).status).toBe(
        200,
      );
      const queued = await boss.findJobs("stripe-event");
      const resume = state === "active" || state === "key_rejected";
      expect(queued.map((job) => job.data)).toEqual(
        resume ? [{ eventId: pending?.id }] : [],
      );
    },
  );

  it("resumes catch-up where it stopped and removes the old webhook with the new key", async () => {
    const { cookie, workspaceId } = await owner(t);
    await connect(t, { cookie, workspaceId }, "paddle", SANDBOX_KEY);
    const stoppedAt = new Date("2026-11-01T00:00:00Z");
    await t.deps.db
      .update(providerConnections)
      .set({
        status: "revoked",
        revocationReason: "key_rejected",
        apiKeyCiphertext: null,
        webhookSecretCiphertext: null,
        syncedThrough: stoppedAt,
      })
      .where(eq(providerConnections.workspaceId, workspaceId));
    fake.calls.length = 0;

    const again = await connect(
      t,
      { cookie, workspaceId },
      "paddle",
      SANDBOX_KEY,
    );
    expect(again.status).toBe(200);
    const [row] = await t.deps.db.select().from(providerConnections);
    expect(row).toMatchObject({ status: "active", webhookId: "ntfset_2" });
    // Sales made while the key was refused are still read.
    expect(row?.syncedThrough).toEqual(stoppedAt);
    const removed = fake.calls.find((call) => call.method === "DELETE");
    expect(removed?.url.pathname).toBe("/notification-settings/ntfset_1");
  });
});

describe("connecting Polar", () => {
  it("connects an organization token and refuses a token Polar doesn't know", async () => {
    const { cookie, workspaceId } = await owner(t);
    const res = await connect(
      t,
      { cookie, workspaceId },
      "polar",
      "polar_oat_test",
    );
    expect(await res.json()).toMatchObject({
      provider: "polar",
      accountId: "org-1",
      accountName: "Acme Polar",
    });
    expect(fake.calls[0]?.url.origin).toBe("https://sandbox-api.polar.sh");

    const other = await owner(t);
    expect(await (await connect(t, other, "polar", "nope")).json()).toEqual({
      error: "invalid_key",
    });
    fake.refused = true;
    expect(
      await (await connect(t, other, "polar", "polar_oat_x")).json(),
    ).toEqual({ error: "key_refused" });
  });
});

it("keeps a replacement account connected when the old webhook deletion finishes late", async () => {
  const account = await owner(t);
  await connect(t, account, "paddle", SANDBOX_KEY);
  const clients = providerClients(async () => {
    fake.seller = "slr_2";
    expect((await connect(t, account, "paddle", SANDBOX_KEY)).status).toBe(200);
    return new Response(null, { status: 204 });
  });
  const result = await disconnectProvider(
    { ...t.deps, providers: { ...t.deps.providers, clients } },
    { workspaceId: account.workspaceId, provider: "paddle" },
  );
  expect(result).toBe(false);
  expect(await t.deps.db.select().from(providerConnections)).toMatchObject([
    { status: "active", accountId: "slr_2" },
  ]);
});
