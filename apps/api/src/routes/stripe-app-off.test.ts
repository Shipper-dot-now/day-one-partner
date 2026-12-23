import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";

// A self-hosted install with no Stripe App of its own (STRIPE_APP_ENABLED).
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ stripeApp: false });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

describe("without a Stripe App", () => {
  it("offers restricted keys and refuses to start an install", async () => {
    const cookie = await signUp(t.app, "owner@example.test");
    const workspaceId = await createWorkspace(t.app, cookie, "ws-app-off");
    const read = await t.app.request(`/v1/workspaces/${workspaceId}/stripe`, {
      headers: { Cookie: cookie },
    });
    expect(await read.json()).toMatchObject({
      appEnabled: false,
      keySetup: { livemode: false },
    });

    const start = await t.app.request(
      `/v1/workspaces/${workspaceId}/stripe/connect`,
      { method: "POST", headers: { Cookie: cookie, Origin: WEB_URL } },
    );
    expect(start.status).toBe(409);
    expect(await start.json()).toEqual({ error: "stripe_app_disabled" });
  });

  it("sends an OAuth redirect back to the dashboard with the reason", async () => {
    const res = await t.app.request("/v1/stripe/oauth/callback?code=ac_1");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(
      `${WEB_URL}/settings/stripe?status=error&reason=app_disabled`,
    );
  });

  it("takes no Stripe App events", async () => {
    const res = await t.app.request("/v1/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=x" },
      body: "{}",
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "stripe_app_disabled" });
  });
});
