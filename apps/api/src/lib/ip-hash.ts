import { createHmac } from "node:crypto";

/**
 * Hashes IPs with a server secret, so stored clicks can be compared (repeat
 * visits, self-referrals) without keeping anyone's address or letting the
 * hashes be reversed by trying every IP.
 */
export function createIpHasher(secret: string): (ip: string) => string {
  return (ip) =>
    createHmac("sha256", secret).update(`ip:${ip}`).digest("base64url");
}
