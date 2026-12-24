import {
  type Executor,
  isUniqueViolation,
  type PaymentProvider,
  type ProviderConnection,
  providerConnections,
} from "@dop/db";
import type { TokenCipher } from "@dop/stripe";
import { and, eq, ne } from "drizzle-orm";

/** The account is connected to another workspace in this mode. */
export class ProviderAccountInUseError extends Error {
  constructor() {
    super("This account is connected to another workspace");
    this.name = "ProviderAccountInUseError";
  }
}

export type ConnectionScope = {
  workspaceId: string;
  provider: PaymentProvider;
  livemode: boolean;
};

const scoped = (scope: ConnectionScope) =>
  and(
    eq(providerConnections.workspaceId, scope.workspaceId),
    eq(providerConnections.provider, scope.provider),
    eq(providerConnections.livemode, scope.livemode),
  );

/** The workspace's connection to a provider in a mode, active or not. */
export async function findProviderConnection(
  db: Executor,
  scope: ConnectionScope,
  lock?: "update",
): Promise<ProviderConnection | null> {
  const query = db.select().from(providerConnections).where(scoped(scope));
  const [connection] = await (lock ? query.for(lock) : query);
  return connection ?? null;
}

/** Whether the account is actively connected to another workspace. */
export async function connectedElsewhere(
  db: Executor,
  input: ConnectionScope & { accountId: string },
): Promise<boolean> {
  const [elsewhere] = await db
    .select({ id: providerConnections.id })
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.provider, input.provider),
        eq(providerConnections.accountId, input.accountId),
        eq(providerConnections.livemode, input.livemode),
        eq(providerConnections.status, "active"),
        ne(providerConnections.workspaceId, input.workspaceId),
      ),
    );
  return Boolean(elsewhere);
}

/** The key and webhook secret an active connection was stored with. */
export function connectionCredentials(
  cipher: TokenCipher,
  connection: ProviderConnection,
): { apiKey: string; webhookSecret: string } | null {
  if (
    connection.status !== "active" ||
    !connection.apiKeyCiphertext ||
    !connection.webhookSecretCiphertext
  )
    return null;
  return {
    apiKey: cipher.decrypt(connection.apiKeyCiphertext),
    webhookSecret: cipher.decrypt(connection.webhookSecretCiphertext),
  };
}

const isAccountTaken = (error: unknown) =>
  isUniqueViolation(error, "provider_connections_account_key");

/**
 * Stores a workspace's connection, replacing any earlier one for the same
 * provider and mode. Throws ProviderAccountInUseError when the account is
 * connected elsewhere.
 */
export async function saveProviderConnection(
  db: Executor,
  input: ConnectionScope & {
    cipher: TokenCipher;
    userId: string;
    account: { id: string; name: string | null };
    apiKey: string;
    webhook: { id: string; secret: string };
    at: Date;
    /** Where catch-up resumes; `at` (from now) for a new account. */
    syncedThrough?: Date;
  },
): Promise<ProviderConnection> {
  const values = {
    accountId: input.account.id,
    accountName: input.account.name,
    status: "active" as const,
    revocationReason: null,
    apiKeyCiphertext: input.cipher.encrypt(input.apiKey),
    webhookId: input.webhook.id,
    webhookSecretCiphertext: input.cipher.encrypt(input.webhook.secret),
    // Catch-up starts now for a new account: earlier payments came before
    // the connection. Reconnecting the same one resumes where it stopped.
    syncedThrough: input.syncedThrough ?? input.at,
    syncedAt: null,
    connectedByUserId: input.userId,
    connectedAt: input.at,
    revokedAt: null,
  };
  try {
    const [connection] = await db
      .insert(providerConnections)
      .values({
        workspaceId: input.workspaceId,
        provider: input.provider,
        livemode: input.livemode,
        ...values,
      })
      .onConflictDoUpdate({
        target: [
          providerConnections.workspaceId,
          providerConnections.provider,
          providerConnections.livemode,
        ],
        set: values,
      })
      .returning();
    if (!connection) throw new Error("The connection wasn't saved");
    return connection;
  } catch (error) {
    if (isAccountTaken(error)) throw new ProviderAccountInUseError();
    throw error;
  }
}

/**
 * Ends a connection and deletes its credentials. Its events are kept, but
 * from now on they credit nothing. Returns whether one was active.
 */
export async function revokeProviderConnection(
  db: Executor,
  input: {
    connectionId: string;
    reason: "disconnected" | "key_rejected";
    /** A slow response must not revoke a replacement key. */
    apiKeyCiphertext?: string;
    at: Date;
  },
): Promise<boolean> {
  const revoked = await db
    .update(providerConnections)
    .set({
      status: "revoked",
      revocationReason: input.reason,
      apiKeyCiphertext: null,
      webhookSecretCiphertext: null,
      revokedAt: input.at,
    })
    .where(
      and(
        eq(providerConnections.id, input.connectionId),
        input.apiKeyCiphertext !== undefined
          ? eq(providerConnections.apiKeyCiphertext, input.apiKeyCiphertext)
          : undefined,
        eq(providerConnections.status, "active"),
      ),
    )
    .returning({ id: providerConnections.id });
  return revoked.length > 0;
}
