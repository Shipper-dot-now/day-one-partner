import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireUser } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";
import {
  ManagedRecipientJson,
  recipientToJson,
  TaxFormBody,
} from "../payouts/managed-json.ts";

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const unavailable = errorResponse(
  "Managed payouts aren't offered on this install",
);

/** Managed payouts, the promoter's side: their account and tax form. */
function contracts() {
  const path = "/v1/me/managed-payouts";
  const status = createRoute({
    method: "get",
    path,
    summary: "Where the signed-in promoter stands with managed payouts",
    middleware: [requireUser] as const,
    responses: {
      200: { description: "Their setup", content: json(ManagedRecipientJson) },
      401: errorResponse("Not signed in"),
    },
  });
  const onboard = createRoute({
    method: "post",
    path: `${path}/onboarding`,
    summary: "The payout service's page to set up how they're paid",
    description:
      "Creates their account with the payout service on first use, in the country given, and returns its setup page (identity and bank details). The country can't change afterwards.",
    middleware: [requireUser] as const,
    request: {
      body: {
        required: true,
        content: json(z.object({ country: z.string().regex(/^[A-Z]{2}$/) })),
      },
    },
    responses: {
      200: {
        description: "The page to send them to",
        content: json(z.object({ url: z.url() })),
      },
      401: errorResponse("Not signed in"),
      409: errorResponse(
        "Not a country the service pays (country_not_supported), or their account is in another one (country_fixed)",
      ),
      503: unavailable,
    },
  });
  const taxForm = createRoute({
    method: "post",
    path: `${path}/tax-form`,
    summary: "Sign a W-9, W-8BEN or W-8BEN-E",
    description:
      "Keeps the signed form, replacing the one on file. Managed payouts reach a promoter only while a form is on file.",
    middleware: [requireUser] as const,
    request: { body: { required: true, content: json(TaxFormBody) } },
    responses: {
      200: { description: "Kept", content: json(ManagedRecipientJson) },
      401: errorResponse("Not signed in"),
      422: errorResponse("The form isn't complete or valid (invalid_tax_form)"),
      503: unavailable,
    },
  });
  return { status, onboard, taxForm };
}

export function managedPayoutMeRoutes(deps: AppDeps) {
  const { managedPayouts: managed } = deps;
  const { livemode } = deps.stripe;
  const routes = contracts();
  const view = async (userId: string) =>
    recipientToJson(
      managed,
      managed
        ? await managed.recipients.view({ userId, livemode, now: new Date() })
        : null,
    );
  return new OpenAPIHono<AppEnv>()
    .openapi(routes.status, async (c) =>
      c.json(await view(c.get("session").user.id), 200),
    )
    .openapi(routes.onboard, async (c) => {
      if (!managed) return c.json({ error: "unavailable" }, 503);
      const { user } = c.get("session");
      const result = await managed.recipients.onboard({
        userId: user.id,
        email: user.email,
        livemode,
        country: c.req.valid("json").country,
        returnUrl: `${deps.urls.web}/portal?managed_payouts=return`,
      });
      if (!result.ok) return c.json({ error: result.reason }, 409);
      return c.json({ url: result.url }, 200);
    })
    .openapi(routes.taxForm, async (c) => {
      if (!managed) return c.json({ error: "unavailable" }, 503);
      const userId = c.get("session").user.id;
      const result = await managed.recipients.submitTaxForm({
        userId,
        form: c.req.valid("json"),
        now: new Date(),
      });
      if (!result.ok)
        return c.json(
          { error: "invalid_tax_form", problems: result.problems },
          422,
        );
      return c.json(await view(userId), 200);
    });
}
