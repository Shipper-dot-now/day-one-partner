# The public API

Everything the dashboard does with a program, a company can do from its
own code: programs, affiliates, commissions, payouts, imports, webhooks,
reports and CSV exports. The reference is at **`/docs/api`** on the dashboard
(Scalar, rendering the API's own OpenAPI document), and the document
itself is at **`/openapi.json`**.

## Base URL and authentication

The API answers on the dashboard's domain, under `/v1`:

```bash
curl https://app.dayonepartner.com/v1/workspaces/$WORKSPACE_ID/programs \
  -H "Authorization: Bearer dop_api_…"
```

Owners and admins make API keys on the dashboard's **AI agents** page
(the same keys agents use; see [ai-agents.md](ai-agents.md#api-keys)). A
key belongs to one workspace and acts as the member who made it, with
their role at the time of each request: a member's key can read
everything but change nothing. It works only on
`/v1/workspaces/{workspaceId}/…` for its own workspace (any other gets
404), it can't manage API keys, and it has its own limit of 600 requests
a minute (429 `rate_limited` with `Retry-After`). A wrong or revoked key
is 401 `invalid_api_key`. `GET /v1/credential` says which workspace and
member a key acts as, for integrations that start from just the key.

A key carries its maker's whole role, so what moves money or changes
where it's sent from is for a person signed in to the dashboard only. A
key or agent token gets 403 `api_key_not_allowed`, with a problem saying
to use the dashboard, on:

- sending a batch through PayPal, which isn't available in this version
  (`POST …/payout-batches/{batchId}/send`), and settling a payout by hand (`POST …/payouts/{payoutId}/settle-by-hand`);
- connecting or disconnecting PayPal and setting the payout schedule
  (`PUT`/`DELETE …/automatic-payouts/paypal`, `PUT …/automatic-payouts/schedule`);
- adjusting a commission (`POST …/commissions/{commissionId}/adjustments`).

Keys still read everything, review commissions, make payout batches and
download their files, and record payouts the company made itself.

## What the document covers

`/openapi.json` lists the workspace routes, each with the `bearerAuth`
scheme and a tag for its area. Routes only the dashboard can use are
left out (`lib/openapi-document.ts`): Stripe's OAuth and Checkout
redirects, API keys, the dashboard-only money routes above, and
everything outside `/v1/workspaces` (sign-in,
the affiliate portal, the refer-a-friend embed, staff pages, health).
The typed client in `packages/api-client` is generated from the whole
document (`openapi-cli.ts`), so the dashboard keeps its routes.

## Conventions

- **Money** is an integer count of minor units in a string, with an ISO
  currency code: `{ "amount": "1500", "currency": "USD" }` is $15.00 and
  `{ "amount": "500", "currency": "JPY" }` is ¥500. Never a float. Rates
  are basis points: 2000 is 20%.
- **Test and live.** Commissions, customers and payouts belong to one
  Stripe mode; the API shows the mode of the Stripe account the app runs
  with.
- **Pages.** Lists that can grow return a page and a cursor: pass
  `nextBefore` back as `before` (affiliates, commissions) or `nextCursor`
  as `cursor` (imported customers) until it is `null`. `limit` sets the
  page size where a route takes one.
- **Times** are ISO 8601 in UTC.
- **Retries.** Adjusting a commission takes an `id` the caller makes once
  per adjustment; sending it again never adjusts twice. Releasing or
  reversing an imported balance returns the same entry on a retry. Other
  writes say in their description what a repeat does.

## Errors

Every error is JSON with a code, and plain-language reasons when there are
some:

```json
{ "error": "invalid_request", "problems": ["body.decision: Invalid option: expected one of \"approve\"|\"reject\"|\"suspend\""] }
```

| Status | Means |
| --- | --- |
| 400 `invalid_request` | The request doesn't match the route's schema; one problem per field, as `location.path: message` (`body`, `query`, `path` or `header`). Messages never repeat the value sent. |
| 401 | No key, or a wrong one |
| 402 | The workspace is locked until its owner pays; billing routes stay open |
| 403 `forbidden` | The key's role can't do this |
| 403 `api_key_not_allowed` | Only a person in the dashboard can do this |
| 404 | No such workspace (for this key) or object |
| 409, 422 | The request broke a business rule; `problems` says which |
| 429 `rate_limited` | Too many requests; wait `Retry-After` seconds |
| 500 `internal_error` | Our fault; quote the `requestId` (also the `X-Request-Id` header) |

`@dop/api-client`'s `dataOrThrow` turns these into an `ApiError` with
`status`, `message` (the code) and `problems`; the MCP tools pass the
same reasons on to the agent.

## Reports

`GET /v1/workspaces/{workspaceId}/reports`, for anyone in the workspace.
It covers any range of local days (`from` and `to`, YYYY-MM-DD in `tz`,
default the last 30 days, at most 366) and splits the program's numbers
into rows with `by`:

- `affiliate`, `program`, or `link` (the referral link or code),
- `source`: how each customer was credited (tracked link, promotion code,
  metadata, sign-up, import, by hand). Clicks come before a source, so
  `clicks` is null here,
- `referrer`: the host the click came from, without `www.`; a missing
  referrer, or a customer with no click, is the `null` row,
- `landing_page`: the host and path the click landed on, without the
  query string.

Customers and payments follow the click that brought them, so a sale
shows under the newsletter or page that started it. Each row and the
totals have `clicks`, `referredCustomers`, `payingCustomers` (made a
commissioned payment in the range), `conversionRate`, and `sales` and
`commissions` per currency, counted the same way as the Stats page's money
tiles. `previousTotals` is the same number of days just before, for
comparison. Rows come best first (paying customers, then referred, then
clicks), at most `limit` (default 50); `rowCount` says how many there are.

`GET /v1/workspaces/{workspaceId}/reports.csv` takes the same filters and
downloads every row (up to 10,000), with a decimal and a minor-unit column
per currency for sales and for commissions. The dashboard's **Reports**
page shows both; agents have `get_report`.

## CSV exports

`GET /v1/workspaces/{workspaceId}/exports/{affiliates|commissions|customers}.csv`,
for anyone in the workspace (members too). Filters: `programId`, `from`
and `to` (ISO dates or times; a bare `to` date includes that day, in
UTC) and `limit`. The dashboard has **Export CSV** on the Affiliates,
Commissions and Stats pages; agents have `export_affiliates`,
`export_commissions` and `export_customers` (at most 5,000 rows).

- **affiliates**: everyone who joined or applied, with their referral
  codes, custom rate (empty on the program's rate) and paying customers
  in the current mode. `from`/`to` filter on when they applied.
- **commissions**: the current mode's commissions, oldest payment first;
  `from`/`to` filter on `customer_paid_at`. Each amount is written twice:
  as a decimal in major units (`net_amount`, `10.00`) and as the exact
  integer of minor units (`net_amount_minor`, `1000`), with its currency
  column. `net` is what the commission is worth now; `adjustments_total`
  sums the hand adjustments. A commission isn't paid out on its own, so
  there's no paid-out date: payouts are per affiliate (see
  [payouts.md](payouts.md)).
- **customers**: referred customers in the current mode, with how they
  were credited (`source`: `checkout`, `customer_metadata`,
  `subscription_metadata`, `promotion_code`, `signup`, `import` or
  `manual`). `from`/`to` filter on `referred_at`.

Files are UTF-8 CSV (RFC 4180, CRLF) with a header row, named like
`commissions-test-2026-11-07.csv`. Text that came from people or other
systems (names, emails, codes, Stripe IDs) is kept from running as a
spreadsheet formula: a cell starting with `=`, `+`, `-`, `@`, tab or
carriage return gets a leading `'`. The API reads the database 1,000
rows at a time and streams the file, so a large workspace never sits in
a Worker's memory; if reading fails part-way, the download fails rather
than ending early.

## Webhooks

To hear about changes instead of polling, add a webhook endpoint; see
[webhooks.md](webhooks.md).
