import { dataOrThrow } from "@dop/api-client";
import { CustomerReview } from "@dop/migrations/customer-contracts";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { apiResult, changes, destructive, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const customersPath = "/v1/workspaces/{workspaceId}/migrations/customers";
const balancesPath = "/v1/workspaces/{workspaceId}/migrations/balances";

/**
 * After a switch: reviewing imported customers so their commissions start
 * here, and correcting imported opening balances. Every write keeps the
 * original records and adds new ones, with the acting person and reason.
 */
export function registerImportReviewTools(
  server: McpServer,
  context: McpContext,
) {
  registerImportReads(server, context);
  registerCustomerReview(server, context);
  registerBalanceCorrections(server, context);
}

function registerImportReads(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "get_import_history",
    {
      description:
        "Read recent imports, every imported opening balance (recordId, amount in minor units with its currency, whether it's held or reversed) and legacy link destinations. The recordId is what release_opening_balance and reverse_opening_balance take. Owners and admins only.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(() =>
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/migrations", {
            params: { path: { workspaceId } },
          }),
        ),
      ),
  );
  server.registerTool(
    "get_imported_customer",
    {
      description:
        "Read one imported customer: its source profile, the referrer and Stripe customer chosen, billing and history evidence, activation status, revision and what still blocks activation (issues). list_imported_customers gives the IDs. Owners and admins only.",
      inputSchema: { customerId: z.uuid() },
      annotations: readOnly,
    },
    ({ customerId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(`${customersPath}/{customerId}`, {
            params: { path: { workspaceId, customerId } },
          }),
        ),
      ),
  );
}

function registerCustomerReview(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "review_imported_customer",
    {
      description:
        "Record a verified review of an imported customer: the affiliate who referred them in the destination program, their Stripe customer (cus_…), the evidence linking the two (application records, trusted Stripe metadata or source invoice references; an email match alone is not proof), and their commission history: unknown, or known with the number of payments already commissioned and the first one's date (null when none). Pass the customer's current revision; a changed record must be read again. termsConfirmed must be true. Checks the Stripe customer exists in the connected account and mode. Confirm the evidence with the owner first. Owners and admins only.",
      inputSchema: CustomerReview.extend({ customerId: z.uuid() }),
      annotations: changes,
    },
    ({ customerId, ...body }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${customersPath}/{customerId}/review`, {
            params: { path: { workspaceId, customerId } },
            body,
          }),
        ),
      ),
  );
  server.registerTool(
    "activate_imported_customer",
    {
      description:
        "Start commissions for a reviewed imported customer: queues a catch-up through the connected Stripe account that earns commission on payments after the switch, held until it finishes. The referrer and Stripe customer can't be changed afterwards. Pass the reviewed revision. Ask the owner first. Owners and admins only.",
      inputSchema: {
        customerId: z.uuid(),
        revision: z.int().nonnegative(),
      },
      annotations: destructive,
    },
    ({ customerId, revision }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${customersPath}/{customerId}/activate`, {
            params: { path: { workspaceId, customerId } },
            body: { revision },
          }),
        ),
      ),
  );
}

function registerBalanceCorrections(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  const reason = z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe("Why, in words kept for the audit trail");
  server.registerTool(
    "release_opening_balance",
    {
      description:
        "Make a held imported opening balance payable, once the company has reconciled it: the old platform didn't and won't pay it. Adds offsetting ledger entries; nothing recorded changes, and a retry returns the same entry. confirmPayable must be true. It becomes money owed to the affiliate: ask the owner first. Owners and admins only.",
      inputSchema: {
        recordId: z.uuid(),
        reason,
        confirmPayable: z.literal(true),
      },
      annotations: destructive,
    },
    ({ recordId, ...body }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${balancesPath}/{recordId}/release`, {
            params: { path: { workspaceId, recordId } },
            body,
          }),
        ),
      ),
  );
  server.registerTool(
    "reverse_opening_balance",
    {
      description:
        "Cancel an imported opening balance with an equal negative ledger entry, when it was wrong or paid elsewhere. The original entry stays; a retry returns the same reversal and never subtracts twice. It lowers what the affiliate is owed: ask the owner first. Owners and admins only.",
      inputSchema: { recordId: z.uuid(), reason },
      annotations: destructive,
    },
    ({ recordId, reason: why }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${balancesPath}/{recordId}/reverse`, {
            params: { path: { workspaceId, recordId } },
            body: { reason: why },
          }),
        ),
      ),
  );
}
