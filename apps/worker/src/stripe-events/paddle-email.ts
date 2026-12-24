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
import { processingOwner } from "./owner.ts";

/** A Paddle customer's email, through the connection's key. */
export type PaddleEmail = (input: {
  connectionId: string;
  customerId: string;
}) => Promise<string | null>;

const Envelope = z.object({ data: z.unknown() });

/**
 * The email of the customer behind a Paddle payment, which Paddle's events
 * leave out. Both sign-up matching and self-referral review need the
 * result. Only a successful customer read can establish a missing email.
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
  const owner = await processingOwner(db, event);
  if (owner?.status !== "active") return undefined;
  return paddleEmail({
    connectionId: owner.connectionId,
    customerId: payment.customerId,
  }).catch((error: unknown) => {
    if (error instanceof ProviderAuthError)
      throw new Error(
        "Paddle refused the customer lookup. Reconnect Paddle with a key that has customer.read.",
        { cause: error },
      );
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
    if (!credentials)
      throw new Error("No working key to read the Paddle customer");
    return deps.clients.paddle(credentials.apiKey).customerEmail(customerId);
  };
}
