import { readFileSync } from "node:fs";
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";

const TRACKER_SOURCE = readFileSync(
  new URL("../tracking/tracker.js", import.meta.url),
  "utf8",
);

/** Serves the script companies embed to capture affiliate referral codes. */
export function trackingRoutes() {
  return new Hono<AppEnv>().get("/t.js", (c) =>
    c.body(TRACKER_SOURCE, 200, {
      "Content-Type": "application/javascript; charset=utf-8",
      // Short browser cache, longer CDN cache: fixes still roll out quickly.
      "Cache-Control": "public, max-age=300, s-maxage=3600",
      "Access-Control-Allow-Origin": "*",
    }),
  );
}
