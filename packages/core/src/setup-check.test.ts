import { describe, expect, it } from "vitest";
import {
  runSetupChecks,
  type SetupFacts,
  siteHost,
  timeAgo,
} from "./setup-check.ts";

const NOW = new Date("2026-10-19T12:00:00Z");
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000);

/** A workspace where everything works. */
function healthy(overrides: Partial<SetupFacts> = {}): SetupFacts {
  return {
    now: NOW,
    websites: ["https://www.acme.example/"],
    sightings: [{ host: "acme.example", lastSeenAt: minutesAgo(5) }],
    stripe: {
      status: "active",
      method: "app",
      revocationReason: null,
      connectedAt: minutesAgo(60 * 24),
      eventsSyncedAt: null,
    },
    providers: [],
    events: { received: 3, failed: 0, lastReceivedAt: minutesAgo(10) },
    clicks: { total: 2, lastAt: minutesAgo(30) },
    handoff: {
      clicks: 25,
      credited: 2,
      lastCreditedAt: minutesAgo(60 * 24),
      oldPlatformKeys: [],
    },
    ...overrides,
  };
}

/** A Paddle or Polar connection, working unless overridden. */
function provider(
  overrides: Partial<SetupFacts["providers"][number]> = {},
): SetupFacts["providers"][number] {
  return {
    provider: "paddle",
    accountName: "Acme Ltd",
    status: "active",
    revocationReason: null,
    connectedAt: minutesAgo(60 * 24),
    syncedAt: minutesAgo(20),
    ...overrides,
  };
}

const result = (facts: SetupFacts, id: string) =>
  runSetupChecks(facts).find((c) => c.id === id);

describe("runSetupChecks", () => {
  it("passes everything for a working setup", () => {
    expect(runSetupChecks(healthy()).map((c) => [c.id, c.status])).toEqual([
      ["program", "pass"],
      ["tracking_script", "pass"],
      ["stripe_connection", "pass"],
      ["stripe_events", "pass"],
      ["referral_clicks", "pass"],
      ["referral_handoff", "pass"],
    ]);
  });

  it("asks for a program first", () => {
    expect(result(healthy({ websites: [] }), "program")).toMatchObject({
      status: "fail",
      fix: "create_program",
    });
  });

  describe("tracking script", () => {
    it("fails when the script was never seen", () => {
      expect(
        result(healthy({ sightings: [] }), "tracking_script"),
      ).toMatchObject({ status: "fail", fix: "add_script" });
    });

    it("fails when it runs elsewhere but not where links land", () => {
      const check = result(
        healthy({
          sightings: [{ host: "app.acme.example", lastSeenAt: minutesAgo(1) }],
        }),
        "tracking_script",
      );
      expect(check?.status).toBe("fail");
      expect(check?.detail).toContain("not on acme.example");
    });

    it("lists at most three hosts", () => {
      const sightings = ["a", "b", "c", "d", "e"].map((name) => ({
        host: `${name}.example`,
        lastSeenAt: minutesAgo(1),
      }));
      expect(
        result(healthy({ sightings }), "tracking_script")?.detail,
      ).toContain("a.example, b.example, c.example and 2 more");
    });

    it("treats www and the bare domain as the same site", () => {
      const facts = healthy({
        websites: ["https://acme.example"],
        sightings: [{ host: "www.acme.example", lastSeenAt: minutesAgo(1) }],
      });
      expect(result(facts, "tracking_script")?.status).toBe("pass");
    });

    it("warns when the script hasn't been seen for over a week", () => {
      const facts = healthy({
        sightings: [{ host: "acme.example", lastSeenAt: minutesAgo(8 * 1440) }],
      });
      expect(result(facts, "tracking_script")).toMatchObject({
        status: "warn",
        detail: expect.stringContaining("8 days ago"),
      });
    });
  });

  describe("Stripe", () => {
    it("fails without a connection and skips the events check", () => {
      const checks = runSetupChecks(healthy({ stripe: null }));
      expect(checks.find((c) => c.id === "stripe_connection")).toMatchObject({
        status: "fail",
        fix: "connect_stripe",
      });
      expect(checks.some((c) => c.id === "stripe_events")).toBe(false);
    });

    it("explains a rejected key", () => {
      const facts = healthy({
        stripe: {
          status: "revoked",
          method: "restricted_key",
          revocationReason: "key_rejected",
          connectedAt: minutesAgo(60),
          eventsSyncedAt: null,
        },
      });
      expect(result(facts, "stripe_connection")).toMatchObject({
        status: "fail",
        fix: "replace_key",
      });
    });

    it("warns when no event has arrived yet", () => {
      const facts = healthy({
        events: { received: 0, failed: 0, lastReceivedAt: null },
      });
      expect(result(facts, "stripe_events")).toMatchObject({
        status: "warn",
        fix: "test_purchase",
      });
    });

    it("warns about failed events", () => {
      const facts = healthy({
        events: { received: 4, failed: 2, lastReceivedAt: minutesAgo(1) },
      });
      expect(result(facts, "stripe_events")?.detail).toContain("2 events");
    });

    it("warns when a restricted key's event sync has stalled", () => {
      const facts = healthy({
        stripe: {
          status: "active",
          method: "restricted_key",
          revocationReason: null,
          connectedAt: minutesAgo(60),
          eventsSyncedAt: minutesAgo(30),
        },
      });
      expect(result(facts, "stripe_events")?.title).toBe(
        "Stripe events are delayed",
      );
    });

    it("gives a just-connected key time for its first sync", () => {
      const facts = healthy({
        stripe: {
          status: "active",
          method: "restricted_key",
          revocationReason: null,
          connectedAt: minutesAgo(1),
          eventsSyncedAt: null,
        },
      });
      expect(result(facts, "stripe_events")?.status).toBe("pass");
    });
  });

  it("warns until the first referral click", () => {
    const facts = healthy({ clicks: { total: 0, lastAt: null } });
    expect(result(facts, "referral_clicks")).toMatchObject({
      status: "warn",
      fix: "test_link",
    });
  });
});

