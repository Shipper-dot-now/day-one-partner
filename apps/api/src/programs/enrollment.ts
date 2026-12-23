import { randomBytes } from "node:crypto";
import {
  type AffiliateDecision,
  decideAffiliate,
  suggestReferralCode,
} from "@dop/core";
import {
  type Affiliate,
  affiliates,
  type Database,
  type Executor,
  type Program,
  referralCodes,
  sharePayoutDetails,
} from "@dop/db";
import { emitAffiliateEvent } from "@dop/queue";
import { and, eq } from "drizzle-orm";
import { queueApplicationEmails } from "./application-email.ts";
import {
  type ApprovalEmailDeps,
  queueApprovalEmail,
} from "./approval-email.ts";

/** Who hears of a membership change: the affiliate by email, webhooks. */
export type MembershipDeps = ApprovalEmailDeps & {
  /** The app's Stripe mode, for webhook events about affiliates. */
  livemode: boolean;
};

/**
 * Enrolls a user in a program, or returns their existing membership if
 * they already applied. Programs on auto-approval approve at once. The
 * affiliate's referral code is reserved now so their link never changes,
 * but it only earns once they're approved. Only for someone applying
 * themselves, their email proven: it shares their payout details.
 */
export function applyToProgram(
  db: Database,
  input: {
    program: Program;
    user: { id: string; name: string };
    note: string | null;
    now: Date;
  },
  notifications: MembershipDeps,
): Promise<Affiliate> {
  const { program, user, note, now } = input;
  const approved = program.approval === "auto";
  return db.transaction(async (tx) => {
    await sharePayoutDetails(tx, {
      workspaceId: program.workspaceId,
      userId: user.id,
      now,
    });
    const [created] = await tx
      .insert(affiliates)
      .values({
        workspaceId: program.workspaceId,
        programId: program.id,
        userId: user.id,
        applicationNote: note,
        status: approved ? "approved" : "pending",
        decidedAt: approved ? now : null,
      })
      .onConflictDoNothing({
        target: [affiliates.programId, affiliates.userId],
      })
      .returning();
    if (!created) return existingMembership(tx, program.id, user.id);

    await reserveCode(tx, {
      workspaceId: program.workspaceId,
      affiliateId: created.id,
      base: suggestReferralCode(user.name),
    });
    await emitAffiliateEvent(
      tx,
      {
        type: "affiliate.created",
        workspaceId: program.workspaceId,
        affiliateId: created.id,
        livemode: notifications.livemode,
      },
      notifications.boss,
    );
    if (approved) {
      await queueApprovalEmail(tx, notifications, {
        affiliateId: created.id,
        workspaceId: program.workspaceId,
        now,
      });
    } else {
      await queueApplicationEmails(tx, notifications, {
        workspaceId: program.workspaceId,
        programName: program.name,
        applicantName: user.name,
        now,
      });
    }
    return created;
  });
}

async function existingMembership(
  tx: Executor,
  programId: string,
  userId: string,
): Promise<Affiliate> {
  const [existing] = await tx
    .select()
    .from(affiliates)
    .where(
      and(eq(affiliates.programId, programId), eq(affiliates.userId, userId)),
    );
  if (!existing) throw new Error("Membership vanished during application");
  return existing;
}

/** Tries "ada", "ada-2" … "ada-9", then random suffixes, until one is free. */
export async function reserveCode(
  tx: Executor,
  input: { workspaceId: string; affiliateId: string; base: string },
): Promise<string> {
  const base = input.base.slice(0, 24);
  const numbered = [2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base}-${n}`);
  const random = [1, 2, 3].map(
    () => `${base}-${randomBytes(3).toString("hex")}`,
  );
  for (const code of [base, ...numbered, ...random]) {
    const [taken] = await tx
      .insert(referralCodes)
      .values({
        workspaceId: input.workspaceId,
        affiliateId: input.affiliateId,
        code,
      })
      .onConflictDoNothing()
      .returning({ code: referralCodes.code });
    if (taken) return taken.code;
  }
  throw new Error("Couldn't find a free referral code");
}

export type DecisionResult =
  | { ok: true; affiliate: Affiliate }
  | { ok: false; reason: "not_found" | "not_applicable" };

/** Applies a company's decision on an affiliate, if it fits their status. */
export function decideOnAffiliate(
  db: Database,
  input: {
    workspaceId: string;
    affiliateId: string;
    decision: AffiliateDecision;
    decidedByUserId: string;
    now: Date;
  },
  notifications: MembershipDeps,
): Promise<DecisionResult> {
  return db.transaction(async (tx) => {
    const where = and(
      eq(affiliates.id, input.affiliateId),
      eq(affiliates.workspaceId, input.workspaceId),
    );
    const [current] = await tx
      .select()
      .from(affiliates)
      .where(where)
      .for("update");
    if (!current) return { ok: false, reason: "not_found" };

    const status = decideAffiliate(current.status, input.decision);
    if (!status) return { ok: false, reason: "not_applicable" };

    const [affiliate] = await tx
      .update(affiliates)
      .set({
        status,
        decidedAt: input.now,
        decidedByUserId: input.decidedByUserId,
      })
      .where(where)
      .returning();
    if (!affiliate) return { ok: false, reason: "not_found" };
    if (status === "approved")
      await queueApprovalEmail(tx, notifications, {
        affiliateId: affiliate.id,
        workspaceId: input.workspaceId,
        now: input.now,
      });
    await emitAffiliateEvent(
      tx,
      {
        type: "affiliate.updated",
        workspaceId: input.workspaceId,
        affiliateId: affiliate.id,
        livemode: notifications.livemode,
      },
      notifications.boss,
    );
    return { ok: true, affiliate };
  });
}
