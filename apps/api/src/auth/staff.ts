import { createMiddleware } from "hono/factory";
import type { SignedInEnv } from "../context.ts";

/**
 * Whether a signed-in user is Day One Partner staff: their verified email
 * is listed in STAFF_EMAILS. An unverified address proves nothing, so it
 * never counts.
 */
export function isStaff(
  staffEmails: ReadonlySet<string>,
  user: { email: string; emailVerified: boolean },
): boolean {
  return user.emailVerified && staffEmails.has(user.email.toLowerCase());
}

/** Guards routes only our staff may use, such as the billing terms. */
export const requireStaff = (staffEmails: ReadonlySet<string>) =>
  createMiddleware<SignedInEnv>(async (c, next) => {
    const current = c.get("session");
    if (!current) return c.json({ error: "unauthenticated" }, 401);
    if (!isStaff(staffEmails, current.user)) {
      return c.json({ error: "forbidden" }, 403);
    }
    c.set("session", current);
    await next();
  });
