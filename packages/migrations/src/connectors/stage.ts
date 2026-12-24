import { TRACKING_PARAMETERS } from "@dop/core";
import {
  type Executor,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  type SourceLink,
  type SourceRecord,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { hasSwitched } from "./program-link.ts";
import { canonicalFingerprint, stableRecord } from "./stable-terms.ts";
import { toltWebsite, withToltCurrency } from "./tolt-programs.ts";

type Row = typeof migrationConnectorRecords.$inferInsert & {
  sourceFingerprint: string;
};
type Prior = Pick<
  MigrationConnectorRecord,
  | "data"
  | "seen"
  | "sourceFingerprint"
  | "confirmedAttribution"
  | "destinationId"
>;

const keyOf = (kind: string, externalId: string, programKey: string) =>
  JSON.stringify([kind, externalId, programKey]);

/**
 * Saves one page of source records: one query for what's already stored
 * and one write for the page, instead of two round trips per record. Each
 * record is treated exactly as if saved on its own, in order, so a later
 * one in the page sees an earlier one as already stored.
 */
export async function stageSourceRecords(
  tx: Executor,
  item: MigrationConnector,
  inputs: SourceRecord[],
) {
  if (!inputs.length) return;
  const bound: SourceRecord[] = [];
  for (const input of inputs)
    bound.push(
      await bindSourceProgram(
        tx,
        item,
        await withToltCurrency(tx, item, input),
      ),
    );
  const state = await storedRecords(tx, item, bound);
  const rows = new Map<string, Row>();
  for (const data of bound) {
    const programKey = data.kind === "program" ? data.id : data.programId;
    const key = keyOf(data.kind, data.id, programKey);
    const row = stagedRow(item, data, programKey, state.get(key));
    if (!row) continue;
    rows.set(key, row);
    state.set(key, {
      data: row.data,
      seen: true,
      sourceFingerprint: row.sourceFingerprint,
      confirmedAttribution: row.confirmedAttribution ?? null,
      destinationId: row.destinationId ?? null,
    });
  }
  if (!rows.size) return;
  await tx
    .insert(migrationConnectorRecords)
    .values([...rows.values()])
    .onConflictDoUpdate({
      target: [
        migrationConnectorRecords.connectorId,
        migrationConnectorRecords.kind,
        migrationConnectorRecords.externalId,
        migrationConnectorRecords.programKey,
      ],
      // A stored record takes the page's values for these.
      set: {
        data: sql`excluded.data`,
        sourceFingerprint: sql`excluded.source_fingerprint`,
        issues: sql`excluded.issues`,
        seen: true,
        confirmedAttribution: sql`excluded.confirmed_attribution`,
        destinationId: sql`excluded.destination_id`,
      },
    });
}

/** What's already stored for these records, by kind, id and program. */
async function storedRecords(
  tx: Executor,
  item: MigrationConnector,
  records: SourceRecord[],
) {
  const keys = records.map((data) => [
    data.kind,
    data.id,
    data.kind === "program" ? data.id : data.programId,
  ]);
  const found = await tx
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        sql`(${migrationConnectorRecords.kind}, ${migrationConnectorRecords.externalId}, ${migrationConnectorRecords.programKey}) in (${sql.join(
          keys.map(
            ([kind, id, programKey]) => sql`(${kind}, ${id}, ${programKey})`,
          ),
          sql`, `,
        )})`,
      ),
    );
  return new Map<string, Prior>(
    found.map((row) => [keyOf(row.kind, row.externalId, row.programKey), row]),
  );
}

/** The row to store for a record, given what's stored; null to keep that. */
function stagedRow(
  item: MigrationConnector,
  input: SourceRecord,
  programKey: string,
  prior: Prior | undefined,
): Row | null {
  let data = input;
  // Membership APIs repeat program placeholders. Keep the first occurrence
  // in each scan so later, less detailed references cannot reset approval.
  if (
    data.kind === "program" &&
    prior?.seen &&
    ["firstpromoter", "dub"].includes(item.source)
  )
    return null;
  const sourceFingerprint = canonicalFingerprint(stableRecord(data));
  const changed =
    Boolean(prior) && prior?.sourceFingerprint !== sourceFingerprint;
  if (
    data.kind === "program" &&
    prior?.data.kind === "program" &&
    prior.data.termsFingerprint &&
    !changed
  )
    data = { ...data, termsFingerprint: prior.data.termsFingerprint };
  if (
    data.kind === "program" &&
    data.rule &&
    prior?.confirmedAttribution &&
    !changed
  )
    data = {
      ...data,
      rule: { ...data.rule, attribution: prior.confirmedAttribution },
      issues: data.issues.filter(
        (issue) => !issue.startsWith("Rewardful does not expose"),
      ),
    };
  // Before the switch, a source program that reads differently needs its
  // destination confirmed again. After it, the program it was imported
  // into stays.
  const unmapped = changed && data.kind === "program" && !hasSwitched(item);
  const preserveMapping =
    prior?.destinationId && !unmapped && data.kind === "program";
  return {
    workspaceId: item.workspaceId,
    connectorId: item.id,
    kind: data.kind,
    externalId: data.id,
    programKey,
    data,
    sourceFingerprint,
    seen: true,
    issues: preserveMapping ? [] : data.issues,
    confirmedAttribution: changed
      ? null
      : (prior?.confirmedAttribution ?? null),
    destinationId: unmapped ? null : (prior?.destinationId ?? null),
  };
}

async function bindSourceProgram(
  tx: Executor,
  item: MigrationConnector,
  data: SourceRecord,
): Promise<SourceRecord> {
  if (
    data.kind !== "link" &&
    data.kind !== "customer" &&
    data.kind !== "commission"
  )
    return data;
  const promoterId =
    data.kind === "customer" ? data.profile.promoterId : data.promoterId;
  if (!promoterId || (item.source !== "tolt" && data.programId)) return data;
  const matches = await tx
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "promoter"),
        eq(migrationConnectorRecords.externalId, promoterId),
      ),
    )
    .limit(2);
  const match = matches.length === 1 ? matches[0] : null;
  if (!match)
    return {
      ...data,
      issues: [
        ...data.issues,
        "No unique source program membership was found for this referrer.",
      ],
    };
  if (data.kind === "customer")
    return {
      ...data,
      programId: match.programKey,
      profile: { ...data.profile, campaign: match.programKey },
    };
  if (data.kind !== "link" || data.url)
    return { ...data, programId: match.programKey };
  const [program] = await tx
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "program"),
        eq(migrationConnectorRecords.externalId, match.programKey),
      ),
    );
  const site =
    program?.data.kind === "program"
      ? await toltWebsite(tx, item, program.data)
      : null;
  if (!site || !data.code)
    return {
      ...data,
      programId: match.programKey,
      issues: [
        ...data.issues,
        "The source did not provide a complete link destination.",
      ],
    };
  return completeLink(data, match.programKey, site, data.code);
}

function completeLink(
  data: SourceLink,
  programKey: string,
  site: string,
  code: string,
): SourceLink {
  const parsed = URL.parse(site);
  if (!parsed || !["https:", "http:"].includes(parsed.protocol))
    return {
      ...data,
      programId: programKey,
      issues: [
        ...data.issues,
        "The source link needs a valid website destination.",
      ],
    };
  // Only synthesized links reach here. The program website can still
  // carry another partner's via or a conflicting campaign parameter.
  for (const key of TRACKING_PARAMETERS) parsed.searchParams.delete(key);
  parsed.searchParams.set(data.parameter ?? "ref", code);
  return { ...data, programId: programKey, url: parsed.toString() };
}
