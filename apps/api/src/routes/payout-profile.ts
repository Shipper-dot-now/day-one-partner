import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireUser } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";
import { PayoutProfileJson, ReceivedPayoutJson } from "../payouts/json.ts";
import { payoutProfileOf, receivedPayouts } from "../payouts/profile.ts";
import {
  confirmPayoutProfile,
  requestPayoutProfile,
} from "../payouts/profile-change.ts";

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const ProfileBody = z.object({
  profile: z.union([PayoutProfileJson, z.null()]),
});
const SavedBody = z.object({
  /** Null while their first details wait for the code. */
  profile: z.union([PayoutProfileJson, z.null()]),
  /**
   * New details waiting for the code emailed to the affiliate; null when
   * they were saved at once (the first details, or no change).
   */
  pending: z.union([PayoutProfileJson, z.null()]),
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
    description:
      "The first details are saved at once, unless a company already pays the promoter at details it imported. Changing them emails the promoter a code; the change applies once it's confirmed.",
    middleware: [requireUser] as const,
    request: {
      body: { required: true, content: json(PayoutProfileJson) },
    },
    responses: {
      200: {
        description: "Saved, or waiting for the emailed code (`pending`)",
        content: json(SavedBody),
      },
      400: errorResponse("Invalid details"),
      401: errorResponse("Not signed in"),
    },
  });

  const confirm = createRoute({
    method: "post",
    path: "/v1/me/payout-profile/confirm",
    summary: "Confirm a change to where the promoter is paid",
    middleware: [requireUser] as const,
    request: {
      body: {
        required: true,
        content: json(z.object({ code: z.string().regex(/^\d{6}$/) })),
      },
    },
    responses: {
      200: { description: "Changed", content: json(ProfileBody) },
      400: errorResponse("Not a 6-digit code"),
      401: errorResponse("Not signed in"),
      409: errorResponse(
        "Nothing to confirm (no_change), the code expired (expired), or too many wrong codes (too_many_attempts)",
      ),
      422: errorResponse("Wrong code (wrong_code)"),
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
      const result = await requestPayoutProfile(deps, {
        userId: c.get("session").user.id,
        profile: c.req.valid("json"),
        now: new Date(),
      });
      return c.json(
        {
          profile: result.profile,
          pending: result.status === "confirm" ? result.pending : null,
        },
        200,
      );
    })
    .openapi(confirm, async (c) => {
      const result = await confirmPayoutProfile(deps, {
        userId: c.get("session").user.id,
        code: c.req.valid("json").code,
        now: new Date(),
      });
      if (result.ok) return c.json({ profile: result.profile }, 200);
      if (result.reason === "wrong_code")
        return c.json({ error: result.reason }, 422);
      return c.json({ error: result.reason }, 409);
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
