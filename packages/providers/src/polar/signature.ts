import { verifyWebhook } from "@dop/core";

/**
 * Whether a Polar webhook is genuine. Polar signs the Standard Webhooks
 * way (`webhook-id`, `webhook-timestamp` and `webhook-signature` headers),
 * the same scheme we sign our own outgoing webhooks with.
 */
export function verifyPolarSignature(input: {
  secret: string;
  headers: {
    id: string | undefined;
    timestamp: string | undefined;
    signature: string | undefined;
  };
  body: string;
  now?: Date;
}): Promise<boolean> {
  const { id, timestamp, signature } = input.headers;
  if (!id || !timestamp || !signature || !/^\d+$/.test(timestamp))
    return Promise.resolve(false);
  return verifyWebhook(input.secret, {
    id,
    timestamp: Number(timestamp),
    body: input.body,
    signature,
    ...(input.now ? { now: input.now } : {}),
  });
}
