import { expect, it } from "vitest";
import { loadEnv } from "./env.ts";

const base = { DATABASE_URL: "postgres://localhost/worker" };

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
