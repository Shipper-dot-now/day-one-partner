import { lockWorkspaceMoney, payouts } from "@dop/db";
import { findPayoutAccount, revokePayoutAccount } from "@dop/payouts";
import type { ManagedPayouts } from "@dop/providers";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, eq, isNull } from "drizzle-orm";
import { browserOnly } from "../auth/bearer.ts";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  ManagedPayoutsJson,
  ManagedQuoteJson,
  managedTermsToJson,
} from "../payouts/managed-json.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const unavailable = errorResponse(
  "Managed payouts aren't offered on this install",
);
const dashboardOnly = errorResponse(
  "Role not allowed, or called with an API key or agent token (api_key_not_allowed)",
);

/**
 * Managed payouts, the company's side: whether they're offered and on,
 * turning them on (saving the payment method they're charged to) and off,
 * and what a batch would cost. Turning them on or off decides who is
 * charged for payouts, so only a person in the dashboard does it.
 */
function contracts(db: AppDeps["db"]) {
  const anyone = requireWorkspace(db, ["owner", "admin", "member"]);
  const managers = requireWorkspace(db, ["owner", "admin"]);
  const path = "/v1/workspaces/{workspaceId}/managed-payouts";
  const status = createRoute({
    method: "get",
    path,
    summary: "Managed payouts: offered, terms, and whether they're on",
    middleware: [anyone] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: {
        description: "Managed payouts",
        content: json(ManagedPayoutsJson),
      },
      ...workspaceErrors,
    },
  });
  const setup = createRoute({
    method: "post",
    path: `${path}/setup`,
    summary: "Start turning managed payouts on: save a payment method",
    description:
      "Returns the payment page where the owner saves the card or bank account payouts are charged to. Dashboard only.",
    middleware: [browserOnly, managers] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: {
        description: "The page to send the owner to",
        content: json(z.object({ url: z.url() })),
      },
      ...workspaceErrors,
      403: dashboardOnly,
      503: unavailable,
    },
  });
  const finish = createRoute({
    method: "post",
    path: `${path}/finish`,
    summary: "Finish turning managed payouts on, after the payment page",
    middleware: [browserOnly, managers] as const,
    request: {
      params: WorkspaceParams,
      body: {
        required: true,
        content: json(z.object({ sessionId: z.string().min(1).max(255) })),
      },
    },
    responses: {
      200: { description: "On", content: json(ManagedPayoutsJson) },
      ...workspaceErrors,
      403: dashboardOnly,
      409: errorResponse("The payment method wasn't saved (setup_failed)"),
      503: unavailable,
    },
  });
  const off = createRoute({
    method: "delete",
    path,
    summary: "Turn managed payouts off",
    description:
      "Refused while managed payouts are being sent: they finish first. Dashboard only.",
    middleware: [browserOnly, managers] as const,
    request: { params: WorkspaceParams },
    responses: {
      204: { description: "Off" },
      ...workspaceErrors,
      403: dashboardOnly,
      409: errorResponse("Payouts are being sent (managed_payouts_sending)"),
    },
  });
  const quote = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/payout-batches/{batchId}/managed-quote",
    summary: "What sending a batch's managed payouts would cost",
    middleware: [managers] as const,
    request: {
      params: z.object({ workspaceId: z.string().min(1), batchId: z.uuid() }),
    },
    responses: {
      200: { description: "Per currency", content: json(ManagedQuoteJson) },
      ...workspaceErrors,
      503: unavailable,
    },
  });
  return { status, setup, finish, off, quote };
}

type Scope = { workspaceId: string; livemode: boolean };

/** What the Payouts page shows about managed payouts. */
async function managedState(deps: AppDeps, scope: Scope) {
  const managed = deps.managedPayouts;
  const account = await findPayoutAccount(deps.db, {
    ...scope,
    provider: "managed",
  });
  return {
    available: managed !== null,
    terms: managed ? managedTermsToJson(managed.terms) : null,
    account: account && {
      status: account.status,
      accountName: account.accountName,
      connectedAt: account.connectedAt.toISOString(),
    },
  };
}

