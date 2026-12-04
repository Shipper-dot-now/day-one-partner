import { describe, expect, it } from "vitest";
import { trustedProxyHops, visitorIp } from "./client-ip.ts";

describe("trustedProxyHops", () => {
  it.each([
    [undefined, 0],
    ["", 0],
    ["0", 0],
    ["1", 1],
    [" 2 ", 2],
    ["-1", 0],
    ["1.5", 0],
    ["yes", 0],
  ])("reads %j as %i", (value, hops) => {
    expect(trustedProxyHops(value)).toBe(hops);
  });
});

describe("visitorIp", () => {
  it("believes nothing without a proxy of our own", () => {
    expect(visitorIp("203.0.113.7", 0)).toBeNull();
    expect(visitorIp("203.0.113.7, 198.51.100.1", 0)).toBeNull();
  });

  it("takes the address the outermost proxy saw, never a caller's own", () => {
    // One proxy: whatever the caller sent comes first, the proxy adds the
    // real address at the end.
    expect(visitorIp("203.0.113.7", 1)).toBe("203.0.113.7");
    expect(visitorIp("6.6.6.6, 203.0.113.7", 1)).toBe("203.0.113.7");
    expect(visitorIp("6.6.6.6,203.0.113.7 ", 1)).toBe("203.0.113.7");
    // Two proxies: the second adds the first one's address.
    expect(visitorIp("6.6.6.6, 203.0.113.7, 10.0.0.2", 2)).toBe("203.0.113.7");
  });

  it("gives no address when there are fewer entries than proxies", () => {
    expect(visitorIp("203.0.113.7", 2)).toBeNull();
    expect(visitorIp(null, 1)).toBeNull();
    expect(visitorIp("", 1)).toBeNull();
    expect(visitorIp(" , ", 1)).toBeNull();
  });
});
