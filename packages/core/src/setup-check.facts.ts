import { runSetupChecks, type SetupFacts } from "./setup-check.ts";

export const NOW = new Date("2026-10-19T12:00:00Z");
export const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000);

/** A workspace where everything works. */
export function healthy(overrides: Partial<SetupFacts> = {}): SetupFacts {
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

export const result = (facts: SetupFacts, id: string) =>
  runSetupChecks(facts).find((c) => c.id === id);
