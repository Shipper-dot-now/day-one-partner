import {
  buildToolArguments,
  type Flag,
  flagValue,
  normalizeToolName,
} from "./args.ts";
import { CliError, USAGE } from "./errors.ts";
import { type Io, readStdin } from "./io.ts";
import type { McpClient, Tool, ToolResult } from "./mcp-client.ts";
import {
  formatToolHelp,
  formatToolList,
  toolResultText,
  unknownToolMessage,
} from "./output.ts";
import { expandShorthandItems } from "./schema.ts";

export type Command = {
  client: McpClient;
  flags: Flag[];
  wantJson: boolean;
  io: Io;
};

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function findTool(client: McpClient, rawName: string): Promise<Tool> {
  const name = normalizeToolName(rawName);
  const tools = await client.listTools();
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new CliError(unknownToolMessage(name, tools), USAGE);
  return tool;
}

export async function runTools(
  requested: string | undefined,
  { client, wantJson, io }: Command,
): Promise<void> {
  if (requested) {
    const tool = await findTool(client, requested);
    io.stdout.write(wantJson ? json(tool) : `${formatToolHelp(tool)}\n`);
    return;
  }
  const tools = await client.listTools();
  io.stdout.write(
    wantJson
      ? json(tools)
      : `${formatToolList(tools)}\n\nRun \`dop tools <tool>\` for its arguments.\n`,
  );
}

async function inputArguments(
  input: string | true | undefined,
  io: Io,
): Promise<Record<string, unknown>> {
  if (input === undefined) return {};
  if (input === true) throw new CliError("--input needs JSON, or -", USAGE);
  const raw = input === "-" ? await readStdin(io.stdin) : input;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CliError("--input must be a JSON object", USAGE);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new CliError("--input must be a JSON object", USAGE);
  }
  return parsed as Record<string, unknown>;
}

/**
 * The MCP SDK drops unknown arguments, so a misspelled filter would run the
 * tool without it. Refuse instead.
 */
function checkArgumentNames(tool: Tool, args: Record<string, unknown>): void {
  const properties = tool.inputSchema?.properties;
  if (!properties || tool.inputSchema?.additionalProperties) return;
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(properties, key)) {
      throw new CliError(
        `Unknown argument "${key}" for ${tool.name}. Run \`dop tools ${tool.name}\` for its arguments.`,
        USAGE,
      );
    }
  }
}

function printResult(result: ToolResult, wantJson: boolean, io: Io): void {
  if (wantJson) {
    io.stdout.write(json(result.structuredContent ?? result.content ?? null));
  } else {
    io.stdout.write(`${toolResultText(result)}\n`);
  }
  if (result.isError) {
    // The reasons are already on stdout for agents; the exit code is what
    // scripts and CI branch on.
    throw new CliError("", 1);
  }
}

export async function runCall(
  toolName: string,
  { client, flags, wantJson, io }: Command,
): Promise<void> {
  const tool = await findTool(client, toolName);
  if (flagValue(flags, "help") !== undefined) {
    io.stdout.write(`${formatToolHelp(tool)}\n`);
    return;
  }
  // Flags override --input, so a script can template a base object.
  const args = {
    ...expandShorthandItems(
      await inputArguments(flagValue(flags, "input"), io),
      tool.inputSchema,
    ),
    ...buildToolArguments(flags, tool.inputSchema),
  };
  checkArgumentNames(tool, args);
  printResult(await client.callTool(tool.name, args), wantJson, io);
}

/** The workspace this login reaches, and what's set up there. */
export function runWhoami(command: Command): Promise<void> {
  return runCall("get_setup_status", command);
}

/**
 * Everything an agent needs to set Day 1 Partner up end to end: the setup
 * guide, then where this workspace stands.
 */
export async function runSetup({ client, wantJson, io }: Command) {
  const guide = await client.callTool("get_setup_guide", {});
  const status = await client.callTool("get_setup_status", {});
  if (wantJson) {
    io.stdout.write(
      json({
        guide: toolResultText(guide),
        status: status.structuredContent ?? toolResultText(status),
      }),
    );
    return;
  }
  io.stdout.write(
    `${toolResultText(guide)}\n\n---\n\nThis workspace now:\n\n${toolResultText(status)}\n\nRun any step with \`dop <tool> --arg value\`; \`dop tools\` lists them.\n`,
  );
}
