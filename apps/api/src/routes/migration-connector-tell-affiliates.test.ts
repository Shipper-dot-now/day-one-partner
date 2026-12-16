import {
  affiliates,
  migrationConnectors,
  migrationRecords,
  programs,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { tellAffiliatesStep } from "@dop/migrations/connectors";
import { jobs } from "@dop/queue";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  confirmAttribution,
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { createTestApp, type TestApp, WEB_URL } from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";

// A finished import can email the affiliates it brought in where their
// dashboard is now: once, one email per person, from the company.

vi.setConfig({ testTimeout: 20_000 });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

type Context = Awaited<ReturnType<typeof connectorContext>>;
const source = rewardfulSource();

async function switched() {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, source);
  await confirmAttribution(t, ctx, source);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source);
  return ctx;
}

const tell = (ctx: Context) =>
  t.app.request(
    `${ctx.base}/connectors/${ctx.id}/tell-affiliates`,
    asUser(ctx.cookie, "POST", { confirmed: true }),
  );

/** Pages already run in this test, as the worker would have. */
const ran = new Set<string>();
beforeEach(() => ran.clear());

/** Runs every queued page, as the worker would, until none is left. */
async function sendPages() {
  for (let n = 0; n < 20; n++) {
    const pending = (
      await t.deps.boss.findJobs<{ connectorId: string; after: string | null }>(
        jobs.migrationTellAffiliates.name,
      )
    ).filter((job) => !ran.has(job.id));
    if (!pending.length) return;
    for (const job of pending) {
      ran.add(job.id);
      await tellAffiliatesStep(
        { db: t.deps.db, boss: t.deps.boss, webUrl: WEB_URL },
        job.data,
      );
    }
  }
  throw new Error("Pages kept coming");
}

async function emails() {
  const all = await t.deps.boss.findJobs<Email>(jobs.email.name);
  return all
    .map((job) => job.data)
    .filter((email) => email.template.kind === "program-moved");
}

/** Extra affiliates the import brought in, made directly. */
async function importedAffiliates(ctx: Context, count: number) {
  const [item] = await t.deps.db
    .select()
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, ctx.id));
  const [program] = await t.deps.db
    .select({ id: programs.id })
    .from(programs)
    .where(eq(programs.workspaceId, ctx.workspaceId));
  if (!item?.sourceAccount || !program) throw new Error("Expected an import");
  for (let n = 0; n < count; n++) {
    const id = crypto.randomUUID();
    await t.deps.db.insert(user).values({
      id,
      email: `partner-${n}@moved.example`,
      name: `Partner ${n}`,
      emailVerified: true,
    });
    const [affiliate] = await t.deps.db
      .insert(affiliates)
      .values({
        workspaceId: ctx.workspaceId,
        programId: program.id,
        userId: id,
        status: "approved",
      })
      .returning({ id: affiliates.id });
    await t.deps.db.insert(migrationRecords).values({
      workspaceId: ctx.workspaceId,
      source: item.source,
      sourceAccount: item.sourceAccount,
      livemode: item.livemode,
      kind: "promoter",
      externalId: `extra-${n}`,
      targetId: affiliate?.id ?? "",
      fingerprint: `extra-${n}`,
    });
  }
}

it("emails each approved affiliate the import brought in, once, from the company", async () => {
  const ctx = await switched();
  expect(await status(t, ctx)).toMatchObject({
    affiliatesToTell: 1,
    affiliatesToldAt: null,
  });

  const response = await tell(ctx);
  expect(response.status).toBe(200);
  const body = (await response.json()) as { affiliatesToldAt: string | null };
  expect(body.affiliatesToldAt).not.toBeNull();
  await sendPages();

  const sent = await emails();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    to: "ada@connector.example",
    sender: { name: "background-imports" },
    template: {
      kind: "program-moved",
      name: "Ada Partner",
      companyName: "background-imports",
      actionUrl: `${WEB_URL}/portal`,
    },
  });

  const again = await tell(ctx);
  expect(again.status).toBe(409);
  expect(await again.text()).toContain("already emailed");
  await sendPages();
  expect(await emails()).toHaveLength(1);
});

it("is refused until the import has finished", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, source);
  const response = await tell(ctx);
  expect(response.status).toBe(409);
  expect(await emails()).toEqual([]);
});

it("leaves out affiliates who aren't approved", async () => {
  const ctx = await switched();
  await t.deps.db
    .update(affiliates)
    .set({ status: "suspended" })
    .where(eq(affiliates.workspaceId, ctx.workspaceId));
  expect((await status(t, ctx)).affiliatesToTell).toBe(0);
  const response = await tell(ctx);
  expect(response.status).toBe(409);
  expect(await response.text()).toContain("no approved affiliates");
});

it("emails someone in two programs once", async () => {
  const ctx = await switched();
  const [ada] = await t.deps.db
    .select({ userId: affiliates.userId })
    .from(affiliates)
    .where(eq(affiliates.workspaceId, ctx.workspaceId));
  const second = (await (
    await t.app.request(
      `/v1/workspaces/${ctx.workspaceId}/programs`,
      asUser(ctx.cookie, "POST", newProgram()),
    )
  ).json()) as { id: string };
  const [again] = await t.deps.db
    .insert(affiliates)
    .values({
      workspaceId: ctx.workspaceId,
      programId: second.id,
      userId: ada?.userId ?? "",
      status: "approved",
    })
    .returning({ id: affiliates.id });
  const [item] = await t.deps.db
    .select()
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, ctx.id));
  await t.deps.db.insert(migrationRecords).values({
    workspaceId: ctx.workspaceId,
    source: "rewardful",
    sourceAccount: item?.sourceAccount ?? "",
    livemode: false,
    kind: "promoter",
    externalId: "promoter1-second",
    targetId: again?.id ?? "",
    fingerprint: "promoter1-second",
  });
  expect((await status(t, ctx)).affiliatesToTell).toBe(1);
  await tell(ctx);
  await sendPages();
  expect(await emails()).toHaveLength(1);
});

it("sends past the first page, and nobody twice", async () => {
  const ctx = await switched();
  await importedAffiliates(ctx, 60);
  expect((await status(t, ctx)).affiliatesToTell).toBe(61);
  await tell(ctx);
  await sendPages();
  const sent = await emails();
  expect(sent).toHaveLength(61);
  expect(new Set(sent.map((email) => email.to)).size).toBe(61);
});
