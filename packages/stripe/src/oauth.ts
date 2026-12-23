import { z } from "zod";

const TOKEN_URL = "https://api.stripe.com/v1/oauth/token";

/** Stripe Apps access tokens live for one hour. */
const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;

const TokenResponse = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  stripe_user_id: z.string().startsWith("acct_"),
  livemode: z.boolean(),
});

const ErrorResponse = z.object({
  error: z.string(),
  error_description: z.string().optional(),
});

export type StripeAppToken = {
  stripeAccountId: string;
  livemode: boolean;
  accessToken: string;
  /** Rolls on every refresh; the previous one stops working. */
  refreshToken: string;
  accessTokenExpiresAt: Date;
};

export class StripeOAuthError extends Error {
  readonly code: string;

  constructor(code: string, description: string | undefined) {
    super(`Stripe OAuth ${code}${description ? `: ${description}` : ""}`);
    this.name = "StripeOAuthError";
    this.code = code;
  }
}

/**
 * OAuth for our Stripe App (docs.stripe.com/stripe-apps/api-authentication/oauth).
 * Not the Connect OAuth endpoints the Stripe SDK wraps: Stripe Apps tokens
 * come from api.stripe.com, and work on accounts already attached to another
 * Connect platform.
 */
export function createStripeAppOAuth(config: {
  /**
   * Our app developer account's secret key, in the same mode as the install
   * link. A self-hosted install without its own Stripe App has none.
   */
  secretKey: string | undefined;
  /**
   * The install link from the app's settings (or External test tab). Only
   * starting an install needs it; refreshing tokens (the worker) doesn't.
   */
  installUrl?: string | undefined;
  fetchFn?: typeof fetch;
  now?: () => Date;
}) {
  const {
    secretKey,
    installUrl,
    fetchFn = fetch,
    now = () => new Date(),
  } = config;

  async function requestToken(
    params: Record<string, string>,
  ): Promise<StripeAppToken> {
    if (!secretKey) {
      throw new StripeOAuthError(
        "not_configured",
        "set STRIPE_SECRET_KEY to use a Stripe App",
      );
    }
    const response = await fetchFn(TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(params),
    });
    const body: unknown = await response.json();
    if (!response.ok) {
      const error = ErrorResponse.safeParse(body);
      throw new StripeOAuthError(
        error.success ? error.data.error : `http_${response.status}`,
        error.success ? error.data.error_description : undefined,
      );
    }
    const token = TokenResponse.parse(body);
    return {
      stripeAccountId: token.stripe_user_id,
      livemode: token.livemode,
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      accessTokenExpiresAt: new Date(now().getTime() + ACCESS_TOKEN_TTL_MS),
    };
  }

  return {
    /** Where to send a user to install the app on their Stripe account. */
    authorizeUrl({
      state,
      redirectUri,
    }: {
      state: string;
      redirectUri: string;
    }): string {
      if (!installUrl)
        throw new Error("The Stripe App install link isn't configured");
      const url = new URL(installUrl);
      url.searchParams.set("state", state);
      url.searchParams.set("redirect_uri", redirectUri);
      return url.toString();
    },

    /** Codes are single-use and expire after five minutes. */
    exchangeCode: (code: string) =>
      requestToken({ grant_type: "authorization_code", code }),

    refresh: (refreshToken: string) =>
      requestToken({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
  };
}

export type StripeAppOAuth = ReturnType<typeof createStripeAppOAuth>;
