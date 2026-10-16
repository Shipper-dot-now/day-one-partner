import {
  type Database,
  type Executor,
  type StripeConnection,
  stripeConnections,
} from "@dop/db";
import { and, eq, ne } from "drizzle-orm";
import type { StripeAppOAuth, StripeAppToken } from "./oauth.ts";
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

/**
 * Marks an install revoked, e.g. after the user uninstalls the app. Needs
 * only the database, so the worker can act on uninstall events without
 * holding Stripe credentials. Returns whether an active install changed.
 */
export async function revokeConnection(
  db: Executor,
  input: { stripeAccountId: string; livemode: boolean; at: Date },
): Promise<boolean> {
  const revoked = await db
    .update(stripeConnections)
    .set({ status: "revoked", revokedAt: input.at })
    .where(
      and(
        eq(stripeConnections.stripeAccountId, input.stripeAccountId),
        eq(stripeConnections.livemode, input.livemode),
        eq(stripeConnections.status, "active"),
      ),
    )
    .returning({ id: stripeConnections.id });
  return revoked.length > 0;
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
    findForWorkspace: (workspaceId: string, livemode: boolean) =>
      findConnection(store.db, { workspaceId }, livemode),
    findByAccount: (stripeAccountId: string, livemode: boolean) =>
      findConnection(store.db, { stripeAccountId }, livemode),
    revoke: (stripeAccountId: string, livemode: boolean) =>
      revokeConnection(store.db, {
        stripeAccountId,
        livemode,
        at: store.now(),
      }),
    accessToken: (connectionId: string) =>
      issueAccessToken(store, connectionId),
  };
}

type SaveInput = { workspaceId: string; userId: string; token: StripeAppToken };

/**
 * Records an install for the workspace, replacing any earlier one in the
 * same mode. One Stripe account belongs to at most one workspace.
 */
async function saveConnection(
  { db, cipher, now }: StoreDeps,
  { workspaceId, userId, token }: SaveInput,
): Promise<StripeConnection> {
  const [elsewhere] = await db
    .select({ id: stripeConnections.id })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.stripeAccountId, token.stripeAccountId),
        eq(stripeConnections.livemode, token.livemode),
        ne(stripeConnections.workspaceId, workspaceId),
      ),
    );
  if (elsewhere) throw new StripeAccountInUseError(token.stripeAccountId);

  const values = {
    stripeAccountId: token.stripeAccountId,
    status: "active" as const,
    connectedByUserId: userId,
    connectedAt: now(),
    revokedAt: null,
    ...tokenColumns(cipher, token),
  };
  const [connection] = await db
    .insert(stripeConnections)
    .values({ workspaceId, livemode: token.livemode, ...values })
    .onConflictDoUpdate({
      target: [stripeConnections.workspaceId, stripeConnections.livemode],
      set: values,
    })
    .returning();
  if (!connection)
    throw new Error("Saving the Stripe connection returned no row");
  return connection;
}

async function findConnection(
  db: Database,
  by: { workspaceId: string } | { stripeAccountId: string },
  livemode: boolean,
): Promise<StripeConnection | undefined> {
  const owner =
    "workspaceId" in by
      ? eq(stripeConnections.workspaceId, by.workspaceId)
      : eq(stripeConnections.stripeAccountId, by.stripeAccountId);
  const [connection] = await db
    .select()
    .from(stripeConnections)
    .where(and(owner, eq(stripeConnections.livemode, livemode)));
  return connection;
}

/**
 * Returns a usable access token. Refreshing rotates the refresh token, so the
 * row stays locked for the whole refresh: two concurrent refreshes would
 * otherwise leave one of them holding a dead refresh token.
 */
function issueAccessToken(
  { db, cipher, oauth, now }: StoreDeps,
  connectionId: string,
): Promise<string> {
  return db.transaction(async (tx) => {
    const [connection] = await tx
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.id, connectionId))
      .for("update");
    if (connection?.status !== "active") {
      throw new StripeConnectionInactiveError(connectionId);
    }

    const remainingMs =
      connection.accessTokenExpiresAt.getTime() - now().getTime();
    if (remainingMs > REFRESH_MARGIN_MS) {
      return cipher.decrypt(connection.accessTokenCiphertext);
    }

    const token = await oauth.refresh(
      cipher.decrypt(connection.refreshTokenCiphertext),
    );
    await tx
      .update(stripeConnections)
      .set(tokenColumns(cipher, token))
      .where(eq(stripeConnections.id, connectionId));
    return token.accessToken;
  });
}

function tokenColumns(cipher: TokenCipher, token: StripeAppToken) {
  return {
    accessTokenCiphertext: cipher.encrypt(token.accessToken),
    accessTokenExpiresAt: token.accessTokenExpiresAt,
    refreshTokenCiphertext: cipher.encrypt(token.refreshToken),
  };
}
