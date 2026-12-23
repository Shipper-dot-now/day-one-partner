import { createMiddleware } from "hono/factory";
import { workspaceRoles } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { standingOf } from "./status.ts";

/** The route under /v1/workspaces/:workspaceId/, "billing/checkout". */
const routeOf = (path: string) => path.split("/").slice(4).join("/");

/** Its billing stays open to a locked workspace: that's how it unlocks. */
const isBilling = (route: string) =>
  route === "billing" || route.startsWith("billing/");

/** Sign-up makes the first program before the card is asked for. */
const isFirstProgram = (method: string, route: string) =>
  method === "POST" && route === "programs";

/**
 * Refuses a locked workspace's routes with 402 until the owner adds a card
 * or pays: a week after a payment problem starts, such as a month's fee
 * owed with no card to charge (see billingStanding), and from the start in
 * a new workspace that hasn't added its card. Only members learn a
 * workspace is locked; anyone else gets the route's own 404.
 */
export const refuseLocked = (deps: AppDeps) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const workspaceId = c.req.param("workspaceId");
    const current = c.get("session");
    const route = routeOf(c.req.path);
    if (!deps.billing || !workspaceId || !current || isBilling(route)) {
      return next();
    }
    const roles = await workspaceRoles(deps.db, workspaceId, current.user.id);
    if (roles.length === 0) return next();
    const standing = await standingOf(deps.db, deps.billing, {
      workspaceId,
      livemode: deps.stripe.livemode,
      now: new Date(),
    });
    // A new problem only warns: the lock comes after the grace.
    if (!standing || standing.stage === "warning") return next();
    if (
      standing.problem === "card_required" &&
      isFirstProgram(c.req.method, route)
    ) {
      return next();
    }
    return c.json({ error: "workspace_locked", reason: standing.problem }, 402);
  });
