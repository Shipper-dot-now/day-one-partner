/** Parameters Better Auth adds when it signs an OAuth request's query. */
const SIGNING_PARAMS = new Set(["sig", "exp", "ba_iat", "ba_pl", "ba_param"]);

/**
 * When an AI agent's sign-in request (docs/ai-agents.md) sent someone to
 * sign in, where to go once they have: the same authorization request
 * again, which now finds them signed in. Null for an ordinary sign-in.
 *
 * Only the agent's own parameters are kept: the request is checked afresh,
 * so nothing here is trusted.
 */
export function oauthResumePath(params: URLSearchParams): string | null {
  if (!params.has("sig") || !params.has("client_id")) return null;
  const request = new URLSearchParams();
  for (const [key, value] of params) {
    if (!SIGNING_PARAMS.has(key)) request.append(key, value);
  }
  return `/api/auth/oauth2/authorize?${request.toString()}`;
}
