import { afterEach, expect, it, vi } from "vitest";
import { handleAuthRequest, RESET_RESPONSE_MINIMUM_MS } from "./handler.ts";

afterEach(() => vi.useRealTimers());

function request(path = "request-password-reset", method = "POST") {
  return new Request(`http://localhost/api/auth/${path}`, { method });
}

function fakeClock() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
}

it.each([
  { account: "known", duration: 40 },
  { account: "unknown", duration: 1 },
])(
  "pads a fast $account account result to the shared minimum",
  async ({ duration }) => {
    fakeClock();
    const response = Response.json({ status: true });
    const handler = vi.fn(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, duration));
      return response;
    });
    const complete = vi.fn();
    const pending = handleAuthRequest({ handler }, request()).then(complete);
    await vi.advanceTimersByTimeAsync(RESET_RESPONSE_MINIMUM_MS - 1);
    expect(complete).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(complete).toHaveBeenCalledExactlyOnceWith(response);
    expect(performance.now()).toBe(RESET_RESPONSE_MINIMUM_MS);
  },
);

it("waits for slow durable enqueueing even after the response minimum", async () => {
  fakeClock();
  let persist = () => {};
  const persisted = new Promise<void>((resolve) => {
    persist = resolve;
  });
  const handler = vi.fn(async () => {
    await persisted;
    return Response.json({ status: true });
  });
  const complete = vi.fn();
  const pending = handleAuthRequest({ handler }, request()).then(complete);
  await vi.advanceTimersByTimeAsync(RESET_RESPONSE_MINIMUM_MS + 100);
  expect(complete).not.toHaveBeenCalled();
  persist();
  await pending;
  expect(complete).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("pads email failure responses without changing their status or body", async () => {
  fakeClock();
  const response = Response.json(
    { message: "Email unavailable" },
    { status: 503 },
  );
  const complete = vi.fn();
  const pending = handleAuthRequest(
    { handler: () => Promise.resolve(response) },
    request(),
  ).then(complete);
  await vi.advanceTimersByTimeAsync(RESET_RESPONSE_MINIMUM_MS - 1);
  expect(complete).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await pending;
  expect(complete).toHaveBeenCalledExactlyOnceWith(response);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ message: "Email unavailable" });
});

it("pads rejected handlers and preserves the original error", async () => {
  fakeClock();
  const error = new Error("Enqueue failed");
  const rejected = vi.fn();
  const pending = handleAuthRequest(
    { handler: () => Promise.reject(error) },
    request(),
  ).catch(rejected);
  await vi.advanceTimersByTimeAsync(RESET_RESPONSE_MINIMUM_MS - 1);
  expect(rejected).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await pending;
  expect(rejected).toHaveBeenCalledExactlyOnceWith(error);
});

it.each([
  ["sign-in/email", "POST"],
  ["send-verification-email", "POST"],
  ["request-password-reset", "GET"],
])("does not pad %s %s", async (path, method) => {
  fakeClock();
  const response = Response.json({ status: true });
  expect(
    await handleAuthRequest(
      { handler: () => Promise.resolve(response) },
      request(path, method),
    ),
  ).toBe(response);
  expect(vi.getTimerCount()).toBe(0);
  expect(performance.now()).toBe(0);
});
