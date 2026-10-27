import { spawn, spawnSync } from "node:child_process";

/** The test secret key from .env.local; never a live one. */
export function testKey(): string {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  if (!/^sk_test_/.test(key) || key.includes("replace_me")) {
    throw new Error(
      "Put your test-mode secret key (sk_test_…) in .env.local as STRIPE_SECRET_KEY first",
    );
  }
  return key;
}

// The Stripe CLI reads the key from its environment, so it never shows up
// in the process list.
const cliEnv = (key: string) => ({ ...process.env, STRIPE_API_KEY: key });

/**
 * The signing secret `stripe listen` signs forwarded events with. It stays
 * the same for this key, so it's set once in .env.local.
 */
export function listenSecret(key: string): string {
  const result = spawnSync("stripe", ["listen", "--print-secret"], {
    env: cliEnv(key),
    encoding: "utf8",
  });
  if (result.error) {
    throw new Error(
      "Install the Stripe CLI first: brew install stripe/stripe-cli/stripe",
    );
  }
  const secret = result.stdout.trim();
  if (!secret.startsWith("whsec_")) {
    throw new Error("The Stripe CLI didn't print a webhook secret");
  }
  return secret;
}

/**
 * Forwards our own account's events to the billing webhook, and events from
 * accounts that installed the app to the Stripe one, until stopped.
 */
export function listen(key: string, port: string): void {
  const api = `localhost:${port}`;
  const child = spawn(
    "stripe",
    [
      "listen",
      "--forward-to",
      `${api}/v1/webhooks/billing`,
      "--forward-connect-to",
      `${api}/v1/webhooks/stripe`,
    ],
    { env: cliEnv(key), stdio: "inherit" },
  );
  child.on("exit", (code) => {
    process.exitCode = code ?? 0;
  });
}
