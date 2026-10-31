import { expect, it, vi } from "vitest";
import { suggestMapping } from "./ai-mapping.ts";

const input = {
  provider: "anthropic" as const,
  apiKey: "company-key",
  model: "test-model",
  kind: "promoters" as const,
  headers: ["partner_id", "email"],
};
it("sends only headers and accepts only canonical fields pointing to supplied headers", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      content: [
        {
          type: "tool_use",
          name: "suggest_column_mapping",
          input: { id: "partner_id", email: "email" },
        },
      ],
    }),
  );
  expect(await suggestMapping(input, request)).toEqual({
    mapping: { id: "partner_id", email: "email" },
  });
  expect(request).toHaveBeenCalledWith(
    "https://api.anthropic.com/v1/messages",
    expect.objectContaining({
      redirect: "manual",
      headers: expect.objectContaining({ "x-api-key": "company-key" }),
    }),
  );
  const body = String(request.mock.calls[0]?.[1]?.body);
  expect(body).not.toContain("company-key");
  expect(body).toContain("partner_id");
});
it.each([{ password: "email" }, { email: "invented-header" }])(
  "rejects unsafe model output %j",
  async (mapping) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        content: [
          {
            type: "tool_use",
            name: "suggest_column_mapping",
            input: mapping,
          },
        ],
      }),
    );
    await expect(suggestMapping(input, request)).rejects.toThrow();
  },
);
it("does not forward provider error bodies", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response("company-key-sensitive-body", { status: 401 }),
    );
  await expect(suggestMapping(input, request)).rejects.toThrow(
    "The provider rejected this key.",
  );
});

it("uses OpenAI structured output with storage disabled and validates the mapping", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      output: [
        {
          type: "message",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({
                mapping: [{ field: "id", header: "partner_id" }],
              }),
            },
          ],
        },
      ],
    }),
  );
  expect(
    await suggestMapping({ ...input, provider: "openai" }, request),
  ).toEqual({ mapping: { id: "partner_id" } });
  expect(request).toHaveBeenCalledWith(
    "https://api.openai.com/v1/responses",
    expect.objectContaining({
      redirect: "manual",
      headers: expect.objectContaining({ authorization: "Bearer company-key" }),
    }),
  );
  const body = JSON.parse(String(request.mock.calls[0]?.[1]?.body));
  expect(body.store).toBe(false);
  expect(JSON.stringify(body)).not.toContain("company-key");
});
