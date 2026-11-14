import type { Fetch } from "./http.ts";
import { createPaddleClient, type PaddleClient } from "./paddle/client.ts";
import {
  createPayPalClient,
  type PayPalClient,
  type PayPalCredentials,
} from "./paypal/client.ts";
import { createPolarClient, type PolarClient } from "./polar/client.ts";

/** Makes API clients for a connection's key; tests pass a fake fetch. */
export type ProviderClients = {
  paddle: (apiKey: string) => PaddleClient;
  polar: (token: string, livemode: boolean) => PolarClient;
  paypal: (credentials: PayPalCredentials, livemode: boolean) => PayPalClient;
};

export function providerClients(fetcher?: Fetch): ProviderClients {
  return {
    paddle: (apiKey) =>
      createPaddleClient({ apiKey, ...(fetcher ? { fetch: fetcher } : {}) }),
    polar: (token, livemode) =>
      createPolarClient({
        token,
        livemode,
        ...(fetcher ? { fetch: fetcher } : {}),
      }),
    paypal: (credentials, livemode) =>
      createPayPalClient({
        credentials,
        livemode,
        ...(fetcher ? { fetch: fetcher } : {}),
      }),
  };
}
