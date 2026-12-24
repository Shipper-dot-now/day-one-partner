import { expect, it } from "vitest";
import { loadEnv } from "../env.ts";
import { workspaceCreationOf } from "./workspace-creation.ts";

const base = {
  DATABASE_URL: "postgres://localhost/app",
  WEB_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: "a-secret-that-is-at-least-32-characters",
  TOKEN_ENCRYPTION_KEY: "key",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  STRIPE_APP_INSTALL_URL: "https://marketplace.stripe.com/oauth/v2/x",
};
const ruleOf = (settings: Record<string, string>) =>
  workspaceCreationOf(loadEnv({ ...base, ...settings }));

it("is open when hosted and first-only when self-hosted, unless set", () => {
  expect(ruleOf({})).toEqual({ mode: "open" });
  expect(ruleOf({ WORKSPACE_CREATION: "" })).toEqual({ mode: "open" });
  expect(ruleOf({ SELF_HOSTED: "true" })).toEqual({ mode: "first-only" });
  expect(ruleOf({ SELF_HOSTED: "true", WORKSPACE_CREATION: "open" })).toEqual({
    mode: "open",
  });
  expect(ruleOf({ WORKSPACE_CREATION: "first-only" })).toEqual({
    mode: "first-only",
  });
});

it("reads the allowlist, whatever its case and spacing", () => {
  expect(
    ruleOf({
      WORKSPACE_CREATION: "allowlist",
      WORKSPACE_CREATION_ALLOWLIST: " Ada@Example.com, bob@example.com ,",
    }),
  ).toEqual({
    mode: "allowlist",
    emails: new Set(["ada@example.com", "bob@example.com"]),
  });
});

it("refuses an empty or malformed allowlist, and an unknown mode", () => {
  expect(() => ruleOf({ WORKSPACE_CREATION: "allowlist" })).toThrow(
    "WORKSPACE_CREATION_ALLOWLIST",
  );
  expect(() =>
    ruleOf({
      WORKSPACE_CREATION: "allowlist",
      WORKSPACE_CREATION_ALLOWLIST: "not-an-email",
    }),
  ).toThrow("WORKSPACE_CREATION_ALLOWLIST lists email addresses");
  expect(() => ruleOf({ WORKSPACE_CREATION: "closed" })).toThrow(
    "WORKSPACE_CREATION",
  );
});
