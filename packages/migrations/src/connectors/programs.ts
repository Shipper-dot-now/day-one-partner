import {
  type CommissionColumns,
  type Executor,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  migrationRecords,
  programs,
  type SourceRule,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { MigrationConflict } from "../records.ts";
import { destinationFingerprint } from "./destination.ts";
import { insertImportedProgram } from "./program-slug.ts";
import { requireSupportedProgram } from "./program-support.ts";
import { canonicalFingerprint, stableRecord } from "./stable-terms.ts";

const ruleSchema = z.object({
  commissionType: z.enum(["percentage", "flat"]),
  basisPoints: z.number().int().min(1).max(10000).nullable(),
  amount: z
    .string()
    .regex(/^[1-9][0-9]{0,18}$/)
    .nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  duration: z.enum(["once", "months", "lifetime"]),
  months: z.number().int().min(1).max(120).nullable(),
  cookieDays: z.number().int().min(1).max(365),
  holdDays: z.number().int().min(0).max(365),
  attribution: z.enum(["first_click", "last_click"]),
  initialReward: z
    .object({
      basisPoints: z.number().int().min(1).max(10000),
      payments: z.number().int().min(1).max(10000),
    })
    .nullable()
    .optional(),
  customerCouponId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,255}$/)
    .nullable()
    .optional(),
});
/**
 * A source rule's commission columns: a destination program's, or an
 * imported affiliate's custom rate.
 */
export function sourceCommissionColumns(rule: SourceRule): CommissionColumns {
  const r = ruleSchema.parse(rule);
  if (
    (r.commissionType === "percentage") !== (r.basisPoints !== null) ||
    (r.commissionType === "flat") !== Boolean(r.amount && r.currency) ||
    (r.duration === "months") !== (r.months !== null) ||
    (r.initialReward &&
      (r.commissionType !== "percentage" || r.duration === "once"))
  )
    throw new MigrationConflict(
      "The source reward needs a matching destination program.",
    );
  return {
    commissionType: r.commissionType,
    commissionBasisPoints: r.basisPoints,
    commissionAmount: r.amount ? BigInt(r.amount) : null,
    commissionCurrency: r.currency,
    commissionDuration: r.duration,
    commissionMonths: r.months,
    commissionInitialBasisPoints: r.initialReward?.basisPoints ?? null,
    commissionInitialPayments: r.initialReward?.payments ?? null,
  };
}

function columns(rule: SourceRule) {
  const r = ruleSchema.parse(rule);
  return {
    ...sourceCommissionColumns(rule),
    attribution: r.attribution,
    cookieDays: r.cookieDays,
    holdDays: r.holdDays,
    customerCouponId: r.customerCouponId ?? null,
  };
}

export async function importSourceProgram(
  tx: Executor,
  item: MigrationConnector,
  row: MigrationConnectorRecord,
) {
  if (row.data.kind !== "program") return;
  requireSupportedProgram(row.data);
  if (!item.sourceAccount)
    throw new MigrationConflict("Source account identity is unavailable.");
  const key = and(
    eq(migrationRecords.workspaceId, item.workspaceId),
    eq(migrationRecords.source, item.source),
    eq(migrationRecords.sourceAccount, item.sourceAccount),
    eq(migrationRecords.kind, "program"),
    eq(migrationRecords.externalId, row.externalId),
  );
  const [existing] = await tx.select().from(migrationRecords).where(key);
  const hash = canonicalFingerprint({
    program: stableRecord(row.data),
    destinationId: row.destinationId,
  });
  if (existing && existing.fingerprint !== hash)
    throw new MigrationConflict(
      "This source program was already migrated with different terms. Review its existing program before importing again.",
    );
  let destinationId = existing?.targetId ?? row.destinationId;
  if (!destinationId) destinationId = await createDestination(tx, item, row);
  const [destination] = await tx
    .select()
    .from(programs)
    .where(
      and(
        eq(programs.id, destinationId),
        eq(programs.workspaceId, item.workspaceId),
      ),
    );
  if (
    !destination ||
    (row.destinationFingerprint &&
      destinationFingerprint(destination) !== row.destinationFingerprint)
  )
    throw new MigrationConflict(
      "Destination reward terms changed after confirmation. Review the program before continuing.",
    );
  // A quiet switch keeps the programs it imports quiet too.
  if (!item.commissionEmails && destination.commissionEmails)
    await tx
      .update(programs)
      .set({ commissionEmails: false })
      .where(eq(programs.id, destination.id));
  if (!existing)
    await tx.insert(migrationRecords).values({
      workspaceId: item.workspaceId,
      source: item.source,
      sourceAccount: item.sourceAccount,
      livemode: item.livemode,
      kind: "program",
      externalId: row.externalId,
      targetId: destinationId,
      fingerprint: hash,
      createdByUserId: item.approvedByUserId,
    });
  await tx
    .update(migrationConnectorRecords)
    .set({
      destinationId,
      destinationFingerprint: destinationFingerprint(destination),
      processed: true,
      issues: [],
    })
    .where(
      and(
        eq(migrationConnectorRecords.id, row.id),
        eq(migrationConnectorRecords.workspaceId, item.workspaceId),
      ),
    );
}

async function createDestination(
  tx: Executor,
  item: MigrationConnector,
  row: MigrationConnectorRecord,
) {
  if (row.data.kind !== "program")
    throw new MigrationConflict("Source program required.");
  if (!row.data.rule || !row.data.websiteUrl || row.issues.length)
    throw new MigrationConflict(
      "Confirm a matching destination program for these source terms.",
    );
  const site = z.url().parse(row.data.websiteUrl);
  if (!["https:", "http:"].includes(new URL(site).protocol))
    throw new MigrationConflict(
      "Source program website must use HTTP or HTTPS.",
    );
  const program = await insertImportedProgram(tx, {
    workspaceId: item.workspaceId,
    name: row.data.name,
    websiteUrl: site,
    approval: "manual",
    ...columns(row.data.rule),
  });
  return program.id;
}
