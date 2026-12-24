import {
  affiliates,
  type Database,
  type Executor,
  embedIdentities,
  organization,
  programs,
  sharePayoutDetails,
} from "@dop/db";
import {
  and,
  eq,
  exists,
  isNotNull,
  isNull,
  not,
  notExists,
  type SQL,
} from "drizzle-orm";

/**
 * Whether the affiliate only exists because a company's app named this
 * account's email, and its owner hasn't accepted yet. Such memberships stay
 * out of the portal until they do.
 */
export function awaitingConsent(db: Executor): SQL {
  const linked = (confirmed: boolean) =>
    db
      .select({ id: embedIdentities.id })
      .from(embedIdentities)
      .where(
        and(
          eq(embedIdentities.affiliateId, affiliates.id),
          confirmed
            ? isNotNull(embedIdentities.confirmedAt)
            : isNull(embedIdentities.confirmedAt),
        ),
      );
  const pending = and(exists(linked(false)), notExists(linked(true)));
  if (!pending) throw new Error("Couldn't build the consent check");
  return pending;
}

/** Visible in the owner's portal: everything not waiting for their yes. */
export function visibleToOwner(db: Executor): SQL {
  return not(awaitingConsent(db));
}

export type Invitation = {
  affiliateId: string;
  companyName: string;
  programName: string;
};

/** Programs that added this user through their app, waiting for a yes. */
export async function listInvitations(
  db: Database,
  userId: string,
): Promise<Invitation[]> {
  return await db
    .select({
      affiliateId: affiliates.id,
      companyName: organization.name,
      programName: programs.name,
    })
    .from(affiliates)
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .innerJoin(organization, eq(organization.id, affiliates.workspaceId))
    .where(
      and(
        eq(affiliates.userId, userId),
        // A company that has since rejected or suspended them isn't inviting.
        eq(affiliates.status, "approved"),
        awaitingConsent(db),
      ),
    );
}

/**
 * The user agrees to the link, and to being paid by that company where they
 * said; false if there was nothing to accept.
 */
export async function acceptInvitation(
  db: Database,
  input: { userId: string; affiliateId: string; now: Date },
): Promise<boolean> {
  const [mine] = await db
    .select({ id: affiliates.id, workspaceId: affiliates.workspaceId })
    .from(affiliates)
    .where(
      and(
        eq(affiliates.id, input.affiliateId),
        eq(affiliates.userId, input.userId),
        eq(affiliates.status, "approved"),
      ),
    );
  if (!mine) return false;
  return db.transaction(async (tx) => {
    const accepted = await tx
      .update(embedIdentities)
      .set({ confirmedAt: input.now })
      .where(
        and(
          eq(embedIdentities.affiliateId, mine.id),
          isNull(embedIdentities.confirmedAt),
        ),
      )
      .returning({ id: embedIdentities.id });
    if (accepted.length === 0) return false;
    await sharePayoutDetails(tx, {
      workspaceId: mine.workspaceId,
      userId: input.userId,
      now: input.now,
    });
    return true;
  });
}
