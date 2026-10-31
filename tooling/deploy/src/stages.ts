import { fileURLToPath } from "node:url";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

/**
 * The stage that owns the live resources: unsuffixed names, the custom
 * domain, and retained on destroy. Every other stage (`staging`, `pr-<n>`)
 * gets its own suffixed copy of everything.
 */
export const PRODUCTION = "production";

export const isProduction = (stage: string) => stage === PRODUCTION;

/**
 * A resource's name in a stage. Worker, queue, KV and Hyperdrive names are
 * account-wide, so the suffix is what keeps stages from sharing one.
 */
export const nameFor = (base: string, stage: string) =>
  isProduction(stage) ? base : `${base}-${stage}`;

/**
 * Every PR preview's dashboard hostname, and nothing else: the one
 * Cloudflare Access gate (access.run.ts) covers them all. Staging
 * (`dop-web-staging`) is public, in Stripe test mode only, so the whole
 * flow can be tested from outside: webhooks, tracking, affiliates, agents.
 * Production's dashboard serves only its custom domain, so it never matches.
 */
export const previewHostnames = (subdomain: string) =>
  `dop-web-pr-*.${subdomain}`;

/** The account's workers.dev subdomain, e.g. `dayonepartner.workers.dev`. */
export const workersSubdomain = Effect.gen(function* () {
  const subdomain = (yield* Config.String("WORKERS_SUBDOMAIN")).trim();
  if (!subdomain.endsWith(".workers.dev")) {
    return yield* Effect.die(
      new Error(
        "Set WORKERS_SUBDOMAIN to the account's workers.dev subdomain (Workers & Pages → your subdomain), e.g. dayonepartner.workers.dev",
      ),
    );
  }
  return subdomain;
});

export const STAGING = "staging";

/**
 * The domain a stage's dashboard serves instead of workers.dev, from its
 * `APP_DOMAIN`: required for production, optional for staging (e.g.
 * staging.example.com), never for previews.
 */
export const customDomain = (stage: string) =>
  Effect.gen(function* () {
    if (isProduction(stage)) return yield* Config.String("APP_DOMAIN");
    if (stage !== STAGING) return undefined;
    const domain = yield* Config.String("APP_DOMAIN").pipe(
      Config.withDefault(""),
    );
    return domain.trim() || undefined;
  });

/**
 * The dashboard's address in a stage, which is also the public address of
 * the whole app: the API's paths are served on it too.
 */
export const dashboardUrl = (stage: string) =>
  Effect.gen(function* () {
    const domain = yield* customDomain(stage);
    if (domain) return `https://${domain}`;
    return `https://${nameFor("dop-web", stage)}.${yield* workersSubdomain}`;
  });

/** A path in the repository, from this package. */
export const repoPath = (path: string) =>
  fileURLToPath(new URL(`../../../${path}`, import.meta.url));
