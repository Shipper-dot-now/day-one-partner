import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { documentInfo } from "./lib/openapi-document.ts";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  WEB_URL,
} from "./test/harness.ts";
import { asUser, newProgram } from "./test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

describe("health", () => {
  it("reports liveness without touching dependencies", async () => {
    const res = await t.app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("is ready when the database answers", async () => {
    const res = await t.app.request("/health/ready");
    expect(res.status).toBe(200);
  });
});

describe("request handling", () => {
  it("tags every response with a request id, keeping the caller's", async () => {
    const minted = await t.app.request("/health");
    expect(minted.headers.get("X-Request-Id")).toBeTruthy();

    const kept = await t.app.request("/health", {
      headers: { "X-Request-Id": "trace-123" },
    });
    expect(kept.headers.get("X-Request-Id")).toBe("trace-123");
  });

  it("answers unknown routes with JSON", async () => {
    const res = await t.app.request("/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("hides internal errors but returns the request id", async () => {
    const local = await createTestApp();
    local.app.get("/boom", () => {
      throw new Error("secret detail");
    });
    const res = await local.app.request("/boom");
    await local.close();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "internal_error",
      requestId: res.headers.get("X-Request-Id"),
    });
  });

  it("says where each part of a refused request is wrong, without echoing it", async () => {
    const cookie = await signUp(t.app, `${crypto.randomUUID()}@x.test`);
    const workspaceId = await createWorkspace(
      t.app,
      cookie,
      `ws-${crypto.randomUUID()}`,
    );
    const res = await t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(
        cookie,
        "POST",
        newProgram({
          websiteUrl: "secret-value-not-a-url",
          cookieDays: 0,
        }),
      ),
    );
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({
      error: "invalid_request",
      problems: [
        expect.stringMatching(/^body\.websiteUrl: /),
        expect.stringMatching(/^body\.cookieDays: Too small/),
      ],
    });
    expect(body).not.toContain("secret-value");
  });
});

describe("OpenAPI document", () => {
  const Doc = z.object({
    info: z.object({ title: z.string() }),
    servers: z.array(z.object({ url: z.string(), description: z.string() })),
    paths: z.record(
      z.string(),
      z.record(
        z.string(),
        z.object({ security: z.unknown(), tags: z.unknown() }),
      ),
    ),
    components: z.object({
      schemas: z.record(z.string(), z.unknown()),
      securitySchemes: z.record(z.string(), z.unknown()),
    }),
  });

  it("documents the workspace routes customers call, with API-key auth", async () => {
    const res = await t.app.request("/openapi.json");
    const doc = Doc.parse(await res.json());
    expect(doc.info.title).toBe("Day One Partner API");
    expect(doc.servers).toEqual([
      { url: WEB_URL, description: expect.any(String) },
    ]);
    expect(doc.components.securitySchemes).toEqual({
      bearerAuth: expect.objectContaining({ type: "http", scheme: "bearer" }),
    });
    const paths = Object.keys(doc.paths);
    expect(paths).toEqual(
      expect.arrayContaining([
        "/v1/workspaces/{workspaceId}/programs",
        "/v1/workspaces/{workspaceId}/programs/{programId}",
        "/v1/workspaces/{workspaceId}/commissions",
        "/v1/workspaces/{workspaceId}/exports/commissions.csv",
      ]),
    );
    expect(paths.every((path) => path.startsWith("/v1/workspaces/"))).toBe(
      true,
    );
    for (const hidden of [
      "/v1/workspaces/{workspaceId}/stripe/connect",
      "/v1/workspaces/{workspaceId}/api-keys",
      "/v1/workspaces/{workspaceId}/billing/checkout",
      // Refused to keys (browserOnly), so not offered to them.
      "/v1/workspaces/{workspaceId}/payout-batches/{batchId}/send",
      "/v1/workspaces/{workspaceId}/payouts/{payoutId}/settle-by-hand",
      "/v1/workspaces/{workspaceId}/automatic-payouts/paypal",
      "/v1/workspaces/{workspaceId}/automatic-payouts/schedule",
      "/v1/workspaces/{workspaceId}/commissions/{commissionId}/adjustments",
    ]) {
      expect(paths).not.toContain(hidden);
    }
    expect(
      doc.paths["/v1/workspaces/{workspaceId}/commissions"]?.get,
    ).toMatchObject({
      security: [{ bearerAuth: [] }],
      tags: ["Commissions"],
    });
    // Only the schemas the public routes use.
    expect(doc.components.schemas).toHaveProperty("Commission");
    expect(doc.components.schemas).not.toHaveProperty("StaffBilling");
  });

  it("keeps the dashboard's routes in the whole document the client is built from", () => {
    const whole = t.app.getOpenAPI31Document(documentInfo);
    expect(Object.keys(whole.paths ?? {})).toEqual(
      expect.arrayContaining([
        "/health",
        "/v1/workspaces/{workspaceId}/stripe/connect",
        "/v1/stripe/oauth/callback",
        "/v1/me/memberships",
      ]),
    );
  });
});

describe("tracking script", () => {
  it("is served as cacheable JavaScript any site may load", async () => {
    const res = await t.app.request("/t.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/javascript");
    expect(res.headers.get("Cache-Control")).toContain("public");
    expect(await res.text()).toContain("window.DayOnePartner");
  });
});
