import { describe, expect, it } from "vitest";
import { ipFamily, isPublicAddress } from "./public-address.ts";

describe("isPublicAddress", () => {
  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "93.184.215.14",
    "2606:4700:4700::1111",
    "2a00:1450:4001:82a::200e",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
    "2002:808:808::1",
  ])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    // IPv4: loopback, private, link-local (cloud metadata), CGNAT,
    // multicast, reserved, "this network".
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "100.127.255.255",
    "224.0.0.1",
    "239.255.255.250",
    "240.0.0.1",
    "255.255.255.255",
    "0.0.0.0",
    "198.18.0.1",
    // IPv6 equivalents.
    "::",
    "::1",
    "[::1]",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fe80::1%en0",
    "fec0::1",
    "ff02::1",
    "2001:db8::1",
    // IPv6 forms carrying a private IPv4 address.
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "::ffff:10.0.0.1",
    "::127.0.0.1",
    "64:ff9b::a00:1",
    "64:ff9b::127.0.0.1",
    "2002:a00:1::1",
    "2002:7f00:1::",
    // Not an address at all.
    "localhost",
    "",
    "1.2.3",
    "1.2.3.256",
    "1:2:3:4:5:6:7:8:9",
    "1::2::3",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe("ipFamily", () => {
  it("tells addresses from names", () => {
    expect(ipFamily("8.8.8.8")).toBe(4);
    expect(ipFamily("::1")).toBe(6);
    expect(ipFamily("hooks.example.com")).toBe(0);
  });
});
