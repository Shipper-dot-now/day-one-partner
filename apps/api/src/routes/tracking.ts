import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { API_KEY_PREFIX } from "../api-keys/keys.ts";
import { checkBearer } from "../auth/bearer.ts";
import { trackingIsPaused } from "../billing/status.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { rateLimit } from "../middleware/rate-limit.ts";
import { recordClick } from "../tracking/record-click.ts";
import { originHost, recordSighting } from "../tracking/record-sighting.ts";
import { recordSignup } from "../tracking/record-signup.ts";
import { referralOffer } from "../tracking/referral-offer.ts";
import type { SightingGate } from "../tracking/sighting-gate.ts";

const ClickRequest = z.object({
  key: z.string().min(1).max(100),
  code: z.string().min(1).max(64),
  url: z.string().max(2048).nullish(),
  referrer: z.string().max(2048).nullish(),
  current: z.uuid().nullish(),
  visitedAt: z.int().nonnegative().optional(),
});

/**
 * What a seen report tells the script: don't report again for this long.
 * Our answer is cheap but not free, and a visitor's browser has no use for
 * asking more often once the host is on file. Under the 7 days after which
 * "Check my setup" calls the script stale, so a site with only returning
 * visitors stays confirmed.
 */
const SEEN_BACKOFF_MS = 3 * 24 * 60 * 60 * 1000;

const SeenRequest = z.object({ key: z.string().min(1).max(100) });

const SignupRequest = z.object({
  key: z.string().min(1).max(100),
  email: z.email().max(254),
  referral: z.string().min(1).max(64),
});

const OfferRequest = z.object({
  key: z.string().min(1).max(100),
  referral: z.string().min(1).max(64),
});

/** Bodies over this are refused before parsing. */
const MAX_BODY_BYTES = 8 * 1024;

type ParsedBody<T> =
  | { ok: true; data: T }
  | { ok: false; error: "too_large" | "invalid_json" | "invalid_request" };

/** The script sends JSON as text/plain, which skips the CORS preflight. */
function parseBody<T extends z.ZodType>(
  raw: string,
  schema: T,
): ParsedBody<z.infer<T>> {
  if (raw.length > MAX_BODY_BYTES) return { ok: false, error: "too_large" };
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { ok: false, error: "invalid_json" };
  }
  const parsed = schema.safeParse(body);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, error: "invalid_request" };
}

type ServerCaller =
  | { ok: true; fromServer: boolean }
  | { ok: false; response: Response };

/**
 * Whether a sign-up report comes from the company's server: it carries one
 * of the workspace's API keys as `Authorization: Bearer dop_api_...`. No
 * header is a browser's report. A header that isn't a live key of this
 * workspace is refused, so a mistake in a server's setup shows up.
 */
async function serverCaller(
  deps: AppDeps,
  c: { req: { header: (name: string) => string | undefined } },
  workspaceKey: string,
): Promise<ServerCaller> {
  const authorization = c.req.header("authorization");
  if (authorization === undefined) return { ok: true, fromServer: false };
  const refused = (status: 401 | 429, body: object, headers = {}) => ({
    ok: false as const,
    response: Response.json(body, { status, headers }),
  });
  const token = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1] ?? "";
  if (!token.startsWith(API_KEY_PREFIX))
    return refused(401, { error: "invalid_api_key" });
  const check = await checkBearer(deps, authorization);
  if (!check.ok && check.status === 429)
    return refused(
      429,
      { error: "rate_limited" },
      { "Retry-After": String(check.retryAfter) },
    );
  if (!check.ok || check.credential.workspaceId !== workspaceKey)
    return refused(401, { error: "invalid_api_key" });
  return { ok: true, fromServer: true };
}

/** `workspace key:host`, as the gate remembers a recorded site. */
const gateKeyOf = (key: string, host: string) => `${key}:${host}`;

/**
 * Answers a report from a site recorded within the last day, before the
 * rate limiter and the route: both use the database, and this is what
 * every visitor's browser sends (see sighting-gate.ts). Anything else
 * goes on to them.
 */
function rememberedSite(gate: SightingGate | null) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const host = originHost(c.req.header("origin"));
    const parsed = parseBody(await c.req.text(), SeenRequest);
    if (
      gate &&
      host &&
      parsed.ok &&
      (await gate.isFresh(gateKeyOf(parsed.data.key, host)))
    ) {
      return c.json({ backoffMs: SEEN_BACKOFF_MS });
    }
    await next();
  });
}

/**
 * What a referred visitor is offered, for the company's pricing page (the
 * script's DayOnePartner.offer()) and checkout server: the referral's
 * program and the coupon it gives, or nulls. Neither is a secret (a
 * program's slug is its public sign-up page; a coupon is meant to be
 * applied), so anyone may ask.
 */
