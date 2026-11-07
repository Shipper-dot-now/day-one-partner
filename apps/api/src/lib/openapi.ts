import { z } from "@hono/zod-openapi";
import type { Context } from "hono";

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
  400: errorResponse(
    "The request doesn't match the schema; `problems` says where (invalid_request)",
  ),
  401: errorResponse("Not signed in"),
  402: errorResponse(
    "The workspace is locked until the owner adds a card or pays; its billing routes stay open",
  ),
  403: errorResponse("Role not allowed"),
  404: errorResponse("No such workspace"),
};

/** Where a validation issue was found, in the words of an HTTP request. */
const LOCATIONS: Record<string, string> = {
  json: "body",
  form: "body",
  query: "query",
  param: "path",
  header: "header",
  cookie: "cookie",
};

type Issue = { path: PropertyKey[]; message: string };

/**
 * One problem per issue, as `body.commission.reward.basisPoints: Too big…`.
 * Zod's messages name the expected type, option or limit, never the value
 * sent, so nothing secret the caller sent is echoed back.
 */
export function validationProblems(target: string, issues: Issue[]) {
  const location = LOCATIONS[target] ?? target;
  return issues.map((issue) => {
    const path = issue.path
      .map((part) =>
        typeof part === "number" ? `[${part}]` : `.${String(part)}`,
      )
      .join("");
    return `${location}${path}: ${issue.message}`;
  });
}

/**
 * Every route's answer to a request its schema refuses: 400
 * `{ error: "invalid_request", problems }`, set once on the app as
 * zod-openapi's default hook (sub-apps inherit it).
 */
export function invalidRequest(
  result: { target: string } & (
    | { success: true }
    | { success: false; error: { issues: Issue[] } }
  ),
  c: Context,
) {
  if (result.success) return undefined;
  return c.json(
    {
      error: "invalid_request",
      problems: validationProblems(result.target, result.error.issues),
    },
    400,
  );
}
