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
});
