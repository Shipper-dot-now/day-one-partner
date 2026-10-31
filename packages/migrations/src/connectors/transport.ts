import type { MigrationSource } from "@dop/db";
import { MigrationConflict } from "../records.ts";
import type { SourceCredentials, SourceRequest } from "./types.ts";

const origins: Record<MigrationSource, string> = {
  rewardful: "https://api.getrewardful.com/v1/",
  firstpromoter: "https://api.firstpromoter.com/api/v2/company/",
  tolt: "https://platform.tolt.com/v2/",
  dub: "https://api.dub.co/",
};
export class SourceUnavailable extends Error {
  readonly retryAfter: number;
  constructor(retryAfter = 30) {
    super(
      "The source API is temporarily unavailable. Import will resume automatically.",
    );
    this.retryAfter = retryAfter;
  }
}
export function sourceRequest(input: {
  source: MigrationSource;
  credentials: SourceCredentials;
  signal: AbortSignal;
  fetch?: typeof fetch;
}): SourceRequest {
  return async (path, query = {}) => {
    const base = new URL(origins[input.source]);
    const url = new URL(path.replace(/^\//, ""), base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname))
      throw new MigrationConflict(
        "The source connector requested an invalid endpoint.",
      );
    for (const [key, value] of Object.entries(query)) {
      for (const entry of Array.isArray(value) ? value : [value])
        url.searchParams.append(key, entry);
    }
    const response = await requestPage(input, url);
    return { body: await readJson(response), headers: response.headers };
  };
}
async function requestPage(
  input: {
    source: MigrationSource;
    credentials: SourceCredentials;
    signal: AbortSignal;
    fetch?: typeof fetch;
  },
  url: URL,
) {
  const authorization =
    input.source === "rewardful"
      ? `Basic ${Buffer.from(`${input.credentials.apiKey}:`).toString("base64")}`
      : `Bearer ${input.credentials.apiKey}`;
  const headers: Record<string, string> = {
    authorization,
    accept: "application/json",
  };
  if (input.source === "firstpromoter" && input.credentials.accountId)
    headers["ACCOUNT-ID"] = input.credentials.accountId;
  let response: Response;
  try {
    response = await (input.fetch ?? fetch)(url, {
      headers,
      // Cloudflare's fetch refuses "error"; a redirect comes back as a 3xx.
      redirect: "manual",
      signal: AbortSignal.any([input.signal, AbortSignal.timeout(20_000)]),
    });
  } catch {
    throw new SourceUnavailable();
  }
  if (response.status === 401 || response.status === 403)
    throw new MigrationConflict(
      "The source rejected these credentials or this API permission. Check the API key, account and plan access.",
    );
  // A redirect is treated as an outage, as a refused redirect always was.
  if (
    response.status === 429 ||
    response.status >= 500 ||
    (response.status >= 300 && response.status < 400)
  )
    throw new SourceUnavailable(
      retryDelay(response.headers.get("retry-after")),
    );
  if (!response.ok)
    throw new MigrationConflict(
      "The source API cannot provide a required resource. Check API access or use exports for this account.",
    );
  return response;
}
function retryDelay(value: string | null) {
  if (!value) return 30;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(1, Math.ceil(seconds));
  return Math.max(1, Math.ceil((Date.parse(value) - Date.now()) / 1000)) || 30;
}
async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader)
    throw new MigrationConflict("The source returned an empty response.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 8 * 1024 * 1024) {
        await reader.cancel();
        throw new MigrationConflict(
          "The source returned an oversized API page. Use the export fallback for this account.",
        );
      }
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    if (error instanceof MigrationConflict) throw error;
    throw new SourceUnavailable();
  } finally {
    reader.releaseLock();
  }
}
