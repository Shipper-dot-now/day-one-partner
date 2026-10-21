import { affiliates, ledgerEntries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { UploadStatus } from "@dop/migrations/background";
import { createBoss, declareQueues, type PgBoss } from "@dop/queue";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { registerMigrationJobs } from "../../../worker/src/migrations/jobs.ts";
import {
  approve,
  backgroundContext,
  promoterCsv,
  readImport,
  startImport,
  uploadFile,
} from "../test/background-migrations.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
let worker: PgBoss;
beforeAll(async () => {
  t = await createTestApp();
  await resetDatabase(t.databaseUrl);
  worker = createBoss(t.databaseUrl, "worker");
  await worker.start();
  await declareQueues(worker);
  await registerMigrationJobs(worker, {
    db: t.deps.db,
    boss: worker,
    logger: t.deps.logger,
  });
});
afterAll(async () => {
  await worker.stop({ graceful: true, timeout: 10_000, close: true });
  await t.close();
});
beforeEach(() => resetDatabase(t.databaseUrl));
it("a real worker inspects files, previews and commits after the initiating HTTP requests return", async () => {
  const ctx = await backgroundContext(t);
  const promoters = await uploadFile(t, ctx, {
    kind: "promoters",
    content: promoterCsv(73),
    inspect: false,
  });
  const balances = await uploadFile(t, ctx, {
    kind: "balances",
    content: "id,promoter_id,amount_minor,currency\nb1,p0,9007199254740993,USD",
    inspect: false,
  });
  for (const upload of [promoters, balances]) {
    await expect
      .poll(
        async () =>
          UploadStatus.parse(
            await (
              await t.app.request(
                `${ctx.base}/uploads/${upload.id}`,
                asUser(ctx.cookie, "GET"),
              )
            ).json(),
          ).status,
        { timeout: 20_000, interval: 100 },
      )
      .toBe("ready");
  }
  const item = await startImport(t, ctx, {
    promoters: promoters.id,
    balances: balances.id,
  });
  await expect
    .poll(async () => (await readImport(t, ctx, item.id)).status, {
      timeout: 20_000,
      interval: 100,
    })
    .toBe("ready");
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
  const preview = await readImport(t, ctx, item.id);
  await approve(t, ctx, preview);
  await expect
    .poll(async () => (await readImport(t, ctx, item.id)).status, {
      timeout: 20_000,
      interval: 100,
    })
    .toBe("completed");
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(73);
  const [balance] = await t.deps.db.select().from(ledgerEntries);
  expect(balance?.amount).toBe(9007199254740993n);
  expect((await readImport(t, ctx, item.id)).result).toMatchObject({
    promoters: 73,
    balances: 1,
  });
}, 60_000);
it("reads the native FirstPromoter campaign parameter and blocks unchanged invalid files from retry", async () => {
  const ctx = await backgroundContext(t, "firstpromoter");
  const extra = "https://acme.example/pricing?ref=unrelated&deal=ada";
  const promoters = await uploadFile(t, ctx, {
    kind: "promoters",
    format: "json",
    inspect: false,
    content: JSON.stringify([
      {
        id: "p1",
        email: "ada@example.test",
        first_name: "Ada",
        default_campaign: "Partners",
        default_campaign_state: "accepted",
        default_referral_link: "https://acme.example/?deal=ada",
        all_referral_links: JSON.stringify([
          { campaign: "Partners", url: extra },
        ]),
      },
    ]),
  });
  await expect
    .poll(
      async () =>
        UploadStatus.parse(
          await (
            await t.app.request(
              `${ctx.base}/uploads/${promoters.id}`,
              asUser(ctx.cookie, "GET"),
            )
          ).json(),
        ).status,
      { timeout: 20_000, interval: 100 },
    )
    .toBe("ready");
  const item = await startImport(t, ctx, { promoters: promoters.id });
  await expect
    .poll(async () => (await readImport(t, ctx, item.id)).status, {
      timeout: 20_000,
      interval: 100,
    })
    .toBe("ready");
  const preview = await readImport(t, ctx, item.id);
  expect(preview.summary.trackingParameters).toEqual(["deal"]);
  await approve(t, ctx, preview);
  await expect
    .poll(async () => (await readImport(t, ctx, item.id)).status, {
      timeout: 20_000,
      interval: 100,
    })
    .toBe("completed");
  const history = await (
    await t.app.request(ctx.base, asUser(ctx.cookie, "GET"))
  ).json();
  expect(history).toMatchObject({
    links: expect.arrayContaining([
      {
        original: extra,
        destination: "https://acme.example/pricing?deal=ada&via=ada",
      },
    ]),
  });
  const invalid = await uploadFile(t, ctx, {
    kind: "promoters",
    content:
      "id,email,name,status,codes\np2,invalid@example.test,Invalid,approved,",
  });
  const blocked = await startImport(t, ctx, { promoters: invalid.id });
  await expect
    .poll(async () => (await readImport(t, ctx, blocked.id)).status, {
      timeout: 20_000,
      interval: 100,
    })
    .toBe("blocked");
  expect((await readImport(t, ctx, blocked.id)).error).toContain("codes");
  expect(
    (
      await t.app.request(
        `${ctx.base}/imports/${blocked.id}/retry`,
        asUser(ctx.cookie, "POST"),
      )
    ).status,
  ).toBe(409);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(1);
}, 60_000);
