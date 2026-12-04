import type { OpenAPIHono } from "@hono/zod-openapi";
import { API_KEY_PREFIX } from "../api-keys/keys.ts";

type Document = ReturnType<OpenAPIHono["getOpenAPI31Document"]>;

const WORKSPACE_PATHS = "/v1/workspaces/{workspaceId}/";

/**
 * Workspace routes only the dashboard uses: Stripe's OAuth and Checkout
 * redirects, and the routes a key or agent token is refused on
 * (`browserOnly`): API keys, and moving money or changing where it's sent
 * from. Every route outside /v1/workspaces (sign-in, the affiliate portal,
 * the embed, staff, health) is left out too: API keys work only on
 * workspace routes.
 */
const DASHBOARD_ONLY = new Set(
  [
    "stripe/connect",
    "billing/checkout",
    "billing/checkout/confirm",
    "billing/portal",
    "api-keys",
    "api-keys/{apiKeyId}",
    "payout-batches/{batchId}/send",
    "payouts/{payoutId}/settle-by-hand",
    "automatic-payouts/paypal",
    "automatic-payouts/schedule",
    "commissions/{commissionId}/adjustments",
  ].map((path) => `${WORKSPACE_PATHS}${path}`),
);

const description = `Run an affiliate program on Day One Partner from your own code: programs, affiliates, commissions, payouts, imports, webhooks and CSV exports.

**Authentication.** Send an API key as \`Authorization: Bearer ${API_KEY_PREFIX}…\`. Owners and admins create keys on the dashboard's **AI agents** page. A key belongs to one workspace and acts as the member who made it, with their role at the time of each request. Moving money is for a person in the dashboard only: sending payouts through PayPal, settling them by hand, PayPal's credentials, the payout schedule and adjusting commissions answer 403 \`api_key_not_allowed\` to a key.

**Money** is an integer count of minor units in a string, with an ISO currency code: \`{ "amount": "1500", "currency": "USD" }\` is $15.00. Never a float.

**Errors** are JSON: \`{ "error": "code", "problems": ["…"] }\`. A request that doesn't match the schema gets 400 \`invalid_request\`, with one problem per field, such as \`body.commission.reward.basisPoints: Too big…\`.`;

/** The document's title, version and what it covers. */
export const documentInfo = {
  openapi: "3.1.0",
  info: {
    title: "Day One Partner API",
    version: "1.0.0",
    description,
  },
};

const tagOf = (path: string) => {
  const segment = path.slice(WORKSPACE_PATHS.length).split("/")[0] ?? "";
  const words = segment.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Every schema a part of the document names, through other schemas too. */
function referencedSchemas(document: Document, roots: unknown[]): Set<string> {
  const schemas = document.components?.schemas ?? {};
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const text = JSON.stringify(queue.pop());
    for (const [, name] of text.matchAll(
      /"#\/components\/schemas\/([^"]+)"/g,
    )) {
      if (!name || seen.has(name)) continue;
      seen.add(name);
      queue.push(schemas[name]);
    }
  }
  return seen;
}

/**
 * The document customers read at /openapi.json: workspace routes only,
 * each with API-key auth and a tag for its area, and only the schemas
 * they use. The typed client is generated from the whole document.
 */
export function publicDocument(document: Document, webUrl: string): Document {
  const paths = Object.fromEntries(
    Object.entries(document.paths ?? {})
      .filter(
        ([path]) =>
          path.startsWith(WORKSPACE_PATHS) && !DASHBOARD_ONLY.has(path),
      )
      .map(([path, item]) => [
        path,
        Object.fromEntries(
          Object.entries(item ?? {}).map(([method, operation]) => [
            method,
            typeof operation === "object" && operation !== null
              ? {
                  tags: [tagOf(path)],
                  ...operation,
                  security: [{ bearerAuth: [] }],
                }
              : operation,
          ]),
        ),
      ]),
  );
  const used = referencedSchemas(document, [paths, document.webhooks]);
  const schemas = Object.fromEntries(
    Object.entries(document.components?.schemas ?? {}).filter(([name]) =>
      used.has(name),
    ),
  );
  return {
    ...document,
    servers: [{ url: webUrl, description: "Day One Partner" }],
    paths,
    components: {
      ...document.components,
      schemas,
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: `An API key from the dashboard's AI agents page, starting \`${API_KEY_PREFIX}\`.`,
        },
      },
    },
    security: [{ bearerAuth: [] }],
  };
}
