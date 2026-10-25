import type { StripeConnection } from "@dop/db";
import { createKeyUrl, KEY_PERMISSIONS } from "@dop/stripe";
import { z } from "@hono/zod-openapi";

export const ConnectionJson = z
  .object({
    stripeAccountId: z.string(),
    livemode: z.boolean(),
    method: z.enum(["app", "restricted_key"]),
    status: z.enum(["active", "revoked"]),
    /** Why a revoked connection ended. */
    revocationReason: z
      .enum(["disconnected", "uninstalled", "key_rejected", "token_rejected"])
      .nullable(),
    connectedAt: z.iso.datetime(),
  })
  .openapi("StripeConnection");

/** How to create the restricted key the dashboard asks for. */
export const KeySetupJson = z
  .object({
    /** Live keys in production; test keys everywhere else. */
    livemode: z.boolean(),
    createKeyUrl: z.url(),
    permissions: z.array(z.object({ label: z.string(), why: z.string() })),
  })
  .openapi("StripeKeySetup");

export function connectionToJson(
  connection: StripeConnection,
): z.infer<typeof ConnectionJson> {
  return {
    stripeAccountId: connection.stripeAccountId,
    livemode: connection.livemode,
    method: connection.method,
    status: connection.status,
    revocationReason: connection.revocationReason,
    connectedAt: connection.connectedAt.toISOString(),
  };
}

export function keySetup(livemode: boolean): z.infer<typeof KeySetupJson> {
  return {
    livemode,
    createKeyUrl: createKeyUrl(livemode),
    permissions: KEY_PERMISSIONS.map(({ label, why }) => ({ label, why })),
  };
}
