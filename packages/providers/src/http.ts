/** The provider refused the key: revoked, expired or missing a permission. */
export class ProviderAuthError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ProviderAuthError";
    this.status = status;
  }
}

/**
 * The provider refused a whole send and made nothing for it, with why in
 * words for the company (a declined charge, say). The payouts go back to
 * be paid by hand, as for PayPal's refusals.
 */
export class ProviderRefusedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "ProviderRefusedError";
  }
}

/** The provider asked us to slow down. */
export class ProviderRateLimitError extends Error {
  readonly retryAfterSeconds: number | null;
  constructor(retryAfterSeconds: number | null) {
    super("The provider's rate limit was reached");
    this.name = "ProviderRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Any other failed call, with the provider's status and error code. */
export class ProviderRequestError extends Error {
  readonly status: number;
  readonly code: string | null;
  /** The provider's error body, parsed, for callers that need more. */
  readonly body: unknown;
  constructor(input: {
    status: number;
    code: string | null;
    message: string;
    body?: unknown;
  }) {
    super(input.message);
    this.name = "ProviderRequestError";
    this.status = input.status;
    this.code = input.code;
    this.body = input.body ?? null;
  }
}

export type Fetch = typeof fetch;

const TIMEOUT_MS = 20_000;

/** The error code providers put in their error bodies, if any. */
function errorCode(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const { error, name } = body as { error?: unknown; name?: unknown };
  if (typeof name === "string") return name;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "code" in error) {
    return typeof error.code === "string" ? error.code : null;
  }
  return null;
}

async function bodyOf(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Calls a provider's JSON API and returns the parsed body, or throws one of
 * the errors above. Never logs or returns the key.
 */
export async function callJson(
  fetcher: Fetch,
  input: {
    url: URL;
    method?: "GET" | "POST" | "DELETE";
    headers: Record<string, string>;
    body?: unknown;
    /**
     * Whether a 403 means the key was refused (the default). PayPal says
     * 403 for a valid token that may not do something (Payouts not
     * enabled), which is a refusal of the request, not of the key.
     */
    forbiddenIsAuth?: boolean;
  },
): Promise<unknown> {
  const response = await fetcher(input.url, {
    method: input.method ?? "GET",
    headers: {
      accept: "application/json",
      ...(input.body === undefined
        ? {}
        : { "content-type": "application/json" }),
      ...input.headers,
    },
    ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await bodyOf(response);
  if (response.ok) return body;
  if (
    response.status === 401 ||
    (response.status === 403 && input.forbiddenIsAuth !== false)
  ) {
    throw new ProviderAuthError(response.status, "The key was refused");
  }
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("retry-after"));
    throw new ProviderRateLimitError(
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
    );
  }
  throw new ProviderRequestError({
    status: response.status,
    body,
    code: errorCode(body),
    message: `${input.method ?? "GET"} ${input.url.pathname} failed with ${response.status}`,
  });
}
