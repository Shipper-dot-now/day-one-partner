import { describe, expect, it } from "vitest";
import {
  CLIENT_IP_HEADER,
  CLOUDFLARE_IP_HEADER,
  cloudflareClientIp,
  PROXY_SECRET_HEADER,
  trustedClientIp,
  withTrustedIp,
} from "./client-ip.ts";

const SECRET = "proxy-secret-for-tests";
const headers = (values: Record<string, string>) => new Headers(values);

describe("trustedClientIp", () => {
  it("trusts the IP only with the dashboard proxy's secret", () => {
    expect(
      trustedClientIp(
        headers({
          [CLIENT_IP_HEADER]: "203.0.113.7",
          [PROXY_SECRET_HEADER]: SECRET,
        }),
        SECRET,
      ),
    ).toBe("203.0.113.7");
    expect(
      trustedClientIp(
        headers({
          [CLIENT_IP_HEADER]: "203.0.113.7",
          [PROXY_SECRET_HEADER]: "guessed",
        }),
        SECRET,
      ),
    ).toBeNull();
    expect(
      trustedClientIp(headers({ [CLIENT_IP_HEADER]: "203.0.113.7" }), SECRET),
    ).toBeNull();
  });

  it("ignores forwarded headers anyone can write", () => {
    expect(
      trustedClientIp(headers({ "x-forwarded-for": "203.0.113.7" }), SECRET),
    ).toBeNull();
  });

  it("trusts nothing where there's no proxy", () => {
    expect(
      trustedClientIp(
        headers({
          [CLIENT_IP_HEADER]: "203.0.113.7",
          [PROXY_SECRET_HEADER]: "",
        }),
        null,
      ),
    ).toBeNull();
  });

  it("normalizes the address, and drops one that isn't an IP", () => {
    const vouched = (ip: string) =>
      trustedClientIp(
        headers({ [CLIENT_IP_HEADER]: ip, [PROXY_SECRET_HEADER]: SECRET }),
        SECRET,
      );
    expect(vouched("2001:db8::1")).toBe(
      "2001:0db8:0000:0000:0000:0000:0000:0000",
    );
    expect(vouched("203.0.113.7, 10.0.0.1")).toBeNull();
  });
});

describe("cloudflareClientIp", () => {
  it("reads the IP Cloudflare wrote, and ignores the dashboard's headers", () => {
    expect(
      cloudflareClientIp(
        headers({
          [CLOUDFLARE_IP_HEADER]: "203.0.113.9",
          [CLIENT_IP_HEADER]: "198.51.100.1",
          [PROXY_SECRET_HEADER]: SECRET,
        }),
      ),
    ).toBe("203.0.113.9");
    expect(
      cloudflareClientIp(headers({ [CLIENT_IP_HEADER]: "198.51.100.1" })),
    ).toBeNull();
  });
});

describe("withTrustedIp", () => {
  it("passes on only the trusted IP, never the secret or a caller's own", () => {
    const original = () =>
      new Request("https://api.test/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          [CLIENT_IP_HEADER]: "198.51.100.1",
          [PROXY_SECRET_HEADER]: SECRET,
          "Content-Type": "application/json",
        },
        body: "{}",
      });
    const passed = withTrustedIp(original(), "203.0.113.7");
    expect(passed.headers.get(CLIENT_IP_HEADER)).toBe("203.0.113.7");
    expect(passed.headers.get(PROXY_SECRET_HEADER)).toBeNull();
    expect(passed.headers.get("Content-Type")).toBe("application/json");

    const untrusted = withTrustedIp(original(), null);
    expect(untrusted.headers.get(CLIENT_IP_HEADER)).toBeNull();
  });
});
