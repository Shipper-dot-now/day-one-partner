import {
  affiliates,
  type Database,
  promotionCodeAssignments,
  stripeConnections,
} from "@dop/db";
import { type Stripe, stripeErrorKind } from "@dop/stripe";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { AppDeps } from "../context.ts";

export type AssignmentScope = {
  workspaceId: string;
  affiliateId: string;
  livemode: boolean;
};

export function listAssignments(db: Database, scope: AssignmentScope) {
  return db
    .select()
    .from(promotionCodeAssignments)
    .where(
      and(
        eq(promotionCodeAssignments.workspaceId, scope.workspaceId),
        eq(promotionCodeAssignments.affiliateId, scope.affiliateId),
        eq(promotionCodeAssignments.livemode, scope.livemode),
      ),
    );
}

/** A code stays with its first owner even after it is disabled. */
export async function assignPromotionCode(
  deps: AppDeps,
  scope: AssignmentScope,
  promotionCodeId: string,
) {
  const connection = await deps.stripe.connections.findForWorkspace(
    scope.workspaceId,
    scope.livemode,
  );
  if (connection?.status !== "active")
    return { error: "stripe_not_connected" } as const;
  const stripe = deps.stripe.clientFor(
    await deps.stripe.connections.credential(connection.id),
  );
  let code: Stripe.PromotionCode;
  try {
    code = await stripe.promotionCodes.retrieve(promotionCodeId);
  } catch (error) {
    if (["resource_missing", "permission"].includes(stripeErrorKind(error)))
      return { error: "promotion_code_unavailable" } as const;
    throw error;
  }
  if (!code.active || code.livemode !== scope.livemode)
    return { error: "promotion_code_inactive" } as const;
  return deps.db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`money:${scope.workspaceId}`}, 0))`,
    );
    const [affiliate] = await tx
      .select()
      .from(affiliates)
      .where(
        and(
          eq(affiliates.id, scope.affiliateId),
          eq(affiliates.workspaceId, scope.workspaceId),
        ),
      )
      .for("update");
    if (affiliate?.status !== "approved")
      return { error: "affiliate_not_approved" } as const;
    const [current] = await tx
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.id, connection.id))
      .for("update");
    if (
      current?.status !== "active" ||
      current.stripeAccountId !== connection.stripeAccountId
    )
      return { error: "stripe_connection_changed" } as const;
    const [assignment] = await tx
      .insert(promotionCodeAssignments)
      .values({
        ...scope,
        programId: affiliate.programId,
        stripeAccountId: connection.stripeAccountId,
        stripePromotionCodeId: code.id,
        code: code.code,
        assignedAt: new Date(Math.ceil(Date.now() / 1000) * 1000),
      })
      .onConflictDoNothing()
      .returning();
    return assignment
      ? { assignment }
      : ({ error: "promotion_code_already_assigned" } as const);
  });
}

export function disableAssignment(
  db: Database,
  scope: AssignmentScope,
  assignmentId: string,
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`money:${scope.workspaceId}`}, 0))`,
    );
    const [assignment] = await tx
      .update(promotionCodeAssignments)
      .set({ disabledAt: new Date(Math.ceil(Date.now() / 1000) * 1000) })
      .where(
        and(
          eq(promotionCodeAssignments.id, assignmentId),
          eq(promotionCodeAssignments.workspaceId, scope.workspaceId),
          eq(promotionCodeAssignments.affiliateId, scope.affiliateId),
          eq(promotionCodeAssignments.livemode, scope.livemode),
          isNull(promotionCodeAssignments.disabledAt),
        ),
      )
      .returning();
    return assignment ?? null;
  });
}
