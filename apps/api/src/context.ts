import type { Database, RateLimiter } from "@dop/db";
import type { Logger } from "@dop/logger";
import type { JobQueue } from "@dop/queue";
import type {
  BillingConfig,
  Stripe,
  StripeAppOAuth,
  StripeConnectionStore,
  TokenCipher,
} from "@dop/stripe";
import type { RequestIdVariables } from "hono/request-id";
import type { Auth, AuthSession } from "./auth/auth.ts";
import type { StateSigner } from "./lib/signed-state.ts";

/** Everything the HTTP app needs, built once at boot (or by tests). */
export type AppDeps = {
  logger: Logger;
  db: Database;
  checkDatabase: () => Promise<void>;
  auth: Auth;
  boss: JobQueue;
  stateSigner: StateSigner;
  /** Encrypts secrets we must read back, such as embed secrets. */
  cipher: TokenCipher;
  /** Keyed hash for visitors' IPs; see createIpHasher in @dop/core. */
  hashIp: (ip: string) => string;
  credentialCipher: TokenCipher;
  urls: { web: string };
  stripe: {
    client: Stripe;
    /** Whether STRIPE_SECRET_KEY is a live key; connections must match. */
    livemode: boolean;
    webhookSecret: string;
    /** A client for a company's restricted key; tests swap in a fake. */
    clientFor: (apiKey: string) => Stripe;
    oauth: StripeAppOAuth;
    connections: StripeConnectionStore;
  };
  /**
   * Our billing of workspaces through stripe.client, on once its webhook
   * secret is set; null when off. A month is billed on the terms our staff
   * saved for it (billing_terms), else on `defaults` from the env.
   */
  billing: { defaults: BillingConfig | null; webhookSecret: string } | null;
  /** Day One Partner staff, by email: they set the billing terms. */
  staffEmails: ReadonlySet<string>;
  /**
   * Shared with the dashboard's proxy, which passes on visitors' IPs; null
   * where there's no proxy (local development), so no IP is trusted.
   */
  proxySecret: string | null;
  /**
   * Running on Cloudflare Workers, where visitors' IPs come from Cloudflare
   * itself rather than the dashboard's proxy. Off unless set.
   */
  onCloudflare?: boolean;
  /**
   * Cloudflare Turnstile's public site key, sent to the dashboard so it shows
   * the check; null when Turnstile is off.
   */
  turnstileSiteKey: string | null;
  /** Counts requests for the public endpoints' rate limits. */
  rateLimiter: RateLimiter;
  /**
   * The tracker script served at /t.js (src/tracking/tracker.js). Null on
   * Cloudflare, where the dashboard serves it as a static file.
   */
  trackerSource: string | null;
};

export type WorkspaceRole = "owner" | "admin" | "member";

export type AppEnv = {
  Variables: RequestIdVariables & {
    session: AuthSession | null;
    /** The visitor's IP when the dashboard vouched for it; see client-ip.ts. */
    clientIp: string | null;
  };
};

/** Context for routes any signed-in user may call, affiliates included. */
export type SignedInEnv = {
  Variables: AppEnv["Variables"] & { session: AuthSession };
};

/** Context for routes under /v1/workspaces/:workspaceId. */
export type WorkspaceEnv = {
  Variables: AppEnv["Variables"] & {
    session: AuthSession;
    workspace: { id: string; roles: WorkspaceRole[] };
  };
};
