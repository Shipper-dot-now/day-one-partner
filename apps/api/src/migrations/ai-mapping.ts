import { z } from "@hono/zod-openapi";
import { anthropicMapping } from "./anthropic-mapping.ts";
import { mappingFields } from "./mapping-spec.ts";
import { openaiMapping } from "./openai-mapping.ts";

export const MappingRequest = z
  .object({
    provider: z.enum(["anthropic", "openai"]),
    apiKey: z.string().min(1).max(1000),
    model: z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/),
    kind: z.enum(["promoters", "customers", "balances"]),
    headers: z.array(z.string().min(1).max(100)).min(1).max(100),
  })
  .openapi("MigrationMappingRequest");
export const MappingResponse = z
  .object({ mapping: z.record(z.string(), z.string()) })
  .openapi("MigrationMappingResponse");

export type MappingInput = z.infer<typeof MappingRequest>;
export async function suggestMapping(
  input: MappingInput,
  request: typeof fetch = fetch,
) {
  const mapping =
    input.provider === "openai"
      ? await openaiMapping(input, request)
      : await anthropicMapping(input, request);
  for (const [key, value] of Object.entries(mapping)) {
    if (
      !mappingFields[input.kind].some((field) => field === key) ||
      !input.headers.includes(value)
    )
      throw new Error("Invalid AI mapping");
  }
  return { mapping };
}
