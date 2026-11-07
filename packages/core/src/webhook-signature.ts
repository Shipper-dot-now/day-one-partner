/**
 * Signing outgoing webhooks the Standard Webhooks way
 * (https://www.standardwebhooks.com): the `webhook-signature` header is
 * `v1,` and the base64 HMAC-SHA256 of `{id}.{timestamp}.{body}`, keyed with
 * the base64 part of the endpoint's `whsec_` secret. Web Crypto only, so
 * it runs the same on Node, Workers and in browsers.
 */

const SECRET_PREFIX = "whsec_";
const SECRET_BYTES = 32;
const encoder = new TextEncoder();

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A new endpoint secret: `whsec_` and 32 random bytes in base64. */
export function newWebhookSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
  return `${SECRET_PREFIX}${toBase64(bytes)}`;
}

function secretKey(secret: string) {
  const encoded = secret.startsWith(SECRET_PREFIX)
    ? secret.slice(SECRET_PREFIX.length)
    : secret;
  return crypto.subtle.importKey(
    "raw",
    fromBase64(encoded),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

export type WebhookMessage = {
  /** The `webhook-id` header: the same on every retry of one delivery. */
  id: string;
  /** The `webhook-timestamp` header, in unix seconds. */
  timestamp: number;
  /** The exact body sent. */
  body: string;
};

/** The `webhook-signature` header for a message: `v1,<base64>`. */
export async function signWebhook(
  secret: string,
  message: WebhookMessage,
): Promise<string> {
  const mac = await crypto.subtle.sign(
    "HMAC",
    await secretKey(secret),
    encoder.encode(`${message.id}.${message.timestamp}.${message.body}`),
  );
  return `v1,${toBase64(new Uint8Array(mac))}`;
}

/** Compares without stopping at the first difference. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) {
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return difference === 0;
}

/**
 * Whether a received message carries a valid signature for `secret`, made
 * within `toleranceSeconds` of `now` (five minutes by default). The header
 * may hold several space-separated signatures, as during a secret roll.
 */
export async function verifyWebhook(
  secret: string,
  input: WebhookMessage & {
    signature: string;
    now?: Date;
    toleranceSeconds?: number;
  },
): Promise<boolean> {
  const now = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(now - input.timestamp) > (input.toleranceSeconds ?? 300))
    return false;
  const expected = await signWebhook(secret, input);
  return input.signature
    .split(" ")
    .some((candidate) => sameText(candidate, expected));
}
