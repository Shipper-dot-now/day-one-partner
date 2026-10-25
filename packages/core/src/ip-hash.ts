import { createHmac, hkdfSync } from "node:crypto";

const OCTET = "(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IPV4 = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`);
const HEX_GROUP = /^[0-9a-f]{1,4}$/i;

function isIPv4(ip: string): boolean {
  return IPV4.test(ip);
}

/** Plain IPv6 (no zone, no embedded IPv4): hex groups, one "::" at most. */
function isIPv6(ip: string): boolean {
  const halves = ip.split("::");
  if (halves.length > 2) return false;
  const groups = halves.flatMap((half) => (half ? half.split(":") : []));
  if (!groups.every((group) => HEX_GROUP.test(group))) return false;
  return halves.length === 2 ? groups.length < 8 : groups.length === 8;
}

/** "2001:db8::1" → the eight groups, each four hex digits. */
function expandIPv6(ip: string): string[] {
  const [left = "", right] = ip.split("::");
  const head = left ? left.split(":") : [];
  const tail = right ? right.split(":") : [];
  const zeros =
    right === undefined ? [] : Array(8 - head.length - tail.length).fill("0");
  return [...head, ...zeros, ...tail].map((group) =>
    group.toLowerCase().padStart(4, "0"),
  );
}

/**
 * One form per visitor, the same one Better Auth stores on sessions: an
 * IPv4 address as is (including one wrapped in IPv6), an IPv6 address
 * expanded and cut to its /64 network, since one household or phone moves
 * around inside it. Null if it isn't an IP address.
 */
export function normalizeIp(ip: string): string | null {
  const value = ip.trim();
  if (isIPv4(value)) return value;
  const mapped = value.toLowerCase().match(/^::ffff:([\d.]+)$/);
  if (mapped?.[1]) return isIPv4(mapped[1]) ? mapped[1] : null;
  if (!isIPv6(value)) return null;
  const groups = expandIPv6(value);
  return [...groups.slice(0, 4), "0000", "0000", "0000", "0000"].join(":");
}

/**
 * Hashes visitors' IPs with a key derived from a server secret, so stored
 * clicks can be compared (repeat visits, self-referrals) without keeping
 * anyone's address, and the hashes can't be reversed by trying every IP.
 * The API and worker derive the same key from the same secret. Addresses
 * are normalized first, so a click and a session from the same visitor
 * hash the same however each was written.
 */
export function createIpHasher(secret: string): (ip: string) => string {
  const key = Buffer.from(
    hkdfSync("sha256", secret, "", "day-one-partner/ip-hash", 32),
  );
  return (ip) =>
    createHmac("sha256", key)
      .update(normalizeIp(ip) ?? ip.trim())
      .digest("base64url");
}
