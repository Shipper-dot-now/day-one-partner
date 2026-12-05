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
