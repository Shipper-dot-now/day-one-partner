import {
  affiliates,
  companyPayoutDetails,
  type Database,
  organization,
  sharePayoutDetails,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { visibleToOwner } from "../embed/invitations.ts";
import type { PayoutCompanyJson } from "./json.ts";

/**
 * The person's memberships that can owe them money. Ones waiting for a yes
 * are left out: accepting the invitation shares their details too.
 */
const memberships = (db: Database, userId: string) =>
  and(
    eq(affiliates.userId, userId),
    inArray(affiliates.status, ["approved", "suspended"]),
    visibleToOwner(db),
  );

/** The companies an affiliate promotes, and what each uses to pay them. */
export async function payoutCompanies(
  db: Database,
  userId: string,
): Promise<z.infer<typeof PayoutCompanyJson>[]> {
  const rows = await db
    .selectDistinct({
      workspaceId: affiliates.workspaceId,
      companyName: organization.name,
      sharedAt: companyPayoutDetails.sharedAt,
      method: companyPayoutDetails.importedMethod,
      email: companyPayoutDetails.importedEmail,
      accountName: companyPayoutDetails.importedAccountName,
    })
    .from(affiliates)
    .innerJoin(organization, eq(organization.id, affiliates.workspaceId))
    .leftJoin(
      companyPayoutDetails,
      and(
        eq(companyPayoutDetails.workspaceId, affiliates.workspaceId),
        eq(companyPayoutDetails.userId, affiliates.userId),
      ),
    )
    .where(memberships(db, userId))
    .orderBy(organization.name, affiliates.workspaceId);
  return rows.map(({ method, email, accountName, ...row }) => ({
    workspaceId: row.workspaceId,
    companyName: row.companyName,
    shared: row.sharedAt !== null,
    imported:
      method && email && accountName ? { method, email, accountName } : null,
  }));
}

/** The affiliate lets a company pay them where they said; false if it isn't one of theirs. */
export async function shareWithCompany(
  db: Database,
  input: { userId: string; workspaceId: string; now: Date },
): Promise<boolean> {
  const [mine] = await db
    .select({ id: affiliates.id })
    .from(affiliates)
    .where(
      and(
        memberships(db, input.userId),
        eq(affiliates.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!mine) return false;
  await sharePayoutDetails(db, input);
  return true;
}

/** Whether any company imported details for this person. */
export async function hasImportedDetails(
  db: Database,
  userId: string,
): Promise<boolean> {
  const [found] = await db
    .select({ userId: companyPayoutDetails.userId })
    .from(companyPayoutDetails)
    .where(
      and(
        eq(companyPayoutDetails.userId, userId),
        isNotNull(companyPayoutDetails.importedEmail),
      ),
    )
    .limit(1);
  return found !== undefined;
}
