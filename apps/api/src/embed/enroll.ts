import { suggestReferralCode } from "@dop/core";
import {
  type Affiliate,
  affiliates,
  type Database,
  type Executor,
  embedIdentities,
  type Program,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { Auth } from "../auth/auth.ts";
import {
  type ApprovalEmailDeps,
  queueApprovalEmail,
} from "../programs/approval-email.ts";
import { reserveCode } from "../programs/enrollment.ts";
import type { Customer } from "./customer-token.ts";

type Account = { id: string; name: string };

/**
 * The customer's Day One Partner account, created on first visit. `created`
 * says whether it's new: an existing one belongs to someone the company
 * can't speak for, so linking it waits for its owner (see confirmedAt).
 */
async function accountFor(
  auth: Auth,
  customer: Customer,
): Promise<{ account: Account; created: boolean }> {
  const { internalAdapter } = await auth.$context;
  const found = await internalAdapter.findUserByEmail(customer.email);
  if (found) return { account: found.user, created: false };
  try {
    // No password and unverified: they can claim it later with "forgot
    // password". The company vouched for the customer, not for the address.
    const account = await internalAdapter.createUser(
      { email: customer.email, name: customer.name },
      { method: "embed" },
    );
    return { account, created: true };
  } catch (error) {
    // Another tab created it a moment ago; use theirs.
    const raced = await internalAdapter.findUserByEmail(customer.email);
    if (raced) return { account: raced.user, created: true };
    throw error;
  }
}

async function affiliateById(tx: Executor, id: string) {
  const [found] = await tx
    .select()
    .from(affiliates)
    .where(eq(affiliates.id, id));
  return found ?? null;
}

/**
 * The customer's membership in the program, approved because the company
 * vouched for them. A pending application (from the public sign-up page) is
 * approved too; a company's earlier reject or suspend stands. `joinedBefore`
 * says the account's owner had already joined the program themselves.
 */
async function approvedMembership(
  tx: Executor,
  input: {
    program: Program;
    user: Account;
    now: Date;
    notifications: ApprovalEmailDeps;
  },
): Promise<{ affiliate: Affiliate; joinedBefore: boolean }> {
  const { program, user, now } = input;
  const [created] = await tx
    .insert(affiliates)
    .values({
      workspaceId: program.workspaceId,
      programId: program.id,
      userId: user.id,
      status: "approved",
      decidedAt: now,
    })
    .onConflictDoNothing({ target: [affiliates.programId, affiliates.userId] })
    .returning();
  if (created) {
    await reserveCode(tx, {
      workspaceId: program.workspaceId,
      affiliateId: created.id,
      base: suggestReferralCode(user.name),
    });
    return { affiliate: created, joinedBefore: false };
  }
  const [existing] = await tx
    .update(affiliates)
    .set({ status: "approved", decidedAt: now })
    .where(
      and(
        eq(affiliates.programId, program.id),
        eq(affiliates.userId, user.id),
        eq(affiliates.status, "pending"),
      ),
    )
    .returning();
  if (existing) {
    // They applied themselves, so tell them they're in, as a company's
    // approval would. New embedded customers never applied: no email.
    await queueApprovalEmail(tx, input.notifications, {
      affiliateId: existing.id,
      workspaceId: program.workspaceId,
      now,
    });
    return { affiliate: existing, joinedBefore: true };
  }
  const [current] = await tx
    .select()
    .from(affiliates)
    .where(
      and(eq(affiliates.programId, program.id), eq(affiliates.userId, user.id)),
    );
  if (!current) throw new Error("Membership vanished during enrollment");
  return { affiliate: current, joinedBefore: true };
}

/**
 * The affiliate a company's customer is in its program: the one already
 * linked to their id in the company's app, or a new one (and account).
 */
export async function enrollCustomer(
  db: Database,
  input: {
    auth: Auth;
    program: Program;
    customer: Customer;
    now: Date;
    notifications: ApprovalEmailDeps;
  },
): Promise<Affiliate> {
  const { program, customer } = input;
  const byIdentity = and(
    eq(embedIdentities.programId, program.id),
    eq(embedIdentities.externalId, customer.externalId),
  );
  const [known] = await db
    .select({ affiliateId: embedIdentities.affiliateId })
    .from(embedIdentities)
    .where(byIdentity);
  const linked = known && (await affiliateById(db, known.affiliateId));
  if (linked) return linked;

  const { account, created } = await accountFor(input.auth, customer);
  return db.transaction(async (tx) => {
    const { affiliate, joinedBefore } = await approvedMembership(tx, {
      program,
      user: account,
      now: input.now,
      notifications: input.notifications,
    });
    const [identity] = await tx
      .insert(embedIdentities)
      .values({
        workspaceId: program.workspaceId,
        programId: program.id,
        externalId: customer.externalId,
        affiliateId: affiliate.id,
        confirmedAt: created || joinedBefore ? input.now : null,
      })
      .onConflictDoNothing()
      .returning({ affiliateId: embedIdentities.affiliateId });
    if (identity) return affiliate;
    // Another tab linked this customer first; use theirs.
    const [winner] = await tx
      .select({ affiliateId: embedIdentities.affiliateId })
      .from(embedIdentities)
      .where(byIdentity);
    const theirs = winner && (await affiliateById(tx, winner.affiliateId));
    return theirs ?? affiliate;
  });
}
