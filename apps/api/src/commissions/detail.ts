import {
  affiliates,
  commissions,
  type Database,
  type Executor,
  ledgerEntries,
  providerEvents,
  user,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, asc, eq } from "drizzle-orm";
import { adjustmentsOf } from "./adjustments.ts";
import { type CommissionDetailJson, storedRule } from "./detail-json.ts";
import { commissionToJson, moneyJson } from "./serialize.ts";

type Input = {
  workspaceId: string;
  commissionId: string;
  livemode: boolean;
  now: Date;
};

function entriesFor(db: Executor, input: Input) {
  return db
    .select({
      entry: ledgerEntries,
      stripeEventId: providerEvents.providerEventId,
    })
    .from(ledgerEntries)
    .leftJoin(
      providerEvents,
      and(
        eq(providerEvents.id, ledgerEntries.providerEventId),
        eq(providerEvents.workspaceId, input.workspaceId),
        eq(providerEvents.livemode, input.livemode),
      ),
    )
    .where(
      and(
        eq(ledgerEntries.workspaceId, input.workspaceId),
        eq(ledgerEntries.livemode, input.livemode),
        eq(ledgerEntries.commissionId, input.commissionId),
      ),
    )
    .orderBy(asc(ledgerEntries.createdAt), asc(ledgerEntries.id));
}

/**
 * One consistent read of the earned snapshot, review, every ledger change
 * and the company's hand adjustments (with who made them and why).
 */
export function commissionDetail(
  db: Database,
  input: Input,
): Promise<z.infer<typeof CommissionDetailJson> | null> {
  return db.transaction(
    async (tx) => {
      const [row] = await tx
        .select({ commission: commissions, name: user.name, email: user.email })
        .from(commissions)
        .innerJoin(affiliates, eq(affiliates.id, commissions.affiliateId))
        .innerJoin(user, eq(user.id, affiliates.userId))
        .where(
          and(
            eq(commissions.id, input.commissionId),
            eq(commissions.workspaceId, input.workspaceId),
            eq(commissions.livemode, input.livemode),
          ),
        );
      if (!row) return null;
      const c = row.commission;
      const entries = await entriesFor(tx, input);
      const adjustments = await adjustmentsOf(tx, input);
      const [reviewer] = c.reviewedByUserId
        ? await tx
            .select({ id: user.id, name: user.name })
            .from(user)
            .where(eq(user.id, c.reviewedByUserId))
        : [];
      return {
        commission: commissionToJson({
          commission: c,
          affiliate: { id: c.affiliateId, name: row.name, email: row.email },
          net: entries.reduce((total, { entry }) => total + entry.amount, 0n),
          now: input.now,
        }),
        base: moneyJson(c.baseAmount, c.saleCurrency),
        rule: storedRule(c.rule),
        review: c.reviewedAt
          ? {
              decision: c.review === "rejected" ? "rejected" : "approved",
              at: c.reviewedAt.toISOString(),
              by: reviewer ?? null,
            }
          : null,
        entries: entries.map(({ entry, stripeEventId }) => ({
          id: entry.id,
          kind: entry.kind,
          amount: moneyJson(entry.amount, entry.currency),
          stripeAmount:
            entry.stripeAmount === null
              ? null
              : moneyJson(entry.stripeAmount, c.saleCurrency),
          stripeObjectId: entry.stripeObjectId,
          stripeEventId,
          createdAt: entry.createdAt.toISOString(),
        })),
        adjustments,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
