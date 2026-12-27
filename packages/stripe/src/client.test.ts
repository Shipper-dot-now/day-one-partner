import { expect, it } from "vitest";
import { waitOutRateLimit } from "./client.ts";

function answers(...statuses: number[]) {
  let calls = 0;
  const send = async () =>
    new Response("{}", { status: statuses[calls++] ?? 200 });
  return { send: send as typeof fetch, calls: () => calls };
}
const url = "https://api.stripe.com/v1/charges";

it("asks again after a rate limit, and returns the answer", async () => {
  const stripe = answers(429, 429, 200);
  const response = await waitOutRateLimit(stripe.send, [1, 1, 1])(url);
  expect(response.status).toBe(200);
  expect(stripe.calls()).toBe(3);
});

it("gives up when the limit lasts", async () => {
  const stripe = answers(429, 429, 429, 429);
  const response = await waitOutRateLimit(stripe.send, [1, 1])(url);
  expect(response.status).toBe(429);
  expect(stripe.calls()).toBe(3);
});

it("leaves other answers alone", async () => {
  const stripe = answers(403);
  const response = await waitOutRateLimit(stripe.send, [1])(url);
  expect(response.status).toBe(403);
  expect(stripe.calls()).toBe(1);
});
