import { z } from "zod";
import {
  callJson,
  type Fetch,
  ProviderAuthError,
  ProviderRequestError,
} from "../http.ts";

/** The OAuth scope PayPal grants apps allowed to send Payouts. */
export const PAYPAL_PAYOUTS_SCOPE = "https://uri.paypal.com/payments/payouts";

export type PayPalCredentials = { clientId: string; clientSecret: string };

const Token = z.object({
  access_token: z.string(),
  app_id: z.string().optional(),
  scope: z.string().optional(),
});

const Created = z.object({
  batch_header: z.object({ payout_batch_id: z.string() }),
});

const Item = z.object({
  payout_item_id: z.string().optional(),
  transaction_status: z.string().optional(),
  payout_item: z.object({ sender_item_id: z.string().optional() }),
  errors: z
    .object({ name: z.string().optional(), message: z.string().optional() })
    .nullish(),
});
export type PayPalItem = z.infer<typeof Item>;

const Batch = z.object({
  batch_header: z.object({
    payout_batch_id: z.string(),
    batch_status: z.string(),
  }),
  items: z.array(Item).default([]),
  total_pages: z.number().int().optional(),
});

/** A batch PayPal says already exists: the link to it names its id. */
const Duplicate = z.object({
  links: z.array(z.object({ href: z.string(), rel: z.string() })).optional(),
});

export type PayPalClient = ReturnType<typeof createPayPalClient>;

/**
 * Calls PayPal's REST API with a company's own app credentials, in live
 * or sandbox mode. Each client gets one access token, on first use.
 */
export function createPayPalClient(input: {
  credentials: PayPalCredentials;
  livemode: boolean;
  fetch?: Fetch;
}) {
  const fetcher = input.fetch ?? fetch;
  const base = input.livemode
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
  let token: Promise<z.infer<typeof Token>> | undefined;
  const fetchToken = async () => {
    const { clientId, clientSecret } = input.credentials;
    const response = await fetcher(new URL("/v1/oauth2/token", base), {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 401 || response.status === 403)
      throw new ProviderAuthError(response.status, "PayPal refused the app");
    if (!response.ok)
      throw new ProviderRequestError({
        status: response.status,
        code: null,
        message: `PayPal token request failed with ${response.status}`,
      });
    return Token.parse(await response.json());
  };
  const call = async (
    path: string,
    options: {
      method?: "GET" | "POST";
      body?: unknown;
      headers?: Record<string, string>;
    } = {},
  ) => {
    token ??= fetchToken();
    const { access_token: accessToken } = await token;
    return callJson(fetcher, {
      url: new URL(path, base),
      ...(options.method ? { method: options.method } : {}),
      ...(options.body === undefined ? {} : { body: options.body }),
      headers: { authorization: `Bearer ${accessToken}`, ...options.headers },
      // A 401 is a refused token; a 403 (AUTHORIZATION_ERROR) is the app not
      // being allowed to, which PayPal made nothing for.
      forbiddenIsAuth: false,
    });
  };
  return {
    /** The app behind the credentials, and whether it may send Payouts. */
    async app() {
      token ??= fetchToken();
      const granted = await token;
      return {
        appId: granted.app_id ?? null,
        // Null when PayPal doesn't list the app's scopes.
        canSendPayouts:
          granted.scope === undefined
            ? null
            : granted.scope.split(" ").includes(PAYPAL_PAYOUTS_SCOPE),
      };
    },
    /**
     * Creates a payout batch, once: PayPal does each sender_batch_id once
     * (for 30 days), and the request id makes a retry return the original.
     */
    async createBatch(body: { senderBatchId: string; payload: unknown }) {
      try {
        const created = Created.parse(
          await call("/v1/payments/payouts", {
            method: "POST",
            body: body.payload,
            headers: { "paypal-request-id": body.senderBatchId },
          }),
        );
        return created.batch_header.payout_batch_id;
      } catch (error) {
        const existing = existingBatch(error);
        if (existing) return existing;
        throw error;
      }
    },
    /** One page of a batch's items, with its status. */
    async batch(payoutBatchId: string, page: number) {
      const query = new URLSearchParams({
        page: String(page),
        page_size: "1000",
        total_required: "true",
      });
      return Batch.parse(
        await call(
          `/v1/payments/payouts/${encodeURIComponent(payoutBatchId)}?${query}`,
        ),
      );
    },
  };
}

/**
 * When PayPal rejects a sender_batch_id it has already used, its error
 * links to the original batch: that batch is ours, already created.
 */
function existingBatch(error: unknown): string | null {
  if (!(error instanceof ProviderRequestError) || error.status !== 400)
    return null;
  const parsed = Duplicate.safeParse(error.body);
  const link = parsed.success
    ? parsed.data.links?.find((l) => l.href.includes("/v1/payments/payouts/"))
    : undefined;
  const id = link?.href.split("/v1/payments/payouts/")[1]?.split(/[/?]/)[0];
  return id ? decodeURIComponent(id) : null;
}
