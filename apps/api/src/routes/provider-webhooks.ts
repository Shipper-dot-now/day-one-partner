import type { PaymentProvider } from "@dop/db";
import {
  connectionCredentials,
  findProviderConnection,
  PaddleEvent,
  type ProviderEventInput,
  polarEventId,
  recordProviderEvent,
  verifyPaddleSignature,
  verifyPolarSignature,
} from "@dop/providers";
import { type Context, Hono } from "hono";
import { z } from "zod";
import type { AppDeps, AppEnv } from "../context.ts";

const PolarEvent = z.object({
  type: z.string(),
  data: z.record(z.string(), z.unknown()),
});

type Verified =
  | {
      ok: true;
      event: Omit<ProviderEventInput, "accountId" | "livemode" | "workspaceId">;
    }
  | { ok: false };

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

async function verifyPaddle(
  c: Context<AppEnv>,
  secret: string,
  body: string,
): Promise<Verified> {
  const header = c.req.header("paddle-signature");
  if (!header || !(await verifyPaddleSignature({ secret, header, body })))
    return { ok: false };
  // Checked against the envelope, stored exactly as received.
  const payload = parseJson(body);
  const parsed = PaddleEvent.safeParse(payload);
  if (!parsed.success) return { ok: false };
  const { event_id: eventId, event_type: type } = parsed.data;
  return {
    ok: true,
    event: { provider: "paddle", eventId, type, payload },
  };
}

async function verifyPolar(
  c: Context<AppEnv>,
  secret: string,
  body: string,
): Promise<Verified> {
  const headers = {
    id: c.req.header("webhook-id"),
    timestamp: c.req.header("webhook-timestamp"),
    signature: c.req.header("webhook-signature"),
  };
  if (!(await verifyPolarSignature({ secret, headers, body })))
    return { ok: false };
  const payload = parseJson(body);
  const parsed = PolarEvent.safeParse(payload);
  const eventId =
    parsed.success &&
    (polarEventId(parsed.data.type, parsed.data.data) ?? headers.id);
  if (!parsed.success || !eventId) return { ok: false };
  return {
    ok: true,
    event: { provider: "polar", eventId, type: parsed.data.type, payload },
  };
}

/**
 * Receives events from the Paddle and Polar accounts companies connected,
 * at the URL we registered for each workspace. As with Stripe's, the only
 * job is to never lose or double-count one: verify the signature with the
 * connection's own secret, store the raw event and queue its processing
 * in one transaction, and answer quickly. Events for a workspace that's no
 * longer connected are acknowledged and dropped: they'd credit nothing.
 */
export function providerWebhookRoutes({
  db,
  boss,
  cipher,
  logger,
  stripe,
}: AppDeps) {
  const receive = (provider: PaymentProvider) => async (c: Context<AppEnv>) => {
    const workspaceId = c.req.param("workspaceId") ?? "";
    const connection = await findProviderConnection(db, {
      workspaceId,
      provider,
      livemode: stripe.livemode,
    });
    const credentials = connection && connectionCredentials(cipher, connection);
    if (!connection || !credentials) return c.json({ received: false }, 200);
    // Verification needs the exact bytes that were signed.
    const body = await c.req.text();
    const verify = provider === "paddle" ? verifyPaddle : verifyPolar;
    const verified = await verify(c, credentials.webhookSecret, body);
    if (!verified.ok) {
      logger.warn(
        { requestId: c.get("requestId"), provider, workspaceId },
        "provider webhook signature rejected",
      );
      return c.json({ error: "invalid_signature" }, 400);
    }
    const event = {
      ...verified.event,
      accountId: connection.accountId,
      workspaceId: connection.workspaceId,
      livemode: connection.livemode,
    };
    const stored = await db.transaction((tx) =>
      recordProviderEvent(tx, { boss, event }),
    );
    logger.info(
      {
        requestId: c.get("requestId"),
        provider,
        workspaceId,
        type: event.type,
        duplicate: !stored,
      },
      "provider event received",
    );
    return c.json({ received: true }, 200);
  };
  return new Hono<AppEnv>()
    .post("/v1/webhooks/paddle/:workspaceId", receive("paddle"))
    .post("/v1/webhooks/polar/:workspaceId", receive("polar"));
}
