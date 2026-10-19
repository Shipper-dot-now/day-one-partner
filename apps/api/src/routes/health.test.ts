import { createLogger } from "@dop/logger";
import { afterEach, expect, it, vi } from "vitest";
import { READINESS_TIMEOUT_MS } from "../lib/readiness-probe.ts";
import { healthRoutes } from "./health.ts";

afterEach(() => vi.useRealTimers());

function app(checkDatabase: () => Promise<void>) {
  return healthRoutes({ checkDatabase, logger: createLogger("api", "silent") });
}

it("keeps liveness independent of an unavailable database", async () => {
  const check = vi.fn(() => Promise.reject(new Error("private DB details")));
  const response = await app(check).request("/health");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
  expect(check).not.toHaveBeenCalled();
});

it("reports readiness when the database answers", async () => {
  const response = await app(() => Promise.resolve()).request("/health/ready");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
});

it("returns a sanitized unavailable response on database rejection", async () => {
  const response = await app(() =>
    Promise.reject(new Error("private DB details")),
  ).request("/health/ready");
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: "unavailable" });
});

it("handles a synchronous probe failure and allows another attempt", async () => {
  const check = vi
    .fn<() => Promise<void>>()
    .mockImplementationOnce(() => {
      throw new Error("private DB details");
    })
    .mockResolvedValue(undefined);
  const routes = app(check);
  expect((await routes.request("/health/ready")).status).toBe(503);
  expect((await routes.request("/health/ready")).status).toBe(200);
});

it("bounds hanging requests and shares one query until it settles", async () => {
  vi.useFakeTimers();
  let finish = () => {};
  const check = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const routes = app(check);
  const responses = Promise.all([
    routes.request("/health/ready"),
    routes.request("/health/ready"),
    routes.request("/health/ready"),
  ]);
  await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS);
  expect((await responses).map((response) => response.status)).toEqual([
    503, 503, 503,
  ]);
  expect(check).toHaveBeenCalledTimes(1);
  expect((await routes.request("/health/ready")).status).toBe(503);
  expect(check).toHaveBeenCalledTimes(1);
  expect((await routes.request("/health")).status).toBe(200);
  finish();
  await vi.advanceTimersByTimeAsync(0);
  check.mockResolvedValue(undefined);
  expect((await routes.request("/health/ready")).status).toBe(200);
  expect(check).toHaveBeenCalledTimes(2);
});

it("shares an in-flight success without keeping stale readiness", async () => {
  let finish = () => {};
  const check = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const routes = app(check);
  const first = routes.request("/health/ready");
  const second = routes.request("/health/ready");
  await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
  finish();
  expect((await first).status).toBe(200);
  expect((await second).status).toBe(200);
  check.mockRejectedValue(new Error("offline"));
  expect((await routes.request("/health/ready")).status).toBe(503);
  expect(check).toHaveBeenCalledTimes(2);
});
