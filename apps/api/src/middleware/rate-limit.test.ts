import {
  createDb,
  databaseRateLimiter,
  pruneRateLimits,
  rateLimits,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { AppEnv } from "../context.ts";
import { rateLimit } from "./rate-limit.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 10 });
const limiter = databaseRateLimiter(db);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

function app(max: number) {
  return new Hono<AppEnv>()
    .use("*", async (c, next) => {
      c.set("clientIp", c.req.header("x-test-ip") ?? null);
      await next();
    })
    .use("*", rateLimit(limiter, { name: "test", window: 60, max }))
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

  it("lets no more than the limit through at once", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        limiter.consume("burst", { window: 60, max: 3 }),
      ),
    );
    expect(results.filter((result) => result.allowed)).toHaveLength(3);
  });

  it("starts counting again once the window ends", async () => {
    const rule = { window: 60, max: 1 };
    expect((await limiter.consume("later", rule)).allowed).toBe(true);
    expect((await limiter.consume("later", rule)).allowed).toBe(false);
    await db
      .update(rateLimits)
      .set({ resetAt: sql`now() - interval '1 second'` })
      .where(sql`${rateLimits.key} = 'later'`);
    expect((await limiter.consume("later", rule)).allowed).toBe(true);
  });

  it("prunes only windows that have ended", async () => {
    await limiter.consume("current", { window: 60, max: 1 });
    await limiter.consume("ended", { window: 60, max: 1 });
    await db
      .update(rateLimits)
      .set({ resetAt: sql`now() - interval '1 second'` })
      .where(sql`${rateLimits.key} = 'ended'`);
    expect(await pruneRateLimits(db)).toBe(1);
    const left = await db.select({ key: rateLimits.key }).from(rateLimits);
    expect(left).toEqual([{ key: "current" }]);
  });
});
