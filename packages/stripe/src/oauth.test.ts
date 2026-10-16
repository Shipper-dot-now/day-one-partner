import { describe, expect, it } from "vitest";
import { createStripeAppOAuth, StripeOAuthError } from "./oauth.ts";

const NOW = new Date("2026-10-13T12:00:00Z");

function fakeStripe(status: number, body: unknown) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchFn: typeof fetch = (url, init) => {
    requests.push({ url: String(url), init: init ?? {} });
    return Promise.resolve(Response.json(body, { status }));
  };
  const oauth = createStripeAppOAuth({
    secretKey: "sk_test_123",
    installUrl:
      "https://marketplace.stripe.com/oauth/v2/authorize?client_id=ca_abc",
    fetchFn,
    now: () => NOW,
  });
  return { oauth, requests };
}

const tokenBody = {
  access_token: "access_1",
  refresh_token: "refresh_1",
  stripe_user_id: "acct_123",
  livemode: false,
  token_type: "bearer",
  scope: "stripe_apps",
};

describe("createStripeAppOAuth", () => {
  it("builds the install link from the app's link, adding state and redirect", () => {
    const { oauth } = fakeStripe(200, tokenBody);
    const url = new URL(
      oauth.authorizeUrl({
        state: "signed-state",
        redirectUri: "https://api.example.com/v1/stripe/oauth/callback",
      }),
    );
    expect(url.origin + url.pathname).toBe(
      "https://marketplace.stripe.com/oauth/v2/authorize",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "ca_abc",
      state: "signed-state",
      redirect_uri: "https://api.example.com/v1/stripe/oauth/callback",
    });
  });

  it("exchanges a code at the Stripe Apps token endpoint with our secret key", async () => {
    const { oauth, requests } = fakeStripe(200, tokenBody);

    const token = await oauth.exchangeCode("ac_123");

    expect(requests[0]?.url).toBe("https://api.stripe.com/v1/oauth/token");
    expect(requests[0]?.init.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from("sk_test_123:").toString("base64")}`,
    });
    expect(String(requests[0]?.init.body)).toBe(
      "grant_type=authorization_code&code=ac_123",
    );
    expect(token).toEqual({
      stripeAccountId: "acct_123",
      livemode: false,
      accessToken: "access_1",
      refreshToken: "refresh_1",
      accessTokenExpiresAt: new Date("2026-10-13T13:00:00Z"),
    });
  });

  it("refreshes with the refresh_token grant", async () => {
    const { oauth, requests } = fakeStripe(200, tokenBody);
    await oauth.refresh("refresh_0");
    expect(String(requests[0]?.init.body)).toBe(
      "grant_type=refresh_token&refresh_token=refresh_0",
    );
  });

  it("surfaces Stripe's OAuth error code", async () => {
    const { oauth } = fakeStripe(400, {
      error: "invalid_grant",
      error_description: "Authorization code expired",
    });
    const failure = oauth.exchangeCode("ac_old");
    await expect(failure).rejects.toBeInstanceOf(StripeOAuthError);
    await expect(failure).rejects.toMatchObject({ code: "invalid_grant" });
  });
});
