import type { PaymentProvider, ProviderConnection } from "@dop/db";
import { PADDLE_PERMISSIONS, POLAR_SCOPES } from "@dop/providers";
import { z } from "@hono/zod-openapi";

export const PaymentProviderName = z
  .enum(["paddle", "polar"])
  .openapi("PaymentProviderName");

export const ProviderConnectionJson = z
  .object({
    provider: PaymentProviderName,
    /** Paddle's seller id or Polar's organization id. */
    accountId: z.string(),
    accountName: z.string().nullable(),
    livemode: z.boolean(),
    status: z.enum(["active", "revoked"]),
    /** Why a revoked connection ended. */
    revocationReason: z.enum(["disconnected", "key_rejected"]).nullable(),
    connectedAt: z.iso.datetime(),
    /** When missed events were last checked for; null until the first check. */
    syncedAt: z.iso.datetime().nullable(),
  })
  .openapi("PaymentProviderConnection");

/** Where to create the key, and what it needs. */
export const ProviderSetupJson = z
  .object({
    provider: PaymentProviderName,
    /** Live keys in production; sandbox keys everywhere else. */
    livemode: z.boolean(),
    createKeyUrl: z.url(),
    permissions: z.array(z.string()),
  })
  .openapi("PaymentProviderSetup");

export const ProviderStatusJson = z
  .object({
    connection: ProviderConnectionJson.nullable(),
    setup: ProviderSetupJson,
  })
  .openapi("PaymentProviderStatus");

export function providerConnectionToJson(
  connection: ProviderConnection,
): z.infer<typeof ProviderConnectionJson> {
  return {
    provider: connection.provider,
    accountId: connection.accountId,
    accountName: connection.accountName,
    livemode: connection.livemode,
    status: connection.status,
    revocationReason: connection.revocationReason,
    connectedAt: connection.connectedAt.toISOString(),
    syncedAt: connection.syncedAt?.toISOString() ?? null,
  };
}

const KEY_PAGES = {
  paddle: {
    live: "https://vendors.paddle.com/settings/authentication",
    sandbox: "https://sandbox-vendors.paddle.com/settings/authentication",
  },
  polar: {
    live: "https://polar.sh/to/dashboard/settings/access-tokens",
    sandbox: "https://sandbox.polar.sh/to/dashboard/settings/access-tokens",
  },
};

export function providerSetup(
  provider: PaymentProvider,
  livemode: boolean,
): z.infer<typeof ProviderSetupJson> {
  return {
    provider,
    livemode,
    createKeyUrl: KEY_PAGES[provider][livemode ? "live" : "sandbox"],
    permissions: [
      ...(provider === "paddle" ? PADDLE_PERMISSIONS : POLAR_SCOPES),
    ],
  };
}
