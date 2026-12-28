import { dataOrThrow } from "@dop/api-client";
import { REPORT_DIMENSIONS } from "@dop/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { NewProgramJson, ProgramChangesJson } from "../programs/json.ts";
import { defined, moneyNote, rateNote } from "./inputs.ts";
import { apiResult, changes, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const ruleNote = `The commission rule has a reward (percentage in basisPoints, or a flat amount), a duration (once, a number of months, or lifetime) and an optional initialReward (a different basisPoints for each customer's first payments). ${rateNote} ${moneyNote}`;

/** Programs, their settings and their stats. */
export function registerProgramTools(server: McpServer, context: McpContext) {
  registerProgramReads(server, context);
  registerProgramWrites(server, context);
}

function registerProgramReads(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  const params = { path: { workspaceId } };
  server.registerTool(
    "get_program",
    {
      description:
        "Read one program's settings: commission rule, performance tiers, approval, attribution, cookie and hold days, customer coupon, commission emails and sign-up page. list_programs gives every program's ID.",
      inputSchema: { programId: z.uuid() },
      annotations: readOnly,
    },
    ({ programId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/programs/{programId}", {
            params: { path: { workspaceId, programId } },
          }),
        ),
      ),
  );
  server.registerTool(
    "get_stats",
    {
      description:
        "Read the program's clicks, referred customers, conversion rate per day, money earned by currency and top affiliates over the last 7, 30 or 90 days, for every program or one. Amounts are integer minor units as strings with their currency.",
      inputSchema: {
        days: z.enum(["7", "30", "90"]).optional().describe("Default 30"),
        tz: z
          .string()
          .optional()
          .describe(
            'IANA time zone the days are counted in, e.g. "Europe/Berlin". Default UTC.',
          ),
        programId: z.uuid().optional().describe("Default: every program"),
      },
      annotations: readOnly,
    },
    (query) =>
      apiResult(() =>
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/stats", {
            params: { ...params, query: defined(query) },
          }),
        ),
      ),
  );
  server.registerTool(
    "get_report",
    {
      description:
        "A deeper report over any range of up to 366 days: rows split by affiliate, program, link (referral code), source (how customers were credited), referrer (host the click came from) or landing_page, each with clicks, referred and paying customers, conversion rate, sales and commissions per currency, best first; plus the range's totals and the same number of days before it, to compare. Amounts are integer minor units as strings with their currency.",
      inputSchema: {
        by: z
          .enum(REPORT_DIMENSIONS)
          .optional()
          .describe("What each row is. Default affiliate"),
        from: z.iso
          .date()
          .optional()
          .describe("First day, YYYY-MM-DD. Default 29 days before to"),
        to: z.iso
          .date()
          .optional()
          .describe("Last day, included, YYYY-MM-DD. Default today"),
        tz: z
          .string()
          .optional()
          .describe(
            'IANA time zone the days are counted in, e.g. "Europe/Berlin". Default UTC.',
          ),
        programId: z.uuid().optional().describe("Default: every program"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("At most this many rows. Default 50"),
      },
      annotations: readOnly,
    },
    (query) =>
      apiResult(() =>
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/reports", {
            params: { ...params, query: defined(query) },
          }),
        ),
      ),
  );
}

function registerProgramWrites(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "create_program",
    {
      description: `Start a new affiliate program; its public sign-up page lives at the slug. Defaults: manual approval, last-click attribution, 60 cookie days, 30 hold days before a commission is due, no customer coupon, no performance tiers, commission emails on. ${ruleNote} Confirm the terms with the owner before creating. Owners and admins only.`,
      inputSchema: NewProgramJson,
      annotations: changes,
    },
    ({ commission, ...settings }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST("/v1/workspaces/{workspaceId}/programs", {
            params: { path: { workspaceId } },
            body: { ...settings, commission: defined(commission) },
          }),
        ),
      ),
  );
  server.registerTool(
    "update_program",
    {
      description: `Change a program's settings; fields left out stay as they are. A new commission rule or tiers apply to commissions earned from now on; commissions already earned keep the rule they were worked out with. commissionTiers raise the recurring percentage once an affiliate has brought that many paying customers (null removes them); customerCouponId null removes the coupon; commissionEmails false stops emailing affiliates when they earn. ${ruleNote} Confirm changes to terms with the owner first. Owners and admins only.`,
      inputSchema: ProgramChangesJson.extend({ programId: z.uuid() }),
      annotations: changes,
    },
    ({ programId, commission, ...settings }) =>
      apiResult(() =>
        dataOrThrow(
          api.PATCH("/v1/workspaces/{workspaceId}/programs/{programId}", {
            params: { path: { workspaceId, programId } },
            body: {
              ...defined(settings),
              ...(commission ? { commission: defined(commission) } : {}),
            },
          }),
        ),
      ),
  );
}