/**
 * Turns managed payouts off, unless some are being sent: those finish
 * first. Under the money lock, so no send is asked for meanwhile.
 */
function turnOff(db: AppDeps["db"], scope: Scope): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, scope.workspaceId);
    const [sending] = await tx
      .select({ id: payouts.id })
      .from(payouts)
      .where(
        and(
          eq(payouts.workspaceId, scope.workspaceId),
          eq(payouts.livemode, scope.livemode),
          eq(payouts.sentVia, "managed"),
          eq(payouts.status, "pending"),
        ),
      )
      .limit(1);
    if (sending) return false;
    const account = await findPayoutAccount(tx, {
      ...scope,
      provider: "managed",
    });
    if (account)
      await revokePayoutAccount(tx, {
        accountId: account.id,
        reason: "disconnected",
        at: new Date(),
      });
    return true;
  });
}

/** What sending a batch's unsent managed payouts would cost. */
async function batchQuote(
  deps: AppDeps & { managedPayouts: ManagedPayouts },
  input: Scope & { batchId: string },
) {
  const rows = await deps.db
    .select({ amount: payouts.amount, currency: payouts.currency })
    .from(payouts)
    .where(
      and(
        eq(payouts.workspaceId, input.workspaceId),
        eq(payouts.livemode, input.livemode),
        eq(payouts.batchId, input.batchId),
        eq(payouts.method, "managed"),
        eq(payouts.status, "pending"),
        isNull(payouts.sendRequestedAt),
      ),
    );
  const money = (amount: bigint, currency: string) => ({
    amount: amount.toString(),
    currency,
  });
  return deps.managedPayouts.quote(rows).map((line) => ({
    amount: money(line.amount, line.currency),
    fee: money(line.fee, line.currency),
    total: money(line.total, line.currency),
  }));
}

export function managedPayoutRoutes(deps: AppDeps) {
  const { db, managedPayouts: managed } = deps;
  const { livemode } = deps.stripe;
  const routes = contracts(db);
  const scope = (workspaceId: string) => ({ workspaceId, livemode });
  return new OpenAPIHono<AppEnv>()
    .openapi(routes.status, async (c) =>
      c.json(await managedState(deps, scope(c.get("workspace").id)), 200),
    )
    .openapi(routes.setup, async (c) => {
      if (!managed) return c.json({ error: "unavailable" }, 503);
      const workspaceId = c.get("workspace").id;
      const { url } = await managed.funding.start({
        workspaceId,
        livemode,
        email: c.get("session").user.email,
        returnUrl: `${deps.urls.web}/workspaces/${encodeURIComponent(workspaceId)}/payouts?managed_setup={CHECKOUT_SESSION_ID}`,
      });
      return c.json({ url }, 200);
    })
    .openapi(routes.finish, async (c) => {
      if (!managed) return c.json({ error: "unavailable" }, 503);
      const workspaceId = c.get("workspace").id;
      const result = await managed.funding.finish({
        workspaceId,
        livemode,
        userId: c.get("session").user.id,
        sessionId: c.req.valid("json").sessionId,
        now: new Date(),
      });
      if (!result.ok)
        return c.json(
          { error: "setup_failed", problems: [result.reason] },
          409,
        );
      return c.json(await managedState(deps, scope(workspaceId)), 200);
    })
    .openapi(routes.off, async (c) => {
      const off = await turnOff(db, scope(c.get("workspace").id));
      if (!off) return c.json({ error: "managed_payouts_sending" }, 409);
      return c.body(null, 204);
    })
    .openapi(routes.quote, async (c) => {
      if (!managed) return c.json({ error: "unavailable" }, 503);
      const quote = await batchQuote(
        { ...deps, managedPayouts: managed },
        {
          ...scope(c.get("workspace").id),
          batchId: c.req.valid("param").batchId,
        },
      );
      return c.json({ quote }, 200);
    });
}
