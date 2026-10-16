import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./test/harness.ts";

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

  it("publishes an OpenAPI spec covering the public routes", async () => {
    const res = await t.app.request("/openapi.json");
    const spec: unknown = await res.json();
    expect(spec).toMatchObject({
      paths: {
        "/health": {},
        "/v1/workspaces/{workspaceId}/stripe": {},
        "/v1/workspaces/{workspaceId}/stripe/connect": {},
        "/v1/stripe/oauth/callback": {},
      },
    });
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
