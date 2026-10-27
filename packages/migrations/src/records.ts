import { createHash } from "node:crypto";
import { type Executor, migrationRecords } from "@dop/db";
import { and, eq } from "drizzle-orm";
import type {
  ImportBalance,
  ImportCustomer,
  ImportPromoter,
  MigrationInput,
} from "./json.ts";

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
type SourceRecord = { id: string } & (
  | { kind: "promoter"; value: ImportPromoter }
  | { kind: "customer"; value: ImportCustomer }
  | { kind: "balance"; value: ImportBalance }
);
function recordValue(row: SourceRecord) {
  if (row.kind !== "promoter") return row.value;
  const { sourceCampaign: _campaign, ...value } = row.value;
  return value;
}
export async function existingRecord(ctx: ImportContext, row: SourceRecord) {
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
    row.kind === "promoter" &&
    record.sourceCampaign &&
    row.value.sourceCampaign &&
    record.sourceCampaign !== row.value.sourceCampaign
  )
    throw new MigrationConflict(
      `Promoter ${row.id} has changed source campaign membership. Review the campaign mapping first.`,
    );
  if (
    record &&
    record.fingerprint !==
      fingerprint({
        programId: ctx.input.programId,
        livemode: ctx.input.livemode,
        cutoverAt: ctx.input.cutoverAt,
        row: recordValue(row),
      })
  )
    throw new MigrationConflict(
      `${row.kind} ${row.id} changed since its previous import.`,
    );
  return record?.targetId;
}
export async function recordImport(
  ctx: ImportContext,
  row: SourceRecord & {
    targetId: string;
    links?: string[];
    sourceCampaign?: string | undefined;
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
    sourceCampaign: row.sourceCampaign,
    fingerprint: fingerprint({
      programId: ctx.input.programId,
      livemode: ctx.input.livemode,
      cutoverAt: ctx.input.cutoverAt,
      row: recordValue(row),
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
