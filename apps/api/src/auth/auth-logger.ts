import type { Logger } from "@dop/logger";

type Level = "debug" | "info" | "warn" | "error";

/**
 * The OAuth provider writes the MCP resource (agent-oauth.ts) as the auth
 * instance is built. On Workers that's before any request has a database,
 * so it fails, harmlessly, and writes it on the first request instead.
 */
const EXPECTED_ON_WORKERS = "could not seed `resources` at startup";

/**
 * Better Auth's own log lines, through our logger, so they're structured
 * and redacted like the rest rather than printed to the console.
 */
export function authLogger(logger: Logger) {
  return {
    log: (level: Level, message: string, ...args: unknown[]) => {
      const err = args.find((arg) => arg instanceof Error);
      const effective = message.includes(EXPECTED_ON_WORKERS) ? "debug" : level;
      logger[effective]({ component: "better-auth", err }, message);
    },
  };
}
