import { type FakeRequest, fakeStripe, stripeList } from "@dop/stripe/testing";
import { describe, expect, it } from "vitest";
import { APP_EVENTS, ensureWebhook } from "./webhooks.ts";

const webhook = {
  url: "https://app.test/v1/webhooks/stripe",
  events: APP_EVENTS,
  fromInstalls: true,
  description: "App installs",
};

function stripeWith(existing: unknown[]) {
  const requests: FakeRequest[] = [];
  const stripe = fakeStripe((request) => {
    requests.push(request);
    if (request.method === "GET")
      return { status: 200, body: stripeList(existing) };
    return {
      status: 200,
      body: { id: "we_1", object: "webhook_endpoint", secret: "whsec_new" },
    };
  })("sk_live_1");
  return { stripe, requests };
}

describe("ensureWebhook", () => {
  it("creates the endpoint for installs, on our API version, and returns its secret", async () => {
    const { stripe, requests } = stripeWith([]);
    expect(await ensureWebhook(stripe, webhook)).toEqual({
      secret: "whsec_new",
    });
    const created = requests.find((r) => r.method === "POST");
    expect(created?.path).toBe("/v1/webhook_endpoints");
    expect(created?.body.get("connect")).toBe("true");
    expect(created?.body.get("api_version")).toBe("2026-09-30.endive");
    expect(created?.body.getAll("enabled_events[]")).not.toContain(
      "invoice.created",
    );
  });

  it("updates an existing endpoint's events and keeps its secret", async () => {
    const { stripe, requests } = stripeWith([
      { id: "we_old", object: "webhook_endpoint", url: webhook.url },
    ]);
    expect(await ensureWebhook(stripe, webhook)).toEqual({ secret: null });
    const posts = requests.filter((r) => r.method === "POST");
    expect(posts.map((r) => r.path)).toEqual(["/v1/webhook_endpoints/we_old"]);
  });
});
