const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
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

/** `ts=…;h1=…;h1=…` into its timestamp and signatures. */
function parseHeader(header: string) {
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(";")) {
    const [key, value] = part.split("=", 2).map((text) => text.trim());
    if (key === "ts" && value && /^\d+$/.test(value)) timestamp = Number(value);
    if (key === "h1" && value) signatures.push(value.toLowerCase());
  }
  return { timestamp, signatures };
}

/**
 * Whether a Paddle webhook is genuine: the `Paddle-Signature` header holds
 * `ts` (unix seconds) and one or more `h1` signatures, each the hex
 * HMAC-SHA256 of `{ts}:{raw body}` keyed with the destination's secret.
 * Several `h1` values appear while Paddle rotates a secret; any may match.
 * Web Crypto only, so it runs the same on Node and Workers.
 */
export async function verifyPaddleSignature(input: {
  secret: string;
  header: string;
  body: string;
  now?: Date;
  toleranceSeconds?: number;
}): Promise<boolean> {
  const { timestamp, signatures } = parseHeader(input.header);
  if (timestamp === null || !signatures.length) return false;
  const now = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(now - timestamp) > (input.toleranceSeconds ?? 300)) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(input.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expected = hex(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(`${timestamp}:${input.body}`),
    ),
  );
  return signatures.some((signature) => sameText(signature, expected));
}
