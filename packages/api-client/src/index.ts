import createClient, { type Client, type ClientOptions } from "openapi-fetch";
import type { components, paths } from "./schema.ts";

export type { paths };

/** The API's named response and request schemas. */
export type Schemas = components["schemas"];

export type ApiClient = Client<paths>;

/** A non-2xx response from the API. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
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

/**
 * Resolves to a call's response body, or rejects with an `ApiError`, so
 * callers such as TanStack Query see failures as thrown errors.
 */
export async function dataOrThrow<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok || error !== undefined) {
    throw new ApiError(response.status, messageOf(error, response));
  }
  return data as T;
}
