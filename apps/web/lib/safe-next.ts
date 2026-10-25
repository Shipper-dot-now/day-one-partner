/** Stands in for this site: only the path of what parses against it matters. */
const HERE = "https://dayonepartner.invalid";

/**
 * Where to go after signing in: only a path on this site. `?next=` comes
 * from the URL, and `https://evil.example`, `//evil.example`, `/\evil.example`
 * or `/<tab>/evil.example` (browsers drop tabs and newlines from addresses)
 * would otherwise turn sign-in into an open redirect. The value is parsed
 * the way the browser will, and must stay on this origin.
 */
export function safeNext(next: string | null): string {
  if (!next?.startsWith("/")) return "/";
  // Control characters are never part of a real path here.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point.
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return "/";
  try {
    const url = new URL(next, HERE);
    if (url.origin !== HERE) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}
