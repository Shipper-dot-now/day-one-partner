import { readFile } from "node:fs/promises";
import {
  affiliates,
  companyPayoutDetails,
  embedIdentities,
  migrationConnectorRecords,
  migrationConnectors,
  migrationRecords,
  payoutProfiles,
  programs,
  user,
} from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../test/harness.ts";

const MIGRATION = new URL(
  "../../../../packages/db/migrations/0053_payout_details_per_company.sql",
  import.meta.url,
);

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** Runs the migration's data changes over rows shaped like before it. */
async function backfill() {
  const statements = (await readFile(MIGRATION, "utf8"))
    .split("--> statement-breakpoint")
    .filter((s) => /^(INSERT|UPDATE)/m.test(s));
  expect(statements).toHaveLength(4);
  await t.deps.db.transaction(async (tx) => {
    for (const statement of statements) await tx.execute(sql.raw(statement));
  });
}

const minutes = (n: number) =>
  new Date(Date.parse("2026-11-01T10:00:00Z") + n * 60_000);

async function person(name: string, emailVerified: boolean) {
  const id = `user-${name}`;
  await t.deps.db
    .insert(user)
    .values({ id, name, email: `${name}@x.test`, emailVerified });
  return id;
}

async function company() {
  const { workspaceId } = await seedWorkspace(t.deps.db);
  const [program] = await t.deps.db
    .insert(programs)
    .values({
      workspaceId,
      name: "Partners",
      slug: `p-${crypto.randomUUID()}`,
      websiteUrl: "https://acme.example",
      commissionType: "percentage",
      commissionBasisPoints: 2000,
      commissionDuration: "lifetime",
    })
    .returning();
  if (!program) throw new Error("no program");
  const join = async (userId: string, appliedAt: Date) => {
    const [row] = await t.deps.db
      .insert(affiliates)
      .values({
        workspaceId,
        programId: program.id,
        userId,
        status: "approved",
        appliedAt,
      })
      .returning();
    if (!row) throw new Error("no affiliate");
    return row.id;
  };
  return {
    workspaceId,
    join,
    /** The company imported this affiliate then. */
    imports: async (userId: string, at: Date, appliedAt = at) => {
      const targetId = await join(userId, appliedAt);
      await t.deps.db.insert(migrationRecords).values({
        workspaceId,
        source: "rewardful",
        sourceAccount: "main",
        livemode: true,
        kind: "promoter",
        externalId: `c1:${userId}`,
        targetId,
        fingerprint: "f",
        createdAt: at,
      });
    },
    /** The company's own import of this affiliate, as read from its source. */
    source: async (
      userId: string,
      paid: { payout?: string; wise?: string },
    ) => {
      const connectorId = crypto.randomUUID();
      const scope = { workspaceId, connectorId };
      await t.deps.db.insert(migrationConnectors).values({
        id: connectorId,
        workspaceId,
        requestedByUserId: userId,
        source: "rewardful",
        sourceAccount: "main",
        stripeConnectionId: crypto.randomUUID(),
        livemode: true,
        status: "completed",
      });
      await t.deps.db.insert(migrationConnectorRecords).values({
        ...scope,
        kind: "promoter",
        externalId: userId,
        programKey: "c1",
        processed: true,
        data: {
          kind: "promoter",
          id: userId,
          programId: "c1",
          promoter: {
            email: `${userId}@x.test`,
            name: `${userId} at ${workspaceId}`,
            status: "approved",
            codes: [],
            links: [],
            ...(paid.payout && {
              payout: { method: "paypal", email: paid.payout },
            }),
          },
          issues: [],
        },
      });
      if (paid.wise)
        await t.deps.db.insert(migrationConnectorRecords).values({
          ...scope,
          kind: "configuration",
          externalId: `payout-method:${userId}`,
          programKey: "account",
          data: {
            kind: "configuration",
            id: `payout-method:${userId}`,
            programId: "account",
            original: { method: "wise", email: paid.wise },
            issues: [],
          },
        });
    },
    /** The company's app named their email then; they said yes, or not. */
    enrols: async (userId: string, at: Date, confirmedAt: Date | null) => {
      const affiliateId = await join(userId, at);
      await t.deps.db.insert(embedIdentities).values({
        workspaceId,
        programId: program.id,
        externalId: userId,
        affiliateId,
        createdAt: at,
        confirmedAt,
      });
    },
  };
}

