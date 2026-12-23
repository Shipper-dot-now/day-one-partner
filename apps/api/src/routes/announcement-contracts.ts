import { createRoute, z } from "@hono/zod-openapi";
import {
  AnnouncementJson,
  AnnouncementSentJson,
  AudienceJson,
  NewAnnouncementJson,
  SubscriptionJson,
} from "../announcements/json.ts";
import type { requireWorkspace } from "../auth/middleware.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const Params = z.object({ workspaceId: z.string().min(1) });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const path = "/v1/workspaces/{workspaceId}/announcements";
const noProgram = errorResponse("No such program in this workspace");
const Token = z.string().regex(/^[0-9a-f]{32}$/);
const unknownLink = errorResponse("The link is unknown or was mistyped");

/** The announcement routes' contracts: members read, managers send. */
export function announcementContracts(guards: {
  members: ReturnType<typeof requireWorkspace>;
  managers: ReturnType<typeof requireWorkspace>;
}) {
  const list = createRoute({
    method: "get",
    path,
    summary: "The announcements the workspace emailed its affiliates",
    middleware: [guards.members] as const,
    request: { params: Params },
    responses: {
      200: {
        description: "The latest 50, newest first",
        content: json(z.object({ announcements: z.array(AnnouncementJson) })),
      },
      ...workspaceErrors,
    },
  });
  const audience = createRoute({
    method: "get",
    path: `${path}/audience`,
    summary: "How many affiliates an announcement would reach",
    middleware: [guards.members] as const,
    request: {
      params: Params,
      query: z.object({ programId: z.uuid().optional() }),
    },
    responses: {
      200: { description: "The count", content: json(AudienceJson) },
      ...workspaceErrors,
      404: noProgram,
    },
  });
  const send = createRoute({
    method: "post",
    path,
    summary: "Email an announcement to the workspace's approved affiliates",
    description:
      "Goes to every approved affiliate of every program, or of `programId`'s, once per person, in the company's name and branding, with a link to stop them. People who stopped the company's announcements are left out. `test: true` sends it to you alone. At most 3 a day, and 10 tests an hour.",
    middleware: [guards.managers] as const,
    request: {
      params: Params,
      body: { required: true, content: json(NewAnnouncementJson) },
    },
    responses: {
      202: {
        description: "Queued; the emails go out over the next minutes",
        content: json(AnnouncementSentJson),
      },
      ...workspaceErrors,
      404: noProgram,
      409: errorResponse("No approved affiliates to send to (no_recipients)"),
      429: errorResponse("Too many sends; Retry-After says when to try again"),
    },
  });
  const subscription = createRoute({
    method: "get",
    path: "/v1/announcements/subscription",
    summary: "Whether a stop link's person still gets the announcements",
    request: { query: z.object({ token: Token }) },
    responses: {
      200: {
        description: "The company and state",
        content: json(SubscriptionJson),
      },
      400: errorResponse("Not a stop link's token"),
      404: unknownLink,
    },
  });
  const setSubscription = createRoute({
    method: "post",
    path: "/v1/announcements/subscription",
    summary: "Stop or restart a company's announcements, from an email's link",
    request: {
      body: {
        required: true,
        content: json(z.object({ token: Token, subscribed: z.boolean() })),
      },
    },
    responses: {
      200: { description: "The new state", content: json(SubscriptionJson) },
      400: errorResponse("Not a stop link's token"),
      404: unknownLink,
    },
  });
  return { list, audience, send, subscription, setSubscription };
}
