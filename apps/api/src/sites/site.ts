import { customDomains, type Database, organization, programs } from "@dop/db";
import { and, eq } from "drizzle-orm";

/** A company whose own domain serves, as the portal on it needs it. */
export type ActiveSite = {
  workspaceId: string;
  companyName: string;
  hostname: string;
};

/** The company serving on `hostname`, or null unless its domain is active. */
export async function activeSite(
  db: Database,
  hostname: string,
): Promise<ActiveSite | null> {
  const name = hostname.toLowerCase();
  const [site] = await db
    .select({ workspaceId: organization.id, companyName: organization.name })
    .from(customDomains)
    .innerJoin(organization, eq(organization.id, customDomains.workspaceId))
    .where(
      and(eq(customDomains.hostname, name), eq(customDomains.status, "active")),
    );
  return site ? { ...site, hostname: name } : null;
}

/** One of the company's programs by its slug; null for another's. */
export async function siteProgram(
  db: Database,
  site: ActiveSite,
  slug: string,
) {
  const [program] = await db
    .select()
    .from(programs)
    .where(
      and(eq(programs.slug, slug), eq(programs.workspaceId, site.workspaceId)),
    );
  return program ?? null;
}
