import type { Database, RateLimiter } from "@dop/db";
import type { Logger } from "@dop/logger";
import type { ManagedPayouts, ProviderClients } from "@dop/providers";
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
import type { WorkspaceCreation } from "./auth/workspace-creation.ts";
import type { CustomHostnames } from "./custom-domains/cloudflare.ts";
import type { StateSigner } from "./lib/signed-state.ts";
import type { SightingGate } from "./tracking/sighting-gate.ts";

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
    /** The install's mode (STRIPE_MODE, or its key's); connections must match. */
    livemode: boolean;
    /** Whether companies can connect through our Stripe App. */
    appEnabled: boolean;
    /** Null on a self-hosted install without a Stripe App. */
    webhookSecret: string | null;
    /** A client for a company's restricted key; tests swap in a fake. */
    clientFor: (apiKey: string) => Stripe;
    oauth: StripeAppOAuth;
    connections: StripeConnectionStore;
  };
  /** Paddle and Polar, connected with companies' own keys. */
  providers: {
    /** API clients for a key; tests swap in a fake fetch. */
    clients: ProviderClients;
    /** Where their webhooks reach us: our API's public origin. */
    webhookBaseUrl: string;
  };
  /** Whether companies may connect PayPal to send payouts automatically. */
  automaticPayouts: boolean;
  /**
   * Managed payouts, where the build carries the service and the install
   * turns it on (MANAGED_PAYOUTS); null everywhere else.
   */
  managedPayouts: ManagedPayouts | null;
  /**
   * Companies' own domains for their sign-up pages, as custom hostnames in
   * our Cloudflare zone; null where no zone is set up for them.
   */
  customDomains: {
    hostnames: CustomHostnames;
    /** What a company's CNAME record points at. */
    cnameTarget: string;
  } | null;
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
  /** Who may create a workspace on this install (auth/workspace-creation.ts). */
  workspaceCreation: WorkspaceCreation;
  /** Counts requests for the public endpoints' rate limits. */
  rateLimiter: RateLimiter;
  /**
   * The tracker script served at /t.js (src/tracking/tracker.js). Null on
   * Cloudflare, where the dashboard serves it as a static file.
   */
  trackerSource: string | null;
  /**
   * Answers repeat "script is live" reports without the database; null
   * where there's no KV (local development), so every report is recorded.
   */
  sightingGate: SightingGate | null;
};

export type WorkspaceRole = "owner" | "admin" | "member";

/**
 * Who is calling: a user signed in through Better Auth, or the member an
 * credential acts as: an API key or an agent's OAuth token (see
 * auth/bearer.ts). Routes read only `user`.
 */
export type Caller = Pick<AuthSession, "user">;

export type AppEnv = {
  Variables: RequestIdVariables & {
    session: Caller | null;
    /**
     * The API key or agent token the request was made with; null for a
     * browser session. Set only on /v1/workspaces routes, the only ones a
     * bearer credential may call.
     */
    bearer: { id: string; workspaceId: string } | null;
    /** The visitor's IP when the dashboard vouched for it; see client-ip.ts. */
    clientIp: string | null;
    /** The country of the visitor's IP, as Cloudflare says; see client-ip.ts. */
    visitorCountry: string | null;
  };
};

/** Context for routes any signed-in user may call, affiliates included. */
export type SignedInEnv = {
  Variables: AppEnv["Variables"] & { session: Caller };
};

/** Context for routes under /v1/workspaces/:workspaceId. */
export type WorkspaceEnv = {
  Variables: AppEnv["Variables"] & {
    session: Caller;
    workspace: { id: string; roles: WorkspaceRole[] };
  };
};
