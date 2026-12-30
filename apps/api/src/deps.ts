import { createIpHasher } from "@dop/core";
import { databaseRateLimiter } from "@dop/db";
import { createManagedPayouts } from "@dop/managed-payouts";
import { automaticPayoutsOffered } from "@dop/payouts";
import { providerClients } from "@dop/providers";
import {
  billingConfig,
  createConnectionStore,
  createOwnStripeClient,
  createStripeAppOAuth,
  createStripeClient,
  createTokenCipher,
  stripeInstall,
} from "@dop/stripe";
import { type AuthDeps, createAuth } from "./auth/auth.ts";
import { workspaceCreationOf } from "./auth/workspace-creation.ts";
import type { AppDeps } from "./context.ts";
import { createCustomHostnames } from "./custom-domains/cloudflare.ts";
import type { Env } from "./env.ts";
import { createStateSigner } from "./lib/signed-state.ts";
import { createMailer } from "./mailer.ts";

/** What differs between hosts: how the database, logs and files are reached. */
export type HostDeps = Pick<
  AppDeps,
  "logger" | "db" | "boss" | "checkDatabase" | "trackerSource" | "sightingGate"
> & {
  /** How this host reads MCP clients' metadata documents (CIMD). */
  fetchClientMetadata: AuthDeps["fetchClientMetadata"];
};

/** The app's dependencies from its settings, the same on every host. */
export function appDeps(env: Env, host: HostDeps): AppDeps {
  const install = stripeInstall(env);
  const oauth = createStripeAppOAuth(install);
  const cipher = createTokenCipher(env.TOKEN_ENCRYPTION_KEY);
  const rateLimiter = databaseRateLimiter(host.db);
  const workspaceCreation = workspaceCreationOf(env);
  const { fetchClientMetadata: _transport, ...hostDeps } = host;
  return {
    ...hostDeps,
    auth: createAuth({
      db: host.db,
      secret: env.BETTER_AUTH_SECRET,
      webUrl: env.WEB_URL,
      google:
        env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
          ? {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
            }
          : undefined,
      mailer: createMailer(host.boss),
      rateLimiter,
      // Tests sign in far faster than any person; everything else is limited.
      enforceRateLimits: env.NODE_ENV !== "test",
      logger: host.logger,
      turnstileSecretKey: env.TURNSTILE_SECRET_KEY,
      workspaceCreation,
      fetchClientMetadata: host.fetchClientMetadata,
    }),
    stateSigner: createStateSigner(env.BETTER_AUTH_SECRET),
    cipher,
    hashIp: createIpHasher(env.TOKEN_ENCRYPTION_KEY),
    credentialCipher: createTokenCipher(env.TOKEN_ENCRYPTION_KEY),
    urls: { web: env.WEB_URL },
    stripe: {
      client: createOwnStripeClient(install.secretKey),
      livemode: install.livemode,
      appEnabled: install.appEnabled,
      webhookSecret: install.webhookSecret ?? null,
      clientFor: createStripeClient,
      oauth,
      connections: createConnectionStore({ db: host.db, cipher, oauth }),
    },
    providers: {
      clients: providerClients(),
      webhookBaseUrl: env.WEBHOOK_BASE_URL ?? env.WEB_URL,
    },
    automaticPayouts: automaticPayoutsOffered(env.AUTOMATIC_PAYOUTS),
    managedPayouts:
      env.MANAGED_PAYOUTS === "on"
        ? createManagedPayouts({
            db: host.db,
            cipher,
            logger: host.logger,
            livemode: install.livemode,
            env: { MANAGED_PAYOUTS_SECRET_KEY: env.MANAGED_PAYOUTS_SECRET_KEY },
          })
        : null,
    customDomains: customDomainsOf(env),
    // A self-hosted install bills nobody and has no staff of ours.
    billing: env.SELF_HOSTED ? null : billingOf(env),
    staffEmails: env.SELF_HOSTED ? new Set<string>() : env.STAFF_EMAILS,
    proxySecret: env.PROXY_SECRET ?? null,
    onCloudflare: env.CLIENT_IP_SOURCE === "cloudflare",
    turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
    workspaceCreation,
    rateLimiter,
  };
}

/**
 * Billing is on with its webhook secret: subscriptions can't be followed
 * without it. env.ts asks for the secret whenever the env sets a price.
 */
function billingOf(settings: Env) {
  if (!settings.BILLING_WEBHOOK_SECRET) return null;
  return {
    defaults: billingConfig(settings),
    webhookSecret: settings.BILLING_WEBHOOK_SECRET,
  };
}

/** Companies' own domains are on once their Cloudflare zone is set up. */
function customDomainsOf(settings: Env): AppDeps["customDomains"] {
  const {
    CUSTOM_DOMAINS_ZONE_ID: zoneId,
    CUSTOM_DOMAINS_API_TOKEN: apiToken,
    CUSTOM_DOMAINS_CNAME_TARGET: cnameTarget,
    CUSTOM_DOMAINS_WORKER: worker,
  } = settings;
  if (!zoneId || !apiToken || !cnameTarget || !worker) return null;
  return {
    hostnames: createCustomHostnames({ zoneId, apiToken, worker }),
    cnameTarget: cnameTarget.toLowerCase(),
  };
}
