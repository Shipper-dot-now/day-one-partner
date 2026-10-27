import { z } from "@hono/zod-openapi";

/** The body of every error response. */
export const ErrorBody = z
  .object({
    error: z.string(),
    /** Plain-language reasons, when the request broke a business rule. */
    problems: z.array(z.string()).optional(),
  })
  .openapi("Error");

export function errorResponse(description: string) {
  return {
    description,
    content: { "application/json": { schema: ErrorBody } },
  } as const;
}

/**
 * The errors any route behind `requireWorkspace` can return. Not `as const`:
 * readonly keys hide these statuses from the routes' typed responses.
 */
export const workspaceErrors = {
  401: errorResponse("Not signed in"),
  402: errorResponse(
    "The workspace is locked until the owner adds a card or pays; its billing routes stay open",
  ),
  403: errorResponse("Role not allowed"),
  404: errorResponse("No such workspace"),
};
