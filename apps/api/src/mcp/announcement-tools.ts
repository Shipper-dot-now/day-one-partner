import { dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { apiResult, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const path = "/v1/workspaces/{workspaceId}/announcements";

/** Emails people outside the workspace, and can't be taken back. */
const emailsAffiliates = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: true,
};

const programId = z
  .uuid()
  .optional()
  .describe("Only this program's affiliates; left out for every program's.");

/** Announcements: the company's own emails to its approved affiliates. */
export function registerAnnouncementTools(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "list_announcements",
    {
      description:
        "List the announcements the workspace emailed its affiliates, newest first (the latest 50): subject, text, program (null for all), how many people each went to, who sent it and when.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(() =>
        dataOrThrow(api.GET(path, { params: { path: { workspaceId } } })),
      ),
  );
  server.registerTool(
    "count_announcement_audience",
    {
      description:
        "How many people an announcement would reach: approved affiliates of every program (or one), each counted once, leaving out anyone who stopped the company's announcements.",
      inputSchema: { programId },
      annotations: readOnly,
    },
    (input) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(`${path}/audience`, {
            params: {
              path: { workspaceId },
              query: input.programId ? { programId: input.programId } : {},
            },
          }),
        ),
      ),
  );
  server.registerTool(
    "send_announcement",
    {
      description:
        "Email an announcement to the company's approved affiliates, in its name and branding, with a link to its affiliate dashboard and one to stop these emails. Plain text: a blank line starts a new paragraph. Show the owner the exact subject, text and audience count and get their yes first: emails can't be taken back. test: true sends it to the owner alone, to check it. At most 3 real sends a day and 10 tests an hour. Owners and admins only.",
      inputSchema: {
        subject: z.string().min(1).max(150),
        body: z.string().min(1).max(10_000),
        programId,
        test: z
          .boolean()
          .optional()
          .describe("Send only to yourself, to see how it looks."),
      },
      annotations: emailsAffiliates,
    },
    (input) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(path, {
            params: { path: { workspaceId } },
            body: {
              subject: input.subject,
              body: input.body,
              ...(input.programId ? { programId: input.programId } : {}),
              ...(input.test ? { test: true } : {}),
            },
          }),
        ),
      ),
  );
}
