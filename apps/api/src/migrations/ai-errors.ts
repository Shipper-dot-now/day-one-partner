const messages = {
  key_rejected:
    "The provider rejected this key. Check the provider and key, or replace a revoked key.",
  key_not_connected:
    "No saved key is connected for this provider. Connect one or use a key for this request.",
  model_unavailable:
    "This key cannot access the selected model. Load the available models or choose another.",
  quota_or_rate_limit:
    "The provider's quota or rate limit was reached. Check provider billing or try again later.",
  unsupported_output:
    "The model did not return a supported mapping. Choose a model with structured output or tool support.",
  provider_timeout: "The provider took too long to respond. Try again.",
  provider_unavailable:
    "The provider is unavailable. Try again or choose another provider.",
} as const;
export class AiProviderError extends Error {
  readonly code: keyof typeof messages;
  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.code = code;
  }
}
export async function aiRequest(
  request: typeof fetch,
  url: string,
  init: RequestInit,
) {
  let response: Response;
  try {
    response = await request(url, {
      ...init,
      // Cloudflare's fetch refuses "error". A redirect comes back as a 3xx
      // response instead, which isn't ok, so it fails below.
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    const timeout =
      error instanceof Error &&
      ["TimeoutError", "AbortError"].includes(error.name);
    throw new AiProviderError(
      timeout ? "provider_timeout" : "provider_unavailable",
    );
  }
  if ([401, 403].includes(response.status))
    throw new AiProviderError("key_rejected");
  if ([402, 429].includes(response.status))
    throw new AiProviderError("quota_or_rate_limit");
  if (response.status === 404) throw new AiProviderError("model_unavailable");
  if ([400, 422].includes(response.status))
    throw new AiProviderError("unsupported_output");
  if (!response.ok) throw new AiProviderError("provider_unavailable");
  return response;
}
