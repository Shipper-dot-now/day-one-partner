import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import { confirmCheckout } from "../billing/checkout.ts";
import { BillingJson } from "../billing/json.ts";
import { billingStatus } from "../billing/status.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const ConfirmCheckout = z.object({
  sessionId: z.string().regex(/^cs_(test|live)_\w+$/, "A Checkout session id"),
});

/**
 * The owner back from Checkout: the card is read from Stripe at once, so
 * the workspace unlocks without waiting on Stripe's webhook.
 */
export function billingCheckoutRoutes(deps: AppDeps) {
  const { db, stripe, billing } = deps;
  const owners = requireWorkspace(db, ["owner"]);

  const confirm = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/billing/checkout/confirm",
    summary: "Record a finished Checkout as the owner comes back from it",
    middleware: [owners] as const,
    request: {
      params: WorkspaceParams,
      body: { content: json(ConfirmCheckout), required: true },
    },
    responses: {
      200: {
        description: "The workspace's billing",
        content: json(BillingJson),
      },
      ...workspaceErrors,
      403: errorResponse(
        "Role not allowed, or the billing country can't be billed (country_unavailable)",
      ),
      409: errorResponse(
        "Billing is off, or that Checkout isn't finished or isn't this workspace's",
      ),
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(confirm, async (c) => {
    if (!billing) return c.json({ error: "billing_off" }, 409);
    const workspace = c.get("workspace");
    const scope = { workspaceId: workspace.id, livemode: stripe.livemode };
    const confirmed = await confirmCheckout(db, stripe.client, {
      ...scope,
      sessionId: c.req.valid("json").sessionId,
      boss: deps.boss,
    });
    if (confirmed === "refused") {
      return c.json({ error: "country_unavailable" }, 403);
    }
    if (confirmed === "not_finished")
      return c.json({ error: "checkout_not_finished" }, 409);
    const result = await billingStatus(db, billing, {
      ...scope,
      now: new Date(),
      isOwner: true,
      visitorCountry: c.get("visitorCountry"),
    });
    return c.json(result, 200);
  });
}
