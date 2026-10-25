import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireUser } from "../auth/middleware.ts";
import { isStaff, requireStaff } from "../auth/staff.ts";
import {
  saveProblemText,
  saveTerms,
  staffBilling,
} from "../billing/staff-terms.ts";
import {
  SaveBillingTermsJson,
  StaffBillingJson,
} from "../billing/terms-json.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const staffErrors = {
  401: errorResponse("Not signed in"),
  403: errorResponse("Not Day One Partner staff"),
};

/** Day One Partner's own staff: the billing terms every workspace is on. */
export function staffRoutes({ db, stripe, billing, staffEmails }: AppDeps) {
  const staff = requireStaff(staffEmails);

  const me = createRoute({
    method: "get",
    path: "/v1/me/staff",
    summary: "Whether the signed-in user is Day One Partner staff",
    middleware: [requireUser] as const,
    responses: {
      200: {
        description: "Staff or not",
        content: json(z.object({ staff: z.boolean() })),
      },
      401: errorResponse("Not signed in"),
    },
  });

  const view = createRoute({
    method: "get",
    path: "/v1/staff/billing-terms",
    summary: "The billing terms: current, defaults and every saved version",
    middleware: [staff] as const,
    responses: {
      200: { description: "Billing terms", content: json(StaffBillingJson) },
      ...staffErrors,
    },
  });

  const save = createRoute({
    method: "post",
    path: "/v1/staff/billing-terms",
    summary: "Save billing terms from a month on",
    middleware: [staff] as const,
    request: { body: { content: json(SaveBillingTermsJson), required: true } },
    responses: {
      200: { description: "Saved", content: json(StaffBillingJson) },
      ...staffErrors,
      409: errorResponse("Billing needs BILLING_WEBHOOK_SECRET first"),
      422: errorResponse("The terms can't apply as entered"),
    },
  });

  const scope = () => ({ livemode: stripe.livemode, now: new Date() });

  return new OpenAPIHono<AppEnv>()
    .openapi(me, (c) =>
      c.json({ staff: isStaff(staffEmails, c.get("session").user) }, 200),
    )
    .openapi(view, async (c) =>
      c.json(await staffBilling(db, billing, scope()), 200),
    )
    .openapi(save, async (c) => {
      if (!billing) return c.json({ error: "billing_off" }, 409);
      const now = scope();
      const problem = await saveTerms(
        { db, stripe: stripe.client, billing },
        {
          ...now,
          terms: c.req.valid("json"),
          staffUserId: c.get("session").user.id,
        },
      );
      if (problem) {
        return c.json(
          { error: problem, problems: [saveProblemText[problem]] },
          422,
        );
      }
      return c.json(await staffBilling(db, billing, now), 200);
    });
}
