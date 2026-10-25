import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
  type SourceLink,
  type SourceRecord,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import { fingerprint } from "../records.ts";
import { stableRecord } from "./stable-terms.ts";
export async function stageSourceRecord(
  tx: Executor,
  item: MigrationConnector,
  input: SourceRecord,
) {
  let data = await bindSourceProgram(tx, item, input);
  const programKey = data.kind === "program" ? data.id : data.programId;
  const [prior] = await tx
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, data.kind),
        eq(migrationConnectorRecords.externalId, data.id),
        eq(migrationConnectorRecords.programKey, programKey),
      ),
    );
  // Membership APIs repeat program placeholders. Keep the first occurrence
  // in each scan so later, less detailed references cannot reset approval.
  if (
    data.kind === "program" &&
    prior?.seen &&
    ["firstpromoter", "dub"].includes(item.source)
  )
    return;
  const sourceFingerprint = fingerprint(stableRecord(data));
  const changed = prior && prior.sourceFingerprint !== sourceFingerprint;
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
  const preserveMapping =
    prior?.destinationId && !changed && data.kind === "program";
  await tx
    .insert(migrationConnectorRecords)
    .values({
      workspaceId: item.workspaceId,
      connectorId: item.id,
      kind: data.kind,
      externalId: data.id,
      programKey,
      data,
      sourceFingerprint,
      issues: data.issues,
    })
    .onConflictDoUpdate({
      target: [
        migrationConnectorRecords.connectorId,
        migrationConnectorRecords.kind,
        migrationConnectorRecords.externalId,
        migrationConnectorRecords.programKey,
      ],
      set: {
        sourceFingerprint,
        confirmedAttribution: changed
          ? null
          : (prior?.confirmedAttribution ?? null),
        data,
        seen: true,
        issues: preserveMapping ? [] : data.issues,
        destinationId:
          changed && data.kind === "program"
            ? null
            : (prior?.destinationId ?? null),
      },
    });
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
    program?.data.kind === "program" ? program.data.websiteUrl : null;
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
  const url = parsed;
  url.searchParams.set(data.parameter ?? "ref", code);
  return { ...data, programId: programKey, url: url.toString() };
}
