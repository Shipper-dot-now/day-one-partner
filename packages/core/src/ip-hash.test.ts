import { describe, expect, it } from "vitest";
import { createIpHasher, normalizeIp } from "./ip-hash.ts";

describe("normalizeIp", () => {
  it("keeps IPv4 and unwraps IPv4 written as IPv6", () => {
    expect(normalizeIp(" 203.0.113.7 ")).toBe("203.0.113.7");
    expect(normalizeIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeIp("::FFFF:203.0.113.7")).toBe("203.0.113.7");
  });

  it("writes IPv6 out in full and keeps only its /64 network, as Better Auth does", () => {
    expect(normalizeIp("2001:DB8::1")).toBe(
      "2001:0db8:0000:0000:0000:0000:0000:0000",
    );
    expect(normalizeIp("2001:db8:aa:bb:1:2:3:4")).toBe(
      "2001:0db8:00aa:00bb:0000:0000:0000:0000",
    );
    // Already normalized stays the same.
    expect(normalizeIp("2001:0db8:0000:0000:0000:0000:0000:0000")).toBe(
      "2001:0db8:0000:0000:0000:0000:0000:0000",
    );
  });

  it("refuses anything that isn't an address", () => {
    expect(normalizeIp("")).toBeNull();
    expect(normalizeIp("not-an-ip")).toBeNull();
    expect(normalizeIp("203.0.113.7, 10.0.0.1")).toBeNull();
  });
});

describe("createIpHasher", () => {
  const hash = createIpHasher("secret");

  it("hashes the same visitor the same however the address is written", () => {
    expect(hash("2001:db8::1")).toBe(
      hash("2001:0db8:0000:0000:0000:0000:0000:0000"),
    );
    expect(hash("2001:db8::1")).toBe(hash("2001:db8::ffff:2"));
    expect(hash("::ffff:203.0.113.7")).toBe(hash("203.0.113.7"));
  });

  it("tells different visitors apart", () => {
    expect(hash("203.0.113.7")).not.toBe(hash("203.0.113.8"));
    expect(hash("2001:db8:0:1::1")).not.toBe(hash("2001:db8:0:2::1"));
  });
});
