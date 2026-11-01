import {
  affiliates,
  type Database,
  type Executor,
  lockWorkspaceMoney,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  migrationRecords,
  promotionCodeAssignments,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, asc, eq, gt, like, sql } from "drizzle-orm";
import { z } from "zod";
import { membershipId } from "./context.ts";
import { mapLimited } from "./limited.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";

/** A discount code as the connected Stripe account knows it. */
export type PromotionCodeLookup =
  | { status: "found"; id: string; code: string; livemode: boolean }
  | { status: "missing" }
  | { status: "unreadable" };
export type PromotionCodeFinder = (
  connectionId: string,
  code: string,
) => Promise<PromotionCodeLookup>;

const BATCH = 25;
/** Stripe lookups at once, well under its rate limit. */
const PARALLEL_LOOKUPS = 5;

const note = {
  missing: (code: string) =>
    `Discount code ${code} isn't an active promotion code in the connected Stripe account and mode, so it wasn't assigned.`,
  taken: (code: string) =>
    `Discount code ${code} already belongs to another affiliate, so it wasn't assigned.`,
  unreadable:
    "The Stripe key can't read promotion codes, so this affiliate's discount codes weren't assigned. Add the \"Promotion codes: Read\" permission and assign them on the Affiliates page.",
};

const discountRecord = z.object({ promoter_id: z.string(), code: z.string() });

/** The code a discount record holds, or null for one that can't be read. */
function codeOf(row: MigrationConnectorRecord) {
  if (row.data.kind !== "configuration") return null;
  const parsed = discountRecord.safeParse(row.data.original);
  return parsed.success ? parsed.data : null;
}

/**
 * Gives imported affiliates the discount codes they had at the source, once
 * Stripe confirms each is an active promotion code in the connected account
 * and mode: a sale using one is then credited to them, on any device. The
 * Stripe lookups happen before the transaction; a code that can't be
 * assigned leaves a note on the affiliate instead.
 */
export async function assignConnectorCodes(
  deps: {
    db: Database;
    boss: JobQueue;
    findStripePromotionCode: PromotionCodeFinder;
  },
  item: MigrationConnector,
) {
  const rows = await deps.db
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "configuration"),
        like(migrationConnectorRecords.externalId, "discount:%"),
        item.cursor ? gt(migrationConnectorRecords.id, item.cursor) : undefined,
      ),
    )
    .orderBy(asc(migrationConnectorRecords.id))
    .limit(BATCH);
  const codes = [...new Set(rows.flatMap((row) => codeOf(row)?.code ?? []))];
  const lookups = new Map(
    await mapLimited(codes, PARALLEL_LOOKUPS, async (code) => {
      const found = await deps.findStripePromotionCode(
        item.stripeConnectionId,
        code,
      );
      return [code, found] as const;
    }),
  );
  await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, item.workspaceId);
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    const connection = await checkAuthority(tx, current);
    for (const row of rows)
      await assignCode(tx, current, {
        row,
        lookups,
        stripeAccountId: connection.stripeAccountId,
      });
    await enqueueConnector(
      { tx, boss: deps.boss },
      current,
      rows.length
        ? { cursor: rows.at(-1)?.id ?? null }
        : { phase: "customers", cursor: null },
    );
  });
}

async function assignCode(
  tx: Executor,
  item: MigrationConnector,
  input: {
    row: MigrationConnectorRecord;
    lookups: Map<string, PromotionCodeLookup>;
    stripeAccountId: string;
  },
) {
  const discount = codeOf(input.row);
  const owner = discount && (await importedOwner(tx, item, input.row));
  if (!discount || !owner) return;
  const { code } = discount;
  const found = input.lookups.get(code);
  if (found?.status === "unreadable")
    return addNote(tx, owner.recordId, note.unreadable);
  if (found?.status !== "found" || found.livemode !== item.livemode)
    return addNote(tx, owner.recordId, note.missing(code));
  const [assigned] = await tx
    .insert(promotionCodeAssignments)
    .values({
      workspaceId: item.workspaceId,
      programId: owner.programId,
      affiliateId: owner.affiliateId,
      stripeAccountId: input.stripeAccountId,
      livemode: item.livemode,
      stripePromotionCodeId: found.id,
      code: found.code,
      // Attribution starts at the next whole second, like Stripe's events.
      assignedAt: new Date(Math.ceil(Date.now() / 1000) * 1000),
    })
    .onConflictDoNothing()
    .returning({ id: promotionCodeAssignments.id });
  if (!assigned && !(await ownedBy(tx, item, found.id, owner.affiliateId)))
    await addNote(tx, owner.recordId, note.taken(code));
}

/** A note on the promoter, once, for the owner to see in the summary. */
async function addNote(tx: Executor, recordId: string, text: string) {
  await tx
    .update(migrationConnectorRecords)
    .set({
      issues: sql`array_append(${migrationConnectorRecords.issues}, ${text})`,
    })
    .where(
      and(
        eq(migrationConnectorRecords.id, recordId),
        sql`not (${text} = any(${migrationConnectorRecords.issues}))`,
      ),
    );
}

/**
 * The affiliate the code's promoter became, in the code's program when it
 * says, along with the promoter's record for notes. Null if not imported.
 */
async function importedOwner(
  tx: Executor,
  item: MigrationConnector,
  row: MigrationConnectorRecord,
) {
  const discount = codeOf(row);
  if (!discount) return null;
  const promoters = await tx
    .select({
      id: migrationConnectorRecords.id,
      programKey: migrationConnectorRecords.programKey,
    })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "promoter"),
        eq(migrationConnectorRecords.externalId, discount.promoter_id),
        row.programKey
          ? eq(migrationConnectorRecords.programKey, row.programKey)
          : undefined,
      ),
    );
  for (const promoter of promoters) {
    const [affiliate] = await tx
      .select({ id: affiliates.id, programId: affiliates.programId })
      .from(migrationRecords)
      .innerJoin(
        affiliates,
        eq(sql`${affiliates.id}::text`, migrationRecords.targetId),
      )
      .where(
        and(
          eq(migrationRecords.workspaceId, item.workspaceId),
          eq(migrationRecords.source, item.source),
          eq(migrationRecords.sourceAccount, item.sourceAccount ?? ""),
          eq(migrationRecords.kind, "promoter"),
          eq(
            migrationRecords.externalId,
            membershipId(promoter.programKey, discount.promoter_id),
          ),
        ),
      );
    if (affiliate)
      return {
        affiliateId: affiliate.id,
        programId: affiliate.programId,
        recordId: promoter.id,
      };
  }
  return null;
}

/** Whether a code is already this affiliate's (a re-run, not a clash). */
async function ownedBy(
  tx: Executor,
  item: MigrationConnector,
  promotionCodeId: string,
  affiliateId: string,
) {
  const [owner] = await tx
    .select({ affiliateId: promotionCodeAssignments.affiliateId })
    .from(promotionCodeAssignments)
    .where(
      and(
        eq(promotionCodeAssignments.workspaceId, item.workspaceId),
        eq(promotionCodeAssignments.livemode, item.livemode),
        eq(promotionCodeAssignments.stripePromotionCodeId, promotionCodeId),
      ),
    );
  return owner?.affiliateId === affiliateId;
}
