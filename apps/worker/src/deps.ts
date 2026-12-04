import { createIpHasher } from "@dop/core";
import { providerClients } from "@dop/providers";
import {
  billingConfig,
  createConnectionStore,
  createStripeAppOAuth,
  createStripeClient,
  createTokenCipher,
  isLiveKey,
} from "@dop/stripe";
import { createEmailTransport } from "./email.ts";
import type { Env } from "./env.ts";
import type { JobDeps } from "./jobs.ts";

/** What differs between hosts: how the database, logs and queue are reached. */
export type HostDeps = Pick<JobDeps, "db" | "logger" | "boss"> &
  Partial<Pick<JobDeps, "keySyncRest" | "emailTransport">>;

/** The jobs' dependencies from the worker's settings, on every host. */
export function jobDeps(env: Env, host: HostDeps): JobDeps {
  const cipher = createTokenCipher(env.TOKEN_ENCRYPTION_KEY);
  // Only token refresh is needed here, so no install link.
  const connections = createConnectionStore({
    db: host.db,
    cipher,
    oauth: createStripeAppOAuth({ secretKey: env.STRIPE_SECRET_KEY }),
  });
  return {
    ...host,
    emailTransport:
      host.emailTransport ?? createEmailTransport(env, host.logger),
    cipher,
    hashIp: createIpHasher(env.TOKEN_ENCRYPTION_KEY),
    webUrl: env.WEB_URL,
    livemode: isLiveKey(env.STRIPE_SECRET_KEY),
    // A self-hosted install never bills its workspaces.
    billing: env.SELF_HOSTED ? null : billingConfig(env),
    billingStripe: createStripeClient(env.STRIPE_SECRET_KEY),
    providerClients: providerClients(),
    stripeFor: async (connectionId) =>
      createStripeClient(await connections.credential(connectionId)),
  };
}
