import { z } from "zod";
import { callJson, type Fetch } from "../http.ts";

/** Polar's dated API version, pinned on every request and on our webhook. */
export const POLAR_API_VERSION = "2026-10";

/** The events we act on; our webhook subscribes to these only. */
export const POLAR_EVENTS = [
  "order.paid",
  "refund.created",
  "refund.updated",
] as const;

/**
 * What an Organization Access Token needs: the organization, our webhook,
 * and orders, refunds and disputes to catch up and spot lost disputes
 * (Polar sends no dispute events).
 */
export const POLAR_SCOPES = [
  "organizations:read",
  "webhooks:write",
  "orders:read",
  "refunds:read",
  "disputes:read",
] as const;

const Organizations = z.object({
  items: z.array(z.object({ id: z.string(), name: z.string() })),
});

const Endpoint = z.object({
  id: z.string(),
  secret: z.string(),
  uses_standard_webhook_signature: z.boolean(),
});

/** An order that was paid, whether or not it was refunded since. */
const PAID = ["paid", "partially_refunded", "refunded"];

const Page = z.object({
  items: z.array(z.record(z.string(), z.unknown())),
  pagination: z.object({ max_page: z.number().int() }),
});

/**
 * The secret to verify deliveries with, in Standard Webhooks form. Polar
 * signs with endpoints made before September 2026 using the secret's own
 * bytes; those are base64-encoded so one verifier fits both.
 */
function standardSecret(endpoint: z.infer<typeof Endpoint>) {
  if (endpoint.uses_standard_webhook_signature) return endpoint.secret;
  const bytes = new TextEncoder().encode(endpoint.secret);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `whsec_${btoa(binary)}`;
}

export type PolarClient = ReturnType<typeof createPolarClient>;

/**
 * Calls Polar's API with an Organization Access Token. Polar's sandbox is a
 * separate site with its own tokens, so the mode picks the site.
 */
export function createPolarClient(input: {
  token: string;
  livemode: boolean;
  fetch?: Fetch;
}) {
  const fetcher = input.fetch ?? fetch;
  const base = input.livemode
    ? "https://api.polar.sh"
    : "https://sandbox-api.polar.sh";
  const call = (
    path: string,
    options: { method?: "GET" | "POST" | "DELETE"; body?: unknown } = {},
  ) =>
    callJson(fetcher, {
      url: new URL(path, base),
      ...options,
      headers: {
        authorization: `Bearer ${input.token}`,
        "polar-version": POLAR_API_VERSION,
      },
    });
  const list = async (path: string, query: URLSearchParams) => {
    const parsed = Page.parse(await call(`${path}?${query}`));
    return {
      items: parsed.items,
      hasMore: Number(query.get("page") ?? "1") < parsed.pagination.max_page,
    };
  };
  return {
    /** The organization the token belongs to (a token has exactly one). */
    async organization() {
      const { items } = Organizations.parse(await call("/v1/organizations/"));
      return items.length === 1 ? (items[0] ?? null) : null;
    },
    /** Creates our webhook, returning its id and Standard Webhooks secret. */
    async createWebhook(url: string) {
      const endpoint = Endpoint.parse(
        await call("/v1/webhooks/endpoints", {
          method: "POST",
          body: {
            url,
            name: "Day One Partner (affiliate commissions)",
            api_version: POLAR_API_VERSION,
            format: "raw",
            events: POLAR_EVENTS,
          },
        }),
      );
      return { id: endpoint.id, secret: standardSecret(endpoint) };
    },
    async deleteWebhook(id: string) {
      await call(`/v1/webhooks/endpoints/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
    },
    /**
     * Orders paid from `from`, oldest first, one page at a time; refunded
     * ones too, so a missed payment still earns before its refund applies.
     */
    orders(page: { from: Date; page: number }) {
      const query = new URLSearchParams({
        created_after: page.from.toISOString(),
        sorting: "created_at",
        limit: "100",
        page: String(page.page),
      });
      for (const status of PAID) query.append("status", status);
      return list("/v1/orders/", query);
    },
    /** A customer's paid orders, refunded ones too, one page at a time. */
    customerOrders(page: { customerId: string; page: number }) {
      const query = new URLSearchParams({
        customer_id: page.customerId,
        sorting: "created_at",
        limit: "100",
        page: String(page.page),
      });
      for (const status of PAID) query.append("status", status);
      return list("/v1/orders/", query);
    },
    /** Every refund, newest first: Polar can't filter them by date. */
    refunds(page: { page: number }) {
      return list(
        "/v1/refunds/",
        new URLSearchParams({
          sorting: "-created_at",
          limit: "100",
          page: String(page.page),
        }),
      );
    },
    /** Lost and won disputes, newest first. */
    disputes(page: { page: number }) {
      const query = new URLSearchParams({
        sorting: "-created_at",
        limit: "100",
        page: String(page.page),
      });
      query.append("status", "lost");
      query.append("status", "won");
      return list("/v1/disputes/", query);
    },
  };
}
