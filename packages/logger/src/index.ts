import { type LevelWithSilent, type Logger, pino } from "pino";

export type { LevelWithSilent, Logger } from "pino";

/** Keys whose values are credentials, under any parent. */
const SECRET_KEYS = [
  "authorization",
  "cookie",
  "password",
  "secret",
  "token",
  "apiKey",
  "accessToken",
  "refreshToken",
  "webhookSecret",
  "clientSecret",
  "proxySecret",
  "secretKey",
  "privateKey",
  // Provider payloads and errors use snake_case.
  "api_key",
  "access_token",
  "refresh_token",
  "client_secret",
  // Encrypted or hashed credentials are still not for logs.
  "apiKeyCiphertext",
  "credentialsCiphertext",
  "codeHash",
  "keyHash",
];
/** The same, for header names pino can only reach with brackets. */
const SECRET_HEADERS = [
  "stripe-signature",
  "x-dop-proxy-secret",
  "x-encharge-token",
  "x-api-key",
  "set-cookie",
];

/**
 * Credentials that must never reach log storage, wherever they appear in a
 * logged object: at the top, or up to four levels down (an error's
 * request config holds its headers three deep). Stripe signatures and API
 * keys included: logs outlive the secrets' rotation.
 */
const REDACTED_PATHS = [
  ...SECRET_KEYS.flatMap((key) => [
    key,
    `*.${key}`,
    `*.*.${key}`,
    `*.*.*.${key}`,
    `*.*.*.*.${key}`,
  ]),
  ...SECRET_HEADERS.flatMap((header) => [
    `*["${header}"]`,
    `*.*["${header}"]`,
    `*.*.*["${header}"]`,
  ]),
];

/**
 * Structured JSON logs to stdout, one line per event. Every line carries the
 * service name so api and worker logs can share one destination.
 */
export function createLogger(
  service: string,
  level: LevelWithSilent,
  /** Where lines go; stdout unless a test captures them. */
  destination?: { write: (line: string) => void },
): Logger {
  const options = {
    level,
    base: { service },
    redact: { paths: REDACTED_PATHS, censor: "[redacted]" },
  };
  return destination ? pino(options, destination) : pino(options);
}

/**
 * Where lines go on Cloudflare Workers, which have no stdout: the console,
 * which Workers Logs collects and parses as JSON.
 */
export const consoleDestination = {
  write: (line: string): void => {
    // biome-ignore lint/suspicious/noConsole: a Worker's only log output.
    console.log(line.trimEnd());
  },
};
