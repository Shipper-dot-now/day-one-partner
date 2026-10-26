import type { Logger } from "@dop/logger";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createReadinessProbe } from "../lib/readiness-probe.ts";

const HealthStatus = z.object({
  status: z.enum(["ok", "unavailable"]),
});

const liveness = createRoute({
  method: "get",
  path: "/health",
  responses: {
    200: {
      description: "The process is running",
      content: { "application/json": { schema: HealthStatus } },
    },
  },
});

const readiness = createRoute({
  method: "get",
  path: "/health/ready",
  responses: {
    200: {
      description: "Dependencies are reachable; safe to route traffic here",
      content: { "application/json": { schema: HealthStatus } },
    },
    503: {
      description: "A dependency is unreachable",
      content: { "application/json": { schema: HealthStatus } },
    },
  },
});

type HealthDeps = {
  checkDatabase: () => Promise<void>;
  logger: Logger;
  onCloudflare?: boolean | undefined;
};

export function healthRoutes({
  checkDatabase,
  logger,
  onCloudflare,
}: HealthDeps) {
  const checkReady = createReadinessProbe(checkDatabase, {
    share: !onCloudflare,
  });
  return new OpenAPIHono()
    .openapi(liveness, (c) => c.json({ status: "ok" } as const, 200))
    .openapi(readiness, async (c) => {
      try {
        await checkReady();
        return c.json({ status: "ok" } as const, 200);
      } catch (error) {
        logger.error({ err: error }, "readiness check failed: database");
        return c.json({ status: "unavailable" } as const, 503);
      }
    });
}
