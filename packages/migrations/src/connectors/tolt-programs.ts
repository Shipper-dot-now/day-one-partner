import type {
  Executor,
  MigrationConnector,
  MigrationRawRow,
  SourceProgram,
} from "@dop/db";
import { migrationConnectorRecords } from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { toltRule } from "./tolt-rules.ts";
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
  const [rootRow] = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        scope,
        sql`${migrationConnectorRecords.externalId} like 'programs:%'`,
      ),
    )
    .limit(1);
  const program =
    rootRow?.data.kind === "configuration" ? rootRow.data.original : null;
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
  const websiteUrl =
    data.websiteUrl ??
    (typeof program.website_url === "string" ? program.website_url : null);
  const rule = toltRule(program, flows);
  return rule
    ? { ...data, websiteUrl, rule, issues: [] }
    : { ...data, websiteUrl };
}
