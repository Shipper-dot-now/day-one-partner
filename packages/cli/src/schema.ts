/** The parts of a tool's JSON Schema the CLI reads. */
export type JsonSchema = {
  type?: string | string[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  enum?: unknown[];
  description?: string;
};

function variantsOf(schema: JsonSchema): JsonSchema[] {
  return schema.anyOf ?? schema.oneOf ?? [];
}

/** The schema's type, looking through nullable and optional wrappers. */
export function schemaType(schema: JsonSchema | undefined): string | undefined {
  if (!schema) return undefined;
  if (typeof schema.type === "string") return schema.type;
  if (Array.isArray(schema.type)) {
    return schema.type.find((type) => type !== "null");
  }
  for (const variant of variantsOf(schema)) {
    const type = schemaType(variant);
    if (type && type !== "null") return type;
  }
  return undefined;
}

export function arrayItemSchema(
  schema: JsonSchema | undefined,
): JsonSchema | undefined {
  if (!schema) return undefined;
  if (schema.items) return schema.items;
  return variantsOf(schema).find((variant) => variant.items)?.items;
}

/**
 * The field a plain string stands for in an array of objects with exactly
 * one required string field, so `--codes "a,b"` works for
 * `[{ code, …optional }]` while JSON still reaches the optional fields.
 */
export function shorthandItemKey(
  itemSchema: JsonSchema | undefined,
): string | undefined {
  if (!itemSchema || schemaType(itemSchema) !== "object") return undefined;
  const required = itemSchema.required ?? [];
  const [key] = required;
  if (required.length !== 1 || key === undefined) return undefined;
  return schemaType(itemSchema.properties?.[key]) === "string"
    ? key
    : undefined;
}

/** The same shorthand for JSON given with --input. */
export function expandShorthandItems(
  args: Record<string, unknown>,
  inputSchema: JsonSchema | undefined,
): Record<string, unknown> {
  const properties = inputSchema?.properties ?? {};
  const expanded: Record<string, unknown> = { ...args };
  for (const [name, value] of Object.entries(args)) {
    if (!Array.isArray(value)) continue;
    const key = shorthandItemKey(arrayItemSchema(properties[name]));
    if (!key) continue;
    expanded[name] = value.map((item: unknown) =>
      typeof item === "string" ? { [key]: item } : item,
    );
  }
  return expanded;
}
