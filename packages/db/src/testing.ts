import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import postgres from "postgres";
// Type-only: brings vitest into the program so the ProvidedContext
// augmentation at the bottom resolves, without loading vitest at runtime.
import type {} from "vitest";
import type { Database } from "./client.ts";
import { sharePayoutDetails } from "./company-payout-details.ts";
import { runMigrations } from "./migrate.ts";
import { member, organization, user } from "./schema/auth.ts";
import { payoutProfiles } from "./schema/payouts.ts";

/**
 * The URL of the database dedicated to one test suite:
 * `<TEST_DATABASE_URL's database>_<suffix>`. Suites run in parallel, so each
 * gets its own database rather than sharing one.
 */
export function testDatabaseUrl(suffix: string): string {
  const localEnv = new URL("../../../.env.local", import.meta.url);
  if (!process.env.TEST_DATABASE_URL && existsSync(localEnv)) {
    process.loadEnvFile(localEnv);
  }
  const base = process.env.TEST_DATABASE_URL;
  if (!base) {
    throw new Error(
      "TEST_DATABASE_URL must point at a Postgres the tests can create databases on",
    );
  }
  const url = new URL(base);
  url.pathname = `/${url.pathname.slice(1)}_${suffix}`.replaceAll("-", "_");
  return url.toString();
}

/**
 * Creates (if needed) and migrates the database from `testDatabaseUrl`.
 * Call from a test runner's global setup; returns the database's URL.
 */
export async function prepareTestDatabase(suffix: string): Promise<string> {
  const url = testDatabaseUrl(suffix);
  const name = new URL(url).pathname.slice(1);

  // Connects to TEST_DATABASE_URL's own database, which testDatabaseUrl
  // has checked is set, to create the suite's one.
  const admin = postgres(process.env.TEST_DATABASE_URL ?? "", {
    max: 1,
    onnotice: () => {},
  });
  try {
    const [existing] =
      await admin`select 1 from pg_database where datname = ${name}`;
    if (!existing) await admin.unsafe(`create database "${name}"`);
  } finally {
    await admin.end();
  }

  await runMigrations(url);
  return url;
}

const hyperdrivePrepared = new Map<string, Promise<void>>();

/**
 * `prepareTestDatabase`, emptied, for a Worker under test: points its
 * HYPERDRIVE binding at the database the way Wrangler reads it. Emptied
 * once per run, as the Worker tests can't reset between tests themselves.
 * The Cloudflare test pool calls this as it starts each test file's worker,
 * often at once, so every call in a run shares the first one's work:
 * otherwise two would race to create the database, or one would empty it
 * under another file's tests. Local Hyperdrive wants a user and password in
 * the URL; CI's has them, and a local Postgres that trusts its own user
 * ignores the password, so any will do.
 */
export function prepareHyperdriveTestDatabase(suffix: string): Promise<void> {
  let prepared = hyperdrivePrepared.get(suffix);
  if (!prepared) {
    prepared = prepareHyperdrive(suffix);
    hyperdrivePrepared.set(suffix, prepared);
  }
  return prepared;
}

async function prepareHyperdrive(suffix: string): Promise<void> {
  const prepared = await prepareTestDatabase(suffix);
  await resetDatabase(prepared);
  const url = new URL(prepared);
  if (!url.username) url.username = userInfo().username;
  if (!url.password) url.password = "unused";
  process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE =
    url.toString();
}

/** Empties every table between tests, the job queue included. */
export async function resetDatabase(url: string): Promise<void> {
  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    // oauth_resource is configuration Better Auth writes once per process
    // (the MCP server, see apps/api's agent-oauth.ts), not test data.
    const tables = await client<{ name: string }[]>`
      select quote_ident(tablename) as name from pg_tables
      where schemaname = 'public' and tablename <> 'oauth_resource'`;
    if (tables.length > 0) {
      await client.unsafe(
        `truncate ${tables.map((t) => t.name).join(", ")} restart identity cascade`,
      );
    }
  } finally {
    await client.end();
  }
}

/** Inserts a user who owns a fresh workspace; enough for tenant foreign keys. */
export async function seedWorkspace(
  db: Database,
  input: { role?: "owner" | "admin" | "member" } = {},
): Promise<{ userId: string; workspaceId: string }> {
  const id = randomUUID();
  const userId = `user_${id}`;
  const workspaceId = `org_${id}`;
  const now = new Date();
  await db.insert(user).values({
    id: userId,
    name: "Test User",
    email: `${id}@example.test`,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(organization).values({
    id: workspaceId,
    name: "Test Workspace",
    slug: `workspace-${id}`,
    createdAt: now,
  });
  await db.insert(member).values({
    id: `member_${id}`,
    organizationId: workspaceId,
    userId,
    role: input.role ?? "owner",
    createdAt: now,
  });
  return { userId, workspaceId };
}

/** Payout details an affiliate entered and shares with a workspace. */
export async function seedPayoutDetails(
  db: Database,
  input: {
    workspaceId: string;
    userId: string;
    email?: string;
    accountName?: string;
  },
): Promise<void> {
  const { workspaceId, userId } = input;
  const now = new Date();
  await db.insert(payoutProfiles).values({
    userId,
    method: "paypal",
    email: input.email ?? "ada@pay.test",
    accountName: input.accountName ?? "Ada",
    confirmedAt: now,
  });
  await sharePayoutDetails(db, { workspaceId, userId, now });
}

declare module "vitest" {
  interface ProvidedContext {
    /** This package's migrated test database, from prepareTestDatabase. */
    databaseUrl: string;
  }
}
