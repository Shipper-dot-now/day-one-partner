import { type Flag, flagValue } from "./args.ts";
import {
  type Connection,
  DEFAULT_URL,
  normalizeUrl,
  readConfig,
  removeConfig,
  resolveTimeoutMs,
  type SavedOAuth,
  writeConfig,
} from "./config.ts";
import { credentialFor } from "./credential.ts";
import { CliError, USAGE } from "./errors.ts";
import { type Io, readStdin } from "./io.ts";
import { createClient } from "./mcp-client.ts";
import {
  authorizeUrl,
  createPkce,
  discover,
  exchangeCode,
  registerClient,
} from "./oauth.ts";
import { toolResultText } from "./output.ts";

const KEY_PREFIX = "dop_api_";

function loginUrl(flags: Flag[], io: Io): string {
  const flag = flagValue(flags, "url");
  const config = readConfig(io.env);
  return normalizeUrl(
    typeof flag === "string"
      ? flag
      : io.env.DOP_URL || config.url || DEFAULT_URL,
  );
}

async function keyFromArgs(
  positional: string | undefined,
  flags: Flag[],
  io: Io,
): Promise<string | null> {
  const flag = flagValue(flags, "key");
  if (flag === true)
    throw new CliError("--key needs a key, or - for stdin", USAGE);
  const raw = flag === "-" ? await readStdin(io.stdin) : (flag ?? positional);
  if (raw === undefined) return null;
  const key = raw.trim();
  if (!key.startsWith(KEY_PREFIX)) {
    throw new CliError(
      `That doesn't look like a Day 1 Partner API key (${KEY_PREFIX}…).`,
      USAGE,
    );
  }
  return key;
}

/** Signs in through the browser: the person approves once, no key to copy. */
async function browserSignIn(
  url: string,
  flags: Flag[],
  io: Io,
): Promise<SavedOAuth> {
  const server = await discover(url, io.fetch);
  const loopback = await io.startLoopback();
  try {
    const clientId = await registerClient({
      server,
      redirectUri: loopback.redirectUri,
      fetchImpl: io.fetch,
    });
    const pkce = createPkce();
    const target = authorizeUrl({
      server,
      clientId,
      redirectUri: loopback.redirectUri,
      url,
      pkce,
    });
    io.stderr.write(
      `Sign in to Day 1 Partner in your browser to connect this terminal:\n\n  ${target}\n\nNew here? You can create your account and workspace on the way.\nWaiting for the browser...\n`,
    );
    if (flagValue(flags, "no-browser") === undefined) io.openBrowser(target);
    const callback = await loopback.waitForCallback(io.loginTimeoutMs);
    if (callback.state !== pkce.state) {
      throw new CliError(
        "The sign-in came back for another request. Try again.",
      );
    }
    return await exchangeCode({
      server,
      clientId,
      code: callback.code,
      redirectUri: loopback.redirectUri,
      verifier: pkce.verifier,
      url,
      fetchImpl: io.fetch,
    });
  } finally {
    loopback.close();
  }
}

/** Calls get_setup_status with the new credential, proving it works. */
async function describeWorkspace(connection: Connection, io: Io) {
  const client = createClient({
    url: connection.url,
    timeoutMs: connection.timeoutMs,
    credential: credentialFor({ connection, env: io.env, fetchImpl: io.fetch }),
    fetchImpl: io.fetch,
  });
  const status = await client.callTool("get_setup_status", {});
  if (status.isError) throw new CliError(toolResultText(status));
  return toolResultText(status);
}

export async function runLogin(
  positionals: string[],
  flags: Flag[],
  io: Io,
): Promise<void> {
  const url = loginUrl(flags, io);
  const timeoutMs = resolveTimeoutMs(io.env.DOP_TIMEOUT);
  const apiKey = await keyFromArgs(positionals[1], flags, io);
  const oauth = apiKey ? null : await browserSignIn(url, flags, io);
  const status = await describeWorkspace({ url, timeoutMs, apiKey, oauth }, io);
  // A new login replaces the old one, whichever kind it was.
  const path = writeConfig(
    oauth ? { url, oauth } : { url, ...(apiKey ? { apiKey } : {}) },
    io.env,
  );
  io.stdout.write(
    `Signed in${apiKey ? " with an API key" : ""}.\n\n${status}\n\nSaved to ${path}\n`,
  );
  if (io.env.DOP_API_KEY) {
    io.stderr.write(
      "Note: DOP_API_KEY is set in this shell and takes precedence over this login.\n",
    );
  }
}

export function runLogout(io: Io): void {
  io.stdout.write(`Signed out. Removed ${removeConfig(io.env)}\n`);
}
