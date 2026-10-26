// Adds the tracking script to the Cloudflare build's static files, so
// Cloudflare serves /t.js from its cache without running a Worker. The API
// serves the same file, with the same headers, where it runs on Node.
import { appendFile, copyFile } from "node:fs/promises";

const assets = new URL("../.open-next/assets/", import.meta.url);

await copyFile(
  new URL("../../api/src/tracking/tracker.js", import.meta.url),
  new URL("t.js", assets),
);
// Short browser cache, longer CDN cache: fixes still roll out quickly.
await appendFile(
  new URL("_headers", assets),
  [
    "/t.js",
    "  Content-Type: application/javascript; charset=utf-8",
    "  Cache-Control: public, max-age=300, s-maxage=3600",
    "  Access-Control-Allow-Origin: *",
    "",
  ].join("\n"),
);
