import { createHash } from "node:crypto";
import { type Executor, migrationRecords } from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { MigrationInput } from "./json.ts";

export class MigrationConflict extends Error {}
export class MigrationApprovalRequired extends MigrationConflict {}
export function fingerprint(value: object): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export type ImportContext = {
  tx: Executor;
  workspaceId: string;
  input: MigrationInput;
};
export async function existingRecord(
  ctx: ImportContext,
  row: { kind: "promoter" | "customer" | "balance"; id: string; value: object },
) {
  const [record] = await ctx.tx
    .select()
    .from(migrationRecords)
    .where(
      and(
        eq(migrationRecords.workspaceId, ctx.workspaceId),
        eq(migrationRecords.source, ctx.input.source),
        eq(migrationRecords.sourceAccount, ctx.input.sourceAccount),
        eq(migrationRecords.kind, row.kind),
        eq(migrationRecords.externalId, row.id),
      ),
    );
  if (
    record &&
    record.fingerprint !==
      fingerprint({
        programId: ctx.input.programId,
        livemode: ctx.input.livemode,
        cutoverAt: ctx.input.cutoverAt,
        row: row.value,
      })
  )
    throw new MigrationConflict(
      `${row.kind} ${row.id} changed since its previous import.`,
    );
  return record?.targetId;
}
export async function recordImport(
  ctx: ImportContext,
  row: {
    kind: "promoter" | "customer" | "balance";
    id: string;
    value: object;
    targetId: string;
    links?: string[];
  },
) {
  await ctx.tx.insert(migrationRecords).values({
    workspaceId: ctx.workspaceId,
    source: ctx.input.source,
    sourceAccount: ctx.input.sourceAccount,
    kind: row.kind,
    livemode: ctx.input.livemode,
    externalId: row.id,
    targetId: row.targetId,
    legacyLinks: row.links ?? [],
    fingerprint: fingerprint({
      programId: ctx.input.programId,
      livemode: ctx.input.livemode,
      cutoverAt: ctx.input.cutoverAt,
      row: row.value,
    }),
  });
}
export async function promoterTarget(
  ctx: ImportContext,
  id: string,
): Promise<string> {
  const [record] = await ctx.tx
    .select()
    .from(migrationRecords)
    .where(
      and(
        eq(migrationRecords.workspaceId, ctx.workspaceId),
        eq(migrationRecords.source, ctx.input.source),
        eq(migrationRecords.sourceAccount, ctx.input.sourceAccount),
        eq(migrationRecords.kind, "promoter"),
        eq(migrationRecords.externalId, id),
      ),
    );
  if (!record)
    throw new MigrationConflict(`Promoter ${id} must be imported first.`);
  return record.targetId;
}
