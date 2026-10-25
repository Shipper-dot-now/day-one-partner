import Stripe from "stripe";
import { STRIPE_API_VERSION } from "./client.ts";

export type FakeRequest = {
  method: string;
  path: string;
  query: URLSearchParams;
  /** The form-encoded body Stripe's SDK sent, empty for reads. */
  body: URLSearchParams;
  apiKey: string;
};

export type FakeResponse = { status: number; body: unknown };

/**
 * A real Stripe SDK whose HTTP calls are answered by `respond`, for tests
 * that exercise our code against Stripe's request and error handling
 * without the network.
 */
export function fakeStripe(
  respond: (request: FakeRequest) => FakeResponse | Promise<FakeResponse>,
): (apiKey: string) => Stripe {
  return (apiKey) =>
    new Stripe(apiKey, {
      apiVersion: STRIPE_API_VERSION,
      maxNetworkRetries: 0,
      httpClient: Stripe.createFetchHttpClient(async (input, init) => {
        const url = new URL(String(input));
        const { status, body } = await respond({
          method: init?.method ?? "GET",
          path: url.pathname,
          query: url.searchParams,
          body: new URLSearchParams(
            typeof init?.body === "string" ? init.body : "",
          ),
          apiKey,
        });
        return Response.json(body, { status });
      }),
    });
}

/** A Stripe list response. */
export function stripeList(data: unknown[], hasMore = false) {
  return { object: "list", data, has_more: hasMore, url: "/v1/fake" };
}

/** Stripe's error body for a key that lacks a permission. */
export const permissionError = {
  status: 403,
  body: {
    error: {
      type: "invalid_request_error",
      message: "The provided key does not have the required permissions.",
    },
  },
};

/** Stripe's error body for an unknown, deleted or rolled key. */
export const authenticationError = {
  status: 401,
  body: {
    error: {
      type: "invalid_request_error",
      message: "Invalid API Key provided.",
    },
  },
};
