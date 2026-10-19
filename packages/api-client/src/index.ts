import createClient, { type Client, type ClientOptions } from "openapi-fetch";
import type { components, paths } from "./schema.ts";

export type { paths };

/** The API's named response and request schemas. */
export type Schemas = components["schemas"];

export type ApiClient = Client<paths>;

/** A non-2xx response from the API. */
export class ApiError extends Error {
  readonly status: number;
  /** Plain-language reasons the API gave, when it broke a business rule. */
  readonly problems: string[];

  constructor(status: number, message: string, problems: string[] = []) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.problems = problems;
  }
}

/**
 * A client typed from the API's OpenAPI document. Without a `baseUrl`,
 * requests go to the current origin.
 */
export function createApiClient(options: ClientOptions = {}): ApiClient {
  return createClient<paths>(options);
}

function messageOf(body: unknown, response: Response): string {
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "string"
  ) {
    return body.error;
  }
  return `Request failed with status ${response.status}`;
}

function problemsOf(body: unknown): string[] {
  if (typeof body !== "object" || body === null || !("problems" in body)) {
    return [];
  }
  const { problems } = body;
  return Array.isArray(problems)
    ? problems.filter((p): p is string => typeof p === "string")
    : [];
}

/**
 * Resolves to a call's response body, or rejects with an `ApiError`, so
 * callers such as TanStack Query see failures as thrown errors.
 */
export async function dataOrThrow<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok || error !== undefined) {
    throw new ApiError(
      response.status,
      messageOf(error, response),
      problemsOf(error),
    );
  }
  return data as T;
}
