// Fake Paddle and Polar APIs for the payment-provider route tests, and
// helpers to connect a workspace through the real routes.
import type { TestApp } from "./harness.ts";
import { createWorkspace, signUp } from "./harness.ts";
import { asUser } from "./programs.ts";

export const SANDBOX_KEY = `pdl_sdbx_apikey_${"a".repeat(26)}_${"B".repeat(22)}_c1D`;
export const LIVE_KEY = SANDBOX_KEY.replace("sdbx", "live");
export const PADDLE_SECRET = "pdl_ntfset_secret";
export const POLAR_SECRET = `whsec_${Buffer.alloc(32, 9).toString("base64")}`;

/** What the fake Paddle and Polar APIs answer; tests adjust it. */
export const fake = {
  permissions: [] as string[],
  refused: false,
  seller: "slr_1",
  calls: [] as { method: string; url: URL; body: unknown }[],
  /** Each webhook Paddle makes gets the next id: ntfset_1, ntfset_2… */
  webhooks: 0,
  reset() {
    fake.webhooks = 0;
    fake.permissions = [
      "notification_setting.write",
      "notification.read",
      "customer.read",
      "transaction.read",
    ];
    fake.refused = false;
    fake.seller = "slr_1";
    fake.calls.length = 0;
  },
};

export async function providerApi(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
) {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const body =
    request.method === "GET" ? null : await request.json().catch(() => null);
  fake.calls.push({ method: request.method, url, body });
  if (fake.refused) return new Response("{}", { status: 401 });
  if (url.hostname.endsWith("paddle.com")) {
    if (url.pathname === "/")
      return Response.json({
        data: {
          api: { environment: "sandbox" },
          caller: {
            account: { id: fake.seller, name: "Acme Ltd" },
            permissions: fake.permissions,
          },
        },
      });
    if (request.method === "POST")
      return Response.json(
        {
          data: {
            id: `ntfset_${++fake.webhooks}`,
            endpoint_secret_key: PADDLE_SECRET,
          },
        },
        { status: 201 },
      );
    return new Response(null, { status: 204 });
  }
  if (url.pathname === "/v1/organizations/")
    return Response.json({ items: [{ id: "org-1", name: "Acme Polar" }] });
  if (url.pathname === "/v1/webhooks/endpoints" && request.method === "POST")
    return Response.json(
      {
        id: "endpoint-1",
        secret: POLAR_SECRET,
        uses_standard_webhook_signature: true,
      },
      { status: 201 },
    );
  return Response.json({ items: [], pagination: { max_page: 0 } });
}

export async function owner(t: TestApp) {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return { cookie, workspaceId };
}

/** Pastes a key on the workspace's Payments page, as its owner. */
export const connect = (
  t: TestApp,
  as: { cookie: string; workspaceId: string },
  provider: "paddle" | "polar",
  apiKey: string,
) =>
  t.app.request(
    `/v1/workspaces/${as.workspaceId}/payment-providers/${provider}`,
    asUser(as.cookie, "POST", { apiKey }),
  );
