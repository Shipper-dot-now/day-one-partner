import { createHash, randomBytes } from "node:crypto";
import type { SavedOAuth } from "./config.ts";
import { CliError, USAGE } from "./errors.ts";
import { VERSION } from "./version.ts";

const SCOPES = "openid profile email offline_access";
// Refresh a little early so a token never expires mid-request.
const EXPIRY_MARGIN_MS = 60_000;

type AuthServer = {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
};

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

/** The MCP server's address, which tokens are issued for (`resource`). */
export const mcpResource = (url: string) => `${url}/v1/mcp`;

async function getJson(fetchImpl: typeof fetch, url: string): Promise<unknown> {
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new CliError(`Couldn't read ${url} (HTTP ${response.status}).`);
  }
  return response.json();
}

/** RFC 8414: the well-known path goes between the host and the issuer's path. */
function metadataUrl(issuer: string): string {
  const parsed = new URL(issuer);
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  return `${parsed.origin}/.well-known/oauth-authorization-server${path}`;
}

/**
 * Finds the authorization server the way any MCP client does: from the
 * protected resource's metadata, then the server's own.
 */
export async function discover(
  url: string,
  fetchImpl: typeof fetch,
): Promise<AuthServer> {
  const resource = (await getJson(
    fetchImpl,
    `${url}/.well-known/oauth-protected-resource/v1/mcp`,
  )) as { authorization_servers?: string[] };
  const issuer = resource.authorization_servers?.[0];
  if (!issuer) {
    throw new CliError(`${url} doesn't offer browser sign-in. Use an API key.`);
  }
  const server = (await getJson(
    fetchImpl,
    metadataUrl(issuer),
  )) as Partial<AuthServer>;
  const { authorization_endpoint, token_endpoint, registration_endpoint } =
    server;
  if (!authorization_endpoint || !token_endpoint || !registration_endpoint) {
    throw new CliError(`${url}'s sign-in metadata is incomplete.`);
  }
  return { authorization_endpoint, token_endpoint, registration_endpoint };
}

/** Dynamic client registration for this one sign-in's redirect address. */
export async function registerClient(options: {
  server: AuthServer;
  redirectUri: string;
  fetchImpl: typeof fetch;
}): Promise<string> {
  const response = await options.fetchImpl(
    options.server.registration_endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Day 1 Partner CLI",
        client_uri: "https://github.com/Shipper-dot-now/day-one-partner",
        software_id: "day-one-partner-cli",
        software_version: VERSION,
        redirect_uris: [options.redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: SCOPES,
      }),
    },
  );
  const body = (await response.json().catch(() => ({}))) as {
    client_id?: string;
    error_description?: string;
  };
  if (!response.ok || !body.client_id) {
    throw new CliError(
      `Couldn't register the CLI for sign-in: ${body.error_description ?? `HTTP ${response.status}`}`,
    );
  }
  return body.client_id;
}

export function createPkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge, state: randomBytes(16).toString("base64url") };
}

export function authorizeUrl(options: {
  server: AuthServer;
  clientId: string;
  redirectUri: string;
  url: string;
  pkce: { challenge: string; state: string };
}): string {
  const target = new URL(options.server.authorization_endpoint);
  const params = {
    response_type: "code",
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    scope: SCOPES,
    state: options.pkce.state,
    code_challenge: options.pkce.challenge,
    code_challenge_method: "S256",
    resource: mcpResource(options.url),
    prompt: "consent",
  };
  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, value);
  }
  return target.toString();
}

async function requestTokens(options: {
  tokenEndpoint: string;
  form: Record<string, string>;
  fetchImpl: typeof fetch;
}): Promise<TokenResponse & { ok: boolean }> {
  const response = await options.fetchImpl(options.tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(options.form),
  });
  const body = (await response.json().catch(() => ({}))) as TokenResponse;
  return { ...body, ok: response.ok };
}

function toSaved(clientId: string, body: TokenResponse): SavedOAuth {
  if (!body.access_token || !body.refresh_token) {
    throw new CliError(
      `Sign-in didn't return tokens: ${body.error_description ?? body.error ?? "no reason given"}`,
    );
  }
  return {
    clientId,
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
  };
}

export async function exchangeCode(options: {
  server: AuthServer;
  clientId: string;
  code: string;
  redirectUri: string;
  verifier: string;
  url: string;
  fetchImpl: typeof fetch;
}): Promise<SavedOAuth> {
  const body = await requestTokens({
    tokenEndpoint: options.server.token_endpoint,
    fetchImpl: options.fetchImpl,
    form: {
      grant_type: "authorization_code",
      code: options.code,
      redirect_uri: options.redirectUri,
      client_id: options.clientId,
      code_verifier: options.verifier,
      resource: mcpResource(options.url),
    },
  });
  return toSaved(options.clientId, body);
}

export function isExpired(oauth: SavedOAuth, now = Date.now()): boolean {
  return oauth.expiresAt - EXPIRY_MARGIN_MS <= now;
}

/** A new access token from the refresh token, or null if it's no longer valid. */
export async function refreshTokens(options: {
  url: string;
  oauth: SavedOAuth;
  fetchImpl: typeof fetch;
}): Promise<SavedOAuth | null> {
  const server = await discover(options.url, options.fetchImpl);
  const body = await requestTokens({
    tokenEndpoint: server.token_endpoint,
    fetchImpl: options.fetchImpl,
    form: {
      grant_type: "refresh_token",
      refresh_token: options.oauth.refreshToken,
      client_id: options.oauth.clientId,
      resource: mcpResource(options.url),
    },
  });
  if (!body.ok || !body.access_token) return null;
  return toSaved(options.oauth.clientId, {
    ...body,
    refresh_token: body.refresh_token ?? options.oauth.refreshToken,
  });
}

/** The workspace an access token is for, read from its claims (not verified). */
export function tokenWorkspace(accessToken: string): string | null {
  const payload = accessToken.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { dop_workspace?: unknown };
    return typeof claims.dop_workspace === "string"
      ? claims.dop_workspace
      : null;
  } catch {
    return null;
  }
}

export const SIGN_IN_AGAIN =
  "Your sign-in has expired or was disconnected. Run `dop login` again.";

export function noCredentialError(url: string): CliError {
  return new CliError(
    "Not signed in. Run `dop login` to sign in with your browser, or set DOP_API_KEY.\n" +
      `API keys are on the AI agents page of ${url}.`,
    USAGE,
  );
}
