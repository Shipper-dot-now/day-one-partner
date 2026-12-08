/**
 * "Check my setup": turns what we know about a workspace's integration into
 * a short list of passed, worrying or failed checks, each with what to do
 * next. Pure, so the API gathers the facts and the rules stay testable.
 */

import { type HandoffFacts, handoffCheck } from "./setup-check-handoff.ts";
import {
  type ProviderFacts,
  paysElsewhere,
  providerChecks,
} from "./setup-check-providers.ts";

export const CHECK_STATUSES = ["pass", "warn", "fail"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export const SETUP_CHECK_IDS = [
  "program",
  "tracking_script",
  "stripe_connection",
  "stripe_events",
  "paddle_connection",
  "polar_connection",
  "provider_events",
  "referral_clicks",
  "referral_handoff",
] as const;
export type SetupCheckId = (typeof SETUP_CHECK_IDS)[number];

/** What the company should do next; the dashboard turns it into a link. */
export const SETUP_FIXES = [
  "create_program",
  "add_script",
  "connect_stripe",
  "replace_key",
  "connect_payments",
  "replace_provider_key",
  "test_purchase",
  "test_link",
] as const;
export type SetupFix = (typeof SETUP_FIXES)[number];

export type SetupCheck = {
  id: SetupCheckId;
  status: CheckStatus;
  title: string;
  detail: string;
  fix: SetupFix | null;
};

export type SetupFacts = {
  now: Date;
  /** Each program's website, where referral links land. */
  websites: string[];
  /** Hosts the tracking script has reported loading on. */
  sightings: { host: string; lastSeenAt: Date }[];
  stripe: {
    status: "active" | "revoked";
    method: "app" | "restricted_key";
    revocationReason:
      | "disconnected"
      | "uninstalled"
      | "key_rejected"
      | "token_rejected"
      | null;
    connectedAt: Date;
    eventsSyncedAt: Date | null;
  } | null;
  /** Paddle and Polar connections, active or ended. */
  providers: ProviderFacts[];
  events: { received: number; failed: number; lastReceivedAt: Date | null };
  clicks: { total: number; lastAt: Date | null };
  /** Whether referred visitors become credited customers. */
  handoff: HandoffFacts;
};

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** A script unseen for this long may have been removed from the site. */
const STALE_SCRIPT_MS = 7 * DAY_MS;
/** The worker fetches restricted-key events every minute. */
const STALE_SYNC_MS = 15 * MINUTE_MS;

/** "example.com" for "https://www.example.com/pricing"; null if unparseable. */
export function siteHost(url: string): string | null {
  try {
    return normalizeHost(new URL(url).hostname);
  } catch {
    return null;
  }
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

/** Anyone can report a sighting, so never echo an unbounded host list. */
const MAX_LISTED_HOSTS = 3;

function hostList(hosts: string[]): string {
  const shown = hosts.slice(0, MAX_LISTED_HOSTS).join(", ");
  const more = hosts.length - MAX_LISTED_HOSTS;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
export function timeAgo(now: Date, then: Date): string {
  const ms = Math.max(0, now.getTime() - then.getTime());
  const plural = (n: number, unit: string) =>
    `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (ms < MINUTE_MS) return "just now";
  if (ms < 60 * MINUTE_MS) return plural(Math.floor(ms / MINUTE_MS), "minute");
  if (ms < DAY_MS) return plural(Math.floor(ms / (60 * MINUTE_MS)), "hour");
  return plural(Math.floor(ms / DAY_MS), "day");
}

function check(
  id: SetupCheckId,
  status: CheckStatus,
  text: { title: string; detail: string; fix?: SetupFix },
): SetupCheck {
  return { id, status, ...text, fix: text.fix ?? null };
}

function programCheck({ websites }: SetupFacts): SetupCheck {
  if (websites.length === 0) {
    return check("program", "fail", {
      title: "No affiliate program yet",
      detail: "Create a program so affiliates can sign up and get links.",
      fix: "create_program",
    });
  }
  return check("program", "pass", {
    title: "Affiliate program is set up",
    detail: `Referral links point to ${websites.join(", ")}.`,
  });
}

function trackingCheck(facts: SetupFacts): SetupCheck {
  const { now, sightings } = facts;
  if (sightings.length === 0) {
    return check("tracking_script", "fail", {
      title: "Tracking script not found",
      detail:
        "We haven't seen the script on any site yet. Add it to every page, open your site once, then check again.",
      fix: "add_script",
    });
  }
  const expected = facts.websites
    .map(siteHost)
    .filter((host): host is string => host !== null);
  const seen = new Map(
    sightings.map((s) => [normalizeHost(s.host), s.lastSeenAt]),
  );
  const missing = expected.filter((host) => !seen.has(host));
  if (missing.length > 0) {
    return check("tracking_script", "fail", {
      title: "Tracking script missing from your website",
      detail: `It's running on ${hostList([...seen.keys()])}, but not on ${hostList(missing)}, where referral links land.`,
      fix: "add_script",
    });
  }
  const hosts = expected.length > 0 ? expected : [...seen.keys()];
  const lastSeen = Math.max(...hosts.map((h) => seen.get(h)?.getTime() ?? 0));
  if (now.getTime() - lastSeen > STALE_SCRIPT_MS) {
    return check("tracking_script", "warn", {
      title: "Tracking script not seen recently",
      detail: `Last seen ${timeAgo(now, new Date(lastSeen))}. If you redesigned your site, make sure the script is still there.`,
      fix: "add_script",
    });
  }
  return check("tracking_script", "pass", {
    title: "Tracking script is running",
    detail: `Seen on ${hostList(hosts)} ${timeAgo(now, new Date(lastSeen))}.`,
  });
}