describe("siteHost", () => {
  it("keeps the host without www", () => {
    expect(siteHost("https://www.Acme.example/pricing")).toBe("acme.example");
    expect(siteHost("not a url")).toBeNull();
  });
});

describe("timeAgo", () => {
  it.each([
    [0.5, "just now"],
    [1, "1 minute ago"],
    [90, "1 hour ago"],
    [3 * 1440, "3 days ago"],
  ])("%d minutes → %s", (minutes, expected) => {
    expect(timeAgo(NOW, minutesAgo(minutes))).toBe(expected);
  });

  describe("Paddle and Polar", () => {
    it("doesn't ask for Stripe when payments go through Paddle", () => {
      const facts = healthy({ stripe: null, providers: [provider()] });
      expect(runSetupChecks(facts).map((c) => [c.id, c.status])).toEqual([
        ["program", "pass"],
        ["tracking_script", "pass"],
        ["paddle_connection", "pass"],
        ["provider_events", "pass"],
        ["referral_clicks", "pass"],
        ["referral_handoff", "pass"],
      ]);
      expect(result(facts, "paddle_connection")?.detail).toBe(
        "Connected to Acme Ltd.",
      );
    });

    it("says when Polar stopped accepting the key", () => {
      const facts = healthy({
        stripe: null,
        providers: [
          provider({
            provider: "polar",
            status: "revoked",
            revocationReason: "key_rejected",
          }),
        ],
      });
      expect(result(facts, "polar_connection")).toMatchObject({
        status: "fail",
        fix: "replace_provider_key",
      });
      expect(result(facts, "stripe_connection")).toMatchObject({
        status: "fail",
      });
    });

    it("warns when catch-up hasn't run for hours", () => {
      const facts = healthy({
        stripe: null,
        providers: [provider({ syncedAt: minutesAgo(60 * 5) })],
      });
      expect(result(facts, "provider_events")).toMatchObject({
        status: "warn",
        title: "Paddle checks are delayed",
      });
    });

    it("stays quiet about a Stripe account disconnected after moving to Polar", () => {
      const facts = healthy({
        stripe: {
          status: "revoked",
          method: "app",
          revocationReason: "disconnected",
          connectedAt: minutesAgo(60 * 48),
          eventsSyncedAt: null,
        },
        providers: [provider({ provider: "polar" })],
      });
      expect(result(facts, "stripe_connection")).toBeUndefined();
      expect(result(facts, "polar_connection")?.status).toBe("pass");
    });
  });
});
