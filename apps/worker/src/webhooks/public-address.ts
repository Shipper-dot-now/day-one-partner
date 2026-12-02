/**
 * Whether an IP address is on the public internet, for sending webhooks
 * from a worker that may sit inside a private network (self-hosted on
 * Node). Refuses loopback, private, link-local, carrier-grade NAT,
 * multicast, reserved and documentation ranges, in IPv4 and IPv6, and
 * IPv6 forms that carry an IPv4 address (mapped, NAT64, 6to4) by the
 * address they carry.
 */

type Range = [base: bigint, bits: number];

const v4 = (text: string): bigint | null => {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    value = (value << 8n) | BigInt(part);
  }
  return value;
};

/** The 8 groups of an IPv6 address, with an IPv4 tail as 2 groups. */
function v6Groups(text: string): number[] | null {
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const groupsOf = (half: string | undefined): number[] | null => {
    if (!half) return [];
    const out: number[] = [];
    for (const group of half.split(":")) {
      if (group.includes(".")) {
        const tail = v4(group);
        if (tail === null) return null;
        out.push(Number(tail >> 16n), Number(tail & 0xffffn));
      } else if (/^[0-9a-f]{1,4}$/i.test(group)) {
        out.push(Number.parseInt(group, 16));
      } else return null;
    }
    return out;
  };
  const head = groupsOf(halves[0]);
  const tail = groupsOf(halves[1]);
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  return [...head, ...Array<number>(Math.max(missing, 0)).fill(0), ...tail];
}

const v6 = (text: string): bigint | null => {
  const groups = v6Groups(text.replace(/^\[|\]$/g, "").replace(/%.*$/, ""));
  if (!groups) return null;
  return groups.reduce((value, group) => (value << 16n) | BigInt(group), 0n);
};

const cidr4 = (base: string, bits: number): Range => [v4(base) ?? 0n, bits];
const cidr6 = (base: string, bits: number): Range => [v6(base) ?? 0n, bits];

const BLOCKED_V4: Range[] = [
  cidr4("0.0.0.0", 8), // "this network"
  cidr4("10.0.0.0", 8),
  cidr4("100.64.0.0", 10), // carrier-grade NAT
  cidr4("127.0.0.0", 8),
  cidr4("169.254.0.0", 16), // link-local, cloud metadata
  cidr4("172.16.0.0", 12),
  cidr4("192.0.0.0", 24),
  cidr4("192.0.2.0", 24),
  cidr4("192.88.99.0", 24),
  cidr4("192.168.0.0", 16),
  cidr4("198.18.0.0", 15),
  cidr4("198.51.100.0", 24),
  cidr4("203.0.113.0", 24),
  cidr4("224.0.0.0", 4), // multicast
  cidr4("240.0.0.0", 4), // reserved, broadcast
];

const BLOCKED_V6: Range[] = [
  cidr6("::", 96), // unspecified, loopback, IPv4-compatible
  cidr6("64:ff9b:1::", 48), // local NAT64
  cidr6("100::", 64), // discard
  cidr6("2001::", 23), // protocol assignments, Teredo
  cidr6("2001:db8::", 32), // documentation
  cidr6("3fff::", 20), // documentation
  cidr6("5f00::", 16), // segment routing
  cidr6("fc00::", 7), // unique local
  cidr6("fe80::", 10), // link-local
  cidr6("fec0::", 10), // site-local
  cidr6("ff00::", 8), // multicast
];

const inRange = (value: bigint, width: number, [base, bits]: Range) => {
  const shift = BigInt(width - bits);
  return value >> shift === base >> shift;
};

const publicV4 = (value: bigint) =>
  !BLOCKED_V4.some((range) => inRange(value, 32, range));

const NAT64_PREFIX = (v6("64:ff9b::") ?? 0n) >> 32n;

/** The IPv4 address an IPv6 one stands for, if it's of such a form. */
function carriedV4(value: bigint): bigint | null {
  const low32 = value & 0xffffffffn;
  if (value >> 32n === 0xffffn) return low32; // ::ffff:a.b.c.d
  if (value >> 32n === NAT64_PREFIX) return low32; // 64:ff9b::a.b.c.d
  if (value >> 112n === 0x2002n) return (value >> 80n) & 0xffffffffn; // 6to4
  return null;
}

/** 4 or 6 for an IP address written out, 0 for anything else. */
export function ipFamily(address: string): 0 | 4 | 6 {
  if (v4(address) !== null) return 4;
  return address.includes(":") && v6(address) !== null ? 6 : 0;
}

/** Whether `address` (IPv4 or IPv6) may be sent to. Anything unparsable isn't. */
export function isPublicAddress(address: string): boolean {
  const four = v4(address);
  if (four !== null) return publicV4(four);
  const six = address.includes(":") ? v6(address) : null;
  if (six === null) return false;
  const carried = carriedV4(six);
  if (carried !== null) return publicV4(carried);
  return !BLOCKED_V6.some((range) => inRange(six, 128, range));
}
