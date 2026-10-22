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
