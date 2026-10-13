import { type LevelWithSilent, type Logger, pino } from "pino";

export type { LevelWithSilent, Logger } from "pino";

/**
 * Credentials that must never reach log storage, wherever they appear in a
 * logged object. Stripe signatures and API keys included: logs outlive the
 * secrets' rotation.
 */
const REDACTED_PATHS = [
  "*.authorization",
  "*.cookie",
  "*.password",
  "*.secret",
  "*.token",
  "*.apiKey",
  "*.accessToken",
  "*.refreshToken",
  '*["stripe-signature"]',
];

/**
 * Structured JSON logs to stdout, one line per event. Every line carries the
 * service name so api and worker logs can share one destination.
 */
export function createLogger(service: string, level: LevelWithSilent): Logger {
  return pino({
    level,
    base: { service },
    redact: { paths: REDACTED_PATHS, censor: "[redacted]" },
  });
}

/**
 * Logs crashes that would otherwise kill the process silently, then exits so
 * the platform restarts it from a clean state.
 */
export function exitOnFatalErrors(logger: Logger): void {
  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "uncaught exception");
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: reason }, "unhandled promise rejection");
    process.exit(1);
  });
}
