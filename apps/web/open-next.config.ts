import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// The dashboard renders per request and caches nothing between requests,
// so it needs no incremental cache storage.
export default defineCloudflareConfig();
