import { errors, jwtVerify } from "jose";
import { z } from "zod";

/**
 * Tokens may live this long at most: the company mints a fresh one each
 * time its page loads, so a leaked one is useless soon after.
 */
const MAX_LIFETIME_SECONDS = 60 * 60;
/** Leeway for clocks that disagree a little. */
const CLOCK_TOLERANCE_SECONDS = 60;

const Claims = z.object({
  /** The customer's id in the company's app. */
  sub: z.string().trim().min(1).max(200),
  email: z.email().max(254),
  name: z.string().trim().max(100).optional(),
  exp: z.number(),
});

export type Customer = { externalId: string; email: string; name: string };

export type CustomerTokenResult =
  | { ok: true; customer: Customer }
  | { ok: false; reason: "invalid" | "expired" | "too_long_lived" };

/**
 * Checks a token the company's server signed (HS256 JWT with the program's
 * embed secret) and reads which customer it vouches for.
 */
export async function verifyCustomerToken(
  token: string,
  { secret, now }: { secret: string; now: Date },
): Promise<CustomerTokenResult> {
  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
      requiredClaims: ["exp", "sub"],
      currentDate: now,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    }));
  } catch (error) {
    if (error instanceof errors.JWTExpired)
      return { ok: false, reason: "expired" };
    return { ok: false, reason: "invalid" };
  }
  const claims = Claims.safeParse(payload);
  if (!claims.success) return { ok: false, reason: "invalid" };
  const nowSeconds = now.getTime() / 1000;
  if (
    claims.data.exp - nowSeconds >
    MAX_LIFETIME_SECONDS + CLOCK_TOLERANCE_SECONDS
  ) {
    return { ok: false, reason: "too_long_lived" };
  }
  const email = claims.data.email.toLowerCase();
  return {
    ok: true,
    customer: {
      externalId: claims.data.sub,
      email,
      name: claims.data.name || email.split("@")[0] || "Promoter",
    },
  };
}
