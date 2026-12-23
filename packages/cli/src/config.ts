import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { CliError, USAGE } from "./errors.ts";

export const DEFAULT_URL = "https://app.dayonepartner.com";
const DEFAULT_TIMEOUT_SECONDS = 300;
// Node turns a longer timer into 1ms instead of refusing it.
const MAX_TIMER_MS = 2_147_483_647;

export type Env = Record<string, string | undefined>;

/** Tokens from `dop login` in the browser (OAuth). */
export type SavedOAuth = {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
};

export type SavedConfig = {
  url?: string;
  apiKey?: string;
  oauth?: SavedOAuth;
};

/** What a request needs: where, how long to wait, and its credential. */
export type Connection = {
  url: string;
  timeoutMs: number;
  apiKey: string | null;
  oauth: SavedOAuth | null;
};

export function configPath(env: Env): string {
  const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "day-one-partner", "config.json");
}

export function readConfig(env: Env): SavedConfig {
  try {
    const parsed: unknown = JSON.parse(readFileSync(configPath(env), "utf8"));
    return typeof parsed === "object" && parsed !== null
      ? (parsed as SavedConfig)
      : {};
  } catch {
    return {};
  }
}

/** Saves with mode 600: the file holds a credential. */
export function writeConfig(config: SavedConfig, env: Env): string {
  const path = configPath(env);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  return path;
}

export function removeConfig(env: Env): string {
  const path = configPath(env);
  rmSync(path, { force: true });
  return path;
}

/**
 * The environment beats the saved login, so a CI job or cron never picks up
 * a key someone saved on the machine. A key in the environment also beats a
 * saved browser sign-in.
 */
export function resolveConnection(env: Env, config: SavedConfig): Connection {
  const envKey = env.DOP_API_KEY?.trim();
  return {
    url: normalizeUrl(env.DOP_URL || config.url || DEFAULT_URL),
    timeoutMs: resolveTimeoutMs(env.DOP_TIMEOUT),
    apiKey: envKey || config.apiKey || null,
    oauth: envKey ? null : (config.oauth ?? null),
  };
}

export function resolveTimeoutMs(raw: string | undefined): number {
  if (raw === undefined || raw === "") return DEFAULT_TIMEOUT_SECONDS * 1000;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new CliError(
      `DOP_TIMEOUT must be a number of seconds, got: ${raw}`,
      USAGE,
    );
  }
  const milliseconds = Math.ceil(seconds * 1000);
  if (milliseconds > MAX_TIMER_MS) {
    throw new CliError("DOP_TIMEOUT is longer than Node can wait.", USAGE);
  }
  return milliseconds;
}

/**
 * The instance's origin (and any base path). The MCP address itself is
 * accepted too, since that's what the dashboard shows agents.
 */
export function normalizeUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError(`Not a valid URL: ${raw}`, USAGE);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new CliError(`Not a web address: ${raw}`, USAGE);
  }
  const path = url.pathname.replace(/\/v1\/mcp\/?$/, "").replace(/\/$/, "");
  return url.origin + path;
}
