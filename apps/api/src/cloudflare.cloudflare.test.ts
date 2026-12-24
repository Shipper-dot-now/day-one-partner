import { env, exports } from "cloudflare:workers";
import {
  affiliates,
  apiKeys,
  createDb,
  member,
  organization,
  programs,
  queueJobs,
  referrals,
  scriptSightings,
  user,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { beforeAll, expect, it } from "vitest";
import { hashApiKey } from "./api-keys/keys.ts";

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

/** A workspace whose owner made an API key, written straight to the database. */
async function workspaceWithKey() {
  const id = crypto.randomUUID();
  const now = new Date();
  await database.db.insert(user).values({
    id,
    name: "Ada",
    email: `${id}@example.test`,
    emailVerified: true,
  });
  await database.db
    .insert(organization)
    .values({ id, name: "Acme", slug: `acme-${id}`, createdAt: now });
  await database.db.insert(member).values({
    id,
    organizationId: id,
    userId: id,
    role: "owner",
    createdAt: now,
  });
  const key = `dop_api_${id}`;
  await database.db.insert(apiKeys).values({
    workspaceId: id,
    createdByUserId: id,
    name: "Agent",
    start: key.slice(0, 12),
    keyHash: hashApiKey(key),
  });
  return { id, key };
}

it("reads the visitor's country from Cloudflare, never from a header", async () => {
  const { id, key } = await workspaceWithKey();
  const country = async (init: RequestInit) => {
    const response = await api(`/v1/workspaces/${id}/billing`, init);
    expect(response.status).toBe(200);
    const billing = (await response.json()) as {
      visitorCountry: string | null;
    };
    return billing.visitorCountry;
  };
  const headers = {
    authorization: `Bearer ${key}`,
    "cf-ipcountry": "FR",
    cf: '{"country":"FR"}',
  };
  expect(await country({ headers, cf: { country: "AE" } } as RequestInit)).toBe(
    "AE",
  );
  expect(await country({ headers })).not.toBe("FR");
});

it("answers an AI agent's MCP call with the API's own data", async () => {
  const { id, key } = await workspaceWithKey();

  const response = await api("/v1/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "get_setup_status", arguments: {} },
    }),
  });
  expect(response.status).toBe(200);
  const { result } = (await response.json()) as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  expect(result.isError).toBeUndefined();
  expect(JSON.parse(result.content[0]?.text ?? "")).toMatchObject({
    workspaceId: id,
    tracker: { src: `${WEB}/t.js`, dataKey: id },
    stripe: { connection: null },
  });
});

it("lets an agent find the authorization server, register and be challenged", async () => {
  const server = await api("/.well-known/oauth-authorization-server/api/auth");
  expect(server.status).toBe(200);
  const metadata = (await server.json()) as { issuer: string };
  expect(metadata.issuer).toBe(`${WEB}/api/auth`);

  const registered = await api("/api/auth/oauth2/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Workers Agent",
      redirect_uris: ["https://agent.example.test/callback"],
      token_endpoint_auth_method: "none",
    }),
  });
  expect(registered.status).toBe(201);

  // Checking a token reads the signing keys and runs jose in workerd.
  const challenged = await api("/v1/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJ4In0.c2ln",
      "content-type": "application/json",
    },
    body: "{}",
  });
  expect(challenged.status).toBe(401);
  expect(challenged.headers.get("www-authenticate")).toBe(
    `Bearer resource_metadata="${WEB}/.well-known/oauth-protected-resource/v1/mcp"`,
  );
});

it("streams a CSV export page by page after the handler has returned", async () => {
  const { id, key } = await workspaceWithKey();
  const [program] = await database.db
    .insert(programs)
    .values({
      workspaceId: id,
      name: "Partners",
      slug: `partners-${id}`,
      websiteUrl: "https://example.test",
      commissionType: "percentage",
      commissionBasisPoints: 2000,
    })
    .returning();
  if (!program) throw new Error("no program");
  const [affiliate] = await database.db
    .insert(affiliates)
    .values({ workspaceId: id, programId: program.id, userId: id })
    .returning();
  if (!affiliate) throw new Error("no affiliate");
  // More than one page (1,000 rows), so later pages are read while the
  // body streams, on the request's own connection.
  const total = 1_205;
  await database.db.insert(referrals).values(
    Array.from({ length: total }, (_, i) => ({
      workspaceId: id,
      programId: program.id,
      affiliateId: affiliate.id,
      livemode: false,
      stripeCustomerId: `cus_${i}`,
      source: "checkout" as const,
    })),
  );

  const response = await api(`/v1/workspaces/${id}/exports/customers.csv`, {
    headers: { authorization: `Bearer ${key}` },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
  const lines = (await response.text()).split("\r\n");
  // The header, every customer, and the empty string after the last CRLF.
  expect(lines).toHaveLength(total + 2);
  expect(lines[total]).toContain(`cus_${total - 1}`);
});

it("answers repeat tracker reports from KV, without the database", async () => {
  const id = crypto.randomUUID();
  await database.db.insert(user).values({
    id,
    name: "Ada",
    email: `${id}@example.test`,
    emailVerified: true,
  });
  await database.db
    .insert(organization)
    .values({ id, name: "Acme", slug: `acme-${id}`, createdAt: new Date() });
  const seen = () =>
    api("/v1/track/seen", {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        Origin: "https://www.acme.test",
      },
      body: JSON.stringify({ key: id }),
    });
  const sightings = () =>
    database.db
      .select()
      .from(scriptSightings)
      .where(eq(scriptSightings.workspaceId, id));

  expect(await (await seen()).json()).toEqual({ backoffMs: 259_200_000 });
  expect(await sightings()).toHaveLength(1);
  expect(await env.STATE.get(`seen:${id}:www.acme.test`)).toBe("1");

  // A repeat that reached Postgres would write the row again.
  await database.db
    .delete(scriptSightings)
    .where(eq(scriptSightings.workspaceId, id));
  expect(await (await seen()).json()).toEqual({ backoffMs: 259_200_000 });
  expect(await sightings()).toHaveLength(0);
});
