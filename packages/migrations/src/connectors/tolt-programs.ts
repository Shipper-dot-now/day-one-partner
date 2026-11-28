import type {
  Executor,
  MigrationConnector,
  MigrationRawRow,
  SourceProgram,
  SourceRecord,
} from "@dop/db";
import { migrationConnectorRecords } from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { toltRule } from "./tolt-rules.ts";

/** A Tolt program as Tolt returned it, from the records already read. */
async function toltProgram(
  tx: Executor,
  item: MigrationConnector,
  programId: string,
): Promise<MigrationRawRow | null> {
  const [row] = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "configuration"),
        eq(migrationConnectorRecords.externalId, `programs:${programId}`),
      ),
    )
    .limit(1);
  return row?.data.kind === "configuration" ? row.data.original : null;
}

const websiteOf = (program: MigrationRawRow | null) =>
  typeof program?.website_url === "string" ? program.website_url : null;

/** Where a group's links go: its own website, else its Tolt program's. */
export async function toltWebsite(
  tx: Executor,
  item: MigrationConnector,
  group: SourceProgram,
): Promise<string | null> {
  if (group.websiteUrl || item.source !== "tolt") return group.websiteUrl;
  const root = group.original?.program_id;
  return typeof root === "string"
    ? websiteOf(await toltProgram(tx, item, root))
    : null;
}

/**
 * Tolt sends a commission without its currency: it is in its program's,
 * which Tolt does give.
 */
export async function withToltCurrency(
  tx: Executor,
  item: MigrationConnector,
  data: SourceRecord,
): Promise<SourceRecord> {
  if (
    item.source !== "tolt" ||
    data.kind !== "commission" ||
    data.currency ||
    !data.programId
  )
    return data;
  const code = (await toltProgram(tx, item, data.programId))?.currency_code;
  return typeof code === "string" && /^[A-Za-z]{3}$/.test(code)
    ? { ...data, currency: code.toUpperCase() }
    : data;
}

export async function deriveToltProgram(
  tx: Executor,
  item: MigrationConnector,
  data: SourceProgram,
): Promise<SourceProgram> {
  if (item.source !== "tolt" || !data.original) return data;
  const root = data.original.program_id;
  if (typeof root !== "string") return data;
  const scope = and(
    eq(migrationConnectorRecords.connectorId, item.id),
    eq(migrationConnectorRecords.kind, "configuration"),
    sql`${migrationConnectorRecords.data}->>'programId' = ${root}`,
  );
  const program = await toltProgram(tx, item, root);
  // Two applicable flows already prove this is not a single supported rule.
  const rows = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        scope,
        sql`${migrationConnectorRecords.externalId} like 'flows:%'`,
        sql`${migrationConnectorRecords.data}->'original'->>'active' = 'true'`,
        sql`(${migrationConnectorRecords.data}->'original'->>'group_id' is null or ${migrationConnectorRecords.data}->'original'->>'group_id' = ${data.id})`,
      ),
    )
    .limit(2);
  const flows: MigrationRawRow[] = rows.flatMap(({ data: row }) =>
    row.kind === "configuration" ? [row.original] : [],
  );
  if (!program) return data;
  // A group without its own website sends links to the program's.
  const websiteUrl = data.websiteUrl ?? websiteOf(program);
  const rule = toltRule(program, flows);
  return rule
    ? { ...data, websiteUrl, rule, issues: [] }
    : { ...data, websiteUrl };
}
