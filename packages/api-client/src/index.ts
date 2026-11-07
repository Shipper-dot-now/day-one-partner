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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The API's error code (`error`), else an auth error's `message`. */
function messageOf(body: unknown, response: Response): string {
  if (isRecord(body)) {
    if (typeof body.error === "string") return body.error;
    if (typeof body.message === "string") return body.message;
  }
  return `Request failed with status ${response.status}`;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

/** A Zod issue as `path: message`, for a body that carries raw issues. */
function issueText(issue: unknown): string | null {
  if (!isRecord(issue) || typeof issue.message !== "string") return null;
  const path = strings(
    Array.isArray(issue.path) ? issue.path.map((part) => String(part)) : [],
  ).join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

/**
 * The plain-language reasons in an error body: the API's `problems` (which
 * include where each validation issue is), or Zod issues sent as they are.
 */
function problemsOf(body: unknown): string[] {
  if (!isRecord(body)) return [];
  const problems = strings(body.problems);
  if (problems.length > 0) return problems;
  const issues = isRecord(body.error) ? body.error.issues : body.issues;
  return Array.isArray(issues)
    ? issues.map(issueText).filter((text): text is string => text !== null)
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
