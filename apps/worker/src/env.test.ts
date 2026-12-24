import { stripeInstall } from "@dop/stripe";
import { expect, it } from "vitest";
import { loadEnv } from "./env.ts";

const base = {
  DATABASE_URL: "postgres://localhost/worker",
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  STRIPE_SECRET_KEY: "sk_test_worker",
  WEB_URL: "http://localhost:3000",
};

it("requires the encryption key when email preview mode is enabled", () => {
  expect(() =>
    loadEnv({ DATABASE_URL: base.DATABASE_URL, EMAIL_TRANSPORT: "preview" }),
  ).toThrow("TOKEN_ENCRYPTION_KEY");
});

it("requires Encharge credentials and sender before a production worker starts", () => {
  expect(() => loadEnv({ ...base, NODE_ENV: "production" })).toThrow(
    "Set ENCHARGE_API_KEY",
  );
  expect(() =>
    loadEnv({ ...base, NODE_ENV: "production", ENCHARGE_API_KEY: "secret" }),
  ).toThrow("Set EMAIL_FROM_ADDRESS");
  expect(() =>
    loadEnv({ ...base, NODE_ENV: "production", EMAIL_TRANSPORT: "preview" }),
  ).toThrow("Production email requires Encharge");
  expect(
    loadEnv({
      ...base,
      NODE_ENV: "production",
      ENCHARGE_API_KEY: "secret",
      EMAIL_FROM_ADDRESS: "accounts@example.test",
    }).EMAIL_TRANSPORT,
  ).toBe("encharge");
});

it("requires the Stripe secret key that refreshes Stripe App tokens", () => {
  const { STRIPE_SECRET_KEY: _, ...withoutKey } = base;
  expect(() => loadEnv({ ...withoutKey, EMAIL_TRANSPORT: "preview" })).toThrow(
    "STRIPE_SECRET_KEY",
  );
});

it("supports an explicit local preview sink and rejects malformed sender addresses", () => {
  expect(loadEnv({ ...base, EMAIL_TRANSPORT: "preview" }).EMAIL_TRANSPORT).toBe(
    "preview",
  );
  expect(() =>
    loadEnv({
      ...base,
      ENCHARGE_API_KEY: "secret",
      EMAIL_FROM_ADDRESS: "not-an-address",
    }),
  ).toThrow("Invalid environment");
});

it("sends through SMTP once its server and sender are set, also in production", () => {
  const smtp = { ...base, NODE_ENV: "production", EMAIL_TRANSPORT: "smtp" };
  expect(() => loadEnv(smtp)).toThrow("Set SMTP_URL");
  expect(() =>
    loadEnv({ ...smtp, SMTP_URL: "https://mail.example.test" }),
  ).toThrow("An smtp:// or smtps:// URL");
  expect(
    loadEnv({
      ...smtp,
      SMTP_URL: "smtp://mail.example.test:587",
      EMAIL_FROM_ADDRESS: "accounts@example.test",
    }).SMTP_URL,
  ).toBe("smtp://mail.example.test:587");
});

it("keeps billing off on a self-hosted install", () => {
  const env = { ...base, EMAIL_TRANSPORT: "preview" };
  expect(loadEnv(env).SELF_HOSTED).toBe(false);
  expect(loadEnv({ ...env, SELF_HOSTED: "true" }).SELF_HOSTED).toBe(true);
  expect(() => loadEnv({ ...env, SELF_HOSTED: "yes" })).toThrow("SELF_HOSTED");
});

it("runs self-hosted without a Stripe key, in the mode STRIPE_MODE names", () => {
  const { STRIPE_SECRET_KEY: _, ...withoutKey } = base;
  const env = {
    ...withoutKey,
    EMAIL_TRANSPORT: "preview",
    SELF_HOSTED: "true",
  };
  const livemode = (extra: Record<string, string> = {}) =>
    stripeInstall(loadEnv({ ...env, ...extra })).livemode;
  expect(livemode()).toBe(false);
  expect(livemode({ STRIPE_SECRET_KEY: "" })).toBe(false);
  expect(livemode({ STRIPE_SECRET_KEY: "sk_test_replace_me" })).toBe(false);
  expect(livemode({ STRIPE_SECRET_KEY: "sk_live_x" })).toBe(true);
  expect(livemode({ STRIPE_MODE: "live" })).toBe(true);
  expect(() => livemode({ STRIPE_APP_ENABLED: "true" })).toThrow(
    "Set STRIPE_SECRET_KEY when STRIPE_APP_ENABLED=true",
  );
});

it("refuses a mode the Stripe key contradicts", () => {
  expect(() =>
    loadEnv({ ...base, EMAIL_TRANSPORT: "preview", STRIPE_MODE: "live" }),
  ).toThrow("STRIPE_MODE=live but STRIPE_SECRET_KEY is a test key");
});
