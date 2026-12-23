import type { Tool, ToolResult } from "./mcp-client.ts";
import {
  arrayItemSchema,
  type JsonSchema,
  schemaType,
  shorthandItemKey,
} from "./schema.ts";

export function toolResultText(result: ToolResult): string {
  return (result.content ?? [])
    .filter((item) => item.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n");
}

function firstSentence(text: string): string {
  return text.split(/(?<=\.)\s/)[0] ?? "";
}

export function formatToolList(tools: Tool[]): string {
  const width = Math.max(0, ...tools.map((tool) => tool.name.length));
  return tools
    .map(
      (tool) =>
        `${tool.name.padEnd(width)}  ${firstSentence(tool.description ?? "")}`,
    )
    .join("\n");
}

function typeLabel(schema: JsonSchema): string {
  const type = schemaType(schema) ?? "value";
  if (type !== "array") return type;
  const item = arrayItemSchema(schema);
  return `${shorthandItemKey(item) ?? schemaType(item) ?? "value"}[]`;
}

function argumentDetail(schema: JsonSchema): string {
  const item = arrayItemSchema(schema);
  const enumValues = schema.enum ?? item?.enum;
  const shorthandKey = shorthandItemKey(item);
  return [
    schema.description,
    enumValues ? `One of: ${enumValues.join(", ")}` : undefined,
    shorthandKey
      ? `Comma-separated, or JSON objects with "${shorthandKey}" and: ${Object.keys(item?.properties ?? {}).join(", ")}.`
      : undefined,
  ]
    .filter(Boolean)
    .join(" ");
}

function annotationNote(tool: Tool): string | undefined {
  if (tool.annotations?.destructiveHint === true) {
    return "Changes money owed or can't be undone: check with the owner first.";
  }
  if (tool.annotations?.readOnlyHint === true) return "Read-only.";
  return undefined;
}

export function formatToolHelp(tool: Tool): string {
  const lines = [tool.name, "", tool.description ?? ""];
  const note = annotationNote(tool);
  if (note) lines.push("", note);
  lines.push("");
  const properties = tool.inputSchema?.properties ?? {};
  const required = new Set(tool.inputSchema?.required ?? []);
  const names = Object.keys(properties);
  if (names.length === 0) lines.push("No arguments.");
  else lines.push("Arguments");
  for (const name of names) {
    const schema = properties[name] ?? {};
    const flag = `  --${name} <${typeLabel(schema)}>${required.has(name) ? " (required)" : ""}`;
    const detail = argumentDetail(schema);
    lines.push(detail ? `${flag}\n      ${detail}` : flag);
  }
  const example = [...required].map((name) => ` --${name} …`).join("");
  lines.push("", `Example: dop ${tool.name}${example}`);
  return lines.join("\n");
}

export function unknownToolMessage(name: string, tools: Tool[]): string {
  const close = tools
    .map((tool) => tool.name)
    .filter((tool) => tool.includes(name) || name.includes(tool))
    .slice(0, 5);
  return [
    `Unknown tool or command: ${name}`,
    close.length > 0 ? `Did you mean: ${close.join(", ")}?` : undefined,
    "Run `dop tools` to list tools, or `dop --help`.",
  ]
    .filter(Boolean)
    .join("\n");
}
