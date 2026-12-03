import { textColorOn } from "@dop/core";
import { eq, lt } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { organization } from "./schema/auth.ts";
import { customDomains } from "./schema/custom-domains.ts";
import { siteSignInCodes } from "./schema/site-sign-in-codes.ts";
import { workspaceBrands } from "./schema/workspace-brands.ts";

/**
 * Who an email to an affiliate comes from: the company whose program it's
 * about, with its logo and colour. Emails about a person's own account
 * (sign-up, password, payout details) stay ours.
 */
export type CompanySender = {
  name: string;
  /** Absolute, so mail clients can load it; null without a logo. */
  logoUrl: string | null;
  color: string | null;
  textColor: "#000000" | "#ffffff" | null;
};

/**
 * How a company's emails to its affiliates look, and where they link:
 * its own portal once its domain serves, else the dashboard's.
 */
export async function companyEmails(
  db: Executor,
  input: { workspaceId: string; webUrl: string },
): Promise<{ sender: CompanySender; portalUrl: string }> {
  const [row] = await db
    .select({
      name: organization.name,
      color: workspaceBrands.color,
      logoType: workspaceBrands.logoType,
      updatedAt: workspaceBrands.updatedAt,
      hostname: customDomains.hostname,
      domainStatus: customDomains.status,
    })
    .from(organization)
    .leftJoin(workspaceBrands, eq(workspaceBrands.workspaceId, organization.id))
    .leftJoin(customDomains, eq(customDomains.workspaceId, organization.id))
    .where(eq(organization.id, input.workspaceId));
  if (!row) throw new Error("Workspace of an affiliate email missing");
  const logoUrl =
    row.logoType && row.updatedAt
      ? new URL(
          `/v1/brands/${input.workspaceId}/logo?v=${row.updatedAt.getTime()}`,
          input.webUrl,
        ).href
      : null;
  return {
    sender: {
      name: row.name,
      logoUrl,
      color: row.color,
      textColor: row.color ? textColorOn(row.color) : null,
    },
    portalUrl:
      row.hostname && row.domainStatus === "active"
        ? `https://${row.hostname}/dashboard`
        : new URL("/portal", input.webUrl).href,
  };
}

/** Deletes sign-in codes that have expired; returns how many. */
export async function pruneSiteSignInCodes(
  db: Executor,
  now: Date,
): Promise<number> {
  const deleted = await db
    .delete(siteSignInCodes)
    .where(lt(siteSignInCodes.expiresAt, now))
    .returning({ email: siteSignInCodes.email });
  return deleted.length;
}
