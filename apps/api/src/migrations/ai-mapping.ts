import { z } from "@hono/zod-openapi";
import { AiProviderError } from "./ai-errors.ts";
import { AiKeySelection } from "./ai-provider-json.ts";
import { anthropicMapping } from "./anthropic-mapping.ts";
import { mappingFields } from "./mapping-spec.ts";
import { openaiMapping } from "./openai-mapping.ts";
import { openrouterMapping } from "./openrouter-mapping.ts";

export const MappingRequest = AiKeySelection.safeExtend({
  model: z.string().min(1).max(200),
  kind: z.enum(["promoters", "customers", "balances"]),
  headers: z.array(z.string().min(1).max(100)).min(1).max(100),
})
  .refine(
    ({ provider, model }) =>
      model === model.trim() &&
      (provider === "openrouter"
        ? /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:-]+$/
        : /^[a-zA-Z0-9._-]{1,100}$/
      ).test(model),
    { path: ["model"], message: "Use a model ID for the selected provider." },
  )
  .openapi("MigrationMappingRequest");
export const MappingResponse = z
  .object({ mapping: z.record(z.string(), z.string()) })
  .openapi("MigrationMappingResponse");

export type MappingInput = Omit<
  z.infer<typeof MappingRequest>,
  "apiKey" | "useSavedKey"
> & { apiKey: string };
const providers = {
  anthropic: anthropicMapping,
  openai: openaiMapping,
  openrouter: openrouterMapping,
};
export async function suggestMapping(
  input: MappingInput,
  request: typeof fetch = fetch,
) {
  let mapping: Record<string, string>;
  try {
    mapping = await providers[input.provider](input, request);
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    throw new AiProviderError("unsupported_output");
  }
  for (const [key, value] of Object.entries(mapping)) {
    if (
      !mappingFields[input.kind].some((field) => field === key) ||
      !input.headers.includes(value)
    )
      throw new AiProviderError("unsupported_output");
  }
  return { mapping };
}