function answerOffer(db: AppDeps["db"]) {
  return async (c: Context<AppEnv>) => {
    const parsed = parseBody(await c.req.text(), OfferRequest);
    if (!parsed.ok) {
      return c.json(
        { error: parsed.error },
        parsed.error === "too_large" ? 413 : 400,
      );
    }
    const offer = await referralOffer(db, {
      workspaceKey: parsed.data.key,
      referral: parsed.data.referral,
      now: new Date(),
    });
    return c.json({
      program: offer?.program ?? null,
      coupon: offer?.coupon ?? null,
    });
  };
}

/**
 * The tracking script and the click endpoint it calls. Both are used from
 * companies' own websites, so they're open to every origin and never use
 * cookies or sessions.
 */
export function trackingRoutes(deps: AppDeps) {
  const { db, hashIp, trackerSource, sightingGate } = deps;
  return (
    new Hono<AppEnv>()
      .get("/t.js", (c) =>
        trackerSource === null
          ? c.notFound()
          : c.body(trackerSource, 200, {
              "Content-Type": "application/javascript; charset=utf-8",
              // Short browser cache, longer CDN cache: fixes still roll out
              // quickly. On Cloudflare, apps/web/scripts/tracker-asset.ts
              // serves it with the same headers.
              "Cache-Control": "public, max-age=300, s-maxage=3600",
              "Access-Control-Allow-Origin": "*",
            }),
      )
      .use("/v1/track/*", cors({ origin: "*" }))
      .use("/v1/track/*", bodyLimit({ maxSize: MAX_BODY_BYTES }))
      .use("/v1/track/seen", rememberedSite(sightingGate))
      // Anyone can call these from any website: generous for a real
      // visitor, a ceiling for a script.
      .use(
        "/v1/track/*",
        rateLimit(deps.rateLimiter, { name: "track", window: 60, max: 300 }),
      )
      .post("/v1/track/click", async (c) => {
        const parsed = parseBody(await c.req.text(), ClickRequest);
        if (!parsed.ok) {
          return c.json(
            { error: parsed.error },
            parsed.error === "too_large" ? 413 : 400,
          );
        }

        // While the workspace's tracking is paused for not paying, the click
        // isn't recorded. The script then remembers the code itself, so the
        // sale still names the affiliate, and is credited once it pays.
        const paused = await trackingIsPaused(deps, parsed.data.key);
        if (paused)
          return c.json({ clickId: null, expiresAt: null, retry: true });
        const result = await recordClick(db, {
          hashIp,
          input: {
            workspaceKey: parsed.data.key,
            code: parsed.data.code,
            landingUrl: parsed.data.url ?? null,
            referrer: parsed.data.referrer || null,
            current: parsed.data.current ?? null,
            visitedAt: parsed.data.visitedAt,
            ip: c.get("clientIp"),
            userAgent: c.req.header("user-agent")?.slice(0, 512) ?? null,
            now: new Date(),
          },
        });
        return c.json({
          clickId: result?.clickId ?? null,
          expiresAt: result?.expiresAt.toISOString() ?? null,
        });
      })
      .post("/v1/track/seen", async (c) => {
        const parsed = parseBody(await c.req.text(), SeenRequest);
        if (!parsed.ok) {
          return c.json(
            { error: parsed.error },
            parsed.error === "too_large" ? 413 : 400,
          );
        }

        // The browser sets Origin to the page the script runs on.
        const host = originHost(c.req.header("origin"));
        if (!host) return c.body(null, 204);

        // Not remembered (rememberedSite answers those): record it, and
        // remember it for a day.
        const recorded = await recordSighting(db, {
          workspaceKey: parsed.data.key,
          host,
          now: new Date(),
        });
        if (!recorded) return c.body(null, 204);
        await sightingGate?.markFresh(gateKeyOf(parsed.data.key, host));
        return c.json({ backoffMs: SEEN_BACKOFF_MS });
      })
      // The company's server (with an API key) or its sign-up page (see
      // DayOnePartner.signup) reports the new account's email. The answer
      // is the same either way, so it can't be used to find out who signed
      // up, nor whether it was recorded.
      .post("/v1/track/signup", answerSignup(deps))
      .post("/v1/track/offer", answerOffer(db))
  );
}

function answerSignup(deps: AppDeps) {
  return async (c: Context<AppEnv>) => {
    const parsed = parseBody(await c.req.text(), SignupRequest);
    if (!parsed.ok) {
      return c.json(
        { error: parsed.error },
        parsed.error === "too_large" ? 413 : 400,
      );
    }
    const caller = await serverCaller(deps, c, parsed.data.key);
    if (!caller.ok) return caller.response;
    if (!(await trackingIsPaused(deps, parsed.data.key))) {
      await recordSignup(deps.db, {
        boss: deps.boss,
        livemode: deps.stripe.livemode,
        hashIp: deps.hashIp,
        input: {
          workspaceKey: parsed.data.key,
          referral: parsed.data.referral,
          email: parsed.data.email,
          userAgent: c.req.header("user-agent")?.slice(0, 512) ?? null,
          ip: c.get("clientIp"),
          originHost: originHost(c.req.header("origin")),
          fromServer: caller.fromServer,
          now: new Date(),
        },
      });
    }
    return c.body(null, 204);
  };
}
