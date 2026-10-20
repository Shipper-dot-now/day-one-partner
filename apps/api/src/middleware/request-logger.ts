import type { Logger } from "@dop/logger";
import { createMiddleware } from "hono/factory";
import type { RequestIdVariables } from "hono/request-id";

/**
 * One log line per request once the response is ready. Errors surface at
 * error level even for health probes; healthy probes run every few seconds,
 * so they log at debug to keep the stream readable.
 */
export function requestLogger(logger: Logger) {
  return createMiddleware<{ Variables: RequestIdVariables }>(
    async (c, next) => {
      const startedAt = performance.now();
      await next();

      const { status } = c.res;
      logger[levelFor(c.req.path, status)](
        {
          requestId: c.get("requestId"),
          method: c.req.method,
          path: loggedPath(c.req.path),
          status,
          durationMs: Math.round(performance.now() - startedAt),
        },
        "request",
      );
    },
  );
}

/** Recovery callbacks carry a bearer token in the path rather than the query. */
function loggedPath(path: string): string {
  const resetPrefix = "/api/auth/reset-password/";
  return path.startsWith(resetPrefix) ? `${resetPrefix}[redacted]` : path;
}

function levelFor(path: string, status: number) {
  if (status >= 500) return "error";
  if (path.startsWith("/health")) return "debug";
  if (status >= 400) return "warn";
  return "info";
}
