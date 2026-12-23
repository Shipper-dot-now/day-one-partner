import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { Io } from "../src/io.ts";
import type { Tool } from "../src/mcp-client.ts";

export const URL_BASE = "https://dop.test";

export const TOOLS: Tool[] = [
  {
    name: "get_setup_status",
    description: "Read the workspace's tracker script. More text.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "get_setup_guide",
    description: "Read integration instructions.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_affiliates",
    description: "A program's affiliates.",
    inputSchema: {
      type: "object",
      properties: {
        programId: { type: "string" },
        limit: { type: "integer" },
        verified: { type: "boolean" },
        statuses: { type: "array", items: { type: "string" } },
        codes: {
          type: "array",
          items: {
            type: "object",
            properties: { code: { type: "string" }, note: { type: "string" } },
            required: ["code"],
          },
        },
      },
      required: ["programId"],
      additionalProperties: false,
    },
  },
  {
    name: "review_commission",
    description: "Approves or rejects a held commission.",
    inputSchema: {
      type: "object",
      properties: { decision: { type: "string" } },
    },
    annotations: { destructiveHint: true },
  },
];

export type Call = { method: string; params: unknown; auth: string | null };

type Handler = (
  call: Call,
) => { status?: number; result?: unknown } | undefined;

/** A fake MCP server: answers tools/list from TOOLS and tools/call through `onCall`. */
export function fakeMcp(onCall: Handler = () => undefined) {
  const calls: Call[] = [];
  const answer = (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    if (!url.endsWith("/v1/mcp")) throw new Error(`unexpected ${url}`);
    const body = JSON.parse(String(init?.body)) as {
      id: number;
      method: string;
      params: unknown;
    };
    const headers = new Headers(init?.headers);
    const call = {
      method: body.method,
      params: body.params,
      auth: headers.get("authorization"),
    };
    calls.push(call);
    const custom = onCall(call);
    if (custom?.status && custom.status !== 200) {
      return Response.json(custom.result ?? {}, { status: custom.status });
    }
    const result =
      custom?.result ??
      (body.method === "tools/list"
        ? { tools: TOOLS }
        : {
            content: [
              { type: "text", text: `ran ${JSON.stringify(body.params)}` },
            ],
          });
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
  const fetchImpl = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    Promise.resolve().then(() => answer(input, init))) as typeof fetch;
  return { calls, fetchImpl };
}

export function textSink() {
  let text = "";
  return {
    write(chunk: string) {
      text += chunk;
      return true;
    },
    get text() {
      return text;
    },
  };
}

/** A test Io with its own config directory, so no real login is touched. */
export function testIo(overrides: Partial<Io> & { stdinText?: string } = {}) {
  const stdout = textSink();
  const stderr = textSink();
  const configHome = mkdtempSync(join(tmpdir(), "dop-cli-"));
  const io: Io = {
    env: { XDG_CONFIG_HOME: configHome, DOP_URL: URL_BASE },
    stdin: Readable.from([overrides.stdinText ?? ""]),
    stdout,
    stderr,
    fetch: fakeMcp().fetchImpl,
    openBrowser: () => undefined,
    startLoopback: () => Promise.reject(new Error("no loopback in this test")),
    loginTimeoutMs: 1000,
    ...overrides,
  };
  return { io, stdout, stderr, configHome };
}
