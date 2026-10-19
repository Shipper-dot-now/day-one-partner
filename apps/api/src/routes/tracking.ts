import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import type { AppDeps, AppEnv } from "../context.ts";
import { recordClick } from "../tracking/record-click.ts";

const TRACKER_SOURCE = readFileSync(
  new URL("../tracking/tracker.js", import.meta.url),
  "utf8",
);

const ClickRequest = z.object({
  key: z.string().min(1).max(100),
  code: z.string().min(1).max(64),
  url: z.string().max(2048).nullish(),
  referrer: z.string().max(2048).nullish(),
  current: z.uuid().nullish(),
});

/** Bodies over this are refused before parsing. */
const MAX_BODY_BYTES = 8 * 1024;

/** The client's address as the first proxy saw it. */
function clientIp(header: string | undefined): string | null {
  return header?.split(",")[0]?.trim() || null;
}

/**
 * The tracking script and the click endpoint it calls. Both are used from
 * companies' own websites, so they're open to every origin and never use
 * cookies or sessions.
 */
export function trackingRoutes({ db, hashIp }: AppDeps) {
  return new Hono<AppEnv>()
    .get("/t.js", (c) =>
      c.body(TRACKER_SOURCE, 200, {
        "Content-Type": "application/javascript; charset=utf-8",
        // Short browser cache, longer CDN cache: fixes still roll out quickly.
        "Cache-Control": "public, max-age=300, s-maxage=3600",
        "Access-Control-Allow-Origin": "*",
      }),
    )
    .use("/v1/track/*", cors({ origin: "*" }))
    .post("/v1/track/click", async (c) => {
      // The script sends JSON as text/plain, which skips the CORS preflight.
      const raw = await c.req.text();
      if (raw.length > MAX_BODY_BYTES)
        return c.json({ error: "too_large" }, 413);
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return c.json({ error: "invalid_json" }, 400);
      }
      const parsed = ClickRequest.safeParse(body);
      if (!parsed.success) return c.json({ error: "invalid_request" }, 400);

      const result = await recordClick(db, {
        hashIp,
        input: {
          workspaceKey: parsed.data.key,
          code: parsed.data.code,
          landingUrl: parsed.data.url ?? null,
          referrer: parsed.data.referrer || null,
          current: parsed.data.current ?? null,
          ip: clientIp(c.req.header("x-forwarded-for")),
          userAgent: c.req.header("user-agent")?.slice(0, 512) ?? null,
          now: new Date(),
        },
      });
      return c.json({
        clickId: result?.clickId ?? null,
        expiresAt: result?.expiresAt.toISOString() ?? null,
      });
    });
}
