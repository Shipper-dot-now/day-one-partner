import { z } from "zod";
import { callJson, type Fetch } from "../http.ts";

/** Paddle's API version, pinned on every request and on our webhook. */
export const PADDLE_API_VERSION = 1;

/** The events we act on; our webhook subscribes to these only. */
export const PADDLE_EVENTS = [
  "transaction.completed",
  "adjustment.created",
  "adjustment.updated",
] as const;

/**
 * What a key needs: our webhook (notification_setting.write), catching up
 * on missed events (notification.read), a customer's email for sign-up
 * matching and the self-referral check (customer.read), and their earlier
 * payments, for rates on first payments and to tell a new customer from an
 * existing one (transaction.read).
 */
export const PADDLE_PERMISSIONS = [
  "notification_setting.write",
  "notification.read",
  "customer.read",
  "transaction.read",
] as const;

const KEY = /^pdl_(live|sdbx)_apikey_[a-z\d]{26}_[a-zA-Z\d]{22}_[a-zA-Z\d]{3}$/;

/**
 * The mode a Paddle API key is for, from its shape: live or sandbox. Null
 * for anything else, including keys made before May 2025, which carry no
 * permissions and can't say their environment.
 */
export function paddleKeyMode(apiKey: string): "live" | "sandbox" | null {
  const match = KEY.exec(apiKey);
  if (!match) return null;
  return match[1] === "live" ? "live" : "sandbox";
}

const Root = z.object({
  data: z.object({
    api: z.object({ environment: z.string() }),
    caller: z.object({
      account: z.object({ id: z.string(), name: z.string() }).nullable(),
      permissions: z.array(z.string()),
    }),
  }),
});

const Created = z.object({
  data: z.object({ id: z.string(), endpoint_secret_key: z.string() }),
});

const Customer = z.object({
  data: z.object({ id: z.string(), email: z.string().nullish() }),
});

/** One stored event from Paddle's event stream, as webhooks deliver it. */
export const PaddleEvent = z.object({
  event_id: z.string(),
  event_type: z.string(),
  occurred_at: z.string(),
  data: z.record(z.string(), z.unknown()),
});
export type PaddleEvent = z.infer<typeof PaddleEvent>;

const EventPage = z.object({
  data: z.array(PaddleEvent),
  meta: z.object({
    pagination: z.object({ has_more: z.boolean() }),
  }),
});

const TransactionPage = z.object({
  data: z.array(z.looseObject({ id: z.string() })),
  meta: z.object({ pagination: z.object({ has_more: z.boolean() }) }),
});

export type PaddleClient = ReturnType<typeof createPaddleClient>;

/** Calls Paddle's API with a company's key, in the key's own environment. */
export function createPaddleClient(input: { apiKey: string; fetch?: Fetch }) {
  const fetcher = input.fetch ?? fetch;
  const base =
    paddleKeyMode(input.apiKey) === "live"
      ? "https://api.paddle.com"
      : "https://sandbox-api.paddle.com";
  const call = (
    path: string,
    options: { method?: "GET" | "POST" | "DELETE"; body?: unknown } = {},
  ) =>
    callJson(fetcher, {
      url: new URL(path, base),
      ...options,
      headers: {
        authorization: `Bearer ${input.apiKey}`,
        "paddle-version": String(PADDLE_API_VERSION),
      },
    });
  return {
    /** The account and permissions behind the key. */
    async caller() {
      const { data } = Root.parse(await call("/"));
      return {
        environment: data.api.environment,
        account: data.caller.account,
        permissions: data.caller.permissions,
      };
    },
    /** Creates our webhook, returning its id and signing secret. */
    async createWebhook(url: string) {
      const { data } = Created.parse(
        await call("/notification-settings", {
          method: "POST",
          body: {
            description: "Day One Partner (affiliate commissions)",
            type: "url",
            destination: url,
            api_version: PADDLE_API_VERSION,
            include_sensitive_fields: false,
            traffic_source: "platform",
            subscribed_events: PADDLE_EVENTS,
          },
        }),
      );
      return { id: data.id, secret: data.endpoint_secret_key };
    },
    async deleteWebhook(id: string) {
      await call(`/notification-settings/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
    },
    async customerEmail(customerId: string) {
      const { data } = Customer.parse(
        await call(`/customers/${encodeURIComponent(customerId)}`),
      );
      if (data.id !== customerId)
        throw new Error("Paddle returned a different customer");
      return data.email ?? null;
    },
    /**
     * One page of a customer's completed transactions, oldest first; pass
     * the last one's id as `after` for the next page.
     */
    async customerTransactions(page: {
      customerId: string;
      after?: string | undefined;
    }) {
      const query = new URLSearchParams({
        customer_id: page.customerId,
        status: "completed",
        order_by: "id[ASC]",
        per_page: "30",
      });
      if (page.after) query.set("after", page.after);
      const parsed = TransactionPage.parse(
        await call(`/transactions?${query}`),
      );
      return {
        transactions: parsed.data,
        hasMore: parsed.meta.pagination.has_more,
      };
    },
    /**
     * One page of the events we act on that happened from `from`, oldest
     * first; pass the last event's id as `after` for the next page.
     */
    async events(page: { from: Date; after?: string | undefined }) {
      const query = new URLSearchParams({
        event_type: PADDLE_EVENTS.join(","),
        from: page.from.toISOString(),
        order_by: "id[ASC]",
        per_page: "200",
      });
      if (page.after) query.set("after", page.after);
      const parsed = EventPage.parse(await call(`/events?${query}`));
      return {
        events: parsed.data,
        hasMore: parsed.meta.pagination.has_more,
      };
    },
  };
}
