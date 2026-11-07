import { createEnchargeTransport } from "@dop/email";
import { sourceRequest } from "@dop/migrations/connectors";
import { expect, it } from "vitest";
import { postWebhook } from "./webhooks/deliver.ts";

// Outbound requests built in Cloudflare's runtime, without the network:
// constructing the Request applies fetch's own option checks, which Node
// doesn't (workerd refuses `redirect: "error"`, for one).
const answering =
  (status: number, body: unknown = {}): typeof fetch =>
  (input, init) =>
    Promise.resolve(new Request(input, init)).then(() =>
      Response.json(body, { status }),
    );

const source = (fetch: typeof globalThis.fetch) =>
  sourceRequest({
    source: "rewardful",
    credentials: { apiKey: "source-key" },
    signal: new AbortController().signal,
    fetch,
  });

it("reads a source API page", async () => {
  await expect(
    source(answering(200, { data: [] }))("/campaigns"),
  ).resolves.toMatchObject({ body: { data: [] } });
});

it("refuses a source API redirect instead of following it", async () => {
  await expect(source(answering(302))("/campaigns")).rejects.toThrow(
    "(HTTP 302)",
  );
});

it("sends an email", async () => {
  const transport = createEnchargeTransport({
    apiKey: "encharge-key",
    from: { email: "hello@example.test", name: "Day One Partner" },
    fetchFn: answering(200),
  });
  await expect(
    transport.send({
      to: "owner@example.test",
      subject: "Hello",
      html: "<p>Hello</p>",
      text: "Hello",
    }),
  ).resolves.toBeUndefined();
});

it("posts a signed webhook and refuses to follow its redirect", async () => {
  const target = {
    url: "https://hooks.example.com/in",
    secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
    delivery: { id: crypto.randomUUID(), payload: { type: "webhook.test" } },
  };
  const signal = new AbortController().signal;
  await expect(postWebhook(answering(200), target, signal)).resolves.toEqual({
    ok: true,
    status: 200,
  });
  await expect(
    postWebhook(answering(302), target, signal),
  ).resolves.toMatchObject({ ok: false, status: 302, retry: false });
});
