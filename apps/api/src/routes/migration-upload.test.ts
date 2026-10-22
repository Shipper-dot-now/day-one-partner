import { migrationUploadChunks, migrationUploads } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { UploadStatus } from "@dop/migrations/background";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  backgroundContext,
  uploadFile,
} from "../test/background-migrations.ts";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

it("resumes sequential parts safely after lost responses and rejects changed or incomplete contents", async () => {
  const ctx = await backgroundContext(t);
  const id = crypto.randomUUID();
  const input = {
    id,
    source: "rewardful",
    kind: "promoters",
    filename: "promoters.csv",
    format: "csv",
    size: 10,
  };
  const create = () =>
    t.app.request(`${ctx.base}/uploads`, asUser(ctx.cookie, "POST", input));
  expect((await create()).status).toBe(200);
  expect((await create()).status).toBe(200);
  const parts = `${ctx.base}/uploads/${id}/parts`;
  const append = (part: number, text: string) =>
    t.app.request(
      parts,
      asUser(ctx.cookie, "POST", {
        part,
        data: Buffer.from(text).toString("base64"),
      }),
    );
  expect((await append(1, "wrong")).status).toBe(409);
  expect((await append(0, "first")).status).toBe(200);
  expect(await parsed(append(0, "first"), UploadStatus)).toMatchObject({
    bytes: 5,
    nextPart: 1,
  });
  expect((await append(0, "other")).status).toBe(409);
  expect(
    (
      await t.app.request(
        `${ctx.base}/uploads/${id}/complete`,
        asUser(ctx.cookie, "POST"),
      )
    ).status,
  ).toBe(409);
  expect((await append(1, "longer")).status).toBe(409);
  expect((await append(1, "final")).status).toBe(200);
  const done = () =>
    parsed(
      t.app.request(
        `${ctx.base}/uploads/${id}/complete`,
        asUser(ctx.cookie, "POST"),
      ),
      UploadStatus,
    );
  expect(await done()).toMatchObject({ status: "queued", bytes: 10 });
  expect(await done()).toMatchObject({ status: "queued", bytes: 10 });
  expect(await t.deps.db.select().from(migrationUploadChunks)).toHaveLength(2);
});

it("guards file metadata, parts and imports by workspace and administrator role", async () => {
  const ctx = await backgroundContext(t);
  const upload = await uploadFile(t, ctx, {
    kind: "promoters",
    content:
      "id,email,name,status,codes\np1,partner@example.test,Partner,approved,partner",
  });
  const outsider = await signUp(t.app, "outsider@upload.test");
  const otherId = await createWorkspace(t.app, outsider, "other-upload");
  const other = `/v1/workspaces/${otherId}/migrations`;
  for (const [path, method, body] of [
    [`${other}/uploads/${upload.id}`, "GET", undefined],
    [`${other}/uploads/${upload.id}/parts`, "POST", { part: 0, data: "YQ==" }],
    [`${other}/uploads/${upload.id}/complete`, "POST", undefined],
    [`${other}/uploads/${upload.id}/retry`, "POST", undefined],
    [
      `${other}/imports`,
      "POST",
      {
        id: crypto.randomUUID(),
        configuration: ctx.configuration,
        uploads: { promoters: upload.id },
      },
    ],
  ] as const)
    expect(
      (await t.app.request(path, asUser(outsider, method, body))).status,
    ).toBeOneOf([404, 409]);
  const member = await addMember(t, {
    workspaceId: ctx.workspaceId,
    email: "member@upload.test",
    role: "member",
  });
  expect(
    (
      await t.app.request(
        `${ctx.base}/uploads/${upload.id}`,
        asUser(member, "GET"),
      )
    ).status,
  ).toBe(403);
  expect(
    (await t.app.request(`${ctx.base}/imports`, asUser(member, "GET"))).status,
  ).toBe(403);
  const [saved] = await t.deps.db
    .select()
    .from(migrationUploads)
    .where(eq(migrationUploads.id, upload.id));
  expect(saved?.status).toBe("ready");
});

it("rejects oversized parts without storing their data", async () => {
  const ctx = await backgroundContext(t);
  const id = crypto.randomUUID();
  expect(
    (
      await t.app.request(
        `${ctx.base}/uploads`,
        asUser(ctx.cookie, "POST", {
          id,
          kind: "promoters",
          source: "rewardful",
          filename: "large.csv",
          format: "csv",
          size: 200_000,
        }),
      )
    ).status,
  ).toBe(200);
  const response = await t.app.request(
    `${ctx.base}/uploads/${id}/parts`,
    asUser(ctx.cookie, "POST", {
      part: 0,
      data: Buffer.alloc(100_000, 65).toString("base64"),
    }),
  );
  expect(response.status).toBe(413);
  expect(await t.deps.db.select().from(migrationUploadChunks)).toEqual([]);
});
