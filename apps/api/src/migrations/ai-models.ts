import { z } from "zod";
import { aiRequest } from "./ai-errors.ts";
import type { AiProvider } from "./ai-provider-json.ts";

type Credential = { provider: AiProvider; apiKey: string };
function providerGet(
  credential: Credential,
  catalog: boolean,
): { url: string; headers: Record<string, string> } {
  const { provider, apiKey } = credential;
  if (provider === "anthropic")
    return {
      url: "https://api.anthropic.com/v1/models?limit=1000",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    };
  const url =
    provider === "openai"
      ? "https://api.openai.com/v1/models"
      : `https://openrouter.ai/api/v1/${catalog ? "models" : "key"}`;
  return { url, headers: { authorization: `Bearer ${apiKey}` } };
}
export async function verifyAiKey(
  credential: Credential,
  request: typeof fetch = fetch,
) {
  const { url, headers } = providerGet(credential, false);
  await aiRequest(request, url, { headers });
}
const Models = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      name: z.string().optional(),
      display_name: z.string().optional(),
      supported_parameters: z.array(z.string()).optional(),
    }),
  ),
});
export async function listAiModels(
  credential: Credential,
  request: typeof fetch = fetch,
) {
  if (credential.provider === "openrouter")
    await verifyAiKey(credential, request);
  const { url, headers } = providerGet(credential, true);
  const response = await aiRequest(request, url, { headers });
  const body = Models.parse(await response.json());
  return {
    models: body.data
      .filter((model) => {
        if (credential.provider === "openrouter")
          return model.supported_parameters?.includes("structured_outputs");
        if (credential.provider === "openai")
          return (
            /^(gpt-|o[1-9])/.test(model.id) &&
            !/audio|image|realtime|transcribe|tts/.test(model.id)
          );
        return true;
      })
      .slice(0, 200)
      .map((model) => ({
        id: model.id,
        name: model.display_name ?? model.name ?? model.id,
      })),
  };
}
