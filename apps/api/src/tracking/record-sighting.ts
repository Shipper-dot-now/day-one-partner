import { type Database, organization, scriptSightings } from "@dop/db";
import { and, count, eq, lt } from "drizzle-orm";

/** Anyone can call this, so one workspace can't grow an endless host list. */
const MAX_HOSTS_PER_WORKSPACE = 50;
/** Repeat reports within this window don't write. */
const REFRESH_MS = 5 * 60 * 1000;

/** The host of a browser's Origin header, for web pages only. */
export function originHost(origin: string | undefined): string | null {
  if (!origin) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Notes that the tracking script loaded on `host` for the workspace whose
 * key it carries. Unknown keys record nothing.
 */
export async function recordSighting(
  db: Database,
  input: { workspaceKey: string; host: string; now: Date },
): Promise<void> {
  const { workspaceKey, host, now } = input;
  const [workspace] = await db
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, workspaceKey));
  if (!workspace) return;

  const [known] = await db
    .select({ hosts: count() })
    .from(scriptSightings)
    .where(eq(scriptSightings.workspaceId, workspace.id));
  const [existing] = await db
    .select({ id: scriptSightings.id })
    .from(scriptSightings)
    .where(
      and(
        eq(scriptSightings.workspaceId, workspace.id),
        eq(scriptSightings.host, host),
      ),
    );
  if (!existing && (known?.hosts ?? 0) >= MAX_HOSTS_PER_WORKSPACE) return;

  await db
    .insert(scriptSightings)
    .values({
      workspaceId: workspace.id,
      host,
      firstSeenAt: now,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: [scriptSightings.workspaceId, scriptSightings.host],
      set: { lastSeenAt: now },
      setWhere: lt(
        scriptSightings.lastSeenAt,
        new Date(now.getTime() - REFRESH_MS),
      ),
    });
}
