/** The events a webhook endpoint can subscribe to (see docs/webhooks.md). */
export const WEBHOOK_EVENT_TYPES = [
  "affiliate.created",
  "affiliate.updated",
  "commission.created",
  "commission.updated",
  "payout.paid",
  "payout.returned",
  "payout.cancelled",
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

/**
 * Why a `commission.updated` event was sent, as its `data.change`: the
 * company reviewed or adjusted it, Stripe refunded or disputed the payment
 * (or undid that), an earlier payment by the customer turned out to be the
 * one that earns, or an imported customer's catch-up finished.
 */
export const COMMISSION_CHANGES = [
  "reviewed_approved",
  "reviewed_rejected",
  "adjusted",
  "refunded",
  "disputed",
  "refund_reversed",
  "dispute_reinstated",
  "superseded",
  "catchup_cleared",
] as const;

export type CommissionChange = (typeof COMMISSION_CHANGES)[number];

/** Sent only on request, to the one endpoint being tried out. */
export const WEBHOOK_TEST_EVENT = "webhook.test";

/** Whether an endpoint subscribed to `type`: an empty list means all. */
export function webhookWants(eventTypes: readonly string[], type: string) {
  return eventTypes.length === 0 || eventTypes.includes(type);
}

export const WEBHOOK_URL_MAX = 2048;

const PRIVATE_SUFFIXES = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".intranet",
  ".corp",
  ".private",
  ".home.arpa",
  ".lan",
  ".onion",
  // Reserved names that never resolve publicly.
  ".test",
  ".example",
  ".invalid",
];
/**
 * Public names that resolve to whatever address they spell out, private
 * ones included (127.0.0.1.nip.io), or always to loopback.
 */
const ADDRESS_ECHO_DOMAINS = [
  "nip.io",
  "sslip.io",
  "xip.io",
  "traefik.me",
  "localtest.me",
  "lvh.me",
];
const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Why a host can't be sent to: private names and bare IP addresses. */
function hostProblem(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") || IPV4_LITERAL.test(host))
    return "Use a domain name, not an IP address.";
  if (
    host === "localhost" ||
    PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix)) ||
    ADDRESS_ECHO_DOMAINS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    )
  )
    return "Use a public address: local and internal hosts can't be reached.";
  if (!host.includes("."))
    return "Use a full domain name, such as hooks.example.com.";
  return null;
}

/**
 * What's wrong with a webhook endpoint's address, if anything: it must be
 * a public https URL with a domain name, with no username, password or
 * fragment. Hosts are checked by name only. On Cloudflare Workers that's
 * enough, since a Worker can't reach private networks whatever a name
 * resolves to; on Node, the worker checks the resolved addresses at
 * delivery (apps/worker/src/webhooks/node-egress.ts).
 */
export function webhookUrlProblems(input: string): string[] {
  if (input.length > WEBHOOK_URL_MAX)
    return [`Use at most ${WEBHOOK_URL_MAX} characters.`];
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return ["Enter a full address, starting with https://."];
  }
  const problems: string[] = [];
  if (url.protocol !== "https:") problems.push("The address must use https.");
  if (url.username || url.password)
    problems.push("Leave the username and password out of the address.");
  if (url.hash) problems.push("Leave the #fragment out of the address.");
  const host = hostProblem(url.hostname);
  if (host) problems.push(host);
  return problems;
}
