import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import { openPortal, startCheckout } from "../billing/checkout.ts";
import { BillingJson } from "../billing/json.ts";
import { billingStatus, termsNow } from "../billing/status.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const Redirect = z.object({ url: z.url() });
const CheckoutQuery = z.object({
  /**
   * Where Stripe sends the owner back: Billing settings (default), or the
   * workspace, after adding a card from its lock screen.
   */
  returnTo: z.enum(["billing", "workspace"]).optional(),
});

/** The workspace's plan with us: usage, subscribing and managing it. */
export function billingRoutes(deps: AppDeps) {
  const { db, stripe, billing } = deps;
  const anyone = requireWorkspace(db, ["owner", "admin", "member"]);
  const owners = requireWorkspace(db, ["owner"]);

  const status = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/billing",
    summary: "The workspace's plan and this month's usage",
    middleware: [anyone] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: { description: "Billing status", content: json(BillingJson) },
      ...workspaceErrors,
    },
  });

  const checkout = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/billing/checkout",
    summary: "Start subscribing the workspace; returns Stripe Checkout",
    middleware: [owners] as const,
    request: { params: WorkspaceParams, query: CheckoutQuery },
    responses: {
      200: { description: "Where to send the owner", content: json(Redirect) },
      ...workspaceErrors,
      409: errorResponse(
        "Billing is off on this install, or the workspace is already subscribed",
      ),
    },
  });

  const portal = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/billing/portal",
    summary: "Open Stripe's billing portal for the workspace",
    middleware: [owners] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: { description: "Where to send the owner", content: json(Redirect) },
      ...workspaceErrors,
      409: errorResponse("Billing is off, or the workspace never subscribed"),
    },
  });

  const returnUrl = (workspaceId: string, to = "billing") =>
    new URL(
      to === "workspace"
        ? `/workspaces/${workspaceId}`
        : `/workspaces/${workspaceId}/settings/billing`,
      deps.urls.web,
    ).href;

  return new OpenAPIHono<AppEnv>()
    .openapi(status, async (c) => {
      const workspace = c.get("workspace");
      const result = await billingStatus(db, billing, {
        workspaceId: workspace.id,
        livemode: stripe.livemode,
        now: new Date(),
        isOwner: workspace.roles.includes("owner"),
      });
      return c.json(result, 200);
    })
    .openapi(checkout, async (c) => {
      const terms = await termsNow(db, billing, {
        livemode: stripe.livemode,
        now: new Date(),
      });
      if (!terms) return c.json({ error: "billing_off" }, 409);
      const workspaceId = c.get("workspace").id;
      const url = await startCheckout(db, stripe.client, {
        workspaceId,
        livemode: stripe.livemode,
        email: c.get("session").user.email,
        priceId: terms.priceId,
        returnUrl: returnUrl(workspaceId, c.req.valid("query").returnTo),
      });
      if (!url) return c.json({ error: "already_subscribed" }, 409);
      return c.json({ url }, 200);
    })
    .openapi(portal, async (c) => {
      if (!billing) return c.json({ error: "billing_off" }, 409);
      const workspaceId = c.get("workspace").id;
      const url = await openPortal(db, stripe.client, {
        workspaceId,
        livemode: stripe.livemode,
        returnUrl: returnUrl(workspaceId),
      });
      if (!url) return c.json({ error: "not_subscribed" }, 409);
      return c.json({ url }, 200);
    });
}
