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

export function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

/**
 * A tool's answer: the API's response as JSON, or, when the API refused,
 * its status and plain-language reasons, so the agent can explain them.
 */
export async function apiResult(
  run: () => Promise<unknown>,
): Promise<CallToolResult> {
  try {
    return textResult(JSON.stringify(await run()));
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
