import { type MigrationSource, migrationUploads } from "@dop/db";
import {
  ImportStatus,
  inspectUpload,
  processImport,
  UploadStatus,
} from "@dop/migrations/background";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { ProgramJson } from "../programs/json.ts";
import { createWorkspace, signUp, type TestApp } from "./harness.ts";
import { asUser, newProgram, parsed } from "./programs.ts";

export async function backgroundContext(
  t: TestApp,
  source: MigrationSource = "rewardful",
) {
  const cookie = await signUp(t.app, "owner@background.test");
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    "background-imports",
  );
  const program = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram()),
    ),
    ProgramJson,
  );
  return {
    cookie,
    workspaceId,
    base: `/v1/workspaces/${workspaceId}/migrations`,
    configuration: {
      source,
      sourceAccount: "primary",
      programId: program.id,
      livemode: false,
      cutoverAt: "2026-01-01T00:00:00.000Z",
      mapping: {},
    },
  };
}
export type BackgroundContext = Awaited<ReturnType<typeof backgroundContext>>;
export async function uploadFile(
  t: TestApp,
  ctx: BackgroundContext,
  input: {
    kind: "promoters" | "customers" | "balances";
    content: string;
    format?: "csv" | "json";
    inspect?: boolean;
  },
) {
  const bytes = Buffer.from(input.content);
  const id = crypto.randomUUID();
  const format = input.format ?? "csv";
  await parsed(
    t.app.request(
      `${ctx.base}/uploads`,
      asUser(ctx.cookie, "POST", {
        id,
        source: ctx.configuration.source,
        kind: input.kind,
        filename: `${input.kind}.${format}`,
        format,
        size: bytes.length,
      }),
    ),
    UploadStatus,
  );
  let part = 0;
  for (let offset = 0; offset < bytes.length; offset += 65_536) {
    const response = await t.app.request(
      `${ctx.base}/uploads/${id}/parts`,
      asUser(ctx.cookie, "POST", {
        part,
        data: bytes.subarray(offset, offset + 65_536).toString("base64"),
      }),
    );
    expect(response.status).toBe(200);
    part++;
  }
  await parsed(
    t.app.request(
      `${ctx.base}/uploads/${id}/complete`,
      asUser(ctx.cookie, "POST"),
    ),
    UploadStatus,
  );
  const [upload] = await t.deps.db
    .select()
    .from(migrationUploads)
    .where(eq(migrationUploads.id, id));
  if (input.inspect !== false)
    await inspectUpload(t.deps.db, id, {
      jobId: upload?.queueJobId ?? "",
      signal: new AbortController().signal,
    });
  return parsed(
    t.app.request(`${ctx.base}/uploads/${id}`, asUser(ctx.cookie, "GET")),
    UploadStatus,
  );
}
export async function startImport(
  t: TestApp,
  ctx: BackgroundContext,
  uploads: { promoters?: string; customers?: string; balances?: string },
) {
  const response = await t.app.request(
    `${ctx.base}/imports`,
    asUser(ctx.cookie, "POST", {
      id: crypto.randomUUID(),
      configuration: ctx.configuration,
      uploads,
    }),
  );
  expect(response.status).toBe(202);
  return ImportStatus.parse(await response.json());
}
export function readImport(t: TestApp, ctx: BackgroundContext, id: string) {
  return parsed(
    t.app.request(`${ctx.base}/imports/${id}`, asUser(ctx.cookie, "GET")),
    ImportStatus,
  );
}
export async function runPhase(t: TestApp, ctx: BackgroundContext, id: string) {
  let item = await readImport(t, ctx, id);
  while (!["ready", "completed", "failed"].includes(item.status)) {
    await processImport(
      t.deps,
      {
        importId: id,
        phase: item.phase,
        cursor:
          item.phase === "preview"
            ? item.processedRecords
            : item.committedRecords,
      },
      new AbortController().signal,
    );
    item = await readImport(t, ctx, id);
  }
  return item;
}
export async function approve(
  t: TestApp,
  ctx: BackgroundContext,
  item: { id: string; fingerprint: string },
) {
  const response = await t.app.request(
    `${ctx.base}/imports/${item.id}/approve`,
    asUser(ctx.cookie, "POST", { fingerprint: item.fingerprint }),
  );
  expect(response.status).toBe(202);
  return ImportStatus.parse(await response.json());
}
export function promoterCsv(count: number) {
  return `id,email,name,status,codes\n${Array.from({ length: count }, (_, index) => `p${index},partner-${index}@example.test,Partner ${index},approved,partner-${index}`).join("\n")}`;
}
