import type { Database } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { sql } from "drizzle-orm";
import { requireUser } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";

/** Free mail providers: an owner's address there says nothing about the company. */
const FREE_MAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "gmx.com",
  "yandex.com",
  "mail.com",
  "zoho.com",
]);

/** A website's hostname without "www.", or null for a bad address. */
function hostOf(website: string): string | null {
  if (!URL.canParse(website)) return null;
  const { protocol, hostname } = new URL(website);
  if ((protocol !== "http:" && protocol !== "https:") || !hostname) return null;
  return hostname.replace(/^www\./, "");
}

/** The company's domain from its owner's email, unless it's free mail. */
function mailDomainOf(email: string | null): string | null {
  const domain = email?.split("@")[1]?.trim().toLowerCase();
  if (!domain || FREE_MAIL.has(domain)) return null;
  return domain;
}

/**
 * The site to show each of the user's workspaces by: its oldest program's
 * website, else its owner's email domain. One query, and not behind the
 * billing lock: it only names the user's own workspaces' sites.
 */
export async function workspaceIcons(
  db: Database,
  userId: string,
): Promise<Record<string, string | null>> {
  // Spelled out: Drizzle leaves columns unqualified inside sql``, and the
  // owner lookup needs the member table twice.
  const rows = await db.execute<{
    workspace_id: string;
    websites: string[];
    owner_email: string | null;
  }>(sql`
    select m.organization_id as workspace_id,
      array(
        select p.website_url from programs p
        where p.workspace_id = m.organization_id
        order by p.created_at, p.id
      ) as websites,
      (
        select u.email from member o
        join "user" u on u.id = o.user_id
        where o.organization_id = m.organization_id
          and 'owner' = any(string_to_array(o.role, ','))
        order by o.created_at
        limit 1
      ) as owner_email
    from member m
    where m.user_id = ${userId}
  `);
  return Object.fromEntries(
    [...rows].map((row) => [
      row.workspace_id,
      row.websites.map(hostOf).find(Boolean) ?? mailDomainOf(row.owner_email),
    ]),
  );
}

/** Each of the signed-in user's workspaces' sites, for the switcher's icons. */
export function workspaceIconRoutes({ db }: AppDeps) {
  const icons = createRoute({
    method: "get",
    path: "/v1/me/workspace-icons",
    summary: "The website to show each of the signed-in user's workspaces by",
    middleware: [requireUser] as const,
    responses: {
      200: {
        description: "A hostname per workspace id, null for none",
        content: {
          "application/json": {
            schema: z.object({
              icons: z.record(z.string(), z.string().nullable()),
            }),
          },
        },
      },
      401: errorResponse("Not signed in"),
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(icons, async (c) =>
    c.json({ icons: await workspaceIcons(db, c.get("session").user.id) }, 200),
  );
}