async function details(userId: string, createdAt: Date, updatedAt = createdAt) {
  await t.deps.db.insert(payoutProfiles).values({
    userId,
    method: "paypal",
    email: `${userId}@pay.test`,
    accountName: userId,
    createdAt,
    updatedAt,
  });
}

async function after(userId: string) {
  const [own] = await t.deps.db
    .select()
    .from(payoutProfiles)
    .where(eq(payoutProfiles.userId, userId));
  const rows = await t.deps.db
    .select()
    .from(companyPayoutDetails)
    .where(eq(companyPayoutDetails.userId, userId));
  return {
    // Never lost, whatever it counts as.
    kept: own?.email,
    confirmed: Boolean(own?.confirmedAt),
    companies: Object.fromEntries(
      rows.map((r) => [
        r.workspaceId,
        { imported: r.importedEmail, shared: r.sharedAt !== null },
      ]),
    ),
  };
}

it("gives untouched imported details to the company that imported them, only", async () => {
  const [a, b] = [await company(), await company()];
  for (const verified of [false, true]) {
    const id = await person(`imported-${verified}`, verified);
    await b.imports(id, minutes(0));
    await a.enrols(id, minutes(60), null);
    await details(id, minutes(0));
  }
  await backfill();
  for (const verified of [false, true]) {
    const id = `user-imported-${verified}`;
    expect(await after(id)).toEqual({
      kept: `${id}@pay.test`,
      confirmed: false,
      companies: {
        [b.workspaceId]: { imported: `${id}@pay.test`, shared: false },
      },
    });
  }
});

it("keeps an affiliate's own details working where they joined, not where they were named", async () => {
  const [joined, imported, enrolled, accepted, both] = [
    await company(),
    await company(),
    await company(),
    await company(),
    await company(),
  ];
  const id = await person("ada", true);
  await joined.join(id, minutes(0));
  await imported.imports(id, minutes(5));
  await enrolled.enrols(id, minutes(6), null);
  await accepted.enrols(id, minutes(7), minutes(30));
  await both.imports(id, minutes(8), minutes(1));
  await details(id, minutes(2));
  await backfill();
  const shared = { imported: null, shared: true };
  expect(await after(id)).toEqual({
    kept: `${id}@pay.test`,
    confirmed: true,
    companies: {
      [joined.workspaceId]: shared,
      [accepted.workspaceId]: shared,
      [both.workspaceId]: shared,
    },
  });
});

it("counts imported details the affiliate has changed since as their own", async () => {
  const a = await company();
  const id = await person("ada", true);
  await a.imports(id, minutes(0));
  await details(id, minutes(0), minutes(10));
  await backfill();
  expect(await after(id)).toMatchObject({ confirmed: true, companies: {} });
});

it("stops using details of unknown origin on an unverified account", async () => {
  const a = await company();
  const id = await person("ada", false);
  await a.join(id, minutes(0));
  await details(id, minutes(3));
  await backfill();
  expect(await after(id)).toMatchObject({
    kept: `${id}@pay.test`,
    confirmed: false,
  });
});

it("gives each company that imported someone the address from its own import", async () => {
  const [first, second, third, silent] = [
    await company(),
    await company(),
    await company(),
    await company(),
  ];
  const id = await person("ada", false);
  for (const [n, c] of [first, second, third, silent].entries())
    await c.imports(id, minutes(n));
  await details(id, minutes(0));
  await first.source(id, { payout: `${id}@pay.test` });
  await second.source(id, { payout: " Second@Pay.test " });
  await third.source(id, { wise: "third@wise.test" });
  await silent.source(id, {});
  await backfill();
  const imported = (email: string) => ({ imported: email, shared: false });
  expect((await after(id)).companies).toEqual({
    [first.workspaceId]: imported(`${id}@pay.test`),
    [second.workspaceId]: imported("second@pay.test"),
    [third.workspaceId]: imported("third@wise.test"),
  });
});

it("never puts an imported address over details the affiliate entered", async () => {
  const [a, b] = [await company(), await company()];
  const id = await person("ada", true);
  await a.imports(id, minutes(0));
  await b.imports(id, minutes(5));
  await details(id, minutes(0), minutes(10));
  await a.source(id, { payout: "old@pay.test" });
  await b.source(id, { payout: "older@pay.test" });
  await backfill();
  expect(await after(id)).toMatchObject({ confirmed: true, companies: {} });
});
