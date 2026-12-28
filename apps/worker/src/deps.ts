import { createIpHasher } from "@dop/core";
import { automaticPayoutsOffered } from "@dop/payouts";
import { providerClients } from "@dop/providers";
import {
  billingConfig,
  createConnectionStore,
  createOwnStripeClient,
  createPatientStripeClient,
  createStripeAppOAuth,
  createTokenCipher,
  stripeInstall,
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
  const install = stripeInstall(env);
  // Only token refresh is needed here, so no install link.
  const connections = createConnectionStore({
    db: host.db,
    cipher,
    oauth: createStripeAppOAuth({ secretKey: install.secretKey }),
  });
  return {
    ...host,
    emailTransport:
      host.emailTransport ?? createEmailTransport(env, host.logger),
    cipher,
    hashIp: createIpHasher(env.TOKEN_ENCRYPTION_KEY),
    webUrl: env.WEB_URL,
    livemode: install.livemode,
    // A self-hosted install never bills its workspaces.
    billing: env.SELF_HOSTED ? null : billingConfig(env),
    billingStripe: createOwnStripeClient(install.secretKey),
    automaticPayouts: automaticPayoutsOffered(env.AUTOMATIC_PAYOUTS),
    providerClients: providerClients(),
    stripeFor: async (connectionId) =>
      createPatientStripeClient(await connections.credential(connectionId)),
  };
}
