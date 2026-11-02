import { expect, it } from "vitest";
import { aiRequest } from "./ai-errors.ts";

// Built in Cloudflare's runtime, without the network: constructing the
// Request applies fetch's own option checks (workerd refuses
// `redirect: "error"`, which Node accepts).
const answering =
  (status: number): typeof fetch =>
  (input, init) =>
    Promise.resolve(new Request(input, init)).then(() =>
      Response.json({}, { status }),
    );

it("calls an AI provider", async () => {
  const response = await aiRequest(answering(200), "https://ai.example.test", {
    method: "POST",
  });
  expect(response.status).toBe(200);
});

it("refuses a provider's redirect instead of following it", async () => {
  await expect(
    aiRequest(answering(302), "https://ai.example.test", { method: "POST" }),
  ).rejects.toThrow();
});
