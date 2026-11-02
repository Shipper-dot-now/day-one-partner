# AI agents and the MCP server

A company's AI agent (Claude.ai, ChatGPT, Claude Code, Cursor, VS Code or
any MCP client) can set up tracking in the company's app and move its
affiliate program over from Rewardful, FirstPromoter, Tolt or Dub. It talks
to Day One Partner through an MCP server, connected either by the person
signing in (OAuth, for chat apps) or with an API key (for coding tools).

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
3. Ask the agent to set up Day One Partner, or paste the instructions from
   the Import page's **Let your agent do it**.

Source platforms' keys never go through the agent: the owner connects the
source on the Import page, and the agent reviews and finishes the switch.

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

The plugin writes its resource to `oauth_resource` once per process. On
Workers the first attempt, at startup, has no database and fails; the
first OAuth request writes it instead. That failure is logged at debug
level (`auth/auth-logger.ts`, which also sends Better Auth's own logs
through `@dop/logger`).

## API keys

- **Scope.** A key belongs to one workspace and acts as the member who
  made it, with their role at the time of each request. It works only on
  `/v1/workspaces/:workspaceId/…` for its own workspace (any other gets
  404) and on `/v1/mcp`. It can't list, make or revoke keys. A key made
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
for the agent to relay.

| Tool | Does |
| --- | --- |
| `get_setup_guide` (also the `setup_guide` resource) | The setup skill, word for word |
| `get_setup_status` | Tracker script, Stripe connection, and links to the dashboard pages only a person can use |
| `list_programs` | Programs and their terms |
| `list_migration_connectors`, `get_migration_connector` | Connected sources and their summaries |
| `list_imported_customers` | Imported customers and what blocks their activation |
| `switch_migration_source` | Imports an approved summary, by its fingerprint |
| `map_migration_program`, `confirm_migration_attribution` | Confirm terms the source's API doesn't give |
| `confirm_migration_source_stopped` | Records the owner's confirmation that the old platform stopped paying |
| `retry_migration_connector` | Resumes a failed migration |
| `restart_migration_connector` | Starts a migration over before the switch |
| `delete_migration_connector` | Deletes a migration before the switch |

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

Add it to `setup-tools.ts` or `migration-tools.ts`, calling an existing
route through `context.api`. If no route does what the tool needs, add the
route first: tools never touch the database themselves. Mark tools that
change anything with `changes`, and say in the description when the agent
must ask the owner first.

## Not yet

- **Seeing and revoking connected agents in the dashboard.** An agent's
  access ends when the person leaves the workspace, and its access token
  within the hour once its refresh token is gone; there's no page listing
  them yet.
- **Client ID Metadata Documents**, which newer MCP clients prefer over
  registration. On Workers they need a fetch transport that pins DNS
  (`@better-auth/cimd`); registration covers today's clients.
- **Day-to-day tools**, such as approving affiliates or paying out, are a
  tool each on top of routes that already exist.
