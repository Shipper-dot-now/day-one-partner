import { dataOrThrow } from "@dop/api-client";
import { PAYOUT_FILE_FORMATS } from "@dop/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { moneyNote } from "./inputs.ts";
import {
  apiResult,
  apiText,
  changes,
  destructive,
  readOnly,
} from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const batchesPath = "/v1/workspaces/{workspaceId}/payout-batches";
const batchPath = `${batchesPath}/{batchId}` as const;
const payoutPath = "/v1/workspaces/{workspaceId}/payouts/{payoutId}";
const neverMoves =
  "Day One Partner never sends money: the company pays through PayPal, Wise or its bank, and these tools record what happened.";

/** Paying promoters: who is owed, batches, files, and recording payment. */
export function registerPayoutTools(server: McpServer, context: McpContext) {
  registerPayoutReads(server, context);
  registerBatchTools(server, context);
  registerPayoutRecords(server, context);
}

function registerPayoutReads(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  const params = { path: { workspaceId } };
  server.registerTool(
    "list_payable",
    {
      description: `List who is owed money now, one row per promoter, program and currency: what's due, what's already in an unpaid payout, and their payout details (null until the promoter adds them and has joined or accepted this company: they can't be paid before that). ${moneyNote}`,
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(() =>
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/payouts/payable", { params }),
        ),
      ),
  );
  server.registerTool(
    "list_payout_batches",
    {
      description: `List the latest 50 payout batches, newest first, with each payout's promoter, amount, method, recipient and status (pending, paid, cancelled or returned). ${moneyNote}`,
      inputSchema: {},
      annotations: readOnly,
    },
    () => apiResult(() => dataOrThrow(api.GET(batchesPath, { params }))),
  );
  server.registerTool(
    "get_payout_file",
    {
      description:
        "Download one currency of a batch as a file to pay with: paypal (PayPal Payouts upload file) or wise (Wise batch template) hold only payouts still to pay; csv lists everyone in the batch. Returns the file's text. Owners and admins only.",
      inputSchema: {
        batchId: z.uuid(),
        format: z.enum(PAYOUT_FILE_FORMATS),
        currency: z.string().regex(/^[A-Z]{3}$/),
      },
      annotations: readOnly,
    },
    ({ batchId, format, currency }) =>
      apiText(() =>
        dataOrThrow(
          api.GET(`${batchPath}/files/{format}`, {
            params: {
              path: { workspaceId, batchId, format },
              query: { currency },
            },
            parseAs: "text",
          }),
        ),
      ),
  );
}

function registerBatchTools(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "create_payout_batch",
    {
      description: `Put everyone ready to be paid (owed money and with payout details) into a new batch: one pending payout per promoter and currency, reserving that money so it can't go into another batch. Moves no money. ${neverMoves} Ask the owner first. Owners and admins only.`,
      inputSchema: {},
      annotations: changes,
    },
    () =>
      apiResult(() =>
        dataOrThrow(
          api.POST(batchesPath, { params: { path: { workspaceId } } }),
        ),
      ),
  );
  server.registerTool(
    "mark_payout_batch_paid",
    {
      description: `Declare that a batch's pending payouts (or only payoutIds) were sent. Each becomes a payout ledger entry that takes its amount off the promoter's balance, and the promoter is emailed that they were paid. Only call this after the owner confirms the money actually went out. ${neverMoves} Owners and admins only.`,
      inputSchema: {
        batchId: z.uuid(),
        payoutIds: z
          .array(z.uuid())
          .min(1)
          .max(1000)
          .optional()
          .describe(
            "Only these payouts; every pending one in the batch if left out",
          ),
      },
      annotations: destructive,
    },
    ({ batchId, payoutIds }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${batchPath}/paid`, {
            params: { path: { workspaceId, batchId } },
            body: payoutIds ? { payoutIds } : {},
          }),
        ),
      ),
  );
}

function registerPayoutRecords(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "cancel_payout",
    {
      description: `Drop a pending payout that won't be sent (for example PayPal or Wise rejected it). Nothing was taken off the promoter's balance, so the money is payable again in a later batch. Refused once it's paid; use mark_payout_returned then. ${neverMoves} Ask the owner first. Owners and admins only.`,
      inputSchema: { payoutId: z.uuid() },
      annotations: destructive,
    },
    ({ payoutId }) =>
      apiResult(async () => {
        await dataOrThrow(
          api.POST(`${payoutPath}/cancel`, {
            params: { path: { workspaceId, payoutId } },
          }),
        );
        return { payoutId, status: "cancelled" };
      }),
  );
  server.registerTool(
    "mark_payout_returned",
    {
      description: `Declare that a paid payout came back (PayPal returned it unclaimed, or Wise rejected it later). Adds its amount back to the promoter's balance with a new ledger entry, so they're owed it again and the next batch includes them. ${neverMoves} Only call this after the owner confirms the money came back. Owners and admins only.`,
      inputSchema: { payoutId: z.uuid() },
      annotations: destructive,
    },
    ({ payoutId }) =>
      apiResult(async () => {
        await dataOrThrow(
          api.POST(`${payoutPath}/returned`, {
            params: { path: { workspaceId, payoutId } },
          }),
        );
        return { payoutId, status: "returned" };
      }),
  );
}
