import { dataOrThrow } from "@dop/api-client";
import { ADJUSTMENT_REASON_MAX } from "@dop/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { defined, moneyNote } from "./inputs.ts";
import { apiResult, destructive, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const commissionsPath = "/v1/workspaces/{workspaceId}/commissions";
const commissionPath = `${commissionsPath}/{commissionId}` as const;

/** Commissions: reading them, reviewing held ones, adjusting amounts. */
export function registerCommissionTools(
  server: McpServer,
  context: McpContext,
) {
  registerCommissionReads(server, context);
  registerCommissionTotals(server, context);
  registerCommissionWrites(server, context);
}

function registerCommissionReads(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "list_commissions",
    {
      description: `List commissions, newest first, with their affiliate, Stripe customer and invoice, sale, amount earned, net (what is left after refunds, disputes and rejection), status (pending in its hold period, due, held for review, rejected or reversed) and due date. held: true lists only those waiting for review. Pass nextBefore from a page as \`before\` to get the next one. ${moneyNote}`,
      inputSchema: {
        held: z
          .boolean()
          .optional()
          .describe("Only commissions held for review"),
        before: z.uuid().optional(),
        limit: z.int().min(1).max(200).optional().describe("Default 50"),
      },
      annotations: readOnly,
    },
    ({ held, ...query }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(commissionsPath, {
            params: {
              path: { workspaceId },
              query: {
                ...defined(query),
                ...(held === undefined
                  ? {}
                  : { held: held ? "true" : "false" }),
              },
            },
          }),
        ),
      ),
  );
  server.registerTool(
    "get_commission",
    {
      description: `Read one commission: the rule it was worked out with, the sale it was earned on, its review and its adjustment history. ${moneyNote}`,
      inputSchema: { commissionId: z.uuid() },
      annotations: readOnly,
    },
    ({ commissionId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(commissionPath, {
            params: { path: { workspaceId, commissionId } },
          }),
        ),
      ),
  );
}

function registerCommissionTotals(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  const params = { path: { workspaceId } };
  server.registerTool(
    "get_commission_totals",
    {
      description:
        "Read what's pending (in its hold period), due (owed now, after payouts already made), held for review and paid out so far, per currency, as integer minor units in strings.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(() =>
        dataOrThrow(api.GET(`${commissionsPath}/totals`, { params })),
      ),
  );
  server.registerTool(
    "list_opening_balances",
    {
      description: `List the balances imported from another platform, per affiliate, apart from commissions earned here: owed now, pending until the old platform's due date, and held for review. Net of corrections and reversals. ${moneyNote}`,
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(() =>
        dataOrThrow(api.GET(`${commissionsPath}/opening-balances`, { params })),
      ),
  );
}

function registerCommissionWrites(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "review_commission",
    {
      description:
        "Approve or reject a commission held for review (list_commissions with held: true). Approving lets it follow the normal hold period until it's due; rejecting takes back what's left of it with a new ledger entry and can't be undone. Show the owner the review reason and ask before rejecting. Owners and admins only.",
      inputSchema: {
        commissionId: z.uuid(),
        decision: z.enum(["approve", "reject"]),
      },
      annotations: destructive,
    },
    ({ commissionId, decision }) =>
      apiResult(async () => {
        await dataOrThrow(
          api.POST(`${commissionPath}/review`, {
            params: { path: { workspaceId, commissionId } },
            body: { decision },
          }),
        );
        return { commissionId, decision, reviewed: true };
      }),
  );
  server.registerTool(
    "adjust_commission",
    {
      description: `Raise or lower a commission by hand, with a reason, as a new ledger entry: nothing already recorded changes. amount is signed integer minor units in the commission's own currency ('-500' lowers a USD commission by $5.00). What's left can't go below zero, and rejected commissions can't be adjusted. Pass the same id to retry safely; leave it out and a new one is made and returned as the adjustment's id. Ask the owner before adjusting. Owners and admins only.`,
      inputSchema: {
        commissionId: z.uuid(),
        id: z
          .uuid()
          .optional()
          .describe("Idempotency key for this adjustment; reuse it to retry"),
        amount: z.object({
          amount: z
            .string()
            .regex(
              /^-?[1-9]\d{0,17}$/,
              "A non-zero whole number of minor units",
            ),
          currency: z.string().regex(/^[A-Z]{3}$/),
        }),
        reason: z.string().trim().min(1).max(ADJUSTMENT_REASON_MAX),
      },
      annotations: destructive,
    },
    ({ commissionId, id, amount, reason }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${commissionPath}/adjustments`, {
            params: { path: { workspaceId, commissionId } },
            body: { id: id ?? crypto.randomUUID(), amount, reason },
          }),
        ),
      ),
  );
}
