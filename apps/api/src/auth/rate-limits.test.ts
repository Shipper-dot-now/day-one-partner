import { afterAll, beforeAll, expect, it } from "vitest";
import { createMailer } from "../mailer.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { createAuth } from "./auth.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

const authWith = (enforceRateLimits: boolean | undefined) =>
  createAuth({
    db: t.deps.db,
    secret: "a-test-secret-that-is-long-enough-for-better-auth",
    webUrl: "http://localhost:3000",
    mailer: createMailer(t.deps.boss),
    rateLimiter: t.deps.rateLimiter,
    enforceRateLimits,
    fetchClientMetadata: () => Promise.reject(new Error("no network")),
  });

it("turns sign-in limits on when asked, whatever NODE_ENV is", () => {
  expect(authWith(true).options.rateLimit?.enabled).toBe(true);
  // Left to Better Auth otherwise (on only when NODE_ENV=production).
  expect(authWith(undefined).options.rateLimit?.enabled).toBeUndefined();
});
