import {
  type Database,
  type Executor,
  type StripeConnection,
  stripeConnections,
} from "@dop/db";
import { and, eq, ne } from "drizzle-orm";
import {
  type StripeAppOAuth,
  type StripeAppToken,
  StripeOAuthError,
} from "./oauth.ts";
import type { TokenCipher } from "./token-cipher.ts";

/** Refresh this long before expiry so a token never dies mid-request. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export class StripeAccountInUseError extends Error {
  constructor(stripeAccountId: string) {
    super(
      `Stripe account ${stripeAccountId} is connected to another workspace`,
    );
    this.name = "StripeAccountInUseError";
  }
}

export class StripeConnectionInactiveError extends Error {
  constructor(connectionId: string) {
    super(`Stripe connection ${connectionId} is not active`);
    this.name = "StripeConnectionInactiveError";
  }
}

export type StripeConnectionStore = ReturnType<typeof createConnectionStore>;

export type RevocationReason = NonNullable<
  StripeConnection["revocationReason"]
>;

/**
 * Ends a connection and deletes its credentials: the company disconnected,
 * uninstalled the app, or Stripe stopped accepting the key. Needs only the
 * database, so the worker can act on uninstall events without holding
 * Stripe credentials. Returns whether an active connection ended.
 */
export async function revokeConnection(
  db: Executor,
  input: {
    by: { stripeAccountId: string } | { workspaceId: string };
    livemode: boolean;
    reason: RevocationReason;
    at: Date;
    /**
     * Only a connection made this way: uninstalling the app ends an app
     * connection, not the restricted key a company switched to.
     */
    method?: StripeConnection["method"];
  },
): Promise<boolean> {
  const owner =
    "workspaceId" in input.by
      ? eq(stripeConnections.workspaceId, input.by.workspaceId)
      : eq(stripeConnections.stripeAccountId, input.by.stripeAccountId);
  const revoked = await db
    .update(stripeConnections)
    .set(revokedColumns(input.reason, input.at))
    .where(
      and(
        owner,
        eq(stripeConnections.livemode, input.livemode),
        eq(stripeConnections.status, "active"),
        input.method ? eq(stripeConnections.method, input.method) : undefined,
      ),
    )
    .returning({ id: stripeConnections.id });
  return revoked.length > 0;
}

/** A revoked connection: why and when, with every credential deleted. */
function revokedColumns(reason: RevocationReason, at: Date) {
  return {
    status: "revoked" as const,
    revocationReason: reason,
    revokedAt: at,
    accessTokenCiphertext: null,
    accessTokenExpiresAt: null,
    refreshTokenCiphertext: null,
    apiKeyCiphertext: null,
    eventsRecoveryCursor: null,
    eventsRecoveryReady: false,
  };
}

type StoreDeps = {
  db: Database;
  cipher: TokenCipher;
  oauth: StripeAppOAuth;
  now: () => Date;
};

/**
 * Persists Stripe App installs per workspace and hands out valid access
 * tokens, refreshing them when they near expiry.
 */
export function createConnectionStore(deps: {
  db: Database;
  cipher: TokenCipher;
  oauth: StripeAppOAuth;
  now?: () => Date;
}) {
  const store: StoreDeps = { now: () => new Date(), ...deps };
  return {
    save: (input: SaveInput) => saveConnection(store, input),
    saveKey: (input: SaveKeyInput) => saveKeyConnection(store, input),
    findForWorkspace: (workspaceId: string, livemode: boolean) =>
      findConnection(store.db, workspaceId, livemode),
    /** The company chose to disconnect the workspace's Stripe account. */
    disconnect: (workspaceId: string, livemode: boolean) =>
      revokeConnection(store.db, {
        by: { workspaceId },
        livemode,
        reason: "disconnected",
        at: store.now(),
      }),
    /** A key that can call Stripe for this connection, whichever method. */
    credential: (connectionId: string) => issueCredential(store, connectionId),
  };
}

type SaveInput = { workspaceId: string; userId: string; token: StripeAppToken };

type SaveKeyInput = {
  workspaceId: string;
  userId: string;
  stripeAccountId: string;
  livemode: boolean;
  apiKey: string;
  /** The newest event when connecting; fetching starts after it. */
  eventsCursor: string | null;
};

type ConnectionValues = Omit<
  typeof stripeConnections.$inferInsert,
  "id" | "workspaceId" | "livemode"
>;

/** The credentials each method stores; the other method's are cleared. */
const noCredentials = {
  revocationReason: null,
  accessTokenCiphertext: null,
  accessTokenExpiresAt: null,
  refreshTokenCiphertext: null,
  apiKeyCiphertext: null,
  eventsCursor: null,
  eventsSyncedAt: null,
  eventsActiveAt: null,
  eventsRecoveryCursor: null,
  eventsRecoveryReady: false,
};

const isAccountTaken = (error: unknown) =>
  error instanceof Error &&
  "cause" in error &&
  typeof error.cause === "object" &&
  error.cause !== null &&
  "constraint" in error.cause &&
  error.cause.constraint === "stripe_connections_account_mode_key";

/**
 * Records a connection for the workspace, replacing any earlier one in the
 * same mode (an app install replaces a key and vice versa). A Stripe
 * account is connected to one workspace at a time: another can connect it
 * once it's disconnected there.
 */
