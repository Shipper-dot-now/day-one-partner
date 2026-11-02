import { expect, it, vi } from "vitest";
import { MappingRequest, suggestMapping } from "./ai-mapping.ts";

const input = {
  provider: "openrouter" as const,
  apiKey: "company-router-key",
  model: "company/test-model:variant",
  kind: "promoters" as const,
  headers: ["partner_id", "email"],
};
const completion = (content: string, finishReason = "stop") => ({
  choices: [{ finish_reason: finishReason, message: { content } }],
});
it("uses OpenRouter structured outputs and requires compatible endpoints", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      Response.json(
        completion(
          JSON.stringify({ mapping: [{ field: "id", header: "partner_id" }] }),
        ),
      ),
    );
  expect(await suggestMapping(input, request)).toEqual({
    mapping: { id: "partner_id" },
  });
  expect(request).toHaveBeenCalledWith(
    "https://openrouter.ai/api/v1/chat/completions",
    expect.objectContaining({
      redirect: "manual",
      signal: expect.any(AbortSignal),
      headers: expect.objectContaining({
        authorization: "Bearer company-router-key",
      }),
    }),
  );
  const body = JSON.parse(String(request.mock.calls[0]?.[1]?.body));
  expect(body).toMatchObject({
    model: input.model,
    stream: false,
    provider: { require_parameters: true },
    messages: [
      { role: "system" },
      {
        role: "user",
        content: JSON.stringify({ kind: input.kind, headers: input.headers }),
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "column_mapping",
        strict: true,
        schema: {
          additionalProperties: false,
          properties: {
            mapping: {
              items: {
                properties: {
                  field: { enum: expect.arrayContaining(["id", "email"]) },
                  header: { enum: input.headers },
                },
              },
            },
          },
        },
      },
    },
  });
  expect(JSON.stringify(body)).not.toContain(input.apiKey);
});

it.each([
  completion('{"mapping":[{"field":"password","header":"email"}]}'),
  completion('{"mapping":[{"field":"id","header":"invented"}]}'),
  completion("not json"),
  completion('{"mapping":[]}', "length"),
  { choices: [{ finish_reason: "stop", message: { content: null } }] },
  { choices: [] },
  { error: { message: "provider-error" } },
])("rejects invalid, unsafe or incomplete responses: %j", async (body) => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body));
  await expect(suggestMapping(input, request)).rejects.toThrow();
});

it.each([401, 429, 502])(
  "hides OpenRouter error bodies (%s)",
  async (status) => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("sensitive-provider-error", { status }));
    await expect(suggestMapping(input, request)).rejects.toMatchObject({
      code: new Map([
        [401, "key_rejected"],
        [429, "quota_or_rate_limit"],
        [502, "provider_unavailable"],
      ]).get(status),
    });
  },
);

it.each([
  ["openrouter", "company/model:variant", true],
  ["openrouter", "company/model", true],
  ["openrouter", "model", false],
  ["openrouter", "https://host/model", false],
  ["openrouter", "company/model?token=key", false],
  ["openrouter", "company/model\n", false],
  ["openai", "gpt-example", true],
  ["anthropic", "claude-example", true],
  ["openai", "company/model", false],
  ["unlisted", "company/model", false],
])("validates %s model %j", (provider, model, accepted) => {
  expect(MappingRequest.safeParse({ ...input, provider, model }).success).toBe(
    accepted,
  );
});
