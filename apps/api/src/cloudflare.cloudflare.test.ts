import { env, exports } from "cloudflare:workers";
import { createDb, queueJobs } from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { beforeAll, expect, it } from "vitest";

const WEB = "https://app.example.test";
const api = (path: string, init?: RequestInit) =>
  exports.default.fetch(`https://api.example.test${path}`, init);
// Left open, like the Worker's: workerd closes it with the test run.
const database = createDb(env.HYPERDRIVE.connectionString, {
  maxConnections: 1,
});

// The first request loads the whole app into workerd, which is slow while
// other suites run alongside; the tests then time their own requests.
beforeAll(async () => {
  expect((await api("/health")).status).toBe(200);
}, 60_000);

it("checks the database through Hyperdrive when asked if it's ready", async () => {
  const response = await api("/health/ready");
  expect(response.status).toBe(200);
});

it("signs up with a password and queues the verification email", async () => {
  const email = `${crypto.randomUUID()}@example.test`;
  const response = await api("/api/auth/sign-up/email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: WEB,
      "cf-connecting-ip": "203.0.113.5",
    },
    body: JSON.stringify({ email, password: "a-long-password-1", name: "Ada" }),
  });
  expect(response.status).toBe(200);
  const queued = await database.db
    .select({ id: queueJobs.id })
    .from(queueJobs)
    .where(
      and(
        eq(queueJobs.name, "email"),
        sql`${queueJobs.data}->>'to' = ${email}`,
      ),
    );
  expect(queued).toHaveLength(1);
});

it("rate-limits public endpoints per visitor IP, as Cloudflare reports it", async () => {
  const from = (address: string) =>
    api("/v1/embed/stats", {
      headers: { "cf-connecting-ip": address },
    });
  const ip = `198.51.100.${Math.floor(Math.random() * 250)}`;
  for (let request = 0; request < 60; request += 1) {
    expect((await from(ip)).status).not.toBe(429);
  }
  expect((await from(ip)).status).toBe(429);
  expect((await from("192.0.2.77")).status).not.toBe(429);
});
