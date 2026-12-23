import { CliError, USAGE } from "./errors.ts";
import {
  arrayItemSchema,
  type JsonSchema,
  schemaType,
  shorthandItemKey,
} from "./schema.ts";

/** A flag's raw value: a string, or `true` when it was given bare. */
export type RawValue = string | true;
export type Flag = [name: string, value: RawValue];
export type ParsedArgv = { positionals: string[]; flags: Flag[] };

// The CLI's own flags. Connection settings come from the environment or
// `dop login`, never flags, so no tool argument is ever shadowed.
const CLI_FLAGS = new Set(["json", "input", "help"]);
// Switches never take a value, so `dop --json list_programs` keeps the tool
// name as the command rather than reading it as --json's value.
const SWITCH_FLAGS = new Set(["json", "help", "version", "no-browser"]);

function parseFlag(argv: string[], index: number, flags: Flag[]): number {
  const body = (argv[index] ?? "").slice(2);
  const equals = body.indexOf("=");
  if (equals !== -1) {
    flags.push([body.slice(0, equals), body.slice(equals + 1)]);
    return index;
  }
  const next = argv[index + 1];
  if (SWITCH_FLAGS.has(body) || next === undefined || next.startsWith("--")) {
    flags.push([body, true]);
    return index;
  }
  flags.push([body, next]);
  return index + 1;
}

/**
 * Splits argv into positionals and `--flag value` pairs. Values stay strings:
 * only the tool's schema knows `--limit 10` is a number.
 */
export function parseArgv(argv: string[]): ParsedArgv {
  const positionals: string[] = [];
  const flags: Flag[] = [];
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index] ?? "";
    if (token === "--") {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (token.startsWith("--") && token.length > 2) {
      index = parseFlag(argv, index, flags);
    } else if (token === "-h") {
      flags.push(["help", true]);
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

export function flagValue(flags: Flag[], name: string): RawValue | undefined {
  return flags.findLast(([flag]) => flag === name)?.[1];
}

export function kebabToCamel(name: string): string {
  return name.replace(/-([a-z0-9])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
}

export function normalizeToolName(name: string): string {
  return name.replaceAll("-", "_");
}

function parseJsonFlag(raw: string, flagName: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new CliError(`--${flagName} must be JSON`, USAGE);
  }
}

function coerceNumber(raw: string, flagName: string): number {
  const value = Number(raw);
  if (raw.trim() === "" || Number.isNaN(value)) {
    throw new CliError(`--${flagName} must be a number, got "${raw}"`, USAGE);
  }
  return value;
}

function coerceBoolean(raw: string, flagName: string): boolean {
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new CliError(`--${flagName} must be true or false`, USAGE);
}

export function coerceScalar(
  raw: RawValue,
  type: string | undefined,
  flagName: string,
): unknown {
  if (raw === true) {
    if (type === "boolean" || type === undefined) return true;
    throw new CliError(`--${flagName} needs a value`, USAGE);
  }
  if (type === "number" || type === "integer") {
    return coerceNumber(raw, flagName);
  }
  if (type === "boolean") return coerceBoolean(raw, flagName);
  if (type === "object") return parseJsonFlag(raw, flagName);
  return raw;
}

function arrayParts(raw: string, flagName: string): unknown[] {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    const parsed = parseJsonFlag(trimmed, flagName);
    if (!Array.isArray(parsed)) {
      throw new CliError(`--${flagName} must be a JSON array`, USAGE);
    }
    return parsed;
  }
  if (trimmed.startsWith("{")) return [parseJsonFlag(trimmed, flagName)];
  return trimmed
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function arrayValues(
  raw: RawValue,
  schema: JsonSchema | undefined,
  flagName: string,
): unknown[] {
  if (raw === true) throw new CliError(`--${flagName} needs a value`, USAGE);
  const itemSchema = arrayItemSchema(schema);
  const itemType = schemaType(itemSchema);
  const shorthandKey = shorthandItemKey(itemSchema);
  return arrayParts(raw, flagName).map((part) => {
    if (typeof part !== "string") return part;
    if (shorthandKey) return { [shorthandKey]: part };
    return coerceScalar(part, itemType, flagName);
  });
}

/**
 * Turns flags into a tool's `arguments`, typed by its JSON Schema. Arrays
 * take commas, JSON or a repeated flag. Unknown names are checked later,
 * after --input is merged in.
 */
export function buildToolArguments(
  flags: Flag[],
  inputSchema: JsonSchema | undefined,
): Record<string, unknown> {
  const properties = inputSchema?.properties ?? {};
  const args: Record<string, unknown> = {};
  for (const [rawName, raw] of flags) {
    const name = kebabToCamel(rawName);
    if (CLI_FLAGS.has(name) || rawName === "no-browser") continue;
    const schema = properties[name];
    if (schemaType(schema) === "array") {
      const previous = args[name];
      args[name] = [
        ...(Array.isArray(previous) ? previous : []),
        ...arrayValues(raw, schema, rawName),
      ];
    } else {
      args[name] = coerceScalar(raw, schemaType(schema), rawName);
    }
  }
  return args;
}
