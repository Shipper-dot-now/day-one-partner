/**
 * Where to go after signing in: only a path on this site. `?next=` comes
 * from the URL, and `https://evil.example`, `//evil.example` or
 * `/\evil.example` would otherwise turn sign-in into an open redirect.
 */
export function safeNext(next: string | null): string {
  if (!next?.startsWith("/")) return "/";
  if (next.startsWith("//") || next.startsWith("/\\")) return "/";
  return next;
}
