import { z } from "@hono/zod-openapi";

/** The body of every error response. */
export const ErrorBody = z.object({ error: z.string() }).openapi("Error");

function errorResponse(description: string) {
  return {
    description,
    content: { "application/json": { schema: ErrorBody } },
  } as const;
}

/** The errors any route behind `requireWorkspace` can return. */
export const workspaceErrors = {
  401: errorResponse("Not signed in"),
  403: errorResponse("Role not allowed"),
  404: errorResponse("No such workspace"),
} as const;
