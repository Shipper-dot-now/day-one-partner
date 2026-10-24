import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { verifyCustomerToken } from "./customer-token.ts";

const SECRET = "dop_embed_test-secret-of-reasonable-length";
const NOW = new Date("2026-10-20T12:00:00Z");
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

function sign(
  claims: Record<string, unknown>,
  { secret = SECRET, lifetime = 600, alg = "HS256" } = {},
) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg })
    .setIssuedAt(seconds(NOW))
    .setExpirationTime(seconds(NOW) + lifetime)
    .sign(new TextEncoder().encode(secret));
}

const check = (token: string, now = NOW) =>
  verifyCustomerToken(token, { secret: SECRET, now });

describe("verifyCustomerToken", () => {
  it("reads the customer the company vouches for", async () => {
    const token = await sign({
      sub: "cus_123",
      email: "Jane@Example.com",
      name: "Jane Doe",
    });
    expect(await check(token)).toEqual({
      ok: true,
      customer: {
        externalId: "cus_123",
        email: "jane@example.com",
        name: "Jane Doe",
      },
    });
  });

  it("names the customer after their email when no name is given", async () => {
    const token = await sign({ sub: "1", email: "sam@example.com" });
    expect(await check(token)).toMatchObject({
      customer: { name: "sam" },
    });
  });

  it("refuses a token signed with another secret", async () => {
    const token = await sign(
      { sub: "1", email: "a@example.com" },
      { secret: "someone-elses-secret-of-similar-length" },
    );
    expect(await check(token)).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses an expired token", async () => {
    const token = await sign({ sub: "1", email: "a@example.com" });
    const later = new Date(NOW.getTime() + 20 * 60_000);
    expect(await check(token, later)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("refuses tokens that live longer than an hour", async () => {
    const token = await sign(
      { sub: "1", email: "a@example.com" },
      { lifetime: 24 * 3600 },
    );
    expect(await check(token)).toEqual({
      ok: false,
      reason: "too_long_lived",
    });
  });

  it.each([
    ["no customer id", { email: "a@example.com" }],
    ["no email", { sub: "1" }],
    ["a malformed email", { sub: "1", email: "not-an-email" }],
  ])("refuses a token with %s", async (_, claims) => {
    expect(await check(await sign(claims))).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("refuses garbage", async () => {
    expect(await check("not.a.jwt")).toEqual({ ok: false, reason: "invalid" });
  });
});
