import { parseCustomHostname } from "@dop/core";
import {
  type CustomDomain,
  customDomains,
  type Database,
  organization,
  programs,
} from "@dop/db";
import { and, asc, eq } from "drizzle-orm";
import { findBrand } from "../brands/store.ts";
import type { AppDeps } from "../context.ts";
import { CloudflareError, DUPLICATE_HOSTNAME } from "./cloudflare.ts";

type Deps = Pick<AppDeps, "db" | "customDomains" | "urls" | "logger">;

export type DomainWrite =
  | { ok: true; domain: CustomDomain }
  | {
      ok: false;
      reason:
        | "unavailable"
        | "invalid"
        | "not_subdomain"
        | "reserved"
        | "already_set"
        | "hostname_taken"
        | "cloudflare_failed";
    };

export async function findDomain(db: Database, workspaceId: string) {
  const [domain] = await db
    .select()
    .from(customDomains)
    .where(eq(customDomains.workspaceId, workspaceId));
  return domain ?? null;
}

/** Where a program's sign-up page is: an origin and the path before its slug. */
export type SignupPages = { origin: string; path: "/join" | "/apply" };

/**
 * Where a workspace's sign-up pages live: its own domain once that serves
 * (under /apply), else the dashboard's (under /join).
 */
export async function signupPages(
  db: Database,
  workspaceId: string,
  webUrl: string,
): Promise<SignupPages> {
  const domain = await findDomain(db, workspaceId);
  return domain?.status === "active"
    ? { origin: `https://${domain.hostname}`, path: "/apply" }
    : { origin: webUrl, path: "/join" };
}

/**
 * Sets the workspace's domain: claims the hostname in our table first, so
 * two workspaces can't both ask Cloudflare for it, then creates it there.
 */
export async function setDomain(
  deps: Deps,
  input: { workspaceId: string; hostname: string },
): Promise<DomainWrite> {
  const { db, customDomains: cloudflare } = deps;
  if (!cloudflare) return { ok: false, reason: "unavailable" };
  const parsed = parseCustomHostname(input.hostname, [
    new URL(deps.urls.web).hostname,
    cloudflare.cnameTarget,
  ]);
  if (!parsed.ok) return parsed;
  if (await findDomain(db, input.workspaceId))
    return { ok: false, reason: "already_set" };

  const [claimed] = await db
    .insert(customDomains)
    .values({ workspaceId: input.workspaceId, hostname: parsed.hostname })
    .onConflictDoNothing()
    .returning();
  if (!claimed) return { ok: false, reason: "hostname_taken" };
  try {
    const ids = await cloudflare.hostnames.add(parsed.hostname);
    const [domain] = await db
      .update(customDomains)
      .set({
        cloudflareHostnameId: ids.hostnameId,
        cloudflareRouteId: ids.routeId,
      })
      .where(eq(customDomains.id, claimed.id))
      .returning();
    return { ok: true, domain: domain ?? claimed };
  } catch (error) {
    await db.delete(customDomains).where(eq(customDomains.id, claimed.id));
    if (!(error instanceof CloudflareError)) throw error;
    deps.logger.warn(
      { err: error, workspaceId: input.workspaceId, codes: error.codes },
      "custom domain refused by Cloudflare",
    );
    return {
      ok: false,
      reason: error.codes.includes(DUPLICATE_HOSTNAME)
        ? "hostname_taken"
        : "cloudflare_failed",
    };
  }
}

/** Asks Cloudflare whether the domain serves yet, and records the answer. */
export async function checkDomain(
  deps: Deps,
  workspaceId: string,
): Promise<CustomDomain | null> {
  const { db, customDomains: cloudflare } = deps;
  const domain = await findDomain(db, workspaceId);
  if (!domain || !cloudflare || !domain.cloudflareHostnameId) return domain;
  const { active, problem } = await cloudflare.hostnames.check(
    domain.cloudflareHostnameId,
  );
  const now = new Date();
  const [updated] = await db
    .update(customDomains)
    .set({
      status: active ? "active" : "pending",
      problem,
      checkedAt: now,
      activatedAt: active ? (domain.activatedAt ?? now) : null,
    })
    .where(eq(customDomains.id, domain.id))
    .returning();
  return updated ?? domain;
}

/** Removes the domain here and at Cloudflare; false when there was none. */
export async function removeDomain(
  deps: Deps,
  workspaceId: string,
): Promise<boolean> {
  const domain = await findDomain(deps.db, workspaceId);
  if (!domain) return false;
  await deps.customDomains?.hostnames.remove({
    hostnameId: domain.cloudflareHostnameId,
    routeId: domain.cloudflareRouteId,
  });
  await deps.db.delete(customDomains).where(eq(customDomains.id, domain.id));
  return true;
}

/** What a company's domain shows: its name and programs. Null unless it serves. */
export async function findSite(db: Database, hostname: string) {
  const [site] = await db
    .select({ workspaceId: organization.id, companyName: organization.name })
    .from(customDomains)
    .innerJoin(organization, eq(organization.id, customDomains.workspaceId))
    .where(
      and(
        eq(customDomains.hostname, hostname.toLowerCase()),
        eq(customDomains.status, "active"),
      ),
    );
  if (!site) return null;
  const listed = await db
    .select({ slug: programs.slug, name: programs.name })
    .from(programs)
    .where(eq(programs.workspaceId, site.workspaceId))
    .orderBy(asc(programs.createdAt));
  return {
    companyName: site.companyName,
    brand: await findBrand(db, site.workspaceId),
    programs: listed,
  };
}
