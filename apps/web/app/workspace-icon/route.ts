// A company website's favicon for the workspace switcher, fetched here so
// a site without one answers 200 with a blank pixel instead of a 404 the
// browser would log as an error.

/** A 1x1 transparent PNG: the switcher shows the initial for anything this small. */
const BLANK = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;

/** A real favicon: public, so the edge and the browser keep it for a week. */
const FOUND = "public, max-age=604800, stale-while-revalidate=86400";

function image(body: BodyInit, type: string, cacheControl: string) {
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(request: Request) {
  const domain = new URL(request.url).searchParams
    .get("domain")
    ?.trim()
    .toLowerCase();
  if (!domain || !HOSTNAME.test(domain)) {
    return image(BLANK, "image/png", "private, max-age=86400");
  }
  try {
    const response = await fetch(
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`,
      { signal: AbortSignal.timeout(5_000) },
    );
    const type = response.headers.get("content-type") ?? "";
    // Google answers an unknown site with a 404 and a stock globe.
    if (!response.ok || !type.startsWith("image/")) {
      return image(BLANK, "image/png", "private, max-age=86400");
    }
    return image(await response.arrayBuffer(), type, FOUND);
  } catch {
    return image(BLANK, "image/png", "private, max-age=300");
  }
}