async function upsertConnection(
  db: Database,
  input: {
    workspaceId: string;
    livemode: boolean;
    values: ConnectionValues & { stripeAccountId: string };
  },
): Promise<StripeConnection> {
  const { workspaceId, livemode, values } = input;
  const [elsewhere] = await db
    .select({ id: stripeConnections.id })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.stripeAccountId, values.stripeAccountId),
        eq(stripeConnections.livemode, livemode),
        eq(stripeConnections.status, "active"),
        ne(stripeConnections.workspaceId, workspaceId),
      ),
    );
  if (elsewhere) throw new StripeAccountInUseError(values.stripeAccountId);

  const [connection] = await db
    .insert(stripeConnections)
    .values({ workspaceId, livemode, ...values })
    .onConflictDoUpdate({
      target: [stripeConnections.workspaceId, stripeConnections.livemode],
      set: values,
    })
    .returning()
    .catch((error: unknown) => {
      // Two workspaces connecting the same account at once: the check above
      // passed for both, and the unique index refuses the second.
      if (isAccountTaken(error))
        throw new StripeAccountInUseError(values.stripeAccountId);
      throw error;
    });
  if (!connection)
    throw new Error("Saving the Stripe connection returned no row");
  return connection;
}

function saveConnection(
  { db, cipher, now }: StoreDeps,
  { workspaceId, userId, token }: SaveInput,
): Promise<StripeConnection> {
  return upsertConnection(db, {
    workspaceId,
    livemode: token.livemode,
    values: {
      ...noCredentials,
      ...tokenColumns(cipher, token),
      method: "app",
      stripeAccountId: token.stripeAccountId,
      status: "active",
      connectedByUserId: userId,
      connectedAt: now(),
      revokedAt: null,
    },
  });
}

function saveKeyConnection(
  { db, cipher, now }: StoreDeps,
  input: SaveKeyInput,
): Promise<StripeConnection> {
  return upsertConnection(db, {
    workspaceId: input.workspaceId,
    livemode: input.livemode,
    values: {
      ...noCredentials,
      method: "restricted_key",
      apiKeyCiphertext: cipher.encrypt(input.apiKey),
      eventsCursor: input.eventsCursor,
      // A new or replaced key is fetched at once.
      eventsNextSyncAt: now(),
      stripeAccountId: input.stripeAccountId,
      status: "active",
      connectedByUserId: input.userId,
      connectedAt: now(),
      revokedAt: null,
    },
  });
}

async function findConnection(
  db: Database,
  workspaceId: string,
  livemode: boolean,
): Promise<StripeConnection | undefined> {
  const [connection] = await db
    .select()
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.workspaceId, workspaceId),
        eq(stripeConnections.livemode, livemode),
      ),
    );
  return connection;
}

/**
 * Returns a key that can call Stripe for the connection: the stored
 * restricted key, or an app access token. Refreshing a token rotates the
 * refresh token, so the row stays locked for the whole refresh: two
 * concurrent refreshes would otherwise leave one holding a dead token.
 */
async function issueCredential(
  { db, cipher, oauth, now }: StoreDeps,
  connectionId: string,
): Promise<string> {
  const key = await db.transaction(async (tx) => {
    const [connection] = await tx
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.id, connectionId))
      .for("update");
    if (connection?.status !== "active") {
      throw new StripeConnectionInactiveError(connectionId);
    }
    if (connection.apiKeyCiphertext) {
      return cipher.decrypt(connection.apiKeyCiphertext);
    }
    const {
      accessTokenCiphertext,
      accessTokenExpiresAt,
      refreshTokenCiphertext,
    } = connection;
    if (
      !accessTokenCiphertext ||
      !accessTokenExpiresAt ||
      !refreshTokenCiphertext
    ) {
      throw new Error(`Stripe connection ${connectionId} has no credentials`);
    }

    const remainingMs = accessTokenExpiresAt.getTime() - now().getTime();
    if (remainingMs > REFRESH_MARGIN_MS) {
      return cipher.decrypt(accessTokenCiphertext);
    }

    let token: StripeAppToken;
    try {
      token = await oauth.refresh(cipher.decrypt(refreshTokenCiphertext));
    } catch (error) {
      if (
        !(error instanceof StripeOAuthError && error.code === "invalid_grant")
      )
        throw error;
      // Stripe won't refresh this install again: say so on the dashboard
      // instead of failing every sync and check from now on.
      await tx
        .update(stripeConnections)
        .set(revokedColumns("token_rejected", now()))
        .where(eq(stripeConnections.id, connectionId));
      return null;
    }
    await tx
      .update(stripeConnections)
      .set(tokenColumns(cipher, token))
      .where(eq(stripeConnections.id, connectionId));
    return token.accessToken;
  });
  if (key === null) throw new StripeConnectionInactiveError(connectionId);
  return key;
}

function tokenColumns(cipher: TokenCipher, token: StripeAppToken) {
  return {
    accessTokenCiphertext: cipher.encrypt(token.accessToken),
    accessTokenExpiresAt: token.accessTokenExpiresAt,
    refreshTokenCiphertext: cipher.encrypt(token.refreshToken),
  };
}
