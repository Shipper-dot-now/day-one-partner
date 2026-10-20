import { NextResponse } from "next/server";

const apiOrigin = process.env.API_INTERNAL_URL ?? "http://localhost:3001";

/**
 * Where the company's site and app live: the website's domain without
 * "www.", and any subdomain of it (app.acme.com is often the app). Empty
 * if the address isn't a URL.
 */
function siteOrigins(websiteUrl: string): string[] {
  try {
    const url = new URL(websiteUrl);
    const host = url.hostname.replace(/^www\./, "");
    const port = url.port ? `:${url.port}` : "";
    return [
      `${url.protocol}//${host}${port}`,
      `${url.protocol}//*.${host}${port}`,
    ];
  } catch {
    return [];
  }
}

/** The program's website, from the public sign-up endpoint; null if none. */
async function websiteOf(slug: string): Promise<string | null> {
  try {
    const res = await fetch(
      `${apiOrigin}/v1/programs/${encodeURIComponent(slug)}`,
      { cache: "no-store" },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { websiteUrl?: unknown };
    return typeof body.websiteUrl === "string" ? body.websiteUrl : null;
  } catch {
    return null;
  }
}

/**
 * The refer-a-friend page may only be framed by the company's own site, so
 * nobody else can dress it up. It never sends a Referer, since its first
 * address carries the customer's token.
 */
export async function embedResponse(pathname: string): Promise<NextResponse> {
  const slug = pathname.split("/")[2] ?? "";
  const website = slug ? await websiteOf(slug) : null;
  const ancestors = website ? siteOrigins(website) : [];
  const response = NextResponse.next();
  response.headers.set(
    "Content-Security-Policy",
    `frame-ancestors ${ancestors.length > 0 ? ancestors.join(" ") : "'none'"}`,
  );
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
