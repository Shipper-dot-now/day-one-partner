import { z } from "zod";
import type { MappingInput } from "./ai-mapping.ts";
import { mappingFields, mappingPrompt } from "./mapping-spec.ts";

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
const Result = z.object({
  mapping: z.array(z.object({ field: z.string(), header: z.string() })),
});
export async function openaiMapping(
  input: MappingInput,
  request: typeof fetch,
) {
  const response = await request("https://api.openai.com/v1/responses", {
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
        },
      },
    }),
  });
  if (!response.ok)
    throw new Error(
      "AI mapping unavailable. Check your OpenAI key, model access and quota.",
    );
  const body = ProviderResponse.parse(await response.json());
  const text = body.output
    .flatMap((item) => item.content ?? [])
    .filter((block) => block.type === "output_text")
    .map((block) => block.text ?? "")
    .join("");
  const result = Result.parse(JSON.parse(text));
  return Object.fromEntries(
    result.mapping.map((row) => [row.field, row.header]),
  );
}
