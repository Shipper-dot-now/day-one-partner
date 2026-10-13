import { createLogger } from "@dop/logger";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

const logger = createLogger("api", "silent");
const healthyDb = () => Promise.resolve();
const downDb = () => Promise.reject(new Error("connection refused"));

describe("health", () => {
  it("reports liveness without touching dependencies", async () => {
    const app = createApp({ checkDatabase: downDb, logger });
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("is ready when the database answers", async () => {
    const app = createApp({ checkDatabase: healthyDb, logger });
    const res = await app.request("/health/ready");
    expect(res.status).toBe(200);
  });

  it("is not ready when the database is unreachable", async () => {
    const app = createApp({ checkDatabase: downDb, logger });
    const res = await app.request("/health/ready");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "unavailable" });
  });
});

describe("request handling", () => {
  it("tags every response with a request id", async () => {
    const app = createApp({ checkDatabase: healthyDb, logger });
    const res = await app.request("/health");
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
  });

  it("keeps the caller's request id", async () => {
    const app = createApp({ checkDatabase: healthyDb, logger });
    const res = await app.request("/health", {
      headers: { "X-Request-Id": "trace-123" },
    });
    expect(res.headers.get("X-Request-Id")).toBe("trace-123");
  });

  it("answers unknown routes with JSON", async () => {
    const app = createApp({ checkDatabase: healthyDb, logger });
    const res = await app.request("/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("hides internal errors but returns the request id", async () => {
    const app = createApp({ checkDatabase: healthyDb, logger });
    app.get("/boom", () => {
      throw new Error("secret detail");
    });
    const res = await app.request("/boom");
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body).toEqual({
      error: "internal_error",
      requestId: res.headers.get("X-Request-Id"),
    });
  });
});

describe("openapi", () => {
  it("publishes a spec that documents every route", async () => {
    const app = createApp({ checkDatabase: healthyDb, logger });
    const res = await app.request("/openapi.json");
    const spec: unknown = await res.json();
    expect(spec).toMatchObject({
      paths: { "/health": {}, "/health/ready": {} },
    });
  });
});
