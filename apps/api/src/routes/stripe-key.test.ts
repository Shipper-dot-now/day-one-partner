import { stripeConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { jobs } from "@dop/queue";
import {
  type FakeRequest,
  fakeStripe,
  permissionError,
  stripeList,
} from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

/** What the fake Stripe answers for the merchant's key; tests adjust it. */
let lacking: string[] = [];
const merchant = (request: FakeRequest) => {
  if (lacking.includes(request.path)) return permissionError;
  if (request.path === "/v1/account") {
    return { status: 200, body: { id: "acct_merchant", object: "account" } };
  }
  if (request.path === "/v1/events") {
    return {
      status: 200,
      body: stripeList([{ id: "evt_latest", object: "event" }]),
    };
  }
  return { status: 200, body: stripeList([]) };
};

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ stripeClient: fakeStripe(merchant) });
});
beforeEach(async () => {
  lacking = [];
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

async function owner() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return { cookie, workspaceId };
}

function paste(cookie: string, workspaceId: string, apiKey: string) {
  return t.app.request(
    `/v1/workspaces/${workspaceId}/stripe/key`,
    asUser(cookie, "POST", { apiKey }),
  );
}

describe("connecting with a restricted key", () => {
  it("stores the key encrypted and starts fetching from the newest event", async () => {
    const { cookie, workspaceId } = await owner();
    const res = await paste(cookie, workspaceId, "rk_test_merchant123");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      stripeAccountId: "acct_merchant",
      method: "restricted_key",
      status: "active",
    });

    const [row] = await t.deps.db
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.workspaceId, workspaceId));
    expect(row?.apiKeyCiphertext).not.toContain("rk_test_merchant123");
    expect(t.cipher.decrypt(row?.apiKeyCiphertext ?? "")).toBe(
      "rk_test_merchant123",
    );
    expect(row?.eventsCursor).toBe("evt_latest");
  });

  it("queues the first fetch at once, due now", async () => {
    const { cookie, workspaceId } = await owner();
    await paste(cookie, workspaceId, "rk_test_merchant123");
    const [row] = await t.deps.db
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.workspaceId, workspaceId));
    const queued = await t.deps.boss.findJobs(jobs.stripeKeySync.name);
    expect(queued.map((job) => job.data)).toEqual([{ connectionId: row?.id }]);
    expect(row?.eventsNextSyncAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("shows the dashboard how to create the key", async () => {
    const { cookie, workspaceId } = await owner();
    const res = await t.app.request(
      `/v1/workspaces/${workspaceId}/stripe`,
      asUser(cookie, "GET"),
    );
    expect(await res.json()).toMatchObject({
      connection: null,
      keySetup: {
        createKeyUrl: expect.stringContaining("/test/apikeys/create"),
        permissions: expect.arrayContaining([
          expect.objectContaining({ label: "Events" }),
        ]),
      },
    });
  });

  it("names the permissions a key is missing", async () => {
    const { cookie, workspaceId } = await owner();
    lacking = ["/v1/disputes"];
    const res = await paste(cookie, workspaceId, "rk_test_merchant123");
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: "missing_permissions",
      problems: ["Disputes"],
    });
  });

  it("refuses full secret keys", async () => {
    const { cookie, workspaceId } = await owner();
    const res = await paste(cookie, workspaceId, "sk_test_merchant123");
    expect(await res.json()).toEqual({ error: "not_restricted" });
  });

  it("refuses an account another workspace already connected", async () => {
    const first = await owner();
    const second = await owner();
    await paste(first.cookie, first.workspaceId, "rk_test_merchant123");
    const res = await paste(
      second.cookie,
      second.workspaceId,
      "rk_test_other456",
    );
    expect(res.status).toBe(409);
  });

  it("disconnects: events stop being read and the key is deleted", async () => {
    const { cookie, workspaceId } = await owner();
    await paste(cookie, workspaceId, "rk_test_merchant123");
    const stripePath = `/v1/workspaces/${workspaceId}/stripe`;

    const res = await t.app.request(stripePath, asUser(cookie, "DELETE"));
    expect(res.status).toBe(204);
    const [row] = await t.deps.db
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.workspaceId, workspaceId));
    expect(row).toMatchObject({
      status: "revoked",
      revocationReason: "disconnected",
      apiKeyCiphertext: null,
    });
    const view = await t.app.request(stripePath, asUser(cookie, "GET"));
    expect(await view.json()).toMatchObject({
      connection: { status: "revoked", revocationReason: "disconnected" },
    });
    // Nothing left to disconnect; reconnecting works as before.
    expect(
      (await t.app.request(stripePath, asUser(cookie, "DELETE"))).status,
    ).toBe(409);
    expect(
      (await paste(cookie, workspaceId, "rk_test_merchant123")).status,
    ).toBe(200);
  });

  it("lets only owners and admins disconnect", async () => {
    const { cookie, workspaceId } = await owner();
    await paste(cookie, workspaceId, "rk_test_merchant123");
    const member = await addMember(t, {
      workspaceId,
      email: "m2@x.test",
      role: "member",
    });
    const res = await t.app.request(
      `/v1/workspaces/${workspaceId}/stripe`,
      asUser(member, "DELETE"),
    );
    expect(res.status).toBe(403);
  });

  it("is for owners and admins only", async () => {
    const { workspaceId } = await owner();
    const cookie = await addMember(t, {
      workspaceId,
      email: "m@x.test",
      role: "member",
    });
    expect(
      (await paste(cookie, workspaceId, "rk_test_merchant123")).status,
    ).toBe(403);
  });
});
