import { createApiClient, type Schemas } from "@dop/api-client";

/** Calls the API through this app's own origin (see next.config.ts). */
export const api = createApiClient();

export type StripeConnection = Schemas["StripeConnection"];
