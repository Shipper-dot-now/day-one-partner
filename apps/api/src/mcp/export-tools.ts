import { type ApiClient, dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ExportQuery } from "../exports/filters.ts";
import { defined } from "./inputs.ts";
import { apiText, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

/** Rows an agent gets at most; the dashboard and API export everything. */
export const MCP_EXPORT_ROWS = 5000;

type Kind = "affiliates" | "commissions" | "customers";
type Query = { programId?: string; from?: string; to?: string; limit: number };

function download(
  api: ApiClient,
  workspaceId: string,
  kind: Kind,
  query: Query,
) {
  const params = { path: { workspaceId }, query };
  switch (kind) {
    case "affiliates":
      return api.GET("/v1/workspaces/{workspaceId}/exports/affiliates.csv", {
        params,
        parseAs: "text",
      });
    case "commissions":
      return api.GET("/v1/workspaces/{workspaceId}/exports/commissions.csv", {
        params,
        parseAs: "text",
      });
    case "customers":
      return api.GET("/v1/workspaces/{workspaceId}/exports/customers.csv", {
        params,
        parseAs: "text",
      });
  }
}

/**
 * The first `count` records of a CSV file (the header counts as one), and
 * whether more follow. A line break inside quotes is part of a field.
 */
export function firstRecords(text: string, count: number) {
  let quoted = false;
  let records = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === "\n" && ++records === count) {
      return { text: text.slice(0, i + 1), more: i + 1 < text.length };
    }
  }
  return { text, more: false };
}

const columnsNote =
  "Money columns come twice: a decimal in major units (e.g. net_amount 10.00) and the exact integer of minor units (net_amount_minor 1000), with a currency column.";

const TOOLS: Record<Kind, { name: string; description: string }> = {
  affiliates: {
    name: "export_affiliates",
    description:
      "Export affiliates and applicants as CSV: id, program, name, email, status, applied and decided dates, referral codes, custom rate (empty on the program's rate) and paying customers. from/to filter on when they applied.",
  },
  commissions: {
    name: "export_commissions",
    description: `Export commissions in the current Stripe mode as CSV, oldest payment first: affiliate, program, Stripe customer, invoice and payment, sale, earned and net amounts, adjustments total, status, review, customer_paid_at and due_at. from/to filter on when the customer paid. ${columnsNote}`,
  },
  customers: {
    name: "export_customers",
    description:
      "Export referred customers in the current Stripe mode as CSV: Stripe customer ID, the affiliate and program they're credited to, when, and how (source: checkout, customer_metadata, subscription_metadata, promotion_code, signup, import or manual). from/to filter on referred_at.",
  },
};

/** CSV exports for agents, capped at MCP_EXPORT_ROWS rows. */
export function registerExportTools(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  for (const kind of ["affiliates", "commissions", "customers"] as const) {
    const { name, description } = TOOLS[kind];
    server.registerTool(
      name,
      {
        description: `${description} Dates are ISO 8601 (a bare date for \`to\` includes that day, UTC). Returns at most ${MCP_EXPORT_ROWS.toLocaleString("en-US")} rows and says when there were more; the dashboard's Export CSV and the API return everything. Anyone in the workspace.`,
        inputSchema: ExportQuery.omit({ limit: true }),
        annotations: readOnly,
      },
      async (filters): Promise<CallToolResult> => {
        let more = false;
        const result = await apiText(async () => {
          const csv = await dataOrThrow(
            download(api, workspaceId, kind, {
              ...defined(filters),
              limit: MCP_EXPORT_ROWS + 1,
            }),
          );
          const first = firstRecords(csv, MCP_EXPORT_ROWS + 1);
          more = first.more;
          return first.text;
        });
        if (!more) return result;
        const note = `Only the first ${MCP_EXPORT_ROWS.toLocaleString("en-US")} rows. Narrow the dates or program, or download everything from the dashboard.`;
        return { content: [...result.content, { type: "text", text: note }] };
      },
    );
  }
}
