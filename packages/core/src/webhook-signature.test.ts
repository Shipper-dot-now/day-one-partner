import { describe, expect, it } from "vitest";
import {
  newWebhookSecret,
  signWebhook,
  verifyWebhook,
} from "./webhook-signature.ts";

// The Standard Webhooks reference vector, as used by its libraries' tests.
const reference = {
  secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
  id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
  timestamp: 1614265330,
  body: '{"test": 2432232314}',
  signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
};
const at = new Date(reference.timestamp * 1000);

describe("webhook signatures", () => {
  it("match the Standard Webhooks reference vector", async () => {
    expect(await signWebhook(reference.secret, reference)).toBe(
      reference.signature,
    );
    expect(
      await verifyWebhook(reference.secret, { ...reference, now: at }),
    ).toBe(true);
  });

  it("verify a fresh secret's signature and refuse changed messages", async () => {
    const secret = newWebhookSecret();
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    const message = { id: "d1", timestamp: 1_700_000_000, body: '{"a":1}' };
    const signature = await signWebhook(secret, message);
    const now = new Date(message.timestamp * 1000);
    expect(await verifyWebhook(secret, { ...message, signature, now })).toBe(
      true,
    );
    expect(
      await verifyWebhook(secret, {
        ...message,
        body: '{"a":2}',
        signature,
        now,
      }),
    ).toBe(false);
    expect(
      await verifyWebhook(newWebhookSecret(), { ...message, signature, now }),
    ).toBe(false);
  });

  it("accepts any of several signatures and refuses stale timestamps", async () => {
    const message = { ...reference, now: at };
    expect(
      await verifyWebhook(reference.secret, {
        ...message,
        signature: `v1,bm90IGl0 ${reference.signature}`,
      }),
    ).toBe(true);
    expect(
      await verifyWebhook(reference.secret, {
        ...message,
        now: new Date(at.getTime() + 301_000),
      }),
    ).toBe(false);
  });
});
