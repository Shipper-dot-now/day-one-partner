import { dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PromoPostInputJson } from "../programs/json.ts";
import { apiResult, changes, destructive, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const codesPath =
  "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}/promotion-codes";
const postsPath = "/v1/workspaces/{workspaceId}/programs/{programId}/posts";

/** What promoters share: Stripe promotion codes and ready-made posts. */
export function registerPromoTools(server: McpServer, context: McpContext) {
  registerPromotionCodeTools(server, context);
  registerPostReads(server, context);
  registerPostWrites(server, context);
}

function registerPromotionCodeTools(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "list_promotion_codes",
    {
      description:
        "List the Stripe promotion codes assigned to an affiliate in the current Stripe mode. A customer who checks out with an active one is credited to the affiliate; a disabled one (disabledAt set) credits no new customers.",
      inputSchema: { affiliateId: z.uuid() },
      annotations: readOnly,
    },
    ({ affiliateId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(codesPath, {
            params: { path: { workspaceId, affiliateId } },
          }),
        ),
      ),
  );
  server.registerTool(
    "assign_promotion_code",
    {
      description:
        "Assign an existing Stripe promotion code (its ID, promo_…, made in the company's Stripe dashboard) to an affiliate, so customers who use it are credited to them. A code belongs to one affiliate. Owners and admins only.",
      inputSchema: {
        affiliateId: z.uuid(),
        promotionCodeId: z.string().regex(/^promo_[A-Za-z0-9]+$/),
      },
      annotations: changes,
    },
    ({ affiliateId, promotionCodeId }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(codesPath, {
            params: { path: { workspaceId, affiliateId } },
            body: { promotionCodeId },
          }),
        ),
      ),
  );
  server.registerTool(
    "remove_promotion_code",
    {
      description:
        "Stop a promotion code crediting new customers to the affiliate. Customers it already credited stay theirs. It can't be turned back on; ask the owner first. Owners and admins only.",
      inputSchema: { affiliateId: z.uuid(), assignmentId: z.uuid() },
      annotations: destructive,
    },
    ({ affiliateId, assignmentId }) =>
      apiResult(async () => {
        await dataOrThrow(
          api.DELETE(`${codesPath}/{assignmentId}`, {
            params: { path: { workspaceId, affiliateId, assignmentId } },
          }),
        );
        return { assignmentId, removed: true };
      }),
  );
}

function registerPostReads(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "list_promo_posts",
    {
      description:
        "List a program's ready-made posts that promoters copy and share from their portal, oldest first.",
      inputSchema: { programId: z.uuid() },
      annotations: readOnly,
    },
    ({ programId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(postsPath, { params: { path: { workspaceId, programId } } }),
        ),
      ),
  );
}

function registerPostWrites(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  const postNote =
    "Promoters see it in their portal; {link} in the body becomes each promoter's own referral link. Owners and admins only.";
  server.registerTool(
    "create_promo_post",
    {
      description: `Write a post for a program's promoters to share. ${postNote}`,
      inputSchema: PromoPostInputJson.extend({ programId: z.uuid() }),
      annotations: changes,
    },
    ({ programId, ...body }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(postsPath, {
            params: { path: { workspaceId, programId } },
            body,
          }),
        ),
      ),
  );
  server.registerTool(
    "update_promo_post",
    {
      description: `Rewrite a post's title and body. ${postNote}`,
      inputSchema: PromoPostInputJson.extend({
        programId: z.uuid(),
        postId: z.uuid(),
      }),
      annotations: changes,
    },
    ({ programId, postId, ...body }) =>
      apiResult(() =>
        dataOrThrow(
          api.PUT(`${postsPath}/{postId}`, {
            params: { path: { workspaceId, programId, postId } },
            body,
          }),
        ),
      ),
  );
  server.registerTool(
    "delete_promo_post",
    {
      description:
        "Remove a post from promoters' portals. It can't be brought back; ask the owner first. Owners and admins only.",
      inputSchema: { programId: z.uuid(), postId: z.uuid() },
      annotations: destructive,
    },
    ({ programId, postId }) =>
      apiResult(async () => {
        await dataOrThrow(
          api.DELETE(`${postsPath}/{postId}`, {
            params: { path: { workspaceId, programId, postId } },
          }),
        );
        return { postId, removed: true };
      }),
  );
}
