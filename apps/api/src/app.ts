import type { Logger } from "@dop/logger";
import { OpenAPIHono } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import { type RequestIdVariables, requestId } from "hono/request-id";
import { requestLogger } from "./middleware/request-logger.ts";
import { healthRoutes } from "./routes/health.ts";

type AppDeps = {
  checkDatabase: () => Promise<void>;
  logger: Logger;
};

/**
 * Builds the HTTP app from its dependencies without binding a port, so tests
 * drive it through `app.request()` with stubs instead of real infrastructure.
 */
export function createApp({ checkDatabase, logger }: AppDeps) {
  const app = new OpenAPIHono<{ Variables: RequestIdVariables }>();

  // Reuses an incoming X-Request-Id or mints one, and echoes it back so a
  // caller can quote it when reporting a problem.
  app.use(requestId());
  app.use(requestLogger(logger));

  app.route("/", healthRoutes({ checkDatabase, logger }));

  app.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Day One Partner API", version: "0.0.0" },
  });

  app.notFound((c) => c.json({ error: "not_found" }, 404));

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();

    const id = c.get("requestId");
    logger.error({ err: error, requestId: id }, "unhandled error");
    return c.json({ error: "internal_error", requestId: id }, 500);
  });

  return app;
}
