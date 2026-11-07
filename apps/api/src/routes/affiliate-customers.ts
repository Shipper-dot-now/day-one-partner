import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  type CreditFailure,
  creditCustomer,
} from "../programs/credit-customer.ts";

const CreditedCustomerJson = z
  .object({
    /** The referral that now credits the customer to the affiliate. */
    id: z.uuid(),
    affiliateId: z.uuid(),
    stripeCustomerId: z.string(),
    livemode: z.boolean(),
    /** Payments from this moment on earn; earlier ones never do. */
    referredAt: z.iso.datetime(),
  })
  .openapi("CreditedCustomer");

/** What each refusal tells the company, and its status. */
function refusal(failure: CreditFailure) {
  switch (failure.error) {
    case "affiliate_not_found":
      return { status: 404, problem: "No such affiliate in this workspace." };
    case "stripe_customer_not_found":
      return {
        status: 404,
        problem:
          "Stripe has no such customer in the connected account and mode. Check the customer ID (it starts with cus_).",
      };
    case "customer_already_referred":
      return {
        status: 409,
        problem: `This customer is already credited to ${failure.owner.name} (${failure.owner.email}). Existing referrals are never moved.`,
      };
    case "affiliate_not_approved":
      return { status: 409, problem: "Approve this affiliate first." };
    case "stripe_not_connected":
      return { status: 409, problem: "Connect Stripe first." };
    case "stripe_connection_changed":
      return {
        status: 409,
        problem: "The Stripe connection changed. Refresh and try again.",
      };
    case "stripe_customer_unreadable":
      return {
        status: 422,
        problem:
          "Stripe didn't let us read customers. Give the connected key permission to read customers.",
      };
  }
}

export function affiliateCustomerRoutes(deps: AppDeps) {
  const credit = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}/customers",
    summary: "Credit a Stripe customer to an affiliate by hand",
    description:
      "For a referral that wasn't tracked, or an imported customer that couldn't be matched. The customer's payments from now on earn the affiliate commission; earlier payments never do. A customer already credited to an affiliate stays with them.",
    middleware: [requireWorkspace(deps.db, ["owner", "admin"])] as const,
    request: {
      params: z.object({
        workspaceId: z.string().min(1),
        affiliateId: z.uuid(),
      }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              stripeCustomerId: z
                .string()
                .trim()
                .regex(/^cus_[A-Za-z0-9]+$/)
                .max(255),
            }),
          },
        },
      },
    },
    responses: {
      201: {
        description: "The customer now earns the affiliate commission",
        content: { "application/json": { schema: CreditedCustomerJson } },
      },
      ...workspaceErrors,
      404: errorResponse("No such affiliate, or no such Stripe customer"),
      409: errorResponse("The customer can't be credited to this affiliate"),
      422: errorResponse("Stripe didn't let us read the customer"),
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(credit, async (c) => {
    const result = await creditCustomer(deps, {
      workspaceId: c.get("workspace").id,
      affiliateId: c.req.valid("param").affiliateId,
      livemode: deps.stripe.livemode,
      stripeCustomerId: c.req.valid("json").stripeCustomerId,
      userId: c.get("session").user.id,
    });
    if ("referral" in result) {
      const { referral } = result;
      return c.json(
        {
          id: referral.id,
          affiliateId: referral.affiliateId,
          stripeCustomerId: c.req.valid("json").stripeCustomerId,
          livemode: referral.livemode,
          referredAt: (referral.referredAt ?? referral.createdAt).toISOString(),
        },
        201,
      );
    }
    const { status, problem } = refusal(result);
    const body = { error: result.error, problems: [problem] };
    if (status === 404) return c.json(body, 404);
    if (status === 409) return c.json(body, 409);
    return c.json(body, 422);
  });
}
