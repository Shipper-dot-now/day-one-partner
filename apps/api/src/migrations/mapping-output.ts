import { z } from "zod";
import type { MappingInput } from "./ai-mapping.ts";
import { mappingFields } from "./mapping-spec.ts";

const Result = z.object({
  mapping: z.array(z.object({ field: z.string(), header: z.string() })),
});
export function mappingSchema(input: MappingInput) {
  return {
    name: "column_mapping",
    strict: true,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["mapping"],
      properties: {
        mapping: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["field", "header"],
            properties: {
              field: { type: "string", enum: mappingFields[input.kind] },
              header: { type: "string", enum: input.headers },
            },
          },
        },
      },
    },
  };
}
export function parseMapping(text: string) {
  const result = Result.parse(JSON.parse(text));
  return Object.fromEntries(
    result.mapping.map((row) => [row.field, row.header]),
  );
}