const REVOKED: Record<
  NonNullable<NonNullable<SetupFacts["stripe"]>["revocationReason"]>,
  { detail: string; fix: SetupFix }
> = {
  disconnected: {
    detail: "Stripe was disconnected, so new sales aren't being tracked.",
    fix: "connect_stripe",
  },
  uninstalled: {
    detail:
      "The Day One Partner app was uninstalled from Stripe, so new sales aren't being tracked.",
    fix: "connect_stripe",
  },
  key_rejected: {
    detail:
      "Stripe stopped accepting your restricted key (it may have been rolled or deleted).",
    fix: "replace_key",
  },
  token_rejected: {
    detail:
      "Stripe stopped accepting the Day One Partner app's access, so new sales aren't being tracked.",
    fix: "connect_stripe",
  },
};

function stripeConnectionCheck(facts: SetupFacts): SetupCheck | null {
  const { stripe } = facts;
  // Selling through Paddle or Polar instead is fine, including after
  // disconnecting Stripe on purpose.
  if (
    paysElsewhere(facts) &&
    (!stripe ||
      (stripe.status === "revoked" &&
        stripe.revocationReason === "disconnected"))
  )
    return null;
  if (!stripe) {
    return check("stripe_connection", "fail", {
      title: "No payments connected",
      detail:
        "Connect Stripe, Paddle or Polar so sales and refunds are credited to affiliates.",
      fix: "connect_stripe",
    });
  }
  if (stripe.status === "revoked") {
    const revoked = REVOKED[stripe.revocationReason ?? "disconnected"];
    return check("stripe_connection", "fail", {
      title: "Stripe connection stopped",
      ...revoked,
    });
  }
  return check("stripe_connection", "pass", {
    title: "Stripe is connected",
    detail:
      stripe.method === "app"
        ? "Connected through the Stripe App."
        : "Connected with a restricted key.",
  });
}

function stripeEventsCheck(facts: SetupFacts): SetupCheck | null {
  const { now, stripe, events } = facts;
  if (stripe?.status !== "active") return null;
  // Until the first fetch, give the worker time from the moment of connecting.
  const syncedAt = (stripe.eventsSyncedAt ?? stripe.connectedAt).getTime();
  if (
    stripe.method === "restricted_key" &&
    now.getTime() - syncedAt > STALE_SYNC_MS
  ) {
    return check("stripe_events", "warn", {
      title: "Stripe events are delayed",
      detail:
        "We haven't fetched new events from Stripe recently. We retry automatically; contact us if this lasts.",
    });
  }
  if (events.failed > 0) {
    return check("stripe_events", "warn", {
      title: "Some Stripe events couldn't be processed",
      detail: `${events.failed} event${events.failed === 1 ? "" : "s"} failed. We retry automatically; contact us if this lasts.`,
    });
  }
  if (!events.lastReceivedAt) {
    return check("stripe_events", "warn", {
      title: "No Stripe events yet",
      detail:
        "Make a test purchase to confirm sales reach us. Events appear here within a minute.",
      fix: "test_purchase",
    });
  }
  return check("stripe_events", "pass", {
    title: "Stripe events are arriving",
    detail: `Last event received ${timeAgo(now, events.lastReceivedAt)}.`,
  });
}

function clicksCheck({ now, clicks }: SetupFacts): SetupCheck {
  if (!clicks.lastAt) {
    return check("referral_clicks", "warn", {
      title: "No referral clicks yet",
      detail:
        "Open an affiliate's link (your site with ?via=their-code) to confirm clicks are recorded.",
      fix: "test_link",
    });
  }
  return check("referral_clicks", "pass", {
    title: "Referral clicks are recorded",
    detail: `${clicks.total} click${clicks.total === 1 ? "" : "s"} so far, the last ${timeAgo(now, clicks.lastAt)}.`,
  });
}

/** Every check, in the order a company would fix them. */
export function runSetupChecks(facts: SetupFacts): SetupCheck[] {
  return [
    programCheck(facts),
    trackingCheck(facts),
    stripeConnectionCheck(facts),
    stripeEventsCheck(facts),
    ...providerChecks(facts),
    clicksCheck(facts),
    handoffCheck(facts),
  ].filter((result): result is SetupCheck => result !== null);
}
