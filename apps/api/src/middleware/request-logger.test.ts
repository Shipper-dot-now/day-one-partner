import { createLogger } from "@dop/logger";
import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { expect, it, vi } from "vitest";
import { requestLogger } from "./request-logger.ts";

it("redacts recovery path tokens and omits query secrets from request logs", async () => {
  const logger = createLogger("api", "silent");
  const info = vi.spyOn(logger, "info");
  const app = new Hono();
  app.use(requestId());
  app.use(requestLogger(logger));
  app.all("*", (c) => c.text("ok"));

  await app.request(
    "/api/auth/reset-password/private-path-token?callbackURL=https://example.test/reset?token=private-query-token",
  );
  expect(info).toHaveBeenLastCalledWith(
    expect.objectContaining({
      method: "GET",
      path: "/api/auth/reset-password/[redacted]",
      status: 200,
    }),
    "request",
  );
  await app.request("/api/auth/verify-email?token=private-query-token");
  expect(info).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: "/api/auth/verify-email" }),
    "request",
  );
  await app.request("/api/auth/reset-password", { method: "POST" });
  expect(info).toHaveBeenLastCalledWith(
    expect.objectContaining({
      method: "POST",
      path: "/api/auth/reset-password",
    }),
    "request",
  );
  expect(JSON.stringify(info.mock.calls)).not.toMatch(
    /private-path-token|private-query-token/,
  );
});
