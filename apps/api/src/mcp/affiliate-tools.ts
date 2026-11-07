import { dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CommissionRuleJson } from "../programs/json.ts";
import { defined, moneyNote, rateNote } from "./inputs.ts";
import { apiResult, changes, destructive, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const affiliatePath = "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}";

/** A program's affiliates: reviewing applicants, custom rates, credits. */
export function registerAffiliateTools(server: McpServer, context: McpContext) {
  registerAffiliateReview(server, context);
  registerAffiliateRate(server, context);
  registerCreditCustomer(server, context);
}

function registerAffiliateReview(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "list_affiliates",
    {
      description:
        "List a program's affiliates and applicants, newest application first, with their status, codes, application note and custom rate (null when they earn the program's rule). Filter by status or search by name or email. Pass nextBefore from a page as `before` to get the next one. Also returns the program's total and pending counts.",
      inputSchema: {
        programId: z.uuid(),
        search: z.string().max(200).optional(),
        status: z
          .enum(["pending", "approved", "rejected", "suspended"])
          .optional(),
        before: z.uuid().optional(),
        limit: z.int().min(1).max(100).optional().describe("Default 50"),
      },
      annotations: readOnly,
    },
    ({ programId, ...query }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(
            "/v1/workspaces/{workspaceId}/programs/{programId}/affiliates",
            {
              params: {
                path: { workspaceId, programId },
                query: defined(query),
              },
            },
          ),
        ),
      ),
  );
  server.registerTool(
    "decide_affiliate",
    {
      description:
        "Approve, reject or suspend an affiliate. approve works on pending, rejected or suspended affiliates and emails them that they were approved; reject works only on pending applicants; suspend works only on approved affiliates and stops their links and sales earning until they're approved again. Commissions already earned are not changed. Owners and admins only.",
      inputSchema: {
        affiliateId: z.uuid(),
        decision: z.enum(["approve", "reject", "suspend"]),
      },
      annotations: changes,
    },
    ({ affiliateId, decision }) =>
      apiResult(async () => {
        await dataOrThrow(
          api.POST(`${affiliatePath}/decision`, {
            params: { path: { workspaceId, affiliateId } },
            body: { decision },
          }),
        );
        return { affiliateId, decision, recorded: true };
      }),
  );
}

function registerAffiliateRate(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  const path = `${affiliatePath}/commission` as const;
  server.registerTool(
    "set_affiliate_rate",
    {
      description: `Give one affiliate a custom commission rule that replaces their program's rule and performance tiers for commissions they earn from now on. Commissions already earned keep the rule they were worked out with. ${rateNote} ${moneyNote} Confirm the rate with the owner first. Owners and admins only.`,
      inputSchema: { affiliateId: z.uuid(), commission: CommissionRuleJson },
      annotations: changes,
    },
    ({ affiliateId, commission }) =>
      apiResult(() =>
        dataOrThrow(
          api.PUT(path, {
            params: { path: { workspaceId, affiliateId } },
            body: defined(commission),
          }),
        ),
      ),
  );
  server.registerTool(
    "remove_affiliate_rate",
    {
      description:
        "Remove an affiliate's custom rate, so commissions they earn from now on follow their program's rule and tiers again. Commissions already earned are not changed. Owners and admins only.",
      inputSchema: { affiliateId: z.uuid() },
      annotations: changes,
    },
    ({ affiliateId }) =>
      apiResult(async () => {
        await dataOrThrow(
          api.DELETE(path, { params: { path: { workspaceId, affiliateId } } }),
        );
        return { affiliateId, commission: null };
      }),
  );
}

function registerCreditCustomer(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "credit_customer",
    {
      description:
        "Credit a Stripe customer (cus_…) to an approved affiliate by hand, for a referral that wasn't tracked or an imported customer that couldn't be matched. The customer's payments from now on earn the affiliate commission; earlier payments never do. Refused if the customer is already credited to an affiliate: existing referrals are never moved, and this can't be undone here. Ask the owner first. Owners and admins only.",
      inputSchema: {
        affiliateId: z.uuid(),
        stripeCustomerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
      },
      annotations: destructive,
    },
    ({ affiliateId, stripeCustomerId }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${affiliatePath}/customers`, {
            params: { path: { workspaceId, affiliateId } },
            body: { stripeCustomerId },
          }),
        ),
      ),
  );
}
