import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireUser } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";
import { PayoutProfileJson, ReceivedPayoutJson } from "../payouts/json.ts";
import {
  payoutProfileOf,
  receivedPayouts,
  savePayoutProfile,
} from "../payouts/profile.ts";

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const ProfileBody = z.object({
  profile: z.union([PayoutProfileJson, z.null()]),
});

/** A promoter's own payout details and the payments they've received. */
export function payoutProfileRoutes(deps: AppDeps) {
  const { db, stripe } = deps;

  const get = createRoute({
    method: "get",
    path: "/v1/me/payout-profile",
    summary: "Where the signed-in promoter wants to be paid",
    middleware: [requireUser] as const,
    responses: {
      200: { description: "Null until set", content: json(ProfileBody) },
      401: errorResponse("Not signed in"),
    },
  });

  const save = createRoute({
    method: "put",
    path: "/v1/me/payout-profile",
    summary: "Set where the signed-in promoter wants to be paid",
    middleware: [requireUser] as const,
    request: {
      body: { required: true, content: json(PayoutProfileJson) },
    },
    responses: {
      200: { description: "Saved", content: json(ProfileBody) },
      400: errorResponse("Invalid details"),
      401: errorResponse("Not signed in"),
    },
  });

  const received = createRoute({
    method: "get",
    path: "/v1/me/payouts",
    summary: "Payments the signed-in promoter has received",
    middleware: [requireUser] as const,
    responses: {
      200: {
        description: "Newest first",
        content: json(z.object({ payouts: z.array(ReceivedPayoutJson) })),
      },
      401: errorResponse("Not signed in"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(get, async (c) => {
      const userId = c.get("session").user.id;
      return c.json({ profile: await payoutProfileOf(db, userId) }, 200);
    })
    .openapi(save, async (c) => {
      const profile = await savePayoutProfile(
        db,
        c.get("session").user.id,
        c.req.valid("json"),
      );
      return c.json({ profile }, 200);
    })
    .openapi(received, async (c) => {
      const payouts = await receivedPayouts(db, {
        userId: c.get("session").user.id,
        livemode: stripe.livemode,
        limit: 100,
      });
      return c.json({ payouts }, 200);
    });
}
