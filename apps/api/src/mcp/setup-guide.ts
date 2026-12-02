// Generated from skills/day-one-partner-setup/SKILL.md by
// `pnpm --filter @dop/api setup-guide:generate`. Edit the skill, not this.

/** The setup skill, as the MCP server's guide. */
export const setupGuide = `---
name: day-one-partner-setup
description: Integrate Day One Partner referral tracking and Stripe (or Paddle or Polar) attribution into a company's existing website or application, including existing referred customers during a platform migration. Use when adding the tracking script, passing referrals to Stripe, or verifying a Day One Partner setup.
---

# Set up Day One Partner

Integrate referral tracking in the company's application repository. Follow the
application's architecture, installed dependencies, and test commands. This
skill contains the tracking and Stripe contracts needed for the integration;
it does not require access to the Day One Partner source repository.

If the Day One Partner MCP server is connected (the dashboard origin's
\`/v1/mcp\`, by signing in or with an API key from the dashboard's AI agents
page), use
\`get_setup_status\` and \`list_programs\` to read the workspace's public tracker
settings, Stripe connection, and programs. Otherwise collect the same values
from the dashboard. MCP availability is optional and its status response does
not verify the deployed application.

## Collect the integration inputs

Use the workspace's Tracking page to copy the script URL and workspace ID.
The \`data-key\` value is the public workspace ID, not a Stripe key or secret.
Record these inputs before editing:

- Day One Partner public origin, including the scheme, without a trailing slash.
- Workspace ID and an approved affiliate's referral code for testing.
- Marketing and application origins, including any separate domains.
- Checkout flow: Payment Links, Pricing Tables, Buy Buttons, Checkout Sessions,
  or customers/subscriptions created directly with the Stripe SDK.
- Whether \`client_reference_id\` already carries an application identifier.
- Stripe account and mode used by the application's existing checkout.

An owner or admin must connect that Stripe account to the workspace through
Day One Partner's Stripe page, using the Stripe App or the read-only restricted
key flow. Connect before generating test events: restricted-key synchronization
starts from the newest event at connection time and fetches subsequent events
on a one-minute schedule. Keep test and live accounts/modes consistent.

Never request Stripe secrets in chat, put secrets in browser code, or commit
credentials. The application keeps using its existing server-side Stripe key.
The restricted key belongs in the Day One Partner connection form.

If these inputs are unavailable, inspect what the application already configures,
complete independent changes, and report the specific missing values. Do not
invent account IDs, domains, credentials, affiliate codes, or API routes.

## Inspect before changing code

Locate the shared marketing/app layouts, checkout button, checkout request
schema, and server handler that creates Stripe objects. Check the installed
framework and Stripe SDK types before choosing framework APIs. Trace existing
metadata, \`client_reference_id\`, authentication, pricing, and idempotency logic
so the integration preserves them.

Choose the matching flow below. Add no package dependency for tracking; the
browser script is hosted by Day One Partner. Do not build commission, payout,
or webhook forwarding logic in the company app for this integration.

## Load the tracker

Add this classic external script once per document on both the marketing site
and the application. Replace both placeholders with the copied values:

\`\`\`html
<script
  src="https://YOUR_DAY_ONE_PARTNER_ORIGIN/t.js"
  data-key="YOUR_WORKSPACE_ID"
  defer
></script>
\`\`\`

Use the framework's supported script-loading mechanism if it supplies one.
Preserve \`data-key\` on the actual external script element; the tracker reads
\`document.currentScript\`. Do not inline, bundle, or convert it to a module.
Allow the Day One Partner origin in the site's CSP \`script-src\` and
\`connect-src\` policies if those policies restrict it.

The script recognizes \`?ref=CODE\`, \`?via=CODE\`, \`?fpr=CODE\` and \`?deal=CODE\`. It records the
click, then stores a click UUID in the first-party \`dop_ref\` cookie with localStorage as a
fallback. The program controls cookie duration and first/last-click behavior.
If the click request fails or times out, it remembers the affiliate code for
60 days. An unrecognized or unapproved code does not create a new referral.

For a FirstPromoter migration, use the referral parameter shown in the import
preview. Add \`data-referral-param="deal"\` to the script when the campaign uses
\`deal\`, replacing that value for other campaigns. Set it on both marketing and
app pages. With this attribute, the tracker reads the campaign parameter first,
then the canonical \`via\` parameter used by new Day One Partner links. An
unrelated \`ref\` value cannot override the campaign parameter.
Verify an original exported link that contains both parameters, and check the
recorded click's promoter before completing the switch.

Cookies can span subdomains such as \`example.com\` and \`app.example.com\`.
Unrelated domains cannot share this cookie. If marketing and checkout use
unrelated domains, explicitly preserve the original referral query parameter
on the app entry link, load the tracker there, and test that journey. Cookie
consent and storage restrictions must follow the application's existing policy.
The script sends the landing URL and referrer; avoid referral landing URLs
that contain credentials or other sensitive query parameters.

## Wait for the referral before checkout

\`referral()\` can be stale while the initial click request is still running.
Use \`ready(callback)\` when checkout begins. The callback receives a click UUID,
an affiliate code during a network fallback, or \`null\`.

This JavaScript helper waits for a script that has not loaded yet, gives up
without blocking checkout when tracking is unavailable, and removes its listener:

\`\`\`js
function readDayOnePartnerReferral(timeoutMs = 4000) {
  return new Promise((resolve) => {
    const finish = (referral) => {
      clearTimeout(timer);
      window.removeEventListener("dayonepartner:ready", onReady);
      resolve(referral);
    };
    const onReady = (event) => finish(event.detail.referral);
    const timer = setTimeout(() => finish(null), timeoutMs);
    window.addEventListener("dayonepartner:ready", onReady, { once: true });
    window.DayOnePartner?.ready(finish);
  });
}
\`\`\`

Call it from the existing checkout action and include its result as an optional
\`referral\` field in the existing request. Keep the existing request URL, headers,
authentication, CSRF protection, and all other fields. Run this helper only in
the browser. In TypeScript, declare the window contract in the application's
existing global declaration file:

\`\`\`ts
interface Window {
  DayOnePartner?: {
    referral(): string | null;
    ready(callback: (referral: string | null) => void): void;
    decorate(): void;
    workspaceKey: string | null;
  };
}
\`\`\`

For the event-based helper, type \`event\` using the application's custom DOM
event declaration, or use the callback-based API with its framework's script
load callback. Do not suppress type errors with \`any\` or non-null assertions.

## Payment Links, Pricing Tables, and Buy Buttons

The tracker adds \`client_reference_id\` to \`https://buy.stripe.com/\` links and
\`client-reference-id\` to \`stripe-pricing-table\` and \`stripe-buy-button\` elements.
It leaves an existing reference value intact. No checkout API change is needed
when that field is available.

For elements rendered after initial page load, call
\`window.DayOnePartner?.ready(() => window.DayOnePartner?.decorate())\` after they
mount. SPA navigation that introduces a new referral query parameter does not
re-run the initial click capture; make referral entry a full document navigation.
Custom-domain payment links are outside the script's automatic link matcher.

If those elements already use the reference field, or links use a custom
payment domain, report the conflict and choose a supported server-side flow
below. Never silently overwrite the existing reference or claim automatic
attribution worked without checking the Stripe object.

## Checkout Sessions created on the server

Extend the existing request validator with an optional nullable referral string
matching \`/^[A-Za-z0-9_-]{1,64}$/\`; UUID click IDs also match this expression.
Reject malformed provided values at the request boundary. Treat the referral as
untrusted attribution input, never as authorization or a price/customer ID.

When \`client_reference_id\` is unused, merge the referral into the existing
Checkout Session parameters. \`existingParams\` below means the application's
existing, server-validated Stripe Checkout parameters:

\`\`\`js
const params = {
  ...existingParams,
  ...(referral ? { client_reference_id: referral } : {}),
  metadata: {
    ...existingParams.metadata,
    ...(referral ? { dop_referral: referral } : {}),
  },
};
const session = await stripe.checkout.sessions.create(params, existingOptions);
\`\`\`

Preserve the application's existing request options, including its idempotency
key. Omit \`client_reference_id\` when there is no referral; an empty string is
invalid. Keep other metadata keys and existing success/cancel URLs intact.

If an existing \`client_reference_id\` serves another purpose, keep it. Day One
Partner reads a non-null \`client_reference_id\` before session metadata, so
putting \`dop_referral\` only in session metadata will not fix that conflict.
Attach \`metadata.dop_referral\` to the server-owned Stripe customer before
Checkout instead, as described below. If the flow creates no customer,
change the flow deliberately or report the unresolved reference conflict.

## Direct customers or subscriptions

For a newly created customer or subscription, merge \`dop_referral\` into its
existing metadata when a referral exists. Customer created/updated events and
subscription created events support attribution. A later subscription metadata
update alone is not an attribution trigger.

When updating an existing customer, derive its ID from the authenticated
application account. Preserve existing metadata and avoid replacing a referral
already recorded by the application. For example, with a server-owned customer
object already loaded:

\`\`\`js
if (referral && !customer.metadata.dop_referral) {
  await stripe.customers.update(customer.id, {
    metadata: { ...customer.metadata, dop_referral: referral },
  });
}
\`\`\`

Use the application's existing concurrency/idempotency approach when multiple
requests can attach a first referral. Once Day One Partner has attributed a
customer, later referrals do not move that customer to another affiliate.

## Paddle or Polar

If the application takes payments through Paddle or Polar rather than Stripe,
an owner or admin connects that account on Day One Partner's Payments page
with a key they create there (a Paddle API key or a Polar Organization Access
Token). Never request it in chat. The rest of this skill's Stripe steps don't
apply; the referral goes to the provider instead:

- **Paddle buttons (\`paddle_button\`) and Polar checkout links:** nothing to
  do. The script sets \`data-custom-data\` on Paddle buttons and adds
  \`reference_id\` to Polar checkout links, never replacing values the site
  set.
- **Paddle.js:** when the application opens the checkout itself, merge the
  referral into its existing custom data, only when there is one:

  \`\`\`js
  Paddle.Checkout.open({
    ...existingOptions,
    customData: {
      ...existingOptions.customData,
      ...(referral ? { dop_referral: referral } : {}),
    },
  });
  \`\`\`

  Paddle copies custom data from the first transaction to the subscription
  and every renewal, so renewals are credited too.
- **Polar checkouts created on the server:** merge
  \`dop_referral: referral\` into the checkout's existing \`metadata\`.

Verify with a sandbox purchase: the commission appears in Day One Partner
within a minute of Paddle or Polar completing the payment.

## Sign-ups

When the application has accounts, record each sign-up from the application's
server right after the account is created: ad blockers can't stop it. Pass the
referral from the browser with the sign-up form (read it with
\`DayOnePartner.ready\`, as for checkout), and send it with the account's email
and a workspace API key kept in a server environment variable:

\`\`\`js
if (referral) {
  await fetch("https://<api-domain>/v1/track/signup", {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${process.env.DOP_API_KEY}\`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ key: "<workspace id>", email, referral }),
  });
}
\`\`\`

Never send the key to the browser. A tracking failure must never block the
sign-up: catch and log errors. A refused key answers 401 \`invalid_api_key\`;
anything else answers 204.

Without server access, call it in the browser instead, on the company's own
site (the program's website domain or a subdomain of it):

\`\`\`js
window.DayOnePartner?.signup(email);
\`\`\`

A browser's report counts only from the visitor's own connection or the
company's site, and a sale it credits from another connection than the click
waits for review; a call from the server without the key isn't recorded.

A later payment whose Stripe email matches is credited to the affiliate whose
link the visitor clicked, even when they pay from another device or browser
and the checkout carries no referral, within the program's cookie window; only
a hash of the email is stored. It complements passing the referral to Stripe,
not replaces it.

## Verify the complete journey

Run the application checks appropriate to the files changed. Add focused checks
for request validation and Stripe parameter merging when server code changes.
Then exercise these cases in Stripe test mode:

1. Open a real browser with fresh site storage and visit the marketing site
   with an approved affiliate's \`?ref=CODE\`. Headless and bot user agents are
   filtered; automated tests must use an ordinary browser user agent.
2. Confirm \`/t.js\` loads and \`POST /v1/track/click\` returns a non-null \`clickId\`
   and \`expiresAt\`. Check \`DayOnePartner.referral()\` after \`ready\` resolves.
3. Follow the actual signup and checkout route, including subdomain/domain
   transitions. Confirm the same referral reaches the application's request
   and the correct Stripe object's reference or metadata field.
4. Complete a test checkout after Stripe is connected. Allow webhook delivery
   and worker processing, or at least a restricted-key polling interval.
   Confirm the attributed customer through available workspace reporting; if
   reporting is unavailable, an authorized operator must verify the referral
   record. A successful redirect alone does not prove attribution.
5. Repeat without a referral, with tracking blocked, and with malformed input.
   Ordinary checkout must still work when tracking is unavailable. Invalid
   provided input must follow the application's validation behavior.
6. Verify existing metadata and application references survive, dynamic Stripe
   elements are decorated, and repeated checkout requests keep existing
   idempotency behavior. Test first-click/last-click rules in clean browsers.

Report changed files, checks run, observed Stripe fields, and any manual step
still required. Separate observed attribution from checks that could not run.
Check attributed customers as well as eligible commissions. A successful
checkout redirect alone does not prove that attribution reached Day One Partner.

## Connect an existing affiliate platform

The owner connects Rewardful, FirstPromoter, Tolt or Dub on the dashboard's
Import page, entering the source's API key there; \`get_setup_status\` gives the
page's address. Use a FirstPromoter v2 key created by a Super Admin or Admin
Plus team member. Never request source keys in chat or commit them. The
MCP server must be connected as an owner or admin, and Stripe must be
connected.

Find the connected source with \`list_migration_connectors\`, then poll
\`get_migration_connector\`. Show the owner the discovered counts, currencies
and unresolved settings. Source attribution is preserved when supplied; otherwise
the preview uses Day One Partner's last-click default. Advanced corrections use
\`confirm_migration_attribution\`. Use \`map_migration_program\` only after the owner
confirms an existing destination program matches source terms unavailable
through the API. Complex flows and custom reward agreements require review.
Never map a campaign whose \`blockingReasons\` list is nonempty. Its source
reward schedule cannot be represented by the destination program. Changed
FirstPromoter reward evidence clears an earlier mapping and needs fresh review.
Distinguish discovered customers from imported, active and pending-review
customers. Commission records with unresolved money evidence are excluded from
known totals; an unavailable balance is not a verified zero.

Get explicit approval of the current summary before \`switch_migration_source\`.
Pass the exact fingerprint. Payouts stay held until the owner confirms source
commission processing and payouts are off after import. Never stop Stripe
subscriptions. New or edited affiliates and referrals are picked up at switch;
changed reward terms or unpaid balances require a new summary and approval.
Poll until processing finishes. Retry a failed job after resolving its issue;
report unresolved records instead of declaring the whole switch complete.
Known pending balances remain held, and in-flight payouts require reconciliation.
After processing, help the owner turn off source commission processing and
payouts. Only after their explicit confirmation, call
\`confirm_migration_source_stopped\` with \`confirmed: true\`. This confirmation is
stored on the server and survives page reloads. All sources in the workspace
and Stripe mode must be confirmed before payouts can proceed. It does not
release balances held for missing financial evidence. If programs or tracking
are not ready, keep the source integration running while those issues are resolved.

Replace the source tracker and checkout handoff using this skill's integration
steps. Preserve any deliberate application-level commission exclusions.
Keep hosted short links active or configure redirects on domains the company
controls. Verify attribution and one Stripe test payment before retiring the
old integration. The MCP server cannot edit an application without repository
access. CSV and JSON exports remain the fallback when source API access is missing.

## Continue existing customer referrals after migration

Customer import preserves source records before activating commission attribution.
FirstPromoter CSV records carry promoter email, campaign and application UID;
Rewardful referral JSON carries the affiliate and referred customer's Stripe ID.
An application UID is not a Stripe customer ID. Never use the affiliate's own
Stripe customer ID as the referred customer's billing identity.

Use \`list_imported_customers\` when the MCP server is connected as an owner
or admin. Follow \`nextCursor\` until null; counts cover the workspace, while each
page contains at most 50 records. The tool is read-only. Review and activation
use the dashboard or the same authenticated workspace API:

- \`GET /v1/workspaces/{workspaceId}/migrations/customers\` lists records and issues.
- \`POST .../customers/{customerId}/review\` verifies an explicit billing crosswalk,
  original referrer, campaign terms and history evidence against the connected
  Stripe account and mode. Include the current \`revision\`.
- \`POST .../customers/{customerId}/activate\` with that reviewed revision queues
  resumable Stripe catch-up and commission activation.

Resolve application UIDs through the company's trusted database or server-owned
Stripe metadata and document the crosswalk. Email may help find candidates;
it cannot establish billing identity on its own. Keep customer data and reports
out of chat and version control. AI column mapping cannot invent financial facts.

Unknown history remains unknown. Once-only and month-limited rewards need
verified qualifying commission history; compatible lifetime continuation can
use unknown history. Conversion dates and Stripe invoice counts do not prove
which payments earned commission in the old platform. Unsupported source states,
expiry and splits remain inactive for review. Match the original campaign's
terms before activation; existing destination attribution cannot be overwritten.

Existing Stripe subscriptions keep their customer, payment method and billing
schedule. Do not create replacement subscriptions or charge customers as part
of affiliate migration. Activation catches up eligible post-cutover invoices and
one-off Checkout payments, reconciles refunds/disputes, then enables future
events. Catch-up earnings remain held until reconciliation completes. Verify a
renewal credits the original referrer once, a pre-cutover payment earns nothing
new, and a refund reverses the correct commission before completing the switch.
`;
