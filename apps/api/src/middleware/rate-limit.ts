import type { RateLimiter } from "@dop/db";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";

/**
 * A fixed window of `max` requests per `window` seconds for each visitor IP
 * (the one the dashboard vouched for; see client-ip.ts), counted by
 * `limiter` so every server shares the count. Callers with no trusted IP,
 * such as scripts calling the API's own domain, share one window, so they
 * can't outspend real visitors. `name` keeps each limit's counts apart.
 */
export function rateLimit(
  limiter: RateLimiter,
  { name, window, max }: { name: string; window: number; max: number },
) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const caller = c.get("clientIp") ?? "untrusted";
    const { allowed, retryAfter } = await limiter.consume(`${name}:${caller}`, {
      window,
      max,
    });
    if (!allowed) {
      c.header("Retry-After", String(retryAfter ?? window));
      return c.json({ error: "rate_limited" }, 429);
    }
    await next();
  });
}
