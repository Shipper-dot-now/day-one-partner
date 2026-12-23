import { CliError, USAGE } from "./errors.ts";
import type { JsonSchema } from "./schema.ts";
import { VERSION } from "./version.ts";

const MCP_PATH = "/v1/mcp";
const MCP_PROTOCOL_VERSION = "2025-06-18";

export type Tool = {
  name: string;
  description?: string;
  inputSchema?: JsonSchema;
  annotations?: Record<string, unknown>;
};

export type ToolResult = {
  content?: { type: string; text?: string }[];
  structuredContent?: unknown;
  isError?: boolean;
};

/** Where a request's `Authorization` header comes from. */
export type Credential = {
  /** The bearer token to send, refreshing it first if it has expired. */
  token(): Promise<string>;
  /** After a 401: try once to get a new token. True when there is one. */
  renew(): Promise<boolean>;
  /** What to tell the person when the server still says no. */
  rejectedMessage: string;
};

export type ClientOptions = {
  url: string;
  timeoutMs: number;
  credential: Credential;
  fetchImpl?: typeof fetch;
};

export type McpClient = {
  listTools(): Promise<Tool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
};

type RpcBody = {
  jsonrpc?: string;
  id?: number;
  result?: { tools?: Tool[]; nextCursor?: unknown; content?: unknown[] };
  error?: { message?: string } | string;
  error_description?: string;
};

// Node's fetch says only "fetch failed"; the cause names the real problem
// (ENOTFOUND, ECONNREFUSED, a certificate error).
function networkFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause as { code?: string; message?: string } | undefined;
  const detail = cause?.code ?? cause?.message;
  return detail && detail !== error.message
    ? `${error.message} (${detail})`
    : error.message;
}

function httpFailure(status: number, body: RpcBody | undefined): string {
  if (typeof body?.error === "string") {
    return body.error_description || body.error;
  }
  if (body?.error?.message) return body.error.message;
  if (status === 429) {
    return "Too many requests to Day 1 Partner. Wait a minute, then try again.";
  }
  if (status === 402) {
    return "This workspace is locked until its owner pays. Open Billing in the dashboard.";
  }
  if (status >= 500) {
    return `Day 1 Partner isn't answering normally (HTTP ${status}). Try again in a few minutes.`;
  }
  return `Unexpected answer from Day 1 Partner (HTTP ${status})`;
}

async function readBody(response: Response): Promise<RpcBody | undefined> {
  try {
    return (await response.json()) as RpcBody;
  } catch {
    return undefined;
  }
}

export function createClient(options: ClientOptions): McpClient {
  const { url, timeoutMs, credential } = options;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const endpoint = url + MCP_PATH;
  let nextId = 1;

  async function post(method: string, params: unknown, id: number) {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${await credential.token()}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
          "User-Agent": `day-one-partner-cli/${VERSION}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal,
      });
      return { response, body: await readBody(response) };
    } catch (error) {
      if (error instanceof CliError) throw error;
      if (signal.aborted) {
        throw new CliError(
          `No answer from ${url} within ${timeoutMs / 1000}s. A change may still have been made: check the dashboard before retrying. Set DOP_TIMEOUT to wait longer.`,
        );
      }
      throw new CliError(`Could not reach ${url}: ${networkFailure(error)}`);
    }
  }

  async function rpc(method: string, params: unknown) {
    const id = nextId++;
    let { response, body } = await post(method, params, id);
    if (response.status === 401 && (await credential.renew())) {
      ({ response, body } = await post(method, params, id));
    }
    if (response.status === 401) {
      throw new CliError(credential.rejectedMessage, USAGE);
    }
    if (!response.ok || body === undefined || body.error) {
      throw new CliError(httpFailure(response.status, body));
    }
    if (body.jsonrpc !== "2.0" || body.id !== id || !body.result) {
      throw new CliError(`Unexpected MCP answer to ${method} from ${endpoint}`);
    }
    return body.result;
  }

  return {
    async listTools() {
      const tools: Tool[] = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const result = await rpc("tools/list", cursor ? { cursor } : {});
        tools.push(...(result.tools ?? []));
        const next = result.nextCursor;
        if (
          next !== undefined &&
          (typeof next !== "string" || seen.has(next))
        ) {
          throw new CliError("The tool list came back with a bad cursor.");
        }
        cursor = next;
        if (cursor) seen.add(cursor);
      } while (cursor);
      return tools;
    },
    async callTool(name, args) {
      const result = await rpc("tools/call", { name, arguments: args });
      return result as ToolResult;
    },
  };
}
