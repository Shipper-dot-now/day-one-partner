import type { Database } from "@dop/db";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import type { AppEnv } from "../context.ts";
import type { StateSigner } from "../lib/signed-state.ts";
import { type ActiveSite, activeSite } from "./site.ts";

/** How long a sign-in on a company's domain lasts. */
export const SITE_PASS_TTL_SECONDS = 12 * 60 * 60;

/**
 * What a sign-in on a company's own domain lets its holder do: read their
 * own links, earnings and payments with that one company. Never a Day One
 * Partner session, and nothing it can change: the company controls the
 * domain, so whatever is kept there could one day be read by someone else.
 */
const Pass = z.object({
  purpose: z.literal("site"),
  userId: z.string().min(1),
  workspaceId: z.string().min(1),
  hostname: z.string().min(1),
});

export type SitePass = z.infer<typeof Pass>;

export function issueSitePass(
  signer: StateSigner,
  pass: Omit<SitePass, "purpose">,
): string {
  return signer.sign({ purpose: "site", ...pass }, SITE_PASS_TTL_SECONDS);
}

/** Context for the portal's reads: the pass and the company it's for. */
export type SiteEnv = {
  Variables: AppEnv["Variables"] & { sitePass: SitePass; site: ActiveSite };
};

/**
 * Lets through a genuine, unexpired pass for this hostname's company, while
 * its domain still serves: removing the domain ends every pass issued on it.
 */
export const requireSitePass = (db: Database, signer: StateSigner) =>
  createMiddleware<SiteEnv>(async (c, next) => {
    const header = c.req.header("authorization");
    const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : null;
    const pass = token ? signer.verify(token, Pass) : null;
    const hostname = c.req.param("hostname")?.toLowerCase();
    const site = pass && hostname ? await activeSite(db, hostname) : null;
    if (
      !pass ||
      !site ||
      pass.hostname !== site.hostname ||
      pass.workspaceId !== site.workspaceId
    ) {
      return c.json({ error: "pass_invalid" }, 401);
    }
    c.set("sitePass", pass);
    c.set("site", site);
    await next();
  });
