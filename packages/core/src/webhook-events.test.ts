import { describe, expect, it } from "vitest";
import { webhookUrlProblems, webhookWants } from "./webhook-events.ts";

describe("webhook endpoint addresses", () => {
  it("accepts public https addresses", () => {
    for (const url of [
      "https://hooks.example.com/dop",
      "https://example.com:8443/in?source=dop",
      "https://api.zapier.com/hooks/catch/1/abc/",
    ]) {
      expect(webhookUrlProblems(url)).toEqual([]);
    }
  });

  it("refuses plain http, private hosts and IP addresses", () => {
    for (const url of [
      "http://hooks.example.com",
      "https://localhost/hook",
      "https://localhost./hook",
      "https://app.localhost/hook",
      "https://printer.local/hook",
      "https://billing.internal/hook",
      "https://router.home.arpa/",
      "https://intranet/hook",
      "https://10.0.0.1/hook",
      "https://169.254.169.254/latest",
      "https://0x7f000001/",
      "https://[::1]/hook",
      "https://hooks.example.test/hook",
      "https://vault.corp/hook",
      "https://169.254.169.254.nip.io/latest",
      "https://127.0.0.1.sslip.io/",
      "https://app.localtest.me:6379/",
      "https://user:pass@example.com/hook",
      "https://example.com/hook#part",
      "not a url",
      "ftp://example.com",
      `https://example.com/${"a".repeat(2100)}`,
    ]) {
      expect(webhookUrlProblems(url), url).not.toEqual([]);
    }
  });
});

describe("webhook subscriptions", () => {
  it("treats no event types as every type", () => {
    expect(webhookWants([], "payout.paid")).toBe(true);
    expect(webhookWants(["payout.paid"], "payout.paid")).toBe(true);
    expect(webhookWants(["payout.paid"], "commission.created")).toBe(false);
  });
});
