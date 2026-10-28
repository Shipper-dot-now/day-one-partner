import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { ensureStagingBranch } from "./neon.ts";
import { ask, askHidden, gh, say } from "./prompt.ts";

// `phase run "pnpm deploy:preview-setup"`: everything PR previews need.
// Writes tooling/deploy/.env.preview from the local test-mode settings
// (Phase and .env.local: Stripe in test mode, email), makes sure Neon has
// a `staging` branch to fork, and saves NEON_PROJECT_ID, NEON_API_KEY and
// ENV_PREVIEW to GitHub. Safe to run again: existing secrets are kept.

const FILE = new URL("../.env.preview", import.meta.url);
/** Previews have no Stripe webhooks: each lives at its own address. */
const NO_WEBHOOK = "whsec_previews_have_no_webhooks";

const random = (bytes: number) => randomBytes(bytes).toString("base64");

/** The settings from the local test setup that previews share. */
function fromLocal(): Record<string, string> {
  const env = process.env;
  const key = env.STRIPE_SECRET_KEY ?? "";
  // Without Phase, only .env.local's placeholders are here.
  const missing = [
    !key.startsWith("sk_test_") || key.includes("replace_me")
      ? "STRIPE_SECRET_KEY (test mode)"
      : null,
    env.ENCHARGE_API_KEY ? null : "ENCHARGE_API_KEY",
    env.EMAIL_FROM_ADDRESS ? null : "EMAIL_FROM_ADDRESS",
  ].filter((name) => name !== null);
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.join(", ")}. Run it through Phase, which has them: phase run "pnpm deploy:preview-setup"`,
    );
  }
  const copy = (name: string) => env[name] ?? "";
  return {
    STRIPE_SECRET_KEY: key,
    STRIPE_APP_INSTALL_URL: copy("STRIPE_APP_INSTALL_URL"),
    BILLING_PRICE_ID: copy("BILLING_PRICE_ID"),
    BILLING_MODEL: copy("BILLING_MODEL"),
    BILLING_FREE_UP_TO_USD: copy("BILLING_FREE_UP_TO_USD"),
    BILLING_RATE_PERCENT: copy("BILLING_RATE_PERCENT"),
    BILLING_MONTHLY_FEE_USD: copy("BILLING_MONTHLY_FEE_USD"),
    BILLING_USAGE_BASIS: copy("BILLING_USAGE_BASIS"),
    ENCHARGE_API_KEY: copy("ENCHARGE_API_KEY"),
    EMAIL_FROM_ADDRESS: copy("EMAIL_FROM_ADDRESS"),
    EMAIL_FROM_NAME: env.EMAIL_FROM_NAME || "Day One Partner",
  };
}

/** The current .env.preview's values, so a second run keeps its secrets. */
function existing(): Record<string, string | undefined> {
  return existsSync(FILE) ? parseEnv(readFileSync(FILE, "utf8")) : {};
}

async function askWithDefault(question: string, fallback: string) {
  const answer = await ask(`${question}${fallback ? ` [${fallback}]` : ""}: `);
  return answer || fallback;
}

/** Writes .env.preview and returns its contents, for ENV_PREVIEW. */
async function writePreviewEnv(): Promise<string> {
  const before = existing();
  const local = fromLocal();
  const subdomain = await askWithDefault(
    "Workers subdomain (Cloudflare → Workers & Pages → your subdomain)",
    before.WORKERS_SUBDOMAIN ?? "dayonepartner.workers.dev",
  );
  const emails = await askWithDefault(
    "Who can open previews and change billing terms (comma-separated emails)",
    before.ACCESS_ALLOWED_EMAILS ?? "",
  );
  if (!emails) throw new Error("At least one email is needed");
  const values: Record<string, string> = {
    WORKERS_SUBDOMAIN: subdomain,
    LOG_LEVEL: "info",
    TOKEN_ENCRYPTION_KEY: before.TOKEN_ENCRYPTION_KEY || random(32),
    BETTER_AUTH_SECRET: before.BETTER_AUTH_SECRET || random(48),
    ...local,
    STRIPE_WEBHOOK_SECRET: NO_WEBHOOK,
    BILLING_WEBHOOK_SECRET: NO_WEBHOOK,
    STAFF_EMAILS: emails,
    ACCESS_ALLOWED_EMAILS: emails,
  };
  const body = [
    "# PR previews' settings, written by pnpm deploy:preview-setup; GitHub's",
    "# ENV_PREVIEW holds the same. DATABASE_URL_DIRECT is each PR's own branch.",
    ...Object.entries(values).map(([name, value]) => `${name}=${value}`),
    "",
  ].join("\n");
  writeFileSync(FILE, body);
  return body;
}

async function main(): Promise<void> {
  const env = await writePreviewEnv();
  say("✓ tooling/deploy/.env.preview written");

  const projectId = await ask("Neon project ID (Neon → project → Settings): ");
  const neonKey = await askHidden(
    "Neon API key (Neon → Account settings → API keys): ",
  );
  const staging = await ensureStagingBranch(neonKey, projectId);
  say(
    staging === "created"
      ? "✓ Neon branch staging created (tables only, no data)"
      : "✓ Neon branch staging already there",
  );

  gh(["variable", "set", "NEON_PROJECT_ID", "--body", projectId]);
  gh(["secret", "set", "NEON_API_KEY"], neonKey);
  gh(["secret", "set", "ENV_PREVIEW"], env);
  say("✓ Saved to GitHub: NEON_PROJECT_ID, NEON_API_KEY, ENV_PREVIEW");
  say("\nLast step, once: pnpm deploy:access (the login in front of previews)");
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
