import type { Database, RateLimiter, user } from "@dop/db";
import { createMiddleware } from "hono/factory";
import { API_KEY_PREFIX, resolveApiKey } from "../api-keys/keys.ts";
import type { AppEnv, WorkspaceEnv } from "../context.ts";
import type { Auth } from "./auth.ts";
import { session } from "./middleware.ts";
import { verifyAgentToken } from "./oauth-token.ts";

/** Generous for an agent working through a task, a ceiling for a loop. */
const BEARER_LIMIT = { window: 60, max: 600 };

export type BearerDeps = {
  auth: Auth;
  db: Database;
  rateLimiter: RateLimiter;
  urls: { web: string };
};

/**
 * A credential sent as `Authorization: Bearer …` rather than a browser's
 * cookie: an API key, or an agent's OAuth access token. Either belongs to
 * one workspace; `id` keys its rate limit.
 */
export type BearerCredential = { id: string; workspaceId: string };

export type BearerCheck =
  | {
      ok: true;
      user: typeof user.$inferSelect;
      credential: BearerCredential;
    }
  | { ok: false; status: 401 }
  | { ok: false; status: 429; retryAfter: number };

async function resolve(deps: BearerDeps, token: string) {
  if (token.startsWith(API_KEY_PREFIX)) {
    const caller = await resolveApiKey(deps.db, token, new Date());
    return caller && { user: caller.user, credential: caller.apiKey };
  }
  const caller = await verifyAgentToken(
    { auth: deps.auth, db: deps.db, webUrl: deps.urls.web },
    token,
  );
  return (
    caller && {
      user: caller.user,
      credential: {
        id: `oauth:${caller.clientId}:${caller.user.id}`,
        workspaceId: caller.workspaceId,
      },
    }
  );
}

/** The caller behind an Authorization header, within its rate limit. */
export async function checkBearer(
  deps: BearerDeps,
  authorization: string,
): Promise<BearerCheck> {
  const token = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
  const caller = token ? await resolve(deps, token) : null;
  if (!caller) return { ok: false, status: 401 };
  const { allowed, retryAfter } = await deps.rateLimiter.consume(
    `bearer:${caller.credential.id}`,
    BEARER_LIMIT,
  );
  if (!allowed) {
    return {
      ok: false,
      status: 429,
      retryAfter: retryAfter ?? BEARER_LIMIT.window,
    };
  }
  return { ok: true, ...caller };
}

/** The :workspaceId of a /v1/workspaces/:workspaceId/... path. */
const workspaceIdOf = (path: string) => path.split("/")[3];

/**
 * Who is calling a /v1/workspaces route: the member a bearer credential
 * acts as, when the request carries one, else the browser's session. A
 * request with a credential never falls back to cookies, and a credential
 * works only in its own workspace: anywhere else the workspace doesn't
 * exist, as for a non-member.
 */
export function workspaceSession(deps: BearerDeps) {
  const cookies = session(deps.auth);
  return createMiddleware<AppEnv>(async (c, next) => {
    const authorization = c.req.header("authorization");
    if (authorization === undefined) return cookies(c, next);
    const check = await checkBearer(deps, authorization);
    if (!check.ok && check.status === 429) {
      c.header("Retry-After", String(check.retryAfter));
      return c.json({ error: "rate_limited" }, 429);
    }
    if (!check.ok) return c.json({ error: "invalid_api_key" }, 401);
    if (workspaceIdOf(c.req.path) !== check.credential.workspaceId) {
      return c.json({ error: "workspace_not_found" }, 404);
    }
    c.set("session", { user: check.user });
    c.set("bearer", check.credential);
    await next();
  });
}

/** What a key or agent token is told on a dashboard-only route. */
export const BROWSER_ONLY_PROBLEM =
  "Only a person signed in to the dashboard can do this. API keys and AI agents can't: open the dashboard and do it there.";

/**
 * For routes only a person in the dashboard may call: managing API keys,
 * so a leaked key or token can't mint more, and everything that moves
 * money or changes where it's sent from (sending payouts, settling by hand
 * one PayPal may have sent, PayPal credentials, the payout schedule,
 * adjusting commissions). Recording that a batch was paid moves none, so
 * agents may; the consent page says so (apps/web/lib/agent-powers.ts). A key carries its maker's full role, so these need the
 * person.
 */
export const browserOnly = createMiddleware<WorkspaceEnv>(async (c, next) => {
  if (c.get("bearer"))
    return c.json(
      { error: "api_key_not_allowed", problems: [BROWSER_ONLY_PROBLEM] },
      403,
    );
  await next();
});
