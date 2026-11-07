import { ApiError } from "@dop/api-client";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
};

export const changes = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};

/** Throws away saved work; agents should ask before calling. */
export const destructive = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: false,
};

export function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

/**
 * A tool's answer: the API's response as JSON, or, when the API refused,
 * its status and plain-language reasons, so the agent can explain them.
 */
export function apiResult(
  run: () => Promise<unknown>,
): Promise<CallToolResult> {
  return apiText(async () => JSON.stringify(await run()));
}

/** Like `apiResult`, for an answer that's already text, such as a file. */
export async function apiText(
  run: () => Promise<string>,
): Promise<CallToolResult> {
  try {
    return textResult(await run());
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const reasons = error.problems.length ? ` ${error.problems.join(" ")}` : "";
    return {
      ...textResult(
        `Day One Partner API returned ${error.status} (${error.message}).${reasons}`,
      ),
      isError: true,
    };
  }
}
