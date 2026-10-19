import type { z } from "@hono/zod-openapi";
import { WEB_URL } from "./harness.ts";

/** A valid new-program body; override any field per test. */
export function newProgram(overrides: Record<string, unknown> = {}) {
  return {
    name: "Acme Partners",
    slug: `acme-${crypto.randomUUID().slice(0, 8)}`,
    websiteUrl: "https://acme.example",
    commission: {
      reward: { type: "percentage", basisPoints: 2_000 },
      duration: { type: "months", months: 12 },
    },
    ...overrides,
  };
}

/** A JSON request as a signed-in user, from the dashboard's origin. */
export function asUser(
  cookie: string,
  method: string,
  body?: unknown,
): RequestInit {
  return {
    method,
    headers: {
      Cookie: cookie,
      Origin: WEB_URL,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

/** A response body, checked against the API's own response schema. */
export async function parsed<T extends z.ZodType>(
  response: Response | Promise<Response>,
  schema: T,
): Promise<z.infer<T>> {
  return schema.parse(await (await response).json());
}
