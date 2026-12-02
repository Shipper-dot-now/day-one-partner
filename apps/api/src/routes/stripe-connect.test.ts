import { member, stripeConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  type TokenEndpoint,
  WEB_URL,
} from "../test/harness.ts";

let tokenEndpoint: TokenEndpoint;
const stripeIssues =
  (overrides: Record<string, unknown> = {}): TokenEndpoint =>
  () => ({
    status: 200,
    body: {
      access_token: "access_secret",
      refresh_token: "refresh_secret",
      stripe_user_id: "acct_123",
      livemode: false,
      token_type: "bearer",
      ...overrides,
    },
  });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ tokenEndpoint: (body) => tokenEndpoint(body) });
});
beforeEach(async () => {
  tokenEndpoint = stripeIssues();
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

async function owner() {
  const cookie = await signUp(
    t.app,
    `owner-${crypto.randomUUID()}@example.test`,
  );
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return { cookie, workspaceId };
}

function startConnect(cookie: string, workspaceId: string) {
  return t.app.request(`/v1/workspaces/${workspaceId}/stripe/connect`, {
    method: "POST",
    headers: { Cookie: cookie, Origin: WEB_URL },
  });
}

/** Starts a connect and returns the state Stripe would send back. */
async function stateFor(cookie: string, workspaceId: string): Promise<string> {
  const { url } = (await (await startConnect(cookie, workspaceId)).json()) as {
    url: string;
  };
  return new URL(url).searchParams.get("state") ?? "";
}

async function callback(cookie: string, query: Record<string, string>) {
  const res = await t.app.request(
    `/v1/stripe/oauth/callback?${new URLSearchParams(query)}`,
    { headers: { Cookie: cookie } },
  );
  return {
    status: res.status,
    location: new URL(res.headers.get("Location") ?? "", WEB_URL),
  };
}

describe("access", () => {
  it("requires a session", async () => {
    const res = await t.app.request("/v1/workspaces/anything/stripe");
    expect(res.status).toBe(401);
  });

  it("hides workspaces the caller doesn't belong to", async () => {
    const { workspaceId } = await owner();
    const stranger = await signUp(t.app, "stranger@example.test");

    const res = await t.app.request(`/v1/workspaces/${workspaceId}/stripe`, {
      headers: { Cookie: stranger },
    });
    expect(res.status).toBe(404);
  });
});

describe("roles", () => {
  it("lets members see the connection but only owners and admins change it", async () => {
    const { workspaceId } = await owner();
    const cookie = await addMember(t, {
      workspaceId,
      email: "member@example.test",
      role: "member",
    });

    const view = await t.app.request(`/v1/workspaces/${workspaceId}/stripe`, {
      headers: { Cookie: cookie },
    });
    expect(view.status).toBe(200);
    expect((await startConnect(cookie, workspaceId)).status).toBe(403);
  });
});

describe("connecting Stripe", () => {
  it("sends an owner to the app's install link with a signed state", async () => {
    const { cookie, workspaceId } = await owner();

    const res = await startConnect(cookie, workspaceId);
    const url = new URL(((await res.json()) as { url: string }).url);

    expect(res.status).toBe(200);
    expect(url.searchParams.get("client_id")).toBe("ca_test");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/v1/stripe/oauth/callback",
    );
    expect(url.searchParams.get("state")).toMatch(/^[\w-]+\.[\w-]+$/);
  });

  it("stores the connection encrypted and reports it", async () => {
    const { cookie, workspaceId } = await owner();
    const state = await stateFor(cookie, workspaceId);

    const result = await callback(cookie, { code: "ac_123", state });

    expect(result.status).toBe(302);
    expect(result.location.pathname).toBe(
      `/workspaces/${workspaceId}/settings/stripe`,
    );
    expect(result.location.searchParams.get("status")).toBe("connected");

    const [row] = await t.deps.db.select().from(stripeConnections);
    expect(row).toMatchObject({
      workspaceId,
      stripeAccountId: "acct_123",
      status: "active",
    });
    expect(row?.accessTokenCiphertext).not.toContain("access_secret");
    expect(t.cipher.decrypt(row?.refreshTokenCiphertext ?? "")).toBe(
      "refresh_secret",
    );

    const status = await t.app.request(`/v1/workspaces/${workspaceId}/stripe`, {
      headers: { Cookie: cookie },
    });
    expect(await status.json()).toMatchObject({
      connection: {
        stripeAccountId: "acct_123",
        livemode: false,
        status: "active",
      },
    });
  });

  it("rejects a forged or missing state", async () => {
    const { cookie } = await owner();

    const result = await callback(cookie, {
      code: "ac_123",
      state: "forged.state",
    });

    expect(result.location.searchParams.get("reason")).toBe("invalid_state");
    expect(await t.deps.db.select().from(stripeConnections)).toEqual([]);
  });

  it("rejects a token signed for something else", async () => {
    const { cookie, workspaceId } = await owner();
    const [owned] = await t.deps.db
      .select({ userId: member.userId })
      .from(member)
      .where(eq(member.organizationId, workspaceId));
    const state = t.deps.stateSigner.sign(
      { purpose: "embed", workspaceId, userId: owned?.userId ?? "" },
      900,
    );

    const result = await callback(cookie, { code: "ac_123", state });

    expect(result.location.searchParams.get("reason")).toBe("invalid_state");
    expect(await t.deps.db.select().from(stripeConnections)).toEqual([]);
  });

  it("rejects a callback finished by a different user", async () => {
    const { cookie, workspaceId } = await owner();
    const state = await stateFor(cookie, workspaceId);
    const someoneElse = await signUp(t.app, "other@example.test");

    const result = await callback(someoneElse, { code: "ac_123", state });

    expect(result.location.searchParams.get("reason")).toBe("session_mismatch");
  });

  it("reports when the user declines on Stripe", async () => {
    const { cookie, workspaceId } = await owner();
    const state = await stateFor(cookie, workspaceId);

    const result = await callback(cookie, { error: "access_denied", state });

    expect(result.location.searchParams.get("reason")).toBe("denied");
  });

  it("refuses a live-mode account in a test-mode environment", async () => {
    const { cookie, workspaceId } = await owner();
    tokenEndpoint = stripeIssues({ livemode: true });

    const result = await callback(cookie, {
      code: "ac_123",
      state: await stateFor(cookie, workspaceId),
    });

    expect(result.location.searchParams.get("reason")).toBe("mode_mismatch");
  });

  it("refuses a Stripe account another workspace already connected", async () => {
    const first = await owner();
    await callback(first.cookie, {
      code: "ac_1",
      state: await stateFor(first.cookie, first.workspaceId),
    });
    const second = await owner();

    const result = await callback(second.cookie, {
      code: "ac_2",
      state: await stateFor(second.cookie, second.workspaceId),
    });

    expect(result.location.searchParams.get("reason")).toBe("account_in_use");
  });

  it("reports Stripe rejecting the code", async () => {
    const { cookie, workspaceId } = await owner();
    tokenEndpoint = () => ({ status: 400, body: { error: "invalid_grant" } });

    const result = await callback(cookie, {
      code: "ac_old",
      state: await stateFor(cookie, workspaceId),
    });

    expect(result.location.searchParams.get("reason")).toBe("oauth_failed");
  });
});
