import { z } from "zod";
import { aiRequest } from "./ai-errors.ts";
import type { MappingInput } from "./ai-mapping.ts";
import { mappingFields, mappingPrompt } from "./mapping-spec.ts";

const ProviderResponse = z.object({
  content: z.array(
    z.object({
      type: z.string(),
      name: z.string().optional(),
      input: z.unknown().optional(),
    }),
  ),
});
export async function anthropicMapping(
  input: MappingInput,
  request: typeof fetch = fetch,
) {
  const keys = mappingFields[input.kind];
  const response = await aiRequest(
    request,
    "https://api.anthropic.com/v1/messages",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: {
        "content-type": "application/json",
        "x-api-key": input.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: input.model,
        max_tokens: 1000,
        system: `${mappingPrompt} Call suggest_column_mapping exactly once.`,
        messages: [
          {
            role: "user",
            content: JSON.stringify({
              kind: input.kind,
              headers: input.headers,
            }),
          },
        ],
        tool_choice: { type: "auto" },
        tools: [
          {
            name: "suggest_column_mapping",
            description:
              "Suggest canonical field to source header mappings for human review.",
            input_schema: {
              type: "object",
              properties: Object.fromEntries(
                keys.map((key) => [
                  key,
                  { type: "string", enum: input.headers },
                ]),
              ),
              additionalProperties: false,
            },
          },
        ],
      }),
    },
  );
  const body = ProviderResponse.parse(await response.json());
  const tool = body.content.find(
    (block) =>
      block.type === "tool_use" && block.name === "suggest_column_mapping",
  );
  const mapping = z.record(z.string(), z.string()).parse(tool?.input);
  return mapping;
}
