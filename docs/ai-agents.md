# AI agents and the MCP server

A company's AI agent (Claude.ai, ChatGPT, Claude Code, Cursor, VS Code or
any MCP client) can set up tracking in the company's app, move its
affiliate program over from Rewardful, FirstPromoter, Tolt or Dub, and run
the program day to day: change its terms, review affiliates and held
commissions, make payout batches and record payouts. It talks to Day One
Partner through an MCP server, connected either by the person signing in
(OAuth, for chat apps) or with an API key (for coding tools).

An agent acts as that person, with their role in the workspace at the time
of each call: a member's agent can read everything a member sees but
change nothing; an owner's or admin's can run the program as they would
in the dashboard, except what moves money or changes where it's sent
from: settling payouts by hand and adjusting commissions are for a
person in the dashboard only (see [api.md](api.md#base-url-and-authentication)),
so a leaked key or token can't pay anyone. The API's own role checks
decide, not the tools.

## For companies

**Claude.ai or ChatGPT:** add a custom connector with the address
`https://app.dayonepartner.com/v1/mcp`. The app sends you here to sign in,
pick the workspace and allow it; no key is involved.

**Coding tools:**

1. **AI agents** in the dashboard's sidebar → name a key after the tool
   that will use it → **Create API key**. The key is shown once.
2. Copy the setup for the agent from the same page. For Claude Code:

   ```bash
   claude mcp add --transport http day-one-partner \
     https://app.dayonepartner.com/v1/mcp \
     --header "Authorization: Bearer dop_api_…"
   ```

   Cursor and VS Code take the same address and header in their
   `mcp.json`; the page shows each file's shape.
3. Ask the agent to set up Day 1 Partner, or paste the instructions from
   the Import page's **Let your agent do it**.

Source platforms' keys never go through the agent: the owner connects the
source on the Import page, and the agent reviews and finishes the switch.

**Any agent with a terminal** (Claude Code, Codex, Cursor's agent, CI) can
use the CLI instead of an MCP setup ([packages/cli](../packages/cli)):

```bash
npx @dayonepartner/cli login   # opens the browser once; new accounts too
npx @dayonepartner/cli setup   # the setup guide and what's left
npx @dayonepartner/cli list_programs
```

`login` is the same OAuth sign-in as Claude.ai's, from a loopback address:
the CLI registers itself, opens the browser with PKCE and catches the
redirect on `127.0.0.1`. Someone with no workspace yet creates it on the
workspace step (`/oauth/workspace`) and the sign-in carries on with it, so
an agent can take a company from no account to set up without a restart.
`DOP_API_KEY` or `dop login dop_api_…` uses a key instead. The CLI is a thin
MCP client: every command is a call to `/v1/mcp`, and the tool list comes
from the server.

## Signing in with OAuth

`auth/agent-oauth.ts` makes Better Auth an OAuth 2.1 authorization server
for the MCP server (`@better-auth/mcp`, with the `jwt` plugin signing
tokens). The flow, as Claude.ai runs it:

1. `POST /v1/mcp` without a token → 401 with
   `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/v1/mcp"`.
2. That document names the authorization server, `…/api/auth`, whose
   metadata is at `/.well-known/oauth-authorization-server/api/auth`
   (`mcp/discovery.ts`; the dashboard routes `/.well-known/oauth-…` and
   `/.well-known/openid-configuration…` to the API).
3. The agent registers itself (`POST /api/auth/oauth2/register`, open to
   anyone, 10 a minute) and sends the person to `/api/auth/oauth2/authorize`
   with PKCE and `resource=…/v1/mcp`.
4. Signed out, they go to `/sign-in`, which returns them to the same
   authorize request afterwards (`oauthResumePath`), through email
   confirmation or Google too.
5. `/oauth/workspace` asks which workspace; choosing makes it the active
   one. `/oauth/consent` shows the agent's self-chosen name and, since
   anyone can register any name, the host it'll send them back to.
6. The agent gets an hour-long access token, a JWT for `…/v1/mcp` with the
   workspace in `dop_workspace`, and a 30-day refresh token. Consent is
   stored per agent, person and workspace.

`auth/oauth-token.ts` checks tokens in process: the signing keys come from
the `jwks` table on each call (a Worker can't share a cached fetch between
requests), then issuer, audience and expiry are verified with `jose`.
After that a token works exactly like an API key of the person who
approved it: same routes, same role checks, same rate limit, one
workspace, and it can't manage keys.

**Connected agents.** The **AI agents** page lists agents connected this
way (`GET /v1/workspaces/:id/agent-connections`, from `oauth_consent`):
the name the agent chose, the host it returns people to (which the name
can't fake), who approved it, and when it last signed in or refreshed.
Owners and admins see and disconnect everyone's; a member sees and
disconnects their own. Disconnecting deletes the consent and the agent's
refresh tokens, and `oauth-token.ts` looks for the consent on every call,
so its current access token stops working at once rather than within the
hour. Like API keys, this is dashboard-only: an agent's token gets 403.

The plugin writes its resource to `oauth_resource` once per process. On
Workers the first attempt, at startup, has no database and fails; the
first OAuth request writes it instead. That failure is logged at debug
level (`auth/auth-logger.ts`, which also sends Better Auth's own logs
through `@dop/logger`).

## API keys

- **Scope.** A key belongs to one workspace and acts as the member who
  made it, with their role at the time of each request. It works only on
  `/v1/workspaces/:workspaceId/…` for its own workspace (any other gets
  404) and on `/v1/mcp`. It can't list, make or revoke keys, nor move
  money (403 `api_key_not_allowed`; see [api.md](api.md#base-url-and-authentication)). A key made
  by someone who leaves the workspace stops working; one whose maker is
  made a member loses admin access with them.
- **Who.** Owners and admins make and revoke keys, from the dashboard
  only. A workspace has at most 25.
- **Storage.** `api_keys` keeps a SHA-256 hash and the first characters
  (`dop_api_` and four more) for telling keys apart, never the key.
  Revoking deletes the row, so the key stops working at once.
- **Use.** `Authorization: Bearer dop_api_…`. A request with that header
  never falls back to cookies: a wrong key is 401 `invalid_api_key`. Each
  key has its own limit of 600 requests a minute (`rate_limits`), and its
  `last_used_at` is kept to the nearest five minutes.

Creating and revoking are logged with the workspace and key ids.

## The MCP server

`POST /v1/mcp` on the API (`apps/api/src/mcp/`), reached on the
dashboard's domain like every `/v1` path. It speaks MCP's Streamable HTTP
transport, stateless and answering in JSON: no sessions or server-sent
events, so any Worker can answer any request. `GET` and `DELETE` are 405.

Each request builds a server scoped to the key's workspace. Its tools call
the API's own routes in process (`app.fetch`) with the same key, through
the typed `@dop/api-client`, so they get the routes' permission checks,
validation, billing lock and rate limit, and nothing is reimplemented. When
the API refuses, the tool returns its status and plain-language reasons
for the agent to relay: a request that doesn't match a route's schema
comes back as `400 (invalid_request)` with each problem's place, such as
`query.tz: Unknown time zone` (see [api.md](api.md#errors)).

The server's `instructions` (`mcp/instructions.ts`) tell the agent about
roles, money units and asking the owner first. Reads are annotated
`readOnlyHint`; tools that change money owed or can't be undone are
`destructiveHint`, so clients ask before running them.

**Setup** (`setup-tools.ts`)

| Tool | Does |
| --- | --- |
| `get_setup_guide` (also the `setup_guide` resource) | The setup skill, word for word |
| `get_setup_status` | Tracker script, Stripe connection, and links to the dashboard pages only a person can use |

**Programs** (`program-tools.ts`)

| Tool | Does |
| --- | --- |
| `list_programs` (in `setup-tools.ts`), `get_program` | Programs and their terms (`get_program` reads one, `GET …/programs/{programId}`) |
| `create_program`, `update_program` | Start a program, or change any setting: commission rule, tiers, approval, attribution, cookie and hold days, coupon, commission emails |
| `get_stats` | Clicks, referred customers, money and top affiliates over 7, 30 or 90 days |
| `get_report` | Any range up to 366 days, split by affiliate, program, link, source, referrer or landing page, next to the period before |

**Affiliates** (`affiliate-tools.ts`)

| Tool | Does |
| --- | --- |
| `list_affiliates` | A program's affiliates and applicants, by status or search, paged |
| `decide_affiliate` | Approve, reject or suspend |
| `set_affiliate_rate`, `remove_affiliate_rate` | An affiliate's custom rate |
| `credit_customer` | Credits a Stripe customer to an affiliate by hand (destructive) |

**Commissions** (`commission-tools.ts`)

| Tool | Does |
| --- | --- |
| `list_commissions`, `get_commission` | Commissions (all or held for review, paged) and one's rule, sale and adjustments |
| `get_commission_totals`, `list_opening_balances` | Pending, due, held and paid per currency; imported balances |
| `review_commission` | Approves or rejects a held commission (destructive) |

There's no tool to adjust a commission: that's for the owner in the
dashboard, and the server's instructions tell the agent so.

**Payouts** (`payout-tools.ts`). These tools never send money; they
record what the company did. Day 1 Partner doesn't send payouts itself in
this version; the company pays from a file.

| Tool | Does |
| --- | --- |
| `list_payable`, `list_payout_batches` | Who is owed now; the latest batches |
| `create_payout_batch` | Puts everyone ready to be paid into a batch |
| `get_payout_file` | One currency of a batch as a CSV, PayPal or Wise file |
| `mark_payout_batch_paid`, `cancel_payout`, `mark_payout_returned` | Records payouts as sent, dropped or come back (destructive) |

**Imports** (`migration-tools.ts`, `balance-update-tools.ts`)

| Tool | Does |
| --- | --- |
| `list_migration_connectors`, `get_migration_connector` | Connected sources and their summaries |
| `list_imported_customers` | Imported customers and what blocks their activation |
| `switch_migration_source` | Imports an approved summary, by its fingerprint |
| `map_migration_program`, `confirm_migration_attribution` | Confirm terms the source's API doesn't give |
| `confirm_migration_source_stopped` | Records the owner's confirmation that the old platform stopped paying |
| `retry_migration_connector` | Resumes a failed migration |
| `restart_migration_connector` | Starts a migration over before the switch |
| `delete_migration_connector` | Deletes a migration before the switch |
| `preview_balance_update`, `apply_balance_update` | Brings an import's opening balances up to its current rules, by the preview's fingerprint (apply is destructive) |

**Webhooks** (`webhook-tools.ts`); see [webhooks.md](webhooks.md)

| Tool | Does |
| --- | --- |
| `list_webhooks`, `list_webhook_deliveries` | Endpoints (never their secrets); an endpoint's latest 50 deliveries |
| `create_webhook` | Adds an endpoint and returns its signing secret, shown once |
| `update_webhook` | Changes an endpoint's address, description, events or switch |
| `add_slack_channel` | Posts events to a Slack channel from its incoming webhook address ([slack.md](slack.md)) |
| `send_test_webhook` | Queues a `webhook.test` event to one endpoint |
| `delete_webhook` | Deletes an endpoint and its log (destructive) |

**Announcements** (`announcement-tools.ts`); see [email.md](email.md#announcements)

| Tool | Does |
| --- | --- |
| `list_announcements` | What the company emailed its affiliates, newest first |
| `count_announcement_audience` | How many people an announcement would reach, for every program or one |
| `send_announcement` | Emails approved affiliates in the company's name; `test: true` sends it to the caller alone. Ask the owner first: emails can't be taken back |

**Promotion** (`promo-tools.ts`)

| Tool | Does |
| --- | --- |
| `list_promotion_codes`, `assign_promotion_code` | An affiliate's Stripe promotion codes; assigns an existing one |
| `remove_promotion_code` | Stops a code crediting new customers (destructive) |
| `list_promo_posts`, `create_promo_post`, `update_promo_post` | Ready-made posts promoters share |
| `delete_promo_post` | Removes a post (destructive) |

**Banners and files** (`file-tools.ts`); see [banners-and-files.md](banners-and-files.md)

| Tool | Does |
| --- | --- |
| `list_program_files` | A program's banners and files, with their addresses and image sizes |
| `add_program_file` | Shares a PNG, JPEG, WebP, GIF, PDF or zip (base64) with approved affiliates; up to about 1.4 MB through MCP, 5 MB through the REST API |
| `rename_program_file` | Changes the name affiliates see |
| `delete_program_file` | Removes a file; banners already on affiliates' sites break (destructive) |

**Integrations** (`integration-tools.ts`)

| Tool | Does |
| --- | --- |
| `get_embed_settings` | The refer-a-friend embed's address and secret date |
| `rotate_embed_secret` | A new embed signing secret, shown once; the old one stops at once (destructive) |
| `get_reconciliation` | The latest daily check against Stripe |

**Import review** (`import-review-tools.ts`)

| Tool | Does |
| --- | --- |
| `get_import_history` | Imports and every imported opening balance, with the `recordId` the corrections take |
| `get_imported_customer`, `review_imported_customer` | One imported customer; records a verified referrer, Stripe customer and history |
| `activate_imported_customer` | Starts a reviewed customer's commissions with a Stripe catch-up (destructive) |
| `release_opening_balance`, `reverse_opening_balance` | Makes a held imported balance payable, or cancels one, with a reason (destructive) |

**Exports** (`export-tools.ts`); see [api.md](api.md#csv-exports)

| Tool | Does |
| --- | --- |
| `export_affiliates`, `export_commissions`, `export_customers` | The CSV exports, at most 5,000 rows (`MCP_EXPORT_ROWS`), with a note when there were more |

Money crosses as the API sends it: integer minor units in a string, with
a currency. Tools answering 204 return a small confirmation instead, such
as `{ affiliateId, decision, recorded: true }`.

Schemas are validated with `@cfworker/json-schema`: the SDK's default,
Ajv, compiles them with `new Function`, which Workers refuse.

### The setup guide

The guide is `skills/day-one-partner-setup/SKILL.md`. Workers can't read
the app's own files, so `apps/api/src/mcp/setup-guide.ts` carries a copy.
After editing the skill, run:

```bash
pnpm --filter @dop/api setup-guide:generate
```

`setup-guide.test.ts` fails while the two differ.

### Adding a tool

Add it to the file for its area, calling an existing route through
`context.api`. If no route does what the tool needs, add the route first:
tools never touch the database themselves. Reuse the route's Zod schema
for the input where it has one (`create_program` takes `NewProgramJson`)
and drop fields the agent left out with `defined` (`mcp/inputs.ts`). Mark
tools that change anything with `changes`, those that change money owed or
can't be undone with `destructive`, and say in the description when the
agent must ask the owner first. Add the name to the list in
`route.test.ts`.

## Client ID Metadata Documents

Newer MCP clients skip registration: their `client_id` is the HTTPS
address of a metadata document they host, with their name and redirect
addresses (`@better-auth/cimd`, MCP's profile, so `client_name` and
`redirect_uris` are required). The authorization server's metadata says
`client_id_metadata_document_supported: true`. Registration stays open for
clients that don't do this yet.

The address comes from whoever is signing in, so fetching it is an SSRF
boundary, and each host brings its own transport (`HostDeps.fetchClientMetadata`):

- **Node** (local development, Docker): `@better-auth/cimd/node` resolves
  DNS once, refuses any answer outside public address space and pins the
  connection to the answer it checked.
- **Workers**: `auth/client-metadata-fetch.ts`. A Worker can't control DNS
  or sockets, and doesn't need to: its requests leave from Cloudflare's
  network, which can't reach private, loopback or link-local addresses and
  has no cloud metadata service. The transport still takes HTTPS only,
  GET or HEAD only, follows no redirects and refuses special-use IP
  literals.

The plugin caches documents (honouring `Cache-Control`, 5 KB at most) and
limits how often it fetches per origin.
