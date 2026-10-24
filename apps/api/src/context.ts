import type { Database } from "@dop/db";
import type { Logger } from "@dop/logger";
import type { PgBoss } from "@dop/queue";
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
  boss: PgBoss;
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
  /** Our billing of workspaces through stripe.client; null when off. */
  billing: { config: BillingConfig; webhookSecret: string } | null;
};

export type WorkspaceRole = "owner" | "admin" | "member";

export type AppEnv = {
  Variables: RequestIdVariables & { session: AuthSession | null };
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
