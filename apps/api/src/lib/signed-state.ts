import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const Expiry = z.object({ exp: z.number() });

/**
 * Short-lived, tamper-proof values to round-trip through a third party, such
 * as OAuth `state`: the payload travels in the clear but carries an HMAC and
 * an expiry, so nothing has to be stored to verify it on the way back.
 */
export function createStateSigner(
  secret: string,
  now: () => number = Date.now,
) {
  const mac = (data: string) =>
    createHmac("sha256", secret).update(data).digest("base64url");

  return {
    sign(payload: Record<string, unknown>, ttlSeconds: number): string {
      const data = Buffer.from(
        JSON.stringify({
          ...payload,
          nonce: randomBytes(16).toString("base64url"),
          exp: Math.floor(now() / 1000) + ttlSeconds,
        }),
      ).toString("base64url");
      return `${data}.${mac(data)}`;
    },

    /** The payload if the signature is valid and unexpired, otherwise null. */
    verify<T>(token: string, schema: z.ZodType<T>): T | null {
      const [data, signature] = token.split(".");
      if (!data || !signature) return null;

      const expected = Buffer.from(mac(data));
      const actual = Buffer.from(signature);
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      ) {
        return null;
      }

      let decoded: unknown;
      try {
        decoded = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
      } catch {
        return null;
      }
      const expiry = Expiry.safeParse(decoded);
      if (!expiry.success || expiry.data.exp * 1000 < now()) return null;

      const parsed = schema.safeParse(decoded);
      return parsed.success ? parsed.data : null;
    },
  };
}

export type StateSigner = ReturnType<typeof createStateSigner>;
