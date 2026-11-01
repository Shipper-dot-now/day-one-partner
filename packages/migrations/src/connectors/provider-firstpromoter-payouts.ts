import type { MigrationRawRow } from "@dop/db";
import { z } from "zod";
import { MigrationConflict } from "../records.ts";
import { safeSourceRows, sourceId, sourceRecords } from "./provider-shared.ts";
import type { SourcePayout, SourceRecord, SourceRequest } from "./types.ts";

const payout = z.object({
  id: sourceId,
  status: z.string(),
  promoter: z.object({ id: sourceId }),
  campaign: z.object({ id: sourceId }).nullish(),
});

const statuses: Record<string, SourcePayout["status"]> = {
  completed: "paid",
  processing: "processing",
  // Scheduled for the next payout date; nothing has been sent, and its
  // commissions are still unpaid. Payouts here stay held until the company
  // confirms FirstPromoter's are off, so they can't be paid twice.
  pending: "unpaid",
  failed: "unpaid",
  cancelled: "unpaid",
};

/** At most this many commissions in one payout, as a guard against loops. */
const MAX_PAGES = 100;
const PER_PAGE = 100;

/** The commissions FirstPromoter put in a payout. */
async function payoutCommissionIds(
  request: SourceRequest,
  payoutId: string,
): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { body } = await request("/commissions", {
      "filters[payout_id]": payoutId,
      page: String(page),
      per_page: String(PER_PAGE),
    });
    const rows = safeSourceRows(body);
    ids.push(...rows.map((row) => sourceId.parse(row.id)));
    if (rows.length < PER_PAGE) return ids;
  }
  throw new MigrationConflict(
    "A FirstPromoter payout lists more commissions than can be read. Reconcile it before importing balances.",
  );
}

function payoutRecord(row: MigrationRawRow): SourcePayout {
  const r = payout.parse(row);
  return {
    kind: "payout",
    id: r.id,
    programId: r.campaign?.id ?? "",
    promoterId: r.promoter.id,
    commissionIds: [],
    status: statuses[r.status] ?? "unknown",
    issues: [],
  };
}

/**
 * FirstPromoter's payouts. Completed ones need no linking: their commissions
 * are marked paid themselves. A payout on its way, or in a state we don't
 * know, holds back the commissions in it until someone reconciles them.
 */
export async function firstpromoterPayouts(
  body: unknown,
  request: SourceRequest,
): Promise<SourceRecord[]> {
  const records = safeSourceRows(body).flatMap((row) =>
    sourceRecords("payout", row, (r) => [payoutRecord(r)]),
  );
  for (const record of records) {
    if (record.kind !== "payout" || ["paid", "unpaid"].includes(record.status))
      continue;
    record.commissionIds = await payoutCommissionIds(request, record.id);
  }
  return records;
}
