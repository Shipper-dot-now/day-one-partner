import { createHmac, hkdfSync } from "node:crypto";

/**
 * Hashes visitors' IPs with a key derived from a server secret, so stored
 * clicks can be compared (repeat visits, self-referrals) without keeping
 * anyone's address, and the hashes can't be reversed by trying every IP.
 * The API and worker derive the same key from the same secret.
 */
export function createIpHasher(secret: string): (ip: string) => string {
  const key = Buffer.from(
    hkdfSync("sha256", secret, "", "day-one-partner/ip-hash", 32),
  );
  return (ip) => createHmac("sha256", key).update(ip).digest("base64url");
}
