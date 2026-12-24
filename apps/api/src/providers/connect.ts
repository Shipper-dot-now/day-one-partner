import {
  type PaymentProvider,
  type ProviderConnection,
  providerEvents,
  type Transaction,
} from "@dop/db";
import {
  type ConnectionScope,
  connectedElsewhere,
  connectionCredentials,
  findProviderConnection,
  PADDLE_PERMISSIONS,
  ProviderAccountInUseError,
  ProviderAuthError,
  paddleKeyMode,
  revokeProviderConnection,
  saveProviderConnection,
} from "@dop/providers";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq, isNull } from "drizzle-orm";
import type { AppDeps } from "../context.ts";

type Deps = Pick<
  AppDeps,
  "db" | "boss" | "cipher" | "providers" | "stripe" | "logger"
>;

export type ProviderConnectResult =
  | { ok: true; connection: ProviderConnection }
  | {
      ok: false;
      reason:
        | "invalid_key"
        | "wrong_mode"
        | "key_refused"
        | "account_in_use"
        | "webhook_failed";
    }
  | { ok: false; reason: "missing_permissions"; missing: string[] };

type Webhooks = {
  createWebhook: (url: string) => Promise<{ id: string; secret: string }>;
  deleteWebhook: (id: string) => Promise<void>;
};

type Checked =
  | {
      ok: true;
      account: { id: string; name: string | null };
      client: Webhooks;
    }
  | Exclude<ProviderConnectResult, { ok: true }>;

/** Whether a Paddle key has `permission`, a write one covering its read. */
const grants = (permissions: string[], permission: string) =>
  permissions.includes(permission) ||
  (permission.endsWith(".read") &&
    permissions.includes(permission.replace(/\.read$/, ".write")));

async function checkPaddle(
  deps: Deps,
  apiKey: string,
  livemode: boolean,
): Promise<Checked> {
  const mode = paddleKeyMode(apiKey);
  if (!mode) return { ok: false, reason: "invalid_key" };
  if ((mode === "live") !== livemode)
    return { ok: false, reason: "wrong_mode" };
  const client = deps.providers.clients.paddle(apiKey);
  const caller = await client.caller().catch((error: unknown) => {
    if (error instanceof ProviderAuthError) return null;
    throw error;
  });
  if (!caller?.account) return { ok: false, reason: "key_refused" };
  const missing = PADDLE_PERMISSIONS.filter(
    (permission) => !grants(caller.permissions, permission),
  );
  if (missing.length)
    return { ok: false, reason: "missing_permissions", missing };
  return { ok: true, account: caller.account, client };
}

/** Null when the token may call it; the scope's name when it may not. */
async function probe(scope: string, call: () => Promise<unknown>) {
  try {
    await call();
    return null;
  } catch (error) {
    if (error instanceof ProviderAuthError && error.status === 403)
      return scope;
    throw error;
  }
}

async function checkPolar(
  deps: Deps,
  token: string,
  livemode: boolean,
): Promise<Checked> {
  if (!token.startsWith("polar_oat_"))
    return { ok: false, reason: "invalid_key" };
  const client = deps.providers.clients.polar(token, livemode);
  try {
    const organization = await client.organization();
    if (!organization) return { ok: false, reason: "invalid_key" };
    const from = new Date();
    const missing = (
      await Promise.all([
        probe("orders:read", () => client.orders({ from, page: 1 })),
        probe("refunds:read", () => client.refunds({ page: 1 })),
        probe("disputes:read", () => client.disputes({ page: 1 })),
      ])
    ).filter((scope) => scope !== null);
    if (missing.length)
      return { ok: false, reason: "missing_permissions", missing };
    return { ok: true, account: organization, client };
  } catch (error) {
    // Polar's sandbox and live sites have separate tokens: a token from
    // the other site is unknown here.
    if (error instanceof ProviderAuthError)
      return { ok: false, reason: "key_refused" };
    throw error;
  }
}

function webhooksFor(deps: Deps, connection: ProviderConnection) {
  const credentials = connectionCredentials(deps.cipher, connection);
  if (!credentials) return null;
  return connection.provider === "paddle"
    ? deps.providers.clients.paddle(credentials.apiKey)
    : deps.providers.clients.polar(credentials.apiKey, connection.livemode);
}

/** Deletes our webhook from their account; failing to is only logged. */
async function deleteWebhookQuietly(
  deps: Deps,
  client: Webhooks,
  webhookId: string,
) {
  await client.deleteWebhook(webhookId).catch((error: unknown) => {
    deps.logger.warn({ err: error, webhookId }, "couldn't delete our webhook");
  });
}

async function createWebhook(deps: Deps, client: Webhooks, url: string) {
  try {
    return await client.createWebhook(url);
  } catch (error) {
    deps.logger.warn({ err: error }, "couldn't create our webhook");
    return null;
  }
}

