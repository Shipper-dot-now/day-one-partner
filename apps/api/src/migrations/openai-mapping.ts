import { z } from "zod";
import { aiRequest } from "./ai-errors.ts";
import type { MappingInput } from "./ai-mapping.ts";
import { mappingSchema, parseMapping } from "./mapping-output.ts";
import { mappingPrompt } from "./mapping-spec.ts";

const ProviderResponse = z.object({
  output: z.array(
    z.object({
      type: z.string(),
      content: z
        .array(z.object({ type: z.string(), text: z.string().optional() }))
        .optional(),
    }),
  ),
});
export async function openaiMapping(
  input: MappingInput,
  request: typeof fetch,
) {
  const response = await aiRequest(
    request,
    "https://api.openai.com/v1/responses",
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
        store: false,
        max_output_tokens: 2000,
        instructions: mappingPrompt,
        input: JSON.stringify({ kind: input.kind, headers: input.headers }),
        text: {
          format: {
            type: "json_schema",
            ...mappingSchema(input),
          },
        },
      }),
    },
  );
  const body = ProviderResponse.parse(await response.json());
  const text = body.output
    .flatMap((item) => item.content ?? [])
    .filter((block) => block.type === "output_text")
    .map((block) => block.text ?? "")
    .join("");
  return parseMapping(text);
}
