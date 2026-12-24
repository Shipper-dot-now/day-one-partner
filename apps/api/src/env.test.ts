import { stripeInstall } from "@dop/stripe";
import { describe, expect, it } from "vitest";
import { loadEnv } from "./env.ts";

const base = {
  DATABASE_URL: "postgres://localhost/app",
  WEB_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: "a-secret-that-is-at-least-32-characters",
  TOKEN_ENCRYPTION_KEY: "key",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  STRIPE_APP_INSTALL_URL: "https://marketplace.stripe.com/oauth/v2/x",
};

describe("loadEnv", () => {
  it("runs without Google sign-in", () => {
    expect(loadEnv(base).GOOGLE_CLIENT_ID).toBeUndefined();
  });

  it("accepts a complete Google client", () => {
    const env = loadEnv({
      ...base,
      GOOGLE_CLIENT_ID: "id",
      GOOGLE_CLIENT_SECRET: "secret",
    });
    expect(env.GOOGLE_CLIENT_ID).toBe("id");
  });

  it("treats cleared Google variables as unset", () => {
    const env = loadEnv({
      ...base,
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    });
    expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
  });

  it("fails fast on half a Google client", () => {
    expect(() => loadEnv({ ...base, GOOGLE_CLIENT_ID: "id" })).toThrow(
      /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/,
    );
  });

  it("runs without Turnstile, and fails fast on half of it", () => {
    expect(loadEnv(base).TURNSTILE_SITE_KEY).toBeUndefined();
    expect(() => loadEnv({ ...base, TURNSTILE_SITE_KEY: "site" })).toThrow(
      /TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY/,
    );
  });

  it("reads staff emails case-insensitively, and none by default", () => {
    expect(loadEnv(base).STAFF_EMAILS.size).toBe(0);
    const env = loadEnv({
      ...base,
      STAFF_EMAILS: " Ada@Example.com, bob@example.com ,",
    });
    expect([...env.STAFF_EMAILS]).toEqual([
      "ada@example.com",
      "bob@example.com",
    ]);
  });

  it("fails fast on a staff entry that isn't an email", () => {
    expect(() => loadEnv({ ...base, STAFF_EMAILS: "ada" })).toThrow(
      /STAFF_EMAILS/,
    );
  });

  it("keeps only the dashboard's origin, whatever the trailing slash", () => {
    expect(
      loadEnv({ ...base, WEB_URL: "https://app.example.com/" }).WEB_URL,
    ).toBe("https://app.example.com");
  });

  it("needs the proxy secret in production", () => {
    expect(() => loadEnv({ ...base, NODE_ENV: "production" })).toThrow(
      /PROXY_SECRET/,
    );
    const env = loadEnv({
      ...base,
      NODE_ENV: "production",
      PROXY_SECRET: "a-proxy-secret-of-at-least-32-chars",
    });
    expect(env.PROXY_SECRET).toBe("a-proxy-secret-of-at-least-32-chars");
  });

  it("marks a self-hosted install, where billing settings can't turn billing on", () => {
    expect(loadEnv(base).SELF_HOSTED).toBe(false);
    const priced = { ...base, BILLING_PRICE_ID: "price_1" };
    expect(() => loadEnv(priced)).toThrow(/BILLING_WEBHOOK_SECRET/);
    expect(loadEnv({ ...priced, SELF_HOSTED: "true" }).SELF_HOSTED).toBe(true);
    expect(() => loadEnv({ ...base, SELF_HOSTED: "1" })).toThrow(/SELF_HOSTED/);
  });
});

describe("Stripe settings", () => {
  const {
    STRIPE_SECRET_KEY: _key,
    STRIPE_WEBHOOK_SECRET: _webhook,
    STRIPE_APP_INSTALL_URL: _install,
    ...noStripe
  } = base;
  const selfHosted = { ...noStripe, SELF_HOSTED: "true" };

  it("needs all three on the hosted service, with the app on", () => {
    for (const name of [
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "STRIPE_APP_INSTALL_URL",
    ]) {
      expect(() => loadEnv({ ...base, [name]: undefined })).toThrow(name);
      expect(() => loadEnv({ ...base, [name]: "" })).toThrow(name);
    }
    expect(stripeInstall(loadEnv(base))).toMatchObject({
      appEnabled: true,
      livemode: false,
      secretKey: "sk_test_x",
    });
  });

  it("boots self-hosted without any, in test mode with the app off", () => {
    const blank = {
      ...selfHosted,
      STRIPE_SECRET_KEY: "",
      STRIPE_WEBHOOK_SECRET: "",
      STRIPE_APP_INSTALL_URL: "",
      STRIPE_MODE: "",
      STRIPE_APP_ENABLED: "",
    };
    for (const source of [selfHosted, blank]) {
      expect(stripeInstall(loadEnv(source))).toEqual({
        appEnabled: false,
        livemode: false,
        secretKey: undefined,
        webhookSecret: undefined,
        installUrl: undefined,
      });
    }
  });

  it("takes the mode from STRIPE_MODE, else from the key", () => {
    const livemode = (extra: Record<string, string>) =>
      stripeInstall(loadEnv({ ...selfHosted, ...extra })).livemode;
    expect(livemode({ STRIPE_MODE: "live" })).toBe(true);
    expect(livemode({ STRIPE_MODE: "test" })).toBe(false);
    expect(livemode({ STRIPE_SECRET_KEY: "sk_live_x" })).toBe(true);
    expect(
      livemode({ STRIPE_SECRET_KEY: "sk_live_x", STRIPE_MODE: "live" }),
    ).toBe(true);
    expect(() => livemode({ STRIPE_MODE: "production" })).toThrow(
      /STRIPE_MODE/,
    );
  });

  it("refuses a mode the key contradicts, hosted or not", () => {
    expect(() => loadEnv({ ...base, STRIPE_MODE: "live" })).toThrow(
      /STRIPE_MODE=live but STRIPE_SECRET_KEY is a test key/,
    );
    expect(() =>
      loadEnv({
        ...selfHosted,
        STRIPE_SECRET_KEY: "rk_live_x",
        STRIPE_MODE: "test",
      }),
    ).toThrow(/STRIPE_MODE=test but STRIPE_SECRET_KEY is a live key/);
  });

  it("needs all three for a self-hosted install's own Stripe App", () => {
    expect(() =>
      loadEnv({ ...selfHosted, STRIPE_APP_ENABLED: "true" }),
    ).toThrow(/Set STRIPE_WEBHOOK_SECRET when STRIPE_APP_ENABLED=true/);
    const env = loadEnv({
      ...base,
      SELF_HOSTED: "true",
      STRIPE_APP_ENABLED: "true",
    });
    expect(stripeInstall(env).appEnabled).toBe(true);
  });

  it("still boots an install that carries the old placeholders", () => {
    const old = {
      ...selfHosted,
      STRIPE_SECRET_KEY: "sk_test_replace_me",
      STRIPE_WEBHOOK_SECRET: "whsec_replace_me",
      STRIPE_APP_INSTALL_URL:
        "https://marketplace.stripe.com/oauth/v2/authorize?client_id=ca_replace_me",
    };
    expect(stripeInstall(loadEnv(old))).toMatchObject({
      appEnabled: false,
      livemode: false,
      secretKey: undefined,
    });
    expect(
      stripeInstall(loadEnv({ ...old, STRIPE_MODE: "live" })).livemode,
    ).toBe(true);
    expect(() => loadEnv({ ...old, STRIPE_APP_ENABLED: "true" })).toThrow(
      /Set STRIPE_SECRET_KEY/,
    );
  });
});