/** Duplicate imports are ignored, so wake stored jobs even beyond the retry window. */
async function requeuePending(
  tx: Transaction,
  boss: JobQueue,
  connection: ProviderConnection,
) {
  const events = await tx
    .select({ eventId: providerEvents.id })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, connection.workspaceId),
        eq(providerEvents.provider, connection.provider),
        eq(providerEvents.providerAccountId, connection.accountId),
        eq(providerEvents.livemode, connection.livemode),
        isNull(providerEvents.processedAt),
        isNull(providerEvents.heldAt),
      ),
    );
  for (const event of events)
    await boss.send(jobs.stripeEvent.name, event, { db: transactionDb(tx) });
}

/**
 * Where catch-up resumes on reconnecting the same account after its key
 * stopped working (or while it still works): from where it got to, so
 * sales made in between are still read. A key refused for a while drops
 * webhook deliveries, which this recovers (Paddle keeps 90 days).
 */
function resumeFrom(
  previous: ProviderConnection | null,
  sameAccount: boolean,
): { syncedThrough?: Date } {
  if (!previous || !sameAccount) return {};
  if (
    previous.status === "revoked" &&
    previous.revocationReason !== "key_rejected"
  )
    return {};
  return { syncedThrough: previous.syncedThrough ?? previous.connectedAt };
}

/**
 * Connects a workspace's Paddle or Polar account with a key the company
 * pasted: checks the key's mode and permissions, creates our webhook in
 * their account, and stores both encrypted. Replaces (and cleans up) an
 * earlier connection to the same provider.
 */
export async function connectProvider(
  deps: Deps,
  input: {
    provider: PaymentProvider;
    workspaceId: string;
    userId: string;
    apiKey: string;
  },
): Promise<ProviderConnectResult> {
  const apiKey = input.apiKey.trim();
  const scope: ConnectionScope = {
    workspaceId: input.workspaceId,
    provider: input.provider,
    livemode: deps.stripe.livemode,
  };
  const checked =
    input.provider === "paddle"
      ? await checkPaddle(deps, apiKey, scope.livemode)
      : await checkPolar(deps, apiKey, scope.livemode);
  if (!checked.ok) return checked;
  if (
    await connectedElsewhere(deps.db, {
      ...scope,
      accountId: checked.account.id,
    })
  )
    return { ok: false, reason: "account_in_use" };
  const webhook = await createWebhook(
    deps,
    checked.client,
    `${deps.providers.webhookBaseUrl}/v1/webhooks/${input.provider}/${input.workspaceId}`,
  );
  if (!webhook) return { ok: false, reason: "webhook_failed" };
  try {
    const saved = await deps.db.transaction(async (tx) => {
      const previous = await findProviderConnection(tx, scope, "update");
      const sameAccount = previous?.accountId === checked.account.id;
      const resume = resumeFrom(previous, sameAccount);
      const connection = await saveProviderConnection(tx, {
        ...scope,
        cipher: deps.cipher,
        userId: input.userId,
        account: checked.account,
        apiKey,
        webhook,
        at: new Date(),
        ...resume,
      });
      if (resume.syncedThrough) await requeuePending(tx, deps.boss, connection);
      return { connection, previous, sameAccount };
    });
    const { connection, previous, sameAccount } = saved;
    // The old webhook, with the old key, or with the new one when the old
    // stopped working (it's the same account).
    const old =
      previous &&
      (webhooksFor(deps, previous) ?? (sameAccount ? checked.client : null));
    if (old && previous.webhookId && previous.webhookId !== webhook.id)
      await deleteWebhookQuietly(deps, old, previous.webhookId);
    return { ok: true, connection };
  } catch (error) {
    await deleteWebhookQuietly(deps, checked.client, webhook.id);
    if (error instanceof ProviderAccountInUseError)
      return { ok: false, reason: "account_in_use" };
    throw error;
  }
}

/**
 * Disconnects the workspace's account: deletes our webhook from it (if the
 * key still works) and our stored key. False if it wasn't connected.
 */
export async function disconnectProvider(
  deps: Deps,
  scope: Omit<ConnectionScope, "livemode">,
): Promise<boolean> {
  const connection = await findProviderConnection(deps.db, {
    ...scope,
    livemode: deps.stripe.livemode,
  });
  if (connection?.status !== "active" || !connection.apiKeyCiphertext)
    return false;
  const client = webhooksFor(deps, connection);
  if (client && connection.webhookId)
    await deleteWebhookQuietly(deps, client, connection.webhookId);
  return revokeProviderConnection(deps.db, {
    connectionId: connection.id,
    apiKeyCiphertext: connection.apiKeyCiphertext,
    reason: "disconnected",
    at: new Date(),
  });
}
