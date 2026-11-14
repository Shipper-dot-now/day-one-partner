import {
  type Database,
  type ProviderEvent,
  providerConnections,
} from "@dop/db";
import {
  connectionCredentials,
  ProviderAuthError,
  type ProviderClients,
  readPaddlePayment,
} from "@dop/providers";
import type { TokenCipher } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { eventOwner } from "./owner.ts";

/** A Paddle customer's email, through the connection's key. */
export type PaddleEmail = (input: {
  connectionId: string;
  customerId: string;
}) => Promise<string | null>;

const Envelope = z.object({ data: z.unknown() });

/**
 * The email of the customer behind a Paddle payment, which Paddle's events
 * leave out: sign-up matching and the self-referral check need it. Null
 * when the key no longer works (the sale still earns, unmatched).
 */
export async function resolvePaddleEmail(
  db: Database,
  event: ProviderEvent,
  paddleEmail: PaddleEmail | undefined,
): Promise<string | null | undefined> {
  if (
    !paddleEmail ||
    event.type !== "transaction.completed" ||
    !event.providerAccountId
  )
    return undefined;
  const payment = readPaddlePayment(Envelope.parse(event.payload).data);
  if (!payment) return undefined;
  const owner = await eventOwner(db, {
    eventId: event.id,
    provider: event.provider,
    accountId: event.providerAccountId,
    livemode: event.livemode,
    workspaceId: event.workspaceId,
  });
  if (owner?.status !== "active" || !owner.providerConnectionId)
    return undefined;
  return paddleEmail({
    connectionId: owner.providerConnectionId,
    customerId: payment.customerId,
  }).catch((error: unknown) => {
    if (error instanceof ProviderAuthError) return null;
    throw error;
  });
}

/** Looks emails up with each connection's own key. */
export function createPaddleEmail(deps: {
  db: Database;
  cipher: TokenCipher;
  clients: ProviderClients;
}): PaddleEmail {
  return async ({ connectionId, customerId }) => {
    const [connection] = await deps.db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.id, connectionId));
    const credentials =
      connection && connectionCredentials(deps.cipher, connection);
    if (!credentials) return null;
    return deps.clients.paddle(credentials.apiKey).customerEmail(customerId);
  };
}
