import { z } from "zod";
import type { MappingInput } from "./ai-mapping.ts";
import { mappingSchema, parseMapping } from "./mapping-output.ts";
import { mappingPrompt } from "./mapping-spec.ts";

const ProviderResponse = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.literal("stop"),
        message: z.object({ content: z.string() }),
      }),
    )
    .min(1),
});
export async function openrouterMapping(
  input: MappingInput,
  request: typeof fetch,
) {
  const response = await request(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify({
        model: input.model,
        max_tokens: 2000,
        stream: false,
        provider: { require_parameters: true },
        messages: [
          { role: "system", content: mappingPrompt },
          {
            role: "user",
            content: JSON.stringify({
              kind: input.kind,
              headers: input.headers,
            }),
          },
        ],
        response_format: {
          type: "json_schema",
          json_schema: mappingSchema(input),
        },
      }),
    },
  );
  if (!response.ok)
    throw new Error(
      "AI mapping unavailable. Check your OpenRouter key, model support and quota.",
    );
  const body = ProviderResponse.parse(await response.json());
  const choice = body.choices[0];
  if (!choice) throw new Error("Missing AI mapping");
  return parseMapping(choice.message.content);
}
