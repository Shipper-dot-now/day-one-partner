import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";

type Window = { count: number; resetAt: number };

/** Drops finished windows, at most once per window length. */
function sweeper(windows: Map<string, Window>, windowMs: number) {
  let sweepAt = 0;
  return (now: number) => {
    if (now <= sweepAt) return;
    for (const [key, window] of windows) {
      if (window.resetAt <= now) windows.delete(key);
    }
    sweepAt = now + windowMs;
  };
}

/** Counts one request; the seconds to wait if over the limit, else null. */
function take(
  windows: Map<string, Window>,
  key: string,
  { now, windowMs, max }: { now: number; windowMs: number; max: number },
): number | null {
  const window = windows.get(key);
  if (!window || window.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  if (window.count >= max) return Math.ceil((window.resetAt - now) / 1000);
  window.count += 1;
  return null;
}

/**
 * A fixed window of `max` requests per visitor IP (the one the dashboard
 * vouched for; see client-ip.ts), kept in this process. Callers with no
 * trusted IP, such as scripts calling the API's own domain, share one
 * window, so they can't outspend real visitors. Counts reset when a
 * replica restarts, which is fine for abuse limits.
 */
export function rateLimit({
  windowMs,
  max,
}: {
  windowMs: number;
  max: number;
}) {
  const windows = new Map<string, Window>();
  const sweep = sweeper(windows, windowMs);
  return createMiddleware<AppEnv>(async (c, next) => {
    const now = Date.now();
    sweep(now);
    const wait = take(windows, c.get("clientIp") ?? "untrusted", {
      now,
      windowMs,
      max,
    });
    if (wait !== null) {
      c.header("Retry-After", String(wait));
      return c.json({ error: "rate_limited" }, 429);
    }
    await next();
  });
}
