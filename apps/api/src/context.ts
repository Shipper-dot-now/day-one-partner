import type { Database } from "@dop/db";
import type { Logger } from "@dop/logger";
import type { PgBoss } from "@dop/queue";
import type {
  Stripe,
  StripeAppOAuth,
  StripeConnectionStore,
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
  urls: { web: string };
  stripe: {
    client: Stripe;
    /** Whether STRIPE_SECRET_KEY is a live key; connections must match. */
    livemode: boolean;
    webhookSecret: string;
    oauth: StripeAppOAuth;
    connections: StripeConnectionStore;
  };
};

export type WorkspaceRole = "owner" | "admin" | "member";

export type AppEnv = {
  Variables: RequestIdVariables & { session: AuthSession | null };
};

/** Context for routes under /v1/workspaces/:workspaceId. */
export type WorkspaceEnv = {
  Variables: AppEnv["Variables"] & {
    session: AuthSession;
    workspace: { id: string; roles: WorkspaceRole[] };
  };
};
