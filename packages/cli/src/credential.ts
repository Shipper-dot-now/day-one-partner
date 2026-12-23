import {
  type Connection,
  type Env,
  readConfig,
  type SavedOAuth,
  writeConfig,
} from "./config.ts";
import { CliError, USAGE } from "./errors.ts";
import type { Credential } from "./mcp-client.ts";
import {
  isExpired,
  noCredentialError,
  refreshTokens,
  SIGN_IN_AGAIN,
} from "./oauth.ts";

function apiKeyCredential(apiKey: string, url: string): Credential {
  return {
    token: () => Promise.resolve(apiKey),
    renew: () => Promise.resolve(false),
    rejectedMessage:
      "This API key is invalid or was revoked.\n" +
      `Make a new one on the AI agents page of ${url}, or run \`dop login\`.`,
  };
}

/**
 * The browser sign-in: an hour-long access token renewed from the saved
 * 30-day refresh token, and saved again so the next run starts fresh.
 */
function oauthCredential(options: {
  oauth: SavedOAuth;
  url: string;
  env: Env;
  fetchImpl: typeof fetch;
}): Credential {
  let current = options.oauth;
  let renewed = false;

  async function renewNow(): Promise<boolean> {
    if (renewed) return false;
    renewed = true;
    const next = await refreshTokens({
      url: options.url,
      oauth: current,
      fetchImpl: options.fetchImpl,
    });
    if (!next) return false;
    current = next;
    writeConfig({ ...readConfig(options.env), oauth: next }, options.env);
    return true;
  }

  return {
    async token() {
      if (isExpired(current) && !(await renewNow())) {
        throw new CliError(SIGN_IN_AGAIN, USAGE);
      }
      return current.accessToken;
    },
    renew: renewNow,
    rejectedMessage: SIGN_IN_AGAIN,
  };
}

export function credentialFor(options: {
  connection: Connection;
  env: Env;
  fetchImpl: typeof fetch;
}): Credential {
  const { connection } = options;
  if (connection.apiKey) {
    return apiKeyCredential(connection.apiKey, connection.url);
  }
  if (connection.oauth) {
    return oauthCredential({
      oauth: connection.oauth,
      url: connection.url,
      env: options.env,
      fetchImpl: options.fetchImpl,
    });
  }
  return {
    token: () => Promise.reject(noCredentialError(connection.url)),
    renew: () => Promise.resolve(false),
    rejectedMessage: "Not signed in. Run `dop login`.",
  };
}
