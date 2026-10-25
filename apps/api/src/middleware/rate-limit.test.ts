import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../context.ts";
import { rateLimit } from "./rate-limit.ts";

function app(max: number) {
  return new Hono<AppEnv>()
    .use("*", async (c, next) => {
      c.set("clientIp", c.req.header("x-test-ip") ?? null);
      await next();
    })
    .use("*", rateLimit({ windowMs: 60_000, max }))
    .get("/", (c) => c.text("ok"));
}

describe("rateLimit", () => {
  it("lets each visitor through up to the limit, then asks them to wait", async () => {
    const limited = app(2);
    const as = (ip: string) =>
      limited.request("/", { headers: { "x-test-ip": ip } });
    expect((await as("203.0.113.7")).status).toBe(200);
    expect((await as("203.0.113.7")).status).toBe(200);
    const third = await as("203.0.113.7");
    expect(third.status).toBe(429);
    expect(Number(third.headers.get("Retry-After"))).toBeGreaterThan(0);
    // Another visitor isn't affected.
    expect((await as("203.0.113.8")).status).toBe(200);
  });

  it("puts every caller without a trusted IP in one window", async () => {
    const limited = app(1);
    expect((await limited.request("/")).status).toBe(200);
    expect((await limited.request("/")).status).toBe(429);
  });
});
