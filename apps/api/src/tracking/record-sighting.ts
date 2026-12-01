import { type Database, organization, scriptSightings } from "@dop/db";
import { and, asc, count, eq, lt } from "drizzle-orm";

/** Anyone can call this, so one workspace can't grow an endless host list. */
const MAX_HOSTS_PER_WORKSPACE = 50;
/** Repeat reports within this window don't write. */
const REFRESH_MS = 5 * 60 * 1000;
/**
 * A host not seen for this long can make way for a new one at the cap, so
 * hosts made up by someone calling us directly age out and can't keep the
 * real site off the list for good.
 */
const STALE_MS = 7 * 24 * 60 * 60 * 1000;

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
 * key it carries. Unknown keys record nothing. Resolves to whether the host
 * is on file for the workspace afterwards (false for an unknown key, or a
 * full list with nothing stale to replace).
 */
export async function recordSighting(
  db: Database,
  input: { workspaceKey: string; host: string; now: Date },
): Promise<boolean> {
  const { workspaceKey, host, now } = input;
  const [workspace] = await db
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, workspaceKey));
  if (!workspace) return false;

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
  if (!existing && (known?.hosts ?? 0) >= MAX_HOSTS_PER_WORKSPACE) {
    const [stalest] = await db
      .select({ id: scriptSightings.id })
      .from(scriptSightings)
      .where(
        and(
          eq(scriptSightings.workspaceId, workspace.id),
          lt(scriptSightings.lastSeenAt, new Date(now.getTime() - STALE_MS)),
        ),
      )
      .orderBy(asc(scriptSightings.lastSeenAt))
      .limit(1);
    if (!stalest) return false;
    await db.delete(scriptSightings).where(eq(scriptSightings.id, stalest.id));
  }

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
  return true;
}
