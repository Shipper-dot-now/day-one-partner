/**
 * "Check my setup" for Paddle and Polar: whether each is connected and
 * whether their payments reach us. Kept apart from setup-check.ts, which
 * runs these alongside its own.
 */

export type ProviderFacts = {
  provider: "paddle" | "polar";
  accountName: string | null;
  status: "active" | "revoked";
  revocationReason: "disconnected" | "key_rejected" | null;
  connectedAt: Date;
  /** When missed events were last checked for; null before the first. */
  syncedAt: Date | null;
};

type Facts = {
  now: Date;
  stripe: { status: "active" | "revoked" } | null;
  providers: ProviderFacts[];
  events: { failed: number; lastReceivedAt: Date | null };
};

type ProviderCheck = {
  id: "paddle_connection" | "polar_connection" | "provider_events";
  status: "pass" | "warn" | "fail";
  title: string;
  detail: string;
  fix: "connect_payments" | "replace_provider_key" | "test_purchase" | null;
};

const HOUR_MS = 60 * 60 * 1000;
/** Catch-up runs hourly; a few missed runs mean something's wrong. */
const STALE_SYNC_MS = 3 * HOUR_MS;

const NAMES = { paddle: "Paddle", polar: "Polar" } as const;

/** Whether the workspace takes payments through Paddle or Polar now. */
export function paysElsewhere(facts: Pick<Facts, "providers">): boolean {
  return facts.providers.some((p) => p.status === "active");
}

function connectionCheck(
  facts: Facts,
  connection: ProviderFacts,
): ProviderCheck | null {
  const name = NAMES[connection.provider];
  const id = `${connection.provider}_connection` as const;
  if (connection.status === "active")
    return {
      id,
      status: "pass",
      title: `${name} is connected`,
      detail: connection.accountName
        ? `Connected to ${connection.accountName}.`
        : "Connected with an API key.",
      fix: null,
    };
  if (connection.revocationReason === "key_rejected")
    return {
      id,
      status: "fail",
      title: `${name} connection stopped`,
      detail: `${name} stopped accepting your API key (it may have expired or been revoked), so new sales aren't being tracked.`,
      fix: "replace_provider_key",
    };
  // Disconnected on purpose: only worth saying if nothing else is.
  if (facts.stripe?.status === "active" || paysElsewhere(facts)) return null;
  return {
    id,
    status: "fail",
    title: `${name} was disconnected`,
    detail: "New sales aren't being tracked. Connect a payment provider again.",
    fix: "connect_payments",
  };
}

/** Whether Paddle's or Polar's payments are reaching us. */
function eventsCheck(facts: Facts): ProviderCheck | null {
  const active = facts.providers.filter((p) => p.status === "active");
  if (!active.length || facts.stripe?.status === "active") return null;
  const stale = active.find(
    (p) =>
      facts.now.getTime() - (p.syncedAt ?? p.connectedAt).getTime() >
      STALE_SYNC_MS,
  );
  const id = "provider_events";
  if (stale)
    return {
      id,
      status: "warn",
      title: `${NAMES[stale.provider]} checks are delayed`,
      detail:
        "We haven't checked for missed payments recently. We retry automatically; contact us if this lasts.",
      fix: null,
    };
  if (facts.events.failed > 0)
    return {
      id,
      status: "warn",
      title: "Some payments couldn't be processed",
      detail: `${facts.events.failed} event${facts.events.failed === 1 ? "" : "s"} failed. We retry automatically; contact us if this lasts.`,
      fix: null,
    };
  if (!facts.events.lastReceivedAt)
    return {
      id,
      status: "warn",
      title: "No payments yet",
      detail:
        "Make a test purchase to confirm sales reach us. They appear here within a minute.",
      fix: "test_purchase",
    };
  return {
    id,
    status: "pass",
    title: "Payments are arriving",
    detail: "Sales reach us as they happen.",
    fix: null,
  };
}

/** Each provider's connection, then whether its payments arrive. */
export function providerChecks(facts: Facts): ProviderCheck[] {
  return [
    ...facts.providers.map((connection) => connectionCheck(facts, connection)),
    eventsCheck(facts),
  ].filter((result) => result !== null);
}
